# Season 2 on the site -- plan

Owner asks, 2026-12-01:
- Announce Season 2: Saturday, December 19, 2026 at 12:00 PM Eastern, shown in each visitor's own time zone (like Discord).
- Freeze Season 1's records, save them, and keep them on an archive page.
- Steam collection says "Coming soon"; "How this world plays" becomes Season 2; the records section points at a records page and says when new records begin.
- Hide Season 1's Outcast Metrics for now. Season 2 metrics start counting at launch.
- Put each season's pages together under `/S#`. Should there be a `v1/`?

Owner answers so far (2026-12-01):
- Freeze: save a backup now, records stay live, take the final copy when Season 1 closes.
- Records: a new records page; each season's archive is its own page.
- How this world plays: "Settings are posted at launch" until the new server runs.
- Season 2 is on a **new map**, same address (208.75.182.207:27130).
- Later the same day: Season 1 metrics are **admins only**. **Nobody plays Season 2 before launch.** The Season 1 server is still up but is effectively closed, which is why its metrics close now.
- "Can we do the Discord time thing on the website?" Yes: every launch time on the site is shown in the visitor's own zone (`lib/localTime.ts`, `components/common/LocalTime.tsx`), with the Eastern time on hover.

Launch instant: `2026-12-19T17:00:00Z`, Unix `1797699600` (Discord: `<t:1797699600:F>`, `<t:1797699600:R>`).

## 1. Addresses: `/s1/`, and why no `v1/`

**Season pages.** Every page of one season sits under `/s<n>/`:

| Address | What |
|---|---|
| `/records` | The season being played (Season 2 from launch; before launch, a countdown) |
| `/metrics` | The season being played (Season 2 from launch; before launch, a countdown) |
| `/s1/records` | Season 1's records: live until close, then the frozen copy |
| `/s1/metrics` | Season 1's metrics: hidden for now (see decision D2) |
| `/s2/records`, `/s2/metrics` | The same pages as `/records` and `/metrics` while Season 2 runs, so a link stays right after Season 3 starts |

Lowercase is the site's style; React Router matches paths without regard to case, so `/S1/records` works too.

**`v1/`: recommended only for an API other programs call, not for these pages.**
- Version numbers in an address are good practice for a **public data API**: a Discord bot, a player's tool, the in-game mod. Those clients are built once and keep calling the old address, so a breaking change needs a new version beside the old one.
- Our pages are for people. A visitor doesn't care about "version 1 of the records page", and a `v1` in it would only make the links longer. For pages, the season is the version.
- Our data functions (`aurora.season_records`, `metrics_summary`, ...) are called only by our own site, and the site and its calls ship in the same deploy. Instead of `v1`, they follow one rule: **change them only by adding.** A new optional argument is fine, and old calls keep working. A breaking change gets a new function name (`..._v2`) beside the old one, and the old one is removed after the site stops calling it.
- If we open a public API later (for example a Discord bot that posts records), it goes behind an edge function at `/api/v1/seasons/<n>/records`, and that one is versioned from day one.

## 2. What changes in the database: nothing (migration 055 dropped, 2026-12-01)

The owner's answers removed the need. Season 1's pages read the saved copy, never the
database, and Season 2's world starts at launch because nobody plays it before then. So
every "current world" function counts Season 2 from noon on the 19th as it is. The
section below is kept as the fallback if a season ever opens on a world that ran before
launch.

### The fallback design (not built)

Today every season function reads "the current world". That breaks in three ways at the wipe:
- Season 1's numbers vanish from every public view, and its live state is pruned after 30 days (migration 032).
- If the new world is started before launch for testing, Season 2's records and metrics would count the testing.
- A second "start new world" (a bad first start) would make Season 2 world 3, so the world number stops being the season number.

055 adds one table and one optional argument:
- `aurora.seasons (server_id, season_no, world_id, opens_at, closes_at)`. Season 1 = world `w1`, opened 2026-10-03, closes at the wipe. Season 2 = the new world, `opens_at 2026-12-19 17:00Z`. Admins set the world link with one button or one SQL line.
- `season_records`, `leaderboard`, `metrics_summary` and `metrics_races` get `p_season INT DEFAULT NULL`. NULL means the season being played, so today's calls keep working (the "only add" rule).
- With `p_season`, counting starts at `greatest(world start, opens_at)` and stops at `closes_at`. Testing before noon on the 19th then counts for nothing, and Season 2 metrics start at launch as asked.
- Season 1 metrics can still be read after the wipe: the hourly rollups (`metrics_hourly`, `metrics_player_hourly`) are kept by hour, not by world.
- Tests go in `supabase/tests/`, following `metrics.sql`. Like 052-054, it is applied as postgres in the SQL editor.

## 3. Work, in order

### Phase A -- site, no database change (this week)
Built so far (uncommitted, in `R:\Dystopian_Wiki`):
- [x] `lib/season.ts`: the launch instant, the viewer's local time, the countdown words, `/s<n>/` paths; 7 tests.
- [x] Announcements band in place of the mascot result (`AnnouncementsSection`, `AnnouncementView`): the viewer's own time, a countdown, and the Eastern time as announced. It turns into "Season 2 is live" at the launch instant. 3 tests.
- [x] Join step 1: "Coming soon" with no collection links and no item count until `SEASON_COLLECTION_ID` is set in `lib/links.ts`; 1 new test, the old ones kept.
- [x] Map: a tile that fails to load is retried twice before it is hidden (the black hole beside Muldraugh; see section 5).
- [x] `scripts/season-snapshot.ts`: saves records, leaderboard (top 100), longest survivors, races and the season metrics to `packages/web/src/data/seasons/season-<n>*.json`. It refuses if the server is on another world, and never overwrites a final copy. The Season 1 backup was taken 2026-12-01 13:22 UTC: 10 records, 55/35/59 board rows, 5 survivors.

Still to build:
- [ ] "How this world plays" before launch: "How Season 2 plays", a new map, settings posted at launch with the local time. The live rows return once the server reports the new world.
- [ ] Home records section before launch: "Season 2 records", the ten awards marked "Up for grabs", "New records begin <local time> (<countdown>)", and a link to `/s1/records`.
- [ ] The survivors band (green area): one line, "New records begin <local time>", with links to `/s1/records` and `/records`.
- [ ] `/records`: the current season. Before launch it shows the countdown and the empty awards; after launch, the live awards and leaderboard.
- [ ] `/s1/records`: while Season 1 runs, the live awards, leaderboard and longest survivors, marked "Still counting, final copy at close". After the wipe, the same layout from `season-1.json`, marked "Final, frozen <date>".
- [ ] `/metrics` before launch: "Season 2 metrics start counting <local time>" and nothing else. `/s1/metrics`: today's page, hidden as D2 decides. Nothing on the site links to it while it is hidden.
- [ ] Sitemap: `/records`, `/s1/records`. `/s1/metrics` stays out while hidden.
- [ ] Review (one Sonnet reviewer), build in place (never from a clean copy; the chunk check from the wiki deploy note), deploy, check live at 375 px and 1366 px in light and dark.

Phase A ships as one deploy: the announcement links `/s1/records`, so the page must go live with it.

### Phase B -- dropped (see section 2)

### Phase C -- Season 1 closes (December 19, before the wipe)
- [ ] Final copy: `npx tsx scripts/season-snapshot.ts --season 1 --final`, then commit and deploy. `/s1/records` reads the file from then on.
- [ ] Wipe. Confirm in the admin worlds panel that the new world is current, and link it to Season 2 in `aurora.seasons`.

### Phase D -- launch (December 19, noon Eastern)
- [x] Set `SEASON_COLLECTION_ID` to the Season 2 collection, then deploy. Done early on the owner's ask, 2026-12-15: collection `3856796535` ("Dystopian Outcasts B42 Season 2", 95 items), source `f379cc9`, deploy `24c430f` (chunk `index-DHo851hm.js`), checked live.
- [ ] Server welcome text: today it says "Season 0" while the site says "Season 1". Set Season 2's text through Overseer (`sb`), never by hand.
- [ ] Live map: new map, new pictures. Rebuild the tile pyramid from the new map (the admin map-rebuild request exists, `request_map_rebuild`).
- [ ] Check that "How this world plays" filled from the new server, that the records count from noon, and that `/metrics` shows Season 2.

## 3a. State on 2026-12-15: the counting start is not safe yet

Owner, 2026-12-15: "Season 2 starts Saturday. We need to ensure that our data collection begins then."

What the live site and the server show today:
- The home page reads "World 3 since Dec 15". Main was wiped and restarted, and the database switched by itself (the world was under 24 hours old, migration 032).
- Admins have been on Main since (logins on December 8, 9 and 15). Decision D3, "nobody plays Season 2 before launch", no longer holds.
- Every records and metrics function counts from the current world's start (`aurora.worlds.started_at`; `052_aurora_metrics.sql` lines 364 and 515). The pages hide Season 2 behind the launch clock until noon on the 19th, then show the current world.
- So if nothing is done, Season 2's records and metrics open on Saturday already holding the play from December 15 to 19.

What makes the count start on Saturday (one of these, at launch):
1. **Main is wiped on Saturday before noon.** The exporter reports a new world id, the world is under 24 hours old, and the database switches by itself. Play between the wipe and noon still counts.
2. **Main is not wiped again.** An admin presses **Start a new world** on the site's admin page (Worlds panel) at noon. The count starts at that moment, the old world stays as admin history, and it can be undone for 24 hours. The server's next report does not switch it back: its world id belongs to an ended world, which `register_world` leaves alone (rule 1 comes before the adopt rule). Characters made before noon keep their kills and hours in the save, so they should be deleted first or they bring those totals in.
3. Not built: the fallback in section 2 (a `seasons` table with `opens_at`), which would start the count at noon by itself in both cases.

After either step, check: the home page says "World 4 since Dec 19", `/records` shows every award "Up for grabs" until the first events, `/metrics` starts from zero.

Season 1's final copy: `season-snapshot.ts --final` refuses once the server is on another world, and it is. An uncommitted `season-1.json` and `season-1-races.json` marked final (captured 2026-12-01 14:17 UTC, written 2026-12-04) sit in the working copy from another session; the live site still serves the 13:22 UTC copy and says "The final copy is taken when Season 1 closes".

## 3b. New records from the Ledger (owner, 2026-12-15)

Owner asks, 2026-12-15: the "most" awards first and the one-time firsts last (live, `8f66b84`); new records from
what Outcast Ledger counts, but not kills by weapon, deaths by cause or bites survived; injuries healed count only
wounds that began after spawn; towns visited is a list players join, not an award.

Built and live on the site (source `145f649`, `116049e`, `8c59ae3`, `b31fa58`; deploy `f344a9c`, chunk `index-BQwTmJ5X.js`):
- Six cards: Most distance driven, fish caught, animals hunted, foraging finds, time played, injuries healed.
- "Visited every town": the 13 towns of the Ledger's `LG_Towns.lua`, earliest finisher first. **2026-12-19: 23 towns** for the Season 2 world (OutcastLedger 0.4.02 `T.NAMED`: the 13 moved +19,200, plus Taylorsville, Haven Fall, Dawn Town, Raccoon City and Prince Edward Island's Charlottetown, Summerside, Kensington, Alberton, Montague, Souris); owner runs migration 057 after 055, then redeploy `aurora-ingest` (its LEDGER_TOWNS grew).
- Before launch every card reads "Up for grabs". After launch they read "No one yet" until the steps below are done.

Still to switch on, in order:
- [ ] Owner: run `supabase/migrations/055_aurora_ledger_records.sql` as postgres in the SQL editor (safe to run twice).
- [ ] Deploy the `aurora-ingest` edge function (it skips the Ledger with a note until 055 exists). Its new code was
  never type-checked with Deno; watch its first run's log.
- [ ] Owner: upload Outcast Ledger 0.4.01 (staged 2026-12-15 from `1e076a8791` in the mods repo) and restart Main.
  Until then the injuries-healed card stays empty; the other five and the list need only the first two steps.
- [ ] In the real project, run the three blocks of `supabase/tests/aurora_season_records.sql` the local container
  could not (the anon permission block, sections 7 and 8).
- After any `undo_new_world`: `select aurora.ledger_rebuild('outcasts-main');`

Limits: nothing before the launch instant counts (ingest and SQL both cut it); play between a wipe and the new
world being registered is not counted; the page was checked at 1366 px only (headless Edge cannot go under 500 px).

## 4. Decisions for the owner

- **D1. `v1`.** Recommended: no `v1` in page addresses; add-only changes for our own data functions; `/api/v1/` only if we open a public API. (Section 1.) Not objected to.
- **D2. [DECIDED] Admins only** at `/s1/metrics`. The saved copy is in a JS chunk any visitor could fetch by hand; the page is hidden, the numbers are not secret.
- **D3. [DECIDED] Nobody plays Season 2 before launch.**
- **D4. Copy.** The announcement says: "An exciting and dynamic new season, on a brand new map." Should it name the map?

## 5. "What happened to Muldraugh?"

Nothing on the map itself. Every one of the 346 tiles at zoom 12 and 13 is served (HTTP 200), and Muldraugh is in them. In the screenshot, Muldraugh is the long town at the top right, beside the airfield. The black box is a tile-sized hole west of it, between Rosewood and the prison. The page hid any tile whose first request failed and never asked for it again (a dropped request, or a deploy in flight). Fixed in Phase A: two retries before a tile is hidden.
