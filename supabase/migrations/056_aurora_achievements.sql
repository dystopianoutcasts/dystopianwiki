-- Migration 056: achievements - the count per day and per season, and the latest unlocks
-- Created: 2026-12-19
-- Description: the server mod OutcastAchievements sends two record kinds through the Aurora
--   exporter into Logs/<stamp>_Aurora.txt (the mod's OAC_Website.lua):
--     ach     {"a": award id, "ty": rung | tier | step | guide, "u": username, "t": epoch ms,
--              "w": world id}   one per award, at the moment the player earns it.
--     achcat  {"w", "items": [{"i": id, "n": English name (only when resolved), "tr": tree or
--              group, "br": branch or category, "rk": tier rank 1-4, "kd": kind}], "part", "of"}
--              the catalog of every award id, at boot and every 6 real hours, in parts.
--   (A third kind, achsum, is not read.) The ingest hands both to aurora.record_achievements().
--
-- What it adds:
--   aurora.achievement_unlocks  one row per award a player earned in a season. The key is
--                         (server_id, world_id, username, award_id): an award is earned once per
--                         player per season, so a replayed log line (a lost cursor, the backfill)
--                         inserts nothing the second time (ON CONFLICT DO NOTHING) and the counts
--                         never double. Keeps the award type and the time it was earned.
--   aurora.achievement_catalog  one row per (server_id, award_id): the display name (NULL until
--                         the mod resolves one), tree, branch, rank, kind. Upserted from achcat;
--                         a part with no name never erases a name an earlier part supplied.
--   aurora.record_achievements(p_server, p_world, p_unlocks, p_catalog)  the ingest's one write
--                         (service_role). Inserts the unlocks, upserts the catalog, returns
--                         {unlocks_sent, unlocks_new, catalog_sent}. A row whose type is not one of
--                         the four, whose names are blank or too long, or whose time is not an ISO
--                         time (aurora.safe_ts reads a bad time as NULL, never an error), or whose world is not one of
--                         the server's recorded worlds (aurora.worlds) is skipped, never an error. A time in
--                         the future is clamped to now.
--   aurora.achievement_label(p_id, p_name)  the name shown for an award: the catalog name, else a
--                         readable fallback from the id ("combat_kills_1" -> "Combat Kills 1",
--                         tier "combat:2" -> "Combat Tier 2"). Internal.
--   aurora.achievement_counts(p_server, p_tz)   PUBLIC. {today, season, day_tz, world_seq}
--   aurora.achievements_latest(p_server, p_limit)  PUBLIC. {world_seq, items: [{username,
--                         display_name, award_id, award_type, name, at}]} newest first; limit
--                         defaults to 10 and is clamped to 1..50.
--
-- Which unlocks count (the same floor as 055's Ledger): the CURRENT world only, and only unlocks
-- made at or after aurora.ledger_floor(), the later of the world's started_at and the Season 2
-- launch instant (2026-12-19 17:00 UTC). So a wipe (a new current world) starts every count from
-- zero by itself, the old world's rows stay untouched, and what anyone did while testing before the
-- launch counts for nothing. "Today" is midnight in the viewer's time zone, computed exactly as
-- aurora.home_summary_tz() does it: aurora.safe_tz(p_tz) (America/New_York when absent or not a
-- zone), start = date_trunc('day', now() AT TIME ZONE tz) AT TIME ZONE tz; the season count is the
-- same rows without the day bound.
--
-- Who may be named (visibility rule applied): the public roster's. aurora.players_public lists every
-- player's login username and survivor name to everyone, "yes, by owner decision 2026-09-29" (T44,
-- docs/planning/OutcastAurora/VISIBILITY.md: "Player: login username ... public"), and the leaderboard
-- (036) and the "Who is on now" list name players the same way. So the latest list returns the
-- username and the players row's display_name (NULL when absent or blank; the site picks one with the
-- Survivor name / Username switch). Nothing else about a player is returned: no position, no access
-- level, no time other than when the award was earned. The tables themselves have no client grant;
-- the public reads only the two functions below, which return counts and that list.
--
-- ORDER: after 055 (aurora.ledger_floor); this file refuses to install without it (check below). The site and the ingest work before this is applied: the
-- ingest treats the function as optional (a missing function is skipped, the cursor advances), and
-- the site shows no achievement section and "TBD" counters while the functions are missing.
-- Safe to run twice. Run it as postgres (the SQL editor).

-- 0. PREREQUISITE: 055's floor function. Without it the reads fail at call time (42883).
DO $$
BEGIN
  IF to_regprocedure('aurora.ledger_floor(text)') IS NULL THEN
    RAISE EXCEPTION 'Run 055_aurora_ledger_records.sql first (aurora.ledger_floor is missing)';
  END IF;
END $$;

-- ============================================================================
-- 1. TABLES
-- ============================================================================

CREATE TABLE IF NOT EXISTS aurora.achievement_unlocks (
  server_id   TEXT NOT NULL REFERENCES aurora.servers(id) ON DELETE CASCADE,
  world_id    TEXT NOT NULL,
  username    TEXT NOT NULL CHECK (length(username) BETWEEN 1 AND 100),
  award_id    TEXT NOT NULL CHECK (length(award_id) BETWEEN 1 AND 200),
  award_type  TEXT NOT NULL CHECK (award_type IN ('rung', 'tier', 'step', 'guide')),
  unlocked_at TIMESTAMPTZ NOT NULL,
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (server_id, world_id, username, award_id)
);

CREATE INDEX IF NOT EXISTS achievement_unlocks_recent_idx
  ON aurora.achievement_unlocks (server_id, world_id, unlocked_at DESC);

ALTER TABLE aurora.achievement_unlocks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON aurora.achievement_unlocks FROM PUBLIC, anon, authenticated;
GRANT ALL ON aurora.achievement_unlocks TO service_role;

COMMENT ON TABLE aurora.achievement_unlocks IS
  'OutcastAchievements `ach` records (056): one row per award a player earned in a season (server, world, username, award id), so a replayed log line never counts twice. Written only by aurora.record_achievements(). No client grant: the public reads achievement_counts() and achievements_latest().';

CREATE TABLE IF NOT EXISTS aurora.achievement_catalog (
  server_id  TEXT NOT NULL REFERENCES aurora.servers(id) ON DELETE CASCADE,
  award_id   TEXT NOT NULL CHECK (length(award_id) BETWEEN 1 AND 200),
  name       TEXT NULL CHECK (name IS NULL OR length(name) BETWEEN 1 AND 200),
  tree       TEXT NULL,
  branch     TEXT NULL,
  rank       SMALLINT NULL CHECK (rank IS NULL OR rank BETWEEN 1 AND 4),
  kind       TEXT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (server_id, award_id)
);

ALTER TABLE aurora.achievement_catalog ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON aurora.achievement_catalog FROM PUBLIC, anon, authenticated;
GRANT ALL ON aurora.achievement_catalog TO service_role;

COMMENT ON TABLE aurora.achievement_catalog IS
  'OutcastAchievements `achcat` records (056): the display name (NULL until the mod resolves one), tree, branch, rank and kind of every award id. Written only by aurora.record_achievements(). No client grant.';

-- ============================================================================
-- 2. THE INGEST'S WRITE
-- ============================================================================
-- p_unlocks: [{world_id?, username, award_id, award_type, unlocked_at (ISO time)}]. A row's own
-- world_id (the exporter's `w`, a UUID) is translated to the site's world through
-- aurora.worlds.exporter_world_id and wins; a row without one takes p_world, else the server's
-- current world; a row whose world matches no recorded world is skipped.
-- p_catalog: [{award_id, name?, tree?, branch?, rank?, kind?}].

-- A time from JSON: the value, or NULL when it is not a valid ISO time (never raises).
CREATE OR REPLACE FUNCTION aurora.safe_ts(p_text TEXT)
RETURNS TIMESTAMPTZ
LANGUAGE plpgsql
STABLE
SET search_path = ''
AS $f$
BEGIN
  IF p_text IS NULL OR p_text !~ '^\d{4}-\d{2}-\d{2}T' THEN
    RETURN NULL;
  END IF;
  RETURN p_text::timestamptz;
EXCEPTION WHEN OTHERS THEN
  RETURN NULL;
END;
$f$;

REVOKE ALL ON FUNCTION aurora.safe_ts(TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION aurora.safe_ts(TEXT) TO service_role;

COMMENT ON FUNCTION aurora.safe_ts(TEXT) IS
  'Internal (056): p_text as a timestamptz, or NULL when it is not a valid ISO time. Never raises.';

CREATE OR REPLACE FUNCTION aurora.record_achievements(
  p_server  TEXT,
  p_world   TEXT,
  p_unlocks JSONB DEFAULT '[]'::jsonb,
  p_catalog JSONB DEFAULT '[]'::jsonb
)
RETURNS JSONB
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_world TEXT;
  v_sent  INT := 0;
  v_new   INT := 0;
  v_cat   INT := 0;
BEGIN
  v_world := COALESCE(NULLIF(btrim(p_world), ''), (SELECT s.current_world_id FROM aurora.servers s WHERE s.id = p_server));

  IF p_unlocks IS NOT NULL AND jsonb_typeof(p_unlocks) = 'array' THEN
    v_sent := jsonb_array_length(p_unlocks);
    INSERT INTO aurora.achievement_unlocks (server_id, world_id, username, award_id, award_type, unlocked_at)
    SELECT p_server,
           src.world_id, src.username, src.award_id, src.award_type,
           LEAST(src.unlocked_at, now())
      FROM (
        -- A row's own world is the record's `w`, the EXPORTER's id for the save (a UUID), which
        -- aurora.worlds keeps as exporter_world_id; the site's world_id is 'w' || seq (032). So the
        -- row's id is translated through exporter_world_id (a site world_id is accepted as is). A
        -- row with no world takes v_world; a row whose world matches no recorded world gets NULL and
        -- is skipped below (no ghost rows).
        SELECT CASE
                 WHEN NULLIF(btrim(e.value ->> 'world_id'), '') IS NULL THEN v_world
                 ELSE (SELECT w.world_id FROM aurora.worlds w
                        WHERE w.server_id = p_server
                          AND (w.exporter_world_id = btrim(e.value ->> 'world_id')
                               OR w.world_id = btrim(e.value ->> 'world_id'))
                        ORDER BY (w.exporter_world_id = btrim(e.value ->> 'world_id')) DESC NULLS LAST
                        LIMIT 1)
               END AS world_id,
               btrim(e.value ->> 'username') AS username,
               btrim(e.value ->> 'award_id') AS award_id,
               e.value ->> 'award_type' AS award_type,
               aurora.safe_ts(e.value ->> 'unlocked_at') AS unlocked_at
          FROM jsonb_array_elements(p_unlocks) e
         WHERE jsonb_typeof(e.value) = 'object'
      ) src
     WHERE src.world_id IS NOT NULL
       AND EXISTS (SELECT 1 FROM aurora.worlds w WHERE w.server_id = p_server AND w.world_id = src.world_id)
       AND length(src.username) BETWEEN 1 AND 100
       AND length(src.award_id) BETWEEN 1 AND 200
       AND src.award_type IN ('rung', 'tier', 'step', 'guide')
       AND src.unlocked_at IS NOT NULL
    ON CONFLICT (server_id, world_id, username, award_id) DO NOTHING;
    GET DIAGNOSTICS v_new = ROW_COUNT;
  END IF;

  IF p_catalog IS NOT NULL AND jsonb_typeof(p_catalog) = 'array' THEN
    v_cat := jsonb_array_length(p_catalog);
    -- One row per id in the statement (GROUP BY), so the upsert never touches a key twice. Each
    -- column takes the LAST non-null value among the id's rows, so a later row with no name never
    -- hides an earlier row's name; and a missing value never erases a stored one.
    INSERT INTO aurora.achievement_catalog (server_id, award_id, name, tree, branch, rank, kind, updated_at)
    SELECT p_server, c.award_id,
           (array_agg(c.name ORDER BY c.ord DESC) FILTER (WHERE c.name IS NOT NULL))[1],
           (array_agg(c.tree ORDER BY c.ord DESC) FILTER (WHERE c.tree IS NOT NULL))[1],
           (array_agg(c.branch ORDER BY c.ord DESC) FILTER (WHERE c.branch IS NOT NULL))[1],
           (array_agg(c.rank ORDER BY c.ord DESC) FILTER (WHERE c.rank IS NOT NULL))[1],
           (array_agg(c.kind ORDER BY c.ord DESC) FILTER (WHERE c.kind IS NOT NULL))[1],
           now()
      FROM (
        SELECT btrim(e.value ->> 'award_id') AS award_id,
               NULLIF(left(btrim(e.value ->> 'name'), 200), '') AS name,
               NULLIF(left(btrim(e.value ->> 'tree'), 100), '') AS tree,
               NULLIF(left(btrim(e.value ->> 'branch'), 100), '') AS branch,
               CASE WHEN (e.value ->> 'rank') ~ '^[1-4]$' THEN (e.value ->> 'rank')::smallint END AS rank,
               NULLIF(left(btrim(e.value ->> 'kind'), 50), '') AS kind,
               e.ordinality AS ord
          FROM jsonb_array_elements(p_catalog) WITH ORDINALITY e
         WHERE jsonb_typeof(e.value) = 'object'
      ) c
     WHERE length(c.award_id) BETWEEN 1 AND 200
     GROUP BY c.award_id
    ON CONFLICT (server_id, award_id) DO UPDATE
      SET name       = COALESCE(EXCLUDED.name, aurora.achievement_catalog.name),
          tree       = COALESCE(EXCLUDED.tree, aurora.achievement_catalog.tree),
          branch     = COALESCE(EXCLUDED.branch, aurora.achievement_catalog.branch),
          rank       = COALESCE(EXCLUDED.rank, aurora.achievement_catalog.rank),
          kind       = COALESCE(EXCLUDED.kind, aurora.achievement_catalog.kind),
          updated_at = now();
  END IF;

  RETURN jsonb_build_object('unlocks_sent', v_sent, 'unlocks_new', v_new, 'catalog_sent', v_cat);
END;
$$;

REVOKE ALL ON FUNCTION aurora.record_achievements(TEXT, TEXT, JSONB, JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION aurora.record_achievements(TEXT, TEXT, JSONB, JSONB) TO service_role;

COMMENT ON FUNCTION aurora.record_achievements(TEXT, TEXT, JSONB, JSONB) IS
  'Importer (056, service_role): inserts OutcastAchievements unlocks (ON CONFLICT DO NOTHING, so a replay changes nothing) and upserts the award catalog. Returns {unlocks_sent, unlocks_new, catalog_sent}. Bad rows are skipped, never an error.';

-- ============================================================================
-- 3. THE NAME SHOWN FOR AN AWARD
-- ============================================================================

CREATE OR REPLACE FUNCTION aurora.achievement_label(p_id TEXT, p_name TEXT)
RETURNS TEXT
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  SELECT COALESCE(
    NULLIF(btrim(p_name), ''),
    initcap(btrim(regexp_replace(replace(replace(p_id, '_', ' '), ':', ' tier '), '\s+', ' ', 'g')))
  )
$$;

REVOKE ALL ON FUNCTION aurora.achievement_label(TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION aurora.achievement_label(TEXT, TEXT) TO service_role;

COMMENT ON FUNCTION aurora.achievement_label(TEXT, TEXT) IS
  'Internal (056): the catalog name, else a readable label made from the id ("combat_kills_1" -> "Combat Kills 1", "combat:2" -> "Combat Tier 2").';

-- ============================================================================
-- 4. PUBLIC READS
-- ============================================================================

CREATE OR REPLACE FUNCTION aurora.achievement_counts(p_server TEXT, p_tz TEXT DEFAULT NULL)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_world  TEXT;
  v_floor  TIMESTAMPTZ;
  v_tz     TEXT;
  v_start  TIMESTAMPTZ;
  v_seq    INT;
  v_today  BIGINT;
  v_season BIGINT;
BEGIN
  SELECT f.o_world, f.o_floor INTO v_world, v_floor FROM aurora.ledger_floor(p_server) f;
  v_tz := aurora.safe_tz(p_tz);
  v_start := (date_trunc('day', now() AT TIME ZONE v_tz) AT TIME ZONE v_tz);
  SELECT w.seq INTO v_seq FROM aurora.worlds w WHERE w.server_id = p_server AND w.world_id = v_world;

  SELECT count(*) FILTER (WHERE u.unlocked_at >= v_start),
         count(*)
    INTO v_today, v_season
    FROM aurora.achievement_unlocks u
   WHERE u.server_id = p_server
     AND u.world_id = v_world
     AND u.unlocked_at >= v_floor;

  RETURN jsonb_build_object(
    'today', COALESCE(v_today, 0),
    'season', COALESCE(v_season, 0),
    'day_tz', v_tz,
    'world_seq', v_seq
  );
END;
$$;

REVOKE ALL ON FUNCTION aurora.achievement_counts(TEXT, TEXT) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION aurora.achievement_counts(TEXT, TEXT) TO anon, authenticated, service_role;

COMMENT ON FUNCTION aurora.achievement_counts(TEXT, TEXT) IS
  'Public (056): {today, season, day_tz, world_seq}. Achievements earned in the current world at or after aurora.ledger_floor(); today = since midnight in p_tz (aurora.safe_tz, America/New_York when absent), as home_summary_tz. Aggregates only.';

CREATE OR REPLACE FUNCTION aurora.achievements_latest(p_server TEXT, p_limit INT DEFAULT 10)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_world TEXT;
  v_floor TIMESTAMPTZ;
  v_seq   INT;
  v_limit INT := CASE WHEN p_limit IS NULL OR p_limit < 1 THEN 10 WHEN p_limit > 50 THEN 50 ELSE p_limit END;
BEGIN
  SELECT f.o_world, f.o_floor INTO v_world, v_floor FROM aurora.ledger_floor(p_server) f;
  SELECT w.seq INTO v_seq FROM aurora.worlds w WHERE w.server_id = p_server AND w.world_id = v_world;

  RETURN jsonb_build_object(
    'world_seq', v_seq,
    'items', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
               'username', r.username,
               'display_name', r.display_name,
               'award_id', r.award_id,
               'award_type', r.award_type,
               'name', r.label,
               'at', r.unlocked_at
             ) ORDER BY r.unlocked_at DESC, r.username, r.award_id)
        FROM (
          SELECT u.username,
                 NULLIF(btrim(p.display_name), '') AS display_name,
                 u.award_id,
                 u.award_type,
                 aurora.achievement_label(u.award_id, c.name) AS label,
                 u.unlocked_at
            FROM aurora.achievement_unlocks u
            LEFT JOIN aurora.achievement_catalog c ON c.server_id = u.server_id AND c.award_id = u.award_id
            LEFT JOIN aurora.players p ON p.server_id = u.server_id AND p.username = u.username
           WHERE u.server_id = p_server
             AND u.world_id = v_world
             AND u.unlocked_at >= v_floor
           ORDER BY u.unlocked_at DESC, u.username, u.award_id
           LIMIT v_limit
        ) r
    ), '[]'::jsonb)
  );
END;
$$;

REVOKE ALL ON FUNCTION aurora.achievements_latest(TEXT, INT) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION aurora.achievements_latest(TEXT, INT) TO anon, authenticated, service_role;

COMMENT ON FUNCTION aurora.achievements_latest(TEXT, INT) IS
  'Public (056): the newest achievement unlocks of the current world (at or after aurora.ledger_floor()), newest first, default 10, at most 50. Names players as the public roster does (username and survivor name, T44); nothing else about them.';

NOTIFY pgrst, 'reload schema';
