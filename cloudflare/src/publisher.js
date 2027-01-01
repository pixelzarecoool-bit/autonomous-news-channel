import { buildPostText, postStyleForItem } from '../../tgcloud/lib/format.js';
import { mediaCandidates } from '../../tgcloud/lib/media.js';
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

async function sendMediaUrl(env, method, chatId, url, caption, field) {
  const res = await fetchWithTimeout(fetch, `https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: String(chatId), [field]: url, caption: caption.slice(0, 1000), parse_mode: 'HTML' }),
  }, TELEGRAM_TIMEOUT_MS);
  const data = await res.json();
  if (!data.ok) throw new Error(`${method}: ${data.description}`);
  return data.result;
}

async function sendUploadedMediaGroup(env, chatId, candidates, caption) {
  const form = new FormData();
  form.append('chat_id', String(chatId));
  const media = [];
  for (let index = 0; index < candidates.length; index += 1) {
    const candidate = candidates[index];
    const bytes = candidate.fileId ? await telegramFileBytes(env, candidate.fileId) : await fetchBytes(candidate.url);
    const field = `media${index}`;
    const isVideo = candidate.type === 'video';
    form.append(field, new Blob([bytes], { type: isVideo ? 'video/mp4' : 'image/jpeg' }), isVideo ? `video-${index}.mp4` : `photo-${index}.jpg`);
    media.push({
      type: candidate.type,
      media: `attach://${field}`,
      ...(index === 0 ? { caption: caption.slice(0, 1000), parse_mode: 'HTML' } : {}),
    });
  }
  form.append('media', JSON.stringify(media));
  const res = await fetchWithTimeout(fetch, `https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMediaGroup`, { method: 'POST', body: form }, TELEGRAM_TIMEOUT_MS);
  const data = await res.json();
  if (!data.ok) throw new Error(`sendMediaGroup upload: ${data.description}`);
  return data.result;
}

async function sendMediaGroup(env, chatId, candidates, caption) {
  const media = candidates.slice(0, 10).map((candidate, index) => ({
    type: candidate.type,
    media: candidate.fileId || candidate.url,
    ...(index === 0 ? { caption: caption.slice(0, 1000), parse_mode: 'HTML' } : {}),
  }));
  try {
    const res = await fetchWithTimeout(fetch, `https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMediaGroup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: String(chatId), media }),
    }, TELEGRAM_TIMEOUT_MS);
    const data = await res.json();
    if (!data.ok) throw new Error(`sendMediaGroup: ${data.description}`);
    return data.result;
  } catch (e) {
    console.warn('media group URL publish failed, trying uploaded media', { error: e.message });
    return sendUploadedMediaGroup(env, chatId, candidates, caption);
  }
}

async function sendCandidate(env, chatId, candidate, caption) {
  if (candidate.type === 'video') {
    if (candidate.url) {
      try {
        return await sendMediaUrl(env, 'sendVideo', chatId, candidate.url, caption, 'video');
      } catch (e) {
        console.warn('video URL publish failed, trying download', { error: e.message });
      }
    }
    const bytes = candidate.fileId ? await telegramFileBytes(env, candidate.fileId) : await fetchBytes(candidate.url);
    return sendVideo(env, chatId, bytes, caption);
  }
  if (candidate.url) {
    try {
      return await sendMediaUrl(env, 'sendPhoto', chatId, candidate.url, caption, 'photo');
    } catch (e) {
      console.warn('photo URL publish failed, trying download', { error: e.message });
    }
  }
  const bytes = candidate.fileId ? await telegramFileBytes(env, candidate.fileId) : await fetchBytes(candidate.url);
  return sendPhoto(env, chatId, bytes, caption);
}

export async function publishItem(env, tg, channelId, item, channelUsername, includeSource = true) {
  const postStyle = postStyleForItem(item);
  const text = buildPostText({
    post: item.post,
    title: item.title,
    sourceLabel: item.sourceLabel || item.sourceName,
    channelUsername,
    includeSource,
    signatureBlankLine: !['urgent', 'rumor', 'short'].includes(postStyle),
    postStyle,
    signaturePrefix: '📡 ',
    hashtags: null,
  });
  const mediaAllowed = !['text_only', 'none'].includes(item.mediaPolicy);
  const candidates = mediaAllowed ? mediaCandidates(item) : [];
  if (candidates.length === 1) {
    const candidate = candidates[0];
    try {
      const result = await sendCandidate(env, channelId, candidate, text);
      item.publishedMedia = candidate.type;
      item.publishedMediaCount = 1;
      return result;
    } catch (e) {
      console.warn('media publish failed, falling back to text only', { error: e.message });
    }
  }
  if (candidates.length > 1) {
    let groupSent = 0;
    let lastResult;
    try {
      for (let offset = 0; offset < candidates.length; offset += 10) {
        const chunk = candidates.slice(offset, offset + 10);
        lastResult = await sendMediaGroup(env, channelId, chunk, groupSent === 0 ? text : '');
        groupSent += chunk.length;
      }
      item.publishedMedia = 'media_group';
      item.publishedMediaCount = groupSent;
      return lastResult;
    } catch (e) {
      console.warn('media group publish failed', { error: e.message });
      if (groupSent > 0) {
        item.publishedMedia = 'media_group';
        item.publishedMediaCount = groupSent;
        return lastResult;
      }
    }
  }
  item.publishedMedia = 'text';
  item.publishedMediaCount = 0;
  return tg('sendMessage', { chat_id: channelId, text });
}
