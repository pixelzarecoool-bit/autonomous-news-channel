import { createStore } from './store.js';
import { createTelegram } from './telegram.js';
import { handleMessage, handleCallback } from './handlers.js';
import { scan } from './processor.js';

const COMMANDS = [
  { command: 'start', description: 'شروع / Start' },
  { command: 'help', description: 'راهنما / Help' },
  { command: 'setup', description: 'راه‌اندازی اولیه / Bootstrap admin' },
  { command: 'setchannel', description: 'تنظیم کانال / Set channel' },
  { command: 'setusername', description: 'امضای کانال / Channel signature' },
  { command: 'source', description: 'نمایش نام منبع / Source label on|off' },
  { command: 'addsource', description: 'افزودن منبع RSS / Add RSS source' },
  { command: 'sourcelist', description: 'لیست منابع / List sources' },
  { command: 'deletesource', description: 'حذف منبع / Delete source' },
  { command: 'autopublish', description: 'انتشار خودکار / Auto-publish' },
  { command: 'scan', description: 'اسکن فوری / Scan now' },
  { command: 'queue', description: 'بررسی پیش‌نویس‌ها / Review queue' },
  { command: 'status', description: 'وضعیت ربات / Bot status' },
];

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (request.method === 'POST' && url.pathname === '/') {
      let update;
      try {
        update = await request.json();
      } catch {
        return new Response('bad request', { status: 400 });
      }
      const store = createStore(env);
      const { tg } = createTelegram(env);
      try {
        if (update.message) await handleMessage(store, tg, env, update.message);
        else if (update.callback_query) await handleCallback(store, tg, env, update.callback_query);
      } catch (e) {
        console.error('update handling failed', { error: e.message });
      }
      return new Response('ok');
    }

    if (request.method === 'GET' && url.pathname === '/register') {
      if (url.searchParams.get('key') !== env.WEBHOOK_SETUP_KEY) {
        return new Response('forbidden', { status: 403 });
      }
      const { tg } = createTelegram(env);
      const result = await tg('setWebhook', { url: `${url.origin}/` });
      await tg('setMyCommands', { commands: COMMANDS });
      return Response.json({ ok: true, result });
    }

    return new Response('not found', { status: 404 });
  },

  async scheduled(event, env) {
    const store = createStore(env);
    const { tg } = createTelegram(env);
    const stats = await scan(store, tg, env);
    console.log(JSON.stringify(stats));
  },
};
