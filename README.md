# autonomous-news-channel

An autonomous Telegram news channel, run by an AI bot on **Telegram Serverless** — no VPS, no server, no monthly cost.

A cron task scans your RSS sources every 30 minutes (UTC), an LLM rewrites each story into a clean Persian post, and the bot either publishes it straight to your channel or sends it to you for approval. Telegram-only sources work by forwarding posts to the bot.

## How it works

```
RSS sources ──(cron */30 min, UTC)──> scan task ──> dedupe (guid) ──> process task
                                                                      │
                                            Groq / Gemini / OpenRouter / custom keys (fallback)
                                                                      │
                                    auto-publish ON  -> your channel
                                    auto-publish OFF -> /queue + approve/reject buttons
```

- **Hosting**: three options — **Cloudflare Workers** (instant webhook responses + cron scans, recommended), GitHub Actions free scheduled workflows, or Telegram Serverless (if available on your bot). All run the same scanning, AI rewriting, importance scoring and publishing logic.
- **AI keys**: stored in the bot's database via `/addkey`, never in code. Providers are tried in order (fallback).
- **Default sources** (all verified live): BBC Persian, ISNA, Hamshahri, Tabnak, Zoomit (Persian) + Al Jazeera, BBC World, Middle East Eye (English). Remove any with `/deletesource <id>` or add your own — your list replaces the defaults once you modify it.
- **Importance scoring**: the AI labels every story `high` or `low`. With `/autopublish on`, high-importance RSS stories publish **automatically**; low-importance ones — and **all forwarded posts**, always — wait in your review queue.
- **Images**: photos from forwarded messages and the first image in RSS content are published with the post (falls back to text only if the image cannot be loaded).
- **Telegram sources without RSS**: forward any post to the bot — it becomes a draft for review. Forwarding a post from *your own channel* auto-configures the destination channel.

## Option A — Telegram Serverless (if BotFather shows it)

### 1. Create the bot and enable Serverless

1. In Telegram, open **@BotFather** → `/newbot` → get the API token.
2. Open your bot in @BotFather → **Bot Settings → Serverless → turn it on**.
3. Still in Serverless → **CLI Access → copy the access token** (format `app<id>:<secret>` — separate from the API token).

### 2. Create a channel and add the bot as admin

Create your channel in Telegram and add the bot as an administrator with post permission.

### 3. Deploy the code

Requires [Node.js 18+](https://nodejs.org).

```bash
npm install
npx tgcloud login     # paste the CLI access token from step 1
npx tgcloud push      # deploy handlers, tasks and the cron schedule
npx tgcloud migrate   # create the database tables
```

### 4. Configure from Telegram

| Command | What it does |
|---|---|
| `/setup` | Bootstrap: makes you the admin (only works before any admin exists) |
| Forward a post from your channel to the bot | Auto-detects and sets the destination channel |
| `/setchannel <chat_id>` | Set the channel manually |
| `/addkey groq <api_key>` | Add an AI key (also `gemini`, `openrouter`, `custom`) |
| `/addkey custom <api_key> [model] [base_url]` | Any OpenAI-compatible API |
| `/addsource <rss_url> [name]` | Add an RSS feed to monitor |
| `/autopublish on` | Publish high-importance stories directly; everything else waits for your review |
| `/scan` | Run a scan immediately |
| `/status` | Sources, keys, channel, last scan, counters |

Then wait for the cron (every 30 min) or run `/scan`.

## Option B — GitHub Actions (recommended, no Serverless needed)

Two scheduled workflows run the bot free of charge:

- `news-scan` every 30 min (UTC): fetches RSS sources, rewrites stories with your LLM keys, auto-publishes high-importance items, drafts the rest.
- `news-poll` every 10 min (UTC): polls Telegram updates so `/commands`, forwards and approve/reject buttons work.

State (sources, channel, drafts, dedup) lives in `state/state.json` and is auto-committed back to `main` after each run. **API keys never touch chat or git — they live only in GitHub secrets.**

1. In @BotFather: `/newbot` → then `/token` to (re)generate your bot token. Keep it private.
2. In this repo on GitHub: **Settings → Secrets and variables → Actions → New repository secret**:
   - `TELEGRAM_BOT_TOKEN` = your bot token
   - `GROQ_API_KEY` = your Groq key (optional: `GEMINI_API_KEY` as fallback)
3. **Settings → Actions → General → Workflow permissions** → allow **Read and write** (the bot commits its state).
4. Merge this PR, then in Telegram with your bot: `/start` → `/setup` → forward a post from your channel (sets the destination channel) → `/autopublish on`.
5. Scans start automatically. Use `/scan` for an immediate run, `/status` for health, `/queue` for drafts.

Notes:
- Scheduled workflows only run on the default branch; the bot commits to `main` itself.
- If a state commit is rejected (e.g. branch protection), adjust the protection settings or workflow permissions.
- GitHub may auto-disable scheduled workflows on public repos after 60 days of inactivity — if scans stop, re-enable them in the **Actions** tab.
- `/addkey` does not exist in this edition — keys are GitHub secrets only.

## Option C — Cloudflare Workers (recommended for instant responses)

A Cloudflare Worker answers bot messages **instantly** through a Telegram webhook, runs feed scans on a cron every 30 min, and stores state in a free D1 database. Everything stays on the free tier.

### Browser-only deployment (no laptop setup needed)

1. Create a free account at **dash.cloudflare.com**.
2. **D1 → Create database** `iranline-news` → open it → **Console** → paste and run the statements in `cloudflare/schema.sql`.
3. **Workers & Pages → Create → Handler Editor** → paste the entire contents of `cloudflare/worker.bundle.js` (one self-contained file) → **Deploy**. Note your worker URL, e.g. `https://iranline-news.<account>.workers.dev`.
4. Worker **Settings → Variables**:
   - Add a **D1 binding** named `DB` → select `iranline-news`.
   - Add secrets: `TELEGRAM_BOT_TOKEN`, `GROQ_API_KEY` (optional `GEMINI_API_KEY`), and `WEBHOOK_SETUP_KEY` = any random string you choose (a one-time setup password).
5. **Triggers → Add Cron** → `*/30 * * * *` (scan every 30 min).
6. Open once in your browser: `https://<worker-url>/register?key=<WEBHOOK_SETUP_KEY>` — this registers the Telegram webhook. From then on, messages are answered **instantly**.

### CLI deployment (alternative)

```bash
npm install -g wrangler
npx wrangler login
cd cloudflare
npx wrangler d1 create iranline-news   # paste the returned database_id into wrangler.toml
npx wrangler d1 execute iranline-news --file schema.sql
npx wrangler secret put TELEGRAM_BOT_TOKEN
npx wrangler secret put GROQ_API_KEY
npx wrangler secret put WEBHOOK_SETUP_KEY
npx wrangler deploy
# then open /register?key=... in the browser as above
```

Notes:
- API keys live only in Cloudflare secrets; the Worker calls Groq and Telegram directly over HTTPS.
- Free tier: 100k Worker requests/day and D1 5M reads / 100k writes per day — far beyond this bot's needs.
- If you previously deployed the GitHub Actions edition, **disable its workflows** (Actions tab) so scans don't double-post.

## Commands

`/start` · `/setup` · `/setchannel` · `/addsource` · `/sourcelist` · `/deletesource` · `/addkey` · `/keys` · `/deletekey` · `/autopublish` · `/scan` · `/queue` · `/status`

All management commands are admin-only. API keys are masked everywhere except when you add them.

## Development

```bash
npm test          # unit tests for RSS parsing, formatting and the LLM router
npx tgcloud status   # local vs deployed diff
npx tgcloud run tasks/scan '{}'   # run the scan task server-side
```

- `docs/tgcloud-sdk.md` — full Telegram Serverless SDK reference.
- `AGENTS.md` — project orientation for AI coding assistants.
- Cron is **UTC only**. Schemas change → `npx tgcloud push` + `npx tgcloud migrate`.

## Notes & limitations

- Free tiers of LLM providers have rate limits; add several keys for fallback.
- The Bot API cannot read other channels' history — Telegram-only sources need forwarding to the bot or an RSS mirror.
- Keep attribution: every post links back to its source. Make sure you have the right to republish your sources' content.
- Telegram Serverless quotas are not publicly documented yet; monitor `/status` while you learn your usage.

## راه‌اندازی به فارسی

1. از **@BotFather** ربات بسازید (`/newbot`) و در تنظیمات ربات، **Serverless** را فعال کنید و **CLI Access token** را کپی کنید.
2. کانال خود را بسازید و ربات را به‌عنوان ادمین اضافه کنید.
3. در ترمینال (Node.js 18+):

```bash
npm install
npx tgcloud login     # توکن CLI از مرحله ۱
npx tgcloud push
npx tgcloud migrate
```

4. در تلگرام: `/setup` → فوروارد یک پست از کانال‌تان به ربات (برای تنظیم کانال) → `/addkey groq <کلید>` → `/addsource <آدرس RSS>` → `/autopublish on` → `/scan`.

### حالت جایگزین بدون Serverless (GitHub Actions)

اگر گزینه Serverless در @BotFather برای ربات شما موجود نیست، از **Option B** در README استفاده کنید: دو workflow زمان‌بندی‌شده روی گیت‌هاب اجرا می‌شوند (اسکن هر ۳۰ دقیقه، جواب به دستورها هر ۱۰ دقیقه). کافی است توکن ربات و کلید Groq را به‌عنوان **Secret** در تنظیمات گیت‌هاب اضافه کنید و سپس در تلگرام `/setup` و `/autopublish on` را اجرا کنید.

برای منابع فقط-تلگرامی (مثل کانال‌های خبری)، هر پست را برای ربات فوروارد کنید تا در صف پیش‌نویس قرار بگیرد.
