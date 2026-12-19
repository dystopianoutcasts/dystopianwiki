import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'
import {
  ACHIEVEMENTS_LATEST_FN,
  ACHIEVEMENTS_RETRY_MS,
  ACHIEVEMENT_COUNTS_FN,
  achievementCounterValue,
  arrivalText,
  callAchievementCounts,
  callLatestAchievements,
  fallbackAwardName,
  newestArrival,
  parseAchievementCounts,
  parseLatestAchievements,
  resetAchievementsProbe,
  rowParts,
  rowText,
} from './achievements'
import type { RpcResult } from './homeSummaryRpc'
import { LatestAchievementsView } from '../components/landing/LatestAchievementsView'
import { staticMarkup } from '../components/landing/staticMarkup'

const NOW = new Date('2026-12-19T18:00:00.000Z')

function raw(username: string, awardId: string, minutesAgo: number, extra: Record<string, unknown> = {}) {
  return {
    username,
    display_name: null,
    award_id: awardId,
    award_type: 'rung',
    name: null,
    at: new Date(NOW.getTime() - minutesAgo * 60_000).toISOString(),
    ...extra,
  }
}

beforeEach(() => resetAchievementsProbe())

// ---- parsing ----------------------------------------------------------------------

test('parseAchievementCounts reads the RPC answer', () => {
  assert.deepEqual(parseAchievementCounts({ today: 4, season: 120, day_tz: 'America/Chicago', world_seq: 2 }), {
    today: 4,
    season: 120,
    dayTz: 'America/Chicago',
    worldSeq: 2,
  })
  assert.deepEqual(parseAchievementCounts({ today: 0, season: 0, day_tz: null, world_seq: null }), {
    today: 0,
    season: 0,
    dayTz: null,
    worldSeq: null,
  })
})

test('parseAchievementCounts rejects a wrong shape', () => {
  for (const bad of [null, undefined, 'x', [], {}, { today: 1 }, { today: -1, season: 2 }, { today: 'a', season: 2 }, { today: 1, season: NaN }]) {
    assert.equal(parseAchievementCounts(bad), null, JSON.stringify(bad))
  }
  assert.equal(achievementCounterValue(null, 'today'), null)
  assert.equal(achievementCounterValue({ today: 3, season: 9, dayTz: null, worldSeq: null }, 'season'), 9)
})

test('parseLatestAchievements reads items newest first, with fallback names', () => {
  const parsed = parseLatestAchievements({
    world_seq: 2,
    items: [
      raw('older', 'combat_kills_1', 9, { name: 'First Blood' }),
      raw('Fanare', 'combat:2', 1, { name: '  ', award_type: 'tier', display_name: 'Fan' }),
    ],
  })
  assert.ok(parsed)
  assert.equal(parsed.worldSeq, 2)
  assert.deepEqual(
    parsed.items.map((i) => [i.username, i.displayName, i.name, i.awardType, i.key]),
    [
      ['Fanare', 'Fan', 'Combat Tier 2', 'tier', 'Fanare:combat:2'],
      ['older', null, 'First Blood', 'rung', 'older:combat_kills_1'],
    ],
  )
})

test('parseLatestAchievements skips unreadable entries and rejects a wrong shape', () => {
  const parsed = parseLatestAchievements({
    items: [raw('ok', 'a_b', 1), null, 'x', { username: 'x' }, raw('', 'a', 1), raw('bad', 'a', 1, { at: 'not a date' }), raw('t', 'a', 1, { award_type: 'medal' })],
  })
  assert.ok(parsed)
  assert.deepEqual(parsed.items.map((i) => i.username), ['ok', 't'])
  assert.equal(parsed.items[1].awardType, null, 'an unknown type reads null, the row is kept')
  assert.equal(parsed.worldSeq, null)
  for (const bad of [null, 'x', [], {}, { items: 'x' }, { items: {} }]) {
    assert.equal(parseLatestAchievements(bad), null, JSON.stringify(bad))
  }
  assert.deepEqual(parseLatestAchievements({ items: [] })?.items, [])
})

test('fallbackAwardName makes a readable name from an id', () => {
  assert.equal(fallbackAwardName('combat_kills_1'), 'Combat Kills 1')
  assert.equal(fallbackAwardName('combat:2'), 'Combat Tier 2')
  assert.equal(fallbackAwardName('  guide__boat '), 'Guide Boat')
})

// ---- row text ---------------------------------------------------------------------

test('rowText, rowParts and arrivalText follow the name mode and say how long ago', () => {
  const item = parseLatestAchievements({ items: [raw('fanare99', 'combat_kills_1', 2, { name: 'First Blood', display_name: 'Fanare' })] })!.items[0]
  assert.deepEqual(rowParts(item, 'character', NOW), { who: 'Fanare', what: 'First Blood', when: '2 minutes ago' })
  assert.deepEqual(rowParts(item, 'account', NOW), { who: 'fanare99', what: 'First Blood', when: '2 minutes ago' })
  assert.equal(rowText(item, 'character', NOW), 'Fanare unlocked First Blood, 2 minutes ago')
  assert.equal(rowText(item, 'account', NOW), 'fanare99 unlocked First Blood, 2 minutes ago')
  assert.equal(arrivalText(item, 'character'), 'Fanare unlocked First Blood')
  // A player with no survivor name shows the username in either mode.
  const plain = parseLatestAchievements({ items: [raw('rax', 'a_b', 0.2)] })!.items[0]
  assert.equal(rowText(plain, 'character', NOW), 'rax unlocked A B, just now')
  const hour = parseLatestAchievements({ items: [raw('rax', 'a_b', 61)] })!.items[0]
  assert.equal(rowParts(hour, 'account', NOW).when, '1 hour ago')
})

test('text is carried as data: markup in a name stays text, never HTML', () => {
  const evil = parseLatestAchievements({ items: [raw('<img src=x onerror=alert(1)>', 'a', 1, { name: '<b>Boom</b>' })] })!.items[0]
  const html = staticMarkup(
    LatestAchievementsView({ titleId: 't', items: [evil], mode: 'account', now: NOW, loading: false, failed: false, announcement: '' }),
  )
  assert.ok(!html.includes('<img'), html)
  assert.ok(!html.includes('<b>Boom'), html)
  assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt;'), html)
  assert.ok(html.includes('&lt;b&gt;Boom&lt;/b&gt;'), html)
})

// ---- the newest arrival -----------------------------------------------------------

test('newestArrival: nothing on the first load, the newest new row afterwards', () => {
  const a = parseLatestAchievements({ items: [raw('a', 'x', 5), raw('b', 'x', 6)] })!.items
  assert.equal(newestArrival(null, a), null, 'the first list is never announced')
  assert.equal(newestArrival(a, a), null, 'nothing new')
  assert.equal(newestArrival(a, []), null)
  const next = parseLatestAchievements({ items: [raw('c', 'y', 0), raw('d', 'y', 1), raw('a', 'x', 5)] })!.items
  assert.equal(newestArrival(a, next)?.key, 'c:y', 'the newest of two arrivals')
  // A row that only slides into the window from the older side is not an arrival.
  const slid = parseLatestAchievements({ items: [raw('a', 'x', 5), raw('b', 'x', 6), raw('old', 'z', 50)] })!.items
  assert.equal(newestArrival(a, slid), null)
  // The earlier list was empty: any row is an arrival.
  assert.equal(newestArrival([], a)?.key, 'a:x')
})

// ---- the view states --------------------------------------------------------------

function view(props: Partial<Parameters<typeof LatestAchievementsView>[0]>): string {
  return staticMarkup(
    LatestAchievementsView({
      titleId: 't',
      items: null,
      mode: 'character',
      now: NOW,
      loading: false,
      failed: false,
      announcement: '',
      ...props,
    }),
  )
}

test('view: loading, empty, error with no list, error keeping the last list', () => {
  assert.ok(view({ loading: true }).includes('Loading the latest achievements.'))
  const empty = view({ items: [] })
  assert.ok(empty.includes('No achievements yet this season.'))
  assert.ok(!empty.includes('<ol'), 'no empty list element')
  assert.ok(view({ failed: true }).includes('Could not load the latest achievements right now.'))
  const items = parseLatestAchievements({ items: [raw('rax', 'combat_kills_1', 3, { name: 'First Blood' })] })!.items
  const kept = view({ items, failed: true })
  assert.ok(kept.includes('rax') && kept.includes('First Blood'), 'the last good list stays')
  assert.ok(kept.includes('Showing the last list we have'), 'and the error is said in plain words')
})

test('view: a semantic list, newest first, and one polite live region holding only the arrival', () => {
  const items = parseLatestAchievements({ items: [raw('old', 'a_b', 30), raw('new', 'c_d', 1)] })!.items
  const html = view({ items, announcement: 'new unlocked C D' })
  assert.ok(html.includes('<ol class="ach-feed" aria-label="Latest achievements, newest first">'), html)
  assert.equal((html.match(/<li /g) ?? []).length, 2)
  assert.ok(html.indexOf('new') < html.indexOf('old'), 'newest first')
  assert.ok(html.includes('<time '), 'the time is a <time> element')
  assert.ok(html.includes('1 minute ago') && html.includes('30 minutes ago'))
  assert.equal((html.match(/aria-live="polite"/g) ?? []).length, 1, 'one live region')
  assert.ok(html.includes('role="status"'))
  assert.ok(html.includes('>new unlocked C D</p>'), 'it holds the arrival, not the list')
  assert.ok(html.includes('aria-labelledby="t"') && html.includes('id="t"'), 'the section is labelled by its heading')
})

// ---- the RPC calls ----------------------------------------------------------------

function rpcReturning(result: RpcResult, calls: Array<[string, Record<string, unknown>]> = []) {
  return (fn: string, args: Record<string, unknown>) => {
    calls.push([fn, args])
    return Promise.resolve(result)
  }
}

test('callAchievementCounts sends the viewer time zone, as the home summary does', async () => {
  const calls: Array<[string, Record<string, unknown>]> = []
  const r = await callAchievementCounts(
    rpcReturning({ data: { today: 2, season: 5, day_tz: 'Asia/Tokyo', world_seq: 1 }, error: null }, calls),
    'main',
    'Asia/Tokyo',
  )
  assert.deepEqual(calls, [[ACHIEVEMENT_COUNTS_FN, { p_server: 'main', p_tz: 'Asia/Tokyo' }]])
  assert.deepEqual(r.counts, { today: 2, season: 5, dayTz: 'Asia/Tokyo', worldSeq: 1 })
  // No zone known: the argument is left out (the database answers in US Eastern days).
  const calls2: Array<[string, Record<string, unknown>]> = []
  await callAchievementCounts(rpcReturning({ data: { today: 0, season: 0 }, error: null }, calls2), 'main', undefined)
  assert.deepEqual(calls2[0][1], { p_server: 'main' })
})

test('a missing function is "unavailable" and rests; any other error throws so the last good value stays', async () => {
  const missing: RpcResult = { data: null, error: { message: 'Could not find the function aurora.achievement_counts', code: 'PGRST202' } }
  const calls: Array<[string, Record<string, unknown>]> = []
  const t0 = 1_000_000
  assert.deepEqual(await callAchievementCounts(rpcReturning(missing, calls), 'main', 'UTC', t0), { counts: null, unavailable: true })
  // Resting: neither call asks again, for either function.
  assert.deepEqual(await callLatestAchievements(rpcReturning(missing, calls), 'main', 10, t0 + 1000), { latest: null, unavailable: true })
  assert.deepEqual(await callAchievementCounts(rpcReturning(missing, calls), 'main', 'UTC', t0 + 2000), { counts: null, unavailable: true })
  assert.equal(calls.length, 1)
  // After the rest it asks again.
  await callLatestAchievements(rpcReturning(missing, calls), 'main', 10, t0 + ACHIEVEMENTS_RETRY_MS + 1)
  assert.equal(calls.length, 2)

  resetAchievementsProbe()
  const broken: RpcResult = { data: null, error: { message: 'boom', code: '500' } }
  await assert.rejects(callLatestAchievements(rpcReturning(broken), 'main'), /boom/)
  await assert.rejects(callAchievementCounts(rpcReturning(broken), 'main', 'UTC'), /boom/)
  // A garbled answer is an error too, not an empty list.
  await assert.rejects(callLatestAchievements(rpcReturning({ data: { nope: 1 }, error: null }), 'main'), /unexpected/)
})

test('callLatestAchievements asks for the limit and parses the list', async () => {
  const calls: Array<[string, Record<string, unknown>]> = []
  const r = await callLatestAchievements(
    rpcReturning({ data: { world_seq: 2, items: [raw('rax', 'a_b', 1)] }, error: null }, calls),
    'main',
  )
  assert.deepEqual(calls, [[ACHIEVEMENTS_LATEST_FN, { p_server: 'main', p_limit: 10 }]])
  assert.equal(r.unavailable, false)
  assert.equal(r.latest?.items[0].username, 'rax')
})
