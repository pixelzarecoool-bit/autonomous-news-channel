import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildSourceStatsReport, finalizeSourceStats, totalSourceFetches } from '../tgcloud/lib/sourceStats.js';

test('source statistics accumulate fetch outcomes without mutating the previous ledger', () => {
  const previous = {
    alpha: { fetched: 5, inserted: 2, duplicates: 3, errors: 1, lastScanAt: '2026-12-24T10:00:00.000Z' },
  };
  const current = {
    alpha: { fetched: 4, inserted: 1, duplicates: 3, errors: 0, error: null },
    beta: { fetched: 2, inserted: 2, duplicates: 0, errors: 1, error: 'HTTP 500' },
  };
  const result = finalizeSourceStats(previous, current, [{ id: 'alpha', name: 'Alpha' }, { id: 'beta', name: 'Beta' }], '2026-12-24T11:00:00.000Z');
  assert.equal(previous.alpha.fetched, 5);
  assert.equal(result.alpha.fetched, 9);
  assert.equal(result.alpha.inserted, 3);
  assert.equal(result.alpha.duplicates, 6);
  assert.equal(result.alpha.errors, 1);
  assert.equal(result.alpha.lastScanFetched, 4);
  assert.equal(result.alpha.lastError, null);
  assert.equal(result.beta.fetched, 2);
  assert.equal(result.beta.lastError, 'HTTP 500');
  assert.equal(totalSourceFetches(result), 11);
});

test('source statistics report includes fetch totals, queue outcomes, and errors', () => {
  const stats = {
    alpha: { name: 'Alpha', fetched: 9, inserted: 3, duplicates: 6, errors: 1, lastScanAt: '2026-12-24T11:00:00.000Z', lastScanFetched: 4, lastScanInserted: 1 },
    beta: { name: 'Beta', fetched: 2, inserted: 2, duplicates: 0, errors: 1, lastScanAt: '2026-12-24T11:00:00.000Z', lastError: 'HTTP 500' },
  };
  const report = buildSourceStatsReport(stats, [
    { id: 'alpha', name: 'Alpha', priority: 100, active: true },
    { id: 'beta', name: 'Beta', priority: 50, active: true },
  ], [
    { sourceId: 'alpha', status: 'published' },
    { sourceId: 'alpha', status: 'draft' },
    { sourceId: 'beta', status: 'new' },
    { sourceId: 'forward', status: 'published' },
  ]);
  assert.ok(report.includes('Total fetched: 11'));
  assert.ok(report.includes('Alpha (alpha) | Fetched 9 | New 3 | Dup 6 | Err 1'));
  assert.ok(report.includes('Queue: 0 new | 1 draft | 1 published'));
  assert.ok(report.includes('Beta (beta)'));
  assert.ok(report.includes('Error: HTTP 500'));
  assert.ok(report.includes('Forwarded posts (forward)'));
  assert.ok(report.includes('Tehran'));
});

test('source statistics report handles an empty ledger', () => {
  const report = buildSourceStatsReport({}, [], []);
  assert.ok(report.includes('Total fetched: 0'));
  assert.ok(report.includes('No sources tracked yet'));
});
