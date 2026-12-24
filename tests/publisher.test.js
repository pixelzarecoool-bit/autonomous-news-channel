import { test } from 'node:test';
import assert from 'node:assert/strict';
import { publishItem } from '../cloudflare/src/publisher.js';

const env = { TELEGRAM_BOT_TOKEN: 'test-token' };
const imageUrl = 'https://cdn.test/image.jpg';

function makeItem() {
  return {
    post: '<b>Headline</b>\n\nBrief paragraph',
    title: 'Original title',
    sourceName: 'Telegram source',
    imageUrl,
    mediaPolicy: 'auto',
  };
}

test('remote photos are sent through Telegram URL and record the successful media type', async () => {
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, options) => {
    calls.push({ url: String(url), options });
    return { json: async () => ({ ok: true, result: { message_id: 1 } }) };
  };
  try {
    const item = makeItem();
    await publishItem(env, async () => ({}), -1, item, '@IranLineNews', false);
    assert.equal(item.publishedMedia, 'photo');
    const request = calls.find((call) => call.url.includes('/sendPhoto'));
    assert.ok(request);
    assert.equal(JSON.parse(request.options.body).photo, imageUrl);
    assert.ok(!calls.some((call) => call.url === imageUrl));
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('photo publishing falls back to downloaded bytes and records photo only after success', async () => {
  const originalFetch = globalThis.fetch;
  let photoAttempts = 0;
  globalThis.fetch = async (url, options) => {
    const target = String(url);
    if (target.includes('/sendPhoto')) {
      photoAttempts += 1;
      if (photoAttempts === 1) return { json: async () => ({ ok: false, description: 'URL rejected' }) };
      return { json: async () => ({ ok: true, result: { message_id: 2 } }) };
    }
    if (target === imageUrl) {
      return {
        ok: true,
        headers: { get: () => '3' },
        arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer,
      };
    }
    throw new Error(`Unexpected fetch: ${target}`);
  };
  try {
    const item = makeItem();
    await publishItem(env, async () => ({}), -1, item, '@IranLineNews', false);
    assert.equal(item.publishedMedia, 'photo');
    assert.equal(photoAttempts, 2);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('text fallback is recorded when media cannot be published', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => ({ json: async () => ({ ok: false, description: 'media unavailable' }) });
  try {
    const item = makeItem();
    const sent = [];
    await publishItem(env, async (method, params) => {
      sent.push({ method, params });
      return {};
    }, -1, item, '@IranLineNews', false);
    assert.equal(item.publishedMedia, 'text');
    assert.equal(sent[0].method, 'sendMessage');
  } finally {
    globalThis.fetch = originalFetch;
  }
});
