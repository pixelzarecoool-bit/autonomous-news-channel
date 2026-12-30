import { PROVIDERS, PROVIDER_PRIORITY, DEFAULTS } from './config.js';
import { buildPrompt, postStyleForItem, systemPromptForItem } from './format.js';

function parseAssistantContent(raw, providerName) {
  const content = String(raw || '').trim();
  if (!content) throw new Error(`${providerName} returned empty content`);
  const importanceMatch = content.match(/IMPORTANCE:\s*(high|low)/i);
  const importance = importanceMatch ? importanceMatch[1].toLowerCase() : 'low';
  const postMatch = content.match(/POST:\s*([\s\S]*)$/i);
  const text = (postMatch ? postMatch[1] : content).trim();
  if (!text) throw new Error(`${providerName} returned empty post`);
  return { text, importance };
}

const discoveredModels = new Map();

async function discoverModel({ fetchFn, provider, def, url }) {
  const cacheKey = provider.id || provider.provider;
  if (discoveredModels.has(cacheKey)) return discoveredModels.get(cacheKey);
  const modelsUrl = url.replace(/\/chat\/completions\/?$/, '/models');
  const res = await fetchFn(modelsUrl, { method: 'GET', headers: { Authorization: `Bearer ${provider.apiKey}` } });
  if (!res.ok) {
    const error = new Error(`${def.name} model discovery HTTP ${res.status}`);
    error.status = res.status;
    throw error;
  }
  const data = await res.json();
  const ids = (data?.data || []).map((m) => m.id).filter(Boolean);
  const preferred = ids.find((id) => /gpt-oss|llama|gemma|qwen/i.test(id)) || ids[0];
  if (!preferred) throw new Error(`${def.name} returned no models`);
  discoveredModels.set(cacheKey, preferred);
  return preferred;
}

async function callProvider({ fetchFn, provider, item }) {
  const def = PROVIDERS[provider.provider] || PROVIDERS.custom;
  const url = provider.baseUrl || def.url;
  if (!url) throw new Error(`Provider "${provider.provider}" requires a baseUrl`);
  const model = provider.model || def.defaultModel;
  const style = postStyleForItem(item);
  const maxTokens = style === 'secondary' ? 900 : style === 'short' ? 192 : style === 'urgent' || style === 'rumor' ? 256 : 512;
  const temperature = style === 'secondary' ? 0.5 : style === 'short' || style === 'urgent' || style === 'rumor' ? 0.35 : 0.65;
  const res = await fetchFn(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${provider.apiKey}`,
    },
    body: JSON.stringify({
      model,
      messages: [
        { role: 'system', content: systemPromptForItem(item) },
        { role: 'user', content: buildPrompt(item) },
      ],
      temperature,
      max_tokens: maxTokens,
    }),
  });
  if (!res.ok) {
    if (res.status === 404 && !provider.model) {
      const discovered = await discoverModel({ fetchFn, provider, def, url });
      return callProvider({ fetchFn, provider: { ...provider, model: discovered }, item });
    }
    const error = new Error(`${def.name} HTTP ${res.status}`);
    error.status = res.status;
    throw error;
  }
  const data = await res.json();
  const parsed = parseAssistantContent(data?.choices?.[0]?.message?.content, def.name);
  return { ...parsed, provider: provider.id || provider.provider, model };
}

const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function generatePost({ fetchFn, providers, item, sleepFn = defaultSleep }) {
  if (!Array.isArray(providers) || providers.length === 0) {
    throw new Error('No LLM providers configured');
  }
  const errors = [];
  let rateLimited = false;
  const orderedProviders = providers
    .map((provider, index) => ({ provider, index }))
    .sort((a, b) => (PROVIDER_PRIORITY[a.provider.provider] ?? 99) - (PROVIDER_PRIORITY[b.provider.provider] ?? 99) || a.index - b.index)
    .map(({ provider }) => provider);
  for (let index = 0; index < orderedProviders.length; index += 1) {
    const provider = orderedProviders[index];
    try {
      return await callProvider({ fetchFn, provider, item });
    } catch (e) {
      if (e.status === 429) rateLimited = true;
      errors.push(`${provider.id || provider.provider}: ${e.message}`);
      console.warn('LLM provider failed', { provider: provider.id || provider.provider, error: e.message });
      if (e.status === 429 && index < providers.length - 1) {
        await sleepFn(DEFAULTS.llmProviderRetryDelayMs);
      }
    }
  }
  const error = new Error(`All LLM providers failed -> ${errors.join(' | ')}`);
  error.rateLimited = rateLimited;
  throw error;
}
