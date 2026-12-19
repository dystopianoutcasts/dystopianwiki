import { describe, expect, it } from 'vitest'
import tilesJson from '../../public/tiles.json'
import type { TilesConfig } from './tiles'
import { GENERATED_GROUND, groundFillRects, panBounds } from './generatedGround'
import { worldBounds } from './coords'

const cfg = tilesJson as unknown as TilesConfig

describe('generated ground (Outcast Coast Worldgen) under the tiles', () => {
  it('is ocean down to y 20099 and deep woods from 20100 to 23999, the moved world\'s boxes', () => {
    expect(GENERATED_GROUND.map((b) => [b.kind, b.y0, b.y1])).toEqual([
      ['water', null, 20099],
      ['forest', 20100, 23999],
    ])
  })

  it('spans the world\'s width and is clipped to its top, with no gap or overlap between the bands', () => {
    const [[top, x0], [, x1]] = worldBounds(cfg)
    const rects = groundFillRects(cfg)
    expect(rects.map((r) => r.kind)).toEqual(['water', 'forest'])
    const [water, forest] = rects
    expect(water.bounds).toEqual([[top, x0], [20100, x1]])
    expect(forest.bounds).toEqual([[20100, x0], [24000, x1]])
  })

  it('leaves out a band wholly outside the world and clips one that crosses its edge', () => {
    const small = { ...cfg, originSquare: { x: 0, y: 21000 }, world: { ...cfg.world, squares: { w: 100, h: 1000 } } }
    expect(groundFillRects(small)).toEqual([{ kind: 'forest', color: '#666c3a', bounds: [[21000, 0], [22000, 100]] }])
  })
})

describe('the pan limit', () => {
  it('is the world plus half its size on every side', () => {
    const [[top, left], [bottom, right]] = worldBounds(cfg)
    const w = right - left
    const h = bottom - top
    expect(panBounds(cfg)).toEqual([
      [top - h / 2, left - w / 2],
      [bottom + h / 2, right + w / 2],
    ])
  })
})
