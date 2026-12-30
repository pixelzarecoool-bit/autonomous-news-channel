import { test } from 'node:test';
import assert from 'node:assert/strict';
import { processItem } from '../cloudflare/src/processor.js';

test('wfwitness copies of an official secondary story are rejected before generation', async () => {
  const sources = [
    { id: 'wfwitness', active: true, telegramMirror: true, urgentReports: true, reviewMode: 'auto_important' },
    { id: 'bbc-persian', active: true, reviewMode: 'auto_important' },
  ];
  const official = {
    id: 1,
    sourceId: 'bbc-persian',
    guid: 'official-story',
    url: 'https://example.com/story',
    title: 'Same story',
    content: 'Same body',
    status: 'published',
  };
  const item = {
    id: 2,
    sourceId: 'wfwitness',
    guid: 'mirror-story',
    url: 'https://www.example.com/story/',
    title: 'Same story',
    content: 'Same body',
    status: 'new',
    retries: 0,
  };
  const store = {
    getSources: async () => sources,
    listItems: async () => [official],
    updateItem: async () => {},
  };
  let generationCalled = false;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => {
    generationCalled = true;
    throw new Error('generation should not run');
  };
  try {
    const result = await processItem(store, async () => ({}), { GROQ_API_KEY: 'test-key' }, item, { sources });
    assert.equal(result, 'discarded');
    assert.equal(item.status, 'rejected');
    assert.equal(item.error, 'Duplicate of an official secondary source');
    assert.equal(generationCalled, false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
