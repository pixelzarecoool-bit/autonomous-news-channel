import { buildPostText, postKeyboard } from '../../tgcloud/lib/format.js';

async function fetchBytes(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return new Uint8Array(await res.arrayBuffer());
}

async function telegramFileBytes(env, fileId) {
  const token = env.TELEGRAM_BOT_TOKEN;
  const fileRes = await fetch(`https://api.telegram.org/bot${token}/getFile`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ file_id: fileId }),
  });
  const fileData = await fileRes.json();
  if (!fileData.ok) throw new Error(`getFile: ${fileData.description}`);
  const res = await fetch(`https://api.telegram.org/file/bot${token}/${fileData.result.file_path}`);
  if (!res.ok) throw new Error(`file download HTTP ${res.status}`);
  return new Uint8Array(await res.arrayBuffer());
}

async function sendPhoto(env, chatId, bytes, caption, replyMarkup) {
  const form = new FormData();
  form.append('chat_id', String(chatId));
  form.append('photo', new Blob([bytes], { type: 'image/jpeg' }), 'photo.jpg');
  form.append('caption', caption.slice(0, 1000));
  form.append('parse_mode', 'HTML');
  if (replyMarkup) form.append('reply_markup', JSON.stringify(replyMarkup));
  const res = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendPhoto`, { method: 'POST', body: form });
  const data = await res.json();
  if (!data.ok) throw new Error(`sendPhoto: ${data.description}`);
  return data.result;
}

export async function publishItem(env, tg, channelId, item, channelUsername) {
  const text = buildPostText({ post: item.post, title: item.title, channelUsername });
  const replyMarkup = postKeyboard(item.url);
  if (item.photoFileId || item.imageUrl) {
    try {
      const bytes = item.photoFileId ? await telegramFileBytes(env, item.photoFileId) : await fetchBytes(item.imageUrl);
      return await sendPhoto(env, channelId, bytes, text, replyMarkup);
    } catch (e) {
      console.warn('photo publish failed, falling back to text only', { error: e.message });
    }
  }
  return tg('sendMessage', { chat_id: channelId, text, reply_markup: replyMarkup });
}
