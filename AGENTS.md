# AGENTS.md

Orientation for AI coding assistants (and humans) working on **autonomous-news-channel** — the Iran Line (@IranLineNews) autonomous Persian Telegram news bot.

## What this project is

A free, autonomous Telegram news channel bot. It checks every active RSS source on the 5-minute cron with bounded per-feed items and fair pending-item rotation, rewrites stories in Persian with an LLM, rates importance against the **Iran Line beat** (Iran / Middle East / USA / Israel and major world conflicts), auto-publishes allowed important stories and sends the rest to an admin review queue. Three runtimes share the same logic: **Cloudflare Workers (primary)**, GitHub Actions, and Telegram Serverless.

Full documentation (keep it updated with every change):
- [docs/PROJECT_FA.md](docs/PROJECT_FA.md) — goal, beat, sources, capabilities, roadmap (Persian)
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — design, data flow, module map, key decisions
- [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) — setup, tests, builds, deploys, PR + docs policy

## Layout

| Path | What it is |
|---|---|
| `tgcloud/lib/` | **Pure shared modules** — `config.js`, `sourcePolicy.js`, `sourceStats.js`, `http.js`, `rss.js`, `dedup.js`, `format.js`, `llm.js`, `text.js`, `media.js`, `items.js`, `aiLog.js`. No runtime SDK imports; unit tested. |
| `tgcloud/` | Telegram Serverless edition (schema, handlers, tasks) — optional runtime |
| `cloudflare/src/` | Cloudflare Worker runtime (primary): `worker.js`, `store.js` (D1), `telegram.js`, `processor.js`, `handlers.js`, `publisher.js`, `channel.js`, `market.js` |
| `cloudflare/worker.bundle.js` | Single-file esbuild bundle deployed to the dashboard — **rebuild after any src/lib change** |
| `actions/bot.js` | GitHub Actions runtime (scan/poll/publish), git-backed state |
| `tests/` | `node:test` unit tests for the pure libs |
| `docs/` | Project documentation (bilingual) |

## Rules that bite

- **Pure libs stay pure**: nothing in `tgcloud/lib/{config,sourcePolicy,sourceStats,http,rss,dedup,format,llm,text,items,aiLog}.js` may import `sdk` or runtime-specific modules — tests and all runtimes depend on that.
- **Telegram formatting**: sends use `parse_mode: HTML`; `sanitizeHtml` allows only `<b>`, `<i>`, `<u>`, `<s>`, `<blockquote>`, `<code>`, and `<pre>` and escapes other tags. `directionSafe` isolates Latin/digit runs while skipping tags/entities; `normalizePost` merges emoji-only first lines. News styles are `standard` (wfwitness headline + brief explanation, 1–3 relevant emojis), `short` (one headline with 📰), `urgent` (`🚨 <b>فوری:</b>`), `rumor` (`⚠️ <b>غیررسمی:</b>`), and `secondary` (official outlet perspective, bold headline, bullet points, and mandatory quote attribution). News publishers add at most three selective Persian hashtags; market reports do not receive automatic hashtags. The raw `@IranLineNews` signature remains clickable.
- **Media publishing**: RSS parsing retains ordered `media`, `images`, and `videos` arrays. Cloudflare and Actions send available photos/videos as Telegram media groups (10 per group), retry rejected URL albums as uploaded files, and use one text post if grouping fails instead of separate uncaptioned items; Serverless uses SDK media groups with `InputFile`. Forwarded file IDs remain supported. AI logs and queue cards show media counts without logging signed URLs.
- **Deduplication**: `dedup.js` canonicalizes URLs (tracking parameters, protocol/host variants, trailing slashes) and computes Persian-aware title/content fingerprints with a three-day story window. GUID and canonical URL tombstones are permanent; inactive-source queued items are removed without deleting published history. Cloudflare scans use batched exact-key D1 queries, a reusable index and bounded recent history. Fuzzy story matching is cross-source only; same-source posts require exact matches. Scans are serialized with a short-lived lock, and scheduled scans check every active source with bounded per-feed items.
- **No source links in posts**: sources appear only as `منبع: <label>` text plus the `@channel` signature; URLs are internal only (dedup, image lookup).
- **Market reports are deterministic, not AI**: `cloudflare/src/market.js` builds a fixed Persian template (no LLM, no Workers AI neurons). Data: ArzDigital (`ARZDIGITAL_API_KEY`) for dollar/gold/Emami/BTC/Tether with `price_irt` and `change_irt_24h` in one call, OilPriceAPI (`OILPRICEAPI_KEY`, optional) for Brent using `changes["24h"].percent` when available. Market posts have **no `منبع:` line**, a fully bold 💰 title and bold ticker names, Persian digits, 🟢/🔴/➖ markers, blank lines around the price block and signature, and keep the raw `@channel` signature. Market cron: `0 8,11,14,17,20 * * *` (Tehran 11:30/14:30/17:30/20:30/23:30); routed in `worker.scheduled` by `event.cron`.
- **LLM rate limits**: Gemini is the first-priority provider, followed by Groq and optional OpenRouter; custom providers remain last. Rate-limited provider attempts wait one second, scans wait one second between items, and items remain queued after 429. Optional fallback secrets: `OPENROUTER_API_KEY` / `OPENROUTER_API_KEYS` (and `OPENROUTER_MODEL`).
- **Telegram RSS mirrors**: third-party mirrors are unofficial polling feeds. `wfwitness` is the primary high-priority auto-important source; VahidOnline, Al Jazeera, and Middle East Eye are retired by preset version 3 and cannot be re-added through `/addsource`. Official feeds such as BBC, Axios, Guardian, Euronews, and NYT are secondary sources with their own longer template and mandatory `منبع:` attribution. Unknown custom mirrors start draft-only. Mirror HTML is sanitized to remove quoted promotions and signatures while preserving all extracted news media. Use original Telegram URL dedup and suppress wfwitness copies of stories already covered by official sources. Urgent short incident reports use `فوری`/`غیررسمی` formatting and auto-publish only when policy and `/autopublish` allow it. See `docs/SOURCES.md`.
- **Source preset migration**: preset version 3 migrates non-empty legacy lists once, adding missing presets and retiring `isna`, `hamshahri`, `tabnak`, `zoomit`, `vahidonline`, `aljazeera`, and `middle-east-eye` by ID or URL; empty lists are marked current and never auto-repopulated. Published history and existing source IDs are preserved, and retired queued items are cleaned on the next scan.
- **Stale queue cleanup**: scans delete unapproved `new`, `draft`, `failed`, and `rejected` items older than three days, preserve published items, and write `expired:<guid>` plus canonical URL tombstones. `/deletesource` and scans also remove queued items whose source is no longer configured.
- **AI observability**: successful generations store `ai.provider`, `ai.model`, and `ai.generatedAt` on the item. Admin-only `/ailog [1-10]` defaults to 5 detailed recent entries with original/source attribution, Tehran timestamps, status, importance, retries, media type, and provider/model totals; source metadata remains visible when public `/source` labeling is off, and public channel posts do not expose this metadata.
- **Admin Control Room**: `/start` and `/help` expose inline quick actions; `/status` shows priority sources, scan mode/source coverage, tracked-fetch total and lock remaining time; `/sourcelist` shows policy/media metadata; **`/sourcestats`** shows cumulative per-source fetched/new/duplicate/error counts, current queue/published outcomes and latest scan; `/scan` reports source coverage and triage/dedup counts. Bot interactions stay English while channel posts stay Persian.
- **Secrets**: never commit or paste tokens/keys — platform secrets only.
- **Every PR must update docs** (README, `docs/`, `AGENTS.md`) — see `.github/PULL_REQUEST_TEMPLATE.md`.
- **Verify before pushing**: `npm test`, rebuild the bundle with esbuild, `node --check` runtime files.
