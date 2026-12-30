export function decodeEntities(text) {
  if (!text) return '';
  return text
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

export function stripHtml(html) {
  if (!html) return '';
  return decodeEntities(
    html
      .replace(/<\?(xml|php)[\s\S]*?\?>/g, ' ')
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<[^>]+>/g, ' '),
  )
    .replace(/\s+/g, ' ')
    .trim();
}

function stripHtmlLines(html) {
  if (!html) return '';
  const decoded = decodeEntities(String(html));
  return decodeEntities(
    decoded
      .replace(/<\?(xml|php)[\s\S]*?\?>/gi, ' ')
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(?:p|div|blockquote|li|h[1-6]|tr)>/gi, '\n')
      .replace(/<[^>]+>/g, ' '),
  )
    .replace(/[\t\r\f\v ]+/g, ' ')
    .replace(/ *\n+ */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function tag(block, name) {
  const m = block.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, 'i'));
  if (!m) return '';
  return decodeEntities(m[1].trim());
}

function attr(block, name, attrName) {
  const m = block.match(new RegExp(`<${name}\\b[^>]*?\\b${attrName}="([^"]*)"[^>]*>`, 'i'));
  return m ? decodeEntities(m[1]) : '';
}

function firstAttr(block, tagName, attrName) {
  const re = new RegExp(`<${tagName}\\b[^>]*>`, 'gi');
  const tags = block.match(re) || [];
  for (const t of tags) {
    const doubleQuoted = t.match(new RegExp(`\\b${attrName}\\s*=\\s*"([^"]*)"`, 'i'));
    const singleQuoted = t.match(new RegExp(`\\b${attrName}\\s*=\\s*'([^']*)'`, 'i'));
    const m = doubleQuoted || singleQuoted;
    if (m) return decodeEntities(m[1]);
  }
  return '';
}

function mediaKind(url, type = '') {
  return /video/i.test(type) || /\.(mp4|webm|mov|m4v)(?:$|\?)/i.test(url) ? 'video' : 'photo';
}

function extractMedia(block, rawContent) {
  const media = [];
  const images = [];
  const videos = [];
  const seen = new Set();
  const add = (url, type = '') => {
    const value = decodeEntities(String(url || '').trim());
    if (!/^https?:\/\//i.test(value)) return;
    const kind = mediaKind(value, type);
    const key = `${kind}:${value}`;
    if (seen.has(key)) return;
    seen.add(key);
    media.push({ type: kind, url: value });
    if (kind === 'video') videos.push(value);
    else images.push(value);
  };
  const attribute = (tagText, name) => {
    const tagName = tagText.match(/^<([^ >]+)/)?.[1] || '';
    return firstAttr(tagText, tagName, name);
  };
  for (const scope of [rawContent, block]) {
    const value = String(scope || '');
    for (const tagText of value.match(/<img\b[^>]*>/gi) || []) add(attribute(tagText, 'src'));
    for (const tagText of value.match(/<media:(?:content|thumbnail)\b[^>]*>/gi) || []) {
      add(attribute(tagText, 'url'), attribute(tagText, 'type') || (/thumbnail/i.test(tagText) ? 'image' : ''));
    }
    for (const tagText of value.match(/<enclosure\b[^>]*>/gi) || []) {
      add(attribute(tagText, 'url'), attribute(tagText, 'type'));
    }
    for (const tagText of value.match(/<video\b[^>]*>/gi) || []) add(attribute(tagText, 'src'), 'video');
    for (const tagText of value.match(/<source\b[^>]*>/gi) || []) {
      const type = attribute(tagText, 'type');
      const src = attribute(tagText, 'src');
      if (/video/i.test(type) || /\.(mp4|webm|mov|m4v)(?:$|\?)/i.test(src)) add(src, 'video');
    }
    for (const tagText of value.match(/<a\b[^>]*>/gi) || []) {
      const href = attribute(tagText, 'href');
      if (/\.(jpe?g|png|webp|gif|mp4|webm|mov|m4v)(?:$|\?)/i.test(href)) add(href);
    }
  }
  return { media, images, videos };
}

const TRACKING_PARAM_RE = /^(utm_|at_medium|at_campaign|at_source|fbclid|gclid)/i;

export function cleanUrl(url) {
  if (!url) return url;
  try {
    const parsed = new URL(url);
    for (const key of [...parsed.searchParams.keys()]) {
      if (TRACKING_PARAM_RE.test(key)) parsed.searchParams.delete(key);
    }
    return parsed.toString();
  } catch {
    return url;
  }
}

export function sanitizeTelegramMirrorContent(html) {
  return String(html || '')
    .replace(/<div\b[^>]*class=["'][^"']*rsshub-quote[^"']*["'][^>]*>[\s\S]*?<\/div>/gi, ' ')
    .replace(/<blockquote\b[^>]*>[\s\S]*?<\/blockquote>/gi, ' ')
    .replace(/@\s*<a\b[^>]*>\s*[A-Za-z0-9_]+\s*<\/a>/gi, ' ')
    .replace(/<a\b[^>]*>\s*@[A-Za-z0-9_]+\s*<\/a>/gi, ' ')
    .replace(/\s+@[A-Za-z0-9_]+\s*$/g, '');
}

function parseItem(block, isAtom, sanitizeTelegramMirror = false) {
  const title = stripHtml(tag(block, 'title'));
  let link = '';
  if (isAtom) {
    link = firstAttr(block, 'link', 'href');
  } else {
    link = tag(block, 'link');
    if (!link && block.includes('<link')) link = firstAttr(block, 'link', 'href');
  }
  const rawContent = tag(block, 'content:encoded') || tag(block, 'content') || tag(block, 'description') || tag(block, 'summary');
  const contentHtml = sanitizeTelegramMirror ? sanitizeTelegramMirrorContent(rawContent) : rawContent;
  const contentWithLines = stripHtmlLines(contentHtml);
  const contentLineCount = contentWithLines ? contentWithLines.split('\n').filter((line) => line.trim()).length : 0;
  const { media, images, videos } = extractMedia(block, rawContent);
  const image = images[0] || '';
  const videoUrl = videos[0] || null;
  const guid = tag(block, 'guid') || tag(block, 'id');
  const published = tag(block, 'pubDate') || tag(block, 'published') || tag(block, 'updated') || tag(block, 'date');
  return {
    title,
    link,
    guid,
    published,
    image,
    images,
    videoUrl,
    videos,
    media,
    content: stripHtml(contentHtml).slice(0, 3000),
    contentLineCount,
  };
}

export function parseFeed(xml, { limit = 20, sanitizeTelegramMirror = false } = {}) {
  if (typeof xml !== 'string' || !xml.trim()) return [];
  const isAtom = /<feed\b/i.test(xml) && /<entry\b/i.test(xml);
  const blockRe = isAtom ? /<entry\b[^>]*>([\s\S]*?)<\/entry>/gi : /<item\b[^>]*>([\s\S]*?)<\/item>/gi;
  const items = [];
  let m;
  while ((m = blockRe.exec(xml)) !== null) {
    items.push(parseItem(m[1], isAtom, sanitizeTelegramMirror));
    if (items.length >= limit) break;
  }
  return items.filter((it) => it.title || it.link);
}

export function hashText(text) {
  let h1 = 0x811c9dc5;
  let h2 = 0x1000193;
  const str = String(text);
  for (let i = 0; i < str.length; i++) {
    h1 = Math.imul(h1 ^ str.charCodeAt(i), h2) >>> 0;
  }
  return h1.toString(16).padStart(8, '0');
}

export function itemGuid(item, sourceId) {
  if (item.guid) return String(item.guid).slice(0, 500);
  if (item.link) return String(item.link).slice(0, 500);
  return `${sourceId}:${hashText(item.title)}`;
}
