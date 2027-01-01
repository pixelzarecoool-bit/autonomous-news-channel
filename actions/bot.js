import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseFeed, itemGuid, hashText, cleanUrl } from '../tgcloud/lib/rss.js';
import { classifyForward } from '../tgcloud/lib/forward.js';
import { explainError } from '../tgcloud/lib/errors.js';
import { buildPostText, approvalKeyboard, adminMenuKeyboard, normalizeUrgentPost, normalizeShortPost, normalizeSecondaryPost, postStyleForItem } from '../tgcloud/lib/format.js';
import { directionSafe, sanitizeHtml, normalizePost } from '../tgcloud/lib/text.js';
import { generatePost } from '../tgcloud/lib/llm.js';
import { DEFAULT_SOURCES, DEFAULTS, PROVIDER_PRIORITY, mergeSources, findDefaultSource, reconcileSources, applySourcePreset, SOURCE_PRESET_VERSION, isRetiredSourceUrl } from '../tgcloud/lib/config.js';
import { isStaleItem } from '../tgcloud/lib/items.js';
import { buildAiLog } from '../tgcloud/lib/aiLog.js';
import { dedupMetadata, findDuplicate, permanentDedupKeys, createDedupIndex, addDedupItem } from '../tgcloud/lib/dedup.js';
import { triageItem, shouldDiscardForPolicy, shouldAutoPublish, selectSourceBatch, selectPendingItemsRoundRobin, classifyPostStyle, isWfWitnessSource, isSecondarySource, sourcePostStyle } from '../tgcloud/lib/sourcePolicy.js';
import { mediaCandidates, mediaSummary } from '../tgcloud/lib/media.js';
import { ensureSourceScanStat, finalizeSourceStats, buildSourceStatsReport, totalSourceFetches } from '../tgcloud/lib/sourceStats.js';
import { fetchWithTimeout, readResponseBytes } from '../tgcloud/lib/http.js';

const STATE_PATH = process.env.STATE_PATH || 'state/state.json';
const DRY_RUN = process.env.DRY_RUN === '1';
const TOKEN = process.env.TELEGRAM_BOT_TOKEN || '';
const MENU_COMMANDS = { scan: '/scan', queue: '/queue', status: '/status', sources: '/sourcelist', sourceStats: '/sourcestats', ailog: '/ailog' };
const REVIEW_MODE_LABELS = { auto_important: 'Auto important', important_only: 'Important only', admin_review: 'Admin review', draft_only: 'Draft only' };

const HELP = `🗞 Iran Line — Control Room
Use the buttons below or these admin commands:

/setup — bootstrap admin
(or forward a post from your channel to auto-set it)
/setchannel <chat_id> — set destination channel
/setusername <@username|off> — channel signature (no args shows current)
/source <on|off> — show/hide source label in posts
/addsource <rss_url> [name] — add RSS source
/sourcelist — list sources
/sourcestats — per-source fetch and queue statistics
/deletesource <id> — delete source
/autopublish <on|off> — auto-publish important news
/scan — process the next lightweight source batch
/ailog [1-10] — detailed AI/source log (default 5)
/queue — review drafts
/status — bot status

News styles: wfwitness standard/short/فوری/غیررسمی; secondary outlets use bullets + mandatory source attribution.
AI priority: Gemini → Groq → OpenRouter. Available photos/videos are published as media groups.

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
    sourceStats: {},
    scanLock: null,
    scanCursor: 0,
    pendingCursor: 0,
    sourcePresetVersion: SOURCE_PRESET_VERSION,
  };
}

export function loadState(statePath = STATE_PATH) {
  const base = defaultState();
  if (!fs.existsSync(statePath)) return base;
  const saved = JSON.parse(fs.readFileSync(statePath, 'utf8'));
  let sources = mergeSources(saved.sources ?? null);
  let sourcePresetVersion = saved.sourcePresetVersion || 0;
  if (Array.isArray(saved.sources) && sourcePresetVersion < SOURCE_PRESET_VERSION) {
    if (saved.sources.length > 0) {
      const migrated = reconcileSources(sources);
      sources = migrated.sources;
    }
    sourcePresetVersion = SOURCE_PRESET_VERSION;
  }
  return { ...base, ...saved, sources, sourcePresetVersion };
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
  const res = await fetchWithTimeout(fetch, `https://api.telegram.org/bot${TOKEN}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  }, 20000);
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
  return providers.sort((a, b) => (PROVIDER_PRIORITY[a.provider] ?? 99) - (PROVIDER_PRIORITY[b.provider] ?? 99));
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
  const res = await fetchWithTimeout(fetch, url, {}, DEFAULTS.fetchTimeoutMs);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return readResponseBytes(res, DEFAULTS.mediaMaxBytes);
}

async function telegramFileBytes(fileId) {
  const file = await tg('getFile', { file_id: fileId });
  const res = await fetchWithTimeout(fetch, `https://api.telegram.org/file/bot${TOKEN}/${file.file_path}`, {}, 20000);
  if (!res.ok) throw new Error(`file download HTTP ${res.status}`);
  return readResponseBytes(res, DEFAULTS.mediaMaxBytes);
}

async function sendPhoto(chatId, bytes, caption) {
  const form = new FormData();
  form.append('chat_id', String(chatId));
  form.append('photo', new Blob([bytes], { type: 'image/jpeg' }), 'photo.jpg');
  form.append('caption', caption.slice(0, 1000));
  form.append('parse_mode', 'HTML');
  const res = await fetchWithTimeout(fetch, `https://api.telegram.org/bot${TOKEN}/sendPhoto`, { method: 'POST', body: form }, 20000);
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
  const res = await fetchWithTimeout(fetch, `https://api.telegram.org/bot${TOKEN}/sendVideo`, { method: 'POST', body: form }, 20000);
  const data = await res.json();
  if (!data.ok) throw new Error(`sendVideo: ${data.description}`);
  return data.result;
}

async function sendMediaUrl(method, chatId, url, caption, field) {
  const res = await fetchWithTimeout(fetch, `https://api.telegram.org/bot${TOKEN}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: String(chatId), [field]: url, caption: caption.slice(0, 1000), parse_mode: 'HTML' }),
  }, 20000);
  const data = await res.json();
  if (!data.ok) throw new Error(`${method}: ${data.description}`);
  return data.result;
}

async function sendUploadedMediaGroup(chatId, candidates, caption) {
  const form = new FormData();
  form.append('chat_id', String(chatId));
  const media = [];
  for (let index = 0; index < candidates.length; index += 1) {
    const candidate = candidates[index];
    const bytes = candidate.fileId ? await telegramFileBytes(candidate.fileId) : await fetchBytes(candidate.url);
    const field = `media${index}`;
    const isVideo = candidate.type === 'video';
    form.append(field, new Blob([bytes], { type: isVideo ? 'video/mp4' : 'image/jpeg' }), isVideo ? `video-${index}.mp4` : `photo-${index}.jpg`);
    media.push({
      type: candidate.type,
      media: `attach://${field}`,
      ...(index === 0 ? { caption: caption.slice(0, 1000), parse_mode: 'HTML' } : {}),
    });
  }
  form.append('media', JSON.stringify(media));
  const res = await fetchWithTimeout(fetch, `https://api.telegram.org/bot${TOKEN}/sendMediaGroup`, { method: 'POST', body: form }, 20000);
  const data = await res.json();
  if (!data.ok) throw new Error(`sendMediaGroup upload: ${data.description}`);
  return data.result;
}

async function sendMediaGroup(chatId, candidates, caption) {
  const media = candidates.slice(0, 10).map((candidate, index) => ({
    type: candidate.type,
    media: candidate.fileId || candidate.url,
    ...(index === 0 ? { caption: caption.slice(0, 1000), parse_mode: 'HTML' } : {}),
  }));
  try {
    return await tg('sendMediaGroup', { chat_id: String(chatId), media });
  } catch (e) {
    console.warn('media group URL publish failed, trying uploaded media', { error: e.message });
    return sendUploadedMediaGroup(chatId, candidates, caption);
  }
}

async function sendCandidate(chatId, candidate, caption) {
  if (candidate.type === 'video') {
    if (candidate.url) {
      try {
        return await sendMediaUrl('sendVideo', chatId, candidate.url, caption, 'video');
      } catch (e) {
        console.warn('video URL publish failed, trying download', { error: e.message });
      }
    }
    const bytes = candidate.fileId ? await telegramFileBytes(candidate.fileId) : await fetchBytes(candidate.url);
    return sendVideo(chatId, bytes, caption);
  }
  if (candidate.url) {
    try {
      return await sendMediaUrl('sendPhoto', chatId, candidate.url, caption, 'photo');
    } catch (e) {
      console.warn('photo URL publish failed, trying download', { error: e.message });
    }
  }
  const bytes = candidate.fileId ? await telegramFileBytes(candidate.fileId) : await fetchBytes(candidate.url);
  return sendPhoto(chatId, bytes, caption);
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
  const postStyle = postStyleForItem(item);
  const text = buildPostText({
    post: item.post,
    title: item.title,
    sourceLabel: item.sourceLabel || item.sourceName,
    channelUsername: state.channelUsername,
    includeSource: state.showSource !== false,
    signatureBlankLine: !['urgent', 'rumor', 'short'].includes(postStyle),
    postStyle,
    signaturePrefix: '📡 ',
    hashtags: null,
  });
  const mediaAllowed = !['text_only', 'none'].includes(item.mediaPolicy);
  const candidates = mediaAllowed ? mediaCandidates(item) : [];
  if (candidates.length === 1) {
    const candidate = candidates[0];
    try {
      const result = await sendCandidate(state.channelId, candidate, text);
      item.publishedMedia = candidate.type;
      item.publishedMediaCount = 1;
      return result;
    } catch (e) {
      console.warn('media publish failed, falling back to text only', { error: e.message });
    }
  }
  if (candidates.length > 1) {
    let groupSent = 0;
    let lastResult;
    try {
      for (let offset = 0; offset < candidates.length; offset += 10) {
        const chunk = candidates.slice(offset, offset + 10);
        lastResult = await sendMediaGroup(state.channelId, chunk, groupSent === 0 ? text : '');
        groupSent += chunk.length;
      }
      item.publishedMedia = 'media_group';
      item.publishedMediaCount = groupSent;
      return lastResult;
    } catch (e) {
      console.warn('media group publish failed', { error: e.message });
      if (groupSent > 0) {
        item.publishedMedia = 'media_group';
        item.publishedMediaCount = groupSent;
        return lastResult;
      }
    }
  }
  item.publishedMedia = 'text';
  item.publishedMediaCount = 0;
  return tg('sendMessage', { chat_id: state.channelId, text });
}

export function shouldPublishDirectly({ item, autoPublish, channelId, source = null }) {
  return shouldAutoPublish({ item, source, autoPublish, channelId });
}

async function processItem(state, item, options = {}) {
  if (item.status !== 'new') return 'skipped';
  const source = item.sourceId === 'forward' ? null : state.sources.find((entry) => entry.id === item.sourceId && entry.active !== false);
  if (item.sourceId !== 'forward' && !source) return 'skipped';
  const triage = triageItem(item, source || {});
  if (triage.skip) {
    item.status = 'rejected';
    item.error = `Skipped by source triage: ${triage.reason}`;
    return 'discarded';
  }
  const postStyle = item.sourceId === 'forward' ? postStyleForItem(item) : classifyPostStyle(item, source);
  item.postStyle = postStyle;
  if (item.sourceId === 'forward') {
    if (item.urgent) item.postStyle = item.urgent.type === 'rumor' ? 'rumor' : 'urgent';
  } else if (postStyle === 'urgent') {
    item.urgent = { type: 'report' };
  } else if (postStyle === 'rumor') {
    item.urgent = { type: 'rumor' };
  } else {
    delete item.urgent;
  }
  if (isWfWitnessSource(source)) {
    const officialItems = Object.values(state.items).filter((entry) => {
      if (entry.sourceId === item.sourceId || ['rejected', 'failed'].includes(entry.status)) return false;
      const officialSource = state.sources.find((sourceEntry) => sourceEntry.id === entry.sourceId);
      return officialSource && isSecondarySource(officialSource);
    });
    const duplicateCandidate = item.dedup ? item : { ...item, dedup: dedupMetadata(item) };
    if (officialItems.length > 0 && findDuplicate(duplicateCandidate, null, { now: Date.now(), index: createDedupIndex(officialItems) })) {
      item.status = 'rejected';
      item.error = 'Duplicate of an official secondary source';
      return 'discarded';
    }
  }
  const providers = llmProvidersFromEnv();
  if (providers.length === 0) {
    console.log('no LLM keys configured, leaving item new', { itemId: item.id });
    return 'skipped';
  }
  try {
    const { text, importance, provider, model } = await generatePost({
      fetchFn: (url, opts) => fetchWithTimeout(fetch, url, opts, DEFAULTS.fetchTimeoutMs),
      providers,
      item: { title: item.title, content: item.content, url: item.url, sourceName: source?.name || item.sourceName, sourceProfile: source?.profile || item.sourceProfile, urgent: item.urgent, postStyle: item.postStyle },
    });
    if (item.postStyle === 'urgent' || item.postStyle === 'rumor') {
      item.post = normalizeUrgentPost(text, item.postStyle === 'rumor' ? 'rumor' : 'report');
    } else if (item.postStyle === 'short') {
      item.post = normalizeShortPost(text);
    } else if (item.postStyle === 'secondary') {
      item.post = normalizeSecondaryPost(text);
    } else {
      item.post = normalizePost(text);
    }
    item.importance = item.urgent ? 'high' : importance;
    item.ai = { provider, model, generatedAt: new Date().toISOString() };
    item.error = null;
    if (shouldDiscardForPolicy(item, source || {})) {
      item.status = 'rejected';
      item.error = 'Low importance for this source';
      return 'discarded';
    }
    if (shouldPublishDirectly({ item, autoPublish: state.autoPublish, channelId: state.channelId, source })) {
      item.status = 'published';
      item.publishedAt = new Date().toISOString();
      await publishItem(state, item);
    } else {
      item.status = 'draft';
      if (!options.scheduled) {
        const reason = item.sourceId === 'forward' ? 'Your forward' : `Importance: ${item.importance}`;
        await notifyAdmins(state, `📝 New draft #${item.id} (${reason})\n\n${item.post}`, approvalKeyboard(item.id));
      }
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

async function scanUnlocked(state, options = {}) {
  const scheduled = Boolean(options.scheduled);
  const now = Date.now();
  const previousSourceStats = state.sourceStats || state.lastScan?.sourceStats || {};
  const currentSourceStats = {};
  if (!state.expiredGuids) state.expiredGuids = {};
  let cleaned = 0;
  for (const [guid, item] of Object.entries(state.items)) {
    if (!isStaleItem(item, now, DEFAULTS.staleItemMaxAgeMs)) continue;
    removeItem(state, guid);
    cleaned += 1;
  }
  const knownSourceIds = new Set(state.sources.filter((source) => source.active !== false).map((source) => source.id));
  const inactiveCleaned = cleanupInactiveSourceItems(state, knownSourceIds);
  const stats = {
    time: new Date().toISOString(),
    mode: scheduled ? 'scheduled' : 'manual',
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
    errors: [],
  };
  const active = state.sources.filter((source) => source.type === 'rss' && source.active !== false);
  const selection = selectSourceBatch(active, { cursor: state.scanCursor || 0, limit: scheduled ? DEFAULTS.scheduledSourcesPerScan : DEFAULTS.sourcesPerScan });
  state.scanCursor = selection.nextCursor;
  stats.sources = selection.sources.map((source) => source.id);
  stats.nextCursor = selection.nextCursor;
  const index = createDedupIndex(Object.values(state.items));
  const ingestionSources = [...selection.sources].sort((a, b) => {
    const rank = (source) => sourcePostStyle(source) === 'secondary' ? 0 : sourcePostStyle(source) === 'wfwitness' ? 2 : 1;
    return rank(a) - rank(b);
  });
  for (const source of ingestionSources) {
    const sourceStat = ensureSourceScanStat(currentSourceStats, source.id);
    try {
      const res = await fetchWithTimeout(fetch, source.url, {}, DEFAULTS.fetchTimeoutMs);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const xml = await res.text();
      const feedLimit = scheduled
        ? (source.telegramMirror ? DEFAULTS.telegramFeedItemLimit : DEFAULTS.scheduledFeedItemLimit)
        : DEFAULTS.feedItemLimit;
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
          title: (feedItem.title || '(untitled)').slice(0, 500),
          url: cleanUrl(feedItem.link),
          content: feedItem.content || '',
          imageUrl: feedItem.image || null,
          images: feedItem.images || (feedItem.image ? [feedItem.image] : []),
          videoUrl: feedItem.videoUrl || null,
          videos: feedItem.videos || (feedItem.videoUrl ? [feedItem.videoUrl] : []),
          media: feedItem.media || [],
          mediaPolicy: source.mediaPolicy || 'auto',
          feedPublishedAt: feedItem.published || null,
          contentLineCount: feedItem.contentLineCount ?? 0,
          status: 'new',
          retries: 0,
          createdAt: new Date().toISOString(),
        };
        candidate.sourceKind = sourcePostStyle(source);
        candidate.postStyle = classifyPostStyle(candidate, source);
        candidate.dedup = dedupMetadata(candidate);
        const triage = triageItem(candidate, source);
        if (triage.urgent) candidate.urgent = triage.urgent;
        if (triage.skip) {
          candidate.status = 'rejected';
          candidate.error = `Skipped by source triage: ${triage.reason}`;
        }
        const permanentKeys = permanentDedupKeys(candidate);
        if (permanentKeys.some((key) => state.expiredGuids?.[key])) {
          sourceStat.duplicates += 1;
          stats.duplicates += 1;
          continue;
        }
        const duplicate = findDuplicate(candidate, null, { now, index });
        if (duplicate) {
          sourceStat.duplicates += 1;
          stats.duplicates += 1;
          for (const key of permanentKeys) state.expiredGuids[key] = true;
          continue;
        }
        candidate.id = state.nextItemId++;
        state.items[candidate.guid] = candidate;
        addDedupItem(index, candidate);
        sourceStat.inserted += 1;
        stats.inserted += 1;
        if (triage.skip || candidate.status === 'rejected') stats.triageSkipped += 1;
      }
    } catch (e) {
      sourceStat.errors += 1;
      sourceStat.error = e.message;
      stats.errors.push(`${source.name || source.url}: ${e.message}`);
      console.error('feed fetch failed', { source: source.name || source.url, error: e.message });
    }
  }
  const activeSourceIds = new Set(active.map((source) => source.id));
  const pendingSelection = selectPendingItemsRoundRobin(
    Object.values(state.items).filter((item) => item.status === 'new' && (item.sourceId === 'forward' || activeSourceIds.has(item.sourceId))),
    state.sources,
    { limit: scheduled ? DEFAULTS.scheduledPendingPerScan : DEFAULTS.pendingPerScan, cursor: state.pendingCursor || 0 },
  );
  state.pendingCursor = pendingSelection.nextCursor;
  const pending = pendingSelection.items;
  for (let index = 0; index < pending.length; index += 1) {
    const item = pending[index];
    if (index > 0) await new Promise((resolve) => setTimeout(resolve, DEFAULTS.llmRequestDelayMs));
    const result = await processItem(state, item, { scheduled });
    if (result === 'rate_limited') {
      stats.rateLimited = true;
      break;
    }
    if (item.status !== 'new') stats.processed += 1;
    if (item.status === 'published') stats.published += 1;
    if (item.status === 'draft') stats.drafts += 1;
    if (result === 'discarded') stats.discarded += 1;
  }
  const notices = [];
  if (stats.cleaned > 0) notices.push(`🧹 Removed ${stats.cleaned} stale item(s) older than 3 days.`);
  if (stats.inactiveCleaned > 0) notices.push(`🗑 Removed ${stats.inactiveCleaned} item(s) from inactive sources.`);
  if (stats.duplicates > 0) notices.push(`🧩 Skipped ${stats.duplicates} duplicate(s).`);
  if (stats.triageSkipped > 0) notices.push(`🎯 Skipped ${stats.triageSkipped} item(s) by source triage.`);
  if (stats.rateLimited) notices.push(`⚠️ ${explainError('HTTP 429')}`);
  for (const error of stats.errors) notices.push(`❌ Feed: ${error}`);
  for (const item of pending) {
    if (item.status === 'failed') notices.push(`❌ Item #${item.id}: ${item.error} — ${explainError(item.error)}`);
  }
  stats.sourceStats = finalizeSourceStats(previousSourceStats, currentSourceStats, selection.sources, stats.time);
  state.sourceStats = stats.sourceStats;
  state.lastScan = stats;
  if (!scheduled && notices.length > 0) {
    await notifyAdmins(state, `📊 Scan batch — ${stats.inserted} new, ${stats.processed} processed, ${stats.duplicates} duplicates\n\n${notices.join('\n')}`);
  }
  return stats;
}

async function scan(state, options = {}) {
  const scheduled = Boolean(options.scheduled);
  const owner = acquireScanLock(state);
  if (!owner) {
    return { time: new Date().toISOString(), mode: scheduled ? 'scheduled' : 'manual', fetched: 0, inserted: 0, processed: 0, cleaned: 0, inactiveCleaned: 0, duplicates: 0, errors: [], skipped: true };
  }
  try {
    return await scanUnlocked(state, options);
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

  if (command === '/start' || command === '/help') {
    const text = command === '/start' ? '👋 Welcome to Iran Line Control Room\n\nChoose an action below, or use /help for the command list.' : HELP;
    return reply(message.chat.id, text, { reply_markup: adminMenuKeyboard() });
  }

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
    const lockSeconds = state.scanLock?.expiresAt ? Math.max(0, Math.ceil((state.scanLock.expiresAt - Date.now()) / 1000)) : null;
    const topSources = [...state.sources].sort((a, b) => (b.priority || 50) - (a.priority || 50)).slice(0, 3).map((source) => `${source.name} (P${source.priority || 50})`).join(', ');
    const lastError = last?.errors?.[0] ? `\nLast error: ${String(last.errors[0]).slice(0, 180)}` : '';
    const sourceStats = state.sourceStats || last?.sourceStats || {};
    const hasSourceStats = Object.keys(sourceStats).length > 0;
    const trackedFetches = totalSourceFetches(sourceStats);
    return reply(message.chat.id, `📊 Iran Line Control Room

Destination: ${state.channelId ?? '❌ not set'} | Auto-publish: ${state.autoPublish ? '✅ on' : '⏸ off'}
AI priority: Gemini → Groq → OpenRouter
Sources: ${state.sources.length} (${state.sources.filter((source) => source.active !== false).length} active)
Top priority: ${topSources || 'none'}
New: ${counts.new || 0} | Drafts: ${counts.draft || 0} | Published: ${counts.published || 0}
${hasSourceStats ? `Tracked fetches: ${trackedFetches} | /sourcestats for per-source breakdown\n` : ''}Last scan: ${last ? `${last.time} | ${last.mode || 'manual'} | ${last.inserted} new | ${last.errors?.length || 0} errors` : 'not run yet'}${lastError}
Scan lock: ${lockSeconds === null ? 'none' : `${lockSeconds}s remaining`}`, { reply_markup: adminMenuKeyboard() });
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

  const adminCommands = ['/setchannel', '/setusername', '/source', '/addsource', '/sourcelist', '/sourcestats', '/deletesource', '/autopublish', '/scan', '/ailog', '/queue'];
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
        return reply(message.chat.id, mode === 'on' ? '✅ Source label will be shown in posts. Secondary outlets always keep their source attribution.' : '⏸ Source label hidden in posts. Secondary outlets always keep their source attribution.');
      }
      case '/addsource': {
        const url = args[0];
        if (!url || !/^https?:\/\//i.test(url)) return reply(message.chat.id, 'Usage: /addsource <rss_url> [name]');
        if (isRetiredSourceUrl(url)) return reply(message.chat.id, 'This source is retired by the current editorial policy and cannot be re-added.');
        const preset = findDefaultSource(url);
        const existing = state.sources.find((source) => source.url === url || (preset && source.id === preset.id));
        if (existing) {
          const wasActive = existing.active !== false;
          const updated = preset ? applySourcePreset(existing, preset) : { ...existing };
          updated.active = true;
          if (!wasActive || JSON.stringify(updated) !== JSON.stringify(existing)) {
            state.sources[state.sources.indexOf(existing)] = updated;
            return reply(message.chat.id, `${wasActive ? '✅ Source policy updated' : '✅ Source re-enabled'}: ${updated.name}`);
          }
          return reply(message.chat.id, 'This source was already added.');
        }
        const name = args.slice(1).join(' ') || preset?.name || new URL(url).hostname;
        const source = preset
          ? { ...preset, name }
          : { id: hashText(url), type: 'rss', url, name, active: true, reviewMode: 'draft_only' };
        state.sources.push(source);
        return reply(message.chat.id, `✅ Source added: ${name}\nPriority: ${source.priority || 50} | ${REVIEW_MODE_LABELS[source.reviewMode] || source.reviewMode || 'Auto important'}`);
      }
      case '/sourcestats': {
        const sourceStats = state.sourceStats || state.lastScan?.sourceStats || {};
        return reply(message.chat.id, buildSourceStatsReport(sourceStats, state.sources, Object.values(state.items)));
      }
      case '/sourcelist': {
        if (state.sources.length === 0) return reply(message.chat.id, 'No sources added yet.');
        const lines = state.sources.map((source, index) => {
          const role = sourcePostStyle(source) === 'wfwitness' ? 'Telegram primary' : (source.priority || 50) >= 55 ? 'Secondary official' : (source.priority || 50) <= 20 ? 'Iranian review' : 'Secondary source';
          const mode = REVIEW_MODE_LABELS[source.reviewMode] || source.reviewMode || 'Auto important';
          return `${index + 1}. ${source.active !== false ? '✅' : '⛔'} ${source.name} — P${source.priority || 50}\n   ${role} | ${mode} | ${source.mediaPolicy || 'auto'} media\n   id: ${source.id}\n   ${source.url}`;
        });
        return reply(message.chat.id, `🛰️ Sources (${state.sources.length})\n\n${lines.join('\n\n')}`);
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
        if (stats.skipped) {
          const seconds = state.scanLock?.expiresAt ? Math.max(0, Math.ceil((state.scanLock.expiresAt - Date.now()) / 1000)) : null;
          return reply(message.chat.id, `⏳ A scan batch is already running${seconds === null ? '' : ` (${seconds}s lock remaining)`}. Please try again shortly.`);
        }
        return reply(message.chat.id, `✅ Scan batch complete\nSources: ${stats.sources?.join(', ') || 'none'}\n${stats.inserted} new | ${stats.processed} processed | ${stats.published || 0} published | ${stats.duplicates || 0} duplicates | ${stats.triageSkipped || 0} triaged out | ${stats.errors.length} errors`);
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
          const badge = item.urgent ? '🚨 URGENT' : item.importance === 'high' ? '🔥 HIGH' : '📝 REVIEW';
          const media = mediaSummary(item);
          await reply(message.chat.id, `📰 Draft #${item.id} ${badge}\nSource: ${item.sourceLabel || item.sourceName || item.sourceId} | Importance: ${item.importance || 'unknown'} | Media: ${media}\n\n${item.post || item.title || ''}`, { reply_markup: approvalKeyboard(item.id) });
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
  const data = String(query.data || '');
  if (data.startsWith('menu:')) {
    const command = MENU_COMMANDS[data.slice(5)];
    if (!command || !query.message?.chat) return answer('❌ Menu action unavailable');
    await answer('Opening…');
    return handleMessage(state, { chat: query.message.chat, from: query.from, text: command });
  }
  const [action, rawId] = data.split(':');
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
