const LRI = '\u2066';
const PDI = '\u2069';

export function directionSafe(text) {
  if (typeof text !== 'string' || text.length === 0) return text;
  return text.replace(/[A-Za-z0-9][A-Za-z0-9@._:+\-/%#]*/g, (match) => `${LRI}${match}${PDI}`);
}
