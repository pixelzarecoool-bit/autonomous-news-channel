export function explainError(message) {
  const m = String(message || '');
  if (m.includes('429')) return 'Rate limit or quota reached — add another GROQ_API_KEYS or OPENROUTER_API_KEY, or wait for the provider quota to reset; items remain queued.';
  if (m.includes('401') || m.includes('403')) return 'API key may be invalid or revoked — check your platform secrets.';
  if (m.includes('404')) return 'Model or endpoint not found — auto-discovery will retry; check GROQ_MODEL if you set one.';
  if (m.includes('HTTP')) return 'The source or API returned an HTTP error — check the URL or service status.';
  return 'Unexpected error — check the Worker logs for details.';
}
