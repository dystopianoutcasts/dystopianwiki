/**
 * Season 2's launch and the words the site uses for it (owner, 2026-12-01).
 *
 * Season 2 opens Saturday, December 19, 2026 at 12:00 PM Eastern (EST, UTC-5), which is
 * 17:00 UTC. Every page shows that instant in the viewer's own time zone, the way a Discord
 * timestamp does (<t:1797699600:F>), and counts down to it.
 *
 * Pure of React and the DOM, so it is tested with node's own runner (season.test.ts).
 */

/** The season that opens at SEASON_2_LAUNCH_ISO. */
export const NEXT_SEASON = 2

/** The season the server ran before it, whose records are frozen in data/seasons/. */
export const PREVIOUS_SEASON = 1

/**
 * The season the site's headings name ("Season 2 records", "Season 2 leaderboard").
 * Set by hand: change it only when the owner says to (owner, 2026-12-19). Never derive it
 * from the server's world_seq, which counts every world the tracker has seen, test wipes
 * and void worlds included (it was 22 at Season 2's launch).
 */
export const CURRENT_SEASON = 2

/** Noon Eastern on Saturday, December 19, 2026 (owner, 2026-12-01). */
export const SEASON_2_LAUNCH_ISO = '2026-12-19T17:00:00Z'
export const SEASON_2_LAUNCH = new Date(SEASON_2_LAUNCH_ISO)

/** The same instant as a Unix timestamp, for Discord's <t:...> tags. */
export const SEASON_2_LAUNCH_UNIX = Math.floor(SEASON_2_LAUNCH.getTime() / 1000)

/** The time as the owner announced it, shown beside the viewer's own time. */
export const SEASON_2_LAUNCH_EASTERN = 'Saturday, December 19, 2026 at 12:00 PM Eastern (EST)'

export function isLaunched(now: Date, launch: Date = SEASON_2_LAUNCH): boolean {
  return now.getTime() >= launch.getTime()
}

/** The season being played: Season 1 until the launch instant, then Season 2. */
export function currentSeason(now: Date): number {
  return isLaunched(now) ? NEXT_SEASON : PREVIOUS_SEASON
}

/** Seasons whose pages exist under /s<n>/ (for the routes and the season links). */
export const SEASONS: readonly number[] = [PREVIOUS_SEASON, NEXT_SEASON]

/**
 * "Saturday, December 19, 2026 at 12:00 PM EST" in the viewer's own zone and language.
 * `timeZone` and `locale` are only passed by tests; the browser fills them in otherwise.
 */
export function formatLaunchLocal(launch: Date = SEASON_2_LAUNCH, timeZone?: string, locale?: string): string {
  try {
    return new Intl.DateTimeFormat(locale, {
      weekday: 'long',
      year: 'numeric',
      month: 'long',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      timeZoneName: 'short',
      timeZone,
    }).format(launch)
  } catch {
    // An unknown zone name: fall back to the announced Eastern time rather than nothing.
    return SEASON_2_LAUNCH_EASTERN
  }
}

/** The viewer's zone name ("America/Chicago"), or null when the browser does not say. */
export function viewerZoneName(): string | null {
  try {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone
    return typeof zone === 'string' && zone !== '' ? zone : null
  } catch {
    return null
  }
}

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`
}

/**
 * How long until the launch, in words: "in 18 days, 4 hours", "in 5 hours, 12 minutes",
 * "in 3 minutes", "in less than a minute". Empty once the launch has passed.
 */
export function countdownText(now: Date, launch: Date = SEASON_2_LAUNCH): string {
  const ms = launch.getTime() - now.getTime()
  if (ms <= 0) return ''
  const totalMinutes = Math.floor(ms / 60_000)
  if (totalMinutes < 1) return 'in less than a minute'
  const days = Math.floor(totalMinutes / (24 * 60))
  const hours = Math.floor((totalMinutes % (24 * 60)) / 60)
  const minutes = totalMinutes % 60
  if (days > 0) return hours > 0 ? `in ${plural(days, 'day', 'days')}, ${plural(hours, 'hour', 'hours')}` : `in ${plural(days, 'day', 'days')}`
  if (hours > 0) return minutes > 0 ? `in ${plural(hours, 'hour', 'hours')}, ${plural(minutes, 'minute', 'minutes')}` : `in ${plural(hours, 'hour', 'hours')}`
  return `in ${plural(minutes, 'minute', 'minutes')}`
}

/**
 * True when the server is already running the new season's world. The world number
 * comes from aurora.season_records() (world_seq); a wipe makes it 2. Before that, or
 * when the number is unknown, the site still treats Season 1 as the running world.
 */
export function newSeasonWorldIsLive(worldSeq: number | null | undefined): boolean {
  return typeof worldSeq === 'number' && Number.isFinite(worldSeq) && worldSeq >= NEXT_SEASON
}

/**
 * Season pages (owner, 2026-12-01): every page of one season sits under /s<n>/, so all of
 * Season 1 stays together (/s1/records, /s1/metrics). The plain paths (/records, /metrics)
 * always mean the season being played. Lowercase, as every other path on the site.
 */
export function seasonPath(season: number, page: 'records' | 'metrics'): string {
  return `/s${season}/${page}`
}

/** The current season's records page. */
export const RECORDS_HREF = '/records'
export function seasonRecordsHref(season: number): string {
  return seasonPath(season, 'records')
}
