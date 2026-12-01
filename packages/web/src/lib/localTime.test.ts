import { test } from 'node:test'
import assert from 'node:assert/strict'
import { formatEastern, formatLocal } from './localTime'

const LAUNCH = '2026-12-19T17:00:00Z'

test('each style, in the viewer zone', () => {
  assert.equal(formatLocal(LAUNCH, 'full', 'America/Chicago', 'en-US'), 'Saturday, December 19, 2026 at 11:00 AM CST')
  assert.equal(formatLocal(LAUNCH, 'datetime', 'America/Chicago', 'en-US'), 'December 19, 2026 at 11:00 AM CST')
  assert.equal(formatLocal(LAUNCH, 'date', 'America/Chicago', 'en-US'), 'December 19, 2026')
  assert.equal(formatLocal(LAUNCH, 'time', 'America/Chicago', 'en-US'), '11:00 AM CST')
})

test('the date moves with the zone', () => {
  assert.equal(formatLocal(LAUNCH, 'date', 'Asia/Tokyo', 'en-US'), 'December 20, 2026')
})

test('Eastern for the tooltip; bad input reads empty; an unknown zone falls back to UTC', () => {
  assert.equal(formatEastern(LAUNCH), 'Saturday, December 19, 2026 at 12:00 PM EST')
  assert.equal(formatLocal('not a date'), '')
  assert.equal(formatLocal(LAUNCH, 'time', 'Not/AZone', 'en-US'), '5:00 PM UTC')
})
