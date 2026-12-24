export function ensureSourceScanStat(stats, sourceId) {
  if (!stats[sourceId]) {
    stats[sourceId] = { fetched: 0, inserted: 0, duplicates: 0, errors: 0, error: null };
  }
  return stats[sourceId];
}

export function finalizeSourceStats(previous, current, sources, time) {
  const finalized = Object.fromEntries(
    Object.entries(previous && typeof previous === 'object' ? previous : {})
      .map(([id, stat]) => [id, { ...stat }]),
  );
  for (const source of Array.isArray(sources) ? sources : []) {
    const prior = finalized[source.id] || {};
    const scan = current[source.id] || {};
    finalized[source.id] = {
      ...prior,
      name: source.name || prior.name || source.id,
      fetched: (prior.fetched || 0) + (scan.fetched || 0),
      inserted: (prior.inserted || 0) + (scan.inserted || 0),
      duplicates: (prior.duplicates || 0) + (scan.duplicates || 0),
      errors: (prior.errors || 0) + (scan.errors || 0),
      lastScanAt: time,
      lastScanFetched: scan.fetched || 0,
      lastScanInserted: scan.inserted || 0,
      lastScanDuplicates: scan.duplicates || 0,
      lastError: scan.error || null,
    };
  }
  return finalized;
}

export function totalSourceFetches(stats) {
  return Object.values(stats && typeof stats === 'object' ? stats : {})
    .reduce((total, stat) => total + (Number(stat?.fetched) || 0), 0);
}

function tehranTime(value) {
  const parsed = Date.parse(value || '');
  if (!Number.isFinite(parsed)) return 'unknown';
  return `${new Date(parsed + 3.5 * 60 * 60 * 1000).toISOString().slice(0, 16).replace('T', ' ')} Tehran`;
}

function compactError(value) {
  return String(value || '').replace(/\s+/g, ' ').trim().slice(0, 120);
}

export function buildSourceStatsReport(sourceStats, sources, items) {
  const stats = sourceStats && typeof sourceStats === 'object' ? sourceStats : {};
  const sourceList = Array.isArray(sources) ? sources : [];
  const sourceMap = new Map(sourceList.map((source) => [source.id, source]));
  const ids = new Set([...sourceMap.keys(), ...Object.keys(stats)]);
  const queue = new Map();
  for (const item of Array.isArray(items) ? items : []) {
    if (!item?.sourceId) continue;
    ids.add(item.sourceId);
    if (!queue.has(item.sourceId)) queue.set(item.sourceId, { new: 0, draft: 0, published: 0, rejected: 0, failed: 0 });
    const counts = queue.get(item.sourceId);
    if (Object.prototype.hasOwnProperty.call(counts, item.status)) counts[item.status] += 1;
  }
  const rows = [...ids].map((id) => {
    const source = sourceMap.get(id);
    const stat = stats[id] || {};
    return {
      id,
      name: source?.name || stat.name || (id === 'forward' ? 'Forwarded posts' : id),
      active: source ? source.active !== false : id === 'forward',
      priority: source?.priority || (id === 'forward' ? 100 : 0),
      ...stat,
      queue: queue.get(id) || { new: 0, draft: 0, published: 0, rejected: 0, failed: 0 },
    };
  }).sort((a, b) => b.priority - a.priority || a.name.localeCompare(b.name));
  const lines = [
    '📊 Source fetch statistics',
    `Total fetched: ${totalSourceFetches(stats)} | Tracked sources: ${rows.length}`,
    '',
  ];
  if (rows.length === 0) lines.push('No sources tracked yet. Run /scan or wait for the next cron.');
  for (const row of rows) {
    lines.push(`${row.active ? '✅' : '⛔'} ${row.name} (${row.id}) | Fetched ${row.fetched || 0} | New ${row.inserted || 0} | Dup ${row.duplicates || 0} | Err ${row.errors || 0}`);
    const last = row.lastScanAt
      ? `Last: ${row.lastScanFetched || 0} fetched / ${row.lastScanInserted || 0} new at ${tehranTime(row.lastScanAt)}`
      : 'Last: no scan yet';
    lines.push(`   Queue: ${row.queue.new} new | ${row.queue.draft} draft | ${row.queue.published} published | ${last}${row.lastError ? ` | Error: ${compactError(row.lastError)}` : ''}`);
  }
  const text = lines.join('\n').trim();
  if (text.length <= 3900) return text;
  return `${text.slice(0, 3899)}…`;
}
