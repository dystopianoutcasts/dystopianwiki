-- Tests for migration 056: aurora.achievement_unlocks, achievement_catalog, record_achievements,
-- achievement_counts, achievements_latest and the grants.
--
-- Run the whole file as `postgres` (SQL editor, or psql -f) after 055 and 056, and AFTER the
-- Season 2 launch instant (2026-12-19 17:00 UTC): the counts use 055's floor, and the fixtures use
-- times relative to now(). It seeds fixtures, asserts, and ROLLS BACK. It prints "PASS ..." notices
-- ending in "ALL ACHIEVEMENT TESTS PASSED", or stops at the first failure.
--
-- "Running 056 twice is fine" cannot be asserted from inside this file; the run script applies the
-- migration twice before running it.
--
-- Server ach-s has two worlds: w1 (ended) and w2 (current, started before the launch, so the launch
-- instant is the floor). Server ach-none has no current world.

BEGIN;

SET LOCAL client_min_messages = NOTICE;

DO $$
BEGIN
  IF now() < aurora.ledger_launch() THEN
    RAISE EXCEPTION 'FAIL: run this file after the launch instant %', aurora.ledger_launch();
  END IF;
END $$;

-- ============================================================================
-- FIXTURES
-- ============================================================================

INSERT INTO aurora.servers (id, name, first_seen, last_seen) VALUES
  ('ach-s',    'Achievement Test Server', TIMESTAMPTZ '2026-01-01 00:00:00+00', NOW()),
  ('ach-none', 'No World Server',         TIMESTAMPTZ '2026-01-01 00:00:00+00', NOW());

-- w2 carries the exporter's own id, as a real world does (032): an `ach` record's `w` is that UUID.
INSERT INTO aurora.worlds (server_id, world_id, seq, status, detected_by, started_at, ended_at, exporter_world_id) VALUES
  ('ach-s',    'w1', 1, 'ended',   'migration', TIMESTAMPTZ '2026-09-01 00:00:00+00', TIMESTAMPTZ '2026-12-01 00:00:00+00', NULL),
  ('ach-s',    'w2', 2, 'current', 'exporter',  TIMESTAMPTZ '2026-12-01 00:00:00+00', NULL, '71a84daf-34fd-446e-8e7f-6fbf0250358d'),
  ('ach-none', 'w1', 1, 'ended',   'migration', TIMESTAMPTZ '2026-09-01 00:00:00+00', TIMESTAMPTZ '2026-12-01 00:00:00+00', NULL);
UPDATE aurora.servers SET current_world_id = 'w2' WHERE id = 'ach-s';

-- skye has a survivor name; bea's is blank; gus has no players row.
INSERT INTO aurora.players (server_id, username, display_name, is_dead, online, hours_survived, world_id) VALUES
  ('ach-s', 'skye', 'Skye the Brave', FALSE, TRUE,  5, 'w2'),
  ('ach-s', 'bea',  '   ',            FALSE, FALSE, 5, 'w2');

-- ============================================================================
-- 1. WRITE: new rows, a replay, bad rows, the catalog
-- ============================================================================

DO $$
DECLARE
  r JSONB;
  t0 TIMESTAMPTZ := now();
BEGIN
  r := aurora.record_achievements('ach-s', 'w2', jsonb_build_array(
    jsonb_build_object('username', 'skye', 'award_id', 'combat_kills_1', 'award_type', 'rung', 'unlocked_at', (t0 - interval '10 minutes')),
    jsonb_build_object('username', 'skye', 'award_id', 'combat:2',       'award_type', 'tier', 'unlocked_at', (t0 - interval '5 minutes')),
    jsonb_build_object('username', 'bea',  'award_id', 'combat_kills_1', 'award_type', 'rung', 'unlocked_at', (t0 - interval '1 minute')),
    jsonb_build_object('username', 'gus',  'award_id', 'guide_boat',     'award_type', 'guide', 'unlocked_at', (t0 - interval '2 minutes')),
    -- earned before the launch instant: stored, never counted (055's floor)
    jsonb_build_object('username', 'pre',  'award_id', 'combat_kills_1', 'award_type', 'rung', 'unlocked_at', (aurora.ledger_launch() - interval '1 hour')),
    -- an old world's row (its own world_id): never counted for w2
    jsonb_build_object('world_id', 'w1', 'username', 'skye', 'award_id', 'combat_kills_1', 'award_type', 'rung', 'unlocked_at', (t0 - interval '40 days')),
    -- bad rows: unknown type, blank name, no time, bad time, not an object
    jsonb_build_object('username', 'x1', 'award_id', 'a', 'award_type', 'medal', 'unlocked_at', t0),
    jsonb_build_object('username', '  ', 'award_id', 'a', 'award_type', 'rung', 'unlocked_at', t0),
    jsonb_build_object('username', 'x2', 'award_id', 'a', 'award_type', 'rung'),
    jsonb_build_object('username', 'x3', 'award_id', 'a', 'award_type', 'rung', 'unlocked_at', 'yesterday'),
    jsonb_build_object('username', 'x4', 'award_id', 'a', 'award_type', 'rung', 'unlocked_at', '2026-13-45T99'),
    -- a world this server never recorded: no ghost rows
    jsonb_build_object('world_id', 'nope', 'username', 'x5', 'award_id', 'a', 'award_type', 'rung', 'unlocked_at', t0),
    to_jsonb('text'::text)
  ), '[]'::jsonb);
  IF (r ->> 'unlocks_sent')::int <> 13 OR (r ->> 'unlocks_new')::int <> 6 THEN
    RAISE EXCEPTION 'FAIL: 13 sent, 6 new expected (5 w2 + 1 w1): %', r;
  END IF;

  -- A replay of the same lines inserts nothing.
  r := aurora.record_achievements('ach-s', 'w2', jsonb_build_array(
    jsonb_build_object('username', 'skye', 'award_id', 'combat_kills_1', 'award_type', 'rung', 'unlocked_at', (t0 - interval '1 minute')),
    jsonb_build_object('username', 'skye', 'award_id', 'combat:2',       'award_type', 'tier', 'unlocked_at', (t0 - interval '5 minutes'))
  ), '[]'::jsonb);
  IF (r ->> 'unlocks_new')::int <> 0 THEN RAISE EXCEPTION 'FAIL: a replay inserted rows: %', r; END IF;
  IF (SELECT unlocked_at FROM aurora.achievement_unlocks
       WHERE server_id = 'ach-s' AND world_id = 'w2' AND username = 'skye' AND award_id = 'combat_kills_1')
     > t0 - interval '9 minutes' THEN
    RAISE EXCEPTION 'FAIL: a replay changed the stored time';
  END IF;

  -- The row's world is the EXPORTER's id (what the ingest sends from an `ach` record's `w`):
  -- translated to the site's world through exporter_world_id, so it lands in w2.
  r := aurora.record_achievements('ach-s', 'w2', jsonb_build_array(
    jsonb_build_object('world_id', '71a84daf-34fd-446e-8e7f-6fbf0250358d', 'username', 'uuidrow', 'award_id', 'combat_kills_1',
                       'award_type', 'rung', 'unlocked_at', (t0 - interval '3 minutes'))
  ), '[]'::jsonb);
  IF (r ->> 'unlocks_new')::int <> 1
     OR NOT EXISTS (SELECT 1 FROM aurora.achievement_unlocks WHERE server_id = 'ach-s' AND world_id = 'w2' AND username = 'uuidrow') THEN
    RAISE EXCEPTION 'FAIL: an exporter world id was not translated to w2: %', r;
  END IF;
  -- uuidrow is not part of the counts below.
  DELETE FROM aurora.achievement_unlocks WHERE server_id = 'ach-s' AND username = 'uuidrow';

  -- No world given and none in the row: the server's current world (w2).
  r := aurora.record_achievements('ach-s', NULL, jsonb_build_array(
    jsonb_build_object('username', 'zed', 'award_id', 'step_a', 'award_type', 'step', 'unlocked_at', t0 + interval '1 day')
  ), NULL);
  IF NOT EXISTS (SELECT 1 FROM aurora.achievement_unlocks WHERE server_id = 'ach-s' AND world_id = 'w2' AND username = 'zed') THEN
    RAISE EXCEPTION 'FAIL: the current world was not used';
  END IF;
  IF (SELECT unlocked_at FROM aurora.achievement_unlocks WHERE username = 'zed' AND server_id = 'ach-s') > now() THEN
    RAISE EXCEPTION 'FAIL: a future time was not clamped to now';
  END IF;
  -- zed is not part of the counts below.
  DELETE FROM aurora.achievement_unlocks WHERE server_id = 'ach-s' AND username = 'zed';

  -- A server with no world and no world in the row: skipped.
  r := aurora.record_achievements('ach-none', NULL, jsonb_build_array(
    jsonb_build_object('username', 'q', 'award_id', 'a', 'award_type', 'rung', 'unlocked_at', t0)
  ), '[]'::jsonb);
  IF (r ->> 'unlocks_new')::int <> 0 THEN RAISE EXCEPTION 'FAIL: a row with no world was stored: %', r; END IF;

  IF EXISTS (SELECT 1 FROM aurora.achievement_unlocks WHERE username IN ('x4', 'x5')) THEN
    RAISE EXCEPTION 'FAIL: a bad time or an unknown world stored a row';
  END IF;
  IF aurora.safe_ts('2026-13-45T99') IS NOT NULL OR aurora.safe_ts('2026-12-19T10:00:00Z') IS NULL THEN
    RAISE EXCEPTION 'FAIL: safe_ts';
  END IF;
  RAISE NOTICE 'PASS record_achievements: new rows stored, a replay inserts nothing, bad rows skipped, the current world is the default';
END $$;

DO $$
DECLARE
  r JSONB;
BEGIN
  r := aurora.record_achievements('ach-s', 'w2', '[]'::jsonb, jsonb_build_array(
    jsonb_build_object('award_id', 'combat_kills_1', 'name', 'First Blood', 'tree', 'combat', 'branch', 'kills', 'rank', 1, 'kind', 'rung'),
    jsonb_build_object('award_id', 'combat:2', 'tree', 'combat', 'rank', 2, 'kind', 'tier'),
    jsonb_build_object('award_id', 'dup', 'name', 'Old', 'rank', 9),
    jsonb_build_object('award_id', 'dup', 'name', 'Newer'),
    jsonb_build_object('award_id', 'dup', 'tree', 'late')
  ));
  IF (r ->> 'catalog_sent')::int <> 5 THEN RAISE EXCEPTION 'FAIL: catalog_sent %', r; END IF;
  IF (SELECT name FROM aurora.achievement_catalog WHERE server_id = 'ach-s' AND award_id = 'dup') <> 'Newer' OR (SELECT tree FROM aurora.achievement_catalog WHERE server_id = 'ach-s' AND award_id = 'dup') <> 'late' THEN
    RAISE EXCEPTION 'FAIL: a repeated id takes the last non-null value of each column (a later row with no name must not hide a name)';
  END IF;
  IF (SELECT rank FROM aurora.achievement_catalog WHERE server_id = 'ach-s' AND award_id = 'dup') IS NOT NULL THEN
    RAISE EXCEPTION 'FAIL: a rank outside 1-4 must read NULL';
  END IF;
  -- A later part with no name keeps the name already stored.
  PERFORM aurora.record_achievements('ach-s', 'w2', '[]'::jsonb, jsonb_build_array(
    jsonb_build_object('award_id', 'combat_kills_1', 'tree', 'combat')
  ));
  IF (SELECT name FROM aurora.achievement_catalog WHERE server_id = 'ach-s' AND award_id = 'combat_kills_1') <> 'First Blood' THEN
    RAISE EXCEPTION 'FAIL: a missing name erased a stored one';
  END IF;
  IF aurora.achievement_label('guide_boat', NULL) <> 'Guide Boat'
     OR aurora.achievement_label('combat:2', '  ') <> 'Combat Tier 2'
     OR aurora.achievement_label('x', 'Real Name') <> 'Real Name' THEN
    RAISE EXCEPTION 'FAIL: achievement_label';
  END IF;
  RAISE NOTICE 'PASS catalog: upserted, last row wins, a missing value never erases a stored one';
END $$;

-- ============================================================================
-- 2. READ: counts (anon)
-- ============================================================================

SET LOCAL ROLE anon;

DO $$
DECLARE
  c JSONB;
  l JSONB;
BEGIN
  c := aurora.achievement_counts('ach-s', 'UTC');
  -- w2 rows after the launch: skye x2, bea, gus. The w1 row (other world) and pre (before the
  -- launch) never count.
  IF (c ->> 'season')::int <> 4 THEN RAISE EXCEPTION 'FAIL: season count expected 4 (w2, after the launch): %', c; END IF;
  -- Today starts at local midnight; all four are minutes old, so today is 4, or fewer only when
  -- the test runs within 10 minutes after midnight in that zone.
  IF (c ->> 'today')::int > (c ->> 'season')::int OR (c ->> 'today')::int < 0 THEN
    RAISE EXCEPTION 'FAIL: today out of range: %', c;
  END IF;
  IF (c ->> 'day_tz') <> 'UTC' THEN RAISE EXCEPTION 'FAIL: day_tz %', c; END IF;
  IF (c ->> 'world_seq')::int <> 2 THEN RAISE EXCEPTION 'FAIL: world_seq %', c; END IF;

  -- A bad zone falls back to America/New_York; no zone likewise.
  IF (aurora.achievement_counts('ach-s', 'Not/AZone') ->> 'day_tz') <> 'America/New_York'
     OR (aurora.achievement_counts('ach-s') ->> 'day_tz') <> 'America/New_York' THEN
    RAISE EXCEPTION 'FAIL: the zone fallback';
  END IF;

  -- A server with no current world: zeros, not an error.
  c := aurora.achievement_counts('ach-none', 'UTC');
  IF (c ->> 'today')::int <> 0 OR (c ->> 'season')::int <> 0 OR c -> 'world_seq' <> 'null'::jsonb THEN
    RAISE EXCEPTION 'FAIL: no-world server: %', c;
  END IF;
  c := aurora.achievement_counts('does-not-exist', 'UTC');
  IF (c ->> 'season')::int <> 0 THEN RAISE EXCEPTION 'FAIL: unknown server: %', c; END IF;
  RAISE NOTICE 'PASS achievement_counts: current world only, season and today, zone fallback, empty cases';

  -- ==========================================================================
  -- 3. READ: latest (anon)
  -- ==========================================================================
  l := aurora.achievements_latest('ach-s', 10);
  IF jsonb_array_length(l -> 'items') <> 4 THEN RAISE EXCEPTION 'FAIL: latest expected 4 items: %', l; END IF;
  IF (l -> 'items' -> 0 ->> 'username') <> 'bea' THEN RAISE EXCEPTION 'FAIL: newest first expected bea: %', l; END IF;
  IF (l -> 'items' -> 1 ->> 'username') <> 'gus' OR (l -> 'items' -> 2 ->> 'username') <> 'skye'
     OR (l -> 'items' -> 2 ->> 'award_id') <> 'combat:2' OR (l -> 'items' -> 3 ->> 'award_id') <> 'combat_kills_1' THEN
    RAISE EXCEPTION 'FAIL: order expected bea, gus, skye combat:2, skye combat_kills_1: %', l;
  END IF;
  -- Catalog name when there is one; the readable fallback from the id when there is not.
  IF (l -> 'items' -> 3 ->> 'name') <> 'First Blood' OR (l -> 'items' -> 0 ->> 'name') <> 'First Blood' THEN
    RAISE EXCEPTION 'FAIL: catalog name: %', l;
  END IF;
  IF (l -> 'items' -> 2 ->> 'name') <> 'Combat Tier 2' THEN RAISE EXCEPTION 'FAIL: fallback name for combat:2: %', l; END IF;
  IF (l -> 'items' -> 1 ->> 'name') <> 'Guide Boat' THEN RAISE EXCEPTION 'FAIL: fallback name for guide_boat: %', l; END IF;
  -- Survivor name only when the players row has a non-blank one (bea blank, gus no row).
  IF (l -> 'items' -> 2 ->> 'display_name') <> 'Skye the Brave' THEN RAISE EXCEPTION 'FAIL: display_name: %', l; END IF;
  IF (l -> 'items' -> 0 -> 'display_name') <> 'null'::jsonb OR (l -> 'items' -> 1 -> 'display_name') <> 'null'::jsonb THEN
    RAISE EXCEPTION 'FAIL: blank / absent display_name must read null: %', l;
  END IF;
  -- Only the documented keys leave the database.
  IF (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(l -> 'items' -> 0) k)
     <> ARRAY['at', 'award_id', 'award_type', 'display_name', 'name', 'username'] THEN
    RAISE EXCEPTION 'FAIL: unexpected keys in an item: %', l -> 'items' -> 0;
  END IF;
  -- Limits: 1, default, cap, nonsense.
  IF jsonb_array_length(aurora.achievements_latest('ach-s', 1) -> 'items') <> 1 THEN RAISE EXCEPTION 'FAIL: limit 1'; END IF;
  IF jsonb_array_length(aurora.achievements_latest('ach-s') -> 'items') <> 4 THEN RAISE EXCEPTION 'FAIL: default limit'; END IF;
  IF jsonb_array_length(aurora.achievements_latest('ach-s', 0) -> 'items') <> 4 THEN RAISE EXCEPTION 'FAIL: limit 0 reads the default'; END IF;
  IF jsonb_array_length(aurora.achievements_latest('ach-s', 100000) -> 'items') <> 4 THEN RAISE EXCEPTION 'FAIL: limit over the cap'; END IF;
  IF aurora.achievements_latest('ach-none', 10) -> 'items' <> '[]'::jsonb THEN RAISE EXCEPTION 'FAIL: no-world server lists nothing'; END IF;
  RAISE NOTICE 'PASS achievements_latest: newest first, catalog and fallback names, survivor name, keys, limits';
END $$;

-- ============================================================================
-- 4. GRANTS: anon reads the two functions only
-- ============================================================================

DO $$
DECLARE
  tb TEXT;
  ok BOOLEAN;
BEGIN
  FOREACH tb IN ARRAY ARRAY['aurora.achievement_unlocks', 'aurora.achievement_catalog'] LOOP
    ok := FALSE;
    BEGIN
      EXECUTE 'SELECT count(*) FROM ' || tb;
    EXCEPTION WHEN insufficient_privilege THEN ok := TRUE;
    END;
    IF NOT ok THEN RAISE EXCEPTION 'FAIL: anon can read %', tb; END IF;
  END LOOP;
  ok := FALSE;
  BEGIN
    PERFORM aurora.record_achievements('ach-s', 'w2', '[]'::jsonb, '[]'::jsonb);
  EXCEPTION WHEN insufficient_privilege THEN ok := TRUE;
  END;
  IF NOT ok THEN RAISE EXCEPTION 'FAIL: anon can call record_achievements'; END IF;
  RAISE NOTICE 'PASS anon: the two tables and record_achievements refuse';
END $$;
RESET ROLE;

DO $$ BEGIN RAISE NOTICE 'ALL ACHIEVEMENT TESTS PASSED'; END $$;

ROLLBACK;
