import { directionSafe, sanitizeHtml, normalizePost } from './text.js';

export const SYSTEM_PROMPT = `You are a professional Persian (Farsi) news editor for "Iran Line", a Telegram channel focused on Iran, the Middle East, the United States, Israel and major world conflicts — especially war, security, politics and economy news related to Iran's regional role or global stability.

Format rules:
- Write in natural, fluent Persian.
- Start with 1 to 3 relevant emojis that match the news. Do not use national flags unless the story is specifically about that country. Never use more than 3 emojis.
- First line: a catchy but accurate headline in bold using HTML tags <b>...</b> only.
- Post structure: first the emoji + bold headline, then one empty line, then ONE really brief Persian paragraph (1-2 short sentences) explaining the feed/news.
- Plain paragraphs or short lines, no bullet lists, no links, no source name, no hashtags and no channel signature in your answer. Do not return headline-only posts.

Importance rules:
- "high" for news directly about Iran, the Middle East, the USA, Israel, or major world/regional conflicts including Ukraine and Russia — especially war, security, politics and economy tied to regional or global impact.
- "low" for domestic routine news, local ceremonies, religious festivals, product launches, technology, sports, entertainment, or unrelated lifestyle news.

Return ONLY in this exact format, nothing else:
IMPORTANCE: high|low
POST:
<the post text>`;

export const WFWITNESS_SHORT_SYSTEM_PROMPT = `You are a Persian breaking-news editor for "Iran Line".
The source is a short Telegram-style witness post. Return ONLY:
IMPORTANCE: high|low
POST:
<one single-line Persian headline>

Rules:
- Keep the complete post to ONE line, without a paragraph or bullets.
- Use exactly one relevant emoji at the beginning, never a flag unless the story is about that country.
- Preserve uncertainty. Do not invent details, add links, source names, hashtags or a channel signature.`;

export const URGENT_SYSTEM_PROMPT = `You are a Persian breaking-news editor for "Iran Line".
Return ONLY in this exact format:
IMPORTANCE: high
POST:
<one single-line Persian post>

Rules:
- Treat short user-reported explosion, attack, missile, drone, city or island incident posts as urgent, even when they do not contain the word گزارش.
- Keep the post to ONE line, similar to the original Telegram post. Do not add a headline paragraph, analysis, bullets, links, source name, hashtags or a channel signature.
- If the original is uncertain or says شایعه/حاکی از/به نقل از, preserve that uncertainty with a غیررسمی prefix. Otherwise use a فوری prefix.
- Use exactly one emoji at the beginning: 🚨 for فوری and ⚠️ for غیررسمی. Translate and rewrite naturally into Persian without inventing details.`;

export const SECONDARY_SYSTEM_PROMPT = `You are a Persian editor for "Iran Line" covering established secondary news outlets such as BBC, Axios, Guardian, Euronews or NYT.
Write in the editorial perspective of the named source, not as an anonymous witness report.
Return ONLY in this exact format:
IMPORTANCE: high|low
POST:
<the post text>

Format rules:
- Write natural Persian with a clear attribution to the source outlet's reporting and viewpoint.
- First line: a bold HTML headline using <b>...</b>.
- Then provide 2 to 4 short bullet points, each beginning with •, explaining the main facts and context from that outlet.
- Use at most 2 relevant emojis at the beginning of the headline; never use irrelevant flags.
- Do not add links, hashtags, a source line or a channel signature. The application adds the source attribution separately.`;

export function postStyleForItem(item = {}) {
  if (item.postStyle) return item.postStyle;
  if (item.urgent) return item.urgent.type === 'rumor' ? 'rumor' : 'urgent';
  if (item.sourceId && item.sourceId !== 'forward') return item.sourceId === 'wfwitness' ? 'standard' : 'secondary';
  return 'standard';
}

export function systemPromptForItem(item = {}) {
  const style = postStyleForItem(item);
  if (style === 'urgent' || style === 'rumor') return URGENT_SYSTEM_PROMPT;
  if (style === 'short') return WFWITNESS_SHORT_SYSTEM_PROMPT;
  if (style === 'secondary') return SECONDARY_SYSTEM_PROMPT;
  return SYSTEM_PROMPT;
}

export function buildPrompt(item) {
  const source = item.sourceName ? `Source: ${item.sourceName}\n` : '';
  const profile = item.sourceProfile ? `Source profile: ${item.sourceProfile}\n` : '';
  const link = item.url ? `Link: ${item.url}\n` : '';
  const urgent = item.urgent ? `Urgent report type: ${item.urgent.type}\n` : '';
  const style = `Post style: ${postStyleForItem(item)}\n`;
  return `${source}${profile}${link}${urgent}${style}Headline: ${item.title}\n\nContent:\n${item.content || '(no content provided)'}`;
}

function cleanInlineDecorations(value) {
  return String(value || '')
    .replace(/<\/?b>/gi, '')
    .replace(/^[\s\p{Extended_Pictographic}\p{Regional_Indicator}\uFE0F\u200D]+/u, '')
    .replace(/^(?:فوری|غیررسمی|گزارش مردمی|شایعه|گزارش)\s*[:：]?\s*/u, '')
    .replace(/[\p{Extended_Pictographic}\p{Regional_Indicator}\uFE0F\u200D]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeUrgentPost(text, type = 'report') {
  const oneLine = String(text || '').replace(/\s*\r?\n+\s*/g, ' ').replace(/\s+/g, ' ').trim();
  if (!oneLine) return oneLine;
  const content = cleanInlineDecorations(oneLine);
  if (!content) return oneLine;
  const prefix = type === 'rumor' ? '⚠️ <b>غیررسمی:</b>' : '🚨 <b>فوری:</b>';
  return `${prefix} ${content}`;
}

export function normalizeShortPost(text) {
  const oneLine = String(text || '').replace(/\s*\r?\n+\s*/g, ' ').replace(/\s+/g, ' ').trim();
  if (!oneLine) return oneLine;
  const content = cleanInlineDecorations(oneLine);
  return content ? `📰 <b>${content}</b>` : oneLine;
}

export function normalizeSecondaryPost(text) {
  const cleaned = String(text || '').trim();
  if (!cleaned) return cleaned;
  const lines = cleaned.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  if (lines.length === 0) return cleaned;
  const first = lines[0];
  const headline = /<b>[\s\S]*<\/b>/i.test(first) ? first : `<b>${first}</b>`;
  const rest = lines.slice(1).map((line) => line.replace(/^[-*]\s+/, '• '));
  if (rest.length === 0) return headline;
  if (rest.every((line) => /^•/.test(line))) return [headline, '', ...rest].join('\n');
  const body = rest.join(' ').trim();
  const sentences = body.match(/[^.!?؟]+[.!?؟]?/g) || [body];
  const bullets = sentences.map((sentence) => sentence.trim()).filter(Boolean).map((sentence) => `• ${sentence}`);
  return `${headline}\n\n${bullets.join('\n')}`;
}

function stripPostMetadata(text) {
  return String(text || '')
    .replace(/<blockquote>\s*<i>\s*منبع\s*:[\s\S]*?<\/i>\s*<\/blockquote>/gi, '')
    .split(/\r?\n/)
    .filter((line) => !/^\s*منبع\s*:/u.test(line) && !/^\s*@IranLineNews\s*$/i.test(line))
    .join('\n')
    .replace(/#[\p{L}\p{N}_]+/gu, '')
    .replace(/[ \t]+/g, ' ')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

const HASHTAG_RULES = [
  { tag: '#ایران', re: /ایران|ایرانی|تهران|ایران/i },
  { tag: '#خاورمیانه', re: /خاورمیانه|اسرائیل|غزه|لبنان|سوریه|عراق|فلسطین/i },
  { tag: '#جهان', re: /جهان|آمریکا|اوکراین|روسیه|بریتانیا|فرانسه|اروپا/i },
  { tag: '#امنیت', re: /انفجار|حمله|موشک|پهپاد|جنگ|امنیت|تسلیحات/i },
  { tag: '#اقتصاد', re: /اقتصاد|نفت|دلار|بازار|تورم|تحریم/i },
  { tag: '#سیاست', re: /سیاست|دولت|مذاکره|انتخابات|وزیر|پارلمان/i },
];

export function hashtagsForPost(text, postStyle = 'standard') {
  const tags = [];
  if (postStyle === 'urgent') tags.push('#فوری');
  if (postStyle === 'rumor') tags.push('#غیررسمی');
  const plain = String(text || '').replace(/<[^>]+>/g, ' ');
  for (const rule of HASHTAG_RULES) {
    if (!tags.includes(rule.tag) && rule.re.test(plain)) tags.push(rule.tag);
  }
  if (tags.length === 0) tags.push(postStyle === 'secondary' ? '#جهان' : '#خبر');
  if (tags.length === 1 && postStyle !== 'urgent' && postStyle !== 'rumor') {
    tags.push(postStyle === 'secondary' ? '#خبر' : '#جهان');
  }
  return [...new Set(tags)].slice(0, 3);
}

export function buildPostText({
  post,
  title,
  sourceLabel,
  channelUsername,
  includeSource = true,
  signatureBlankLine = true,
  postStyle = 'standard',
  signaturePrefix = '',
  hashtags = false,
}) {
  const raw = postStyle === 'standard' && !post ? title || '' : post || title || '';
  const withoutMetadata = ['standard', 'urgent', 'rumor', 'short', 'secondary'].includes(postStyle)
    ? stripPostMetadata(raw)
    : raw;
  let body;
  if (postStyle === 'urgent' || postStyle === 'rumor') {
    body = normalizeUrgentPost(withoutMetadata, postStyle === 'rumor' ? 'rumor' : 'report');
  } else if (postStyle === 'short') {
    body = normalizeShortPost(withoutMetadata);
  } else if (postStyle === 'secondary') {
    body = normalizeSecondaryPost(withoutMetadata);
  } else {
    body = normalizePost(withoutMetadata);
  }
  body = sanitizeHtml(body);
  const forceSource = postStyle === 'secondary';
  const sourceLine = sourceLabel && (includeSource || forceSource)
    ? postStyle === 'secondary'
      ? `\n\n<blockquote><i>منبع: ${sanitizeHtml(sourceLabel)}</i></blockquote>`
      : `\n\nمنبع: ${sanitizeHtml(sourceLabel)}`
    : '';
  const tagList = hashtags === false
    ? []
    : Array.isArray(hashtags)
      ? hashtags.filter((tag) => typeof tag === 'string' && /^#[\p{L}\p{N}_]+$/u.test(tag)).slice(0, 6)
      : hashtagsForPost(body, postStyle);
  const tagLine = tagList.length > 0 ? `\n\n${tagList.join(' ')}` : '';
  const text = directionSafe(`${body}${sourceLine}${tagLine}`);
  const signature = channelUsername ? `${signatureBlankLine ? '\n\n' : '\n'}${signaturePrefix}${channelUsername}` : '';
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
