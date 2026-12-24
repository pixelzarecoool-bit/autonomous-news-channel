import { mergeSources, reconcileSources, SOURCE_PRESET_VERSION } from '../../tgcloud/lib/config.js';

export function createStore(env) {
  const DB = env.DB;
  let migrationChecked = false;

  async function getSetting(key, fallback = null) {
    const row = await DB.prepare('SELECT value FROM settings WHERE key = ?').bind(key).first();
    if (!row) return fallback;
    try {
      return JSON.parse(row.value);
    } catch {
      return fallback;
    }
  }

  async function setSetting(key, value) {
    await DB.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
      .bind(key, JSON.stringify(value))
      .run();
  }

  async function getSources() {
    const stored = await getSetting('sources', null);
    let sources = mergeSources(stored);
    if (!migrationChecked && Array.isArray(stored)) {
      migrationChecked = true;
      const version = await getSetting('source_preset_version', 0);
      if (version < SOURCE_PRESET_VERSION) {
        if (stored.length > 0) {
          const migrated = reconcileSources(sources);
          if (migrated.changed) {
            await setSources(migrated.sources);
            sources = migrated.sources;
          }
        }
        await setSetting('source_preset_version', SOURCE_PRESET_VERSION);
      }
    }
    return sources;
  }

  async function setSources(sources) {
    await setSetting('sources', sources);
  }

  function rowToItem(row) {
    const item = JSON.parse(row.data);
    item.id = row.id;
    return item;
  }

  async function listItems() {
    const { results } = await DB.prepare('SELECT id, data FROM items').all();
    return results.map(rowToItem);
  }

  async function getItemByGuid(guid) {
    const row = await DB.prepare('SELECT id, data FROM items WHERE guid = ?').bind(guid).first();
    if (row) return rowToItem(row);
    const expired = await getSetting(`expired:${guid}`, false);
    return expired ? { guid, status: 'expired' } : null;
  }

  async function getExpiredKeys(keys = null) {
    if (Array.isArray(keys)) {
      const uniqueKeys = [...new Set(keys.filter(Boolean))];
      if (uniqueKeys.length === 0) return [];
      const placeholders = uniqueKeys.map(() => '?').join(',');
      const { results } = await DB.prepare(`SELECT key FROM settings WHERE key IN (${placeholders})`)
        .bind(...uniqueKeys.map((key) => `expired:${key}`))
        .all();
      return results.map((row) => row.key.slice('expired:'.length));
    }
    const { results } = await DB.prepare("SELECT key FROM settings WHERE key LIKE 'expired:%'").all();
    return results.map((row) => row.key.slice('expired:'.length));
  }

  async function findItemsByKeys({ guids = [], urls = [] } = {}) {
    const clauses = [];
    const params = [];
    if (guids.length > 0) {
      clauses.push(`guid IN (${guids.map(() => '?').join(',')})`);
      params.push(...guids);
    }
    if (urls.length > 0) {
      clauses.push(`json_extract(data, '$.dedup.url') IN (${urls.map(() => '?').join(',')})`);
      params.push(...urls);
    }
    if (clauses.length === 0) return [];
    const { results } = await DB.prepare(`SELECT id, data FROM items WHERE ${clauses.join(' OR ')}`).bind(...params).all();
    return results.map(rowToItem);
  }

  async function listRecentItems(limit = 250) {
    const { results } = await DB.prepare('SELECT id, data FROM items ORDER BY id DESC LIMIT ?').bind(limit).all();
    return results.map(rowToItem);
  }

  async function listNewItems(limit = 100) {
    const { results } = await DB.prepare("SELECT id, data FROM items WHERE json_extract(data, '$.status') = 'new' ORDER BY id ASC LIMIT ?").bind(limit).all();
    return results.map(rowToItem);
  }

  async function listPrioritizedNewItems(sources, limit = 100) {
    const activeSources = (Array.isArray(sources) ? sources : []).filter((source) => source && source.id !== undefined && source.active !== false);
    const sourceIds = activeSources.map((source) => String(source.id));
    const params = [];
    const sourceClauses = [`json_extract(data, '$.sourceId') = 'forward'`];
    if (sourceIds.length > 0) {
      sourceClauses.push(`json_extract(data, '$.sourceId') IN (${sourceIds.map(() => '?').join(',')})`);
      params.push(...sourceIds);
    }
    const perSourceLimit = Math.max(1, Math.floor(Number(limit) || 100));
    const { results } = await DB.prepare(`
      WITH ranked AS (
        SELECT id, data, ROW_NUMBER() OVER (
          PARTITION BY json_extract(data, '$.sourceId')
          ORDER BY id ASC
        ) AS source_position
        FROM items
        WHERE json_extract(data, '$.status') = 'new'
          AND (${sourceClauses.join(' OR ')})
      )
      SELECT id, data FROM ranked WHERE source_position <= ?
    `).bind(...params, perSourceLimit).all();
    return results.map(rowToItem);
  }

  async function listUnapprovedItems(limit = 200) {
    const { results } = await DB.prepare("SELECT id, data FROM items WHERE json_extract(data, '$.status') IN ('new', 'draft', 'failed', 'rejected') ORDER BY id ASC LIMIT ?").bind(limit).all();
    return results.map(rowToItem);
  }

  async function listStaleItems(cutoff, limit = 100) {
    const { results } = await DB.prepare("SELECT id, data FROM items WHERE json_extract(data, '$.status') IN ('new', 'draft', 'failed', 'rejected') AND json_extract(data, '$.createdAt') <= ? ORDER BY id ASC LIMIT ?").bind(cutoff, limit).all();
    return results.map(rowToItem);
  }

  async function getScanLock() {
    const row = await DB.prepare("SELECT value FROM settings WHERE key = 'scan_lock'").first();
    if (!row) return null;
    try {
      return JSON.parse(row.value);
    } catch {
      return null;
    }
  }

  async function getItemById(id) {
    const row = await DB.prepare('SELECT id, data FROM items WHERE id = ?').bind(id).first();
    return row ? rowToItem(row) : null;
  }

  async function createItem(item) {
    const result = await DB.prepare('INSERT INTO items (guid, data) VALUES (?, ?)')
      .bind(item.guid, JSON.stringify(item))
      .run();
    item.id = result.meta.last_row_id;
    return item;
  }

  async function updateItem(item) {
    const { id, ...data } = item;
    await DB.prepare('UPDATE items SET data = ? WHERE id = ?').bind(JSON.stringify(data), id).run();
  }

  async function deleteItem(id) {
    await DB.prepare('DELETE FROM items WHERE id = ?').bind(id).run();
  }

  async function acquireScanLock(ttlMs = 10 * 60 * 1000) {
    const owner = crypto.randomUUID();
    const value = JSON.stringify({ owner, expiresAt: Date.now() + ttlMs });
    const result = await DB.prepare(`
      INSERT INTO settings (key, value) VALUES ('scan_lock', ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value
      WHERE json_extract(settings.value, '$.expiresAt') <= ?
    `).bind(value, Date.now()).run();
    return result.meta.changes > 0 ? owner : null;
  }

  async function releaseScanLock(owner) {
    await DB.prepare("DELETE FROM settings WHERE key = 'scan_lock' AND json_extract(value, '$.owner') = ?").bind(owner).run();
  }

  return { getSetting, setSetting, getSources, setSources, listItems, getItemByGuid, getExpiredKeys, findItemsByKeys, listRecentItems, listNewItems, listPrioritizedNewItems, listUnapprovedItems, listStaleItems, getScanLock, getItemById, createItem, updateItem, deleteItem, acquireScanLock, releaseScanLock };
}
