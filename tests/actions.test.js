import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadState, saveState, shouldPublishDirectly } from '../actions/bot.js';
import { DEFAULT_SOURCES, SOURCE_PRESET_VERSION } from '../tgcloud/lib/config.js';

test('shouldPublishDirectly publishes high-importance rss items only', () => {
  const base = { sourceId: 'bbc-persian', importance: 'high' };
  assert.equal(shouldPublishDirectly({ item: base, autoPublish: true, channelId: -1001 }), true);
  assert.equal(shouldPublishDirectly({ item: { ...base, importance: 'low' }, autoPublish: true, channelId: -1001 }), false);
  assert.equal(shouldPublishDirectly({ item: { ...base, sourceId: 'forward' }, autoPublish: true, channelId: -1001 }), false);
  assert.equal(shouldPublishDirectly({ item: base, autoPublish: false, channelId: -1001 }), false);
  assert.equal(shouldPublishDirectly({ item: base, autoPublish: true, channelId: null }), false);
});

test('loadState returns defaults when no state file exists', () => {
  const state = loadState('/tmp/definitely-missing-state.json');
  assert.deepEqual(state.sources, DEFAULT_SOURCES);
  assert.equal(state.channelId, null);
  assert.equal(state.autoPublish, false);
  assert.deepEqual(state.adminIds, []);
});

test('saveState/loadState roundtrip preserves items and settings', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'news-state-')), 'state.json');
  const state = loadState(file);
  state.channelId = -1001234567890;
  state.autoPublish = true;
  state.adminIds = [42];
  state.items['guid-1'] = { id: 1, guid: 'guid-1', sourceId: 'isna', status: 'draft', post: 'متن' };
  state.nextItemId = 2;
  saveState(state, file);
  const loaded = loadState(file);
  assert.equal(loaded.channelId, -1001234567890);
  assert.equal(loaded.autoPublish, true);
  assert.deepEqual(loaded.adminIds, [42]);
  assert.equal(loaded.items['guid-1'].post, 'متن');
  assert.equal(loaded.nextItemId, 2);
  assert.equal(loaded.sources.length, DEFAULT_SOURCES.length);
});

test('saved state without sources falls back to defaults', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'news-state-')), 'state.json');
  fs.writeFileSync(file, JSON.stringify({ channelId: -1001, items: {} }));
  const loaded = loadState(file);
  assert.deepEqual(loaded.sources, DEFAULT_SOURCES);
  assert.equal(loaded.channelId, -1001);
});

test('saved legacy sources migrate to the current preset list once', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'news-state-')), 'state.json');
  fs.writeFileSync(file, JSON.stringify({
    sources: [{ id: 'isna', name: 'ISNA', active: true }, { id: 'custom', name: 'Custom', active: true }],
    items: {},
  }));
  const loaded = loadState(file);
  assert.equal(loaded.sourcePresetVersion, SOURCE_PRESET_VERSION);
  assert.ok(!loaded.sources.some((source) => source.id === 'isna'));
  assert.ok(loaded.sources.some((source) => source.id === 'wfwitness'));
  assert.ok(loaded.sources.some((source) => source.id === 'custom'));
  saveState(loaded, file);
  const reloaded = loadState(file);
  assert.equal(reloaded.sourcePresetVersion, SOURCE_PRESET_VERSION);
  assert.deepEqual(reloaded.sources, loaded.sources);
});
