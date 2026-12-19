/**
 * The main site's vehicle and NPC flags (config/features.ts): off since 2026-12-19, and the same as the live map's
 * (packages/aurora/src/config.ts), so the two never disagree about what the site shows.
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { FEATURES, NPCS_FEATURE_ENABLED, VEHICLES_FEATURE_ENABLED } from './features'

test('both flags are off', () => {
  assert.equal(VEHICLES_FEATURE_ENABLED, false)
  assert.equal(NPCS_FEATURE_ENABLED, false)
  assert.deepEqual(FEATURES, { vehicles: false, npcs: false })
})

test('the live map has the same two flags with the same values', () => {
  const map = readFileSync(fileURLToPath(new URL('../../../aurora/src/config.ts', import.meta.url)), 'utf8')
  assert.match(map, new RegExp(`export const VEHICLES_FEATURE_ENABLED = ${VEHICLES_FEATURE_ENABLED}\\b`))
  assert.match(map, new RegExp(`export const NPCS_FEATURE_ENABLED = ${NPCS_FEATURE_ENABLED}\\b`))
})

test('the home page shows the vehicles counter only with vehicles on', () => {
  const src = readFileSync(fileURLToPath(new URL('../components/landing/ServerNow.tsx', import.meta.url)), 'utf8')
  assert.match(src, /\{VEHICLES_FEATURE_ENABLED \? <Counter value=\{summary\?\.vehicles\} label="vehicles on the map" \/> : null\}/)
})
