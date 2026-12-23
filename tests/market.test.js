import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildMarketText, changeText, formatNumber, parseArzDigitalResponse, parseOilResponse, tehranStamp, MARKET_CRON } from '../cloudflare/src/market.js';
import { buildPostText } from '../tgcloud/lib/format.js';

test('market cron covers five Tehran times in one trigger', () => {
  assert.equal(MARKET_CRON, '0 8,11,14,17,20 * * *');
});

test('formatNumber uses Persian digits and separators', () => {
  assert.equal(formatNumber(287920), '۲۸۷٬۹۲۰');
  assert.equal(formatNumber(90.6, 2), '۹۰٫۶');
});

test('changeText shows direction markers and Persian percent without signs', () => {
  assert.equal(changeText(-0.8), '🔴 ۰٫۸٪');
  assert.equal(changeText(1.25), '🟢 ۱٫۳٪');
  assert.equal(changeText(0), '➖ ۰٪');
  assert.equal(changeText(null), '');
  assert.equal(changeText(Number.NaN), '');
});

test('tehranStamp converts UTC to Tehran time and date', () => {
  assert.deepEqual(tehranStamp(new Date('2026-12-23T08:00:00.000Z')), { date: '2026-12-23', time: '11:30' });
  assert.deepEqual(tehranStamp(new Date('2026-12-23T20:00:00.000Z')), { date: '2026-12-23', time: '23:30' });
  assert.deepEqual(tehranStamp(new Date('2026-12-23T21:00:00.000Z')), { date: '2026-12-24', time: '00:30' });
});

test('buildMarketText renders a Persian template with no source line', () => {
  const text = buildMarketText([
    { emoji: '💵', label: 'دلار', price: 287920, unit: 'تومان', changePct: -0.8 },
    { emoji: '🛢', label: 'نفت برنت', price: 90.6, unit: 'دلار', changePct: null },
  ], '11:30');
  const lines = text.split('\n');
  assert.equal(lines[0], '<b>💰 گزارش بازار | 11:30</b>');
  assert.equal(lines[1], '');
  assert.equal(lines[2], '💵 <b>دلار</b>: ۲۸۷٬۹۲۰ تومان 🔴 ۰٫۸٪');
  assert.equal(lines[3], '🛢 <b>نفت برنت</b>: ۹۰٫۶ دلار');
  assert.ok(!text.includes('منبع'));
  assert.ok(!text.includes('@'));
});

test('ArzDigital response includes BTC and Tether in Toman', () => {
  const entries = parseArzDigitalResponse({
    status: 'success',
    data: {
      'united-states-dollar': { price_irt: 299200, change_irt_24h: -1.09 },
      'gold-gerami-18': { price_irt: 25952000, change_irt_24h: -2.04 },
      'emami-gold': { price_irt: 265000000, change_irt_24h: -1.85 },
      bitcoin: { price_irt: 17903967758.96, change_irt_24h: 1.81 },
      tether: { price_irt: 299581.04, change_irt_24h: -0.03 },
    },
  });
  assert.deepEqual(entries.map((entry) => entry.label), ['دلار', 'طلا (گرم ۱۸)', 'سکه امامی', 'بیت‌کوین', 'تتر']);
  assert.equal(entries[1].emoji, '🥇');
  assert.equal(entries[3].price, 17903967758.96);
  assert.equal(entries[3].changePct, 1.81);
  assert.equal(entries[4].price, 299581.04);
  assert.equal(entries[4].changePct, -0.03);
  assert.ok(entries.every((entry) => entry.unit === 'تومان'));
});

test('OilPriceAPI response uses its 24h change and current freshness', () => {
  const parsed = parseOilResponse({
    status: 'success',
    data: {
      price: 90.52,
      code: 'BRENT_CRUDE_USD',
      data_status: 'current',
      freshness: { status: 'current' },
      changes: { '24h': { percent: -3.13 } },
      synthetic: false,
      stale: false,
    },
  });
  assert.deepEqual(parsed, { price: 90.52, changePct: -3.13, warning: null });
  const text = buildMarketText([
    { emoji: '🛢', label: 'نفت برنت', price: parsed.price, unit: 'دلار', changePct: parsed.changePct },
  ], '11:30');
  assert.ok(text.includes('🛢 <b>نفت برنت</b>: ۹۰٫۵۲ دلار 🔴 ۳٫۱٪'));
});

test('market post has bold tickers, blank lines, clickable signature, and no source label', () => {
  const post = buildMarketText([{ emoji: '💵', label: 'دلار', price: 287920, unit: 'تومان', changePct: 1.2 }], '14:30');
  const full = buildPostText({ post, title: '', sourceLabel: null, channelUsername: '@IranLineNews', includeSource: false, signatureBlankLine: true });
  assert.ok(full.includes('💵 <b>دلار</b>'));
  assert.ok(full.includes('🟢 ۱٫۲٪'));
  assert.ok(full.endsWith('\n\n@IranLineNews'));
  assert.ok(!full.includes('منبع'));
});
