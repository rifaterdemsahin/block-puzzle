'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

const TOP_N = 10;
const MAX_STORED_SCORES = 200;
const MAX_STORED_ERRORS = 100;

function compareScores(a, b) {
  return b.score - a.score || String(a.createdAt).localeCompare(String(b.createdAt));
}

function toPublicScore(entry) {
  return { name: entry.name, score: entry.score, createdAt: entry.createdAt };
}

function toPublicError(entry) {
  return {
    id: entry.id,
    message: entry.message,
    source: entry.source || '',
    line: entry.line || 0,
    column: entry.column || 0,
    stack: entry.stack || '',
    context: entry.context || '',
    url: entry.url || '',
    userAgent: entry.userAgent || '',
    createdAt: entry.createdAt
  };
}

/**
 * In-memory store used by the Fly.io server when no Azure Storage connection
 * string is configured. If `dataFile` is provided (Fly volume), the leaderboard
 * and recent client errors are persisted to a JSON file so they survive restarts.
 */
function createMemoryStore(options = {}) {
  const dataFile = options.dataFile || '';
  const state = { highscores: [], errors: [] };

  if (dataFile) {
    try {
      const parsed = JSON.parse(fs.readFileSync(dataFile, 'utf8'));
      if (parsed && Array.isArray(parsed.highscores)) state.highscores = parsed.highscores;
      if (parsed && Array.isArray(parsed.errors)) state.errors = parsed.errors;
    } catch (error) {
      if (error.code !== 'ENOENT') {
        console.error('[store] Could not read data file, starting empty:', error.message);
      }
    }
  }

  function persist() {
    if (!dataFile) return;
    try {
      fs.mkdirSync(path.dirname(dataFile), { recursive: true });
      const tmpFile = dataFile + '.tmp';
      fs.writeFileSync(tmpFile, JSON.stringify(state));
      fs.renameSync(tmpFile, dataFile);
    } catch (error) {
      console.error('[store] Failed to persist data file:', error.message);
    }
  }

  const store = {
    mode: dataFile ? 'disk' : 'memory',

    async listTopScores() {
      return state.highscores
        .slice()
        .sort(compareScores)
        .slice(0, TOP_N)
        .map(toPublicScore);
    },

    async saveScore(entry) {
      state.highscores.push({
        name: entry.name,
        score: entry.score,
        createdAt: new Date().toISOString()
      });
      state.highscores.sort(compareScores);
      if (state.highscores.length > MAX_STORED_SCORES) {
        state.highscores.length = MAX_STORED_SCORES;
      }
      persist();
      return store.listTopScores();
    },

    async logClientError(entry) {
      const record = {
        id: randomUUID(),
        message: entry.message,
        source: entry.source || '',
        line: entry.line || 0,
        column: entry.column || 0,
        stack: entry.stack || '',
        context: entry.context || '',
        url: entry.url || '',
        userAgent: entry.userAgent || '',
        createdAt: entry.createdAt || new Date().toISOString()
      };
      state.errors.unshift(record);
      if (state.errors.length > MAX_STORED_ERRORS) {
        state.errors.length = MAX_STORED_ERRORS;
      }
      persist();
      return toPublicError(record);
    },

    async listClientErrors(limit = 50) {
      const cap = Math.min(Math.max(1, Number(limit) || 50), MAX_STORED_ERRORS);
      return state.errors.slice(0, cap).map(toPublicError);
    }
  };

  return store;
}

module.exports = { createMemoryStore };
