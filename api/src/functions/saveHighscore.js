'use strict';

const { app } = require('@azure/functions');
const { saveScore, hasStorageConfig } = require('../lib/table');
const { validateScoreSubmission } = require('../lib/validation');

app.http('saveHighscore', {
  methods: ['POST'],
  authLevel: 'anonymous',
  route: 'highscores',
  handler: async (request, context) => {
    let body;
    try {
      body = await request.json();
    } catch (error) {
      return {
        status: 400,
        jsonBody: { error: 'Request body must be valid JSON.' }
      };
    }

    const validation = validateScoreSubmission(body);
    if (!validation.ok) {
      return {
        status: 400,
        jsonBody: { error: validation.error }
      };
    }

    if (!hasStorageConfig()) {
      context.error('AZURE_STORAGE_CONNECTION_STRING is not configured.');
      return {
        status: 503,
        jsonBody: { error: 'Leaderboard storage is not configured.' }
      };
    }

    try {
      const leaderboard = await saveScore(validation.value);
      return {
        status: 200,
        headers: { 'Cache-Control': 'no-store' },
        jsonBody: leaderboard
      };
    } catch (error) {
      context.error('Failed to save high score.', error);
      return {
        status: 500,
        jsonBody: { error: 'Failed to save high score.' }
      };
    }
  }
});
