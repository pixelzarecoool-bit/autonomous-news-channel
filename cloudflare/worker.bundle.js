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
  feedItemLimit: 10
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
    return row ? rowToItem(row) : null;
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
  return { getSetting, setSetting, getSources, setSources, listItems, getItemByGuid, getItemById, createItem, updateItem };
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

// tgcloud/lib/text.js
var LRI = "\u2066";
var PDI = "\u2069";
var SKIP_RE = /(<[^>]+>|&[a-zA-Z][a-zA-Z0-9]*;)/g;
var LATIN_RE = /[A-Za-z0-9][A-Za-z0-9@._:+\-/%#]*/g;
var EMOJI_ONLY_RE = /^[\p{Extended_Pictographic}\p{Regional_Indicator}\uFE0F\u200D\s]+$/u;
function directionSafe(text) {
  if (typeof text !== "string" || text.length === 0) return text;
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
- First line: a catchy but accurate headline in bold using HTML tags <b>...</b> only (no markdown **, no other HTML tags).
- Then vary length deliberately per item, like top Telegram channels: for some items output ONLY the emoji + bold headline; for others the headline plus 1 short paragraph (1-2 sentences); for major news the headline plus up to 2 short paragraphs and one short analytical sentence about why it matters. Keep every post concise and friendly.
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
function buildPostText({ post, title, sourceLabel, channelUsername, includeSource = true }) {
  const body = sanitizeHtml(normalizePost(post || title || ""));
  const sourceLine = includeSource && sourceLabel ? `

\u0645\u0646\u0628\u0639: ${sourceLabel}` : "";
  const text = directionSafe(`${body}${sourceLine}`);
  const signature = channelUsername ? `
${channelUsername}` : "";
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
async function publishItem(env, tg, channelId, item, channelUsername, includeSource = true) {
  const text = buildPostText({
    post: item.post,
    title: item.title,
    sourceLabel: item.sourceLabel || item.sourceName,
    channelUsername,
    includeSource
  });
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
  if (!res.ok) throw new Error(`${def.name} model discovery HTTP ${res.status}`);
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
    throw new Error(`${def.name} HTTP ${res.status}`);
  }
  const data = await res.json();
  const parsed = parseAssistantContent(data?.choices?.[0]?.message?.content, def.name);
  return { ...parsed, provider: provider.id || provider.provider, model };
}
async function generatePost({ fetchFn, providers, item }) {
  if (!Array.isArray(providers) || providers.length === 0) {
    throw new Error("No LLM providers configured");
  }
  const errors = [];
  for (const provider of providers) {
    try {
      return await callProvider({ fetchFn, provider, item });
    } catch (e) {
      errors.push(`${provider.id || provider.provider}: ${e.message}`);
      console.warn("LLM provider failed", { provider: provider.id || provider.provider, error: e.message });
    }
  }
  throw new Error(`All LLM providers failed -> ${errors.join(" | ")}`);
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
  if (env.GROQ_API_KEY) providers.push({ id: "groq", provider: "groq", apiKey: env.GROQ_API_KEY, model: env.GROQ_MODEL || null });
  if (env.GEMINI_API_KEY) providers.push({ id: "gemini", provider: "gemini", apiKey: env.GEMINI_API_KEY, model: env.GEMINI_MODEL || null });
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
  if (item.status !== "new") return;
  const providers = llmProvidersFromEnv(env);
  if (providers.length === 0) {
    console.log("no LLM keys configured, leaving item new", { itemId: item.id });
    return;
  }
  try {
    const { text, importance } = await generatePost({
      fetchFn: (url, opts) => fetch(url, opts),
      providers,
      item: { title: item.title, content: item.content, url: item.url, sourceName: item.sourceName, sourceProfile: item.sourceProfile }
    });
    item.post = normalizePost(text);
    item.importance = importance;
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
      const reason = item.sourceId === "forward" ? "\u0641\u0648\u0631\u0648\u0627\u0631\u062F \u0634\u0645\u0627" : `\u0627\u0647\u0645\u06CC\u062A: ${importance === "high" ? "\u0632\u06CC\u0627\u062F" : "\u06A9\u0645"}`;
      await notifyAdmins(store, tg, `\u{1F4DD} \u067E\u06CC\u0634\u200C\u0646\u0648\u06CC\u0633 \u062C\u062F\u06CC\u062F #${item.id} (${reason})

${item.post}`, approvalKeyboard(item.id));
    }
  } catch (e) {
    item.retries = (item.retries || 0) + 1;
    item.error = String(e.message || e).slice(0, 500);
    if (item.retries >= DEFAULTS.maxRetries) item.status = "failed";
    console.error("process failed", { itemId: item.id, error: e.message });
  }
  await store.updateItem(item);
}
async function scan(store, tg, env) {
  const stats = { time: (/* @__PURE__ */ new Date()).toISOString(), fetched: 0, inserted: 0, processed: 0, errors: [] };
  const sources = (await store.getSources()).filter((s) => s.type === "rss" && s.active !== false);
  for (const source of sources) {
    try {
      const res = await fetch(source.url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const xml = await res.text();
      const feedItems = parseFeed(xml, { limit: DEFAULTS.feedItemLimit });
      stats.fetched += feedItems.length;
      for (const feedItem of feedItems) {
        const guid = itemGuid(feedItem, source.id);
        if (await store.getItemByGuid(guid)) continue;
        await store.createItem({
          guid,
          sourceId: source.id,
          sourceName: source.name,
          sourceLabel: source.label || source.name,
          sourceProfile: source.profile || null,
          title: (feedItem.title || "(untitled)").slice(0, 500),
          url: cleanUrl(feedItem.link),
          content: feedItem.content || "",
          imageUrl: feedItem.image || null,
          status: "new",
          retries: 0,
          createdAt: (/* @__PURE__ */ new Date()).toISOString()
        });
        stats.inserted += 1;
      }
    } catch (e) {
      stats.errors.push(`${source.name || source.url}: ${e.message}`);
      console.error("feed fetch failed", { source: source.url, error: e.message });
    }
  }
  const pending = (await store.listItems()).filter((i) => i.status === "new").sort((a, b) => a.id - b.id).slice(0, DEFAULTS.pendingPerScan);
  for (const item of pending) {
    await processItem(store, tg, env, item);
    if (item.status !== "new") stats.processed += 1;
  }
  await store.setSetting("last_scan", stats);
  return stats;
}

// cloudflare/src/handlers.js
var HELP = `\u{1F5DE} \u0627\u06CC\u0631\u0627\u0646 \u0644\u0627\u06CC\u0646 | Iran Line News

\u062F\u0633\u062A\u0648\u0631\u0647\u0627\u06CC \u0645\u062F\u06CC\u0631 / Admin commands:
/setup \u2014 \u0631\u0627\u0647\u200C\u0627\u0646\u062F\u0627\u0632\u06CC \u0627\u0648\u0644\u06CC\u0647
(\u06CC\u0627 \u06CC\u06A9 \u067E\u0633\u062A \u0627\u0632 \u06A9\u0627\u0646\u0627\u0644 \u062E\u0648\u062F\u062A\u0627\u0646 \u0631\u0627 \u0628\u0631\u0627\u06CC \u0631\u0628\u0627\u062A \u0641\u0648\u0631\u0648\u0627\u0631\u062F \u06A9\u0646\u06CC\u062F \u062A\u0627 \u06A9\u0627\u0646\u0627\u0644 \u062A\u0646\u0638\u06CC\u0645 \u0634\u0648\u062F)
/setchannel <chat_id> \u2014 \u062A\u0646\u0638\u06CC\u0645 \u06A9\u0627\u0646\u0627\u0644 \u0645\u0642\u0635\u062F
/addsource <rss_url> [\u0646\u0627\u0645] \u2014 \u0627\u0641\u0632\u0648\u062F\u0646 \u0645\u0646\u0628\u0639 RSS
/sourcelist \u2014 \u0644\u06CC\u0633\u062A \u0645\u0646\u0627\u0628\u0639
/deletesource <id> \u2014 \u062D\u0630\u0641 \u0645\u0646\u0628\u0639
/autopublish <on|off> \u2014 \u0627\u0646\u062A\u0634\u0627\u0631 \u062E\u0648\u062F\u06A9\u0627\u0631 \u0627\u062E\u0628\u0627\u0631 \u0645\u0647\u0645
/scan \u2014 \u0627\u062C\u0631\u0627\u06CC \u0641\u0648\u0631\u06CC \u0627\u0633\u06A9\u0646
/queue \u2014 \u0635\u0641 \u067E\u06CC\u0634\u200C\u0646\u0648\u06CC\u0633\u200C\u0647\u0627
/status \u2014 \u0648\u0636\u0639\u06CC\u062A \u0631\u0628\u0627\u062A

\u06A9\u0644\u06CC\u062F\u0647\u0627\u06CC API \u0641\u0642\u0637 \u0627\u0632 \u0637\u0631\u06CC\u0642 Cloudflare Secrets \u062A\u0646\u0638\u06CC\u0645 \u0645\u06CC\u200C\u0634\u0648\u0646\u062F.`;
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
      return reply(tg, message.chat.id, "\u{1F512} \u0627\u06CC\u0646 \u0631\u0628\u0627\u062A \u062E\u0635\u0648\u0635\u06CC \u0627\u0633\u062A / This bot is private.\n\u0641\u0642\u0637 \u0645\u062F\u06CC\u0631 \u06A9\u0627\u0646\u0627\u0644 \u0645\u06CC\u200C\u062A\u0648\u0627\u0646\u062F \u0627\u0632 \u0622\u0646 \u0627\u0633\u062A\u0641\u0627\u062F\u0647 \u06A9\u0646\u062F.");
    }
    return reply(tg, message.chat.id, "\u26D4 \u062F\u0633\u062A\u0631\u0633\u06CC \u0645\u062C\u0627\u0632 \u0646\u06CC\u0633\u062A. \u0627\u06CC\u0646 \u0631\u0628\u0627\u062A \u0641\u0642\u0637 \u0628\u0631\u0627\u06CC \u0645\u062F\u06CC\u0631 \u06A9\u0627\u0646\u0627\u0644 \u0627\u0633\u062A. / Access denied \u2014 admin only.");
  }
  if (command === "/start" || command === "/help") return reply(tg, message.chat.id, HELP);
  if (command === "/setup") {
    if (adminIds.length === 0) {
      await store.setSetting("admin_ids", [fromId]);
      await reply(tg, message.chat.id, `\u2705 \u0634\u0645\u0627 \u0628\u0647\u200C\u0639\u0646\u0648\u0627\u0646 \u0645\u062F\u06CC\u0631 \u062A\u0646\u0638\u06CC\u0645 \u0634\u062F\u06CC\u062F (id: ${fromId}).

\u062D\u0627\u0644\u0627 \u06CC\u06A9 \u067E\u0633\u062A \u0627\u0632 \u06A9\u0627\u0646\u0627\u0644 \u062E\u0648\u062F\u062A\u0627\u0646 \u0631\u0627 \u0641\u0648\u0631\u0648\u0627\u0631\u062F \u06A9\u0646\u06CC\u062F\u060C \u0633\u067E\u0633 /autopublish on`);
    } else if (admin) {
      const channelId = await store.getSetting("channel_id", null);
      await reply(tg, message.chat.id, `\u0645\u062F\u06CC\u0631 \u062A\u0623\u06CC\u06CC\u062F \u0634\u062F. \u06A9\u0627\u0646\u0627\u0644: ${channelId ?? "\u062A\u0646\u0638\u06CC\u0645 \u0646\u0634\u062F\u0647"} | \u0645\u0646\u0627\u0628\u0639: ${(await store.getSources()).length}`);
    } else {
      await reply(tg, message.chat.id, "\u26D4 \u0631\u0628\u0627\u062A \u0642\u0628\u0644\u0627\u064B \u0631\u0627\u0647\u200C\u0627\u0646\u062F\u0627\u0632\u06CC \u0634\u062F\u0647 \u0627\u0633\u062A.");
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
    return reply(tg, message.chat.id, `\u{1F4CA} \u0648\u0636\u0639\u06CC\u062A \u0631\u0628\u0627\u062A

\u0645\u062F\u06CC\u0631\u0627\u0646: ${adminIds.length}
\u06A9\u0627\u0646\u0627\u0644 \u0645\u0642\u0635\u062F: ${channelId ?? "\u274C \u062A\u0646\u0638\u06CC\u0645 \u0646\u0634\u062F\u0647"}
\u0645\u0646\u0627\u0628\u0639 RSS: ${sources.length} (${sources.filter((s) => s.active !== false).length} \u0641\u0639\u0627\u0644)
\u0627\u0646\u062A\u0634\u0627\u0631 \u062E\u0648\u062F\u06A9\u0627\u0631: ${autoPublish ? "\u2705 \u0641\u0639\u0627\u0644" : "\u23F8 \u063A\u06CC\u0631\u0641\u0639\u0627\u0644"}
\u062C\u062F\u06CC\u062F: ${count("new")} | \u067E\u06CC\u0634\u200C\u0646\u0648\u06CC\u0633: ${count("draft")} | \u0645\u0646\u062A\u0634\u0631\u0634\u062F\u0647: ${count("published")}
\u0622\u062E\u0631\u06CC\u0646 \u0627\u0633\u06A9\u0646: ${last ? `${last.time} \u2014 \u062C\u062F\u06CC\u062F: ${last.inserted}, \u062E\u0637\u0627\u0647\u0627: ${last.errors.length}` : "\u0647\u0646\u0648\u0632 \u0627\u062C\u0631\u0627 \u0646\u0634\u062F\u0647"}`);
  }
  const origin = message.forward_origin;
  if (origin?.type === "channel" && origin.chat?.id && admin) {
    const channelId = await store.getSetting("channel_id", null);
    if (channelId === null) {
      await setChannel(store, tg, origin.chat.id);
      await reply(tg, message.chat.id, `\u2705 \u06A9\u0627\u0646\u0627\u0644 \u0645\u0642\u0635\u062F \u062A\u0646\u0638\u06CC\u0645 \u0634\u062F: ${origin.chat.id}`);
    } else if (channelId === origin.chat.id) {
      await reply(tg, message.chat.id, `\u0627\u06CC\u0646 \u06A9\u0627\u0646\u0627\u0644 \u0647\u0645\u06CC\u0646 \u062D\u0627\u0644\u0627 \u062A\u0646\u0638\u06CC\u0645 \u0634\u062F\u0647 \u0627\u0633\u062A: ${channelId}`);
    } else {
      await reply(tg, message.chat.id, `\u06A9\u0627\u0646\u0627\u0644 \u0641\u0639\u0644\u06CC: ${channelId}
\u0628\u0631\u0627\u06CC \u062A\u063A\u06CC\u06CC\u0631: /setchannel ${origin.chat.id}`);
    }
    return;
  }
  if (origin) {
    const text2 = message.text || message.caption || "";
    const hasPhoto = Array.isArray(message.photo) && message.photo.length > 0;
    if (!text2.trim()) {
      return reply(tg, message.chat.id, hasPhoto ? "\u0644\u0637\u0641\u0627\u064B \u0628\u0631\u0627\u06CC \u0639\u06A9\u0633\u060C \u06A9\u067E\u0634\u0646 \u06CC\u0627 \u0645\u062A\u0646 \u062E\u0628\u0631 \u0631\u0627 \u0647\u0645 \u0641\u0648\u0631\u0648\u0627\u0631\u062F \u06A9\u0646\u06CC\u062F." : "\u0644\u0637\u0641\u0627\u064B \u067E\u0633\u062A\u200C\u0647\u0627\u06CC \u0645\u062A\u0646\u06CC \u0631\u0627 \u0641\u0648\u0631\u0648\u0627\u0631\u062F \u06A9\u0646\u06CC\u062F.");
    }
    const originKey = `${origin.type}:${origin.chat?.id ?? origin.from?.id ?? "unknown"}:${origin.message_id ?? message.message_id}`;
    const guid = `fwd:${hashText(originKey)}`;
    if (await store.getItemByGuid(guid)) return reply(tg, message.chat.id, "\u{1F501} \u0627\u06CC\u0646 \u067E\u0633\u062A \u0642\u0628\u0644\u0627\u064B \u062B\u0628\u062A \u0634\u062F\u0647 \u0628\u0648\u062F.");
    const item = await store.createItem({
      guid,
      sourceId: "forward",
      sourceName: origin.chat?.title || origin.sender_chat?.title || "Forwarded message",
      title: text2.split("\n")[0].slice(0, 120),
      url: null,
      content: text2.slice(0, 3e3),
      imageUrl: null,
      photoFileId: hasPhoto ? message.photo[message.photo.length - 1].file_id : null,
      status: "new",
      retries: 0,
      createdAt: (/* @__PURE__ */ new Date()).toISOString()
    });
    await processItem(store, tg, env, item);
    return reply(tg, message.chat.id, "\u{1F4E5} \u062F\u0631\u06CC\u0627\u0641\u062A \u0634\u062F \u0648 \u067E\u0631\u062F\u0627\u0632\u0634 \u0634\u062F. \u0646\u062A\u06CC\u062C\u0647 \u062F\u0631 /queue \u06CC\u0627 \u06A9\u0627\u0646\u0627\u0644 \u0645\u06CC\u200C\u0622\u06CC\u062F.");
  }
  const adminCommands = ["/setchannel", "/setusername", "/source", "/addsource", "/sourcelist", "/deletesource", "/autopublish", "/scan", "/queue"];
  if (adminCommands.includes(command)) {
    if (!admin) return reply(tg, message.chat.id, "\u26D4 \u0627\u06CC\u0646 \u062F\u0633\u062A\u0648\u0631 \u0641\u0642\u0637 \u0628\u0631\u0627\u06CC \u0645\u062F\u06CC\u0631 \u0631\u0628\u0627\u062A \u0627\u0633\u062A.");
    switch (command) {
      case "/setchannel": {
        const id = Number(args[0]);
        if (!Number.isInteger(id)) return reply(tg, message.chat.id, "\u06A9\u0627\u0631\u0628\u0631\u062F: /setchannel <chat_id>");
        await setChannel(store, tg, id);
        return reply(tg, message.chat.id, `\u2705 \u06A9\u0627\u0646\u0627\u0644 \u0645\u0642\u0635\u062F \u062A\u0646\u0638\u06CC\u0645 \u0634\u062F: ${id}`);
      }
      case "/setusername": {
        const current = await store.getSetting("channel_username", null);
        if (!args[0]) {
          return reply(tg, message.chat.id, `\u0627\u0645\u0636\u0627\u06CC \u0641\u0639\u0644\u06CC: ${current ?? "\u062A\u0646\u0638\u06CC\u0645 \u0646\u0634\u062F\u0647"}
\u06A9\u0627\u0631\u0628\u0631\u062F: /setusername @username \u06CC\u0627 /setusername off`);
        }
        if (args[0].toLowerCase() === "off") {
          await store.setSetting("channel_username", null);
          return reply(tg, message.chat.id, "\u2705 \u0627\u0645\u0636\u0627\u06CC \u06A9\u0627\u0646\u0627\u0644 \u067E\u0627\u06A9 \u0634\u062F.");
        }
        const username = args[0].startsWith("@") ? args[0] : `@${args[0]}`;
        await store.setSetting("channel_username", username);
        return reply(tg, message.chat.id, `\u2705 \u0627\u0645\u0636\u0627\u06CC \u06A9\u0627\u0646\u0627\u0644 \u062A\u0646\u0638\u06CC\u0645 \u0634\u062F: ${username}`);
      }
      case "/source": {
        const current = await store.getSetting("show_source", true);
        const mode = (args[0] || "").toLowerCase();
        if (!["on", "off"].includes(mode)) {
          return reply(tg, message.chat.id, `\u0648\u0636\u0639\u06CC\u062A \u0646\u0645\u0627\u06CC\u0634 \u0645\u0646\u0628\u0639: ${current ? "\u0631\u0648\u0634\u0646" : "\u062E\u0627\u0645\u0648\u0634"}
\u06A9\u0627\u0631\u0628\u0631\u062F: /source <on|off>`);
        }
        await store.setSetting("show_source", mode === "on");
        return reply(tg, message.chat.id, mode === "on" ? "\u2705 \u0646\u0627\u0645 \u0645\u0646\u0628\u0639 \u062F\u0631 \u067E\u0633\u062A\u200C\u0647\u0627 \u0646\u0645\u0627\u06CC\u0634 \u062F\u0627\u062F\u0647 \u0645\u06CC\u200C\u0634\u0648\u062F." : "\u23F8 \u0646\u0627\u0645 \u0645\u0646\u0628\u0639 \u062F\u0631 \u067E\u0633\u062A\u200C\u0647\u0627 \u0645\u062E\u0641\u06CC \u0634\u062F.");
      }
      case "/addsource": {
        const url = args[0];
        if (!url || !/^https?:\/\//i.test(url)) return reply(tg, message.chat.id, "\u06A9\u0627\u0631\u0628\u0631\u062F: /addsource <rss_url> [\u0646\u0627\u0645]");
        const sources = await store.getSources();
        if (sources.some((s) => s.url === url)) return reply(tg, message.chat.id, "\u0627\u06CC\u0646 \u0645\u0646\u0628\u0639 \u0642\u0628\u0644\u0627\u064B \u0627\u0636\u0627\u0641\u0647 \u0634\u062F\u0647 \u0627\u0633\u062A.");
        const name = args.slice(1).join(" ") || new URL(url).hostname;
        sources.push({ id: hashText(url), type: "rss", url, name, active: true });
        await store.setSources(sources);
        return reply(tg, message.chat.id, `\u2705 \u0645\u0646\u0628\u0639 \u0627\u0636\u0627\u0641\u0647 \u0634\u062F: ${name}`);
      }
      case "/sourcelist": {
        const sources = await store.getSources();
        if (sources.length === 0) return reply(tg, message.chat.id, "\u0647\u0646\u0648\u0632 \u0645\u0646\u0628\u0639\u06CC \u0627\u0636\u0627\u0641\u0647 \u0646\u0634\u062F\u0647.");
        const lines = sources.map((s, i) => `${i + 1}. ${s.active !== false ? "\u2705" : "\u26D4"} ${s.name}
   id: ${s.id}
   ${s.url}`);
        return reply(tg, message.chat.id, `\u0645\u0646\u0627\u0628\u0639 (${sources.length}):

${lines.join("\n\n")}`);
      }
      case "/deletesource": {
        const sources = await store.getSources();
        const next = sources.filter((s) => s.id !== args[0]);
        if (next.length === sources.length) return reply(tg, message.chat.id, "\u0645\u0646\u0628\u0639\u06CC \u0628\u0627 \u0627\u06CC\u0646 id \u067E\u06CC\u062F\u0627 \u0646\u0634\u062F. /sourcelist \u0631\u0627 \u0628\u0628\u06CC\u0646\u06CC\u062F.");
        await store.setSources(next);
        return reply(tg, message.chat.id, "\u2705 \u0645\u0646\u0628\u0639 \u062D\u0630\u0641 \u0634\u062F.");
      }
      case "/autopublish": {
        const mode = (args[0] || "").toLowerCase();
        if (!["on", "off"].includes(mode)) return reply(tg, message.chat.id, "\u06A9\u0627\u0631\u0628\u0631\u062F: /autopublish <on|off>");
        await store.setSetting("auto_publish", mode === "on");
        return reply(tg, message.chat.id, mode === "on" ? "\u2705 \u0627\u0646\u062A\u0634\u0627\u0631 \u062E\u0648\u062F\u06A9\u0627\u0631 \u0641\u0639\u0627\u0644 \u0634\u062F. \u0627\u062E\u0628\u0627\u0631 \u0645\u0647\u0645 \u0645\u0633\u062A\u0642\u06CC\u0645 \u0645\u0646\u062A\u0634\u0631 \u0645\u06CC\u200C\u0634\u0648\u0646\u062F\u061B \u0628\u0642\u06CC\u0647 \u0628\u0631\u0627\u06CC \u062A\u0623\u06CC\u06CC\u062F \u0634\u0645\u0627 \u0645\u06CC\u200C\u0622\u06CC\u0646\u062F." : "\u23F8 \u0627\u0646\u062A\u0634\u0627\u0631 \u062E\u0648\u062F\u06A9\u0627\u0631 \u063A\u06CC\u0631\u0641\u0639\u0627\u0644 \u0634\u062F. \u0647\u0645\u0647 \u067E\u06CC\u0634\u200C\u0646\u0648\u06CC\u0633\u200C\u0647\u0627 \u0628\u0631\u0627\u06CC \u062A\u0623\u06CC\u06CC\u062F \u0634\u0645\u0627 \u0645\u06CC\u200C\u0622\u06CC\u0646\u062F.");
      }
      case "/scan": {
        const stats = await scan(store, tg, env);
        return reply(tg, message.chat.id, `\u2705 \u0627\u0633\u06A9\u0646 \u0627\u0646\u062C\u0627\u0645 \u0634\u062F: ${stats.inserted} \u062E\u0628\u0631 \u062C\u062F\u06CC\u062F\u060C ${stats.processed} \u067E\u0631\u062F\u0627\u0632\u0634\u200C\u0634\u062F\u0647\u060C ${stats.errors.length} \u062E\u0637\u0627.`);
      }
      case "/queue": {
        const drafts = (await store.listItems()).filter((i) => i.status === "draft").sort((a, b) => b.id - a.id).slice(0, 5);
        if (drafts.length === 0) return reply(tg, message.chat.id, "\u{1F4ED} \u0635\u0641 \u067E\u06CC\u0634\u200C\u0646\u0648\u06CC\u0633 \u062E\u0627\u0644\u06CC \u0627\u0633\u062A.");
        for (const item of drafts) {
          await reply(tg, message.chat.id, `\u{1F4DD} \u067E\u06CC\u0634\u200C\u0646\u0648\u06CC\u0633 #${item.id} \u2014 ${item.title}

${item.post || ""}`, { reply_markup: approvalKeyboard(item.id) });
        }
        return;
      }
    }
  }
  return reply(tg, message.chat.id, `\u062F\u0633\u062A\u0648\u0631 \u0634\u0646\u0627\u062E\u062A\u0647 \u0646\u0634\u062F.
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
    return answer(`\u274C \u067E\u06CC\u0634\u200C\u0646\u0648\u06CC\u0633 #${itemId} \u0631\u062F \u0634\u062F`);
  }
  if (item.status === "published") return answer("\u2705 \u0627\u06CC\u0646 \u062E\u0628\u0631 \u0642\u0628\u0644\u0627\u064B \u0645\u0646\u062A\u0634\u0631 \u0634\u062F\u0647 \u0627\u0633\u062A.");
  const channelId = await store.getSetting("channel_id", null);
  if (channelId === null) return answer("\u274C \u0627\u0628\u062A\u062F\u0627 \u06A9\u0627\u0646\u0627\u0644 \u0631\u0627 \u062A\u0646\u0638\u06CC\u0645 \u06A9\u0646\u06CC\u062F");
  const channelUsername = await resolveChannelUsername(store, tg, channelId);
  const includeSource = await store.getSetting("show_source", true);
  try {
    await publishItem(env, tg, channelId, item, channelUsername, includeSource);
    item.status = "published";
    item.publishedAt = (/* @__PURE__ */ new Date()).toISOString();
    await store.updateItem(item);
    await answer(`\u2705 \u067E\u06CC\u0634\u200C\u0646\u0648\u06CC\u0633 #${itemId} \u062F\u0631 \u06A9\u0627\u0646\u0627\u0644 \u0645\u0646\u062A\u0634\u0631 \u0634\u062F`);
  } catch (e) {
    await answer(`\u274C \u0627\u0646\u062A\u0634\u0627\u0631 \u0646\u0627\u0645\u0648\u0641\u0642: ${String(e.message || e).slice(0, 180)}`);
  }
}

// cloudflare/src/worker.js
var COMMANDS = [
  { command: "start", description: "\u0634\u0631\u0648\u0639 / Start" },
  { command: "help", description: "\u0631\u0627\u0647\u0646\u0645\u0627 / Help" },
  { command: "setup", description: "\u0631\u0627\u0647\u200C\u0627\u0646\u062F\u0627\u0632\u06CC \u0627\u0648\u0644\u06CC\u0647 / Bootstrap admin" },
  { command: "setchannel", description: "\u062A\u0646\u0638\u06CC\u0645 \u06A9\u0627\u0646\u0627\u0644 / Set channel" },
  { command: "setusername", description: "\u0627\u0645\u0636\u0627\u06CC \u06A9\u0627\u0646\u0627\u0644 / Channel signature" },
  { command: "source", description: "\u0646\u0645\u0627\u06CC\u0634 \u0646\u0627\u0645 \u0645\u0646\u0628\u0639 / Source label on|off" },
  { command: "addsource", description: "\u0627\u0641\u0632\u0648\u062F\u0646 \u0645\u0646\u0628\u0639 RSS / Add RSS source" },
  { command: "sourcelist", description: "\u0644\u06CC\u0633\u062A \u0645\u0646\u0627\u0628\u0639 / List sources" },
  { command: "deletesource", description: "\u062D\u0630\u0641 \u0645\u0646\u0628\u0639 / Delete source" },
  { command: "autopublish", description: "\u0627\u0646\u062A\u0634\u0627\u0631 \u062E\u0648\u062F\u06A9\u0627\u0631 / Auto-publish" },
  { command: "scan", description: "\u0627\u0633\u06A9\u0646 \u0641\u0648\u0631\u06CC / Scan now" },
  { command: "queue", description: "\u0628\u0631\u0631\u0633\u06CC \u067E\u06CC\u0634\u200C\u0646\u0648\u06CC\u0633\u200C\u0647\u0627 / Review queue" },
  { command: "status", description: "\u0648\u0636\u0639\u06CC\u062A \u0631\u0628\u0627\u062A / Bot status" }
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
    const stats = await scan(store, tg, env);
    console.log(JSON.stringify(stats));
  }
};
export {
  worker_default as default
};
