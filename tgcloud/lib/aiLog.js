const STATUS_EMOJI = {
  published: '✅',
  draft: '📝',
  rejected: '❌',
  failed: '⚠️',
  new: '🆕',
};

function generatedTime(item) {
  const parsed = Date.parse(item.ai?.generatedAt || item.createdAt || '');
  return Number.isFinite(parsed) ? parsed : 0;
}

function cleanHeadline(item) {
  const firstLine = String(item.post || item.title || '(untitled)')
    .split('\n')
    .find((line) => line.trim()) || String(item.title || '(untitled)');
  return firstLine.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim().slice(0, 100);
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

export function buildAiLog(items, limit = 10) {
  const all = Array.isArray(items) ? items : [];
  const generated = all
    .filter((item) => item.ai?.provider && item.ai?.model)
    .sort((a, b) => generatedTime(b) - generatedTime(a) || (b.id || 0) - (a.id || 0));
  if (generated.length === 0) {
    return '🤖 AI generation log\n\nNo AI metadata yet. New generated posts will appear here.';
  }
  const safeLimit = Math.min(Math.max(Number.isInteger(Number(limit)) ? Number(limit) : 10, 1), 10);
  const lines = ['🤖 AI generation log', '', 'Provider / model totals:'];
  for (const stat of summarizeAiUsage(all).slice(0, 5)) {
    const outcomes = [`✅ ${stat.published} published`, `📝 ${stat.draft} draft`, `❌ ${stat.rejected} rejected`];
    if (stat.failed > 0) outcomes.push(`⚠️ ${stat.failed} failed`);
    if (stat.new > 0) outcomes.push(`🆕 ${stat.new} new`);
    lines.push(`• ${stat.key} — ${stat.total} total | ${outcomes.join(' | ')}`);
  }
  lines.push('', 'Recent posts:');
  for (const item of generated.slice(0, safeLimit)) {
    const time = String(item.ai.generatedAt || item.createdAt || '').slice(0, 16).replace('T', ' ') || 'unknown';
    lines.push(`${STATUS_EMOJI[item.status] || '•'} #${item.id} — ${item.ai.provider} / ${item.ai.model}\n   ${cleanHeadline(item)}\n   ${time} UTC`);
  }
  return lines.join('\n');
}
