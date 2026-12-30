import { test } from 'node:test';
import assert from 'node:assert/strict';
import { processItem, scan } from '../cloudflare/src/processor.js';

function feed(items) {
  return `<?xml version="1.0"?><rss version="2.0"><channel>${items.map((item) => `
    <item>
      <title>${item.title}</title>
      <link>${item.link}</link>
      <guid>${item.guid || item.link}</guid>
      <description>${item.content || 'body'}</description>
      <pubDate>Thu, 24 Dec 2026 10:00:00 GMT</pubDate>
    </item>`).join('')}</channel></rss>`;
}

function makeStore(sources, initialItems = []) {
  const items = [...initialItems];
  const settings = new Map();
  let nextId = items.length + 1;
  return {
    items,
    settings,
    getSources: async () => sources,
    listItems: async () => [...items],
    getExpiredKeys: async () => [...settings.keys()].filter((key) => key.startsWith('expired:')).map((key) => key.slice(9)),
    getSetting: async (key, fallback = null) => settings.has(key) ? JSON.parse(settings.get(key)) : fallback,
    setSetting: async (key, value) => settings.set(key, JSON.stringify(value)),
    createItem: async (item) => {
      item.id = nextId++;
      items.push(item);
      return item;
    },
    deleteItem: async (id) => {
      const index = items.findIndex((item) => item.id === id);
      if (index >= 0) items.splice(index, 1);
    },
  };
}

test('scan skips canonical URL and story duplicates across feeds', async () => {
  const sources = [
    { id: 'one', type: 'rss', url: 'https://one.test/feed', name: 'One', active: true },
    { id: 'two', type: 'rss', url: 'https://two.test/feed', name: 'Two', active: true },
  ];
  const store = makeStore(sources);
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => ({
    ok: true,
    text: async () => url.includes('one.test')
      ? feed([{ title: 'Same story', link: 'https://www.example.com/news/1?utm_source=one', guid: 'one-guid', content: 'Same body' }])
      : feed([{ title: 'Same story', link: 'http://example.com/news/1/', guid: 'two-guid', content: 'Same body' }]),
  });
  try {
    const stats = await scan(store, async () => {}, {});
    assert.equal(stats.inserted, 1);
    assert.equal(stats.duplicates, 1);
    assert.equal(store.items.length, 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('scan reports when another scan holds the lock', async () => {
  const store = makeStore([]);
  store.acquireScanLock = async () => null;
  const stats = await scan(store, async () => {}, {});
  assert.equal(stats.skipped, true);
  assert.equal(stats.inserted, 0);
});

test('scan releases its lock after completion', async () => {
  const store = makeStore([]);
  let released = null;
  store.acquireScanLock = async () => 'owner-1';
  store.releaseScanLock = async (owner) => { released = owner; };
  const stats = await scan(store, async () => {}, {});
  assert.equal(stats.skipped, undefined);
  assert.equal(released, 'owner-1');
});

test('scheduled scan fetches every active source with bounded per-feed items', async () => {
  const sources = [
    { id: 'one', type: 'rss', url: 'https://one.test/feed', name: 'One', active: true, priority: 100 },
    { id: 'two', type: 'rss', url: 'https://two.test/feed', name: 'Two', active: true, priority: 80 },
    { id: 'three', type: 'rss', url: 'https://three.test/feed', name: 'Three', active: true, priority: 60 },
  ];
  const store = makeStore(sources);
  const originalFetch = globalThis.fetch;
  const fetched = [];
  globalThis.fetch = async (url) => {
    fetched.push(url);
    const index = fetched.length;
    return {
      ok: true,
      text: async () => feed([{ title: `Story ${index}`, link: `https://example.com/${index}`, content: ['alpha', 'beta', 'gamma'][index - 1] }]),
    };
  };
  try {
    const stats = await scan(store, async () => {}, {}, { scheduled: true });
    assert.equal(stats.mode, 'scheduled');
    assert.equal(fetched.length, 3);
    assert.equal(stats.sources.length, 3);
    assert.equal(stats.inserted, 3);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('scan removes queued items from sources that are no longer configured', async () => {
  const sources = [{ id: 'bbc', type: 'rss', url: 'https://bbc.test/feed', name: 'BBC', active: true }];
  const store = makeStore(sources, [{
    id: 1,
    guid: 'old-tabnak-item',
    sourceId: 'tabnak',
    title: 'Old item',
    content: 'Old body',
    status: 'new',
    createdAt: new Date().toISOString(),
  }]);
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: true, text: async () => feed([]) });
  try {
    const stats = await scan(store, async () => {}, {});
    assert.equal(stats.inactiveCleaned, 1);
    assert.equal(store.items.length, 0);
    assert.equal(store.settings.has('expired:old-tabnak-item'), true);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('pending selection does not let an old low-priority backlog hide a new high-priority item', async () => {
  const sources = [
    { id: 'low', type: 'rss', url: 'https://low.test/feed', name: 'Low', active: true, priority: 10 },
    { id: 'high', type: 'rss', url: 'https://high.test/feed', name: 'High', active: true, priority: 100 },
  ];
  const oldLow = {
    id: 1,
    guid: 'old-low',
    sourceId: 'low',
    title: 'Old low-priority item',
    content: 'Old body',
    status: 'new',
    retries: 0,
    createdAt: new Date().toISOString(),
  };
  const newHigh = {
    id: 2,
    guid: 'new-high',
    sourceId: 'high',
    title: 'New high-priority item',
    content: 'New body',
    status: 'new',
    retries: 0,
    createdAt: new Date().toISOString(),
  };
  const store = makeStore(sources, [oldLow, newHigh]);
  store.listNewItems = async () => [oldLow];
  store.updateItem = async () => {};
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    if (String(url).includes('api.groq.com')) {
      return { ok: true, json: async () => ({ choices: [{ message: { content: 'IMPORTANCE: high\\nPOST: High priority post' } }] }) };
    }
    return { ok: true, text: async () => feed([]) };
  };
  try {
    const stats = await scan(store, async () => {}, { GROQ_API_KEY: 'test-key', GROQ_MODEL: 'test-model' }, { scheduled: true });
    assert.ok(stats.processed >= 1);
    assert.equal(newHigh.status, 'draft');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('urgent Telegram reports become high-priority one-line auto-published posts', async () => {
  const sources = [{ id: 'wfwitness', active: true, urgentReports: true, reviewMode: 'auto_important', priority: 100, allowArticleImageLookup: false }];
  const settings = new Map([
    ['channel_id', -1],
    ['channel_username', '@IranLineNews'],
    ['auto_publish', true],
    ['show_source', false],
    ['admin_ids', []],
  ]);
  const item = {
    id: 1,
    sourceId: 'wfwitness',
    sourceName: 'wfwitness',
    title: 'انفجار در شهر',
    content: 'انفجار در شهر؛ مردم در محل هستند',
    status: 'new',
    retries: 0,
  };
  const store = {
    getSources: async () => sources,
    getSetting: async (key, fallback = null) => settings.has(key) ? settings.get(key) : fallback,
    setSetting: async (key, value) => settings.set(key, value),
    updateItem: async () => {},
  };
  const sent = [];
  const tg = async (method, params) => {
    sent.push({ method, params });
    return {};
  };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => ({
    ok: true,
    json: async () => ({ choices: [{ message: { content: 'IMPORTANCE: low\nPOST:\nانفجار در شهر\nمردم در محل هستند' } }] }),
  });
  try {
    const result = await processItem(store, tg, { GROQ_API_KEY: 'test-key', GROQ_MODEL: 'test-model' }, item, { scheduled: true, sources });
    assert.equal(result, 'done');
    assert.equal(item.status, 'published');
    assert.equal(item.importance, 'high');
    assert.ok(item.post.startsWith('🚨 <b>فوری:</b>'));
    assert.ok(!item.post.includes('\n'));
    const message = sent.find((entry) => entry.method === 'sendMessage');
    assert.ok(message);
    assert.ok(message.params.text.includes('فوری'));
    assert.ok(!message.params.text.includes('\n\n@IranLineNews'));
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('multi-paragraph Telegram items lose stale urgent state and use the standard post format', async () => {
  const sources = [{ id: 'wfwitness', active: true, urgentReports: true, reviewMode: 'auto_important', priority: 100, telegramMirror: true }];
  const settings = new Map([['admin_ids', []], ['auto_publish', false]]);
  const item = {
    id: 1,
    sourceId: 'wfwitness',
    sourceName: 'wfwitness',
    title: 'Original title',
    content: 'Paragraph one about an attack.\n\nParagraph two with more detail.',
    contentLineCount: 3,
    urgent: { type: 'report' },
    status: 'new',
    retries: 0,
  };
  const store = {
    getSources: async () => sources,
    getSetting: async (key, fallback = null) => settings.has(key) ? settings.get(key) : fallback,
    setSetting: async (key, value) => settings.set(key, value),
    updateItem: async () => {},
  };
  let systemPrompt = '';
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, options) => {
    systemPrompt = JSON.parse(options.body).messages[0].content;
    return { ok: true, json: async () => ({ choices: [{ message: { content: 'IMPORTANCE: high\nPOST:\n<b>Headline</b>\n\nBrief paragraph' } }] }) };
  };
  try {
    await processItem(store, async () => ({}), { GROQ_API_KEY: 'test-key', GROQ_MODEL: 'test-model' }, item, { scheduled: true, sources });
    assert.equal(item.urgent, undefined);
    assert.ok(!systemPrompt.includes('breaking-news editor'));
    assert.ok(item.post.includes('<b>Headline</b>'));
    assert.ok(item.post.includes('\n\nBrief paragraph'));
    assert.equal(item.status, 'draft');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('scan accumulates per-source fetch statistics across runs', async () => {
  const sources = [{ id: 'one', type: 'rss', url: 'https://one.test/feed', name: 'One', active: true, priority: 100 }];
  const store = makeStore(sources);
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => ({
    ok: true,
    text: async () => feed([{ title: 'Repeated story', link: 'https://example.com/repeated', content: 'Repeated body' }]),
  });
  try {
    await scan(store, async () => {}, {}, { scheduled: true });
    const stats = await scan(store, async () => {}, {}, { scheduled: true });
    assert.equal(stats.sourceStats.one.fetched, 2);
    assert.equal(stats.sourceStats.one.inserted, 1);
    assert.equal(stats.sourceStats.one.duplicates, 1);
    assert.equal(stats.sourceStats.one.lastScanFetched, 1);
    assert.equal(stats.sourceStats.one.lastScanDuplicates, 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
