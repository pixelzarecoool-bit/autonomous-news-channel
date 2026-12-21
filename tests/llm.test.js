import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generatePost } from '../tgcloud/lib/llm.js';

const item = { title: 'تیتر تست', content: 'متن تست', url: 'https://x.test/1', sourceName: 'Src' };

function okFetch(content) {
  const calls = [];
  const fetchFn = async (url, opts) => {
    calls.push({ url, opts });
    return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content } }] }) };
  };
  return { fetchFn, calls };
}

function failFetch(status = 401) {
  return async () => ({ ok: false, status, json: async () => ({}) });
}

test('returns AI text and importance on success and sends bearer auth', async () => {
  const { fetchFn, calls } = okFetch('IMPORTANCE: high\nPOST:\nپست تولیدشده');
  const result = await generatePost({
    fetchFn,
    providers: [{ id: 'k1', provider: 'groq', apiKey: 'secret-key' }],
    item,
  });
  assert.equal(result.text, 'پست تولیدشده');
  assert.equal(result.importance, 'high');
  assert.equal(result.provider, 'k1');
  assert.equal(result.model, 'llama-3.3-70b-versatile');
  assert.equal(calls[0].url, 'https://api.groq.com/openai/v1/chat/completions');
  assert.equal(calls[0].opts.headers.Authorization, 'Bearer secret-key');
  const body = JSON.parse(calls[0].opts.body);
  assert.equal(body.model, 'llama-3.3-70b-versatile');
  assert.ok(body.messages[0].content.includes('IMPORTANCE: high|low'));
  assert.ok(body.messages[1].content.includes('تیتر تست'));
});

test('falls back to the next provider when one fails', async () => {
  const good = okFetch('IMPORTANCE: low\nPOST:\nپست جایگزین');
  const fetchFn = async (url, opts) => {
    if (url.includes('groq')) return failFetch()(url, opts);
    return good.fetchFn(url, opts);
  };
  const result = await generatePost({
    fetchFn,
    providers: [
      { id: 'bad', provider: 'groq', apiKey: 'x' },
      { id: 'good', provider: 'gemini', apiKey: 'y' },
    ],
    item,
  });
  assert.equal(result.text, 'پست جایگزین');
  assert.equal(result.importance, 'low');
  assert.equal(result.provider, 'good');
});

test('custom provider requires baseUrl and falls through', async () => {
  const good = okFetch('POST:\nپست سفارشی');
  const result = await generatePost({
    fetchFn: good.fetchFn,
    providers: [
      { id: 'c1', provider: 'custom', apiKey: 'z' },
      { id: 'g1', provider: 'groq', apiKey: 'x', model: 'custom-model' },
    ],
    item,
  });
  assert.equal(result.provider, 'g1');
  assert.equal(result.model, 'custom-model');
  assert.equal(result.importance, 'low');
});

test('missing importance marker defaults to low and keeps raw text', async () => {
  const { fetchFn } = okFetch('متن بدون برچسب');
  const result = await generatePost({
    fetchFn,
    providers: [{ id: 'k1', provider: 'groq', apiKey: 'x' }],
    item,
  });
  assert.equal(result.importance, 'low');
  assert.equal(result.text, 'متن بدون برچسب');
});

test('throws when every provider fails', async () => {
  await assert.rejects(
    generatePost({ fetchFn: failFetch(), providers: [{ id: 'k1', provider: 'groq', apiKey: 'x' }], item }),
    /All LLM providers failed/,
  );
});

test('throws when no providers are configured', async () => {
  await assert.rejects(generatePost({ fetchFn: okFetch('x').fetchFn, providers: [], item }), /No LLM providers/);
});

test('throws on empty AI content', async () => {
  const fetchFn = async () => ({ ok: true, status: 200, json: async () => ({ choices: [] }) });
  await assert.rejects(
    generatePost({ fetchFn, providers: [{ id: 'k1', provider: 'groq', apiKey: 'x' }], item }),
    /All LLM providers failed/,
  );
});

test('throws when the post section is empty', async () => {
  const { fetchFn } = okFetch('IMPORTANCE: high\nPOST:\n   ');
  await assert.rejects(
    generatePost({ fetchFn, providers: [{ id: 'k1', provider: 'groq', apiKey: 'x' }], item }),
    /All LLM providers failed/,
  );
});
