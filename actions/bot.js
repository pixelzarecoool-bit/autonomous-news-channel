import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseFeed, itemGuid, hashText, cleanUrl } from '../tgcloud/lib/rss.js';
import { buildPostText, approvalKeyboard } from '../tgcloud/lib/format.js';
import { directionSafe, sanitizeHtml, normalizePost } from '../tgcloud/lib/text.js';
import { generatePost } from '../tgcloud/lib/llm.js';
import { DEFAULT_SOURCES, DEFAULTS, mergeSources } from '../tgcloud/lib/config.js';

const STATE_PATH = process.env.STATE_PATH || 'state/state.json';
const DRY_RUN = process.env.DRY_RUN === '1';
const TOKEN = process.env.TELEGRAM_BOT_TOKEN || '';

const HELP = `🗞 autonomous-news-channel (GitHub Actions edition)

دستورهای مدیر / Admin commands:
/setup — راه‌اندازی اولیه / bootstrap admin
(یا یک پست از کانال خودتان را برای ربات فوروارد کنید تا کانال تنظیم شود)
/setchannel <chat_id> — تنظیم کانال مقصد
/addsource <rss_url> [نام] — افزودن منبع RSS
/sourcelist — لیست منابع
/deletesource <id> — حذف منبع
/autopublish <on|off> — انتشار خودکار اخبار مهم
/scan — اجرای فوری اسکن
/queue — صف پیش‌نویس‌ها
/status — وضعیت ربات

کلیدهای API فقط از طریق GitHub Secrets تنظیم می‌شوند (نه در چت).`;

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
    lastScan: null,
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
  if (process.env.GROQ_API_KEY) providers.push({ id: 'groq', provider: 'groq', apiKey: process.env.GROQ_API_KEY, model: process.env.GROQ_MODEL || null });
  if (process.env.GEMINI_API_KEY) providers.push({ id: 'gemini', provider: 'gemini', apiKey: process.env.GEMINI_API_KEY, model: process.env.GEMINI_MODEL || null });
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
  if (item.status !== 'new') return;
  const providers = llmProvidersFromEnv();
  if (providers.length === 0) {
    console.log('no LLM keys configured, leaving item new', { itemId: item.id });
    return;
  }
  try {
    const { text, importance } = await generatePost({
      fetchFn: (url, opts) => fetch(url, opts),
      providers,
      item: { title: item.title, content: item.content, url: item.url, sourceName: item.sourceName },
    });
    item.post = normalizePost(text);
    item.importance = importance;
    item.error = null;
    if (shouldPublishDirectly({ item, autoPublish: state.autoPublish, channelId: state.channelId })) {
      item.status = 'published';
      item.publishedAt = new Date().toISOString();
      await publishItem(state, item);
    } else {
      item.status = 'draft';
      const reason = item.sourceId === 'forward' ? 'فوروارد شما' : `اهمیت: ${importance === 'high' ? 'زیاد' : 'کم'}`;
      await notifyAdmins(state, `📝 پیش‌نویس جدید #${item.id} (${reason})\n\n${text}`, approvalKeyboard(item.id));
    }
  } catch (e) {
    item.retries += 1;
    item.error = String(e.message || e).slice(0, 500);
    if (item.retries >= DEFAULTS.maxRetries) item.status = 'failed';
    console.error('process failed', { itemId: item.id, error: e.message });
  }
}

async function scan(state) {
  const stats = { time: new Date().toISOString(), fetched: 0, inserted: 0, processed: 0, errors: [] };
  const active = state.sources.filter((s) => s.type === 'rss' && s.active !== false);
  for (const source of active) {
    try {
      const res = await fetch(source.url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const xml = await res.text();
      const feedItems = parseFeed(xml, { limit: DEFAULTS.feedItemLimit });
      stats.fetched += feedItems.length;
      for (const item of feedItems) {
        const guid = itemGuid(item, source.id);
        if (state.items[guid]) continue;
        const id = state.nextItemId++;
        state.items[guid] = {
          id,
          guid,
          sourceId: source.id,
          sourceName: source.name,
          sourceLabel: source.label || source.name,
          sourceProfile: source.profile || null,
          title: (item.title || '(untitled)').slice(0, 500),
          url: cleanUrl(item.link),
          content: item.content || '',
          imageUrl: item.image || null,
          status: 'new',
          retries: 0,
          createdAt: new Date().toISOString(),
        };
        stats.inserted += 1;
      }
    } catch (e) {
      stats.errors.push(`${source.name || source.url}: ${e.message}`);
      console.error('feed fetch failed', { source: source.url, error: e.message });
    }
  }
  const pending = Object.values(state.items)
    .filter((i) => i.status === 'new')
    .sort((a, b) => a.id - b.id)
    .slice(0, DEFAULTS.pendingPerScan);
  for (const item of pending) {
    await processItem(state, item);
    if (item.status !== 'new') stats.processed += 1;
  }
  state.lastScan = stats;
  return stats;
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
      return reply(message.chat.id, '🔒 این ربات خصوصی است / This bot is private.\nفقط مدیر کانال می‌تواند از آن استفاده کند.');
    }
    return reply(message.chat.id, '⛔ دسترسی مجاز نیست. این ربات فقط برای مدیر کانال است. / Access denied — admin only.');
  }

  if (command === '/start' || command === '/help') return reply(message.chat.id, HELP);

  if (command === '/setup') {
    if (state.adminIds.length === 0) {
      state.adminIds = [fromId];
      await reply(message.chat.id, `✅ شما به‌عنوان مدیر تنظیم شدید (id: ${fromId}).\n\nحالا یک پست از کانال خودتان را فوروارد کنید، سپس /autopublish on`);
    } else if (admin) {
      await reply(message.chat.id, `مدیر تأیید شد. کانال: ${state.channelId ?? 'تنظیم نشده'} | منابع: ${state.sources.length}`);
    } else {
      await reply(message.chat.id, '⛔ ربات قبلاً راه‌اندازی شده است.');
    }
    return;
  }

  if (command === '/status') {
    const counts = { new: 0, draft: 0, published: 0 };
    for (const item of Object.values(state.items)) counts[item.status] = (counts[item.status] || 0) + 1;
    const last = state.lastScan;
    return reply(message.chat.id, `📊 وضعیت ربات

مدیران: ${state.adminIds.length}
کانال مقصد: ${state.channelId ?? '❌ تنظیم نشده'}
منابع RSS: ${state.sources.length} (${state.sources.filter((s) => s.active !== false).length} فعال)
انتشار خودکار: ${state.autoPublish ? '✅ فعال' : '⏸ غیرفعال'}
جدید: ${counts.new || 0} | پیش‌نویس: ${counts.draft || 0} | منتشرشده: ${counts.published || 0}
آخرین اسکن: ${last ? `${last.time} — جدید: ${last.inserted}, خطاها: ${last.errors.length}` : 'هنوز اجرا نشده'}`);
  }

  const origin = message.forward_origin;
  if (origin?.type === 'channel' && origin.chat?.id && admin) {
    if (state.channelId === null) {
      state.channelId = origin.chat.id;
      try {
        const chat = await tg('getChat', { chat_id: state.channelId });
        state.channelUsername = chat.username ? `@${chat.username}` : null;
      } catch (e) {
        console.warn('getChat failed', { error: e.message });
      }
      await reply(message.chat.id, `✅ کانال مقصد تنظیم شد: ${state.channelId}`);
    } else if (state.channelId === origin.chat.id) {
      await reply(message.chat.id, `این کانال همین حالا تنظیم شده است: ${state.channelId}`);
    } else {
      await reply(message.chat.id, `کانال فعلی: ${state.channelId}\nبرای تغییر: /setchannel ${origin.chat.id}`);
    }
    return;
  }

  if (origin) {
    const text = message.text || message.caption || '';
    const hasPhoto = Array.isArray(message.photo) && message.photo.length > 0;
    if (!text.trim()) {
      return reply(message.chat.id, hasPhoto ? 'لطفاً برای عکس، کپشن یا متن خبر را هم فوروارد کنید.' : 'لطفاً پست‌های متنی را فوروارد کنید.');
    }
    const originKey = `${origin.type}:${origin.chat?.id ?? origin.from?.id ?? 'unknown'}:${origin.message_id ?? message.message_id}`;
    const guid = `fwd:${hashText(originKey)}`;
    if (state.items[guid]) return reply(message.chat.id, '🔁 این پست قبلاً ثبت شده بود.');
    const id = state.nextItemId++;
    state.items[guid] = {
      id,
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
    };
    await processItem(state, state.items[guid]);
    return reply(message.chat.id, '📥 دریافت شد و پردازش شد. نتیجه در /queue یا کانال می‌آید.');
  }

  const adminCommands = ['/setchannel', '/setusername', '/source', '/addsource', '/sourcelist', '/deletesource', '/autopublish', '/scan', '/queue'];
  if (adminCommands.includes(command)) {
    if (!admin) return reply(message.chat.id, '⛔ این دستور فقط برای مدیر ربات است.');
    switch (command) {
      case '/setchannel': {
        const id = Number(args[0]);
        if (!Number.isInteger(id)) return reply(message.chat.id, 'کاربرد: /setchannel <chat_id>');
        state.channelId = id;
        try {
          const chat = await tg('getChat', { chat_id: id });
          state.channelUsername = chat.username ? `@${chat.username}` : null;
        } catch (e) {
          console.warn('getChat failed', { error: e.message });
        }
        return reply(message.chat.id, `✅ کانال مقصد تنظیم شد: ${id}`);
      }
      case '/setusername': {
        if (!args[0]) {
          return reply(message.chat.id, `امضای فعلی: ${state.channelUsername ?? 'تنظیم نشده'}\nکاربرد: /setusername @username یا /setusername off`);
        }
        if (args[0].toLowerCase() === 'off') {
          state.channelUsername = null;
          return reply(message.chat.id, '✅ امضای کانال پاک شد.');
        }
        const username = args[0].startsWith('@') ? args[0] : `@${args[0]}`;
        state.channelUsername = username;
        return reply(message.chat.id, `✅ امضای کانال تنظیم شد: ${username}`);
      }
      case '/source': {
        const mode = (args[0] || '').toLowerCase();
        if (!['on', 'off'].includes(mode)) {
          return reply(message.chat.id, `وضعیت نمایش منبع: ${state.showSource !== false ? 'روشن' : 'خاموش'}\nکاربرد: /source <on|off>`);
        }
        state.showSource = mode === 'on';
        return reply(message.chat.id, mode === 'on' ? '✅ نام منبع در پست‌ها نمایش داده می‌شود.' : '⏸ نام منبع در پست‌ها مخفی شد.');
      }
      case '/addsource': {
        const url = args[0];
        if (!url || !/^https?:\/\//i.test(url)) return reply(message.chat.id, 'کاربرد: /addsource <rss_url> [نام]');
        if (state.sources.some((s) => s.url === url)) return reply(message.chat.id, 'این منبع قبلاً اضافه شده است.');
        const name = args.slice(1).join(' ') || new URL(url).hostname;
        state.sources.push({ id: hashText(url), type: 'rss', url, name, active: true });
        return reply(message.chat.id, `✅ منبع اضافه شد: ${name}`);
      }
      case '/sourcelist': {
        if (state.sources.length === 0) return reply(message.chat.id, 'هنوز منبعی اضافه نشده.');
        const lines = state.sources.map((s, i) => `${i + 1}. ${s.active !== false ? '✅' : '⛔'} ${s.name}\n   id: ${s.id}\n   ${s.url}`);
        return reply(message.chat.id, `منابع (${state.sources.length}):\n\n${lines.join('\n\n')}`);
      }
      case '/deletesource': {
        const before = state.sources.length;
        state.sources = state.sources.filter((s) => s.id !== args[0]);
        if (state.sources.length === before) return reply(message.chat.id, 'منبعی با این id پیدا نشد. /sourcelist را ببینید.');
        return reply(message.chat.id, '✅ منبع حذف شد.');
      }
      case '/autopublish': {
        const mode = (args[0] || '').toLowerCase();
        if (!['on', 'off'].includes(mode)) return reply(message.chat.id, 'کاربرد: /autopublish <on|off>');
        state.autoPublish = mode === 'on';
        return reply(message.chat.id, mode === 'on'
          ? '✅ انتشار خودکار فعال شد. اخبار مهم مستقیم منتشر می‌شوند؛ بقیه برای تأیید شما می‌آیند.'
          : '⏸ انتشار خودکار غیرفعال شد. همه پیش‌نویس‌ها برای تأیید شما می‌آیند.');
      }
      case '/scan': {
        const stats = await scan(state);
        return reply(message.chat.id, `✅ اسکن انجام شد: ${stats.inserted} خبر جدید، ${stats.processed} پردازش‌شده، ${stats.errors.length} خطا.`);
      }
      case '/queue': {
        const drafts = Object.values(state.items).filter((i) => i.status === 'draft').sort((a, b) => b.id - a.id).slice(0, 5);
        if (drafts.length === 0) return reply(message.chat.id, '📭 صف پیش‌نویس خالی است.');
        for (const item of drafts) {
          await reply(message.chat.id, `📝 پیش‌نویس #${item.id} — ${item.title}\n\n${item.post || ''}`, { reply_markup: approvalKeyboard(item.id) });
        }
        return;
      }
    }
  }

  return reply(message.chat.id, `دستور شناخته نشد.\n${HELP}`);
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
    return answer(`❌ پیش‌نویس #${itemId} رد شد`);
  }
  if (item.status === 'published') return answer('✅ این خبر قبلاً منتشر شده است.');
  if (state.channelId === null) return answer('❌ ابتدا کانال را تنظیم کنید');
  try {
    await publishItem(state, item);
    item.status = 'published';
    item.publishedAt = new Date().toISOString();
    await answer(`✅ پیش‌نویس #${itemId} در کانال منتشر شد`);
  } catch (e) {
    await answer(`❌ انتشار ناموفق: ${String(e.message || e).slice(0, 180)}`);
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
