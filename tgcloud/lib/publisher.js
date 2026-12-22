import { api, fetch, InputFile } from 'sdk';
import { buildPostText, postKeyboard } from './format.js';

async function imageBytesFromUrl(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`image HTTP ${res.status}`);
  const chunks = [];
  for await (const chunk of res.body) chunks.push(chunk);
  const bytes = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return bytes;
}

export async function publishItem(item, { channelId, sourceName }) {
  const text = buildPostText({
    post: item.post,
    title: item.title,
    url: item.url,
    sourceName: sourceName || item.raw?.sourceName,
  });
  const replyMarkup = postKeyboard(item.url);
  const photoFileId = item.raw?.photoFileId;
  const imageUrl = item.raw?.imageUrl;
  if (photoFileId || imageUrl) {
    try {
      const bytes = photoFileId ? await api.getFileContent(photoFileId) : await imageBytesFromUrl(imageUrl);
      return await api.sendPhoto({
        chat_id: channelId,
        photo: new InputFile(bytes, 'photo.jpg', { type: 'image/jpeg' }),
        caption: text.slice(0, 1000),
        reply_markup: replyMarkup,
      });
    } catch (e) {
      console.warn('photo publish failed, falling back to text only', { error: e.message });
    }
  }
  return api.sendMessage({ chat_id: channelId, text, reply_markup: replyMarkup });
}
