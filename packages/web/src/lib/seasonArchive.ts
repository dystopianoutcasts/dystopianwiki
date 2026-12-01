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

/** One season-<n>.json, or null when it is not one. */
export function parseSeasonArchive(raw: unknown): SeasonArchive | null {
  if (!isRecord(raw)) return null
  const season = num(raw.season)
  if (season === null) return null

  const records = parseSeasonRecords(raw.records)
  const board = parseLeaderboard(raw.leaderboard)

  const longest: ArchivedSurvivor[] = []
  if (Array.isArray(raw.longestSurvivors)) {
    for (const s of raw.longestSurvivors) {
      if (!isRecord(s)) continue
      const name = str(s.name)
      const hours = num(typeof s.hours === 'string' ? Number(s.hours) : s.hours)
      if (name !== null && hours !== null) longest.push({ name, hours })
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
