import { fetch, tasks } from 'sdk';
import db, { eq, asc } from 'sdk/db';
import { items } from '../schema.js';
import { getSources, getSetting, setSetting } from '../lib/settings.js';
import { parseFeed, itemGuid } from '../lib/rss.js';
import { DEFAULTS } from '../lib/config.js';

export default async function (input, ctx) {
  const sources = await getSources();
  const active = (Array.isArray(sources) ? sources : []).filter((s) => s.type === 'rss' && s.active !== false);
  const stats = { time: new Date().toISOString(), fetched: 0, inserted: 0, queued: 0, errors: [] };

  for (const source of active) {
    try {
      const res = await fetch(source.url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const xml = await res.text();
      const feedItems = parseFeed(xml, { limit: DEFAULTS.feedItemLimit });
      stats.fetched += feedItems.length;
      for (const item of feedItems) {
        const rows = await db.insert(items)
          .values({
            sourceId: source.id,
            guid: itemGuid(item, source.id),
            title: (item.title || '(untitled)').slice(0, 500),
            url: item.link || null,
            content: item.content || '',
            status: 'new',
            raw: { sourceName: source.name, published: item.published || null, imageUrl: item.image || null },
          })
          .onConflictDoNothing({ target: items.guid })
          .returning({ id: items.id })
          .run();
        if (rows.length > 0) stats.inserted++;
      }
    } catch (e) {
      stats.errors.push(`${source.name || source.url}: ${e.message}`);
      console.error('feed fetch failed', { source: source.url, error: e.message });
    }
  }

  const pending = await db.select().from(items)
    .where(eq(items.status, 'new'))
    .orderBy(asc(items.id))
    .limit(DEFAULTS.pendingPerScan)
    .all();
  for (const item of pending) {
    await tasks.enqueue('process', { itemId: item.id });
    stats.queued++;
  }

  await setSetting('last_scan', stats);
  console.log('scan finished', stats);
}
