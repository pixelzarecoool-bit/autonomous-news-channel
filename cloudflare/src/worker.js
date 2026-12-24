import { createStore } from './store.js';
import { createTelegram } from './telegram.js';
import { handleMessage, handleCallback } from './handlers.js';
import { scan } from './processor.js';
import { runMarketReport, MARKET_CRON } from './market.js';

const COMMANDS = [
  { command: 'start', description: 'Start' },
  { command: 'help', description: 'Help / admin commands' },
  { command: 'setup', description: 'Bootstrap admin' },
  { command: 'setchannel', description: 'Set destination channel' },
  { command: 'setusername', description: 'Channel signature (@username or off)' },
  { command: 'source', description: 'Show/hide source label (on|off)' },
  { command: 'addsource', description: 'Add RSS source' },
  { command: 'sourcelist', description: 'List sources' },
  { command: 'sourcestats', description: 'Per-source fetch and queue statistics' },
  { command: 'deletesource', description: 'Delete source' },
  { command: 'autopublish', description: 'Auto-publish important news (on|off)' },
  { command: 'scan', description: 'Process next source batch' },
  { command: 'market', description: 'Post market report now' },
  { command: 'ailog', description: 'Detailed AI/source generation log' },
  { command: 'queue', description: 'Review drafts' },
  { command: 'status', description: 'Bot status' },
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
    try {
      if (event.cron === MARKET_CRON) {
        const result = await runMarketReport(store, tg, env);
        console.log(JSON.stringify(result));
      } else {
        const stats = await scan(store, tg, env, { scheduled: true });
        console.log(JSON.stringify(stats));
      }
    } catch (e) {
      console.error('scheduled task failed', { cron: event.cron, error: e.message });
    }
  },
};
