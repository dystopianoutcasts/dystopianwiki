/**
 * Tests for the two pure functions behind the home page map viewport
 * (mapView.ts). packages/web has no test framework installed (see
 * package.json); per T40, this is a small node:test file run directly with
 * `npx tsx --test src/utils/mapView.test.ts` from packages/web, not a new
 * test framework dependency.
 *
 * Points are written as offsets from the world's first square (`at(x, y)`), so the
 * tests describe places on the picture. Main's world moved +75 cells on 2026-12-18
 * (OutcastKentucky): the picture now starts at square 18432,10240 and is 20736 x 25088.
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  CELL_SQUARES,
  centerAt,
  centerOf,
  fitScale,
  imageSize,
  overlayTiles,
  readOverlays,
  scrollAt,
  scrollFor,
  TILE_PIXELS,
  truncateName,
  worldToPixel,
  WORLD_HEIGHT,
  WORLD_ORIGIN_X,
  WORLD_ORIGIN_Y,
  WORLD_WIDTH,
  type CellRect,
} from './mapView'

const ZOOM = 12
const VIEWPORT = { width: 1100, height: 560 }
/** A world square `x`, `y` squares from the picture's top left. */
const at = (x: number, y: number) => ({ x: WORLD_ORIGIN_X + x, y: WORLD_ORIGIN_Y + y })
// Rosewood (map/areas.json): 27550, 30950, which is 9118, 20710 from the top left.
const ROSEWOOD = { x: 27550, y: 30950 }

test('the picture starts at the first square tiles.json names and has its size (18432,10240; 20736 x 25088)', () => {
  assert.deepEqual({ x: WORLD_ORIGIN_X, y: WORLD_ORIGIN_Y }, { x: 18432, y: 10240 })
  assert.deepEqual({ w: WORLD_WIDTH, h: WORLD_HEIGHT }, { w: 20736, h: 25088 })
})

test('imageSize at zoom 12 is the world at 8 squares per pixel (2592 x 3136)', () => {
  const size = imageSize(ZOOM)
  assert.equal(size.width, 2592)
  assert.equal(size.height, 3136)
})

test('scrollFor centres Rosewood with no clamp (it is away from every edge)', () => {
  const scroll = scrollFor(ROSEWOOD, VIEWPORT, ZOOM)
  // Rosewood at zoom 12 is pixel (9118 / 8, 20710 / 8) = (1139.75, 2588.75).
  assert.equal(scroll.x, 1139.75 - VIEWPORT.width / 2)
  assert.equal(scroll.y, 2588.75 - VIEWPORT.height / 2)
})

test('scrollFor clamps the left edge without disturbing an unclamped top', () => {
  const scroll = scrollFor(at(0, 8000), VIEWPORT, ZOOM)
  assert.equal(scroll.x, 0)
  assert.equal(scroll.y, 8000 / 8 - VIEWPORT.height / 2)
})

test('scrollFor clamps the right edge without disturbing an unclamped top', () => {
  const scroll = scrollFor(at(WORLD_WIDTH, 8000), VIEWPORT, ZOOM)
  const size = imageSize(ZOOM)
  assert.equal(scroll.x, size.width - VIEWPORT.width)
  assert.equal(scroll.y, 8000 / 8 - VIEWPORT.height / 2)
})

test('scrollFor clamps the top edge without disturbing an unclamped left', () => {
  const scroll = scrollFor(at(8000, 0), VIEWPORT, ZOOM)
  assert.equal(scroll.y, 0)
  assert.equal(scroll.x, 8000 / 8 - VIEWPORT.width / 2)
})

test('scrollFor clamps the bottom edge without disturbing an unclamped left', () => {
  const scroll = scrollFor(at(8000, WORLD_HEIGHT), VIEWPORT, ZOOM)
  const size = imageSize(ZOOM)
  assert.equal(scroll.y, size.height - VIEWPORT.height)
  assert.equal(scroll.x, 8000 / 8 - VIEWPORT.width / 2)
})

test('scrollFor never goes negative when the viewport is bigger than the picture', () => {
  const scroll = scrollFor(ROSEWOOD, { width: 3000, height: 3500 }, ZOOM)
  assert.equal(scroll.x, 0)
  assert.equal(scroll.y, 0)
})

test('centerOf inverts scrollFor at Rosewood (away from the edges)', () => {
  const scroll = scrollFor(ROSEWOOD, VIEWPORT, ZOOM)
  const back = centerOf(scroll, VIEWPORT, ZOOM)
  assert.equal(back.x, ROSEWOOD.x)
  assert.equal(back.y, ROSEWOOD.y)
})

test('centerOf inverts scrollFor at a second, arbitrary point away from the edges', () => {
  const point = at(8000, 8000)
  const scroll = scrollFor(point, VIEWPORT, ZOOM)
  const back = centerOf(scroll, VIEWPORT, ZOOM)
  assert.equal(back.x, point.x)
  assert.equal(back.y, point.y)
})

test('a square left of or above the picture clamps to its edge, not past it', () => {
  // The old world's Rosewood x (8350) is now west of the picture; at Rosewood's y only x clamps.
  const scroll = scrollFor({ x: 8350, y: ROSEWOOD.y }, VIEWPORT, ZOOM)
  assert.equal(scroll.x, 0)
  assert.equal(scroll.y, 2588.75 - VIEWPORT.height / 2)
  assert.deepEqual(scrollFor({ x: 0, y: 0 }, VIEWPORT, ZOOM), { x: 0, y: 0 })
})

test('truncateName leaves a short name alone', () => {
  assert.equal(truncateName('Short Name'), 'Short Name')
  assert.equal(truncateName('Another Name'), 'Another Name')
})

test('truncateName cuts a name over 24 characters and ends it in an ellipsis', () => {
  const long = 'A very long player name that must be cut'
  const short = truncateName(long)
  assert.ok(short.endsWith('…'), `expected an ellipsis, got ${JSON.stringify(short)}`)
  assert.ok(short.length <= 25, `expected at most 24 characters plus the ellipsis, got ${short.length}`)
})

test('truncateName does not cut a name of exactly 24 characters', () => {
  const exact = 'x'.repeat(24)
  assert.equal(truncateName(exact), exact)
})

test('fitScale: a wide screen shows the whole world width with the sharpest tiles that cover it', () => {
  const s = fitScale(1366)
  assert.equal(s.width, 1366)
  assert.equal(s.tileZoom, 12, 'zoom 11 is 1296 wide, too small to cover 1366 without stretching')
  assert.equal(s.height, Math.round((WORLD_HEIGHT * 1366) / WORLD_WIDTH))
  assert.equal(fitScale(2592).tileZoom, 12)
  assert.equal(fitScale(2593).tileZoom, 13)
  assert.equal(fitScale(9000).tileZoom, 13, 'never past zoom 13')
})

test('fitScale: a phone gets zoom 11 at its natural size and pans both ways', () => {
  const s = fitScale(390)
  assert.equal(s.tileZoom, 11)
  assert.equal(s.width, imageSize(11).width)
  assert.equal(s.height, imageSize(11).height)
})

test('scrollAt/centerAt round-trip on a scaled picture, and a full-width picture never scrolls sideways', () => {
  const s = fitScale(1366)
  const v = { width: 1366, height: 560 }
  const scroll = scrollAt(ROSEWOOD, v, s)
  assert.equal(scroll.x, 0, 'the picture is exactly as wide as the viewport')
  const back = centerAt(scroll, v, s)
  assert.ok(Math.abs(back.y - ROSEWOOD.y) <= 1, `y round-trips, got ${back.y}`)
  const phone = fitScale(390)
  const pv = { width: 390, height: 560 }
  const point = at(9118, 8000)
  const c = centerAt(scrollAt(point, pv, phone), pv, phone)
  assert.ok(Math.abs(c.x - point.x) <= 2 && Math.abs(c.y - point.y) <= 2, `phone round-trip, got ${c.x},${c.y}`)
})

test('clicking a name on the home page: the player ends up at the viewport centre, or at the picture edge', () => {
  const scale = fitScale(1100)
  const view = { width: 800, height: 400 }
  const mid = at(9168, 20660)
  const s = scrollAt(mid, view, scale)
  const px = worldToPixel(mid, scale)
  assert.ok(Math.abs(s.x + view.width / 2 - px.x) < 1e-9)
  assert.ok(Math.abs(s.y + view.height / 2 - px.y) < 1e-9)
  // Far north-west: clamped, so the player is off-centre but the picture still fills the viewport.
  assert.deepEqual(scrollAt(at(10, 10), view, scale), { x: 0, y: 0 })
  // The centre the link then reports is the player's own square, within rounding.
  const back = centerAt(s, view, scale)
  assert.ok(Math.abs(back.x - mid.x) <= 1 && Math.abs(back.y - mid.y) <= 1)
})

test('worldToPixel puts the picture\'s first square at pixel 0,0', () => {
  assert.deepEqual(worldToPixel(at(0, 0), fitScale(1366)), { x: 0, y: 0 })
})

// 2026-12-19: the home page map draws the mod maps over the base (it drew only OutcastKentucky,
// so Raccoon City, the island and the coast fill were missing). Overlays share the base grid.
test('overlayTiles: one cell at the picture\'s first square is tile 0,0 at every home zoom', () => {
  const cell: CellRect = [WORLD_ORIGIN_X / CELL_SQUARES, WORLD_ORIGIN_Y / CELL_SQUARES, 1, 1]
  for (const z of [11, 12, 13]) assert.deepEqual(overlayTiles([cell], z), [{ x: 0, y: 0 }])
})

test('overlayTiles: a block of cells covers exactly the tiles under it (zoom 12: 32 px per cell, 8 cells per tile)', () => {
  // Cells 8..15 x 8..15 from the first cell: pixels 256..511 at zoom 12, so tile 1,1 only.
  const first = [WORLD_ORIGIN_X / CELL_SQUARES, WORLD_ORIGIN_Y / CELL_SQUARES]
  assert.deepEqual(overlayTiles([[first[0] + 8, first[1] + 8, 8, 8]], 12), [{ x: 1, y: 1 }])
  // One cell more on each side reaches into tiles 0 and 2.
  const wide = overlayTiles([[first[0] + 7, first[1] + 7, 10, 10]], 12)
  assert.equal(wide.length, 9)
  assert.deepEqual(wide[0], { x: 0, y: 0 })
  assert.deepEqual(wide[8], { x: 2, y: 2 })
})

test('overlayTiles: overlapping rectangles give each tile once; cells outside the picture are clipped', () => {
  const first = [WORLD_ORIGIN_X / CELL_SQUARES, WORLD_ORIGIN_Y / CELL_SQUARES]
  const twice = overlayTiles([[first[0], first[1], 2, 2], [first[0] + 1, first[1] + 1, 2, 2]], 12)
  assert.deepEqual(twice, [{ x: 0, y: 0 }])
  const { width, height } = imageSize(12)
  const cols = Math.ceil(width / TILE_PIXELS)
  const rows = Math.ceil(height / TILE_PIXELS)
  const outside = overlayTiles([[first[0] - 20, first[1] - 20, 500, 500]], 12)
  assert.equal(outside.length, cols * rows)
  assert.ok(outside.every((t) => t.x >= 0 && t.y >= 0 && t.x < cols && t.y < rows))
})

test('readOverlays keeps tiles.json order and drops entries with a bad id or no usable cells', () => {
  const json = {
    overlays: [
      { id: 'west-point-expansion_b42', cellRects: [[121, 100, 6, 5]] },
      { id: '../evil', cellRects: [[1, 1, 1, 1]] },
      { id: 'outcast-coast', cellRects: [[1, 2, 0, 3], [130, 80, 2, 2]] },
      { id: 'empty', cellRects: [] },
      { id: 'raccooncity' },
    ],
  }
  assert.deepEqual(readOverlays(json), [
    { id: 'west-point-expansion_b42', cellRects: [[121, 100, 6, 5]] },
    { id: 'outcast-coast', cellRects: [[130, 80, 2, 2]] },
  ])
  assert.deepEqual(readOverlays(null), [])
  assert.deepEqual(readOverlays({ overlays: 'no' }), [])
})
