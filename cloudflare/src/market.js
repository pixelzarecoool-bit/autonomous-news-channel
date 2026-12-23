import { buildPostText } from '../../tgcloud/lib/format.js';

// Tehran 11:30, 14:30, 17:30, 20:30, 23:30 (UTC+3:30) expressed in UTC.
export const MARKET_CRON = '0 8,11,14,17,20 * * *';

const ARZ_SLUGS = ['united-states-dollar', 'gold-gerami-18', 'emami-gold'];

export function formatNumber(value, maxFractionDigits = 0) {
  return Number(value).toLocaleString('fa-IR', { maximumFractionDigits: maxFractionDigits });
}

export function changeText(pct) {
  if (typeof pct !== 'number' || !Number.isFinite(pct)) return '';
  const rounded = Math.round(pct * 10) / 10;
  const emoji = rounded > 0 ? '📈' : rounded < 0 ? '📉' : '➖';
  const num = formatNumber(Math.abs(rounded), 1);
  return `${emoji} ${num}٪`;
}

export function tehranStamp(now = new Date()) {
  const iso = new Date(now.getTime() + 3.5 * 3600 * 1000).toISOString();
  return { date: iso.slice(0, 10), time: iso.slice(11, 16) };
}

export function buildMarketText(entries, timeLabel) {
  const lines = [`💰 گزارش بازار — ${timeLabel}`];
  for (const entry of entries) {
    const digits = entry.unit === 'دلار' ? 2 : 0;
    const change = changeText(entry.changePct);
    lines.push(`${entry.emoji} ${entry.label}: ${formatNumber(entry.price, digits)} ${entry.unit}${change ? ` ${change}` : ''}`);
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

async function fetchArzDigital(env, entries) {
  if (!env.ARZDIGITAL_API_KEY) return { dollarRate: null, warning: 'ARZDIGITAL_API_KEY secret is not set — dollar/gold/coin skipped.' };
  const res = await fetch(`https://api.arzdigital.com/v1/prices?slugs=${ARZ_SLUGS.join(',')}`, {
    headers: { 'X-API-Key': env.ARZDIGITAL_API_KEY },
  });
  if (!res.ok) throw new Error(`ArzDigital HTTP ${res.status}`);
  const payload = await res.json();
  const data = payload?.data || {};
  let dollarRate = null;
  const dollar = data['united-states-dollar'];
  if (dollar && Number.isFinite(dollar.price_irt)) {
    dollarRate = dollar.price_irt;
    entries.push({ emoji: '💵', label: 'دلار', price: dollar.price_irt, unit: 'تومان', changePct: dollar.change_irt_24h });
  }
  const gold = data['gold-gerami-18'];
  if (gold && Number.isFinite(gold.price_irt)) {
    entries.push({ emoji: '💛', label: 'طلا (گرم ۱۸)', price: gold.price_irt, unit: 'تومان', changePct: gold.change_irt_24h });
  }
  const emami = data['emami-gold'];
  if (emami && Number.isFinite(emami.price_irt)) {
    entries.push({ emoji: '🪙', label: 'سکه امامی', price: emami.price_irt, unit: 'تومان', changePct: emami.change_irt_24h });
  }
  return { dollarRate, warning: null };
}

async function fetchCrypto(entries, dollarRate) {
  const res = await fetch('https://api.coingecko.com/api/v3/simple/price?ids=bitcoin,tether&vs_currencies=usd&include_24h_change=true');
  if (!res.ok) throw new Error(`CoinGecko HTTP ${res.status}`);
  const data = await res.json();
  const assets = [
    { key: 'bitcoin', emoji: '₿', label: 'بیت‌کوین' },
    { key: 'tether', emoji: '💲', label: 'تتر' },
  ];
  for (const asset of assets) {
    const usd = data?.[asset.key]?.usd;
    if (!Number.isFinite(usd)) continue;
    const changePct = data?.[asset.key]?.usd_24h_change;
    entries.push(dollarRate
      ? { emoji: asset.emoji, label: asset.label, price: usd * dollarRate, unit: 'تومان', changePct }
      : { emoji: asset.emoji, label: asset.label, price: usd, unit: 'دلار', changePct });
  }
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
    const { dollarRate, warning } = await fetchArzDigital(env, entries);
    if (warning) warnings.push(warning);
    try {
      await fetchCrypto(entries, dollarRate);
    } catch (e) {
      warnings.push(`CoinGecko: ${e.message}`);
    }
  } catch (e) {
    warnings.push(`ArzDigital: ${e.message}`);
    try {
      await fetchCrypto(entries, null);
    } catch (e2) {
      warnings.push(`CoinGecko: ${e2.message}`);
    }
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
  });
  await tg('sendMessage', { chat_id: channelId, text });
  return { published: true, channelId, assets: entries.map((e) => e.label), warnings };
}
