import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildPostText, hashtagsForPost, normalizeSecondaryPost, normalizeShortPost, normalizeUrgentPost, systemPromptForItem } from '../tgcloud/lib/format.js';
import { classifyPostStyle, sourcePostStyle } from '../tgcloud/lib/sourcePolicy.js';
import { DEFAULT_SOURCES, SOURCE_PRESET_VERSION, isRetiredSourceUrl, reconcileSources } from '../tgcloud/lib/config.js';
import { generatePost } from '../tgcloud/lib/llm.js';
import { sanitizeHtml } from '../tgcloud/lib/text.js';

const wfSource = { id: 'wfwitness', telegramMirror: true, urgentReports: true, reviewMode: 'auto_important' };

test('preset version 3 removes biased sources and blocks their URLs', () => {
  assert.equal(SOURCE_PRESET_VERSION, 3);
  for (const id of ['vahidonline', 'aljazeera', 'middle-east-eye']) {
    assert.ok(!DEFAULT_SOURCES.some((source) => source.id === id));
  }
  const migrated = reconcileSources([
    { id: 'vahidonline', url: 'https://rss.wudifeixue.com/telegram/channel/VahidOnline', active: true },
    { id: 'custom-aljazeera', url: 'https://www.aljazeera.com/xml/rss/all.xml', active: true },
    { id: 'custom', url: 'https://example.com/feed.xml', active: true },
  ]);
  assert.deepEqual(migrated.sources.map((source) => source.id).filter((id) => id === 'custom'), ['custom']);
  assert.ok(!migrated.sources.some((source) => ['vahidonline', 'custom-aljazeera'].includes(source.id)));
  assert.ok(isRetiredSourceUrl('https://www.middleeasteye.net/rss'));
});

test('wfwitness posts are classified into urgent, rumor, short, and standard styles', () => {
  assert.equal(classifyPostStyle({ content: 'فوری: انفجار در تهران', contentLineCount: 1 }, wfSource), 'urgent');
  assert.equal(classifyPostStyle({ content: 'غیررسمی: شایعه حمله', contentLineCount: 1 }, wfSource), 'rumor');
  assert.equal(classifyPostStyle({ content: 'یک headline کوتاه', contentLineCount: 1 }, wfSource), 'short');
  assert.equal(classifyPostStyle({ content: 'Paragraph one.\n\nParagraph two.', contentLineCount: 3 }, wfSource), 'standard');
  assert.equal(sourcePostStyle({ id: 'bbc-persian' }), 'secondary');
});

test('secondary posts always contain quote attribution and bounded Persian hashtags', () => {
  const text = buildPostText({
    post: '<b>تیتر بی بی سی</b>\n\n• متن اول.\n• متن دوم.',
    sourceLabel: 'BBC Persian',
    channelUsername: '@IranLineNews',
    includeSource: false,
    postStyle: 'secondary',
    hashtags: null,
  });
  assert.ok(text.includes('<blockquote><i>منبع:'));
  assert.ok(text.includes('• متن اول.'));
  assert.ok(text.includes('\n\n@IranLineNews'));
  const tags = text.split(/\s+/).filter((part) => part.startsWith('#'));
  assert.ok(tags.length > 0 && tags.length < 7);
  assert.ok(!text.includes('**'));
  const styled = normalizeSecondaryPost('📰 <b>تیتر</b>\n- متن اول\n- متن دوم');
  assert.ok(styled.startsWith('📰 <b>تیتر</b>'));
  assert.ok(!styled.includes('<b>📰'));
  assert.ok(styled.includes('• متن اول'));
});

test('urgent and short formats use one deliberate emoji and type tags', () => {
  assert.equal(normalizeUrgentPost('انفجار در شهر', 'report'), '🚨 <b>فوری:</b> انفجار در شهر');
  assert.equal(normalizeUrgentPost('شایعه حمله', 'rumor'), '⚠️ <b>غیررسمی:</b> حمله');
  assert.equal(normalizeShortPost('📰 <b>خبر کوتاه ایران</b>'), '📰 <b>خبر کوتاه ایران</b>');
  const urgent = buildPostText({ post: 'انفجار در تهران', postStyle: 'urgent', includeSource: false, hashtags: null });
  assert.ok(urgent.startsWith('🚨 <b>فوری:</b>'));
  assert.ok(urgent.includes('#فوری'));
  assert.ok(hashtagsForPost('شایعه در خاورمیانه', 'rumor').includes('#غیررسمی'));
});

test('HTML sanitizer allows editorial tags but escapes scripts', () => {
  const cleaned = sanitizeHtml('<b>bold</b><i>italic</i><blockquote>quote</blockquote><script>bad</script>');
  assert.ok(cleaned.includes('<b>bold</b>'));
  assert.ok(cleaned.includes('<i>italic</i>'));
  assert.ok(cleaned.includes('<blockquote>quote</blockquote>'));
  assert.ok(!cleaned.includes('<script>'));
});

test('Gemini is attempted before Groq and receives the secondary prompt', async () => {
  const calls = [];
  const fetchFn = async (url, options) => {
    calls.push({ url: String(url), options });
    return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: 'IMPORTANCE: high\nPOST:\n<b>تیتر</b>\n\n• متن' } }] }) };
  };
  const result = await generatePost({
    fetchFn,
    providers: [
      { id: 'groq', provider: 'groq', apiKey: 'x' },
      { id: 'gemini', provider: 'gemini', apiKey: 'y' },
    ],
    item: { title: 'تیتر', content: 'متن', postStyle: 'secondary' },
  });
  assert.equal(result.provider, 'gemini');
  assert.ok(calls[0].url.includes('generativelanguage.googleapis.com'));
  const body = JSON.parse(calls[0].options.body);
  assert.ok(body.messages[0].content.includes('secondary news outlets'));
  assert.equal(body.max_tokens, 900);
  assert.ok(systemPromptForItem({ postStyle: 'short' }).includes('ONE line'));
});
