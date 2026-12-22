import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classifyForward } from '../tgcloud/lib/forward.js';

const channelOrigin = (chatId) => ({ type: 'channel', chat: { id: chatId } });

test('classifyForward returns null without an origin', () => {
  assert.equal(classifyForward({ origin: null, channelId: -100 }), null);
});

test('channel forward sets up the channel only when none is set', () => {
  assert.equal(classifyForward({ origin: channelOrigin(-1001), channelId: null }), 'setup');
});

test('channel forward of the destination channel is info', () => {
  assert.equal(classifyForward({ origin: channelOrigin(-1001), channelId: -1001 }), 'info');
});

test('channel forward from a different channel becomes a news draft', () => {
  assert.equal(classifyForward({ origin: channelOrigin(-1002), channelId: -1001 }), 'news');
});

test('non-channel forwards are always news', () => {
  assert.equal(classifyForward({ origin: { type: 'message', from: { id: 1 } }, channelId: -1001 }), 'news');
  assert.equal(classifyForward({ origin: { type: 'hidden_user' }, channelId: null }), 'news');
});
