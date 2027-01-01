# Source research

Tested from the development sandbox on **2026-12-24**. These are point-in-time connectivity and parser checks, not a guarantee of availability, editorial reliability, or permission to republish. The deployed Worker was not tested by these checks.

## Telegram-to-RSS mirrors

The mirrors below returned HTTP 200 and parsed as RSS. They expose the original `https://t.me/<channel>/<post-id>` URL as the link and GUID, so canonical URL deduplication can collapse copies from different mirrors.

| Channel / service | URL | Earlier result |
|---|---|---|
| @wfwitness / Wudifeixue | https://rss.wudifeixue.com/telegram/channel/wfwitness | 20 items |
| @wfwitness / RSSHub mirror | https://rsshub.umzzz.com/telegram/channel/wfwitness | 20 items |
| @wfwitness / RSSForever | https://rsshub.rssforever.com/telegram/channel/wfwitness | 20 items; 20/20 canonical URLs overlap with Wudifeixue |
| @VahidOnline / Wudifeixue | https://rss.wudifeixue.com/telegram/channel/VahidOnline | 15 items |
| @VahidOnline / RSSForever | https://rsshub.rssforever.com/telegram/channel/VahidOnline | 15 items; 15/15 canonical URLs overlap with Wudifeixue |
| @VahidOnline / Purfled | https://purfled.com/rss/telegram/VahidOnline | 20 items |
| Iran International mirror | https://rss.wudifeixue.com/telegram/channel/IranintlTV | 20 items |
| IRNA mirror | https://rss.wudifeixue.com/telegram/channel/irna_1313 | 16 items |
| EcoIran mirror | https://rss.wudifeixue.com/telegram/channel/ecoiran_webtv | 20 items |
| Factnameh mirror | https://rss.wudifeixue.com/telegram/channel/factnameh | 11 items |

These are third-party, polling mirrors, not official Telegram feeds. Availability, freshness, terms of use, signed-media URL expiry, and long-term reliability are not guaranteed.

**Media findings:** sampled mirror items contained images and original Telegram links. Some items also contained escaped `<video src>` references to third-party signed CDN URLs. The parser now retains ordered `media`, `images`, and `videos` arrays from embedded images, video, media-content/thumbnail, and enclosure tags. Cloudflare and Actions publish all available candidates as Telegram media groups (10 per group), with an uploaded-file album retry and a single text fallback instead of split media; `/ailog` and `/queue` record media counts. Signed URLs can expire and RSS does not provide Telegram file IDs, so media is best-effort and signed URLs are never logged. Native photo/video file IDs remain available through forwarded posts.

**Editorial policy:** VahidOnline mirrors are retained above only as historical research and are retired by source preset version 3. They are not active defaults and their URLs are rejected by `/addsource`.

## Official feeds tested

Official feeds are preferable when they cover the same outlet: they are direct sources, usually contain more items, and provide article URLs and images without relying on a mirror.

| Outlet | Official URL | Result |
|---|---|---|
| Iran International (Persian) | https://www.iranintl.com/fa/feed | HTTP 200, RSS, 50 items |
| Iran International (English) | https://www.iranintl.com/en/feed | HTTP 200, RSS, 50 items |
| IRNA (Persian) | https://www.irna.ir/rss | HTTP 200, RSS, 30 items |
| IRNA (English) | https://en.irna.ir/rss | HTTP 200, RSS, 30 items |
| EcoIran | https://ecoiran.com/feeds/ | HTTP 200, RSS, 30 items; some GUIDs are relative paths, so canonical URL dedup is important |
| Factnameh (Persian) | https://factnameh.com/fa/feed | HTTP 200, Atom, 10 items |
| Factnameh (English) | https://factnameh.com/en/feed | HTTP 200, Atom, 5 items |
| Axios top | https://api.axios.com/feed/top/ | HTTP 200 XML; parser sample of 100 items, all with images |
| Axios legacy | https://www.axios.com/feeds/feed.rss | HTTP 200 XML; same sample content; use only one Axios URL |
| NYT HomePage | https://rss.nytimes.com/services/xml/rss/nyt/HomePage.xml | HTTP 200; 20 items, 18 with images |
| NYT World | https://rss.nytimes.com/services/xml/rss/nyt/World.xml | HTTP 200; 55 items, 48 with images |
| Euronews News | https://www.euronews.com/rss?level=theme&name=news | HTTP 200; 50 items; current parser extracted no images |
| Euronews latest | https://www.euronews.com/rss | HTTP 200; 50 items; current parser extracted no images |
| Guardian World | https://www.theguardian.com/world/rss | HTTP 200; 45 items, all with images |
| France24 English | https://www.france24.com/en/rss | HTTP 200; 24 items, 23 with images |
| BBC Persian | https://www.bbc.co.uk/persian/index.xml | HTTP 200; 29 items, all with images |
| Al Jazeera (retired; research only) | https://www.aljazeera.com/xml/rss/all.xml | HTTP 200; parser found 25 items despite a text/html content-type; not active by preset v3 |

Do not use `https://ecoiran.com/feed` or `https://factnameh.com/feed`; both returned HTTP 404 during testing. France24's `/fa/rss` path also returned 404. AP (`https://apnews.com/index.rss`) and Sky News (`https://news.sky.com/rss`) returned 403 from this sandbox and should not be activated until tested from the deployed Worker.

## Current default policy

| Source | Priority | Review / triage |
|---|---:|---|
| wfwitness Telegram mirror | 100 | Primary; auto-important; standard/short/urgent/rumor classification |
| Guardian World | 80 | Secondary official; auto-important |
| NYT World | 70 | Secondary official; auto-important |
| Axios | 65 | Secondary official; auto-important |
| Euronews / BBC Persian | 60 | Secondary official; auto-important |
| BBC World | 55 | Secondary official; auto-important |
| IRNA | 20 | Single retained Iranian source; admin review; maximum 1 item/scan |

VahidOnline, Al Jazeera, and Middle East Eye are retired by preset v3 and cannot be re-added through `/addsource`. Unknown custom URLs start in `draft_only` mode. Built-in preset URLs receive their configured policy automatically. Secondary sources always show quote-style `منبع:` attribution, regardless of `/source`.

## Recommended rollout

1. After this PR is deployed, the version-3 migration updates non-empty Cloudflare source lists: it adds missing presets and removes `isna`, `hamshahri`, `tabnak`, `zoomit`, `vahidonline`, `aljazeera` and `middle-east-eye` by ID or URL. Custom sources and published history are preserved, and retired sources' unapproved queue items are cleaned on the next scan. An intentionally empty list is marked as migrated and is not automatically repopulated. `/addsource` and `/deletesource` remain available for manual adjustments.
2. Use the `*/5 * * * *` news cron: it checks every active source concurrently with bounded per-feed items and fair pending-item rotation. If deploying through the dashboard, update the trigger there as well as deploying `cloudflare/worker.bundle.js`.
3. For a new mirror, establish a first-scan backlog baseline rather than queueing old posts. Deduplicate by original Telegram URL, then apply canonical URL and story-level deduplication.
4. wfwitness standard posts use a bold headline, brief explanation and 1–3 relevant emojis; short posts use 📰 and one line; urgent/rumor posts use `🚨 <b>فوری:</b>` or `⚠️ <b>غیررسمی:</b>` with one emoji. Urgent reports auto-publish only when `/autopublish` is on and policy allows it; uncertainty must remain visible. Secondary official posts use their own outlet-perspective bullet template and mandatory attribution. Mirror copies of official stories are suppressed.
5. Treat media as best-effort: all extracted candidates are sent in media groups where supported, with an uploaded-file album retry and a single text fallback instead of split media, bounded downloads, and no logging of signed media URLs. Keep deduplication and source-specific review policies active across every feed.
