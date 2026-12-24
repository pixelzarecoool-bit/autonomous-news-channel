import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildPrompt, buildPostText, approvalKeyboard, adminMenuKeyboard, normalizeUrgentPost, SYSTEM_PROMPT, URGENT_SYSTEM_PROMPT } from '../tgcloud/lib/format.js';
import { maskKey, PROVIDERS, DEFAULT_SOURCES, mergeSources } from '../tgcloud/lib/config.js';

test('buildPrompt embeds title, content and source', () => {
  const prompt = buildPrompt({ title: 'Headline', content: 'Body text', url: 'https://x.test/1', sourceName: 'Src' });
  assert.ok(prompt.includes('Headline'));
  assert.ok(prompt.includes('Body text'));
  assert.ok(prompt.includes('https://x.test/1'));
  assert.ok(prompt.includes('Src'));
});

test('buildPostText adds source label and channel signature without links', () => {
  const text = buildPostText({ post: 'متن تولیدشده', title: 'T', sourceLabel: 'بی بی سی', channelUsername: '@IranLineNews' });
  assert.ok(text.includes('منبع: بی بی سی'));
  assert.ok(text.includes('\n@IranLineNews'));
  assert.ok(!text.includes('http'));
});

test('buildPostText keeps @username raw and clickable', () => {
  const text = buildPostText({ post: 'خبر', title: 'T', channelUsername: '@IranLineNews' });
  assert.ok(text.includes('\n@IranLineNews'));
  assert.ok(!text.includes('\u2066IranLineNews'));
});

test('buildPostText can hide the source label', () => {
  const text = buildPostText({ post: 'خبر', title: 'T', sourceLabel: 'بی بی سی', channelUsername: '@IranLineNews', includeSource: false });
  assert.ok(!text.includes('منبع:'));
  assert.ok(text.includes('@IranLineNews'));
});

test('mergeSources enriches stored sources with labels and profiles', () => {
  const stored = [{ id: 'isna', type: 'rss', url: 'https://www.isna.ir/rss', name: 'ISNA (ایسنا)', active: false }];
  const merged = mergeSources(stored);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].label, 'ایسنا');
  assert.ok(merged[0].profile);
  assert.equal(merged[0].active, false);
});

test('mergeSources returns defaults when empty and never resurrects deletions', () => {
  assert.equal(mergeSources(null).length, DEFAULT_SOURCES.length);
  const stored = [{ id: 'isna', type: 'rss', url: 'https://x', name: 'ISNA', active: true }];
  const merged = mergeSources(stored);
  assert.ok(!merged.some((s) => s.id === 'bbc-persian'));
});

test('buildPostText falls back to title without post', () => {
  const text = buildPostText({ post: null, title: 'Original title', url: null, sourceName: null });
  assert.ok(text.includes('Original'));
  assert.ok(text.includes('title'));
  assert.ok(!text.includes('undefined'));
});

test('approvalKeyboard carries approve/reject callbacks', () => {
  const kb = approvalKeyboard(42);
  const [yes, no] = kb.inline_keyboard[0];
  assert.equal(yes.callback_data, 'approve:42');
  assert.equal(no.callback_data, 'reject:42');
});

test('maskKey hides most of the secret', () => {
  assert.equal(maskKey('gsk_test_1234567890abcd'), 'gsk_••••abcd');
  assert.equal(maskKey('short'), '••••');
});

test('all documented providers have defaults', () => {
  for (const key of ['groq', 'gemini', 'openrouter', 'custom']) {
    assert.ok(PROVIDERS[key].name);
    assert.ok(PROVIDERS[key].defaultModel);
  }
});

test('system prompt enforces the importance output format', () => {
  assert.ok(SYSTEM_PROMPT.includes('IMPORTANCE: high|low'));
  assert.ok(SYSTEM_PROMPT.includes('POST:'));
  assert.ok(SYSTEM_PROMPT.includes('Do not return headline-only posts'));
  assert.ok(SYSTEM_PROMPT.includes('Ukraine and Russia'));
});

test('buildPostText puts an empty line before the channel signature', () => {
  const text = buildPostText({ post: '<b>تیتر</b>\n\nمتن کوتاه', title: 'T', channelUsername: '@IranLineNews', includeSource: false });
  assert.ok(text.includes('\n\n@IranLineNews'));
});

test('default sources are well-formed rss feeds', () => {
  assert.ok(DEFAULT_SOURCES.length >= 5);
  for (const source of DEFAULT_SOURCES) {
    assert.equal(source.type, 'rss');
    assert.match(source.url, /^https?:\/\//);
    assert.ok(source.id && source.name);
    assert.equal(source.active, true);
  }
});

test('urgent prompt and formatter enforce a single-line Persian report', () => {
  assert.ok(URGENT_SYSTEM_PROMPT.includes('ONE line'));
  assert.ok(URGENT_SYSTEM_PROMPT.includes('IMPORTANCE: high'));
  const prompt = buildPrompt({ title: 'انفجار', content: 'گزارش مردم', urgent: { type: 'report' } });
  assert.ok(prompt.includes('Urgent report type: report'));
  assert.equal(normalizeUrgentPost('انفجار در شهر\nمردم در محل هستند'), '🚨 <b>گزارش مردمی:</b> انفجار در شهر مردم در محل هستند');
});

test('admin menu exposes quick actions through callback commands', () => {
  const keyboard = adminMenuKeyboard();
  const callbacks = keyboard.inline_keyboard.flat().map((button) => button.callback_data);
  assert.ok(callbacks.includes('menu:scan'));
  assert.ok(callbacks.includes('menu:queue'));
  assert.ok(callbacks.includes('menu:status'));
  assert.ok(callbacks.includes('menu:sources'));
});
