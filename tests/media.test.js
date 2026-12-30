import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFeed } from '../tgcloud/lib/rss.js';
import { mediaCandidates, mediaSummary } from '../tgcloud/lib/media.js';
import { publishItem } from '../cloudflare/src/publisher.js';

const firstImage = 'https://cdn.test/first.jpg';
const secondImage = 'https://cdn.test/second.jpg';
const video = 'https://cdn.test/movie.mp4';

test('RSS parser retains ordered multiple images and videos', () => {
  const xml = `<rss version="2.0" xmlns:media="http://search.yahoo.com/mrss/"><channel><item><title>Media</title><link>https://e.test/1</link><description><![CDATA[<img src="${firstImage}"><img src='${secondImage}'><video src="${video}"></video>]]></description><media:thumbnail url="https://cdn.test/thumb.jpg"/></item></channel></rss>`;
  const [item] = parseFeed(xml);
  assert.deepEqual(item.images, [firstImage, secondImage, 'https://cdn.test/thumb.jpg']);
  assert.deepEqual(item.videos, [video]);
  assert.equal(item.image, firstImage);
  assert.equal(item.videoUrl, video);
  assert.equal(item.media.length, 4);
  assert.deepEqual(mediaCandidates(item).map((candidate) => candidate.url), [firstImage, secondImage, video, 'https://cdn.test/thumb.jpg']);
});

test('media candidates deduplicate legacy fields and summarize counts', () => {
  const item = { imageUrl: firstImage, images: [firstImage, secondImage], videoUrl: video, publishedMedia: 'media_group', publishedMediaCount: 3 };
  assert.equal(mediaCandidates(item).length, 3);
  assert.equal(mediaSummary(item), 'media group ×3');
});

test('publisher sends all available media in a Telegram group', async () => {
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, options) => {
    calls.push({ url: String(url), options });
    return { json: async () => ({ ok: true, result: [{ message_id: 1 }, { message_id: 2 }] }) };
  };
  try {
    const item = {
      post: '<b>Headline</b>\n\nBrief paragraph',
      title: 'Original',
      sourceId: 'wfwitness',
      postStyle: 'standard',
      images: [firstImage, secondImage],
      videoUrl: video,
      mediaPolicy: 'auto',
    };
    await publishItem({ TELEGRAM_BOT_TOKEN: 'test-token' }, async () => ({}), -1, item, '@IranLineNews', false);
    assert.equal(item.publishedMedia, 'media_group');
    assert.equal(item.publishedMediaCount, 3);
    const group = calls.find((call) => call.url.includes('/sendMediaGroup'));
    assert.ok(group);
    const body = JSON.parse(group.options.body);
    assert.equal(body.media.length, 3);
    assert.equal(body.media[0].parse_mode, 'HTML');
    assert.ok(!calls.some((call) => call.url === firstImage || call.url === secondImage || call.url === video));
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('publisher falls back to sequential media when a group is rejected', async () => {
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, options) => {
    const target = String(url);
    calls.push(target);
    if (target.includes('/sendMediaGroup')) return { json: async () => ({ ok: false, description: 'group rejected' }) };
    return { json: async () => ({ ok: true, result: { message_id: 1 } }) };
  };
  try {
    const item = { post: 'Headline', title: 'Original', images: [firstImage, secondImage], mediaPolicy: 'auto' };
    await publishItem({ TELEGRAM_BOT_TOKEN: 'test-token' }, async () => ({}), -1, item, null, false);
    assert.equal(item.publishedMedia, 'media');
    assert.equal(item.publishedMediaCount, 2);
    assert.equal(calls.filter((target) => target.includes('/sendPhoto')).length, 2);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
