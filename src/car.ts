import * as THREE from 'three'
import { MOUNT_Y, WHEELS, WHEEL_RADIUS, type Vehicle } from './vehicle'

function finish(color: string, metalness = 0, roughness = 0.5) {
  return new THREE.MeshStandardMaterial({ color, metalness, roughness })
}

export function createSedan() {
  const root = new THREE.Group()
  const paint = finish('#e35b33', 0.32, 0.29)
  const dark = finish('#202328')
  const seam = finish('#813619')
  const metal = finish('#bbc0b9', 0.62, 0.35)
  const smoked = finish('#365863', 0.38, 0.16)
  const black = finish('#15191c')
  const tire = finish('#212529', 0, 0.96)
  const amber = finish('#e98b36')
  const pearl = finish('#fff0c6', 0.2)
  const tail = new THREE.MeshStandardMaterial({
    color: '#b21916',
    emissive: '#ff2818',
    emissiveIntensity: 0.32,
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
    for (const [z, width, bottom, top, bevel] of stations) {
      pos.push(
        -width + bevel,
        bottom,
        z,
        -width,
        bottom + bevel,
        z,
        -width,
        top - bevel,
        z,
        -width + bevel,
        top,
        z,
        width - bevel,
        top,
        z,
        width,
        top - bevel,
        z,
        width,
        bottom + bevel,
        z,
        width - bevel,
        bottom,
        z,
      )
    }
    for (let i = 0; i < stations.length - 1; i++) {
      for (let j = 0; j < 8; j++) {
        const a = i * 8 + j,
          b = i * 8 + ((j + 1) % 8)
        idx.push(a, a + 8, b, b, a + 8, b + 8)
      }
    }
    for (let j = 1; j < 7; j++) {
      const end = (stations.length - 1) * 8
      idx.push(0, j, j + 1, end, end + j + 1, end + j)
    }
    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
    geo.setIndex(idx)
    // Keep the creases at the shoulder and boot crisp.
    const facets = geo.toNonIndexed()
    facets.computeVertexNormals()
    return mesh(facets, mat)
  }

  shell(
    [
      [-2.34, 0.87, 0.05, 0.36, 0.05],
      [-2.05, 0.99, 0.08, 0.48, 0.09],
      [-1.06, 1, 0.12, 0.54, 0.07],
      [0.45, 1, 0.12, 0.55, 0.055],
      [1.39, 1, 0.11, 0.51, 0.055],
      [2.14, 0.97, 0.08, 0.47, 0.05],
      [2.31, 0.89, 0.09, 0.42, 0.065],
    ],
    paint,
  )
  // Low sills between the wheel openings, with short overhangs at each bumper.
  box(1.67, 0.22, 4.45, dark, 0, 0.02, 0)
  for (const s of [-1, 1]) {
    box(0.105, 0.2, 2.05, paint, s * 0.94, 0.045, -0.045)
    box(0.04, 0.045, 2.08, dark, s * 0.995, -0.045, -0.045)
    box(0.025, 0.021, 3.94, metal, s * 0.996, 0.28, 0.025)
    for (const z of [-0.47, 0.63])
      box(0.042, 0.037, 0.19, metal, s * 1.005, 0.425, z)
    box(0.014, 0.33, 0.011, seam, s * 0.999, 0.32, 0.1)
    box(0.14, 0.07, 0.09, dark, s * 1.015, 0.59, -0.82)
    box(0.19, 0.115, 0.19, paint, s * 1.1, 0.64, -0.83)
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
  const lb: V = [-0.88, 0.525, 1.27],
    rb: V = [0.88, 0.525, 1.27]
  const lr: V = [-0.701, 1.098, 0.57],
    rr: V = [0.701, 1.098, 0.57]
  panel(lf, lt, rt, rf, smoked)
  panel(lb, rb, rr, lr, smoked)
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
  for (let i = 1; i <= 5; i++) {
    const t = i / 7
    box(
      (0.88 - 0.18 * t) * 2 - 0.08,
      0.008,
      0.013,
      metal,
      0,
      0.53 + 0.573 * t,
      1.279 - 0.7 * t,
    )
  }

  for (const z of [-2.32, 2.29]) {
    box(1.86, 0.13, 0.13, dark, 0, 0.078, z)
    box(1.85, 0.032, 0.14, metal, 0, 0.148, z)
  }
  box(1.81, 0.215, 0.065, black, 0, 0.295, 2.302)
  for (const s of [-1, 1]) {
    box(0.47, 0.151, 0.085, tail, s * 0.663, 0.318, 2.323)
    for (const dx of [-0.15, 0, 0.15])
      box(0.012, 0.15, 0.09, dark, s * 0.663 + dx, 0.318, 2.328)
    box(0.115, 0.15, 0.088, amber, s * 0.87, 0.318, 2.323)
    box(0.41, 0.16, 0.075, pearl, s * 0.654, 0.29, -2.324)
    box(0.12, 0.13, 0.085, amber, s * 0.87, 0.275, -2.307)
  }
  for (const s of [-1, 1])
    box(0.076, 0.088, 0.025, pearl, s * 0.391, 0.31, 2.345)
  box(0.5, 0.186, 0.032, metal, 0, 0.27, 2.338)
  box(0.16, 0.029, 0.032, metal, 0.64, 0.454, 2.19)
  box(0.83, 0.15, 0.08, black, 0, 0.28, -2.32)
  for (let y = 0; y < 3; y++)
    box(0.78, 0.013, 0.015, metal, 0, 0.226 + y * 0.046, -2.37)
  box(1.68, 0.029, 0.075, paint, 0, 0.495, 2.12)
  const canvas = document.createElement('canvas')
  canvas.width = 256
  canvas.height = 82
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = '#f6dcac'
  ctx.fillRect(0, 0, 256, 82)
  ctx.fillStyle = '#273746'
  ctx.font = 'bold 49px monospace'
  ctx.textAlign = 'center'
  ctx.fillText('PALMA', 128, 60)
  const label = new THREE.CanvasTexture(canvas)
  label.colorSpace = THREE.SRGBColorSpace
  mesh(
    new THREE.PlaneGeometry(0.44, 0.15),
    new THREE.MeshBasicMaterial({ map: label }),
    0,
    0.27,
    2.357,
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
  return {
    root,
    sync(car: Vehicle) {
      root.position.copy(car.body.translation())
      root.quaternion.copy(car.body.rotation())
      tail.emissiveIntensity = car.braking ? 2 : 0.3
      wheels.forEach(({ pivot, spin }, i) => {
        pivot.position.y =
          MOUNT_Y - (car.wheels.wheelSuspensionLength(i) ?? 0.38)
        pivot.rotation.y = i < 2 ? car.steer : 0
        spin.rotation.x = car.wheels.wheelRotation(i) ?? 0
      })
    },
  }
}
