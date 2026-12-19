// Code-only feature flags for whole groups of map layers (config.ts VEHICLES_FEATURE_ENABLED,
// NPCS_FEATURE_ENABLED). A layer whose feature is off is not offered in the layer list, is never
// switched on whatever the saved preferences say, and so draws nothing and fetches nothing.
// Pure: the flags are a parameter (defaulting to config.ts) so the rules are tested both ways.
import { NPCS_FEATURE_ENABLED, VEHICLES_FEATURE_ENABLED } from '../config'
import { TOGGLE_KEYS } from './layerPrefs'
import type { LayerPrefs, ToggleKey } from './layerPrefs'

export interface FeatureFlags {
  vehicles: boolean
  npcs: boolean
}

export const FEATURES: FeatureFlags = { vehicles: VEHICLES_FEATURE_ENABLED, npcs: NPCS_FEATURE_ENABLED }

/** Which feature each gated toggle belongs to; a toggle not listed here is always available. */
const FEATURE_OF: Partial<Record<ToggleKey, keyof FeatureFlags>> = {
  vehicles: 'vehicles',
  npcGroups: 'npcs',
  npcOutposts: 'npcs',
}

export function toggleAvailable(key: ToggleKey, flags: FeatureFlags = FEATURES): boolean {
  const feature = FEATURE_OF[key]
  return feature === undefined || flags[feature]
}

/** The toggles the layer list shows, in TOGGLE_KEYS order. */
export function availableToggleKeys(flags: FeatureFlags = FEATURES): ToggleKey[] {
  return TOGGLE_KEYS.filter((key) => toggleAvailable(key, flags))
}

/** The prefs the map actually uses: a layer whose feature is off is off. The saved prefs are left as
 *  they are, so switching a feature back on restores each visitor's own choice. */
export function withFeatureFlags(prefs: LayerPrefs, flags: FeatureFlags = FEATURES): LayerPrefs {
  const out = { ...prefs }
  for (const key of TOGGLE_KEYS) if (!toggleAvailable(key, flags)) out[key] = false
  return out
}
