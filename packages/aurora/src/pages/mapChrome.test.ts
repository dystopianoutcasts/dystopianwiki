// T34 structural checks: no working React render setup in this repo (see
// data/useAuroraData.test.ts's header comment for why), so components are asserted on
// as source text, the same approach that file already uses for T19/T23.
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const appSrc = readFileSync(fileURLToPath(new URL('../App.tsx', import.meta.url)), 'utf8')
const mapPageSrc = readFileSync(fileURLToPath(new URL('./MapPage.tsx', import.meta.url)), 'utf8')
const useAuroraDataSrc = readFileSync(fileURLToPath(new URL('../data/useAuroraData.ts', import.meta.url)), 'utf8')
const signInDialogSrc = readFileSync(fileURLToPath(new URL('../auth/SignInDialog.tsx', import.meta.url)), 'utf8')
// MapView.tsx imports leaflet, which touches `window` at module load time and cannot
// be imported under this suite's node environment (see data/useAuroraData.test.ts's
// header comment) - its exported numeric constants are asserted on as source text too.
const mapViewSrc = readFileSync(fileURLToPath(new URL('../map/MapView.tsx', import.meta.url)), 'utf8')
const findPlayerSrc = readFileSync(fileURLToPath(new URL('../panels/FindPlayer.tsx', import.meta.url)), 'utf8')
const rosterSrc = readFileSync(fileURLToPath(new URL('../panels/Roster.tsx', import.meta.url)), 'utf8')

describe('T34: the top bar is gone', () => {
  it('App.tsx has no aurora-header and does not import SignInButtons', () => {
    expect(appSrc).not.toMatch(/aurora-header/)
    expect(appSrc).not.toMatch(/SignInButtons/)
  })

  it('the side panel keeps its own title head', () => {
    expect(mapPageSrc).toMatch(/side-head/)
  })
})

describe('T39: the site header replaces the account control in the side panel', () => {
  it('MapPage.tsx no longer renders or imports AccountControl (it lives in the site header)', () => {
    expect(mapPageSrc).not.toMatch(/AccountControl/)
  })

  it('App.tsx renders the site header (MapHeader, KB15) after the skip link and before <main>', () => {
    expect(appSrc).toMatch(/className="skip-link"[\s\S]*<MapHeader \/>[\s\S]*<main id="main"/)
  })

  it('the skip link moves focus itself instead of changing the HashRouter route to "main"', () => {
    expect(appSrc).toMatch(/onClick=\{skipToMain\}/)
    expect(appSrc).toMatch(/e\.preventDefault\(\)/)
    expect(appSrc).toMatch(/<main id="main" tabIndex=\{-1\}>/)
  })
})

describe('T43 Part MAP: visitors see one name, Dystopian Outcasts, never Aurora', () => {
  const indexHtml = readFileSync(fileURLToPath(new URL('../../index.html', import.meta.url)), 'utf8')

  it('the browser tab reads "Live Map - Dystopian Outcasts"', () => {
    expect(indexHtml).toMatch(/<title>Live Map - Dystopian Outcasts<\/title>/)
  })

  it('the side panel title reads "Live Map"', () => {
    expect(mapPageSrc).toMatch(/<span className="brand">Live Map<\/span>/)
  })

  it('neither shows the internal project name', () => {
    expect(indexHtml).not.toMatch(/<title>[^<]*Aurora/)
    expect(mapPageSrc).not.toMatch(/className="brand">[^<]*Aurora/)
  })
})

describe('T39: the map opens on Rosewood at zoom 15', () => {
  const m = mapPageSrc.match(/const DEFAULT_VIEW: View = \{ x: (\d+), y: (\d+), zoom: (\d+) \}/)

  it('DEFAULT_VIEW is a literal the test can read', () => {
    expect(m).not.toBeNull()
  })

  // Read from the committed areas.json, not a literal: the world moved +19,200 squares on
  // 2026-12-18 (Main's OutcastKentucky), and the start must follow Rosewood wherever it is.
  it('is Rosewood from areas.json', () => {
    const areas = JSON.parse(readFileSync(fileURLToPath(new URL('../../public/data/areas.json', import.meta.url)), 'utf8')) as {
      name: string
      x: number
      y: number
    }[]
    const rosewood = areas.find((a) => a.name === 'Rosewood')
    expect(rosewood).toBeDefined()
    expect(Number(m?.[1])).toBe(rosewood?.x)
    expect(Number(m?.[2])).toBe(rosewood?.y)
  })

  it('is zoom 15, the owner\'s number', () => {
    expect(Number(m?.[3])).toBe(15)
  })

  it('a position in the link still wins: DEFAULT_VIEW is only parseView\'s fallback', () => {
    expect(mapPageSrc).toMatch(/parseView\(window\.location\.search, DEFAULT_VIEW,/)
  })
})

describe('T34: server health is for admins only', () => {
  it('MapPage renders HealthPanel only inside the isAdmin conditional, with no fallback', () => {
    expect(mapPageSrc).toMatch(/\{isAdmin \? <HealthPanel[\s\S]*?: null\}/)
  })

  it('MapPage no longer tells a signed-out visitor to sign in to see vehicles', () => {
    expect(mapPageSrc).not.toMatch(/Sign in to see vehicles/)
  })

  it('useAuroraData gates both health datasets on isAdmin, not on being merely signed in', () => {
    expect(useAuroraDataSrc).toMatch(/enabled: isAdmin/)
    expect(useAuroraDataSrc).toMatch(/const healthLatest = useDataset\(\s*isAdmin,/)
  })

  it('useAuroraData keeps vehicles available to everyone, only gated on the layer toggle', () => {
    // T72: or while the viewer watches for a car; the layer toggle alone still turns it on.
    // 2026-12-19: everything behind VEHICLES_FEATURE_ENABLED, still with no sign-in gate.
    expect(useAuroraDataSrc).toMatch(/enabled: VEHICLES_FEATURE_ENABLED && \(prefs\.vehicles \|\| watching\.size > 0\),/)
    expect(useAuroraDataSrc).not.toMatch(/enabled: prefs\.vehicles && user/)
  })
})

describe('T34: the admin sign-in dialog', () => {
  it('is a native <dialog> opened with showModal()', () => {
    expect(signInDialogSrc).toMatch(/<dialog/)
    expect(signInDialogSrc).toMatch(/showModal\(\)/)
  })

  it('is labelled by its own heading', () => {
    expect(signInDialogSrc).toMatch(/aria-labelledby="signin-h"/)
    expect(signInDialogSrc).toMatch(/id="signin-h"/)
  })
})

describe('T42: a street search result uses the fixed search zoom, not the old broken formula', () => {
  it('MapPage.tsx uses SEARCH_STREET_ZOOM and not the old STREETS_MIN_ZOOM + 3', () => {
    expect(mapPageSrc).toMatch(/SEARCH_STREET_ZOOM/)
    expect(mapPageSrc).not.toMatch(/STREETS_MIN_ZOOM \+ 3/)
  })

  it('MapView.tsx defines SEARCH_STREET_ZOOM as 15, the owner\'s number, not the old formula\'s 8', () => {
    const m = mapViewSrc.match(/export const SEARCH_STREET_ZOOM = (\d+)/)
    expect(m).not.toBeNull()
    expect(Number(m?.[1])).toBe(15)
  })
})

describe('T38: find a player', () => {
  it('FindPlayer.tsx labels its select with a <label htmlFor> tied to the select\'s id', () => {
    expect(findPlayerSrc).toMatch(/<label htmlFor="find-player-select">/)
    expect(findPlayerSrc).toMatch(/id="find-player-select"/)
  })

  it('FindPlayer.tsx never renders a raw username - only `name` and the opaque `key`', () => {
    expect(findPlayerSrc).not.toMatch(/username/)
  })

  it('each option shows the player\'s name, never the opaque key, as its visible text', () => {
    expect(findPlayerSrc).toMatch(/<option key=\{p\.key\} value=\{p\.key\}>\{p\.name\}<\/option>/)
  })

  it('MapPage.tsx wires FindPlayer to SEARCH_PLAYER_ZOOM', () => {
    expect(mapPageSrc).toMatch(/<FindPlayer/)
    expect(mapPageSrc).toMatch(/SEARCH_PLAYER_ZOOM/)
  })

  it('MapView.tsx defines SEARCH_PLAYER_ZOOM as 17, the owner\'s number', () => {
    const m = mapViewSrc.match(/export const SEARCH_PLAYER_ZOOM = (\d+)/)
    expect(m).not.toBeNull()
    expect(Number(m?.[1])).toBe(17)
  })
})

describe('T41: players and their names draw above everything else', () => {
  it('MapView.tsx creates both player panes when the map is created', () => {
    expect(mapViewSrc).toMatch(/map\.createPane\(PLAYERS_PANE\)/)
    expect(mapViewSrc).toMatch(/map\.createPane\(PLAYER_NAMES_PANE\)/)
  })

  it('MapView.tsx imports the pane constants from the pure ./panes module, not by redefining them', () => {
    expect(mapViewSrc).toMatch(/from '\.\/panes'/)
  })
})

describe('usernames only (owner decision 2026-12-19): no name switch, no character names', () => {
  it('the name toggle and its saved setting are gone', () => {
    expect(existsSync(fileURLToPath(new URL('../panels/NameModeToggle.tsx', import.meta.url)))).toBe(false)
    expect(existsSync(fileURLToPath(new URL('../state/nameMode.ts', import.meta.url)))).toBe(false)
    expect(mapPageSrc).not.toMatch(/NameMode|nameMode|Character names/)
    expect(rosterSrc).not.toMatch(/NameMode|mode/)
  })

  it('MapPage.tsx builds every feature without a name mode or profile names', () => {
    expect(mapPageSrc).toMatch(/playerFeatures\(positions\.data, profiles\.data\)/)
    expect(mapPageSrc).toMatch(/findablePlayers\(positions\.data, profiles\.data\)/)
    // T72: the ordinary cars (watched ones left out) and the watched ones.
    expect(mapPageSrc).toMatch(/vehicleFeatures\(split\.ordinary, vehicleNames\)/)
    expect(mapPageSrc).toMatch(/watchedVehicleFeatures\(split\.matches, vehicleNames\)/)
    expect(mapPageSrc).toMatch(/safehouseFeatures\(safehouses\.data\)/)
    expect(mapPageSrc).toMatch(/deathFeatures\(deaths\.data, isAdmin, now\)/)
    expect(mapPageSrc).toMatch(/<RosterPanel profiles=\{profiles\.data\} error=\{profiles\.error\} \/>/)
  })

  it('Roster.tsx lists usernames, sorted alphabetically', () => {
    expect(rosterSrc).not.toMatch(/display_name/)
    expect(rosterSrc).toMatch(/name: p\.username/)
    expect(rosterSrc).toMatch(/localeCompare/)
  })

  it('the profile query no longer selects display_name', () => {
    const queriesSrc = readFileSync(fileURLToPath(new URL('../data/queries.ts', import.meta.url)), 'utf8')
    expect(queriesSrc).toMatch(/\.select\('server_id,username,last_seen,online,hours_survived,is_dead'\)/)
  })
})

describe('T45: every tile layer draws cut edge tiles at their own size', () => {
  const sizedSrc = readFileSync(fileURLToPath(new URL('../map/sizedTileLayer.ts', import.meta.url)), 'utf8')
  const buildSrc = readFileSync(fileURLToPath(new URL('../layers/build.ts', import.meta.url)), 'utf8')

  it('the shared layer resizes each loaded tile from its natural size', () => {
    expect(sizedSrc).toMatch(/createTile\(/)
    expect(sizedSrc).toMatch(/tileCssSize\(tile\.naturalWidth, tile\.naturalHeight/)
  })

  it('no other file builds a tile layer of its own', () => {
    for (const src of [mapViewSrc, buildSrc]) {
      expect(src).not.toMatch(/L\.TileLayer\.extend/)
      expect(src).toMatch(/sizedTileLayer\(/)
    }
  })
})
