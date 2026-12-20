import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test, beforeEach } from 'node:test'
import {
  NO_ONE,
  SEASON_TOWNS,
  formatMiles,
  formatPlayTime,
  SEASON_RECORDS_FN,
  SEASON_RETRY_MS,
  awardCards,
  callSeasonRecords,
  formatDate,
  formatWhen,
  parseSeasonRecords,
  resetSeasonProbe,
  sectionTitle,
} from './seasonRecords'
import type { RpcResult } from './homeSummaryRpc'
import { CURRENT_SEASON } from './season'

const FULL = {
  world_seq: 1,
  world_started_at: '2026-10-03T00:10:00+00:00',
  first_death: { name: 'Rax', t: new Date(2026, 9, 3, 14, 5).toISOString(), x: 8350.4, y: 11750, hours_survived: 2.5 },
  first_kill: { name: 'Fanare', t: new Date(2026, 9, 3, 0, 10).toISOString(), x: 8300, y: 11700 },
  most_kills_season: { name: 'Skye', kills: 412 },
  most_kills_one_life: { name: 'Skye', kills: 311, life_no: 2, alive: true },
  most_kills_alive: { name: 'Fanare', kills: 120, life_no: 1 },
  longest_life: { name: 'Hokalt', hours: 96.4, alive: false, started_at: '2026-10-03T00:10:00+00:00' },
  longest_life_alive: { name: 'Skye', hours: 50.2, started_at: '2026-10-04T00:10:00+00:00' },
  most_skills_one_life: { name: 'Hokalt', skills: 157, life_no: 1, alive: false },
  most_skills_alive: { name: 'Skye', skills: 92, life_no: 2 },
  biggest_faction: { name: 'The Outcasts', tag: 'OUT', owner_name: 'Rax', members: 7 },
  most_distance_driven: { name: 'Roadie', meters: 32187 },
  most_fish_caught: { name: 'Angler', count: 41 },
  most_animals_hunted: { name: 'Hunter', count: 1 },
  most_foraging_finds: { name: 'Forager', count: 230 },
  most_time_played: { name: 'Lifer', seconds: 453_900 },
  most_injuries_healed: { name: 'Medic', count: 12 },
  every_town: {
    towns: 13,
    finishers: [
      { name: 'Roadie', t: new Date(2026, 11, 21, 18, 30).toISOString() },
      { name: 'Lifer', t: new Date(2026, 11, 23, 9, 5).toISOString() },
    ],
  },
}

const EMPTY = {
  world_seq: null,
  first_death: null,
  first_kill: null,
  most_kills_season: null,
  most_kills_one_life: null,
  most_kills_alive: null,
  longest_life: null,
  longest_life_alive: null,
  most_skills_one_life: null,
  most_skills_alive: null,
  biggest_faction: null,
}

beforeEach(() => resetSeasonProbe())

test('parse: a full answer keeps every award', () => {
  const r = parseSeasonRecords(FULL)
  assert.ok(r)
  assert.equal(r.worldSeq, 1)
  assert.equal(r.firstDeath?.name, 'Rax')
  assert.equal(r.firstDeath?.hoursSurvived, 2.5)
  assert.equal(r.mostKillsSeason?.kills, 412)
  assert.equal(r.mostKillsOneLife?.lifeNo, 2)
  assert.equal(r.mostKillsOneLife?.alive, true)
  assert.equal(r.longestLife?.alive, false)
  assert.equal(r.biggestFaction?.members, 7)
  assert.deepEqual(r.mostKillsAlive, { name: 'Fanare', kills: 120, lifeNo: 1 })
  assert.deepEqual(r.longestLifeAlive, { name: 'Skye', hours: 50.2 })
  assert.deepEqual(r.mostSkillsOneLife, { name: 'Hokalt', skills: 157, lifeNo: 1, alive: false })
  assert.deepEqual(r.mostSkillsAlive, { name: 'Skye', skills: 92, lifeNo: 2 })
})

test('parse: a broken skills or living award is dropped alone', () => {
  const r = parseSeasonRecords({
    ...FULL,
    most_skills_one_life: { name: 'Hokalt', skills: 'lots' },
    most_skills_alive: { name: ' ', skills: 3 },
    most_kills_alive: { kills: 4 },
    longest_life_alive: { name: 'Skye', hours: '7.5' },
  })
  assert.ok(r)
  assert.equal(r.mostSkillsOneLife, null)
  assert.equal(r.mostSkillsAlive, null)
  assert.equal(r.mostKillsAlive, null)
  assert.deepEqual(r.longestLifeAlive, { name: 'Skye', hours: 7.5 })
  assert.equal(r.mostKillsOneLife?.kills, 311)
})

test('parse: partial answers drop only the broken award', () => {
  const r = parseSeasonRecords({
    world_seq: 'x',
    first_death: { name: '   ', t: 'whenever' },
    first_kill: { name: 'Fanare', t: 'not a date', x: 'NaN', y: 5 },
    most_kills_season: { name: 'Skye' },
    most_kills_one_life: { name: 'Skye', kills: '9' },
    longest_life: { name: 'Hokalt', hours: Infinity },
    biggest_faction: { name: 'Gang', members: 3 },
  })
  assert.ok(r)
  assert.equal(r.worldSeq, null)
  assert.equal(r.firstDeath, null)
  assert.deepEqual(r.firstKill, { name: 'Fanare', t: null, x: null, y: 5, hoursSurvived: null })
  assert.equal(r.mostKillsSeason, null)
  assert.deepEqual(r.mostKillsOneLife, { name: 'Skye', kills: 9, lifeNo: null, alive: null })
  assert.equal(r.longestLife, null)
  assert.deepEqual(r.biggestFaction, { name: 'Gang', tag: null, ownerName: null, members: 3 })
})

test('parse: garbage is null or all-empty', () => {
  for (const g of [null, undefined, 5, 'x', [], [1]]) assert.equal(parseSeasonRecords(g), null)
  const r = parseSeasonRecords({ first_death: 'x', first_kill: [], most_kills_season: 7 })
  assert.ok(r)
  assert.equal(r.firstDeath, null)
  assert.equal(r.firstKill, null)
  assert.equal(r.mostKillsSeason, null)
})

test('formatWhen and formatDate: local date and 12-hour time', () => {
  assert.equal(formatDate(new Date(2026, 9, 3, 0, 10).toISOString()), 'Oct 3')
  assert.equal(formatWhen(new Date(2026, 9, 3, 0, 10).toISOString()), 'Oct 3, 12:10 AM')
  assert.equal(formatWhen(new Date(2026, 9, 3, 12, 5).toISOString()), 'Oct 3, 12:05 PM')
  assert.equal(formatWhen(new Date(2026, 11, 25, 23, 59).toISOString()), 'Dec 25, 11:59 PM')
  assert.equal(formatWhen('nope'), '')
  assert.equal(formatWhen(null), '')
  assert.equal(formatDate(undefined), '')
})

test('cards: a full fixture, sixteen cards, the "most" records first and the one-time firsts last', () => {
  const cards = awardCards(parseSeasonRecords(FULL), { vehicles: true })
  assert.deepEqual(
    cards.map((c) => c.title),
    [
      'Most kills this season',
      'Most kills in one life',
      'Most kills, alive now',
      'Biggest faction',
      'Most skill levels in one life',
      'Most skill levels, alive now',
      'Longest life this season',
      'Longest living survivor',
      'Most distance driven',
      'Most fish caught',
      'Most animals hunted',
      'Most foraging finds',
      'Most time played',
      'Most injuries healed',
      'First kill of the season',
      'First death of the season',
    ],
  )
  assert.deepEqual(
    cards.map((c) => [c.holder, c.value, c.detail]),
    [
      ['Skye', '412 kills', ''],
      ['Skye', '311 kills', 'life 2, still alive'],
      ['Fanare', '120 kills', 'life 1'],
      ['The Outcasts', '7 members', 'tag OUT, led by Rax'],
      ['Hokalt', '157 skill levels', 'life 1, ended'],
      ['Skye', '92 skill levels', 'life 2'],
      ['Hokalt', '4 days 0 h', 'ended'],
      ['Skye', '2 days 2 h', ''],
      ['Roadie', '20 miles', ''],
      ['Angler', '41 fish', ''],
      ['Hunter', '1 animal', ''],
      ['Forager', '230 finds', ''],
      ['Lifer', '126 h 5 min', ''],
      ['Medic', '12 injuries', ''],
      ['Fanare', 'Oct 3, 12:10 AM', ''],
      ['Rax', 'survived 2 h', 'Oct 3'],
    ],
  )
  assert.equal(cards[14].mapHref, '/map/?x=8300&y=11700&zoom=15')
  assert.equal(cards[15].mapHref, '/map/?x=8350&y=11750&zoom=15')
  assert.deepEqual(cards.slice(0, 14).map((c) => c.mapHref), Array(14).fill(null))
})

test('cards: the six Ledger cards sit with the "most" cards, before the two firsts, never after', () => {
  const keys = awardCards(null, { vehicles: true }).map((c) => c.key)
  assert.deepEqual(keys.slice(-2), ['first-kill', 'first-death'])
  assert.deepEqual(keys.slice(8, 14), [
    'most-distance-driven',
    'most-fish-caught',
    'most-animals-hunted',
    'most-foraging-finds',
    'most-time-played',
    'most-injuries-healed',
  ])
})

test('cards: a saved season without Ledger data keeps its ten cards; with Ledger data it shows sixteen', () => {
  // Season 1's saved JSON has no Ledger keys at all (not null ones).
  const old: Record<string, unknown> = { ...FULL }
  for (const k of ['most_distance_driven', 'most_fish_caught', 'most_animals_hunted', 'most_foraging_finds', 'most_time_played', 'most_injuries_healed', 'every_town']) delete old[k]
  const season1 = parseSeasonRecords(old)
  assert.ok(season1)
  assert.equal(season1.hasLedger, false)
  const cards = awardCards(season1, { archive: true })
  assert.equal(cards.length, 10)
  assert.ok(!cards.some((c) => c.key === 'most-fish-caught'))
  assert.equal(awardCards(parseSeasonRecords(FULL), { archive: true, vehicles: true }).length, 16)
  // The live page and the teaser always show sixteen, empty or not.
  assert.equal(awardCards(season1, { vehicles: true }).length, 16)
  assert.equal(awardCards(null, { vehicles: true }).length, 16)
})

// 2026-12-19: vehicle stats are behind VEHICLES_FEATURE_ENABLED (config/features.ts), off for now.
test('vehicles off (the default): no "Most distance driven" card; the other fifteen keep their order', () => {
  const on = awardCards(parseSeasonRecords(FULL), { vehicles: true }).map((c) => c.key)
  const off = awardCards(parseSeasonRecords(FULL)).map((c) => c.key)
  assert.equal(off.includes('most-distance-driven'), false)
  assert.deepEqual(off, on.filter((k) => k !== 'most-distance-driven'))
  assert.equal(awardCards(null).length, 15)
  assert.equal(awardCards(null, { vehicles: false }).some((c) => c.key === 'most-distance-driven'), false)
})

test('parse: the Ledger keys, and a broken one is dropped alone', () => {
  const r = parseSeasonRecords({
    ...FULL,
    most_fish_caught: { name: 'Angler', count: 'lots' },
    most_animals_hunted: { name: 'Hunter', count: 0 },
    most_time_played: { name: ' ', seconds: 5 },
    every_town: { towns: 13, finishers: [{ name: 'A', t: 'nope' }, { t: '2026-12-21T00:00:00Z' }, 'x', { name: 'B', t: '2026-12-22T00:00:00Z' }] },
  })
  assert.ok(r)
  assert.equal(r.hasLedger, true)
  assert.deepEqual(r.mostDistanceDriven, { name: 'Roadie', meters: 32187 })
  assert.equal(r.mostFishCaught, null)
  assert.equal(r.mostAnimalsHunted, null)
  assert.equal(r.mostTimePlayed, null)
  assert.equal(r.mostInjuriesHealed?.count, 12)
  assert.deepEqual(r.everyTown, { towns: 13, finishers: [{ name: 'A', t: null }, { name: 'B', t: '2026-12-22T00:00:00Z' }] })
})

test('formatMiles and formatPlayTime', () => {
  assert.equal(formatMiles(32187), '20 miles')
  assert.equal(formatMiles(1609.344), '1 mile')
  assert.equal(formatMiles(20_000_000), '12,427 miles')
  assert.equal(formatMiles(8000), '5 miles')
  assert.equal(formatMiles(50), '164 feet')
  assert.equal(formatMiles(0), '0 miles')
  assert.equal(formatPlayTime(30), 'Under a minute')
  assert.equal(formatPlayTime(45 * 60), '45 min')
  assert.equal(formatPlayTime(3600), '1 h 0 min')
  assert.equal(formatPlayTime(453_900), '126 h 5 min')
})

test('the town list is one constant of 23 (Season 2) and matches the SQL and the ingest', () => {
  assert.equal(SEASON_TOWNS.length, 23)
  assert.equal(new Set(SEASON_TOWNS).size, SEASON_TOWNS.length, 'no name twice')
  assert.ok(!SEASON_TOWNS.includes('The wilds'))
  const sql = readFileSync(new URL('../../../../supabase/migrations/057_aurora_ledger_towns_season2.sql', import.meta.url), 'utf8')
  const fn = /FUNCTION aurora\.ledger_towns\(\)[\s\S]*?ARRAY\[([\s\S]*?)\]/.exec(sql)
  assert.ok(fn, 'ledger_towns in 057')
  const inSql = [...fn[1].matchAll(/'([^']+)'/g)].map((m) => m[1])
  assert.deepEqual(inSql, [...SEASON_TOWNS])
  const ingest = readFileSync(new URL('../../../shared/aurora/ledger.ts', import.meta.url), 'utf8')
  const arr = /LEDGER_TOWNS: readonly string\[\] = \[([\s\S]*?)\]/.exec(ingest)
  assert.ok(arr, 'LEDGER_TOWNS in ledger.ts')
  assert.deepEqual([...arr[1].matchAll(/'([^']+)'/g)].map((m) => m[1]), [...SEASON_TOWNS])
})

test('cards: an empty fixture and a missing answer give sixteen "No one yet" cards', () => {
  for (const r of [parseSeasonRecords(EMPTY), null]) {
    const cards = awardCards(r, { vehicles: true })
    assert.equal(cards.length, 16)
    for (const c of cards) {
      assert.equal(c.holder, NO_ONE)
      assert.equal(c.value, '')
      assert.equal(c.detail, '')
      assert.equal(c.mapHref, null)
    }
  }
  assert.equal(NO_ONE, 'No one yet')
})

test('cards: singular words, and no map link without a position', () => {
  const cards = awardCards(
    parseSeasonRecords({
      first_death: { name: 'Rax', t: null, x: 1 },
      most_kills_season: { name: 'Skye', kills: 1 },
      biggest_faction: { name: 'Solo', members: 1 },
      most_skills_alive: { name: 'Newbie', skills: 1, life_no: 1 },
    }),
  )
  const byKey = (k: string) => cards.find((c) => c.key === k)
  assert.equal(byKey('first-death')?.holder, 'Rax')
  assert.equal(byKey('first-death')?.mapHref, null)
  assert.equal(byKey('most-kills-season')?.value, '1 kill')
  assert.equal(byKey('biggest-faction')?.value, '1 member')
  assert.equal(byKey('most-skills-alive')?.value, '1 skill level')
})

test('sectionTitle: CURRENT_SEASON, never world_seq', () => {
  assert.equal(CURRENT_SEASON, 2)
  assert.equal(sectionTitle(), 'Season 2 records')
  assert.equal(sectionTitle(3), 'Season 3 records')
})

const MISSING: RpcResult = { data: null, error: { message: 'Could not find the function aurora.season_records(p_server)', code: 'PGRST202' } }

test('call: PGRST202 is unavailable and rests five minutes; success clears it', async () => {
  const calls: Array<{ fn: string; args: Record<string, unknown> }> = []
  let answer: RpcResult = MISSING
  const rpc = async (fn: string, args: Record<string, unknown>) => {
    calls.push({ fn, args })
    return answer
  }
  const t0 = 1_000_000
  assert.deepEqual(await callSeasonRecords(rpc, 'outcasts-main', t0), { records: null, unavailable: true })
  assert.deepEqual(calls, [{ fn: SEASON_RECORDS_FN, args: { p_server: 'outcasts-main' } }])
  assert.equal(SEASON_RECORDS_FN, 'season_records')
  // Inside the rest: still unavailable, no new call.
  assert.equal((await callSeasonRecords(rpc, 'outcasts-main', t0 + 60_000)).unavailable, true)
  assert.equal(calls.length, 1)
  // After the rest it asks again, and a real answer is parsed.
  answer = { data: FULL, error: null }
  const r = await callSeasonRecords(rpc, 'outcasts-main', t0 + SEASON_RETRY_MS)
  assert.equal(calls.length, 2)
  assert.equal(r.unavailable, false)
  assert.equal(r.records?.mostKillsSeason?.name, 'Skye')
})

test('call: another error is a plain null, not a rest', async () => {
  let n = 0
  const rpc = async () => {
    n += 1
    return { data: null, error: { message: 'boom', code: '500' } } as RpcResult
  }
  assert.deepEqual(await callSeasonRecords(rpc, 's', 1), { records: null, unavailable: false })
  await callSeasonRecords(rpc, 's', 2)
  assert.equal(n, 2)
})
