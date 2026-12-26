'use strict';

const LIMITS = {
  message: 500,
  source: 300,
  stack: 4000,
  context: 300,
  url: 500,
  userAgent: 400
};

/**
 * Removes control characters (keeping tabs/newlines for stack traces), trims and
 * caps the length of a free-text field.
 */
function cleanText(value, maxLength) {
  if (typeof value !== 'string') return '';
  return value
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
    .trim()
    .slice(0, maxLength);
}

function cleanInt(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0) return 0;
  return Math.min(Math.floor(number), 100000000);
}

/**
 * Validates a client error report body posted to POST /api/client-errors.
 */
function validateClientError(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, error: 'Request body must be a JSON object.' };
  }

  const message = cleanText(body.message, LIMITS.message);
  if (!message) {
    return { ok: false, error: 'Error message is required.' };
  }

  return {
    ok: true,
    value: {
      message,
      source: cleanText(body.source, LIMITS.source),
      line: cleanInt(body.line),
      column: cleanInt(body.column),
      stack: cleanText(body.stack, LIMITS.stack),
      context: cleanText(body.context, LIMITS.context),
      url: cleanText(body.url, LIMITS.url),
      userAgent: cleanText(body.userAgent, LIMITS.userAgent),
      createdAt: new Date().toISOString()
    }
  };
}

module.exports = {
  LIMITS,
  cleanText,
  validateClientError
};
