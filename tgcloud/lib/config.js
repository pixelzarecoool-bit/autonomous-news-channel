export const PROVIDERS = {
  groq: {
    name: 'Groq',
    url: 'https://api.groq.com/openai/v1/chat/completions',
    defaultModel: 'openai/gpt-oss-120b',
  },
  gemini: {
    name: 'Google Gemini',
    url: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',
    defaultModel: 'gemini-2.0-flash-lite',
  },
  openrouter: {
    name: 'OpenRouter',
    url: 'https://openrouter.ai/api/v1/chat/completions',
    defaultModel: 'openai/gpt-4o-mini',
  },
  custom: {
    name: 'Custom OpenAI-compatible',
    url: null,
    defaultModel: 'gpt-4o-mini',
  },
};

export const DEFAULT_SOURCES = [
  { id: 'bbc-persian', type: 'rss', url: 'http://www.bbc.co.uk/persian/index.xml', name: 'BBC Persian', label: 'بی بی سی فارسی', profile: 'International Persian service - reliable for Iran and Middle East coverage', active: true },
  { id: 'isna', type: 'rss', url: 'https://www.isna.ir/rss', name: 'ISNA (ایسنا)', label: 'ایسنا', profile: 'Iranian state news agency - official narrative, lower priority for auto-publish', active: true },
  { id: 'hamshahri', type: 'rss', url: 'https://www.hamshahrionline.ir/rss', name: 'Hamshahri Online (همشهری)', label: 'همشهری', profile: 'Iranian newspaper - mostly domestic and local news, low auto-publish priority', active: true },
  { id: 'tabnak', type: 'rss', url: 'https://www.tabnak.ir/fa/rss/allnews', name: 'Tabnak (تابناک)', label: 'تابناک', profile: 'Iranian outlet - mixed domestic content, lower auto-publish priority', active: true },
  { id: 'zoomit', type: 'rss', url: 'https://www.zoomit.ir/rss/', name: 'Zoomit (زومیت)', label: 'زومیت', profile: 'Technology news - never auto-publish for a politics and war channel', active: true },
  { id: 'aljazeera', type: 'rss', url: 'https://www.aljazeera.com/xml/rss/all.xml', name: 'Al Jazeera', label: 'الجزیره', profile: 'International broadcaster - strong Middle East coverage, high priority', active: true },
  { id: 'bbc-world', type: 'rss', url: 'http://feeds.bbci.co.uk/news/rss.xml', name: 'BBC World', label: 'بی بی سی', profile: 'International - war and geopolitics, high priority', active: true },
  { id: 'middle-east-eye', type: 'rss', url: 'https://www.middleeasteye.net/rss', name: 'Middle East Eye', label: 'میدل ایست آی', profile: 'Middle East focused analysis - high priority', active: true },
];

export function mergeSources(stored) {
  if (!Array.isArray(stored)) return DEFAULT_SOURCES.map((s) => ({ ...s }));
  const defaultsById = new Map(DEFAULT_SOURCES.map((d) => [d.id, d]));
  return stored.map((s) => ({ ...(defaultsById.get(s.id) || {}), ...s }));
}

export const DEFAULTS = {
  autoPublish: false,
  maxRetries: 3,
  pendingPerScan: 5,
  feedItemLimit: 10,
  llmRequestDelayMs: 1000,
  llmProviderRetryDelayMs: 1000,
  storyDedupWindowMs: 3 * 24 * 3600 * 1000,
  staleItemMaxAgeMs: 3 * 24 * 3600 * 1000,
};

export function maskKey(key) {
  if (typeof key !== 'string' || key.length <= 8) return '••••';
  return `${key.slice(0, 4)}••••${key.slice(-4)}`;
}
