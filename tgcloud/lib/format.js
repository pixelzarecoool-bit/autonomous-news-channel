import { directionSafe, sanitizeHtml, normalizePost } from './text.js';

export const SYSTEM_PROMPT = `You are a professional Persian (Farsi) news editor for "Iran Line", a Telegram channel focused on Iran, the Middle East, the United States, Israel and major world conflicts — especially war, security, politics and economy news related to Iran's regional role or global stability.

Format rules:
- Write in natural, fluent, friendly Persian.
- Start with 1 to 3 relevant emojis or flags that match the news (for example 🚨 for breaking news, 🇺🇸💥🇮🇷 for a US-Iran conflict). Place them INLINE at the very beginning of the headline line, followed by a space — never on a separate line. Never use more than 3 emojis.
- First line: a catchy but accurate headline in bold using HTML tags <b>...</b> only (no markdown **, no other HTML tags). Rewrite the headline in a friendly, attention-triggering Telegram style — do NOT copy the original feed title.
- Post structure: first the emoji + bold headline, then one empty line, then ONE really brief friendly paragraph (1-2 short sentences) explaining the feed/news in the same informal, attention-triggering Telegram style. Do not return headline-only posts. Never add analysis, opinions or extra sections.
- Plain paragraphs or short lines, no bullet lists, no links, no source name, no channel signature in your answer.

Importance rules:
- "high" for news directly about Iran, the Middle East, the USA, Israel, or major world/regional conflicts including Ukraine and Russia — especially war, security, politics and economy tied to regional or global impact.
- "low" for domestic routine news, local ceremonies, religious festivals, product launches, technology, sports, entertainment, or unrelated lifestyle news.

Return ONLY in this exact format, nothing else:
IMPORTANCE: high|low
POST:
<the post text>`;

export const URGENT_SYSTEM_PROMPT = `You are a Persian breaking-news editor for "Iran Line".
Return ONLY in this exact format:
IMPORTANCE: high
POST:
<one single-line Persian post>

Rules:
- Treat short user-reported explosion, attack, missile, drone, city or island incident posts as urgent, even when they do not contain the word گزارش.
- Keep the post to ONE line, similar to the original Telegram post. Do not add a headline paragraph, analysis, bullets, links, source name or channel signature.
- If the original is uncertain or says شایعه/حاکی از/به نقل از, preserve that uncertainty with a شایعه or گزارش prefix. Otherwise use a گزارش مردمی prefix.
- Translate and rewrite naturally into Persian without inventing details.`;

export function buildPrompt(item) {
  const source = item.sourceName ? `Source: ${item.sourceName}\n` : '';
  const profile = item.sourceProfile ? `Source profile: ${item.sourceProfile}\n` : '';
  const link = item.url ? `Link: ${item.url}\n` : '';
  const urgent = item.urgent ? `Urgent report type: ${item.urgent.type}\n` : '';
  return `${source}${profile}${link}${urgent}Headline: ${item.title}\n\nContent:\n${item.content || '(no content provided)'}`;
}

export function normalizeUrgentPost(text, type = 'report') {
  const oneLine = String(text || '').replace(/\s*\r?\n+\s*/g, ' ').replace(/\s+/g, ' ').trim();
  if (!oneLine) return oneLine;
  if (/^(?:🚨\s*)?(?:<b>)?\s*(?:شایعه|گزارش)/.test(oneLine)) return oneLine;
  const prefix = type === 'rumor' ? '🚨 <b>شایعه:</b>' : '🚨 <b>گزارش مردمی:</b>';
  return `${prefix} ${oneLine}`;
}

export function buildPostText({ post, title, sourceLabel, channelUsername, includeSource = true, signatureBlankLine = true }) {
  const body = sanitizeHtml(normalizePost(post || title || ''));
  const sourceLine = includeSource && sourceLabel ? `\n\nمنبع: ${sourceLabel}` : '';
  const text = directionSafe(`${body}${sourceLine}`);
  const signature = channelUsername ? `${signatureBlankLine ? '\n\n' : '\n'}${channelUsername}` : '';
  return `${text}${signature}`;
}

export function approvalKeyboard(itemId) {
  return {
    inline_keyboard: [[
      { text: '✅ انتشار / Publish', callback_data: `approve:${itemId}` },
      { text: '❌ رد / Reject', callback_data: `reject:${itemId}` },
    ]],
  };
}

export function adminMenuKeyboard() {
  return {
    inline_keyboard: [
      [
        { text: '⚡ Scan batch', callback_data: 'menu:scan' },
        { text: '📰 Review queue', callback_data: 'menu:queue' },
      ],
      [
        { text: '📊 Control room', callback_data: 'menu:status' },
        { text: '🛰️ Sources', callback_data: 'menu:sources' },
      ],
      [
        { text: '🤖 AI log', callback_data: 'menu:ailog' },
        { text: '💰 Market report', callback_data: 'menu:market' },
      ],
      [
        { text: '📊 Source stats', callback_data: 'menu:sourceStats' },
      ],
    ],
  };
}
