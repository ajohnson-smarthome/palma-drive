import * as THREE from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { MOUNT_Y, WHEELS, WHEEL_RADIUS, type Vehicle } from './vehicle'

function finish(color: string, metalness = 0, roughness = 0.5) {
  return new THREE.MeshStandardMaterial({ color, metalness, roughness })
}

export function createSedan() {
  const root = new THREE.Group()
  const paint = new THREE.MeshPhysicalMaterial({
    color: '#9f432e',
    metalness: 0.64,
    roughness: 0.26,
    clearcoat: 1,
    clearcoatRoughness: 0.13,
  })
  const dark = finish('#25282a', 0.05, 0.58)
  const seam = finish('#47342f')
  const metal = finish('#b3b4b3', 0.87, 0.25)
  const smoked = new THREE.MeshPhysicalMaterial({
    color: '#3e5154',
    metalness: 0.28,
    roughness: 0.095,
    transparent: true,
    opacity: 0.72,
    depthWrite: false,
    clearcoat: 1,
    clearcoatRoughness: 0.06,
    envMapIntensity: 0.84,
  })
  const black = finish('#181b1c')
  const tire = finish('#242525', 0, 0.9)
  const amber = finish('#c86819', 0.16, 0.23)
  const pearl = finish('#e9e3cb', 0.38, 0.22)
  const reverse = new THREE.MeshStandardMaterial({
    color: '#c5b9a2',
    roughness: 0.21,
    emissive: '#fff3d8',
  })
  const lens = document.createElement('canvas')
  lens.width = 128
  lens.height = 48
  const lensCtx = lens.getContext('2d')!
  lensCtx.fillStyle = '#9f1d16'
  lensCtx.fillRect(0, 0, 128, 48)
  for (let row = 0; row < 8; row++)
    for (let col = 0; col < 32; col++) {
      lensCtx.fillStyle = (row + col) % 3 === 0 ? '#e2543a' : '#c13627'
      lensCtx.fillRect(col * 4, row * 6, 3, 3)
    }
  const lensMap = new THREE.CanvasTexture(lens)
  lensMap.colorSpace = THREE.SRGBColorSpace
  const tail = new THREE.MeshPhysicalMaterial({
    map: lensMap,
    roughness: 0.21,
    metalness: 0.2,
    clearcoat: 1,
    emissive: '#ff2915',
    emissiveMap: lensMap,
    emissiveIntensity: 0.12,
  })

  function mesh(
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    x = 0,
    y = 0,
    z = 0,
    group = root,
  ) {
    const part = new THREE.Mesh(geo, mat)
    part.position.set(x, y, z)
    part.castShadow = true
    part.receiveShadow = true
    group.add(part)
    return part
  }
  function box(
    w: number,
    h: number,
    d: number,
    mat: THREE.Material,
    x: number,
    y: number,
    z: number,
  ) {
    return mesh(new THREE.BoxGeometry(w, h, d), mat, x, y, z)
  }
  // Successive cross sections follow the bonnet, waist and boot, with chamfered corners.
  function shell(stations: number[][], mat: THREE.Material) {
    const pos: number[] = [],
      idx: number[] = []
    let count = 0
    for (const [z, w, lo, hi, r] of stations) {
      // Curved crown, shoulder line and rocker, mirrored around the centre of the car.
      const half = [
        [0, lo],
        [w - r, lo],
        [w - r * 0.25, lo + r * 0.32],
        [w, lo + r],
        [w, (hi + lo) * 0.52],
        [w - r * 0.18, hi - r * 0.6],
        [w - r * 0.48, hi - r * 0.21],
        [w - r, hi],
        [w * 0.73, hi + r * 0.19],
        [w * 0.37, hi + r * 0.32],
      ]
      const ring = [
        ...half.map(([x, y]) => [-x, y]),
        [0, hi + r * 0.36],
        ...half.slice(1).reverse(),
      ]
      ring.forEach(([x, y]) => pos.push(x, y, z))
      count = ring.length
    }
    for (let row = 0; row < stations.length - 1; row++)
      for (let j = 0; j < count; j++) {
        const a = row * count + j,
          b = row * count + ((j + 1) % count)
        idx.push(a, a + count, b, b, a + count, b + count)
      }
    for (const row of [0, stations.length - 1]) {
      const start = pos.length / 3
      pos.push(...pos.slice(row * count * 3, (row + 1) * count * 3))
      for (let j = 1; j < count - 1; j++) {
        if (row === 0) idx.push(start, start + j, start + j + 1)
        else idx.push(start, start + j + 1, start + j)
      }
    }
    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
    geo.setIndex(idx)
    geo.computeVertexNormals()
    return mesh(geo, mat)
  }
  const profile = [
    [-2.31, 0.84, -0.015, 0.3, 0.07],
    [-2.25, 0.9, -0.045, 0.345, 0.085],
    [-2.07, 0.964, -0.07, 0.41, 0.082],
    [-1.04, 0.992, -0.07, 0.535, 0.058],
    [0.44, 0.99, -0.07, 0.535, 0.055],
    [1.24, 0.982, -0.07, 0.51, 0.06],
    [1.98, 0.969, -0.06, 0.467, 0.068],
    [2.19, 0.925, -0.035, 0.432, 0.075],
    [2.28, 0.865, 0.008, 0.394, 0.07],
  ]
  const wheelZ = [WHEELS[0].z, WHEELS[2].z]
  const sections = [
    ...new Set([
      ...profile.map((p) => p[0]),
      ...wheelZ.flatMap((z) =>
        Array.from(
          { length: 15 },
          (_, i) => z - 0.405 * Math.cos((i * Math.PI) / 14),
        ),
      ),
    ]),
  ].sort((a, b) => a - b)
  shell(
    sections.map((z) => {
      const i = Math.max(
          1,
          profile.findIndex((p) => p[0] >= z),
        ),
        left = profile[i - 1],
        right = profile[i]
      const t = (z - left[0]) / (right[0] - left[0])
      const station = left.map((v, j) => v + (right[j] - v) * t)
      for (const axle of wheelZ) {
        const d = Math.abs(z - axle)
        if (d < 0.405)
          station[2] = Math.max(
            station[2],
            -0.16 + Math.sqrt(0.405 ** 2 - d * d),
          )
      }
      return station
    }),
    paint,
  )
  // Low sills between the wheel openings, with short overhangs at each bumper.
  box(1.67, 0.22, 4.45, dark, 0, 0.02, 0)
  for (const s of [-1, 1]) {
    box(0.105, 0.2, 2.05, paint, s * 0.94, 0.045, -0.045)
    box(0.04, 0.045, 2.08, dark, s * 0.995, -0.045, -0.045)
    box(0.025, 0.021, 3.94, metal, s * 0.989, 0.305, 0.025)
    for (const z of [-0.47, 0.63])
      box(0.042, 0.037, 0.19, metal, s * 1.005, 0.425, z)
    box(0.014, 0.33, 0.011, seam, s * 0.988, 0.34, 0.1)
    box(0.14, 0.07, 0.09, dark, s * 1.015, 0.59, -0.82)
    mesh(
      new RoundedBoxGeometry(0.21, 0.12, 0.205, 3, 0.04),
      paint,
      s * 1.085,
      0.64,
      -0.83,
    )
    box(0.15, 0.07, 0.012, metal, s * 1.085, 0.64, -0.727)
  }

  // Front and rear windshields and the side glazing meet the same four roof pillars.
  type V = [number, number, number]
  function panel(a: V, b: V, c: V, d: V, mat: THREE.Material) {
    const g = new THREE.BufferGeometry()
    g.setAttribute(
      'position',
      new THREE.Float32BufferAttribute([...a, ...b, ...c, ...a, ...c, ...d], 3),
    )
    g.computeVertexNormals()
    mat.side = THREE.DoubleSide
    mesh(g, mat)
  }
  const lf: V = [-0.884, 0.53, -1.06],
    rf: V = [0.884, 0.53, -1.06]
  const lt: V = [-0.706, 1.105, -0.48],
    rt: V = [0.706, 1.105, -0.48]
  const lb: V = [-0.88, 0.525, 1.27]
  const lr: V = [-0.701, 1.098, 0.57]
  const upholstery = finish('#363a39', 0, 0.94)
  box(1.6, 0.13, 0.42, upholstery, 0, 0.6, 0.78)
  box(1.58, 0.1, 0.36, dark, 0, 0.65, -0.83)
  for (const x of [-0.43, 0.43]) {
    for (const z of [-0.29, 0.72]) {
      const back = mesh(
        new RoundedBoxGeometry(0.62, 0.45, 0.17, 3, 0.06),
        upholstery,
        x,
        0.69,
        z,
      )
      back.rotation.x = -0.16
      mesh(
        new RoundedBoxGeometry(0.275, 0.17, 0.15, 3, 0.054),
        upholstery,
        x,
        0.931,
        z + 0.045,
      )
    }
  }
  panel(lf, lt, rt, rf, smoked)
  // The rear screen bows out at the centre and sits inside a painted C-pillar on each side.
  function rearScreen(u: number, v: number): V {
    const w = 0.88 - (0.88 - 0.701) * v
    return [
      u * w,
      0.525 + 0.573 * v,
      1.27 - 0.7 * v + 0.065 * (1 - u * u) * Math.sin(Math.PI * v),
    ]
  }
  const glassPositions: number[] = [],
    glassIndices: number[] = []
  for (let y = 0; y <= 5; y++)
    for (let x = 0; x <= 12; x++) {
      const v = y / 5,
        width = 0.905 - 0.04 * v
      glassPositions.push(...rearScreen((x / 6 - 1) * width, v))
      if (x < 12 && y < 5) {
        const a = y * 13 + x
        glassIndices.push(a, a + 1, a + 14, a, a + 14, a + 13)
      }
    }
  const rearGlass = new THREE.BufferGeometry()
  rearGlass.setAttribute(
    'position',
    new THREE.Float32BufferAttribute(glassPositions, 3),
  )
  rearGlass.setIndex(glassIndices)
  rearGlass.computeVertexNormals()
  mesh(rearGlass, smoked)
  for (const side of [-1, 1]) {
    panel(
      rearScreen(side, 0),
      rearScreen(side * 0.905, 0),
      rearScreen(side * 0.865, 1),
      rearScreen(side, 1),
      paint,
    )
    panel(
      rearScreen(side * 0.907, 0),
      rearScreen(side * 0.892, 0),
      rearScreen(side * 0.852, 1),
      rearScreen(side * 0.867, 1),
      black,
    )
  }
  box(1.52, 0.055, 0.33, upholstery, 0, 0.575, 1.035)
  box(0.27, 0.052, 0.1, black, 0, 0.627, 1.057)
  box(0.215, 0.033, 0.014, tail, 0, 0.631, 1.115)
  for (const s of [-1, 1]) {
    const side = (p: V): V => [s * Math.abs(p[0]), p[1], p[2]]
    panel(side(lf), side(lb), side(lr), side(lt), smoked)
    panel(
      side(lf),
      side(lt),
      [s * 0.714, 1.103, -0.39],
      [s * 0.885, 0.535, -0.935],
      paint,
    )
    panel(
      [s * 0.891, 0.53, 0.96],
      [s * 0.706, 1.097, 0.45],
      side(lr),
      side(lb),
      paint,
    )
    panel(
      [s * 0.887, 0.531, 0.08],
      [s * 0.708, 1.103, 0.08],
      [s * 0.708, 1.102, 0.155],
      [s * 0.887, 0.531, 0.155],
      black,
    )
    box(0.055, 0.036, 2.3, metal, s * 0.887, 0.538, 0.1)
  }
  shell(
    [
      [-0.52, 0.69, 1.075, 1.12, 0.02],
      [-0.3, 0.73, 1.085, 1.16, 0.03],
      [0.4, 0.73, 1.08, 1.15, 0.03],
      [0.61, 0.69, 1.068, 1.105, 0.017],
    ],
    paint,
  )
  const heater = finish('#816953', 0.2, 0.6)
  for (let i = 1; i <= 9; i++) {
    const t = i / 11
    box(
      (0.88 - 0.18 * t) * 2 - 0.12,
      0.0022,
      0.0025,
      heater,
      0,
      0.528 + 0.573 * t,
      1.274 - 0.7 * t,
    )
  }
  const deckLine = (coords: V[]) => {
    const path = new THREE.CatmullRomCurve3(
      coords.map(([x, y, z]) => new THREE.Vector3(x, y, z)),
    )
    mesh(new THREE.TubeGeometry(path, 18, 0.005, 4, false), seam)
  }
  for (const side of [-1, 1])
    deckLine([
      [side * 0.818, 0.513, 1.265],
      [side * 0.854, 0.5, 1.64],
      [side * 0.841, 0.477, 1.98],
      [side * 0.793, 0.445, 2.17],
    ])
  deckLine([
    [-0.793, 0.445, 2.17],
    [-0.45, 0.463, 2.17],
    [0, 0.469, 2.17],
    [0.45, 0.463, 2.17],
    [0.793, 0.445, 2.17],
  ])

  for (const z of [-2.29, 2.255]) {
    mesh(new RoundedBoxGeometry(1.86, 0.155, 0.186, 4, 0.057), dark, 0, 0.04, z)
    mesh(
      new RoundedBoxGeometry(1.81, 0.022, 0.18, 2, 0.009),
      metal,
      0,
      0.126,
      z,
    )
  }
  mesh(
    new RoundedBoxGeometry(1.76, 0.216, 0.082, 3, 0.029),
    dark,
    0,
    0.275,
    2.268,
  )
  for (const s of [-1, 1]) {
    mesh(
      new RoundedBoxGeometry(0.46, 0.152, 0.089, 3, 0.018),
      tail,
      s * 0.633,
      0.289,
      2.285,
    )
    box(0.069, 0.117, 0.09, amber, s * 0.832, 0.288, 2.29)
    box(0.07, 0.079, 0.09, reverse, s * 0.427, 0.266, 2.29)
    mesh(
      new RoundedBoxGeometry(0.47, 0.148, 0.1, 3, 0.025),
      pearl,
      s * 0.622,
      0.247,
      -2.293,
    )
    box(0.075, 0.119, 0.086, amber, s * 0.843, 0.247, -2.288)
  }
  box(0.53, 0.156, 0.028, black, 0, 0.248, 2.313)
  box(0.14, 0.022, 0.022, metal, 0.61, 0.379, 2.268)
  box(0.83, 0.15, 0.08, black, 0, 0.28, -2.32)
  for (let y = 0; y < 3; y++)
    box(0.78, 0.013, 0.015, metal, 0, 0.226 + y * 0.046, -2.37)
  const canvas = document.createElement('canvas')
  canvas.width = 384
  canvas.height = 96
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = '#e5e6dd'
  ctx.fillRect(0, 0, 384, 96)
  ctx.strokeStyle = '#383b39'
  ctx.lineWidth = 4
  ctx.strokeRect(3, 3, 378, 90)
  ctx.fillStyle = '#b83b39'
  ctx.fillRect(13, 17, 34, 13)
  ctx.fillStyle = '#568254'
  ctx.fillRect(13, 30, 34, 7)
  ctx.fillStyle = '#272a29'
  ctx.font = 'bold 26px sans-serif'
  ctx.fillText('BY', 12, 70)
  ctx.font = 'bold 57px monospace'
  ctx.fillText('4062 MA-2', 58, 69, 311)
  const label = new THREE.CanvasTexture(canvas)
  label.colorSpace = THREE.SRGBColorSpace
  mesh(
    new THREE.PlaneGeometry(0.5, 0.129),
    new THREE.MeshBasicMaterial({ map: label }),
    0,
    0.248,
    2.331,
  )
  box(0.16, 0.085, 0.18, black, -0.65, -0.025, 2.26)

  const wheels = WHEELS.map(({ x, z }) => {
    const pivot = new THREE.Group(),
      spin = new THREE.Group()
    root.add(pivot)
    pivot.add(spin)
    pivot.position.set(x, 0, z)
    const side = Math.sign(x)
    function disc(
      r: number,
      w: number,
      offset: number,
      material: THREE.Material,
    ) {
      const part = mesh(
        new THREE.CylinderGeometry(r, r, w, 30),
        material,
        offset,
        0,
        0,
        spin,
      )
      part.rotation.z = Math.PI / 2
    }
    disc(WHEEL_RADIUS, 0.225, 0, tire)
    disc(0.249, 0.021, side * 0.114, metal)
    disc(0.209, 0.025, side * 0.122, black)
    for (let i = 0; i < 10; i++) {
      const a = (i * Math.PI) / 5
      const spoke = mesh(
        new THREE.BoxGeometry(0.035, 0.155, 0.042),
        metal,
        side * 0.139,
        Math.cos(a) * 0.118,
        Math.sin(a) * 0.118,
        spin,
      )
      spoke.rotation.x = a
    }
    disc(0.083, 0.037, side * 0.142, metal)
    return { pivot, spin }
  })
  const shadeCanvas = document.createElement('canvas')
  shadeCanvas.width = shadeCanvas.height = 96
  const shadeCtx = shadeCanvas.getContext('2d')!
  const gradient = shadeCtx.createRadialGradient(48, 48, 8, 48, 48, 47)
  gradient.addColorStop(0, 'rgba(18,21,23,0.68)')
  gradient.addColorStop(0.64, 'rgba(18,21,23,0.45)')
  gradient.addColorStop(1, 'rgba(18,21,23,0)')
  shadeCtx.fillStyle = gradient
  shadeCtx.fillRect(0, 0, 96, 96)
  const contact = new THREE.Mesh(
    new THREE.PlaneGeometry(2.85, 5.85),
    new THREE.MeshBasicMaterial({
      map: new THREE.CanvasTexture(shadeCanvas),
      transparent: true,
      depthWrite: false,
    }),
  )
  const worldUp = new THREE.Vector3(0, 1, 0),
    shadowNormal = new THREE.Vector3(),
    shadowTilt = new THREE.Quaternion()
  contact.rotation.order = 'YXZ'
  contact.rotation.x = -Math.PI / 2
  return {
    root,
    finishes: [paint, smoked, metal],
    contact,
    groundShadow(height = 0, sample?: (x: number, z: number) => number) {
      const { x, z } = root.position
      contact.position.set(x, height + 0.033, z)
      contact.rotation.set(-Math.PI / 2, 0, 0, 'YXZ')
      const yaw = Math.atan2(
        2 *
          (root.quaternion.w * root.quaternion.y +
            root.quaternion.x * root.quaternion.z),
        1 - 2 * (root.quaternion.y ** 2 + root.quaternion.x ** 2),
      )
      contact.rotation.y = yaw
      if (sample) {
        shadowNormal
          .set(
            (sample(x - 1, z) - sample(x + 1, z)) / 2,
            1,
            (sample(x, z - 1) - sample(x, z + 1)) / 2,
          )
          .normalize()
        contact.quaternion.premultiply(
          shadowTilt.setFromUnitVectors(worldUp, shadowNormal),
        )
      }
      contact.material.opacity = THREE.MathUtils.clamp(
        1.55 + height - root.position.y,
        0,
        1,
      )
    },
    sync(car: Vehicle) {
      root.position.copy(car.body.translation())
      root.quaternion.copy(car.body.rotation())
      tail.emissiveIntensity = car.braking ? 3.1 : 0.14
      reverse.emissiveIntensity = car.reversing ? 1.6 : 0
      wheels.forEach(({ pivot, spin }, i) => {
        pivot.position.y =
          MOUNT_Y - (car.wheels.wheelSuspensionLength(i) ?? 0.38)
        pivot.rotation.y = i < 2 ? car.steer : 0
        spin.rotation.x = car.wheels.wheelRotation(i) ?? 0
      })
    },
  }
}
