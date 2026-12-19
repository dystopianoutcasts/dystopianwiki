// All of the map's data: what to fetch, how often, and the small amount of
// client-side shaping (the health window, "updated HH:MM:SS") that isn't a database
// query. No realtime channel is opened here (T19): polling costs REST's per-byte
// price instead of realtime's per-row-times-viewer price. Since T23 the ingest writes
// a batch every ~5 s, so the live datasets (positions, roster, vehicles, health) poll
// every LIVE_POLL_MS, incrementally, with a full fetch every INGEST_INTERVAL_MS.
import { useEffect, useMemo, useState } from 'react'
import type { SupabaseClient, User } from '@supabase/supabase-js'
import { INGEST_INTERVAL_MS, LIVE_POLL_MS, SLOW_POLL_MS, VERY_SLOW_POLL_MS, LINK_FEATURE_ENABLED, NPCS_FEATURE_ENABLED, VEHICLES_FEATURE_ENABLED } from '../config'
import { useDataset } from './useDataset'
import { useLiveDataset } from './useLiveDataset'
import { VEHICLE_NAMES_POLL_MS, vehicleNameMap } from './vehicleNames'
import { newestT, vehicleKey } from './live'
import {
  fetchDeaths,
  fetchHealthAfter,
  fetchHealthSince,
  fetchLatestHealth,
  fetchMapObjects,
  fetchMyLinkCodes,
  fetchNpcGroups,
  fetchNpcOutposts,
  fetchPlayerProfiles,
  fetchPositions,
  fetchSafehouses,
  fetchVehicleNames,
  fetchVehicleScripts,
  fetchVehiclesAdmin,
  fetchVehiclesPublic,
  fetchVisibility,
  fetchZombieGrid,
  fetchZones,
} from './queries'
import { appendSample } from './health'
import type { LayerPrefs } from '../state/layerPrefs'

// T22 Part D item 5: the panel now lets the visitor pick a 10 min / 1 h / 6 h display
// window (Health.tsx), so the data actually held has to cover the widest of the three -
// the full fetch pulls 6 h and appendSample's own trim uses the same figure; picking a
// narrower window is then just Health.tsx plotting a subset of what is already held,
// with no extra fetch. HealthWindowMinutes is a subset of numbers a plain `number`
// widens to fine here - the constant only ever needs to be the single largest option.
const HEALTH_WINDOW_MINUTES = 360

function formatClock(ms: number): string {
  return new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
}

/** `watching` (T72): the signed-in viewer's watched vehicle scripts; empty when signed out. */
export function useAuroraData(client: SupabaseClient, serverId: string, prefs: LayerPrefs, user: User | null, isAdmin: boolean, watching: ReadonlySet<string> = new Set()) {
  const [now, setNow] = useState(() => Date.now())
  const [lastUpdated, setLastUpdated] = useState<number | null>(null)

  const live = { liveMs: LIVE_POLL_MS, fullMs: INGEST_INTERVAL_MS }
  const profiles = useLiveDataset({
    enabled: true,
    fetchFull: () => fetchPlayerProfiles(client, serverId),
    fetchSince: (since) => fetchPlayerProfiles(client, serverId, since),
    keyOf: (p) => p.username,
    tOf: (p) => p.last_seen,
    ...live,
  })
  const positions = useLiveDataset({
    enabled: true,
    fetchFull: () => fetchPositions(client, serverId),
    fetchSince: (since) => fetchPositions(client, serverId, since),
    keyOf: (p) => p.username,
    tOf: (p) => p.t,
    ...live,
  })
  // Vehicles are public (VISIBILITY.md/T35): everyone gets type and position, never the
  // driver; only an admin's request additionally carries it. The fetch function is
  // chosen by role so the two row shapes never mix in what's held.
  // T72: a viewer watching for a car needs the vehicles even with the Vehicles layer off; only the
  // matches are drawn then (MapView).
  // VEHICLES_FEATURE_ENABLED / NPCS_FEATURE_ENABLED (config.ts): off, none of that data is fetched,
  // whatever the prefs or watch list passed in (MapPage already gates both; this keeps it so).
  const vehicles = useLiveDataset({
    enabled: VEHICLES_FEATURE_ENABLED && (prefs.vehicles || watching.size > 0),
    fetchFull: () => (isAdmin ? fetchVehiclesAdmin(client, serverId) : fetchVehiclesPublic(client, serverId)),
    // The admin read is an RPC with no `t > since`: it is a full fetch every poll, the whole
    // ~600 kB car list, so an admin polls on the ingest interval rather than every 10 s (usage, 2026-11-01).
    fetchSince: (since) => (isAdmin ? fetchVehiclesAdmin(client, serverId) : fetchVehiclesPublic(client, serverId, since)),
    // sql_id when known, so a car moving between loaded and ledger-only (whose vehicle_id differs) replaces its own row.
    keyOf: vehicleKey,
    tOf: (v) => v.t,
    ...live,
    liveMs: isAdmin ? INGEST_INTERVAL_MS : live.liveMs,
  })
  const safehouses = useDataset(prefs.safehouses, () => fetchSafehouses(client, serverId), SLOW_POLL_MS)
  // A-Life NPCs (migration 029): public, spoilers already filtered by the database. Groups
  // are a small set (under ~100 rows) read in full on the live interval; outposts barely
  // move, so they ride the slow one. An admin gets the RPC's extra fields instead.
  const npcGroups = useDataset(NPCS_FEATURE_ENABLED && prefs.npcGroups, () => fetchNpcGroups(client, serverId, isAdmin), LIVE_POLL_MS)
  const npcOutposts = useDataset(NPCS_FEATURE_ENABLED && prefs.npcOutposts, () => fetchNpcOutposts(client, serverId, isAdmin), SLOW_POLL_MS)
  // Death markers (migration 030): one per player, hours to years old, so the slow interval is plenty.
  const deaths = useDataset(prefs.deaths, () => fetchDeaths(client, serverId, isAdmin), SLOW_POLL_MS)
  // Car display names (migration 031): read on load, then rarely; the map stays empty until 031 is live.
  const vehicleNameRows = useDataset(VEHICLES_FEATURE_ENABLED, () => fetchVehicleNames(client), VEHICLE_NAMES_POLL_MS)
  const vehicleNames = useMemo(() => vehicleNameMap(vehicleNameRows.data), [vehicleNameRows.data])
  // T72: every script the game server loaded (038 + exporter 0.7.3), for the "Watch for a car"
  // catalogue. Signed-in viewers only (the panel is theirs), on the names' cadence; missing is empty.
  const vehicleScripts = useDataset(VEHICLES_FEATURE_ENABLED && user !== null, () => fetchVehicleScripts(client, serverId), VEHICLE_NAMES_POLL_MS)
  const zones = useDataset(prefs.zones, () => fetchZones(client, serverId), VERY_SLOW_POLL_MS)
  // The zombie grid changes once a minute (the exporter's zgrid cadence), so it stays at the ingest interval.
  const grid = useDataset(prefs.zombieHeat, () => fetchZombieGrid(client, serverId), INGEST_INTERVAL_MS)
  const objects = useDataset(prefs.mapObjects, () => fetchMapObjects(client, serverId), VERY_SLOW_POLL_MS)
  const visibility = useDataset(
    true,
    async () => {
      const v = await fetchVisibility(client)
      return v ? [v] : []
    },
    null,
  )
  // Dormant with the link feature (T21): no linked characters can exist, so a signed-in
  // viewer polling link_codes every minute would only ever read nothing.
  const myCodes = useDataset(LINK_FEATURE_ENABLED && user !== null, () => fetchMyLinkCodes(client), INGEST_INTERVAL_MS)
  const healthSince = useLiveDataset({
    enabled: isAdmin,
    fetchFull: () => fetchHealthSince(client, serverId, HEALTH_WINDOW_MINUTES),
    fetchSince: (since) => fetchHealthAfter(client, serverId, since),
    keyOf: (s) => s.t,
    tOf: (s) => s.t,
    // Samples are only ever appended, so after the load there is nothing to self-heal;
    // the window trim happens client-side in appendSample.
    liveMs: LIVE_POLL_MS,
    fullMs: null,
  })
  // Only for "last report N minutes ago" once the series is empty; the series' own
  // newest sample supersedes it whenever it is newer (below), so this stays at 60 s.
  const healthLatest = useDataset(
    isAdmin,
    async () => {
      const l = await fetchLatestHealth(client, serverId)
      return l ? [l] : []
    },
    INGEST_INTERVAL_MS,
  )

  // What the caller may see depends on who they are, so reload when they sign in or out.
  const uid = user?.id ?? null
  useEffect(() => {
    positions.refresh()
    vehicles.refresh()
    if (NPCS_FEATURE_ENABLED && prefs.npcGroups) npcGroups.refresh()
    if (NPCS_FEATURE_ENABLED && prefs.npcOutposts) npcOutposts.refresh()
    if (prefs.deaths) deaths.refresh()
    // refresh functions are stable; only the identity change should trigger this
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [uid])

  // Vehicles switch between the admin shape (with driver) and the public one the moment
  // isAdmin itself changes - `enabled` does not change with it, so useLiveDataset's own
  // effect would not otherwise refetch. Refresh in full so the held rows are never a
  // stale mix of the two shapes.
  useEffect(() => {
    vehicles.refresh()
    if (NPCS_FEATURE_ENABLED && prefs.npcGroups) npcGroups.refresh()
    if (NPCS_FEATURE_ENABLED && prefs.npcOutposts) npcOutposts.refresh()
    if (prefs.deaths) deaths.refresh()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAdmin])

  // Health series: filled entirely by polling health_samples (no push events). The
  // full fetch returns the whole window and each delta appends to it, so the held rows
  // only ever grow between full fetches; `appendSample` orders them and trims what
  // has slid out of the window.
  const samples = useMemo(
    () => healthSince.data.reduce((acc, row) => appendSample(acc, row, HEALTH_WINDOW_MINUTES, now), [] as typeof healthSince.data),
    [healthSince.data, now],
  )
  const latest = useMemo(() => {
    const candidates = [samples.at(-1), healthLatest.data[0]].filter((s) => s !== undefined)
    const t = newestT(candidates, (s) => s.t)
    return candidates.find((s) => s.t === t) ?? null
  }, [samples, healthLatest.data])

  const own = useMemo(
    () => new Set(myCodes.data.filter((c) => c.consumed_at && c.username).map((c) => c.username as string)),
    [myCodes.data],
  )

  // "Updated HH:MM:SS" from the last successful poll; positions is the dataset every
  // viewer polls regardless of sign-in state, so it stands in for "the map is current".
  useEffect(() => {
    setLastUpdated(Date.now())
  }, [positions.data])

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 60_000)
    return () => clearInterval(id)
  }, [])

  const statusText = positions.error
    ? `Updates paused: ${positions.error}`
    : lastUpdated
      ? `Updated ${formatClock(lastUpdated)}`
      : 'Loading...'

  return {
    profiles,
    positions,
    vehicles,
    vehicleNames,
    vehicleScripts: vehicleScripts.data,
    safehouses,
    npcGroups,
    npcOutposts,
    deaths,
    zones,
    grid,
    objects,
    visibility,
    myCodes,
    healthError: healthLatest.error ?? healthSince.error,
    samples,
    latest,
    own,
    now,
    statusText,
  }
}
