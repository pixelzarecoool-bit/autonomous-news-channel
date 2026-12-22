import { createStore } from './store.js';
import { createTelegram } from './telegram.js';
import { handleMessage, handleCallback } from './handlers.js';
import { scan } from './processor.js';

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
