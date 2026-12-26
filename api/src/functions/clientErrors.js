'use strict';

const { app } = require('@azure/functions');
const { hasStorageConfig, logClientError, listClientErrors } = require('../lib/table');
const { validateClientError } = require('../lib/errors');

const MAX_LIMIT = 100;

app.http('clientErrors', {
  methods: ['GET', 'POST'],
  authLevel: 'anonymous',
  route: 'client-errors',
  handler: async (request, context) => {
    if (request.method === 'POST') {
      let body;
      try {
        body = await request.json();
      } catch (error) {
        return { status: 400, jsonBody: { error: 'Request body must be valid JSON.' } };
      }

      const validation = validateClientError(body);
      if (!validation.ok) {
        return { status: 400, jsonBody: { error: validation.error } };
      }

      context.log('client error reported', validation.value);

      if (!hasStorageConfig()) {
        return { status: 200, jsonBody: { ok: true, stored: false } };
      }

      try {
        await logClientError(validation.value);
        return { status: 200, jsonBody: { ok: true, stored: true } };
      } catch (error) {
        context.error('Failed to store client error.', error);
        return { status: 200, jsonBody: { ok: true, stored: false } };
      }
    }

    const token = process.env.ERRORS_ADMIN_TOKEN || '';
    if (token) {
      const provided = request.headers.get('x-admin-token') || '';
      if (provided !== token) {
        return { status: 401, jsonBody: { error: 'Unauthorized. Send the x-admin-token header.' } };
      }
    }

    if (!hasStorageConfig()) {
      return { status: 503, jsonBody: { error: 'Error storage is not configured.' } };
    }

    const requested = Number(request.query.get('limit'));
    const limit = Math.min(Math.max(1, Number.isFinite(requested) && requested > 0 ? Math.floor(requested) : 50), MAX_LIMIT);

    try {
      const errors = await listClientErrors(limit);
      return { status: 200, headers: { 'Cache-Control': 'no-store' }, jsonBody: { count: errors.length, storage: 'azure-table', errors } };
    } catch (error) {
      context.error('Failed to load client errors.', error);
      return { status: 500, jsonBody: { error: 'Failed to load client errors.' } };
    }
  }
});
