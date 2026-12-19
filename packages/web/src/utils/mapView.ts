/**
 * Pure geometry for the home page map viewport (components/landing/ServerNow.tsx).
 *
 * The picture covers world squares WORLD_ORIGIN_X..+WORLD_WIDTH (x) and
 * WORLD_ORIGIN_Y..+WORLD_HEIGHT (y), origin top left, y grows downward (map/tiles.json
 * originSquare and world.squares). Main's world moved +75 cells on 2026-12-18
 * (OutcastKentucky); it was 0..19968 by 0..16128 before. A zoom level's picture has `squaresPerPixel = 2 ** (15 - zoom)`
 * world squares per CSS pixel (zoom 15 is one pixel per square).
 *
 * No React, no DOM: kept free of both so they can be unit-tested directly
 * with node's own test runner (packages/web has no test framework - see
 * mapView.test.ts, run with `npx tsx --test`).
 */

export interface WorldPoint {
  x: number
  y: number
}

export interface PixelPoint {
  x: number
  y: number
}

export interface ViewportSize {
  width: number
  height: number
}

/** The first square the tiles cover (map/tiles.json originSquare). */
export const WORLD_ORIGIN_X = 18432
export const WORLD_ORIGIN_Y = 10240
/** Squares the tiles cover (map/tiles.json world.squares). */
export const WORLD_WIDTH = 20736
export const WORLD_HEIGHT = 25088

export function squaresPerPixel(zoom: number): number {
  return 2 ** (15 - zoom)
}

/** The stitched picture's size in CSS pixels at a given zoom. */
export function imageSize(zoom: number): { width: number; height: number } {
  const spp = squaresPerPixel(zoom)
  return { width: Math.ceil(WORLD_WIDTH / spp), height: Math.ceil(WORLD_HEIGHT / spp) }
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v))
}

/**
 * How the home page map is drawn at a given viewport width: which tile level to
 * load, and the size of the whole picture in CSS pixels.
 *
 * The picture always spans at least the viewport's width (the owner's banner,
 * 2026-10-02): on a wide screen the whole world's width is visible and the map
 * only pans up and down. It is never narrower than zoom 11 (1,248 px), so on a
 * phone it pans both ways instead of shrinking to a smear. The tile level is the
 * smallest whose own width covers the drawn width, so tiles are only ever scaled
 * down (sharp), up to zoom 13 for very wide screens.
 */
export interface MapScale {
  tileZoom: number
  /** CSS pixels per world square. */
  pixelsPerSquare: number
  width: number
  height: number
}

export const MIN_TILE_ZOOM = 11
export const MAX_TILE_ZOOM = 13

export function fitScale(viewportWidth: number): MapScale {
  const width = Math.max(viewportWidth, imageSize(MIN_TILE_ZOOM).width)
  let tileZoom = MIN_TILE_ZOOM
  while (tileZoom < MAX_TILE_ZOOM && imageSize(tileZoom).width < width) tileZoom++
  const pixelsPerSquare = width / WORLD_WIDTH
  return { tileZoom, pixelsPerSquare, width: Math.round(width), height: Math.round(WORLD_HEIGHT * pixelsPerSquare) }
}

/** The scale of one tile level drawn at its natural size. */
export function zoomScale(zoom: number): MapScale {
  const { width, height } = imageSize(zoom)
  return { tileZoom: zoom, pixelsPerSquare: 1 / squaresPerPixel(zoom), width, height }
}

/**
 * scrollLeft/scrollTop that centre `center` (world squares) in a viewport of
 * `viewportSize` CSS pixels on a picture drawn at `scale`, clamped so the picture
 * always fills the viewport (never a margin of empty space past an edge, and never
 * a negative scroll when the viewport is bigger than the picture).
 */
export function scrollAt(center: WorldPoint, viewportSize: ViewportSize, scale: MapScale): PixelPoint {
  const px = (center.x - WORLD_ORIGIN_X) * scale.pixelsPerSquare
  const py = (center.y - WORLD_ORIGIN_Y) * scale.pixelsPerSquare
  const maxX = Math.max(0, scale.width - viewportSize.width)
  const maxY = Math.max(0, scale.height - viewportSize.height)
  return {
    x: clamp(px - viewportSize.width / 2, 0, maxX),
    y: clamp(py - viewportSize.height / 2, 0, maxY),
  }
}

/** Where a world square sits on the drawn picture, in CSS pixels from its top left. */
export function worldToPixel(point: WorldPoint, scale: MapScale): PixelPoint {
  return { x: (point.x - WORLD_ORIGIN_X) * scale.pixelsPerSquare, y: (point.y - WORLD_ORIGIN_Y) * scale.pixelsPerSquare }
}

/** The world square at the centre of the viewport. Inverse of scrollAt away from the clamp. */
export function centerAt(scroll: PixelPoint, viewportSize: ViewportSize, scale: MapScale): WorldPoint {
  const px = scroll.x + viewportSize.width / 2
  const py = scroll.y + viewportSize.height / 2
  return {
    x: Math.round(px / scale.pixelsPerSquare) + WORLD_ORIGIN_X,
    y: Math.round(py / scale.pixelsPerSquare) + WORLD_ORIGIN_Y,
  }
}

/** scrollAt for one tile level at its natural size. */
export function scrollFor(center: WorldPoint, viewportSize: ViewportSize, zoom: number): PixelPoint {
  return scrollAt(center, viewportSize, zoomScale(zoom))
}

/**
 * centerOf for one tile level at its natural size:
 * `centerOf(scrollFor(c, v, z), v, z)` equals `c` whenever `c` is not past an edge.
 */
export function centerOf(scroll: PixelPoint, viewportSize: ViewportSize, zoom: number): WorldPoint {
  return centerAt(scroll, viewportSize, zoomScale(zoom))
}

/** Names over 24 characters end in an ellipsis, so a long name never breaks the one-line layout. */
export function truncateName(name: string): string {
  return name.length > 24 ? `${name.slice(0, 24).trimEnd()}…` : name
}

/** Squares in one map cell (map/tiles.json cellSize). */
export const CELL_SQUARES = 256
/** Pixels on a side of one tile (map/tiles.json tileSize). */
export const TILE_PIXELS = 256

/** A rectangle of cells, as map/tiles.json writes it: [first cell x, first cell y, width, height]. */
export type CellRect = readonly [number, number, number, number]

/** One mod map drawn over the base picture (an entry of map/tiles.json overlays). */
export interface MapOverlay {
  id: string
  cellRects: readonly CellRect[]
}

/** Overlay ids are slugs (scripts/tiles mapId); anything else is not used in a tile path. */
const OVERLAY_ID = /^[a-z0-9][a-z0-9_-]*$/

/**
 * The overlays of a parsed map/tiles.json, in its order (Map= order, first entry on top),
 * keeping only entries with a slug id and well-formed cell rectangles.
 */
export function readOverlays(tilesJson: unknown): MapOverlay[] {
  const list = (tilesJson as { overlays?: unknown } | null)?.overlays
  if (!Array.isArray(list)) return []
  const out: MapOverlay[] = []
  for (const entry of list) {
    const id = (entry as { id?: unknown })?.id
    const rects = (entry as { cellRects?: unknown })?.cellRects
    if (typeof id !== 'string' || !OVERLAY_ID.test(id) || !Array.isArray(rects)) continue
    const cellRects = rects.filter(
      (r): r is CellRect => Array.isArray(r) && r.length === 4 && r.every((n) => Number.isFinite(n)) && r[2] > 0 && r[3] > 0,
    )
    if (cellRects.length > 0) out.push({ id, cellRects })
  }
  return out
}

/**
 * The tiles of one zoom level that an overlay's cells touch, inside the base picture's
 * grid. The mod-map pyramids share the base grid (scripts/tiles/render.ps1 refuses a
 * mismatch) and are sparse, so asking only for these tiles avoids a request per grid
 * square per overlay, nearly all of them missing.
 */
export function overlayTiles(cellRects: readonly CellRect[], zoom: number): { x: number; y: number }[] {
  const spp = squaresPerPixel(zoom)
  const { width, height } = imageSize(zoom)
  const cols = Math.ceil(width / TILE_PIXELS)
  const rows = Math.ceil(height / TILE_PIXELS)
  const seen = new Set<string>()
  const tiles: { x: number; y: number }[] = []
  for (const [cx, cy, cw, ch] of cellRects) {
    const left = (cx * CELL_SQUARES - WORLD_ORIGIN_X) / spp
    const top = (cy * CELL_SQUARES - WORLD_ORIGIN_Y) / spp
    const right = ((cx + cw) * CELL_SQUARES - WORLD_ORIGIN_X) / spp
    const bottom = ((cy + ch) * CELL_SQUARES - WORLD_ORIGIN_Y) / spp
    const x0 = Math.max(0, Math.floor(left / TILE_PIXELS))
    const y0 = Math.max(0, Math.floor(top / TILE_PIXELS))
    const x1 = Math.min(cols - 1, Math.ceil(right / TILE_PIXELS) - 1)
    const y1 = Math.min(rows - 1, Math.ceil(bottom / TILE_PIXELS) - 1)
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const key = `${x}_${y}`
        if (seen.has(key)) continue
        seen.add(key)
        tiles.push({ x, y })
      }
    }
  }
  return tiles
}
