-- Tests for migration 058: every public name is the account username (owner, 2026-12-19).
--
-- Run the whole file as `postgres` (SQL editor, or psql -f) after 058. It seeds fixtures,
-- asserts, and ROLLS BACK. It prints "PASS ..." notices ending in
-- "ALL USERNAMES-ONLY TESTS PASSED", or stops at the first failure.
--
-- Server 'u-s' has one current world, w1. Player sue has the survivor name 'Survivor Sue';
-- every check expects 'sue', so a display_name leak shows at once.

BEGIN;

SET LOCAL client_min_messages = NOTICE;

-- ============================================================================
-- 1. NO FUNCTION READS display_name ANY MORE
-- ============================================================================

DO $$
DECLARE
  f TEXT;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'aurora.ledger_records(text)',
    'aurora.season_records(text)',
    'aurora.home_summary_tz(text,text)'
  ] LOOP
    IF pg_get_functiondef(f::regprocedure) ILIKE '%display_name%' THEN
      RAISE EXCEPTION 'FAIL 1: % still reads display_name', f;
    END IF;
  END LOOP;
  RAISE NOTICE 'PASS 1: ledger_records, season_records and home_summary_tz never read display_name';
END $$;

-- ============================================================================
-- FIXTURES
-- ============================================================================

INSERT INTO aurora.servers (id, name, first_seen, last_seen) VALUES
  ('u-s', 'Usernames Test Server', TIMESTAMPTZ '2026-12-01 00:00:00+00', NOW());

INSERT INTO aurora.worlds (server_id, world_id, seq, status, detected_by, started_at, ended_at) VALUES
  ('u-s', 'w1', 1, 'current', 'exporter', TIMESTAMPTZ '2026-12-19 17:00:00+00', NULL);
UPDATE aurora.servers SET current_world_id = 'w1' WHERE id = 'u-s';

INSERT INTO aurora.players (server_id, username, display_name, is_dead, online, hours_survived, world_id) VALUES
  ('u-s', 'sue', 'Survivor Sue', FALSE, TRUE, 40, 'w1');

INSERT INTO aurora.lives (server_id, world_id, username, life_no, started_at, ended_at, kills) VALUES
  ('u-s', 'w1', 'sue', 1, TIMESTAMPTZ '2026-12-19 18:00:00+00', NULL, 50);

INSERT INTO aurora.ledger_totals (server_id, world_id, username, fish, towns_done_at) VALUES
  ('u-s', 'w1', 'sue', 3, TIMESTAMPTZ '2026-12-20 01:00:00+00');

-- ============================================================================
-- 2. season_records: award holders are usernames
-- ============================================================================

DO $$
DECLARE
  r JSONB := aurora.season_records('u-s');
BEGIN
  IF r->'most_kills_alive'->>'name' IS DISTINCT FROM 'sue' THEN
    RAISE EXCEPTION 'FAIL 2a: most_kills_alive.name = %, expected sue', r->'most_kills_alive'->>'name';
  END IF;
  IF r->'most_kills_one_life'->>'name' IS DISTINCT FROM 'sue' THEN
    RAISE EXCEPTION 'FAIL 2b: most_kills_one_life.name = %, expected sue', r->'most_kills_one_life'->>'name';
  END IF;
  IF r->'most_fish_caught'->>'name' IS DISTINCT FROM 'sue' THEN
    RAISE EXCEPTION 'FAIL 2c: most_fish_caught.name = %, expected sue', r->'most_fish_caught'->>'name';
  END IF;
  IF r->'every_town'->'finishers'->0->>'name' IS DISTINCT FROM 'sue' THEN
    RAISE EXCEPTION 'FAIL 2d: every_town finisher = %, expected sue', r->'every_town'->'finishers'->0->>'name';
  END IF;
  IF r::text LIKE '%Survivor Sue%' THEN
    RAISE EXCEPTION 'FAIL 2e: season_records still carries the survivor name: %', r;
  END IF;
  RAISE NOTICE 'PASS 2: season_records names sue, never Survivor Sue';
END $$;

-- ============================================================================
-- 3. home_summary_tz: longest_survivors are usernames
-- ============================================================================

DO $$
DECLARE
  h JSONB := aurora.home_summary_tz('u-s', 'America/New_York');
BEGIN
  IF h->'longest_survivors'->0->>'name' IS DISTINCT FROM 'sue' THEN
    RAISE EXCEPTION 'FAIL 3a: longest_survivors[0].name = %, expected sue', h->'longest_survivors'->0->>'name';
  END IF;
  IF h::text LIKE '%Survivor Sue%' THEN
    RAISE EXCEPTION 'FAIL 3b: home_summary_tz still carries the survivor name';
  END IF;
  RAISE NOTICE 'PASS 3: longest_survivors names sue';
END $$;

DO $$ BEGIN RAISE NOTICE 'ALL USERNAMES-ONLY TESTS PASSED'; END $$;

ROLLBACK;
