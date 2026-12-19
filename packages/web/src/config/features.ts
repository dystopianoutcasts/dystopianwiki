/**
 * Code-only admin flags for the main site, the same two the live map has (packages/aurora/src/config.ts).
 * Owner decision 2026-12-19: every vehicle and NPC stat is hidden from the website while these are off.
 * Off: no "vehicles on the map" counter on the home page, no "Most distance driven" award card, and no
 * car or NPC counts in the admin page's Worlds panel. Set to true and rebuild to bring them back.
 * Keep both in step with the map's flags; config/features.test.ts checks that they match.
 */
export const VEHICLES_FEATURE_ENABLED = false
export const NPCS_FEATURE_ENABLED = false

export interface FeatureFlags {
  vehicles: boolean
  npcs: boolean
}

export const FEATURES: FeatureFlags = { vehicles: VEHICLES_FEATURE_ENABLED, npcs: NPCS_FEATURE_ENABLED }
