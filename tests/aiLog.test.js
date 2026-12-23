import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildAiLog, summarizeAiUsage } from '../tgcloud/lib/aiLog.js';

const items = [
  {
    id: 1,
    title: 'Original one',
    post: '📈 <b>First AI headline</b>',
    status: 'published',
    createdAt: '2026-12-20T10:00:00.000Z',
    ai: { provider: 'groq', model: 'model-a', generatedAt: '2026-12-20T10:00:00.000Z' },
  },
  {
    id: 2,
    title: 'Original two',
    post: '🚨 <b>Second AI headline</b>',
    status: 'draft',
    createdAt: '2026-12-22T10:00:00.000Z',
    ai: { provider: 'gemini', model: 'model-b', generatedAt: '2026-12-22T10:00:00.000Z' },
  },
  {
    id: 3,
    title: 'Original three',
    post: 'Third AI headline',
    status: 'rejected',
    createdAt: '2026-12-21T10:00:00.000Z',
    ai: { provider: 'groq', model: 'model-a', generatedAt: '2026-12-21T10:00:00.000Z' },
  },
  { id: 4, title: 'Legacy item', status: 'draft', createdAt: '2026-12-23T10:00:00.000Z' },
];

test('summarizeAiUsage groups provider and model outcomes', () => {
  const stats = summarizeAiUsage(items);
  assert.equal(stats.length, 2);
  assert.equal(stats[0].key, 'groq / model-a');
  assert.equal(stats[0].total, 2);
  assert.equal(stats[0].published, 1);
  assert.equal(stats[0].rejected, 1);
  assert.equal(stats[1].key, 'gemini / model-b');
  assert.equal(stats[1].draft, 1);
});

test('buildAiLog shows recent AI headlines and provider/model totals', () => {
  const log = buildAiLog(items, 10);
  assert.ok(log.includes('groq / model-a — 2 total'));
  assert.ok(log.includes('✅ 1 published'));
  assert.ok(log.includes('❌ 1 rejected'));
  assert.ok(log.includes('#2 — gemini / model-b'));
  assert.ok(log.includes('Second AI headline'));
  assert.ok(!log.includes('<b>'));
  assert.ok(log.indexOf('#2') < log.indexOf('#1'));
  assert.ok(!log.includes('Legacy item'));
});

test('buildAiLog handles items without AI metadata', () => {
  assert.ok(buildAiLog([]).includes('No AI metadata yet'));
  assert.ok(buildAiLog([{ id: 1, title: 'Legacy' }]).includes('No AI metadata yet'));
});
