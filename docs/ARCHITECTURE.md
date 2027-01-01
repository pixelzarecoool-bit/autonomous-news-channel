# Architecture

Technical design of the autonomous-news-channel project (Iran Line bot). For the product goal, beat and roadmap see [PROJECT_FA.md](PROJECT_FA.md). For setup and workflows see [DEVELOPMENT.md](DEVELOPMENT.md).

## Overview

The bot scans news sources, rewrites stories with an LLM in Persian, rates their importance against the Iran Line beat, and either auto-publishes them to the channel or sends them to the admin for review. Three runtimes implement the same logic:

| Runtime | Trigger model | State | Status |
|---|---|---|---|
| **Cloudflare Workers** (`cloudflare/`) | Telegram **webhook** (instant) + **cron** lightweight news batches every 5 min + **cron** market reports 5× daily | **D1** database | Primary / recommended |
| **GitHub Actions** (`actions/bot.js`) | Scheduled workflows: scan every 30 min, poll every 10 min | Git commit to `state/state.json` on `main` | Alternative (disabled when Cloudflare is live — avoids webhook/getUpdates conflict and double posting) |
| **Telegram Serverless** (`tgcloud/handlers`, `tgcloud/tasks`) | Platform handlers + cron schedules | Platform database | Optional, if Serverless becomes available on the bot |

All runtimes share the **pure library modules** in `tgcloud/lib/` so behavior (parsing, formatting, LLM routing) stays identical.

## Request flows

### Cloudflare — incoming message (webhook)

```
Telegram → POST https://<worker-url>/  → worker.fetch
  → update.message        → handlers.handleMessage  (commands, forwards)
  → update.callback_query → handlers.handleCallback (approve/reject)
  → 200 OK immediately after handling
```

`POST /register?key=<WEBHOOK_SETUP_KEY>` (GET) performs a one-time `setWebhook` **and** `setMyCommands` (slash command menu). Revisit it after deploys to refresh both.

### Cloudflare — scheduled scan (cron `*/5 * * * *`)

```
worker.scheduled → processor.scan({ scheduled: true })
  0. acquire a short-lived scan lock; bounded stale/inactive cleanup with GUID/URL tombstones
  1. select every active RSS source for the 5-minute cron; fetch feeds concurrently with bounded per-feed items (1 for standard feeds, 3 for Telegram mirrors)
  2. batch exact GUID/URL lookups in D1; load only a bounded recent-item window for fuzzy dedup
  3. apply source triage and classify wfwitness posts as standard, short, urgent, or rumor before creating items
  4. take up to 3 pending items using priority-aware round-robin across active sources, with a one-second gap between model calls → processItem:
       use the style-specific Persian prompt and deterministic formatter; official feeds use the secondary bullet template
       reject mirror copies already covered by official sources
       regular posts use the Gemini-first LLM router + model fallback
       store ai.provider, ai.model, ai.generatedAt for the admin AI log
       scheduled runs skip article-image lookup and per-draft admin notifications
       source policy + autopublish + channel set → publishItem (media groups → uploaded album retry → text fallback)
       otherwise → status=draft for review
  5. store last_scan stats, the cumulative per-source fetch ledger, and the pending round-robin cursor in settings
```

Manual `/scan` uses a smaller priority-aware source batch with a larger per-feed item limit and optional article-image lookup. Scheduled scans fetch every active feed concurrently but cap standard feeds at one item and Telegram mirrors at three items per run, keeping CPU and subrequest use bounded instead of processing the full source history.

### Cloudflare — scheduled market report (cron `0 8,11,14,17,20 * * *`)

```
worker.scheduled (event.cron === MARKET_CRON) → market.runMarketReport
  1. ArzDigital /v1/prices (X-API-Key) → dollar, 18k gold gram, Emami coin, BTC and Tether
       (`price_irt` in Toman + `change_irt_24h`) — one call/one credit, free plan 300/day
  2. OilPriceAPI /v1/prices/latest?by_code=BRENT_CRUDE_USD (optional key)
       → Brent in USD; uses `changes["24h"].percent` when provided, otherwise the
         previous day's snapshot in `market_oil_last`; stale/synthetic values produce an admin warning
  3. buildMarketText → fully bold 💰 title and bold ticker names, Persian digits, 🟢/🔴/➖ + ٪, blank lines
       → buildPostText(includeSource=false, signatureBlankLine=true) → no منبع line, raw @channel signature
  4. sendMessage to the destination channel
```

The market report uses **no LLM and no Workers AI neurons** — a deterministic template is faster, free and consistent. Scheduled routing is by `event.cron`: the market cron runs the market report, any other cron runs the news scan. `/market` (admin) runs the same report on demand.

### GitHub Actions

Same `scan`/`processItem` logic in `actions/bot.js`, with JSON state in `state/state.json` auto-committed to `main` after each run (requires Actions workflow permissions **Read and write**).

## Module map

```
tgcloud/lib/                  Pure shared modules — no runtime SDK imports, unit tested
  config.js                   Providers, prioritized DEFAULT_SOURCES + policies, DEFAULTS
  sourcePolicy.js             source batches, triage, urgent detection, review/auto-publish rules
  sourceStats.js              cumulative per-source fetch ledger and admin statistics report
  http.js                     fetch timeouts and bounded media downloads
  rss.js                      RSS/Atom parser, image/video extraction, cleanUrl, itemGuid, hashText
  dedup.js                    canonical URLs, Persian fingerprints, indexed/story dedup, tombstones
  format.js                   standard + urgent prompts, post formatting, approval/control-room keyboards
  llm.js                      LLM router: Gemini-first fallback + 404 model auto-discovery
  media.js                    Ordered media candidates and admin-safe media summaries
  text.js                     directionSafe, sanitizeHtml, normalizePost
  items.js                    stale-item age/status checks for queue cleanup
  aiLog.js                    AI provider/model aggregation and admin log formatting
  settings.js / admin.js / publisher.js   SDK-bound helpers (Serverless edition only)

cloudflare/src/               Cloudflare Worker runtime (primary)
  worker.js                   fetch (webhook + /register) and scheduled (scan | market) entry points
  market.js                   market data fetchers + deterministic Persian market report (+ MARKET_CRON)
  store.js                    D1 settings/items store with bounded/indexed scan queries
  telegram.js                 Bot API client with timeouts and HTML parse mode
  processor.js                batched scan + source policy + processItem + optional og:image resolution
  handlers.js                 Control Room commands, callbacks, status/source/queue views (admin-only)
  publisher.js                channel publishing (media groups → uploaded album retry → text, style-aware attribution)
  channel.js                  channel setup + username resolution (getChat)

actions/bot.js                GitHub Actions runtime (scan | poll | publish CLI)

tgcloud/handlers, tasks, schema.js, endpoints   Telegram Serverless edition
```

`cloudflare/worker.bundle.js` is the **single-file bundle** produced from `cloudflare/src/worker.js` with esbuild — paste it into the Cloudflare dashboard editor for browser-only deploys.

## Data model

**Cloudflare (D1)** — `cloudflare/schema.sql`:
- `settings(key TEXT PRIMARY KEY, value TEXT)` — JSON values: `admin_ids`, `channel_id`, `channel_username`, `sources`, `source_preset_version`, `auto_publish`, `last_scan` (including `sourceStats`), `scan_source_cursor`, `market_oil_last` (Brent snapshot for daily change), `scan_lock` (short lease), and `expired:<guid|url-fingerprint>` tombstones used to prevent deleted stories from being ingested again. The versioned source migration updates non-empty legacy lists once and never repopulates an intentionally empty list.
- `items(id INTEGER PK, guid TEXT UNIQUE, data TEXT)` — `data` is the full item JSON (source, title, url, content, post, status, retries, `postStyle`, ordered `media`/`images`/`videos`, imageUrl, videoUrl, mediaPolicy, photoFileId, videoFileId, urgent, importance, `dedup` fingerprints, `feedPublishedAt`, `ai` provider/model/generatedAt metadata, …). Status flow: `new → draft|published|rejected|failed`; scans delete unapproved items older than three days while retaining published items and permanent GUID/URL tombstones.

**GitHub Actions** — the same shape serialized into `state/state.json`.

**Deduplication**: the storage GUID remains `feed guid` → else `link` → else `sourceId:hash(title)`; forwards use `fwd:hash(origin)`. In addition, `dedup.js` canonicalizes URLs (tracking parameters, HTTP/HTTPS and `www`/Telegram host variants, trailing slashes) and computes normalized title/content fingerprints. Exact URL/GUID matches are permanent; fuzzy story matching is cross-source only, while same-source posts require exact matches within a three-day window. Persian/Arabic character variants are normalized. Cloudflare scans use batched exact-key D1 queries plus a reusable index and a bounded recent-item window instead of repeatedly normalizing the entire history. Deleted items write permanent GUID and canonical URL tombstones, while published items remain available for story matching. Scans are serialized with a short lease to prevent overlapping ingestion.

## Telegram sources

Telegram's Bot API cannot read arbitrary public channels' history. Three ingestion paths exist:

1. **Manual forwarding (available now)**: any post forwarded to the bot becomes an item (`sourceId: forward`) and goes through the same AI rewrite → draft → approve → publish pipeline. Text, captions, **photos and videos** are supported (`photoFileId`/`videoFileId` are re-uploaded on publish). Forwarding from your own channel sets the destination only when it is unset or already set; forwards from **other** channels always become drafts — use `/setchannel` to change the destination.
2. **Cooperative channels (planned)**: if a channel owner adds the bot as a member, the bot receives their new posts in real time via `channel_post` webhook updates and can ingest them automatically — a permanent feed without polling. This also enables the planned agentic follow-ups, which need channel history.
3. **RSS mirrors (available now)**: third-party services that expose public channels as RSS can be added with `/addsource`. Reliability varies by provider. Tested mirror and official-feed results are recorded in [SOURCES.md](SOURCES.md). `wfwitness` is the primary high-priority auto-important source; VahidOnline, Al Jazeera, and Middle East Eye are retired by preset version 3; unknown custom mirrors start draft-only. Original Telegram URLs remain the primary cross-mirror dedup key, and a first-scan backlog baseline is recommended when adding a new mirror.

Cron scans only cover RSS sources; Telegram posts arrive via forwarding or (planned) `channel_post` webhooks.

## Key design decisions

- **HTML formatting, not markdown**: Telegram doesn't render `**`. The AI emits editorial HTML and `sanitizeHtml` restores only `<b>`, `<i>`, `<u>`, `<s>`, `<blockquote>`, `<code>`, and `<pre>` while escaping other tags; every send uses `parse_mode: HTML`. Standard wfwitness posts use a headline, blank line, one brief paragraph, and a blank line before the signature. Short posts use one headline with 📰; urgent/rumor posts use `🚨 <b>فوری:</b>` or `⚠️ <b>غیررسمی:</b>`; secondary posts use a bold headline and bullet points.
- **No source links in posts**: sources appear only as `منبع: <label>` text (toggleable with `/source on|off` for non-secondary posts); secondary official outlets always use quote-style italic attribution. News publishers add at most three selective Persian hashtags, including `#فوری` or `#غیررسمی` only for the matching wfwitness type. Tracking params are stripped by `cleanUrl`; canonical URLs and story fingerprints are used internally for dedup and image lookup only.
- **Channel signature**: `@channel` is appended to every post **without text isolation so it stays clickable**; auto-detected with `getChat` on channel setup and re-resolved at publish time if missing (`resolveChannelUsername`).
- **RTL safety**: `directionSafe` wraps Latin/digit runs in Unicode isolates (LRI/PDI) while skipping HTML tags and entities, so Persian/English never render jumbled.
- **Emoji normalization**: `normalizePost` merges an emoji-only first line into the headline; the prompt caps emojis at 1–3 inline.
- **Importance = beat + source policy**: the prompt covers Iran, the Middle East, USA/Israel and major world conflicts; each source carries a `profile`, numeric priority, review mode, keyword triage and optional per-scan cap. wfwitness posts are classified as standard, short, urgent, or rumor; official feeds use the secondary template. Short user-reported explosion/attack posts are forced to high importance and auto-publish only when `/autopublish` is on and the source allows it. Mirror copies of stories already covered by official sources are rejected as duplicates.
- **Media**: feed extraction retains ordered `media`, `images`, and `videos` arrays from `<img>`, `<video>`, media content/thumbnails, and enclosures, plus best-effort `og:image` lookup for manual scans. Downloads have timeouts and a 10 MB cap; Cloudflare and Actions publish media groups (10 per group), retry rejected URL albums as multipart uploads, and use one text post if grouping fails instead of split media. Serverless uses SDK `InputFile` media groups. Signed mirror URLs are never logged.
- **Admin-only Control Room**: non-admin messages and forwards are refused; one-time `/setup` bootstrap before the first admin exists. Callbacks are admin-checked too. `/start` and `/help` provide inline quick actions; `/status` shows priority sources, scan mode, tracked-fetch total and lock remaining time; `/sourcelist` shows policy/media metadata; **`/sourcestats`** reports cumulative per-source fetch outcomes and current queue/published counts; `/scan` reports the exact batch and triage/dedup counts.
- **Secrets never in code or chat**: bot token and LLM keys live only in platform secrets (Cloudflare / GitHub Actions / BotFather CLI token).
- **LLM resilience**: providers are tried in priority order (Gemini → Groq → optional OpenRouter → custom); a 404 without an explicit model triggers `/models` discovery and one retry, so model deprecations don't break the bot. `GROQ_MODEL`/`GEMINI_MODEL`/`OPENROUTER_MODEL` override defaults. HTTP 429 rate limits don't burn item retries — the item stays `new` and the scan stops early; rate-limited provider attempts and scan items have a one-second gap, and multiple keys can be supplied as comma-separated `GROQ_API_KEYS`, `GEMINI_API_KEYS`, or `OPENROUTER_API_KEYS` secrets for fallback.
- **Admin error reports**: scans send the admin a plain-language summary (rate limits, feed errors, failed items with `explainError` hints), and forwarded posts get immediate rate-limit/failure feedback, so the origin of a problem is clear.
- **Three-day queue retention**: scans remove stale unapproved items (`new`, `draft`, `failed`, `rejected`) and preserve published items. `expired:<guid>` and canonical URL tombstones keep deduplication intact, so cleanup cannot cause old feed stories to be inserted again. `/deletesource` and inactive-source cleanup remove queued items without deleting published history.
- **AI observability**: every successful generation records its provider, model, and timestamp on the item. The admin-only `/ailog [1-10]` command (default 5) aggregates outcomes by provider/model and lists numbered recent entries with generated and original headlines, source ID/label/link, Tehran timestamps, status, importance, retries, and media type/count. Source attribution comes from stored item metadata, so it remains visible when public `/source` labeling is off; public channel posts are unchanged.
- **Market reports without AI**: prices come from ArzDigital and OilPriceAPI and a fixed Persian template — no LLM call, no neurons, no source line. The full 💰 title and ticker names use HTML `<b>`; percentages use Persian digits and 🟢/🔴/➖ markers, with blank lines around the price block and signature. Market schedule lives in **one** cron trigger with comma-separated hours (`0 8,11,14,17,20 * * *` = Tehran 11:30/14:30/17:30/20:30/23:30), keeping the Free plan's cron-trigger quota (5/account) untouched.

## Testing

`npm test` runs `node:test` suites in `tests/` covering RSS/Atom parsing and video extraction, canonical/indexed/story deduplication, source priorities/triage/urgent policies, standard and urgent formatting, Control Room keyboards, LLM fallback/model discovery, publish decisions, state roundtrip, stale-item cleanup, bounded scheduled batches, urgent auto-publishing, lock behavior, AI usage logs, and market formatting. Runtime modules (D1/Telegram bound) are syntax-checked and verified live after deploy via Worker logs.
