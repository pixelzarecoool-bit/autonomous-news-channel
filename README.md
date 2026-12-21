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

- **Hosting**: Telegram Serverless (official, free) — code in `tgcloud/`, database and cron managed by Telegram.
- **AI keys**: stored in the bot's database via `/addkey`, never in code. Providers are tried in order (fallback).
- **Default sources** (all verified live): BBC Persian, ISNA, Hamshahri, Tabnak, Zoomit (Persian) + Al Jazeera, BBC World, Middle East Eye (English). Remove any with `/deletesource <id>` or add your own — your list replaces the defaults once you modify it.
- **Importance scoring**: the AI labels every story `high` or `low`. With `/autopublish on`, high-importance RSS stories publish **automatically**; low-importance ones — and **all forwarded posts**, always — wait in your review queue.
- **Images**: photos from forwarded messages and the first image in RSS content are published with the post (falls back to text only if the image cannot be loaded).
- **Telegram sources without RSS**: forward any post to the bot — it becomes a draft for review. Forwarding a post from *your own channel* auto-configures the destination channel.

## Setup (5 minutes)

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

برای منابع فقط-تلگرامی (مثل کانال‌های خبری)، هر پست را برای ربات فوروارد کنید تا در صف پیش‌نویس قرار بگیرد.
