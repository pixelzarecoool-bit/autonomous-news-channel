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

function parseItem(block, isAtom) {
  const title = stripHtml(tag(block, 'title'));
  let link = '';
  if (isAtom) {
    link = firstAttr(block, 'link', 'href');
  } else {
    link = tag(block, 'link');
    if (!link && block.includes('<link')) link = firstAttr(block, 'link', 'href');
  }
  const rawContent = tag(block, 'content:encoded') || tag(block, 'content') || tag(block, 'description') || tag(block, 'summary');
  const imageMatch = rawContent.match(/<img[^>]+src=["']([^"']+)["']/i);
  const image = imageMatch ? decodeEntities(imageMatch[1]) : '';
  const guid = tag(block, 'guid') || tag(block, 'id');
  const published = tag(block, 'pubDate') || tag(block, 'published') || tag(block, 'updated') || tag(block, 'date');
  return {
    title,
    link,
    guid,
    published,
    image,
    content: stripHtml(rawContent).slice(0, 3000),
  };
}

export function parseFeed(xml, { limit = 20 } = {}) {
  if (typeof xml !== 'string' || !xml.trim()) return [];
  const isAtom = /<feed\b/i.test(xml) && /<entry\b/i.test(xml);
  const blockRe = isAtom ? /<entry\b[^>]*>([\s\S]*?)<\/entry>/gi : /<item\b[^>]*>([\s\S]*?)<\/item>/gi;
  const items = [];
  let m;
  while ((m = blockRe.exec(xml)) !== null) {
    items.push(parseItem(m[1], isAtom));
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
