import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  classifyForest,
  classifyMain,
  parseWorldmap,
  parseWorldmapBin,
  simplifyRing,
  mergeWorldmapRaw,
  readMapFolderWorldmapMain,
  readMapFolderForest,
} from './extract-worldmap'

const MAIN_FIXTURE = `<?xml version="1.0" encoding="UTF-8"?>
<world version="1.0">
 <cell x="1" y="2">
  <feature>
   <geometry type="Polygon">
    <coordinates>
     <point x="10" y="10"/>
     <point x="20" y="10"/>
     <point x="20" y="20"/>
     <point x="10" y="20"/>
    </coordinates>
   </geometry>
   <properties>
    <property name="highway" value="secondary"/>
   </properties>
  </feature>
  <feature>
   <geometry type="LineString">
    <coordinates>
     <point x="1" y="1"/>
     <point x="2" y="2"/>
    </coordinates>
   </geometry>
   <properties>
    <property name="highway" value="trail"/>
   </properties>
  </feature>
  <feature>
   <geometry type="Polygon">
    <coordinates>
     <point x="30" y="30"/>
     <point x="40" y="30"/>
     <point x="40" y="40"/>
    </coordinates>
   </geometry>
   <properties>
    <property name="railway" value="*"/>
   </properties>
  </feature>
  <feature>
   <geometry type="Polygon">
    <coordinates>
     <point x="50" y="50"/>
     <point x="60" y="50"/>
     <point x="60" y="60"/>
    </coordinates>
   </geometry>
   <properties>
    <property name="building" value="Residential"/>
   </properties>
  </feature>
  <feature>
   <geometry type="Polygon">
    <coordinates>
     <point x="70" y="70"/>
     <point x="80" y="70"/>
     <point x="80" y="80"/>
    </coordinates>
   </geometry>
   <properties>
    <property name="water" value="river"/>
   </properties>
  </feature>
  <feature>
   <geometry type="Point">
    <coordinates>
     <point x="90" y="90"/>
    </coordinates>
   </geometry>
   <properties>
    <property name="place" value="town"/>
    <property name="name_en" value="Example"/>
   </properties>
  </feature>
 </cell>
</world>`

const FOREST_FIXTURE = `<?xml version="1.0" encoding="UTF-8"?>
<world version="1.0">
 <cell x="0" y="0">
  <feature>
   <geometry type="Polygon">
    <coordinates>
     <point x="0" y="0"/>
     <point x="3" y="0"/>
     <point x="3" y="3"/>
    </coordinates>
   </geometry>
   <properties>
    <property name="natural" value="forest"/>
   </properties>
  </feature>
  <feature>
   <geometry type="Polygon">
    <coordinates>
     <point x="10" y="10"/>
     <point x="110" y="10"/>
     <point x="110" y="110"/>
     <point x="10" y="110"/>
    </coordinates>
   </geometry>
   <properties>
    <property name="natural" value="forest"/>
   </properties>
  </feature>
 </cell>
</world>`

describe('parseWorldmap', () => {
  it('converts cell + local point into a global square via cellIndex * 300 + local', () => {
    const [first] = parseWorldmap(MAIN_FIXTURE)
    expect(first.points[0]).toEqual([1 * 300 + 10, 2 * 300 + 10])
  })

  it('reads every feature kind: Polygon, LineString and Point', () => {
    const features = parseWorldmap(MAIN_FIXTURE)
    expect(features).toHaveLength(6)
    expect(features.map((f) => f.geometryType)).toEqual([
      'Polygon', 'LineString', 'Polygon', 'Polygon', 'Polygon', 'Point',
    ])
  })

  it('reads every property on a feature, not just the first', () => {
    const town = parseWorldmap(MAIN_FIXTURE).find((f) => f.geometryType === 'Point')
    expect(town?.properties).toEqual({ place: 'town', name_en: 'Example' })
  })
})

describe('classifyMain', () => {
  const { roads, buildings, water } = classifyMain(parseWorldmap(MAIN_FIXTURE))

  it('routes highway features to roads, closed for Polygon and open for LineString', () => {
    expect(roads).toHaveLength(3)
    expect(roads[0]).toMatchObject({ type: 'secondary', closed: true })
    expect(roads[1]).toMatchObject({ type: 'trail', closed: false })
  })

  it('folds railway into roads under a fixed type, translating the placeholder value', () => {
    expect(roads[2]).toMatchObject({ type: 'railway', closed: true })
  })

  it('routes building features with their subtype kept', () => {
    expect(buildings).toEqual([{ type: 'Residential', points: buildings[0].points }])
  })

  it('routes water features, dropping the always-"river" type field', () => {
    expect(water).toEqual([{ points: water[0].points }])
  })

  it('drops Point features (place labels): out of Part B scope, handled elsewhere', () => {
    const total = roads.length + buildings.length + water.length
    expect(total).toBe(5) // 6 parsed features minus the one Point
  })
})

describe('classifyForest', () => {
  it('keeps every feature with no minimum area', () => {
    const forest = classifyForest(parseWorldmap(FOREST_FIXTURE))
    expect(forest).toHaveLength(2)
  })

  it('drops a bounding-box area below the minimum, keeps one above it', () => {
    const forest = classifyForest(parseWorldmap(FOREST_FIXTURE), 50)
    expect(forest).toHaveLength(1)
    expect(forest[0].points[0]).toEqual([10, 10])
  })

  it('never carries a type field: it would repeat the same value 105,764 times in the real file', () => {
    const [f] = classifyForest(parseWorldmap(FOREST_FIXTURE))
    expect(Object.keys(f)).toEqual(['points'])
  })

  it('T50: a tagged feature keeps its map as m; untagged (vanilla) has no m key', () => {
    const raw = parseWorldmap(FOREST_FIXTURE)
    const tagged = classifyForest(raw.map((f) => ({ ...f, m: 'havenfall' })))
    expect(tagged.every((f) => f.m === 'havenfall')).toBe(true)
    expect(JSON.stringify(classifyForest(raw))).not.toContain('"m"')
  })
})

describe('T50: classifyMain tags', () => {
  it('buildings and water keep a tagged feature\'s m; vanilla output has no m key anywhere', () => {
    const raw = parseWorldmap(MAIN_FIXTURE)
    const tagged = classifyMain(raw.map((f) => ({ ...f, m: 'raccooncity' })))
    expect([...tagged.roads, ...tagged.buildings, ...tagged.water].every((f) => f.m === 'raccooncity')).toBe(true)
    expect(JSON.stringify(classifyMain(raw))).not.toContain('"m"')
  })
})

describe('simplifyRing', () => {
  // A clean square, plus a point exactly on the CLOSING edge (0,100) back to (0,0) - only
  // visible as redundant once the ring is actually closed.
  const square: [number, number][] = [[0, 0], [100, 0], [100, 100], [0, 100], [0, 50]]

  it('drops a point that is only collinear once the ring wraps back to its start', () => {
    expect(simplifyRing(square, true, 0)).toEqual([[0, 0], [100, 0], [100, 100], [0, 100]])
  })

  it('does not leave a duplicated closing point in the output', () => {
    const out = simplifyRing(square, true, 0)
    expect(out[0]).not.toEqual(out[out.length - 1])
  })

  it('an open line never sees the wrap-around: the same point survives', () => {
    expect(simplifyRing(square, false, 0)).toEqual(square)
  })

  it('fewer than 3 points pass through unchanged either way', () => {
    const two: [number, number][] = [[0, 0], [5, 5]]
    expect(simplifyRing(two, true, 100)).toEqual(two)
  })
})

describe('mergeWorldmapRaw (T45 Part EXTRACT: real map folders on disk, first in Map= order wins a cell)', () => {
  // worldmap.xml addresses points as <cell x y> + a point LOCAL to that cell (0..300);
  // B42 cell ownership is a different, 256-square grid (extract-streets.ts). Cell (0,0)
  // covers global squares 0-255, cell (1,0) covers 256-511 - picking worldmap cell index
  // and local coordinates that land comfortably inside one or the other keeps the two
  // grids from being confused with each other in this fixture.
  function roadXml(cellX: number, cellY: number, x1: number, y1: number, x2: number, y2: number): string {
    return `<?xml version="1.0" encoding="UTF-8"?>
<world version="1.0">
 <cell x="${cellX}" y="${cellY}">
  <feature>
   <geometry type="LineString">
    <coordinates>
     <point x="${x1}" y="${y1}"/>
     <point x="${x2}" y="${y2}"/>
    </coordinates>
   </geometry>
   <properties>
    <property name="highway" value="secondary"/>
   </properties>
  </feature>
 </cell>
</world>`
  }

  function makeMapFolder(cells: string[], files: Record<string, string>): string {
    const dir = mkdtempSync(join(tmpdir(), 'aurora-t45-worldmap-'))
    for (const cell of cells) writeFileSync(join(dir, `${cell}.lotheader`), '')
    for (const [name, content] of Object.entries(files)) writeFileSync(join(dir, name), content)
    return dir
  }

  it('drops the vanilla road in a cell a mod replaced, keeps the mod road there, keeps a vanilla road outside it', () => {
    const modDir = makeMapFolder(['0_0'], {
      'worldmap.xml': roadXml(0, 0, 20, 20, 60, 20), // global (20,20)-(60,20): B42 cell 0,0
    })
    const vanillaDir = makeMapFolder(['0_0', '1_0'], {
      'worldmap.xml':
        roadXml(0, 0, 10, 10, 50, 10) // global (10,10)-(50,10): B42 cell 0,0 (mod replaces this cell)
          .replace('</world>', '') +
        `<cell x="1" y="0"><feature><geometry type="LineString"><coordinates>` +
        `<point x="10" y="10"/><point x="60" y="10"/>` + // global (310,10)-(360,10): B42 cell 1,0
        `</coordinates></geometry><properties><property name="highway" value="secondary"/></properties></feature></cell></world>`,
    })
    try {
      const merged = mergeWorldmapRaw([modDir, vanillaDir])
      const firstPoints = merged.main.map((f) => f.points[0])
      expect(firstPoints).toContainEqual([20, 20]) // mod's road: kept
      expect(firstPoints).toContainEqual([310, 10]) // vanilla road outside the replaced cell: kept
      expect(firstPoints).not.toContainEqual([10, 10]) // vanilla road inside the replaced cell: dropped
      expect(merged.main).toHaveLength(2)
    } finally {
      rmSync(modDir, { recursive: true, force: true })
      rmSync(vanillaDir, { recursive: true, force: true })
    }
  })

  it('contributes no roads, buildings or water from a map folder with no worldmap.xml (a mod map with only a forest file)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'aurora-t45-worldmap-'))
    try {
      expect(readMapFolderWorldmapMain(dir)).toEqual([])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('T50: the mod-owned road carries m, the vanilla road has no m key, and classifyMain keeps both that way', () => {
    const modDir = makeMapFolder(['0_0'], { 'worldmap.xml': roadXml(0, 0, 20, 20, 60, 20) })
    const vanillaDir = makeMapFolder(['1_0'], { 'worldmap.xml': roadXml(1, 0, 10, 10, 60, 10) })
    try {
      const merged = mergeWorldmapRaw([`${modDir}:constown-ky`, { folder: vanillaDir, id: 'muldraugh-ky' }])
      const { roads } = classifyMain(merged.main)
      const mod = roads.find((r) => r.points[0][0] === 20)!
      const vanilla = roads.find((r) => r.points[0][0] === 310)!
      expect(mod).toEqual({ type: 'secondary', closed: false, points: mod.points, m: 'constown-ky' })
      expect(Object.keys(vanilla)).toEqual(['type', 'closed', 'points'])
    } finally {
      rmSync(modDir, { recursive: true, force: true })
      rmSync(vanillaDir, { recursive: true, force: true })
    }
  })

  it('contributes no forest from a map folder with no worldmap-forest.xml', () => {
    const dir = mkdtempSync(join(tmpdir(), 'aurora-t45-worldmap-'))
    try {
      expect(readMapFolderForest(dir)).toEqual([])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

// 2026-12-18: the .xml.bin is what the game reads (256-square cells); Main's moved world kept it
// right while some .xml copies drifted, so a map folder's .bin wins over its .xml.
type BinFeature = { type: number; rings: [number, number][][]; props: [number, number][] }
function worldmapBin(table: string[], cells: ({ x: number; y: number; features: BinFeature[] } | null)[], version = 2): Buffer {
  const parts: Buffer[] = []
  const int = (v: number) => { const b = Buffer.alloc(4); b.writeInt32LE(v); parts.push(b) }
  const short = (v: number) => { const b = Buffer.alloc(2); b.writeInt16LE(v); parts.push(b) }
  const ushort = (v: number) => { const b = Buffer.alloc(2); b.writeUInt16LE(v); parts.push(b) }
  const byte = (v: number) => parts.push(Buffer.from([v]))
  parts.push(Buffer.from('IGMB', 'latin1'))
  int(version); int(256); int(cells.length); int(1)
  int(table.length)
  for (const s of table) { const b = Buffer.from(s, 'utf8'); ushort(b.length); parts.push(b) }
  for (const cell of cells) {
    if (cell === null) { int(-1); continue }
    int(cell.x); int(cell.y); int(cell.features.length)
    for (const f of cell.features) {
      ushort(f.type); byte(f.rings.length)
      for (const ring of f.rings) { ushort(ring.length); for (const [x, y] of ring) { short(x); short(y) } }
      byte(f.props.length)
      for (const [a, b] of f.props) { ushort(a); ushort(b) }
    }
  }
  return Buffer.concat(parts)
}

const BIN_TABLE = ['Polygon', 'highway', 'primary', 'natural', 'forest']
const BIN_CELLS = [
  null,
  { x: 110, y: 109, features: [
    { type: 0, rings: [[[85, 0], [99, 0], [99, 255], [85, 255]], [[90, 10], [91, 10], [91, 11]]], props: [[1, 2]] as [number, number][] },
  ] },
]

describe('worldmap .xml.bin (what the game reads)', () => {
  it('reads absolute squares at 256 per cell, the outer ring only, and the properties', () => {
    const [f, ...rest] = parseWorldmapBin(worldmapBin(BIN_TABLE, BIN_CELLS))
    expect(rest).toEqual([])
    expect(f.geometryType).toBe('Polygon')
    expect(f.points).toEqual([[110 * 256 + 85, 109 * 256], [110 * 256 + 99, 109 * 256], [110 * 256 + 99, 109 * 256 + 255], [110 * 256 + 85, 109 * 256 + 255]])
    expect(f.properties).toEqual({ highway: 'primary' })
  })

  it('refuses a file that is not version 2', () => {
    expect(() => parseWorldmapBin(worldmapBin(BIN_TABLE, BIN_CELLS, 1))).toThrow(/version 1/)
  })

  it('a map folder with both copies is read from its .bin, not its .xml', () => {
    const dir = mkdtempSync(join(tmpdir(), 'aurora-worldmap-bin-'))
    try {
      writeFileSync(join(dir, 'worldmap.xml'), MAIN_FIXTURE)
      writeFileSync(join(dir, 'worldmap.xml.bin'), worldmapBin(BIN_TABLE, BIN_CELLS))
      const features = readMapFolderWorldmapMain(dir)
      expect(features).toHaveLength(1)
      expect(features[0].points[0]).toEqual([110 * 256 + 85, 109 * 256])
      writeFileSync(join(dir, 'worldmap-forest.xml.bin'), worldmapBin(BIN_TABLE, [
        { x: 1, y: 2, features: [{ type: 0, rings: [[[0, 0], [10, 0], [10, 10]]], props: [[3, 4]] }] },
      ]))
      expect(readMapFolderForest(dir)[0].points[0]).toEqual([256, 512])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
