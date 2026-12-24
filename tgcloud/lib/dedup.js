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

function tokenSet(text) {
  const normalized = normalizeDedupText(text);
  if (!normalized) return new Set();
  const words = normalized.split(' ').filter((word) => word.length > 1 && !STOPWORDS.has(word));
  return new Set(words.length > 0 ? words : normalized.split(' ').filter(Boolean));
}

export function similarity(left, right) {
  const a = normalizeDedupText(left);
  const b = normalizeDedupText(right);
  if (!a || !b) return 0;
  if (a === b) return 1;
  const leftTokens = tokenSet(a);
  const rightTokens = tokenSet(b);
  if (leftTokens.size === 0 || rightTokens.size === 0) return 0;
  let intersection = 0;
  for (const token of leftTokens) if (rightTokens.has(token)) intersection += 1;
  return (2 * intersection) / (leftTokens.size + rightTokens.size);
}

export function findDuplicate(candidate, items, { now = Date.now(), windowMs = DEFAULT_DEDUP_WINDOW_MS } = {}) {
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
    const contentScore = similarity(candidateContent, existingContent);
    if (titleEqual && (!candidateContent || !existingContent || contentScore >= 0.2)) return existing;
    const titleScore = similarity(candidateTitle, existingTitle);
    if (titleScore >= 0.88 && (!candidateContent || !existingContent || contentScore >= 0.35)) return existing;
    if (contentScore >= 0.9 && titleScore >= 0.25) return existing;
  }
  return null;
}
