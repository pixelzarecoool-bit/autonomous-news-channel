import { api } from 'sdk';
import db, { eq } from 'sdk/db';
import { items } from '../schema.js';
import { getSetting, getSources } from '../lib/settings.js';
import { isAdmin } from '../lib/admin.js';
import { publishItem } from '../lib/publisher.js';

export default async function (query, ctx) {
  const answer = (text) => api.answerCallbackQuery({ callback_query_id: query.id, text });
  if (!(await isAdmin(query.from?.id))) {
    await answer('⛔ Access denied');
    return;
  }
  const [action, rawId] = String(query.data || '').split(':');
  const itemId = Number(rawId);
  if (!['approve', 'reject'].includes(action) || !Number.isInteger(itemId)) {
    await answer('Invalid action');
    return;
  }
  const item = await db.select().from(items).where(eq(items.id, itemId)).get();
  if (!item) {
    await answer('Item not found');
    return;
  }
  if (action === 'reject') {
    await db.update(items).set({ status: 'rejected' }).where(eq(items.id, itemId)).run();
    await answer(`❌ پیش‌نویس #${itemId} رد شد`);
    return;
  }
  if (item.status === 'published') {
    await answer('✅ این خبر قبلاً منتشر شده است.');
    return;
  }
  if (item.sourceId !== 'forward') {
    const sources = await getSources();
    if (!sources.some((source) => source.id === item.sourceId && source.active !== false)) {
      await answer('❌ این منبع دیگر فعال نیست');
      return;
    }
  }
  const channelId = await getSetting('channel_id', null);
  if (channelId === null) {
    await answer('❌ ابتدا کانال مقصد را تنظیم کنید (/setchannel)');
    return;
  }
  try {
    await publishItem(item, { channelId });
    await db.update(items)
      .set({ status: 'published', publishedAt: new Date(), error: null })
      .where(eq(items.id, itemId))
      .run();
    await answer(`✅ پیش‌نویس #${itemId} در کانال منتشر شد`);
  } catch (e) {
    await answer(`❌ انتشار ناموفق: ${String(e.message || e).slice(0, 180)}`);
  }
}
