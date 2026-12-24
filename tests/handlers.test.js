import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handleMessage } from '../cloudflare/src/handlers.js';

function makeStore() {
  const settings = new Map([
    ['admin_ids', JSON.stringify([1])],
    ['channel_id', JSON.stringify(-1)],
    ['auto_publish', JSON.stringify(true)],
    ['last_scan', JSON.stringify({
      time: '2026-12-24T16:05:00.000Z',
      mode: 'scheduled',
      inserted: 1,
      errors: [],
      sources: ['wfwitness'],
      sourceStats: {
        wfwitness: { name: 'wfwitness', fetched: 12, inserted: 5, duplicates: 7, errors: 0, lastScanAt: '2026-12-24T16:05:00.000Z', lastScanFetched: 3, lastScanInserted: 1 },
      },
    })],
  ]);
  return {
    getSetting: async (key, fallback = null) => settings.has(key) ? JSON.parse(settings.get(key)) : fallback,
    getSources: async () => [{ id: 'wfwitness', name: 'wfwitness', priority: 100, active: true }],
    listItems: async () => [{ sourceId: 'wfwitness', status: 'published' }],
    getScanLock: async () => null,
  };
}

test('admin /sourcestats command renders per-source fetch and queue statistics', async () => {
  const sent = [];
  const tg = async (method, params) => {
    sent.push({ method, params });
    return {};
  };
  await handleMessage(makeStore(), tg, {}, { chat: { id: 1 }, from: { id: 1 }, text: '/sourcestats' });
  assert.equal(sent.length, 1);
  assert.equal(sent[0].method, 'sendMessage');
  assert.ok(sent[0].params.text.includes('Source fetch statistics'));
  assert.ok(sent[0].params.text.includes('wfwitness (wfwitness) | Fetched 12'));
  assert.ok(sent[0].params.text.includes('1 published'));
});

test('/status includes the tracked source-fetch total', async () => {
  const sent = [];
  const tg = async (method, params) => {
    sent.push({ method, params });
    return {};
  };
  await handleMessage(makeStore(), tg, {}, { chat: { id: 1 }, from: { id: 1 }, text: '/status' });
  assert.equal(sent.length, 1);
  assert.ok(sent[0].params.text.includes('Tracked fetches: 12'));
  assert.ok(sent[0].params.text.includes('/sourcestats'));
});
