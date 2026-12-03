import * as THREE from 'three'
import type { Building, XZ } from './osm'

export interface Batch {
  triangle(a: number[], b: number[], c: number[], tint: THREE.Color, uv?: number[]): void
}

export type ResidentialStyle = 'tower' | 'greenBlock'

export function hasStreetElevation(id: number, style: string | undefined, nx: number, nz: number) {
  if (style === 'greenBlock') return nz > 0.8
  if (style !== 'tower') return false
  if (id === 55805452) return nx < -0.55 || nz > 0.8
  // The northern wing fronts Chkalova, the eastern wing fronts Stroiteley.
  return id === 681487982 || id === 681487996 ? nx < -0.8 : nz > 0.8
}

// The lower half of the storefront atlas contains original window and entrance details.
export function paintWindows(ctx: CanvasRenderingContext2D) {
  for (let variant = 0; variant < 7; variant++) {
    ctx.save()
    ctx.translate(variant * 128, 256)
    const glass = ctx.createLinearGradient(0, 8, 74, 226)
    glass.addColorStop(0, ['#b4c7ce', '#aabcc4', '#90a6b1', '#b1bdc2'][variant % 4])
    glass.addColorStop(0.6, ['#879b9d', '#afbab9', '#758988', '#9caeb2'][variant % 4])
    glass.addColorStop(1, '#647470')
    ctx.fillStyle = '#dcdcd3'
    ctx.fillRect(0, 0, 128, 256)
    ctx.fillStyle = glass
    ctx.fillRect(5, 6, 118, 243)
    // Soft folds, roller blinds, and occasionally an uncurtained room.
    if (variant % 3 === 0) {
      for (let x = 6; x < 40; x++) {
        const light = Math.round(175 + 17 * Math.cos(x * 0.65))
        ctx.fillStyle = 'rgba(' + light + ',' + light + ',' + (light - 7) + ',.78)'
        ctx.fillRect(x, 7, 1, 240)
      }
    } else if (variant % 3 === 1) {
      ctx.fillStyle = '#bebcb1'
      ctx.fillRect(6, 7, 116, 34 + variant * 8)
      ctx.fillStyle = '#a8aaa4'
      for (let y = 11; y < 38 + variant * 8; y += 5) ctx.fillRect(6, y, 116, 1)
    }
    ctx.fillStyle = '#525d5e'
    ctx.fillRect(77, 6, 6, 243)
    ctx.fillStyle = '#e4e4db'
    ctx.fillRect(77, 6, 3, 243)
    if (variant % 2 === 0) ctx.fillRect(80, 66, 43, 4)
    ctx.restore()
  }
  ctx.fillStyle = '#245645'
  ctx.fillRect(896, 256, 128, 64)
  ctx.fillStyle = '#eef0de'
  ctx.font = 'bold 25px Arial'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText('АПТЕКА', 960, 289, 112)
  ctx.fillStyle = '#dae1db'
  ctx.fillRect(896, 320, 128, 192)
  ctx.fillStyle = '#778e92'
  ctx.fillRect(903, 326, 56, 27)
  ctx.fillRect(964, 326, 53, 27)
  ctx.fillStyle = '#526866'
  ctx.fillRect(903, 360, 56, 140)
  ctx.fillRect(964, 360, 53, 140)
  ctx.fillStyle = '#d4d4c8'
  ctx.fillRect(951, 413, 3, 24)
  ctx.fillRect(969, 413, 3, 24)
}

// Door nodes subdivide straight OSM walls. Lay out the windows across each entire elevation.
function facadeCorners(ring: XZ[]) {
  const corners = ring.slice()
  for (let i = corners.length - 1; i >= 0 && corners.length > 3; i--) {
    const a = corners[(i + corners.length - 1) % corners.length]
    const b = corners[i],
      c = corners[(i + 1) % corners.length]
    const dx = c[0] - a[0],
      dz = c[1] - a[1]
    const distance = Math.abs(dx * (b[1] - a[1]) - dz * (b[0] - a[0])) / Math.hypot(dx, dz)
    if (distance < 0.06 && (b[0] - a[0]) * (b[0] - c[0]) + (b[1] - a[1]) * (b[1] - c[1]) <= 0)
      corners.splice(i, 1)
  }
  return corners
}

function elevation(a: XZ, b: XZ, winding: number, datum: number, solid: Batch, glass: Batch) {
  const length = Math.hypot(b[0] - a[0], b[1] - a[1])
  const tx = (b[0] - a[0]) / length,
    tz = (b[1] - a[1]) / length
  const nx = tz * winding,
    nz = -tx * winding
  const point = (x: number, y: number, d: number) => [
    a[0] + tx * x + nx * d,
    datum + y,
    a[1] + tz * x + nz * d,
  ]
  function quad(p: number[], q: number[], r: number[], s: number[], tint: string) {
    const color = new THREE.Color(tint)
    solid.triangle(p, q, r, color)
    solid.triangle(p, r, s, color)
  }
  function panel(l: number, r: number, bottom: number, top: number, d: number, color: string) {
    quad(point(l, bottom, d), point(l, top, d), point(r, top, d), point(r, bottom, d), color)
  }
  // Bevel the returns on projecting bays. Their sides and soffits remain visible from the car.
  function bay(
    l: number,
    r: number,
    lo: number,
    hi: number,
    d: number,
    bevel: number,
    color: string,
  ) {
    const left = l + bevel,
      right = r - bevel
    panel(left, right, lo, hi, d, color)
    quad(point(l, lo, 0), point(l, hi, 0), point(left, hi, d), point(left, lo, d), color)
    quad(point(right, lo, d), point(right, hi, d), point(r, hi, 0), point(r, lo, 0), color)
    quad(point(l, hi, 0), point(r, hi, 0), point(right, hi, d), point(left, hi, d), color)
    quad(point(left, lo, d), point(right, lo, d), point(r, lo, 0), point(l, lo, 0), '#b6b4a8')
  }
  function tile(
    l: number,
    r: number,
    lo: number,
    hi: number,
    depth: number,
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    color = '#ffffff',
  ) {
    const tint = new THREE.Color(color)
    const u = (winding < 0 ? x0 : x1) / 1024,
      v = (winding < 0 ? x1 : x0) / 1024
    const bottom = 1 - y1 / 512,
      top = 1 - y0 / 512
    const p = point(l, lo, depth),
      q = point(l, hi, depth)
    const t = point(r, hi, depth),
      s = point(r, lo, depth)
    glass.triangle(p, q, t, tint, [u, bottom, u, top, v, top])
    glass.triangle(p, t, s, tint, [u, bottom, v, top, v, bottom])
  }
  function windows(
    l: number,
    r: number,
    lo: number,
    hi: number,
    depth: number,
    panes: number,
    seed: number,
    color = '#ffffff',
  ) {
    const width = (r - l) / panes
    for (let i = 0; i < panes; i++) {
      const x = (Math.abs(seed + i * 5) % 7) * 128
      tile(l + i * width, l + (i + 1) * width, lo, hi, depth, x + 1, 257, x + 127, 511, color)
    }
  }
  function entrance(mid: number, pharmacy: boolean) {
    bay(mid - 1.45, mid + 1.45, 0.01, 0.14, 0.95, 0, '#b4ad9d')
    bay(mid - 1.33, mid + 1.33, 0.14, 0.28, 0.69, 0, '#c4bdae')
    bay(mid - 1.21, mid + 1.21, 0.28, 0.42, 0.43, 0, '#c9c3b5')
    tile(mid - 1.08, mid + 1.08, 0.42, 2.65, 0.18, 897, 321, 1023, 511)
    bay(mid - 1.42, mid + 1.42, 2.67, 3.03, 0.76, 0, pharmacy ? '#356852' : '#50595b')
    if (pharmacy) tile(mid - 1.02, mid + 1.02, 2.68, 3.02, 0.78, 897, 257, 1023, 319)
  }
  function gable(l: number, r: number, base: number, rise: number, depth: number) {
    const middle = (l + r) / 2
    solid.triangle(
      point(l, base, depth),
      point(middle, base + rise, depth),
      point(r, base, depth),
      new THREE.Color('#eee9da'),
    )
    const ridge = point(middle, base + rise + 0.1, depth + 0.12)
    const back = point(middle, base + rise + 0.1, -2.1)
    for (const x of [l - 0.1, r + 0.1])
      quad(point(x, base, depth + 0.12), ridge, back, point(x, base, -2.1), '#944b40')
    windows(middle - 0.4, middle + 0.4, base + 0.12, base + 0.69, depth + 0.025, 1, 6)
  }
  return { length, nx, nz, point, panel, bay, windows, gable, entrance, winding }
}
export type Elevation = ReturnType<typeof elevation>

export function streetElevations(b: Building, datum: number, solid: Batch, glass: Batch) {
  const ring = facadeCorners(b.rings[0])
  const area = ring.reduce((sum, [x, z], i) => {
    const [bx, bz] = ring[(i + 1) % ring.length]
    return sum + x * bz - bx * z
  }, 0)
  return ring.map((a, i) =>
    elevation(a, ring[(i + 1) % ring.length], Math.sign(area), datum, solid, glass),
  )
}

function towerFront(f: Elevation, b: Building) {
  if (f.length < 2) return
  const corner = b.id === 55805452 && f.nx < -0.55 && f.nz > 0.35
  const side = b.id === 55805452 && !corner
  const modules = corner || side ? 1 : Math.max(1, Math.round(f.length / 7.5))
  const width = f.length / modules,
    levels = b.levels ?? Math.round(b.top / 3)
  const step = b.top / levels
  for (let i = 0; i < modules; i++) {
    const l = i * width + 0.18,
      r = (i + 1) * width - 0.18,
      mid = (l + r) / 2
    const half = (r - l) * (corner ? 0.42 : 0.47)
    const creamBay = corner || (!side && i % 3 === 1)
    const darkLoggia = !corner && !side && i % 3 === 0
    f.panel(l, r, 0.1, 0.69, 0.1, '#99968b')
    f.windows(l + 0.18, r - 0.18, 0.8, step - 0.21, 0.14, Math.max(1, Math.round(width / 1.6)), i)
    if (corner) f.entrance(mid, true)
    for (let floor = 1; floor < levels; floor++) {
      const y = floor * step,
        seed = b.id + floor * 3 + i * 7
      if (creamBay || darkLoggia) {
        const plinth = corner && floor < 3
        const depth = plinth ? 0.85 : darkLoggia ? 0.44 : 0.98
        const bevel = corner ? 0.75 : 0.18
        f.bay(
          mid - half,
          mid + half,
          y,
          y + step,
          depth,
          bevel,
          plinth ? '#e1b35e' : darkLoggia ? '#53545a' : '#eee9dd',
        )
        f.windows(
          mid - half + bevel + 0.1,
          mid + half - bevel - 0.1,
          y + step * 0.38,
          y + step - 0.19,
          depth + 0.025,
          Math.max(1, Math.round((2 * half - 2 * bevel) / 1.55)),
          seed,
        )
        f.panel(mid - half + bevel, mid + half - bevel, y + 0.04, y + 0.16, depth + 0.035, '#d4d3c8')
      } else {
        f.panel(l, r, y + 0.78, y + 2.54, 0.09, '#dfad70')
        const windows = Math.max(1, Math.round(width / 3))
        for (let j = 0; j < windows; j++) {
          const center = l + ((j + 0.5) * (r - l)) / windows
          const w = Math.min(0.92, ((r - l) / windows) * 0.39)
          f.windows(center - w, center + w, y + 0.84, y + 2.48, 0.13, 1, seed + j)
        }
      }
    }
    if (creamBay) f.gable(mid - half, mid + half, b.top, Math.min(2.4, half * 0.6), 0.98)
  }
}

function moscowFront(f: Elevation, b: Building) {
  const count = Math.max(1, Math.round(f.length / 3.25)),
    width = f.length / count
  const levels = b.levels ?? 5,
    step = b.top / levels
  f.panel(0, f.length, 0.04, 0.66, 0.09, '#c75c45')
  for (let i = 0; i < count; i++) {
    const mid = (i + 0.5) * width,
      part = i % 6
    const half = width * 0.37,
      l = mid - half,
      r = mid + half
    if (part === 0 || part === 3) {
      f.panel(
        mid - width * 0.5,
        mid - width * 0.32,
        0.65,
        b.top - 0.24,
        0.1,
        part === 0 ? '#da6950' : '#91b880',
      )
    }
    const storefront = [2, 3, 4].includes(i % 9)
    f.windows(l, r, storefront ? 0.54 : 1.05, step - 0.28, 0.14, storefront ? 2 : 1, i)
    if (storefront) f.panel(l, r, step - 0.27, step + 0.05, 0.22, '#3d504b')
    if (i % 9 === 3) f.entrance(mid, false)
    for (let floor = 1; floor < levels; floor++) {
      const y = floor * step,
        seed = i + floor * 3
      if (part === 1 || part === 5) {
        const enclosed = seed % 4 === 0
        f.windows(l, r, y + 0.16, y + 2.58, 0.16, 1, seed)
        f.bay(l - 0.07, r + 0.07, y + 0.03, y + 1.03, 0.89, 0, '#d2d5ce')
        for (let seam = l + 0.13; seam < r; seam += 0.26)
          f.panel(seam, seam + 0.036, y + 0.13, y + 1.0, 0.91, '#9da9a7')
        if (enclosed) f.windows(l, r, y + 1.04, y + 2.73, 0.85, 2, seed)
      } else {
        if (part === 0 || part === 3 || part === 4)
          f.panel(l - 0.08, r + 0.08, y + 0.1, y + 0.89, 0.09, part === 4 ? '#db765d' : '#73ab60')
        f.windows(l, r, y + 0.94, y + 2.58, 0.14, 1, seed)
      }
    }
  }
}

export function addResidentialFacade(
  b: Building,
  style: ResidentialStyle,
  datum: number,
  solid: Batch,
  glass: Batch,
) {
  const ring = facadeCorners(b.rings[0])
  for (const f of streetElevations(b, datum, solid, glass)) {
    if (!hasStreetElevation(b.id, style, f.nx, f.nz)) continue
    if (style === 'tower') towerFront(f, b)
    else moscowFront(f, b)
  }
  if (style !== 'tower') return
  // A short red metal slope around each stepped section meets its street-facing gables.
  const center = ring.reduce(([x, z], p) => [x + p[0] / ring.length, z + p[1] / ring.length], [0, 0])
  const eaves = ring.map(([x, z]) => [
    center[0] + (x - center[0]) * 1.012,
    datum + b.top + 0.1,
    center[1] + (z - center[1]) * 1.012,
  ])
  const crown = ring.map(([x, z]) => [
    center[0] + (x - center[0]) * 0.77,
    datum + b.top + 1.85,
    center[1] + (z - center[1]) * 0.77,
  ])
  const metal = new THREE.Color('#99493e')
  for (let i = 0; i < ring.length; i++) {
    const j = (i + 1) % ring.length
    solid.triangle(eaves[i], crown[i], crown[j], metal)
    solid.triangle(eaves[i], crown[j], eaves[j], metal)
  }
  const cap = new THREE.Color('#888782')
  for (const [i, j, k] of THREE.ShapeUtils.triangulateShape(
    crown.map((p) => new THREE.Vector2(p[0], p[2])),
    [],
  ))
    solid.triangle(crown[i], crown[k], crown[j], cap)
  if (b.id === 55805452 || b.id === 681487988) {
    const base = datum + b.top + 1.85
    const room = [
      [-2.6, -1.7],
      [2.6, -1.7],
      [2.6, 1.7],
      [-2.6, 1.7],
    ].map(([x, z]) => [center[0] + x * 0.979 - z * 0.204, base, center[1] + x * 0.204 + z * 0.979])
    const lid = room.map(([x, y, z]) => [x, y + 1.55, z])
    const wall = new THREE.Color('#b7aaa0')
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4
      solid.triangle(room[i], lid[i], lid[j], wall)
      solid.triangle(room[i], lid[j], room[j], wall)
    }
    solid.triangle(lid[0], lid[2], lid[1], metal)
    solid.triangle(lid[0], lid[3], lid[2], metal)
  }
}
