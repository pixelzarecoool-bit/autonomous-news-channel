# Development

Setup, testing, building and deploying the autonomous-news-channel project. Product goal and beat: [PROJECT_FA.md](PROJECT_FA.md). Design details: [ARCHITECTURE.md](ARCHITECTURE.md).

## Prerequisites

- Node.js 18+ (developed on 22)
- A Telegram bot from **@BotFather** (token) and a Telegram channel with the bot as admin
- For Cloudflare: a free **dash.cloudflare.com** account
- For GitHub Actions: the repo's **Actions secrets**

**Secrets policy**: bot tokens and API keys are never committed, never pasted in chat, and never stored in bot state. They live only in platform secrets: Cloudflare Worker variables, GitHub Actions secrets, or BotFather CLI access.

## Tests

```bash
npm test
```

Runs `node --test` over `tests/`. Pure shared libs live in `tgcloud/lib/` and must stay free of runtime SDK imports so tests and all runtimes can use them. Add tests for every change to those libs. Deduplication tests cover canonical URLs, Persian normalization, story similarity, tombstones, and scan-level duplicate/inactive-source handling.

Scans automatically delete unapproved `new`, `draft`, `failed`, and `rejected` items older than **three days**. Published items are preserved, and permanent `expired:<guid>` plus canonical URL tombstones prevent deleted stories from being ingested again; no schema migration is required. Scans use a short-lived lock, bounded D1 queries and a reusable dedup index, and `/deletesource` removes queued items from the deleted source. The 5-minute cron checks every active source concurrently with bounded per-feed items; pending items rotate fairly across sources. Manual `/scan` remains a smaller priority-aware batch.

## Building the Cloudflare bundle

```bash
npx esbuild cloudflare/src/worker.js --bundle --format=esm --outfile=cloudflare/worker.bundle.js
```

Always rebuild `cloudflare/worker.bundle.js` after changing `cloudflare/src/` or `tgcloud/lib/` — the dashboard deploys the bundle, not the sources. Syntax-check with `node --check`.

## Deploying

### Cloudflare Workers (recommended, browser-only possible)

1. **D1** → create database → run `cloudflare/schema.sql` in its Console.
2. **Workers → Create → Handler Editor** → paste `cloudflare/worker.bundle.js` → Deploy.
3. **Settings → Variables** → D1 binding named `DB` (or `DB_BINDING` — both accepted) → select the database; add secrets `TELEGRAM_BOT_TOKEN`, `GEMINI_API_KEY` (primary; optional `GEMINI_MODEL`), `GROQ_API_KEY` (fallback; optional `GROQ_MODEL`), and `WEBHOOK_SETUP_KEY` (any random one-time password). To use **multiple LLM keys for fallback**, store comma-separated lists in `GROQ_API_KEYS`, `GEMINI_API_KEYS`, or `OPENROUTER_API_KEYS` (optional `OPENROUTER_MODEL`). HTTP 429 rate limits don't burn item retries: provider attempts and scan items have a one-second gap, the scan stops early, and items retry on a later run. **Market report keys**: `ARZDIGITAL_API_KEY` (free at console.arzdigital.com — 300 credits/day, one `/v1/prices` call for dollar/gold/Emami/BTC/Tether) enables all five Iran/crypto assets; `OILPRICEAPI_KEY` (free at oilpriceapi.com) optionally enables Brent oil. Create keys yourself and store them as secrets — never paste them in chat.
4. **Triggers → Add Cron** → `*/5 * * * *` (all-source news scans) **and** `0 8,11,14,17,20 * * *` (market reports — Tehran 11:30 / 14:30 / 17:30 / 20:30 / 23:30). The Free plan allows 5 cron triggers per account; this Worker uses 2. If you deploy the bundle from the dashboard, add both crons in the dashboard trigger settings too — editing `wrangler.toml` alone does not configure a dashboard-deployed Worker. If the previous news cron was `*/30 * * * *`, replace it with `*/5 * * * *`.
5. Open `https://<worker-url>/register?key=<WEBHOOK_SETUP_KEY>` once — sets the Telegram webhook **and** the slash command menu. Revisit after each deploy to refresh the menu.
6. In Telegram: `/setup` → forward a channel post (auto-sets channel + `@username` signature) → `/autopublish on` → `/scan`.

**Existing source lists**: after deploying this PR, the first Cloudflare source read runs the version-3 migration for non-empty stored lists. It adds missing preset feeds (`wfwitness`, Guardian, Euronews, NYT World, Axios, BBC and IRNA), merges duplicate preset URLs, refreshes stale preset policies, and removes `isna`, `hamshahri`, `tabnak`, `zoomit`, `vahidonline`, `aljazeera` and `middle-east-eye` by ID or URL. Custom source IDs and published history are preserved; unapproved queued items from retired sources are cleaned on the next scan. Re-adding an existing active preset URL refreshes its policy and re-enables it if deactivated; retired URLs are rejected. An intentionally empty list is marked as migrated and is never automatically repopulated. Unknown custom URLs start in `draft_only` mode.

**CLI alternative**: `npx wrangler login`, then in `cloudflare/`: `wrangler d1 create`, `wrangler d1 execute --file schema.sql`, `wrangler secret put …`, `wrangler deploy`. `wrangler.toml` already declares the D1 binding and cron trigger.

### GitHub Actions (alternative)

1. Repo **Settings → Secrets and variables → Actions** → add `TELEGRAM_BOT_TOKEN`, `GEMINI_API_KEY` (primary), `GROQ_API_KEY` (fallback), and optional `OPENROUTER_API_KEY`.
2. **Settings → Actions → General → Workflow permissions** → **Read and write** (the bot commits its state to `state/state.json`).
3. Merge, then in Telegram: `/start`, `/setup`, forward a channel post, `/autopublish on`.
4. Scans run every 30 min; commands/approvals are polled every 10 min. Scheduled workflows can be delayed or auto-disabled on public repos after idle periods — re-enable in the Actions tab if needed.
5. **Do not run GitHub Actions and Cloudflare simultaneously** — webhook/getUpdates conflict and duplicate posting. Disable the Actions workflows when Cloudflare is live.

### Telegram Serverless (optional)

If @BotFather shows **Serverless** for your bot: `npm install`, `npx tgcloud login` (CLI access token), `npx tgcloud push`, `npx tgcloud migrate`, then configure via the bot commands. Keys are set with `/addkey` in that edition.

## Workflow: changes, PRs and documentation

1. Create a branch `vibe/<slug>-<suffix>` from `main`.
2. Make the change in the correct layer: pure behavior in `tgcloud/lib/`, runtime-specific code in `cloudflare/src/` or `actions/bot.js`.
3. Run `npm test`, rebuild the bundle, `node --check` the runtime files.
4. **Update the documentation in the same PR** — README, `docs/`, and `AGENTS.md` must stay accurate. The PR template (`.github/PULL_REQUEST_TEMPLATE.md`) has a required documentation checklist.
5. Push and open a **draft PR**; after merge, redeploy the runtime (dashboard paste of the new bundle, or `wrangler deploy`).

## Bot commands (admin only)

`/start` `/help` `/setup` `/setchannel` `/setusername` `/source` `/addsource` `/sourcelist` `/sourcestats` `/deletesource` `/autopublish` `/scan` `/market` `/ailog` `/queue` `/status`

`/start` and `/help` open the **Control Room** with inline buttons for Scan, Queue, Status, Sources, AI log, Market and Source stats. `/status` shows top-priority sources, Gemini → Groq → OpenRouter provider priority, the last scan mode/source coverage, tracked-fetch total, latest feed error, and scan-lock remaining time. `/sourcelist` shows each source's priority, review mode and media policy. **`/sourcestats`** shows cumulative fetched, new, duplicate and error counts per source, current new/draft/published queue outcomes, and the latest scan in Tehran time; historical and forwarded sources remain visible. Cron scans cover every active source; manual `/scan` processes the next bounded batch and reports inserted, processed, published, duplicate and triage counts; a lock response includes the remaining seconds.

wfwitness posts are classified before generation as standard, short, urgent (`فوری`), or rumor (`غیررسمی`). Standard posts keep the bold headline + brief explanation with 1–3 relevant emojis; short posts use one headline with 📰; urgent/rumor posts use one line with `🚨 <b>فوری:</b>` or `⚠️ <b>غیررسمی:</b>` and auto-publish only when policy and `/autopublish` allow it. Secondary official feeds use a distinct outlet-perspective template with a bold headline, bullet points, mandatory quote-style `منبع:` attribution, and at most three selective Persian hashtags. Mirror copies of stories already covered by official sources are suppressed. Scheduled scans process up to three pending items with a one-second gap between model calls. All extracted images/videos are sent as media groups where supported, with an uploaded-file album retry and a single text fallback instead of split media; `/ailog` and `/queue` record media counts, including text fallback.

`/market` posts the market report to the channel immediately (dollar, Tether, gold, Emami coin, Bitcoin, Brent oil with 24h change %, no source line). Scheduled market reports run 5× daily at Tehran 11:30 / 14:30 / 17:30 / 20:30 / 23:30 via cron `0 8,11,14,17,20 * * *`. The report is a deterministic Persian template — no LLM or Workers AI is used for it.

`/ailog [1-10]` is an admin-only AI observability log with a default of 5 recent entries. Each numbered entry shows the generated headline, original feed title and link, source ID/label, provider/model, Tehran generation time, status, importance, retries, media type/count, and publication time when available. Model totals appear at the top, and output is capped to Telegram's message length. Metadata is stored on each item as `ai.provider`, `ai.model`, and `ai.generatedAt`; source attribution remains visible even when public `/source` labeling is off and is never added to public channel posts.

`/setusername` without arguments shows the current signature (`off` clears it). `/source on|off` toggles the `منبع:` label for standard posts; secondary official sources always retain their quote-style attribution. `/deletesource <id>` also removes that source's unapproved queued items and writes deduplication tombstones; published history is preserved. Tested Telegram mirror and official feed options are documented in [SOURCES.md](SOURCES.md).

Non-admin messages and forwards are refused. The slash command menu is registered by the Cloudflare `/register` endpoint. **Bot interactions (replies, command menu, admin DMs) are in English; channel posts remain Persian.**
