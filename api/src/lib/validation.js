'use strict';

const MAX_SCORE = 1000000;
const MAX_NAME_LENGTH = 20;

function sanitizeName(raw) {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/[\t\n\r\f\v]/g, ' ')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function validateScoreSubmission(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, error: 'Request body must be a JSON object with "name" and "score".' };
  }

  const name = sanitizeName(body.name);
  if (!name) {
    return { ok: false, error: 'Name is required.' };
  }
  if (name.length > MAX_NAME_LENGTH) {
    return { ok: false, error: `Name must be ${MAX_NAME_LENGTH} characters or fewer.` };
  }

  const score = body.score;
  if (typeof score !== 'number' || !Number.isInteger(score)) {
    return { ok: false, error: 'Score must be an integer.' };
  }
  if (score < 1) {
    return { ok: false, error: 'Score must be a positive integer.' };
  }
  if (score > MAX_SCORE) {
    return { ok: false, error: `Score must be ${MAX_SCORE} or less.` };
  }

  return { ok: true, value: { name, score } };
}

module.exports = {
  MAX_SCORE,
  MAX_NAME_LENGTH,
  sanitizeName,
  validateScoreSubmission
};
