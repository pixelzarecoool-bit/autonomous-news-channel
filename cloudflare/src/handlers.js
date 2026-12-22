import { hashText } from '../../tgcloud/lib/rss.js';
import { approvalKeyboard } from '../../tgcloud/lib/format.js';
import { directionSafe, sanitizeHtml } from '../../tgcloud/lib/text.js';
import { publishItem } from './publisher.js';
import { processItem, scan } from './processor.js';
import { setChannel, resolveChannelUsername } from './channel.js';

const HELP = `🗞 ایران لاین | Iran Line News

دستورهای مدیر / Admin commands:
/setup — راه‌اندازی اولیه
(یا یک پست از کانال خودتان را برای ربات فوروارد کنید تا کانال تنظیم شود)
/setchannel <chat_id> — تنظیم کانال مقصد
/addsource <rss_url> [نام] — افزودن منبع RSS
/sourcelist — لیست منابع
/deletesource <id> — حذف منبع
/autopublish <on|off> — انتشار خودکار اخبار مهم
/scan — اجرای فوری اسکن
/queue — صف پیش‌نویس‌ها
/status — وضعیت ربات

کلیدهای API فقط از طریق Cloudflare Secrets تنظیم می‌شوند.`;

async function reply(tg, chatId, text, extra = {}) {
  return tg('sendMessage', { chat_id: chatId, text: directionSafe(sanitizeHtml(text)), ...extra });
}

export async function handleMessage(store, tg, env, message) {
  const text = message.text || '';
  const [raw, ...args] = text.trim().split(/\s+/);
  const command = (raw || '').split('@')[0].toLowerCase();
  const fromId = message.from?.id;
  const adminIds = await store.getSetting('admin_ids', []);
  const admin = fromId != null && adminIds.includes(fromId);

  const isBootstrap = command === '/setup' && adminIds.length === 0;
  if (!admin && !isBootstrap) {
    if (command === '/start' || command === '/help') {
      return reply(tg, message.chat.id, '🔒 این ربات خصوصی است / This bot is private.\nفقط مدیر کانال می‌تواند از آن استفاده کند.');
    }
    return reply(tg, message.chat.id, '⛔ دسترسی مجاز نیست. این ربات فقط برای مدیر کانال است. / Access denied — admin only.');
  }

  if (command === '/start' || command === '/help') return reply(tg, message.chat.id, HELP);

  if (command === '/setup') {
    if (adminIds.length === 0) {
      await store.setSetting('admin_ids', [fromId]);
      await reply(tg, message.chat.id, `✅ شما به‌عنوان مدیر تنظیم شدید (id: ${fromId}).\n\nحالا یک پست از کانال خودتان را فوروارد کنید، سپس /autopublish on`);
    } else if (admin) {
      const channelId = await store.getSetting('channel_id', null);
      await reply(tg, message.chat.id, `مدیر تأیید شد. کانال: ${channelId ?? 'تنظیم نشده'} | منابع: ${(await store.getSources()).length}`);
    } else {
      await reply(tg, message.chat.id, '⛔ ربات قبلاً راه‌اندازی شده است.');
    }
    return;
  }

  if (command === '/status') {
    const all = await store.listItems();
    const count = (s) => all.filter((i) => i.status === s).length;
    const last = await store.getSetting('last_scan', null);
    const sources = await store.getSources();
    const channelId = await store.getSetting('channel_id', null);
    const autoPublish = await store.getSetting('auto_publish', false);
    return reply(tg, message.chat.id, `📊 وضعیت ربات

مدیران: ${adminIds.length}
کانال مقصد: ${channelId ?? '❌ تنظیم نشده'}
منابع RSS: ${sources.length} (${sources.filter((s) => s.active !== false).length} فعال)
انتشار خودکار: ${autoPublish ? '✅ فعال' : '⏸ غیرفعال'}
جدید: ${count('new')} | پیش‌نویس: ${count('draft')} | منتشرشده: ${count('published')}
آخرین اسکن: ${last ? `${last.time} — جدید: ${last.inserted}, خطاها: ${last.errors.length}` : 'هنوز اجرا نشده'}`);
  }

  const origin = message.forward_origin;
  if (origin?.type === 'channel' && origin.chat?.id && admin) {
    const channelId = await store.getSetting('channel_id', null);
    if (channelId === null) {
      await setChannel(store, tg, origin.chat.id);
      await reply(tg, message.chat.id, `✅ کانال مقصد تنظیم شد: ${origin.chat.id}`);
    } else if (channelId === origin.chat.id) {
      await reply(tg, message.chat.id, `این کانال همین حالا تنظیم شده است: ${channelId}`);
    } else {
      await reply(tg, message.chat.id, `کانال فعلی: ${channelId}\nبرای تغییر: /setchannel ${origin.chat.id}`);
    }
    return;
  }

  if (origin) {
    const text = message.text || message.caption || '';
    const hasPhoto = Array.isArray(message.photo) && message.photo.length > 0;
    if (!text.trim()) {
      return reply(tg, message.chat.id, hasPhoto ? 'لطفاً برای عکس، کپشن یا متن خبر را هم فوروارد کنید.' : 'لطفاً پست‌های متنی را فوروارد کنید.');
    }
    const originKey = `${origin.type}:${origin.chat?.id ?? origin.from?.id ?? 'unknown'}:${origin.message_id ?? message.message_id}`;
    const guid = `fwd:${hashText(originKey)}`;
    if (await store.getItemByGuid(guid)) return reply(tg, message.chat.id, '🔁 این پست قبلاً ثبت شده بود.');
    const item = await store.createItem({
      guid,
      sourceId: 'forward',
      sourceName: origin.chat?.title || origin.sender_chat?.title || 'Forwarded message',
      title: text.split('\n')[0].slice(0, 120),
      url: null,
      content: text.slice(0, 3000),
      imageUrl: null,
      photoFileId: hasPhoto ? message.photo[message.photo.length - 1].file_id : null,
      status: 'new',
      retries: 0,
      createdAt: new Date().toISOString(),
    });
    await processItem(store, tg, env, item);
    return reply(tg, message.chat.id, '📥 دریافت شد و پردازش شد. نتیجه در /queue یا کانال می‌آید.');
  }

  const adminCommands = ['/setchannel', '/setusername', '/source', '/addsource', '/sourcelist', '/deletesource', '/autopublish', '/scan', '/queue'];
  if (adminCommands.includes(command)) {
    if (!admin) return reply(tg, message.chat.id, '⛔ این دستور فقط برای مدیر ربات است.');
    switch (command) {
      case '/setchannel': {
        const id = Number(args[0]);
        if (!Number.isInteger(id)) return reply(tg, message.chat.id, 'کاربرد: /setchannel <chat_id>');
        await setChannel(store, tg, id);
        return reply(tg, message.chat.id, `✅ کانال مقصد تنظیم شد: ${id}`);
      }
      case '/setusername': {
        const current = await store.getSetting('channel_username', null);
        if (!args[0]) {
          return reply(tg, message.chat.id, `امضای فعلی: ${current ?? 'تنظیم نشده'}\nکاربرد: /setusername @username یا /setusername off`);
        }
        if (args[0].toLowerCase() === 'off') {
          await store.setSetting('channel_username', null);
          return reply(tg, message.chat.id, '✅ امضای کانال پاک شد.');
        }
        const username = args[0].startsWith('@') ? args[0] : `@${args[0]}`;
        await store.setSetting('channel_username', username);
        return reply(tg, message.chat.id, `✅ امضای کانال تنظیم شد: ${username}`);
      }
      case '/source': {
        const current = await store.getSetting('show_source', true);
        const mode = (args[0] || '').toLowerCase();
        if (!['on', 'off'].includes(mode)) {
          return reply(tg, message.chat.id, `وضعیت نمایش منبع: ${current ? 'روشن' : 'خاموش'}\nکاربرد: /source <on|off>`);
        }
        await store.setSetting('show_source', mode === 'on');
        return reply(tg, message.chat.id, mode === 'on' ? '✅ نام منبع در پست‌ها نمایش داده می‌شود.' : '⏸ نام منبع در پست‌ها مخفی شد.');
      }
      case '/addsource': {
        const url = args[0];
        if (!url || !/^https?:\/\//i.test(url)) return reply(tg, message.chat.id, 'کاربرد: /addsource <rss_url> [نام]');
        const sources = await store.getSources();
        if (sources.some((s) => s.url === url)) return reply(tg, message.chat.id, 'این منبع قبلاً اضافه شده است.');
        const name = args.slice(1).join(' ') || new URL(url).hostname;
        sources.push({ id: hashText(url), type: 'rss', url, name, active: true });
        await store.setSources(sources);
        return reply(tg, message.chat.id, `✅ منبع اضافه شد: ${name}`);
      }
      case '/sourcelist': {
        const sources = await store.getSources();
        if (sources.length === 0) return reply(tg, message.chat.id, 'هنوز منبعی اضافه نشده.');
        const lines = sources.map((s, i) => `${i + 1}. ${s.active !== false ? '✅' : '⛔'} ${s.name}\n   id: ${s.id}\n   ${s.url}`);
        return reply(tg, message.chat.id, `منابع (${sources.length}):\n\n${lines.join('\n\n')}`);
      }
      case '/deletesource': {
        const sources = await store.getSources();
        const next = sources.filter((s) => s.id !== args[0]);
        if (next.length === sources.length) return reply(tg, message.chat.id, 'منبعی با این id پیدا نشد. /sourcelist را ببینید.');
        await store.setSources(next);
        return reply(tg, message.chat.id, '✅ منبع حذف شد.');
      }
      case '/autopublish': {
        const mode = (args[0] || '').toLowerCase();
        if (!['on', 'off'].includes(mode)) return reply(tg, message.chat.id, 'کاربرد: /autopublish <on|off>');
        await store.setSetting('auto_publish', mode === 'on');
        return reply(tg, message.chat.id, mode === 'on'
          ? '✅ انتشار خودکار فعال شد. اخبار مهم مستقیم منتشر می‌شوند؛ بقیه برای تأیید شما می‌آیند.'
          : '⏸ انتشار خودکار غیرفعال شد. همه پیش‌نویس‌ها برای تأیید شما می‌آیند.');
      }
      case '/scan': {
        const stats = await scan(store, tg, env);
        return reply(tg, message.chat.id, `✅ اسکن انجام شد: ${stats.inserted} خبر جدید، ${stats.processed} پردازش‌شده، ${stats.errors.length} خطا.`);
      }
      case '/queue': {
        const drafts = (await store.listItems()).filter((i) => i.status === 'draft').sort((a, b) => b.id - a.id).slice(0, 5);
        if (drafts.length === 0) return reply(tg, message.chat.id, '📭 صف پیش‌نویس خالی است.');
        for (const item of drafts) {
          await reply(tg, message.chat.id, `📝 پیش‌نویس #${item.id} — ${item.title}\n\n${item.post || ''}`, { reply_markup: approvalKeyboard(item.id) });
        }
        return;
      }
    }
  }

  return reply(tg, message.chat.id, `دستور شناخته نشد.\n${HELP}`);
}

export async function handleCallback(store, tg, env, query) {
  const answer = (text) => tg('answerCallbackQuery', { callback_query_id: query.id, text });
  const adminIds = await store.getSetting('admin_ids', []);
  if (!adminIds.includes(query.from?.id)) return answer('⛔ Access denied');
  const [action, rawId] = String(query.data || '').split(':');
  const itemId = Number(rawId);
  if (!['approve', 'reject'].includes(action) || !Number.isInteger(itemId)) return answer('Invalid action');
  const item = await store.getItemById(itemId);
  if (!item) return answer('Item not found');
  if (action === 'reject') {
    item.status = 'rejected';
    await store.updateItem(item);
    return answer(`❌ پیش‌نویس #${itemId} رد شد`);
  }
  if (item.status === 'published') return answer('✅ این خبر قبلاً منتشر شده است.');
  const channelId = await store.getSetting('channel_id', null);
  if (channelId === null) return answer('❌ ابتدا کانال را تنظیم کنید');
  const channelUsername = await resolveChannelUsername(store, tg, channelId);
  const includeSource = await store.getSetting('show_source', true);
  try {
    await publishItem(env, tg, channelId, item, channelUsername, includeSource);
    item.status = 'published';
    item.publishedAt = new Date().toISOString();
    await store.updateItem(item);
    await answer(`✅ پیش‌نویس #${itemId} در کانال منتشر شد`);
  } catch (e) {
    await answer(`❌ انتشار ناموفق: ${String(e.message || e).slice(0, 180)}`);
  }
}
