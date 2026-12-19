-- Migration 057: "Visited every town" names the actual Season 2 towns
-- Created: 2026-12-19
-- Description: Season 2's world (Main, from 2026-12-18) is vanilla Kentucky moved +19,200 squares plus
--   the maps of Outcast Library World. OutcastLedger 0.4.02 names 23 towns there (its LG_Towns.lua,
--   T.NAMED): the 13 Kentucky towns of 055, the added maps' Taylorsville, Haven Fall, Dawn Town and
--   Raccoon City, and Prince Edward Island's Charlottetown, Summerside, Kensington, Alberton, Montague
--   and Souris. St. John's Dairy Farm and the Atlas Underground Complex are not towns; West Point
--   Expansion counts as West Point.
--
-- What it changes:
--   aurora.ledger_towns()   the 23 names, in T.NAMED order (was 13). Keep in step with the mod's
--                           LG_Towns.lua, SEASON_TOWNS (web) and LEDGER_TOWNS (shared/aurora/ledger.ts);
--                           seasonRecords.test.ts checks the three site copies.
--   Then every server's current-world totals are rebuilt (aurora.ledger_rebuild), so towns_done_at
--   and season_records().every_town.towns use the new count at once.
--
-- ORDER: after 055 (refuses without it). Safe to run twice. Run it as postgres (the SQL editor).

DO $$
BEGIN
  IF to_regprocedure('aurora.ledger_rebuild(text)') IS NULL THEN
    RAISE EXCEPTION 'Run 055_aurora_ledger_records.sql first (aurora.ledger_rebuild is missing)';
  END IF;
END $$;

-- Keep in step with the mod's LG_Towns.lua (T.NAMED) and the site's LEDGER_TOWNS.
CREATE OR REPLACE FUNCTION aurora.ledger_towns()
RETURNS TEXT[]
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$ SELECT ARRAY[
  'Louisville', 'Muldraugh', 'March Ridge', 'Riverside', 'West Point', 'Jefferson', 'Rosewood', 'Valley Station',
  'Echo Creek', 'Irvington', 'Brandenburg', 'Ekron', 'Fallas Lake',
  'Taylorsville', 'Haven Fall', 'Dawn Town', 'Raccoon City',
  'Charlottetown', 'Summerside', 'Kensington', 'Alberton', 'Montague', 'Souris'
]::TEXT[] $$;

REVOKE ALL ON FUNCTION aurora.ledger_towns() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION aurora.ledger_towns() TO service_role;

-- Recount every server's current world with the new list (a finisher of the old 13 is not one now).
SELECT s.id, aurora.ledger_rebuild(s.id) AS players FROM aurora.servers s ORDER BY s.id;
