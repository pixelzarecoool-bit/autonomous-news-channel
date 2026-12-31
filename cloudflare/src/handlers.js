import { hashText } from '../../tgcloud/lib/rss.js';
import { classifyForward } from '../../tgcloud/lib/forward.js';
import { explainError } from '../../tgcloud/lib/errors.js';
import { approvalKeyboard, adminMenuKeyboard } from '../../tgcloud/lib/format.js';
import { applySourcePreset, findDefaultSource, isRetiredSourceUrl } from '../../tgcloud/lib/config.js';
import { sourcePostStyle } from '../../tgcloud/lib/sourcePolicy.js';
import { mediaSummary } from '../../tgcloud/lib/media.js';
import { directionSafe, sanitizeHtml } from '../../tgcloud/lib/text.js';
import { publishItem } from './publisher.js';
import { processItem, purgeSourceItems, scan } from './processor.js';
import { setChannel, resolveChannelUsername } from './channel.js';
import { runMarketReport } from './market.js';
import { buildAiLog } from '../../tgcloud/lib/aiLog.js';
import { buildSourceStatsReport, totalSourceFetches } from '../../tgcloud/lib/sourceStats.js';
import { dedupMetadata, findDuplicate } from '../../tgcloud/lib/dedup.js';

const HELP = `🗞 Iran Line — Control Room
Use the buttons below or these admin commands:

/setup — bootstrap admin
(or forward a post from your channel to auto-set it)
/setchannel <chat_id> — set destination channel
/setusername <@username|off> — channel signature (no args shows current)
/source <on|off> — show/hide source label in posts
/addsource <rss_url> [name] — add RSS source
/sourcelist — list sources
/sourcestats — per-source fetch and queue statistics
/deletesource <id> — delete source
/autopublish <on|off> — auto-publish important news
/scan — process the next lightweight source batch
/market — post the market report now
/ailog [1-10] — detailed AI/source log (default 5)
/queue — review drafts
/status — bot status

News styles: wfwitness standard/short/فوری/غیررسمی; secondary outlets use bullets + mandatory source attribution.
AI priority: Gemini → Groq → OpenRouter. Available photos/videos are published as media groups.

API keys are set only via platform secrets, never in chat.`;

const MENU_COMMANDS = {
  scan: '/scan',
  queue: '/queue',
  status: '/status',
  sources: '/sourcelist',
  sourceStats: '/sourcestats',
  ailog: '/ailog',
  market: '/market',
};

const REVIEW_MODE_LABELS = {
  auto_important: 'Auto important',
  important_only: 'Important only',
  admin_review: 'Admin review',
  draft_only: 'Draft only',
};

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
      return reply(tg, message.chat.id, '🔒 This bot is private. Only the channel admin can use it.');
    }
    return reply(tg, message.chat.id, '⛔ Access denied — admin only.');
  }

  if (command === '/start' || command === '/help') {
    const text = command === '/start'
      ? '👋 Welcome to Iran Line Control Room\n\nChoose an action below, or use /help for the command list.'
      : HELP;
    return reply(tg, message.chat.id, text, { reply_markup: adminMenuKeyboard() });
  }

  if (command === '/setup') {
    if (adminIds.length === 0) {
      await store.setSetting('admin_ids', [fromId]);
      await reply(tg, message.chat.id, `✅ You are now the admin (id: ${fromId}).\n\nNext: forward a post from your channel to set it, then /autopublish on`);
    } else if (admin) {
      const channelId = await store.getSetting('channel_id', null);
      await reply(tg, message.chat.id, `Admin confirmed. Channel: ${channelId ?? 'not set'} | Sources: ${(await store.getSources()).length}`);
    } else {
      await reply(tg, message.chat.id, '⛔ This bot has already been set up.');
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
    const lock = typeof store.getScanLock === 'function' ? await store.getScanLock() : null;
    const lockSeconds = lock?.expiresAt ? Math.max(0, Math.ceil((lock.expiresAt - Date.now()) / 1000)) : null;
    const topSources = [...sources]
      .sort((a, b) => (b.priority || 50) - (a.priority || 50))
      .slice(0, 3)
      .map((source) => `${source.name} (P${source.priority || 50})`)
      .join(', ');
    const lastError = last?.errors?.[0] ? `\nLast error: ${String(last.errors[0]).slice(0, 180)}` : '';
    const hasSourceStats = Boolean(last?.sourceStats && Object.keys(last.sourceStats).length > 0);
    const trackedFetches = totalSourceFetches(last?.sourceStats || {});
    return reply(tg, message.chat.id, `📊 Iran Line Control Room

Destination: ${channelId ?? '❌ not set'} | Auto-publish: ${autoPublish ? '✅ on' : '⏸ off'}
AI priority: Gemini → Groq → OpenRouter
Sources: ${sources.length} (${sources.filter((s) => s.active !== false).length} active)
Top priority: ${topSources || 'none'}
New: ${count('new')} | Drafts: ${count('draft')} | Published: ${count('published')}
${hasSourceStats ? `Tracked fetches: ${trackedFetches} | /sourcestats for per-source breakdown\n` : ''}Last scan: ${last ? `${last.time} | ${last.mode || 'manual'} | ${last.inserted} new | ${last.errors?.length || 0} errors${last.sources?.length ? ` | ${last.sources.join(', ')}` : ''}` : 'not run yet'}${lastError}
Scan lock: ${lockSeconds === null ? 'none' : `${lockSeconds}s remaining`}`, { reply_markup: adminMenuKeyboard() });
  }

  const origin = message.forward_origin;
  if (origin) {
    const channelId = await store.getSetting('channel_id', null);
    const kind = classifyForward({ origin, channelId });
    if (kind === 'setup') {
      await setChannel(store, tg, origin.chat.id);
      return reply(tg, message.chat.id, `✅ Destination channel set: ${origin.chat.id}`);
    }
    if (kind === 'info') {
      return reply(tg, message.chat.id, `This channel is already set: ${channelId}`);
    }
    const text = message.text || message.caption || '';
    const hasPhoto = Array.isArray(message.photo) && message.photo.length > 0;
    const hasVideo = Boolean(message.video?.file_id);
    if (!text.trim()) {
      return reply(tg, message.chat.id, hasPhoto || hasVideo ? 'Please forward the media together with its caption or news text.' : 'Please forward text posts.');
    }
    const originKey = `${origin.type}:${origin.chat?.id ?? origin.from?.id ?? 'unknown'}:${origin.message_id ?? message.message_id}`;
    const guid = `fwd:${hashText(originKey)}`;
    if (await store.getItemByGuid(guid)) return reply(tg, message.chat.id, '🔁 This post was already registered.');
    const candidate = {
      guid,
      sourceId: 'forward',
      sourceName: origin.chat?.title || origin.sender_chat?.title || 'Forwarded message',
      title: text.split('\n')[0].slice(0, 120),
      url: null,
      content: text.slice(0, 3000),
      imageUrl: null,
      photoFileId: hasPhoto ? message.photo[message.photo.length - 1].file_id : null,
      videoFileId: hasVideo ? message.video.file_id : null,
      status: 'new',
      retries: 0,
      createdAt: new Date().toISOString(),
    };
    candidate.dedup = dedupMetadata(candidate);
    const duplicate = findDuplicate(candidate, await store.listItems());
    if (duplicate) {
      await store.setSetting(`expired:${guid}`, true);
      return reply(tg, message.chat.id, '🔁 This story was already registered.');
    }
    const item = await store.createItem(candidate);
    const result = await processItem(store, tg, env, item);
    if (result === 'rate_limited') {
      return reply(tg, message.chat.id, '⏳ AI provider rate limit reached. This post will be processed automatically on a later run.');
    }
    if (item.status === 'failed') {
      return reply(tg, message.chat.id, `⚠️ Could not process this post: ${item.error}\n${explainError(item.error)}`);
    }
    return reply(tg, message.chat.id, '📥 Received and processed. Result will appear in /queue or the channel.');
  }

  const adminCommands = ['/setchannel', '/setusername', '/source', '/addsource', '/sourcelist', '/sourcestats', '/deletesource', '/autopublish', '/scan', '/market', '/ailog', '/queue'];
  if (adminCommands.includes(command)) {
    if (!admin) return reply(tg, message.chat.id, '⛔ Access denied — admin only.');
    switch (command) {
      case '/setchannel': {
        const id = Number(args[0]);
        if (!Number.isInteger(id)) return reply(tg, message.chat.id, 'Usage: /setchannel <chat_id>');
        await setChannel(store, tg, id);
        return reply(tg, message.chat.id, `✅ Destination channel set: ${id}`);
      }
      case '/setusername': {
        const current = await store.getSetting('channel_username', null);
        if (!args[0]) {
          return reply(tg, message.chat.id, `Current signature: ${current ?? 'not set'}\nUsage: /setusername @username or /setusername off`);
        }
        if (args[0].toLowerCase() === 'off') {
          await store.setSetting('channel_username', null);
          return reply(tg, message.chat.id, '✅ Channel signature cleared.');
        }
        const username = args[0].startsWith('@') ? args[0] : `@${args[0]}`;
        await store.setSetting('channel_username', username);
        return reply(tg, message.chat.id, `✅ Channel signature set: ${username}`);
      }
      case '/source': {
        const current = await store.getSetting('show_source', true);
        const mode = (args[0] || '').toLowerCase();
        if (!['on', 'off'].includes(mode)) {
          return reply(tg, message.chat.id, `Source label is currently: ${current ? 'ON' : 'OFF'}\nUsage: /source <on|off>`);
        }
        await store.setSetting('show_source', mode === 'on');
        return reply(tg, message.chat.id, mode === 'on' ? '✅ Source label will be shown in posts. Secondary outlets always keep their source attribution.' : '⏸ Source label hidden in posts. Secondary outlets always keep their source attribution.');
      }
      case '/addsource': {
        const url = args[0];
        if (!url || !/^https?:\/\//i.test(url)) return reply(tg, message.chat.id, 'Usage: /addsource <rss_url> [name]');
        if (isRetiredSourceUrl(url)) return reply(tg, message.chat.id, 'This source is retired by the current editorial policy and cannot be re-added.');
        const sources = await store.getSources();
        const preset = findDefaultSource(url);
        const existing = sources.find((source) => source.url === url || (preset && source.id === preset.id));
        if (existing) {
          const wasActive = existing.active !== false;
          const updated = preset ? applySourcePreset(existing, preset) : { ...existing };
          updated.active = true;
          if (!wasActive || JSON.stringify(updated) !== JSON.stringify(existing)) {
            sources[sources.indexOf(existing)] = updated;
            await store.setSources(sources);
            return reply(tg, message.chat.id, `${wasActive ? '✅ Source policy updated' : '✅ Source re-enabled'}: ${updated.name}`);
          }
          return reply(tg, message.chat.id, 'This source was already added.');
        }
        const name = args.slice(1).join(' ') || preset?.name || new URL(url).hostname;
        const source = preset
          ? { ...preset, name }
          : { id: hashText(url), type: 'rss', url, name, active: true, reviewMode: 'draft_only' };
        sources.push(source);
        await store.setSources(sources);
        return reply(tg, message.chat.id, `✅ Source added: ${name}\nPriority: ${source.priority || 50} | ${REVIEW_MODE_LABELS[source.reviewMode] || source.reviewMode || 'Auto important'}`);
      }
      case '/sourcestats': {
        const [sources, last, items] = await Promise.all([
          store.getSources(),
          store.getSetting('last_scan', null),
          store.listItems(),
        ]);
        return reply(tg, message.chat.id, buildSourceStatsReport(last?.sourceStats || {}, sources, items));
      }
      case '/sourcelist': {
        const sources = await store.getSources();
        if (sources.length === 0) return reply(tg, message.chat.id, 'No sources added yet.');
        const lines = sources.map((source, index) => {
          const role = sourcePostStyle(source) === 'wfwitness' ? 'Telegram primary' : (source.priority || 50) >= 55 ? 'Secondary official' : (source.priority || 50) <= 20 ? 'Iranian review' : 'Secondary source';
          const mode = REVIEW_MODE_LABELS[source.reviewMode] || source.reviewMode || 'Auto important';
          return `${index + 1}. ${source.active !== false ? '✅' : '⛔'} ${source.name} — P${source.priority || 50}\n   ${role} | ${mode} | ${source.mediaPolicy || 'auto'} media\n   id: ${source.id}\n   ${source.url}`;
        });
        return reply(tg, message.chat.id, `🛰️ Sources (${sources.length})\n\n${lines.join('\n\n')}`);
      }
      case '/deletesource': {
        const sources = await store.getSources();
        const next = sources.filter((s) => s.id !== args[0]);
        if (next.length === sources.length) return reply(tg, message.chat.id, 'No source with that id found. Check /sourcelist.');
        await store.setSources(next);
        const removed = await purgeSourceItems(store, args[0]);
        return reply(tg, message.chat.id, `✅ Source deleted. Removed ${removed} queued item(s).`);
      }
      case '/autopublish': {
        const mode = (args[0] || '').toLowerCase();
        if (!['on', 'off'].includes(mode)) return reply(tg, message.chat.id, 'Usage: /autopublish <on|off>');
        await store.setSetting('auto_publish', mode === 'on');
        return reply(tg, message.chat.id, mode === 'on'
          ? '✅ Auto-publish ON. Important beat-matching news posts directly; the rest waits for your review.'
          : '⏸ Auto-publish OFF. All drafts wait for your review.');
      }
      case '/scan': {
        const stats = await scan(store, tg, env);
        if (stats.skipped) {
          const lock = typeof store.getScanLock === 'function' ? await store.getScanLock() : null;
          const seconds = lock?.expiresAt ? Math.max(0, Math.ceil((lock.expiresAt - Date.now()) / 1000)) : null;
          return reply(tg, message.chat.id, `⏳ A scan batch is already running${seconds === null ? '' : ` (${seconds}s lock remaining)`}. Please try again shortly.`);
        }
        return reply(tg, message.chat.id, `✅ Scan batch complete\nSources: ${stats.sources?.join(', ') || 'none'}\n${stats.inserted} new | ${stats.processed} processed | ${stats.published || 0} published | ${stats.duplicates || 0} duplicates | ${stats.triageSkipped || 0} triaged out | ${stats.errors.length} errors`);
      }
      case '/market': {
        try {
          const result = await runMarketReport(store, tg, env);
          const warnings = result.warnings.length ? `\n\n⚠️ Warnings:\n${result.warnings.join('\n')}` : '';
          return reply(tg, message.chat.id, `✅ Market report posted to the channel.\nAssets: ${result.assets.join(', ')}${warnings}`);
        } catch (e) {
          return reply(tg, message.chat.id, `⚠️ Market report failed: ${e.message}`);
        }
      }
      case '/ailog': {
        const limit = args[0] === undefined ? 5 : Number(args[0]);
        if (!Number.isInteger(limit) || limit < 1 || limit > 10) {
          return reply(tg, message.chat.id, 'Usage: /ailog [1-10]');
        }
        return reply(tg, message.chat.id, buildAiLog(await store.listItems(), limit));
      }
      case '/queue': {
        const sources = await store.getSources();
        const activeSourceIds = new Set(sources.filter((source) => source.active !== false).map((source) => source.id));
        const drafts = (await store.listItems())
          .filter((item) => item.status === 'draft' && (item.sourceId === 'forward' || activeSourceIds.has(item.sourceId)))
          .sort((a, b) => b.id - a.id)
          .slice(0, 5);
        if (drafts.length === 0) return reply(tg, message.chat.id, '📭 Draft queue is empty.');
        for (const item of drafts) {
          const badge = item.urgent ? '🚨 URGENT' : item.importance === 'high' ? '🔥 HIGH' : '📝 REVIEW';
          const media = mediaSummary(item);
          await reply(tg, message.chat.id, `📰 Draft #${item.id} ${badge}\nSource: ${item.sourceLabel || item.sourceName || item.sourceId} | Importance: ${item.importance || 'unknown'} | Media: ${media}\n\n${item.post || item.title || ''}`, { reply_markup: approvalKeyboard(item.id) });
        }
        return;
      }
    }
  }

  return reply(tg, message.chat.id, `Unknown command.\n${HELP}`);
}

export async function handleCallback(store, tg, env, query) {
  const answer = (text) => tg('answerCallbackQuery', { callback_query_id: query.id, text });
  const adminIds = await store.getSetting('admin_ids', []);
  if (!adminIds.includes(query.from?.id)) return answer('⛔ Access denied');
  const data = String(query.data || '');
  if (data.startsWith('menu:')) {
    const command = MENU_COMMANDS[data.slice(5)];
    if (!command || !query.message?.chat) return answer('❌ Menu action unavailable');
    await answer('Opening…');
    return handleMessage(store, tg, env, { chat: query.message.chat, from: query.from, text: command });
  }
  const [action, rawId] = data.split(':');
  const itemId = Number(rawId);
  if (!['approve', 'reject'].includes(action) || !Number.isInteger(itemId)) return answer('Invalid action');
  const item = await store.getItemById(itemId);
  if (!item) return answer('Item not found');
  if (action === 'reject') {
    item.status = 'rejected';
    await store.updateItem(item);
    return answer(`❌ Draft #${itemId} rejected`);
  }
  if (item.status === 'published') return answer('✅ This news was already published.');
  if (item.sourceId !== 'forward') {
    const sources = await store.getSources();
    if (!sources.some((source) => source.id === item.sourceId && source.active !== false)) {
      return answer('❌ This source is no longer active');
    }
  }
  const channelId = await store.getSetting('channel_id', null);
  if (channelId === null) return answer('❌ Set the channel first (/setchannel)');
  const channelUsername = await resolveChannelUsername(store, tg, channelId);
  const includeSource = await store.getSetting('show_source', true);
  try {
    await publishItem(env, tg, channelId, item, channelUsername, includeSource);
    item.status = 'published';
    item.publishedAt = new Date().toISOString();
    await store.updateItem(item);
    await answer(`✅ Draft #${itemId} published to the channel`);
  } catch (e) {
    await answer(`❌ Publish failed: ${String(e.message || e).slice(0, 180)}`);
  }
}
