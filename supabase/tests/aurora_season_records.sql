-- Tests for migration 034: season records, lives, kill events and factions.
--
-- Run the whole file as `postgres` (SQL editor, or psql -f) after 032 and 034. It
-- seeds fixtures, asserts, and ROLLS BACK. It prints "PASS ..." notices ending in
-- "ALL SEASON RECORD TESTS PASSED", or stops at the first failure.
--
-- "Running 034 twice is fine" cannot be asserted from inside this file; the run script
-- applies the migration twice before running it.
--
-- Server 'test-s' has two worlds: w1 (ended) and w2 (current). Every old-world row
-- holds a record far beyond the current world's (bob: 999 kills, 999 hours, the
-- earliest death and kill, a 10-member faction), so a leak shows as bob or Ancients.
-- Server 'test-s2' is only touched by the undo check and must never leak in.
-- Times are minutes after 2026-10-01 12:00 UTC (t54.ts).

BEGIN;

SET LOCAL client_min_messages = NOTICE;

CREATE SCHEMA t54;
CREATE FUNCTION t54.ts(p_min NUMERIC) RETURNS TIMESTAMPTZ LANGUAGE sql IMMUTABLE AS $$
  SELECT TIMESTAMPTZ '2026-10-01 12:00:00+00' + make_interval(secs => p_min * 60);
$$;
-- One pos sample as observe_lives reads it. NULL hs or zk is left out of the object.
CREATE FUNCTION t54.s(p_user TEXT, p_min NUMERIC, p_zk INT, p_hs REAL) RETURNS JSONB LANGUAGE sql IMMUTABLE AS $$
  SELECT jsonb_strip_nulls(jsonb_build_object('username', p_user, 't', t54.ts(p_min), 'zk', p_zk, 'hs', p_hs));
$$;
-- One life as text: life_no:kills:hours:ended(min or -):first_kill(min or -):world
CREATE FUNCTION t54.lives(p_server TEXT, p_user TEXT) RETURNS TEXT LANGUAGE sql STABLE AS $$
  SELECT COALESCE(string_agg(
           l.life_no || ':' || l.kills || ':' || l.hours || ':'
           || COALESCE((extract(epoch FROM l.ended_at - t54.ts(0)) / 60)::numeric(10,1)::text, '-') || ':'
           || COALESCE((extract(epoch FROM l.first_kill_at - t54.ts(0)) / 60)::numeric(10,1)::text, '-') || ':'
           || COALESCE(l.world_id, 'NULL'), ' ' ORDER BY l.life_no), '')
    FROM aurora.lives l
   WHERE l.server_id = p_server AND l.username = p_user;
$$;
GRANT USAGE ON SCHEMA t54 TO anon, authenticated, service_role;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA t54 TO anon, authenticated, service_role;

-- ============================================================================
-- FIXTURES
-- ============================================================================

INSERT INTO auth.users (
  instance_id, id, aud, role, email, encrypted_password,
  email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data
) VALUES
  ('00000000-0000-0000-0000-000000000000', 'eeeeeeee-0000-4000-8000-000000000001',
   'authenticated', 'authenticated', 'season-member@example.invalid', '', NOW(), NOW(), NOW(),
   '{}'::jsonb, '{}'::jsonb),
  ('00000000-0000-0000-0000-000000000000', 'eeeeeeee-0000-4000-8000-000000000002',
   'authenticated', 'authenticated', 'season-admin@example.invalid', '', NOW(), NOW(), NOW(),
   '{"aurora_admin": true}'::jsonb, '{}'::jsonb);

INSERT INTO aurora.servers (id, name, first_seen, last_seen) VALUES
  ('test-s',  'Season Test Server', TIMESTAMPTZ '2026-01-01 00:00:00+00', NOW()),
  ('test-s2', 'Other Server',       TIMESTAMPTZ '2026-01-01 00:00:00+00', NOW());

INSERT INTO aurora.worlds (server_id, world_id, seq, status, detected_by, started_at, ended_at) VALUES
  ('test-s',  'w1', 1, 'ended',   'migration', TIMESTAMPTZ '2026-09-01 00:00:00+00', TIMESTAMPTZ '2026-09-30 00:00:00+00'),
  ('test-s',  'w2', 2, 'current', 'exporter',  TIMESTAMPTZ '2026-09-30 00:00:00+00', NULL),
  ('test-s2', 'w1', 1, 'ended',   'migration', TIMESTAMPTZ '2026-09-01 00:00:00+00', TIMESTAMPTZ '2026-09-30 00:00:00+00'),
  ('test-s2', 'w2', 2, 'current', 'exporter',  NOW() - INTERVAL '1 hour', NULL);
UPDATE aurora.servers SET current_world_id = 'w2' WHERE id IN ('test-s', 'test-s2');

INSERT INTO aurora.players (server_id, username, display_name, is_dead, world_id) VALUES
  ('test-s', 'alice', 'Alice', FALSE, 'w2'),
  ('test-s', 'carol', '',      FALSE, 'w2'),
  ('test-s', 'fay',   'Fay',   FALSE, 'w2'),
  ('test-s', 'bob',   'Bob',   FALSE, 'w2');

-- ============================================================================
-- 1. GRANTS: tables closed, functions as intended
-- ============================================================================

DO $$
DECLARE
  tb text;
  f  text;
BEGIN
  FOREACH tb IN ARRAY ARRAY['aurora.kill_events', 'aurora.lives', 'aurora.factions'] LOOP
    IF has_table_privilege('anon', tb, 'SELECT') OR has_table_privilege('authenticated', tb, 'SELECT')
       OR has_table_privilege('anon', tb, 'INSERT') OR has_table_privilege('authenticated', tb, 'INSERT') THEN
      RAISE EXCEPTION 'FAIL: a client role has a grant on %', tb;
    END IF;
    IF NOT has_table_privilege('service_role', tb, 'INSERT') THEN
      RAISE EXCEPTION 'FAIL: service_role cannot write %', tb;
    END IF;
    IF NOT (SELECT c.relrowsecurity FROM pg_class c WHERE c.oid = tb::regclass) THEN
      RAISE EXCEPTION 'FAIL: RLS is off on %', tb;
    END IF;
  END LOOP;
  IF NOT has_sequence_privilege('service_role', 'aurora.kill_events_id_seq', 'USAGE') THEN
    RAISE EXCEPTION 'FAIL: service_role cannot use the kill_events sequence';
  END IF;
  FOREACH f IN ARRAY ARRAY['aurora.observe_lives(text,text,jsonb)',
                           'aurora.replace_factions(text,text,jsonb,timestamp with time zone)'] LOOP
    IF has_function_privilege('anon', f, 'EXECUTE') OR has_function_privilege('authenticated', f, 'EXECUTE') THEN
      RAISE EXCEPTION 'FAIL: a client role may execute %', f;
    END IF;
    IF NOT has_function_privilege('service_role', f, 'EXECUTE') THEN
      RAISE EXCEPTION 'FAIL: service_role cannot execute %', f;
    END IF;
  END LOOP;
  FOREACH f IN ARRAY ARRAY['aurora.kill_events_admin(text,integer)', 'aurora.lives_admin(text)',
                           'aurora.factions_admin(text)'] LOOP
    IF has_function_privilege('anon', f, 'EXECUTE') THEN
      RAISE EXCEPTION 'FAIL: anon may execute %', f;
    END IF;
    IF NOT has_function_privilege('authenticated', f, 'EXECUTE') THEN
      RAISE EXCEPTION 'FAIL: authenticated cannot execute %', f;
    END IF;
  END LOOP;
  FOREACH f IN ARRAY ARRAY['aurora.season_stamp_world()', 'aurora.season_world_voided()',
                           'aurora.lives_close_on_death()'] LOOP
    IF has_function_privilege('anon', f, 'EXECUTE') OR has_function_privilege('authenticated', f, 'EXECUTE')
       OR has_function_privilege('service_role', f, 'EXECUTE') THEN
      RAISE EXCEPTION 'FAIL: the internal function % is executable by a client role', f;
    END IF;
  END LOOP;
  FOREACH tb IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
    IF NOT has_function_privilege(tb, 'aurora.season_records(text)', 'EXECUTE') THEN
      RAISE EXCEPTION 'FAIL: % cannot execute season_records', tb;
    END IF;
  END LOOP;
  RAISE NOTICE 'PASS grants: three closed tables with RLS, importer RPCs service_role only, admin reads authenticated only, season_records public';
END $$;

-- ============================================================================
-- 2. LIVES: open, maxima, close on a zk drop, an hs drop and a death
-- ============================================================================

SET LOCAL ROLE service_role;
DO $$
DECLARE
  n int;
BEGIN
  n := aurora.observe_lives('test-s', 'w2', jsonb_build_array(t54.s('alice', 0, 0, 1)));
  IF n <> 1 OR t54.lives('test-s', 'alice') <> '1:0:1:-:-:w2' THEN
    RAISE EXCEPTION 'FAIL: first sample: % -> %', n, t54.lives('test-s', 'alice');
  END IF;
  -- Two samples in one call, applied in array order.
  PERFORM aurora.observe_lives('test-s', 'w2', jsonb_build_array(t54.s('alice', 1, 3, 2), t54.s('alice', 2, 5, 3)));
  IF t54.lives('test-s', 'alice') <> '1:5:3:-:1.0:w2' THEN
    RAISE EXCEPTION 'FAIL: zk 0 -> 3 -> 5: % (first_kill_at must stay at minute 1)', t54.lives('test-s', 'alice');
  END IF;
  -- No zk, hours 0.2 lower (within the 0.5 tolerance): same life, maxima kept.
  PERFORM aurora.observe_lives('test-s', 'w2', jsonb_build_array(t54.s('alice', 3, NULL, 2.8)));
  IF t54.lives('test-s', 'alice') <> '1:5:3:-:1.0:w2' THEN
    RAISE EXCEPTION 'FAIL: kills and hours are not running maxima: %', t54.lives('test-s', 'alice');
  END IF;
  RAISE NOTICE 'PASS lives: first sample opens life 1; kills and hours are maxima; first_kill_at set once, at the 0 -> positive sample';
END $$;

DO $$
BEGIN
  -- zk dropped from 5 to 2: a new character.
  PERFORM aurora.observe_lives('test-s', 'w2', jsonb_build_array(t54.s('alice', 4, 2, 4)));
  IF t54.lives('test-s', 'alice') <> '1:5:3:4.0:1.0:w2 2:2:4:-:4.0:w2' THEN
    RAISE EXCEPTION 'FAIL: zk drop: %', t54.lives('test-s', 'alice');
  END IF;
  -- hours dropped from 4 to 0.5 (more than 0.5), zk equal: a new character.
  PERFORM aurora.observe_lives('test-s', 'w2', jsonb_build_array(t54.s('alice', 5, 2, 0.5)));
  IF t54.lives('test-s', 'alice') <> '1:5:3:4.0:1.0:w2 2:2:4:5.0:4.0:w2 3:2:0.5:-:5.0:w2' THEN
    RAISE EXCEPTION 'FAIL: hs drop: %', t54.lives('test-s', 'alice');
  END IF;
  RAISE NOTICE 'PASS lives: a zk drop and an hs drop each close the open life at the sample time and open the next';
END $$;
RESET ROLE;

-- A death row closes the open life (the trigger on aurora.deaths).
INSERT INTO aurora.deaths (server_id, username, x, y, z, t, src, hours_survived, world_id)
VALUES ('test-s', 'alice', 500, 600, 0, t54.ts(6), 'isdead', 9, 'w2');

SET LOCAL ROLE service_role;
DO $$
BEGIN
  IF t54.lives('test-s', 'alice') <> '1:5:3:4.0:1.0:w2 2:2:4:5.0:4.0:w2 3:2:9:6.0:5.0:w2' THEN
    RAISE EXCEPTION 'FAIL: death: %', t54.lives('test-s', 'alice');
  END IF;
  -- A sample from before the death, arriving after it: folded into life 3.
  PERFORM aurora.observe_lives('test-s', 'w2', jsonb_build_array(t54.s('alice', 5.5, 4, 1)));
  IF t54.lives('test-s', 'alice') <> '1:5:3:4.0:1.0:w2 2:2:4:5.0:4.0:w2 3:4:9:6.0:5.0:w2' THEN
    RAISE EXCEPTION 'FAIL: a pre-death sample: %', t54.lives('test-s', 'alice');
  END IF;
  -- After the death: the next life.
  PERFORM aurora.observe_lives('test-s', 'w2', jsonb_build_array(t54.s('alice', 7, 0, 0.1)));
  -- A replay of the first sample: no new life, nothing changes.
  PERFORM aurora.observe_lives('test-s', 'w2', jsonb_build_array(t54.s('alice', 0, 0, 1)));
  IF t54.lives('test-s', 'alice') <> '1:5:3:4.0:1.0:w2 2:2:4:5.0:4.0:w2 3:4:9:6.0:5.0:w2 4:0:0.1:-:-:w2' THEN
    RAISE EXCEPTION 'FAIL: after the death / replay: %', t54.lives('test-s', 'alice');
  END IF;
  RAISE NOTICE 'PASS lives: a death row closes the life (hours from the death); a pre-death sample folds in; a replayed old sample opens nothing';
END $$;

DO $$
DECLARE
  n int;
BEGIN
  -- Rows without hs and zk, a negative or fractional zk, no username, no t: skipped.
  n := aurora.observe_lives('test-s', 'w2', jsonb_build_array(
         jsonb_build_object('username', 'ghost', 't', t54.ts(1)),
         jsonb_build_object('username', 'ghost', 't', t54.ts(1), 'zk', -1),
         jsonb_build_object('username', 'ghost', 't', t54.ts(1), 'zk', 1.5),
         jsonb_build_object('t', t54.ts(1), 'zk', 1),
         jsonb_build_object('username', 'ghost', 'zk', 1),
         '"not an object"'::jsonb));
  IF n <> 0 OR EXISTS (SELECT 1 FROM aurora.lives WHERE username = 'ghost') THEN
    RAISE EXCEPTION 'FAIL: invalid rows were applied (%)', n;
  END IF;
  IF aurora.observe_lives('test-s', 'w2', '{}'::jsonb) <> 0 OR aurora.observe_lives('test-s', 'w2', NULL) <> 0 THEN
    RAISE EXCEPTION 'FAIL: a non-array is not a no-op';
  END IF;
  RAISE NOTICE 'PASS lives: rows with neither hs nor zk, a negative or fractional zk, or no username or time are skipped';
END $$;

DO $$
BEGIN
  -- fay: life 1, then a new life inferred from an hs drop at minute 2 ...
  PERFORM aurora.observe_lives('test-s', 'w2', jsonb_build_array(t54.s('fay', 0, NULL, 1), t54.s('fay', 2, NULL, 0.1)));
  IF t54.lives('test-s', 'fay') <> '1:0:1:2.0:-:w2 2:0:0.1:-:-:w2' THEN
    RAISE EXCEPTION 'FAIL: fay inferred: %', t54.lives('test-s', 'fay');
  END IF;
END $$;
RESET ROLE;
-- ... then her death at minute 1 arrives late: life 1 ends at the death, not the inference.
INSERT INTO aurora.deaths (server_id, username, x, y, z, t, src, hours_survived, world_id)
VALUES ('test-s', 'fay', 111, 222, 0, t54.ts(1), 'chardeath', 1.5, 'w2');
-- The same death again (a replayed log): ON CONFLICT, no second close.
INSERT INTO aurora.deaths (server_id, username, x, y, z, t, src, hours_survived, world_id)
VALUES ('test-s', 'fay', 111, 222, 0, t54.ts(1), 'chardeath', 1.5, 'w2')
ON CONFLICT DO NOTHING;
DO $$
BEGIN
  IF t54.lives('test-s', 'fay') <> '1:0:1.5:1.0:-:w2 2:0:0.1:-:-:w2' THEN
    RAISE EXCEPTION 'FAIL: a late death does not end the inferred life at the death: %', t54.lives('test-s', 'fay');
  END IF;
  RAISE NOTICE 'PASS lives: a late death ends the life it falls in at the death time; the open next life is untouched';
END $$;

-- gus: the backfill order. A file's death is written BEFORE its samples (the trigger
-- finds no life), and the sample after the death shows no drop at all: the stored
-- death alone ends life 1 at the death, with the death's hours.
INSERT INTO aurora.deaths (server_id, username, x, y, z, t, src, hours_survived, world_id)
VALUES ('test-s', 'gus', 5, 5, 0, t54.ts(3), 'isdead', 2.5, 'w2');
SET LOCAL ROLE service_role;
DO $$
BEGIN
  PERFORM aurora.observe_lives('test-s', 'w2', jsonb_build_array(
    t54.s('gus', 0, 0, 1), t54.s('gus', 2, 2, 2), t54.s('gus', 4, 2, 3)));
  IF t54.lives('test-s', 'gus') <> '1:2:2.5:3.0:2.0:w2 2:2:3:-:4.0:w2' THEN
    RAISE EXCEPTION 'FAIL: a stored death does not end the life on replay: %', t54.lives('test-s', 'gus');
  END IF;
  -- The same samples again: nothing changes.
  PERFORM aurora.observe_lives('test-s', 'w2', jsonb_build_array(
    t54.s('gus', 0, 0, 1), t54.s('gus', 2, 2, 2), t54.s('gus', 4, 2, 3)));
  IF t54.lives('test-s', 'gus') <> '1:2:2.5:3.0:2.0:w2 2:2:3:-:4.0:w2' THEN
    RAISE EXCEPTION 'FAIL: replaying the samples changed gus: %', t54.lives('test-s', 'gus');
  END IF;
  RAISE NOTICE 'PASS lives: a death stored before its samples (the backfill order) ends the life at the death; a second replay changes nothing';
END $$;
RESET ROLE;

-- ============================================================================
-- 3. THE TWO WORLDS
-- ============================================================================

SET LOCAL ROLE service_role;
DO $$
BEGIN
  -- bob's old-world life: huge numbers, never a current record.
  PERFORM aurora.observe_lives('test-s', 'w1', jsonb_build_array(t54.s('bob', -100, 999, 999)));
  -- bob in the current world with HIGHER zk and hours (no drop at all): still a new
  -- life, because a life is one world.
  PERFORM aurora.observe_lives('test-s', 'w2', jsonb_build_array(t54.s('bob', 9, 1000, 1000)));
  IF t54.lives('test-s', 'bob') <> '1:999:999:9.0:-100.0:w1 2:1000:1000:-:9.0:w2' THEN
    RAISE EXCEPTION 'FAIL: world change: %', t54.lives('test-s', 'bob');
  END IF;
  -- A NULL p_world means the server's current world.
  PERFORM aurora.observe_lives('test-s', NULL, jsonb_build_array(t54.s('bob', 10, 0, 0.1)));
  IF t54.lives('test-s', 'bob') <> '1:999:999:9.0:-100.0:w1 2:1000:1000:10.0:9.0:w2 3:0:0.1:-:-:w2' THEN
    RAISE EXCEPTION 'FAIL: NULL p_world: %', t54.lives('test-s', 'bob');
  END IF;
  RAISE NOTICE 'PASS lives: a sample in another world closes the open life and opens the next; NULL p_world is the current world';
END $$;
RESET ROLE;
-- bob's w2 lives are removed again: the old world (w1) is his only record.
DELETE FROM aurora.lives WHERE server_id = 'test-s' AND username = 'bob' AND world_id = 'w2';
UPDATE aurora.lives SET ended_at = t54.ts(-50) WHERE server_id = 'test-s' AND username = 'bob';
INSERT INTO aurora.deaths (server_id, username, x, y, z, t, src, hours_survived, world_id)
VALUES ('test-s', 'bob', 1, 1, 0, t54.ts(-50), 'isdead', 999, 'w1');
INSERT INTO aurora.kill_events (server_id, world_id, username, x, y, z, t) VALUES
  ('test-s', 'w1', 'bob', 1, 1, 0, t54.ts(-99));
-- An untagged kill row is stamped with the current world.
INSERT INTO aurora.kill_events (server_id, world_id, username, x, y, z, t) VALUES
  ('test-s', NULL, 'alice', 300, 400, 0, t54.ts(0.5));
DO $$
BEGIN
  IF (SELECT world_id FROM aurora.kill_events WHERE server_id = 'test-s' AND username = 'alice') IS DISTINCT FROM 'w2' THEN
    RAISE EXCEPTION 'FAIL: an untagged kill_events row is not stamped with the current world';
  END IF;
  -- The unique key: the same kill twice is one row.
  INSERT INTO aurora.kill_events (server_id, world_id, username, x, y, z, t) VALUES
    ('test-s', 'w2', 'alice', 300, 400, 0, t54.ts(0.5))
  ON CONFLICT (server_id, username, t, x, y) DO NOTHING;
  IF (SELECT count(*) FROM aurora.kill_events WHERE server_id = 'test-s' AND username = 'alice') <> 1 THEN
    RAISE EXCEPTION 'FAIL: a duplicate kill event was stored';
  END IF;
  RAISE NOTICE 'PASS kill_events: an untagged row gets the current world; the unique key holds a replay to one row';
END $$;

-- ============================================================================
-- 4. FACTIONS
-- ============================================================================

SET LOCAL ROLE service_role;
DO $$
DECLARE
  n int;
BEGIN
  n := aurora.replace_factions('test-s', 'w2', '[
      {"name":"Bears","tag":"","owner":"kim","members":["kim","lou"]},
      {"name":"Wolves","tag":"WLF","owner":"zed","members":["abe","mia","zed"]},
      {"name":"Gone","tag":"G","owner":"x","members":["x"]}]'::jsonb, t54.ts(0));
  IF n <> 3 OR (SELECT count(*) FROM aurora.factions WHERE server_id = 'test-s') <> 3 THEN
    RAISE EXCEPTION 'FAIL: the first list wrote % rows', n;
  END IF;
  IF (SELECT tag FROM aurora.factions WHERE server_id = 'test-s' AND name = 'Bears') IS NOT NULL THEN
    RAISE EXCEPTION 'FAIL: an empty tag is not NULL';
  END IF;
  -- The second list drops Gone: it is deleted.
  PERFORM aurora.replace_factions('test-s', 'w2', '[
      {"name":"Bears","tag":"","owner":"kim","members":["kim","lou"]},
      {"name":"Wolves","tag":"WLF","owner":"zed","members":["abe","mia","zed"]}]'::jsonb, t54.ts(10));
  IF (SELECT string_agg(name, ',' ORDER BY name) FROM aurora.factions WHERE server_id = 'test-s') <> 'Bears,Wolves' THEN
    RAISE EXCEPTION 'FAIL: replace_factions kept a stale row: %',
      (SELECT string_agg(name, ',' ORDER BY name) FROM aurora.factions WHERE server_id = 'test-s');
  END IF;
  -- An empty list: every faction disbanded.
  PERFORM aurora.replace_factions('test-s', 'w2', '[]'::jsonb, t54.ts(20));
  IF EXISTS (SELECT 1 FROM aurora.factions WHERE server_id = 'test-s') THEN
    RAISE EXCEPTION 'FAIL: an empty list did not delete every faction';
  END IF;
  -- The fixture for the records: Owls' owner is not in its member list (counted once).
  PERFORM aurora.replace_factions('test-s', 'w2', '[
      {"name":"Bears","tag":"","owner":"kim","members":["kim","lou"]},
      {"name":"Wolves","tag":"WLF","owner":"zed","members":["abe","mia","zed"]},
      {"name":"Owls","tag":"OWL","owner":"ann","members":["bo","cy"]}]'::jsonb, t54.ts(30));
  IF (SELECT count(*) FROM aurora.factions WHERE server_id = 'test-s' AND world_id = 'w2' AND seen_at = t54.ts(30)) <> 3 THEN
    RAISE EXCEPTION 'FAIL: the fixture list';
  END IF;
  RAISE NOTICE 'PASS replace_factions: full-list upsert, stale rows deleted, an empty list deletes all, empty tag is NULL';
END $$;
RESET ROLE;
-- The old world's giant faction (seen in the future so no replace removes it).
INSERT INTO aurora.factions (server_id, world_id, name, tag, owner, members, seen_at) VALUES
  ('test-s', 'w1', 'Ancients', 'OLD', 'bob', ARRAY['a','b','c','d','e','f','g','h','i','bob'], t54.ts(100000));

-- ============================================================================
-- 5. THE RECORD FIXTURE (current world w2)
-- ============================================================================
-- alice: lives 5 + 2 + 4 + 0 = 11 kills; life 3 lasted 9 hours (dead).
-- carol: one open life, 6 kills at her first sample (minute 0), 2 hours.
-- aaron: one life of 6 kills and 9 hours that started LATER than carol's and alice's
--        life 3: the ties go to the earlier start, though 'aaron' sorts first.
-- erin:  lives 5 + 6 = 11 kills, the season tie with alice: the name decides (alice).
-- fay:   the earliest current-world death (minute 1).

SET LOCAL ROLE service_role;
DO $$
BEGIN
  PERFORM aurora.observe_lives('test-s', 'w2', jsonb_build_array(
    t54.s('carol', 0, 6, 2),
    t54.s('aaron', 8, 6, 9),
    t54.s('erin', 11, 5, 1),
    t54.s('erin', 12, 6, 0.1)));
  IF t54.lives('test-s', 'erin') <> '1:5:1:12.0:11.0:w2 2:6:0.1:-:12.0:w2' THEN
    RAISE EXCEPTION 'FAIL: erin fixture: %', t54.lives('test-s', 'erin');
  END IF;
END $$;
RESET ROLE;
-- A later kill event for carol; alice's (minute 0.5) stays the first.
INSERT INTO aurora.kill_events (server_id, world_id, username, x, y, z, t) VALUES
  ('test-s', 'w2', 'carol', 700, 800, 0, t54.ts(2));

-- ============================================================================
-- 6. season_records (as anon)
-- ============================================================================

SET LOCAL ROLE anon;
SELECT set_config('request.jwt.claims', '', TRUE);
DO $$
DECLARE
  j jsonb := aurora.season_records('test-s');
  k text;
BEGIN
  FOREACH k IN ARRAY ARRAY['world_seq', 'world_started_at', 'first_death', 'first_kill', 'most_kills_season',
                           'most_kills_one_life', 'longest_life', 'biggest_faction'] LOOP
    IF NOT j ? k THEN RAISE EXCEPTION 'FAIL: key % missing in %', k, j; END IF;
  END LOOP;
  IF (j->>'world_seq')::int <> 2 OR (j->>'world_started_at')::timestamptz <> TIMESTAMPTZ '2026-09-30 00:00:00+00' THEN
    RAISE EXCEPTION 'FAIL: world: %', j;
  END IF;
  IF j->'first_death' <> jsonb_build_object('name', 'Fay', 't', t54.ts(1), 'x', 111, 'y', 222, 'hours_survived', 1.5) THEN
    RAISE EXCEPTION 'FAIL: first_death %', j->'first_death';
  END IF;
  IF j->'first_kill' <> jsonb_build_object('name', 'Alice', 't', t54.ts(0.5), 'x', 300, 'y', 400) THEN
    RAISE EXCEPTION 'FAIL: first_kill %', j->'first_kill';
  END IF;
  IF j->'most_kills_season' <> '{"name":"Alice","kills":11}'::jsonb THEN
    RAISE EXCEPTION 'FAIL: most_kills_season %', j->'most_kills_season';
  END IF;
  IF j->'most_kills_one_life' <> '{"name":"carol","kills":6,"life_no":1,"alive":true}'::jsonb THEN
    RAISE EXCEPTION 'FAIL: most_kills_one_life %', j->'most_kills_one_life';
  END IF;
  IF j->'longest_life' <> jsonb_build_object('name', 'Alice', 'hours', 9.0, 'alive', false, 'started_at', t54.ts(5)) THEN
    RAISE EXCEPTION 'FAIL: longest_life %', j->'longest_life';
  END IF;
  IF j->'biggest_faction' <> '{"name":"Owls","tag":"OWL","owner_name":"ann","members":3}'::jsonb THEN
    RAISE EXCEPTION 'FAIL: biggest_faction % (Owls 3 and Wolves 3 tie; the name decides; owners counted once)', j->'biggest_faction';
  END IF;
  IF j::text LIKE '%bob%' OR j::text LIKE '%Bob%' OR j::text LIKE '%Ancients%' OR j::text LIKE '%999%' THEN
    RAISE EXCEPTION 'FAIL: an old-world holder leaks: %', j;
  END IF;
  IF j::text LIKE '%lou%' OR j::text LIKE '%"bo"%' THEN
    RAISE EXCEPTION 'FAIL: faction members leak: %', j;
  END IF;
  RAISE NOTICE 'PASS season_records: every key, the current world''s holders only, ties (earlier start, then name; faction by name), owner counted once, no member names';
END $$;

DO $$
DECLARE
  tb text;
  ok boolean;
BEGIN
  FOREACH tb IN ARRAY ARRAY['aurora.kill_events', 'aurora.lives', 'aurora.factions'] LOOP
    ok := FALSE;
    BEGIN
      EXECUTE 'SELECT count(*) FROM ' || tb;
    EXCEPTION WHEN insufficient_privilege THEN ok := TRUE;
    END;
    IF NOT ok THEN RAISE EXCEPTION 'FAIL: anon can read %', tb; END IF;
  END LOOP;
  ok := FALSE;
  BEGIN
    PERFORM aurora.observe_lives('test-s', 'w2', jsonb_build_array(t54.s('alice', 50, 0, 0)));
  EXCEPTION WHEN insufficient_privilege THEN ok := TRUE;
  END;
  IF NOT ok THEN RAISE EXCEPTION 'FAIL: anon can call observe_lives'; END IF;
  RAISE NOTICE 'PASS anon: season_records answers, the three tables and observe_lives refuse';
END $$;
RESET ROLE;

-- The first kill falls back to the zk counter when there is no kill event.
DELETE FROM aurora.kill_events WHERE server_id = 'test-s' AND world_id = 'w2';
SET LOCAL ROLE anon;
DO $$
DECLARE
  j jsonb := aurora.season_records('test-s');
BEGIN
  IF j->'first_kill' <> jsonb_build_object('name', 'carol', 't', t54.ts(0), 'x', NULL, 'y', NULL) THEN
    RAISE EXCEPTION 'FAIL: first_kill from lives %', j->'first_kill';
  END IF;
  RAISE NOTICE 'PASS season_records: without a kill event, first_kill is the earliest first_kill_at with x, y null';
END $$;
RESET ROLE;

-- carol's character is dead (players.is_dead) while her life is still open: not alive.
UPDATE aurora.players SET is_dead = TRUE WHERE server_id = 'test-s' AND username = 'carol';
DO $$
BEGIN
  IF (aurora.season_records('test-s')->'most_kills_one_life'->>'alive')::boolean IS DISTINCT FROM FALSE THEN
    RAISE EXCEPTION 'FAIL: alive ignores players.is_dead';
  END IF;
  RAISE NOTICE 'PASS season_records: alive needs an open life AND players.is_dead not true';
END $$;

-- An empty server and an unknown server: every key present, every value null.
DO $$
DECLARE
  j jsonb;
  s text;
BEGIN
  FOREACH s IN ARRAY ARRAY['test-s2', 'no-such-server'] LOOP
    j := aurora.season_records(s);
    IF s = 'test-s2' THEN j := j - 'world_seq' - 'world_started_at'; END IF;
    -- 055: every_town is always an object, with an empty finisher list when no one has finished.
    IF j->'every_town' IS DISTINCT FROM jsonb_build_object('towns', 13, 'finishers', '[]'::jsonb) THEN
      RAISE EXCEPTION 'FAIL: empty server % every_town %', s, j->'every_town';
    END IF;
    j := j - 'every_town';
    -- 034's eight keys must all be there; later migrations may add more (042 adds four and
    -- pins them in aurora_skill_records.sql).
    IF (SELECT count(*) FROM jsonb_each(j) e WHERE e.value <> 'null'::jsonb) <> 0
       OR (s = 'no-such-server' AND NOT (j ?& ARRAY['world_seq', 'world_started_at', 'first_death', 'first_kill',
                                                    'most_kills_season', 'most_kills_one_life', 'longest_life',
                                                    'biggest_faction'])) THEN
      RAISE EXCEPTION 'FAIL: empty server % gives %', s, j;
    END IF;
  END LOOP;
  RAISE NOTICE 'PASS season_records: a server with no records gives every key as null';
END $$;

-- ============================================================================
-- 7. ADMIN READS
-- ============================================================================

INSERT INTO aurora.kill_events (server_id, world_id, username, x, y, z, t) VALUES
  ('test-s', 'w2', 'carol', 1, 2, 0, t54.ts(40)),
  ('test-s', 'w2', 'carol', 3, 4, 0, t54.ts(41));

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"eeeeeeee-0000-4000-8000-000000000001","role":"authenticated"}', TRUE);
DO $$
BEGIN
  IF (SELECT count(*) FROM aurora.kill_events_admin('test-s')) <> 0
     OR (SELECT count(*) FROM aurora.lives_admin('test-s')) <> 0
     OR (SELECT count(*) FROM aurora.factions_admin('test-s')) <> 0 THEN
    RAISE EXCEPTION 'FAIL: a member reads the admin functions';
  END IF;
  RAISE NOTICE 'PASS admin reads: a member gets zero rows';
END $$;
SELECT set_config('request.jwt.claims', '{"sub":"eeeeeeee-0000-4000-8000-000000000002","role":"authenticated"}', TRUE);
DO $$
BEGIN
  IF (SELECT count(*) FROM aurora.kill_events_admin('test-s')) <> 2
     OR (SELECT count(*) FROM aurora.kill_events_admin('test-s', 1)) <> 1
     OR (SELECT t FROM aurora.kill_events_admin('test-s', 1)) <> t54.ts(41) THEN
    RAISE EXCEPTION 'FAIL: kill_events_admin (current world, newest first, limit)';
  END IF;
  -- alice 4, carol 1, fay 2, gus 2, aaron 1, erin 2; bob's w1 life is history.
  IF (SELECT count(*) FROM aurora.lives_admin('test-s')) <> 12
     OR EXISTS (SELECT 1 FROM aurora.lives_admin('test-s') WHERE username = 'bob') THEN
    RAISE EXCEPTION 'FAIL: lives_admin % rows', (SELECT count(*) FROM aurora.lives_admin('test-s'));
  END IF;
  IF (SELECT string_agg(name, ',' ORDER BY name) FROM aurora.factions_admin('test-s')) <> 'Bears,Owls,Wolves'
     OR (SELECT members FROM aurora.factions_admin('test-s') WHERE name = 'Wolves') <> ARRAY['abe','mia','zed'] THEN
    RAISE EXCEPTION 'FAIL: factions_admin';
  END IF;
  RAISE NOTICE 'PASS admin reads: kill events (limit, newest first), lives and factions of the current world only';
END $$;
RESET ROLE;

-- ============================================================================
-- 8. UNDO: rows of a voided world follow the world the undo reopens
-- ============================================================================

INSERT INTO aurora.lives (server_id, world_id, username, life_no, started_at, kills, hours) VALUES
  ('test-s2', 'w2', 'zed', 1, NOW(), 3, 1);
INSERT INTO aurora.kill_events (server_id, world_id, username, x, y, z, t) VALUES
  ('test-s2', 'w2', 'zed', 1, 1, 0, NOW());
INSERT INTO aurora.factions (server_id, world_id, name, owner, members, seen_at) VALUES
  ('test-s2', 'w2', 'Zeds', 'zed', ARRAY['zed'], NOW());
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"eeeeeeee-0000-4000-8000-000000000002","role":"authenticated"}', TRUE);
SELECT aurora.undo_new_world('test-s2');
RESET ROLE;
DO $$
BEGIN
  IF (SELECT current_world_id FROM aurora.servers WHERE id = 'test-s2') <> 'w1'
     OR (SELECT world_id FROM aurora.lives WHERE server_id = 'test-s2') <> 'w1'
     OR (SELECT world_id FROM aurora.kill_events WHERE server_id = 'test-s2') <> 'w1'
     OR (SELECT world_id FROM aurora.factions WHERE server_id = 'test-s2') <> 'w1' THEN
    RAISE EXCEPTION 'FAIL: undo left season rows in the voided world';
  END IF;
  IF (aurora.season_records('test-s2')->'most_kills_one_life'->>'kills')::int IS DISTINCT FROM 3 THEN
    RAISE EXCEPTION 'FAIL: after undo the records lost the moved life';
  END IF;
  IF EXISTS (SELECT 1 FROM aurora.lives WHERE server_id = 'test-s' AND world_id NOT IN ('w1', 'w2')) THEN
    RAISE EXCEPTION 'FAIL: the undo touched the other server';
  END IF;
  RAISE NOTICE 'PASS undo_new_world: kill events, lives and factions of the voided world move to the reopened world';
END $$;

-- ============================================================================
-- 9. LEDGER RECORDS (migration 055): six "most" awards and the every-town list
-- ============================================================================
-- Times are hours after the Season 2 launch (aurora.ledger_launch(), 2026-12-19 17:00 UTC).
-- Everything goes in through aurora.ledger_apply, as the ingest does. Server 'test-s' world w2
-- started in September, so the launch instant is the floor there: bob's rows before it hold huge
-- counters and every town, and must change nothing.

CREATE FUNCTION t54.lrow(p_file TEXT, p_off BIGINT, p_user TEXT, p_t TIMESTAMPTZ, p_drive BIGINT, p_fish INT,
                         p_hunted INT, p_forage INT, p_active INT, p_healed INT, p_towns TEXT[])
RETURNS JSONB LANGUAGE sql IMMUTABLE AS $$
  SELECT jsonb_build_object('file_name', p_file, 'line_offset', p_off, 'username', p_user, 't', p_t,
                            'drive_m', p_drive, 'fish', p_fish, 'hunted', p_hunted, 'forage', p_forage,
                            'active_s', p_active, 'healed', p_healed, 'towns', to_jsonb(p_towns));
$$;
GRANT EXECUTE ON FUNCTION t54.lrow(TEXT, BIGINT, TEXT, TIMESTAMPTZ, BIGINT, INT, INT, INT, INT, INT, TEXT[]) TO anon, authenticated, service_role;

CREATE TEMP TABLE t55_rows AS
SELECT jsonb_build_array(
    -- alice: three towns, fish 5 (ties carol), the most forage
    t54.lrow('L1',   0, 'alice', aurora.ledger_launch() + INTERVAL '1 hour', 1000, 2, 0, 5, 300, 1, ARRAY['Muldraugh', 'Louisville']),
    t54.lrow('L1', 100, 'alice', aurora.ledger_launch() + INTERVAL '2 hours', 2000, 3, 0, 0, 600, 0, ARRAY['March Ridge', 'Louisville']),
    -- carol (display name '' -> the username): fish 5 ties alice, time 1000 beats alice's 900
    t54.lrow('L1', 200, 'carol', aurora.ledger_launch() + INTERVAL '1 hour', 500, 5, 0, 0, 1000, 0, ARRAY[]::TEXT[]),
    -- bob: BEFORE the launch, huge, every town: stored raw but never counted. At the instant itself: counts.
    t54.lrow('L1', 300, 'bob', aurora.ledger_launch() - INTERVAL '1 hour', 99999, 99, 99, 99, 99999, 99, aurora.ledger_towns()),
    t54.lrow('L1', 400, 'bob', aurora.ledger_launch(), 10, 0, 0, 0, 0, 7, ARRAY[]::TEXT[]),
    -- fay: 12 towns, then the 13th two hours later; the wilds and an unknown name are never towns
    t54.lrow('L2',   0, 'fay', aurora.ledger_launch() + INTERVAL '3 hours', 0, 0, 2, 0, 60, 0,
             (aurora.ledger_towns())[1:12] || ARRAY['The wilds', 'Atlantis']),
    t54.lrow('L2', 100, 'fay', aurora.ledger_launch() + INTERVAL '5 hours', 0, 0, 0, 0, 60, 0,
             ARRAY[(aurora.ledger_towns())[13], 'Muldraugh']),
    -- zed (no players row): every town in one line, before fay's last one
    t54.lrow('L2', 200, 'zed', aurora.ledger_launch() + INTERVAL '4 hours', 0, 0, 0, 0, 30, 0, aurora.ledger_towns())
  ) AS rows;

DO $$
DECLARE
  all13 TEXT[] := aurora.ledger_towns();
  a JSONB;
BEGIN
  IF aurora.ledger_launch() <> TIMESTAMPTZ '2026-12-19 17:00:00+00' THEN RAISE EXCEPTION 'FAIL: launch instant'; END IF;
  IF cardinality(all13) <> 13 OR 'The wilds' = ANY (all13) THEN RAISE EXCEPTION 'FAIL: town list %', all13; END IF;

  a := aurora.ledger_apply('test-s', (SELECT rows FROM t55_rows));
  -- 8 new lines, 7 counted: bob's pre-launch line is kept raw and adds nothing.
  IF a IS DISTINCT FROM jsonb_build_object('new', 8, 'counted', 7) THEN RAISE EXCEPTION 'FAIL: first apply %', a; END IF;
  -- Another server must never leak in.
  PERFORM aurora.ledger_apply('test-s2', jsonb_build_array(
    t54.lrow('L1', 0, 'mallory', aurora.ledger_launch() + INTERVAL '1 hour', 888888, 888, 888, 888, 888888, 888, aurora.ledger_towns())));
  RAISE NOTICE 'PASS ledger_apply: new rows stored, only those at or after the floor counted';
END $$;

DO $$
DECLARE
  j JSONB := aurora.season_records('test-s');
  k TEXT;
BEGIN
  -- Every old key is still there, and every new one is present.
  FOREACH k IN ARRAY ARRAY[
    'world_seq', 'world_started_at', 'first_death', 'first_kill', 'most_kills_season', 'most_kills_one_life',
    'most_kills_alive', 'longest_life', 'longest_life_alive', 'most_skills_one_life', 'most_skills_alive', 'biggest_faction',
    'most_distance_driven', 'most_fish_caught', 'most_animals_hunted', 'most_foraging_finds', 'most_time_played',
    'most_injuries_healed', 'every_town'] LOOP
    IF NOT (j ? k) THEN RAISE EXCEPTION 'FAIL: season_records lost or lacks key %', k; END IF;
  END LOOP;
  IF j->'first_death'->>'name' IS DISTINCT FROM 'Fay' THEN RAISE EXCEPTION 'FAIL: an old key changed: %', j->'first_death'; END IF;

  IF j->'most_distance_driven' IS DISTINCT FROM jsonb_build_object('name', 'Alice', 'meters', 3000) THEN
    RAISE EXCEPTION 'FAIL: most_distance_driven %', j->'most_distance_driven';
  END IF;
  -- Fish: alice 5 and carol 5 tie; the username that sorts first wins.
  IF j->'most_fish_caught' IS DISTINCT FROM jsonb_build_object('name', 'Alice', 'count', 5) THEN
    RAISE EXCEPTION 'FAIL: most_fish_caught %', j->'most_fish_caught';
  END IF;
  IF j->'most_animals_hunted' IS DISTINCT FROM jsonb_build_object('name', 'Fay', 'count', 2) THEN
    RAISE EXCEPTION 'FAIL: most_animals_hunted %', j->'most_animals_hunted';
  END IF;
  IF j->'most_foraging_finds' IS DISTINCT FROM jsonb_build_object('name', 'Alice', 'count', 5) THEN
    RAISE EXCEPTION 'FAIL: most_foraging_finds %', j->'most_foraging_finds';
  END IF;
  -- Time: carol 1000 s beats alice 900 s; a blank display name falls back to the username.
  IF j->'most_time_played' IS DISTINCT FROM jsonb_build_object('name', 'carol', 'seconds', 1000) THEN
    RAISE EXCEPTION 'FAIL: most_time_played %', j->'most_time_played';
  END IF;
  IF j->'most_injuries_healed' IS DISTINCT FROM jsonb_build_object('name', 'Bob', 'count', 7) THEN
    RAISE EXCEPTION 'FAIL: most_injuries_healed %', j->'most_injuries_healed';
  END IF;
  RAISE NOTICE 'PASS ledger awards: sums per player, launch floor (before ignored, at counts), ties by username, display-name fallback, other server and old keys untouched';

  IF (j->'every_town'->>'towns')::int <> 13 THEN RAISE EXCEPTION 'FAIL: towns %', j->'every_town'; END IF;
  IF (SELECT jsonb_agg(f->>'name') FROM jsonb_array_elements(j->'every_town'->'finishers') f) IS DISTINCT FROM '["zed", "Fay"]'::jsonb THEN
    RAISE EXCEPTION 'FAIL: every_town finishers %', j->'every_town'->'finishers';
  END IF;
  IF (j->'every_town'->'finishers'->0->>'t')::timestamptz <> aurora.ledger_launch() + INTERVAL '4 hours'
     OR (j->'every_town'->'finishers'->1->>'t')::timestamptz <> aurora.ledger_launch() + INTERVAL '5 hours' THEN
    RAISE EXCEPTION 'FAIL: finish times %', j->'every_town'->'finishers';
  END IF;
  RAISE NOTICE 'PASS every town: finishers earliest first, the finish is the line that completed the set, partial players, the wilds, unknown names and pre-launch rows out';
END $$;

-- Replay: the same lines again change nothing; a batch of old and new lines adds only the new.
DO $$
DECLARE
  before_totals JSONB := (SELECT jsonb_agg(to_jsonb(g) ORDER BY g.username) FROM aurora.ledger_totals g WHERE g.server_id = 'test-s');
  a JSONB;
BEGIN
  a := aurora.ledger_apply('test-s', (SELECT rows FROM t55_rows));
  IF a IS DISTINCT FROM jsonb_build_object('new', 0, 'counted', 0) THEN RAISE EXCEPTION 'FAIL: replay %', a; END IF;
  a := aurora.ledger_apply('test-s', (SELECT rows FROM t55_rows) ||
        jsonb_build_array(t54.lrow('L2', 300, 'alice', aurora.ledger_launch() + INTERVAL '6 hours', 0, 0, 0, 0, 0, 0, ARRAY['Echo Creek'])));
  IF a IS DISTINCT FROM jsonb_build_object('new', 1, 'counted', 1) THEN RAISE EXCEPTION 'FAIL: partial replay %', a; END IF;
  DELETE FROM aurora.ledger_sums WHERE server_id = 'test-s' AND file_name = 'L2' AND line_offset = 300;
  -- The totals still equal the first apply plus alice's one town (no counters changed).
  IF (SELECT jsonb_agg(to_jsonb(g) - 'towns_done_at' ORDER BY g.username) FROM aurora.ledger_totals g WHERE g.server_id = 'test-s')
     IS DISTINCT FROM (SELECT jsonb_agg(e - 'towns_done_at' ORDER BY e->>'username') FROM jsonb_array_elements(before_totals) e) THEN
    RAISE EXCEPTION 'FAIL: a replay changed a total';
  END IF;
  DELETE FROM aurora.ledger_town_visits WHERE server_id = 'test-s' AND username = 'alice' AND town = 'Echo Creek';
  RAISE NOTICE 'PASS replay: a second copy of any line adds nothing to the raw rows or the totals';
END $$;

-- The incremental totals equal a rebuild from the raw rows.
DO $$
DECLARE
  inc JSONB := (SELECT jsonb_agg(to_jsonb(g) ORDER BY g.username) FROM aurora.ledger_totals g WHERE g.server_id = 'test-s' AND g.world_id = 'w2');
  reb JSONB;
BEGIN
  PERFORM aurora.ledger_rebuild('test-s');
  reb := (SELECT jsonb_agg(to_jsonb(g) ORDER BY g.username) FROM aurora.ledger_totals g WHERE g.server_id = 'test-s' AND g.world_id = 'w2');
  IF inc IS DISTINCT FROM reb THEN RAISE EXCEPTION 'FAIL: rebuild differs from the incremental totals: % vs %', inc, reb; END IF;
  RAISE NOTICE 'PASS ledger_rebuild equals the incremental totals';
END $$;

-- The public call never reads the raw table: with ledger_sums out of the way it answers the same.
ALTER TABLE aurora.ledger_sums RENAME TO ledger_sums_away;
DO $$
BEGIN
  IF aurora.season_records('test-s')->'most_distance_driven' IS DISTINCT FROM jsonb_build_object('name', 'Alice', 'meters', 3000)
     OR jsonb_array_length(aurora.season_records('test-s')->'every_town'->'finishers') <> 2 THEN
    RAISE EXCEPTION 'FAIL: season_records needs ledger_sums';
  END IF;
  RAISE NOTICE 'PASS cost: season_records reads ledger_totals only, never the raw rows';
END $$;
ALTER TABLE aurora.ledger_sums_away RENAME TO ledger_sums;

-- A wipe: a later current world starts every total from zero by itself, even for a late line.
INSERT INTO aurora.servers (id, name, first_seen, last_seen) VALUES
  ('test-s3', 'Wipe Test Server', TIMESTAMPTZ '2026-01-01 00:00:00+00', NOW());
INSERT INTO aurora.worlds (server_id, world_id, seq, status, detected_by, started_at, ended_at) VALUES
  ('test-s3', 'wa', 1, 'current', 'migration', TIMESTAMPTZ '2026-12-01 00:00:00+00', NULL);
UPDATE aurora.servers SET current_world_id = 'wa' WHERE id = 'test-s3';
SELECT aurora.ledger_apply('test-s3', jsonb_build_array(
  t54.lrow('L1', 0, 'old', aurora.ledger_launch() + INTERVAL '1 day', 5000, 50, 0, 0, 0, 0, aurora.ledger_towns())));
UPDATE aurora.worlds SET status = 'ended', ended_at = aurora.ledger_launch() + INTERVAL '2 days' WHERE server_id = 'test-s3' AND world_id = 'wa';
INSERT INTO aurora.worlds (server_id, world_id, seq, status, detected_by, started_at, ended_at) VALUES
  ('test-s3', 'wb', 2, 'current', 'exporter', aurora.ledger_launch() + INTERVAL '2 days', NULL);
UPDATE aurora.servers SET current_world_id = 'wb' WHERE id = 'test-s3';
-- A late line from before the wipe, read after it, and a line from the new world.
SELECT aurora.ledger_apply('test-s3', jsonb_build_array(
  t54.lrow('L1', 100, 'late', aurora.ledger_launch() + INTERVAL '36 hours', 777, 7, 0, 0, 0, 0, ARRAY[]::TEXT[]),
  t54.lrow('L1', 200, 'new',  aurora.ledger_launch() + INTERVAL '3 days', 1, 1, 0, 0, 0, 0, ARRAY[]::TEXT[])));

DO $$
DECLARE
  j JSONB := aurora.season_records('test-s3');
BEGIN
  IF j->'most_distance_driven' IS DISTINCT FROM jsonb_build_object('name', 'new', 'meters', 1)
     OR j->'most_fish_caught' IS DISTINCT FROM jsonb_build_object('name', 'new', 'count', 1)
     OR jsonb_array_length(j->'every_town'->'finishers') <> 0 THEN
    RAISE EXCEPTION 'FAIL: a wipe did not start the Ledger totals from zero: %', j;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM aurora.ledger_totals WHERE server_id = 'test-s3' AND world_id = 'wa' AND username = 'old' AND fish = 50) THEN
    RAISE EXCEPTION 'FAIL: the old world''s totals were touched';
  END IF;
  RAISE NOTICE 'PASS wipe: only lines at or after the current world''s start count; the old world''s totals stay';
END $$;

-- After an undo reopens the older world, a rebuild brings back its totals (and its late line).
UPDATE aurora.servers SET current_world_id = 'wa' WHERE id = 'test-s3';
UPDATE aurora.worlds SET status = 'void' WHERE server_id = 'test-s3' AND world_id = 'wb';
UPDATE aurora.worlds SET status = 'current', ended_at = NULL WHERE server_id = 'test-s3' AND world_id = 'wa';
SELECT aurora.ledger_rebuild('test-s3');
DO $$
DECLARE
  j JSONB := aurora.season_records('test-s3');
BEGIN
  IF j->'most_distance_driven' IS DISTINCT FROM jsonb_build_object('name', 'old', 'meters', 5000)
     OR jsonb_array_length(j->'every_town'->'finishers') <> 1 THEN
    RAISE EXCEPTION 'FAIL: rebuild after an undo: %', j;
  END IF;
  RAISE NOTICE 'PASS rebuild after an undo: the reopened world''s totals come back from the raw rows';
END $$;

-- An unknown server answers empty keys, never an error.
DO $$
DECLARE
  j JSONB := aurora.season_records('test-s-none');
BEGIN
  IF j->'most_fish_caught' IS DISTINCT FROM 'null'::jsonb OR jsonb_array_length(j->'every_town'->'finishers') <> 0 THEN
    RAISE EXCEPTION 'FAIL: unknown server %', j;
  END IF;
  RAISE NOTICE 'PASS an unknown server answers empty keys';
END $$;

-- Grants: clients read season_records() only. The tables and the helpers are closed.
DO $$
DECLARE
  r TEXT;
  t TEXT;
  f TEXT;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    FOREACH t IN ARRAY ARRAY['ledger_sums', 'ledger_cursor', 'ledger_totals', 'ledger_town_visits'] LOOP
      IF has_table_privilege(r, 'aurora.' || t, 'SELECT') OR has_table_privilege(r, 'aurora.' || t, 'INSERT')
         OR has_table_privilege(r, 'aurora.' || t, 'UPDATE') OR has_table_privilege(r, 'aurora.' || t, 'DELETE') THEN
        RAISE EXCEPTION 'FAIL: % can touch %', r, t;
      END IF;
    END LOOP;
    FOREACH f IN ARRAY ARRAY['aurora.ledger_records(text)', 'aurora.ledger_towns()', 'aurora.ledger_launch()',
                             'aurora.ledger_apply(text, jsonb)', 'aurora.ledger_rebuild(text)', 'aurora.ledger_floor(text)'] LOOP
      IF has_function_privilege(r, f, 'EXECUTE') THEN RAISE EXCEPTION 'FAIL: % can execute %', r, f; END IF;
      IF NOT has_function_privilege('service_role', f, 'EXECUTE') THEN RAISE EXCEPTION 'FAIL: service_role cannot execute %', f; END IF;
    END LOOP;
    IF NOT has_function_privilege(r, 'aurora.season_records(text)', 'EXECUTE') THEN
      RAISE EXCEPTION 'FAIL: % cannot execute season_records', r;
    END IF;
  END LOOP;
  FOREACH t IN ARRAY ARRAY['ledger_sums', 'ledger_cursor', 'ledger_totals', 'ledger_town_visits'] LOOP
    IF NOT has_table_privilege('service_role', 'aurora.' || t, 'INSERT') THEN RAISE EXCEPTION 'FAIL: service_role cannot write %', t; END IF;
    IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = ('aurora.' || t)::regclass) THEN
      RAISE EXCEPTION 'FAIL: row level security is off on %', t;
    END IF;
  END LOOP;
  RAISE NOTICE 'PASS grants: ledger tables and helpers closed to clients, season_records open, RLS on';
END $$;

-- The public answer carries display names and numbers only: no username that has a display name.
DO $$
BEGIN
  IF aurora.season_records('test-s')::text ~ '"(alice|bob|fay)"' THEN
    RAISE EXCEPTION 'FAIL: the public answer names a username that has a display name';
  END IF;
  RAISE NOTICE 'PASS privacy: the public answer shows display names only';
END $$;

DO $$ BEGIN RAISE NOTICE 'ALL SEASON RECORD TESTS PASSED'; END $$;

ROLLBACK;
