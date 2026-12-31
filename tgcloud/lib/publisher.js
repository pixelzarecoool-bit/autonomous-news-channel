import { api, fetch, InputFile } from 'sdk';
import { buildPostText, postStyleForItem } from './format.js';
import { mediaCandidates } from './media.js';

async function mediaBytesFromUrl(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`media HTTP ${res.status}`);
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

async function sendCandidate(candidate, channelId, caption) {
  const bytes = candidate.fileId ? await api.getFileContent(candidate.fileId) : await mediaBytesFromUrl(candidate.url);
  const isVideo = candidate.type === 'video';
  const input = new InputFile(bytes, isVideo ? 'video.mp4' : 'photo.jpg', { type: isVideo ? 'video/mp4' : 'image/jpeg' });
  if (isVideo) {
    return api.sendVideo({ chat_id: channelId, video: input, caption: caption.slice(0, 1000), parse_mode: 'HTML' });
  }
  return api.sendPhoto({ chat_id: channelId, photo: input, caption: caption.slice(0, 1000), parse_mode: 'HTML' });
}

export async function publishItem(item, { channelId, sourceName }) {
  const raw = item.raw && typeof item.raw === 'object' ? item.raw : {};
  const postStyle = raw.postStyle || postStyleForItem(item);
  const text = buildPostText({
    post: item.post,
    title: item.title,
    sourceLabel: raw.sourceLabel || sourceName || raw.sourceName,
    channelUsername: raw.channelUsername,
    includeSource: true,
    signatureBlankLine: !['urgent', 'rumor', 'short'].includes(postStyle),
    postStyle,
    signaturePrefix: '📡 ',
    hashtags: null,
  });
  const candidates = mediaCandidates({ ...raw, ...item });
  if (candidates.length > 0) {
    let sent = 0;
    let captionPending = true;
    let lastResult;
    for (const candidate of candidates) {
      try {
        lastResult = await sendCandidate(candidate, channelId, captionPending ? text : '');
        captionPending = false;
        sent += 1;
      } catch (e) {
        console.warn('media publish failed', { error: e.message });
      }
    }
    if (sent > 0) {
      item.publishedMedia = sent === 1 ? candidates[0].type : 'media';
      item.publishedMediaCount = sent;
      return lastResult;
    }
  }
  return api.sendMessage({ chat_id: channelId, text, parse_mode: 'HTML' });
}
