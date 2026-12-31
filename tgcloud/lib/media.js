function normalizeType(type) {
  return type === 'video' ? 'video' : 'photo';
}

export function mediaCandidates(item = {}) {
  const data = item.raw && typeof item.raw === 'object' ? { ...item.raw, ...item } : item;
  const candidates = [];
  const seen = new Set();
  const add = (type, value, fileId = false) => {
    const kind = normalizeType(type);
    const key = fileId ? `${kind}:file:${value}` : `${kind}:url:${value}`;
    if (!value || seen.has(key)) return;
    if (!fileId && !/^https?:\/\//i.test(String(value))) return;
    seen.add(key);
    candidates.push(fileId ? { type: kind, fileId: String(value) } : { type: kind, url: String(value) });
  };
  for (const entry of Array.isArray(data.media) ? data.media : []) {
    if (typeof entry === 'string') add('photo', entry);
    else if (entry && typeof entry === 'object') {
      if (entry.fileId) add(entry.type, entry.fileId, true);
      else add(entry.type, entry.url || entry.media);
    }
  }
  for (const url of Array.isArray(data.images) ? data.images : []) add('photo', url);
  for (const url of Array.isArray(data.videos) ? data.videos : []) add('video', url);
  add('photo', data.imageUrl || data.image);
  add('video', data.videoUrl || data.video);
  add('photo', data.photoFileId, true);
  add('video', data.videoFileId, true);
  return candidates;
}

export function mediaSummary(item = {}) {
  const candidates = mediaCandidates(item);
  if (item.publishedMedia === 'text') return 'text';
  if (item.publishedMedia === 'media' || item.publishedMedia === 'media_group') {
    return `${item.publishedMedia === 'media_group' ? 'media group' : 'media'} ×${item.publishedMediaCount || candidates.length}`;
  }
  if (['video', 'photo'].includes(item.publishedMedia)) return item.publishedMedia;
  if (candidates.length === 0) return item.publishedMedia || 'text';
  const photos = candidates.filter((candidate) => candidate.type === 'photo').length;
  const videos = candidates.length - photos;
  const parts = [];
  if (photos) parts.push(`photo ×${photos}`);
  if (videos) parts.push(`video ×${videos}`);
  return parts.join(' + ');
}
