import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { NPCS_FEATURE_ENABLED, VEHICLES_FEATURE_ENABLED } from '../config'
import { DEFAULT_LAYERS, TOGGLE_KEYS } from './layerPrefs'
import type { LayerPrefs } from './layerPrefs'
import { FEATURES, availableToggleKeys, toggleAvailable, withFeatureFlags } from './features'

const allOn: LayerPrefs = Object.fromEntries(TOGGLE_KEYS.map((k) => [k, true])) as LayerPrefs
const OFF = { vehicles: false, npcs: false }
const ON = { vehicles: true, npcs: true }

describe('owner decision 2026-12-19: vehicles and NPCs are off behind code-only flags', () => {
  it('both flags are off in config.ts, and FEATURES reads them', () => {
    expect(VEHICLES_FEATURE_ENABLED).toBe(false)
    expect(NPCS_FEATURE_ENABLED).toBe(false)
    expect(FEATURES).toEqual(OFF)
  })
})

describe('the layer list', () => {
  it('flags off: no Vehicles, NPC groups or NPC outposts toggle; every other toggle stays, in order', () => {
    const keys = availableToggleKeys(OFF)
    expect(keys).not.toContain('vehicles')
    expect(keys).not.toContain('npcGroups')
    expect(keys).not.toContain('npcOutposts')
    expect(keys).toEqual(TOGGLE_KEYS.filter((k) => !['vehicles', 'npcGroups', 'npcOutposts'].includes(k)))
  })

  it('flags on: every toggle, as before', () => {
    expect(availableToggleKeys(ON)).toEqual([...TOGGLE_KEYS])
  })

  it('each flag gates only its own layers', () => {
    expect(toggleAvailable('vehicles', { vehicles: false, npcs: true })).toBe(false)
    expect(toggleAvailable('npcGroups', { vehicles: false, npcs: true })).toBe(true)
    expect(toggleAvailable('npcOutposts', { vehicles: true, npcs: false })).toBe(false)
    expect(toggleAvailable('vehicles', { vehicles: true, npcs: false })).toBe(true)
    expect(toggleAvailable('players', OFF)).toBe(true)
    expect(toggleAvailable('mapKey', OFF)).toBe(true)
  })
})

describe('the prefs the map uses', () => {
  it('flags off: those layers are off even when saved on; the rest are untouched', () => {
    const p = withFeatureFlags(allOn, OFF)
    expect(p.vehicles).toBe(false)
    expect(p.npcGroups).toBe(false)
    expect(p.npcOutposts).toBe(false)
    for (const k of TOGGLE_KEYS) if (!['vehicles', 'npcGroups', 'npcOutposts'].includes(k)) expect(p[k]).toBe(true)
  })

  it('flags on: the saved prefs pass through unchanged', () => {
    expect(withFeatureFlags(DEFAULT_LAYERS, ON)).toEqual(DEFAULT_LAYERS)
  })

  it('does not change the saved prefs object (switching a flag back on restores each choice)', () => {
    const saved = { ...allOn }
    withFeatureFlags(saved, OFF)
    expect(saved).toEqual(allOn)
  })
})

// MapPage and useAuroraData import Leaflet or React hooks that this node suite cannot run
// (see data/useAuroraData.test.ts), so the gates are checked as source text, as other tests here do.
const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8')

describe('nothing for a switched-off feature renders or is fetched', () => {
  const page = read('../pages/MapPage.tsx')
  const data = read('../data/useAuroraData.ts')

  it('MapPage uses the gated prefs and shows the car panels only with vehicles on', () => {
    expect(page).toMatch(/const prefs = useMemo\(\(\) => withFeatureFlags\(savedPrefs\)/)
    expect(page).toMatch(/\{VEHICLES_FEATURE_ENABLED && user \? \(\s*<WatchNotice/)
    expect(page).toMatch(/\{VEHICLES_FEATURE_ENABLED \? \(\s*<WatchCars/)
    expect(page).toMatch(/const watchUserId = VEHICLES_FEATURE_ENABLED \? user\?\.id \?\? null : null/)
    expect(page).toMatch(/useWatches\(client, serverId, watchUserId, authLoading\)/)
  })

  it('useAuroraData fetches no vehicle or NPC data with the flags off', () => {
    expect(data).toMatch(/enabled: VEHICLES_FEATURE_ENABLED && \(prefs\.vehicles \|\| watching\.size > 0\)/)
    expect(data).toMatch(/useDataset\(NPCS_FEATURE_ENABLED && prefs\.npcGroups,/)
    expect(data).toMatch(/useDataset\(NPCS_FEATURE_ENABLED && prefs\.npcOutposts,/)
    expect(data).toMatch(/useDataset\(VEHICLES_FEATURE_ENABLED, \(\) => fetchVehicleNames/)
    expect(data).toMatch(/useDataset\(VEHICLES_FEATURE_ENABLED && user !== null, \(\) => fetchVehicleScripts/)
    expect(data.match(/if \(prefs\.npc/g)).toBeNull()
  })

  it('the layer list offers only available toggles', () => {
    expect(read('../panels/LayerToggles.tsx')).toMatch(/availableToggleKeys\(\)\.map/)
  })
})
