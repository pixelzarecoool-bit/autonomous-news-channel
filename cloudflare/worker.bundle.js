// tgcloud/lib/config.js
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
  { id: "bbc-persian", type: "rss", url: "http://www.bbc.co.uk/persian/index.xml", name: "BBC Persian", label: "\u0628\u06CC \u0628\u06CC \u0633\u06CC \u0641\u0627\u0631\u0633\u06CC", profile: "International Persian service - reliable for Iran and Middle East coverage", active: true },
  { id: "isna", type: "rss", url: "https://www.isna.ir/rss", name: "ISNA (\u0627\u06CC\u0633\u0646\u0627)", label: "\u0627\u06CC\u0633\u0646\u0627", profile: "Iranian state news agency - official narrative, lower priority for auto-publish", active: true },
  { id: "hamshahri", type: "rss", url: "https://www.hamshahrionline.ir/rss", name: "Hamshahri Online (\u0647\u0645\u0634\u0647\u0631\u06CC)", label: "\u0647\u0645\u0634\u0647\u0631\u06CC", profile: "Iranian newspaper - mostly domestic and local news, low auto-publish priority", active: true },
  { id: "tabnak", type: "rss", url: "https://www.tabnak.ir/fa/rss/allnews", name: "Tabnak (\u062A\u0627\u0628\u0646\u0627\u06A9)", label: "\u062A\u0627\u0628\u0646\u0627\u06A9", profile: "Iranian outlet - mixed domestic content, lower auto-publish priority", active: true },
  { id: "zoomit", type: "rss", url: "https://www.zoomit.ir/rss/", name: "Zoomit (\u0632\u0648\u0645\u06CC\u062A)", label: "\u0632\u0648\u0645\u06CC\u062A", profile: "Technology news - never auto-publish for a politics and war channel", active: true },
  { id: "aljazeera", type: "rss", url: "https://www.aljazeera.com/xml/rss/all.xml", name: "Al Jazeera", label: "\u0627\u0644\u062C\u0632\u06CC\u0631\u0647", profile: "International broadcaster - strong Middle East coverage, high priority", active: true },
  { id: "bbc-world", type: "rss", url: "http://feeds.bbci.co.uk/news/rss.xml", name: "BBC World", label: "\u0628\u06CC \u0628\u06CC \u0633\u06CC", profile: "International - war and geopolitics, high priority", active: true },
  { id: "middle-east-eye", type: "rss", url: "https://www.middleeasteye.net/rss", name: "Middle East Eye", label: "\u0645\u06CC\u062F\u0644 \u0627\u06CC\u0633\u062A \u0622\u06CC", profile: "Middle East focused analysis - high priority", active: true }
];
function mergeSources(stored) {
  if (!Array.isArray(stored)) return DEFAULT_SOURCES.map((s) => ({ ...s }));
  const defaultsById = new Map(DEFAULT_SOURCES.map((d) => [d.id, d]));
  return stored.map((s) => ({ ...defaultsById.get(s.id) || {}, ...s }));
}
var DEFAULTS = {
  autoPublish: false,
  maxRetries: 3,
  pendingPerScan: 5,
  feedItemLimit: 10,
  llmRequestDelayMs: 1e3,
  llmProviderRetryDelayMs: 1e3,
  storyDedupWindowMs: 3 * 24 * 3600 * 1e3,
  staleItemMaxAgeMs: 3 * 24 * 3600 * 1e3
};

// cloudflare/src/store.js
function createStore(env) {
  const DB = env.DB;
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
    return mergeSources(await getSetting("sources", null));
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
  async function getExpiredKeys() {
    const { results } = await DB.prepare("SELECT key FROM settings WHERE key LIKE 'expired:%'").all();
    return results.map((row) => row.key.slice("expired:".length));
  }
  async function getItemById(id) {
    const row = await DB.prepare("SELECT id, data FROM items WHERE id = ?").bind(id).first();
    return row ? rowToItem(row) : null;
  }
  async function createItem(item) {
    const result = await DB.prepare("INSERT INTO items (guid, data) VALUES (?, ?)").bind(item.guid, JSON.stringify(item)).run();
    item.id = result.meta.last_row_id;
    await updateItem(item);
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
  return { getSetting, setSetting, getSources, setSources, listItems, getItemByGuid, getExpiredKeys, getItemById, createItem, updateItem, deleteItem, acquireScanLock, releaseScanLock };
}

// cloudflare/src/telegram.js
function createTelegram(env) {
  const token = env.TELEGRAM_BOT_TOKEN;
  async function tg(method, params = {}) {
    if (!token) throw new Error("TELEGRAM_BOT_TOKEN secret is not set");
    if ((method === "sendMessage" || method === "sendPhoto") && !params.parse_mode) {
      params = { ...params, parse_mode: "HTML" };
    }
    const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(params)
    });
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
function tag(block, name) {
  const m = block.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, "i"));
  if (!m) return "";
  return decodeEntities(m[1].trim());
}
function firstAttr(block, tagName, attrName) {
  const re = new RegExp(`<${tagName}\\b[^>]*>`, "gi");
  const tags = block.match(re) || [];
  for (const t of tags) {
    const m = t.match(new RegExp(`\\b${attrName}="([^"]*)"`, "i"));
    if (m) return decodeEntities(m[1]);
  }
  return "";
}
function extractImage(block, rawContent) {
  const candidates = [];
  const imgMatch = rawContent.match(/<img[^>]+src=["']([^"']+)["']/i);
  if (imgMatch) candidates.push(imgMatch[1]);
  const mediaMatch = block.match(/<media:(?:thumbnail|content)\b[^>]*?\burl=["']([^"']+)["']/i);
  if (mediaMatch) candidates.push(mediaMatch[1]);
  const encMatch = block.match(/<enclosure\b[^>]*>/i);
  if (encMatch) {
    const urlMatch = encMatch[0].match(/url=["']([^"']+)["']/i);
    const typeMatch = encMatch[0].match(/type=["']([^"']*)["']/i);
    if (urlMatch && (typeMatch ? /image/i.test(typeMatch[1]) : /\.(jpe?g|png|webp|gif)/i.test(urlMatch[1]))) {
      candidates.push(urlMatch[1]);
    }
  }
  return candidates.length > 0 ? decodeEntities(candidates[0]) : "";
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
function parseItem(block, isAtom) {
  const title = stripHtml(tag(block, "title"));
  let link = "";
  if (isAtom) {
    link = firstAttr(block, "link", "href");
  } else {
    link = tag(block, "link");
    if (!link && block.includes("<link")) link = firstAttr(block, "link", "href");
  }
  const rawContent = tag(block, "content:encoded") || tag(block, "content") || tag(block, "description") || tag(block, "summary");
  const image = extractImage(block, rawContent);
  const guid = tag(block, "guid") || tag(block, "id");
  const published = tag(block, "pubDate") || tag(block, "published") || tag(block, "updated") || tag(block, "date");
  return {
    title,
    link,
    guid,
    published,
    image,
    content: stripHtml(rawContent).slice(0, 3e3)
  };
}
function parseFeed(xml, { limit = 20 } = {}) {
  if (typeof xml !== "string" || !xml.trim()) return [];
  const isAtom = /<feed\b/i.test(xml) && /<entry\b/i.test(xml);
  const blockRe = isAtom ? /<entry\b[^>]*>([\s\S]*?)<\/entry>/gi : /<item\b[^>]*>([\s\S]*?)<\/item>/gi;
  const items = [];
  let m;
  while ((m = blockRe.exec(xml)) !== null) {
    items.push(parseItem(m[1], isAtom));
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
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/&lt;b&gt;/g, "<b>").replace(/&lt;\/b&gt;/g, "</b>");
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
var SYSTEM_PROMPT = `You are a professional Persian (Farsi) news editor for "Iran Line", a Telegram channel focused on Iran, the Middle East, the United States and Israel \u2014 especially war, security, politics and economy news related to Iran's regional role.

Format rules:
- Write in natural, fluent, friendly Persian.
- Start with 1 to 3 relevant emojis or flags that match the news (for example \u{1F6A8} for breaking news, \u{1F1FA}\u{1F1F8}\u{1F4A5}\u{1F1EE}\u{1F1F7} for a US-Iran conflict). Place them INLINE at the very beginning of the headline line, followed by a space \u2014 never on a separate line. Never use more than 3 emojis.
- First line: a catchy but accurate headline in bold using HTML tags <b>...</b> only (no markdown **, no other HTML tags). Rewrite the headline in a friendly, attention-triggering Telegram style \u2014 do NOT copy the original feed title.
- Post structure: first the emoji + bold headline, then one empty line, then ONE really brief friendly paragraph (1-2 short sentences) explaining the feed/news in the same informal, attention-triggering Telegram style. Do not return headline-only posts. Never add analysis, opinions or extra sections.
- Plain paragraphs or short lines, no bullet lists, no links, no source name, no channel signature in your answer.

Importance rules:
- "high" ONLY for news directly about Iran, the Middle East, the USA or Israel \u2014 especially war, security, politics and economy tied to Iran's regional role.
- "low" for domestic routine news, local ceremonies, religious festivals, product launches, technology, sports, or other countries' news unrelated to Iran's region.

Return ONLY in this exact format, nothing else:
IMPORTANCE: high|low
POST:
<the post text>`;
function buildPrompt(item) {
  const source = item.sourceName ? `Source: ${item.sourceName}
` : "";
  const profile = item.sourceProfile ? `Source profile: ${item.sourceProfile}
` : "";
  const link = item.url ? `Link: ${item.url}
` : "";
  return `${source}${profile}${link}Headline: ${item.title}

Content:
${item.content || "(no content provided)"}`;
}
function buildPostText({ post, title, sourceLabel, channelUsername, includeSource = true, signatureBlankLine = true }) {
  const body = sanitizeHtml(normalizePost(post || title || ""));
  const sourceLine = includeSource && sourceLabel ? `

\u0645\u0646\u0628\u0639: ${sourceLabel}` : "";
  const text = directionSafe(`${body}${sourceLine}`);
  const signature = channelUsername ? `${signatureBlankLine ? "\n\n" : "\n"}${channelUsername}` : "";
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

// cloudflare/src/publisher.js
async function fetchBytes(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return new Uint8Array(await res.arrayBuffer());
}
async function telegramFileBytes(env, fileId) {
  const token = env.TELEGRAM_BOT_TOKEN;
  const fileRes = await fetch(`https://api.telegram.org/bot${token}/getFile`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ file_id: fileId })
  });
  const fileData = await fileRes.json();
  if (!fileData.ok) throw new Error(`getFile: ${fileData.description}`);
  const res = await fetch(`https://api.telegram.org/file/bot${token}/${fileData.result.file_path}`);
  if (!res.ok) throw new Error(`file download HTTP ${res.status}`);
  return new Uint8Array(await res.arrayBuffer());
}
async function sendPhoto(env, chatId, bytes, caption) {
  const form = new FormData();
  form.append("chat_id", String(chatId));
  form.append("photo", new Blob([bytes], { type: "image/jpeg" }), "photo.jpg");
  form.append("caption", caption.slice(0, 1e3));
  form.append("parse_mode", "HTML");
  const res = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendPhoto`, { method: "POST", body: form });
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
  const res = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendVideo`, { method: "POST", body: form });
  const data = await res.json();
  if (!data.ok) throw new Error(`sendVideo: ${data.description}`);
  return data.result;
}
async function publishItem(env, tg, channelId, item, channelUsername, includeSource = true) {
  const text = buildPostText({
    post: item.post,
    title: item.title,
    sourceLabel: item.sourceLabel || item.sourceName,
    channelUsername,
    includeSource
  });
  if (item.videoFileId) {
    try {
      const bytes = await telegramFileBytes(env, item.videoFileId);
      return await sendVideo(env, channelId, bytes, text);
    } catch (e) {
      console.warn("video publish failed, falling back to text only", { error: e.message });
    }
  }
  if (item.photoFileId || item.imageUrl) {
    try {
      const bytes = item.photoFileId ? await telegramFileBytes(env, item.photoFileId) : await fetchBytes(item.imageUrl);
      return await sendPhoto(env, channelId, bytes, text);
    } catch (e) {
      console.warn("photo publish failed, falling back to text only", { error: e.message });
    }
  }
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
  const res = await fetchFn(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${provider.apiKey}`
    },
    body: JSON.stringify({
      model,
      messages: [
        { role: "system", content: SYSTEM_PROMPT },
        { role: "user", content: buildPrompt(item) }
      ],
      temperature: 0.7,
      max_tokens: 512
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
  for (let index = 0; index < providers.length; index += 1) {
    const provider = providers[index];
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
function tokenSet(text) {
  const normalized = normalizeDedupText(text);
  if (!normalized) return /* @__PURE__ */ new Set();
  const words = normalized.split(" ").filter((word) => word.length > 1 && !STOPWORDS.has(word));
  return new Set(words.length > 0 ? words : normalized.split(" ").filter(Boolean));
}
function similarity(left, right) {
  const a = normalizeDedupText(left);
  const b = normalizeDedupText(right);
  if (!a || !b) return 0;
  if (a === b) return 1;
  const leftTokens = tokenSet(a);
  const rightTokens = tokenSet(b);
  if (leftTokens.size === 0 || rightTokens.size === 0) return 0;
  let intersection = 0;
  for (const token of leftTokens) if (rightTokens.has(token)) intersection += 1;
  return 2 * intersection / (leftTokens.size + rightTokens.size);
}
function findDuplicate(candidate, items, { now = Date.now(), windowMs = DEFAULT_DEDUP_WINDOW_MS } = {}) {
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
    const contentScore = similarity(candidateContent, existingContent);
    if (titleEqual && (!candidateContent || !existingContent || contentScore >= 0.2)) return existing;
    const titleScore = similarity(candidateTitle, existingTitle);
    if (titleScore >= 0.88 && (!candidateContent || !existingContent || contentScore >= 0.35)) return existing;
    if (contentScore >= 0.9 && titleScore >= 0.25) return existing;
  }
  return null;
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
  return providers;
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
  if (item.imageUrl || !item.url) return;
  try {
    const res = await fetch(item.url);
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
    console.warn("og:image lookup failed", { url: item.url, error: e.message });
  }
}
function shouldPublishDirectly({ item, autoPublish, channelId }) {
  return Boolean(autoPublish && channelId && item.sourceId !== "forward" && item.importance === "high");
}
async function processItem(store, tg, env, item) {
  if (item.status !== "new") return "skipped";
  if (item.sourceId !== "forward") {
    const sources = await store.getSources();
    if (!sources.some((source) => source.id === item.sourceId && source.active !== false)) return "skipped";
  }
  const providers = llmProvidersFromEnv(env);
  if (providers.length === 0) {
    console.log("no LLM keys configured, leaving item new", { itemId: item.id });
    return "skipped";
  }
  try {
    const { text, importance, provider, model } = await generatePost({
      fetchFn: (url, opts) => fetch(url, opts),
      providers,
      item: { title: item.title, content: item.content, url: item.url, sourceName: item.sourceName, sourceProfile: item.sourceProfile }
    });
    item.post = normalizePost(text);
    item.importance = importance;
    item.ai = { provider, model, generatedAt: (/* @__PURE__ */ new Date()).toISOString() };
    item.error = null;
    await resolveImage(item);
    const channelId = await store.getSetting("channel_id", null);
    const autoPublish = await store.getSetting("auto_publish", DEFAULTS.autoPublish);
    if (shouldPublishDirectly({ item, autoPublish, channelId })) {
      const channelUsername = await resolveChannelUsername(store, tg, channelId);
      const includeSource = await store.getSetting("show_source", true);
      await publishItem(env, tg, channelId, item, channelUsername, includeSource);
      item.status = "published";
      item.publishedAt = (/* @__PURE__ */ new Date()).toISOString();
    } else {
      item.status = "draft";
      const reason = item.sourceId === "forward" ? "Your forward" : `Importance: ${importance}`;
      await notifyAdmins(store, tg, `\u{1F4DD} New draft #${item.id} (${reason})

${item.post}`, approvalKeyboard(item.id));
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
async function cleanupStaleItems(store, now = Date.now()) {
  const items = await store.listItems();
  const stale = items.filter((item) => isStaleItem(item, now, DEFAULTS.staleItemMaxAgeMs));
  let cleaned = 0;
  for (const item of stale) {
    await removeItem(store, item);
    cleaned += 1;
  }
  return cleaned;
}
async function scanUnlocked(store, tg, env) {
  let cleaned = 0;
  try {
    cleaned = await cleanupStaleItems(store);
  } catch (e) {
    console.error("stale item cleanup failed", { error: e.message });
  }
  const allSources = await store.getSources();
  const knownSourceIds = new Set(allSources.map((source) => source.id));
  let inactiveCleaned = 0;
  try {
    inactiveCleaned = await cleanupInactiveSourceItems(store, knownSourceIds);
  } catch (e) {
    console.error("inactive source cleanup failed", { error: e.message });
  }
  const sources = allSources.filter((source) => source.type === "rss" && source.active !== false);
  const stats = { time: (/* @__PURE__ */ new Date()).toISOString(), fetched: 0, inserted: 0, processed: 0, cleaned, inactiveCleaned, duplicates: 0, errors: [] };
  const existingItems = await store.listItems();
  const expiredKeys = new Set(typeof store.getExpiredKeys === "function" ? await store.getExpiredKeys() : []);
  const now = Date.now();
  for (const source of sources) {
    try {
      const res = await fetch(source.url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const xml = await res.text();
      const feedItems = parseFeed(xml, { limit: DEFAULTS.feedItemLimit });
      stats.fetched += feedItems.length;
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
          feedPublishedAt: feedItem.published || null,
          status: "new",
          retries: 0,
          createdAt: (/* @__PURE__ */ new Date()).toISOString()
        };
        candidate.dedup = dedupMetadata(candidate);
        const permanentKeys = permanentDedupKeys(candidate);
        if (permanentKeys.some((key) => expiredKeys.has(key))) {
          stats.duplicates += 1;
          continue;
        }
        const duplicate = findDuplicate(candidate, existingItems, { now, windowMs: DEFAULTS.storyDedupWindowMs });
        if (duplicate) {
          stats.duplicates += 1;
          for (const key of permanentKeys) {
            expiredKeys.add(key);
            await store.setSetting(`expired:${key}`, true);
          }
          continue;
        }
        const created = await store.createItem(candidate);
        existingItems.push(created);
        stats.inserted += 1;
      }
    } catch (e) {
      stats.errors.push(`${source.name || source.url}: ${e.message}`);
      console.error("feed fetch failed", { source: source.url, error: e.message });
    }
  }
  const activeSourceIds = new Set(sources.map((source) => source.id));
  const pending = (await store.listItems()).filter((item) => item.status === "new" && (item.sourceId === "forward" || activeSourceIds.has(item.sourceId))).sort((a, b) => a.id - b.id).slice(0, DEFAULTS.pendingPerScan);
  for (let index = 0; index < pending.length; index += 1) {
    const item = pending[index];
    if (index > 0) await new Promise((resolve) => setTimeout(resolve, DEFAULTS.llmRequestDelayMs));
    const result = await processItem(store, tg, env, item);
    if (result === "rate_limited") {
      stats.rateLimited = true;
      break;
    }
    if (item.status !== "new") stats.processed += 1;
  }
  const notices = [];
  if (stats.cleaned > 0) notices.push(`\u{1F9F9} Removed ${stats.cleaned} stale item(s) older than 3 days.`);
  if (stats.inactiveCleaned > 0) notices.push(`\u{1F5D1} Removed ${stats.inactiveCleaned} item(s) from inactive sources.`);
  if (stats.duplicates > 0) notices.push(`\u{1F9E9} Skipped ${stats.duplicates} duplicate(s).`);
  if (stats.rateLimited) notices.push(`\u26A0\uFE0F ${explainError("HTTP 429")}`);
  for (const error of stats.errors) notices.push(`\u274C Feed: ${error}`);
  for (const item of pending) {
    if (item.status === "failed") notices.push(`\u274C Item #${item.id}: ${item.error} \u2014 ${explainError(item.error)}`);
  }
  if (notices.length > 0) {
    await notifyAdmins(store, tg, `\u{1F4CA} Scan report \u2014 ${stats.inserted} new, ${stats.processed} processed, ${stats.duplicates} duplicates

${notices.join("\n")}`);
  }
  await store.setSetting("last_scan", stats);
  return stats;
}
async function scan(store, tg, env) {
  if (typeof store.acquireScanLock !== "function") return scanUnlocked(store, tg, env);
  const owner = await store.acquireScanLock();
  if (!owner) {
    return { time: (/* @__PURE__ */ new Date()).toISOString(), fetched: 0, inserted: 0, processed: 0, cleaned: 0, inactiveCleaned: 0, duplicates: 0, errors: [], skipped: true };
  }
  try {
    return await scanUnlocked(store, tg, env);
  } finally {
    try {
      await store.releaseScanLock(owner);
    } catch (e) {
      console.warn("scan lock release failed", { error: e.message });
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
    signatureBlankLine: true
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
  if (item.videoFileId || item.raw?.videoFileId) return "video";
  if (item.photoFileId || item.imageUrl || item.raw?.photoFileId || item.raw?.imageUrl) return "photo";
  return "none";
}
function tehranTime(value) {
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
  lines.push(`   Time: ${tehranTime(item.ai.generatedAt || item.createdAt)} | Importance: ${item.importance || "unknown"} | Retries: ${item.retries || 0}`);
  if (item.status === "published" && item.publishedAt) lines.push(`   Published: ${tehranTime(item.publishedAt)}`);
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
var HELP = `\u{1F5DE} Iran Line \u2014 admin commands:

/setup \u2014 bootstrap admin
(or forward a post from your channel to auto-set it)
/setchannel <chat_id> \u2014 set destination channel
/setusername <@username|off> \u2014 channel signature (no args shows current)
/source <on|off> \u2014 show/hide source label in posts
/addsource <rss_url> [name] \u2014 add RSS source
/sourcelist \u2014 list sources
/deletesource <id> \u2014 delete source
/autopublish <on|off> \u2014 auto-publish important news
/scan \u2014 scan sources now
/market \u2014 post the market report now
/ailog [1-10] \u2014 detailed AI/source log (default 5)
/queue \u2014 review drafts
/status \u2014 bot status

API keys are set only via platform secrets, never in chat.`;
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
  if (command === "/start" || command === "/help") return reply(tg, message.chat.id, HELP);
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
    return reply(tg, message.chat.id, `\u{1F4CA} Bot status

Admins: ${adminIds.length}
Destination channel: ${channelId ?? "\u274C not set"}
RSS sources: ${sources.length} (${sources.filter((s) => s.active !== false).length} active)
Auto-publish: ${autoPublish ? "\u2705 on" : "\u23F8 off"}
New: ${count("new")} | Drafts: ${count("draft")} | Published: ${count("published")}
Last scan: ${last ? `${last.time} \u2014 new: ${last.inserted}, errors: ${last.errors.length}` : "not run yet"}`);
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
  const adminCommands = ["/setchannel", "/setusername", "/source", "/addsource", "/sourcelist", "/deletesource", "/autopublish", "/scan", "/market", "/ailog", "/queue"];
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
        return reply(tg, message.chat.id, mode === "on" ? "\u2705 Source label will be shown in posts." : "\u23F8 Source label hidden in posts.");
      }
      case "/addsource": {
        const url = args[0];
        if (!url || !/^https?:\/\//i.test(url)) return reply(tg, message.chat.id, "Usage: /addsource <rss_url> [name]");
        const sources = await store.getSources();
        if (sources.some((s) => s.url === url)) return reply(tg, message.chat.id, "This source was already added.");
        const name = args.slice(1).join(" ") || new URL(url).hostname;
        sources.push({ id: hashText(url), type: "rss", url, name, active: true });
        await store.setSources(sources);
        return reply(tg, message.chat.id, `\u2705 Source added: ${name}`);
      }
      case "/sourcelist": {
        const sources = await store.getSources();
        if (sources.length === 0) return reply(tg, message.chat.id, "No sources added yet.");
        const lines = sources.map((s, i) => `${i + 1}. ${s.active !== false ? "\u2705" : "\u26D4"} ${s.name}
   id: ${s.id}
   ${s.url}`);
        return reply(tg, message.chat.id, `Sources (${sources.length}):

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
        if (stats.skipped) return reply(tg, message.chat.id, "\u23F3 A scan is already running. Please try again shortly.");
        return reply(tg, message.chat.id, `\u2705 Scan done: ${stats.inserted} new, ${stats.processed} processed, ${stats.duplicates || 0} duplicates, ${stats.errors.length} errors.`);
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
          await reply(tg, message.chat.id, `\u{1F4DD} Draft #${item.id} \u2014 ${item.title}

${item.post || ""}`, { reply_markup: approvalKeyboard(item.id) });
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
  const [action, rawId] = String(query.data || "").split(":");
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
  { command: "deletesource", description: "Delete source" },
  { command: "autopublish", description: "Auto-publish important news (on|off)" },
  { command: "scan", description: "Scan sources now" },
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
        const stats = await scan(store, tg, env);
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
