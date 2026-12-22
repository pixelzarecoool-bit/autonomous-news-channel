import { parseFeed, itemGuid, cleanUrl } from '../../tgcloud/lib/rss.js';
import { generatePost } from '../../tgcloud/lib/llm.js';
import { approvalKeyboard } from '../../tgcloud/lib/format.js';
import { directionSafe, sanitizeHtml, normalizePost } from '../../tgcloud/lib/text.js';
import { DEFAULTS } from '../../tgcloud/lib/config.js';
import { publishItem } from './publisher.js';
import { resolveChannelUsername } from './channel.js';

function llmProvidersFromEnv(env) {
  const providers = [];
  if (env.GROQ_API_KEY) providers.push({ id: 'groq', provider: 'groq', apiKey: env.GROQ_API_KEY, model: env.GROQ_MODEL || null });
  if (env.GEMINI_API_KEY) providers.push({ id: 'gemini', provider: 'gemini', apiKey: env.GEMINI_API_KEY, model: env.GEMINI_MODEL || null });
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
  if (item.status !== 'new') return;
  const providers = llmProvidersFromEnv(env);
  if (providers.length === 0) {
    console.log('no LLM keys configured, leaving item new', { itemId: item.id });
    return;
  }
  try {
    const { text, importance } = await generatePost({
      fetchFn: (url, opts) => fetch(url, opts),
      providers,
      item: { title: item.title, content: item.content, url: item.url, sourceName: item.sourceName, sourceProfile: item.sourceProfile },
    });
    item.post = normalizePost(text);
    item.importance = importance;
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
      const reason = item.sourceId === 'forward' ? 'فوروارد شما' : `اهمیت: ${importance === 'high' ? 'زیاد' : 'کم'}`;
      await notifyAdmins(store, tg, `📝 پیش‌نویس جدید #${item.id} (${reason})\n\n${item.post}`, approvalKeyboard(item.id));
    }
  } catch (e) {
    item.retries = (item.retries || 0) + 1;
    item.error = String(e.message || e).slice(0, 500);
    if (item.retries >= DEFAULTS.maxRetries) item.status = 'failed';
    console.error('process failed', { itemId: item.id, error: e.message });
  }
  await store.updateItem(item);
}

export async function scan(store, tg, env) {
  const stats = { time: new Date().toISOString(), fetched: 0, inserted: 0, processed: 0, errors: [] };
  const sources = (await store.getSources()).filter((s) => s.type === 'rss' && s.active !== false);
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
          title: (feedItem.title || '(untitled)').slice(0, 500),
          url: cleanUrl(feedItem.link),
          content: feedItem.content || '',
          imageUrl: feedItem.image || null,
          status: 'new',
          retries: 0,
          createdAt: new Date().toISOString(),
        });
        stats.inserted += 1;
      }
    } catch (e) {
      stats.errors.push(`${source.name || source.url}: ${e.message}`);
      console.error('feed fetch failed', { source: source.url, error: e.message });
    }
  }
  const pending = (await store.listItems())
    .filter((i) => i.status === 'new')
    .sort((a, b) => a.id - b.id)
    .slice(0, DEFAULTS.pendingPerScan);
  for (const item of pending) {
    await processItem(store, tg, env, item);
    if (item.status !== 'new') stats.processed += 1;
  }
  await store.setSetting('last_scan', stats);
  return stats;
}
