import { avenues, streets, halfRoad } from './city'
interface Footprint {
  x: number
  z: number
  w: number
  d: number
}
export function makeMap(canvas: HTMLCanvasElement, buildings: Footprint[]) {
  const ctx = canvas.getContext('2d')!
  canvas.width = 380
  canvas.height = 236
  const size = 1.85
  // The static district is baked once. Only the viewport and car marker move.
  const town = document.createElement('canvas')
  const origin = 190
  town.width = town.height = origin * 4
  const g = town.getContext('2d')!
  g.scale(2, 2)
  g.translate(origin, origin)
  g.fillStyle = '#667e71'
  g.fillRect(-origin, -origin, origin * 2, origin * 2)
  g.fillStyle = '#648d94'
  g.fillRect(-origin, -origin, origin - 115, origin * 2)
  g.fillStyle = '#4c605b'
  g.fillRect(-114, -155, 229, 318)
  g.fillStyle = '#738378'
  for (const b of buildings) g.fillRect(b.x - b.w / 2, b.z - b.d / 2, b.w, b.d)
  g.fillStyle = '#c1c1a8'
  for (const x of avenues)
    g.fillRect(x - halfRoad * 0.7, -152, halfRoad * 1.4, 312)
  for (const z of streets)
    g.fillRect(-113, z - halfRoad * 0.7, 225, halfRoad * 1.4)
  g.fillStyle = '#e0b983'
  g.fillRect(-1.1, -153, 2.2, 313)
  return (x: number, z: number, heading: number) => {
    const w = canvas.width,
      h = canvas.height
    ctx.fillStyle = '#495e57'
    ctx.fillRect(0, 0, w, h)
    ctx.save()
    ctx.translate(w * 0.5, h * 0.56)
    ctx.scale(size, size)
    ctx.translate(-x, -z)
    ctx.drawImage(town, -origin, -origin, town.width / 2, town.height / 2)
    ctx.restore()
    ctx.save()
    ctx.translate(w * 0.5, h * 0.56)
    ctx.rotate(heading)
    ctx.beginPath()
    ctx.moveTo(0, -12)
    ctx.lineTo(8, 8)
    ctx.lineTo(0, 4)
    ctx.lineTo(-8, 8)
    ctx.closePath()
    ctx.lineWidth = 3
    ctx.lineJoin = 'round'
    ctx.strokeStyle = '#564736'
    ctx.stroke()
    ctx.fillStyle = '#ffd28e'
    ctx.fill()
    ctx.restore()
  }
}
