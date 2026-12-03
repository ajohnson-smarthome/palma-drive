import grid from './data/route-height.json' with { type: 'json' }

const { x: west, z: north, count, step, cm } = grid
const east = west + (count - 1) * step,
  south = north + (count - 1) * step
export const routeBounds = { west, north, size: east - west }
export const sharedFoundations: Record<string, number[]> = grid.anchors
export const routeDatum = grid.datum
export function groundHeight(x: number, z: number) {
  if (x <= west || z <= north || x >= east || z >= south) return 0
  const u = (x - west) / step,
    v = (z - north) / step,
    i = Math.floor(u),
    j = Math.floor(v)
  const a = u - i,
    b = v - j,
    k = j * count + i
  const h00 = cm[k],
    h11 = cm[k + count + 1]
  // Same NW–SE diagonal as the render triangles and the Rapier collider.
  return (
    (a > b
      ? h00 * (1 - a) + cm[k + 1] * (a - b) + h11 * b
      : h00 * (1 - b) + cm[k + count] * (b - a) + h11 * a) / 100
  )
}

export function terrainMesh() {
  const positions: number[] = [],
    indices: number[] = []
  for (let j = 0; j < count; j++)
    for (let i = 0; i < count; i++) {
      const k = j * count + i
      positions.push(west + i * step, cm[k] / 100, north + j * step)
      if (i < count - 1 && j < count - 1)
        indices.push(k, k + count + 1, k + 1, k, k + count, k + count + 1)
    }
  return {
    positions: Float32Array.from(positions),
    indices: Uint32Array.from(indices),
  }
}

// Partition even long, thin road/paint triangles at the heightfield edges. Interpolate
// the original elevation offsets as well, so both faces of a curb keep their thickness.
type Vertex = number[]
function split(poly: Vertex[], distance: (v: Vertex) => number) {
  const ds = poly.map(distance)
  if (!ds.some((v) => v < -1e-7) || !ds.some((v) => v > 1e-7)) return [poly]
  const neg: Vertex[] = [],
    pos: Vertex[] = []
  for (let i = 0; i < poly.length; i++) {
    const j = (i + 1) % poly.length,
      a = poly[i],
      b = poly[j],
      d = ds[i],
      e = ds[j]
    if (d <= 0) neg.push(a)
    if (d >= 0) pos.push(a)
    if (d * e < 0) {
      const t = d / (d - e),
        mid = a.map((value, k) => value + (b[k] - value) * t)
      neg.push(mid)
      pos.push(mid)
    }
  }
  return [neg, pos]
}

export function projectGround(
  a: Vertex,
  b: Vertex,
  c: Vertex,
  emit: (a: Vertex, b: Vertex, c: Vertex) => void,
) {
  const original = [a, b, c]
  if (
    original.every((v) => v[0] <= west) ||
    original.every((v) => v[0] >= east) ||
    original.every((v) => v[2] <= north) ||
    original.every((v) => v[2] >= south)
  ) {
    emit(a, b, c)
    return
  }
  let parts = [original]
  for (const [axis, min, max] of [
    [0, west, east],
    [2, north, south],
  ]) {
    const lo = Math.min(a[axis], b[axis], c[axis]),
      hi = Math.max(a[axis], b[axis], c[axis])
    for (
      let edge = Math.max(
        min,
        min + (Math.floor((lo - min) / step) + 1) * step,
      );
      edge < hi && edge <= max;
      edge += step
    )
      parts = parts.flatMap((p) => split(p, (v) => v[axis] - edge))
  }
  for (const p of parts) {
    const x = p.reduce((s, v) => s + v[0], 0) / p.length,
      z = p.reduce((s, v) => s + v[2], 0) / p.length
    const gx = west + Math.floor((x - west) / step) * step,
      gz = north + Math.floor((z - north) / step) * step
    const faces =
      x > west && x < east && z > north && z < south
        ? split(p, (v) => v[0] - gx - (v[2] - gz))
        : [p]
    for (const face of faces) {
      const verts = face.map(([px, py, pz]) => [
        px,
        py + groundHeight(px, pz),
        pz,
      ])
      for (let i = 1; i + 1 < verts.length; i++)
        emit(verts[0], verts[i], verts[i + 1])
    }
  }
}
