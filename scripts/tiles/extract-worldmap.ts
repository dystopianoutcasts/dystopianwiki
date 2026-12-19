// Extract the in-game map's own vector look (roads, buildings, forest, water) from
// worldmap.xml + worldmap-forest.xml into map/data/worldmap.json, so the map can offer a
// "World map" layer that reads like the one in game.
//
//   npx tsx scripts/tiles/extract-worldmap.ts [<worldmap.xml path>] [--forest <path>]
//     [--out <file>] [--tolerance <squares>] [--forest-tolerance <squares>]
//
// Coordinates: worldmap.xml addresses points as <cell x y> + a point local to that cell,
// where the LOCAL range runs 0..300 (not B42's 256) - this is the game's legacy per-cell
// chunking, unrelated to pzmap2dzi's newer 256-square tiling. Verified here (T22 Do step 1)
// rather than assumed: converting every one of 102,800 sampled points as
// (cellX*300 + localX, cellY*300 + localY) and checking against tiles.json's own cellRects
// (T04's proven populated-cell geometry, in 256-square B42 cells) landed 0 of them outside -
// which would not hold if the legacy 300-square chunking used a different underlying square
// size than B42's tile pyramid. It does not: only the CELL CONTAINER size changed between
// B41 and B42 (300 squares to 256), not the square unit itself.
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { simplify, readOwnedCells, mergeByOwnership, mapTag, tagItems, toSpecs } from './extract-streets'
import type { MapSpec } from './extract-streets'

const CELL_SQUARES = 300

const DEFAULT_WORLDMAP_XML =
  'R:/Games/Steam/steamapps/common/ProjectZomboid/media/maps/Muldraugh, KY/worldmap.xml'

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name)
  return i >= 0 ? process.argv[i + 1] : undefined
}

/** Every value passed after a repeatable flag, e.g. several `--map <folder>` pairs, in
 *  the order they appear on the command line. */
function args(name: string): string[] {
  const out: string[] = []
  for (let i = 0; i < process.argv.length - 1; i++) {
    if (process.argv[i] === name) out.push(process.argv[i + 1])
  }
  return out
}

export type RoadType = 'primary' | 'secondary' | 'tertiary' | 'trail' | 'railway'
export type BuildingType = string
// T50: `m` is the id of the map that owns the shape, absent for vanilla, always last.
export interface RoadFeature { type: RoadType; closed: boolean; points: [number, number][]; m?: string }
export interface BuildingFeature { type: BuildingType; points: [number, number][]; m?: string }
export interface WaterFeature { points: [number, number][]; m?: string }
export interface ForestFeature { points: [number, number][]; m?: string }
export interface WorldMap {
  roads: RoadFeature[]
  buildings: BuildingFeature[]
  water: WaterFeature[]
  forest: ForestFeature[]
}

const CELL_RE = /<cell x="(-?\d+)" y="(-?\d+)">([\s\S]*?)<\/cell>/g
const FEATURE_RE = /<feature>([\s\S]*?)<\/feature>/g
const GEOMETRY_RE = /<geometry type="(Polygon|LineString|Point)">([\s\S]*?)<\/geometry>/
const POINT_RE = /<point x="(-?[\d.]+)" y="(-?[\d.]+)"\/>/g
const PROPERTY_RE = /<property name="([^"]*)" value="([^"]*)"\/>/g

export interface RawFeature {
  geometryType: 'Polygon' | 'LineString' | 'Point'
  points: [number, number][]
  properties: Record<string, string>
  /** T50: the id of the map this feature came from; absent for vanilla. */
  m?: string
}

/** `{ m }` for a tagged feature, nothing for vanilla: spread LAST so key order is fixed. */
function tag(m: string | undefined): { m?: string } {
  return m !== undefined ? { m } : {}
}

/** Parse one worldmap-shaped XML file (worldmap.xml or worldmap-forest.xml). Regex, not a
 *  full XML parser: the schema is flat and fixed (cell > feature > geometry + properties). */
export function parseWorldmap(xml: string): RawFeature[] {
  const out: RawFeature[] = []
  for (const cellMatch of xml.matchAll(CELL_RE)) {
    const cellX = Number(cellMatch[1])
    const cellY = Number(cellMatch[2])
    const cellBody = cellMatch[3]
    for (const featureMatch of cellBody.matchAll(FEATURE_RE)) {
      const featureBody = featureMatch[1]
      const geomMatch = GEOMETRY_RE.exec(featureBody)
      if (!geomMatch) continue
      const geometryType = geomMatch[1] as 'Polygon' | 'LineString' | 'Point'
      const points: [number, number][] = []
      for (const p of geomMatch[2].matchAll(POINT_RE)) {
        points.push([cellX * CELL_SQUARES + Number(p[1]), cellY * CELL_SQUARES + Number(p[2])])
      }
      if (points.length === 0) continue
      const properties: Record<string, string> = {}
      for (const prop of featureBody.matchAll(PROPERTY_RE)) properties[prop[1]] = prop[2]
      out.push({ geometryType, points, properties })
    }
  }
  return out
}

/**
 * Parse a worldmap*.xml.bin, the copy the game itself reads when it exists (it wins over the
 * .xml, WorldMapDataAssetManager.java:34). Version 2, cells of `cellSize` squares (the engine
 * refuses anything but 256, WorldMapBinary.java, 42.23). Layout: 'IGMB', int version, int
 * cellSize, int width, int height, string table (int count; short length + UTF-8 bytes), then
 * width*height cell records: int x (-1 = no cell), int y, int featureCount; per feature a
 * short geometry-type string index, a byte ring count, per ring a short point count and
 * (short x, short y) points local to the cell, then a byte property count and (short name,
 * short value) string indexes. Little endian. Only the outer ring (ring 0) is kept: holes are
 * not drawn by this layer.
 *
 * Why (2026-12-18): Main's moved world kept its .bin files right (cells +75 at 256 squares)
 * while some .xml copies were moved +75 at 300 squares (3,300 squares too far) or rewritten in
 * 256-square cells, so the .xml no longer says where the game draws a shape.
 */
export function parseWorldmapBin(buf: Buffer): RawFeature[] {
  if (buf.length < 24 || buf.toString('latin1', 0, 4) !== 'IGMB') throw new Error('not an IGMB worldmap .bin')
  const version = buf.readInt32LE(4)
  const cellSize = buf.readInt32LE(8)
  if (version !== 2) throw new Error(`unsupported worldmap .bin version ${version}`)
  const width = buf.readInt32LE(12)
  const height = buf.readInt32LE(16)
  let p = 20
  const count = buf.readInt32LE(p)
  p += 4
  const table: string[] = []
  for (let i = 0; i < count; i++) {
    const len = buf.readUInt16LE(p)
    p += 2
    table.push(buf.toString('utf8', p, p + len))
    p += len
  }
  const out: RawFeature[] = []
  for (let c = 0; c < width * height; c++) {
    const cellX = buf.readInt32LE(p)
    p += 4
    if (cellX === -1) continue
    const cellY = buf.readInt32LE(p)
    const featureCount = buf.readInt32LE(p + 4)
    p += 8
    for (let f = 0; f < featureCount; f++) {
      const geometryType = table[buf.readUInt16LE(p)] as RawFeature['geometryType']
      const ringCount = buf.readUInt8(p + 2)
      p += 3
      let points: [number, number][] = []
      for (let r = 0; r < ringCount; r++) {
        const n = buf.readUInt16LE(p)
        p += 2
        const ring: [number, number][] = []
        for (let k = 0; k < n; k++) {
          ring.push([cellX * cellSize + buf.readInt16LE(p), cellY * cellSize + buf.readInt16LE(p + 2)])
          p += 4
        }
        if (r === 0) points = ring
      }
      const propertyCount = buf.readUInt8(p)
      p += 1
      const properties: Record<string, string> = {}
      for (let k = 0; k < propertyCount; k++) {
        properties[table[buf.readUInt16LE(p)]] = table[buf.readUInt16LE(p + 2)]
        p += 4
      }
      if (points.length === 0) continue
      if (geometryType !== 'Polygon' && geometryType !== 'LineString' && geometryType !== 'Point') continue
      out.push({ geometryType, points, properties })
    }
  }
  return out
}

/** One worldmap-shaped file of a map folder: its .xml.bin when present (what the game reads),
 *  else its .xml; none when the folder ships neither. */
function readWorldmapFile(mapFolder: string, xmlName: string): RawFeature[] | null {
  const binPath = join(mapFolder, `${xmlName}.bin`)
  if (existsSync(binPath)) return parseWorldmapBin(readFileSync(binPath))
  const xmlPath = join(mapFolder, xmlName)
  if (existsSync(xmlPath)) return parseWorldmap(readFileSync(xmlPath, 'utf8'))
  return null
}

/** Roads and buildings from worldmap.xml; water is the same file's `water` property. */
export function classifyMain(features: RawFeature[]): { roads: RoadFeature[]; buildings: BuildingFeature[]; water: WaterFeature[] } {
  const roads: RoadFeature[] = []
  const buildings: BuildingFeature[] = []
  const water: WaterFeature[] = []
  for (const f of features) {
    if (f.geometryType === 'Point') continue // place labels etc.: out of Part B's scope
    const closed = f.geometryType === 'Polygon'
    if (f.properties.highway) {
      roads.push({ type: f.properties.highway as RoadType, closed, points: f.points, ...tag(f.m) })
    } else if (f.properties.railway) {
      roads.push({ type: 'railway', closed, points: f.points, ...tag(f.m) })
    } else if (f.properties.building) {
      buildings.push({ type: f.properties.building, points: f.points, ...tag(f.m) })
    } else if (f.properties.water) {
      water.push({ points: f.points, ...tag(f.m) })
    }
  }
  return { roads, buildings, water }
}

/** Bounding-box area in square-squares. Cheap and rotation-agnostic; exact polygon area
 *  is not worth computing just to decide whether a patch is background-layer-visible. */
function bboxArea(points: [number, number][]): number {
  const xs = points.map((p) => p[0])
  const ys = points.map((p) => p[1])
  return (Math.max(...xs) - Math.min(...xs)) * (Math.max(...ys) - Math.min(...ys))
}

/**
 * worldmap-forest.xml: every feature is `natural=forest`, so the type is not repeated.
 * `minArea` drops patches too small to read as forest at any zoom this layer is meant for
 * (a background cover indicator, not a per-tree map) - half of the 105,764 raw features
 * are under 50 square-squares, roughly a 7x7-square fleck.
 */
export function classifyForest(features: RawFeature[], minArea = 0): ForestFeature[] {
  return features
    .filter((f) => f.geometryType === 'Polygon' && bboxArea(f.points) >= minArea)
    .map((f) => ({ points: f.points, ...tag(f.m) }))
}

/**
 * Douglas-Peucker on a ring: close it first (append the start point) so the algorithm can
 * see the closing edge, then drop the duplicate it leaves behind. Open lines pass straight
 * through to `simplify`, which already handles tolerance <= 0 and under-3-point lists
 * correctly on its own (extract-streets.ts). Fewer than 3 points is never a real ring
 * (nothing left to close) - closing one anyway would make the appended start point BE the
 * whole ring's `last`, degenerating the middle point to a point-to-point distance from
 * itself and losing a real point at a large tolerance, so that case is left untouched too.
 */
export function simplifyRing(points: [number, number][], closed: boolean, tolerance: number): [number, number][] {
  if (!closed || points.length < 3) return simplify(points, tolerance)
  const ring = simplify([...points, points[0]], tolerance)
  return ring.slice(0, -1)
}

// --- T45 Part EXTRACT: merging several map folders, Map= order (see extract-streets.ts
// for the shared cell-ownership rule this reuses rather than duplicates) ------------
// worldmap.xml and worldmap-forest.xml are each optional per map folder (a mod map need
// not ship either - the sd_cc trial map has forest but no worldmap.xml at all).

/** Read one map folder's worldmap raw features (its .xml.bin when present, else its .xml), or
 *  none when it ships neither. */
export function readMapFolderWorldmapMain(mapFolder: string): RawFeature[] {
  const features = readWorldmapFile(mapFolder, 'worldmap.xml')
  if (features === null) console.warn(`no worldmap.xml(.bin) in ${mapFolder}; it contributes no roads, buildings or water`)
  return features ?? []
}

/** Read one map folder's worldmap-forest raw features (its .xml.bin when present, else its
 *  .xml), or none when it ships neither. */
export function readMapFolderForest(mapFolder: string): RawFeature[] {
  const features = readWorldmapFile(mapFolder, 'worldmap-forest.xml')
  if (features === null) console.warn(`no worldmap-forest.xml(.bin) in ${mapFolder}; it contributes no forest`)
  return features ?? []
}

/** Merge worldmap.xml and worldmap-forest.xml raw features from several map folders, in
 *  Map= order. Classification (classifyMain/classifyForest) runs once on the merged
 *  lists afterward, same as the single-map path. */
export function mergeWorldmapRaw(maps: (string | MapSpec)[]): { main: RawFeature[]; forest: RawFeature[] } {
  const specs = toSpecs(maps)
  const cellSets = specs.map((s) => readOwnedCells(s.folder))
  // T50: each feature tagged with its map (vanilla untagged) before the merge.
  const main = mergeByOwnership(specs.map((s) => tagItems(readMapFolderWorldmapMain(s.folder), mapTag(s))), cellSets, (f) => f.points)
  const forest = mergeByOwnership(specs.map((s) => tagItems(readMapFolderForest(s.folder), mapTag(s))), cellSets, (f) => f.points)
  return { main, forest }
}

function main() {
  const mapFolders = args('--map')
  const input = process.argv[2] && !process.argv[2].startsWith('--') ? process.argv[2] : DEFAULT_WORLDMAP_XML
  const forestInput = arg('--forest') ?? join(dirname(input), 'worldmap-forest.xml')
  const out = resolve(arg('--out') ?? 'packages/aurora/public/data/worldmap.json')
  const tolerance = Number(arg('--tolerance') ?? '0')
  const forestTolerance = Number(arg('--forest-tolerance') ?? '0')
  const forestMinArea = Number(arg('--forest-min-area') ?? '0')

  let mainRaw: RawFeature[]
  let forestRawAll: RawFeature[]
  if (mapFolders.length > 0) {
    const merged = mergeWorldmapRaw(mapFolders)
    mainRaw = merged.main
    forestRawAll = merged.forest
    console.log(`merged worldmap from ${mapFolders.length} map folder(s) (Map= order): ${mapFolders.join(', ')}`)
  } else {
    mainRaw = parseWorldmap(readFileSync(input, 'utf8'))
    forestRawAll = parseWorldmap(readFileSync(forestInput, 'utf8'))
  }
  const { roads, buildings, water } = classifyMain(mainRaw)
  const forestRaw = classifyForest(forestRawAll, forestMinArea)

  const simplified: WorldMap = {
    roads: roads.map((r) => ({ ...r, points: simplifyRing(r.points, r.closed, tolerance) })),
    buildings: buildings.map((b) => ({ ...b, points: simplifyRing(b.points, true, tolerance) })),
    water: water.map((w) => ({ points: simplifyRing(w.points, true, tolerance), ...tag(w.m) })),
    forest: forestRaw.map((f) => ({ points: simplifyRing(f.points, true, forestTolerance), ...tag(f.m) })),
  }

  const sumPoints = (lists: { points: [number, number][] }[][]) =>
    lists.reduce((n, list) => n + list.reduce((m, f) => m + f.points.length, 0), 0)
  const beforePoints = sumPoints([roads, buildings, water, forestRaw])
  const afterPoints = sumPoints([simplified.roads, simplified.buildings, simplified.water, simplified.forest])

  const json = JSON.stringify(simplified)
  mkdirSync(dirname(out), { recursive: true })
  writeFileSync(out, json)

  console.log(`wrote ${out}`)
  console.log(
    `roads ${simplified.roads.length}, buildings ${simplified.buildings.length}, ` +
    `water ${simplified.water.length}, forest ${simplified.forest.length}`,
  )
  console.log(`points: ${beforePoints} before simplification, ${afterPoints} after`)
  console.log(`${json.length} bytes (${(json.length / 1024 / 1024).toFixed(2)} MiB)`)
}

if (process.argv[1] && process.argv[1].endsWith('extract-worldmap.ts')) {
  main()
}
