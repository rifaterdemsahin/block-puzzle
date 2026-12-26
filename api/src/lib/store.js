'use strict';

const table = require('./table');
const { createMemoryStore } = require('./memory-store');

/**
 * Picks the persistence backend for the standalone server:
 *   1. Azure Table Storage when AZURE_STORAGE_CONNECTION_STRING is configured
 *   2. Otherwise a JSON-file backed store (when DATA_FILE is set, e.g. a Fly volume)
 *   3. Otherwise a plain in-memory store
 */
function createStore() {
  if (table.hasStorageConfig()) {
    return {
      mode: 'azure-table',
      listTopScores: () => table.listTopScores(),
      saveScore: (entry) => table.saveScore(entry),
      logClientError: (entry) => table.logClientError(entry),
      listClientErrors: (limit) => table.listClientErrors(limit)
    };
  }

  return createMemoryStore({ dataFile: process.env.DATA_FILE || '' });
}

module.exports = { createStore };
