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

**Media findings:** sampled mirror items contained images and original Telegram links. Some items also contained escaped `<video src>` references to third-party signed CDN URLs. The parser now extracts `videoUrl` from embedded video, media-content, and video-enclosure tags, and publishing tries video before photo/text. Remote media URLs are sent through Telegram directly when supported, with bounded download fallback; `/ailog` records the media type that actually published. Signed URLs can expire and RSS does not provide Telegram file IDs, so media is best-effort and must fall back cleanly. Native photo/video file IDs remain available through forwarded posts.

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
| Al Jazeera | https://www.aljazeera.com/xml/rss/all.xml | HTTP 200; parser found 25 items despite a text/html content-type |

Do not use `https://ecoiran.com/feed` or `https://factnameh.com/feed`; both returned HTTP 404 during testing. France24's `/fa/rss` path also returned 404. AP (`https://apnews.com/index.rss`) and Sky News (`https://news.sky.com/rss`) returned 403 from this sandbox and should not be activated until tested from the deployed Worker.

## Current default policy

| Source | Priority | Review / triage |
|---|---:|---|
| wfwitness Telegram mirror | 100 | Auto-important; urgent short incident reports enabled |
| VahidOnline Telegram mirror | 90 | Important-only; beat-keyword triage; urgent reports; maximum 1 item/scan |
| Guardian World | 80 | Auto-important international core |
| Al Jazeera | 75 | Auto-important international core |
| NYT World | 70 | Auto-important international core |
| Axios | 65 | Auto-important international core |
| Euronews / BBC Persian | 60 | Auto-important international core |
| BBC World / Middle East Eye | 55 | Auto-important international core |
| IRNA | 20 | Single retained Iranian source; admin review; maximum 1 item/scan |

Unknown custom URLs added through `/addsource` start in `draft_only` mode. Built-in preset URLs receive their configured policy automatically.

## Recommended rollout

1. After this PR is deployed, a one-time versioned migration updates non-empty Cloudflare source lists: it adds missing presets and removes `isna`, `hamshahri`, `tabnak` and `zoomit`. Custom sources and published history are preserved, and retired sources' unapproved queue items are cleaned on the next scan. An intentionally empty list is marked as migrated and is not automatically repopulated. `/addsource` and `/deletesource` remain available for manual adjustments.
2. Use the `*/5 * * * *` news cron: it checks every active source concurrently with bounded per-feed items and fair pending-item rotation. If deploying through the dashboard, update the trigger there as well as deploying `cloudflare/worker.bundle.js`.
3. For a new mirror, establish a first-scan backlog baseline rather than queueing old posts. Deduplicate by original Telegram URL, then apply canonical URL and story-level deduplication.
4. Urgent short explosion/attack reports from configured Telegram sources are forced to high importance and formatted as one Persian line with `گزارش مردمی` or `شایعه`. They auto-publish only when `/autopublish` is on and the source policy allows it; uncertainty must remain visible.
5. Treat media as best-effort: video → photo → text fallback, bounded downloads, and no logging of signed media URLs. Keep deduplication and source-specific review policies active across every feed.
