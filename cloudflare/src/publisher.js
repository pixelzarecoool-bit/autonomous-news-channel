import { buildPostText } from '../../tgcloud/lib/format.js';
import { fetchWithTimeout, readResponseBytes } from '../../tgcloud/lib/http.js';
import { DEFAULTS } from '../../tgcloud/lib/config.js';

const TELEGRAM_TIMEOUT_MS = 20000;

async function fetchBytes(url) {
  const res = await fetchWithTimeout(fetch, url, {}, DEFAULTS.fetchTimeoutMs);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return readResponseBytes(res, DEFAULTS.mediaMaxBytes);
}

async function telegramFileBytes(env, fileId) {
  const token = env.TELEGRAM_BOT_TOKEN;
  const fileRes = await fetchWithTimeout(fetch, `https://api.telegram.org/bot${token}/getFile`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ file_id: fileId }),
  }, TELEGRAM_TIMEOUT_MS);
  const fileData = await fileRes.json();
  if (!fileData.ok) throw new Error(`getFile: ${fileData.description}`);
  const res = await fetchWithTimeout(fetch, `https://api.telegram.org/file/bot${token}/${fileData.result.file_path}`, {}, TELEGRAM_TIMEOUT_MS);
  if (!res.ok) throw new Error(`file download HTTP ${res.status}`);
  return readResponseBytes(res, DEFAULTS.mediaMaxBytes);
}

async function sendPhoto(env, chatId, bytes, caption) {
  const form = new FormData();
  form.append('chat_id', String(chatId));
  form.append('photo', new Blob([bytes], { type: 'image/jpeg' }), 'photo.jpg');
  form.append('caption', caption.slice(0, 1000));
  form.append('parse_mode', 'HTML');
  const res = await fetchWithTimeout(fetch, `https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendPhoto`, { method: 'POST', body: form }, TELEGRAM_TIMEOUT_MS);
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
  const res = await fetchWithTimeout(fetch, `https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendVideo`, { method: 'POST', body: form }, TELEGRAM_TIMEOUT_MS);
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
    signatureBlankLine: !item.urgent,
  });
  const mediaAllowed = !['text_only', 'none'].includes(item.mediaPolicy);
  if (mediaAllowed && (item.videoFileId || item.videoUrl)) {
    try {
      const bytes = item.videoFileId ? await telegramFileBytes(env, item.videoFileId) : await fetchBytes(item.videoUrl);
      return await sendVideo(env, channelId, bytes, text);
    } catch (e) {
      console.warn('video publish failed, falling back to other media', { error: e.message });
    }
  }
  if (mediaAllowed && (item.photoFileId || item.imageUrl)) {
    try {
      const bytes = item.photoFileId ? await telegramFileBytes(env, item.photoFileId) : await fetchBytes(item.imageUrl);
      return await sendPhoto(env, channelId, bytes, text);
    } catch (e) {
      console.warn('photo publish failed, falling back to text only', { error: e.message });
    }
  }
  return tg('sendMessage', { chat_id: channelId, text });
}
