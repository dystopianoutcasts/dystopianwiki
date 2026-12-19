import { describe, expect, it } from 'vitest'
import tilesJson from '../../public/tiles.json'
import type { TilesConfig } from './tiles'
import { tileUrl } from './tiles'
import {
  cellCentre,
  cellOf,
  crsTransformation,
  latLngToSquare,
  overlayBounds,
  pixelToSquare,
  squareToLatLng,
  squareToPixel,
  tileOf,
  worldBounds,
} from './coords'

const cfg = tilesJson as unknown as TilesConfig

// Landmark squares from the game's own vanilla spawnpoints.lua files. T04 rendered the
// pyramid and looked at each of these pixels: every one sits inside a house footprint.
// Main's world moved +75 cells on 2026-12-18 (OutcastKentucky, +19,200 squares), so each is
// vanilla's square + 19,200, its cell vanilla's + 75, and its place inside the cell unchanged.
const SHIFT = 19200
const landmarks = [
  { name: 'Muldraugh', x: 10770 + SHIFT, y: 10271 + SHIFT, cell: [42 + 75, 40 + 75], local: [18, 31] },
  { name: 'Rosewood', x: 7976 + SHIFT, y: 11402 + SHIFT, cell: [31 + 75, 44 + 75], local: [40, 138] },
  { name: 'Riverside', x: 5739 + SHIFT, y: 5258 + SHIFT, cell: [22 + 75, 20 + 75], local: [107, 138] },
]
// The picture's first cell (tiles.json originSquare / cellSize): its tile 0,0.
const FIRST_CELL = [cfg.originSquare.x / cfg.cellSize, cfg.originSquare.y / cfg.cellSize]

describe('coordinates at the maximum level (one pixel per square, from originSquare)', () => {
  it.each(landmarks)('$name: pixel is the square less the origin', ({ x, y }) => {
    const px = x - cfg.originSquare.x
    const py = y - cfg.originSquare.y
    expect(squareToPixel(cfg, { x, y })).toEqual({ px, py })
    expect(pixelToSquare(cfg, px, py)).toEqual({ x, y })
  })

  it.each(landmarks)('$name: cell and tile index', ({ x, y, cell }) => {
    expect(cellOf(cfg, { x, y })).toEqual({ cx: cell[0], cy: cell[1] })
    // tile size equals cell size, so at the maximum level the tile is the cell counted from the first cell
    expect(tileOf(cfg, { x, y })).toEqual({ tx: cell[0] - FIRST_CELL[0], ty: cell[1] - FIRST_CELL[1] })
  })

  it.each(landmarks)('$name: the map projection asks for the tile that holds it, at every level', ({ x, y }) => {
    const [a, b, c, d] = crsTransformation(cfg)
    for (let z = 0; z <= cfg.maxLevel; z++) {
      const leaflet = { px: Math.pow(2, z) * (a * x + b), py: Math.pow(2, z) * (c * y + d) }
      const ours = squareToPixel(cfg, { x, y }, z)
      expect(leaflet.px).toBeCloseTo(ours.px, 6)
      expect(leaflet.py).toBeCloseTo(ours.py, 6)
    }
  })

  it.each(landmarks)('$name: position inside its cell', ({ x, y, cell, local }) => {
    expect(x - cell[0] * cfg.cellSize).toBe(local[0])
    expect(y - cell[1] * cfg.cellSize).toBe(local[1])
  })
})

describe('lower levels halve per step', () => {
  it('level 14 is half, level 13 a quarter', () => {
    const sq = { x: cfg.originSquare.x + 11538, y: cfg.originSquare.y + 19231 }
    expect(squareToPixel(cfg, sq, 14)).toEqual({ px: 5769, py: 9615.5 })
    expect(squareToPixel(cfg, sq, 13)).toEqual({ px: 2884.5, py: 4807.75 })
  })

  it('round-trips at every level', () => {
    const sq = { x: 7976 + SHIFT, y: 11402 + SHIFT }
    for (let z = 0; z <= cfg.maxLevel; z++) {
      const p = squareToPixel(cfg, sq, z)
      const back = pixelToSquare(cfg, p.px, p.py, z)
      expect(back.x).toBeCloseTo(sq.x, 6)
      expect(back.y).toBeCloseTo(sq.y, 6)
    }
  })

  it('the whole world fits in one tile at level 0 to 7', () => {
    // 25088 px / 2^8 = 98 px, well inside one 256 px tile; at level 7 it is 196 px.
    const lastSquare = { x: cfg.originSquare.x + cfg.world.squares.w - 1, y: cfg.originSquare.y + cfg.world.squares.h - 1 }
    expect(tileOf(cfg, lastSquare, 7)).toEqual({ tx: 0, ty: 0 })
  })
})

describe('latlng mapping keeps y downward with no sign flip', () => {
  it('is [y, x] and inverts', () => {
    expect(squareToLatLng({ x: 10770, y: 10271 })).toEqual([10271, 10770])
    expect(latLngToSquare({ lat: 10271, lng: 10770 })).toEqual({ x: 10770, y: 10271 })
  })
})

describe('cell centres', () => {
  it('is the middle of the cell', () => {
    expect(cellCentre(cfg, 42, 40)).toEqual({ x: 42 * 256 + 128, y: 40 * 256 + 128 })
  })
})

describe('tile URL template', () => {
  it('fills layer, level and tile, and a base override wins over tiles.json', () => {
    expect(tileUrl(cfg, 0, 15, 42, 40, 'http://localhost:8000/')).toBe(
      'http://localhost:8000/base_top/layer0_files/15/42_40.webp',
    )
  })
})

describe('tiles.json is the shape the app assumes', () => {
  it('is B42 square space, 256 cells, one pixel per square, starting on a whole cell inside the world', () => {
    expect(cfg.coordinateSpace).toBe('b42-square')
    expect(cfg.cellSize).toBe(256)
    expect(cfg.tileSize).toBe(256)
    expect(cfg.squaresPerPixelAtMax).toBe(1)
    // Main's world (2026-12-18) starts at cell 72,40: square 18432,10240. Never negative.
    expect(cfg.originSquare.x % cfg.cellSize).toBe(0)
    expect(cfg.originSquare.y % cfg.cellSize).toBe(0)
    expect(cfg.originSquare.x).toBeGreaterThanOrEqual(0)
    expect(cfg.originSquare.y).toBeGreaterThanOrEqual(0)
    expect(cfg.maxLevel).toBe(15)
  })

  it('every landmark is inside the world bounds', () => {
    const [[y0, x0], [y1, x1]] = worldBounds(cfg)
    for (const l of landmarks) expect(l.x >= x0 && l.x < x1 && l.y >= y0 && l.y < y1).toBe(true)
  })
})

describe('overlayBounds (2026-09-30: an overlay asks only for its own tiles)', () => {
  const overlay = (cellRects: [number, number, number, number][]) => ({ id: 'm', title: 'm', tileUrlTemplate: '', cellRects })

  it('one rectangle: its own cells in squares, [top-left, bottom-right] as latlng', () => {
    expect(overlayBounds(cfg, overlay([[38, 38, 3, 4]]))).toEqual([
      [38 * 256, 38 * 256],
      [42 * 256, 41 * 256],
    ])
  })

  it('two rectangles: the box around both', () => {
    expect(overlayBounds(cfg, overlay([[16, 59, 8, 11], [24, 56, 2, 14]]))).toEqual([
      [56 * 256, 16 * 256],
      [70 * 256, 26 * 256],
    ])
  })

  it('no cells: null, so no layer is added', () => {
    expect(overlayBounds(cfg, overlay([]))).toBeNull()
  })

  it('every live overlay is bounded inside the world, and none of them covers Rosewood, the opening view', () => {
    // Rosewood's opening view: 27550, 30950 since the world moved (MapPage DEFAULT_VIEW).
    const rosewood = { x: 27550, y: 30950 }
    const [[wy0, wx0], [wy1, wx1]] = worldBounds(cfg)
    const overlays = cfg.overlays ?? []
    for (const o of overlays) {
      const b = overlayBounds(cfg, o)
      expect(b).not.toBeNull()
      const [[y0, x0], [y1, x1]] = b!
      expect(x0 >= wx0 && y0 >= wy0 && x1 <= wx1 && y1 <= wy1).toBe(true)
      expect(rosewood.x >= x0 && rosewood.x <= x1 && rosewood.y >= y0 && rosewood.y <= y1).toBe(false)
    }
  })
})
