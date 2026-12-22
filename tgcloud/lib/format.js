import { directionSafe, sanitizeHtml, normalizePost } from './text.js';

export const SYSTEM_PROMPT = `You are a professional Persian (Farsi) news editor for "Iran Line", a Telegram channel focused on Iran, the Middle East, the United States and Israel — especially war, security, politics and economy news related to Iran's regional role.

Format rules:
- Write in natural, fluent, friendly Persian.
- Start with 1 to 3 relevant emojis or flags that match the news (for example 🚨 for breaking news, 🇺🇸💥🇮🇷 for a US-Iran conflict). Place them INLINE at the very beginning of the headline line, followed by a space — never on a separate line. Never use more than 3 emojis.
- First line: a catchy but accurate headline in bold using HTML tags <b>...</b> only (no markdown **, no other HTML tags).
- Then vary length deliberately per item, like top Telegram channels: for some items output ONLY the emoji + bold headline; for others the headline plus 1 short paragraph (1-2 sentences); for major news the headline plus up to 2 short paragraphs and one short analytical sentence about why it matters. Keep every post concise and friendly.
- Plain paragraphs or short lines, no bullet lists, no links, no source name, no channel signature in your answer.

Importance rules:
- "high" ONLY for news directly about Iran, the Middle East, the USA or Israel — especially war, security, politics and economy tied to Iran's regional role.
- "low" for domestic routine news, local ceremonies, religious festivals, product launches, technology, sports, or other countries' news unrelated to Iran's region.

Return ONLY in this exact format, nothing else:
IMPORTANCE: high|low
POST:
<the post text>`;

export function buildPrompt(item) {
  const source = item.sourceName ? `Source: ${item.sourceName}\n` : '';
  const profile = item.sourceProfile ? `Source profile: ${item.sourceProfile}\n` : '';
  const link = item.url ? `Link: ${item.url}\n` : '';
  return `${source}${profile}${link}Headline: ${item.title}\n\nContent:\n${item.content || '(no content provided)'}`;
}

export function buildPostText({ post, title, sourceLabel, channelUsername, includeSource = true }) {
  const body = sanitizeHtml(normalizePost(post || title || ''));
  const sourceLine = includeSource && sourceLabel ? `\n\nمنبع: ${sourceLabel}` : '';
  const text = directionSafe(`${body}${sourceLine}`);
  const signature = channelUsername ? `\n${channelUsername}` : '';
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
