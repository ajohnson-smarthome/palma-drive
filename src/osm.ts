import { groundHeight } from './routeTerrain.ts'
export type XZ = [number, number]
// Westbound carriageway on the approach to the turn onto Chkalova.
export const vitebskStart = { x: -131.83, z: 1703.98, street: 'проспект Строителей' }
export type Rings = XZ[][]
export interface Road {
  id: number
  type: string
  width: number
  name?: string
  lanes: number
  oneway: string
  points: XZ[]
}
export interface Building {
  id: number
  kind: string
  base: number
  top: number
  levels?: number
  number?: string
  doors?: XZ[]
  rings: Rings
}
export interface District {
  buildings: Building[]
  roads: Road[]
  surfaces: { kind: string; polygons: Rings[] }[]
  trees: XZ[]
  markers: { type: string; p: XZ; angle: number; width: number }[]
  paint: [XZ, XZ][]
}

export function nearestStreet(roads: Road[], x: number, z: number) {
  let best:
    | { road: Road; point: XZ; dx: number; dz: number; distance: number }
    | undefined
  for (const road of roads) {
    for (let i = 1; i < road.points.length; i++) {
      const [ax, az] = road.points[i - 1],
        [bx, bz] = road.points[i]
      const dx = bx - ax,
        dz = bz - az,
        length = Math.hypot(dx, dz)
      if (length === 0) continue
      const along = Math.max(
        0,
        Math.min(1, ((x - ax) * dx + (z - az) * dz) / (length * length)),
      )
      const px = ax + along * dx,
        pz = az + along * dz,
        distance = Math.hypot(x - px, z - pz)
      if (!best || distance < best.distance)
        best = {
          road,
          point: [px, pz],
          dx: dx / length,
          dz: dz / length,
          distance,
        }
    }
  }
  if (!best) throw new Error('На карте нет автомобильных дорог')
  return best
}

export function initialPosition(
  district: Pick<District, 'roads'>,
  x = 0,
  z = 0,
  street?: string,
) {
  const named = district.roads.filter(
    (road) => road.name && road.type !== 'service',
  )
  const candidates = street
    ? district.roads.filter((road) => road.name === street)
    : named.length
      ? named
      : district.roads
  const hit = nearestStreet(candidates, x, z)
  if (street && hit.distance > 22)
    throw new Error('Улица слишком далеко от выбранной точки')
  const direction = hit.road.oneway === '-1' ? -1 : 1
  const dx = hit.dx * direction,
    dz = hit.dz * direction
  // Center of the right-hand outside lane. One-lane roads use their centerline.
  const offset = hit.road.width * (0.5 - 0.5 / hit.road.lanes)
  return {
    x: hit.point[0] - dz * offset,
    y: groundHeight(hit.point[0] - dz * offset,hit.point[1] + dx * offset) + 0.515,
    z: hit.point[1] + dx * offset,
    heading: Math.atan2(dx, -dz),
  }
}

export interface CityIndex {
  vergeTrees?: Record<string, XZ[]>
  center: XZ
  boundary: Rings[]
  streets: { name: string; points: XZ[]; type?: string }[]
  water: Rings[]
  tileSize: number
  tiles: string[]
}

function pointInRing(x: number, z: number, ring: XZ[]) {
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [ax, az] = ring[i],
      [bx, bz] = ring[j]
    if (az > z !== bz > z && x < ((bx - ax) * (z - az)) / (bz - az) + ax)
      inside = !inside
  }
  return inside
}
export function containsPoint(boundary: Rings[], x: number, z: number) {
  return boundary.some(
    ([outer, ...holes]) =>
      pointInRing(x, z, outer) &&
      !holes.some((hole) => pointInRing(x, z, hole)),
  )
}

// OSM traffic-control nodes can sit on a centerline shared by several streets.
// The physical post belongs on a clear curb, including at a slip road or a junction.
export function roadsidePoint(
  marker: District['markers'][number],
  roads: Road[],
  buildings: Rings[],
  tileSize: number,
): XZ | undefined {
  const [x, z] = marker.p,
    normalX = -Math.sin(marker.angle),
    normalZ = Math.cos(marker.angle)
  const near = roads.flatMap((road) => {
    const segments: {
      ax: number
      az: number
      dx: number
      dz: number
      width: number
    }[] = []
    for (let i = 1; i < road.points.length; i++) {
      const [ax, az] = road.points[i - 1],
        [bx, bz] = road.points[i]
      const range = marker.width / 2 + road.width / 2 + 15
      if (
        x < Math.min(ax, bx) - range ||
        x > Math.max(ax, bx) + range ||
        z < Math.min(az, bz) - range ||
        z > Math.max(az, bz) + range
      )
        continue
      if (ax !== bx || az !== bz)
        segments.push({ ax, az, dx: bx - ax, dz: bz - az, width: road.width })
    }
    return segments
  })
  function clear(px: number, pz: number) {
    if (
      Math.floor(px / tileSize) !== Math.floor(x / tileSize) ||
      Math.floor(pz / tileSize) !== Math.floor(z / tileSize)
    )
      return false
    for (const { ax, az, dx, dz, width } of near) {
      const t = Math.max(
        0,
        Math.min(1, ((px - ax) * dx + (pz - az) * dz) / (dx * dx + dz * dz)),
      )
      if (Math.hypot(px - ax - t * dx, pz - az - t * dz) < width / 2 + 0.6)
        return false
    }
    return !containsPoint(buildings, px, pz)
  }
  if (marker.type === 'street_lamp' && clear(x, z)) return [x, z]
  const edge = marker.width / 2 + 0.8
  for (let extra = 0; extra <= 12; extra += 1.5) {
    for (const side of [1, -1]) {
      const px = x + normalX * (edge + extra) * side,
        pz = z + normalZ * (edge + extra) * side
      if (clear(px, pz)) return [px, pz]
    }
  }
}
