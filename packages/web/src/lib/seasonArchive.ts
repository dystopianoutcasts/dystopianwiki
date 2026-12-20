/**
 * A season's saved records (scripts/season-snapshot.ts writes data/seasons/season-<n>.json),
 * read back for /s<n>/records and /s<n>/metrics (owner, 2026-12-01).
 *
 * The files hold the raw JSON of the same public functions the home page calls, so they are
 * read with the same parsers. Three things are stripped because they stop being true once a
 * season has ended:
 *   - "See on the map" positions: the next season runs on a new map;
 *   - "on now" / online flags;
 *   - the leaderboard's "updated N minutes ago".
 *
 * Pure: the loaders take the module, so the tests never import a file (seasonArchive.test.ts).
 */
import { parseLeaderboard, type Leaderboard } from './leaderboard'
import { parseMetricsSummary, type MetricsSummary } from './metrics'
import { parseRaces, type RaceFeed } from './metricsRaces'
import { parseSeasonRecords, type SeasonRecords } from './seasonRecords'

export interface ArchivedSurvivor {
  name: string
  hours: number
}

export interface SeasonArchive {
  season: number
  /** True once the final copy was taken at the season's close. */
  final: boolean
  capturedAt: string | null
  records: SeasonRecords | null
  leaderboard: Leaderboard | null
  longest: ArchivedSurvivor[]
}

export interface SeasonMetricsArchive {
  season: number
  final: boolean
  capturedAt: string | null
  summary: MetricsSummary | null
  races: RaceFeed | null
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function str(v: unknown): string | null {
  return typeof v === 'string' && v.trim() !== '' ? v : null
}

function num(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null
}

function stripPosition<T extends { x: number | null; y: number | null }>(e: T | null): T | null {
  return e === null ? null : { ...e, x: null, y: null }
}

/**
 * Usernames only (owner, 2026-12-19). A saved file's record holders and longest survivors were
 * written as the server then sent them: the survivor's name, else the username when the survivor
 * name was blank. The same file's leaderboard rows carry both, so each saved name is read back as
 * a username here. The candidates for a saved name are every player whose survivor name it is,
 * plus a player whose username it is and whose survivor name was blank. Exactly one candidate
 * gives the username; anything else leaves the name as saved (it is then most likely already the
 * username of a player who is not on the board).
 */
export function archivedUsernames(leaderboard: unknown): (name: string) => string {
  const candidates = new Map<string, Set<string>>()
  const add = (name: string, username: string) => {
    const key = name.trim()
    const set = candidates.get(key) ?? new Set<string>()
    set.add(username)
    candidates.set(key, set)
  }
  if (isRecord(leaderboard)) {
    for (const tab of ['kills', 'deaths', 'survival']) {
      const rows = leaderboard[tab]
      if (!Array.isArray(rows)) continue
      for (const row of rows) {
        if (!isRecord(row)) continue
        const username = str(row.username)
        if (username === null) continue
        add(str(row.display_name) ?? username, username)
      }
    }
  }
  return (name: string) => {
    const found = candidates.get(name.trim())
    return found && found.size === 1 ? [...found][0] : name
  }
}

function recordsByUsername(r: SeasonRecords, user: (name: string) => string): SeasonRecords {
  const named = <T extends { name: string }>(e: T | null): T | null => (e === null ? null : { ...e, name: user(e.name) })
  return {
    ...r,
    firstDeath: named(r.firstDeath),
    firstKill: named(r.firstKill),
    mostKillsSeason: named(r.mostKillsSeason),
    mostKillsOneLife: named(r.mostKillsOneLife),
    mostKillsAlive: named(r.mostKillsAlive),
    longestLife: named(r.longestLife),
    longestLifeAlive: named(r.longestLifeAlive),
    mostSkillsOneLife: named(r.mostSkillsOneLife),
    mostSkillsAlive: named(r.mostSkillsAlive),
    // The faction's own name stays; only its owner is a player.
    biggestFaction: r.biggestFaction && {
      ...r.biggestFaction,
      ownerName: r.biggestFaction.ownerName === null ? null : user(r.biggestFaction.ownerName),
    },
    mostDistanceDriven: named(r.mostDistanceDriven),
    mostFishCaught: named(r.mostFishCaught),
    mostAnimalsHunted: named(r.mostAnimalsHunted),
    mostForagingFinds: named(r.mostForagingFinds),
    mostTimePlayed: named(r.mostTimePlayed),
    mostInjuriesHealed: named(r.mostInjuriesHealed),
    everyTown: r.everyTown && { ...r.everyTown, finishers: r.everyTown.finishers.map((f) => ({ ...f, name: user(f.name) })) },
  }
}

/** One season-<n>.json, or null when it is not one. */
export function parseSeasonArchive(raw: unknown): SeasonArchive | null {
  if (!isRecord(raw)) return null
  const season = num(raw.season)
  if (season === null) return null

  const user = archivedUsernames(raw.leaderboard)
  const parsedRecords = parseSeasonRecords(raw.records)
  const records = parsedRecords && recordsByUsername(parsedRecords, user)
  const board = parseLeaderboard(raw.leaderboard)

  const longest: ArchivedSurvivor[] = []
  if (Array.isArray(raw.longestSurvivors)) {
    for (const s of raw.longestSurvivors) {
      if (!isRecord(s)) continue
      const name = str(s.name)
      const hours = num(typeof s.hours === 'string' ? Number(s.hours) : s.hours)
      if (name !== null && hours !== null) longest.push({ name: user(name), hours })
    }
  }

  const offline = <R extends { online: boolean }>(rows: R[]): R[] => rows.map((r) => ({ ...r, online: false }))

  return {
    season,
    final: raw.final === true,
    capturedAt: str(raw.capturedAt),
    records: records && {
      ...records,
      firstDeath: stripPosition(records.firstDeath),
      firstKill: stripPosition(records.firstKill),
    },
    leaderboard: board && {
      ...board,
      seenAt: null,
      kills: offline(board.kills),
      deaths: offline(board.deaths),
      survival: offline(board.survival),
    },
    longest,
  }
}

/** One season-<n>-races.json, or null when it is not one. */
export function parseSeasonMetricsArchive(raw: unknown): SeasonMetricsArchive | null {
  if (!isRecord(raw)) return null
  const season = num(raw.season)
  if (season === null) return null
  return {
    season,
    final: raw.final === true,
    capturedAt: str(raw.capturedAt),
    summary: parseMetricsSummary(raw.metricsSeason),
    races: parseRaces(raw.races),
  }
}

/** The seasons that have a saved copy. A new season's copy is one line here. */
const RECORD_FILES: Record<number, () => Promise<{ default: unknown }>> = {
  1: () => import('../data/seasons/season-1.json'),
}
const METRICS_FILES: Record<number, () => Promise<{ default: unknown }>> = {
  1: () => import('../data/seasons/season-1-races.json'),
}

export function hasSeasonArchive(season: number): boolean {
  return season in RECORD_FILES
}

/** Loaded on demand, so the home page never downloads a season's file. */
export async function loadSeasonArchive(season: number): Promise<SeasonArchive | null> {
  const load = RECORD_FILES[season]
  return load ? parseSeasonArchive((await load()).default) : null
}

export async function loadSeasonMetricsArchive(season: number): Promise<SeasonMetricsArchive | null> {
  const load = METRICS_FILES[season]
  return load ? parseSeasonMetricsArchive((await load()).default) : null
}
