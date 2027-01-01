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

async function candidateInput(candidate) {
  const bytes = candidate.fileId ? await api.getFileContent(candidate.fileId) : await mediaBytesFromUrl(candidate.url);
  const isVideo = candidate.type === 'video';
  return new InputFile(bytes, isVideo ? 'video.mp4' : 'photo.jpg', { type: isVideo ? 'video/mp4' : 'image/jpeg' });
}

async function sendCandidate(candidate, channelId, caption) {
  const input = await candidateInput(candidate);
  if (candidate.type === 'video') {
    return api.sendVideo({ chat_id: channelId, video: input, caption: caption.slice(0, 1000), parse_mode: 'HTML' });
  }
  return api.sendPhoto({ chat_id: channelId, photo: input, caption: caption.slice(0, 1000), parse_mode: 'HTML' });
}

async function sendMediaGroup(candidates, channelId, caption) {
  const media = [];
  for (let index = 0; index < candidates.length; index += 1) {
    const candidate = candidates[index];
    media.push({
      type: candidate.type,
      media: await candidateInput(candidate),
      ...(index === 0 ? { caption: caption.slice(0, 1000), parse_mode: 'HTML' } : {}),
    });
  }
  return api.sendMediaGroup({ chat_id: channelId, media });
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
  if (candidates.length === 1) {
    try {
      const result = await sendCandidate(candidates[0], channelId, text);
      item.publishedMedia = candidates[0].type;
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
        lastResult = await sendMediaGroup(chunk, channelId, groupSent === 0 ? text : '');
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
  return api.sendMessage({ chat_id: channelId, text, parse_mode: 'HTML' });
}
