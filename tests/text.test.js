import { test } from 'node:test';
import assert from 'node:assert/strict';
import { directionSafe } from '../tgcloud/lib/text.js';
import { buildPostText } from '../tgcloud/lib/format.js';

const LRI = '\u2066';
const PDI = '\u2069';

test('directionSafe leaves pure Persian text unchanged', () => {
  const fa = 'این یک خبر مهم است.';
  assert.equal(directionSafe(fa), fa);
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

test('buildPostText returns direction-safe output', () => {
  const text = buildPostText({ post: 'تیتر خبر با Groq', title: 'T', url: 'https://x.test/1', sourceName: 'BBC Persian' });
  assert.ok(text.includes(`${LRI}Groq${PDI}`));
  assert.ok(text.includes(`${LRI}https://x.test/1${PDI}`));
  assert.ok(text.includes(`${LRI}BBC${PDI} ${LRI}Persian${PDI}`));
});
