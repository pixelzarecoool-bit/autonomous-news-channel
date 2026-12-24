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
    const m = t.match(new RegExp(`\\b${attrName}="([^"]*)"`, 'i'));
    if (m) return decodeEntities(m[1]);
  }
  return '';
}

function extractImage(block, rawContent) {
  const candidates = [];
  const imgMatch = rawContent.match(/<img[^>]+src=["']([^"']+)["']/i);
  if (imgMatch) candidates.push(imgMatch[1]);
  const mediaMatch = block.match(/<media:(?:thumbnail|content)\b[^>]*?\burl=["']([^"']+)["']/i);
  if (mediaMatch) candidates.push(mediaMatch[1]);
  const encMatch = block.match(/<enclosure\b[^>]*>/i);
  if (encMatch) {
    const urlMatch = encMatch[0].match(/url=["']([^"']+)["']/i);
    const typeMatch = encMatch[0].match(/type=["']([^"']*)["']/i);
    if (urlMatch && (typeMatch ? /image/i.test(typeMatch[1]) : /\.(jpe?g|png|webp|gif)/i.test(urlMatch[1]))) {
      candidates.push(urlMatch[1]);
    }
  }
  return candidates.length > 0 ? decodeEntities(candidates[0]) : '';
}

function extractVideo(block, rawContent) {
  const candidates = [];
  const videoTag = rawContent.match(/<video\b[^>]*>/i)?.[0];
  if (videoTag) {
    const src = firstAttr(videoTag, 'video', 'src');
    if (src) candidates.push(src);
  }
  const mediaTag = block.match(/<media:content\b[^>]*>/i)?.[0];
  if (mediaTag) {
    const url = firstAttr(mediaTag, 'media:content', 'url');
    const type = firstAttr(mediaTag, 'media:content', 'type');
    if (url && ((type && /video/i.test(type)) || /\.mp4(?:$|\?)/i.test(url))) candidates.push(url);
  }
  const enclosureTag = block.match(/<enclosure\b[^>]*>/i)?.[0];
  if (enclosureTag) {
    const url = firstAttr(enclosureTag, 'enclosure', 'url');
    const type = firstAttr(enclosureTag, 'enclosure', 'type');
    if (url && ((type && /video/i.test(type)) || /\.mp4(?:$|\?)/i.test(url))) candidates.push(url);
  }
  return candidates.length > 0 ? decodeEntities(candidates[0]) : null;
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
  const image = extractImage(block, rawContent);
  const videoUrl = extractVideo(block, rawContent);
  const guid = tag(block, 'guid') || tag(block, 'id');
  const published = tag(block, 'pubDate') || tag(block, 'published') || tag(block, 'updated') || tag(block, 'date');
  return {
    title,
    link,
    guid,
    published,
    image,
    videoUrl,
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
