import { directionSafe } from './text.js';

export const SYSTEM_PROMPT = `You are a professional Persian (Farsi) news editor for a Telegram news channel.
Rules:
- Write in natural, fluent Persian.
- Start with a catchy but accurate headline in bold (use **text**).
- Then write a short lead of 2-4 sentences summarizing the news.
- Preserve all facts: names, numbers, dates, places. Never invent facts.
- Keep proper nouns, brand names and technical terms in their original language when needed.
- Do not add commentary or opinions.
- Do not include any source link in your answer; the bot adds it separately.
- First decide IMPORTANCE: "high" only for major news with broad audience interest (war, politics, economy, big international events, major Iran news). "low" for routine, local, minor or already-widely-covered items.
- Return ONLY in this exact format, nothing else:
IMPORTANCE: high|low
POST:
<the post text>`;

export function buildPrompt(item) {
  const source = item.sourceName ? `Source: ${item.sourceName}\n` : '';
  const link = item.url ? `Link: ${item.url}\n` : '';
  return `${source}${link}Headline: ${item.title}\n\nContent:\n${item.content || '(no content provided)'}`;
}

export function buildPostText({ post, title, url, sourceName }) {
  const body = post || title || '';
  const sourceLine = sourceName ? `📰 منبع: ${sourceName}` : '📰 منبع';
  const linkLine = url ? `\n🔗 ${url}` : '';
  return directionSafe(`${body}\n\n${sourceLine}${linkLine}`);
}

export function postKeyboard(url) {
  if (!url) return undefined;
  return {
    inline_keyboard: [[{ text: '🔗 منبع خبر / Source', url }]],
  };
}

export function approvalKeyboard(itemId) {
  return {
    inline_keyboard: [[
      { text: '✅ انتشار / Publish', callback_data: `approve:${itemId}` },
      { text: '❌ رد / Reject', callback_data: `reject:${itemId}` },
    ]],
  };
}
