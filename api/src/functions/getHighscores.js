'use strict';

const { app } = require('@azure/functions');
const { listTopScores, hasStorageConfig } = require('../lib/table');

app.http('getHighscores', {
  methods: ['GET'],
  authLevel: 'anonymous',
  route: 'highscores',
  handler: async (request, context) => {
    if (!hasStorageConfig()) {
      context.error('AZURE_STORAGE_CONNECTION_STRING is not configured.');
      return {
        status: 503,
        jsonBody: { error: 'Leaderboard storage is not configured.' }
      };
    }

    try {
      const scores = await listTopScores();
      return {
        status: 200,
        headers: { 'Cache-Control': 'no-store' },
        jsonBody: scores
      };
    } catch (error) {
      context.error('Failed to load high scores.', error);
      return {
        status: 500,
        jsonBody: { error: 'Failed to load high scores.' }
      };
    }
  }
});
