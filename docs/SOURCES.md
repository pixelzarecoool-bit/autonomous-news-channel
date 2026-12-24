# Source research

Tested from the development sandbox on **2026-12-24**. These are point-in-time connectivity checks, not a guarantee of availability, editorial reliability, or permission to republish. The deployed Worker was not tested.

## Telegram-to-RSS mirrors

All URLs below returned HTTP 200 and parsed as RSS. The mirrors expose the original `https://t.me/<channel>/<post-id>` URL as both the link and GUID, so canonical URL deduplication can collapse copies from different mirrors.

| Channel / service | URL | Result |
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

These are third-party, polling mirrors, not official Telegram feeds. Availability, freshness, terms of use, and long-term reliability are not guaranteed. User reports and single-source claims about explosions, strikes, casualties, or security incidents must remain in human review.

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

Do not use `https://ecoiran.com/feed` or `https://factnameh.com/feed`; both returned HTTP 404 during testing.

## Recommended rollout

1. Prefer the official feeds above for Iran International, IRNA, EcoIran, and Factnameh. Do not replace working sources solely because a mirror happened to work once.
2. Use Telegram mirrors only as a small, draft-only tip feed. On the first scan, mark the existing backlog as seen rather than queueing it for publication.
3. Deduplicate mirror copies by the original Telegram post URL, then apply the bot's canonical URL and story-level deduplication.
4. Keep single-source breaking claims in admin review and cross-check important stories against independent sources.
