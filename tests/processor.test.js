import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scan } from '../cloudflare/src/processor.js';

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
