-- Migration 055: season records from the Ledger (distance, fish, hunting, foraging, time played,
--   injuries healed) and the "visited every town" list
-- Created: 2026-12-15
-- Description: the server mod OutcastLedger writes Logs/<stamp>_OutcastLedger.txt, one `M1 {json}`
--   line per record. Every 5 real minutes, on leave and on death it writes one `sum` line per
--   player with that window's counters (deltas). The ingest reads `sum` lines only and keeps just
--   the counters below; every other line kind in that file (it holds positions) is never read
--   into any table. Admin-only data stays admin-only.
--
-- What it adds:
--   aurora.ledger_sums    the raw record: one row per sum line (player, line time, drive_m (drv.m
--                         meters as driver), fish (world.fish), hunted (world.hunt), forage
--                         (world.forage), active_s (win - gap: the window's wall seconds minus
--                         frozen-server seconds; `sess` is the whole visit so far and must NOT be
--                         summed), healed (the sum of every value in `heal`), towns (the named
--                         towns whose `tw` counter was above 0 in the window)). Key (server_id,
--                         file_name, line_offset): a line is one byte position in one file.
--                         It is NOT pruned: it is the record that stops a replayed line (a lost
--                         cursor) from being counted twice, so deleting old rows would let an old
--                         replay count again; it is also what ledger_rebuild() recomputes from.
--                         It grows by about one small row per player per 5 minutes online.
--   aurora.ledger_totals  the season totals, one row per (server, world, player): the six
--                         counters summed, and towns_done_at, the time the player completed every
--                         named town (NULL until then). season_records() reads only this table,
--                         for the current world's rows, so an anonymous call costs a read of one
--                         world's players, never a scan of ledger_sums.
--   aurora.ledger_town_visits  each town's first-seen time per (server, world, player): what
--                         towns_done_at is computed from.
--   aurora.ledger_cursor  where the ingest stopped reading the Ledger file, one row per server.
--   aurora.ledger_apply(p_server, p_rows)  the ingest's one write (service_role). In ONE
--                         transaction it inserts the rows into ledger_sums, and adds to the
--                         totals only the rows whose insert was new: a replay changes nothing.
--                         A row counts only when its time is at or after the floor below.
--                         Returns {new, counted}.
--   aurora.ledger_rebuild(p_server)  recomputes the current world's totals from ledger_sums
--                         (service_role): run it after `undo_new_world` reopens an older world,
--                         or to prove the totals.
--   aurora.ledger_launch()  the Season 2 launch instant, 2026-12-19 17:00 UTC (web: season.ts).
--   aurora.ledger_towns()   the 13 named towns (8 towns and 5 spawn towns of the mod's
--                         LG_Towns.lua; "The wilds" and the named region are not towns).
--   aurora.ledger_records(p_server)  the new keys as one JSON object, from ledger_totals. Internal.
--   aurora.season_records  redefined whole (042's body, every key kept) and it gains, always
--                         present once this migration is applied:
--     most_distance_driven   {name, meters}     null when nobody has driven
--     most_fish_caught       {name, count}
--     most_animals_hunted    {name, count}
--     most_foraging_finds    {name, count}
--     most_time_played       {name, seconds}
--     most_injuries_healed   {name, count}
--     every_town             {towns, finishers: [{name, t}]}
--                            finishers: players with all `towns` named towns this season, earliest
--                            finisher first (t is the time of the line that completed their
--                            set), at most 200. [] when no one has finished.
--   Ties on a count: the username that sorts first.
--
-- Which lines count (the floor): a line is added to the totals only when its time is at or after
-- the CURRENT world's started_at and never before the Season 2 launch instant. Totals are kept
-- per world, so a wipe (a new current world) starts every total from zero by itself and the old
-- world's rows stay untouched. The world that is current at launch started before it, so the
-- launch instant is the floor there: what anyone (an admin testing, say) did before the launch
-- contributes nothing. The ingest drops those lines too; this floor is the second lock.
--
-- Known limits (owner review, 2026-12-15), left as they are:
--   * Play between a wipe and the moment the new world is registered (or approved) is not counted:
--     the floor is the world's started_at, which is when the ingest registered it.
--   * A window with no counters writes no line in the mod, so a player who did nothing countable
--     for 5 minutes adds no time played for that window.
--   * `undo_new_world` reopens an older world whose totals missed the lines applied while the
--     voided world was current: run aurora.ledger_rebuild('<server>') after an undo.
--
-- Nothing here is readable by clients: the tables have no grants and every function but
-- season_records is service_role only; the public reads season_records(), which shows display
-- names, never usernames beyond 034's fallback.
--
-- ORDER: after 042. The site and the ingest work before this is applied: the ingest skips the
-- Ledger (and does not move its cursor) while aurora.ledger_cursor or ledger_apply is missing, and
-- the site reads a missing key as "No one yet".
-- Safe to run twice. Run it as postgres (the SQL editor).

CREATE TABLE IF NOT EXISTS aurora.ledger_sums (
  server_id   TEXT NOT NULL REFERENCES aurora.servers(id) ON DELETE CASCADE,
  file_name   TEXT NOT NULL,
  line_offset BIGINT NOT NULL CHECK (line_offset >= 0),
  username    TEXT NOT NULL,
  t           TIMESTAMPTZ NOT NULL,
  drive_m     BIGINT NOT NULL DEFAULT 0 CHECK (drive_m >= 0),
  fish        INT NOT NULL DEFAULT 0 CHECK (fish >= 0),
  hunted      INT NOT NULL DEFAULT 0 CHECK (hunted >= 0),
  forage      INT NOT NULL DEFAULT 0 CHECK (forage >= 0),
  active_s    INT NOT NULL DEFAULT 0 CHECK (active_s >= 0),
  healed      INT NOT NULL DEFAULT 0 CHECK (healed >= 0),
  towns       TEXT[] NOT NULL DEFAULT '{}',
  PRIMARY KEY (server_id, file_name, line_offset)
);

CREATE INDEX IF NOT EXISTS ledger_sums_server_t_idx ON aurora.ledger_sums (server_id, t);

ALTER TABLE aurora.ledger_sums ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON aurora.ledger_sums FROM PUBLIC, anon, authenticated;
GRANT ALL ON aurora.ledger_sums TO service_role;

COMMENT ON TABLE aurora.ledger_sums IS
  'One row per OutcastLedger `sum` line (055): the raw record behind the season totals, nothing else from the Ledger file. The key is the line''s byte position in its file, so a replay is idempotent. Not pruned (it is the dedupe record). No client grant.';

CREATE TABLE IF NOT EXISTS aurora.ledger_totals (
  server_id     TEXT NOT NULL REFERENCES aurora.servers(id) ON DELETE CASCADE,
  world_id      TEXT NOT NULL DEFAULT '',
  username      TEXT NOT NULL,
  drive_m       BIGINT NOT NULL DEFAULT 0 CHECK (drive_m >= 0),
  fish          BIGINT NOT NULL DEFAULT 0 CHECK (fish >= 0),
  hunted        BIGINT NOT NULL DEFAULT 0 CHECK (hunted >= 0),
  forage        BIGINT NOT NULL DEFAULT 0 CHECK (forage >= 0),
  active_s      BIGINT NOT NULL DEFAULT 0 CHECK (active_s >= 0),
  healed        BIGINT NOT NULL DEFAULT 0 CHECK (healed >= 0),
  towns_done_at TIMESTAMPTZ NULL,
  PRIMARY KEY (server_id, world_id, username)
);

CREATE INDEX IF NOT EXISTS ledger_totals_done_idx ON aurora.ledger_totals (server_id, world_id, towns_done_at)
  WHERE towns_done_at IS NOT NULL;

ALTER TABLE aurora.ledger_totals ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON aurora.ledger_totals FROM PUBLIC, anon, authenticated;
GRANT ALL ON aurora.ledger_totals TO service_role;

COMMENT ON TABLE aurora.ledger_totals IS
  'Season totals per world and player (055), written only by ledger_apply and ledger_rebuild. world_id is the current world when the line was applied ('''' when the server had none). No client grant.';

CREATE TABLE IF NOT EXISTS aurora.ledger_town_visits (
  server_id TEXT NOT NULL REFERENCES aurora.servers(id) ON DELETE CASCADE,
  world_id  TEXT NOT NULL DEFAULT '',
  username  TEXT NOT NULL,
  town      TEXT NOT NULL,
  first_t   TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (server_id, world_id, username, town)
);

ALTER TABLE aurora.ledger_town_visits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON aurora.ledger_town_visits FROM PUBLIC, anon, authenticated;
GRANT ALL ON aurora.ledger_town_visits TO service_role;

COMMENT ON TABLE aurora.ledger_town_visits IS
  'The first time each player was seen in each named town this world (055). No client grant.';

CREATE TABLE IF NOT EXISTS aurora.ledger_cursor (
  server_id   TEXT PRIMARY KEY REFERENCES aurora.servers(id) ON DELETE CASCADE,
  file_name   TEXT NOT NULL,
  byte_offset BIGINT NOT NULL CHECK (byte_offset >= 0),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE aurora.ledger_cursor ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON aurora.ledger_cursor FROM PUBLIC, anon, authenticated;
GRANT ALL ON aurora.ledger_cursor TO service_role;

COMMENT ON TABLE aurora.ledger_cursor IS
  'Where the ingest stopped reading an OutcastLedger log file (055): the byte after the last complete line. No client grant.';

-- The two constants, as functions so the tests and the site can name them.
CREATE OR REPLACE FUNCTION aurora.ledger_launch()
RETURNS TIMESTAMPTZ
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$ SELECT TIMESTAMPTZ '2026-12-19 17:00:00+00' $$;

-- Keep in step with the mod's LG_Towns.lua (TOWNS, then SPAWN_TOWNS) and the site's LEDGER_TOWNS.
CREATE OR REPLACE FUNCTION aurora.ledger_towns()
RETURNS TEXT[]
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$ SELECT ARRAY[
  'Louisville', 'Muldraugh', 'March Ridge', 'Riverside', 'West Point', 'Jefferson', 'Rosewood', 'Valley Station',
  'Echo Creek', 'Irvington', 'Brandenburg', 'Ekron', 'Fallas Lake'
]::TEXT[] $$;

REVOKE ALL ON FUNCTION aurora.ledger_launch() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION aurora.ledger_towns() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION aurora.ledger_launch() TO service_role;
GRANT EXECUTE ON FUNCTION aurora.ledger_towns() TO service_role;

-- The floor for a server: its current world (or '') and the earliest time that counts.
CREATE OR REPLACE FUNCTION aurora.ledger_floor(p_server TEXT, OUT o_world TEXT, OUT o_floor TIMESTAMPTZ)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_started TIMESTAMPTZ;
BEGIN
  SELECT s.current_world_id INTO o_world FROM aurora.servers s WHERE s.id = p_server;
  IF o_world IS NOT NULL THEN
    SELECT w.started_at INTO v_started
      FROM aurora.worlds w
     WHERE w.server_id = p_server AND w.world_id = o_world;
  END IF;
  o_world := COALESCE(o_world, '');
  o_floor := GREATEST(COALESCE(v_started, aurora.ledger_launch()), aurora.ledger_launch());
END;
$$;

REVOKE ALL ON FUNCTION aurora.ledger_floor(TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION aurora.ledger_floor(TEXT) TO service_role;

-- Add one player's counted line to the totals (internal, called by ledger_apply).
CREATE OR REPLACE FUNCTION aurora.ledger_add(
  p_server TEXT, p_world TEXT, p_user TEXT, p_t TIMESTAMPTZ,
  p_drive BIGINT, p_fish BIGINT, p_hunted BIGINT, p_forage BIGINT, p_active BIGINT, p_healed BIGINT, p_towns TEXT[]
) RETURNS VOID
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_towns TEXT[] := aurora.ledger_towns();
  v_town  TEXT;
BEGIN
  INSERT INTO aurora.ledger_totals AS g (server_id, world_id, username, drive_m, fish, hunted, forage, active_s, healed)
  VALUES (p_server, p_world, p_user, p_drive, p_fish, p_hunted, p_forage, p_active, p_healed)
  ON CONFLICT (server_id, world_id, username) DO UPDATE
     SET drive_m  = g.drive_m  + EXCLUDED.drive_m,
         fish     = g.fish     + EXCLUDED.fish,
         hunted   = g.hunted   + EXCLUDED.hunted,
         forage   = g.forage   + EXCLUDED.forage,
         active_s = g.active_s + EXCLUDED.active_s,
         healed   = g.healed   + EXCLUDED.healed;

  IF p_towns IS NOT NULL AND cardinality(p_towns) > 0 THEN
    FOREACH v_town IN ARRAY p_towns LOOP
      CONTINUE WHEN NOT (v_town = ANY (v_towns));
      INSERT INTO aurora.ledger_town_visits AS v (server_id, world_id, username, town, first_t)
      VALUES (p_server, p_world, p_user, v_town, p_t)
      ON CONFLICT (server_id, world_id, username, town) DO UPDATE SET first_t = LEAST(v.first_t, EXCLUDED.first_t);
    END LOOP;
    UPDATE aurora.ledger_totals g
       SET towns_done_at = (SELECT CASE WHEN count(*) = cardinality(v_towns) THEN max(v.first_t) END
                              FROM aurora.ledger_town_visits v
                             WHERE v.server_id = p_server AND v.world_id = p_world AND v.username = p_user)
     WHERE g.server_id = p_server AND g.world_id = p_world AND g.username = p_user;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION aurora.ledger_add(TEXT, TEXT, TEXT, TIMESTAMPTZ, BIGINT, BIGINT, BIGINT, BIGINT, BIGINT, BIGINT, TEXT[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION aurora.ledger_add(TEXT, TEXT, TEXT, TIMESTAMPTZ, BIGINT, BIGINT, BIGINT, BIGINT, BIGINT, BIGINT, TEXT[]) TO service_role;

-- The ingest's write. One transaction: new raw rows in, and only those rows added to the totals.
CREATE OR REPLACE FUNCTION aurora.ledger_apply(p_server TEXT, p_rows JSONB)
RETURNS JSONB
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_world   TEXT;
  v_floor   TIMESTAMPTZ;
  v_new     INT := 0;
  v_counted INT := 0;
  r         RECORD;
BEGIN
  IF p_rows IS NULL OR jsonb_typeof(p_rows) <> 'array' THEN
    RETURN jsonb_build_object('new', 0, 'counted', 0);
  END IF;
  SELECT f.o_world, f.o_floor INTO v_world, v_floor FROM aurora.ledger_floor(p_server) f;

  FOR r IN
    WITH ins AS (
      INSERT INTO aurora.ledger_sums AS s (server_id, file_name, line_offset, username, t,
                                           drive_m, fish, hunted, forage, active_s, healed, towns)
      SELECT p_server, x.file_name, x.line_offset, x.username, x.t,
             COALESCE(x.drive_m, 0), COALESCE(x.fish, 0), COALESCE(x.hunted, 0), COALESCE(x.forage, 0),
             COALESCE(x.active_s, 0), COALESCE(x.healed, 0), COALESCE(x.towns, '{}')
        FROM jsonb_to_recordset(p_rows) AS x(file_name TEXT, line_offset BIGINT, username TEXT, t TIMESTAMPTZ,
                                             drive_m BIGINT, fish INT, hunted INT, forage INT, active_s INT,
                                             healed INT, towns TEXT[])
       WHERE x.file_name IS NOT NULL AND x.line_offset IS NOT NULL AND NULLIF(btrim(x.username), '') IS NOT NULL
         AND x.t IS NOT NULL
      ON CONFLICT (server_id, file_name, line_offset) DO NOTHING
      RETURNING s.username, s.t, s.drive_m, s.fish, s.hunted, s.forage, s.active_s, s.healed, s.towns
    )
    SELECT * FROM ins
  LOOP
    v_new := v_new + 1;
    CONTINUE WHEN r.t < v_floor;
    PERFORM aurora.ledger_add(p_server, v_world, r.username, r.t, r.drive_m, r.fish, r.hunted, r.forage,
                              r.active_s, r.healed, r.towns);
    v_counted := v_counted + 1;
  END LOOP;
  RETURN jsonb_build_object('new', v_new, 'counted', v_counted);
END;
$$;

REVOKE ALL ON FUNCTION aurora.ledger_apply(TEXT, JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION aurora.ledger_apply(TEXT, JSONB) TO service_role;

COMMENT ON FUNCTION aurora.ledger_apply(TEXT, JSONB) IS
  'Importer (055): inserts OutcastLedger sum rows (file_name, line_offset, username, t, drive_m, fish, hunted, forage, active_s, healed, towns) and, in the same transaction, adds only the NEW rows at or after the floor (current world start, never before the Season 2 launch) to ledger_totals and ledger_town_visits. Returns {new, counted}. service_role.';

-- Recompute the current world's totals from the raw rows (after an undo, or to prove the totals).
CREATE OR REPLACE FUNCTION aurora.ledger_rebuild(p_server TEXT)
RETURNS INT
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_world TEXT;
  v_floor TIMESTAMPTZ;
  v_n     INT;
  v_towns TEXT[] := aurora.ledger_towns();
BEGIN
  SELECT f.o_world, f.o_floor INTO v_world, v_floor FROM aurora.ledger_floor(p_server) f;
  DELETE FROM aurora.ledger_town_visits WHERE server_id = p_server AND world_id = v_world;
  DELETE FROM aurora.ledger_totals WHERE server_id = p_server AND world_id = v_world;

  INSERT INTO aurora.ledger_totals (server_id, world_id, username, drive_m, fish, hunted, forage, active_s, healed)
  SELECT p_server, v_world, l.username, sum(l.drive_m), sum(l.fish), sum(l.hunted), sum(l.forage), sum(l.active_s), sum(l.healed)
    FROM aurora.ledger_sums l
   WHERE l.server_id = p_server AND l.t >= v_floor
   GROUP BY l.username;
  GET DIAGNOSTICS v_n = ROW_COUNT;

  INSERT INTO aurora.ledger_town_visits (server_id, world_id, username, town, first_t)
  SELECT p_server, v_world, l.username, town, min(l.t)
    FROM aurora.ledger_sums l
   CROSS JOIN LATERAL unnest(l.towns) AS town
   WHERE l.server_id = p_server AND l.t >= v_floor AND town = ANY (v_towns)
   GROUP BY l.username, town;

  UPDATE aurora.ledger_totals g
     SET towns_done_at = d.done
    FROM (SELECT v.username, max(v.first_t) AS done
            FROM aurora.ledger_town_visits v
           WHERE v.server_id = p_server AND v.world_id = v_world
           GROUP BY v.username
          HAVING count(*) = cardinality(v_towns)) d
   WHERE g.server_id = p_server AND g.world_id = v_world AND g.username = d.username;
  RETURN v_n;
END;
$$;

REVOKE ALL ON FUNCTION aurora.ledger_rebuild(TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION aurora.ledger_rebuild(TEXT) TO service_role;

CREATE OR REPLACE FUNCTION aurora.ledger_records(p_server TEXT)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_world TEXT;
  v_floor TIMESTAMPTZ;
  v_towns INT := cardinality(aurora.ledger_towns());
BEGIN
  SELECT f.o_world, f.o_floor INTO v_world, v_floor FROM aurora.ledger_floor(p_server) f;
  -- Every query below reads the current world's rows of ledger_totals (one row per player) by the
  -- primary key prefix (server_id, world_id), never ledger_sums.
  RETURN jsonb_build_object(
    'most_distance_driven', (SELECT jsonb_build_object('name', COALESCE(NULLIF(btrim(p.display_name), ''), x.username), 'meters', x.drive_m)
        FROM (SELECT g.username, g.drive_m FROM aurora.ledger_totals g
               WHERE g.server_id = p_server AND g.world_id = v_world AND g.drive_m > 0
               ORDER BY g.drive_m DESC, g.username LIMIT 1) x
        LEFT JOIN aurora.players p ON p.server_id = p_server AND p.username = x.username),
    'most_fish_caught', (SELECT jsonb_build_object('name', COALESCE(NULLIF(btrim(p.display_name), ''), x.username), 'count', x.fish)
        FROM (SELECT g.username, g.fish FROM aurora.ledger_totals g
               WHERE g.server_id = p_server AND g.world_id = v_world AND g.fish > 0
               ORDER BY g.fish DESC, g.username LIMIT 1) x
        LEFT JOIN aurora.players p ON p.server_id = p_server AND p.username = x.username),
    'most_animals_hunted', (SELECT jsonb_build_object('name', COALESCE(NULLIF(btrim(p.display_name), ''), x.username), 'count', x.hunted)
        FROM (SELECT g.username, g.hunted FROM aurora.ledger_totals g
               WHERE g.server_id = p_server AND g.world_id = v_world AND g.hunted > 0
               ORDER BY g.hunted DESC, g.username LIMIT 1) x
        LEFT JOIN aurora.players p ON p.server_id = p_server AND p.username = x.username),
    'most_foraging_finds', (SELECT jsonb_build_object('name', COALESCE(NULLIF(btrim(p.display_name), ''), x.username), 'count', x.forage)
        FROM (SELECT g.username, g.forage FROM aurora.ledger_totals g
               WHERE g.server_id = p_server AND g.world_id = v_world AND g.forage > 0
               ORDER BY g.forage DESC, g.username LIMIT 1) x
        LEFT JOIN aurora.players p ON p.server_id = p_server AND p.username = x.username),
    'most_time_played', (SELECT jsonb_build_object('name', COALESCE(NULLIF(btrim(p.display_name), ''), x.username), 'seconds', x.active_s)
        FROM (SELECT g.username, g.active_s FROM aurora.ledger_totals g
               WHERE g.server_id = p_server AND g.world_id = v_world AND g.active_s > 0
               ORDER BY g.active_s DESC, g.username LIMIT 1) x
        LEFT JOIN aurora.players p ON p.server_id = p_server AND p.username = x.username),
    'most_injuries_healed', (SELECT jsonb_build_object('name', COALESCE(NULLIF(btrim(p.display_name), ''), x.username), 'count', x.healed)
        FROM (SELECT g.username, g.healed FROM aurora.ledger_totals g
               WHERE g.server_id = p_server AND g.world_id = v_world AND g.healed > 0
               ORDER BY g.healed DESC, g.username LIMIT 1) x
        LEFT JOIN aurora.players p ON p.server_id = p_server AND p.username = x.username),
    'every_town', jsonb_build_object(
      'towns', v_towns,
      'finishers', COALESCE((
        SELECT jsonb_agg(jsonb_build_object('name', COALESCE(NULLIF(btrim(p.display_name), ''), f.username), 't', f.towns_done_at)
                         ORDER BY f.towns_done_at, f.username)
          FROM (SELECT g.username, g.towns_done_at FROM aurora.ledger_totals g
                 WHERE g.server_id = p_server AND g.world_id = v_world AND g.towns_done_at IS NOT NULL
                 ORDER BY g.towns_done_at, g.username LIMIT 200) f
          LEFT JOIN aurora.players p ON p.server_id = p_server AND p.username = f.username), '[]'::jsonb))
  );
END;
$$;

REVOKE ALL ON FUNCTION aurora.ledger_records(TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION aurora.ledger_records(TEXT) TO service_role;

COMMENT ON FUNCTION aurora.ledger_records(TEXT) IS
  'Internal (055): the Ledger-backed season keys for the current world, read from ledger_totals and merged into season_records(). Not callable by clients.';

-- season_records: 042's body, every key kept, plus the Ledger keys merged in at the end.
CREATE OR REPLACE FUNCTION aurora.season_records(p_server TEXT)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_cur     TEXT;
  v_seq     INT;
  v_started TIMESTAMPTZ;
  v_kill    JSONB;
BEGIN
  SELECT s.current_world_id INTO v_cur FROM aurora.servers s WHERE s.id = p_server;
  IF v_cur IS NOT NULL THEN
    SELECT w.seq, w.started_at INTO v_seq, v_started
      FROM aurora.worlds w
     WHERE w.server_id = p_server AND w.world_id = v_cur;
  END IF;

  -- The earliest kill event: one index probe per tag (the world, and untagged).
  SELECT jsonb_build_object(
           'name', COALESCE(NULLIF(btrim(p.display_name), ''), e.username),
           't', e.t, 'x', e.x, 'y', e.y)
    INTO v_kill
    FROM (
      (SELECT k.username, k.t, k.x, k.y FROM aurora.kill_events k
        WHERE k.server_id = p_server AND k.world_id = v_cur
        ORDER BY k.t, k.username LIMIT 1)
      UNION ALL
      (SELECT k.username, k.t, k.x, k.y FROM aurora.kill_events k
        WHERE k.server_id = p_server AND k.world_id IS NULL
        ORDER BY k.t, k.username LIMIT 1)
    ) e
    LEFT JOIN aurora.players p ON p.server_id = p_server AND p.username = e.username
   ORDER BY e.t, e.username
   LIMIT 1;

  IF v_kill IS NULL THEN
    SELECT jsonb_build_object(
             'name', COALESCE(NULLIF(btrim(p.display_name), ''), l.username),
             't', l.first_kill_at, 'x', NULL, 'y', NULL)
      INTO v_kill
      FROM aurora.lives l
      LEFT JOIN aurora.players p ON p.server_id = l.server_id AND p.username = l.username
     WHERE l.server_id = p_server
       AND COALESCE(l.world_id, v_cur) IS NOT DISTINCT FROM v_cur
       AND l.first_kill_at IS NOT NULL
     ORDER BY l.first_kill_at, l.username
     LIMIT 1;
  END IF;

  RETURN jsonb_build_object(
    'world_seq', v_seq,
    'world_started_at', v_started,
    'first_death', (
      SELECT jsonb_build_object(
               'name', COALESCE(NULLIF(btrim(p.display_name), ''), d.username),
               't', d.t, 'x', d.x, 'y', d.y,
               'hours_survived', round(d.hours_survived::numeric, 1))
        FROM aurora.deaths d
        LEFT JOIN aurora.players p ON p.server_id = d.server_id AND p.username = d.username
       WHERE d.server_id = p_server
         AND COALESCE(d.world_id, v_cur) IS NOT DISTINCT FROM v_cur
       ORDER BY d.t, d.username
       LIMIT 1),
    'first_kill', v_kill,
    'most_kills_season', (
      SELECT jsonb_build_object(
               'name', COALESCE(NULLIF(btrim(p.display_name), ''), s.username),
               'kills', s.kills)
        FROM (SELECT l.username, sum(l.kills)::BIGINT AS kills
                FROM aurora.lives l
               WHERE l.server_id = p_server
                 AND COALESCE(l.world_id, v_cur) IS NOT DISTINCT FROM v_cur
               GROUP BY l.username
              HAVING sum(l.kills) > 0
               ORDER BY 2 DESC, 1
               LIMIT 1) s
        LEFT JOIN aurora.players p ON p.server_id = p_server AND p.username = s.username),
    -- The top life is picked from the (server_id, world_id, kills|hours DESC) index,
    -- one probe per tag, and only that row is joined to players.
    'most_kills_one_life', (
      SELECT jsonb_build_object(
               'name', COALESCE(NULLIF(btrim(p.display_name), ''), l.username),
               'kills', l.kills,
               'life_no', l.life_no,
               'alive', (l.ended_at IS NULL AND p.is_dead IS NOT TRUE))
        FROM (SELECT c.* FROM (
                (SELECT x.* FROM aurora.lives x
                  WHERE x.server_id = p_server AND x.world_id = v_cur AND x.kills > 0
                  ORDER BY x.kills DESC, x.started_at, x.username LIMIT 1)
                UNION ALL
                (SELECT x.* FROM aurora.lives x
                  WHERE x.server_id = p_server AND x.world_id IS NULL AND x.kills > 0
                  ORDER BY x.kills DESC, x.started_at, x.username LIMIT 1)) c
              ORDER BY c.kills DESC, c.started_at, c.username
              LIMIT 1) l
        LEFT JOIN aurora.players p ON p.server_id = l.server_id AND p.username = l.username),
    'longest_life', (
      SELECT jsonb_build_object(
               'name', COALESCE(NULLIF(btrim(p.display_name), ''), l.username),
               'hours', round(l.hours::numeric, 1),
               'alive', (l.ended_at IS NULL AND p.is_dead IS NOT TRUE),
               'started_at', l.started_at)
        FROM (SELECT c.* FROM (
                (SELECT x.* FROM aurora.lives x
                  WHERE x.server_id = p_server AND x.world_id = v_cur AND x.hours > 0
                  ORDER BY x.hours DESC, x.started_at, x.username LIMIT 1)
                UNION ALL
                (SELECT x.* FROM aurora.lives x
                  WHERE x.server_id = p_server AND x.world_id IS NULL AND x.hours > 0
                  ORDER BY x.hours DESC, x.started_at, x.username LIMIT 1)) c
              ORDER BY c.hours DESC, c.started_at, c.username
              LIMIT 1) l
        LEFT JOIN aurora.players p ON p.server_id = l.server_id AND p.username = l.username),
    -- 042: skills, and every per-character record also among the living (owner standard
    -- 2026-10-19). "Alive" is 034's rule: an open life of a player not marked dead.
    'most_skills_one_life', (
      SELECT jsonb_build_object(
               'name', COALESCE(NULLIF(btrim(p.display_name), ''), l.username),
               'skills', l.skills,
               'life_no', l.life_no,
               'alive', (l.ended_at IS NULL AND p.is_dead IS NOT TRUE))
        FROM (SELECT c.* FROM (
                (SELECT x.* FROM aurora.lives x
                  WHERE x.server_id = p_server AND x.world_id = v_cur AND x.skills > 0
                  ORDER BY x.skills DESC, x.started_at, x.username LIMIT 1)
                UNION ALL
                (SELECT x.* FROM aurora.lives x
                  WHERE x.server_id = p_server AND x.world_id IS NULL AND x.skills > 0
                  ORDER BY x.skills DESC, x.started_at, x.username LIMIT 1)) c
              ORDER BY c.skills DESC, c.started_at, c.username
              LIMIT 1) l
        LEFT JOIN aurora.players p ON p.server_id = l.server_id AND p.username = l.username),
    'most_skills_alive', (
      SELECT jsonb_build_object('name', a.name, 'skills', a.skills_now, 'life_no', a.life_no)
        FROM (SELECT COALESCE(NULLIF(btrim(p.display_name), ''), l.username) AS name,
                     l.skills_now, l.life_no, l.skills_at, l.username
                FROM aurora.lives l
                LEFT JOIN aurora.players p ON p.server_id = l.server_id AND p.username = l.username
               WHERE l.server_id = p_server
                 AND COALESCE(l.world_id, v_cur) IS NOT DISTINCT FROM v_cur
                 AND l.ended_at IS NULL AND p.is_dead IS NOT TRUE
                 AND l.skills_now > 0) a
       ORDER BY a.skills_now DESC, a.skills_at, a.username
       LIMIT 1),
    'most_kills_alive', (
      SELECT jsonb_build_object('name', a.name, 'kills', a.kills, 'life_no', a.life_no)
        FROM (SELECT COALESCE(NULLIF(btrim(p.display_name), ''), l.username) AS name,
                     l.kills, l.life_no, l.started_at, l.username
                FROM aurora.lives l
                LEFT JOIN aurora.players p ON p.server_id = l.server_id AND p.username = l.username
               WHERE l.server_id = p_server
                 AND COALESCE(l.world_id, v_cur) IS NOT DISTINCT FROM v_cur
                 AND l.ended_at IS NULL AND p.is_dead IS NOT TRUE
                 AND l.kills > 0) a
       ORDER BY a.kills DESC, a.started_at, a.username
       LIMIT 1),
    'longest_life_alive', (
      SELECT jsonb_build_object('name', a.name, 'hours', round(a.hours::numeric, 1), 'started_at', a.started_at)
        FROM (SELECT COALESCE(NULLIF(btrim(p.display_name), ''), l.username) AS name,
                     l.hours, l.started_at, l.username
                FROM aurora.lives l
                LEFT JOIN aurora.players p ON p.server_id = l.server_id AND p.username = l.username
               WHERE l.server_id = p_server
                 AND COALESCE(l.world_id, v_cur) IS NOT DISTINCT FROM v_cur
                 AND l.ended_at IS NULL AND p.is_dead IS NOT TRUE
                 AND l.hours > 0) a
       ORDER BY a.hours DESC, a.started_at, a.username
       LIMIT 1),
    'biggest_faction', (
      SELECT jsonb_build_object(
               'name', f.name,
               'tag', f.tag,
               'owner_name', COALESCE(NULLIF(btrim(p.display_name), ''), f.owner),
               'members', f.n)
        FROM (SELECT x.name, x.tag, x.owner,
                     (SELECT count(DISTINCT m) FROM unnest(x.members || ARRAY[x.owner]) AS u(m)
                       WHERE m IS NOT NULL AND btrim(m) <> '') AS n
                FROM aurora.factions x
               WHERE x.server_id = p_server
                 AND COALESCE(x.world_id, v_cur) IS NOT DISTINCT FROM v_cur) f
        LEFT JOIN aurora.players p ON p.server_id = p_server AND p.username = f.owner
       ORDER BY f.n DESC, f.name
       LIMIT 1)
  ) || aurora.ledger_records(p_server);
END;
$$;

REVOKE ALL ON FUNCTION aurora.season_records(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION aurora.season_records(TEXT) TO anon, authenticated, service_role;

COMMENT ON FUNCTION aurora.season_records(TEXT) IS
  'Public (034, 042, 055): the current world''s records as one JSON object, every key always present (null when nobody holds it): world_seq, world_started_at, first_death {name, t, x, y, hours_survived}, first_kill {name, t, x, y}, most_kills_season {name, kills}, most_kills_one_life {name, kills, life_no, alive}, most_kills_alive {name, kills, life_no}, longest_life {name, hours, alive, started_at}, longest_life_alive {name, hours, started_at}, most_skills_one_life {name, skills, life_no, alive}, most_skills_alive {name, skills, life_no}, biggest_faction {name, tag, owner_name, members}, and from 055 most_distance_driven {name, meters}, most_fish_caught {name, count}, most_animals_hunted {name, count}, most_foraging_finds {name, count}, most_time_played {name, seconds}, most_injuries_healed {name, count}, every_town {towns, finishers [{name, t}]}. No member list, no username beyond the display name fallback.';

NOTIFY pgrst, 'reload schema';
