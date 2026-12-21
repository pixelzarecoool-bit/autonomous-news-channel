import { table, integer, text, json, index, uniqueIndex, sql } from 'sdk/db';

export const settings = table('settings', {
  key: text('key').primaryKey(),
  value: json('value'),
  updatedAt: integer('updated_at', { mode: 'timestamp' }).default(sql`(unixepoch())`),
});

export const items = table('items', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  sourceId: text('source_id').notNull(),
  guid: text('guid').notNull(),
  title: text('title').notNull(),
  url: text('url'),
  content: text('content'),
  post: text('post'),
  status: text('status').notNull().default('new'),
  retries: integer('retries').notNull().default(0),
  raw: json('raw'),
  error: text('error'),
  createdAt: integer('created_at', { mode: 'timestamp' }).default(sql`(unixepoch())`),
  publishedAt: integer('published_at', { mode: 'timestamp' }),
}, (t) => ({
  guidIdx: uniqueIndex('idx_items_guid').on(t.guid),
  statusIdx: index('idx_items_status').on(t.status),
}));
