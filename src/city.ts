import * as THREE from 'three'
import RAPIER from '@dimforge/rapier3d-compat'

export const avenues = [-96, -48, 0, 48, 96]
export const streets = [-132, -80, -28, 30, 88, 140]
export const spawn = { x: 3.35, y: 0.515, z: 12 }
export const halfRoad = 7.5
const avenueNames = [
  'Океанская набережная',
  'Авеню Марина',
  'Пальмовый бульвар',
  'Авеню Солнца',
  'Восточный проспект',
]
const streetNames = [
  'Северная улица',
  'Улица Мираж',
  'Коралловая улица',
  'Улица заката',
  'Улица Магнолий',
  'Южная улица',
]

export function streetName(x: number, z: number) {
  let nearest = Infinity,
    name = ''
  for (const [i, a] of avenues.entries()) {
    if (Math.abs(x - a) < nearest) {
      nearest = Math.abs(x - a)
      name = avenueNames[i]
    }
  }
  for (const [i, s] of streets.entries()) {
    if (Math.abs(z - s) < nearest) {
      nearest = Math.abs(z - s)
      name = streetNames[i]
    }
  }
  return name
}

function randomGenerator(seed: number) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 4294967296
  }
}
const cube = new THREE.BoxGeometry()
const cylinder = new THREE.CylinderGeometry(1, 1, 1, 10)
const UP = new THREE.Vector3(0, 1, 0)

// Static architecture shares draw calls, including windows, awnings and street furniture.
class Batch {
  private elements = new Map<
    THREE.BufferGeometry,
    { matrix: THREE.Matrix4; color: string }[]
  >()
  private dummy = new THREE.Object3D()

  add(
    geo: THREE.BufferGeometry,
    color: string,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    ry = 0,
    rx = 0,
    rz = 0,
  ) {
    this.dummy.position.set(x, y, z)
    this.dummy.scale.set(w, h, d)
    this.dummy.rotation.set(rx, ry, rz, 'YXZ')
    this.dummy.updateMatrix()
    this.save(geo, color, this.dummy.matrix)
  }
  private save(
    geo: THREE.BufferGeometry,
    color: string,
    matrix: THREE.Matrix4,
  ) {
    const elements = this.elements.get(geo) ?? []
    elements.push({ matrix: matrix.clone(), color })
    this.elements.set(geo, elements)
  }
  beam(a: THREE.Vector3, b: THREE.Vector3, r: number, color: string) {
    const dir = b.clone().sub(a)
    this.dummy.position.copy(a).lerp(b, 0.5)
    this.dummy.scale.set(r, dir.length(), r)
    this.dummy.quaternion.setFromUnitVectors(UP, dir.normalize())
    this.dummy.updateMatrix()
    this.save(cylinder, color, this.dummy.matrix)
  }
  finish(scene: THREE.Scene) {
    const material = new THREE.MeshStandardMaterial({
      roughness: 0.91,
      side: THREE.DoubleSide,
    })
    for (const [geo, elements] of this.elements) {
      const mesh = new THREE.InstancedMesh(geo, material, elements.length)
      elements.forEach((e, i) => {
        mesh.setMatrixAt(i, e.matrix)
        mesh.setColorAt(i, new THREE.Color(e.color))
      })
      mesh.castShadow = mesh.receiveShadow = true
      scene.add(mesh)
    }
  }
}

function leafGeometry() {
  const verts: number[] = []
  const stem = (t: number) =>
    new THREE.Vector3(
      4.4 * t,
      1.5 * Math.sin(t * Math.PI * 0.93) - 1.32 * t * t,
      0.16 * Math.sin(t * Math.PI),
    )
  const triangle = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3) =>
    verts.push(...a.toArray(), ...b.toArray(), ...c.toArray())
  for (let j = 0; j < 16; j++) {
    const t = j / 16,
      next = (j + 1) / 16
    const a = stem(t),
      b = stem(next),
      width =
        0.55 *
        Math.pow(Math.sin(Math.PI * (0.07 + t * 0.9)), 0.68) *
        (1 - 0.42 * t)
    for (const sign of [-1, 1]) {
      const edge = a
        .clone()
        .add(new THREE.Vector3(0.3 + 0.28 * t, -0.18 - 0.37 * t, sign * width))
      const mid = a.clone().lerp(edge, 0.62)
      mid.y += 0.045
      const ribA = a.clone().add(new THREE.Vector3(0, 0, 0.13 * (1 - t) * sign))
      const ribB = b
        .clone()
        .add(new THREE.Vector3(0, 0, 0.13 * (1 - next) * sign))
      triangle(a, b, ribB)
      triangle(a, ribB, ribA)
      triangle(ribA, ribB, mid)
      triangle(mid, ribB, edge)
      triangle(a, b, a.clone().add(new THREE.Vector3(0, 0, 0.035 * sign)))
    }
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3))
  g.computeVertexNormals()
  return g
}

export function createCity(scene: THREE.Scene, world: RAPIER.World) {
  const rng = randomGenerator(4141),
    batch = new Batch(),
    frond = leafGeometry()
  function box(
    color: string,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    ry = 0,
  ) {
    batch.add(cube, color, x, y, z, w, h, d, ry)
  }
  function solid(
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    ry = 0,
    rx = 0,
  ) {
    const q = new THREE.Quaternion().setFromEuler(
      new THREE.Euler(rx, ry, 0, 'YXZ'),
    )
    world.createCollider(
      RAPIER.ColliderDesc.cuboid(w / 2, h / 2, d / 2)
        .setTranslation(x, y, z)
        .setRotation(q)
        .setFriction(0.85),
    )
  }
  function barrier(
    color: string,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
  ) {
    box(color, x, y, z, w, h, d)
    solid(x, y, z, w, h, d)
  }

  // A locally generated, repeating fine-grain surface keeps the asphalt legible at driving height.
  const asphalt = document.createElement('canvas')
  asphalt.width = asphalt.height = 256
  const ac = asphalt.getContext('2d')!,
    pixels = ac.createImageData(256, 256)
  for (let i = 0; i < pixels.data.length; i += 4) {
    const grain = Math.round((rng() - 0.5) * 14)
    pixels.data.set([89 + grain, 89 + grain, 93 + grain, 255], i)
  }
  ac.putImageData(pixels, 0, 0)
  const texture = new THREE.CanvasTexture(asphalt)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping
  texture.repeat.set(48, 60)
  texture.anisotropy = 4
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(234, 324),
    new THREE.MeshStandardMaterial({ map: texture, roughness: 0.98 }),
  )
  ground.rotation.x = -Math.PI / 2
  ground.position.z = 4
  ground.receiveShadow = true
  scene.add(ground)
  solid(0, -0.6, 4, 234, 1.2, 324)
  const stripe = '#e1bc76',
    white = '#e6deca'
  function mark(x: number, z: number, w: number, d: number, color = white) {
    box(color, x, 0.012, z, w, 0.016, d)
  }
  for (const x of avenues) {
    for (let iz = 0; iz < streets.length - 1; iz++) {
      const a = streets[iz] + halfRoad + 2,
        b = streets[iz + 1] - halfRoad - 2
      for (const off of [-0.13, 0.13])
        mark(x + off, (a + b) / 2, 0.1, b - a, stripe)
      for (const off of [-5.6, 5.6])
        for (let z = a + 2; z < b - 1; z += 6) mark(x + off, z, 0.1, 2)
    }
  }
  for (const z of streets)
    for (let ix = 0; ix < avenues.length - 1; ix++) {
      const a = avenues[ix] + halfRoad + 2,
        b = avenues[ix + 1] - halfRoad - 2
      for (let x = a + 2; x < b; x += 6) mark(x, z, 2.7, 0.12, stripe)
    }
  for (const x of avenues)
    for (const z of streets) {
      for (const side of [-1, 1]) {
        for (let i = -5; i <= 5; i++) {
          mark(x + i * 1.13, z + side * (halfRoad + 0.7), 0.48, 1.7)
          mark(x + side * (halfRoad + 0.7), z + i * 1.13, 1.7, 0.48)
        }
        mark(x + side * 3.7, z + side * (halfRoad + 2.35), 6.7, 0.22)
      }
    }

  const signCache = new Map<string, THREE.MeshBasicMaterial>()
  function sign(
    label: string,
    fg: string,
    bg: string,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    yaw: number,
    vertical = false,
  ) {
    const key = [label, fg, bg, vertical].join('/')
    let material = signCache.get(key)
    if (!material) {
      const c = document.createElement('canvas')
      c.width = vertical ? 128 : 640
      c.height = vertical ? 640 : 128
      const ctx = c.getContext('2d')!
      ctx.fillStyle = bg
      ctx.fillRect(0, 0, c.width, c.height)
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillStyle = fg
      if (vertical) {
        ctx.font = 'bold 94px sans-serif'
        Array.from(label).forEach((s, i) =>
          ctx.fillText(s, 64, ((i + 0.5) * 640) / label.length),
        )
      } else {
        ctx.font = 'bold 82px sans-serif'
        ctx.fillText(label, c.width / 2, c.height / 2 + 3, c.width - 46)
      }
      const tex = new THREE.CanvasTexture(c)
      tex.colorSpace = THREE.SRGBColorSpace
      tex.anisotropy = 4
      material = new THREE.MeshBasicMaterial({ map: tex })
      signCache.set(key, material)
    }
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), material)
    mesh.position.set(x, y, z)
    mesh.rotation.y = yaw
    scene.add(mesh)
  }

  function palm(x: number, z: number, height: number) {
    const dir = rng() * Math.PI * 2,
      bend = 0.42 + rng() * 0.6
    const offset = (t: number) =>
      new THREE.Vector3(
        x + Math.cos(dir) * bend * t * t,
        0.2 + height * t,
        z + Math.sin(dir) * bend * t * t,
      )
    for (let i = 0; i < 5; i++)
      batch.beam(
        offset(i / 5),
        offset((i + 1) / 5),
        0.18 + 0.125 * (1 - i / 5),
        i % 2 ? '#8e7358' : '#9c8166',
      )
    const top = offset(1)
    const phase = rng() * Math.PI * 2,
      size = 0.82 + rng() * 0.38
    const greens = ['#396751', '#527e55', '#426e56', '#72915b', '#4a7955']
    for (let i = 0; i < 15; i++) {
      const lift = i < 9 ? -0.03 + rng() * 0.22 : 0.51 + rng() * 0.49
      const length = size * (i < 9 ? 1.08 : 0.78)
      batch.add(
        frond,
        greens[i % greens.length],
        top.x,
        top.y - 0.13,
        top.z,
        length,
        length,
        length,
        phase + i * 2.399,
        0,
        lift,
      )
    }
    solid(x, height * 0.47, z, 0.42, height * 0.94, 0.42)
  }

  function lamp(x: number, z: number, side: number) {
    const a = new THREE.Vector3(x, 0.18, z),
      b = new THREE.Vector3(x, 6.35, z)
    const c = new THREE.Vector3(x + side * 0.52, 6.94, z),
      d = new THREE.Vector3(x + side * 2.25, 7.05, z)
    batch.beam(a, b, 0.075, '#6f7770')
    batch.beam(b, c, 0.077, '#777e74')
    batch.beam(c, d, 0.07, '#777e74')
    box('#5b645f', d.x, 7.03, z, 1.01, 0.19, 0.43)
    box('#fff0c4', d.x, 6.93, z, 0.78, 0.027, 0.31)
    solid(x, 3.05, z, 0.17, 6.1, 0.17)
  }

  function trafficSignal(
    x: number,
    z: number,
    side: number,
    direction: number,
  ) {
    const poleX = x + side * (halfRoad + 1.1),
      poleZ = z + direction * (halfRoad + 1.1)
    const signalX = x + side * 3.55
    batch.beam(
      new THREE.Vector3(poleX, 0.1, poleZ),
      new THREE.Vector3(poleX, 6.15, poleZ),
      0.09,
      '#656d64',
    )
    batch.beam(
      new THREE.Vector3(poleX, 5.95, poleZ),
      new THREE.Vector3(signalX, 5.88, poleZ),
      0.075,
      '#747b70',
    )
    box('#a27c44', signalX, 5.4, poleZ, 0.45, 1.17, 0.32)
    box('#343d37', signalX, 5.4, poleZ - direction * 0.167, 0.38, 1.06, 0.045)
    for (let i = 0; i < 3; i++) {
      const color = ['#693b32', '#6b5931', '#a3d992'][i]
      batch.add(
        cylinder,
        color,
        signalX,
        5.7 - i * 0.3,
        poleZ - direction * 0.211,
        0.121,
        0.063,
        0.121,
        0,
        Math.PI / 2,
      )
      box(
        '#394239',
        signalX,
        5.83 - i * 0.3,
        poleZ - direction * 0.24,
        0.265,
        0.04,
        0.14,
      )
    }
    solid(poleX, 2.75, poleZ, 0.2, 5.5, 0.2)
  }
  for (const z of [-80, -28, 30, 88]) {
    for (const x of [0, 48]) {
      trafficSignal(x, z, 1, -1)
      trafficSignal(x, z, -1, 1)
    }
  }

  const styles = [
    { wall: '#e5a891', trim: '#f5ddd0', accent: '#398b86', glass: '#527378' },
    { wall: '#8ebdb4', trim: '#f1d9b6', accent: '#cf7359', glass: '#476d72' },
    { wall: '#e6c68e', trim: '#f9e4bb', accent: '#548f89', glass: '#556c72' },
    { wall: '#edccad', trim: '#fff0d1', accent: '#b56b56', glass: '#58797d' },
    { wall: '#d9aa9e', trim: '#f6d5c2', accent: '#588b89', glass: '#58707a' },
    { wall: '#c6cdaf', trim: '#f3ddba', accent: '#b97555', glass: '#54726f' },
  ]
  const names = [
    'MARINA',
    'CASA SOL',
    'PLAYA',
    'RIVIERA',
    'CAFÉ LUNA',
    'OCEAN CLUB',
    'PALM HOTEL',
    'FLAMINGO',
    'TROPIC',
    'BAHÍA',
  ]
  const panels: { x: number; z: number; w: number; d: number }[] = []
  function building(
    x: number,
    z: number,
    w: number,
    d: number,
    floors: number,
    yaw: number,
    styleIndex: number,
    id: number,
  ) {
    const s = styles[styleIndex],
      h = 3.55 + floors * 2.9,
      base = 0.21
    const co = Math.cos(yaw),
      si = Math.sin(yaw)
    const at = (lx: number, lz: number) => ({
      x: x + lx * co + lz * si,
      z: z - lx * si + lz * co,
    })
    function part(
      col: string,
      lx: number,
      y: number,
      lz: number,
      ww: number,
      hh: number,
      dd: number,
    ) {
      const p = at(lx, lz)
      box(col, p.x, y + base, p.z, ww, hh, dd, yaw)
    }
    part(s.wall, 0, h / 2, 0, w, h, d)
    solid(x, base + h / 2, z, w, h, d, yaw)
    panels.push({ x, z, w: d, d: w })
    part(s.trim, 0, h - 0.12, 0, w + 0.22, 0.21, d + 0.22)
    part(s.trim, 0, h + 0.13, 0, w + 0.35, 0.2, d + 0.35)
    part(s.wall, 0, h + 0.29, 0, w, 0.13, d)
    part('#9b9d92', w * 0.15, h + 0.57, -d * 0.18, 2.1, 0.65, 1.3)
    const front = d / 2,
      n = Math.max(3, Math.round(w / 3.3)),
      bay = (w - 1.6) / n
    for (let k = 0; k < n; k++) {
      const xx = (k - (n - 1) / 2) * bay
      part(s.glass, xx, 1.6, front + 0.035, bay - 0.2, 2.45, 0.09)
      part('#b8b7a3', xx, 1.6, front + 0.1, 0.065, 2.43, 0.07)
      part(s.trim, xx, 2.13, front + 0.1, bay - 0.21, 0.062, 0.07)
    }
    part(s.accent, 0, 2.99, front + 0.38, w + 0.18, 0.22, 0.88)
    const variant = id % 3
    if (floors <= 2 && variant !== 0) {
      const ww = w * 0.83,
        stripes = Math.ceil(ww / 0.78)
      for (let i = 0; i < stripes; i++) {
        const p = at(-ww / 2 + ((i + 0.5) * ww) / stripes, front + 0.77)
        const cloth = i % 2 === 0 ? s.accent : s.trim
        batch.add(
          cube,
          cloth,
          p.x,
          2.96,
          p.z,
          ww / stripes + 0.006,
          0.095,
          1.48,
          yaw,
          0.25,
        )
        const edge = at(-ww / 2 + ((i + 0.5) * ww) / stripes, front + 1.47)
        box(cloth, edge.x, 2.68, edge.z, ww / stripes + 0.006, 0.21, 0.05, yaw)
      }
    }
    for (let f = 0; f < floors; f++) {
      const yy = 4.65 + f * 2.9
      for (let k = 0; k < n; k++) {
        const xx = (k - (n - 1) / 2) * bay
        part(s.trim, xx, yy, front + 0.045, bay * 0.78 + 0.18, 1.75, 0.115)
        part(s.glass, xx, yy, front + 0.113, bay * 0.78, 1.53, 0.045)
        part(s.trim, xx, yy, front + 0.15, 0.08, 1.54, 0.035)
        if (variant === 1) {
          part(s.trim, xx, yy - 0.83, front + 0.42, bay * 0.91, 0.16, 0.86)
          part(s.accent, xx, yy - 0.53, front + 0.81, bay * 0.91, 0.36, 0.095)
        } else if (variant === 2)
          part(s.accent, xx, yy + 0.89, front + 0.22, bay * 0.91, 0.13, 0.5)
      }
      // Side windows read from the junction on the approach to each block.
      for (const side of [-1, 1])
        for (let k = 0; k < 3; k++) {
          part(
            s.glass,
            side * (w / 2 + 0.03),
            yy,
            (k - 1) * d * 0.255,
            0.07,
            1.38,
            d * 0.145,
          )
        }
    }
    if (variant === 0)
      for (let k = 0; k < 3; k++)
        part(
          s.trim,
          -w * 0.36 + k * 0.22,
          h * 0.56,
          front + 0.07,
          0.12,
          h * 0.88,
          0.2,
        )
    if (variant === 0) {
      // A stepped crown gives the corner hotels a distinct art-deco silhouette.
      part(s.wall, -w * 0.24, h + 0.49, front - 0.66, w * 0.42, 0.85, 1.35)
      part(s.trim, -w * 0.24, h + 0.93, front - 0.66, w * 0.44, 0.13, 1.45)
      part(s.wall, -w * 0.24, h + 1.13, front - 0.66, w * 0.24, 0.36, 1.25)
    }
    if (id % 3 !== 1) {
      const pos = at(0, front + 0.109)
      sign(
        names[id % names.length],
        '#fff0d6',
        s.accent,
        pos.x,
        base + 3.36,
        pos.z,
        w * 0.53,
        0.58,
        yaw,
      )
    }
  }

  let id = 0
  for (let ix = 0; ix < avenues.length - 1; ix++)
    for (let iz = 0; iz < streets.length - 1; iz++) {
      const left = avenues[ix] + halfRoad,
        right = avenues[ix + 1] - halfRoad
      const north = streets[iz] + halfRoad,
        south = streets[iz + 1] - halfRoad
      const w = right - left,
        d = south - north,
        cx = (left + right) / 2,
        cz = (north + south) / 2
      barrier('#cec0a9', cx, 0.09, cz, w, 0.18, d)
      box('#b5a58f', cx, 0.19, cz, w - 4, 0.02, d - 4)
      for (const side of [-1, 1]) {
        const edge = side < 0 ? left : right,
          yaw = (side * Math.PI) / 2
        for (let row = 0; row < 2; row++) {
          const bz = north + d * (row === 0 ? 0.265 : 0.735)
          const bw = d * (0.325 + rng() * 0.105),
            bd = 8.3 + rng() * 3.0
          const bx = edge - side * (3.3 + bd / 2 + rng() * 1.5)
          const floors = 1 + Math.floor(rng() * 3)
          building(
            bx,
            bz,
            bw,
            bd,
            floors,
            yaw,
            Math.floor(rng() * styles.length),
            ++id,
          )
        }
        for (const ratio of [0.15, 0.7])
          palm(edge - side * 1.4, north + d * ratio, 7.1 + rng() * 3.1)
        lamp(edge - side * 0.75, north + d * 0.47, side)
        for (let zz = north + 3; zz < south - 1; zz += 3.4)
          box('#ab9f8d', edge - side * 1.55, 0.183, zz, 3.08, 0.009, 0.032)
      }
    }

  // Landmark at the first junction. Lettering is readable in the direction of approach.
  const sx = 10.25,
    sz = -17.5
  box('#ddd1a8', sx, 0.96, sz, 0.32, 1.7, 0.36)
  box('#e3bd8d', sx, 5.73, sz, 1.83, 7.86, 0.5)
  box('#3a8b82', sx, 5.71, sz + 0.04, 1.63, 7.59, 0.54)
  sign('MOTEL', '#ffdcaa', '#35847d', sx, 5.71, sz + 0.318, 1.5, 7.27, 0, true)
  box('#dc6b45', sx, 9.69, sz, 2.38, 0.25, 0.52)
  solid(sx, 4.9, sz, 1.8, 9.8, 0.5)

  // A raised service lane bridges the east avenue between two intersections.
  const hillX = 48,
    middle = 1,
    rampLength = 10,
    plateau = 7,
    rise = 1.7
  for (const side of [-1, 1]) {
    const z = middle + side * (plateau / 2 + rampLength / 2),
      angle = side * Math.atan(rise / rampLength)
    const length = Math.hypot(rampLength, rise),
      height = 0.18
    const y = rise / 2 - height / 2 + 0.035
    batch.add(cube, '#777677', hillX, y, z, 12.8, height, length, 0, angle)
    solid(hillX, y, z, 12.8, height, length, 0, angle)
    for (const off of [-0.13, 0.13])
      batch.add(
        cube,
        stripe,
        hillX + off,
        y + 0.102,
        z,
        0.1,
        0.018,
        length,
        0,
        angle,
      )
  }
  barrier('#777677', hillX, rise - 0.05, middle, 12.8, 0.17, plateau + 0.05)
  for (const off of [-0.13, 0.13])
    box(stripe, hillX + off, rise + 0.044, middle, 0.1, 0.015, plateau)
  for (const side of [-1, 1])
    barrier(
      '#b9b6a8',
      hillX + side * 6.35,
      rise + 0.21,
      middle,
      0.23,
      0.59,
      plateau,
    )

  // The seawall and perimeter streets enclose the complete drivable district.
  barrier('#d3c7b2', -115, 0.64, 4, 0.7, 1.28, 320)
  barrier('#d3c7b2', 115, 0.64, 4, 0.7, 1.28, 320)
  for (const z of [-155, 163]) barrier('#d3c7b2', 0, 0.64, z, 230, 1.28, 0.7)
  for (let z = -143; z < 160; z += 14) palm(-107, z, 7 + rng() * 2.4)
  batch.finish(scene)
  return { panels }
}
