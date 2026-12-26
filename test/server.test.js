'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');

const { createServer } = require('../server');
const { createMemoryStore } = require('../api/src/lib/memory-store');
const { validateClientError } = require('../api/src/lib/errors');

async function startServer(options = {}) {
  const store = options.store || createMemoryStore();
  const server = createServer(Object.assign({ store, log: () => {} }, options));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  async function request(pathname, init) {
    const response = await fetch(baseUrl + pathname, init);
    const text = await response.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch (error) {
      json = null;
    }
    return { status: response.status, headers: response.headers, text, json };
  }

  function postJson(pathname, body) {
    return request(pathname, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: typeof body === 'string' ? body : JSON.stringify(body)
    });
  }

  return {
    server,
    store,
    baseUrl,
    request,
    postJson,
    close: () =>
      new Promise((resolve) => {
        server.close(resolve);
      })
  };
}

test('serves the game shell and public assets only', async () => {
  const app = await startServer();
  try {
    const index = await app.request('/');
    assert.equal(index.status, 200);
    assert.match(index.headers.get('content-type'), /text\/html/);
    assert.match(index.text, /<title>Block Puzzle Ad Free<\/title>/);
    assert.match(index.text, /aria-label="Block Puzzle Ad Free"/);

    for (const asset of ['/styles.css', '/game.js', '/api-client.js']) {
      const response = await app.request(asset);
      assert.equal(response.status, 200, asset);
    }

    for (const forbidden of ['/server.js', '/package.json', '/api/src/lib/table.js', '/Dockerfile', '/fly.toml', '/.gitignore']) {
      const response = await app.request(forbidden);
      assert.equal(response.status, 404, forbidden);
    }

    const head = await app.request('/index.html', { method: 'HEAD' });
    assert.equal(head.status, 200);
    assert.equal(head.text, '');

    const badMethod = await app.request('/index.html', { method: 'POST' });
    assert.equal(badMethod.status, 405);
  } finally {
    await app.close();
  }
});

test('health endpoint reports store mode', async () => {
  const app = await startServer();
  try {
    const response = await app.request('/api/health');
    assert.equal(response.status, 200);
    assert.equal(response.json.status, 'ok');
    assert.equal(response.json.service, 'block-puzzle-ad-free');
    assert.equal(response.json.storage, 'memory');
  } finally {
    await app.close();
  }
});

test('highscores: empty, save, sanitize, top 10 sorted descending', async () => {
  const app = await startServer();
  try {
    let response = await app.request('/api/highscores');
    assert.equal(response.status, 200);
    assert.deepEqual(response.json, []);

    response = await app.postJson('/api/highscores', { name: '  Ada   Lovelace  ', score: 120 });
    assert.equal(response.status, 200);
    assert.equal(response.json.length, 1);
    assert.equal(response.json[0].name, 'Ada Lovelace');
    assert.equal(response.json[0].score, 120);
    assert.ok(!Number.isNaN(Date.parse(response.json[0].createdAt)));

    const scores = [5, 300, 120, 42, 77, 999, 10, 64, 88, 51, 3, 250];
    for (let i = 0; i < scores.length; i += 1) {
      const saved = await app.postJson('/api/highscores', { name: `Player ${i}`, score: scores[i] });
      assert.equal(saved.status, 200);
    }

    response = await app.request('/api/highscores');
    assert.equal(response.json.length, 10);
    assert.deepEqual(
      response.json.map((entry) => entry.score),
      [999, 300, 250, 120, 120, 88, 77, 64, 51, 42]
    );
    for (const entry of response.json) {
      assert.deepEqual(Object.keys(entry).sort(), ['createdAt', 'name', 'score']);
    }
  } finally {
    await app.close();
  }
});

test('highscores: rejects invalid submissions', async () => {
  const app = await startServer();
  try {
    const invalidBodies = [
      {},
      { name: '', score: 10 },
      { name: '   ', score: 10 },
      { name: 'x'.repeat(21), score: 10 },
      { name: 'Zero', score: 0 },
      { name: 'Negative', score: -5 },
      { name: 'Float', score: 1.5 },
      { name: 'String', score: '120' },
      { name: 'TooBig', score: 1000001 },
      { score: 10 },
      { name: 'NoScore' },
      [],
      null
    ];
    for (const body of invalidBodies) {
      const response = await app.postJson('/api/highscores', body);
      assert.equal(response.status, 400, JSON.stringify(body));
      assert.equal(typeof response.json.error, 'string');
    }

    const malformed = await app.postJson('/api/highscores', '{not json');
    assert.equal(malformed.status, 400);

    const empty = await app.request('/api/highscores', { method: 'POST', headers: { 'Content-Type': 'application/json' } });
    assert.equal(empty.status, 400);

    const tooBig = await app.postJson('/api/highscores', JSON.stringify({ name: 'x'.repeat(20000), score: 5 }));
    assert.equal(tooBig.status, 413);

    const methodNotAllowed = await app.request('/api/highscores', { method: 'PUT' });
    assert.equal(methodNotAllowed.status, 405);

    const unknown = await app.request('/api/nope');
    assert.equal(unknown.status, 404);

    const after = await app.request('/api/highscores');
    assert.deepEqual(after.json, []);
  } finally {
    await app.close();
  }
});

test('client errors: validation, storage, newest-first listing and admin token', async () => {
  assert.equal(validateClientError(null).ok, false);
  assert.equal(validateClientError({ message: '   ' }).ok, false);
  assert.equal(validateClientError({ message: 'Boom', line: 'x', column: -2 }).value.line, 0);

  const app = await startServer();
  try {
    let response = await app.postJson('/api/client-errors', {
      message: 'TypeError: drag failed',
      source: 'game.js',
      line: 12,
      column: 4,
      stack: 'TypeError: drag failed\n    at startDrag',
      context: 'drag pointerdown',
      url: 'http://localhost/',
      userAgent: 'test-agent'
    });
    assert.equal(response.status, 200);
    assert.deepEqual(response.json, { ok: true, stored: true });

    await app.postJson('/api/client-errors', { message: 'Second error' });

    response = await app.request('/api/client-errors');
    assert.equal(response.status, 200);
    assert.equal(response.json.count, 2);
    assert.equal(response.json.errors[0].message, 'Second error');
    assert.equal(response.json.errors[1].message, 'TypeError: drag failed');
    assert.equal(response.json.errors[1].line, 12);

    const limited = await app.request('/api/client-errors?limit=1');
    assert.equal(limited.json.count, 1);

    const invalid = await app.postJson('/api/client-errors', { message: '' });
    assert.equal(invalid.status, 400);

    const malformed = await app.postJson('/api/client-errors', 'nope');
    assert.equal(malformed.status, 400);
  } finally {
    await app.close();
  }

  const secured = await startServer({ adminToken: 'top-secret' });
  try {
    const unauthorized = await secured.request('/api/client-errors');
    assert.equal(unauthorized.status, 401);

    const wrong = await secured.request('/api/client-errors', { headers: { 'x-admin-token': 'nope' } });
    assert.equal(wrong.status, 401);

    const authorized = await secured.request('/api/client-errors', { headers: { 'x-admin-token': 'top-secret' } });
    assert.equal(authorized.status, 200);
    assert.deepEqual(authorized.json.errors, []);
  } finally {
    await secured.close();
  }
});

test('memory store persists leaderboard to disk when DATA_FILE is set', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'block-puzzle-test-'));
  const dataFile = path.join(dir, 'state.json');

  try {
    const first = createMemoryStore({ dataFile });
    assert.equal(first.mode, 'disk');
    await first.saveScore({ name: 'Disk Player', score: 77 });
    await first.logClientError({ message: 'persisted error' });

    const second = createMemoryStore({ dataFile });
    const scores = await second.listTopScores();
    assert.equal(scores.length, 1);
    assert.equal(scores[0].name, 'Disk Player');
    assert.equal(scores[0].score, 77);

    const errors = await second.listClientErrors(10);
    assert.equal(errors.length, 1);
    assert.equal(errors[0].message, 'persisted error');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
