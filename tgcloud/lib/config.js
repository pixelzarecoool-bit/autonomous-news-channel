import { normalizeSourcePolicy, SOURCE_POLICY_DEFAULTS } from './sourcePolicy.js';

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
  {
    id: 'wfwitness',
    type: 'rss',
    url: 'https://rss.wudifeixue.com/telegram/channel/wfwitness',
    name: 'wfwitness',
    label: 'wfwitness',
    profile: 'Primary verified Telegram tip channel - priority for Iran, Middle East, international conflicts and urgent reports',
    priority: 100,
    reviewMode: 'auto_important',
    urgentReports: true,
    telegramMirror: true,
    allowArticleImageLookup: false,
  },
  {
    id: 'vahidonline',
    type: 'rss',
    url: 'https://rss.wudifeixue.com/telegram/channel/VahidOnline',
    name: 'VahidOnline',
    label: 'VahidOnline',
    profile: 'High-volume Telegram tip channel - only important Iran and Middle East stories plus urgent reports',
    priority: 90,
    reviewMode: 'important_only',
    urgentReports: true,
    requireBeatKeywords: true,
    maxPerScan: 1,
    telegramMirror: true,
    allowArticleImageLookup: false,
  },
  {
    id: 'guardian-world',
    type: 'rss',
    url: 'https://www.theguardian.com/world/rss',
    name: 'The Guardian World',
    label: 'گاردین',
    profile: 'International broadcaster - strong world and conflict coverage',
    priority: 80,
    reviewMode: 'auto_important',
  },
  {
    id: 'aljazeera',
    type: 'rss',
    url: 'https://www.aljazeera.com/xml/rss/all.xml',
    name: 'Al Jazeera',
    label: 'الجزیره',
    profile: 'International broadcaster - strong Middle East coverage, high priority',
    priority: 75,
    reviewMode: 'auto_important',
  },
  {
    id: 'nyt-world',
    type: 'rss',
    url: 'https://rss.nytimes.com/services/xml/rss/nyt/World.xml',
    name: 'The New York Times World',
    label: 'نیویورک تایمز',
    profile: 'International newspaper - world, politics and conflict coverage',
    priority: 70,
    reviewMode: 'auto_important',
  },
  {
    id: 'axios',
    type: 'rss',
    url: 'https://api.axios.com/feed/top/',
    name: 'Axios',
    label: 'اکسیوس',
    profile: 'International politics and policy - fast concise coverage',
    priority: 65,
    reviewMode: 'auto_important',
  },
  {
    id: 'euronews',
    type: 'rss',
    url: 'https://www.euronews.com/rss?level=theme&name=news',
    name: 'Euronews',
    label: 'یورونیوز',
    profile: 'European broadcaster - Europe, Ukraine and international economy coverage',
    priority: 60,
    reviewMode: 'auto_important',
  },
  {
    id: 'bbc-persian',
    type: 'rss',
    url: 'https://www.bbc.co.uk/persian/index.xml',
    name: 'BBC Persian',
    label: 'بی بی سی فارسی',
    profile: 'International Persian service - reliable for Iran and Middle East coverage',
    priority: 60,
    reviewMode: 'auto_important',
  },
  {
    id: 'bbc-world',
    type: 'rss',
    url: 'https://feeds.bbci.co.uk/news/rss.xml',
    name: 'BBC World',
    label: 'بی بی سی',
    profile: 'International - war and geopolitics, high priority',
    priority: 55,
    reviewMode: 'auto_important',
  },
  {
    id: 'middle-east-eye',
    type: 'rss',
    url: 'https://www.middleeasteye.net/rss',
    name: 'Middle East Eye',
    label: 'میدل ایست آی',
    profile: 'Middle East focused analysis - high priority',
    priority: 55,
    reviewMode: 'auto_important',
  },
  {
    id: 'irna',
    type: 'rss',
    url: 'https://www.irna.ir/rss',
    name: 'IRNA (ایرنا)',
    label: 'ایرنا',
    profile: 'Iranian state news agency - retained as the single low-priority Iranian source for admin review',
    priority: 20,
    reviewMode: 'admin_review',
    maxPerScan: 1,
  },
].map((source) => ({ active: true, ...SOURCE_POLICY_DEFAULTS, ...source }));

const LEGACY_SOURCE_METADATA = [
  { id: 'isna', name: 'ISNA (ایسنا)', label: 'ایسنا', profile: 'Iranian state news agency - official narrative, lower priority for auto-publish', reviewMode: 'admin_review' },
  { id: 'hamshahri', name: 'Hamshahri Online (همشهری)', label: 'همشهری', profile: 'Iranian newspaper - mostly domestic and local news, low auto-publish priority', reviewMode: 'admin_review' },
  { id: 'tabnak', name: 'Tabnak (تابناک)', label: 'تابناک', profile: 'Iranian outlet - mixed domestic content, lower auto-publish priority', reviewMode: 'admin_review' },
  { id: 'zoomit', name: 'Zoomit (زومیت)', label: 'زومیت', profile: 'Technology news - never auto-publish for a politics and war channel', reviewMode: 'admin_review' },
];

export function mergeSources(stored) {
  if (!Array.isArray(stored)) return DEFAULT_SOURCES.map((source) => ({ ...source }));
  const defaultsById = new Map([...DEFAULT_SOURCES, ...LEGACY_SOURCE_METADATA].map((source) => [source.id, source]));
  return stored.map((source) => normalizeSourcePolicy({ ...(defaultsById.get(source.id) || {}), ...source }));
}

export function findDefaultSource(url) {
  const normalized = String(url || '').replace(/\/+$/, '');
  return DEFAULT_SOURCES.find((source) => source.url.replace(/\/+$/, '') === normalized) || null;
}

export const SOURCE_PRESET_VERSION = 2;
const RETIRED_SOURCE_IDS = new Set(['isna', 'hamshahri', 'tabnak', 'zoomit']);

function sourceUrlKey(url) {
  return String(url || '').replace(/\/+$/, '').toLowerCase();
}

function canonicalize(value) {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonicalize(value[key])]));
  }
  return value;
}

export function applySourcePreset(existing, preset) {
  if (!existing || !preset) return existing;
  return {
    ...existing,
    ...preset,
    id: existing.id,
    name: existing.name || preset.name,
    active: existing.active !== false,
  };
}

export function reconcileSources(stored) {
  if (!Array.isArray(stored) || stored.length === 0) {
    return { sources: Array.isArray(stored) ? [...stored] : [], changed: false };
  }
  const sources = [];
  const seenIds = new Set();
  const seenUrls = new Set();
  for (const source of stored) {
    if (RETIRED_SOURCE_IDS.has(source.id)) continue;
    const urlKey = sourceUrlKey(source.url);
    if (seenIds.has(source.id) || (urlKey && seenUrls.has(urlKey))) continue;
    seenIds.add(source.id);
    if (urlKey) seenUrls.add(urlKey);
    sources.push({ ...source });
  }
  for (const preset of DEFAULT_SOURCES) {
    const presetUrl = sourceUrlKey(preset.url);
    const index = sources.findIndex((source) => source.id === preset.id || sourceUrlKey(source.url) === presetUrl);
    if (index >= 0) {
      sources[index] = applySourcePreset(sources[index], preset);
    } else {
      sources.push({ ...preset });
      seenIds.add(preset.id);
      seenUrls.add(presetUrl);
    }
  }
  const deduped = [];
  const ids = new Set();
  const urls = new Set();
  for (const source of sources) {
    const urlKey = sourceUrlKey(source.url);
    if (ids.has(source.id) || (urlKey && urls.has(urlKey))) continue;
    ids.add(source.id);
    if (urlKey) urls.add(urlKey);
    deduped.push(source);
  }
  return { sources: deduped, changed: JSON.stringify(canonicalize(deduped)) !== JSON.stringify(canonicalize(stored)) };
}

export const DEFAULTS = {
  autoPublish: false,
  maxRetries: 3,
  pendingPerScan: 5,
  scheduledPendingPerScan: 3,
  sourcesPerScan: 3,
  scheduledSourcesPerScan: null,
  feedItemLimit: 10,
  scheduledFeedItemLimit: 1,
  telegramFeedItemLimit: 3,
  scanCron: '*/5 * * * *',
  fetchTimeoutMs: 8000,
  mediaMaxBytes: 10 * 1024 * 1024,
  recentDedupLimit: 250,
  llmRequestDelayMs: 1000,
  llmProviderRetryDelayMs: 1000,
  storyDedupWindowMs: 3 * 24 * 3600 * 1000,
  staleItemMaxAgeMs: 3 * 24 * 3600 * 1000,
};

export function maskKey(key) {
  if (typeof key !== 'string' || key.length <= 8) return '••••';
  return `${key.slice(0, 4)}••••${key.slice(-4)}`;
}
