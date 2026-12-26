'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { timingSafeEqual } = require('node:crypto');

const { validateScoreSubmission } = require('./api/src/lib/validation');
const { validateClientError } = require('./api/src/lib/errors');
const { createStore } = require('./api/src/lib/store');

const ROOT_DIR = __dirname;
const SERVICE_NAME = 'block-puzzle-ad-free';
const MAX_BODY_BYTES = 16 * 1024;
const MAX_ERRORS_LIMIT = 100;

// Static files exposed by the Fly.io server. Everything else in the repository
// (server source, api/, tests, configs) is never served.
const PUBLIC_FILES = new Set(['index.html', 'styles.css', 'game.js', 'api-client.js']);

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon'
};

function defaultLog(level, message, meta) {
  const line = JSON.stringify(Object.assign({ time: new Date().toISOString(), level, message }, meta || {}));
  if (level === 'error') console.error(line);
  else console.log(line);
}

function sendJson(res, status, payload, extraHeaders) {
  const body = JSON.stringify(payload);
  res.writeHead(
    status,
    Object.assign(
      {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Length': Buffer.byteLength(body),
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff'
      },
      extraHeaders || {}
    )
  );
  res.end(body);
}

function httpError(statusCode, message) {
  return Object.assign(new Error(message), { statusCode });
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    let settled = false;
    const chunks = [];

    const fail = (statusCode, message) => {
      if (settled) return;
      settled = true;
      reject(httpError(statusCode, message));
    };

    req.on('data', (chunk) => {
      if (settled) return;
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        fail(413, 'Request body is too large.');
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (settled) return;
      settled = true;
      const text = Buffer.concat(chunks).toString('utf8');
      if (!text.trim()) {
        reject(httpError(400, 'Request body must be valid JSON.'));
        return;
      }
      try {
        resolve(JSON.parse(text));
      } catch (error) {
        reject(httpError(400, 'Request body must be valid JSON.'));
      }
    });

    req.on('error', (error) => {
      if (settled) return;
      settled = true;
      reject(error);
    });
  });
}

function safeEqual(a, b) {
  const left = Buffer.from(String(a));
  const right = Buffer.from(String(b));
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

async function handleApi(req, res, store, url, log, adminToken) {
  const pathname = url.pathname;
  const method = req.method || 'GET';

  if (pathname === '/api/health') {
    if (method !== 'GET' && method !== 'HEAD') {
      sendJson(res, 405, { error: 'Method not allowed.' }, { Allow: 'GET, HEAD' });
      return;
    }
    sendJson(res, 200, {
      status: 'ok',
      service: SERVICE_NAME,
      storage: store.mode,
      time: new Date().toISOString(),
      uptimeSeconds: Math.round(process.uptime())
    });
    return;
  }

  if (pathname === '/api/highscores') {
    if (method === 'GET') {
      const scores = await store.listTopScores();
      sendJson(res, 200, scores);
      return;
    }

    if (method === 'POST') {
      const body = await readJsonBody(req);
      const validation = validateScoreSubmission(body);
      if (!validation.ok) {
        sendJson(res, 400, { error: validation.error });
        return;
      }
      const scores = await store.saveScore(validation.value);
      log('info', 'highscore saved', { name: validation.value.name, score: validation.value.score });
      sendJson(res, 200, scores);
      return;
    }

    sendJson(res, 405, { error: 'Method not allowed.' }, { Allow: 'GET, POST' });
    return;
  }

  if (pathname === '/api/client-errors') {
    if (method === 'POST') {
      const body = await readJsonBody(req);
      const validation = validateClientError(body);
      if (!validation.ok) {
        sendJson(res, 400, { error: validation.error });
        return;
      }

      let stored = false;
      try {
        await store.logClientError(validation.value);
        stored = true;
      } catch (error) {
        log('error', 'failed to store client error', { message: error.message });
      }

      log('warn', 'client error reported', {
        message: validation.value.message,
        source: validation.value.source,
        context: validation.value.context
      });

      sendJson(res, 200, { ok: true, stored });
      return;
    }

    if (method === 'GET') {
      const token = adminToken !== undefined ? adminToken : process.env.ERRORS_ADMIN_TOKEN || '';
      if (token && !safeEqual(req.headers['x-admin-token'] || '', token)) {
        sendJson(res, 401, { error: 'Unauthorized. Send the x-admin-token header.' });
        return;
      }

      const requested = Number(url.searchParams.get('limit'));
      const limit = Math.min(Math.max(1, Number.isFinite(requested) && requested > 0 ? Math.floor(requested) : 50), MAX_ERRORS_LIMIT);
      const errors = await store.listClientErrors(limit);
      sendJson(res, 200, { count: errors.length, storage: store.mode, errors });
      return;
    }

    sendJson(res, 405, { error: 'Method not allowed.' }, { Allow: 'GET, POST' });
    return;
  }

  sendJson(res, 404, { error: 'Not found.' });
}

function serveStatic(req, res, url) {
  const method = req.method || 'GET';
  if (method !== 'GET' && method !== 'HEAD') {
    res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8', Allow: 'GET, HEAD' });
    res.end('Method Not Allowed');
    return;
  }

  let pathname;
  try {
    pathname = decodeURIComponent(url.pathname);
  } catch (error) {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Bad Request');
    return;
  }

  if (pathname === '/') pathname = '/index.html';
  const relative = pathname.replace(/^\/+/, '');

  if (!PUBLIC_FILES.has(relative)) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', 'X-Content-Type-Options': 'nosniff' });
    res.end('Not found');
    return;
  }

  const filePath = path.join(ROOT_DIR, relative);
  fs.readFile(filePath, (error, data) => {
    if (error) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', 'X-Content-Type-Options': 'nosniff' });
      res.end('Not found');
      return;
    }

    const ext = path.extname(relative).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      'Content-Length': data.length,
      'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=300',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
      'X-Frame-Options': 'SAMEORIGIN'
    });
    if (method === 'HEAD') res.end();
    else res.end(data);
  });
}

function createServer(options = {}) {
  const store = options.store || createStore();
  const log = options.log || defaultLog;
  const adminToken = options.adminToken;

  const server = http.createServer((req, res) => {
    const startedAt = Date.now();
    let url;
    try {
      url = new URL(req.url || '/', 'http://localhost');
    } catch (error) {
      res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Bad Request');
      return;
    }

    const isApi = url.pathname.startsWith('/api/');
    res.on('finish', () => {
      if (isApi || res.statusCode >= 400) {
        log('info', 'request', {
          method: req.method,
          path: url.pathname,
          status: res.statusCode,
          ms: Date.now() - startedAt
        });
      }
    });

    if (!isApi) {
      serveStatic(req, res, url);
      return;
    }

    handleApi(req, res, store, url, log, adminToken).catch((error) => {
      const status = error && error.statusCode ? error.statusCode : 500;
      if (status >= 500) {
        log('error', 'api request failed', {
          path: url.pathname,
          message: error && error.message,
          stack: error && error.stack
        });
      }
      if (!res.headersSent) {
        const message = status < 500 && error && error.message ? error.message : 'Internal server error.';
        sendJson(res, status, { error: message });
      } else if (!res.writableEnded) {
        res.end();
      }
    });
  });

  server.store = store;
  return server;
}

if (require.main === module) {
  const port = Number(process.env.PORT) || 3000;
  const host = process.env.HOST || '0.0.0.0';
  const server = createServer();

  server.listen(port, host, () => {
    console.log(`[${SERVICE_NAME}] listening on http://${host}:${port} (storage: ${server.store.mode})`);
  });

  const shutdown = (signal) => {
    console.log(`[${SERVICE_NAME}] ${signal} received, shutting down`);
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 5000).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

module.exports = { createServer, PUBLIC_FILES, SERVICE_NAME };
