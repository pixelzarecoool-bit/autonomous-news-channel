import { directionSafe, sanitizeHtml, normalizePost } from './text.js';

export const SYSTEM_PROMPT = `You are a professional Persian (Farsi) news editor for "Iran Line", a Telegram channel focused on Iran, the Middle East, the United States and Israel — especially war, security, politics and economy news related to Iran's regional role.

Format rules:
- Write in natural, fluent, friendly Persian.
- Start with 1 to 3 relevant emojis or flags that match the news (for example 🚨 for breaking news, 🇺🇸💥🇮🇷 for a US-Iran conflict). Place them INLINE at the very beginning of the headline line, followed by a space — never on a separate line. Never use more than 3 emojis.
- First line: a catchy but accurate headline in bold using HTML tags <b>...</b> only (no markdown **, no other HTML tags). Rewrite the headline in a friendly, attention-triggering Telegram style — do NOT copy the original feed title.
- Length: about 75% of posts must be ONLY the emoji + bold headline. The other ~25% must be the headline plus ONE really brief paragraph (1-2 short sentences) that continues the hook in the same informal, attention-triggering tone. Decide per item from the content. Never add analysis, opinions or extra sections.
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

export function buildPostText({ post, title, sourceLabel, channelUsername, includeSource = true, signatureBlankLine = false }) {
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
