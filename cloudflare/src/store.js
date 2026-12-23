import { mergeSources } from '../../tgcloud/lib/config.js';

export function createStore(env) {
  const DB = env.DB;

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
    return mergeSources(await getSetting('sources', null));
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

  async function getItemById(id) {
    const row = await DB.prepare('SELECT id, data FROM items WHERE id = ?').bind(id).first();
    return row ? rowToItem(row) : null;
  }

  async function createItem(item) {
    const result = await DB.prepare('INSERT INTO items (guid, data) VALUES (?, ?)')
      .bind(item.guid, JSON.stringify(item))
      .run();
    item.id = result.meta.last_row_id;
    await updateItem(item);
    return item;
  }

  async function updateItem(item) {
    const { id, ...data } = item;
    await DB.prepare('UPDATE items SET data = ? WHERE id = ?').bind(JSON.stringify(data), id).run();
  }

  async function deleteItem(id) {
    await DB.prepare('DELETE FROM items WHERE id = ?').bind(id).run();
  }

  return { getSetting, setSetting, getSources, setSources, listItems, getItemByGuid, getItemById, createItem, updateItem, deleteItem };
}
