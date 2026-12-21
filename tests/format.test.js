import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildPrompt, buildPostText, postKeyboard, approvalKeyboard } from '../tgcloud/lib/format.js';
import { maskKey, PROVIDERS } from '../tgcloud/lib/config.js';

test('buildPrompt embeds title, content and source', () => {
  const prompt = buildPrompt({ title: 'Headline', content: 'Body text', url: 'https://x.test/1', sourceName: 'Src' });
  assert.ok(prompt.includes('Headline'));
  assert.ok(prompt.includes('Body text'));
  assert.ok(prompt.includes('https://x.test/1'));
  assert.ok(prompt.includes('Src'));
});

test('buildPostText appends attribution and link', () => {
  const text = buildPostText({ post: 'متن تولیدشده', title: 'T', url: 'https://x.test/1', sourceName: 'خبرگزاری' });
  assert.ok(text.startsWith('متن تولیدشده'));
  assert.ok(text.includes('منبع: خبرگزاری'));
  assert.ok(text.includes('https://x.test/1'));
});

test('buildPostText falls back to title without post', () => {
  const text = buildPostText({ post: null, title: 'Original title', url: null, sourceName: null });
  assert.ok(text.startsWith('Original title'));
  assert.ok(!text.includes('undefined'));
});

test('postKeyboard omits markup without url', () => {
  assert.equal(postKeyboard(null), undefined);
  assert.equal(postKeyboard('https://x.test/1').inline_keyboard[0][0].url, 'https://x.test/1');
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
