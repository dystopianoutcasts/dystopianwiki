import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { archivedUsernames, parseSeasonArchive, parseSeasonMetricsArchive } from './seasonArchive'

const season1 = JSON.parse(readFileSync(new URL('../data/seasons/season-1.json', import.meta.url), 'utf8'))
const season1Metrics = JSON.parse(readFileSync(new URL('../data/seasons/season-1-races.json', import.meta.url), 'utf8'))

test('usernames only (owner, 2026-12-19): saved survivor names read back as usernames', () => {
  const a = parseSeasonArchive(season1)
  assert.ok(a)
  // The raw file holds survivor names; the page must show the account usernames.
  assert.equal(season1.records.most_kills_season.name, 'William Afton')
  assert.equal(a.records?.mostKillsSeason?.name, 'One')
  assert.equal(a.records?.longestLife?.name, 'One')
  assert.equal(a.records?.firstDeath?.name, 'Crusty')
  assert.equal(a.records?.biggestFaction?.ownerName, 'kitten')
  // The faction's own name is not a player name and stays.
  assert.equal(a.records?.biggestFaction?.name, season1.records.biggest_faction.name)
  const shown = a.longest.map((s) => s.name)
  assert.ok(shown.includes('Squirrely'), shown.join(', '))
  for (const survivorName of ['William Afton', 'Crusty Goblin Meat', 'Squirrely Fuck', 'kitten pitten']) {
    assert.ok(!shown.includes(survivorName), `${survivorName} is a survivor name`)
    assert.ok(!JSON.stringify(a.records).includes(survivorName), `${survivorName} in the records`)
  }
})

test('a saved name that is one player\'s survivor name and another player\'s username goes to the survivor', () => {
  // Season 1's real case: Fanfare played as "Fanare", while the player Fanare played as "Kino".
  // The server only fell back to a username when the survivor name was blank, so "Fanare" was Fanfare.
  const user = archivedUsernames({
    kills: [
      { rank: 1, username: 'Fanfare', display_name: 'Fanare' },
      { rank: 2, username: 'Fanare', display_name: 'Kino' },
      { rank: 3, username: 'blank', display_name: '  ' },
    ],
  })
  assert.equal(user('Fanare'), 'Fanfare')
  assert.equal(user('Kino'), 'Fanare')
  assert.equal(user('blank'), 'blank')
  assert.equal(user('Not On The Board'), 'Not On The Board')
})

test('two players with the same survivor name: the saved name is left as it was', () => {
  const user = archivedUsernames({
    survival: [
      { rank: 1, username: 'a1', display_name: 'Twin' },
      { rank: 2, username: 'a2', display_name: 'Twin' },
    ],
  })
  assert.equal(user('Twin'), 'Twin')
})

test('the saved Season 1 file reads back: records, leaderboard, survivors', () => {
  const a = parseSeasonArchive(season1)
  assert.ok(a)
  assert.equal(a.season, 1)
  assert.equal(a.records?.worldSeq, 1)
  assert.ok(a.records?.mostKillsSeason, 'most kills this season')
  assert.ok((a.leaderboard?.kills.length ?? 0) > 0, 'kills board')
  assert.ok(a.longest.length > 0, 'longest survivors')
})

test('what stops being true after a season is stripped', () => {
  const a = parseSeasonArchive(season1)
  assert.ok(a)
  // The first death and kill had map positions; the next season is on a new map.
  assert.ok(season1.records.first_death.x !== null, 'the raw file has a position')
  assert.equal(a.records?.firstDeath?.x, null)
  assert.equal(a.records?.firstKill?.y, null)
  assert.equal(a.leaderboard?.seenAt, null)
  for (const row of [...(a.leaderboard?.kills ?? []), ...(a.leaderboard?.deaths ?? []), ...(a.leaderboard?.survival ?? [])]) {
    assert.equal(row.online, false)
  }
})

test('the saved Season 1 metrics read back', () => {
  const m = parseSeasonMetricsArchive(season1Metrics)
  assert.ok(m)
  assert.equal(m.season, 1)
  assert.ok(m.summary, 'season summary')
  assert.ok(m.races, 'races')
})

test('anything else is null', () => {
  assert.equal(parseSeasonArchive(null), null)
  assert.equal(parseSeasonArchive({ records: {} }), null)
  assert.equal(parseSeasonMetricsArchive([]), null)
})
