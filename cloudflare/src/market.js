import { buildPostText } from '../../tgcloud/lib/format.js';

// Tehran 11:30, 14:30, 17:30, 20:30, 23:30 (UTC+3:30) expressed in UTC.
export const MARKET_CRON = '0 8,11,14,17,20 * * *';

const ARZ_ASSETS = [
  { slug: 'united-states-dollar', emoji: '💵', label: 'دلار' },
  { slug: 'gold-gerami-18', emoji: '🥇', label: 'طلا (گرم ۱۸)' },
  { slug: 'emami-gold', emoji: '🪙', label: 'سکه امامی' },
  { slug: 'bitcoin', emoji: '₿', label: 'بیت‌کوین' },
  { slug: 'tether', emoji: '💲', label: 'تتر' },
];
const ARZ_SLUGS = ARZ_ASSETS.map((asset) => asset.slug);

export function formatNumber(value, maxFractionDigits = 0) {
  return Number(value).toLocaleString('fa-IR', { maximumFractionDigits: maxFractionDigits });
}

export function changeText(pct) {
  if (typeof pct !== 'number' || !Number.isFinite(pct)) return '';
  const rounded = Math.round(pct * 10) / 10;
  const emoji = rounded > 0 ? '🟢' : rounded < 0 ? '🔴' : '➖';
  const num = formatNumber(Math.abs(rounded), 1);
  return `${emoji} ${num}٪`;
}

export function tehranStamp(now = new Date()) {
  const iso = new Date(now.getTime() + 3.5 * 3600 * 1000).toISOString();
  return { date: iso.slice(0, 10), time: iso.slice(11, 16) };
}

export function buildMarketText(entries, timeLabel) {
  const lines = [`<b>💰 گزارش بازار | ${timeLabel}</b>`, ''];
  for (const entry of entries) {
    const digits = entry.unit === 'دلار' ? 2 : 0;
    const change = changeText(entry.changePct);
    lines.push(`${entry.emoji} <b>${entry.label}</b>: ${formatNumber(entry.price, digits)} ${entry.unit}${change ? ` ${change}` : ''}`);
  }
  return lines.join('\n');
}

export function parseOilResponse(payload) {
  const oil = payload?.data;
  if (payload?.status !== 'success' || !oil || !Number.isFinite(oil.price)) {
    throw new Error('OilPriceAPI: unexpected response.');
  }
  if (typeof oil.code === 'string' && oil.code.toUpperCase() !== 'BRENT_CRUDE_USD') {
    throw new Error('OilPriceAPI: unexpected commodity.');
  }
  const apiChange = oil.changes?.['24h']?.percent;
  const stale = oil.stale === true
    || oil.synthetic === true
    || oil.data_status === 'stale'
    || oil.freshness?.status === 'stale';
  return {
    price: oil.price,
    changePct: Number.isFinite(apiChange) ? apiChange : null,
    warning: stale ? 'Brent price may be delayed (source flagged it stale/synthetic).' : null,
  };
}

export function parseArzDigitalResponse(payload) {
  if (payload?.status !== 'success' || !payload?.data) {
    throw new Error('ArzDigital: unexpected response.');
  }
  const entries = [];
  for (const asset of ARZ_ASSETS) {
    const item = payload.data[asset.slug];
    if (item && Number.isFinite(item.price_irt)) {
      entries.push({
        emoji: asset.emoji,
        label: asset.label,
        price: item.price_irt,
        unit: 'تومان',
        changePct: item.change_irt_24h ?? item.change_24h,
      });
    }
  }
  return entries;
}

async function fetchArzDigital(env, entries) {
  if (!env.ARZDIGITAL_API_KEY) return 'ARZDIGITAL_API_KEY secret is not set — dollar/gold/coin/crypto skipped.';
  const res = await fetch(`https://api.arzdigital.com/v1/prices?slugs=${ARZ_SLUGS.join(',')}`, {
    headers: { 'X-API-Key': env.ARZDIGITAL_API_KEY },
  });
  if (!res.ok) throw new Error(`ArzDigital HTTP ${res.status}`);
  const payload = await res.json();
  entries.push(...parseArzDigitalResponse(payload));
  return null;
}

async function fetchOil(store, env, entries, stamp) {
  if (!env.OILPRICEAPI_KEY) return 'OILPRICEAPI_KEY secret is not set — Brent oil skipped.';
  const res = await fetch('https://api.oilpriceapi.com/v1/prices/latest?by_code=BRENT_CRUDE_USD', {
    headers: { Authorization: `Token ${env.OILPRICEAPI_KEY}` },
  });
  if (!res.ok) throw new Error(`OilPriceAPI HTTP ${res.status}`);
  const payload = await res.json();
  const parsed = parseOilResponse(payload);
  const prev = await store.getSetting('market_oil_last', null);
  const fallbackChangePct = prev && Number.isFinite(prev.price) && prev.date !== stamp.date
    ? ((parsed.price - prev.price) / prev.price) * 100
    : null;
  const changePct = parsed.changePct ?? fallbackChangePct;
  entries.push({ emoji: '🛢', label: 'نفت برنت', price: parsed.price, unit: 'دلار', changePct });
  await store.setSetting('market_oil_last', { date: stamp.date, price: parsed.price });
  return parsed.warning;
}

export async function runMarketReport(store, tg, env) {
  const channelId = await store.getSetting('channel_id', null);
  if (channelId === null) throw new Error('Destination channel is not set. Use /setchannel first.');

  const stamp = tehranStamp();
  const entries = [];
  const warnings = [];

  try {
    const warning = await fetchArzDigital(env, entries);
    if (warning) warnings.push(warning);
  } catch (e) {
    warnings.push(`ArzDigital: ${e.message}`);
  }

  try {
    const warning = await fetchOil(store, env, entries, stamp);
    if (warning) warnings.push(warning);
  } catch (e) {
    warnings.push(`OilPriceAPI: ${e.message}`);
  }

  if (entries.length === 0) throw new Error(`No market data available. ${warnings.join(' | ')}`);

  const channelUsername = await store.getSetting('channel_username', null);
  const text = buildPostText({
    post: buildMarketText(entries, stamp.time),
    title: '',
    sourceLabel: null,
    channelUsername,
    includeSource: false,
    signatureBlankLine: true,
    postStyle: 'market',
  });
  await tg('sendMessage', { chat_id: channelId, text });
  return { published: true, channelId, assets: entries.map((e) => e.label), warnings };
}
