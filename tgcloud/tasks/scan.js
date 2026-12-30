import { fetch, tasks } from 'sdk';
import db, { eq, asc } from 'sdk/db';
import { items } from '../schema.js';
import { getSources, getSetting, setSetting } from '../lib/settings.js';
import { parseFeed, itemGuid, cleanUrl } from '../lib/rss.js';
import { DEFAULTS } from '../lib/config.js';
import { dedupMetadata, findDuplicate, permanentDedupKeys } from '../lib/dedup.js';
import { classifyPostStyle, sourcePostStyle } from '../lib/sourcePolicy.js';

export default async function (input, ctx) {
  const sources = await getSources();
  const knownSourceIds = new Set(sources.map((source) => source.id));
  const active = sources.filter((source) => source.type === 'rss' && source.active !== false);
  const activeSourceIds = new Set(active.map((source) => source.id));
  const stats = { time: new Date().toISOString(), fetched: 0, inserted: 0, queued: 0, inactiveCleaned: 0, duplicates: 0, errors: [] };
  const existingItems = await db.select().from(items).all();
  const rememberExpired = async (item) => {
    for (const key of permanentDedupKeys(item)) await setSetting(`expired:${key}`, true);
  };

  for (const item of [...existingItems]) {
    if (item.sourceId === 'forward' || knownSourceIds.has(item.sourceId) || item.status === 'published') continue;
    await rememberExpired(item);
    await db.delete(items).where(eq(items.id, item.id)).run();
    const index = existingItems.indexOf(item);
    if (index >= 0) existingItems.splice(index, 1);
    stats.inactiveCleaned += 1;
  }

  for (const source of active) {
    try {
      const res = await fetch(source.url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const xml = await res.text();
      const feedItems = parseFeed(xml, { limit: DEFAULTS.feedItemLimit });
      stats.fetched += feedItems.length;
      for (const feedItem of feedItems) {
        const candidate = {
          sourceId: source.id,
          guid: itemGuid(feedItem, source.id),
          title: (feedItem.title || '(untitled)').slice(0, 500),
          url: cleanUrl(feedItem.link),
          content: feedItem.content || '',
          status: 'new',
          raw: {
            sourceName: source.name,
            sourceLabel: source.label || source.name,
            sourceProfile: source.profile || null,
            published: feedItem.published || null,
            imageUrl: feedItem.image || null,
            images: feedItem.images || (feedItem.image ? [feedItem.image] : []),
            videoUrl: feedItem.videoUrl || null,
            videos: feedItem.videos || (feedItem.videoUrl ? [feedItem.videoUrl] : []),
            media: feedItem.media || [],
            contentLineCount: feedItem.contentLineCount ?? 0,
            postStyle: classifyPostStyle({ title: feedItem.title, content: feedItem.content, contentLineCount: feedItem.contentLineCount }, source),
            sourceKind: sourcePostStyle(source),
            feedPublishedAt: feedItem.published || null,
          },
        };
        candidate.dedup = dedupMetadata(candidate);
        candidate.raw.dedup = candidate.dedup;
        const permanentKeys = permanentDedupKeys(candidate);
        let expired = false;
        for (const key of permanentKeys) {
          if (await getSetting(`expired:${key}`, false)) {
            expired = true;
            break;
          }
        }
        if (expired) {
          stats.duplicates += 1;
          continue;
        }
        const duplicate = findDuplicate(candidate, existingItems, { windowMs: DEFAULTS.storyDedupWindowMs });
        if (duplicate) {
          stats.duplicates += 1;
          for (const key of permanentKeys) await setSetting(`expired:${key}`, true);
          continue;
        }
        const rows = await db.insert(items)
          .values({
            sourceId: candidate.sourceId,
            guid: candidate.guid,
            title: candidate.title,
            url: candidate.url,
            content: candidate.content,
            status: 'new',
            raw: candidate.raw,
          })
          .onConflictDoNothing({ target: items.guid })
          .returning({ id: items.id })
          .run();
        if (rows.length > 0) {
          stats.inserted += 1;
          existingItems.push({ ...candidate, id: rows[0].id });
        } else {
          stats.duplicates += 1;
        }
      }
    } catch (e) {
      stats.errors.push(`${source.name || source.url}: ${e.message}`);
      console.error('feed fetch failed', { source: source.url, error: e.message });
    }
  }

  const pending = (await db.select().from(items)
    .where(eq(items.status, 'new'))
    .orderBy(asc(items.id))
    .all())
    .filter((item) => item.sourceId === 'forward' || activeSourceIds.has(item.sourceId))
    .slice(0, DEFAULTS.pendingPerScan);
  for (const item of pending) {
    await tasks.enqueue('process', { itemId: item.id });
    stats.queued++;
  }

  await setSetting('last_scan', stats);
  console.log('scan finished', stats);
}
