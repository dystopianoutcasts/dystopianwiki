import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { parseSeasonArchive, parseSeasonMetricsArchive } from './seasonArchive'

const season1 = JSON.parse(readFileSync(new URL('../data/seasons/season-1.json', import.meta.url), 'utf8'))
const season1Metrics = JSON.parse(readFileSync(new URL('../data/seasons/season-1-races.json', import.meta.url), 'utf8'))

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
