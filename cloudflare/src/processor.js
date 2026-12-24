import { parseFeed, itemGuid, cleanUrl } from '../../tgcloud/lib/rss.js';
import { generatePost } from '../../tgcloud/lib/llm.js';
import { approvalKeyboard } from '../../tgcloud/lib/format.js';
import { directionSafe, sanitizeHtml, normalizePost } from '../../tgcloud/lib/text.js';
import { explainError } from '../../tgcloud/lib/errors.js';
import { DEFAULTS } from '../../tgcloud/lib/config.js';
import { isStaleItem } from '../../tgcloud/lib/items.js';
import { dedupMetadata, findDuplicate, permanentDedupKeys } from '../../tgcloud/lib/dedup.js';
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
  return providers;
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
  if (item.imageUrl || !item.url) return;
  try {
    const res = await fetch(item.url);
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
    console.warn('og:image lookup failed', { url: item.url, error: e.message });
  }
}

export function shouldPublishDirectly({ item, autoPublish, channelId }) {
  return Boolean(autoPublish && channelId && item.sourceId !== 'forward' && item.importance === 'high');
}

export async function processItem(store, tg, env, item) {
  if (item.status !== 'new') return 'skipped';
  if (item.sourceId !== 'forward') {
    const sources = await store.getSources();
    if (!sources.some((source) => source.id === item.sourceId && source.active !== false)) return 'skipped';
  }
  const providers = llmProvidersFromEnv(env);
  if (providers.length === 0) {
    console.log('no LLM keys configured, leaving item new', { itemId: item.id });
    return 'skipped';
  }
  try {
    const { text, importance, provider, model } = await generatePost({
      fetchFn: (url, opts) => fetch(url, opts),
      providers,
      item: { title: item.title, content: item.content, url: item.url, sourceName: item.sourceName, sourceProfile: item.sourceProfile },
    });
    item.post = normalizePost(text);
    item.importance = importance;
    item.ai = { provider, model, generatedAt: new Date().toISOString() };
    item.error = null;
    await resolveImage(item);
    const channelId = await store.getSetting('channel_id', null);
    const autoPublish = await store.getSetting('auto_publish', DEFAULTS.autoPublish);
    if (shouldPublishDirectly({ item, autoPublish, channelId })) {
      const channelUsername = await resolveChannelUsername(store, tg, channelId);
      const includeSource = await store.getSetting('show_source', true);
      await publishItem(env, tg, channelId, item, channelUsername, includeSource);
      item.status = 'published';
      item.publishedAt = new Date().toISOString();
    } else {
      item.status = 'draft';
      const reason = item.sourceId === 'forward' ? 'Your forward' : `Importance: ${importance}`;
      await notifyAdmins(store, tg, `📝 New draft #${item.id} (${reason})\n\n${item.post}`, approvalKeyboard(item.id));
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

export async function cleanupStaleItems(store, now = Date.now()) {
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
    console.error('stale item cleanup failed', { error: e.message });
  }
  const allSources = await store.getSources();
  const knownSourceIds = new Set(allSources.map((source) => source.id));
  let inactiveCleaned = 0;
  try {
    inactiveCleaned = await cleanupInactiveSourceItems(store, knownSourceIds);
  } catch (e) {
    console.error('inactive source cleanup failed', { error: e.message });
  }
  const sources = allSources.filter((source) => source.type === 'rss' && source.active !== false);
  const stats = { time: new Date().toISOString(), fetched: 0, inserted: 0, processed: 0, cleaned, inactiveCleaned, duplicates: 0, errors: [] };
  const existingItems = await store.listItems();
  const expiredKeys = new Set(typeof store.getExpiredKeys === 'function' ? await store.getExpiredKeys() : []);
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
      console.error('feed fetch failed', { source: source.url, error: e.message });
    }
  }
  const activeSourceIds = new Set(sources.map((source) => source.id));
  const pending = (await store.listItems())
    .filter((item) => item.status === 'new' && (item.sourceId === 'forward' || activeSourceIds.has(item.sourceId)))
    .sort((a, b) => a.id - b.id)
    .slice(0, DEFAULTS.pendingPerScan);
  for (let index = 0; index < pending.length; index += 1) {
    const item = pending[index];
    if (index > 0) await new Promise((resolve) => setTimeout(resolve, DEFAULTS.llmRequestDelayMs));
    const result = await processItem(store, tg, env, item);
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
    await notifyAdmins(store, tg, `📊 Scan report — ${stats.inserted} new, ${stats.processed} processed, ${stats.duplicates} duplicates\n\n${notices.join('\n')}`);
  }

  await store.setSetting('last_scan', stats);
  return stats;
}

export async function scan(store, tg, env) {
  if (typeof store.acquireScanLock !== 'function') return scanUnlocked(store, tg, env);
  const owner = await store.acquireScanLock();
  if (!owner) {
    return { time: new Date().toISOString(), fetched: 0, inserted: 0, processed: 0, cleaned: 0, inactiveCleaned: 0, duplicates: 0, errors: [], skipped: true };
  }
  try {
    return await scanUnlocked(store, tg, env);
  } finally {
    try {
      await store.releaseScanLock(owner);
    } catch (e) {
      console.warn('scan lock release failed', { error: e.message });
    }
  }
}
