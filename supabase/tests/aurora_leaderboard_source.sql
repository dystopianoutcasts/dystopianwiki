-- Tests for migration 058: aurora.leaderboard_settings and the source choice in
-- aurora.leaderboard. Run the whole file as `postgres` (SQL editor, or psql -f) after
-- 032, 034, 036, 037 and 058. It seeds fixtures, asserts, and ROLLS BACK. It prints
-- "PASS ..." notices ending in "ALL LEADERBOARD SOURCE TESTS PASSED", or stops at the
-- first failure.
--
-- Server ls-s has a current world w2 whose in-game (mod) table holds Season 1 sized
-- numbers (old: 23057 kills, 9 deaths), while Aurora's own count of w2 holds only the
-- new season (new: 12 kills, 1 death). A leak of the mod table shows at once.

BEGIN;

SET LOCAL client_min_messages = NOTICE;

-- The seed in 058 writes a row for outcasts-main only when that server exists; this file
-- tests its own servers and leaves any real row alone.

INSERT INTO aurora.servers (id, name, first_seen, last_seen) VALUES
  ('ls-s', 'Leaderboard Source Server', TIMESTAMPTZ '2026-01-01 00:00:00+00', NOW()),
  ('ls-n', 'No Setting Server',         TIMESTAMPTZ '2026-01-01 00:00:00+00', NOW());

INSERT INTO aurora.worlds (server_id, world_id, seq, status, detected_by, started_at, ended_at) VALUES
  ('ls-s', 'w1', 1, 'ended',   'migration', TIMESTAMPTZ '2026-10-01 00:00:00+00', TIMESTAMPTZ '2026-12-19 16:59:00+00'),
  ('ls-s', 'w2', 2, 'current', 'exporter',  TIMESTAMPTZ '2026-12-19 17:00:05+00', NULL),
  ('ls-n', 'w1', 1, 'current', 'exporter',  TIMESTAMPTZ '2026-12-19 17:00:05+00', NULL);
UPDATE aurora.servers SET current_world_id = 'w2' WHERE id = 'ls-s';
UPDATE aurora.servers SET current_world_id = 'w1' WHERE id = 'ls-n';

INSERT INTO aurora.players (server_id, username, display_name, is_dead, online, hours_survived, world_id) VALUES
  ('ls-s', 'new', 'New', FALSE, TRUE, 5.86, 'w2'),
  ('ls-n', 'new', 'New', FALSE, TRUE, 5.86, 'w1');

-- new: life 1 ended in a death after launch, life 2 is open.
INSERT INTO aurora.lives (server_id, world_id, username, life_no, started_at, ended_at, kills) VALUES
  ('ls-s', 'w2', 'new', 1, TIMESTAMPTZ '2026-12-19 17:12:00+00', TIMESTAMPTZ '2026-12-19 17:32:00+00', 3),
  ('ls-s', 'w2', 'new', 2, TIMESTAMPTZ '2026-12-19 17:33:00+00', NULL, 9),
  ('ls-n', 'w1', 'new', 1, TIMESTAMPTZ '2026-12-19 17:12:00+00', NULL, 12);

INSERT INTO aurora.deaths (server_id, world_id, username, x, y, t, hours_survived) VALUES
  ('ls-s', 'w2', 'new', 1, 1, TIMESTAMPTZ '2026-12-19 17:32:00+00', 0.6);

-- The in-game table, tagged with the CURRENT world (as the importer writes it), still
-- holding the previous season's totals.
INSERT INTO aurora.leaderboard_entries (server_id, world_id, username, banked_kills, banked_deaths, live_kills, live_hours, seen_at) VALUES
  ('ls-s', 'w2', 'old', 0,  9, 23057, 544.9, TIMESTAMPTZ '2026-12-19 18:03:07+00'),
  ('ls-s', 'w2', 'new', 1,  1, 9,     5.86,  TIMESTAMPTZ '2026-12-19 18:03:07+00'),
  ('ls-n', 'w1', 'old', 0,  9, 23057, 544.9, TIMESTAMPTZ '2026-12-19 18:03:07+00');

-- ============================================================================
-- 1. THE TABLE: shape, default, check, no client access
-- ============================================================================

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
                  WHERE n.nspname = 'aurora' AND c.relname = 'leaderboard_settings' AND c.relrowsecurity) THEN
    RAISE EXCEPTION 'FAIL 1a: aurora.leaderboard_settings missing or RLS off';
  END IF;
  IF has_table_privilege('anon', 'aurora.leaderboard_settings', 'SELECT')
     OR has_table_privilege('authenticated', 'aurora.leaderboard_settings', 'SELECT')
     OR has_table_privilege('anon', 'aurora.leaderboard_settings', 'INSERT')
     OR has_table_privilege('authenticated', 'aurora.leaderboard_settings', 'UPDATE') THEN
    RAISE EXCEPTION 'FAIL 1b: a client role can read or write aurora.leaderboard_settings';
  END IF;
  BEGIN
    INSERT INTO aurora.leaderboard_settings (server_id, source) VALUES ('ls-n', 'mod');
    RAISE EXCEPTION 'FAIL 1c: source ''mod'' was accepted';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  IF NOT has_function_privilege('anon', 'aurora.leaderboard(text, integer)', 'EXECUTE') THEN
    RAISE EXCEPTION 'FAIL 1d: anon lost EXECUTE on aurora.leaderboard';
  END IF;
  RAISE NOTICE 'PASS 1: leaderboard_settings is RLS-on, client-closed, checks its source; leaderboard still public';
END $$;

-- ============================================================================
-- 2. NO SETTING: 037's choice is unchanged (the mod table wins), as anon
-- ============================================================================

SET LOCAL ROLE anon;

DO $$
DECLARE
  v JSONB := aurora.leaderboard('ls-n', 50);
BEGIN
  IF v->>'source' IS DISTINCT FROM 'mod' THEN
    RAISE EXCEPTION 'FAIL 2a: no setting gave source %, want mod', v->>'source';
  END IF;
  IF (v->'kills'->0->>'total')::BIGINT IS DISTINCT FROM 23057 THEN
    RAISE EXCEPTION 'FAIL 2b: no setting, top kills %, want the mod table''s 23057', v->'kills'->0;
  END IF;
  IF v->>'seen_at' IS NULL THEN
    RAISE EXCEPTION 'FAIL 2c: mod source without seen_at';
  END IF;
  RAISE NOTICE 'PASS 2: a server with no setting still reads the in-game table';
END $$;

RESET ROLE;

-- ============================================================================
-- 3. SOURCE 'aurora': Aurora's own count of the current world only, as anon
-- ============================================================================

INSERT INTO aurora.leaderboard_settings (server_id, source, reason) VALUES ('ls-s', 'aurora', 'test');

SET LOCAL ROLE anon;

DO $$
DECLARE
  v_got  JSONB := aurora.leaderboard('ls-s', 50);
  v_want JSONB := $j${
    "source": "aurora", "world_seq": 2, "seen_at": null,
    "kills":    [{"rank": 1, "username": "new", "display_name": "New", "live": 9, "total": 12, "alive": true, "online": true}],
    "deaths":   [{"rank": 1, "username": "new", "display_name": "New", "deaths": 1, "alive": true, "online": true}],
    "survival": [{"rank": 1, "username": "new", "display_name": "New", "hours": 5.9, "alive": true, "online": true}]
  }$j$;
BEGIN
  IF v_got IS DISTINCT FROM v_want THEN
    RAISE EXCEPTION 'FAIL 3: source aurora gave %, want %', v_got, v_want;
  END IF;
  RAISE NOTICE 'PASS 3: source aurora ignores the in-game table (no 23057, no "old"), seen_at null';
END $$;

-- The setting is per server: ls-n is untouched.
DO $$
BEGIN
  IF aurora.leaderboard('ls-n', 50)->>'source' IS DISTINCT FROM 'mod' THEN
    RAISE EXCEPTION 'FAIL 3b: ls-s''s setting changed ls-n';
  END IF;
  RAISE NOTICE 'PASS 3b: the setting is per server';
END $$;

RESET ROLE;

-- ============================================================================
-- 4. BACK TO 'auto': the in-game table returns
-- ============================================================================

UPDATE aurora.leaderboard_settings SET source = 'auto' WHERE server_id = 'ls-s';

SET LOCAL ROLE anon;

DO $$
DECLARE
  v JSONB := aurora.leaderboard('ls-s', 50);
BEGIN
  IF v->>'source' IS DISTINCT FROM 'mod' OR (v->'kills'->0->>'total')::BIGINT IS DISTINCT FROM 23057 THEN
    RAISE EXCEPTION 'FAIL 4: auto gave source % top %, want mod 23057', v->>'source', v->'kills'->0;
  END IF;
  RAISE NOTICE 'PASS 4: source auto reads the in-game table again';
END $$;

RESET ROLE;

DO $$ BEGIN RAISE NOTICE 'ALL LEADERBOARD SOURCE TESTS PASSED'; END $$;

ROLLBACK;
