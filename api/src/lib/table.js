'use strict';

const { randomUUID } = require('node:crypto');
const { TableClient, odata } = require('@azure/data-tables');
const { MAX_SCORE } = require('./validation');

const TABLE_NAME = process.env.HIGHSCORES_TABLE_NAME || 'highscores';
const PARTITION_KEY = 'leaderboard';
const TOP_N = 10;
const ROW_KEY_SCORE_WIDTH = String(MAX_SCORE).length;

let cachedClient = null;
const tablesEnsured = new WeakSet();

function getConnectionString() {
  return process.env.AZURE_STORAGE_CONNECTION_STRING || process.env.AzureWebJobsStorage || '';
}

function hasStorageConfig() {
  return Boolean(getConnectionString());
}

function getTableClient() {
  if (cachedClient) return cachedClient;

  const connectionString = getConnectionString();
  if (!connectionString) {
    throw new Error('AZURE_STORAGE_CONNECTION_STRING is not configured.');
  }

  cachedClient = TableClient.fromConnectionString(connectionString, TABLE_NAME);
  return cachedClient;
}

function resetTableClient() {
  cachedClient = null;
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
  const timestamp = Date.now().toString().padStart(13, '0');
  return `${invertedScore}-${timestamp}-${randomUUID().slice(0, 8)}`;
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

module.exports = {
  TABLE_NAME,
  PARTITION_KEY,
  TOP_N,
  getTableClient,
  hasStorageConfig,
  resetTableClient,
  buildRowKey,
  listTopScores,
  saveScore
};
