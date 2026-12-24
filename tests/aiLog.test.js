import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AI_LOG_DEFAULT_LIMIT, buildAiLog, summarizeAiUsage } from '../tgcloud/lib/aiLog.js';

const items = [
  {
    id: 1,
    title: 'Original one',
    post: '📈 <b>First AI headline</b>',
    status: 'published',
    createdAt: '2026-12-20T10:00:00.000Z',
    publishedAt: '2026-12-20T11:00:00.000Z',
    sourceId: 'bbc-persian',
    sourceName: 'BBC Persian',
    sourceLabel: 'BBC فارسی',
    url: 'https://www.bbc.com/persian/article-one',
    importance: 'high',
    retries: 1,
    imageUrl: 'https://www.bbc.com/image-one.jpg',
    ai: { provider: 'groq', model: 'model-a', generatedAt: '2026-12-20T10:00:00.000Z' },
  },
  {
    id: 2,
    title: 'Original two',
    post: '🚨 <b>Second AI headline</b>',
    status: 'draft',
    createdAt: '2026-12-22T10:00:00.000Z',
    sourceId: 'zoomit',
    sourceName: 'Zoomit',
    sourceLabel: 'زومیت',
    url: 'https://www.zoomit.ir/original-two/',
    importance: 'medium',
    retries: 0,
    videoFileId: 'video-1',
    ai: { provider: 'gemini', model: 'model-b', generatedAt: '2026-12-22T10:00:00.000Z' },
  },
  {
    id: 3,
    title: 'Original three',
    post: 'Third AI headline',
    status: 'rejected',
    createdAt: '2026-12-21T10:00:00.000Z',
    sourceId: 'irna',
    sourceName: 'IRNA',
    sourceLabel: 'ایرنا',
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

test('buildAiLog shows readable attribution, generation details, and model totals', () => {
  const log = buildAiLog(items, 10);
  assert.ok(log.includes('groq / model-a — 2 total'));
  assert.ok(log.includes('✅ 1 published'));
  assert.ok(log.includes('❌ 1 rejected'));
  assert.ok(log.includes('1) 📝 #2 — Draft'));
  assert.ok(log.includes('Headline: 🚨 Second AI headline'));
  assert.ok(log.includes('Source: زومیت (zoomit)'));
  assert.ok(log.includes('AI: gemini / model-b'));
  assert.ok(log.includes('Original: Original two'));
  assert.ok(log.includes('Link: https://www.zoomit.ir/original-two/'));
  assert.ok(log.includes('Time: 2026-12-22 13:30 Tehran'));
  assert.ok(log.includes('Importance: medium | Retries: 0'));
  assert.ok(log.includes('Media: video'));
  assert.ok(log.includes('Source: BBC فارسی (bbc-persian)'));
  assert.ok(log.includes('Published: 2026-12-20 14:30 Tehran'));
  assert.ok(log.includes('Importance: high | Retries: 1'));
  assert.ok(log.includes('Media: photo'));
  assert.ok(!log.includes('<b>'));
  assert.ok(log.indexOf('#2') < log.indexOf('#3'));
  assert.ok(log.indexOf('#3') < log.indexOf('#1'));
  assert.ok(!log.includes('Legacy item'));
  assert.ok(log.includes('1 older item(s) without AI metadata were omitted.'));
});

test('AI log prefers the media type that actually published', () => {
  const log = buildAiLog([{ ...items[0], publishedMedia: 'text' }], 1);
  assert.ok(log.includes('Media: text'));
  assert.ok(!log.includes('Media: photo'));
});

test('buildAiLog defaults to five recent generations and reports the omitted count', () => {
  const many = Array.from({ length: 8 }, (_, index) => ({
    id: index + 1,
    title: `Original ${index + 1}`,
    post: `Headline ${index + 1}`,
    status: 'draft',
    createdAt: `2026-12-${String(index + 1).padStart(2, '0')}T10:00:00.000Z`,
    ai: { provider: 'groq', model: 'model-a', generatedAt: `2026-12-${String(index + 1).padStart(2, '0')}T10:00:00.000Z` },
  }));
  const log = buildAiLog(many);
  assert.equal(AI_LOG_DEFAULT_LIMIT, 5);
  assert.ok(log.includes('#8'));
  assert.ok(log.includes('#4'));
  assert.ok(!log.includes('#3'));
  assert.ok(log.includes('… Showing 5 of 8 recent generations.'));
});

test('buildAiLog keeps long output within Telegram message limits', () => {
  const longItems = Array.from({ length: 10 }, (_, index) => ({
    id: index + 1,
    title: `Original ${'x'.repeat(200)}`,
    post: `Headline ${'y'.repeat(200)}`,
    status: 'draft',
    sourceId: `source-${index}`,
    sourceName: `Source ${'z'.repeat(100)}`,
    url: `https://example.com/${'u'.repeat(200)}`,
    createdAt: '2026-12-24T10:00:00.000Z',
    ai: { provider: 'openrouter', model: `model-${'m'.repeat(100)}`, generatedAt: '2026-12-24T10:00:00.000Z' },
  }));
  const log = buildAiLog(longItems, 10);
  assert.ok(log.length <= 3900);
});

test('buildAiLog handles items without AI metadata', () => {
  assert.ok(buildAiLog([]).includes('No AI metadata yet'));
  assert.ok(buildAiLog([{ id: 1, title: 'Legacy' }]).includes('No AI metadata yet'));
});
