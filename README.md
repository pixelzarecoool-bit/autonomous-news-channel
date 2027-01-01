# autonomous-news-channel / ایران لاین

Autonomous Telegram news channel bot for **Iran Line (@IranLineNews)** — AI-curated Persian news about **Iran, the Middle East, the USA, Israel and major world conflicts**, with priority for verified Telegram tips and urgent regional reports.

Runs **free** on **Cloudflare Workers** (recommended — instant webhook responses + cron scans + D1 database), **GitHub Actions** (scheduled workflows), or **Telegram Serverless** (if available on your bot).

> **documentation / مستندات:**
> [docs/PROJECT_FA.md](docs/PROJECT_FA.md) — هدف، اولویت‌ها، منابع، قابلیت‌ها و نقشه راه (فارسی)
> [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — system design, data flow, module map, key decisions
> [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) — dev setup, tests, builds, deploys, PR + docs policy

## What it does

- Checks every active RSS source every 5 min (cron) with bounded per-feed items and fair pending-item rotation; ingests forwarded posts on demand. Canonical URL and story-level deduplication prevents repeat ingestion, while unapproved items older than **3 days** are removed with permanent GUID/URL tombstones
- Deleting a source also removes its queued items and prevents old drafts from being published; published history is preserved
- AI rewrites each story in fluent Persian and rates **importance** against the Iran Line beat
- **Auto-publishes** high-importance beat-matching news; everything else goes to **`/queue`** with approve/reject buttons
- Post formats: wfwitness standard stories use a bold headline, brief explanation and 1–3 relevant emojis; short posts use one headline with 📰; urgent/rumor posts use `🚨 فوری:` or `⚠️ غیررسمی:` with one emoji. Secondary official outlets use their editorial perspective, a bold headline, bullet points, mandatory quote-style `منبع:` attribution, and selective Persian hashtags (maximum three). News posts keep the raw clickable `@IranLineNews` signature; market reports remain unchanged
- All available feed images and videos are retained and published as Telegram media groups when supported, with an uploaded-file album retry and a single-text fallback if grouping fails; admin queue and AI-log views show media counts
- Strict **admin-only** access; a Telegram **Control Room** with inline quick actions, policy-aware source lists, status/lock details and richer queue cards; RTL-safe Persian/English text (bot interactions in English, posts in Persian); **`/ailog`** shows a detailed generation log with recent and original headlines, source attribution, provider/model, Tehran timestamps, status, importance, retries, and media type (default 5 entries)
- Telegram sources via **forwarding** (text, photos and videos), the primary high-priority **wfwitness RSS mirror**, or official secondary feeds via `/addsource`. VahidOnline, Al Jazeera, and Middle East Eye are retired by source preset version 3. See [source research](docs/SOURCES.md) for tested feeds and rollout cautions
- Sources carry **priorities and review policies**: wfwitness is primary, official outlets are secondary, and IRNA remains the single low-priority Iranian source for admin review; unknown custom mirrors start draft-only. Gemini is the first-priority LLM provider, with Groq and OpenRouter as fallbacks
- **Source observability**: admin-only **`/sourcestats`** reports cumulative fetched, new, duplicate and error counts per source, plus current new/draft/published queue outcomes and the latest scan; **`/status`** includes the tracked-fetch total
- **Market reports** (deterministic template, no AI needed): scheduled 5× daily at **11:30 / 14:30 / 17:30 / 20:30 / 23:30 Tehran time** — dollar, Tether, gold (18k gram), Emami coin, Bitcoin and Brent oil with **24h change %**, a fully bold 💰 title and bold ticker names, 🟢/🔴 circles plus ➖ for unchanged, Persian digits, spaced layout, **no source line**. Admin can post one instantly with **`/market`**

## Documentation

| Document | Audience | Contents |
|---|---|---|
| [docs/PROJECT_FA.md](docs/PROJECT_FA.md) | Everyone (فارسی) | Goal, beat and priorities, sources, capabilities, content rules, future roadmap |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Developers & AI agents | Runtimes, data flow, module map, data model, key design decisions |
| [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) | Developers & AI agents | Setup, tests, bundle build, deploy options, PR + documentation policy |
| [docs/SOURCES.md](docs/SOURCES.md) | Everyone | Tested Telegram mirrors, official feed alternatives, and rollout cautions |

## Quick deploy (Cloudflare — recommended)

1. Create a free Cloudflare account → **D1** database → run `cloudflare/schema.sql`
2. **Workers → Create → Handler Editor** → paste `cloudflare/worker.bundle.js` → Deploy
3. **Settings → Variables** → D1 binding `DB` + secrets: `TELEGRAM_BOT_TOKEN`, `GEMINI_API_KEY` (primary), `GROQ_API_KEY` (fallback), `WEBHOOK_SETUP_KEY`, plus market keys `ARZDIGITAL_API_KEY` (free) and optionally `OILPRICEAPI_KEY` (free); optional second fallback: `OPENROUTER_API_KEY`
4. **Triggers** → crons `*/5 * * * *` (all-source news scans) and `0 8,11,14,17,20 * * *` (market reports, Tehran 11:30–23:30)
5. Open `https://<worker-url>/register?key=<WEBHOOK_SETUP_KEY>` once (sets webhook + command menu)
6. In Telegram: `/setup` → forward a channel post → `/autopublish on` → `/scan`

Full guides for all three runtimes: [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md).

## Development

```bash
npm test        # unit tests (node:test)
npx esbuild cloudflare/src/worker.js --bundle --format=esm --outfile=cloudflare/worker.bundle.js
```

**Every pull request must update the documentation too** — see [.github/PULL_REQUEST_TEMPLATE.md](.github/PULL_REQUEST_TEMPLATE.md) and [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md).
