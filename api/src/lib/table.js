'use strict';

const { randomUUID } = require('node:crypto');
const { TableClient, odata } = require('@azure/data-tables');
const { MAX_SCORE } = require('./validation');

const TABLE_NAME = process.env.HIGHSCORES_TABLE_NAME || 'highscores';
const ERRORS_TABLE_NAME = process.env.CLIENT_ERRORS_TABLE_NAME || 'clienterrors';
const PARTITION_KEY = 'leaderboard';
const ERRORS_PARTITION_KEY = 'errors';
const TOP_N = 10;
const MAX_CLIENT_ERRORS = 100;
const ROW_KEY_SCORE_WIDTH = String(MAX_SCORE).length;
const ROW_KEY_TIME_WIDTH = 13;
const MAX_TIME = 9999999999999;

let cachedClient = null;
let cachedErrorsClient = null;
const tablesEnsured = new WeakSet();

function getConnectionString() {
  return process.env.AZURE_STORAGE_CONNECTION_STRING || process.env.AzureWebJobsStorage || '';
}

function hasStorageConfig() {
  return Boolean(getConnectionString());
}

function createClient(tableName) {
  const connectionString = getConnectionString();
  if (!connectionString) {
    throw new Error('AZURE_STORAGE_CONNECTION_STRING is not configured.');
  }
  return TableClient.fromConnectionString(connectionString, tableName);
}

function getTableClient() {
  if (!cachedClient) cachedClient = createClient(TABLE_NAME);
  return cachedClient;
}

function getErrorsTableClient() {
  if (!cachedErrorsClient) cachedErrorsClient = createClient(ERRORS_TABLE_NAME);
  return cachedErrorsClient;
}

function resetTableClient() {
  cachedClient = null;
  cachedErrorsClient = null;
}

async function ensureTable(client) {
  if (tablesEnsured.has(client)) return;

  try {
    await client.createTable();
  } catch (error) {
    if (error.statusCode !== 409 && error.code !== 'TableAlreadyExists') {
      throw error;
    }
  }

  tablesEnsured.add(client);
}

/**
 * RowKey = inverted, zero-padded score + timestamp + random suffix.
 *
 * Azure Table Storage returns entities ordered by PartitionKey, then RowKey ascending.
 * Because the score is inverted, the first 10 entities of the "leaderboard" partition are
 * exactly the top 10 scores, so loading the leaderboard never scans the whole table.
 */
function buildRowKey(score) {
  const invertedScore = String(MAX_SCORE - score).padStart(ROW_KEY_SCORE_WIDTH, '0');
  const timestamp = Date.now().toString().padStart(ROW_KEY_TIME_WIDTH, '0');
  return `${invertedScore}-${timestamp}-${randomUUID().slice(0, 8)}`;
}

/**
 * Same trick for client errors: an inverted timestamp as RowKey prefix means the
 * newest error reports are the first entities returned.
 */
function buildErrorRowKey() {
  const invertedTime = String(MAX_TIME - Date.now()).padStart(ROW_KEY_TIME_WIDTH, '0');
  return `${invertedTime}-${randomUUID().slice(0, 8)}`;
}

function toScoreEntry(entity) {
  const createdAt = entity.createdAt instanceof Date ? entity.createdAt.toISOString() : entity.createdAt;
  return {
    name: String(entity.name || 'Player'),
    score: Number(entity.score) || 0,
    createdAt: typeof createdAt === 'string' ? createdAt : ''
  };
}

async function listTopScores() {
  const client = getTableClient();
  await ensureTable(client);

  const top = [];
  const pages = client
    .listEntities({
      queryOptions: {
        filter: odata`PartitionKey eq ${PARTITION_KEY}`,
        select: ['name', 'score', 'createdAt']
      }
    })
    .byPage({ maxPageSize: 25 });

  for await (const page of pages) {
    for (const entity of page) {
      top.push(toScoreEntry(entity));
      if (top.length >= TOP_N) break;
    }
    if (top.length >= TOP_N) break;
  }

  return top.slice(0, TOP_N);
}

async function saveScore({ name, score }) {
  const client = getTableClient();
  await ensureTable(client);

  await client.createEntity({
    partitionKey: PARTITION_KEY,
    rowKey: buildRowKey(score),
    name,
    score,
    createdAt: new Date().toISOString()
  });

  return listTopScores();
}

async function logClientError(entry) {
  const client = getErrorsTableClient();
  await ensureTable(client);

  await client.createEntity({
    partitionKey: ERRORS_PARTITION_KEY,
    rowKey: buildErrorRowKey(),
    message: entry.message,
    source: entry.source || '',
    line: entry.line || 0,
    column: entry.column || 0,
    stack: entry.stack || '',
    context: entry.context || '',
    url: entry.url || '',
    userAgent: entry.userAgent || '',
    createdAt: entry.createdAt || new Date().toISOString()
  });
}

async function listClientErrors(limit = 50) {
  const client = getErrorsTableClient();
  await ensureTable(client);

  const cap = Math.min(Math.max(1, Number(limit) || 50), MAX_CLIENT_ERRORS);
  const errors = [];
  const pages = client
    .listEntities({
      queryOptions: {
        filter: odata`PartitionKey eq ${ERRORS_PARTITION_KEY}`,
        select: ['message', 'source', 'line', 'column', 'stack', 'context', 'url', 'userAgent', 'createdAt']
      }
    })
    .byPage({ maxPageSize: cap });

  for await (const page of pages) {
    for (const entity of page) {
      errors.push({
        message: String(entity.message || ''),
        source: String(entity.source || ''),
        line: Number(entity.line) || 0,
        column: Number(entity.column) || 0,
        stack: String(entity.stack || ''),
        context: String(entity.context || ''),
        url: String(entity.url || ''),
        userAgent: String(entity.userAgent || ''),
        createdAt: typeof entity.createdAt === 'string' ? entity.createdAt : ''
      });
      if (errors.length >= cap) break;
    }
    if (errors.length >= cap) break;
  }

  return errors;
}

module.exports = {
  TABLE_NAME,
  ERRORS_TABLE_NAME,
  PARTITION_KEY,
  ERRORS_PARTITION_KEY,
  TOP_N,
  MAX_CLIENT_ERRORS,
  getTableClient,
  getErrorsTableClient,
  hasStorageConfig,
  resetTableClient,
  buildRowKey,
  buildErrorRowKey,
  listTopScores,
  saveScore,
  logClientError,
  listClientErrors
};
