import * as THREE from 'three'
import catalog from './data/street-frontages.json' with { type: 'json' }
import type { Building } from './osm'
import { streetElevations, type Batch, type Elevation } from './residentialFacades.ts'

type Frontage = {
  kind: string
  street: number
  directions: number[]
  sign?: string
  roof?: string
}
const catalogById: Readonly<Record<number, Frontage>> = catalog
export const frontageFor = (id: number): Frontage | undefined => catalogById[id]

const streetNormals = new Map(
  Object.values(catalogById).map((entry) => [
    entry,
    entry.directions.map((deg) => [Math.sin((deg * Math.PI) / 180), Math.cos((deg * Math.PI) / 180)]),
  ]),
)
export function facesStreet(entry: Frontage, nx: number, nz: number) {
  return streetNormals.get(entry)!.some(([x, z]) => x * nx + z * nz > 0.26)
}

// Observed finishes for individual buildings. The remainder use the appropriate
// neighbourhood palette, the mapped building use, outline and number of floors.
const finishes: Record<number, [string, string]> = {
  181597562: ['#e0dace', '#b9ac96'],
  344534340: ['#ece4d5', '#ab5b51'],
  55804132: ['#e0e4dd', '#68aab1'],
  118441974: ['#d4b6a6', '#b07c71'],
  61152802: ['#c9a594', '#63a9a3'],
  117317752: ['#b2958c', '#9f7371'],
  117394944: ['#d7ad9a', '#92514c'],
  733508978: ['#ddded6', '#3d6090'],
  55804220: ['#e1c5ad', '#b66650'],
  55806594: ['#d6bba7', '#b99f7f'],
  239923290: ['#eee7cd', '#bf695e'],
  70929492: ['#d6ad9b', '#d2a448'],
  619937276: ['#c4bea8', '#6d9c49'],
  55807344: ['#ebe7d8', '#565760'],
  59959096: ['#e6e5d9', '#7c7968'],
  71620502: ['#e3e3da', '#a6b9bc'],
  226447144: ['#e1e1d9', '#cba448'],
  55797102: ['#d9c4af', '#af8b77'],
  65318856: ['#d8c985', '#a58b45'],
  340711604: ['#e2af52', '#a75e49'],
  732427284: ['#a79b91', '#df6a32'],
  1849164846: ['#dedfdb', '#d96436'],
  239866738: ['#e3e4d7', '#b5bc98'],
  434203190: ['#d6c6af', '#a48b72'],
}
const housing = [
  [
    ['#e8d6c2', '#bd8d7c'],
    ['#ddd6c9', '#98a7a2'],
    ['#dbc5b2', '#b98e70'],
  ],
  [
    ['#e4dbcc', '#b17f6c'],
    ['#e3d4ba', '#ba955f'],
    ['#d7d8cc', '#98a49b'],
  ],
  [
    ['#e3dfd4', '#ac9f88'],
    ['#e9e1cb', '#c3a478'],
    ['#e4e2d9', '#96a3a3'],
  ],
]
export function frontageFinish(b: Building, entry: Frontage): readonly string[] {
  if (finishes[b.id]) return finishes[b.id]
  if (entry.kind === 'garage' || entry.kind === 'works') return ['#c4bbab', '#8c9594']
  if (entry.kind === 'church') return ['#e9decd', '#897e6a']
  if (entry.kind === 'retail' || entry.kind === 'kiosk')
    return ['#d9d3c3', ['#7e9291', '#9d6857', '#697f99'][b.id % 3]]
  if (entry.kind === 'public') return ['#ded9ca', '#a29c8d']
  const zone = housing[entry.street]
  return zone[Math.floor(b.id / 2) % zone.length]
}

const names = [...new Set(Object.values(catalogById).flatMap((v) => (v.sign ? [v.sign] : [])))]
const signRows = Math.ceil(names.length / 2)
export function frontageSignsTexture() {
  const canvas = document.createElement('canvas')
  canvas.width = 1024
  canvas.height = signRows * 64
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = '#f3f0dc'
  ctx.font = 'bold 42px Arial'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  names.forEach((name, i) =>
    ctx.fillText(name.toLocaleUpperCase('ru'), (i % 2) * 512 + 256, Math.floor(i / 2) * 64 + 33, 490),
  )
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.anisotropy = 8
  return texture
}

function lettering(f: Elevation, text: string, h: number, accent: string, signs: Batch) {
  const i = names.indexOf(text)
  const width = Math.min(f.length - 0.5, Math.max(2, text.length * 0.57))
  if (width <= 1 || i < 0) return
  const l = (f.length - width) / 2,
    r = l + width
  const height = Math.min(1.1, width / Math.max(3.4, text.length * 0.52))
  f.panel(l - 0.12, r + 0.12, h, h + height, 0.25, accent)
  const a = f.point(l, h, 0.28),
    b = f.point(l, h + height, 0.28),
    c = f.point(r, h + height, 0.28),
    d = f.point(r, h, 0.28)
  const x = (i % 2) * 0.5,
    u = x + (f.winding < 0 ? 0.001 : 0.499),
    v = x + (f.winding < 0 ? 0.499 : 0.001)
  const top = 1 - (Math.floor(i / 2) + 0.01) / signRows,
    bottom = top - 0.98 / signRows
  const color = new THREE.Color('#ffffff')
  signs.triangle(a, b, c, color, [u, bottom, u, top, v, top])
  signs.triangle(a, c, d, color, [u, bottom, v, top, v, bottom])
}

function apartment(f: Elevation, b: Building, entry: Frontage, wall: string, accent: string) {
  const levels = Math.max(1, Math.round(b.levels ?? b.top / 3))
  const step = b.top / levels
  const columns = Math.max(1, Math.round(f.length / (entry.kind === 'hotel' ? 3.35 : 3.75)))
  const pitch = f.length / columns
  const firstFloor = Math.max(0, Math.ceil(b.base / step))
  for (let i = 0; i < columns; i++) {
    const mid = (i + 0.5) * pitch,
      half = Math.min(1.43, pitch * 0.39)
    const loggia =
      entry.kind !== 'hotel' &&
      columns >= 3 &&
      (i + (Math.floor(b.id / 2) % 3)) % (entry.kind === 'walkup' ? 4 : 3) === 0
    const rib = entry.kind === 'hotel' || (entry.kind === 'highrise' && i % 3 === 1)
    if (rib)
      f.panel(
        i * pitch,
        i * pitch + Math.min(0.49, pitch * 0.16),
        b.base + 0.12,
        b.top - 0.1,
        0.09,
        accent,
      )
    for (let floor = firstFloor; floor < levels; floor++) {
      const y = floor * step,
        seed = i + floor * 3 + b.id
      if (loggia && floor > 0) {
        const depth = entry.kind === 'walkup' ? 0.69 : 0.92
        f.bay(
          mid - half,
          mid + half,
          y + 0.06,
          y + step * 0.37,
          depth,
          0.08,
          i % 2 || floor % 4 === 0 ? wall : accent,
        )
        const enclosed = entry.kind === 'highrise' || (floor + i) % 4 !== 0
        f.windows(
          mid - half + 0.12,
          mid + half - 0.12,
          y + step * 0.38,
          y + step - 0.16,
          enclosed ? depth : 0.1,
          2,
          seed,
        )
      } else {
        const w = Math.min(1.05, pitch * 0.3)
        f.windows(mid - w, mid + w, y + step * 0.29, y + step * 0.83, 0.1, 1, seed)
        if (floor && entry.kind === 'slab' && i % 4 === 1)
          f.panel(mid - w, mid + w, y + 0.08, y + step * 0.27, 0.08, accent)
      }
    }
  }
}

function shop(f: Elevation, b: Building, entry: Frontage, accent: string, primary: boolean) {
  const ground = b.base,
    height = b.top - ground
  const columns = Math.max(1, Math.round(f.length / (entry.kind === 'kiosk' ? 2.7 : 5.6)))
  const pitch = f.length / columns,
    step = height / Math.max(1, Math.round(height / 3.8))
  for (let i = 0; i < columns; i++) {
    const l = i * pitch + Math.min(0.42, pitch * 0.15),
      r = (i + 1) * pitch - Math.min(0.42, pitch * 0.15)
    for (let y = ground; y + step * 0.6 < b.top; y += step)
      f.windows(
        l,
        r,
        y + step * 0.18,
        Math.min(b.top - 0.18, y + step * 0.82),
        0.1,
        Math.max(1, Math.round((r - l) / 1.6)),
        b.id + i + Math.round(y) * 2,
      )
  }
  const band = ground + step * 0.84
  f.panel(0, f.length, band, Math.min(b.top, band + 0.56), 0.17, accent)
  if (primary && ground === 0 && f.length >= 7 && b.top >= 3.1) f.entrance(f.length / 2, false)
}

function utility(f: Elevation, b: Building, garage: boolean, accent: string) {
  const count = Math.max(1, Math.round(f.length / (garage ? 3.3 : 7.1)))
  const pitch = f.length / count
  for (let i = 0; i < count; i++) {
    const l = (i + 0.1) * pitch,
      r = (i + 0.9) * pitch,
      bottom = b.base + 0.16,
      top = Math.min(b.top - 0.22, bottom + 2.25)
    if (garage || i % 3 === 0) {
      f.panel(l, r, bottom, top, 0.1, accent)
      f.panel((l + r) / 2 - 0.025, (l + r) / 2 + 0.025, bottom, top, 0.13, '#535e5c')
    } else f.windows(l, r, top - 0.75, top, 0.1, 2, i + b.id)
  }
}

function mallFront(f: Elevation, b: Building, solid: Batch) {
  const count = Math.max(1, Math.round(f.length / 7.5)),
    pitch = f.length / count
  for (let i = 0; i < count; i++) {
    const l = i * pitch + 0.35,
      r = (i + 1) * pitch - 0.35
    if (b.id === 117394944) {
      // Tall glazed bays and the repeated pitched parapets of Mega.
      f.windows(l, r, 3.3, b.top - 0.25, 0.2, 3, i, '#efd3a1')
      const metal = new THREE.Color('#a67b65')
      const top = f.point((l + r) / 2, b.top + 0.98, 0.3)
      const a = f.point(l, b.top - 0.08, 0.3),
        c = f.point(r, b.top - 0.08, 0.3)
      solid.triangle(a, top, c, metal)
      solid.triangle(a, f.point((l + r) / 2, b.top - 0.1, -1.5), top, metal)
      solid.triangle(top, f.point((l + r) / 2, b.top - 0.1, -1.5), c, metal)
      for (let y = 4.4; y < b.top; y += 2.2) f.panel(l, r, y, y + 0.1, 0.24, '#aca18a')
    } else {
      // Alternating cream and green upper cladding on the Chkalova centre.
      f.panel(l, r, b.top * 0.62, b.top - 0.42, 0.2, i % 2 ? '#6c9e51' : '#e5e2c6')
      f.panel(l, r, 0.45, b.top * 0.47, 0.16, '#a5664b')
    }
  }
}

export function addFrontage(
  b: Building,
  entry: Frontage,
  datum: number,
  solid: Batch,
  glass: Batch,
  signs: Batch,
) {
  const [wall, accent] = frontageFinish(b, entry)
  const elevations = streetElevations(b, datum, solid, glass)
  const visible = elevations.filter(
    (f) => f.length > (entry.kind === 'kiosk' ? 0.4 : 1.1) && facesStreet(entry, f.nx, f.nz),
  )
  const primary = visible.reduce<Elevation | undefined>(
    (best, f) => (!best || f.length > best.length ? f : best),
    undefined,
  )
  const modeled = entry.kind === 'church' ? elevations.filter((f) => f.length > 1.1) : visible
  for (const f of modeled) {
    const kind = entry.kind
    if (kind === 'canopy') {
      f.panel(0, f.length, b.top - 0.32, b.top, 0.08, accent)
    } else if (kind === 'garage' || kind === 'works') utility(f, b, kind === 'garage', accent)
    else if (kind === 'parking') {
      for (let y = b.base + 1.1; y < b.top - 0.45; y += 3)
        f.panel(0.17, f.length - 0.17, y, Math.min(y + 1.25, b.top - 0.2), 0.13, '#54605f')
    } else if (kind === 'public' || kind === 'kiosk' || kind === 'retail') {
      shop(f, b, entry, accent, f === primary)
      if ((b.id === 117394944 || b.id === 619937276) && f === primary && f.length >= 8)
        mallFront(f, b, solid)
    } else if (kind === 'church') {
      const bays = Math.max(1, Math.round(f.length / 4.3)),
        pitch = f.length / bays
      for (let i = 0; i < bays; i++) {
        const mid = (i + 0.5) * pitch,
          w = Math.min(0.57, pitch * 0.24)
        f.windows(mid - w, mid + w, b.base + (b.top - b.base) * 0.33, b.top - 0.6, 0.1, 1, i)
      }
      if (f === primary && f.length > 6 && b.base === 0) {
        f.entrance(f.length / 2, false)
        if (b.id === 55807344) f.gable(f.length * 0.31, f.length * 0.69, b.top, 3.2, 0.68)
      }
    } else apartment(f, b, entry, wall, accent)
    if (entry.sign && f === primary && b.base === 0)
      lettering(f, entry.sign, b.top > 6 ? Math.min(b.top - 1.4, 3.25) : b.top - 1.15, accent, signs)
  }
}
