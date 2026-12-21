import db, { eq } from 'sdk/db';
import { settings } from '../schema.js';
import { DEFAULT_SOURCES } from './config.js';

export async function getSetting(key, fallback = null) {
  const row = await db.select().from(settings).where(eq(settings.key, key)).get();
  return row ? row.value : fallback;
}

export async function setSetting(key, value) {
  await db.insert(settings)
    .values({ key, value })
    .onConflictDoUpdate({ target: settings.key, set: { value } })
    .run();
}

export async function getSources() {
  const sources = await getSetting('sources', null);
  return Array.isArray(sources) ? sources : DEFAULT_SOURCES;
}
