# Supabase Database Setup

This folder contains SQL migrations for the Dystopian Outcasts Wiki backend.

## Prerequisites

- Supabase account (https://supabase.com)
- Project created (already done: `dystopianwiki`)
- Credentials saved in `.env` file in project root

## Running Migrations

You have two options for running these migrations:

### Option 1: Using Supabase SQL Editor (Recommended for first-time setup)

1. Open Supabase dashboard: https://supabase.com/dashboard
2. Navigate to your project: `dystopianwiki`
3. Click **SQL Editor** in the left sidebar
4. Click **New query**
5. Copy and paste each migration file in ascending numeric order, starting at the
   lowest one not yet applied (see the table below for the full list)
6. Click **Run** for each migration

### Option 2: Using Supabase CLI

```bash
# Install Supabase CLI
npm install -g supabase

# Login to Supabase
supabase login

# Link to your project
supabase link --project-ref gwubcipchkwthsorhcky

# Run all migrations
supabase db push
```

## Migration Files

| File | Description |
|------|-------------|
| `001_create_tables.sql` | Core tables: articles, categories, user_profiles, bookmarks, reading_progress, request_log |
| `002_create_indexes.sql` | Performance indexes for common queries |
| `003_row_level_security.sql` | RLS policies for security |
| `004_functions.sql` | Helper functions (rate limiting, search, related articles) |
| `005_initial_data.sql` | Seed categories and example article |
| `006_add_username.sql` | Username column and uniqueness on user_profiles |
| `007_popular_queries.sql` | Search-term logging and the popular-queries view |
| `008_aurora_schema.sql` | OutcastAurora: `aurora` schema, tables, indexes, RLS helper functions, `user_profiles.is_aurora_admin` |
| `009_aurora_rls.sql` | OutcastAurora: RLS on every aurora table plus the only client-facing grants |
| `010_aurora_functions.sql` | OutcastAurora: `players_public`, `player_positions_visible`, `consume_link_code()`, `prune_history()` |
| `011_aurora_realtime.sql` | OutcastAurora: publish three aurora tables to `supabase_realtime` |
| `012_aurora_cron.sql` | OutcastAurora: pg_cron + pg_net and the ingest job enable/disable helpers (job left unscheduled) |
| `013_request_log_rls.sql` | Enable RLS on `public.request_log` and revoke its anon/authenticated grants |
| `014_aurora_tick_ms.sql` | OutcastAurora: rename `health_samples.avg_update_period_ms` to `tick_ms`, add `tick_min_ms`/`tick_max_ms` |
| `015_aurora_cron_bearer.sql` | OutcastAurora: `aurora.ingest_bearer()` raises on a missing or empty Vault secret so the ingest cron fails loudly instead of posting an empty bearer |
| `016_aurora_ingest_lock.sql` | OutcastAurora: `aurora.ingest_lock` row lease so only one ingest run holds the log at a time, and a cron timeout long enough for the whole run |
| `017_versioned_slugs.sql` | Articles unique per `(game, version, slug)` instead of `slug`; `categories.version` added and the primary key moved to `(game, version, section, id)`; category counts per version |
| `018_aurora_positions_online.sql` | OutcastAurora: `positions_delayed()`/`player_positions_visible` stop returning offline characters and stop hard-coding `is_delayed`/`is_rounded` to `TRUE` (T16 P0-2, P2-1) |
| `019_aurora_admin_flag.sql` | OutcastAurora: `aurora.is_aurora_admin()` reads `auth.users.raw_app_meta_data` instead of the client-writable `public.user_profiles.is_aurora_admin`, which is dropped (T16 P0-1) |
| `022_aurora_visibility.sql` | OutcastAurora: `health_samples`/`servers`/`item_catalog` go admin-only; `aurora.vehicles_public()`/`vehicles_visible` add a public vehicle surface (type and position, never the driver) - see `docs/planning/OutcastAurora/VISIBILITY.md` |
| `023_aurora_undrawn_columns.sql` | OutcastAurora: narrows the public column grant on `safehouses` (drops `players`/`last_visited`/`created_at`) and `map_objects` (drops `meta`); adds `aurora.safehouses_admin()`/`aurora.map_objects_admin()` so admins still reach the full row - see `docs/planning/OutcastAurora/VISIBILITY.md` |
| `024_site_roles.sql` | Website roles: `site_is_admin()` / `site_is_superadmin()` (admin = the existing `aurora_admin` flag, superadmin = a new `superadmin` flag, both in `auth.users.raw_app_meta_data`), the superadmin's member list and make/remove admin, and `site_grant_superadmin()` (postgres only) for the owner's account. Tests: `tests/site_roles.sql` |
| `025_mascot_vote.sql` | Mascot vote: `mascot_entries`, `mascot_elections` (election 1 in `draft` with a fixed random `draw_order`) and `mascot_ballots` (no client access). Members with Discord cast through `mascot_cast_ballot()`, which copies the Discord id and username from the account; `mascot_public_ballots()` returns anonymized rankings only after an admin publishes; admins review, exclude, open, close and publish through `mascot_admin_*`. Needs 024. Tests: `tests/mascot_vote.sql` |
| `026_oauth_signup_profile.sql` | Discord and Google sign-ups can create an account: `user_profiles.username` becomes optional and `handle_new_user()` stores a username only when one was supplied, is valid and is free. Before it, 006's `NOT NULL` username refused every OAuth sign-up with "Database error saving new user". Tests: `tests/new_user_profile.sql` |
| `027_aurora_home_summary.sql` | Home page server summary: `aurora.server_config` (the game server's own settings, written by aurora-ingest, admin only) and the public `aurora.home_summary(server)`, which returns totals only (online now, 7-day players and peak, hourly peaks, up since, today's kill counters, the five longest-living survivors, safehouse and vehicle counts) plus a fixed list of server and sandbox settings. Also takes `access_level` and `first_seen` off the public player columns, as VISIBILITY.md always said. Tests: `tests/aurora_home_summary.sql` |
| `028_aurora_vehicle_claims.sql` | Claimed cars and stale-car cleanup: `aurora.vehicles` gains `sql_id` (the engine's persistent car id, unique per server, so a car keeps ONE row across restarts) and `claimed_by`; `aurora.upsert_vehicles()` is the ingest's writer (parks or replaces a row whose net id another car took); `aurora.vehicle_claims` is the DystopianVehicleClaim ledger (public owner, label and position, admin-only times); `vehicles_public()` / `vehicles_visible` return loaded cars seen in the last 24 hours plus every claimed car, one row per car, with `claimed_by`, `sql_id` and `from_ledger`, never the driver; `aurora.prune_vehicles()` drops unclaimed rows unseen for 14 days; `aurora.release_missing_claims()` deletes a claim after 3 consecutive complete ledger reads missed it (`vehicle_claims.miss_count`); `aurora.vehicles_admin(server)` is the admin read path (the same cars plus `driver_username`, `claimed_at`, `last_seen`); a ledger-sourced row's `t` never leads the log (ledger-only: the epoch; ledger-won: the vehicles row's own t) and is never the ledger's times; `home_summary()` counts the same cars. ORDER: apply 028 BEFORE deploying the new aurora-ingest, because that ingest calls `rpc/upsert_vehicles`, which 404s without 028 and stalls all tailing. Then ship exporter 0.3.0 promptly: without its keep-alive, unclaimed parked cars drop off the map 24 hours after 028. Tests: `tests/aurora_vehicle_claims.sql` |
| `029_aurora_npcs.sql` | A-Life NPCs on the live map: `aurora.npc_groups` (one row per NPC group: faction, stance, size, centroid, active, encounter, `sensitive`) and `aurora.npc_outposts` (one row per outpost: faction, stance, hostile, area, state, `hidden`). RLS on, no client grant on either table. Public through `npc_groups_visible` (not sensitive, seen in the last 3 minutes; no `faction_id`, `encounter` or `sensitive`) and `npc_outposts_visible` (not hidden, not expired, seen in the last 30 minutes), both over SECURITY DEFINER functions as in 022 and 028. `aurora.npc_groups_admin(server)` / `aurora.npc_outposts_admin(server)` give admins everything (sensitive groups, hidden outposts) and zero rows to anyone else. `aurora.prune_npcs()` (service_role) drops groups unseen for 10 minutes and outposts unseen for 2 hours. `sensitive` defaults to TRUE and `hidden` to TRUE, and the ingest stores a record that does not say otherwise that way. ORDER: apply 029 BEFORE deploying the new aurora-ingest. The new ingest does NOT stall without it: its NPC writes (`npc_groups`, `npc_outposts`, their deletes) are optional, a "table does not exist" answer is skipped and counted (`skippedOptional` in the tail totals, one `optional-missing` log line per table) and the cursor still advances, and a missing `prune_npcs` is a note, not an error; but nothing is stored until 029 is applied, and the records read in the meantime are not replayed (the next heartbeat re-sends every live group within 60 seconds and every outpost within 10 minutes). Freshness is judged on `seen_at`, the live ingest's own clock written in the upsert, not on the game server's `t` (clock skew cannot hide or resurrect rows); the backfill skips the NPC tables. 029 is safe to apply over an earlier copy (it adds `seen_at`). An exporter 0.4.0 that ships before the new ingest costs nothing: the live parser skips the unknown `npc*` kinds and counts them. Tests: `tests/aurora_npcs.sql` |
| `030_aurora_world_stats.sql` | Home page world stats and death markers. `aurora.deaths` (one row per death: who, where, when, `src`, hours survived; unique on `(server_id, username, t)` so a replay never doubles one; RLS on, no client grant). Public through `aurora.deaths_visible` (`server_id, username, x, y, z, t, hours_survived`): ONE ROW PER PLAYER, their latest death, no age limit, no `src`, over a SECURITY DEFINER function as in 022, 028 and 029. `aurora.deaths_admin(server)` (authenticated only) gives admins every death with `src`, and zero rows to anyone else. `aurora.home_summary_tz(p_server, p_tz)` is the home summary with "today" counted from midnight in `p_tz` (checked by shape, then by PostgreSQL accepting it as a zone, in `aurora.safe_tz`, without scanning `pg_timezone_names`; an unknown, empty or NULL zone falls back to `America/New_York` and never raises; the zone used comes back as `day_tz`); `aurora.home_summary(p_server)` keeps its signature, SECURITY DEFINER and empty search_path and calls it for `America/New_York`. It is a differently named function rather than an overload so PostgREST can never find the call ambiguous. New keys: `zombies_killed_today` (number or null: the sum of positive deltas of the exporter's cumulative `zombies-killed` across health samples since local midnight; a drop is a restart and adds the new value; null when no sample since midnight carries it), `players_killed_today` (number, 0 when none: deaths since local midnight), `world_age_hours` (number or null, newest sample), `game_version` (text or null, `servers.game_version`), `day_tz` (text). The engine counters the old keys read (`zombies-killed-today`, `players-killed-by-zombie-today`) are not reachable from Lua and were always null. `health_samples` is never pruned, so everything since midnight is there (about 8,640 rows a day). ORDER: apply 030 BEFORE deploying the new aurora-ingest. The new ingest does NOT stall without it: the `deaths` upsert is optional like the NPC writes, a "table does not exist" answer is skipped and counted (`skippedOptional`) and the cursor advances, but deaths read in the meantime are not stored; the backfill replays deaths idempotently (same unique key), so run it after 030 to recover them. The boot record's `gv` now sets `servers.game_version` (needs no migration). An exporter 0.5.0 that ships before the new ingest costs nothing: the live parser skips the unknown `death` kind and counts it, and the new `st.game` keys land in `health_samples.raw` unread. Tests: `tests/aurora_world_stats.sql` (also run `aurora_home_summary.sql`, `aurora_vehicle_claims.sql`, `aurora_npcs.sql`) |
| `031_aurora_vehicle_names.sql` | Vehicle display names for the map. `aurora.vehicle_names` (`script_name` primary key, the full name `Base.CarTaxi`; `display_name`; `updated_at`; global, not per server). RLS on; anon and authenticated get a column grant on `script_name` and `display_name` only. Public through `aurora.vehicle_names_visible` (`script_name, display_name`). Seeded with the 231 vanilla Build 42 English names (generated by `scripts/aurora-vehicle-names-seed.ts` from the game's `IG_UI.json` and vehicle scripts; `updated_at` is the epoch; `ON CONFLICT DO NOTHING`, so a re-run never overwrites an exporter name). Exporter 0.5.1 sends `vname` records and aurora-ingest upserts them on `script_name` (optional write: a missing table is skipped), overwriting the seed and adding modded cars. `home_summary` is untouched. Tests: `tests/aurora_vehicle_names.sql` |
| `032_aurora_worlds.sql` | Worlds (wipes). `aurora.worlds` (one row per save per server: `w1`, `w2`, ...; status current / ended / pending / void; at most one current), `servers.current_world_id`, and a `world_id` column on all 13 per-server tables (NULL = untagged, counts as current). Every public view and direct-read table now returns current-world rows only (`aurora.is_current_world()` in the row policies of safehouses, zones, zombie_grid, map_objects, vehicle_claims, players and player_positions; positions_delayed, vehicles_rows, the npc and deaths functions, the admin readers, `home_summary_tz`); no view's column list changes. `home_summary_tz` gains `world_seq`, `world_started_at`, `world_pending`; `peak_7d` and `hourly_7d` stay unfiltered (server activity). `deaths_admin(server, world DEFAULT NULL)` replaces the one-argument form and reads any world's deaths. Old-world data is kept: deaths, health samples, and `aurora.player_history` (each player's record archived per world, admin only through `player_history_admin`). `aurora.register_world()` (service_role) is what the importer calls with the exporter's world record: a known id changes nothing; a current world with no exporter id ADOPTS the reported id (the bootstrap `w1`, or an admin's new world); a new id switches when the reported world age is under 24 hours, otherwise it is held PENDING for an admin. A switch (`aurora.world_switch`) stamps untagged rows with the ending world, archives and clears the players' per-world fields, and never deletes. Admins: `worlds_admin`, `start_new_world`, `confirm_pending_world`, `dismiss_pending_world`, `undo_new_world` (only while the current world is under 24 hours old: rows re-tagged back, player fields restored), `world_leftovers`. `aurora.prune_old_worlds()` (service_role) deletes live state of worlds that ended over 30 days ago, never deaths, health samples, players or history. `upsert_vehicles` now tags the rows it writes, and a released claim unclaims only a car of its own world. Migration-time bootstrap: every existing server gets `w1` (`detected_by` migration) and its rows are stamped; idempotent. ORDER: apply 032 BEFORE deploying T48's importer. The importer does not stall without it, but no world is tracked until 032 is applied. Importer (T48): once per run it reads `servers.current_world_id` (a missing column means 032 is not applied: no world key, no world RPC, exactly as before); a batch with the exporter's `world` record upserts the bare server row, calls `register_world` before any data row and tags every row of the tagged tables with the answer (`upsert_vehicles` keeps its two arguments and stamps the current world itself); a failed registration holds the cursor; `prune_old_worlds(30, 5000)` runs once per run. The backfill never registers a world: a file whose world is unknown is skipped. Tests: `tests/aurora_worlds.sql` (also run the 027-031 suites) |
| `033_aurora_server_maps.sql` | `aurora.server_maps(p_server)` (public, the server's Map= list in order) and `aurora.pending_world_exists(p_server)` (admins); safe before or after 032; the map falls back to drawing everything when the function is missing. Section 3 (T51): `aurora.map_rebuild_requests` and the Rebuild map functions (admin `request_map_rebuild`, `cancel_map_rebuild`, `map_rebuild_requests_admin`; service role `claim_map_rebuild`, `heartbeat_map_rebuild`, `finish_map_rebuild`, `expire_map_rebuilds`). |
| `034_aurora_season_records.sql` | Season records (the home page's awards, T55). Three tables, RLS on, no client grant: `aurora.kill_events` (one row per attributed zombie kill from exporter 0.7.0's `kill` record, unique on `(server_id, username, t, x, y)`; capped at the source, so it gives the first kill's time and place, never totals), `aurora.lives` (one row per character life: `life_no`, `started_at`, `ended_at`, `kills` and `hours` as running maxima, `first_kill_at`) and `aurora.factions` (the newest full faction list). `aurora.observe_lives(server, world, rows)` (service_role) applies `pos` samples `{username, t, hs, zk}`: a zk drop, an hours drop of more than 0.5, a new world or a stored death between samples starts a new life; an older sample never opens one, so a replay is idempotent. An AFTER INSERT trigger on `aurora.deaths` ends the player's life at the death. `aurora.replace_factions(server, world, rows, seen_at)` (service_role) upserts the list and deletes rows seen before it (an empty list deletes all). Public: `aurora.season_records(p_server)` (anon, current world only, every key always present, null when nobody holds it: `world_seq`, `world_started_at`, `first_death`, `first_kill` (from kill events, else the earliest `first_kill_at` with null x, y), `most_kills_season`, `most_kills_one_life`, `longest_life`, `biggest_faction` with a member COUNT, owner counted once, never the member names); about 5.5 ms warm on 10k lives and 100k kill events. Admins: `kill_events_admin(server, limit 500)`, `lives_admin`, `factions_admin` (zero rows to anyone else). New rows with no world get the server's current world (trigger), and rows of a world `undo_new_world` voids move to the reopened world (trigger on `aurora.worlds`); 032's list of 13 tagged tables is unchanged. ORDER: apply AFTER 032. The importer does not stall without it: the `kill_events` upsert and both RPCs are optional (skipped and counted in `skippedOptional`, the cursor advances), but nothing is recorded until 034 is applied. The backfill replays kill events and lives (in file order), never factions. Tests: `tests/aurora_season_records.sql` (also run `aurora_worlds.sql` and `aurora_world_stats.sql`) |
| `035_aurora_kill_leaderboard.sql` | Kill leaderboard (T57). One public function, `aurora.kill_leaderboard(p_server, p_limit DEFAULT 10)` (anon, authenticated, service_role; STABLE SECURITY DEFINER): the current world's players ranked by the sum of their lives' `kills` (034's `aurora.lives`, a running maximum of the exporter's `zk` per life). Returns `{world_seq, players, total_kills, rows: [{rank, name, kills, best_life, lives, alive, online}]}`, every key always present; `rank` is `RANK()` so equal totals share it; rows ordered by kills DESC then name; `players` and `total_kills` cover the whole world, not only the returned rows; `p_limit` outside 1..100 (or NULL) means 10; players with no kills are absent; `alive` = an open life and `players.is_dead` not true. Display name else username only, no members, no coordinates. No new table or index (the 034 `(server_id, world_id, kills DESC)` index carries it): about 4 ms warm on 10k lives over 300 players, 22 ms over 5000 players. ORDER: apply AFTER 034; the site shows a quiet fallback until it is applied. Tests: `tests/aurora_kill_leaderboard.sql` (also run `aurora_season_records.sql`) |
| `036_aurora_leaderboard.sql` | Leaderboard (T65). `aurora.leaderboard_entries` (the DystopianQoL in-game table from exporter 0.7.2's `lb` record, one row per `(server_id, world_id, username)`: `banked_kills`, `banked_deaths`, `live_kills`, `live_hours`, `seen_at`; RLS on, no client grant). `aurora.replace_leaderboard(server, world, rows, seen_at)` (service_role) replaces the world's table (rows not in the list are deleted; an empty list empties it; no current world writes nothing). Public: `aurora.leaderboard(p_server, p_limit DEFAULT 10)` (anon, authenticated, service_role; STABLE SECURITY DEFINER) returns `{source, world_seq, seen_at, kills, deaths, survival}`, every key always present: `source` "mod" when the current world has rows in the table (kills on banked + live with the live split, deaths banked, survival live hours of alive players), else "aurora" (kills as 035, deaths = lives that ended in a recorded death, survival = `players.hours_survived` of alive players); rows carry `username` and `display_name` (null when blank), `RANK()` ties, ordered by the number DESC then username, `p_limit` outside 1..100 (or NULL) means 10. Admins: `leaderboard_admin(server)` (raw rows, current world). New rows with no world get the current world (034's stamp trigger); an `undo_new_world` moves the voided world's table onto the reopened world. 035's `kill_leaderboard` is unchanged. ORDER: apply AFTER 034 and 035, then `NOTIFY pgrst, 'reload schema';`. The importer does not stall without it (the RPC is optional). Tests: `tests/aurora_leaderboard.sql` (also run `aurora_kill_leaderboard.sql` and `aurora_season_records.sql`) |
| `037_aurora_leaderboard_parity.sql` | Leaderboard parity (T69). Replaces only `aurora.leaderboard(p_server, p_limit DEFAULT 10)`, and in it only the `source` "mod" branch, so the site's lists are the DystopianQoL window's lists row for row (`client/DQOL_Leaderboard_Window.lua` 182-207): every entry of the current world in kills, deaths and survival, zeros included; survival lists the dead too (their `hours` are the table's, 0 after a death; `alive` still says false); `rank` = `ROW_NUMBER` (1..n), ties ordered by username. The "aurora" branch is 036's, byte for byte (zeros left out, survival alive only, `RANK()` ties). JSON shape, `seen_at`, grants and `p_limit` (default 10, 1..100) unchanged; the site asks for 50 (the window's `MAX_ROWS`). ORDER: apply AFTER 036 (re-running 036 puts 036's function back; run 037 again), then `NOTIFY pgrst, 'reload schema';`. Tests: `tests/aurora_leaderboard.sql` (mod-source assertions follow 037) |
| `038_aurora_vehicle_watches.sql` | "Watch for a car" (T71). `aurora.vehicle_watches` (an account's own watch list: `user_id` (DEFAULT `auth.uid()`, cascades with the auth user), `server_id`, `script_name` (the full name `Base.CarTaxi`, no foreign key to `vehicle_names`), `created_at`; primary key `(user_id, server_id, script_name)`; not world-tagged, so a watch survives a wipe). RLS on; `authenticated` only: SELECT, INSERT on `(server_id, script_name)` (a client cannot name `user_id`), DELETE, no UPDATE; select/insert (WITH CHECK)/delete policies `user_id = auth.uid()`; anon nothing; an admin has no extra right. At most 100 rows per `(user_id, server_id)`: a BEFORE INSERT trigger raises SQLSTATE 23514 `vehicle_watches_limit` (a re-add of a watched script never raises; a multi-row insert that would cross 100 inserts none). PostgREST: `GET vehicle_watches?select=script_name&server_id=eq.<server>`, `POST vehicle_watches?on_conflict=user_id,server_id,script_name` with `Prefer: resolution=ignore-duplicates`, `DELETE vehicle_watches?server_id=eq.<server>&script_name=in.(...)`. `aurora.vehicle_scripts` (every vehicle script the game server has loaded, from exporter 0.7.3's `vscr` record: `server_id`, `script_name`, `seen_at` = the pass's `t`; primary key `(server_id, script_name)`; written by the ingest only, merge on conflict). Public through `aurora.vehicle_scripts_visible` (`server_id, script_name`; security_invoker; the newest pass only: `seen_at` within 10 minutes of the server's max). `aurora.servers` is referenced by its key `id`. ORDER: apply, then `NOTIFY pgrst, 'reload schema';`, then redeploy aurora-ingest, all BEFORE exporter 0.7.3 (the importer's write is optional; a list sent before the table exists is skipped). Tests: `tests/aurora_vehicle_watches.sql` (also run `aurora_vehicle_names.sql`, `aurora_policies.sql`) |
| `039_aurora_presence.sql` | Presence expires by itself (T74). A player is online only if `players.online` is set AND a position arrived within `aurora.presence_window()` (IMMUTABLE, `INTERVAL '3 minutes'`: the exporter's 60 s keep-alive + one missed one-minute ingest + margin; anon, authenticated, service_role; the only place the number lives). `aurora.expire_presence()` (SECURITY DEFINER, empty search_path, service_role only) sets `online = false` on every server and world (world NULL included) where `last_seen` is NULL or older than the window, and returns the number of rows changed. Scheduled as its own pg_cron job `aurora-presence` (`* * * * *`, independent of `aurora-ingest`, so the flag falls when the game server, SFTP or the Edge Function is down) through `aurora.enable_presence_cron()` / `disable_presence_cron()` (owner only); re-running leaves one job; on a database without pg_cron the migration applies and only skips the schedule (NOTICE). Read-time guard: `aurora.players_public.online` (same columns, order and grants) and `home_summary_tz`'s `online_now` (032's body otherwise byte for byte) apply the same rule. `positions_delayed()`, the leaderboards and `longest_survivors.online` keep the stored flag (swept within a minute). Rests on the game host's clock (`last_seen` is the `pos` record's time). ORDER: apply after 032, then `NOTIFY pgrst, 'reload schema';`. Confirm: `select jobname, schedule from cron.job where jobname = 'aurora-presence';` returns one row. Tests: `tests/aurora_presence.sql` (also run `aurora_home_summary.sql`, `aurora_worlds.sql`, `aurora_policies.sql`) |
| `040_aurora_world_pass.sql` | Safehouses and zones follow the game (T79). `aurora.safehouses.seen_at` and `aurora.zones.seen_at` (TIMESTAMPTZ NULL: the `t` of the exporter pass that last listed the row; NULL = written before exporter 0.7.4). `aurora.world_passes` (one row per server: the newest complete pass, `seen_at`, and the current-world safehouse and zone counts left after it; RLS on, service_role only). `aurora.apply_world_pass(p_server, p_seen_at)` (SECURITY DEFINER, empty search_path, service_role only) returns `{safehouses_removed, zones_removed}`: an older pass than the stored one is ignored (an out-of-order replay deletes nothing); otherwise the server's current-world safehouses and zones with `seen_at` NULL or older than `p_seen_at` are deleted and the pass stored; ended worlds are left to `prune_old_worlds`. The importer calls it after the batch's upserts when the batch holds an ok `wpass` marker. Read-time guard `aurora.seen_in_recent_pass(table, server, seen_at)` (the only place the 25 minutes lives; anon, authenticated, service_role): a row shows only within 25 minutes of the server's newest `seen_at` in that table, or when the server has none yet. Applied in the public select policies on safehouses and zones (032's world rule kept; names, roles and grants unchanged; anon still cannot select `safehouses.seen_at`), `safehouses_admin()`, `visible_live_usernames()` and `home_summary_tz`'s safehouse count (039's body otherwise byte for byte). ORDER: apply after 039, then `NOTIFY pgrst, 'reload schema';`, then redeploy aurora-ingest; until exporter 0.7.4 runs nothing is deleted or hidden. Tests: `tests/aurora_world_pass.sql` (also run `aurora_worlds.sql`, `aurora_home_summary.sql`, `aurora_presence.sql`, `aurora_policies.sql`) |
| `042_aurora_skill_records.sql` | Skill level records, and every per-character record both all-time and alive (T80; owner standard 2026-10-19). `aurora.lives` gains `skills` (the best total skill level this life reached, a running maximum), `skills_now` and `skills_at` (the newest sample, because Strength and Fitness can fall). `observe_lives` is redefined with 034's body plus `sk` (exporter 0.7.5 `pos.sk`: the sum of every skill the server knows, modded included); sk never opens a new life. `season_records` (034's body) gains `most_skills_one_life` {name, skills, life_no, alive}, `most_skills_alive` {name, skills, life_no}, `most_kills_alive` {name, kills, life_no} and `longest_life_alive` {name, hours, started_at}; alive = an open life of a player not marked dead; every key always present. ORDER: apply after 034 (035-041 do not touch these functions), then `NOTIFY pgrst, 'reload schema';`, then redeploy aurora-ingest. Skills count from the day exporter 0.7.5 runs. Tests: `tests/aurora_skill_records.sql` (also run `aurora_season_records.sql`, `aurora_kill_leaderboard.sql`, `aurora_leaderboard.sql`) |
| `043_aurora_zombie_bins.sql` | Zombie heat in 32x32-square bins (T81, owner 2026-10-20). `aurora.zombie_grid` gains `size` (bin side in squares, 1..256, default 256 so existing rows and pre-0.7.6 exporters stay whole cells); the primary key becomes `(server_id, size, cell_x, cell_y)`. Visibility unchanged (table grant, 032 policy). Apply before the aurora-ingest redeploy that sends `size` and before the site that selects it; then `NOTIFY pgrst, 'reload schema';`. Safe to run twice. Tests: `tests/aurora_zombie_bins.sql`. |
| `044_aurora_housekeeping.sql` | Usage (2026-11-01: the database was 643 MB on the 500 MB plan). `aurora.housekeeping(p_health_days 8, p_slim_days 3, p_history_days 7, p_cron_days 2)` (SECURITY DEFINER, empty search_path, service_role only; refuses windows shorter than the readers need) deletes `health_samples` older than 8 days and slims those older than 3 days to `raw.game.zombies-killed` (each server's newest sample kept whole), deletes `player_position_history` older than 7 days (each player's newest row kept) and `cron.job_run_details` older than 2 days; returns the counts. pg_cron job `aurora-housekeeping` runs it daily at 09:23 UTC; the migration also runs it once. `player_positions`, `vehicles` and `health_samples` leave the `supabase_realtime` publication (nothing subscribes since T19). ORDER: any time after 040. Then run each of `VACUUM FULL aurora.health_samples;`, `VACUUM FULL aurora.player_position_history;`, `VACUUM FULL cron.job_run_details;`, `VACUUM FULL net._http_response;` on its own (deleting does not shrink the counted size). Safe to run twice. Tests: `tests/aurora_housekeeping.sql` (`aurora_policies.sql` now expects no published aurora table after 044) |
| `045_mascot_runoff.sql` | Mascot runoff (owner 2026-11-03: the first vote tied 5 to 5; a runoff, open to everyone with a Discord account, decides instead of the draw). `mascot_elections` gains `entries` (NULL = every entry) and `runoff_of`; both, and the draw order, never change. `mascot_cast_ballot` refuses entries outside the open election. `mascot_public_ballots_of(id)` (anon) returns any PUBLISHED election's anonymized ballots, so the first vote stays checkable under the runoff. `mascot_admin_start_runoff(entries)` (admins) creates the next election in draft from a published newest one, with a fresh random draw order. After 024 and 025; apply BEFORE the site that reads `entries`/`runoff_of`; then `NOTIFY pgrst, 'reload schema';`. Safe to run twice. Tests: `tests/mascot_runoff.sql` (and `tests/mascot_vote.sql` still passes). |
| `046_aurora_home_summary_index.sql` | Home page summary back under the visitor time limit (2026-11-03: `home_summary_tz` took 6.0 s live, 5.6 s of it the 7-day busiest-hours CTE reading 14,772 heap pages of JSON-heavy rows for one column). Adds `health_samples_server_t_players_idx` (server_id, t) INCLUDE (players) so that CTE is an index-only scan, and vacuums `health_samples` every 500 inserts so the newest pages stay all-visible. Scratch proof: 10,800 heap pages -> 288 index pages, 0 heap fetches. After 044; safe to run twice. Then, as a separate run: `VACUUM (ANALYZE) aurora.health_samples;` |
| `047_admin_tools_bucket.sql` | Admin tools download (ServerBuddy, the admins' server-management program). A private Storage bucket `admin-tools` (100 MB file limit) and one policy on `storage.objects`: SELECT for `authenticated` callers where `public.site_is_admin()` is true (024; read at call time, so a demotion takes effect on the next request). No write policy: uploads go through the service role, i.e. the dashboard's Storage page. The admin dashboard asks Storage for a 60-second signed link, which Storage gives only to a caller who may read the object. After applying: upload `serverbuddy/ServerBuddy-<version>.exe` (the name in `packages/web/src/data/serverBuddy.ts`). After 024; safe to run twice. Tests: `tests/admin_tools_bucket.sql` |
| `048_article_reports.sql` | "Report a problem" on every article (owner request 2026-11-15; spec `docs/planning/REPORT-FORM-SPEC.md`). `public.article_reports` (RLS on, no policy, no client grant; kind, message 10-2000, evidence up to 1000, the article's id, slug, title, URL and `last_updated` as the reader saw it, `reporter_id` from `auth.uid()`, `reporter_hash` = SHA-256 of the client address and a server salt kept in the one-row `article_report_config`, never the raw address, `status` new / confirmed / fixed / not_a_problem, `admin_note`, `reviewed_by`, `reviewed_at`). `submit_article_report(article_id, url, section, kind, message, evidence)` (anon and authenticated; SECURITY DEFINER, empty search_path) validates every field (padding trimmed; control, zero-width and bidi characters refused), reads the slug, title and version from `public.articles` by id (an unknown id, or a path that does not end in the slug, is `invalid`; slugs may have capitals) and returns `ok`, `rate_limited` (5 an hour per account, or per sender when signed out), `busy` (60 signed-out reports an hour in all) or `invalid`, never raising for an ordinary refusal. The sender is Cloudflare's `cf-connecting-ip`, else the RIGHTMOST `x-forwarded-for` entry, never the leftmost (the caller controls that). `note_updated_by` and `note_updated_at` record who last changed the admin note. Admin functions, gated on `public.site_is_admin()` (024): `article_reports_admin(p_status DEFAULT 'new', p_limit DEFAULT 200)` (zero rows to anyone else), `article_report_update(id, status, note)` and `article_report_delete(id)` (`ok`, `denied`, `invalid` or `not_found`), `article_reports_new_count()` (0 to anyone else). ORDER: apply after 024, then `NOTIFY pgrst, 'reload schema';`. Until it is applied the site's dialog says "Reports are not switched on yet." Tests: `tests/article_reports.sql` |
| `049_article_reports_url_pattern.sql` | Fixes 048: its URL pattern used the regex repeat count `{0,299}`, over PostgreSQL's limit of 255, so every report failed with "invalid repetition count(s)". Replaces the table check and `submit_article_report` with an open repeat plus a 300-character length check (grants and comment kept). 048 is corrected too. ORDER: apply after 048, then `NOTIFY pgrst, 'reload schema';`. Tests: `tests/article_reports.sql` |
| `051_battlemetrics_rank.sql` | BattleMetrics rank on the home page (owner 2026-11-18; replaces the embedded BattleMetrics banner). The database asks the BattleMetrics API itself: pg_cron job `battlemetrics-request` (hourly at :05) sends `GET /servers/{id}` and `GET /servers/{id}/rank-history` (last 7 days) through `net.http_get` with the token from Vault secret `battlemetrics_api_token` (read at run time in `aurora.battlemetrics_token()`; never in cron.job or the repo; no secret = a NOTICE and nothing sent), and `battlemetrics-collect` (every 5 minutes) stores the answers from `net._http_response` through `battlemetrics_store_server` / `battlemetrics_store_rank_history` and records any failure (HTTP status, timeout, bad JSON) in `battlemetrics_status.last_error`. Tables (RLS on, no client grant): `battlemetrics_links` (our server id -> BattleMetrics id; `outcasts-main` -> `41858330`), `battlemetrics_status`, `battlemetrics_rank_history` (30 days), `battlemetrics_requests`. Public: `aurora.battlemetrics_summary(p_server)` (anon) returns `{rank (null when older than 3 hours), players, max_players, status, fetched_at, rank_7d_ago, best_rank_7d, history: [{t, rank}] one per hour}`, every key always present. Setup: `bash /r/Dystopian_Wiki/scripts/set-battlemetrics-token.sh` (Git Bash; hidden prompt, saves or replaces the Vault secret, then fetches once; `--check` shows the login, the token state, the jobs and the last fetch), or by hand `SELECT vault.create_secret('<token>', 'battlemetrics_api_token', '...');`. Check: `SELECT * FROM aurora.battlemetrics_status;`. Applied 2026-11-18. Tests: `tests/battlemetrics_rank.sql` |
| `052_aurora_metrics.sql` | Outcast Metrics (owner 2026-11-18): an hourly rollup kept forever, because the raw rows are deleted after 7-8 days (044). Tables (RLS on, no client grant): `metrics_hourly` (server, UTC hour: avg/peak players, player minutes, distinct players, new players, deaths, kills, plus `minutes_source` positions/server_log and `players_source` health/positions/server_log), `metrics_player_hourly` (minutes per player and hour), `play_sessions` (join-to-leave sessions read from the server logs: username and times only, never a Steam id or IP). `aurora.metrics_rollup(from, to)` recomputes whole hours and upserts them (idempotent; never replaces a measured hour with an estimate; minutes come from position rows, or from `play_sessions` for an hour with none); pg_cron job `metrics-rollup` at :10 (last 3 hours), `enable_metrics_cron()` / `disable_metrics_cron()`; the migration backfills from the earliest raw row. Public: `aurora.metrics_summary(p_server, p_range)` (range `7`, `30` or `season`; keys range, since, season_start, tracking_since, players_since, hourly, daily, heatmap, top_time, totals) and `aurora.metrics_races(p_server)` (kill, longest-alive and time races from the season start). Applied 2026-11-18. Tests: `tests/metrics.sql` |
| `053_aurora_metrics_union_cache.sql` | Fixes to 052 from review (2026-11-18). Apply after 052 (re-running 052 alone would restore its older functions). A player's minutes in an hour are now the de-duplicated union, per username and minute, of position minutes and `play_sessions` minutes (so a few stray position rows no longer block the server-log minutes; a minute in both counts once); `minutes_source` / `players_source` may be `positions`, `server_log` or `both`; player counts still prefer health samples. `aurora.metrics_races` now returns a cached row from `aurora.metrics_races_cache` (RLS on, no client grant), refreshed by `aurora.metrics_races_refresh()` at the end of every `metrics_rollup`; it computes once, unstored, when there is no row; the feed gains `sessions_imported`. Applied 2026-11-18. Tests: `tests/metrics.sql` |
| `054_aurora_metrics_half_minute.sql` | Replaces `metrics_minutes` only (2026-11-18): a session covers a clock minute only when it covers at least 30 seconds of it (round to nearest instead of up), so season play time matches the server-log counter within 0.5%. Re-runs the rollup over the season. Apply after 053. Applied 2026-11-18. Tests: `tests/metrics.sql` |
| `058_aurora_usernames_only.sql` | Usernames only (owner, 2026-12-19). Redefines `aurora.ledger_records`, `aurora.season_records` (055's bodies) and `aurora.home_summary_tz` (040's body) with every public `name` (award holders, Visited every town finishers, `biggest_faction.owner_name`, `longest_survivors[].name`) set to the account username instead of `COALESCE(display_name, username)`. Nothing else changes; `players.display_name` stays stored. The leaderboard, achievements and metrics functions still send `display_name` as its own key, which the site ignores. ORDER: after 055 and 057, as postgres in the SQL editor; idempotent. Tests: `tests/aurora_usernames_only.sql`. Older suites that seed a display name and expect it back (`aurora_season_records.sql`, `aurora_skill_records.sql`, `aurora_home_summary.sql`) now see the username there |

032 (worlds) is safe before or after T30's cutover: a server row created later gets its first world from `register_world`; apply it before T48's importer ships, and remember an undo is possible only within 24 hours of a switch.

Apply 008 through 012 strictly in that order: 009 calls helper functions defined at
the bottom of 008, and 010 depends on the grants in 009. 022 may be applied at any
time, before or after the map is rebuilt to use it (VISIBILITY.md, "order that
cannot be changed"): it only swaps policies and adds a new function/view, so an
older map build simply reads zero rows or does not ask for `vehicles_visible` yet.
020 and 021 are reserved (T27, T28) but not yet written as of 022.

**023 must NOT be applied until the T34 map build is what `/map/` serves.**
Unlike 022, it REVOKEs column privileges rather than swapping a policy: a
client that still names a revoked column (`players`, `meta`) fails outright
with Postgres error `42501` on every request naming it, not just on that
column - PostgREST returns this as HTTP 403,
`{"code":"42501","message":"permission denied for table safehouses"}`. The
live build on 2026-09-29 selected `players` from `safehouses`; the T34 build
does not. Confirm the live JS bundle no longer asks for `players` before
running this file (see the migration's own header comment for how).

### 014 must not be applied on its own

Applying 014 renames a column that `packages/aurora` still selects by its old
name, and PostgREST answers an unknown column in a `select` list with HTTP 400 -
so the Health panel fails outright rather than degrading. Edit and commit the
readers first (`src/data/types.ts`, `src/data/queries.ts`, `src/panels/Health.tsx`
and the fixtures in `src/data/health.test.ts`), then apply, then verify the
dashboard. `packages/shared/aurora/ingest-core.ts` also names the old column, but
it belongs to the T08 revision, which drops that mapping with the RCON half.

Why the column was renamed: it was named after the engine counter
`avg-update-period`, which is neither an average nor a duration - it reports
about 5% of the cycle time. The real tick duration is the performance counter
named `fps`, in milliseconds, despite the name. The `COMMENT ON COLUMN` entries
in 014 carry the full provenance; read them before changing what feeds these
columns.

### 017 apply notes

017 lets Build 41 and Build 42 articles share a slug. It replaces the
`UNIQUE (slug)` constraint on `articles` with `UNIQUE (game, version, slug)`,
adds `categories.version` (existing rows become `build-41`), moves the
`categories` primary key to `(game, version, section, id)`, and rewrites
`update_category_article_count()` to count per version (it also fixes the
delete trigger, which never lowered a count).

- `scripts/sync-articles.ts` must be the updated version before 017 is applied:
  it upserts with `onConflict: 'game,version,slug'`, and the old script's
  `onConflict: 'slug'` fails once the slug-only constraint is gone. Both changes
  are committed together.
- Nothing else depends on the old constraints: no foreign key references
  `categories`, and `bookmarks` / `reading_progress` reference `articles.id`,
  which stays the primary key. The migration aborts rather than cascading if a
  foreign key to `categories` ever appears.
- Do not re-run `005_initial_data.sql` afterwards: its `ON CONFLICT (id)` no
  longer matches a unique constraint. `npx tsx scripts/build-nav.ts --db` writes
  `categories` from now on.
- The file is one transaction and idempotent; running it twice is a no-op.

### CLI migration history

Migrations 001-007 were applied through the dashboard SQL editor, so the project
has no `supabase_migrations.schema_migrations` table. `supabase db push` will
therefore try to re-run 001 and fail on "relation already exists". Before the
first push, mark the already-applied files:

```bash
supabase migration repair --status applied 001 002 003 004 005 006 007
```

## OutcastAurora (`aurora` schema)

### Exposing the schema to the REST API

PostgREST only serves schemas on its exposed list, and `aurora` is not on it by
default. Until it is added, the map application cannot query these tables even
though the grants and policies are correct.

Dashboard: **Settings -> API -> Exposed schemas**, add `aurora`, save.

### Cron secret

`012_aurora_cron.sql` deliberately schedules nothing, because the
`aurora-ingest` Edge Function does not exist until T08 deploys it. The job reads
its bearer token from Supabase Vault at run time, so no key is ever stored in
`cron.job.command` or in this repository. One-time setup, in the SQL editor:

```sql
SELECT vault.create_secret(
  '<secret key, sb_secret_...>',
  'aurora_service_role_key',
  'Bearer token for the aurora-ingest cron job'
);
```

This must be the **secret key** (`sb_secret_...`) from Settings -> API Keys,
not the legacy `service_role` JWT: legacy API keys are disabled on this
project and the old JWT is rejected with "Legacy API keys are disabled".
It is the same value the Edge Function reads as `AURORA_SERVICE_KEY`.

Then, after the function is deployed: `SELECT aurora.enable_ingest_cron();`

### Policy tests

`supabase/tests/aurora_policies.sql` seeds fixtures, asserts the visibility
rules as `anon`, a linked user, an admin, and `service_role`, and rolls back. Run
the whole file as `postgres` in the SQL editor or with psql. It prints a run of
`PASS ...` notices ending in `ALL AURORA POLICY TESTS PASSED`, or it stops at the
first failure.

## After Running Migrations

1. **Verify tables exist**: Go to **Table Editor** in Supabase dashboard
2. **Test RLS policies**: Try querying articles table (should work without auth)
3. **Run import script**: Use `scripts/import_to_supabase.py` to import articles

## Database Schema Overview

```
articles
├── id (TEXT, PK)
├── slug (TEXT, UNIQUE per game + version since 017)
├── title (TEXT)
├── content (TEXT)
├── excerpt (TEXT)
├── game, version, section, category (TEXT)
├── tags (TEXT[])
├── search_vector (tsvector, auto-generated)
└── version (UUID, ETag for caching)

categories
├── game, version, section, id (TEXT, composite PK since 017)
├── name, description (TEXT)
└── article_count (INTEGER, auto-updated)

user_profiles
├── id (UUID, FK to auth.users)
├── display_name, avatar_url (TEXT)
└── preferred_game, theme (TEXT)

bookmarks
├── user_id (UUID, FK to auth.users)
├── article_id (TEXT, FK to articles)
└── UNIQUE(user_id, article_id)

reading_progress
├── user_id (UUID, FK to auth.users)
├── article_id (TEXT, FK to articles)
├── scroll_position (FLOAT)
└── completed (BOOLEAN)
```

## Troubleshooting

### Error: "relation already exists"
- Migrations have already been run
- Safe to ignore or drop tables first: `DROP TABLE articles CASCADE;`

### Error: "permission denied"
- Make sure you're using service_role key for admin operations
- Check RLS policies are configured correctly

### Error: "function does not exist"
- Run migrations in order (001 → 005)
- Don't skip 004_functions.sql

## Security Notes

- **NEVER commit .env file** (already in .gitignore)
- **service_role key** is SECRET - only use server-side
- **anon key** is safe for frontend use
- RLS policies enforce security at database level

## Next Steps

After migrations are complete:

1. Run Python import script: `python scripts/import_to_supabase.py`
2. Configure auth providers in Supabase dashboard
3. Test queries and RLS policies
4. Build frontend integration (Phase 2)
