async function fetchUsername(tg, chatId) {
  try {
    const chat = await tg('getChat', { chat_id: chatId });
    return chat.username ? `@${chat.username}` : null;
  } catch (e) {
    console.warn('getChat failed', { error: e.message });
    return null;
  }
}

export async function setChannel(store, tg, chatId) {
  await store.setSetting('channel_id', chatId);
  await store.setSetting('channel_username', await fetchUsername(tg, chatId));
}

export async function resolveChannelUsername(store, tg, channelId) {
  const existing = await store.getSetting('channel_username', null);
  if (existing) return existing;
  const username = await fetchUsername(tg, channelId);
  if (username) await store.setSetting('channel_username', username);
  return username;
}
