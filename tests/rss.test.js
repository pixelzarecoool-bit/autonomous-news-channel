import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFeed, stripHtml, decodeEntities, hashText, itemGuid, cleanUrl, sanitizeTelegramMirrorContent } from '../tgcloud/lib/rss.js';

const RSS_SAMPLE = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel><title>Test</title>
<item>
  <title><![CDATA[تیتر &amp; خبر]]></title>
  <link>https://example.com/news/1</link>
  <guid>guid-1</guid>
  <pubDate>Mon, 21 Dec 2026 10:00:00 GMT</pubDate>
  <description><![CDATA[<p>متن <b>خبر</b> با &quot;نقل‌قول&quot;</p>]]></description>
</item>
<item>
  <title>Second item</title>
  <link>https://example.com/news/2</link>
  <description>Plain description</description>
</item>
</channel></rss>`;

const ATOM_SAMPLE = `<?xml version="1.0"?>
<feed xmlns="http://www.w3.org/2005/Atom">
<entry>
  <title>Atom title</title>
  <link rel="alternate" href="https://example.com/atom/1"/>
  <id>tag:example.com,2026:1</id>
  <updated>2026-12-21T10:00:00Z</updated>
  <summary>Atom summary</summary>
</entry>
</feed>`;

test('parses RSS 2.0 items with CDATA and entities', () => {
  const items = parseFeed(RSS_SAMPLE);
  assert.equal(items.length, 2);
  assert.equal(items[0].title, 'تیتر & خبر');
  assert.equal(items[0].link, 'https://example.com/news/1');
  assert.equal(items[0].guid, 'guid-1');
  assert.equal(items[0].published, 'Mon, 21 Dec 2026 10:00:00 GMT');
  assert.ok(!items[0].content.includes('<b>'));
  assert.ok(items[0].content.includes('"نقل‌قول"'));
  assert.equal(items[1].title, 'Second item');
});

test('parses Atom entries with href links', () => {
  const items = parseFeed(ATOM_SAMPLE);
  assert.equal(items.length, 1);
  assert.equal(items[0].title, 'Atom title');
  assert.equal(items[0].link, 'https://example.com/atom/1');
  assert.equal(items[0].guid, 'tag:example.com,2026:1');
  assert.equal(items[0].content, 'Atom summary');
});

test('returns empty array for empty or invalid input', () => {
  assert.deepEqual(parseFeed(''), []);
  assert.deepEqual(parseFeed(null), []);
  assert.deepEqual(parseFeed('<html>no feed</html>'), []);
});

test('stripHtml and decodeEntities clean markup', () => {
  assert.equal(stripHtml('<p>Hello <b>world</b> &amp; &lt;all&gt;</p>'), 'Hello world & <all>');
  assert.equal(decodeEntities('&#1607;&#1608;'), 'هو');
  assert.equal(decodeEntities('&lt;tag&gt; &amp; &quot;x&quot;'), '<tag> & "x"');
});

test('hashText is deterministic and input-sensitive', () => {
  assert.equal(hashText('abc'), hashText('abc'));
  assert.notEqual(hashText('abc'), hashText('abd'));
  assert.match(hashText('abc'), /^[0-9a-f]{8}$/);
});

test('itemGuid prefers guid, then link, then source hash', () => {
  assert.equal(itemGuid({ guid: 'g1', link: 'l1', title: 't' }, 'src'), 'g1');
  assert.equal(itemGuid({ link: 'l1', title: 't' }, 'src'), 'l1');
  assert.equal(itemGuid({ title: 't' }, 'src'), `src:${hashText('t')}`);
});

test('extracts the first image url from item content', () => {
  const xml = `<rss version="2.0"><channel><item><title>With image</title><link>https://e.test/1</link><description><![CDATA[<p>text</p><img src="https://e.test/pic.jpg" alt="x">]]></description></item></channel></rss>`;
  const items = parseFeed(xml);
  assert.equal(items[0].image, 'https://e.test/pic.jpg');
  assert.ok(!items[0].content.includes('<img'));
});

test('extracts images from media thumbnail and enclosure tags', () => {
  const xml = `<rss version="2.0" xmlns:media="http://search.yahoo.com/mrss/"><channel><item><title>A</title><link>https://e.test/1</link><media:thumbnail url="https://e.test/thumb.jpg"/></item><item><title>B</title><link>https://e.test/2</link><enclosure url="https://e.test/pic.png" type="image/png"/></item></channel></rss>`;
  const items = parseFeed(xml);
  assert.equal(items[0].image, 'https://e.test/thumb.jpg');
  assert.equal(items[1].image, 'https://e.test/pic.png');
});

test('extracts video URLs from embedded video and enclosure tags', () => {
  const xml = `<rss version="2.0"><channel><item><title>Video</title><link>https://e.test/1</link><description><![CDATA[<p>text</p><video src="https://e.test/video.mp4?download=1"></video>]]></description></item><item><title>Enclosure</title><link>https://e.test/2</link><enclosure url="https://e.test/movie.mp4" type="video/mp4"/></item></channel></rss>`;
  const items = parseFeed(xml);
  assert.equal(items[0].videoUrl, 'https://e.test/video.mp4?download=1');
  assert.equal(items[1].videoUrl, 'https://e.test/movie.mp4');
});

test('Telegram mirror sanitization removes quoted promotions and signatures but preserves news and media', () => {
  const html = '<div class="rsshub-quote"><blockquote><p>Rainbet casino @rainbetcom +18</p></blockquote></div><p>Actual news</p><a href="https://t.me/wfwitness/1">@wfwitness</a><img src="https://cdn.test/photo.jpg">';
  const sanitized = sanitizeTelegramMirrorContent(html);
  assert.ok(!sanitized.includes('Rainbet'));
  assert.ok(!sanitized.includes('@wfwitness'));
  assert.equal(stripHtml(sanitized), 'Actual news');
  const xml = `<rss version="2.0"><channel><item><title>Mirror</title><link>https://t.me/wfwitness/1</link><description><![CDATA[${html}]]></description></item></channel></rss>`;
  const item = parseFeed(xml, { sanitizeTelegramMirror: true })[0];
  assert.ok(!item.content.includes('Rainbet'));
  assert.ok(item.content.includes('Actual news'));
  assert.equal(item.image, 'https://cdn.test/photo.jpg');
});

test('RSS parsing preserves paragraph count for Telegram urgent classification', () => {
  const xml = `<rss version="2.0"><channel><item><title>Incident</title><link>https://t.me/example/1</link><description><![CDATA[<p>First paragraph about an attack.</p><p>Second paragraph with more detail.</p>]]></description></item></channel></rss>`;
  const item = parseFeed(xml, { sanitizeTelegramMirror: true })[0];
  assert.equal(item.contentLineCount, 2);
  assert.ok(item.content.includes('First paragraph'));
  assert.ok(item.content.includes('Second paragraph'));
});

test('cleanUrl strips tracking parameters', () => {
  assert.equal(cleanUrl('https://www.bbc.com/persian/articles/abc?at_medium=RSS&at_campaign=rss'), 'https://www.bbc.com/persian/articles/abc');
  assert.equal(cleanUrl('https://x.test/a?utm_source=x&id=5'), 'https://x.test/a?id=5');
  assert.equal(cleanUrl(null), null);
});
