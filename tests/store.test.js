import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createStore } from '../cloudflare/src/store.js';
import { SOURCE_PRESET_VERSION } from '../tgcloud/lib/config.js';

function fakeDB(initialSettings) {
  const settings = new Map(Object.entries(initialSettings));
  return {
    settings,
    prepare(sql) {
      return {
        bind(...args) {
          return {
            first: async () => {
              if (sql.includes('SELECT value FROM settings WHERE key = ?')) {
                const value = settings.get(args[0]);
                return value === undefined ? null : { value };
              }
              return null;
            },
            run: async () => {
              if (sql.includes('INSERT INTO settings')) {
                settings.set(args[0], args[1]);
                return { meta: { changes: 1 } };
              }
              throw new Error(`Unexpected SQL: ${sql}`);
            },
          };
        },
      };
    },
  };
}

test('Cloudflare store migrates a non-empty source list once', async () => {
  const DB = fakeDB({
    sources: JSON.stringify([{ id: 'isna', name: 'ISNA', active: true }, { id: 'custom', name: 'Custom', active: true }]),
  });
  const store = createStore({ DB });
  const sources = await store.getSources();
  assert.ok(!sources.some((source) => source.id === 'isna'));
  assert.ok(sources.some((source) => source.id === 'wfwitness'));
  assert.ok(sources.some((source) => source.id === 'custom'));
  assert.equal(DB.settings.get('source_preset_version'), JSON.stringify(SOURCE_PRESET_VERSION));
  const storedSources = DB.settings.get('sources');
  await store.getSources();
  assert.equal(DB.settings.get('sources'), storedSources);
});

test('Cloudflare store does not repopulate an intentionally empty source list', async () => {
  const DB = fakeDB({ sources: JSON.stringify([]) });
  const store = createStore({ DB });
  assert.deepEqual(await store.getSources(), []);
  assert.equal(DB.settings.get('source_preset_version'), JSON.stringify(SOURCE_PRESET_VERSION));
  await store.setSources([{ id: 'custom', name: 'Custom', active: true }]);
  const reloadedStore = createStore({ DB });
  assert.deepEqual((await reloadedStore.getSources()).map((source) => source.id), ['custom']);
});
