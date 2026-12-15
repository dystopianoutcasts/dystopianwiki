-- Migration 055: season records from the Ledger (distance, fish, hunting, foraging, time played,
--   injuries healed) and the "visited every town" list
-- Created: 2026-12-15
-- Description: the server mod OutcastLedger writes Logs/<stamp>_OutcastLedger.txt, one `M1 {json}`
--   line per record. Every 5 real minutes, on leave and on death it writes one `sum` line per
--   player with that window's counters (deltas). The ingest reads `sum` lines only and keeps just
--   the counters below in aurora.ledger_sums; every other line kind in that file (it holds
--   positions) is never read into any table. Admin-only data stays admin-only.
--
-- What it adds:
--   aurora.ledger_sums    one row per sum line: the player, the line's time, and
--                         drive_m (drv.m meters as driver), fish (world.fish), hunted (world.hunt),
--                         forage (world.forage), active_s (win - gap: the window's wall seconds
--                         minus frozen-server seconds; `sess` is the whole visit so far and
--                         must NOT be summed), healed (the sum of every value in `heal`),
--                         towns (the named towns whose `tw` counter was above 0 in the window).
--                         Key (server_id, file_name, line_offset): a line is one byte position in
--                         one file, so a replay of the same bytes writes nothing twice.
--   aurora.ledger_cursor  where the ingest stopped reading the Ledger file, one row per server.
--   aurora.ledger_launch()  the Season 2 launch instant, 2026-12-19 17:00 UTC (web: season.ts).
--   aurora.ledger_towns()   the 13 named towns (8 towns and 5 spawn towns of the mod's
--                         LG_Towns.lua; "The wilds" and the named region are not towns).
--   aurora.ledger_records(p_server)  the new keys as one JSON object. Internal.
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
-- Which lines count: only rows at or after the current world's started_at, and never before the
-- Season 2 launch instant. A wipe makes a new current world with a later started_at, so every
-- total starts from zero by itself and the old rows are ignored (not deleted). The world that is
-- current at launch started before it, so the launch instant is the floor there: what anyone
-- (an admin testing, say) did before the launch contributes nothing. The ingest drops those
-- lines too; this floor is the second lock. `undo_new_world` reopens the older world and the
-- floor follows it.
--
-- Nothing here is readable by clients: the tables have no grants and ledger_records is
-- service_role only; the public reads season_records(), which shows display names, never
-- usernames beyond 034's fallback.
--
-- ORDER: after 042. The site and the ingest work before this is applied: the ingest skips the
-- Ledger (and does not move its cursor) while aurora.ledger_cursor is missing, and the site
-- reads a missing key as "No one yet".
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
  'One row per OutcastLedger `sum` line (055): the counters behind the season records, nothing else from the Ledger file. The key is the line''s byte position in its file, so a replay is idempotent. No client grant: the public reads aurora.season_records().';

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
  'Where the ingest stopped reading the newest OutcastLedger log file (055): the byte after the last complete line. No client grant.';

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

CREATE OR REPLACE FUNCTION aurora.ledger_records(p_server TEXT)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_cur     TEXT;
  v_started TIMESTAMPTZ;
  v_floor   TIMESTAMPTZ;
  v_towns   TEXT[] := aurora.ledger_towns();
  v_out     JSONB;
BEGIN
  SELECT s.current_world_id INTO v_cur FROM aurora.servers s WHERE s.id = p_server;
  IF v_cur IS NOT NULL THEN
    SELECT w.started_at INTO v_started
      FROM aurora.worlds w
     WHERE w.server_id = p_server AND w.world_id = v_cur;
  END IF;
  -- The floor: the world's start, and never before the Season 2 launch.
  v_floor := GREATEST(COALESCE(v_started, aurora.ledger_launch()), aurora.ledger_launch());

  WITH tot AS (
    SELECT l.username,
           COALESCE(NULLIF(btrim(p.display_name), ''), l.username) AS name,
           sum(l.drive_m)::BIGINT  AS drive_m,
           sum(l.fish)::BIGINT     AS fish,
           sum(l.hunted)::BIGINT   AS hunted,
           sum(l.forage)::BIGINT   AS forage,
           sum(l.active_s)::BIGINT AS active_s,
           sum(l.healed)::BIGINT   AS healed
      FROM aurora.ledger_sums l
      LEFT JOIN aurora.players p ON p.server_id = l.server_id AND p.username = l.username
     WHERE l.server_id = p_server AND l.t >= v_floor
     GROUP BY l.username, 2
  ), seen AS (
    SELECT l.username, town, min(l.t) AS first_t
      FROM aurora.ledger_sums l
     CROSS JOIN LATERAL unnest(l.towns) AS town
     WHERE l.server_id = p_server AND l.t >= v_floor AND town = ANY (v_towns)
     GROUP BY l.username, town
  ), done AS (
    SELECT s.username,
           COALESCE(NULLIF(btrim(p.display_name), ''), s.username) AS name,
           max(s.first_t) AS finished_at
      FROM seen s
      LEFT JOIN aurora.players p ON p.server_id = p_server AND p.username = s.username
     GROUP BY s.username, 2
    HAVING count(*) = cardinality(v_towns)
  )
  SELECT jsonb_build_object(
    'most_distance_driven', (SELECT jsonb_build_object('name', x.name, 'meters', x.drive_m)
                               FROM tot x WHERE x.drive_m > 0 ORDER BY x.drive_m DESC, x.username LIMIT 1),
    'most_fish_caught',     (SELECT jsonb_build_object('name', x.name, 'count', x.fish)
                               FROM tot x WHERE x.fish > 0 ORDER BY x.fish DESC, x.username LIMIT 1),
    'most_animals_hunted',  (SELECT jsonb_build_object('name', x.name, 'count', x.hunted)
                               FROM tot x WHERE x.hunted > 0 ORDER BY x.hunted DESC, x.username LIMIT 1),
    'most_foraging_finds',  (SELECT jsonb_build_object('name', x.name, 'count', x.forage)
                               FROM tot x WHERE x.forage > 0 ORDER BY x.forage DESC, x.username LIMIT 1),
    'most_time_played',     (SELECT jsonb_build_object('name', x.name, 'seconds', x.active_s)
                               FROM tot x WHERE x.active_s > 0 ORDER BY x.active_s DESC, x.username LIMIT 1),
    'most_injuries_healed', (SELECT jsonb_build_object('name', x.name, 'count', x.healed)
                               FROM tot x WHERE x.healed > 0 ORDER BY x.healed DESC, x.username LIMIT 1),
    'every_town', jsonb_build_object(
      'towns', cardinality(v_towns),
      'finishers', COALESCE((
        SELECT jsonb_agg(jsonb_build_object('name', f.name, 't', f.finished_at) ORDER BY f.finished_at, f.username)
          FROM (SELECT d.* FROM done d ORDER BY d.finished_at, d.username LIMIT 200) f), '[]'::jsonb))
  ) INTO v_out;
  RETURN v_out;
END;
$$;

REVOKE ALL ON FUNCTION aurora.ledger_records(TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION aurora.ledger_records(TEXT) TO service_role;

COMMENT ON FUNCTION aurora.ledger_records(TEXT) IS
  'Internal (055): the Ledger-backed season keys for the current world, merged into season_records(). Not callable by clients.';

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
