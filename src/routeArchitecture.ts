import * as THREE from 'three'
import type { Building } from './osm'

type Style = 'tower' | 'deli' | 'blueShop' | 'greenBlock'
const buildings = new Map<number, Style>([
  [55805452, 'tower'],
  [681487982, 'tower'],
  [681487988, 'tower'],
  [681487996, 'tower'],
  [681488000, 'tower'],
  [260555960, 'deli'],
  [575446720, 'blueShop'],
  [108756036, 'blueShop'],
  [55800180, 'greenBlock'],
])
export const routeStyle = (id: number) => buildings.get(id)
export const facadeColors = {
  tower: '#f4ce74',
  deli: '#dbb480',
  blueShop: '#d5c9a9',
  greenBlock: '#f6f6ed',
}

interface Batch {
  triangle(
    a: number[],
    b: number[],
    c: number[],
    tint: THREE.Color,
    uv?: number[],
  ): void
}

// Original lettering and glass: the panorama is only a visual reference.
export function shopTexture() {
  const canvas = document.createElement('canvas')
  canvas.width = 1024
  canvas.height = 256
  const ctx = canvas.getContext('2d')!
  const glass = ctx.createLinearGradient(0, 0, 0, 128)
  glass.addColorStop(0, '#9aafb7')
  glass.addColorStop(0.37, '#677e82')
  glass.addColorStop(0.5, '#475958')
  glass.addColorStop(1, '#7f766d')
  ctx.fillStyle = glass
  ctx.fillRect(0, 0, 1024, 128)
  for (let i = 0; i < 8; i++) {
    const x = i * 128
    ctx.fillStyle = '#adb1a5'
    ctx.fillRect(x, 0, 5, 128)
    ctx.fillRect(x, 36, 128, 3)
    ctx.fillStyle = '#343e3f'
    ctx.fillRect(x + 4, 0, 3, 128)
    ctx.fillStyle = '#c2bd974d'
    ctx.fillRect(x + 12, 65 + (i % 3) * 4, 63, 26)
  }
  for (const [y, bg, words] of [
    [128, '#244782', 'БЫТОВАЯ ТЕХНИКА     ГОРИЗОНТ'],
    [192, '#d4af55', 'К У Л И Н А Р И Я'],
  ] as const) {
    ctx.fillStyle = bg
    ctx.fillRect(0, y, 1024, 64)
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillStyle = y === 128 ? '#f6f4de' : '#51392b'
    ctx.font = 'bold 42px Arial'
    ctx.fillText(words, 512, y + 34, 950)
  }
  const texture = new THREE.CanvasTexture(canvas)
  texture.wrapS = THREE.RepeatWrapping
  texture.colorSpace = THREE.SRGBColorSpace
  texture.anisotropy = 8
  return texture
}

export function addRouteFacade(
  b: Building,
  datum: number,
  solid: Batch,
  glass: Batch,
) {
  const style = routeStyle(b.id)
  // The shop occupies a separately mapped one-storey extension of No. 19k1.
  if (!style || b.id === 575446720) return
  const ring = b.rings[0]
  const winding = Math.sign(
    ring.reduce((s, [x, z], i) => {
      const next = ring[(i + 1) % ring.length]
      return s + x * next[1] - z * next[0]
    }, 0),
  )
  const faces = ring.map(([x, z], i) => {
    const [bx, bz] = ring[(i + 1) % ring.length],
      len = Math.hypot(bx - x, bz - z)
    const tx = (bx - x) / (len || 1),
      tz = (bz - z) / (len || 1)
    const nx = tz * winding,
      nz = -tx * winding
    const front =
      style === 'greenBlock' ? nz > 0.65 : style === 'tower' ? true : nx > 0.7
    return { x, z, len, tx, tz, nx, nz, front }
  })
  const best = faces.filter((f) => f.front).sort((a, b) => b.len - a.len)[0]
  for (const f of faces) {
    if (!f.front || f.len < 1.1) continue
    const at = (s: number, h: number, d: number) => [
      f.x + f.tx * s + f.nx * d,
      datum + h,
      f.z + f.tz * s + f.nz * d,
    ]
    function quad(
      a: number[],
      c: number[],
      d: number[],
      e: number[],
      color: string,
    ) {
      const tint = new THREE.Color(color)
      solid.triangle(a, c, d, tint)
      solid.triangle(a, d, e, tint)
    }
    function panel(
      l: number,
      r: number,
      lo: number,
      hi: number,
      depth: number,
      color: string,
    ) {
      quad(
        at(l, lo, depth),
        at(l, hi, depth),
        at(r, hi, depth),
        at(r, lo, depth),
        color,
      )
    }
    function glazed(
      l: number,
      r: number,
      lo: number,
      hi: number,
      depth: number,
      row: number,
      repeat: number,
    ) {
      // Walking along a positively wound outline runs left to right from inside.
      const u = winding > 0 ? repeat : 0,
        v = winding > 0 ? 0 : repeat
      const bottom = row === 0 ? 0.501 : row === 1 ? 0.252 : 0.001,
        top = row === 0 ? 0.999 : row === 1 ? 0.498 : 0.248
      const tint = new THREE.Color('#ffffff')
      const a = at(l, lo, depth),
        c = at(l, hi, depth),
        d = at(r, hi, depth),
        e = at(r, lo, depth)
      glass.triangle(a, c, d, tint, [u, bottom, u, top, v, top])
      glass.triangle(a, d, e, tint, [u, bottom, v, top, v, bottom])
    }
    if (style === 'tower') {
      panel(0, f.len, b.top - 0.6, b.top + 0.12, 0.12, '#943e36')
      if (f.len < 4.5) continue
      const bays = Math.max(1, Math.round(f.len / 8)),
        levels = Math.round(b.top / 3)
      for (let i = 0; i < bays; i++) {
        const mid = ((i + 0.5) * f.len) / bays,
          half = Math.min(2.35, (f.len / bays) * 0.34)
        for (let level = 1; level < levels; level++) {
          const y = (level * b.top) / levels
          panel(mid - half, mid + half, y, y + 0.93, 0.31, '#ece7dc')
          glazed(mid - half, mid + half, y + 0.93, y + 2.68, 0.24, 0, 0.75)
        }
      }
    } else {
      const tall = style === 'blueShop' ? 2.91 : style === 'deli' ? 3.6 : 2.8
      glazed(0, f.len, 0.55, tall - 0.38, 0.12, 0, Math.max(0.5, f.len / 8))
      const fascia =
        style === 'blueShop'
          ? '#254982'
          : style === 'deli'
            ? '#d7ad52'
            : '#e2e1ce'
      panel(0, f.len, tall - 0.38, tall + 0.17, 0.25, fascia)
      quad(
        at(0, tall + 0.17, 0.03),
        at(0, tall + 0.17, 0.6),
        at(f.len, tall + 0.17, 0.6),
        at(f.len, tall + 0.17, 0.03),
        fascia,
      )
      if (f === best && style !== 'greenBlock') {
        const w = Math.min(f.len - 0.25, style === 'deli' ? 12 : 23),
          l = (f.len - w) / 2
        glazed(
          l,
          l + w,
          tall - 0.35,
          tall + 0.14,
          0.27,
          style === 'blueShop' ? 1 : 2,
          1,
        )
      }
      if (style === 'greenBlock') {
        panel(0, f.len, 0, 0.45, 0.12, '#c86747')
        for (let t = 2.1; t < f.len - 0.8; t += 7.4) {
          panel(t, t + 0.48, tall, b.top - 0.25, 0.13, '#d36343')
          for (let floor = 1; floor < 5; floor++)
            panel(
              t + 0.48,
              Math.min(f.len, t + 2.2),
              floor * 3 + 0.03,
              floor * 3 + 0.79,
              0.16,
              '#60a35a',
            )
        }
      }
    }
  }
}
