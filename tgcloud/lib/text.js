const LRI = '\u2066';
const PDI = '\u2069';
const SKIP_RE = /(<[^>]+>|&[a-zA-Z][a-zA-Z0-9]*;)/g;
const LATIN_RE = /[A-Za-z0-9][A-Za-z0-9@._:+\-/%#]*/g;
const EMOJI_ONLY_RE = /^[\p{Extended_Pictographic}\p{Regional_Indicator}\uFE0F\u200D\s]+$/u;

const RTL_RE = /[\u0600-\u06FF]/;

export function directionSafe(text) {
  if (typeof text !== 'string' || text.length === 0) return text;
  if (!RTL_RE.test(text)) return text;
  return text
    .split(SKIP_RE)
    .map((part) => (part.startsWith('<') || part.startsWith('&') ? part : part.replace(LATIN_RE, (m) => `${LRI}${m}${PDI}`)))
    .join('');
}

export function sanitizeHtml(text) {
  if (typeof text !== 'string' || text.length === 0) return text;
  const escaped = text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
  const withOpeningTags = escaped.replace(/&lt;(b|i|u|s|blockquote|code|pre)&gt;/gi, '<$1>');
  return withOpeningTags.replace(new RegExp('&lt;/(b|i|u|s|blockquote|code|pre)&gt;', 'gi'), '</$1>');
}

export function normalizePost(text) {
  if (typeof text !== 'string' || text.length === 0) return text;
  const lines = text.split('\n');
  if (lines.length > 1 && EMOJI_ONLY_RE.test(lines[0])) {
    return `${lines[0].trim()} ${lines.slice(1).join('\n')}`;
  }
  return text;
}
