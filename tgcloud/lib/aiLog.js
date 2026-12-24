const STATUS_EMOJI = {
  published: '✅',
  draft: '📝',
  rejected: '❌',
  failed: '⚠️',
  new: '🆕',
};

export const AI_LOG_DEFAULT_LIMIT = 5;
export const AI_LOG_MAX_LIMIT = 10;
const MAX_LOG_CHARS = 3900;

function generatedTime(item) {
  const parsed = Date.parse(item.ai?.generatedAt || item.createdAt || '');
  return Number.isFinite(parsed) ? parsed : 0;
}

function cleanText(value, maxLength = 100) {
  return String(value || '')
    .replace(/<[^>]+>/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLength);
}

function headline(item) {
  const firstLine = String(item.post || item.title || '(untitled)')
    .split('\n')
    .find((line) => line.trim()) || String(item.title || '(untitled)');
  return cleanText(firstLine, 100);
}

function sourceText(item) {
  const id = item.sourceId || 'unknown';
  const name = item.sourceLabel || item.sourceName || (item.sourceId === 'forward' ? 'Forwarded post' : id);
  const cleanName = cleanText(name, 60);
  const cleanId = cleanText(id, 60);
  if (item.sourceId === 'forward') return `Forward from ${cleanName} (${cleanId})`;
  return cleanName === cleanId ? cleanId : `${cleanName} (${cleanId})`;
}

function mediaLabel(item) {
  if (['video', 'photo', 'text'].includes(item.publishedMedia)) return item.publishedMedia;
  if (item.videoFileId || item.raw?.videoFileId) return 'video';
  if (item.photoFileId || item.imageUrl || item.raw?.photoFileId || item.raw?.imageUrl) return 'photo';
  return 'none';
}

function tehranTime(value) {
  const parsed = Date.parse(value || '');
  if (!Number.isFinite(parsed)) return 'unknown';
  return `${new Date(parsed + 3.5 * 60 * 60 * 1000).toISOString().slice(0, 16).replace('T', ' ')} Tehran`;
}

function statusLabel(status) {
  return ({ published: 'Published', draft: 'Draft', rejected: 'Rejected', failed: 'Failed', new: 'New' })[status] || 'Unknown';
}

function formatEntry(item, index) {
  const status = item.status || 'unknown';
  const lines = [
    `${index + 1}) ${STATUS_EMOJI[status] || '•'} #${item.id ?? '?'} — ${statusLabel(status)}`,
    `   Headline: ${headline(item)}`,
    `   Source: ${sourceText(item)}`,
    `   AI: ${cleanText(item.ai.provider, 40)} / ${cleanText(item.ai.model, 70)}`,
    `   Original: ${cleanText(item.title || '(untitled)', 100)}`,
  ];
  if (item.url) lines.push(`   Link: ${cleanText(item.url, 120)}`);
  lines.push(`   Time: ${tehranTime(item.ai.generatedAt || item.createdAt)} | Importance: ${item.importance || 'unknown'} | Retries: ${item.retries || 0}`);
  if (item.status === 'published' && item.publishedAt) lines.push(`   Published: ${tehranTime(item.publishedAt)}`);
  lines.push(`   Media: ${mediaLabel(item)}`);
  return lines.join('\n');
}

export function summarizeAiUsage(items) {
  const stats = new Map();
  for (const item of Array.isArray(items) ? items : []) {
    const provider = item.ai?.provider;
    const model = item.ai?.model;
    if (!provider || !model) continue;
    const key = `${provider} / ${model}`;
    if (!stats.has(key)) {
      stats.set(key, { key, provider, model, total: 0, published: 0, draft: 0, rejected: 0, failed: 0, new: 0 });
    }
    const stat = stats.get(key);
    stat.total += 1;
    if (Object.prototype.hasOwnProperty.call(stat, item.status)) stat[item.status] += 1;
  }
  return [...stats.values()].sort((a, b) => b.total - a.total || a.key.localeCompare(b.key));
}

export function buildAiLog(items, limit = AI_LOG_DEFAULT_LIMIT) {
  const all = Array.isArray(items) ? items : [];
  const generated = all
    .filter((item) => item.ai?.provider && item.ai?.model)
    .sort((a, b) => generatedTime(b) - generatedTime(a) || (b.id || 0) - (a.id || 0));
  if (generated.length === 0) {
    return '🤖 AI generation log\n\nNo AI metadata yet. New generated posts will appear here.';
  }
  const numericLimit = Number(limit);
  const safeLimit = Math.min(Math.max(Number.isInteger(numericLimit) ? numericLimit : AI_LOG_DEFAULT_LIMIT, 1), AI_LOG_MAX_LIMIT);
  const headerLines = ['🤖 AI generation log', '', '📊 Model totals:'];
  for (const stat of summarizeAiUsage(all).slice(0, 3)) {
    const outcomes = [`✅ ${stat.published} published`, `📝 ${stat.draft} draft`, `❌ ${stat.rejected} rejected`];
    if (stat.failed > 0) outcomes.push(`⚠️ ${stat.failed} failed`);
    if (stat.new > 0) outcomes.push(`🆕 ${stat.new} new`);
    headerLines.push(`• ${stat.key} — ${stat.total} total | ${outcomes.join(' | ')}`);
  }
  const entries = generated.slice(0, safeLimit).map(formatEntry);
  const legacyCount = all.length - generated.length;
  const render = (selected, truncated = false) => {
    const lines = [...headerLines, '', '📰 Recent generations (newest first):', '', selected.join('\n\n')];
    if (selected.length < generated.length) lines.push('', `… Showing ${selected.length} of ${generated.length} recent generations.`);
    if (legacyCount > 0) lines.push('', `${legacyCount} older item(s) without AI metadata were omitted.`);
    if (truncated) lines.push('', '… Log truncated; use a smaller /ailog limit.');
    return lines.join('\n');
  };
  let selected = entries;
  let text = render(selected);
  while (selected.length > 1 && text.length > MAX_LOG_CHARS) {
    selected = selected.slice(0, -1);
    text = render(selected, true);
  }
  if (text.length > MAX_LOG_CHARS) return `${text.slice(0, MAX_LOG_CHARS - 1)}…`;
  return text;
}
