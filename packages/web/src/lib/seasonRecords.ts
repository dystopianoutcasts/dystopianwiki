/**
 * The home page's "Season records": the shape of aurora.season_records(p_server)
 * (T54, migration 034; T80, migration 042; the Ledger keys, migration 055), read
 * defensively, and the sixteen award cards built from it. Every per-character record shows twice, all-time this season and
 * among the living (owner standard, 2026-10-19).
 *
 * Pure of the Supabase client and the browser (the caller passes `rpc`), so all of it
 * is tested without either (seasonRecords.test.ts). Anything missing is null and the
 * card reads "No one yet".
 */
import { formatHoursSurvived } from './homeSummary'
import { isMissingFunction, type RpcCall } from './homeSummaryRpc'
import { VEHICLES_FEATURE_ENABLED } from '../config/features'

/** The function name and its one argument: auroraClient.rpc('season_records', { p_server }). */
export const SEASON_RECORDS_FN = 'season_records'

/** How long a missing function is left alone before it is asked for again. */
export const SEASON_RETRY_MS = 5 * 60_000

export const NO_ONE = 'No one yet'

/**
 * The named towns of "Visited every town" for the Season 2 world: the server mod OutcastLedger's
 * LG_Towns.lua T.NAMED (0.4.02), in order: 13 Kentucky towns, the added maps' Taylorsville, Haven
 * Fall, Dawn Town and Raccoon City, and Prince Edward Island's 6 towns. "The wilds" and the region
 * "south of Echo Creek" are not towns. Keep in step with aurora.ledger_towns() (migration 057) and
 * LEDGER_TOWNS in packages/shared/aurora/ledger.ts; seasonRecords.test.ts checks all three.
 */
export const SEASON_TOWNS: readonly string[] = [
  'Louisville', 'Muldraugh', 'March Ridge', 'Riverside', 'West Point', 'Jefferson', 'Rosewood', 'Valley Station',
  'Echo Creek', 'Irvington', 'Brandenburg', 'Ekron', 'Fallas Lake',
  'Taylorsville', 'Haven Fall', 'Dawn Town', 'Raccoon City',
  'Charlottetown', 'Summerside', 'Kensington', 'Alberton', 'Montague', 'Souris',
]

export interface FirstEvent {
  name: string
  t: string | null
  x: number | null
  y: number | null
  hoursSurvived: number | null
}
export interface MostKillsSeason { name: string; kills: number }
export interface MostKillsLife { name: string; kills: number; lifeNo: number | null; alive: boolean | null }
export interface LongestLife { name: string; hours: number; alive: boolean | null }
export interface MostKillsAlive { name: string; kills: number; lifeNo: number | null }
export interface LongestLifeAlive { name: string; hours: number }
export interface MostSkillsLife { name: string; skills: number; lifeNo: number | null; alive: boolean | null }
export interface MostSkillsAlive { name: string; skills: number; lifeNo: number | null }
export interface BiggestFaction { name: string; tag: string | null; ownerName: string | null; members: number }
export interface MostDistance { name: string; meters: number }
export interface MostCount { name: string; count: number }
export interface MostTime { name: string; seconds: number }
export interface TownFinisher { name: string; t: string | null }
export interface EveryTown {
  /** How many named towns the server counted (13). */
  towns: number
  /** Everyone who has been in all of them this season, the earliest finisher first. */
  finishers: TownFinisher[]
}

export interface SeasonRecords {
  worldSeq: number | null
  firstDeath: FirstEvent | null
  firstKill: FirstEvent | null
  mostKillsSeason: MostKillsSeason | null
  mostKillsOneLife: MostKillsLife | null
  mostKillsAlive: MostKillsAlive | null
  longestLife: LongestLife | null
  longestLifeAlive: LongestLifeAlive | null
  mostSkillsOneLife: MostSkillsLife | null
  mostSkillsAlive: MostSkillsAlive | null
  biggestFaction: BiggestFaction | null
  /** The Ledger awards (055). Null before the migration, before the mod update, or when nobody holds one. */
  mostDistanceDriven: MostDistance | null
  mostFishCaught: MostCount | null
  mostAnimalsHunted: MostCount | null
  mostForagingFinds: MostCount | null
  mostTimePlayed: MostTime | null
  mostInjuriesHealed: MostCount | null
  /** The "visited every town" list; null when the answer has no such key. */
  everyTown: EveryTown | null
  /** True when the answer carries any Ledger key (migration 055 applied). A saved Season 1 copy does not. */
  hasLedger: boolean
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function num(v: unknown): number | null {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v
  return typeof n === 'number' && Number.isFinite(n) ? n : null
}

function str(v: unknown): string | null {
  return typeof v === 'string' && v.trim() !== '' ? v.trim() : null
}

function bool(v: unknown): boolean | null {
  return typeof v === 'boolean' ? v : null
}

function when(v: unknown): string | null {
  const s = str(v)
  return s !== null && !Number.isNaN(new Date(s).getTime()) ? s : null
}

function firstEvent(v: unknown): FirstEvent | null {
  if (!isRecord(v)) return null
  const name = str(v.name)
  if (name === null) return null
  return { name, t: when(v.t), x: num(v.x), y: num(v.y), hoursSurvived: num(v.hours_survived) }
}

function mostKillsSeason(v: unknown): MostKillsSeason | null {
  if (!isRecord(v)) return null
  const name = str(v.name)
  const kills = num(v.kills)
  return name === null || kills === null ? null : { name, kills }
}

function mostKillsLife(v: unknown): MostKillsLife | null {
  if (!isRecord(v)) return null
  const name = str(v.name)
  const kills = num(v.kills)
  if (name === null || kills === null) return null
  return { name, kills, lifeNo: num(v.life_no), alive: bool(v.alive) }
}

function longestLife(v: unknown): LongestLife | null {
  if (!isRecord(v)) return null
  const name = str(v.name)
  const hours = num(v.hours)
  return name === null || hours === null ? null : { name, hours, alive: bool(v.alive) }
}

function mostKillsAlive(v: unknown): MostKillsAlive | null {
  if (!isRecord(v)) return null
  const name = str(v.name)
  const kills = num(v.kills)
  return name === null || kills === null ? null : { name, kills, lifeNo: num(v.life_no) }
}

function longestLifeAlive(v: unknown): LongestLifeAlive | null {
  if (!isRecord(v)) return null
  const name = str(v.name)
  const hours = num(v.hours)
  return name === null || hours === null ? null : { name, hours }
}

function mostSkillsLife(v: unknown): MostSkillsLife | null {
  if (!isRecord(v)) return null
  const name = str(v.name)
  const skills = num(v.skills)
  if (name === null || skills === null) return null
  return { name, skills, lifeNo: num(v.life_no), alive: bool(v.alive) }
}

function mostSkillsAlive(v: unknown): MostSkillsAlive | null {
  if (!isRecord(v)) return null
  const name = str(v.name)
  const skills = num(v.skills)
  return name === null || skills === null ? null : { name, skills, lifeNo: num(v.life_no) }
}

function biggestFaction(v: unknown): BiggestFaction | null {
  if (!isRecord(v)) return null
  const name = str(v.name)
  const members = num(v.members)
  if (name === null || members === null) return null
  return { name, tag: str(v.tag), ownerName: str(v.owner_name), members }
}

function mostDistance(v: unknown): MostDistance | null {
  if (!isRecord(v)) return null
  const name = str(v.name)
  const meters = num(v.meters)
  return name === null || meters === null || meters <= 0 ? null : { name, meters }
}

function mostCount(v: unknown): MostCount | null {
  if (!isRecord(v)) return null
  const name = str(v.name)
  const count = num(v.count)
  return name === null || count === null || count <= 0 ? null : { name, count }
}

function mostTime(v: unknown): MostTime | null {
  if (!isRecord(v)) return null
  const name = str(v.name)
  const seconds = num(v.seconds)
  return name === null || seconds === null || seconds <= 0 ? null : { name, seconds }
}

function everyTown(v: unknown): EveryTown | null {
  if (!isRecord(v)) return null
  const towns = num(v.towns)
  const finishers: TownFinisher[] = []
  if (Array.isArray(v.finishers)) {
    for (const f of v.finishers) {
      if (!isRecord(f)) continue
      const name = str(f.name)
      if (name !== null) finishers.push({ name, t: when(f.t) })
    }
  }
  return { towns: towns !== null && towns > 0 ? Math.floor(towns) : SEASON_TOWNS.length, finishers }
}

const LEDGER_KEYS = [
  'most_distance_driven',
  'most_fish_caught',
  'most_animals_hunted',
  'most_foraging_finds',
  'most_time_played',
  'most_injuries_healed',
  'every_town',
] as const

/** The RPC's JSON as SeasonRecords, or null when it is not an object at all. */
export function parseSeasonRecords(raw: unknown): SeasonRecords | null {
  if (!isRecord(raw)) return null
  return {
    worldSeq: num(raw.world_seq),
    firstDeath: firstEvent(raw.first_death),
    firstKill: firstEvent(raw.first_kill),
    mostKillsSeason: mostKillsSeason(raw.most_kills_season),
    mostKillsOneLife: mostKillsLife(raw.most_kills_one_life),
    mostKillsAlive: mostKillsAlive(raw.most_kills_alive),
    longestLife: longestLife(raw.longest_life),
    longestLifeAlive: longestLifeAlive(raw.longest_life_alive),
    mostSkillsOneLife: mostSkillsLife(raw.most_skills_one_life),
    mostSkillsAlive: mostSkillsAlive(raw.most_skills_alive),
    biggestFaction: biggestFaction(raw.biggest_faction),
    mostDistanceDriven: mostDistance(raw.most_distance_driven),
    mostFishCaught: mostCount(raw.most_fish_caught),
    mostAnimalsHunted: mostCount(raw.most_animals_hunted),
    mostForagingFinds: mostCount(raw.most_foraging_finds),
    mostTimePlayed: mostTime(raw.most_time_played),
    mostInjuriesHealed: mostCount(raw.most_injuries_healed),
    everyTown: everyTown(raw.every_town),
    hasLedger: LEDGER_KEYS.some((k) => k in raw),
  }
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** The viewer's local date, "Oct 3"; '' when the value is not a date. */
export function formatDate(t: string | null | undefined): string {
  if (!t) return ''
  const d = new Date(t)
  if (Number.isNaN(d.getTime())) return ''
  return `${MONTHS[d.getMonth()]} ${d.getDate()}`
}

/** The viewer's local date and time, "Oct 3, 12:10 AM"; '' when the value is not a date. */
export function formatWhen(t: string | null | undefined): string {
  const date = formatDate(t)
  if (date === '') return ''
  const d = new Date(t as string)
  const h = d.getHours()
  const hour12 = h % 12 === 0 ? 12 : h % 12
  const minutes = String(d.getMinutes()).padStart(2, '0')
  return `${date}, ${hour12}:${minutes} ${h < 12 ? 'AM' : 'PM'}`
}

const METERS_PER_MILE = 1609.344
const FEET_PER_METER = 3.28084

/** Meters driven as miles: "12.4 miles", "1 mile", "1,204 miles"; under a tenth of a mile, feet. */
export function formatMiles(meters: number): string {
  if (!Number.isFinite(meters) || meters <= 0) return '0 miles'
  const miles = meters / METERS_PER_MILE
  if (miles < 0.1) return `${Math.max(1, Math.round(meters * FEET_PER_METER)).toLocaleString('en-US')} feet`
  const shown = miles >= 100 ? Math.round(miles) : Math.round(miles * 10) / 10
  return `${shown.toLocaleString('en-US')} ${shown === 1 ? 'mile' : 'miles'}`
}

/** Active play seconds as "126 h 5 min", "45 min", or "Under a minute". */
export function formatPlayTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 60) return 'Under a minute'
  const hours = Math.floor(seconds / 3600)
  const minutes = Math.floor((seconds % 3600) / 60)
  if (hours === 0) return `${minutes} min`
  return `${hours.toLocaleString('en-US')} h ${minutes} min`
}

export interface AwardCard {
  key: string
  title: string
  holder: string
  value: string
  detail: string
  /** "See on the map" target, only for cards with a position. */
  mapHref: string | null
}

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`
}

function aliveWord(alive: boolean | null): string | null {
  if (alive === null) return null
  return alive ? 'still alive' : 'ended'
}

function join(parts: Array<string | null>): string {
  return parts.filter((p): p is string => p !== null && p !== '').join(', ')
}

function mapLink(e: FirstEvent): string | null {
  if (e.x === null || e.y === null) return null
  return `/map/?x=${Math.round(e.x)}&y=${Math.round(e.y)}&zoom=15`
}

function empty(key: string, title: string): AwardCard {
  return { key, title, holder: NO_ONE, value: '', detail: '', mapHref: null }
}

export interface AwardOptions {
  /** A saved season's copy: the Ledger cards are left out when the copy has no Ledger data (Season 1). */
  archive?: boolean
  /** Whether vehicle stats show ("Most distance driven"); defaults to config/features.ts (off since 2026-12-19). */
  vehicles?: boolean
}

/** The sixteen awards, the "most" records first and the one-time firsts last (owner, 2026-12-15):
 * the kills records and the biggest faction, then skill levels and longest lives (each
 * all-time record beside its living one), then the six Ledger awards (distance, fish, hunting,
 * foraging, time played, injuries healed), then the first kill and the first death, which
 * are won once and never change hands. A missing holder reads "No one yet". A saved season
 * without Ledger data (`archive`) keeps its ten cards, as it always had. */
export function awardCards(r: SeasonRecords | null, opts: AwardOptions = {}): AwardCard[] {
  const d = r?.firstDeath ?? null
  const k = r?.firstKill ?? null
  const ms = r?.mostKillsSeason ?? null
  const ml = r?.mostKillsOneLife ?? null
  const ka = r?.mostKillsAlive ?? null
  const ll = r?.longestLife ?? null
  const la = r?.longestLifeAlive ?? null
  const sl = r?.mostSkillsOneLife ?? null
  const sa = r?.mostSkillsAlive ?? null
  const bf = r?.biggestFaction ?? null
  const dd = r?.mostDistanceDriven ?? null
  const fc = r?.mostFishCaught ?? null
  const ah = r?.mostAnimalsHunted ?? null
  const ff = r?.mostForagingFinds ?? null
  const tp = r?.mostTimePlayed ?? null
  const ih = r?.mostInjuriesHealed ?? null
  // VEHICLES_FEATURE_ENABLED (config/features.ts): off, the distance-driven card is left out.
  const showVehicles = opts.vehicles ?? VEHICLES_FEATURE_ENABLED
  const ledger: AwardCard[] = [
    ...(showVehicles
      ? [
          dd
            ? { key: 'most-distance-driven', title: 'Most distance driven', holder: dd.name, value: formatMiles(dd.meters), detail: '', mapHref: null }
            : empty('most-distance-driven', 'Most distance driven'),
        ]
      : []),
    fc
      ? { key: 'most-fish-caught', title: 'Most fish caught', holder: fc.name, value: plural(fc.count, 'fish', 'fish'), detail: '', mapHref: null }
      : empty('most-fish-caught', 'Most fish caught'),
    ah
      ? { key: 'most-animals-hunted', title: 'Most animals hunted', holder: ah.name, value: plural(ah.count, 'animal', 'animals'), detail: '', mapHref: null }
      : empty('most-animals-hunted', 'Most animals hunted'),
    ff
      ? { key: 'most-foraging-finds', title: 'Most foraging finds', holder: ff.name, value: plural(ff.count, 'find', 'finds'), detail: '', mapHref: null }
      : empty('most-foraging-finds', 'Most foraging finds'),
    tp
      ? { key: 'most-time-played', title: 'Most time played', holder: tp.name, value: formatPlayTime(tp.seconds), detail: '', mapHref: null }
      : empty('most-time-played', 'Most time played'),
    ih
      ? { key: 'most-injuries-healed', title: 'Most injuries healed', holder: ih.name, value: plural(ih.count, 'injury', 'injuries'), detail: '', mapHref: null }
      : empty('most-injuries-healed', 'Most injuries healed'),
  ]
  const showLedger = opts.archive !== true || r?.hasLedger === true
  const cards: AwardCard[] = [
    ms
      ? {
          key: 'most-kills-season',
          title: 'Most kills this season',
          holder: ms.name,
          value: plural(ms.kills, 'kill', 'kills'),
          detail: '',
          mapHref: null,
        }
      : empty('most-kills-season', 'Most kills this season'),
    ml
      ? {
          key: 'most-kills-life',
          title: 'Most kills in one life',
          holder: ml.name,
          value: plural(ml.kills, 'kill', 'kills'),
          detail: join([ml.lifeNo === null ? null : `life ${ml.lifeNo}`, aliveWord(ml.alive)]),
          mapHref: null,
        }
      : empty('most-kills-life', 'Most kills in one life'),
    ka
      ? {
          key: 'most-kills-alive',
          title: 'Most kills, alive now',
          holder: ka.name,
          value: plural(ka.kills, 'kill', 'kills'),
          detail: ka.lifeNo === null ? '' : `life ${ka.lifeNo}`,
          mapHref: null,
        }
      : empty('most-kills-alive', 'Most kills, alive now'),
    bf
      ? {
          key: 'biggest-faction',
          title: 'Biggest faction',
          holder: bf.name,
          value: plural(bf.members, 'member', 'members'),
          detail: join([bf.tag === null ? null : `tag ${bf.tag}`, bf.ownerName === null ? null : `led by ${bf.ownerName}`]),
          mapHref: null,
        }
      : empty('biggest-faction', 'Biggest faction'),
    sl
      ? {
          key: 'most-skills-life',
          title: 'Most skill levels in one life',
          holder: sl.name,
          value: plural(sl.skills, 'skill level', 'skill levels'),
          detail: join([sl.lifeNo === null ? null : `life ${sl.lifeNo}`, aliveWord(sl.alive)]),
          mapHref: null,
        }
      : empty('most-skills-life', 'Most skill levels in one life'),
    sa
      ? {
          key: 'most-skills-alive',
          title: 'Most skill levels, alive now',
          holder: sa.name,
          value: plural(sa.skills, 'skill level', 'skill levels'),
          detail: sa.lifeNo === null ? '' : `life ${sa.lifeNo}`,
          mapHref: null,
        }
      : empty('most-skills-alive', 'Most skill levels, alive now'),
    ll
      ? {
          key: 'longest-life',
          title: 'Longest life this season',
          holder: ll.name,
          value: formatHoursSurvived(ll.hours),
          detail: aliveWord(ll.alive) ?? '',
          mapHref: null,
        }
      : empty('longest-life', 'Longest life this season'),
    la
      ? {
          key: 'longest-life-alive',
          title: 'Longest living survivor',
          holder: la.name,
          value: formatHoursSurvived(la.hours),
          detail: '',
          mapHref: null,
        }
      : empty('longest-life-alive', 'Longest living survivor'),
    ...(showLedger ? ledger : []),
    k
      ? {
          key: 'first-kill',
          title: 'First kill of the season',
          holder: k.name,
          value: formatWhen(k.t),
          detail: '',
          mapHref: mapLink(k),
        }
      : empty('first-kill', 'First kill of the season'),
    d
      ? {
          key: 'first-death',
          title: 'First death of the season',
          holder: d.name,
          value: d.hoursSurvived === null ? '' : `survived ${formatHoursSurvived(d.hoursSurvived)}`,
          detail: formatDate(d.t),
          mapHref: mapLink(d),
        }
      : empty('first-death', 'First death of the season'),
  ]
  return cards
}

/** "Season 3 records", or plain "Season records" when the season is not known. */
export function sectionTitle(worldSeq: number | null | undefined): string {
  return typeof worldSeq === 'number' && Number.isFinite(worldSeq) ? `Season ${worldSeq} records` : 'Season records'
}

/** The "Visited every town" block's text (lib so the block and its test share it). */
export const EVERY_TOWN_TITLE = 'Visited every town'
export const EVERY_TOWN_EMPTY = 'No one has finished yet.'

/** The finisher list shows this many names until the viewer asks for all of them. */
export const EVERY_TOWN_SHOWN = 50

/** The names to show: the first EVERY_TOWN_SHOWN, or all of them once expanded. */
export function visibleFinishers(finishers: readonly TownFinisher[], expanded: boolean): readonly TownFinisher[] {
  return expanded || finishers.length <= EVERY_TOWN_SHOWN ? finishers : finishers.slice(0, EVERY_TOWN_SHOWN)
}

/** What the list is and how to get on it, in one sentence. */
export function everyTownLead(towns: number = SEASON_TOWNS.length): string {
  const list = SEASON_TOWNS.join(', ')
  return `Be in all ${towns} towns this season (${list}) and you join this list, earliest finisher first.`
}

export const UNAVAILABLE_LINE = 'Records start counting when the season tracker goes live.'

export interface SeasonResult {
  records: SeasonRecords | null
  /** The function does not exist yet (034 not applied). */
  unavailable: boolean
}

/** Epoch ms before which the function is not asked for again. */
let closedUntil = 0

/** Test seam: forget that the function was found missing. */
export function resetSeasonProbe(): void {
  closedUntil = 0
}

/**
 * Ask for the records. A missing function (PGRST202) closes the call for SEASON_RETRY_MS
 * and answers `unavailable` without asking; any other error is a plain null result.
 */
export async function callSeasonRecords(rpc: RpcCall, serverId: string, now: number = Date.now()): Promise<SeasonResult> {
  if (now < closedUntil) return { records: null, unavailable: true }
  const { data, error } = await rpc(SEASON_RECORDS_FN, { p_server: serverId })
  if (error) {
    if (isMissingFunction(error)) {
      closedUntil = now + SEASON_RETRY_MS
      return { records: null, unavailable: true }
    }
    return { records: null, unavailable: false }
  }
  closedUntil = 0
  return { records: parseSeasonRecords(data), unavailable: false }
}
