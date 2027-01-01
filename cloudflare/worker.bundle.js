// tgcloud/lib/sourcePolicy.js
var SOURCE_POLICY_DEFAULTS = {
  priority: 50,
  reviewMode: "auto_important",
  urgentReports: false,
  requireBeatKeywords: false,
  maxPerScan: null,
  mediaPolicy: "auto",
  telegramMirror: false,
  allowArticleImageLookup: true
};
var BEAT_KEYWORDS = [
  "iran",
  "irani",
  "middle east",
  "israel",
  "israeli",
  "usa",
  "america",
  "ukraine",
  "russian",
  "russia",
  "gaza",
  "lebanon",
  "syria",
  "iraq",
  "turkey",
  "gulf",
  "tehran",
  "beirut",
  "baghdad",
  "damascus",
  "kyiv",
  "\u0627\u06CC\u0631\u0627\u0646",
  "\u0627\u06CC\u0631\u0627\u0646\u06CC",
  "\u062E\u0627\u0648\u0631\u0645\u06CC\u0627\u0646\u0647",
  "\u0627\u0633\u0631\u0627\u0626\u06CC\u0644",
  "\u0627\u0633\u0631\u0627\u0626\u06CC\u0644\u06CC",
  "\u0622\u0645\u0631\u06CC\u06A9\u0627",
  "\u0627\u0648\u06A9\u0631\u0627\u06CC\u0646",
  "\u0631\u0648\u0633\u06CC\u0647",
  "\u0631\u0648\u0633\u06CC",
  "\u063A\u0632\u0647",
  "\u0644\u0628\u0646\u0627\u0646",
  "\u0633\u0648\u0631\u06CC\u0647",
  "\u0639\u0631\u0627\u0642",
  "\u062A\u0631\u06A9\u06CC\u0647",
  "\u062E\u0644\u06CC\u062C",
  "\u062A\u0647\u0631\u0627\u0646",
  "\u0628\u06CC\u0631\u0648\u062A",
  "\u0628\u063A\u062F\u0627\u062F",
  "\u062F\u0645\u0634\u0642",
  "\u06A9\u06CC\u200C\u06CC\u0641",
  "\u0627\u0646\u0641\u062C\u0627\u0631",
  "\u062D\u0645\u0644\u0647",
  "\u0645\u0648\u0634\u06A9",
  "\u067E\u0647\u067E\u0627\u062F",
  "\u062C\u0632\u06CC\u0631\u0647",
  "\u0634\u0647\u0631"
];
var URGENT_EVENT_RE = /انفجار|انفجارات|منفجر|حمله|موشک|پهپاد|دრონ|تخریب|آتش‌سوزی|سقوط|explosion|explosions|attack|strike|missile|drone|airstrike/i;
var RUMOR_RE = /شایعه|گفته\s+می‌شود|حاکی\s+از|به\s+نقل\s+از|به\s+گزارش|گزارش\s+ها|به\s+گفته|ظاهراً|احتمال|rumou?rs?|reportedly|according\s+to/i;
function itemText(item) {
  return String(item?.content || item?.title || "").trim();
}
function compactText(value) {
  return String(value || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}
function normalizeSourcePolicy(source = {}) {
  return { ...SOURCE_POLICY_DEFAULTS, ...source };
}
function hasBeatKeyword(item) {
  const text = compactText(`${item?.title || ""} ${item?.content || ""}`).toLowerCase();
  return BEAT_KEYWORDS.some((keyword) => text.includes(keyword.toLowerCase()));
}
function classifyUrgentReport(item, source = {}) {
  const policy = normalizeSourcePolicy(source);
  if (!policy.urgentReports) return null;
  const raw = itemText(item);
  const hasLineCount = Number.isInteger(item?.contentLineCount);
  const lineCount = hasLineCount ? item.contentLineCount : String(raw || "").split(/\r?\n/).filter((line) => line.trim()).length;
  const missingMirrorLineCount = policy.telegramMirror && !hasLineCount && !/\r?\n/.test(String(raw || ""));
  if (!raw || lineCount > 1 || missingMirrorLineCount) return null;
  const text = compactText(raw);
  if (!text || text.length > 700 || !URGENT_EVENT_RE.test(text)) return null;
  return { type: RUMOR_RE.test(text) ? "rumor" : "report" };
}
function isWfWitnessSource(source) {
  return source?.id === "wfwitness" || source?.telegramMirror === true;
}
function sourcePostStyle(source) {
  if (!source || source.id === "forward") return "standard";
  return isWfWitnessSource(source) ? "wfwitness" : "secondary";
}
function isSecondarySource(source) {
  return sourcePostStyle(source) === "secondary";
}
function classifyPostStyle(item, source = {}) {
  const style = sourcePostStyle(source);
  if (style !== "wfwitness") return style;
  const raw = [item?.title, itemText(item)].filter(Boolean).join(" ");
  const text = compactText(raw);
  if (/^(?:🚨\s*)?(?:فوری|گزارش مردمی)\s*[:：]/u.test(text)) return "urgent";
  if (/^(?:⚠️\s*)?(?:شایعه|غیررسمی)\s*[:：]/u.test(text)) return "rumor";
  const urgent = classifyUrgentReport({ ...item, content: raw }, source);
  if (urgent) return urgent.type === "rumor" ? "rumor" : "urgent";
  const hasLineCount = Number.isInteger(item?.contentLineCount);
  const lineCount = hasLineCount ? item.contentLineCount : String(raw || "").split(/\r?\n/).filter((line) => line.trim()).length;
  const words = text.split(/\s+/).filter(Boolean);
  if (lineCount <= 1 && words.length <= 14 && !/[.!?؟。]\s+\S/.test(text)) return "short";
  return "standard";
}
function triageItem(item, source = {}) {
  const policy = normalizeSourcePolicy(source);
  const urgent = classifyUrgentReport(item, policy);
  if (urgent) return { skip: false, urgent };
  if (policy.requireBeatKeywords && !hasBeatKeyword(item)) {
    return { skip: true, urgent: null, reason: "outside_source_beat" };
  }
  return { skip: false, urgent: null };
}
function shouldDiscardForPolicy(item, source = {}) {
  const policy = normalizeSourcePolicy(source);
  return policy.reviewMode === "important_only" && item.importance !== "high" && !item.urgent;
}
function shouldAutoPublish({ item, source = null, autoPublish, channelId }) {
  if (!autoPublish || !channelId || item.sourceId === "forward") return false;
  const policy = normalizeSourcePolicy(source || {});
  if (policy.reviewMode === "draft_only" || policy.reviewMode === "admin_review") return false;
  if (item.urgent) return true;
  return item.importance === "high";
}
function selectSourceBatch(sources, { cursor = 0, limit = 3 } = {}) {
  const sorted = [...Array.isArray(sources) ? sources : []].map((source) => normalizeSourcePolicy(source)).sort((a, b) => b.priority - a.priority || String(a.id).localeCompare(String(b.id)));
  if (limit === null || limit === Infinity || limit >= sorted.length) return { sources: sorted, nextCursor: 0 };
  if (limit <= 0) return { sources: [], nextCursor: 0 };
  const primaryCount = limit <= 1 ? 0 : Math.min(2, limit - 1);
  const primary = sorted.slice(0, primaryCount);
  const rotating = sorted.slice(primaryCount);
  const rotatingCount = limit - primary.length;
  const batch = [...primary];
  const start = Number.isInteger(cursor) && rotating.length > 0 ? Math.abs(cursor) % rotating.length : 0;
  for (let index = 0; index < rotatingCount; index += 1) {
    batch.push(rotating[(start + index) % rotating.length]);
  }
  return { sources: batch, nextCursor: rotating.length === 0 ? 0 : (start + rotatingCount) % rotating.length };
}
function selectPendingItemsRoundRobin(items, sources, { limit = 5, cursor = 0 } = {}) {
  const sourceList = [...Array.isArray(sources) ? sources : []].filter((source) => source && source.active !== false).map((source) => normalizeSourcePolicy(source)).sort((a, b) => b.priority - a.priority || String(a.id).localeCompare(String(b.id)));
  const sourceMap = new Map(sourceList.map((source) => [source.id, source]));
  const groups = /* @__PURE__ */ new Map();
  for (const item of Array.isArray(items) ? items : []) {
    if (!item || item.sourceId === void 0 || item.sourceId === null) continue;
    if (item.status && item.status !== "new") continue;
    if (!groups.has(item.sourceId)) groups.set(item.sourceId, []);
    groups.get(item.sourceId).push(item);
  }
  const sourceIds = sourceList.map((source) => source.id);
  for (const sourceId of groups.keys()) {
    if (!sourceIds.includes(sourceId)) sourceIds.push(sourceId);
  }
  for (const group of groups.values()) {
    group.sort((a, b) => Boolean(b.urgent) - Boolean(a.urgent) || (a.id || 0) - (b.id || 0));
  }
  const total = sourceIds.length;
  const safeLimit = Math.max(0, Math.floor(Number(limit) || 0));
  if (total === 0 || safeLimit === 0) return { items: [], nextCursor: 0 };
  const start = Number.isInteger(cursor) ? Math.abs(cursor) % total : 0;
  const selected = [];
  const counts = /* @__PURE__ */ new Map();
  let lastSelectedOffset = -1;
  for (let pass = 0; pass < 2 && selected.length < safeLimit; pass += 1) {
    for (let offset = 0; offset < total && selected.length < safeLimit; offset += 1) {
      const sourceId = sourceIds[(start + offset) % total];
      const group = groups.get(sourceId) || [];
      const maximum = sourceMap.get(sourceId)?.maxPerScan;
      const count = counts.get(sourceId) || 0;
      if (group.length === 0 || maximum !== null && maximum !== void 0 && count >= maximum) continue;
      selected.push(group.shift());
      counts.set(sourceId, count + 1);
      lastSelectedOffset = offset;
    }
  }
  const nextCursor = selected.length > 0 ? (start + lastSelectedOffset + 1) % total : (start + 1) % total;
  return { items: selected, nextCursor };
}

// tgcloud/lib/config.js
var PROVIDER_PRIORITY = { gemini: 0, groq: 1, openrouter: 2, custom: 3 };
var PROVIDERS = {
  groq: {
    name: "Groq",
    url: "https://api.groq.com/openai/v1/chat/completions",
    defaultModel: "openai/gpt-oss-120b"
  },
  gemini: {
    name: "Google Gemini",
    url: "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
    defaultModel: "gemini-2.0-flash-lite"
  },
  openrouter: {
    name: "OpenRouter",
    url: "https://openrouter.ai/api/v1/chat/completions",
    defaultModel: "openai/gpt-4o-mini"
  },
  custom: {
    name: "Custom OpenAI-compatible",
    url: null,
    defaultModel: "gpt-4o-mini"
  }
};
var DEFAULT_SOURCES = [
  {
    id: "wfwitness",
    type: "rss",
    url: "https://rss.wudifeixue.com/telegram/channel/wfwitness",
    name: "wfwitness",
    label: "wfwitness",
    profile: "Primary verified Telegram tip channel - priority for Iran, Middle East, international conflicts and urgent reports",
    priority: 100,
    reviewMode: "auto_important",
    urgentReports: true,
    telegramMirror: true,
    allowArticleImageLookup: false
  },
  {
    id: "guardian-world",
    type: "rss",
    url: "https://www.theguardian.com/world/rss",
    name: "The Guardian World",
    label: "\u06AF\u0627\u0631\u062F\u06CC\u0646",
    profile: "International broadcaster - strong world and conflict coverage",
    priority: 80,
    reviewMode: "auto_important"
  },
  {
    id: "nyt-world",
    type: "rss",
    url: "https://rss.nytimes.com/services/xml/rss/nyt/World.xml",
    name: "The New York Times World",
    label: "\u0646\u06CC\u0648\u06CC\u0648\u0631\u06A9 \u062A\u0627\u06CC\u0645\u0632",
    profile: "International newspaper - world, politics and conflict coverage",
    priority: 70,
    reviewMode: "auto_important"
  },
  {
    id: "axios",
    type: "rss",
    url: "https://api.axios.com/feed/top/",
    name: "Axios",
    label: "\u0627\u06A9\u0633\u06CC\u0648\u0633",
    profile: "International politics and policy - fast concise coverage",
    priority: 65,
    reviewMode: "auto_important"
  },
  {
    id: "euronews",
    type: "rss",
    url: "https://www.euronews.com/rss?level=theme&name=news",
    name: "Euronews",
    label: "\u06CC\u0648\u0631\u0648\u0646\u06CC\u0648\u0632",
    profile: "European broadcaster - Europe, Ukraine and international economy coverage",
    priority: 60,
    reviewMode: "auto_important"
  },
  {
    id: "bbc-persian",
    type: "rss",
    url: "https://www.bbc.co.uk/persian/index.xml",
    name: "BBC Persian",
    label: "\u0628\u06CC \u0628\u06CC \u0633\u06CC \u0641\u0627\u0631\u0633\u06CC",
    profile: "International Persian service - reliable for Iran and Middle East coverage",
    priority: 60,
    reviewMode: "auto_important"
  },
  {
    id: "bbc-world",
    type: "rss",
    url: "https://feeds.bbci.co.uk/news/rss.xml",
    name: "BBC World",
    label: "\u0628\u06CC \u0628\u06CC \u0633\u06CC",
    profile: "International - war and geopolitics, high priority",
    priority: 55,
    reviewMode: "auto_important"
  },
  {
    id: "irna",
    type: "rss",
    url: "https://www.irna.ir/rss",
    name: "IRNA (\u0627\u06CC\u0631\u0646\u0627)",
    label: "\u0627\u06CC\u0631\u0646\u0627",
    profile: "Iranian state news agency - retained as the single low-priority Iranian source for admin review",
    priority: 20,
    reviewMode: "admin_review",
    maxPerScan: 1
  }
].map((source) => ({ active: true, ...SOURCE_POLICY_DEFAULTS, ...source }));
var LEGACY_SOURCE_METADATA = [
  { id: "isna", name: "ISNA (\u0627\u06CC\u0633\u0646\u0627)", label: "\u0627\u06CC\u0633\u0646\u0627", profile: "Iranian state news agency - official narrative, lower priority for auto-publish", reviewMode: "admin_review" },
  { id: "hamshahri", name: "Hamshahri Online (\u0647\u0645\u0634\u0647\u0631\u06CC)", label: "\u0647\u0645\u0634\u0647\u0631\u06CC", profile: "Iranian newspaper - mostly domestic and local news, low auto-publish priority", reviewMode: "admin_review" },
  { id: "tabnak", name: "Tabnak (\u062A\u0627\u0628\u0646\u0627\u06A9)", label: "\u062A\u0627\u0628\u0646\u0627\u06A9", profile: "Iranian outlet - mixed domestic content, lower auto-publish priority", reviewMode: "admin_review" },
  { id: "zoomit", name: "Zoomit (\u0632\u0648\u0645\u06CC\u062A)", label: "\u0632\u0648\u0645\u06CC\u062A", profile: "Technology news - never auto-publish for a politics and war channel", reviewMode: "admin_review" }
];
function mergeSources(stored) {
  if (!Array.isArray(stored)) return DEFAULT_SOURCES.map((source) => ({ ...source }));
  const defaultsById = new Map([...DEFAULT_SOURCES, ...LEGACY_SOURCE_METADATA].map((source) => [source.id, source]));
  return stored.map((source) => normalizeSourcePolicy({ ...defaultsById.get(source.id) || {}, ...source }));
}
function findDefaultSource(url) {
  const normalized = String(url || "").replace(/\/+$/, "");
  return DEFAULT_SOURCES.find((source) => source.url.replace(/\/+$/, "") === normalized) || null;
}
var SOURCE_PRESET_VERSION = 3;
var RETIRED_SOURCE_IDS = /* @__PURE__ */ new Set(["isna", "hamshahri", "tabnak", "zoomit", "vahidonline", "aljazeera", "middle-east-eye"]);
var RETIRED_SOURCE_URLS = /* @__PURE__ */ new Set([
  "https://rss.wudifeixue.com/telegram/channel/vahidonline",
  "https://www.aljazeera.com/xml/rss/all.xml",
  "https://www.middleeasteye.net/rss"
]);
function sourceUrlKey(url) {
  return String(url || "").replace(/\/+$/, "").toLowerCase();
}
function isRetiredSourceUrl(url) {
  return RETIRED_SOURCE_URLS.has(sourceUrlKey(url));
}
function canonicalize(value) {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonicalize(value[key])]));
  }
  return value;
}
function applySourcePreset(existing, preset) {
  if (!existing || !preset) return existing;
  return {
    ...existing,
    ...preset,
    id: existing.id,
    name: existing.name || preset.name,
    active: existing.active !== false
  };
}
function reconcileSources(stored) {
  if (!Array.isArray(stored) || stored.length === 0) {
    return { sources: Array.isArray(stored) ? [...stored] : [], changed: false };
  }
  const sources = [];
  const seenIds = /* @__PURE__ */ new Set();
  const seenUrls = /* @__PURE__ */ new Set();
  for (const source of stored) {
    if (RETIRED_SOURCE_IDS.has(source.id) || isRetiredSourceUrl(source.url)) continue;
    const urlKey = sourceUrlKey(source.url);
    if (seenIds.has(source.id) || urlKey && seenUrls.has(urlKey)) continue;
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
  const ids = /* @__PURE__ */ new Set();
  const urls = /* @__PURE__ */ new Set();
  for (const source of sources) {
    const urlKey = sourceUrlKey(source.url);
    if (ids.has(source.id) || urlKey && urls.has(urlKey)) continue;
    ids.add(source.id);
    if (urlKey) urls.add(urlKey);
    deduped.push(source);
  }
  return { sources: deduped, changed: JSON.stringify(canonicalize(deduped)) !== JSON.stringify(canonicalize(stored)) };
}
var DEFAULTS = {
  autoPublish: false,
  maxRetries: 3,
  pendingPerScan: 5,
  scheduledPendingPerScan: 3,
  sourcesPerScan: 3,
  scheduledSourcesPerScan: null,
  feedItemLimit: 10,
  scheduledFeedItemLimit: 1,
  telegramFeedItemLimit: 3,
  scanCron: "*/5 * * * *",
  fetchTimeoutMs: 8e3,
  mediaMaxBytes: 10 * 1024 * 1024,
  recentDedupLimit: 250,
  llmRequestDelayMs: 1e3,
  llmProviderRetryDelayMs: 1e3,
  storyDedupWindowMs: 3 * 24 * 3600 * 1e3,
  staleItemMaxAgeMs: 3 * 24 * 3600 * 1e3
};

// cloudflare/src/store.js
function createStore(env) {
  const DB = env.DB;
  let migrationChecked = false;
  async function getSetting(key, fallback = null) {
    const row = await DB.prepare("SELECT value FROM settings WHERE key = ?").bind(key).first();
    if (!row) return fallback;
    try {
      return JSON.parse(row.value);
    } catch {
      return fallback;
    }
  }
  async function setSetting(key, value) {
    await DB.prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(key, JSON.stringify(value)).run();
  }
  async function getSources() {
    const stored = await getSetting("sources", null);
    let sources = mergeSources(stored);
    if (!migrationChecked && Array.isArray(stored)) {
      migrationChecked = true;
      const version = await getSetting("source_preset_version", 0);
      if (version < SOURCE_PRESET_VERSION) {
        if (stored.length > 0) {
          const migrated = reconcileSources(sources);
          if (migrated.changed) {
            await setSources(migrated.sources);
            sources = migrated.sources;
          }
        }
        await setSetting("source_preset_version", SOURCE_PRESET_VERSION);
      }
    }
    return sources;
  }
  async function setSources(sources) {
    await setSetting("sources", sources);
  }
  function rowToItem(row) {
    const item = JSON.parse(row.data);
    item.id = row.id;
    return item;
  }
  async function listItems() {
    const { results } = await DB.prepare("SELECT id, data FROM items").all();
    return results.map(rowToItem);
  }
  async function getItemByGuid(guid) {
    const row = await DB.prepare("SELECT id, data FROM items WHERE guid = ?").bind(guid).first();
    if (row) return rowToItem(row);
    const expired = await getSetting(`expired:${guid}`, false);
    return expired ? { guid, status: "expired" } : null;
  }
  async function getExpiredKeys(keys = null) {
    if (Array.isArray(keys)) {
      const uniqueKeys = [...new Set(keys.filter(Boolean))];
      if (uniqueKeys.length === 0) return [];
      const placeholders = uniqueKeys.map(() => "?").join(",");
      const { results: results2 } = await DB.prepare(`SELECT key FROM settings WHERE key IN (${placeholders})`).bind(...uniqueKeys.map((key) => `expired:${key}`)).all();
      return results2.map((row) => row.key.slice("expired:".length));
    }
    const { results } = await DB.prepare("SELECT key FROM settings WHERE key LIKE 'expired:%'").all();
    return results.map((row) => row.key.slice("expired:".length));
  }
  async function findItemsByKeys({ guids = [], urls = [] } = {}) {
    const clauses = [];
    const params = [];
    if (guids.length > 0) {
      clauses.push(`guid IN (${guids.map(() => "?").join(",")})`);
      params.push(...guids);
    }
    if (urls.length > 0) {
      clauses.push(`json_extract(data, '$.dedup.url') IN (${urls.map(() => "?").join(",")})`);
      params.push(...urls);
    }
    if (clauses.length === 0) return [];
    const { results } = await DB.prepare(`SELECT id, data FROM items WHERE ${clauses.join(" OR ")}`).bind(...params).all();
    return results.map(rowToItem);
  }
  async function listRecentItems(limit = 250) {
    const { results } = await DB.prepare("SELECT id, data FROM items ORDER BY id DESC LIMIT ?").bind(limit).all();
    return results.map(rowToItem);
  }
  async function listNewItems(limit = 100) {
    const { results } = await DB.prepare("SELECT id, data FROM items WHERE json_extract(data, '$.status') = 'new' ORDER BY id ASC LIMIT ?").bind(limit).all();
    return results.map(rowToItem);
  }
  async function listPrioritizedNewItems(sources, limit = 100) {
    const activeSources = (Array.isArray(sources) ? sources : []).filter((source) => source && source.id !== void 0 && source.active !== false);
    const sourceIds = activeSources.map((source) => String(source.id));
    const params = [];
    const sourceClauses = [`json_extract(data, '$.sourceId') = 'forward'`];
    if (sourceIds.length > 0) {
      sourceClauses.push(`json_extract(data, '$.sourceId') IN (${sourceIds.map(() => "?").join(",")})`);
      params.push(...sourceIds);
    }
    const perSourceLimit = Math.max(1, Math.floor(Number(limit) || 100));
    const { results } = await DB.prepare(`
      WITH ranked AS (
        SELECT id, data, ROW_NUMBER() OVER (
          PARTITION BY json_extract(data, '$.sourceId')
          ORDER BY id ASC
        ) AS source_position
        FROM items
        WHERE json_extract(data, '$.status') = 'new'
          AND (${sourceClauses.join(" OR ")})
      )
      SELECT id, data FROM ranked WHERE source_position <= ?
    `).bind(...params, perSourceLimit).all();
    return results.map(rowToItem);
  }
  async function listUnapprovedItems(limit = 200) {
    const { results } = await DB.prepare("SELECT id, data FROM items WHERE json_extract(data, '$.status') IN ('new', 'draft', 'failed', 'rejected') ORDER BY id ASC LIMIT ?").bind(limit).all();
    return results.map(rowToItem);
  }
  async function listStaleItems(cutoff, limit = 100) {
    const { results } = await DB.prepare("SELECT id, data FROM items WHERE json_extract(data, '$.status') IN ('new', 'draft', 'failed', 'rejected') AND json_extract(data, '$.createdAt') <= ? ORDER BY id ASC LIMIT ?").bind(cutoff, limit).all();
    return results.map(rowToItem);
  }
  async function getScanLock() {
    const row = await DB.prepare("SELECT value FROM settings WHERE key = 'scan_lock'").first();
    if (!row) return null;
    try {
      return JSON.parse(row.value);
    } catch {
      return null;
    }
  }
  async function getItemById(id) {
    const row = await DB.prepare("SELECT id, data FROM items WHERE id = ?").bind(id).first();
    return row ? rowToItem(row) : null;
  }
  async function createItem(item) {
    const result = await DB.prepare("INSERT INTO items (guid, data) VALUES (?, ?)").bind(item.guid, JSON.stringify(item)).run();
    item.id = result.meta.last_row_id;
    return item;
  }
  async function updateItem(item) {
    const { id, ...data } = item;
    await DB.prepare("UPDATE items SET data = ? WHERE id = ?").bind(JSON.stringify(data), id).run();
  }
  async function deleteItem(id) {
    await DB.prepare("DELETE FROM items WHERE id = ?").bind(id).run();
  }
  async function acquireScanLock(ttlMs = 10 * 60 * 1e3) {
    const owner = crypto.randomUUID();
    const value = JSON.stringify({ owner, expiresAt: Date.now() + ttlMs });
    const result = await DB.prepare(`
      INSERT INTO settings (key, value) VALUES ('scan_lock', ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value
      WHERE json_extract(settings.value, '$.expiresAt') <= ?
    `).bind(value, Date.now()).run();
    return result.meta.changes > 0 ? owner : null;
  }
  async function releaseScanLock(owner) {
    await DB.prepare("DELETE FROM settings WHERE key = 'scan_lock' AND json_extract(value, '$.owner') = ?").bind(owner).run();
  }
  return { getSetting, setSetting, getSources, setSources, listItems, getItemByGuid, getExpiredKeys, findItemsByKeys, listRecentItems, listNewItems, listPrioritizedNewItems, listUnapprovedItems, listStaleItems, getScanLock, getItemById, createItem, updateItem, deleteItem, acquireScanLock, releaseScanLock };
}

// tgcloud/lib/http.js
async function fetchWithTimeout(fetchFn, url, options = {}, timeoutMs = 8e3) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchFn(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}
async function readResponseBytes(response, maxBytes = 10 * 1024 * 1024) {
  const declared = Number(response.headers?.get?.("content-length") || 0);
  if (declared > maxBytes) {
    await response.body?.cancel?.();
    throw new Error("Media exceeds size limit");
  }
  if (!response.body?.getReader) {
    const buffer = await response.arrayBuffer();
    if (buffer.byteLength > maxBytes) throw new Error("Media exceeds size limit");
    return new Uint8Array(buffer);
  }
  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new Error("Media exceeds size limit");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock?.();
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return bytes;
}

// cloudflare/src/telegram.js
function createTelegram(env) {
  const token = env.TELEGRAM_BOT_TOKEN;
  async function tg(method, params = {}) {
    if (!token) throw new Error("TELEGRAM_BOT_TOKEN secret is not set");
    if ((method === "sendMessage" || method === "sendPhoto" || method === "sendVideo") && !params.parse_mode) {
      params = { ...params, parse_mode: "HTML" };
    }
    const res = await fetchWithTimeout(fetch, `https://api.telegram.org/bot${token}/${method}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(params)
    }, 2e4);
    const data = await res.json();
    if (!data.ok) throw new Error(`${method}: ${data.description}`);
    return data.result;
  }
  return { tg };
}

// tgcloud/lib/rss.js
function decodeEntities(text) {
  if (!text) return "";
  return text.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16))).replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10))).replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'");
}
function stripHtml(html) {
  if (!html) return "";
  return decodeEntities(
    html.replace(/<\?(xml|php)[\s\S]*?\?>/g, " ").replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " ")
  ).replace(/\s+/g, " ").trim();
}
function stripHtmlLines(html) {
  if (!html) return "";
  const decoded = decodeEntities(String(html));
  return decodeEntities(
    decoded.replace(/<\?(xml|php)[\s\S]*?\?>/gi, " ").replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<style[\s\S]*?<\/style>/gi, " ").replace(/<br\s*\/?>/gi, "\n").replace(/<\/(?:p|div|blockquote|li|h[1-6]|tr)>/gi, "\n").replace(/<[^>]+>/g, " ")
  ).replace(/[\t\r\f\v ]+/g, " ").replace(/ *\n+ */g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}
function tag(block, name) {
  const m = block.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, "i"));
  if (!m) return "";
  return decodeEntities(m[1].trim());
}
function firstAttr(block, tagName, attrName) {
  const re = new RegExp(`<${tagName}\\b[^>]*>`, "gi");
  const tags = block.match(re) || [];
  for (const t of tags) {
    const doubleQuoted = t.match(new RegExp(`\\b${attrName}\\s*=\\s*"([^"]*)"`, "i"));
    const singleQuoted = t.match(new RegExp(`\\b${attrName}\\s*=\\s*'([^']*)'`, "i"));
    const m = doubleQuoted || singleQuoted;
    if (m) return decodeEntities(m[1]);
  }
  return "";
}
function mediaKind(url, type = "") {
  return /video/i.test(type) || /\.(mp4|webm|mov|m4v)(?:$|\?)/i.test(url) ? "video" : "photo";
}
function extractMedia(block, rawContent) {
  const media = [];
  const images = [];
  const videos = [];
  const seen = /* @__PURE__ */ new Set();
  const add = (url, type = "") => {
    const value = decodeEntities(String(url || "").trim());
    if (!/^https?:\/\//i.test(value)) return;
    const kind = mediaKind(value, type);
    const key = `${kind}:${value}`;
    if (seen.has(key)) return;
    seen.add(key);
    media.push({ type: kind, url: value });
    if (kind === "video") videos.push(value);
    else images.push(value);
  };
  const attribute = (tagText, name) => {
    const tagName = tagText.match(/^<([^ >]+)/)?.[1] || "";
    return firstAttr(tagText, tagName, name);
  };
  for (const scope of [rawContent, block]) {
    const value = String(scope || "");
    for (const tagText of value.match(/<img\b[^>]*>/gi) || []) add(attribute(tagText, "src"));
    for (const tagText of value.match(/<media:(?:content|thumbnail)\b[^>]*>/gi) || []) {
      add(attribute(tagText, "url"), attribute(tagText, "type") || (/thumbnail/i.test(tagText) ? "image" : ""));
    }
    for (const tagText of value.match(/<enclosure\b[^>]*>/gi) || []) {
      add(attribute(tagText, "url"), attribute(tagText, "type"));
    }
    for (const tagText of value.match(/<video\b[^>]*>/gi) || []) add(attribute(tagText, "src"), "video");
    for (const tagText of value.match(/<source\b[^>]*>/gi) || []) {
      const type = attribute(tagText, "type");
      const src = attribute(tagText, "src");
      if (/video/i.test(type) || /\.(mp4|webm|mov|m4v)(?:$|\?)/i.test(src)) add(src, "video");
    }
    for (const tagText of value.match(/<a\b[^>]*>/gi) || []) {
      const href = attribute(tagText, "href");
      if (/\.(jpe?g|png|webp|gif|mp4|webm|mov|m4v)(?:$|\?)/i.test(href)) add(href);
    }
  }
  return { media, images, videos };
}
var TRACKING_PARAM_RE = /^(utm_|at_medium|at_campaign|at_source|fbclid|gclid)/i;
function cleanUrl(url) {
  if (!url) return url;
  try {
    const parsed = new URL(url);
    for (const key of [...parsed.searchParams.keys()]) {
      if (TRACKING_PARAM_RE.test(key)) parsed.searchParams.delete(key);
    }
    return parsed.toString();
  } catch {
    return url;
  }
}
function sanitizeTelegramMirrorContent(html) {
  return String(html || "").replace(/<div\b[^>]*class=["'][^"']*rsshub-quote[^"']*["'][^>]*>[\s\S]*?<\/div>/gi, " ").replace(/<blockquote\b[^>]*>[\s\S]*?<\/blockquote>/gi, " ").replace(/@\s*<a\b[^>]*>\s*[A-Za-z0-9_]+\s*<\/a>/gi, " ").replace(/<a\b[^>]*>\s*@[A-Za-z0-9_]+\s*<\/a>/gi, " ").replace(/\s+@[A-Za-z0-9_]+\s*$/g, "");
}
function parseItem(block, isAtom, sanitizeTelegramMirror = false) {
  const title = stripHtml(tag(block, "title"));
  let link = "";
  if (isAtom) {
    link = firstAttr(block, "link", "href");
  } else {
    link = tag(block, "link");
    if (!link && block.includes("<link")) link = firstAttr(block, "link", "href");
  }
  const rawContent = tag(block, "content:encoded") || tag(block, "content") || tag(block, "description") || tag(block, "summary");
  const contentHtml = sanitizeTelegramMirror ? sanitizeTelegramMirrorContent(rawContent) : rawContent;
  const contentWithLines = stripHtmlLines(contentHtml);
  const contentLineCount = contentWithLines ? contentWithLines.split("\n").filter((line) => line.trim()).length : 0;
  const { media, images, videos } = extractMedia(block, rawContent);
  const image = images[0] || "";
  const videoUrl = videos[0] || null;
  const guid = tag(block, "guid") || tag(block, "id");
  const published = tag(block, "pubDate") || tag(block, "published") || tag(block, "updated") || tag(block, "date");
  return {
    title,
    link,
    guid,
    published,
    image,
    images,
    videoUrl,
    videos,
    media,
    content: stripHtml(contentHtml).slice(0, 3e3),
    contentLineCount
  };
}
function parseFeed(xml, { limit = 20, sanitizeTelegramMirror = false } = {}) {
  if (typeof xml !== "string" || !xml.trim()) return [];
  const isAtom = /<feed\b/i.test(xml) && /<entry\b/i.test(xml);
  const blockRe = isAtom ? /<entry\b[^>]*>([\s\S]*?)<\/entry>/gi : /<item\b[^>]*>([\s\S]*?)<\/item>/gi;
  const items = [];
  let m;
  while ((m = blockRe.exec(xml)) !== null) {
    items.push(parseItem(m[1], isAtom, sanitizeTelegramMirror));
    if (items.length >= limit) break;
  }
  return items.filter((it) => it.title || it.link);
}
function hashText(text) {
  let h1 = 2166136261;
  let h2 = 16777619;
  const str = String(text);
  for (let i = 0; i < str.length; i++) {
    h1 = Math.imul(h1 ^ str.charCodeAt(i), h2) >>> 0;
  }
  return h1.toString(16).padStart(8, "0");
}
function itemGuid(item, sourceId) {
  if (item.guid) return String(item.guid).slice(0, 500);
  if (item.link) return String(item.link).slice(0, 500);
  return `${sourceId}:${hashText(item.title)}`;
}

// tgcloud/lib/forward.js
function classifyForward({ origin, channelId }) {
  if (!origin) return null;
  if (origin.type === "channel" && origin.chat?.id) {
    if (channelId === null) return "setup";
    if (channelId === origin.chat.id) return "info";
  }
  return "news";
}

// tgcloud/lib/errors.js
function explainError(message) {
  const m = String(message || "");
  if (m.includes("429")) return "Rate limit or quota reached \u2014 add another GROQ_API_KEYS or OPENROUTER_API_KEY, or wait for the provider quota to reset; items remain queued.";
  if (m.includes("401") || m.includes("403")) return "API key may be invalid or revoked \u2014 check your platform secrets.";
  if (m.includes("404")) return "Model or endpoint not found \u2014 auto-discovery will retry; check GROQ_MODEL if you set one.";
  if (m.includes("HTTP")) return "The source or API returned an HTTP error \u2014 check the URL or service status.";
  return "Unexpected error \u2014 check the Worker logs for details.";
}

// tgcloud/lib/text.js
var LRI = "\u2066";
var PDI = "\u2069";
var SKIP_RE = /(<[^>]+>|&[a-zA-Z][a-zA-Z0-9]*;)/g;
var LATIN_RE = /[A-Za-z0-9][A-Za-z0-9@._:+\-/%#]*/g;
var EMOJI_ONLY_RE = /^[\p{Extended_Pictographic}\p{Regional_Indicator}\uFE0F\u200D\s]+$/u;
var RTL_RE = /[\u0600-\u06FF]/;
function directionSafe(text) {
  if (typeof text !== "string" || text.length === 0) return text;
  if (!RTL_RE.test(text)) return text;
  return text.split(SKIP_RE).map((part) => part.startsWith("<") || part.startsWith("&") ? part : part.replace(LATIN_RE, (m) => `${LRI}${m}${PDI}`)).join("");
}
function sanitizeHtml(text) {
  if (typeof text !== "string" || text.length === 0) return text;
  const escaped = text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const withOpeningTags = escaped.replace(/&lt;(b|i|u|s|blockquote|code|pre)&gt;/gi, "<$1>");
  return withOpeningTags.replace(new RegExp("&lt;/(b|i|u|s|blockquote|code|pre)&gt;", "gi"), "</$1>");
}
function normalizePost(text) {
  if (typeof text !== "string" || text.length === 0) return text;
  const lines = text.split("\n");
  if (lines.length > 1 && EMOJI_ONLY_RE.test(lines[0])) {
    return `${lines[0].trim()} ${lines.slice(1).join("\n")}`;
  }
  return text;
}

// tgcloud/lib/format.js
var SYSTEM_PROMPT = `You are a professional Persian (Farsi) news editor for "Iran Line", a Telegram channel focused on Iran, the Middle East, the United States, Israel and major world conflicts \u2014 especially war, security, politics and economy news related to Iran's regional role or global stability.

Format rules:
- Write in natural, fluent Persian.
- Start with 1 to 3 relevant emojis that match the news. Do not use national flags unless the story is specifically about that country. Never use more than 3 emojis.
- First line: a catchy but accurate headline in bold using HTML tags <b>...</b> only.
- Post structure: first the emoji + bold headline, then one empty line, then ONE really brief Persian paragraph (1-2 short sentences) explaining the feed/news.
- Plain paragraphs or short lines, no bullet lists, no links, no source name, no hashtags and no channel signature in your answer. Do not return headline-only posts.

Importance rules:
- "high" for news directly about Iran, the Middle East, the USA, Israel, or major world/regional conflicts including Ukraine and Russia \u2014 especially war, security, politics and economy tied to regional or global impact.
- "low" for domestic routine news, local ceremonies, religious festivals, product launches, technology, sports, entertainment, or unrelated lifestyle news.

Return ONLY in this exact format, nothing else:
IMPORTANCE: high|low
POST:
<the post text>`;
var WFWITNESS_SHORT_SYSTEM_PROMPT = `You are a Persian breaking-news editor for "Iran Line".
The source is a short Telegram-style witness post. Return ONLY:
IMPORTANCE: high|low
POST:
<one single-line Persian headline>

Rules:
- Keep the complete post to ONE line, without a paragraph or bullets.
- Use exactly one relevant emoji at the beginning, never a flag unless the story is about that country.
- Preserve uncertainty. Do not invent details, add links, source names, hashtags or a channel signature.`;
var URGENT_SYSTEM_PROMPT = `You are a Persian breaking-news editor for "Iran Line".
Return ONLY in this exact format:
IMPORTANCE: high
POST:
<one single-line Persian post>

Rules:
- Treat short user-reported explosion, attack, missile, drone, city or island incident posts as urgent, even when they do not contain the word \u06AF\u0632\u0627\u0631\u0634.
- Keep the post to ONE line, similar to the original Telegram post. Do not add a headline paragraph, analysis, bullets, links, source name, hashtags or a channel signature.
- If the original is uncertain or says \u0634\u0627\u06CC\u0639\u0647/\u062D\u0627\u06A9\u06CC \u0627\u0632/\u0628\u0647 \u0646\u0642\u0644 \u0627\u0632, preserve that uncertainty with a \u063A\u06CC\u0631\u0631\u0633\u0645\u06CC prefix. Otherwise use a \u0641\u0648\u0631\u06CC prefix.
- Use exactly one emoji at the beginning: \u{1F6A8} for \u0641\u0648\u0631\u06CC and \u26A0\uFE0F for \u063A\u06CC\u0631\u0631\u0633\u0645\u06CC. Translate and rewrite naturally into Persian without inventing details.`;
var SECONDARY_SYSTEM_PROMPT = `You are a Persian editor for "Iran Line" covering established secondary news outlets such as BBC, Axios, Guardian, Euronews or NYT.
Write in the editorial perspective of the named source, not as an anonymous witness report.
Return ONLY in this exact format:
IMPORTANCE: high|low
POST:
<the post text>

Format rules:
- Write natural Persian with a clear attribution to the source outlet's reporting and viewpoint.
- First line: a bold HTML headline using <b>...</b>.
- Then provide 2 to 4 short bullet points, each beginning with \u2022, explaining the main facts and context from that outlet.
- Use at most 2 relevant emojis at the beginning of the headline; never use irrelevant flags.
- Do not add links, hashtags, a source line or a channel signature. The application adds the source attribution separately.`;
function postStyleForItem(item = {}) {
  if (item.postStyle) return item.postStyle;
  if (item.urgent) return item.urgent.type === "rumor" ? "rumor" : "urgent";
  if (item.sourceId && item.sourceId !== "forward") return item.sourceId === "wfwitness" ? "standard" : "secondary";
  return "standard";
}
function systemPromptForItem(item = {}) {
  const style = postStyleForItem(item);
  if (style === "urgent" || style === "rumor") return URGENT_SYSTEM_PROMPT;
  if (style === "short") return WFWITNESS_SHORT_SYSTEM_PROMPT;
  if (style === "secondary") return SECONDARY_SYSTEM_PROMPT;
  return SYSTEM_PROMPT;
}
function buildPrompt(item) {
  const source = item.sourceName ? `Source: ${item.sourceName}
` : "";
  const profile = item.sourceProfile ? `Source profile: ${item.sourceProfile}
` : "";
  const link = item.url ? `Link: ${item.url}
` : "";
  const urgent = item.urgent ? `Urgent report type: ${item.urgent.type}
` : "";
  const style = `Post style: ${postStyleForItem(item)}
`;
  return `${source}${profile}${link}${urgent}${style}Headline: ${item.title}

Content:
${item.content || "(no content provided)"}`;
}
function cleanInlineDecorations(value) {
  return String(value || "").replace(/<\/?b>/gi, "").replace(/^[\s\p{Extended_Pictographic}\p{Regional_Indicator}\uFE0F\u200D]+/u, "").replace(/^(?:فوری|غیررسمی|گزارش مردمی|شایعه|گزارش)\s*[:：]?\s*/u, "").replace(/[\p{Extended_Pictographic}\p{Regional_Indicator}\uFE0F\u200D]/gu, "").replace(/\s+/g, " ").trim();
}
function normalizeUrgentPost(text, type = "report") {
  const oneLine = String(text || "").replace(/\s*\r?\n+\s*/g, " ").replace(/\s+/g, " ").trim();
  if (!oneLine) return oneLine;
  const content = cleanInlineDecorations(oneLine);
  if (!content) return oneLine;
  const prefix = type === "rumor" ? "\u26A0\uFE0F <b>\u063A\u06CC\u0631\u0631\u0633\u0645\u06CC:</b>" : "\u{1F6A8} <b>\u0641\u0648\u0631\u06CC:</b>";
  return `${prefix} ${content}`;
}
function normalizeShortPost(text) {
  const oneLine = String(text || "").replace(/\s*\r?\n+\s*/g, " ").replace(/\s+/g, " ").trim();
  if (!oneLine) return oneLine;
  const content = cleanInlineDecorations(oneLine);
  return content ? `\u{1F4F0} <b>${content}</b>` : oneLine;
}
function normalizeSecondaryPost(text) {
  const cleaned = String(text || "").trim();
  if (!cleaned) return cleaned;
  const lines = cleaned.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  if (lines.length === 0) return cleaned;
  const first = lines[0];
  const headline2 = /<b>[\s\S]*<\/b>/i.test(first) ? first : `<b>${first}</b>`;
  const rest = lines.slice(1).map((line) => line.replace(/^[-*]\s+/, "\u2022 "));
  if (rest.length === 0) return headline2;
  if (rest.every((line) => /^•/.test(line))) return [headline2, "", ...rest].join("\n");
  const body = rest.join(" ").trim();
  const sentences = body.match(/[^.!?؟]+[.!?؟]?/g) || [body];
  const bullets = sentences.map((sentence) => sentence.trim()).filter(Boolean).map((sentence) => `\u2022 ${sentence}`);
  return `${headline2}

${bullets.join("\n")}`;
}
function stripPostMetadata(text) {
  return String(text || "").replace(/<blockquote>\s*<i>\s*منبع\s*:[\s\S]*?<\/i>\s*<\/blockquote>/gi, "").split(/\r?\n/).filter((line) => !/^\s*منبع\s*:/u.test(line) && !/^\s*@IranLineNews\s*$/i.test(line)).join("\n").replace(/#[\p{L}\p{N}_]+/gu, "").replace(/[ \t]+/g, " ").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}
var HASHTAG_RULES = [
  { tag: "#\u0627\u06CC\u0631\u0627\u0646", re: /ایران|ایرانی|تهران|ایران/i },
  { tag: "#\u062E\u0627\u0648\u0631\u0645\u06CC\u0627\u0646\u0647", re: /خاورمیانه|اسرائیل|غزه|لبنان|سوریه|عراق|فلسطین/i },
  { tag: "#\u062C\u0647\u0627\u0646", re: /جهان|آمریکا|اوکراین|روسیه|بریتانیا|فرانسه|اروپا/i },
  { tag: "#\u0627\u0645\u0646\u06CC\u062A", re: /انفجار|حمله|موشک|پهپاد|جنگ|امنیت|تسلیحات/i },
  { tag: "#\u0627\u0642\u062A\u0635\u0627\u062F", re: /اقتصاد|نفت|دلار|بازار|تورم|تحریم/i },
  { tag: "#\u0633\u06CC\u0627\u0633\u062A", re: /سیاست|دولت|مذاکره|انتخابات|وزیر|پارلمان/i }
];
function hashtagsForPost(text, postStyle = "standard") {
  const tags = [];
  if (postStyle === "urgent") tags.push("#\u0641\u0648\u0631\u06CC");
  if (postStyle === "rumor") tags.push("#\u063A\u06CC\u0631\u0631\u0633\u0645\u06CC");
  const plain = String(text || "").replace(/<[^>]+>/g, " ");
  for (const rule of HASHTAG_RULES) {
    if (!tags.includes(rule.tag) && rule.re.test(plain)) tags.push(rule.tag);
  }
  if (tags.length === 0) tags.push(postStyle === "secondary" ? "#\u062C\u0647\u0627\u0646" : "#\u062E\u0628\u0631");
  if (tags.length === 1 && postStyle !== "urgent" && postStyle !== "rumor") {
    tags.push(postStyle === "secondary" ? "#\u062E\u0628\u0631" : "#\u062C\u0647\u0627\u0646");
  }
  return [...new Set(tags)].slice(0, 3);
}
function buildPostText({
  post,
  title,
  sourceLabel,
  channelUsername,
  includeSource = true,
  signatureBlankLine = true,
  postStyle = "standard",
  signaturePrefix = "",
  hashtags = false
}) {
  const raw = postStyle === "standard" && !post ? title || "" : post || title || "";
  const withoutMetadata = ["standard", "urgent", "rumor", "short", "secondary"].includes(postStyle) ? stripPostMetadata(raw) : raw;
  let body;
  if (postStyle === "urgent" || postStyle === "rumor") {
    body = normalizeUrgentPost(withoutMetadata, postStyle === "rumor" ? "rumor" : "report");
  } else if (postStyle === "short") {
    body = normalizeShortPost(withoutMetadata);
  } else if (postStyle === "secondary") {
    body = normalizeSecondaryPost(withoutMetadata);
  } else {
    body = normalizePost(withoutMetadata);
  }
  body = sanitizeHtml(body);
  const forceSource = postStyle === "secondary";
  const sourceLine = sourceLabel && (includeSource || forceSource) ? postStyle === "secondary" ? `

<blockquote><i>\u0645\u0646\u0628\u0639: ${sanitizeHtml(sourceLabel)}</i></blockquote>` : `

\u0645\u0646\u0628\u0639: ${sanitizeHtml(sourceLabel)}` : "";
  const tagList = hashtags === false ? [] : Array.isArray(hashtags) ? hashtags.filter((tag2) => typeof tag2 === "string" && /^#[\p{L}\p{N}_]+$/u.test(tag2)).slice(0, 6) : hashtagsForPost(body, postStyle);
  const tagLine = tagList.length > 0 ? `

${tagList.join(" ")}` : "";
  const text = directionSafe(`${body}${sourceLine}${tagLine}`);
  const signature = channelUsername ? `${signatureBlankLine ? "\n\n" : "\n"}${signaturePrefix}${channelUsername}` : "";
  return `${text}${signature}`;
}
function approvalKeyboard(itemId) {
  return {
    inline_keyboard: [[
      { text: "\u2705 \u0627\u0646\u062A\u0634\u0627\u0631 / Publish", callback_data: `approve:${itemId}` },
      { text: "\u274C \u0631\u062F / Reject", callback_data: `reject:${itemId}` }
    ]]
  };
}
function adminMenuKeyboard() {
  return {
    inline_keyboard: [
      [
        { text: "\u26A1 Scan batch", callback_data: "menu:scan" },
        { text: "\u{1F4F0} Review queue", callback_data: "menu:queue" }
      ],
      [
        { text: "\u{1F4CA} Control room", callback_data: "menu:status" },
        { text: "\u{1F6F0}\uFE0F Sources", callback_data: "menu:sources" }
      ],
      [
        { text: "\u{1F916} AI log", callback_data: "menu:ailog" },
        { text: "\u{1F4B0} Market report", callback_data: "menu:market" }
      ],
      [
        { text: "\u{1F4CA} Source stats", callback_data: "menu:sourceStats" }
      ]
    ]
  };
}

// tgcloud/lib/media.js
function normalizeType(type) {
  return type === "video" ? "video" : "photo";
}
function mediaCandidates(item = {}) {
  const data = item.raw && typeof item.raw === "object" ? { ...item.raw, ...item } : item;
  const candidates = [];
  const seen = /* @__PURE__ */ new Set();
  const add = (type, value, fileId = false) => {
    const kind = normalizeType(type);
    const key = fileId ? `${kind}:file:${value}` : `${kind}:url:${value}`;
    if (!value || seen.has(key)) return;
    if (!fileId && !/^https?:\/\//i.test(String(value))) return;
    seen.add(key);
    candidates.push(fileId ? { type: kind, fileId: String(value) } : { type: kind, url: String(value) });
  };
  for (const entry of Array.isArray(data.media) ? data.media : []) {
    if (typeof entry === "string") add("photo", entry);
    else if (entry && typeof entry === "object") {
      if (entry.fileId) add(entry.type, entry.fileId, true);
      else add(entry.type, entry.url || entry.media);
    }
  }
  for (const url of Array.isArray(data.images) ? data.images : []) add("photo", url);
  for (const url of Array.isArray(data.videos) ? data.videos : []) add("video", url);
  add("photo", data.imageUrl || data.image);
  add("video", data.videoUrl || data.video);
  add("photo", data.photoFileId, true);
  add("video", data.videoFileId, true);
  return candidates;
}
function mediaSummary(item = {}) {
  const candidates = mediaCandidates(item);
  if (item.publishedMedia === "text") return "text";
  if (item.publishedMedia === "media" || item.publishedMedia === "media_group") {
    return `${item.publishedMedia === "media_group" ? "media group" : "media"} \xD7${item.publishedMediaCount || candidates.length}`;
  }
  if (["video", "photo"].includes(item.publishedMedia)) return item.publishedMedia;
  if (candidates.length === 0) return item.publishedMedia || "text";
  const photos = candidates.filter((candidate) => candidate.type === "photo").length;
  const videos = candidates.length - photos;
  const parts = [];
  if (photos) parts.push(`photo \xD7${photos}`);
  if (videos) parts.push(`video \xD7${videos}`);
  return parts.join(" + ");
}

// cloudflare/src/publisher.js
var TELEGRAM_TIMEOUT_MS = 2e4;
async function fetchBytes(url) {
  const res = await fetchWithTimeout(fetch, url, {}, DEFAULTS.fetchTimeoutMs);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return readResponseBytes(res, DEFAULTS.mediaMaxBytes);
}
async function telegramFileBytes(env, fileId) {
  const token = env.TELEGRAM_BOT_TOKEN;
  const fileRes = await fetchWithTimeout(fetch, `https://api.telegram.org/bot${token}/getFile`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ file_id: fileId })
  }, TELEGRAM_TIMEOUT_MS);
  const fileData = await fileRes.json();
  if (!fileData.ok) throw new Error(`getFile: ${fileData.description}`);
  const res = await fetchWithTimeout(fetch, `https://api.telegram.org/file/bot${token}/${fileData.result.file_path}`, {}, TELEGRAM_TIMEOUT_MS);
  if (!res.ok) throw new Error(`file download HTTP ${res.status}`);
  return readResponseBytes(res, DEFAULTS.mediaMaxBytes);
}
async function sendPhoto(env, chatId, bytes, caption) {
  const form = new FormData();
  form.append("chat_id", String(chatId));
  form.append("photo", new Blob([bytes], { type: "image/jpeg" }), "photo.jpg");
  form.append("caption", caption.slice(0, 1e3));
  form.append("parse_mode", "HTML");
  const res = await fetchWithTimeout(fetch, `https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendPhoto`, { method: "POST", body: form }, TELEGRAM_TIMEOUT_MS);
  const data = await res.json();
  if (!data.ok) throw new Error(`sendPhoto: ${data.description}`);
  return data.result;
}
async function sendVideo(env, chatId, bytes, caption) {
  const form = new FormData();
  form.append("chat_id", String(chatId));
  form.append("video", new Blob([bytes], { type: "video/mp4" }), "video.mp4");
  form.append("caption", caption.slice(0, 1e3));
  form.append("parse_mode", "HTML");
  const res = await fetchWithTimeout(fetch, `https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendVideo`, { method: "POST", body: form }, TELEGRAM_TIMEOUT_MS);
  const data = await res.json();
  if (!data.ok) throw new Error(`sendVideo: ${data.description}`);
  return data.result;
}
async function sendMediaUrl(env, method, chatId, url, caption, field) {
  const res = await fetchWithTimeout(fetch, `https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: String(chatId), [field]: url, caption: caption.slice(0, 1e3), parse_mode: "HTML" })
  }, TELEGRAM_TIMEOUT_MS);
  const data = await res.json();
  if (!data.ok) throw new Error(`${method}: ${data.description}`);
  return data.result;
}
async function sendUploadedMediaGroup(env, chatId, candidates, caption) {
  const form = new FormData();
  form.append("chat_id", String(chatId));
  const media = [];
  for (let index = 0; index < candidates.length; index += 1) {
    const candidate = candidates[index];
    const bytes = candidate.fileId ? await telegramFileBytes(env, candidate.fileId) : await fetchBytes(candidate.url);
    const field = `media${index}`;
    const isVideo = candidate.type === "video";
    form.append(field, new Blob([bytes], { type: isVideo ? "video/mp4" : "image/jpeg" }), isVideo ? `video-${index}.mp4` : `photo-${index}.jpg`);
    media.push({
      type: candidate.type,
      media: `attach://${field}`,
      ...index === 0 ? { caption: caption.slice(0, 1e3), parse_mode: "HTML" } : {}
    });
  }
  form.append("media", JSON.stringify(media));
  const res = await fetchWithTimeout(fetch, `https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMediaGroup`, { method: "POST", body: form }, TELEGRAM_TIMEOUT_MS);
  const data = await res.json();
  if (!data.ok) throw new Error(`sendMediaGroup upload: ${data.description}`);
  return data.result;
}
async function sendMediaGroup(env, chatId, candidates, caption) {
  const media = candidates.slice(0, 10).map((candidate, index) => ({
    type: candidate.type,
    media: candidate.fileId || candidate.url,
    ...index === 0 ? { caption: caption.slice(0, 1e3), parse_mode: "HTML" } : {}
  }));
  try {
    const res = await fetchWithTimeout(fetch, `https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMediaGroup`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: String(chatId), media })
    }, TELEGRAM_TIMEOUT_MS);
    const data = await res.json();
    if (!data.ok) throw new Error(`sendMediaGroup: ${data.description}`);
    return data.result;
  } catch (e) {
    console.warn("media group URL publish failed, trying uploaded media", { error: e.message });
    return sendUploadedMediaGroup(env, chatId, candidates, caption);
  }
}
async function sendCandidate(env, chatId, candidate, caption) {
  if (candidate.type === "video") {
    if (candidate.url) {
      try {
        return await sendMediaUrl(env, "sendVideo", chatId, candidate.url, caption, "video");
      } catch (e) {
        console.warn("video URL publish failed, trying download", { error: e.message });
      }
    }
    const bytes2 = candidate.fileId ? await telegramFileBytes(env, candidate.fileId) : await fetchBytes(candidate.url);
    return sendVideo(env, chatId, bytes2, caption);
  }
  if (candidate.url) {
    try {
      return await sendMediaUrl(env, "sendPhoto", chatId, candidate.url, caption, "photo");
    } catch (e) {
      console.warn("photo URL publish failed, trying download", { error: e.message });
    }
  }
  const bytes = candidate.fileId ? await telegramFileBytes(env, candidate.fileId) : await fetchBytes(candidate.url);
  return sendPhoto(env, chatId, bytes, caption);
}
async function publishItem(env, tg, channelId, item, channelUsername, includeSource = true) {
  const postStyle = postStyleForItem(item);
  const text = buildPostText({
    post: item.post,
    title: item.title,
    sourceLabel: item.sourceLabel || item.sourceName,
    channelUsername,
    includeSource,
    signatureBlankLine: !["urgent", "rumor", "short"].includes(postStyle),
    postStyle,
    signaturePrefix: "\u{1F4E1} ",
    hashtags: null
  });
  const mediaAllowed = !["text_only", "none"].includes(item.mediaPolicy);
  const candidates = mediaAllowed ? mediaCandidates(item) : [];
  if (candidates.length === 1) {
    const candidate = candidates[0];
    try {
      const result = await sendCandidate(env, channelId, candidate, text);
      item.publishedMedia = candidate.type;
      item.publishedMediaCount = 1;
      return result;
    } catch (e) {
      console.warn("media publish failed, falling back to text only", { error: e.message });
    }
  }
  if (candidates.length > 1) {
    let groupSent = 0;
    let lastResult;
    try {
      for (let offset = 0; offset < candidates.length; offset += 10) {
        const chunk = candidates.slice(offset, offset + 10);
        lastResult = await sendMediaGroup(env, channelId, chunk, groupSent === 0 ? text : "");
        groupSent += chunk.length;
      }
      item.publishedMedia = "media_group";
      item.publishedMediaCount = groupSent;
      return lastResult;
    } catch (e) {
      console.warn("media group publish failed", { error: e.message });
      if (groupSent > 0) {
        item.publishedMedia = "media_group";
        item.publishedMediaCount = groupSent;
        return lastResult;
      }
    }
  }
  item.publishedMedia = "text";
  item.publishedMediaCount = 0;
  return tg("sendMessage", { chat_id: channelId, text });
}

// tgcloud/lib/llm.js
function parseAssistantContent(raw, providerName) {
  const content = String(raw || "").trim();
  if (!content) throw new Error(`${providerName} returned empty content`);
  const importanceMatch = content.match(/IMPORTANCE:\s*(high|low)/i);
  const importance = importanceMatch ? importanceMatch[1].toLowerCase() : "low";
  const postMatch = content.match(/POST:\s*([\s\S]*)$/i);
  const text = (postMatch ? postMatch[1] : content).trim();
  if (!text) throw new Error(`${providerName} returned empty post`);
  return { text, importance };
}
var discoveredModels = /* @__PURE__ */ new Map();
async function discoverModel({ fetchFn, provider, def, url }) {
  const cacheKey = provider.id || provider.provider;
  if (discoveredModels.has(cacheKey)) return discoveredModels.get(cacheKey);
  const modelsUrl = url.replace(/\/chat\/completions\/?$/, "/models");
  const res = await fetchFn(modelsUrl, { method: "GET", headers: { Authorization: `Bearer ${provider.apiKey}` } });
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
  const maxTokens = style === "secondary" ? 900 : style === "short" ? 192 : style === "urgent" || style === "rumor" ? 256 : 512;
  const temperature = style === "secondary" ? 0.5 : style === "short" || style === "urgent" || style === "rumor" ? 0.35 : 0.65;
  const res = await fetchFn(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${provider.apiKey}`
    },
    body: JSON.stringify({
      model,
      messages: [
        { role: "system", content: systemPromptForItem(item) },
        { role: "user", content: buildPrompt(item) }
      ],
      temperature,
      max_tokens: maxTokens
    })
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
var defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function generatePost({ fetchFn, providers, item, sleepFn = defaultSleep }) {
  if (!Array.isArray(providers) || providers.length === 0) {
    throw new Error("No LLM providers configured");
  }
  const errors = [];
  let rateLimited = false;
  const orderedProviders = providers.map((provider, index) => ({ provider, index })).sort((a, b) => (PROVIDER_PRIORITY[a.provider.provider] ?? 99) - (PROVIDER_PRIORITY[b.provider.provider] ?? 99) || a.index - b.index).map(({ provider }) => provider);
  for (let index = 0; index < orderedProviders.length; index += 1) {
    const provider = orderedProviders[index];
    try {
      return await callProvider({ fetchFn, provider, item });
    } catch (e) {
      if (e.status === 429) rateLimited = true;
      errors.push(`${provider.id || provider.provider}: ${e.message}`);
      console.warn("LLM provider failed", { provider: provider.id || provider.provider, error: e.message });
      if (e.status === 429 && index < providers.length - 1) {
        await sleepFn(DEFAULTS.llmProviderRetryDelayMs);
      }
    }
  }
  const error = new Error(`All LLM providers failed -> ${errors.join(" | ")}`);
  error.rateLimited = rateLimited;
  throw error;
}

// tgcloud/lib/items.js
var STALE_ITEM_STATUSES = /* @__PURE__ */ new Set(["new", "draft", "failed", "rejected"]);
function isStaleItem(item, now, maxAgeMs) {
  if (!STALE_ITEM_STATUSES.has(item?.status)) return false;
  const createdAt = Date.parse(item?.createdAt);
  return Number.isFinite(createdAt) && createdAt <= now - maxAgeMs;
}

// tgcloud/lib/dedup.js
var DEFAULT_DEDUP_WINDOW_MS = 3 * 24 * 60 * 60 * 1e3;
var STOPWORDS = /* @__PURE__ */ new Set([
  "\u0648",
  "\u062F\u0631",
  "\u0628\u0647",
  "\u0627\u0632",
  "\u06A9\u0647",
  "\u0627\u06CC\u0646",
  "\u0622\u0646",
  "\u0628\u0627",
  "\u0628\u0631",
  "\u0628\u0631\u0627\u06CC",
  "\u0627\u0633\u062A",
  "\u0634\u062F",
  "\u0634\u062F\u0646\u062F",
  "\u0647\u0627",
  "\u0647\u0627\u06CC",
  "\u06CC\u06A9",
  "a",
  "an",
  "the",
  "of",
  "to",
  "in",
  "on",
  "for",
  "with",
  "is",
  "are",
  "was",
  "were",
  "by",
  "at",
  "as"
]);
function normalizeDedupText(value) {
  return stripHtml(String(value || "")).toLowerCase().replace(/[يى]/g, "\u06CC").replace(/ك/g, "\u06A9").replace(/[آأإ]/g, "\u0627").replace(/ة/g, "\u0647").replace(/[\u064B-\u0652\u0670]/g, "").replace(/[^\p{L}\p{N}\s]/gu, " ").replace(/\s+/g, " ").trim();
}
function isTrackingParam(key) {
  return /^(utm_|at_|fbclid$|gclid$|mc_cid$|mc_eid$|spm$|cmpid$)/i.test(key);
}
function canonicalUrl(value) {
  const cleaned = cleanUrl(value);
  if (!cleaned) return "";
  try {
    const parsed = new URL(cleaned);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return cleaned;
    parsed.protocol = "https:";
    parsed.hostname = parsed.hostname.toLowerCase().replace(/^www\./, "");
    if (parsed.hostname === "telegram.me") parsed.hostname = "t.me";
    parsed.hash = "";
    const params = [...parsed.searchParams.entries()].filter(([key]) => !isTrackingParam(key)).sort(([aKey, aValue], [bKey, bValue]) => aKey.localeCompare(bKey) || aValue.localeCompare(bValue));
    parsed.search = "";
    for (const [key, val] of params) parsed.searchParams.append(key, val);
    const pathname = parsed.pathname.replace(/\/+$/, "") || "/";
    return `${parsed.protocol}//${parsed.host}${pathname}${parsed.search}`;
  } catch {
    return cleaned;
  }
}
function dedupMetadata(item) {
  const url = canonicalUrl(item?.url || item?.link);
  const title = normalizeDedupText(item?.title);
  const content = normalizeDedupText(item?.content);
  return {
    ...url ? { url: `url:${hashText(url)}` } : {},
    ...title ? { title: `title:${hashText(title)}` } : {},
    ...content ? { content: `content:${hashText(content)}` } : {}
  };
}
function permanentDedupKeys(item) {
  const keys = item?.guid ? [String(item.guid)] : [];
  const urlKey = item?.dedup?.url || item?.raw?.dedup?.url || dedupMetadata(item).url;
  if (urlKey) keys.push(urlKey);
  return [...new Set(keys)];
}
function itemTime(item) {
  const raw = item?.feedPublishedAt || item?.raw?.feedPublishedAt || item?.published || item?.createdAt;
  if (raw instanceof Date) return raw.getTime();
  if (typeof raw === "number") return raw;
  const parsed = Date.parse(raw || "");
  return Number.isFinite(parsed) ? parsed : null;
}
function withinWindow(candidate, existing, now, windowMs) {
  const candidateTime = itemTime(candidate) ?? now;
  const existingTime = itemTime(existing) ?? candidateTime;
  return Math.abs(candidateTime - existingTime) <= windowMs;
}
function tokenSetFromNormalized(normalized) {
  if (!normalized) return /* @__PURE__ */ new Set();
  const words = normalized.split(" ").filter((word) => word.length > 1 && !STOPWORDS.has(word));
  return new Set(words.length > 0 ? words : normalized.split(" ").filter(Boolean));
}
function similarityNormalized(a, b) {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const leftTokens = tokenSetFromNormalized(a);
  const rightTokens = tokenSetFromNormalized(b);
  if (leftTokens.size === 0 || rightTokens.size === 0) return 0;
  let intersection = 0;
  for (const token of leftTokens) if (rightTokens.has(token)) intersection += 1;
  return 2 * intersection / (leftTokens.size + rightTokens.size);
}
function similarity(left, right) {
  return similarityNormalized(normalizeDedupText(left), normalizeDedupText(right));
}
function prepareDedupEntry(item) {
  return {
    item,
    guid: item?.guid ? String(item.guid) : null,
    urlKey: item?.dedup?.url || item?.raw?.dedup?.url || dedupMetadata(item).url || null,
    title: normalizeDedupText(item?.title),
    content: normalizeDedupText(item?.content),
    time: itemTime(item)
  };
}
function createDedupIndex(items) {
  const index = { entries: [], byGuid: /* @__PURE__ */ new Map(), byUrl: /* @__PURE__ */ new Map() };
  for (const item of Array.isArray(items) ? items : []) addDedupItem(index, item);
  return index;
}
function addDedupItem(index, item) {
  const entry = prepareDedupEntry(item);
  index.entries.push(entry);
  if (entry.guid && !index.byGuid.has(entry.guid)) index.byGuid.set(entry.guid, entry);
  if (entry.urlKey && !index.byUrl.has(entry.urlKey)) index.byUrl.set(entry.urlKey, entry);
  return entry;
}
function findDuplicateIndexed(candidate, index, { now = Date.now(), windowMs = DEFAULT_DEDUP_WINDOW_MS } = {}) {
  const candidateEntry = prepareDedupEntry(candidate);
  if (candidateEntry.guid && index.byGuid.has(candidateEntry.guid)) return index.byGuid.get(candidateEntry.guid).item;
  if (candidateEntry.urlKey && index.byUrl.has(candidateEntry.urlKey)) return index.byUrl.get(candidateEntry.urlKey).item;
  const candidateTime = candidateEntry.time ?? now;
  for (const entry of index.entries) {
    if (entry.item === candidate) continue;
    const existingTime = entry.time ?? candidateTime;
    if (Math.abs(candidateTime - existingTime) > windowMs) continue;
    const titleEqual = candidateEntry.title && entry.title && candidateEntry.title === entry.title;
    const contentEqual = candidateEntry.content && entry.content && candidateEntry.content === entry.content;
    if (contentEqual) return entry.item;
    const sameSource = candidate?.sourceId && entry.item?.sourceId && String(candidate.sourceId) === String(entry.item.sourceId);
    if (sameSource) continue;
    const contentScore = similarityNormalized(candidateEntry.content, entry.content);
    if (titleEqual && (!candidateEntry.content || !entry.content || contentScore >= 0.2)) return entry.item;
    const titleScore = similarityNormalized(candidateEntry.title, entry.title);
    if (titleScore >= 0.88 && (!candidateEntry.content || !entry.content || contentScore >= 0.35)) return entry.item;
    if (contentScore >= 0.9 && titleScore >= 0.25) return entry.item;
  }
  return null;
}
function findDuplicate(candidate, items, { now = Date.now(), windowMs = DEFAULT_DEDUP_WINDOW_MS, index = null } = {}) {
  if (index) return findDuplicateIndexed(candidate, index, { now, windowMs });
  if (!Array.isArray(items)) return null;
  const candidateGuid = candidate?.guid ? String(candidate.guid) : null;
  const candidateUrlKey = candidate?.dedup?.url || candidate?.raw?.dedup?.url || dedupMetadata(candidate).url;
  const candidateTitle = normalizeDedupText(candidate?.title);
  const candidateContent = normalizeDedupText(candidate?.content);
  for (const existing of items) {
    if (!existing || existing === candidate) continue;
    if (candidateGuid && existing.guid && candidateGuid === String(existing.guid)) return existing;
    const existingUrlKey = existing?.dedup?.url || existing?.raw?.dedup?.url || dedupMetadata(existing).url;
    if (candidateUrlKey && existingUrlKey && candidateUrlKey === existingUrlKey) return existing;
    if (!withinWindow(candidate, existing, now, windowMs)) continue;
    const existingTitle = normalizeDedupText(existing.title);
    const existingContent = normalizeDedupText(existing.content);
    const titleEqual = candidateTitle && existingTitle && candidateTitle === existingTitle;
    const contentEqual = candidateContent && existingContent && candidateContent === existingContent;
    if (contentEqual) return existing;
    const sameSource = candidate?.sourceId && existing?.sourceId && String(candidate.sourceId) === String(existing.sourceId);
    if (sameSource) continue;
    const contentScore = similarity(candidateContent, existingContent);
    if (titleEqual && (!candidateContent || !existingContent || contentScore >= 0.2)) return existing;
    const titleScore = similarity(candidateTitle, existingTitle);
    if (titleScore >= 0.88 && (!candidateContent || !existingContent || contentScore >= 0.35)) return existing;
    if (contentScore >= 0.9 && titleScore >= 0.25) return existing;
  }
  return null;
}

// tgcloud/lib/sourceStats.js
function ensureSourceScanStat(stats, sourceId) {
  if (!stats[sourceId]) {
    stats[sourceId] = { fetched: 0, inserted: 0, duplicates: 0, errors: 0, error: null };
  }
  return stats[sourceId];
}
function finalizeSourceStats(previous, current, sources, time) {
  const finalized = Object.fromEntries(
    Object.entries(previous && typeof previous === "object" ? previous : {}).map(([id, stat]) => [id, { ...stat }])
  );
  for (const source of Array.isArray(sources) ? sources : []) {
    const prior = finalized[source.id] || {};
    const scan2 = current[source.id] || {};
    finalized[source.id] = {
      ...prior,
      name: source.name || prior.name || source.id,
      fetched: (prior.fetched || 0) + (scan2.fetched || 0),
      inserted: (prior.inserted || 0) + (scan2.inserted || 0),
      duplicates: (prior.duplicates || 0) + (scan2.duplicates || 0),
      errors: (prior.errors || 0) + (scan2.errors || 0),
      lastScanAt: time,
      lastScanFetched: scan2.fetched || 0,
      lastScanInserted: scan2.inserted || 0,
      lastScanDuplicates: scan2.duplicates || 0,
      lastError: scan2.error || null
    };
  }
  return finalized;
}
function totalSourceFetches(stats) {
  return Object.values(stats && typeof stats === "object" ? stats : {}).reduce((total, stat) => total + (Number(stat?.fetched) || 0), 0);
}
function tehranTime(value) {
  const parsed = Date.parse(value || "");
  if (!Number.isFinite(parsed)) return "unknown";
  return `${new Date(parsed + 3.5 * 60 * 60 * 1e3).toISOString().slice(0, 16).replace("T", " ")} Tehran`;
}
function compactError(value) {
  return String(value || "").replace(/\s+/g, " ").trim().slice(0, 120);
}
function buildSourceStatsReport(sourceStats, sources, items) {
  const stats = sourceStats && typeof sourceStats === "object" ? sourceStats : {};
  const sourceList = Array.isArray(sources) ? sources : [];
  const sourceMap = new Map(sourceList.map((source) => [source.id, source]));
  const ids = /* @__PURE__ */ new Set([...sourceMap.keys(), ...Object.keys(stats)]);
  const queue = /* @__PURE__ */ new Map();
  for (const item of Array.isArray(items) ? items : []) {
    if (!item?.sourceId) continue;
    ids.add(item.sourceId);
    if (!queue.has(item.sourceId)) queue.set(item.sourceId, { new: 0, draft: 0, published: 0, rejected: 0, failed: 0 });
    const counts = queue.get(item.sourceId);
    if (Object.prototype.hasOwnProperty.call(counts, item.status)) counts[item.status] += 1;
  }
  const rows = [...ids].map((id) => {
    const source = sourceMap.get(id);
    const stat = stats[id] || {};
    return {
      id,
      name: source?.name || stat.name || (id === "forward" ? "Forwarded posts" : id),
      active: source ? source.active !== false : id === "forward",
      priority: source?.priority || (id === "forward" ? 100 : 0),
      ...stat,
      queue: queue.get(id) || { new: 0, draft: 0, published: 0, rejected: 0, failed: 0 }
    };
  }).sort((a, b) => b.priority - a.priority || a.name.localeCompare(b.name));
  const lines = [
    "\u{1F4CA} Source fetch statistics",
    `Total fetched: ${totalSourceFetches(stats)} | Tracked sources: ${rows.length}`,
    ""
  ];
  if (rows.length === 0) lines.push("No sources tracked yet. Run /scan or wait for the next cron.");
  for (const row of rows) {
    lines.push(`${row.active ? "\u2705" : "\u26D4"} ${row.name} (${row.id}) | Fetched ${row.fetched || 0} | New ${row.inserted || 0} | Dup ${row.duplicates || 0} | Err ${row.errors || 0}`);
    const last = row.lastScanAt ? `Last: ${row.lastScanFetched || 0} fetched / ${row.lastScanInserted || 0} new at ${tehranTime(row.lastScanAt)}` : "Last: no scan yet";
    lines.push(`   Queue: ${row.queue.new} new | ${row.queue.draft} draft | ${row.queue.published} published | ${last}${row.lastError ? ` | Error: ${compactError(row.lastError)}` : ""}`);
  }
  const text = lines.join("\n").trim();
  if (text.length <= 3900) return text;
  return `${text.slice(0, 3899)}\u2026`;
}

// cloudflare/src/channel.js
async function fetchUsername(tg, chatId) {
  try {
    const chat = await tg("getChat", { chat_id: chatId });
    return chat.username ? `@${chat.username}` : null;
  } catch (e) {
    console.warn("getChat failed", { error: e.message });
    return null;
  }
}
async function setChannel(store, tg, chatId) {
  await store.setSetting("channel_id", chatId);
  await store.setSetting("channel_username", await fetchUsername(tg, chatId));
}
async function resolveChannelUsername(store, tg, channelId) {
  const existing = await store.getSetting("channel_username", null);
  if (existing) return existing;
  const username = await fetchUsername(tg, channelId);
  if (username) await store.setSetting("channel_username", username);
  return username;
}

// cloudflare/src/processor.js
function llmProvidersFromEnv(env) {
  const providers = [];
  const groqKeys = [env.GROQ_API_KEY, ...(env.GROQ_API_KEYS || "").split(",")].filter((k) => k && k.trim());
  groqKeys.forEach((key, i) => providers.push({ id: i === 0 ? "groq" : `groq-${i + 1}`, provider: "groq", apiKey: key.trim(), model: env.GROQ_MODEL || null }));
  const geminiKeys = [env.GEMINI_API_KEY, ...(env.GEMINI_API_KEYS || "").split(",")].filter((k) => k && k.trim());
  geminiKeys.forEach((key, i) => providers.push({ id: i === 0 ? "gemini" : `gemini-${i + 1}`, provider: "gemini", apiKey: key.trim(), model: env.GEMINI_MODEL || null }));
  const openRouterKeys = [env.OPENROUTER_API_KEY, ...(env.OPENROUTER_API_KEYS || "").split(",")].filter((k) => k && k.trim());
  openRouterKeys.forEach((key, i) => providers.push({ id: i === 0 ? "openrouter" : `openrouter-${i + 1}`, provider: "openrouter", apiKey: key.trim(), model: env.OPENROUTER_MODEL || null }));
  return providers.sort((a, b) => (PROVIDER_PRIORITY[a.provider] ?? 99) - (PROVIDER_PRIORITY[b.provider] ?? 99));
}
async function notifyAdmins(store, tg, text, replyMarkup) {
  const adminIds = await store.getSetting("admin_ids", []);
  for (const id of adminIds) {
    try {
      await tg("sendMessage", { chat_id: id, text: directionSafe(sanitizeHtml(text)), reply_markup: replyMarkup });
    } catch (e) {
      console.warn("notifyAdmins failed", { chatId: id, error: e.message });
    }
  }
}
async function markItemExpired(store, item) {
  for (const key of permanentDedupKeys(item)) {
    await store.setSetting(`expired:${key}`, true);
  }
}
async function removeItem(store, item) {
  await markItemExpired(store, item);
  await store.deleteItem(item.id);
}
async function purgeSourceItems(store, sourceId) {
  const items = await store.listItems();
  let removed = 0;
  for (const item of items) {
    if (item.sourceId !== sourceId || item.status === "published") continue;
    await removeItem(store, item);
    removed += 1;
  }
  return removed;
}
async function cleanupInactiveSourceItems(store, knownSourceIds) {
  const items = await store.listItems();
  let removed = 0;
  for (const item of items) {
    if (item.sourceId === "forward" || knownSourceIds.has(item.sourceId) || item.status === "published") continue;
    await removeItem(store, item);
    removed += 1;
  }
  return removed;
}
async function resolveImage(item) {
  if (item.imageUrl || item.videoUrl || !item.url) return;
  try {
    const res = await fetchWithTimeout(fetch, item.url, {}, DEFAULTS.fetchTimeoutMs);
    if (!res.ok) return;
    const html = await res.text();
    const patterns = [
      /<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i,
      /<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image["']/i,
      /<meta[^>]+name=["']twitter:image["'][^>]+content=["']([^"']+)["']/i
    ];
    for (const pattern of patterns) {
      const match = html.match(pattern);
      if (match) {
        item.imageUrl = match[1];
        return;
      }
    }
  } catch (e) {
    console.warn("og:image lookup failed", { error: e.message });
  }
}
function shouldPublishDirectly({ item, autoPublish, channelId, source = null }) {
  return shouldAutoPublish({ item, source, autoPublish, channelId });
}
async function processItem(store, tg, env, item, options = {}) {
  if (item.status !== "new") return "skipped";
  const sources = options.sources || await store.getSources();
  const source = item.sourceId === "forward" ? null : sources.find((entry) => entry.id === item.sourceId && entry.active !== false);
  if (item.sourceId !== "forward" && !source) return "skipped";
  const triage = triageItem(item, source || {});
  if (triage.skip) {
    item.status = "rejected";
    item.error = `Skipped by source triage: ${triage.reason}`;
    await store.updateItem(item);
    return "discarded";
  }
  const postStyle = item.sourceId === "forward" ? postStyleForItem(item) : classifyPostStyle(item, source);
  item.postStyle = postStyle;
  if (item.sourceId === "forward") {
    if (item.urgent) item.postStyle = item.urgent.type === "rumor" ? "rumor" : "urgent";
  } else if (postStyle === "urgent") {
    item.urgent = { type: "report" };
  } else if (postStyle === "rumor") {
    item.urgent = { type: "rumor" };
  } else {
    delete item.urgent;
  }
  if (isWfWitnessSource(source) && typeof store.listItems === "function") {
    const recentItems = typeof store.listRecentItems === "function" ? await store.listRecentItems(DEFAULTS.recentDedupLimit) : await store.listItems();
    const officialItems = recentItems.filter((entry) => {
      if (entry.sourceId === item.sourceId || ["rejected", "failed"].includes(entry.status)) return false;
      const officialSource = sources.find((sourceEntry) => sourceEntry.id === entry.sourceId);
      return officialSource && isSecondarySource(officialSource);
    });
    const duplicateCandidate = item.dedup ? item : { ...item, dedup: dedupMetadata(item) };
    if (officialItems.length > 0 && findDuplicate(duplicateCandidate, null, { now: Date.now(), index: createDedupIndex(officialItems) })) {
      item.status = "rejected";
      item.error = "Duplicate of an official secondary source";
      await store.updateItem(item);
      return "discarded";
    }
  }
  const providers = llmProvidersFromEnv(env);
  if (providers.length === 0) {
    console.log("no LLM keys configured, leaving item new", { itemId: item.id });
    return "skipped";
  }
  try {
    const { text, importance, provider, model } = await generatePost({
      fetchFn: (url, opts) => fetchWithTimeout(fetch, url, opts, DEFAULTS.fetchTimeoutMs),
      providers,
      item: {
        title: item.title,
        content: item.content,
        url: item.url,
        sourceName: source?.name || item.sourceName,
        sourceProfile: source?.profile || item.sourceProfile,
        urgent: item.urgent,
        postStyle: item.postStyle
      }
    });
    if (item.postStyle === "urgent" || item.postStyle === "rumor") {
      item.post = normalizeUrgentPost(text, item.postStyle === "rumor" ? "rumor" : "report");
    } else if (item.postStyle === "short") {
      item.post = normalizeShortPost(text);
    } else if (item.postStyle === "secondary") {
      item.post = normalizeSecondaryPost(text);
    } else {
      item.post = normalizePost(text);
    }
    item.importance = item.urgent ? "high" : importance;
    item.ai = { provider, model, generatedAt: (/* @__PURE__ */ new Date()).toISOString() };
    item.error = null;
    const hasMedia = item.imageUrl || item.videoUrl || item.images?.length || item.videos?.length || item.media?.length;
    if (!options.scheduled && !hasMedia && source?.allowArticleImageLookup !== false) {
      await resolveImage(item);
    }
    if (shouldDiscardForPolicy(item, source || {})) {
      item.status = "rejected";
      item.error = "Low importance for this source";
      await store.updateItem(item);
      return "discarded";
    }
    const channelId = await store.getSetting("channel_id", null);
    const autoPublish = await store.getSetting("auto_publish", DEFAULTS.autoPublish);
    if (shouldPublishDirectly({ item, autoPublish, channelId, source })) {
      const channelUsername = await resolveChannelUsername(store, tg, channelId);
      const includeSource = await store.getSetting("show_source", true);
      await publishItem(env, tg, channelId, item, channelUsername, includeSource);
      item.status = "published";
      item.publishedAt = (/* @__PURE__ */ new Date()).toISOString();
    } else {
      item.status = "draft";
      if (!options.scheduled) {
        const reason = item.sourceId === "forward" ? "Your forward" : `Importance: ${item.importance}`;
        await notifyAdmins(store, tg, `\u{1F4DD} New draft #${item.id} (${reason})

${item.post}`, approvalKeyboard(item.id));
      }
    }
  } catch (e) {
    if (e.rateLimited || String(e.message).includes("HTTP 429")) {
      item.error = "LLM rate limited; will retry on a later run";
      console.warn("process rate limited", { itemId: item.id });
      await store.updateItem(item);
      return "rate_limited";
    }
    item.retries = (item.retries || 0) + 1;
    item.error = String(e.message || e).slice(0, 500);
    if (item.retries >= DEFAULTS.maxRetries) item.status = "failed";
    console.error("process failed", { itemId: item.id, error: e.message });
  }
  await store.updateItem(item);
  return "done";
}
async function cleanupStaleItems(store, now = Date.now(), limit = 100) {
  const cutoff = new Date(now - DEFAULTS.staleItemMaxAgeMs).toISOString();
  const stale = typeof store.listStaleItems === "function" ? await store.listStaleItems(cutoff, limit) : (await store.listItems()).filter((item) => isStaleItem(item, now, DEFAULTS.staleItemMaxAgeMs)).slice(0, limit);
  let cleaned = 0;
  for (const item of stale) {
    await removeItem(store, item);
    cleaned += 1;
  }
  return cleaned;
}
async function collectCandidates(sources, { scheduled, stats, currentSourceStats }) {
  const batches = await Promise.all(sources.map(async (source) => {
    const collected = [];
    const sourceStat = ensureSourceScanStat(currentSourceStats, source.id);
    try {
      const res = await fetchWithTimeout(fetch, source.url, {}, DEFAULTS.fetchTimeoutMs);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const xml = await res.text();
      const feedLimit = scheduled ? source.telegramMirror ? DEFAULTS.telegramFeedItemLimit : DEFAULTS.scheduledFeedItemLimit : DEFAULTS.feedItemLimit;
      const feedItems = parseFeed(xml, { limit: feedLimit, sanitizeTelegramMirror: Boolean(source.telegramMirror) });
      stats.fetched += feedItems.length;
      sourceStat.fetched += feedItems.length;
      for (const feedItem of feedItems) {
        const candidate = {
          guid: itemGuid(feedItem, source.id),
          sourceId: source.id,
          sourceName: source.name,
          sourceLabel: source.label || source.name,
          sourceProfile: source.profile || null,
          title: (feedItem.title || "(untitled)").slice(0, 500),
          url: cleanUrl(feedItem.link),
          content: feedItem.content || "",
          imageUrl: feedItem.image || null,
          images: feedItem.images || (feedItem.image ? [feedItem.image] : []),
          videoUrl: feedItem.videoUrl || null,
          videos: feedItem.videos || (feedItem.videoUrl ? [feedItem.videoUrl] : []),
          media: feedItem.media || [],
          mediaPolicy: source.mediaPolicy || "auto",
          feedPublishedAt: feedItem.published || null,
          contentLineCount: feedItem.contentLineCount ?? 0,
          status: "new",
          retries: 0,
          createdAt: (/* @__PURE__ */ new Date()).toISOString()
        };
        candidate.sourceKind = sourcePostStyle(source);
        candidate.postStyle = classifyPostStyle(candidate, source);
        candidate.dedup = dedupMetadata(candidate);
        const triage = triageItem(candidate, source);
        if (triage.urgent) candidate.urgent = triage.urgent;
        if (triage.skip) {
          candidate.status = "rejected";
          candidate.error = `Skipped by source triage: ${triage.reason}`;
        }
        collected.push({ candidate, triage });
      }
    } catch (e) {
      sourceStat.errors += 1;
      sourceStat.error = e.message;
      stats.errors.push(`${source.name || source.url}: ${e.message}`);
      console.error("feed fetch failed", { source: source.name || source.url, error: e.message });
    }
    return collected;
  }));
  return batches.flat();
}
async function createDedupContext(store, collected, { scheduled = false } = {}) {
  const keys = collected.flatMap(({ candidate }) => permanentDedupKeys(candidate));
  const guids = collected.map(({ candidate }) => candidate.guid).filter(Boolean);
  const urls = collected.map(({ candidate }) => candidate.dedup?.url).filter(Boolean);
  let exactItems;
  let recentItems;
  let expiredKeys;
  if (typeof store.findItemsByKeys === "function" && typeof store.listRecentItems === "function") {
    exactItems = await store.findItemsByKeys({ guids, urls });
    recentItems = await store.listRecentItems(scheduled ? 50 : DEFAULTS.recentDedupLimit);
    expiredKeys = new Set(await store.getExpiredKeys(keys));
  } else {
    const allItems = await store.listItems();
    exactItems = allItems;
    recentItems = allItems;
    expiredKeys = new Set(await store.getExpiredKeys());
  }
  const uniqueItems = /* @__PURE__ */ new Map();
  for (const item of [...exactItems, ...recentItems]) uniqueItems.set(item.id ?? item.guid, item);
  return { index: createDedupIndex([...uniqueItems.values()]), expiredKeys };
}
async function scanUnlocked(store, tg, env, options = {}) {
  const scheduled = Boolean(options.scheduled);
  const now = Date.now();
  const previousScan = await store.getSetting("last_scan", null);
  const previousSourceStats = previousScan?.sourceStats || {};
  const currentSourceStats = {};
  const cleaned = await cleanupStaleItems(store, now, scheduled ? 25 : 100);
  const allSources = await store.getSources();
  const knownSourceIds = new Set(allSources.filter((source) => source.active !== false).map((source) => source.id));
  let inactiveCleaned = 0;
  if (typeof store.listUnapprovedItems === "function") {
    const unapproved = await store.listUnapprovedItems(scheduled ? 50 : 200);
    for (const item of unapproved) {
      if (item.sourceId === "forward" || knownSourceIds.has(item.sourceId) || item.status === "published") continue;
      await removeItem(store, item);
      inactiveCleaned += 1;
    }
  } else {
    inactiveCleaned = await cleanupInactiveSourceItems(store, knownSourceIds);
  }
  const stats = {
    time: (/* @__PURE__ */ new Date()).toISOString(),
    mode: scheduled ? "scheduled" : "manual",
    fetched: 0,
    inserted: 0,
    processed: 0,
    published: 0,
    drafts: 0,
    discarded: 0,
    triageSkipped: 0,
    cleaned,
    inactiveCleaned,
    duplicates: 0,
    errors: []
  };
  const active = allSources.filter((source) => source.type === "rss" && source.active !== false);
  const cursor = await store.getSetting("scan_source_cursor", 0);
  const selection = selectSourceBatch(active, { cursor, limit: scheduled ? DEFAULTS.scheduledSourcesPerScan : DEFAULTS.sourcesPerScan });
  if (active.length > 0) await store.setSetting("scan_source_cursor", selection.nextCursor);
  stats.sources = selection.sources.map((source) => source.id);
  stats.nextCursor = selection.nextCursor;
  const collected = await collectCandidates(selection.sources, { scheduled, stats, currentSourceStats });
  const { index, expiredKeys } = await createDedupContext(store, collected, { scheduled });
  const styleRank = (candidate) => candidate.sourceKind === "secondary" ? 0 : candidate.sourceKind === "wfwitness" ? 2 : 1;
  const orderedCollected = [...collected].sort((a, b) => styleRank(a.candidate) - styleRank(b.candidate));
  for (const { candidate, triage } of orderedCollected) {
    const sourceStat = ensureSourceScanStat(currentSourceStats, candidate.sourceId);
    const permanentKeys = permanentDedupKeys(candidate);
    if (permanentKeys.some((key) => expiredKeys.has(key))) {
      sourceStat.duplicates += 1;
      stats.duplicates += 1;
      continue;
    }
    const duplicate = findDuplicate(candidate, null, { now, index });
    if (duplicate) {
      sourceStat.duplicates += 1;
      stats.duplicates += 1;
      for (const key of permanentKeys) {
        expiredKeys.add(key);
        await store.setSetting(`expired:${key}`, true);
      }
      continue;
    }
    try {
      const created = await store.createItem(candidate);
      addDedupItem(index, created);
      sourceStat.inserted += 1;
      stats.inserted += 1;
      if (triage.skip || candidate.status === "rejected") stats.triageSkipped += 1;
    } catch (e) {
      sourceStat.duplicates += 1;
      sourceStat.errors += 1;
      sourceStat.error = e.message;
      stats.duplicates += 1;
      stats.errors.push(`${candidate.sourceName || candidate.sourceId}: ${e.message}`);
    }
  }
  const activeSourceIds = new Set(active.map((source) => source.id));
  const pendingLimit = scheduled ? DEFAULTS.scheduledPendingPerScan : DEFAULTS.pendingPerScan;
  const pendingItems = typeof store.listPrioritizedNewItems === "function" ? await store.listPrioritizedNewItems(allSources, pendingLimit) : await store.listItems();
  const pendingCursor = await store.getSetting("pending_source_cursor", 0);
  const pendingSelection = selectPendingItemsRoundRobin(
    pendingItems.filter((item) => item.status === "new" && (item.sourceId === "forward" || activeSourceIds.has(item.sourceId))),
    allSources,
    { limit: pendingLimit, cursor: pendingCursor }
  );
  await store.setSetting("pending_source_cursor", pendingSelection.nextCursor);
  const pending = pendingSelection.items;
  for (let index2 = 0; index2 < pending.length; index2 += 1) {
    const item = pending[index2];
    if (index2 > 0) await new Promise((resolve) => setTimeout(resolve, DEFAULTS.llmRequestDelayMs));
    const result = await processItem(store, tg, env, item, { scheduled, sources: allSources });
    if (result === "rate_limited") {
      stats.rateLimited = true;
      break;
    }
    if (item.status !== "new") stats.processed += 1;
    if (item.status === "published") stats.published += 1;
    if (item.status === "draft") stats.drafts += 1;
    if (result === "discarded") stats.discarded += 1;
  }
  const notices = [];
  if (stats.cleaned > 0) notices.push(`\u{1F9F9} Removed ${stats.cleaned} stale item(s) older than 3 days.`);
  if (stats.inactiveCleaned > 0) notices.push(`\u{1F5D1} Removed ${stats.inactiveCleaned} item(s) from inactive sources.`);
  if (stats.duplicates > 0) notices.push(`\u{1F9E9} Skipped ${stats.duplicates} duplicate(s).`);
  if (stats.triageSkipped > 0) notices.push(`\u{1F3AF} Skipped ${stats.triageSkipped} item(s) by source triage.`);
  if (stats.rateLimited) notices.push(`\u26A0\uFE0F ${explainError("HTTP 429")}`);
  for (const error of stats.errors) notices.push(`\u274C Feed: ${error}`);
  for (const item of pending) {
    if (item.status === "failed") notices.push(`\u274C Item #${item.id}: ${item.error} \u2014 ${explainError(item.error)}`);
  }
  stats.sourceStats = finalizeSourceStats(previousSourceStats, currentSourceStats, selection.sources, stats.time);
  await store.setSetting("last_scan", stats);
  if (!scheduled && notices.length > 0) {
    await notifyAdmins(store, tg, `\u{1F4CA} Scan batch \u2014 ${stats.inserted} new, ${stats.processed} processed, ${stats.duplicates} duplicates

${notices.join("\n")}`);
  }
  return stats;
}
async function scan(store, tg, env, options = {}) {
  const scheduled = Boolean(options.scheduled);
  if (typeof store.acquireScanLock !== "function") return scanUnlocked(store, tg, env, options);
  const owner = await store.acquireScanLock();
  if (!owner) {
    return { time: (/* @__PURE__ */ new Date()).toISOString(), mode: scheduled ? "scheduled" : "manual", fetched: 0, inserted: 0, processed: 0, cleaned: 0, inactiveCleaned: 0, duplicates: 0, errors: [], skipped: true };
  }
  try {
    return await scanUnlocked(store, tg, env, options);
  } finally {
    try {
      await store.releaseScanLock(owner);
    } catch (e) {
      console.warn("release scan lock failed", { error: e.message });
    }
  }
}

// cloudflare/src/market.js
var MARKET_CRON = "0 8,11,14,17,20 * * *";
var ARZ_ASSETS = [
  { slug: "united-states-dollar", emoji: "\u{1F4B5}", label: "\u062F\u0644\u0627\u0631" },
  { slug: "gold-gerami-18", emoji: "\u{1F947}", label: "\u0637\u0644\u0627 (\u06AF\u0631\u0645 \u06F1\u06F8)" },
  { slug: "emami-gold", emoji: "\u{1FA99}", label: "\u0633\u06A9\u0647 \u0627\u0645\u0627\u0645\u06CC" },
  { slug: "bitcoin", emoji: "\u20BF", label: "\u0628\u06CC\u062A\u200C\u06A9\u0648\u06CC\u0646" },
  { slug: "tether", emoji: "\u{1F4B2}", label: "\u062A\u062A\u0631" }
];
var ARZ_SLUGS = ARZ_ASSETS.map((asset) => asset.slug);
function formatNumber(value, maxFractionDigits = 0) {
  return Number(value).toLocaleString("fa-IR", { maximumFractionDigits: maxFractionDigits });
}
function changeText(pct) {
  if (typeof pct !== "number" || !Number.isFinite(pct)) return "";
  const rounded = Math.round(pct * 10) / 10;
  const emoji = rounded > 0 ? "\u{1F7E2}" : rounded < 0 ? "\u{1F534}" : "\u2796";
  const num = formatNumber(Math.abs(rounded), 1);
  return `${emoji} ${num}\u066A`;
}
function tehranStamp(now = /* @__PURE__ */ new Date()) {
  const iso = new Date(now.getTime() + 3.5 * 3600 * 1e3).toISOString();
  return { date: iso.slice(0, 10), time: iso.slice(11, 16) };
}
function buildMarketText(entries, timeLabel) {
  const lines = [`<b>\u{1F4B0} \u06AF\u0632\u0627\u0631\u0634 \u0628\u0627\u0632\u0627\u0631 | ${timeLabel}</b>`, ""];
  for (const entry of entries) {
    const digits = entry.unit === "\u062F\u0644\u0627\u0631" ? 2 : 0;
    const change = changeText(entry.changePct);
    lines.push(`${entry.emoji} <b>${entry.label}</b>: ${formatNumber(entry.price, digits)} ${entry.unit}${change ? ` ${change}` : ""}`);
  }
  return lines.join("\n");
}
function parseOilResponse(payload) {
  const oil = payload?.data;
  if (payload?.status !== "success" || !oil || !Number.isFinite(oil.price)) {
    throw new Error("OilPriceAPI: unexpected response.");
  }
  if (typeof oil.code === "string" && oil.code.toUpperCase() !== "BRENT_CRUDE_USD") {
    throw new Error("OilPriceAPI: unexpected commodity.");
  }
  const apiChange = oil.changes?.["24h"]?.percent;
  const stale = oil.stale === true || oil.synthetic === true || oil.data_status === "stale" || oil.freshness?.status === "stale";
  return {
    price: oil.price,
    changePct: Number.isFinite(apiChange) ? apiChange : null,
    warning: stale ? "Brent price may be delayed (source flagged it stale/synthetic)." : null
  };
}
function parseArzDigitalResponse(payload) {
  if (payload?.status !== "success" || !payload?.data) {
    throw new Error("ArzDigital: unexpected response.");
  }
  const entries = [];
  for (const asset of ARZ_ASSETS) {
    const item = payload.data[asset.slug];
    if (item && Number.isFinite(item.price_irt)) {
      entries.push({
        emoji: asset.emoji,
        label: asset.label,
        price: item.price_irt,
        unit: "\u062A\u0648\u0645\u0627\u0646",
        changePct: item.change_irt_24h ?? item.change_24h
      });
    }
  }
  return entries;
}
async function fetchArzDigital(env, entries) {
  if (!env.ARZDIGITAL_API_KEY) return "ARZDIGITAL_API_KEY secret is not set \u2014 dollar/gold/coin/crypto skipped.";
  const res = await fetch(`https://api.arzdigital.com/v1/prices?slugs=${ARZ_SLUGS.join(",")}`, {
    headers: { "X-API-Key": env.ARZDIGITAL_API_KEY }
  });
  if (!res.ok) throw new Error(`ArzDigital HTTP ${res.status}`);
  const payload = await res.json();
  entries.push(...parseArzDigitalResponse(payload));
  return null;
}
async function fetchOil(store, env, entries, stamp) {
  if (!env.OILPRICEAPI_KEY) return "OILPRICEAPI_KEY secret is not set \u2014 Brent oil skipped.";
  const res = await fetch("https://api.oilpriceapi.com/v1/prices/latest?by_code=BRENT_CRUDE_USD", {
    headers: { Authorization: `Token ${env.OILPRICEAPI_KEY}` }
  });
  if (!res.ok) throw new Error(`OilPriceAPI HTTP ${res.status}`);
  const payload = await res.json();
  const parsed = parseOilResponse(payload);
  const prev = await store.getSetting("market_oil_last", null);
  const fallbackChangePct = prev && Number.isFinite(prev.price) && prev.date !== stamp.date ? (parsed.price - prev.price) / prev.price * 100 : null;
  const changePct = parsed.changePct ?? fallbackChangePct;
  entries.push({ emoji: "\u{1F6E2}", label: "\u0646\u0641\u062A \u0628\u0631\u0646\u062A", price: parsed.price, unit: "\u062F\u0644\u0627\u0631", changePct });
  await store.setSetting("market_oil_last", { date: stamp.date, price: parsed.price });
  return parsed.warning;
}
async function runMarketReport(store, tg, env) {
  const channelId = await store.getSetting("channel_id", null);
  if (channelId === null) throw new Error("Destination channel is not set. Use /setchannel first.");
  const stamp = tehranStamp();
  const entries = [];
  const warnings = [];
  try {
    const warning = await fetchArzDigital(env, entries);
    if (warning) warnings.push(warning);
  } catch (e) {
    warnings.push(`ArzDigital: ${e.message}`);
  }
  try {
    const warning = await fetchOil(store, env, entries, stamp);
    if (warning) warnings.push(warning);
  } catch (e) {
    warnings.push(`OilPriceAPI: ${e.message}`);
  }
  if (entries.length === 0) throw new Error(`No market data available. ${warnings.join(" | ")}`);
  const channelUsername = await store.getSetting("channel_username", null);
  const text = buildPostText({
    post: buildMarketText(entries, stamp.time),
    title: "",
    sourceLabel: null,
    channelUsername,
    includeSource: false,
    signatureBlankLine: true,
    postStyle: "market"
  });
  await tg("sendMessage", { chat_id: channelId, text });
  return { published: true, channelId, assets: entries.map((e) => e.label), warnings };
}

// tgcloud/lib/aiLog.js
var STATUS_EMOJI = {
  published: "\u2705",
  draft: "\u{1F4DD}",
  rejected: "\u274C",
  failed: "\u26A0\uFE0F",
  new: "\u{1F195}"
};
var AI_LOG_DEFAULT_LIMIT = 5;
var AI_LOG_MAX_LIMIT = 10;
var MAX_LOG_CHARS = 3900;
function generatedTime(item) {
  const parsed = Date.parse(item.ai?.generatedAt || item.createdAt || "");
  return Number.isFinite(parsed) ? parsed : 0;
}
function cleanText(value, maxLength = 100) {
  return String(value || "").replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim().slice(0, maxLength);
}
function headline(item) {
  const firstLine = String(item.post || item.title || "(untitled)").split("\n").find((line) => line.trim()) || String(item.title || "(untitled)");
  return cleanText(firstLine, 100);
}
function sourceText(item) {
  const id = item.sourceId || "unknown";
  const name = item.sourceLabel || item.sourceName || (item.sourceId === "forward" ? "Forwarded post" : id);
  const cleanName = cleanText(name, 60);
  const cleanId = cleanText(id, 60);
  if (item.sourceId === "forward") return `Forward from ${cleanName} (${cleanId})`;
  return cleanName === cleanId ? cleanId : `${cleanName} (${cleanId})`;
}
function mediaLabel(item) {
  return mediaSummary(item);
}
function tehranTime2(value) {
  const parsed = Date.parse(value || "");
  if (!Number.isFinite(parsed)) return "unknown";
  return `${new Date(parsed + 3.5 * 60 * 60 * 1e3).toISOString().slice(0, 16).replace("T", " ")} Tehran`;
}
function statusLabel(status) {
  return { published: "Published", draft: "Draft", rejected: "Rejected", failed: "Failed", new: "New" }[status] || "Unknown";
}
function formatEntry(item, index) {
  const status = item.status || "unknown";
  const lines = [
    `${index + 1}) ${STATUS_EMOJI[status] || "\u2022"} #${item.id ?? "?"} \u2014 ${statusLabel(status)}`,
    `   Headline: ${headline(item)}`,
    `   Source: ${sourceText(item)}`,
    `   AI: ${cleanText(item.ai.provider, 40)} / ${cleanText(item.ai.model, 70)}`,
    `   Original: ${cleanText(item.title || "(untitled)", 100)}`
  ];
  if (item.url) lines.push(`   Link: ${cleanText(item.url, 120)}`);
  lines.push(`   Time: ${tehranTime2(item.ai.generatedAt || item.createdAt)} | Importance: ${item.importance || "unknown"} | Retries: ${item.retries || 0}`);
  if (item.status === "published" && item.publishedAt) lines.push(`   Published: ${tehranTime2(item.publishedAt)}`);
  lines.push(`   Media: ${mediaLabel(item)}`);
  return lines.join("\n");
}
function summarizeAiUsage(items) {
  const stats = /* @__PURE__ */ new Map();
  for (const item of Array.isArray(items) ? items : []) {
    const provider = item.ai?.provider;
    const model = item.ai?.model;
    if (!provider || !model) continue;
    const key = `${provider} / ${model}`;
    if (!stats.has(key)) {
      stats.set(key, { key, provider, model, total: 0, published: 0, draft: 0, rejected: 0, failed: 0, new: 0 });
    }
    const stat = stats.get(key);
    stat.total += 1;
    if (Object.prototype.hasOwnProperty.call(stat, item.status)) stat[item.status] += 1;
  }
  return [...stats.values()].sort((a, b) => b.total - a.total || a.key.localeCompare(b.key));
}
function buildAiLog(items, limit = AI_LOG_DEFAULT_LIMIT) {
  const all = Array.isArray(items) ? items : [];
  const generated = all.filter((item) => item.ai?.provider && item.ai?.model).sort((a, b) => generatedTime(b) - generatedTime(a) || (b.id || 0) - (a.id || 0));
  if (generated.length === 0) {
    return "\u{1F916} AI generation log\n\nNo AI metadata yet. New generated posts will appear here.";
  }
  const numericLimit = Number(limit);
  const safeLimit = Math.min(Math.max(Number.isInteger(numericLimit) ? numericLimit : AI_LOG_DEFAULT_LIMIT, 1), AI_LOG_MAX_LIMIT);
  const headerLines = ["\u{1F916} AI generation log", "", "\u{1F4CA} Model totals:"];
  for (const stat of summarizeAiUsage(all).slice(0, 3)) {
    const outcomes = [`\u2705 ${stat.published} published`, `\u{1F4DD} ${stat.draft} draft`, `\u274C ${stat.rejected} rejected`];
    if (stat.failed > 0) outcomes.push(`\u26A0\uFE0F ${stat.failed} failed`);
    if (stat.new > 0) outcomes.push(`\u{1F195} ${stat.new} new`);
    headerLines.push(`\u2022 ${stat.key} \u2014 ${stat.total} total | ${outcomes.join(" | ")}`);
  }
  const entries = generated.slice(0, safeLimit).map(formatEntry);
  const legacyCount = all.length - generated.length;
  const render = (selected2, truncated = false) => {
    const lines = [...headerLines, "", "\u{1F4F0} Recent generations (newest first):", "", selected2.join("\n\n")];
    if (selected2.length < generated.length) lines.push("", `\u2026 Showing ${selected2.length} of ${generated.length} recent generations.`);
    if (legacyCount > 0) lines.push("", `${legacyCount} older item(s) without AI metadata were omitted.`);
    if (truncated) lines.push("", "\u2026 Log truncated; use a smaller /ailog limit.");
    return lines.join("\n");
  };
  let selected = entries;
  let text = render(selected);
  while (selected.length > 1 && text.length > MAX_LOG_CHARS) {
    selected = selected.slice(0, -1);
    text = render(selected, true);
  }
  if (text.length > MAX_LOG_CHARS) return `${text.slice(0, MAX_LOG_CHARS - 1)}\u2026`;
  return text;
}

// cloudflare/src/handlers.js
var HELP = `\u{1F5DE} Iran Line \u2014 Control Room
Use the buttons below or these admin commands:

/setup \u2014 bootstrap admin
(or forward a post from your channel to auto-set it)
/setchannel <chat_id> \u2014 set destination channel
/setusername <@username|off> \u2014 channel signature (no args shows current)
/source <on|off> \u2014 show/hide source label in posts
/addsource <rss_url> [name] \u2014 add RSS source
/sourcelist \u2014 list sources
/sourcestats \u2014 per-source fetch and queue statistics
/deletesource <id> \u2014 delete source
/autopublish <on|off> \u2014 auto-publish important news
/scan \u2014 process the next lightweight source batch
/market \u2014 post the market report now
/ailog [1-10] \u2014 detailed AI/source log (default 5)
/queue \u2014 review drafts
/status \u2014 bot status

News styles: wfwitness standard/short/\u0641\u0648\u0631\u06CC/\u063A\u06CC\u0631\u0631\u0633\u0645\u06CC; secondary outlets use bullets + mandatory source attribution.
AI priority: Gemini \u2192 Groq \u2192 OpenRouter. Available photos/videos are published as media groups.

API keys are set only via platform secrets, never in chat.`;
var MENU_COMMANDS = {
  scan: "/scan",
  queue: "/queue",
  status: "/status",
  sources: "/sourcelist",
  sourceStats: "/sourcestats",
  ailog: "/ailog",
  market: "/market"
};
var REVIEW_MODE_LABELS = {
  auto_important: "Auto important",
  important_only: "Important only",
  admin_review: "Admin review",
  draft_only: "Draft only"
};
async function reply(tg, chatId, text, extra = {}) {
  return tg("sendMessage", { chat_id: chatId, text: directionSafe(sanitizeHtml(text)), ...extra });
}
async function handleMessage(store, tg, env, message) {
  const text = message.text || "";
  const [raw, ...args] = text.trim().split(/\s+/);
  const command = (raw || "").split("@")[0].toLowerCase();
  const fromId = message.from?.id;
  const adminIds = await store.getSetting("admin_ids", []);
  const admin = fromId != null && adminIds.includes(fromId);
  const isBootstrap = command === "/setup" && adminIds.length === 0;
  if (!admin && !isBootstrap) {
    if (command === "/start" || command === "/help") {
      return reply(tg, message.chat.id, "\u{1F512} This bot is private. Only the channel admin can use it.");
    }
    return reply(tg, message.chat.id, "\u26D4 Access denied \u2014 admin only.");
  }
  if (command === "/start" || command === "/help") {
    const text2 = command === "/start" ? "\u{1F44B} Welcome to Iran Line Control Room\n\nChoose an action below, or use /help for the command list." : HELP;
    return reply(tg, message.chat.id, text2, { reply_markup: adminMenuKeyboard() });
  }
  if (command === "/setup") {
    if (adminIds.length === 0) {
      await store.setSetting("admin_ids", [fromId]);
      await reply(tg, message.chat.id, `\u2705 You are now the admin (id: ${fromId}).

Next: forward a post from your channel to set it, then /autopublish on`);
    } else if (admin) {
      const channelId = await store.getSetting("channel_id", null);
      await reply(tg, message.chat.id, `Admin confirmed. Channel: ${channelId ?? "not set"} | Sources: ${(await store.getSources()).length}`);
    } else {
      await reply(tg, message.chat.id, "\u26D4 This bot has already been set up.");
    }
    return;
  }
  if (command === "/status") {
    const all = await store.listItems();
    const count = (s) => all.filter((i) => i.status === s).length;
    const last = await store.getSetting("last_scan", null);
    const sources = await store.getSources();
    const channelId = await store.getSetting("channel_id", null);
    const autoPublish = await store.getSetting("auto_publish", false);
    const lock = typeof store.getScanLock === "function" ? await store.getScanLock() : null;
    const lockSeconds = lock?.expiresAt ? Math.max(0, Math.ceil((lock.expiresAt - Date.now()) / 1e3)) : null;
    const topSources = [...sources].sort((a, b) => (b.priority || 50) - (a.priority || 50)).slice(0, 3).map((source) => `${source.name} (P${source.priority || 50})`).join(", ");
    const lastError = last?.errors?.[0] ? `
Last error: ${String(last.errors[0]).slice(0, 180)}` : "";
    const hasSourceStats = Boolean(last?.sourceStats && Object.keys(last.sourceStats).length > 0);
    const trackedFetches = totalSourceFetches(last?.sourceStats || {});
    return reply(tg, message.chat.id, `\u{1F4CA} Iran Line Control Room

Destination: ${channelId ?? "\u274C not set"} | Auto-publish: ${autoPublish ? "\u2705 on" : "\u23F8 off"}
AI priority: Gemini \u2192 Groq \u2192 OpenRouter
Sources: ${sources.length} (${sources.filter((s) => s.active !== false).length} active)
Top priority: ${topSources || "none"}
New: ${count("new")} | Drafts: ${count("draft")} | Published: ${count("published")}
${hasSourceStats ? `Tracked fetches: ${trackedFetches} | /sourcestats for per-source breakdown
` : ""}Last scan: ${last ? `${last.time} | ${last.mode || "manual"} | ${last.inserted} new | ${last.errors?.length || 0} errors${last.sources?.length ? ` | ${last.sources.join(", ")}` : ""}` : "not run yet"}${lastError}
Scan lock: ${lockSeconds === null ? "none" : `${lockSeconds}s remaining`}`, { reply_markup: adminMenuKeyboard() });
  }
  const origin = message.forward_origin;
  if (origin) {
    const channelId = await store.getSetting("channel_id", null);
    const kind = classifyForward({ origin, channelId });
    if (kind === "setup") {
      await setChannel(store, tg, origin.chat.id);
      return reply(tg, message.chat.id, `\u2705 Destination channel set: ${origin.chat.id}`);
    }
    if (kind === "info") {
      return reply(tg, message.chat.id, `This channel is already set: ${channelId}`);
    }
    const text2 = message.text || message.caption || "";
    const hasPhoto = Array.isArray(message.photo) && message.photo.length > 0;
    const hasVideo = Boolean(message.video?.file_id);
    if (!text2.trim()) {
      return reply(tg, message.chat.id, hasPhoto || hasVideo ? "Please forward the media together with its caption or news text." : "Please forward text posts.");
    }
    const originKey = `${origin.type}:${origin.chat?.id ?? origin.from?.id ?? "unknown"}:${origin.message_id ?? message.message_id}`;
    const guid = `fwd:${hashText(originKey)}`;
    if (await store.getItemByGuid(guid)) return reply(tg, message.chat.id, "\u{1F501} This post was already registered.");
    const candidate = {
      guid,
      sourceId: "forward",
      sourceName: origin.chat?.title || origin.sender_chat?.title || "Forwarded message",
      title: text2.split("\n")[0].slice(0, 120),
      url: null,
      content: text2.slice(0, 3e3),
      imageUrl: null,
      photoFileId: hasPhoto ? message.photo[message.photo.length - 1].file_id : null,
      videoFileId: hasVideo ? message.video.file_id : null,
      status: "new",
      retries: 0,
      createdAt: (/* @__PURE__ */ new Date()).toISOString()
    };
    candidate.dedup = dedupMetadata(candidate);
    const duplicate = findDuplicate(candidate, await store.listItems());
    if (duplicate) {
      await store.setSetting(`expired:${guid}`, true);
      return reply(tg, message.chat.id, "\u{1F501} This story was already registered.");
    }
    const item = await store.createItem(candidate);
    const result = await processItem(store, tg, env, item);
    if (result === "rate_limited") {
      return reply(tg, message.chat.id, "\u23F3 AI provider rate limit reached. This post will be processed automatically on a later run.");
    }
    if (item.status === "failed") {
      return reply(tg, message.chat.id, `\u26A0\uFE0F Could not process this post: ${item.error}
${explainError(item.error)}`);
    }
    return reply(tg, message.chat.id, "\u{1F4E5} Received and processed. Result will appear in /queue or the channel.");
  }
  const adminCommands = ["/setchannel", "/setusername", "/source", "/addsource", "/sourcelist", "/sourcestats", "/deletesource", "/autopublish", "/scan", "/market", "/ailog", "/queue"];
  if (adminCommands.includes(command)) {
    if (!admin) return reply(tg, message.chat.id, "\u26D4 Access denied \u2014 admin only.");
    switch (command) {
      case "/setchannel": {
        const id = Number(args[0]);
        if (!Number.isInteger(id)) return reply(tg, message.chat.id, "Usage: /setchannel <chat_id>");
        await setChannel(store, tg, id);
        return reply(tg, message.chat.id, `\u2705 Destination channel set: ${id}`);
      }
      case "/setusername": {
        const current = await store.getSetting("channel_username", null);
        if (!args[0]) {
          return reply(tg, message.chat.id, `Current signature: ${current ?? "not set"}
Usage: /setusername @username or /setusername off`);
        }
        if (args[0].toLowerCase() === "off") {
          await store.setSetting("channel_username", null);
          return reply(tg, message.chat.id, "\u2705 Channel signature cleared.");
        }
        const username = args[0].startsWith("@") ? args[0] : `@${args[0]}`;
        await store.setSetting("channel_username", username);
        return reply(tg, message.chat.id, `\u2705 Channel signature set: ${username}`);
      }
      case "/source": {
        const current = await store.getSetting("show_source", true);
        const mode = (args[0] || "").toLowerCase();
        if (!["on", "off"].includes(mode)) {
          return reply(tg, message.chat.id, `Source label is currently: ${current ? "ON" : "OFF"}
Usage: /source <on|off>`);
        }
        await store.setSetting("show_source", mode === "on");
        return reply(tg, message.chat.id, mode === "on" ? "\u2705 Source label will be shown in posts. Secondary outlets always keep their source attribution." : "\u23F8 Source label hidden in posts. Secondary outlets always keep their source attribution.");
      }
      case "/addsource": {
        const url = args[0];
        if (!url || !/^https?:\/\//i.test(url)) return reply(tg, message.chat.id, "Usage: /addsource <rss_url> [name]");
        if (isRetiredSourceUrl(url)) return reply(tg, message.chat.id, "This source is retired by the current editorial policy and cannot be re-added.");
        const sources = await store.getSources();
        const preset = findDefaultSource(url);
        const existing = sources.find((source2) => source2.url === url || preset && source2.id === preset.id);
        if (existing) {
          const wasActive = existing.active !== false;
          const updated = preset ? applySourcePreset(existing, preset) : { ...existing };
          updated.active = true;
          if (!wasActive || JSON.stringify(updated) !== JSON.stringify(existing)) {
            sources[sources.indexOf(existing)] = updated;
            await store.setSources(sources);
            return reply(tg, message.chat.id, `${wasActive ? "\u2705 Source policy updated" : "\u2705 Source re-enabled"}: ${updated.name}`);
          }
          return reply(tg, message.chat.id, "This source was already added.");
        }
        const name = args.slice(1).join(" ") || preset?.name || new URL(url).hostname;
        const source = preset ? { ...preset, name } : { id: hashText(url), type: "rss", url, name, active: true, reviewMode: "draft_only" };
        sources.push(source);
        await store.setSources(sources);
        return reply(tg, message.chat.id, `\u2705 Source added: ${name}
Priority: ${source.priority || 50} | ${REVIEW_MODE_LABELS[source.reviewMode] || source.reviewMode || "Auto important"}`);
      }
      case "/sourcestats": {
        const [sources, last, items] = await Promise.all([
          store.getSources(),
          store.getSetting("last_scan", null),
          store.listItems()
        ]);
        return reply(tg, message.chat.id, buildSourceStatsReport(last?.sourceStats || {}, sources, items));
      }
      case "/sourcelist": {
        const sources = await store.getSources();
        if (sources.length === 0) return reply(tg, message.chat.id, "No sources added yet.");
        const lines = sources.map((source, index) => {
          const role = sourcePostStyle(source) === "wfwitness" ? "Telegram primary" : (source.priority || 50) >= 55 ? "Secondary official" : (source.priority || 50) <= 20 ? "Iranian review" : "Secondary source";
          const mode = REVIEW_MODE_LABELS[source.reviewMode] || source.reviewMode || "Auto important";
          return `${index + 1}. ${source.active !== false ? "\u2705" : "\u26D4"} ${source.name} \u2014 P${source.priority || 50}
   ${role} | ${mode} | ${source.mediaPolicy || "auto"} media
   id: ${source.id}
   ${source.url}`;
        });
        return reply(tg, message.chat.id, `\u{1F6F0}\uFE0F Sources (${sources.length})

${lines.join("\n\n")}`);
      }
      case "/deletesource": {
        const sources = await store.getSources();
        const next = sources.filter((s) => s.id !== args[0]);
        if (next.length === sources.length) return reply(tg, message.chat.id, "No source with that id found. Check /sourcelist.");
        await store.setSources(next);
        const removed = await purgeSourceItems(store, args[0]);
        return reply(tg, message.chat.id, `\u2705 Source deleted. Removed ${removed} queued item(s).`);
      }
      case "/autopublish": {
        const mode = (args[0] || "").toLowerCase();
        if (!["on", "off"].includes(mode)) return reply(tg, message.chat.id, "Usage: /autopublish <on|off>");
        await store.setSetting("auto_publish", mode === "on");
        return reply(tg, message.chat.id, mode === "on" ? "\u2705 Auto-publish ON. Important beat-matching news posts directly; the rest waits for your review." : "\u23F8 Auto-publish OFF. All drafts wait for your review.");
      }
      case "/scan": {
        const stats = await scan(store, tg, env);
        if (stats.skipped) {
          const lock = typeof store.getScanLock === "function" ? await store.getScanLock() : null;
          const seconds = lock?.expiresAt ? Math.max(0, Math.ceil((lock.expiresAt - Date.now()) / 1e3)) : null;
          return reply(tg, message.chat.id, `\u23F3 A scan batch is already running${seconds === null ? "" : ` (${seconds}s lock remaining)`}. Please try again shortly.`);
        }
        return reply(tg, message.chat.id, `\u2705 Scan batch complete
Sources: ${stats.sources?.join(", ") || "none"}
${stats.inserted} new | ${stats.processed} processed | ${stats.published || 0} published | ${stats.duplicates || 0} duplicates | ${stats.triageSkipped || 0} triaged out | ${stats.errors.length} errors`);
      }
      case "/market": {
        try {
          const result = await runMarketReport(store, tg, env);
          const warnings = result.warnings.length ? `

\u26A0\uFE0F Warnings:
${result.warnings.join("\n")}` : "";
          return reply(tg, message.chat.id, `\u2705 Market report posted to the channel.
Assets: ${result.assets.join(", ")}${warnings}`);
        } catch (e) {
          return reply(tg, message.chat.id, `\u26A0\uFE0F Market report failed: ${e.message}`);
        }
      }
      case "/ailog": {
        const limit = args[0] === void 0 ? 5 : Number(args[0]);
        if (!Number.isInteger(limit) || limit < 1 || limit > 10) {
          return reply(tg, message.chat.id, "Usage: /ailog [1-10]");
        }
        return reply(tg, message.chat.id, buildAiLog(await store.listItems(), limit));
      }
      case "/queue": {
        const sources = await store.getSources();
        const activeSourceIds = new Set(sources.filter((source) => source.active !== false).map((source) => source.id));
        const drafts = (await store.listItems()).filter((item) => item.status === "draft" && (item.sourceId === "forward" || activeSourceIds.has(item.sourceId))).sort((a, b) => b.id - a.id).slice(0, 5);
        if (drafts.length === 0) return reply(tg, message.chat.id, "\u{1F4ED} Draft queue is empty.");
        for (const item of drafts) {
          const badge = item.urgent ? "\u{1F6A8} URGENT" : item.importance === "high" ? "\u{1F525} HIGH" : "\u{1F4DD} REVIEW";
          const media = mediaSummary(item);
          await reply(tg, message.chat.id, `\u{1F4F0} Draft #${item.id} ${badge}
Source: ${item.sourceLabel || item.sourceName || item.sourceId} | Importance: ${item.importance || "unknown"} | Media: ${media}

${item.post || item.title || ""}`, { reply_markup: approvalKeyboard(item.id) });
        }
        return;
      }
    }
  }
  return reply(tg, message.chat.id, `Unknown command.
${HELP}`);
}
async function handleCallback(store, tg, env, query) {
  const answer = (text) => tg("answerCallbackQuery", { callback_query_id: query.id, text });
  const adminIds = await store.getSetting("admin_ids", []);
  if (!adminIds.includes(query.from?.id)) return answer("\u26D4 Access denied");
  const data = String(query.data || "");
  if (data.startsWith("menu:")) {
    const command = MENU_COMMANDS[data.slice(5)];
    if (!command || !query.message?.chat) return answer("\u274C Menu action unavailable");
    await answer("Opening\u2026");
    return handleMessage(store, tg, env, { chat: query.message.chat, from: query.from, text: command });
  }
  const [action, rawId] = data.split(":");
  const itemId = Number(rawId);
  if (!["approve", "reject"].includes(action) || !Number.isInteger(itemId)) return answer("Invalid action");
  const item = await store.getItemById(itemId);
  if (!item) return answer("Item not found");
  if (action === "reject") {
    item.status = "rejected";
    await store.updateItem(item);
    return answer(`\u274C Draft #${itemId} rejected`);
  }
  if (item.status === "published") return answer("\u2705 This news was already published.");
  if (item.sourceId !== "forward") {
    const sources = await store.getSources();
    if (!sources.some((source) => source.id === item.sourceId && source.active !== false)) {
      return answer("\u274C This source is no longer active");
    }
  }
  const channelId = await store.getSetting("channel_id", null);
  if (channelId === null) return answer("\u274C Set the channel first (/setchannel)");
  const channelUsername = await resolveChannelUsername(store, tg, channelId);
  const includeSource = await store.getSetting("show_source", true);
  try {
    await publishItem(env, tg, channelId, item, channelUsername, includeSource);
    item.status = "published";
    item.publishedAt = (/* @__PURE__ */ new Date()).toISOString();
    await store.updateItem(item);
    await answer(`\u2705 Draft #${itemId} published to the channel`);
  } catch (e) {
    await answer(`\u274C Publish failed: ${String(e.message || e).slice(0, 180)}`);
  }
}

// cloudflare/src/worker.js
var COMMANDS = [
  { command: "start", description: "Start" },
  { command: "help", description: "Help / admin commands" },
  { command: "setup", description: "Bootstrap admin" },
  { command: "setchannel", description: "Set destination channel" },
  { command: "setusername", description: "Channel signature (@username or off)" },
  { command: "source", description: "Show/hide source label (on|off)" },
  { command: "addsource", description: "Add RSS source" },
  { command: "sourcelist", description: "List sources" },
  { command: "sourcestats", description: "Per-source fetch and queue statistics" },
  { command: "deletesource", description: "Delete source" },
  { command: "autopublish", description: "Auto-publish important news (on|off)" },
  { command: "scan", description: "Process next source batch" },
  { command: "market", description: "Post market report now" },
  { command: "ailog", description: "Detailed AI/source generation log" },
  { command: "queue", description: "Review drafts" },
  { command: "status", description: "Bot status" }
];
var worker_default = {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === "POST" && url.pathname === "/") {
      let update;
      try {
        update = await request.json();
      } catch {
        return new Response("bad request", { status: 400 });
      }
      const store = createStore(env);
      const { tg } = createTelegram(env);
      try {
        if (update.message) await handleMessage(store, tg, env, update.message);
        else if (update.callback_query) await handleCallback(store, tg, env, update.callback_query);
      } catch (e) {
        console.error("update handling failed", { error: e.message });
      }
      return new Response("ok");
    }
    if (request.method === "GET" && url.pathname === "/register") {
      if (url.searchParams.get("key") !== env.WEBHOOK_SETUP_KEY) {
        return new Response("forbidden", { status: 403 });
      }
      const { tg } = createTelegram(env);
      const result = await tg("setWebhook", { url: `${url.origin}/` });
      await tg("setMyCommands", { commands: COMMANDS });
      return Response.json({ ok: true, result });
    }
    return new Response("not found", { status: 404 });
  },
  async scheduled(event, env) {
    const store = createStore(env);
    const { tg } = createTelegram(env);
    try {
      if (event.cron === MARKET_CRON) {
        const result = await runMarketReport(store, tg, env);
        console.log(JSON.stringify(result));
      } else {
        const stats = await scan(store, tg, env, { scheduled: true });
        console.log(JSON.stringify(stats));
      }
    } catch (e) {
      console.error("scheduled task failed", { cron: event.cron, error: e.message });
    }
  }
};
export {
  worker_default as default
};
