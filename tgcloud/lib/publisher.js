import { api } from 'sdk';
import { buildPostText, postKeyboard } from './format.js';

export async function publishItem(item, { channelId, sourceName }) {
  const text = buildPostText({
    post: item.post,
    title: item.title,
    url: item.url,
    sourceName: sourceName || item.raw?.sourceName,
  });
  return api.sendMessage({
    chat_id: channelId,
    text,
    reply_markup: postKeyboard(item.url),
  });
}
