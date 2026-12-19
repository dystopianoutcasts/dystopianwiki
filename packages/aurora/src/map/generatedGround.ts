// The ground the game GENERATES where no map file has tiles, drawn under the tile layers so
// those squares are not black. Pure: no Leaflet import, so it runs under plain Node in the tests.
//
// Source: Main's map list ends `...;OutcastKentucky;Outcast Coast Worldgen` (2026-12-18). That
// folder's WorldGenOverride.lua (Outcast Library World, Workshop 3858265235, mod `Lost Province`)
// makes every empty square ocean from the top of the world down to y 20099 (vanilla 899 + 19,200),
// and deep pine forest from y 20100 to 23999 (vanilla 900..4799 + 19,200). The game builds those
// squares at run time (IsoChunk.LoadBrandNew -> WorldGenChunk.generateChunks, 42.23), so the tile
// render, which reads only map files, has nothing there. Below y 24000 vanilla's own map covers
// the land. Colours are the render's own: its sea (#6c8084) and the ground it draws for woods
// (#666c3a, sampled from the Outcast Coast tiles; the top view draws ground, not trees).
//
// Change this when the server's generation boxes change; the bands are clipped to the world.
import type { TilesConfig } from './tiles'

export interface GroundBand {
  kind: 'water' | 'forest'
  /** First and last world square row of the band (inclusive); null runs to the world's edge. */
  y0: number | null
  y1: number | null
  color: string
}

export const GENERATED_GROUND: readonly GroundBand[] = [
  { kind: 'water', y0: null, y1: 20099, color: '#6c8084' },
  { kind: 'forest', y0: 20100, y1: 23999, color: '#666c3a' },
]

/** Each band as [top-left, bottom-right] latlng ([y, x]) bounds across the world's width,
 *  clipped to the world; bands wholly outside the world are left out. */
export function groundFillRects(
  cfg: TilesConfig,
  bands: readonly GroundBand[] = GENERATED_GROUND,
): { kind: GroundBand['kind']; color: string; bounds: [[number, number], [number, number]] }[] {
  const x0 = cfg.originSquare.x
  const x1 = cfg.originSquare.x + cfg.world.squares.w
  const top = cfg.originSquare.y
  const bottom = cfg.originSquare.y + cfg.world.squares.h
  const out: { kind: GroundBand['kind']; color: string; bounds: [[number, number], [number, number]] }[] = []
  for (const band of bands) {
    const y0 = Math.max(top, band.y0 ?? top)
    const y1 = Math.min(bottom, band.y1 === null ? bottom : band.y1 + 1)
    if (y1 <= y0) continue
    out.push({ kind: band.kind, color: band.color, bounds: [[y0, x0], [y1, x1]] })
  }
  return out
}

/** The pan limit: the world plus half its size on every side, so the map can be dragged until
 *  any edge of the world reaches the middle of the screen, at any zoom. With the world itself
 *  as the limit, a zoom that shows the whole width pinned the map to the world's centre
 *  (owner, 2026-12-18: "I can't move to the sides without being pulled back in"). */
export function panBounds(cfg: TilesConfig): [[number, number], [number, number]] {
  const w = cfg.world.squares.w
  const h = cfg.world.squares.h
  return [
    [cfg.originSquare.y - h / 2, cfg.originSquare.x - w / 2],
    [cfg.originSquare.y + h * 1.5, cfg.originSquare.x + w * 1.5],
  ]
}
