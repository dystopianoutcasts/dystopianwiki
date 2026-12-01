/**
 * Freeze one season's public records into the repo (owner, 2026-12-01).
 *
 *   npx tsx scripts/season-snapshot.ts --season 1           backup copy, may be retaken
 *   npx tsx scripts/season-snapshot.ts --season 1 --final   the final copy at season close
 *
 * Why a file in git: when a wipe is detected the database hides the old world's records
 * at once and prunes its live state after 30 days (migration 032). The /records page reads
 * this file for every season that has ended, so the records outlive the database rows.
 *
 * What it saves, all from the same public functions the home page calls, with the same
 * key the site ships (never the service key):
 *   packages/web/src/data/seasons/season-<n>.json        season_records, leaderboard
 *                                                        (top 100), longest survivors
 *   packages/web/src/data/seasons/season-<n>-races.json  metrics_races and metrics_summary(season), for
 *                                                        the frozen /s<n>/metrics page; the
 *                                                        site does not load it yet
 *
 * Who runs it: it loads the repo's settings file through dotenv, as `npm run sync` does, and
 * prints none of it. A Claude session runs it only with the owner's OK for that run.
 *
 * Run the --final copy BEFORE the wipe: once the server reports the new world, the
 * wrong-world guard refuses every run for the old season, so a season without a final copy
 * keeps its backup (and the page says "the final copy is taken when the season closes").
 *
 * Guards:
 *   - Refuses when the server's current world is not the season asked for, so a run after
 *     the wipe can never save Season 2's empty records as Season 1's.
 *   - Refuses to overwrite a snapshot that is already final.
 *   - Prints counts only, never a setting or a key.
 */
import 'dotenv/config'
import { createClient } from '@supabase/supabase-js'
import fs from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..')
const OUT_DIR = path.join(ROOT, 'packages', 'web', 'src', 'data', 'seasons')
const LEADERBOARD_ROWS = 100

function fail(message: string): never {
  console.error(`[ERROR] ${message}`)
  process.exit(1)
}

function argValue(name: string): string | null {
  const i = process.argv.indexOf(name)
  return i >= 0 && i + 1 < process.argv.length ? process.argv[i + 1] : null
}

const seasonArg = argValue('--season')
const season = seasonArg === null ? NaN : Number(seasonArg)
if (!Number.isInteger(season) || season < 1) fail('give the season number: --season 1')
const final = process.argv.includes('--final')

const url = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL
const key = process.env.VITE_SUPABASE_PUBLISHABLE_KEY || process.env.VITE_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY
const server = process.env.VITE_AURORA_SERVER_ID?.trim() || 'outcasts-main'
if (!url || !key) fail('the site settings are missing (VITE_SUPABASE_URL and its public key, as the web build uses)')

const client = createClient(url, key, { db: { schema: 'aurora' } })

async function call(fn: string, args: Record<string, unknown>): Promise<unknown> {
  const { data, error } = await client.rpc(fn, args)
  if (error) fail(`${fn} failed: ${error.message}`)
  return data
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function count(v: unknown): number {
  return Array.isArray(v) ? v.length : 0
}

async function main(): Promise<void> {
  const outFile = path.join(OUT_DIR, `season-${season}.json`)
  const racesFile = path.join(OUT_DIR, `season-${season}-races.json`)

  if (fs.existsSync(outFile)) {
    const existing: unknown = JSON.parse(fs.readFileSync(outFile, 'utf8'))
    if (isRecord(existing) && existing.final === true) fail(`season-${season}.json is already final; it is never overwritten`)
  }

  const records = await call('season_records', { p_server: server })
  if (!isRecord(records)) fail('season_records returned no object')
  const worldSeq = typeof records.world_seq === 'number' ? records.world_seq : Number(records.world_seq)
  if (worldSeq !== season) {
    fail(`the server is on world ${String(records.world_seq)}, not season ${season}; nothing was saved`)
  }

  const leaderboard = await call('leaderboard', { p_server: server, p_limit: LEADERBOARD_ROWS })
  const summary = await call('home_summary', { p_server: server })
  const races = await call('metrics_races', { p_server: server })
  const metricsSeason = await call('metrics_summary', { p_server: server, p_range: 'season' })

  const longest = isRecord(summary) && Array.isArray(summary.longest_survivors) ? summary.longest_survivors : []
  const capturedAt = new Date().toISOString()

  const snapshot = {
    season,
    final,
    capturedAt,
    server,
    worldStartedAt: typeof records.world_started_at === 'string' ? records.world_started_at : null,
    records,
    leaderboard,
    longestSurvivors: longest,
  }

  fs.mkdirSync(OUT_DIR, { recursive: true })
  fs.writeFileSync(outFile, JSON.stringify(snapshot, null, 2) + '\n')
  fs.writeFileSync(racesFile, JSON.stringify({ season, final, capturedAt, server, races, metricsSeason }) + '\n')

  const board = isRecord(leaderboard) ? leaderboard : {}
  const filled = Object.entries(records).filter(([k, v]) => k !== 'world_seq' && k !== 'world_started_at' && v !== null).length
  console.log(`[COMPLETE] season ${season} ${final ? 'FINAL' : 'backup'} snapshot at ${capturedAt}`)
  console.log(`  records held: ${filled}`)
  const boardLists = Object.entries(board).filter(([, v]) => Array.isArray(v)).map(([k, v]) => `${k} ${count(v)}`)
  console.log(`  leaderboard rows: ${boardLists.join(', ') || 'none'}`)
  console.log(`  longest survivors: ${longest.length}`)
  console.log(`  wrote ${path.relative(ROOT, outFile)} (${fs.statSync(outFile).size} bytes)`)
  console.log(`  wrote ${path.relative(ROOT, racesFile)} (${fs.statSync(racesFile).size} bytes)`)
}

void main()
