import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseFeed, itemGuid, hashText, cleanUrl } from '../tgcloud/lib/rss.js';
import { classifyForward } from '../tgcloud/lib/forward.js';
import { explainError } from '../tgcloud/lib/errors.js';
import { buildPostText, approvalKeyboard } from '../tgcloud/lib/format.js';
import { directionSafe, sanitizeHtml, normalizePost } from '../tgcloud/lib/text.js';
import { generatePost } from '../tgcloud/lib/llm.js';
import { DEFAULT_SOURCES, DEFAULTS, mergeSources } from '../tgcloud/lib/config.js';
import { isStaleItem } from '../tgcloud/lib/items.js';
import { buildAiLog } from '../tgcloud/lib/aiLog.js';
import { dedupMetadata, findDuplicate, permanentDedupKeys } from '../tgcloud/lib/dedup.js';

const STATE_PATH = process.env.STATE_PATH || 'state/state.json';
const DRY_RUN = process.env.DRY_RUN === '1';
const TOKEN = process.env.TELEGRAM_BOT_TOKEN || '';

const HELP = `🗞 Iran Line — admin commands:

/setup — bootstrap admin
(or forward a post from your channel to auto-set it)
/setchannel <chat_id> — set destination channel
/setusername <@username|off> — channel signature (no args shows current)
/source <on|off> — show/hide source label in posts
/addsource <rss_url> [name] — add RSS source
/sourcelist — list sources
/deletesource <id> — delete source
/autopublish <on|off> — auto-publish important news
/scan — scan sources now
/ailog [1-10] — detailed AI/source log (default 5)
/queue — review drafts
/status — bot status

API keys are set only via GitHub Actions secrets, never in chat.`;

function defaultState() {
  return {
    adminIds: [],
    channelId: null,
    channelUsername: null,
    autoPublish: false,
    showSource: true,
    sources: DEFAULT_SOURCES.map((s) => ({ ...s })),
    updateOffset: 0,
    nextItemId: 1,
    items: {},
    expiredGuids: {},
    lastScan: null,
    scanLock: null,
  };
}

export function loadState(statePath = STATE_PATH) {
  const base = defaultState();
  if (!fs.existsSync(statePath)) return base;
  const saved = JSON.parse(fs.readFileSync(statePath, 'utf8'));
  return { ...base, ...saved, sources: mergeSources(saved.sources ?? null) };
}

export function saveState(state, statePath = STATE_PATH) {
  fs.mkdirSync(path.dirname(statePath), { recursive: true });
  fs.writeFileSync(statePath, JSON.stringify(state, null, 2));
}

async function tg(method, params = {}) {
  if (DRY_RUN) return { dryRun: true };
  if (!TOKEN) throw new Error('TELEGRAM_BOT_TOKEN is not set');
  if ((method === 'sendMessage' || method === 'sendPhoto') && !params.parse_mode) {
    params = { ...params, parse_mode: 'HTML' };
  }
  const res = await fetch(`https://api.telegram.org/bot${TOKEN}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  const data = await res.json();
  if (!data.ok) throw new Error(`${method}: ${data.description}`);
  return data.result;
}

function llmProvidersFromEnv() {
  const providers = [];
  const groqKeys = [process.env.GROQ_API_KEY, ...(process.env.GROQ_API_KEYS || '').split(',')].filter((k) => k && k.trim());
  groqKeys.forEach((key, i) => providers.push({ id: i === 0 ? 'groq' : `groq-${i + 1}`, provider: 'groq', apiKey: key.trim(), model: process.env.GROQ_MODEL || null }));
  const geminiKeys = [process.env.GEMINI_API_KEY, ...(process.env.GEMINI_API_KEYS || '').split(',')].filter((k) => k && k.trim());
  geminiKeys.forEach((key, i) => providers.push({ id: i === 0 ? 'gemini' : `gemini-${i + 1}`, provider: 'gemini', apiKey: key.trim(), model: process.env.GEMINI_MODEL || null }));
  const openRouterKeys = [process.env.OPENROUTER_API_KEY, ...(process.env.OPENROUTER_API_KEYS || '').split(',')].filter((k) => k && k.trim());
  openRouterKeys.forEach((key, i) => providers.push({ id: i === 0 ? 'openrouter' : `openrouter-${i + 1}`, provider: 'openrouter', apiKey: key.trim(), model: process.env.OPENROUTER_MODEL || null }));
  return providers;
}

async function notifyAdmins(state, text, replyMarkup) {
  for (const id of state.adminIds) {
    try {
      await tg('sendMessage', { chat_id: id, text: directionSafe(sanitizeHtml(text)), reply_markup: replyMarkup });
    } catch (e) {
      console.warn('notifyAdmins failed', { chatId: id, error: e.message });
    }
  }
}

function acquireScanLock(state) {
  const now = Date.now();
  if (state.scanLock && state.scanLock.expiresAt > now) return null;
  const owner = `${process.pid}:${now}:${Math.random().toString(36).slice(2)}`;
  state.scanLock = { owner, expiresAt: now + 10 * 60 * 1000 };
  return owner;
}

function releaseScanLock(state, owner) {
  if (state.scanLock?.owner === owner) state.scanLock = null;
}

function markItemExpired(state, item) {
  if (!state.expiredGuids) state.expiredGuids = {};
  for (const key of permanentDedupKeys(item)) state.expiredGuids[key] = true;
}

function removeItem(state, guid) {
  const item = state.items[guid];
  if (!item) return;
  markItemExpired(state, item);
  delete state.items[guid];
}

function purgeSourceItems(state, sourceId) {
  let removed = 0;
  for (const [guid, item] of Object.entries(state.items)) {
    if (item.sourceId !== sourceId || item.status === 'published') continue;
    removeItem(state, guid);
    removed += 1;
  }
  return removed;
}

function cleanupInactiveSourceItems(state, knownSourceIds) {
  let removed = 0;
  for (const [guid, item] of Object.entries(state.items)) {
    if (item.sourceId === 'forward' || knownSourceIds.has(item.sourceId) || item.status === 'published') continue;
    removeItem(state, guid);
    removed += 1;
  }
  return removed;
}

async function fetchBytes(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return new Uint8Array(await res.arrayBuffer());
}

async function telegramFileBytes(fileId) {
  const file = await tg('getFile', { file_id: fileId });
  const res = await fetch(`https://api.telegram.org/file/bot${TOKEN}/${file.file_path}`);
  if (!res.ok) throw new Error(`file download HTTP ${res.status}`);
  return new Uint8Array(await res.arrayBuffer());
}

async function sendPhoto(chatId, bytes, caption) {
  const form = new FormData();
  form.append('chat_id', String(chatId));
  form.append('photo', new Blob([bytes], { type: 'image/jpeg' }), 'photo.jpg');
  form.append('caption', caption.slice(0, 1000));
  form.append('parse_mode', 'HTML');
  const res = await fetch(`https://api.telegram.org/bot${TOKEN}/sendPhoto`, { method: 'POST', body: form });
  const data = await res.json();
  if (!data.ok) throw new Error(`sendPhoto: ${data.description}`);
  return data.result;
}

async function sendVideo(chatId, bytes, caption) {
  const form = new FormData();
  form.append('chat_id', String(chatId));
  form.append('video', new Blob([bytes], { type: 'video/mp4' }), 'video.mp4');
  form.append('caption', caption.slice(0, 1000));
  form.append('parse_mode', 'HTML');
  const res = await fetch(`https://api.telegram.org/bot${TOKEN}/sendVideo`, { method: 'POST', body: form });
  const data = await res.json();
  if (!data.ok) throw new Error(`sendVideo: ${data.description}`);
  return data.result;
}

async function publishItem(state, item) {
  if (!state.channelUsername && state.channelId) {
    try {
      const chat = await tg('getChat', { chat_id: state.channelId });
      state.channelUsername = chat.username ? `@${chat.username}` : null;
    } catch (e) {
      console.warn('getChat failed', { error: e.message });
    }
  }
  const text = buildPostText({ post: item.post, title: item.title, sourceLabel: item.sourceLabel || item.sourceName, channelUsername: state.channelUsername, includeSource: state.showSource !== false });
  if (item.videoFileId) {
    try {
      const bytes = await telegramFileBytes(item.videoFileId);
      return await sendVideo(state.channelId, bytes, text);
    } catch (e) {
      console.warn('video publish failed, falling back to text only', { error: e.message });
    }
  }
  if (item.photoFileId || item.imageUrl) {
    try {
      const bytes = item.photoFileId ? await telegramFileBytes(item.photoFileId) : await fetchBytes(item.imageUrl);
      return await sendPhoto(state.channelId, bytes, text);
    } catch (e) {
      console.warn('photo publish failed, falling back to text only', { error: e.message });
    }
  }
  return tg('sendMessage', { chat_id: state.channelId, text });
}

export function shouldPublishDirectly({ item, autoPublish, channelId }) {
  return Boolean(autoPublish && channelId && item.sourceId !== 'forward' && item.importance === 'high');
}

async function processItem(state, item) {
  if (item.status !== 'new') return 'skipped';
  if (item.sourceId !== 'forward' && !state.sources.some((source) => source.id === item.sourceId && source.active !== false)) return 'skipped';
  const providers = llmProvidersFromEnv();
  if (providers.length === 0) {
    console.log('no LLM keys configured, leaving item new', { itemId: item.id });
    return 'skipped';
  }
  try {
    const { text, importance, provider, model } = await generatePost({
      fetchFn: (url, opts) => fetch(url, opts),
      providers,
      item: { title: item.title, content: item.content, url: item.url, sourceName: item.sourceName },
    });
    item.post = normalizePost(text);
    item.importance = importance;
    item.ai = { provider, model, generatedAt: new Date().toISOString() };
    item.error = null;
    if (shouldPublishDirectly({ item, autoPublish: state.autoPublish, channelId: state.channelId })) {
      item.status = 'published';
      item.publishedAt = new Date().toISOString();
      await publishItem(state, item);
    } else {
      item.status = 'draft';
      const reason = item.sourceId === 'forward' ? 'Your forward' : `Importance: ${importance}`;
      await notifyAdmins(state, `📝 New draft #${item.id} (${reason})\n\n${item.post}`, approvalKeyboard(item.id));
    }
  } catch (e) {
    if (e.rateLimited || String(e.message).includes('HTTP 429')) {
      item.error = 'LLM rate limited; will retry on a later run';
      console.warn('process rate limited', { itemId: item.id });
      return 'rate_limited';
    }
    item.retries += 1;
    item.error = String(e.message || e).slice(0, 500);
    if (item.retries >= DEFAULTS.maxRetries) item.status = 'failed';
    console.error('process failed', { itemId: item.id, error: e.message });
  }
  return 'done';
}

async function scanUnlocked(state) {
  const now = Date.now();
  if (!state.expiredGuids) state.expiredGuids = {};
  let cleaned = 0;
  for (const [guid, item] of Object.entries(state.items)) {
    if (!isStaleItem(item, now, DEFAULTS.staleItemMaxAgeMs)) continue;
    removeItem(state, guid);
    cleaned += 1;
  }
  const knownSourceIds = new Set(state.sources.map((source) => source.id));
  const inactiveCleaned = cleanupInactiveSourceItems(state, knownSourceIds);
  const stats = { time: new Date().toISOString(), fetched: 0, inserted: 0, processed: 0, cleaned, inactiveCleaned, duplicates: 0, errors: [] };
  const active = state.sources.filter((s) => s.type === 'rss' && s.active !== false);
  const existingItems = Object.values(state.items);
  for (const source of active) {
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
          title: (feedItem.title || '(untitled)').slice(0, 500),
          url: cleanUrl(feedItem.link),
          content: feedItem.content || '',
          imageUrl: feedItem.image || null,
          feedPublishedAt: feedItem.published || null,
          status: 'new',
          retries: 0,
          createdAt: new Date().toISOString(),
        };
        candidate.dedup = dedupMetadata(candidate);
        const permanentKeys = permanentDedupKeys(candidate);
        if (permanentKeys.some((key) => state.expiredGuids?.[key])) {
          stats.duplicates += 1;
          continue;
        }
        const duplicate = findDuplicate(candidate, existingItems, { now, windowMs: DEFAULTS.storyDedupWindowMs });
        if (duplicate) {
          stats.duplicates += 1;
          for (const key of permanentKeys) state.expiredGuids[key] = true;
          continue;
        }
        const id = state.nextItemId++;
        candidate.id = id;
        state.items[candidate.guid] = candidate;
        existingItems.push(candidate);
        stats.inserted += 1;
      }
    } catch (e) {
      stats.errors.push(`${source.name || source.url}: ${e.message}`);
      console.error('feed fetch failed', { source: source.url, error: e.message });
    }
  }
  const activeSourceIds = new Set(active.map((source) => source.id));
  const pending = Object.values(state.items)
    .filter((item) => item.status === 'new' && (item.sourceId === 'forward' || activeSourceIds.has(item.sourceId)))
    .sort((a, b) => a.id - b.id)
    .slice(0, DEFAULTS.pendingPerScan);
  for (let index = 0; index < pending.length; index += 1) {
    const item = pending[index];
    if (index > 0) await new Promise((resolve) => setTimeout(resolve, DEFAULTS.llmRequestDelayMs));
    const result = await processItem(state, item);
    if (result === 'rate_limited') {
      stats.rateLimited = true;
      break;
    }
    if (item.status !== 'new') stats.processed += 1;
  }
  const notices = [];
  if (stats.cleaned > 0) notices.push(`🧹 Removed ${stats.cleaned} stale item(s) older than 3 days.`);
  if (stats.inactiveCleaned > 0) notices.push(`🗑 Removed ${stats.inactiveCleaned} item(s) from inactive sources.`);
  if (stats.duplicates > 0) notices.push(`🧩 Skipped ${stats.duplicates} duplicate(s).`);
  if (stats.rateLimited) notices.push(`⚠️ ${explainError('HTTP 429')}`);
  for (const error of stats.errors) notices.push(`❌ Feed: ${error}`);
  for (const item of pending) {
    if (item.status === 'failed') notices.push(`❌ Item #${item.id}: ${item.error} — ${explainError(item.error)}`);
  }
  if (notices.length > 0) {
    await notifyAdmins(state, `📊 Scan report — ${stats.inserted} new, ${stats.processed} processed, ${stats.duplicates} duplicates\n\n${notices.join('\n')}`);
  }
  state.lastScan = stats;
  return stats;
}

async function scan(state) {
  const owner = acquireScanLock(state);
  if (!owner) {
    return { time: new Date().toISOString(), fetched: 0, inserted: 0, processed: 0, cleaned: 0, inactiveCleaned: 0, duplicates: 0, errors: [], skipped: true };
  }
  try {
    return await scanUnlocked(state);
  } finally {
    releaseScanLock(state, owner);
  }
}

async function reply(chatId, text, extra = {}) {
  return tg('sendMessage', { chat_id: chatId, text: directionSafe(sanitizeHtml(text)), ...extra });
}

function isAdmin(state, tgId) {
  return tgId != null && state.adminIds.includes(tgId);
}

async function handleMessage(state, message) {
  const text = message.text || '';
  const [raw, ...args] = text.trim().split(/\s+/);
  const command = (raw || '').split('@')[0].toLowerCase();
  const fromId = message.from?.id;
  const admin = isAdmin(state, fromId);

  const isBootstrap = command === '/setup' && state.adminIds.length === 0;
  if (!admin && !isBootstrap) {
    if (command === '/start' || command === '/help') {
      return reply(message.chat.id, '🔒 This bot is private. Only the channel admin can use it.');
    }
    return reply(message.chat.id, '⛔ Access denied — admin only.');
  }

  if (command === '/start' || command === '/help') return reply(message.chat.id, HELP);

  if (command === '/setup') {
    if (state.adminIds.length === 0) {
      state.adminIds = [fromId];
      await reply(message.chat.id, `✅ You are now the admin (id: ${fromId}).\n\nNext: forward a post from your channel to set it, then /autopublish on`);
    } else if (admin) {
      await reply(message.chat.id, `Admin confirmed. Channel: ${state.channelId ?? 'not set'} | Sources: ${state.sources.length}`);
    } else {
      await reply(message.chat.id, '⛔ This bot has already been set up.');
    }
    return;
  }

  if (command === '/status') {
    const counts = { new: 0, draft: 0, published: 0 };
    for (const item of Object.values(state.items)) counts[item.status] = (counts[item.status] || 0) + 1;
    const last = state.lastScan;
    return reply(message.chat.id, `📊 Bot status

Admins: ${state.adminIds.length}
Destination channel: ${state.channelId ?? '❌ not set'}
RSS sources: ${state.sources.length} (${state.sources.filter((s) => s.active !== false).length} active)
Auto-publish: ${state.autoPublish ? '✅ on' : '⏸ off'}
New: ${counts.new || 0} | Drafts: ${counts.draft || 0} | Published: ${counts.published || 0}
Last scan: ${last ? `${last.time} — new: ${last.inserted}, errors: ${last.errors.length}` : 'not run yet'}`);
  }

  const origin = message.forward_origin;
  if (origin) {
    const kind = classifyForward({ origin, channelId: state.channelId });
    if (kind === 'setup') {
      state.channelId = origin.chat.id;
      try {
        const chat = await tg('getChat', { chat_id: state.channelId });
        state.channelUsername = chat.username ? `@${chat.username}` : null;
      } catch (e) {
        console.warn('getChat failed', { error: e.message });
      }
      return reply(message.chat.id, `✅ Destination channel set: ${state.channelId}`);
    }
    if (kind === 'info') {
      return reply(message.chat.id, `This channel is already set: ${state.channelId}`);
    }
    const text = message.text || message.caption || '';
    const hasPhoto = Array.isArray(message.photo) && message.photo.length > 0;
    const hasVideo = Boolean(message.video?.file_id);
    if (!text.trim()) {
      return reply(message.chat.id, hasPhoto || hasVideo ? 'Please forward the media together with its caption or news text.' : 'Please forward text posts.');
    }
    const originKey = `${origin.type}:${origin.chat?.id ?? origin.from?.id ?? 'unknown'}:${origin.message_id ?? message.message_id}`;
    const guid = `fwd:${hashText(originKey)}`;
    if (state.items[guid] || state.expiredGuids?.[guid]) return reply(message.chat.id, '🔁 This post was already registered.');
    const candidate = {
      guid,
      sourceId: 'forward',
      sourceName: origin.chat?.title || origin.sender_chat?.title || 'Forwarded message',
      title: text.split('\n')[0].slice(0, 120),
      url: null,
      content: text.slice(0, 3000),
      imageUrl: null,
      photoFileId: hasPhoto ? message.photo[message.photo.length - 1].file_id : null,
      videoFileId: hasVideo ? message.video.file_id : null,
      status: 'new',
      retries: 0,
      createdAt: new Date().toISOString(),
    };
    candidate.dedup = dedupMetadata(candidate);
    const duplicate = findDuplicate(candidate, Object.values(state.items));
    if (duplicate) {
      state.expiredGuids[guid] = true;
      return reply(message.chat.id, '🔁 This story was already registered.');
    }
    candidate.id = state.nextItemId++;
    state.items[guid] = candidate;
    const result = await processItem(state, state.items[guid]);
    if (result === 'rate_limited') {
      return reply(message.chat.id, '⏳ AI provider rate limit reached. This post will be processed automatically on a later run.');
    }
    if (state.items[guid].status === 'failed') {
      return reply(message.chat.id, `⚠️ Could not process this post: ${state.items[guid].error}\n${explainError(state.items[guid].error)}`);
    }
    return reply(message.chat.id, '📥 Received and processed. Result will appear in /queue or the channel.');
  }

  const adminCommands = ['/setchannel', '/setusername', '/source', '/addsource', '/sourcelist', '/deletesource', '/autopublish', '/scan', '/ailog', '/queue'];
  if (adminCommands.includes(command)) {
    if (!admin) return reply(message.chat.id, '⛔ Access denied — admin only.');
    switch (command) {
      case '/setchannel': {
        const id = Number(args[0]);
        if (!Number.isInteger(id)) return reply(message.chat.id, 'Usage: /setchannel <chat_id>');
        state.channelId = id;
        try {
          const chat = await tg('getChat', { chat_id: id });
          state.channelUsername = chat.username ? `@${chat.username}` : null;
        } catch (e) {
          console.warn('getChat failed', { error: e.message });
        }
        return reply(message.chat.id, `✅ Destination channel set: ${id}`);
      }
      case '/setusername': {
        if (!args[0]) {
          return reply(message.chat.id, `Current signature: ${state.channelUsername ?? 'not set'}\nUsage: /setusername @username or /setusername off`);
        }
        if (args[0].toLowerCase() === 'off') {
          state.channelUsername = null;
          return reply(message.chat.id, '✅ Channel signature cleared.');
        }
        const username = args[0].startsWith('@') ? args[0] : `@${args[0]}`;
        state.channelUsername = username;
        return reply(message.chat.id, `✅ Channel signature set: ${username}`);
      }
      case '/source': {
        const mode = (args[0] || '').toLowerCase();
        if (!['on', 'off'].includes(mode)) {
          return reply(message.chat.id, `Source label is currently: ${state.showSource !== false ? 'ON' : 'OFF'}\nUsage: /source <on|off>`);
        }
        state.showSource = mode === 'on';
        return reply(message.chat.id, mode === 'on' ? '✅ Source label will be shown in posts.' : '⏸ Source label hidden in posts.');
      }
      case '/addsource': {
        const url = args[0];
        if (!url || !/^https?:\/\//i.test(url)) return reply(message.chat.id, 'Usage: /addsource <rss_url> [name]');
        if (state.sources.some((s) => s.url === url)) return reply(message.chat.id, 'This source was already added.');
        const name = args.slice(1).join(' ') || new URL(url).hostname;
        state.sources.push({ id: hashText(url), type: 'rss', url, name, active: true });
        return reply(message.chat.id, `✅ Source added: ${name}`);
      }
      case '/sourcelist': {
        if (state.sources.length === 0) return reply(message.chat.id, 'No sources added yet.');
        const lines = state.sources.map((s, i) => `${i + 1}. ${s.active !== false ? '✅' : '⛔'} ${s.name}\n   id: ${s.id}\n   ${s.url}`);
        return reply(message.chat.id, `Sources (${state.sources.length}):\n\n${lines.join('\n\n')}`);
      }
      case '/deletesource': {
        const before = state.sources.length;
        state.sources = state.sources.filter((s) => s.id !== args[0]);
        if (state.sources.length === before) return reply(message.chat.id, 'No source with that id found. Check /sourcelist.');
        const removed = purgeSourceItems(state, args[0]);
        return reply(message.chat.id, `✅ Source deleted. Removed ${removed} queued item(s).`);
      }
      case '/autopublish': {
        const mode = (args[0] || '').toLowerCase();
        if (!['on', 'off'].includes(mode)) return reply(message.chat.id, 'Usage: /autopublish <on|off>');
        state.autoPublish = mode === 'on';
        return reply(message.chat.id, mode === 'on'
          ? '✅ Auto-publish ON. Important beat-matching news posts directly; the rest waits for your review.'
          : '⏸ Auto-publish OFF. All drafts wait for your review.');
      }
      case '/scan': {
        const stats = await scan(state);
        if (stats.skipped) return reply(message.chat.id, '⏳ A scan is already running. Please try again shortly.');
        return reply(message.chat.id, `✅ Scan done: ${stats.inserted} new, ${stats.processed} processed, ${stats.duplicates || 0} duplicates, ${stats.errors.length} errors.`);
      }
      case '/ailog': {
        const limit = args[0] === undefined ? 5 : Number(args[0]);
        if (!Number.isInteger(limit) || limit < 1 || limit > 10) {
          return reply(message.chat.id, 'Usage: /ailog [1-10]');
        }
        return reply(message.chat.id, buildAiLog(Object.values(state.items), limit));
      }
      case '/queue': {
        const activeSourceIds = new Set(state.sources.filter((source) => source.active !== false).map((source) => source.id));
        const drafts = Object.values(state.items)
          .filter((item) => item.status === 'draft' && (item.sourceId === 'forward' || activeSourceIds.has(item.sourceId)))
          .sort((a, b) => b.id - a.id)
          .slice(0, 5);
        if (drafts.length === 0) return reply(message.chat.id, '📭 Draft queue is empty.');
        for (const item of drafts) {
          await reply(message.chat.id, `📝 Draft #${item.id} — ${item.title}\n\n${item.post || ''}`, { reply_markup: approvalKeyboard(item.id) });
        }
        return;
      }
    }
  }

  return reply(message.chat.id, `Unknown command.\n${HELP}`);
}

async function handleCallback(state, query) {
  const answer = (text) => tg('answerCallbackQuery', { callback_query_id: query.id, text });
  if (!isAdmin(state, query.from?.id)) return answer('⛔ Access denied');
  const [action, rawId] = String(query.data || '').split(':');
  const itemId = Number(rawId);
  if (!['approve', 'reject'].includes(action) || !Number.isInteger(itemId)) return answer('Invalid action');
  const item = Object.values(state.items).find((i) => i.id === itemId);
  if (!item) return answer('Item not found');
  if (action === 'reject') {
    item.status = 'rejected';
    return answer(`❌ Draft #${itemId} rejected`);
  }
  if (item.status === 'published') return answer('✅ This news was already published.');
  if (item.sourceId !== 'forward' && !state.sources.some((source) => source.id === item.sourceId && source.active !== false)) {
    return answer('❌ This source is no longer active');
  }
  if (state.channelId === null) return answer('❌ Set the channel first (/setchannel)');
  try {
    await publishItem(state, item);
    item.status = 'published';
    item.publishedAt = new Date().toISOString();
    await answer(`✅ Draft #${itemId} published to the channel`);
  } catch (e) {
    await answer(`❌ Publish failed: ${String(e.message || e).slice(0, 180)}`);
  }
}

async function poll(state) {
  const params = { timeout: 10, allowed_updates: ['message', 'callback_query'] };
  if (state.updateOffset > 0) params.offset = state.updateOffset;
  const updates = await tg('getUpdates', params);
  for (const update of updates || []) {
    state.updateOffset = update.update_id + 1;
    try {
      if (update.message) await handleMessage(state, update.message);
      else if (update.callback_query) await handleCallback(state, update.callback_query);
    } catch (e) {
      console.error('update handling failed', { updateId: update.update_id, error: e.message });
    }
  }
  return (updates || []).length;
}

async function main() {
  const [command, arg] = process.argv.slice(2);
  const state = loadState();
  if (command === 'scan') {
    const stats = await scan(state);
    saveState(state);
    console.log(JSON.stringify(stats, null, 2));
  } else if (command === 'poll') {
    const count = await poll(state);
    saveState(state);
    console.log(`poll done, ${count} update(s)`);
  } else if (command === 'publish' && arg) {
    const item = Object.values(state.items).find((i) => i.id === Number(arg));
    if (!item) throw new Error(`item ${arg} not found`);
    if (item.sourceId !== 'forward' && !state.sources.some((source) => source.id === item.sourceId && source.active !== false)) {
      throw new Error(`source ${item.sourceId} is not active`);
    }
    await publishItem(state, item);
    item.status = 'published';
    item.publishedAt = new Date().toISOString();
    saveState(state);
    console.log(`published item ${arg}`);
  } else {
    console.log('usage: node actions/bot.js <scan|poll|publish <id>>');
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
