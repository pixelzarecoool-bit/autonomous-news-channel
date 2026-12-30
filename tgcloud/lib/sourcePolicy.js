export const SOURCE_POLICY_DEFAULTS = {
  priority: 50,
  reviewMode: 'auto_important',
  urgentReports: false,
  requireBeatKeywords: false,
  maxPerScan: null,
  mediaPolicy: 'auto',
  telegramMirror: false,
  allowArticleImageLookup: true,
};

const BEAT_KEYWORDS = [
  'iran', 'irani', 'middle east', 'israel', 'israeli', 'usa', 'america', 'ukraine', 'russian', 'russia',
  'gaza', 'lebanon', 'syria', 'iraq', 'turkey', 'gulf', 'tehran', 'beirut', 'baghdad', 'damascus', 'kyiv',
  'ایران', 'ایرانی', 'خاورمیانه', 'اسرائیل', 'اسرائیلی', 'آمریکا', 'اوکراین', 'روسیه', 'روسی', 'غزه',
  'لبنان', 'سوریه', 'عراق', 'ترکیه', 'خلیج', 'تهران', 'بیروت', 'بغداد', 'دمشق', 'کی‌یف', 'انفجار',
  'حمله', 'موشک', 'پهپاد', 'جزیره', 'شهر',
];

const URGENT_EVENT_RE = /انفجار|انفجارات|منفجر|حمله|موشک|پهپاد|دრონ|تخریب|آتش‌سوزی|سقوط|explosion|explosions|attack|strike|missile|drone|airstrike/i;
const RUMOR_RE = /شایعه|گفته\s+می‌شود|حاکی\s+از|به\s+نقل\s+از|به\s+گزارش|گزارش\s+ها|به\s+گفته|ظاهراً|احتمال|rumou?rs?|reportedly|according\s+to/i;

function itemText(item) {
  return String(item?.content || item?.title || '').trim();
}

function compactText(value) {
  return String(value || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeSourcePolicy(source = {}) {
  return { ...SOURCE_POLICY_DEFAULTS, ...source };
}

export function hasBeatKeyword(item) {
  const text = compactText(`${item?.title || ''} ${item?.content || ''}`).toLowerCase();
  return BEAT_KEYWORDS.some((keyword) => text.includes(keyword.toLowerCase()));
}

export function classifyUrgentReport(item, source = {}) {
  const policy = normalizeSourcePolicy(source);
  if (!policy.urgentReports) return null;
  const raw = itemText(item);
  const hasLineCount = Number.isInteger(item?.contentLineCount);
  const lineCount = hasLineCount
    ? item.contentLineCount
    : String(raw || '').split(/\r?\n/).filter((line) => line.trim()).length;
  const missingMirrorLineCount = policy.telegramMirror && !hasLineCount && !/\r?\n/.test(String(raw || ''));
  if (!raw || lineCount > 1 || missingMirrorLineCount) return null;
  const text = compactText(raw);
  if (!text || text.length > 700 || !URGENT_EVENT_RE.test(text)) return null;
  return { type: RUMOR_RE.test(text) ? 'rumor' : 'report' };
}

export function isWfWitnessSource(source) {
  return source?.id === 'wfwitness' || source?.telegramMirror === true;
}

export function sourcePostStyle(source) {
  if (!source || source.id === 'forward') return 'standard';
  return isWfWitnessSource(source) ? 'wfwitness' : 'secondary';
}

export function isSecondarySource(source) {
  return sourcePostStyle(source) === 'secondary';
}

export function classifyPostStyle(item, source = {}) {
  const style = sourcePostStyle(source);
  if (style !== 'wfwitness') return style;
  const raw = [item?.title, itemText(item)].filter(Boolean).join(' ');
  const text = compactText(raw);
  if (/^(?:🚨\s*)?(?:فوری|گزارش مردمی)\s*[:：]/u.test(text)) return 'urgent';
  if (/^(?:⚠️\s*)?(?:شایعه|غیررسمی)\s*[:：]/u.test(text)) return 'rumor';
  const urgent = classifyUrgentReport({ ...item, content: raw }, source);
  if (urgent) return urgent.type === 'rumor' ? 'rumor' : 'urgent';
  const hasLineCount = Number.isInteger(item?.contentLineCount);
  const lineCount = hasLineCount
    ? item.contentLineCount
    : String(raw || '').split(/\r?\n/).filter((line) => line.trim()).length;
  const words = text.split(/\s+/).filter(Boolean);
  if (lineCount <= 1 && words.length <= 14 && !/[.!?؟。]\s+\S/.test(text)) return 'short';
  return 'standard';
}

export function triageItem(item, source = {}) {
  const policy = normalizeSourcePolicy(source);
  const urgent = classifyUrgentReport(item, policy);
  if (urgent) return { skip: false, urgent };
  if (policy.requireBeatKeywords && !hasBeatKeyword(item)) {
    return { skip: true, urgent: null, reason: 'outside_source_beat' };
  }
  return { skip: false, urgent: null };
}

export function shouldDiscardForPolicy(item, source = {}) {
  const policy = normalizeSourcePolicy(source);
  return policy.reviewMode === 'important_only' && item.importance !== 'high' && !item.urgent;
}

export function shouldAutoPublish({ item, source = null, autoPublish, channelId }) {
  if (!autoPublish || !channelId || item.sourceId === 'forward') return false;
  const policy = normalizeSourcePolicy(source || {});
  if (policy.reviewMode === 'draft_only' || policy.reviewMode === 'admin_review') return false;
  if (item.urgent) return true;
  return item.importance === 'high';
}

export function selectSourceBatch(sources, { cursor = 0, limit = 3 } = {}) {
  const sorted = [...(Array.isArray(sources) ? sources : [])]
    .map((source) => normalizeSourcePolicy(source))
    .sort((a, b) => b.priority - a.priority || String(a.id).localeCompare(String(b.id)));
  if (limit === null || limit === Infinity || limit >= sorted.length) return { sources: sorted, nextCursor: 0 };
  if (limit <= 0) return { sources: [], nextCursor: 0 };
  const primaryCount = limit <= 1 ? 0 : Math.min(2, limit - 1);
  const primary = sorted.slice(0, primaryCount);
  const rotating = sorted.slice(primaryCount);
  const rotatingCount = limit - primary.length;
  const batch = [...primary];
  const start = Number.isInteger(cursor) && rotating.length > 0 ? Math.abs(cursor) % rotating.length : 0;
  for (let index = 0; index < rotatingCount; index += 1) {
    batch.push(rotating[(start + index) % rotating.length]);
  }
  return { sources: batch, nextCursor: rotating.length === 0 ? 0 : (start + rotatingCount) % rotating.length };
}

export function selectPendingItems(items, sources, { limit = 5 } = {}) {
  const sourceMap = new Map((Array.isArray(sources) ? sources : []).map((source) => [source.id, normalizeSourcePolicy(source)]));
  const counts = new Map();
  const selected = [];
  const sorted = [...(Array.isArray(items) ? items : [])].sort((a, b) => {
    const priorityDifference = (sourceMap.get(b.sourceId)?.priority || 0) - (sourceMap.get(a.sourceId)?.priority || 0);
    return priorityDifference || (a.id || 0) - (b.id || 0);
  });
  for (const item of sorted) {
    if (selected.length >= limit) break;
    const maximum = sourceMap.get(item.sourceId)?.maxPerScan;
    const count = counts.get(item.sourceId) || 0;
    if (maximum !== null && maximum !== undefined && count >= maximum) continue;
    selected.push(item);
    counts.set(item.sourceId, count + 1);
  }
  return selected;
}

export function selectPendingItemsRoundRobin(items, sources, { limit = 5, cursor = 0 } = {}) {
  const sourceList = [...(Array.isArray(sources) ? sources : [])]
    .filter((source) => source && source.active !== false)
    .map((source) => normalizeSourcePolicy(source))
    .sort((a, b) => b.priority - a.priority || String(a.id).localeCompare(String(b.id)));
  const sourceMap = new Map(sourceList.map((source) => [source.id, source]));
  const groups = new Map();
  for (const item of Array.isArray(items) ? items : []) {
    if (!item || item.sourceId === undefined || item.sourceId === null) continue;
    if (item.status && item.status !== 'new') continue;
    if (!groups.has(item.sourceId)) groups.set(item.sourceId, []);
    groups.get(item.sourceId).push(item);
  }
  const sourceIds = sourceList.map((source) => source.id);
  for (const sourceId of groups.keys()) {
    if (!sourceIds.includes(sourceId)) sourceIds.push(sourceId);
  }
  for (const group of groups.values()) {
    group.sort((a, b) => (Boolean(b.urgent) - Boolean(a.urgent)) || (a.id || 0) - (b.id || 0));
  }
  const total = sourceIds.length;
  const safeLimit = Math.max(0, Math.floor(Number(limit) || 0));
  if (total === 0 || safeLimit === 0) return { items: [], nextCursor: 0 };
  const start = Number.isInteger(cursor) ? Math.abs(cursor) % total : 0;
  const selected = [];
  const counts = new Map();
  let lastSelectedOffset = -1;
  for (let pass = 0; pass < 2 && selected.length < safeLimit; pass += 1) {
    for (let offset = 0; offset < total && selected.length < safeLimit; offset += 1) {
      const sourceId = sourceIds[(start + offset) % total];
      const group = groups.get(sourceId) || [];
      const maximum = sourceMap.get(sourceId)?.maxPerScan;
      const count = counts.get(sourceId) || 0;
      if (group.length === 0 || (maximum !== null && maximum !== undefined && count >= maximum)) continue;
      selected.push(group.shift());
      counts.set(sourceId, count + 1);
      lastSelectedOffset = offset;
    }
  }
  const nextCursor = selected.length > 0
    ? (start + lastSelectedOffset + 1) % total
    : (start + 1) % total;
  return { items: selected, nextCursor };
}
