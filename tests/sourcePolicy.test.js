import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULTS, DEFAULT_SOURCES, reconcileSources, SOURCE_PRESET_VERSION } from '../tgcloud/lib/config.js';
import {
  classifyUrgentReport,
  selectPendingItems,
  selectPendingItemsRoundRobin,
  selectSourceBatch,
  shouldAutoPublish,
  triageItem,
} from '../tgcloud/lib/sourcePolicy.js';
import { normalizeUrgentPost } from '../tgcloud/lib/format.js';

const telegramSource = { id: 'telegram', urgentReports: true, reviewMode: 'auto_important', priority: 100 };
const selectiveSource = { id: 'selective', urgentReports: true, requireBeatKeywords: true, reviewMode: 'important_only', priority: 90, maxPerScan: 1 };

test('default sources prioritize Telegram and retain one low-priority Iranian feed', () => {
  const wf = DEFAULT_SOURCES.find((source) => source.id === 'wfwitness');
  assert.ok(wf.priority > 90);
  assert.equal(wf.urgentReports, true);
  for (const id of ['vahidonline', 'aljazeera', 'middle-east-eye']) {
    assert.ok(!DEFAULT_SOURCES.some((source) => source.id === id), id);
  }
  const iranianSources = DEFAULT_SOURCES.filter((source) => ['irna', 'isna', 'hamshahri', 'tabnak'].includes(source.id));
  assert.deepEqual(iranianSources.map((source) => source.id), ['irna']);
  assert.equal(iranianSources[0].reviewMode, 'admin_review');
  assert.ok(iranianSources[0].priority < 50);
});

test('source migration adds presets and retires old Iranian feeds without touching empty lists', () => {
  const migrated = reconcileSources([
    { id: 'isna', name: 'ISNA', active: true },
    { id: 'custom', name: 'Custom', active: true },
  ]);
  assert.equal(migrated.changed, true);
  assert.ok(!migrated.sources.some((source) => source.id === 'isna'));
  assert.ok(migrated.sources.some((source) => source.id === 'custom'));
  for (const id of ['wfwitness', 'guardian-world', 'euronews', 'nyt-world', 'axios', 'irna']) {
    assert.ok(migrated.sources.some((source) => source.id === id), id);
  }
  for (const id of ['vahidonline', 'aljazeera', 'middle-east-eye']) {
    assert.ok(!migrated.sources.some((source) => source.id === id), id);
  }
  assert.equal(reconcileSources(migrated.sources).changed, false);
  assert.deepEqual(reconcileSources([]), { sources: [], changed: false });
  assert.equal(SOURCE_PRESET_VERSION, 3);
});

test('scheduled scan defaults cover all sources with bounded per-feed items', () => {
  assert.equal(DEFAULTS.scanCron, '*/5 * * * *');
  assert.equal(DEFAULTS.scheduledSourcesPerScan, null);
  assert.equal(DEFAULTS.scheduledFeedItemLimit, 1);
  assert.equal(DEFAULTS.telegramFeedItemLimit, 3);
  assert.equal(DEFAULTS.scheduledPendingPerScan, 3);
});

test('urgent classifier catches short Persian incident reports without a report keyword', () => {
  const item = { content: 'انفجار شدید در شهر مرزی؛ مردم در محل هستند' };
  assert.deepEqual(classifyUrgentReport(item, telegramSource), { type: 'report' });
  assert.deepEqual(classifyUrgentReport({ content: 'شایعه انفجار در جزیره؛ حاکی از حمله است' }, telegramSource), { type: 'rumor' });
  assert.equal(classifyUrgentReport({ content: 'یک خبر عادی درباره فناوری' }, telegramSource), null);
  assert.equal(classifyUrgentReport({ content: 'انفجار\n' + 'متن طولانی\n'.repeat(20) }, telegramSource), null);
});

test('multi-paragraph Telegram posts are not forced into urgent one-line format', () => {
  const item = { content: 'انفجار و حمله در شهر؛ details in another paragraph', contentLineCount: 4 };
  assert.equal(classifyUrgentReport(item, telegramSource), null);
  assert.deepEqual(classifyUrgentReport({ ...item, contentLineCount: 1 }, telegramSource), { type: 'report' });
});

test('legacy mirror items without line metadata do not become false urgent reports', () => {
  const source = { ...telegramSource, telegramMirror: true };
  assert.equal(classifyUrgentReport({ content: 'انفجار و حمله در شهر' }, source), null);
  assert.deepEqual(classifyUrgentReport({ content: 'انفجار و حمله در شهر', contentLineCount: 1 }, source), { type: 'report' });
});

test('source triage filters unrelated high-volume posts but preserves urgent reports', () => {
  assert.equal(triageItem({ content: 'معرفی گوشی جدید' }, selectiveSource).skip, true);
  assert.equal(triageItem({ content: 'انفجار در تهران' }, selectiveSource).skip, false);
  assert.equal(triageItem({ content: 'تحولات ایران و خاورمیانه' }, selectiveSource).skip, false);
});

test('urgent reports auto-publish only for sources that allow it', () => {
  const item = { sourceId: 'telegram', importance: 'high', urgent: { type: 'report' } };
  assert.equal(shouldAutoPublish({ item, source: telegramSource, autoPublish: true, channelId: -1 }), true);
  assert.equal(shouldAutoPublish({ item, source: telegramSource, autoPublish: false, channelId: -1 }), false);
  assert.equal(shouldAutoPublish({ item, source: { reviewMode: 'admin_review' }, autoPublish: true, channelId: -1 }), false);
});

test('source batches and pending queues honor priority and per-source limits', () => {
  const sources = [
    { id: 'low', priority: 10 },
    { id: 'high', priority: 100 },
    { id: 'mid', priority: 50 },
    { id: 'other', priority: 40 },
  ];
  const batch = selectSourceBatch(sources, { cursor: 0, limit: 3 });
  assert.deepEqual(batch.sources.slice(0, 2).map((source) => source.id), ['high', 'mid']);
  const pending = selectPendingItems([
    { id: 1, sourceId: 'low' },
    { id: 2, sourceId: 'high' },
    { id: 3, sourceId: 'high' },
    { id: 4, sourceId: 'mid' },
  ], [{ id: 'high', priority: 100, maxPerScan: 1 }, { id: 'mid', priority: 50 }, { id: 'low', priority: 10 }], { limit: 3 });
  assert.deepEqual(pending.map((item) => item.id), [2, 4, 1]);
});

test('source batches advance the rotating cursor instead of starving other feeds', () => {
  const sources = [
    { id: 'high', priority: 100 },
    { id: 'mid', priority: 50 },
    { id: 'other', priority: 40 },
    { id: 'low', priority: 10 },
  ];
  const first = selectSourceBatch(sources, { cursor: 0, limit: 2 });
  const second = selectSourceBatch(sources, { cursor: first.nextCursor, limit: 2 });
  const third = selectSourceBatch(sources, { cursor: second.nextCursor, limit: 2 });
  assert.deepEqual(first.sources.map((source) => source.id), ['high', 'mid']);
  assert.deepEqual(second.sources.map((source) => source.id), ['high', 'other']);
  assert.deepEqual(third.sources.map((source) => source.id), ['high', 'low']);
  assert.notEqual(first.nextCursor, second.nextCursor);
});

test('a null source limit selects every active source for scheduled scans', () => {
  const sources = [
    { id: 'low', priority: 10 },
    { id: 'high', priority: 100 },
    { id: 'mid', priority: 50 },
  ];
  const batch = selectSourceBatch(sources, { limit: null });
  assert.deepEqual(batch.sources.map((source) => source.id), ['high', 'mid', 'low']);
  assert.equal(batch.nextCursor, 0);
});

test('pending round-robin rotation prevents one source backlog from starving others', () => {
  const sources = [{ id: 'high', priority: 100 }, { id: 'low', priority: 10 }];
  const items = [
    { id: 1, sourceId: 'high' },
    { id: 2, sourceId: 'high' },
    { id: 3, sourceId: 'low' },
  ];
  const first = selectPendingItemsRoundRobin(items, sources, { limit: 1, cursor: 0 });
  first.items[0].status = 'draft';
  const second = selectPendingItemsRoundRobin(items, sources, { limit: 1, cursor: first.nextCursor });
  second.items[0].status = 'draft';
  const third = selectPendingItemsRoundRobin(items, sources, { limit: 1, cursor: second.nextCursor });
  assert.deepEqual([first.items[0].id, second.items[0].id, third.items[0].id], [1, 3, 2]);
});

test('pending rotation prioritizes urgent reports within a source', () => {
  const selection = selectPendingItemsRoundRobin([
    { id: 1, sourceId: 'high', status: 'new' },
    { id: 2, sourceId: 'high', status: 'new', urgent: { type: 'report' } },
  ], [{ id: 'high', priority: 100 }], { limit: 1, cursor: 0 });
  assert.equal(selection.items[0].id, 2);
});

test('source reconciliation merges duplicate preset URLs and refreshes stale policies', () => {
  const migrated = reconcileSources([
    {
      id: 'manual-wfwitness',
      type: 'rss',
      url: 'https://rss.wudifeixue.com/telegram/channel/wfwitness',
      name: 'wfwitness',
      active: true,
      priority: 50,
      reviewMode: 'draft_only',
    },
  ]);
  const matching = migrated.sources.filter((source) => source.url.includes('wfwitness'));
  assert.equal(matching.length, 1);
  assert.equal(matching[0].id, 'manual-wfwitness');
  assert.equal(matching[0].priority, 100);
  assert.equal(matching[0].reviewMode, 'auto_important');
  assert.equal(matching[0].urgentReports, true);
});

test('urgent formatter keeps one line and preserves uncertainty', () => {
  assert.equal(normalizeUrgentPost('انفجار در شهر\nمردم در محل هستند', 'report'), '🚨 <b>فوری:</b> انفجار در شهر مردم در محل هستند');
  assert.equal(normalizeUrgentPost('شایعه حمله در جزیره', 'rumor'), '⚠️ <b>غیررسمی:</b> حمله در جزیره');
});
