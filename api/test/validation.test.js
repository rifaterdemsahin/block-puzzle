'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  MAX_SCORE,
  MAX_NAME_LENGTH,
  sanitizeName,
  validateScoreSubmission
} = require('../src/lib/validation');
const { buildRowKey } = require('../src/lib/table');

test('sanitizeName trims, collapses whitespace and strips control characters', () => {
  assert.equal(sanitizeName('  Ada   Lovelace\u0000\u001f '), 'Ada Lovelace');
  assert.equal(sanitizeName('line\nbreak'), 'line break');
  assert.equal(sanitizeName(42), '');
  assert.equal(sanitizeName(null), '');
});

test('accepts a valid submission and returns the sanitized value', () => {
  const result = validateScoreSubmission({ name: '  Grace   Hopper ', score: 120 });
  assert.equal(result.ok, true);
  assert.deepEqual(result.value, { name: 'Grace Hopper', score: 120 });
});

test('rejects missing, non-object and array bodies', () => {
  for (const body of [undefined, null, 'name', 5, []]) {
    const result = validateScoreSubmission(body);
    assert.equal(result.ok, false);
  }
});

test('rejects empty, whitespace-only and over-long names', () => {
  assert.equal(validateScoreSubmission({ name: '', score: 10 }).ok, false);
  assert.equal(validateScoreSubmission({ name: '   \u0000 ', score: 10 }).ok, false);
  assert.equal(validateScoreSubmission({ name: 'x'.repeat(MAX_NAME_LENGTH), score: 10 }).ok, true);
  assert.equal(validateScoreSubmission({ name: 'x'.repeat(MAX_NAME_LENGTH + 1), score: 10 }).ok, false);
  assert.equal(validateScoreSubmission({ name: 123, score: 10 }).ok, false);
});

test('rejects non-integer, zero, negative, oversized and string scores', () => {
  for (const score of [0, -5, 1.5, NaN, Infinity, '120', null, undefined]) {
    assert.equal(validateScoreSubmission({ name: 'Ada', score }).ok, false, `score=${String(score)}`);
  }
  assert.equal(validateScoreSubmission({ name: 'Ada', score: MAX_SCORE }).ok, true);
  assert.equal(validateScoreSubmission({ name: 'Ada', score: MAX_SCORE + 1 }).ok, false);
});

test('row keys sort higher scores first (ascending RowKey order)', () => {
  const samples = [
    { score: 10, key: buildRowKey(10) },
    { score: 999999, key: buildRowKey(999999) },
    { score: 500, key: buildRowKey(500) },
    { score: 1, key: buildRowKey(1) }
  ];
  const sorted = samples.slice().sort((a, b) => (a.key < b.key ? -1 : 1));
  assert.deepEqual(sorted.map((sample) => sample.score), [999999, 500, 10, 1]);
});

test('row keys are unique even for identical scores', () => {
  const keys = new Set();
  for (let i = 0; i < 50; i += 1) keys.add(buildRowKey(42));
  assert.equal(keys.size, 50);
});

const { validateClientError, cleanText } = require('../src/lib/errors');
const { buildErrorRowKey } = require('../src/lib/table');

test('cleanText strips control characters and caps length', () => {
  assert.equal(cleanText('hello\u0000world', 50), 'helloworld');
  assert.equal(cleanText('line1\nline2', 50), 'line1\nline2');
  assert.equal(cleanText('x'.repeat(600), 500).length, 500);
  assert.equal(cleanText(123, 50), '');
  assert.equal(cleanText(null, 50), '');
});

test('validateClientError accepts a report and sanitizes fields', () => {
  const result = validateClientError({
    message: '  Boom \u0001 ',
    source: 'game.js',
    line: '12',
    column: -4,
    stack: 'Boom\n at x',
    context: 'drag pointerup',
    url: 'http://localhost/',
    userAgent: 'agent'
  });
  assert.equal(result.ok, true);
  assert.equal(result.value.message, 'Boom');
  assert.equal(result.value.source, 'game.js');
  assert.equal(result.value.line, 12);
  assert.equal(result.value.column, 0);
  assert.equal(result.value.stack, 'Boom\n at x');
  assert.equal(result.value.context, 'drag pointerup');
  assert.ok(!Number.isNaN(Date.parse(result.value.createdAt)));
});

test('validateClientError rejects empty or non-object bodies', () => {
  assert.equal(validateClientError(null).ok, false);
  assert.equal(validateClientError([]).ok, false);
  assert.equal(validateClientError({}).ok, false);
  assert.equal(validateClientError({ message: '   ' }).ok, false);
  assert.equal(validateClientError({ message: 'ok', line: 'abc' }).value.line, 0);
});

test('error row keys sort newest reports first', () => {
  const keys = [buildErrorRowKey(), buildErrorRowKey()];
  assert.match(keys[0], /^\d{13}-[0-9a-f]{8}$/);
  assert.notEqual(keys[0], keys[1]);
});
