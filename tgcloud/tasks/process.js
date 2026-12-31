import { fetch } from 'sdk';
import db, { eq } from 'sdk/db';
import { items } from '../schema.js';
import { getSetting, getSources } from '../lib/settings.js';
import { generatePost } from '../lib/llm.js';
import { publishItem } from '../lib/publisher.js';
import { notifyAdmins } from '../lib/admin.js';
import { approvalKeyboard, normalizeUrgentPost, normalizeShortPost, normalizeSecondaryPost, postStyleForItem } from '../lib/format.js';
import { normalizePost } from '../lib/text.js';
import { classifyPostStyle } from '../lib/sourcePolicy.js';
import { DEFAULTS } from '../lib/config.js';

export default async function (input, ctx) {
  const item = await db.select().from(items).where(eq(items.id, input.itemId)).get();
  if (!item || item.status !== 'new') return;
  const sources = await getSources();
  const source = item.sourceId === 'forward' ? null : sources.find((entry) => entry.id === item.sourceId && entry.active !== false);
  if (item.sourceId !== 'forward' && !source) return;
  const providers = await getSetting('llm_providers', []);
  if (!Array.isArray(providers) || providers.length === 0) {
    console.warn('process skipped: no LLM keys configured', { itemId: item.id });
    return;
  }
  const isForward = item.sourceId === 'forward';
  const postStyle = item.raw?.postStyle || (isForward
    ? postStyleForItem({ ...item, urgent: item.raw?.urgent })
    : classifyPostStyle({ title: item.title, content: item.content, contentLineCount: item.raw?.contentLineCount }, source));
  try {
    const { text, importance, provider, model } = await generatePost({
      fetchFn: fetch,
      providers,
      item: { title: item.title, content: item.content, url: item.url, sourceName: item.raw?.sourceName, sourceProfile: item.raw?.sourceProfile, urgent: item.raw?.urgent, postStyle },
    });
    const normalized = postStyle === 'urgent' || postStyle === 'rumor'
      ? normalizeUrgentPost(text, postStyle === 'rumor' ? 'rumor' : 'report')
      : postStyle === 'short'
        ? normalizeShortPost(text)
        : postStyle === 'secondary'
          ? normalizeSecondaryPost(text)
          : normalizePost(text);
    const channelId = await getSetting('channel_id', null);
    const autoPublish = await getSetting('auto_publish', DEFAULTS.autoPublish);
    const raw = { ...item.raw, postStyle, ai: { provider, model, generatedAt: new Date().toISOString() } };
    if (postStyle === 'urgent') raw.urgent = { type: 'report' };
    else if (postStyle === 'rumor') raw.urgent = { type: 'rumor' };
    else if (!isForward) delete raw.urgent;
    const publishDirectly = autoPublish && channelId !== null && !isForward && importance === 'high';
    if (publishDirectly) {
      await publishItem({ ...item, post: normalized, raw }, { channelId });
      await db.update(items)
        .set({ post: normalized, status: 'published', publishedAt: new Date(), error: null, raw })
        .where(eq(items.id, item.id))
        .run();
    } else {
      await db.update(items)
        .set({ post: normalized, status: 'draft', error: null, raw })
        .where(eq(items.id, item.id))
        .run();
      const reason = isForward ? 'فوروارد شما' : `اهمیت: ${importance === 'high' ? 'زیاد' : 'کم'}`;
      await notifyAdmins(`📝 پیش‌نویس جدید #${item.id} (${reason})\n\n${normalized}`, approvalKeyboard(item.id));
    }
  } catch (e) {
    const retries = item.retries + 1;
    await db.update(items)
      .set({
        retries,
        status: retries >= DEFAULTS.maxRetries ? 'failed' : 'new',
        error: String(e.message || e).slice(0, 500),
      })
      .where(eq(items.id, item.id))
      .run();
    console.error('process failed', { itemId: item.id, error: e.message });
  }
}
