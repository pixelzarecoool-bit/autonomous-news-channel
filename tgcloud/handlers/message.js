import { api, tasks } from 'sdk';
import db, { eq, desc } from 'sdk/db';
import { items } from '../schema.js';
import { getSetting, setSetting, getSources } from '../lib/settings.js';
import { getAdminIds, isAdmin } from '../lib/admin.js';
import { PROVIDERS, maskKey } from '../lib/config.js';
import { hashText } from '../lib/rss.js';
import { approvalKeyboard } from '../lib/format.js';
import { dedupMetadata, findDuplicate, permanentDedupKeys } from '../lib/dedup.js';

const HELP = `🗞 autonomous-news-channel

دستیار خودکار کانال خبری شما روی Telegram Serverless.
Your autonomous news channel bot, running free on Telegram Serverless.

دستورهای مدیر / Admin commands:
/setup — راه‌اندازی اولیه / bootstrap admin
/setchannel <chat_id> — تنظیم کانال مقصد
(یا کافی است یک پست از کانال خودتان را برای ربات فوروارد کنید)
/addsource <rss_url> [نام] — افزودن منبع RSS
/sourcelist — لیست منابع
/deletesource <id> — حذف منبع
/addkey <groq|gemini|openrouter|custom> <api_key> [model] [base_url] — افزودن کلید هوش مصنوعی
/keys — لیست کلیدها (ماسک‌شده)
/deletekey <id> — حذف کلید
/autopublish <on|off> — انتشار خودکار
/scan — اجرای فوری اسکن منابع
/queue — صف پیش‌نویس‌ها برای تأیید
/status — وضعیت ربات

کانال‌های تلگرامی بدون RSS: هر پست را برای ربات فوروارد کنید تا به صف پیش‌نویس اضافه شود.`;

function parseCommand(text) {
  const [raw, ...args] = (text || '').trim().split(/\s+/);
  return { command: (raw || '').split('@')[0].toLowerCase(), args };
}

async function reply(message, text, extra = {}) {
  return api.sendMessage({ chat_id: message.chat.id, text, ...extra });
}

async function requireAdmin(message) {
  if (await isAdmin(message.from?.id)) return true;
  await reply(message, '⛔ این دستور فقط برای مدیر ربات است. / Access restricted to the bot admin.');
  return false;
}

async function handleSetup(message) {
  const existing = await getSetting('admin_ids', null);
  const tgId = message.from?.id;
  if (existing === null) {
    await setSetting('admin_ids', [tgId]);
    await reply(message, `✅ راه‌اندازی کامل شد. شما به‌عنوان مدیر تنظیم شدید (id: ${tgId}).\n\nحالا:\n1) یک پست از کانال خودتان را برای ربات فوروارد کنید تا کانال تنظیم شود\n2) /addkey groq <api_key>\n3) /addsource <rss_url>\n4) /autopublish on`);
    return;
  }
  if (existing.includes(tgId)) {
    const channelId = await getSetting('channel_id', null);
    const sources = await getSources();
    const providers = await getSetting('llm_providers', []);
    await reply(message, `مدیر تأیید شد.\nکانال: ${channelId ?? 'تنظیم نشده'}\nمنابع: ${sources.length} | کلیدهای AI: ${providers.length}`);
    return;
  }
  await reply(message, '⛔ ربات قبلاً راه‌اندازی شده و فقط مدیر می‌تواند تنظیمات را ببیند.');
}

async function handleSetChannel(message, args) {
  const id = Number(args[0]);
  if (!Number.isInteger(id)) {
    await reply(message, 'کاربرد: /setchannel <chat_id> — مثال: /setchannel -1001234567890');
    return;
  }
  await setSetting('channel_id', id);
  await reply(message, `✅ کانال مقصد تنظیم شد: ${id}`);
}

async function handleAddSource(message, args) {
  const url = args[0];
  if (!url || !/^https?:\/\//i.test(url)) {
    await reply(message, 'کاربرد: /addsource <rss_url> [نام منبع]');
    return;
  }
  const name = args.slice(1).join(' ') || new URL(url).hostname;
  const sources = await getSources();
  if (sources.some((s) => s.url === url)) {
    await reply(message, 'این منبع قبلاً اضافه شده است.');
    return;
  }
  sources.push({ id: hashText(url), type: 'rss', url, name, active: true });
  await setSetting('sources', sources);
  await reply(message, `✅ منبع اضافه شد: ${name}\nid: ${hashText(url)}`);
}

async function handleSourceList(message) {
  const sources = await getSources();
  if (sources.length === 0) {
    await reply(message, 'هنوز منبعی اضافه نشده. با /addsource <rss_url> شروع کنید.');
    return;
  }
  const lines = sources.map((s, i) => `${i + 1}. ${s.active ? '✅' : '⛔'} ${s.name}\n   id: ${s.id}\n   ${s.url}`);
  await reply(message, `منابع (${sources.length}):\n\n${lines.join('\n\n')}`);
}

async function handleDeleteSource(message, args) {
  const id = args[0];
  const sources = await getSources();
  const next = sources.filter((s) => s.id !== id);
  if (next.length === sources.length) {
    await reply(message, 'منبعی با این id پیدا نشد. /sourcelist را ببینید.');
    return;
  }
  await setSetting('sources', next);
  const queued = await db.select().from(items).where(eq(items.sourceId, id)).all();
  let removed = 0;
  for (const item of queued) {
    if (item.status === 'published') continue;
    for (const key of permanentDedupKeys(item)) await setSetting(`expired:${key}`, true);
    await db.delete(items).where(eq(items.id, item.id)).run();
    removed += 1;
  }
  await reply(message, `✅ منبع حذف شد. ${removed} آیتم در صف حذف شد.`);
}

async function handleAddKey(message, args) {
  const [provider, apiKey, model, baseUrl] = args;
  if (!provider || !apiKey) {
    await reply(message, 'کاربرد: /addkey <groq|gemini|openrouter|custom> <api_key> [model] [base_url]');
    return;
  }
  if (!PROVIDERS[provider]) {
    await reply(message, `ارائه‌دهنده ناشناخته: ${provider}. گزینه‌ها: ${Object.keys(PROVIDERS).join(', ')}`);
    return;
  }
  const providers = await getSetting('llm_providers', []);
  providers.push({ id: hashText(`${provider}:${apiKey}`), provider, apiKey, model: model || null, baseUrl: baseUrl || null });
  await setSetting('llm_providers', providers);
  await reply(message, `✅ کلید ${PROVIDERS[provider].name} اضافه شد (${maskKey(apiKey)}).\nترتیب استفاده: fallback — اگر کلید اول خطا دهد، کلید بعدی امتحان می‌شود.`);
}

async function handleKeys(message) {
  const providers = await getSetting('llm_providers', []);
  if (providers.length === 0) {
    await reply(message, 'هنوز کلیدی اضافه نشده. با /addkey groq <api_key> شروع کنید.');
    return;
  }
  const lines = providers.map((p, i) => `${i + 1}. ${p.id}\n   ${PROVIDERS[p.provider]?.name || p.provider} — ${maskKey(p.apiKey)}${p.model ? ` — model: ${p.model}` : ''}`);
  await reply(message, `کلیدهای AI (${providers.length}):\n\n${lines.join('\n\n')}`);
}

async function handleDeleteKey(message, args) {
  const id = args[0];
  const providers = await getSetting('llm_providers', []);
  const next = providers.filter((p) => p.id !== id);
  if (next.length === providers.length) {
    await reply(message, 'کلیدی با این id پیدا نشد. /keys را ببینید.');
    return;
  }
  await setSetting('llm_providers', next);
  await reply(message, '✅ کلید حذف شد.');
}

async function handleAutoPublish(message, args) {
  const mode = (args[0] || '').toLowerCase();
  if (!['on', 'off'].includes(mode)) {
    await reply(message, 'کاربرد: /autopublish <on|off>');
    return;
  }
  await setSetting('auto_publish', mode === 'on');
  await reply(message, mode === 'on'
    ? '✅ انتشار خودکار فعال شد. خبرها مستقیم در کانال منتشر می‌شوند.'
    : '⏸ انتشار خودکار غیرفعال شد. پیش‌نویس‌ها برای تأیید شما در /queue می‌آیند.');
}

async function handleScan(message) {
  await tasks.enqueue('scan', {});
  await reply(message, '⏳ اسکن منابع در صف قرار گرفت. نتیجه در /status قابل مشاهده است.');
}

async function handleQueue(message) {
  const sources = await getSources();
  const activeSourceIds = new Set(sources.filter((source) => source.active !== false).map((source) => source.id));
  const drafts = (await db.select().from(items)
    .where(eq(items.status, 'draft'))
    .orderBy(desc(items.id))
    .all())
    .filter((item) => item.sourceId === 'forward' || activeSourceIds.has(item.sourceId))
    .slice(0, 5);
  if (drafts.length === 0) {
    await reply(message, '📭 صف پیش‌نویس خالی است.');
    return;
  }
  for (const item of drafts) {
    await reply(message, `📝 پیش‌نویس #${item.id} — ${item.title}\n\n${item.post || ''}`, { reply_markup: approvalKeyboard(item.id) });
  }
}

async function handleStatus(message) {
  const [channelId, sources, providers, autoPublish, lastScan, admins] = await Promise.all([
    getSetting('channel_id', null),
    getSources(),
    getSetting('llm_providers', []),
    getSetting('auto_publish', false),
    getSetting('last_scan', null),
    getAdminIds(),
  ]);
  const pending = await db.$count(items, eq(items.status, 'new'));
  const drafts = await db.$count(items, eq(items.status, 'draft'));
  const published = await db.$count(items, eq(items.status, 'published'));
  await reply(message, `📊 وضعیت ربات

مدیران: ${admins.length}
کانال مقصد: ${channelId ?? '❌ تنظیم نشده'}
منابع RSS: ${sources.length} (${sources.filter((s) => s.active).length} فعال)
کلیدهای AI: ${providers.length}
انتشار خودکار: ${autoPublish ? '✅ فعال' : '⏸ غیرفعال'}
در انتظار پردازش: ${pending} | پیش‌نویس: ${drafts} | منتشرشده: ${published}
آخرین اسکن: ${lastScan ? `${lastScan.time} — جدید: ${lastScan.new}, خطاها: ${lastScan.errors?.length ?? 0}` : 'هنوز اجرا نشده'}`);
}

async function handleChannelForward(message, origin) {
  if (!(await isAdmin(message.from?.id))) return false;
  const chatId = origin.chat?.id;
  if (!chatId) return false;
  const current = await getSetting('channel_id', null);
  if (current === null) {
    await setSetting('channel_id', chatId);
    await reply(message, `✅ کانال مقصد از روی پست فورواردشده تشخیص داده و تنظیم شد: ${chatId}`);
  } else if (current === chatId) {
    await reply(message, `این کانال همین حالا هم به‌عنوان کانال مقصد تنظیم شده است: ${chatId}`);
  } else {
    await reply(message, `کانال فعلی: ${current}\nبرای تغییر: /setchannel ${chatId}`);
  }
  return true;
}

async function handleNewsForward(message, origin) {
  const text = message.text || message.caption || '';
  const hasPhoto = Array.isArray(message.photo) && message.photo.length > 0;
  if (!text.trim()) {
    await reply(message, hasPhoto ? 'لطفاً برای عکس، کپشن یا متن خبر را هم فوروارد کنید.' : 'لطفاً پست‌های متنی را فوروارد کنید.');
    return;
  }
  const originKey = `${origin.type}:${origin.chat?.id ?? origin.from?.id ?? 'unknown'}:${origin.message_id ?? message.message_id}`;
  const guid = `fwd:${hashText(originKey)}`;
  const title = text.split('\n')[0].slice(0, 120);
  const candidate = {
    sourceId: 'forward',
    guid,
    title,
    url: null,
    content: text.slice(0, 3000),
    status: 'new',
    raw: {
      sourceName: origin.chat?.title || origin.sender_chat?.title || 'Forwarded message',
      photoFileId: hasPhoto ? message.photo[message.photo.length - 1].file_id : null,
    },
  };
  candidate.dedup = dedupMetadata(candidate);
  candidate.raw.dedup = candidate.dedup;
  const duplicate = findDuplicate(candidate, await db.select().from(items).all());
  if (duplicate) {
    await setSetting(`expired:${guid}`, true);
    await reply(message, '🔁 این خبر قبلاً ثبت شده بود.');
    return;
  }
  const rows = await db.insert(items)
    .values({
      sourceId: candidate.sourceId,
      guid: candidate.guid,
      title: candidate.title,
      url: candidate.url,
      content: candidate.content,
      status: candidate.status,
      raw: candidate.raw,
    })
    .onConflictDoNothing({ target: items.guid })
    .returning({ id: items.id })
    .run();
  if (rows.length === 0) {
    await reply(message, '🔁 این پست قبلاً ثبت شده بود.');
    return;
  }
  await tasks.enqueue('process', { itemId: rows[0].id });
  await reply(message, '📥 دریافت شد و به صف پردازش اضافه شد. نتیجه در /queue (حالت تأیید دستی) یا کانال (حالت خودکار) می‌آید.');
}

export default async function (message, ctx) {
  const text = message.text || '';
  const { command, args } = parseCommand(text);

  if (command === '/start' || command === '/help') {
    await reply(message, HELP);
    return;
  }
  if (command === '/setup') {
    await handleSetup(message);
    return;
  }
  if (command === '/status') {
    await handleStatus(message);
    return;
  }

  const origin = message.forward_origin;
  if (origin?.type === 'channel' && origin.chat?.id) {
    const handled = await handleChannelForward(message, origin);
    if (handled) return;
  }
  if (origin) {
    await handleNewsForward(message, origin);
    return;
  }

  const adminCommands = [
    '/setchannel', '/addsource', '/sourcelist', '/deletesource',
    '/addkey', '/keys', '/deletekey', '/autopublish', '/scan', '/queue',
  ];
  if (adminCommands.includes(command)) {
    if (!(await requireAdmin(message))) return;
    switch (command) {
      case '/setchannel': return handleSetChannel(message, args);
      case '/addsource': return handleAddSource(message, args);
      case '/sourcelist': return handleSourceList(message);
      case '/deletesource': return handleDeleteSource(message, args);
      case '/addkey': return handleAddKey(message, args);
      case '/keys': return handleKeys(message);
      case '/deletekey': return handleDeleteKey(message, args);
      case '/autopublish': return handleAutoPublish(message, args);
      case '/scan': return handleScan(message);
      case '/queue': return handleQueue(message);
    }
  }

  await reply(message, `دستور شناخته نشد.\n${HELP}`);
}
