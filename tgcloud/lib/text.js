const LRI = '\u2066';
const PDI = '\u2069';
const SKIP_RE = /(<[^>]+>|&[a-zA-Z][a-zA-Z0-9]*;)/g;
const LATIN_RE = /[A-Za-z0-9][A-Za-z0-9@._:+\-/%#]*/g;

export function directionSafe(text) {
  if (typeof text !== 'string' || text.length === 0) return text;
  return text
    .split(SKIP_RE)
    .map((part) => (part.startsWith('<') || part.startsWith('&') ? part : part.replace(LATIN_RE, (m) => `${LRI}${m}${PDI}`)))
    .join('');
}

export function sanitizeHtml(text) {
  if (typeof text !== 'string' || text.length === 0) return text;
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/&lt;b&gt;/g, '<b>')
    .replace(/&lt;\/b&gt;/g, '</b>');
}
