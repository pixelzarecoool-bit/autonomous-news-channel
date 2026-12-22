import { buildPostText } from '../../tgcloud/lib/format.js';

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

async function sendPhoto(env, chatId, bytes, caption) {
  const form = new FormData();
  form.append('chat_id', String(chatId));
  form.append('photo', new Blob([bytes], { type: 'image/jpeg' }), 'photo.jpg');
  form.append('caption', caption.slice(0, 1000));
  form.append('parse_mode', 'HTML');
  const res = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendPhoto`, { method: 'POST', body: form });
  const data = await res.json();
  if (!data.ok) throw new Error(`sendPhoto: ${data.description}`);
  return data.result;
}

async function sendVideo(env, chatId, bytes, caption) {
  const form = new FormData();
  form.append('chat_id', String(chatId));
  form.append('video', new Blob([bytes], { type: 'video/mp4' }), 'video.mp4');
  form.append('caption', caption.slice(0, 1000));
  form.append('parse_mode', 'HTML');
  const res = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendVideo`, { method: 'POST', body: form });
  const data = await res.json();
  if (!data.ok) throw new Error(`sendVideo: ${data.description}`);
  return data.result;
}

export async function publishItem(env, tg, channelId, item, channelUsername, includeSource = true) {
  const text = buildPostText({
    post: item.post,
    title: item.title,
    sourceLabel: item.sourceLabel || item.sourceName,
    channelUsername,
    includeSource,
  });
  if (item.videoFileId) {
    try {
      const bytes = await telegramFileBytes(env, item.videoFileId);
      return await sendVideo(env, channelId, bytes, text);
    } catch (e) {
      console.warn('video publish failed, falling back to text only', { error: e.message });
    }
  }
  if (item.photoFileId || item.imageUrl) {
    try {
      const bytes = item.photoFileId ? await telegramFileBytes(env, item.photoFileId) : await fetchBytes(item.imageUrl);
      return await sendPhoto(env, channelId, bytes, text);
    } catch (e) {
      console.warn('photo publish failed, falling back to text only', { error: e.message });
    }
  }
  return tg('sendMessage', { chat_id: channelId, text });
}
