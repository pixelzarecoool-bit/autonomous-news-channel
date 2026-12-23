import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isStaleItem } from '../tgcloud/lib/items.js';
import { DEFAULTS } from '../tgcloud/lib/config.js';
import { cleanupStaleItems } from '../cloudflare/src/processor.js';

const now = Date.parse('2026-12-23T12:00:00.000Z');
const oldDate = '2026-12-19T12:00:00.000Z';

test('isStaleItem removes only unapproved items at least three days old', () => {
  for (const status of ['new', 'draft', 'failed', 'rejected']) {
    assert.equal(isStaleItem({ status, createdAt: oldDate }, now, DEFAULTS.staleItemMaxAgeMs), true);
  }
  assert.equal(isStaleItem({ status: 'draft', createdAt: '2026-12-20T12:00:00.000Z' }, now, DEFAULTS.staleItemMaxAgeMs), true);
  assert.equal(isStaleItem({ status: 'published', createdAt: oldDate }, now, DEFAULTS.staleItemMaxAgeMs), false);
  assert.equal(isStaleItem({ status: 'draft', createdAt: '2026-12-22T12:00:00.000Z' }, now, DEFAULTS.staleItemMaxAgeMs), false);
  assert.equal(isStaleItem({ status: 'draft' }, now, DEFAULTS.staleItemMaxAgeMs), false);
});

test('cleanupStaleItems deletes stale unapproved items and preserves the rest', async () => {
  const items = [
    { id: 1, guid: 'old-draft', status: 'draft', createdAt: oldDate },
    { id: 2, guid: 'published', status: 'published', createdAt: oldDate },
    { id: 3, guid: 'recent', status: 'new', createdAt: '2026-12-22T12:00:00.000Z' },
    { id: 4, guid: 'old-failed', status: 'failed', createdAt: oldDate },
    { id: 5, status: 'draft' },
  ];
  const deleted = [];
  const settings = [];
  const store = {
    listItems: async () => items,
    deleteItem: async (id) => deleted.push(id),
    setSetting: async (key, value) => settings.push([key, value]),
  };
  assert.equal(await cleanupStaleItems(store, now), 2);
  assert.deepEqual(deleted, [1, 4]);
  assert.deepEqual(settings, [['expired:old-draft', true], ['expired:old-failed', true]]);
});
