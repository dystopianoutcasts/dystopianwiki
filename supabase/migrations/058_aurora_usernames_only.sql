-- 058: usernames only (owner, 2026-12-19: "I only want to display usernames, not character names
-- on the website").
--
-- Every public name these functions send was COALESCE(NULLIF(btrim(p.display_name), ''), <username>):
-- the survivor's in-game name when the game had one, else the account username. This migration
-- redefines them with the username alone. Nothing else changes: same signatures, keys, order,
-- grants, SECURITY DEFINER and empty search_path. The players.display_name column stays (the
-- importer still stores it); no public function sends it as a name after this.
--
--   aurora.ledger_records(p_server)   055's body: the six Ledger awards and Visited every town
--   aurora.season_records(p_server)   055's body: every award holder, and biggest_faction.owner_name
--   aurora.home_summary_tz(p_server, p_tz)   040's body: longest_survivors[].name
--
-- The leaderboard, achievements and metrics functions still send display_name as its own key;
-- the site ignores it (packages/web, same date).
--
-- ORDER: apply after 055 and 057 (and 040), as postgres in the SQL editor. One transaction,
-- idempotent: running it twice changes nothing. Then run tests/aurora_usernames_only.sql.
-- Older suites that seeded a display_name and expected it back (aurora_season_records.sql,
-- aurora_skill_records.sql, aurora_home_summary.sql) now see the username in those spots.

BEGIN;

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
    'most_distance_driven', (SELECT jsonb_build_object('name', x.username, 'meters', x.drive_m)
        FROM (SELECT g.username, g.drive_m FROM aurora.ledger_totals g
               WHERE g.server_id = p_server AND g.world_id = v_world AND g.drive_m > 0
               ORDER BY g.drive_m DESC, g.username LIMIT 1) x
        LEFT JOIN aurora.players p ON p.server_id = p_server AND p.username = x.username),
    'most_fish_caught', (SELECT jsonb_build_object('name', x.username, 'count', x.fish)
        FROM (SELECT g.username, g.fish FROM aurora.ledger_totals g
               WHERE g.server_id = p_server AND g.world_id = v_world AND g.fish > 0
               ORDER BY g.fish DESC, g.username LIMIT 1) x
        LEFT JOIN aurora.players p ON p.server_id = p_server AND p.username = x.username),
    'most_animals_hunted', (SELECT jsonb_build_object('name', x.username, 'count', x.hunted)
        FROM (SELECT g.username, g.hunted FROM aurora.ledger_totals g
               WHERE g.server_id = p_server AND g.world_id = v_world AND g.hunted > 0
               ORDER BY g.hunted DESC, g.username LIMIT 1) x
        LEFT JOIN aurora.players p ON p.server_id = p_server AND p.username = x.username),
    'most_foraging_finds', (SELECT jsonb_build_object('name', x.username, 'count', x.forage)
        FROM (SELECT g.username, g.forage FROM aurora.ledger_totals g
               WHERE g.server_id = p_server AND g.world_id = v_world AND g.forage > 0
               ORDER BY g.forage DESC, g.username LIMIT 1) x
        LEFT JOIN aurora.players p ON p.server_id = p_server AND p.username = x.username),
    'most_time_played', (SELECT jsonb_build_object('name', x.username, 'seconds', x.active_s)
        FROM (SELECT g.username, g.active_s FROM aurora.ledger_totals g
               WHERE g.server_id = p_server AND g.world_id = v_world AND g.active_s > 0
               ORDER BY g.active_s DESC, g.username LIMIT 1) x
        LEFT JOIN aurora.players p ON p.server_id = p_server AND p.username = x.username),
    'most_injuries_healed', (SELECT jsonb_build_object('name', x.username, 'count', x.healed)
        FROM (SELECT g.username, g.healed FROM aurora.ledger_totals g
               WHERE g.server_id = p_server AND g.world_id = v_world AND g.healed > 0
               ORDER BY g.healed DESC, g.username LIMIT 1) x
        LEFT JOIN aurora.players p ON p.server_id = p_server AND p.username = x.username),
    'every_town', jsonb_build_object(
      'towns', v_towns,
      'finishers', COALESCE((
        SELECT jsonb_agg(jsonb_build_object('name', f.username, 't', f.towns_done_at)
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
  'Internal (055, usernames 058): the Ledger-backed season keys for the current world, read from ledger_totals and merged into season_records(). Not callable by clients.';

-- ----------------------------------------------------------------------------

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
           'name', e.username,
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
             'name', l.username,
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
               'name', d.username,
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
               'name', s.username,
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
               'name', l.username,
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
               'name', l.username,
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
               'name', l.username,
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
        FROM (SELECT l.username AS name,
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
        FROM (SELECT l.username AS name,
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
        FROM (SELECT l.username AS name,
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
               'owner_name', f.owner,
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
  'Public (034, 042, 055, usernames 058): the current world''s records as one JSON object, every key always present (null when nobody holds it): world_seq, world_started_at, first_death {name, t, x, y, hours_survived}, first_kill {name, t, x, y}, most_kills_season {name, kills}, most_kills_one_life {name, kills, life_no, alive}, most_kills_alive {name, kills, life_no}, longest_life {name, hours, alive, started_at}, longest_life_alive {name, hours, started_at}, most_skills_one_life {name, skills, life_no, alive}, most_skills_alive {name, skills, life_no}, biggest_faction {name, tag, owner_name, members}, and from 055 most_distance_driven {name, meters}, most_fish_caught {name, count}, most_animals_hunted {name, count}, most_foraging_finds {name, count}, most_time_played {name, seconds}, most_injuries_healed {name, count}, every_town {towns, finishers [{name, t}]}. Every name is the account username (058, owner 2026-12-19); faction names stay faction names. No member list.';

-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION aurora.home_summary_tz(p_server TEXT, p_tz TEXT)
RETURNS JSONB
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  WITH tz AS (
    SELECT aurora.safe_tz(p_tz) AS name
  ),
  dy AS (
    SELECT (date_trunc('day', now() AT TIME ZONE tz.name) AT TIME ZONE tz.name) AS start_t,
           tz.name AS name
      FROM tz
  ),
  srv AS (
    SELECT s.name, s.last_seen, s.last_launch_stamp, s.game_version, s.current_world_id
      FROM aurora.servers s
     WHERE s.id = p_server
  ),
  wld AS (
    SELECT w.seq, w.started_at
      FROM aurora.worlds w
     WHERE w.server_id = p_server
       AND w.world_id = (SELECT current_world_id FROM srv)
  ),
  ply AS (
    SELECT p.*
      FROM aurora.players p
     WHERE p.server_id = p_server
       AND (p.world_id IS NULL OR p.world_id = (SELECT current_world_id FROM srv))
  ),
  week AS (
    SELECT date_trunc('hour', h.t) AS hr, max(h.players) AS peak
      FROM aurora.health_samples h
     WHERE h.server_id = p_server
       AND h.t > NOW() - INTERVAL '7 days'
     GROUP BY 1
  ),
  latest AS (
    SELECT h.raw
      FROM aurora.health_samples h
     WHERE h.server_id = p_server
       AND COALESCE(h.world_id, (SELECT current_world_id FROM srv)) IS NOT DISTINCT FROM (SELECT current_world_id FROM srv)
     ORDER BY h.t DESC
     LIMIT 1
  ),
  kill_series AS (
    (SELECT h.t, (h.raw #>> '{game,zombies-killed}')::numeric AS v
       FROM aurora.health_samples h
      WHERE h.server_id = p_server
        AND h.t < (SELECT start_t FROM dy)
        AND h.t >= (SELECT start_t FROM dy) - INTERVAL '2 days'
        AND COALESCE(h.world_id, (SELECT current_world_id FROM srv)) IS NOT DISTINCT FROM (SELECT current_world_id FROM srv)
        AND jsonb_typeof(h.raw #> '{game,zombies-killed}') = 'number'
      ORDER BY h.t DESC
      LIMIT 1)
    UNION ALL
    (SELECT h.t, (h.raw #>> '{game,zombies-killed}')::numeric AS v
       FROM aurora.health_samples h
      WHERE h.server_id = p_server
        AND h.t >= (SELECT start_t FROM dy)
        AND COALESCE(h.world_id, (SELECT current_world_id FROM srv)) IS NOT DISTINCT FROM (SELECT current_world_id FROM srv)
        AND jsonb_typeof(h.raw #> '{game,zombies-killed}') = 'number')
  ),
  kill_deltas AS (
    SELECT t, v, lag(v) OVER (ORDER BY t) AS pv FROM kill_series
  ),
  kills_today AS (
    SELECT CASE WHEN count(*) FILTER (WHERE d.t >= dy.start_t) = 0 THEN NULL
                ELSE COALESCE(sum(
                       CASE WHEN d.t < dy.start_t THEN 0
                            WHEN d.pv IS NULL THEN d.v
                            WHEN d.v >= d.pv THEN d.v - d.pv
                            ELSE d.v
                       END), 0)
           END AS n
      FROM kill_deltas d, dy
  ),
  cfg AS (
    SELECT c.settings, c.sandbox, c.updated_at
      FROM aurora.server_config c
     WHERE c.server_id = p_server
  )
  SELECT jsonb_build_object(
    'server_name', (SELECT name FROM srv),
    'last_seen', (SELECT last_seen FROM srv),
    'up_since', (
      SELECT (to_timestamp(last_launch_stamp, 'YYYY-MM-DD_HH24-MI')::timestamp AT TIME ZONE 'UTC')
        FROM srv
       WHERE last_launch_stamp ~ '^\d{4}-\d{2}-\d{2}_\d{2}-\d{2}$'
    ),
    'online_now', (
      SELECT count(*) FROM ply p WHERE p.online AND p.last_seen IS NOT NULL AND p.last_seen > now() - aurora.presence_window()
    ),
    'survivors_total', (
      SELECT count(*) FROM ply p
    ),
    'survivors_7d', (
      SELECT count(*) FROM ply p WHERE p.last_seen > NOW() - INTERVAL '7 days'
    ),
    'peak_7d', (SELECT max(peak) FROM week),
    'hourly_7d', COALESCE((
      SELECT jsonb_agg(jsonb_build_array(extract(epoch FROM hr)::bigint, peak) ORDER BY hr)
        FROM week
    ), '[]'::jsonb),
    'zombies_killed_today', (SELECT n FROM kills_today),
    'players_killed_today', (
      SELECT count(*) FROM aurora.deaths d, dy
       WHERE d.server_id = p_server AND d.t >= dy.start_t
         AND (d.world_id IS NULL OR d.world_id = (SELECT current_world_id FROM srv))
    ),
    'world_age_hours', (
      SELECT CASE WHEN jsonb_typeof(raw #> '{game,world-age-hours}') = 'number'
                  THEN (raw #>> '{game,world-age-hours}')::numeric END
        FROM latest
    ),
    'game_version', (SELECT game_version FROM srv),
    'day_tz', (SELECT name FROM dy),
    'world_seq', (SELECT seq FROM wld),
    'world_started_at', (SELECT started_at FROM wld),
    'world_pending', aurora.is_aurora_admin() AND EXISTS (
      SELECT 1 FROM aurora.worlds w WHERE w.server_id = p_server AND w.status = 'pending'
    ),
    'longest_survivors', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('name', name, 'hours', hours, 'online', online) ORDER BY hours DESC, name)
        FROM (SELECT p.username AS name,
                     round(p.hours_survived::numeric, 1) AS hours,
                     p.online
                FROM ply p
               WHERE p.hours_survived IS NOT NULL
                 AND p.hours_survived > 0
                 AND p.is_dead IS NOT TRUE
               ORDER BY p.hours_survived DESC, p.username
               LIMIT 5) top
    ), '[]'::jsonb),
    'safehouses', (
      SELECT count(*) FROM aurora.safehouses s
       WHERE s.server_id = p_server
         AND (s.world_id IS NULL OR s.world_id = (SELECT current_world_id FROM srv))
         AND aurora.seen_in_recent_pass('safehouses', s.server_id, s.seen_at)
    ),
    'vehicles', (SELECT count(*) FROM aurora.vehicles_public() vp WHERE vp.server_id = p_server),
    'settings', COALESCE((
      SELECT jsonb_object_agg(e.key, e.value)
        FROM cfg, jsonb_each(cfg.settings) e
       WHERE e.key = ANY (ARRAY[
         'PublicName', 'PublicDescription', 'ServerWelcomeMessage', 'MaxPlayers', 'PVP',
         'Open', 'Public', 'HasPassword', 'PauseEmpty', 'Mods', 'WorkshopItems', 'Map',
         'SafetySystem', 'PlayerSafehouse', 'SafehouseDaySurvivedToClaim', 'Faction',
         'SleepAllowed', 'SleepNeeded', 'AnnounceDeath', 'DropOffWhiteListAfterDeath',
         'VoiceEnable', 'War'
       ])
    ), '{}'::jsonb),
    'sandbox', COALESCE((
      SELECT jsonb_object_agg(e.key, e.value)
        FROM cfg, jsonb_each(cfg.sandbox) e
       WHERE e.key = ANY (ARRAY[
         'Zombies', 'Distribution', 'ZombieRespawn', 'DayLength', 'StartMonth', 'TimeSinceApo',
         'WaterShut', 'ElecShut', 'Helicopter', 'EnableVehicles', 'CarSpawnRate',
         'HoursForLootRespawn', 'ZombieLore.Speed', 'ZombieLore.SprinterPercentage',
         'ZombieLore.Strength', 'ZombieLore.Toughness', 'ZombieLore.Transmission',
         'ZombieLore.Mortality', 'ZombieLore.Reanimate', 'ZombieLore.Cognition',
         'ZombieLore.Sight', 'ZombieLore.Hearing', 'MultiplierConfig.Global',
         'MultiplierConfig.GlobalToggle'
       ])
    ), '{}'::jsonb),
    'config_updated_at', (SELECT updated_at FROM cfg)
  );
$$;

REVOKE ALL ON FUNCTION aurora.home_summary_tz(TEXT, TEXT) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION aurora.home_summary_tz(TEXT, TEXT) TO anon, authenticated, service_role;

COMMENT ON FUNCTION aurora.home_summary_tz(TEXT, TEXT) IS
  'Public (030, worlds 032, presence 039, passes 040, usernames 058): the home page''s server totals, "today" from midnight in p_tz. Player, safehouse, death, kill and world-age figures count the current world only; peak_7d and hourly_7d are server activity and stay unfiltered. online_now counts players flagged online with a position within aurora.presence_window() (039). safehouses counts only rows aurora.seen_in_recent_pass() shows (040). world_seq, world_started_at, world_pending describe the world (world_pending is admin-only: false for everyone else). Aggregates only.';

COMMIT;

NOTIFY pgrst, 'reload schema';
