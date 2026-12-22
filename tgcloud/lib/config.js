export const PROVIDERS = {
  groq: {
    name: 'Groq',
    url: 'https://api.groq.com/openai/v1/chat/completions',
    defaultModel: 'llama-3.3-70b-versatile',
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
  { id: 'bbc-persian', type: 'rss', url: 'http://www.bbc.co.uk/persian/index.xml', name: 'BBC Persian', active: true },
  { id: 'isna', type: 'rss', url: 'https://www.isna.ir/rss', name: 'ISNA (ایسنا)', active: true },
  { id: 'hamshahri', type: 'rss', url: 'https://www.hamshahrionline.ir/rss', name: 'Hamshahri Online (همشهری)', active: true },
  { id: 'tabnak', type: 'rss', url: 'https://www.tabnak.ir/fa/rss/allnews', name: 'Tabnak (تابناک)', active: true },
  { id: 'zoomit', type: 'rss', url: 'https://www.zoomit.ir/rss/', name: 'Zoomit (زومیت)', active: true },
  { id: 'aljazeera', type: 'rss', url: 'https://www.aljazeera.com/xml/rss/all.xml', name: 'Al Jazeera', active: true },
  { id: 'bbc-world', type: 'rss', url: 'http://feeds.bbci.co.uk/news/rss.xml', name: 'BBC World', active: true },
  { id: 'middle-east-eye', type: 'rss', url: 'https://www.middleeasteye.net/rss', name: 'Middle East Eye', active: true },
];

export const DEFAULTS = {
  autoPublish: false,
  maxRetries: 3,
  pendingPerScan: 5,
  feedItemLimit: 10,
};

export function maskKey(key) {
  if (typeof key !== 'string' || key.length <= 8) return '••••';
  return `${key.slice(0, 4)}••••${key.slice(-4)}`;
}
