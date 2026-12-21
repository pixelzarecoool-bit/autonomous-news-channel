import { PROVIDERS } from './config.js';
import { buildPrompt, SYSTEM_PROMPT } from './format.js';

async function callProvider({ fetchFn, provider, item }) {
  const def = PROVIDERS[provider.provider] || PROVIDERS.custom;
  const url = provider.baseUrl || def.url;
  if (!url) throw new Error(`Provider "${provider.provider}" requires a baseUrl`);
  const model = provider.model || def.defaultModel;
  const res = await fetchFn(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${provider.apiKey}`,
    },
    body: JSON.stringify({
      model,
      messages: [
        { role: 'system', content: SYSTEM_PROMPT },
        { role: 'user', content: buildPrompt(item) },
      ],
      temperature: 0.7,
      max_tokens: 512,
    }),
  });
  if (!res.ok) throw new Error(`${def.name} HTTP ${res.status}`);
  const data = await res.json();
  const text = data?.choices?.[0]?.message?.content;
  if (!text || !String(text).trim()) throw new Error(`${def.name} returned empty content`);
  return { text: String(text).trim(), provider: provider.id || provider.provider, model };
}

export async function generatePost({ fetchFn, providers, item }) {
  if (!Array.isArray(providers) || providers.length === 0) {
    throw new Error('No LLM providers configured');
  }
  const errors = [];
  for (const provider of providers) {
    try {
      return await callProvider({ fetchFn, provider, item });
    } catch (e) {
      errors.push(`${provider.id || provider.provider}: ${e.message}`);
      console.warn('LLM provider failed', { provider: provider.id || provider.provider, error: e.message });
    }
  }
  throw new Error(`All LLM providers failed -> ${errors.join(' | ')}`);
}
