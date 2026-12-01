import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  countdownText,
  currentSeason,
  formatLaunchLocal,
  isLaunched,
  newSeasonWorldIsLive,
  SEASON_2_LAUNCH,
  SEASON_2_LAUNCH_UNIX,
  seasonRecordsHref,
} from './season'

test('the launch is noon Eastern on December 19, 2026', () => {
  assert.equal(SEASON_2_LAUNCH.toISOString(), '2026-12-19T17:00:00.000Z')
  assert.equal(SEASON_2_LAUNCH_UNIX, 1797699600)
  assert.equal(formatLaunchLocal(SEASON_2_LAUNCH, 'America/New_York', 'en-US'), 'Saturday, December 19, 2026 at 12:00 PM EST')
})

test('each viewer sees their own zone', () => {
  assert.equal(formatLaunchLocal(SEASON_2_LAUNCH, 'America/Los_Angeles', 'en-US'), 'Saturday, December 19, 2026 at 9:00 AM PST')
  assert.equal(formatLaunchLocal(SEASON_2_LAUNCH, 'America/Chicago', 'en-US'), 'Saturday, December 19, 2026 at 11:00 AM CST')
  // Past midnight for the far east: the date moves too.
  assert.match(formatLaunchLocal(SEASON_2_LAUNCH, 'Asia/Tokyo', 'en-US'), /^Sunday, December 20, 2026 at 2:00 AM/)
  assert.match(formatLaunchLocal(SEASON_2_LAUNCH, 'Europe/London', 'en-US'), /^Saturday, December 19, 2026 at 5:00 PM/)
})

test('an unknown zone falls back to the announced Eastern time', () => {
  assert.equal(formatLaunchLocal(SEASON_2_LAUNCH, 'Not/AZone', 'en-US'), 'Saturday, December 19, 2026 at 12:00 PM Eastern (EST)')
})

test('isLaunched and currentSeason turn at the exact instant', () => {
  assert.equal(isLaunched(new Date(SEASON_2_LAUNCH.getTime() - 1)), false)
  assert.equal(isLaunched(new Date(SEASON_2_LAUNCH.getTime())), true)
  assert.equal(currentSeason(new Date(SEASON_2_LAUNCH.getTime() - 1)), 1)
  assert.equal(currentSeason(new Date(SEASON_2_LAUNCH.getTime())), 2)
})

test('countdown words', () => {
  const at = (ms: number) => new Date(SEASON_2_LAUNCH.getTime() - ms)
  const MIN = 60_000
  const HOUR = 60 * MIN
  const DAY = 24 * HOUR
  assert.equal(countdownText(at(18 * DAY + 4 * HOUR + 30 * MIN)), 'in 18 days, 4 hours')
  assert.equal(countdownText(at(1 * DAY)), 'in 1 day')
  assert.equal(countdownText(at(5 * HOUR + 12 * MIN)), 'in 5 hours, 12 minutes')
  assert.equal(countdownText(at(1 * HOUR)), 'in 1 hour')
  assert.equal(countdownText(at(3 * MIN + 59_000)), 'in 3 minutes')
  assert.equal(countdownText(at(30_000)), 'in less than a minute')
  assert.equal(countdownText(at(0)), '')
  assert.equal(countdownText(at(-DAY)), '')
})

test('the new world counts as live only from world 2', () => {
  assert.equal(newSeasonWorldIsLive(null), false)
  assert.equal(newSeasonWorldIsLive(undefined), false)
  assert.equal(newSeasonWorldIsLive(1), false)
  assert.equal(newSeasonWorldIsLive(2), true)
  assert.equal(newSeasonWorldIsLive(Number.NaN), false)
})

test('archive links', () => {
  assert.equal(seasonRecordsHref(1), '/s1/records')
})
