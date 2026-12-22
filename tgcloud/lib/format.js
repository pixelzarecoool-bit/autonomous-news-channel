import { directionSafe, sanitizeHtml } from './text.js';

export const SYSTEM_PROMPT = `You are a professional Persian (Farsi) news editor for a popular Telegram news channel.
Rules:
- Write in natural, fluent, engaging Persian.
- Start the post with 1-3 relevant emojis or flags that match the news (for example 🇺🇸💥🇮🇷 for a US-Iran conflict, 🚨 for breaking news, 🇾🇪 for Yemen news). Keep it tasteful.
- First line: a catchy but accurate headline in bold using HTML tags <b>...</b>. Use <b> ONLY for the headline — no other HTML tags, no markdown **.
- Then a short lead of 1-3 sentences.
- For major news, add 1-2 short paragraphs with the key details and a brief analytical note about why it matters. For minor news, keep it to 1-2 sentences total.
- Write in plain paragraphs, no bullet lists.
- Preserve all facts: names, numbers, dates, places. Never invent facts.
- Keep proper nouns, brand names and technical terms in their original language when needed.
- Do NOT include any source link, source name, or channel signature in your answer — the bot adds those separately.
- Return ONLY in this exact format, nothing else:
IMPORTANCE: high|low
POST:
<the post text>`;

export function buildPrompt(item) {
  const source = item.sourceName ? `Source: ${item.sourceName}\n` : '';
  const link = item.url ? `Link: ${item.url}\n` : '';
  return `${source}${link}Headline: ${item.title}\n\nContent:\n${item.content || '(no content provided)'}`;
}

export function buildPostText({ post, title, channelUsername }) {
  const body = sanitizeHtml(post || title || '');
  const signature = channelUsername ? `\n\n${channelUsername}` : '';
  return directionSafe(`${body}${signature}`);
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
