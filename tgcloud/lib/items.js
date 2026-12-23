export const STALE_ITEM_STATUSES = new Set(['new', 'draft', 'failed', 'rejected']);

export function isStaleItem(item, now, maxAgeMs) {
  if (!STALE_ITEM_STATUSES.has(item?.status)) return false;
  const createdAt = Date.parse(item?.createdAt);
  return Number.isFinite(createdAt) && createdAt <= now - maxAgeMs;
}
