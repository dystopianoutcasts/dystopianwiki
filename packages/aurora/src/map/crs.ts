import L from 'leaflet'
import type { TilesConfig } from './tiles'
import { crsTransformation } from './coords'

/**
 * Leaflet CRS whose map units are world squares: latlng.lng is square x and latlng.lat
 * is square y. L.CRS.Simple negates y, which would make latitude increase upward against
 * a tile grid that increases downward. This transformation keeps y downward, so there is
 * no sign flip anywhere between the database and the tile the browser asks for.
 *
 * The CRS stays `infinite` (Simple's default). Leaflet's finite-world tile check takes its
 * limits from the projection bounds of +-180, which are meaningless in square units and
 * would reject every tile. The tile layer's own `bounds` option keeps requests inside the
 * populated world instead.
 *
 * The pyramid's tile 0,0 starts at tiles.json's originSquare, so the transformation subtracts
 * it (coords.ts crsTransformation): Leaflet then asks for the tile file that holds a square.
 * Vanilla's origin was 0,0 and hid the missing offset until Main's world moved (2026-12-18).
 */
export function makeCrs(cfg: TilesConfig): L.CRS {
  const [a, b, c, d] = crsTransformation(cfg)
  return L.Util.extend({}, L.CRS.Simple, {
    transformation: new L.Transformation(a, b, c, d),
  }) as L.CRS
}
