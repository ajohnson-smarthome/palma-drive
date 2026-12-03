import * as THREE from 'three'
import type { Building, XZ } from './osm'
import type { Batch } from './residentialFacades'

// The ridge follows the long wall. Split each footprint triangle at the ridge so a
// concave outline, or an entrance recess, keeps the same plan at the roofline.
function pitchedRoof(
  b: Building,
  points: XZ[],
  faces: number[][],
  y: number,
  batch: Batch,
  color: string,
) {
  const ring = b.rings[0]
  let longest = 0,
    nx = 0,
    nz = 1
  ring.forEach(([x, z], i) => {
    const [bx, bz] = ring[(i + 1) % ring.length],
      length = Math.hypot(bx - x, bz - z)
    if (length > longest) {
      longest = length
      nx = (bz - z) / length
      nz = (x - bx) / length
    }
  })
  const across = ([x, z]: XZ) => nx * x + nz * z
  const offsets = ring.map(across),
    lo = Math.min(...offsets),
    hi = Math.max(...offsets)
  const mid = (lo + hi) / 2,
    half = Math.max(0.01, (hi - lo) / 2),
    rise = Math.min(4.0, half * 0.48)
  function lifted(p: XZ) {
    return [p[0], y + 0.1 + rise * (1 - Math.abs(across(p) - mid) / half), p[1]]
  }
  function halves(vertices: XZ[], side: number) {
    const out: XZ[] = []
    vertices.forEach((a, i) => {
      const b = vertices[(i + 1) % vertices.length],
        da = (across(a) - mid) * side,
        db = (across(b) - mid) * side
      if (da >= 0) out.push(a)
      if (da * db < 0) {
        const t = da / (da - db)
        out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t])
      }
    })
    return out
  }
  const metal = new THREE.Color(color),
    gable = new THREE.Color('#dedaca')
  for (const tri of faces)
    for (const sign of [-1, 1]) {
      const piece = halves(
        tri.map((i) => points[i]),
        sign,
      ).map(lifted)
      for (let j = 2; j < piece.length; j++) batch.triangle(piece[0], piece[j - 1], piece[j], metal)
    }
  for (const r of b.rings)
    r.forEach((p, i) => {
      const q = r[(i + 1) % r.length],
        a = across(p) - mid,
        c = across(q) - mid
      const edge = [p]
      if (a * c < 0)
        edge.push([p[0] + ((q[0] - p[0]) * a) / (a - c), p[1] + ((q[1] - p[1]) * a) / (a - c)])
      edge.push(q)
      for (let j = 1; j < edge.length; j++) {
        const u = edge[j - 1],
          v = edge[j],
          base = [u[0], y, u[1]]
        batch.triangle(base, lifted(u), lifted(v), gable)
        batch.triangle(base, lifted(v), [v[0], y, v[1]], gable)
      }
    })
  return y + rise
}

function chapelCupola(x: number, z: number, y: number, batch: Batch) {
  const bands = [
    [0, 0.72],
    [0.7, 0.72],
    [0.88, 0.84],
    [1.25, 0.95],
    [1.55, 0.75],
    [1.9, 0.36],
    [2.25, 0.09],
  ]
  for (let j = 1; j < bands.length; j++) {
    const mat = new THREE.Color(j <= 1 ? '#d9d1bb' : '#c6a047')
    for (let i = 0; i < 12; i++) {
      const point = (k: number, level: number) => [
        x + bands[level][1] * Math.sin((k * Math.PI) / 6),
        y + bands[level][0],
        z + bands[level][1] * Math.cos((k * Math.PI) / 6),
      ]
      const a = point(i, j - 1),
        b = point(i, j),
        c = point(i + 1, j),
        d = point(i + 1, j - 1)
      batch.triangle(a, b, c, mat)
      batch.triangle(a, c, d, mat)
    }
  }
  const gold = new THREE.Color('#a68649')
  for (const [half, lo, hi] of [
    [0.065, 2.14, 3.35],
    [0.38, 2.85, 2.95],
  ]) {
    const a = [x - half, y + lo, z],
      b = [x - half, y + hi, z],
      c = [x + half, y + hi, z],
      d = [x + half, y + lo, z]
    batch.triangle(a, b, c, gold)
    batch.triangle(a, c, d, gold)
  }
}

export function addStreetRoof(
  b: Building,
  kind: string,
  points: XZ[],
  faces: number[][],
  y: number,
  batch: Batch,
) {
  if (b.base || !faces.length) return
  const chapel = b.id === 59959096
  if (chapel || b.id === 55807344 || b.id === 61540948) {
    const ridge = pitchedRoof(b, points, faces, y, batch, b.id === 61540948 ? '#944f39' : '#585c62')
    if (chapel) chapelCupola(-418.8, 2743.2, ridge, batch)
    return
  }
  if (kind !== 'highrise' && kind !== 'hotel' && b.id !== 117394944 && b.id !== 619937276) return
  // An inscribed circle of a triangulated roof cannot cross a courtyard or recessed facade.
  let radius = 0,
    x = 0,
    z = 0
  for (const [i, j, k] of faces) {
    const [a, b, c] = [points[i], points[j], points[k]]
    const side = (p: XZ, q: XZ) => Math.hypot(p[0] - q[0], p[1] - q[1])
    const la = side(b, c),
      lb = side(a, c),
      lc = side(a, b),
      perimeter = la + lb + lc
    const r = Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) / perimeter
    if (r <= radius) continue
    radius = r
    x = (la * a[0] + lb * b[0] + lc * c[0]) / perimeter
    z = (la * a[1] + lb * b[1] + lc * c[1]) / perimeter
  }
  if (radius < 1.15) return
  const w = Math.min(2.6, radius * 0.72),
    d = w * 0.7,
    h = kind === 'retail' ? 1.1 : 1.75
  const wall = new THREE.Color('#b9b5aa'),
    roof = new THREE.Color('#737979')
  const corners = [
    [-w, -d],
    [w, -d],
    [w, d],
    [-w, d],
  ].map(([dx, dz]) => [x + dx, y, z + dz])
  const top = corners.map(([x, y, z]) => [x, y + h, z])
  for (let i = 0; i < 4; i++) {
    const j = (i + 1) % 4
    batch.triangle(corners[i], top[i], top[j], wall)
    batch.triangle(corners[i], top[j], corners[j], wall)
  }
  batch.triangle(top[0], top[1], top[2], roof)
  batch.triangle(top[0], top[2], top[3], roof)
}
