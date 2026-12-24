import { cleanUrl, hashText, stripHtml } from './rss.js';

export const DEFAULT_DEDUP_WINDOW_MS = 3 * 24 * 60 * 60 * 1000;

const STOPWORDS = new Set([
  'و', 'در', 'به', 'از', 'که', 'این', 'آن', 'با', 'بر', 'برای', 'است', 'شد', 'شدند', 'ها', 'های', 'یک',
  'a', 'an', 'the', 'of', 'to', 'in', 'on', 'for', 'with', 'is', 'are', 'was', 'were', 'by', 'at', 'as',
]);

export function normalizeDedupText(value) {
  return stripHtml(String(value || ''))
    .toLowerCase()
    .replace(/[يى]/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/[آأإ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/[\u064B-\u0652\u0670]/g, '')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function isTrackingParam(key) {
  return /^(utm_|at_|fbclid$|gclid$|mc_cid$|mc_eid$|spm$|cmpid$)/i.test(key);
}

export function canonicalUrl(value) {
  const cleaned = cleanUrl(value);
  if (!cleaned) return '';
  try {
    const parsed = new URL(cleaned);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return cleaned;
    parsed.protocol = 'https:';
    parsed.hostname = parsed.hostname.toLowerCase().replace(/^www\./, '');
    if (parsed.hostname === 'telegram.me') parsed.hostname = 't.me';
    parsed.hash = '';
    const params = [...parsed.searchParams.entries()]
      .filter(([key]) => !isTrackingParam(key))
      .sort(([aKey, aValue], [bKey, bValue]) => aKey.localeCompare(bKey) || aValue.localeCompare(bValue));
    parsed.search = '';
    for (const [key, val] of params) parsed.searchParams.append(key, val);
    const pathname = parsed.pathname.replace(/\/+$/, '') || '/';
    return `${parsed.protocol}//${parsed.host}${pathname}${parsed.search}`;
  } catch {
    return cleaned;
  }
}

export function dedupMetadata(item) {
  const url = canonicalUrl(item?.url || item?.link);
  const title = normalizeDedupText(item?.title);
  const content = normalizeDedupText(item?.content);
  return {
    ...(url ? { url: `url:${hashText(url)}` } : {}),
    ...(title ? { title: `title:${hashText(title)}` } : {}),
    ...(content ? { content: `content:${hashText(content)}` } : {}),
  };
}

export function dedupKeys(item) {
  const keys = item?.guid ? [String(item.guid)] : [];
  const metadata = { ...dedupMetadata(item), ...(item?.dedup || item?.raw?.dedup || {}) };
  for (const key of Object.values(metadata)) if (key) keys.push(key);
  return [...new Set(keys)];
}

export function permanentDedupKeys(item) {
  const keys = item?.guid ? [String(item.guid)] : [];
  const urlKey = item?.dedup?.url || item?.raw?.dedup?.url || dedupMetadata(item).url;
  if (urlKey) keys.push(urlKey);
  return [...new Set(keys)];
}

function itemTime(item) {
  const raw = item?.feedPublishedAt || item?.raw?.feedPublishedAt || item?.published || item?.createdAt;
  if (raw instanceof Date) return raw.getTime();
  if (typeof raw === 'number') return raw;
  const parsed = Date.parse(raw || '');
  return Number.isFinite(parsed) ? parsed : null;
}

function withinWindow(candidate, existing, now, windowMs) {
  const candidateTime = itemTime(candidate) ?? now;
  const existingTime = itemTime(existing) ?? candidateTime;
  return Math.abs(candidateTime - existingTime) <= windowMs;
}

function tokenSetFromNormalized(normalized) {
  if (!normalized) return new Set();
  const words = normalized.split(' ').filter((word) => word.length > 1 && !STOPWORDS.has(word));
  return new Set(words.length > 0 ? words : normalized.split(' ').filter(Boolean));
}

function similarityNormalized(a, b) {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const leftTokens = tokenSetFromNormalized(a);
  const rightTokens = tokenSetFromNormalized(b);
  if (leftTokens.size === 0 || rightTokens.size === 0) return 0;
  let intersection = 0;
  for (const token of leftTokens) if (rightTokens.has(token)) intersection += 1;
  return (2 * intersection) / (leftTokens.size + rightTokens.size);
}

export function similarity(left, right) {
  return similarityNormalized(normalizeDedupText(left), normalizeDedupText(right));
}

function prepareDedupEntry(item) {
  return {
    item,
    guid: item?.guid ? String(item.guid) : null,
    urlKey: item?.dedup?.url || item?.raw?.dedup?.url || dedupMetadata(item).url || null,
    title: normalizeDedupText(item?.title),
    content: normalizeDedupText(item?.content),
    time: itemTime(item),
  };
}

export function createDedupIndex(items) {
  const index = { entries: [], byGuid: new Map(), byUrl: new Map() };
  for (const item of Array.isArray(items) ? items : []) addDedupItem(index, item);
  return index;
}

export function addDedupItem(index, item) {
  const entry = prepareDedupEntry(item);
  index.entries.push(entry);
  if (entry.guid && !index.byGuid.has(entry.guid)) index.byGuid.set(entry.guid, entry);
  if (entry.urlKey && !index.byUrl.has(entry.urlKey)) index.byUrl.set(entry.urlKey, entry);
  return entry;
}

export function findDuplicateIndexed(candidate, index, { now = Date.now(), windowMs = DEFAULT_DEDUP_WINDOW_MS } = {}) {
  const candidateEntry = prepareDedupEntry(candidate);
  if (candidateEntry.guid && index.byGuid.has(candidateEntry.guid)) return index.byGuid.get(candidateEntry.guid).item;
  if (candidateEntry.urlKey && index.byUrl.has(candidateEntry.urlKey)) return index.byUrl.get(candidateEntry.urlKey).item;
  const candidateTime = candidateEntry.time ?? now;
  for (const entry of index.entries) {
    if (entry.item === candidate) continue;
    const existingTime = entry.time ?? candidateTime;
    if (Math.abs(candidateTime - existingTime) > windowMs) continue;
    const titleEqual = candidateEntry.title && entry.title && candidateEntry.title === entry.title;
    const contentEqual = candidateEntry.content && entry.content && candidateEntry.content === entry.content;
    if (contentEqual) return entry.item;
    const sameSource = candidate?.sourceId && entry.item?.sourceId && String(candidate.sourceId) === String(entry.item.sourceId);
    if (sameSource) continue;
    const contentScore = similarityNormalized(candidateEntry.content, entry.content);
    if (titleEqual && (!candidateEntry.content || !entry.content || contentScore >= 0.2)) return entry.item;
    const titleScore = similarityNormalized(candidateEntry.title, entry.title);
    if (titleScore >= 0.88 && (!candidateEntry.content || !entry.content || contentScore >= 0.35)) return entry.item;
    if (contentScore >= 0.9 && titleScore >= 0.25) return entry.item;
  }
  return null;
}

export function findDuplicate(candidate, items, { now = Date.now(), windowMs = DEFAULT_DEDUP_WINDOW_MS, index = null } = {}) {
  if (index) return findDuplicateIndexed(candidate, index, { now, windowMs });
  if (!Array.isArray(items)) return null;
  const candidateGuid = candidate?.guid ? String(candidate.guid) : null;
  const candidateUrlKey = candidate?.dedup?.url || candidate?.raw?.dedup?.url || dedupMetadata(candidate).url;
  const candidateTitle = normalizeDedupText(candidate?.title);
  const candidateContent = normalizeDedupText(candidate?.content);
  for (const existing of items) {
    if (!existing || existing === candidate) continue;
    if (candidateGuid && existing.guid && candidateGuid === String(existing.guid)) return existing;
    const existingUrlKey = existing?.dedup?.url || existing?.raw?.dedup?.url || dedupMetadata(existing).url;
    if (candidateUrlKey && existingUrlKey && candidateUrlKey === existingUrlKey) return existing;
    if (!withinWindow(candidate, existing, now, windowMs)) continue;
    const existingTitle = normalizeDedupText(existing.title);
    const existingContent = normalizeDedupText(existing.content);
    const titleEqual = candidateTitle && existingTitle && candidateTitle === existingTitle;
    const contentEqual = candidateContent && existingContent && candidateContent === existingContent;
    if (contentEqual) return existing;
    const sameSource = candidate?.sourceId && existing?.sourceId && String(candidate.sourceId) === String(existing.sourceId);
    if (sameSource) continue;
    const contentScore = similarity(candidateContent, existingContent);
    if (titleEqual && (!candidateContent || !existingContent || contentScore >= 0.2)) return existing;
    const titleScore = similarity(candidateTitle, existingTitle);
    if (titleScore >= 0.88 && (!candidateContent || !existingContent || contentScore >= 0.35)) return existing;
    if (contentScore >= 0.9 && titleScore >= 0.25) return existing;
  }
  return null;
}
