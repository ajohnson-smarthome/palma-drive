import * as THREE from 'three'
import RAPIER from '@dimforge/rapier3d-compat'
import transit from './data/route-transit.json' with { type: 'json' }
import { groundHeight, projectGround } from './routeTerrain.ts'

const railSegments = transit.tracks.flatMap((t) =>
  t.points.slice(1).map((b, i) => [t.points[i], b]),
)

export function clearForVergeTree(x: number, z: number) {
  if (x < -525 || x > 545 || z < 535 || z > 1800) return true
  if (
    transit.stops.some(
      (s) => Math.hypot(x - s.x, z - s.z) < (s.shelter ? 4 : 2.8),
    )
  )
    return false
  return !railSegments.some(([[ax, az], [bx, bz]]) => {
    const dx = bx - ax,
      dz = bz - az
    const t = Math.max(
      0,
      Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)),
    )
    return Math.hypot(x - ax - t * dx, z - az - t * dz) < 2.85
  })
}

function addTracks(group: THREE.Group, gravel: THREE.Texture) {
  const bed: number[] = [],
    rail: number[] = [],
    head: number[] = []
  function ribbon(
    points: number[][],
    offset: number,
    width: number,
    y: number,
    buffer: number[],
  ) {
    const rows = points.map(([x, z], i) => {
      const prev = points[Math.max(0, i - 1)],
        next = points[Math.min(points.length - 1, i + 1)]
      const len = Math.hypot(next[0] - prev[0], next[1] - prev[1]) || 1
      const nx = -(next[1] - prev[1]) / len,
        nz = (next[0] - prev[0]) / len
      return [offset - width / 2, offset + width / 2].map((s) => [
        x + nx * s,
        y,
        z + nz * s,
      ])
    })
    const append = (a: number[], b: number[], c: number[]) =>
      buffer.push(...a, ...b, ...c)
    for (let i = 1; i < rows.length; i++) {
      const [a, b] = rows[i - 1],
        [d, c] = rows[i]
      projectGround(a, c, d, append)
      projectGround(a, b, c, append)
    }
  }
  for (const t of transit.tracks) {
    for (const points of t.ballast) ribbon(points, 0, 2.65, 0.012, bed)
    for (const sign of [-1, 1]) {
      const off = sign * (Number(t.gauge) / 2000 + 0.035)
      ribbon(t.points, off, 0.16, 0.029, rail)
      ribbon(t.points, off, 0.07, 0.042, head)
    }
  }
  for (const [positions, color, map, metalness] of [
    [bed, '#998d7b', gravel, 0],
    [rail, '#695b50', null, 0.33],
    [head, '#b7bab8', null, 0.75],
  ] as const) {
    if (!positions.length) continue
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute(
      'position',
      new THREE.Float32BufferAttribute(positions, 3),
    )
    if (map) {
      const uv: number[] = []
      for (let i = 0; i < positions.length; i += 3)
        uv.push(positions[i] / 2.6, positions[i + 2] / 2.6)
      geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
    }
    geometry.computeVertexNormals()
    const mesh = new THREE.Mesh(
      geometry,
      new THREE.MeshStandardMaterial({
        color,
        map,
        metalness,
        roughness: map ? 0.9 : 0.32,
        side: THREE.DoubleSide,
      }),
    )
    mesh.receiveShadow = true
    group.add(mesh)
  }
}

function signTexture(name: string, tram: boolean) {
  const canvas = document.createElement('canvas')
  canvas.width = 512
  canvas.height = 256
  const c = canvas.getContext('2d')!
  c.fillStyle = '#174e83'
  c.fillRect(0, 0, 512, 256)
  c.fillStyle = '#f2f2e7'
  c.fillRect(171, 12, 170, 122)
  c.fillStyle = '#25323a'
  c.fillRect(205, 41, 101, 65)
  c.fillRect(211, 100, 12, 13)
  c.fillRect(287, 100, 12, 13)
  c.fillStyle = '#ecf0e4'
  c.fillRect(212, 49, 87, 30)
  c.fillRect(213, 91, 13, 6)
  c.fillRect(285, 91, 13, 6)
  if (tram) {
    c.strokeStyle = '#25323a'
    c.lineWidth = 4
    c.beginPath()
    c.moveTo(245, 40)
    c.lineTo(230, 29)
    c.lineTo(253, 17)
    c.lineTo(276, 29)
    c.lineTo(258, 40)
    c.stroke()
  }
  c.textAlign = 'center'
  c.textBaseline = 'middle'
  c.font = 'bold 48px Arial'
  c.fillText(name, 256, 191, 482)
  const map = new THREE.CanvasTexture(canvas)
  map.colorSpace = THREE.SRGBColorSpace
  map.anisotropy = 8
  return map
}

export function addRouteTransit(
  scene: THREE.Scene,
  world: RAPIER.World,
  gravel: THREE.Texture,
) {
  const group = new THREE.Group(),
    cube = new THREE.BoxGeometry()
  const signs = new Map<string, THREE.MeshStandardMaterial>()
  const frames: { m: THREE.Matrix4; c: THREE.Color }[] = [],
    windows: THREE.Matrix4[] = []
  const transform = new THREE.Object3D()
  for (const st of transit.stops) {
    if ('mapOnly' in st && st.mapOnly) continue
    const y = groundHeight(st.x, st.z),
      s = Math.sin(st.yaw),
      c = Math.cos(st.yaw)
    const position = (along: number, up: number, out: number) =>
      new THREE.Vector3(
        st.x + c * along + s * out,
        y + up,
        st.z - s * along + c * out,
      )
    const box = (
      along: number,
      up: number,
      out: number,
      w: number,
      h: number,
      d: number,
      color: string,
      glass = false,
    ) => {
      transform.position.copy(position(along, up, out))
      transform.rotation.set(0, st.yaw, 0)
      transform.scale.set(w, h, d)
      transform.updateMatrix()
      if (glass) windows.push(transform.matrix.clone())
      else
        frames.push({ m: transform.matrix.clone(), c: new THREE.Color(color) })
    }
    const frame = '#515d60'
    if (st.shelter) {
      for (const x of [-1.91, 0, 1.91])
        box(x, 1.22, -0.69, 0.085, 2.44, 0.085, frame)
      for (const x of [-0.95, 0.95])
        box(x, 1.29, -0.69, 1.81, 1.83, 0.037, '', true)
      box(-1.91, 1.29, -0.14, 0.045, 1.82, 1.02, '', true)
      box(0, 2.53, 0, 4.17, 0.13, 1.62, '#65777c')
      box(0, 2.43, 0.76, 4.14, 0.12, 0.065, '#91a2a7')
      const back = position(0, 1.24, -0.69)
      world.createCollider(
        RAPIER.ColliderDesc.cuboid(1.95, 1.24, 0.052)
          .setTranslation(back.x, back.y, back.z)
          .setRotation({
            x: 0,
            y: Math.sin(st.yaw / 2),
            z: 0,
            w: Math.cos(st.yaw / 2),
          }),
      )
    }
    if (st.bench) {
      for (const x of [-0.75, 0.75])
        box(x, 0.22, -0.31, 0.082, 0.44, 0.35, frame)
      for (const z of [-0.48, -0.33, -0.18])
        box(0, 0.47, z, 1.9, 0.073, 0.12, '#9e7452')
    }
    const along = st.shelter ? 1.86 : 0
    box(along, 1.55, 0.02, 0.082, 3.1, 0.082, frame)
    const key = st.name + st.tram
    let sign = signs.get(key)
    if (!sign) {
      sign = new THREE.MeshStandardMaterial({
        map: signTexture(st.name, st.tram),
        roughness: 0.69,
      })
      signs.set(key, sign)
    }
    for (const reverse of [0, Math.PI]) {
      const face = new THREE.Mesh(new THREE.PlaneGeometry(1.18, 0.59), sign)
      // Face the traffic on the approach, with a second readable face on the reverse.
      const yaw = st.yaw + Math.PI / 2 + reverse
      face.position.copy(position(along, 2.91, 0.02))
      face.position.x += Math.sin(yaw) * 0.048
      face.position.z += Math.cos(yaw) * 0.048
      face.rotation.y = yaw
      group.add(face)
    }
  }
  const metal = new THREE.InstancedMesh(
    cube,
    new THREE.MeshStandardMaterial({ roughness: 0.76 }),
    frames.length,
  )
  frames.forEach((f, i) => {
    metal.setMatrixAt(i, f.m)
    metal.setColorAt(i, f.c)
  })
  metal.castShadow = metal.receiveShadow = true
  group.add(metal)
  const glass = new THREE.InstancedMesh(
    cube,
    new THREE.MeshStandardMaterial({
      color: '#88a6a8',
      transparent: true,
      opacity: 0.32,
      depthWrite: false,
      roughness: 0.2,
    }),
    windows.length,
  )
  windows.forEach((m, i) => glass.setMatrixAt(i, m))
  group.add(glass)
  addTracks(group, gravel)
  scene.add(group)
}
