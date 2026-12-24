import { fetch } from 'sdk';
import db, { eq } from 'sdk/db';
import { items } from '../schema.js';
import { getSetting, getSources } from '../lib/settings.js';
import { generatePost } from '../lib/llm.js';
import { publishItem } from '../lib/publisher.js';
import { notifyAdmins } from '../lib/admin.js';
import { approvalKeyboard } from '../lib/format.js';
import { DEFAULTS } from '../lib/config.js';

export default async function (input, ctx) {
  const item = await db.select().from(items).where(eq(items.id, input.itemId)).get();
  if (!item || item.status !== 'new') return;
  if (item.sourceId !== 'forward') {
    const sources = await getSources();
    if (!sources.some((source) => source.id === item.sourceId && source.active !== false)) return;
  }
  const providers = await getSetting('llm_providers', []);
  if (!Array.isArray(providers) || providers.length === 0) {
    console.warn('process skipped: no LLM keys configured', { itemId: item.id });
    return;
  }
  try {
    const { text, importance, provider, model } = await generatePost({
      fetchFn: fetch,
      providers,
      item: { title: item.title, content: item.content, url: item.url, sourceName: item.raw?.sourceName },
    });
    const channelId = await getSetting('channel_id', null);
    const autoPublish = await getSetting('auto_publish', DEFAULTS.autoPublish);
    const isForward = item.sourceId === 'forward';
    const raw = { ...item.raw, ai: { provider, model, generatedAt: new Date().toISOString() } };
    const publishDirectly = autoPublish && channelId !== null && !isForward && importance === 'high';
    if (publishDirectly) {
      await publishItem({ ...item, post: text }, { channelId });
      await db.update(items)
        .set({ post: text, status: 'published', publishedAt: new Date(), error: null, raw })
        .where(eq(items.id, item.id))
        .run();
    } else {
      await db.update(items)
        .set({ post: text, status: 'draft', error: null, raw })
        .where(eq(items.id, item.id))
        .run();
      const reason = isForward ? 'فوروارد شما' : `اهمیت: ${importance === 'high' ? 'زیاد' : 'کم'}`;
      await notifyAdmins(`📝 پیش‌نویس جدید #${item.id} (${reason})\n\n${text}`, approvalKeyboard(item.id));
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
