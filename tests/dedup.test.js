import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  canonicalUrl,
  createDedupIndex,
  dedupKeys,
  dedupMetadata,
  findDuplicate,
  normalizeDedupText,
  permanentDedupKeys,
  similarity,
} from '../tgcloud/lib/dedup.js';

const now = Date.parse('2026-12-24T12:00:00.000Z');
const windowMs = 3 * 24 * 60 * 60 * 1000;

test('canonicalUrl normalizes tracking, protocol, host and trailing slash', () => {
  assert.equal(
    canonicalUrl('http://www.telegram.me/wfwitness/126126/?utm_source=rss'),
    'https://t.me/wfwitness/126126',
  );
  assert.equal(canonicalUrl('https://www.bbc.com/persian/a?id=5&utm_source=x'), 'https://bbc.com/persian/a?id=5');
});

test('dedup metadata and permanent keys are stable and bounded', () => {
  const item = {
    guid: 'feed-guid',
    title: 'تیتر خبر',
    content: 'متن خبر',
    url: 'https://www.example.com/news/1?utm_source=rss',
  };
  const metadata = dedupMetadata(item);
  assert.ok(metadata.url);
  assert.ok(metadata.title);
  assert.ok(metadata.content);
  assert.deepEqual(permanentDedupKeys(item), ['feed-guid', metadata.url]);
  assert.ok(dedupKeys(item).includes(metadata.title));
});

test('findDuplicate catches the same canonical URL across sources and changed guids', () => {
  const existing = {
    id: 1,
    guid: 'bbc-guid',
    title: 'Original title',
    content: 'Original body',
    url: 'https://www.bbc.com/persian/articles/abc?at_medium=RSS',
    createdAt: new Date(now).toISOString(),
  };
  const candidate = {
    guid: 'mirror-guid',
    title: 'Different title',
    content: 'Different body',
    url: 'http://bbc.com/persian/articles/abc/',
    createdAt: new Date(now).toISOString(),
  };
  assert.equal(findDuplicate(candidate, [existing], { now, windowMs }), existing);
});

test('findDuplicate uses URL fingerprints stored in runtime raw metadata', () => {
  const url = 'https://www.example.com/news/1?utm_source=rss';
  const existing = {
    id: 1,
    guid: 'old-row',
    title: 'Old title',
    content: 'Old body',
    raw: { dedup: dedupMetadata({ url }) },
    createdAt: new Date(now).toISOString(),
  };
  const candidate = { guid: 'new-row', title: 'New title', content: 'New body', url: 'http://example.com/news/1/' };
  assert.equal(findDuplicate(candidate, [existing], { now, windowMs }), existing);
});

test('findDuplicate catches identical stories within the story window', () => {
  const existing = {
    id: 1,
    guid: 'one',
    title: 'تیتر یکسان',
    content: 'متن یکسان خبر',
    url: 'https://one.test/1',
    createdAt: new Date(now).toISOString(),
  };
  const candidate = {
    guid: 'two',
    title: 'تیتر یکسان',
    content: 'متن یکسان خبر',
    url: 'https://two.test/2',
    createdAt: new Date(now + 1000).toISOString(),
  };
  assert.equal(findDuplicate(candidate, [existing], { now, windowMs }), existing);
});

test('findDuplicate uses conservative fuzzy matching without merging distinct stories', () => {
  const existing = {
    id: 1,
    guid: 'one',
    title: 'مقامات ایران و عربستان در تهران درباره روابط منطقه ای دیدار کردند',
    content: 'مقامات دو کشور در تهران درباره روابط منطقه ای گفتگو کردند.',
    url: 'https://one.test/1',
    createdAt: new Date(now).toISOString(),
  };
  const duplicate = {
    guid: 'two',
    title: 'مقامات ایران و عربستان در تهران درباره روابط منطقه ای امروز دیدار کردند',
    content: 'مقامات دو کشور در تهران درباره روابط منطقه ای گفتگو کردند.',
    url: 'https://two.test/2',
    createdAt: new Date(now + 1000).toISOString(),
  };
  assert.equal(findDuplicate(duplicate, [existing], { now, windowMs }), existing);
  const distinct = {
    guid: 'three',
    title: 'نرخ ارز در بازار تهران تغییر کرد',
    content: 'قیمت دلار و یورو در بازار ارز تهران اعلام شد.',
    url: 'https://three.test/3',
    createdAt: new Date(now + 1000).toISOString(),
  };
  assert.equal(findDuplicate(distinct, [existing], { now, windowMs }), null);
});

test('same-source fuzzy matches do not hide distinct posts', () => {
  const existing = {
    id: 1,
    guid: 'telegram-1',
    sourceId: 'wfwitness',
    title: '⚡️🇸🇾 Reports of an explosion in Damascus',
    content: 'Reports of an explosion in Damascus near a security checkpoint.',
    url: 'https://t.me/wfwitness/1',
    createdAt: new Date(now).toISOString(),
  };
  const distinct = {
    guid: 'telegram-2',
    sourceId: 'wfwitness',
    title: '⚡️🇸🇾 Additional images of the car in Damascus',
    content: 'Additional images of the car after the explosion.',
    url: 'https://t.me/wfwitness/2',
    createdAt: new Date(now + 1000).toISOString(),
  };
  assert.equal(findDuplicate(distinct, [existing], { now, windowMs }), null);
  assert.equal(findDuplicate(distinct, null, { now, index: createDedupIndex([existing]) }), null);
});

test('story fuzzy matching expires but canonical URL matching remains permanent', () => {
  const old = {
    id: 1,
    guid: 'old',
    title: 'تیتر قدیمی',
    content: 'متن قدیمی',
    url: 'https://old.test/1',
    createdAt: new Date(now - windowMs - 1000).toISOString(),
  };
  const candidate = { ...old, guid: 'new', url: 'https://new.test/2', createdAt: new Date(now).toISOString() };
  assert.equal(findDuplicate(candidate, [old], { now, windowMs }), null);
  assert.equal(findDuplicate({ ...candidate, url: old.url }, [old], { now, windowMs }), old);
});

test('Persian normalization and similarity handle Arabic character variants', () => {
  assert.equal(normalizeDedupText('كي'), normalizeDedupText('کی'));
  assert.ok(similarity('خبر مهم ایران', 'خبر مهم ایران') === 1);
  assert.ok(similarity('خبر مهم ایران', 'ورزش فوتبال') < 0.5);
});

test('indexed dedup matches exact URLs and fuzzy stories like the standard path', () => {
  const existing = {
    id: 1,
    guid: 'existing-guid',
    title: 'خبر مهم ایران',
    content: 'جزئیات خبر مهم ایران',
    url: 'https://example.com/story',
    createdAt: new Date(now).toISOString(),
  };
  const index = createDedupIndex([existing]);
  const exact = { ...existing, guid: 'different-guid' };
  assert.equal(findDuplicate(exact, null, { now, index }), existing);
  const fuzzy = {
    guid: 'new-guid',
    title: 'خبر مهم ایران',
    content: 'جزئیات خبر مهم ایران',
    url: 'https://example.com/other',
    createdAt: new Date(now).toISOString(),
  };
  assert.equal(findDuplicate(fuzzy, null, { now, index }), existing);
  const distinct = { ...fuzzy, title: 'ورزش فوتبال', content: 'گزارش مسابقه فوتبال', url: 'https://example.com/sport' };
  assert.equal(findDuplicate(distinct, null, { now, index }), null);
});
