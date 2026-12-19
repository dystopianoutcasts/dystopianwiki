/**
 * The home page's achievements (migration 056): the two counters ("achievements today",
 * "achievements this season") and the "Latest achievements" list, from
 * aurora.achievement_counts(p_server, p_tz) and aurora.achievements_latest(p_server, p_limit).
 *
 * Pure functions only, so they can be tested without a browser (achievements.test.ts). The
 * database decides what is public (names are the public roster's, owner decision 2026-09-29);
 * everything parsed here is rendered as React text, never as HTML.
 */
import { relativeTime } from './leaderboard'
import { isMissingFunction, type RpcCall } from './homeSummaryRpc'
import { shownName, type NameMode } from './nameMode'

export const ACHIEVEMENT_COUNTS_FN = 'achievement_counts'
export const ACHIEVEMENTS_LATEST_FN = 'achievements_latest'

/** How many unlocks the section lists. */
export const LATEST_LIMIT = 10

/** How long the missing-function answer is remembered before the call is tried again. */
export const ACHIEVEMENTS_RETRY_MS = 5 * 60_000

export const AWARD_TYPES = ['rung', 'tier', 'step', 'guide'] as const
export type AwardType = (typeof AWARD_TYPES)[number]

export interface AchievementCounts {
  /** Achievements earned since midnight in the viewer's time zone. */
  today: number
  /** Achievements earned this season (the current world). */
  season: number
  /** The time zone "today" was counted in. */
  dayTz: string | null
  worldSeq: number | null
}

export interface AchievementItem {
  username: string
  /** The survivor's name; null when the player has none. */
  displayName: string | null
  awardId: string
  awardType: AwardType | null
  /** The award's name: the catalog's, else made from the id. Never empty. */
  name: string
  at: Date
  /** Unique within a season: a player earns each award once. */
  key: string
}

export interface LatestAchievements {
  worldSeq: number | null
  items: AchievementItem[]
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function count(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : null
}

function text(v: unknown): string | null {
  return typeof v === 'string' && v.trim() !== '' ? v.trim() : null
}

/** The counts, or null when the answer is not the expected shape. */
export function parseAchievementCounts(data: unknown): AchievementCounts | null {
  if (!isObject(data)) return null
  const today = count(data.today)
  const season = count(data.season)
  if (today === null || season === null) return null
  return {
    today,
    season,
    dayTz: text(data.day_tz),
    worldSeq: count(data.world_seq),
  }
}

/** "combat_kills_1" -> "Combat Kills 1", "combat:2" -> "Combat Tier 2": the database's fallback, for a blank name. */
export function fallbackAwardName(awardId: string): string {
  const words = awardId.replace(/_/g, ' ').replace(/:/g, ' tier ').replace(/\s+/g, ' ').trim()
  return words.replace(/\b[a-z]/g, (c) => c.toUpperCase())
}

function parseItem(raw: unknown): AchievementItem | null {
  if (!isObject(raw)) return null
  const username = text(raw.username)
  const awardId = text(raw.award_id)
  const atText = text(raw.at)
  if (username === null || awardId === null || atText === null) return null
  const at = new Date(atText)
  if (Number.isNaN(at.getTime())) return null
  const type = (AWARD_TYPES as readonly string[]).includes(raw.award_type as string) ? (raw.award_type as AwardType) : null
  return {
    username,
    displayName: text(raw.display_name),
    awardId,
    awardType: type,
    name: text(raw.name) ?? fallbackAwardName(awardId),
    at,
    key: `${username}:${awardId}`,
  }
}

/** The latest list, newest first as sent; an entry that cannot be read is skipped. Null when the shape is wrong. */
export function parseLatestAchievements(data: unknown): LatestAchievements | null {
  if (!isObject(data) || !Array.isArray(data.items)) return null
  const items: AchievementItem[] = []
  for (const raw of data.items) {
    const item = parseItem(raw)
    if (item !== null) items.push(item)
  }
  // Newest first whatever the order sent (a stable sort keeps ties as sent).
  items.sort((a, b) => b.at.getTime() - a.at.getTime())
  return { worldSeq: count(data.world_seq), items }
}

/** The pieces of one row: who, what they unlocked and how long ago. */
export function rowParts(item: AchievementItem, mode: NameMode, now: Date): { who: string; what: string; when: string } {
  return { who: shownName(item, mode), what: item.name, when: relativeTime(item.at, now) }
}

/** One row read as a sentence: "Fanare unlocked First Blood, 2 minutes ago". */
export function rowText(item: AchievementItem, mode: NameMode, now: Date): string {
  const { who, what, when } = rowParts(item, mode, now)
  return `${who} unlocked ${what}, ${when}`
}

/** What a screen reader hears for a new arrival: "Fanare unlocked First Blood". */
export function arrivalText(item: AchievementItem, mode: NameMode): string {
  return `${shownName(item, mode)} unlocked ${item.name}`
}

/**
 * The newest unlock that was not in the previous list, or null: on the first load
 * (previous is null), when nothing is new, or when the only "new" rows are older than
 * the previous newest (a row falling out of order is not an arrival).
 */
export function newestArrival(previous: readonly AchievementItem[] | null, next: readonly AchievementItem[]): AchievementItem | null {
  if (previous === null || next.length === 0) return null
  const seen = new Set(previous.map((i) => i.key))
  const newest = previous.length > 0 ? previous[0].at.getTime() : Number.NEGATIVE_INFINITY
  for (const item of next) {
    if (!seen.has(item.key) && item.at.getTime() >= newest) return item
  }
  return null
}

export const EMPTY_LINE = 'No achievements yet this season.'
export const LOADING_LINE = 'Loading the latest achievements.'
export const ERROR_LINE = 'Could not refresh the latest achievements. Showing the last list we have; trying again shortly.'
export const ERROR_FIRST_LINE = 'Could not load the latest achievements right now. Trying again shortly.'

/** The counters' text: "TBD" is the caller's job when the value is null. */
export function achievementCounterValue(counts: AchievementCounts | null, which: 'today' | 'season'): number | null {
  return counts === null ? null : counts[which]
}

export interface CountsResult {
  counts: AchievementCounts | null
  /** The functions do not exist yet (migration 056 not applied). */
  unavailable: boolean
}

export interface LatestResult {
  latest: LatestAchievements | null
  unavailable: boolean
}

/** Epoch ms before which a missing function is not asked for again. */
let closedUntil = 0

/** Test seam: forget that the functions were found missing. */
export function resetAchievementsProbe(): void {
  closedUntil = 0
}

/** The counts. A missing function closes both calls for ACHIEVEMENTS_RETRY_MS; any other error throws (the caller keeps its last good value). */
export async function callAchievementCounts(
  rpc: RpcCall,
  serverId: string,
  tz: string | undefined,
  now: number = Date.now(),
): Promise<CountsResult> {
  if (now < closedUntil) return { counts: null, unavailable: true }
  const args: Record<string, unknown> = { p_server: serverId }
  if (tz !== undefined) args.p_tz = tz
  const { data, error } = await rpc(ACHIEVEMENT_COUNTS_FN, args)
  if (error) {
    if (isMissingFunction(error)) {
      closedUntil = now + ACHIEVEMENTS_RETRY_MS
      return { counts: null, unavailable: true }
    }
    throw new Error(error.message)
  }
  closedUntil = 0
  return { counts: parseAchievementCounts(data), unavailable: false }
}

/** The latest unlocks. Same rules as callAchievementCounts. */
export async function callLatestAchievements(
  rpc: RpcCall,
  serverId: string,
  limit: number = LATEST_LIMIT,
  now: number = Date.now(),
): Promise<LatestResult> {
  if (now < closedUntil) return { latest: null, unavailable: true }
  const { data, error } = await rpc(ACHIEVEMENTS_LATEST_FN, { p_server: serverId, p_limit: limit })
  if (error) {
    if (isMissingFunction(error)) {
      closedUntil = now + ACHIEVEMENTS_RETRY_MS
      return { latest: null, unavailable: true }
    }
    throw new Error(error.message)
  }
  closedUntil = 0
  const latest = parseLatestAchievements(data)
  if (latest === null) throw new Error('unexpected achievements answer')
  return { latest, unavailable: false }
}
