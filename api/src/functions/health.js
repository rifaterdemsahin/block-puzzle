'use strict';

const { app } = require('@azure/functions');
const { hasStorageConfig } = require('../lib/table');

app.http('health', {
  methods: ['GET'],
  authLevel: 'anonymous',
  route: 'health',
  handler: async () => ({
    status: 200,
    headers: { 'Cache-Control': 'no-store' },
    jsonBody: {
      status: 'ok',
      service: 'block-puzzle-ad-free',
      storage: hasStorageConfig() ? 'azure-table' : 'not-configured',
      time: new Date().toISOString()
    }
  })
});
