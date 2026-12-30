import { parseFeed, itemGuid, cleanUrl } from '../../tgcloud/lib/rss.js';
import { generatePost } from '../../tgcloud/lib/llm.js';
import { approvalKeyboard, normalizeUrgentPost, normalizeShortPost, normalizeSecondaryPost, postStyleForItem } from '../../tgcloud/lib/format.js';
import { directionSafe, sanitizeHtml, normalizePost } from '../../tgcloud/lib/text.js';
import { explainError } from '../../tgcloud/lib/errors.js';
import { DEFAULTS, PROVIDER_PRIORITY } from '../../tgcloud/lib/config.js';
import { isStaleItem } from '../../tgcloud/lib/items.js';
import { dedupMetadata, findDuplicate, permanentDedupKeys, createDedupIndex, addDedupItem } from '../../tgcloud/lib/dedup.js';
import { triageItem, shouldDiscardForPolicy, shouldAutoPublish, selectSourceBatch, selectPendingItemsRoundRobin, classifyPostStyle, isWfWitnessSource, isSecondarySource, sourcePostStyle } from '../../tgcloud/lib/sourcePolicy.js';
import { ensureSourceScanStat, finalizeSourceStats } from '../../tgcloud/lib/sourceStats.js';
import { fetchWithTimeout } from '../../tgcloud/lib/http.js';
import { publishItem } from './publisher.js';
import { resolveChannelUsername } from './channel.js';

function llmProvidersFromEnv(env) {
  const providers = [];
  const groqKeys = [env.GROQ_API_KEY, ...(env.GROQ_API_KEYS || '').split(',')].filter((k) => k && k.trim());
  groqKeys.forEach((key, i) => providers.push({ id: i === 0 ? 'groq' : `groq-${i + 1}`, provider: 'groq', apiKey: key.trim(), model: env.GROQ_MODEL || null }));
  const geminiKeys = [env.GEMINI_API_KEY, ...(env.GEMINI_API_KEYS || '').split(',')].filter((k) => k && k.trim());
  geminiKeys.forEach((key, i) => providers.push({ id: i === 0 ? 'gemini' : `gemini-${i + 1}`, provider: 'gemini', apiKey: key.trim(), model: env.GEMINI_MODEL || null }));
  const openRouterKeys = [env.OPENROUTER_API_KEY, ...(env.OPENROUTER_API_KEYS || '').split(',')].filter((k) => k && k.trim());
  openRouterKeys.forEach((key, i) => providers.push({ id: i === 0 ? 'openrouter' : `openrouter-${i + 1}`, provider: 'openrouter', apiKey: key.trim(), model: env.OPENROUTER_MODEL || null }));
  return providers.sort((a, b) => (PROVIDER_PRIORITY[a.provider] ?? 99) - (PROVIDER_PRIORITY[b.provider] ?? 99));
}

async function notifyAdmins(store, tg, text, replyMarkup) {
  const adminIds = await store.getSetting('admin_ids', []);
  for (const id of adminIds) {
    try {
      await tg('sendMessage', { chat_id: id, text: directionSafe(sanitizeHtml(text)), reply_markup: replyMarkup });
    } catch (e) {
      console.warn('notifyAdmins failed', { chatId: id, error: e.message });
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

export async function purgeSourceItems(store, sourceId) {
  const items = await store.listItems();
  let removed = 0;
  for (const item of items) {
    if (item.sourceId !== sourceId || item.status === 'published') continue;
    await removeItem(store, item);
    removed += 1;
  }
  return removed;
}

export async function cleanupInactiveSourceItems(store, knownSourceIds) {
  const items = await store.listItems();
  let removed = 0;
  for (const item of items) {
    if (item.sourceId === 'forward' || knownSourceIds.has(item.sourceId) || item.status === 'published') continue;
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
      /<meta[^>]+name=["']twitter:image["'][^>]+content=["']([^"']+)["']/i,
    ];
    for (const pattern of patterns) {
      const match = html.match(pattern);
      if (match) {
        item.imageUrl = match[1];
        return;
      }
    }
  } catch (e) {
    console.warn('og:image lookup failed', { error: e.message });
  }
}

export function shouldPublishDirectly({ item, autoPublish, channelId, source = null }) {
  return shouldAutoPublish({ item, source, autoPublish, channelId });
}

export async function processItem(store, tg, env, item, options = {}) {
  if (item.status !== 'new') return 'skipped';
  const sources = options.sources || await store.getSources();
  const source = item.sourceId === 'forward' ? null : sources.find((entry) => entry.id === item.sourceId && entry.active !== false);
  if (item.sourceId !== 'forward' && !source) return 'skipped';
  const triage = triageItem(item, source || {});
  if (triage.skip) {
    item.status = 'rejected';
    item.error = `Skipped by source triage: ${triage.reason}`;
    await store.updateItem(item);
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
  if (isWfWitnessSource(source) && typeof store.listItems === 'function') {
    const recentItems = typeof store.listRecentItems === 'function'
      ? await store.listRecentItems(DEFAULTS.recentDedupLimit)
      : await store.listItems();
    const officialItems = recentItems.filter((entry) => {
      if (entry.sourceId === item.sourceId || ['rejected', 'failed'].includes(entry.status)) return false;
      const officialSource = sources.find((sourceEntry) => sourceEntry.id === entry.sourceId);
      return officialSource && isSecondarySource(officialSource);
    });
    const duplicateCandidate = item.dedup ? item : { ...item, dedup: dedupMetadata(item) };
    if (officialItems.length > 0 && findDuplicate(duplicateCandidate, null, { now: Date.now(), index: createDedupIndex(officialItems) })) {
      item.status = 'rejected';
      item.error = 'Duplicate of an official secondary source';
      await store.updateItem(item);
      return 'discarded';
    }
  }
  const providers = llmProvidersFromEnv(env);
  if (providers.length === 0) {
    console.log('no LLM keys configured, leaving item new', { itemId: item.id });
    return 'skipped';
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
        postStyle: item.postStyle,
      },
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
    const hasMedia = item.imageUrl || item.videoUrl || item.images?.length || item.videos?.length || item.media?.length;
    if (!options.scheduled && !hasMedia && source?.allowArticleImageLookup !== false) {
      await resolveImage(item);
    }
    if (shouldDiscardForPolicy(item, source || {})) {
      item.status = 'rejected';
      item.error = 'Low importance for this source';
      await store.updateItem(item);
      return 'discarded';
    }
    const channelId = await store.getSetting('channel_id', null);
    const autoPublish = await store.getSetting('auto_publish', DEFAULTS.autoPublish);
    if (shouldPublishDirectly({ item, autoPublish, channelId, source })) {
      const channelUsername = await resolveChannelUsername(store, tg, channelId);
      const includeSource = await store.getSetting('show_source', true);
      await publishItem(env, tg, channelId, item, channelUsername, includeSource);
      item.status = 'published';
      item.publishedAt = new Date().toISOString();
    } else {
      item.status = 'draft';
      if (!options.scheduled) {
        const reason = item.sourceId === 'forward' ? 'Your forward' : `Importance: ${item.importance}`;
        await notifyAdmins(store, tg, `📝 New draft #${item.id} (${reason})\n\n${item.post}`, approvalKeyboard(item.id));
      }
    }
  } catch (e) {
    if (e.rateLimited || String(e.message).includes('HTTP 429')) {
      item.error = 'LLM rate limited; will retry on a later run';
      console.warn('process rate limited', { itemId: item.id });
      await store.updateItem(item);
      return 'rate_limited';
    }
    item.retries = (item.retries || 0) + 1;
    item.error = String(e.message || e).slice(0, 500);
    if (item.retries >= DEFAULTS.maxRetries) item.status = 'failed';
    console.error('process failed', { itemId: item.id, error: e.message });
  }
  await store.updateItem(item);
  return 'done';
}

export async function cleanupStaleItems(store, now = Date.now(), limit = 100) {
  const cutoff = new Date(now - DEFAULTS.staleItemMaxAgeMs).toISOString();
  const stale = typeof store.listStaleItems === 'function'
    ? await store.listStaleItems(cutoff, limit)
    : (await store.listItems()).filter((item) => isStaleItem(item, now, DEFAULTS.staleItemMaxAgeMs)).slice(0, limit);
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
        collected.push({ candidate, triage });
      }
    } catch (e) {
      sourceStat.errors += 1;
      sourceStat.error = e.message;
      stats.errors.push(`${source.name || source.url}: ${e.message}`);
      console.error('feed fetch failed', { source: source.name || source.url, error: e.message });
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
  if (typeof store.findItemsByKeys === 'function' && typeof store.listRecentItems === 'function') {
    exactItems = await store.findItemsByKeys({ guids, urls });
    recentItems = await store.listRecentItems(scheduled ? 50 : DEFAULTS.recentDedupLimit);
    expiredKeys = new Set(await store.getExpiredKeys(keys));
  } else {
    const allItems = await store.listItems();
    exactItems = allItems;
    recentItems = allItems;
    expiredKeys = new Set(await store.getExpiredKeys());
  }
  const uniqueItems = new Map();
  for (const item of [...exactItems, ...recentItems]) uniqueItems.set(item.id ?? item.guid, item);
  return { index: createDedupIndex([...uniqueItems.values()]), expiredKeys };
}

async function scanUnlocked(store, tg, env, options = {}) {
  const scheduled = Boolean(options.scheduled);
  const now = Date.now();
  const previousScan = await store.getSetting('last_scan', null);
  const previousSourceStats = previousScan?.sourceStats || {};
  const currentSourceStats = {};
  const cleaned = await cleanupStaleItems(store, now, scheduled ? 25 : 100);
  const allSources = await store.getSources();
  const knownSourceIds = new Set(allSources.filter((source) => source.active !== false).map((source) => source.id));
  let inactiveCleaned = 0;
  if (typeof store.listUnapprovedItems === 'function') {
    const unapproved = await store.listUnapprovedItems(scheduled ? 50 : 200);
    for (const item of unapproved) {
      if (item.sourceId === 'forward' || knownSourceIds.has(item.sourceId) || item.status === 'published') continue;
      await removeItem(store, item);
      inactiveCleaned += 1;
    }
  } else {
    inactiveCleaned = await cleanupInactiveSourceItems(store, knownSourceIds);
  }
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
  const active = allSources.filter((source) => source.type === 'rss' && source.active !== false);
  const cursor = await store.getSetting('scan_source_cursor', 0);
  const selection = selectSourceBatch(active, { cursor, limit: scheduled ? DEFAULTS.scheduledSourcesPerScan : DEFAULTS.sourcesPerScan });
  if (active.length > 0) await store.setSetting('scan_source_cursor', selection.nextCursor);
  stats.sources = selection.sources.map((source) => source.id);
  stats.nextCursor = selection.nextCursor;
  const collected = await collectCandidates(selection.sources, { scheduled, stats, currentSourceStats });
  const { index, expiredKeys } = await createDedupContext(store, collected, { scheduled });
  const styleRank = (candidate) => candidate.sourceKind === 'secondary' ? 0 : candidate.sourceKind === 'wfwitness' ? 2 : 1;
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
      if (triage.skip || candidate.status === 'rejected') stats.triageSkipped += 1;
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
  const pendingItems = typeof store.listPrioritizedNewItems === 'function'
    ? await store.listPrioritizedNewItems(allSources, pendingLimit)
    : await store.listItems();
  const pendingCursor = await store.getSetting('pending_source_cursor', 0);
  const pendingSelection = selectPendingItemsRoundRobin(
    pendingItems.filter((item) => item.status === 'new' && (item.sourceId === 'forward' || activeSourceIds.has(item.sourceId))),
    allSources,
    { limit: pendingLimit, cursor: pendingCursor },
  );
  await store.setSetting('pending_source_cursor', pendingSelection.nextCursor);
  const pending = pendingSelection.items;
  for (let index = 0; index < pending.length; index += 1) {
    const item = pending[index];
    if (index > 0) await new Promise((resolve) => setTimeout(resolve, DEFAULTS.llmRequestDelayMs));
    const result = await processItem(store, tg, env, item, { scheduled, sources: allSources });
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
  await store.setSetting('last_scan', stats);
  if (!scheduled && notices.length > 0) {
    await notifyAdmins(store, tg, `📊 Scan batch — ${stats.inserted} new, ${stats.processed} processed, ${stats.duplicates} duplicates\n\n${notices.join('\n')}`);
  }
  return stats;
}

export async function scan(store, tg, env, options = {}) {
  const scheduled = Boolean(options.scheduled);
  if (typeof store.acquireScanLock !== 'function') return scanUnlocked(store, tg, env, options);
  const owner = await store.acquireScanLock();
  if (!owner) {
    return { time: new Date().toISOString(), mode: scheduled ? 'scheduled' : 'manual', fetched: 0, inserted: 0, processed: 0, cleaned: 0, inactiveCleaned: 0, duplicates: 0, errors: [], skipped: true };
  }
  try {
    return await scanUnlocked(store, tg, env, options);
  } finally {
    try {
      await store.releaseScanLock(owner);
    } catch (e) {
      console.warn('release scan lock failed', { error: e.message });
    }
  }
}
