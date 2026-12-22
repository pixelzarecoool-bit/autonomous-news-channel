import { test } from 'node:test';
import assert from 'node:assert/strict';
import { directionSafe, sanitizeHtml, normalizePost } from '../tgcloud/lib/text.js';
import { buildPostText } from '../tgcloud/lib/format.js';

const LRI = '\u2066';
const PDI = '\u2069';

test('directionSafe leaves pure Persian text unchanged', () => {
  const fa = 'این یک خبر مهم است.';
  assert.equal(directionSafe(fa), fa);
});

test('directionSafe leaves pure English text unchanged', () => {
  const en = 'Hello @IranLineNews — status OK';
  assert.equal(directionSafe(en), en);
});

test('directionSafe isolates Latin and digit runs', () => {
  const out = directionSafe('مدل openai/gpt-oss-120b استفاده شد');
  assert.ok(out.includes(`${LRI}openai/gpt-oss-120b${PDI}`));
  assert.ok(out.includes('مدل'));
});

test('directionSafe isolates urls and numbers', () => {
  const out = directionSafe('منبع: https://example.com/news/1 در سال 2026');
  assert.ok(out.includes(`${LRI}https://example.com/news/1${PDI}`));
  assert.ok(out.includes(`${LRI}2026${PDI}`));
});

test('directionSafe handles empty and non-string input', () => {
  assert.equal(directionSafe(''), '');
  assert.equal(directionSafe(null), null);
});

test('buildPostText returns direction-safe output with channel signature', () => {
  const text = buildPostText({ post: 'تیتر خبر با Groq', title: 'T', sourceLabel: 'بی بی سی', channelUsername: '@IranLineNews' });
  assert.ok(text.includes(`${LRI}Groq${PDI}`));
  assert.ok(text.includes('منبع:'));
  assert.ok(text.includes('\n@IranLineNews'));
  assert.ok(!text.includes(`${LRI}IranLineNews`));
  assert.ok(!text.includes('http'));
});

test('normalizePost merges an emoji-only first line into the headline', () => {
  const out = normalizePost('🇺🇸💥🇮🇷\n<b>تیتر خبر</b>\nمتن خبر');
  assert.ok(out.startsWith('🇺🇸💥🇮🇷 <b>تیتر خبر</b>'));
});

test('normalizePost leaves normal posts unchanged', () => {
  assert.equal(normalizePost('سلام\nدنیا'), 'سلام\nدنیا');
  assert.equal(normalizePost(''), '');
});

test('sanitizeHtml escapes stray html but keeps b tags', () => {
  assert.equal(sanitizeHtml('a < b & c <b>bold</b> <script>'), 'a &lt; b &amp; c <b>bold</b> &lt;script&gt;');
});

test('directionSafe preserves html tags and entities', () => {
  const out = directionSafe('<b>خبر BBC</b> &amp; متن');
  assert.ok(out.includes('<b>'));
  assert.ok(out.includes('</b>'));
  assert.ok(out.includes('&amp;'));
  assert.ok(out.includes(`${LRI}BBC${PDI}`));
});
