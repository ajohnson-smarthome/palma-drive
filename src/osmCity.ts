import { addStreetRoof } from './streetRoofs'
import { addFrontage, facesStreet, frontageFinish, frontageFor, frontageSignsTexture } from './streetFrontages'
import { hasStreetElevation } from './residentialFacades'
import { clearForVergeTree } from './routeTransit'
import {
  addRouteFacade,
  routeStyle,
  facadeColors,
  shopTexture,
} from './routeArchitecture'
import {
  groundHeight,
  projectGround,
  routeBounds,
  sharedFoundations,
} from './routeTerrain'
import * as THREE from 'three'
import { addTreeCrowns } from './trees'
import RAPIER from '@dimforge/rapier3d-compat'
import {
  nearestStreet,
  roadsidePoint,
  type Building,
  type District,
  type Rings,
  type XZ,
} from './osm'

const groundTypes: Record<string, [string, string, number]> = {
  asphalt: ['asphalt', '#babec2', 5],
  service: ['asphalt', '#c8c7c4', 4],
  parking: ['asphalt', '#d3d1cb', 5],
  gravel: ['gravel', '#d6d0bd', 2.4],
  footpath: ['paving', '#e1dfd8', 2.7],
  yard: ['lawn', '#cbcfac', 6.5],
  grass: ['lawn', '#c5d6a6', 6.5],
  wood: ['lawn', '#9fad90', 6.5],
  pitch: ['lawn', '#a4c9a0', 6.5],
  water: ['water', '#47747c', 1],
}
function surfaceTexture(name: string, normal = false) {
  const map = new THREE.TextureLoader().load('./art/' + name + '.webp')
  map.wrapS = map.wrapT = THREE.RepeatWrapping
  map.anisotropy = 8
  if (!normal) map.colorSpace = THREE.SRGBColorSpace
  return map
}
function triangulate(rings: Rings) {
  const contours = rings.map((r) => r.map(([x, z]) => new THREE.Vector2(x, z)))
  return THREE.ShapeUtils.triangulateShape(contours[0], contours.slice(1))
}

// Shared buffers keep the street surface and the hundreds of separate facades to a few draw calls.
class Triangles {
  positions: number[] = []
  colors: number[] = []
  uv: number[] = []
  triangle(
    a: number[],
    b: number[],
    c: number[],
    color: THREE.Color,
    tex?: number[],
  ) {
    this.positions.push(...a, ...b, ...c)
    for (let i = 0; i < 3; i++) this.colors.push(color.r, color.g, color.b)
    this.uv.push(
      ...(tex ?? [a[0] / 6, a[2] / 6, b[0] / 6, b[2] / 6, c[0] / 6, c[2] / 6]),
    )
  }
  ground(
    a: number[],
    b: number[],
    c: number[],
    color: THREE.Color,
    meters = 6,
  ) {
    projectGround(a, b, c, (p, q, r) =>
      this.triangle(
        p,
        q,
        r,
        color,
        [p, q, r].flatMap((v) => [v[0] / meters, v[2] / meters]),
      ),
    )
  }
  finish(
    scene: THREE.Object3D,
    texture?: THREE.Texture,
    cast = false,
    options: THREE.MeshStandardMaterialParameters = {},
  ) {
    if (!this.positions.length) return
    const geo = new THREE.BufferGeometry()
    geo.setAttribute(
      'position',
      new THREE.Float32BufferAttribute(this.positions, 3),
    )
    geo.setAttribute('color', new THREE.Float32BufferAttribute(this.colors, 3))
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2))
    geo.computeVertexNormals()
    const material = new THREE.MeshStandardMaterial({
      vertexColors: true,
      map: texture ?? null,
      roughness: 0.92,
      side: THREE.DoubleSide,
      ...options,
    })
    const mesh = new THREE.Mesh(geo, material)
    mesh.castShadow = cast
    mesh.receiveShadow = true
    scene.add(mesh)
    return material
  }
}

function seeded(seed: number) {
  return () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
    return seed / 4294967296
  }
}
function canvasTexture(canvas: HTMLCanvasElement) {
  const texture = new THREE.CanvasTexture(canvas)
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping
  texture.anisotropy = 8
  texture.colorSpace = THREE.SRGBColorSpace
  return texture
}

function grainTexture() {
  const c = document.createElement('canvas')
  c.width = c.height = 128
  const ctx = c.getContext('2d')!,
    image = ctx.createImageData(128, 128),
    random = seeded(21)
  for (let i = 0; i < image.data.length; i += 4) {
    const v = 234 + Math.floor(random() * 22)
    image.data.set([v, v, v, 255], i)
  }
  ctx.putImageData(image, 0, 0)
  return canvasTexture(c)
}

function foundation(b: Building) {
  const anchor = sharedFoundations[b.id]
  if (anchor) return groundHeight(anchor[0], anchor[1])
  const ring = b.rings[0]
  const x = ring.reduce((sum, p) => sum + p[0], 0) / ring.length
  const z = ring.reduce((sum, p) => sum + p[1], 0) / ring.length
  return groundHeight(x, z)
}

function buildingGeometry(
  b: Building,
  walls: Triangles,
  roofs: Triangles,
  world: RAPIER.World,
  body: RAPIER.RigidBody,
) {
  const { rings, top, base } = b,
    points = rings.flat(),
    n = points.length,
    faces = triangulate(rings)
  const palette =
    b.kind === 'garages' || b.kind === 'garage'
      ? ['#c2b8a3', '#adafa3', '#bdac9b']
      : ['#ead7b7', '#dcc4a9', '#c7c4ae', '#e2c9ae', '#d4b5a5', '#ddd8ca']
  const style = routeStyle(b.id)
  const frontage = !style || b.id === 575446720 ? frontageFor(b.id) : undefined
  const streetFinish = frontage && frontageFinish(b, frontage)
  const wall = new THREE.Color(
    streetFinish?.[0] ?? (style ? facadeColors[style] : palette[b.id % palette.length]),
  )
  const roof = new THREE.Color(
    frontage?.roof ?? ['#898883', '#8f918d', '#9e9990', '#807c79'][b.id % 4],
  )
  const datum = foundation(b)
  const lower = points.map(([x, z]) => [
      x,
      base > 0 ? base + datum : Math.min(datum, groundHeight(x, z)) - 0.16,
      z,
    ]),
    upper = points.map(([x, z]) => [x, top + datum, z])
  if (frontage) addStreetRoof(b, frontage.kind, points, faces, top + datum, roofs)
  const indices: number[] = []
  for (const [a, d, c] of faces) {
    roofs.triangle(upper[a], upper[c], upper[d], roof)
    indices.push(n + a, n + c, n + d, a, d, c)
    if (base > 0) roofs.triangle(lower[a], lower[d], lower[c], roof)
  }
  if (
    base === 0 &&
    rings.length === 1 &&
    n === 4 &&
    top <= 9 &&
    ['house', 'detached', 'semidetached_house', 'yes'].includes(b.kind)
  ) {
    const lens = points.map(([x, z], i) =>
      Math.hypot(x - points[(i + 1) % 4][0], z - points[(i + 1) % 4][1]),
    )
    const i = lens[0] + lens[2] < lens[1] + lens[3] ? 0 : 1
    if (Math.min(lens[i], lens[i + 2]) > 3 && Math.max(...lens) < 30) {
      const eave = (j: number) => upper[(i + j) % 4]
      const rise = Math.min(2.8, (lens[i] + lens[i + 2]) * 0.13)
      const ridge = (a: number[], b: number[]) => [
        (a[0] + b[0]) / 2,
        top + datum + rise,
        (a[2] + b[2]) / 2,
      ]
      const front = ridge(eave(0), eave(1)),
        back = ridge(eave(2), eave(3))
      const cover = new THREE.Color(['#73534a', '#666d6b', '#855b48'][b.id % 3])
      roofs.triangle(eave(0), front, eave(1), wall)
      roofs.triangle(eave(2), back, eave(3), wall)
      roofs.triangle(eave(1), front, back, cover)
      roofs.triangle(eave(1), back, eave(2), cover)
      roofs.triangle(eave(3), back, front, cover)
      roofs.triangle(eave(3), front, eave(0), cover)
    }
  }
  let start = 0
  for (const [ringNumber, ring] of rings.entries()) {
    const area = ring.reduce((sum, [x, z], i) => {
      const next = ring[(i + 1) % ring.length]
      return sum + x * next[1] - z * next[0]
    }, 0)
    const invert = area > 0 !== (ringNumber === 0)
    for (let i = 0; i < ring.length; i++) {
      const a = start + (invert ? (i + 1) % ring.length : i),
        d = start + (invert ? i : (i + 1) % ring.length)
      const dx = points[d][0] - points[a][0],
        dz = points[d][1] - points[a][1]
      const bays = Math.max(1, Math.round(Math.hypot(dx, dz) / 3.45))
      const floors = Math.max(1, Math.round((b.levels ?? top / 3) - base / 3))
      const uvTop = base === 0 ? floors : (top - base) / 3
      const length = Math.hypot(dx, dz)
      const nx = dz / length,
        nz = -dx / length
      const streetWall = ringNumber === 0 && (hasStreetElevation(b.id, style, nx, nz) || (frontage && (frontage.kind === 'church' || facesStreet(frontage, nx, nz))))
      const material = b.kind === 'roof' || streetWall ? roofs : walls
      const u = ((b.id + i) % 4) / 4,
        v = (b.id % 3) / 3
      const u1 = u + bays / 4,
        v1 = v + uvTop / 3
      material.triangle(lower[a], upper[a], upper[d], wall, [
        u,
        v,
        u,
        v1,
        u1,
        v1,
      ])
      material.triangle(lower[a], upper[d], lower[d], wall, [
        u,
        v,
        u1,
        v1,
        u1,
        v,
      ])
      // Render the base course and the coping just outside the structural surface.
      function band(y: number, h: number, color: THREE.Color) {
        const v = (idx: number, elevation: number) => [
          points[idx][0] + nx * 0.032,
          elevation + datum,
          points[idx][1] + nz * 0.032,
        ]
        const bl = v(a, y),
          tl = v(a, y + h),
          tr = v(d, y + h),
          br = v(d, y)
        roofs.triangle(bl, tl, tr, color)
        roofs.triangle(bl, tr, br, color)
      }
      if (length > 0.01 && base === 0 && top > 2.4) {
        band(0, 0.46, new THREE.Color('#847e71'))
        band(top - 0.18, 0.18, new THREE.Color('#c4c3b7'))
      }
      // Cantilevered balconies break up the long elevations of apartment blocks.
      if (
        !streetWall && (!style || b.id === 575446720) &&
        ringNumber === 0 &&
        base === 0 &&
        floors >= 4 &&
        bays >= 4 &&
        (b.kind === 'apartments' ||
          b.kind === 'residential' ||
          b.kind === 'yes')
      ) {
        const slab = new THREE.Color('#a8a398')
        const parapet = new THREE.Color(
          ['#b0a89b', '#a7b9ad', '#baac9b'][b.id % 3],
        )
        const vertex = (s: number, out: number, y: number) => [
          points[a][0] + dx * s + nx * out,
          y + datum,
          points[a][1] + dz * s + nz * out,
        ]
        const quad = (
          p: number[],
          q: number[],
          r: number[],
          t: number[],
          tint: THREE.Color,
        ) => {
          roofs.triangle(p, q, r, tint)
          roofs.triangle(p, r, t, tint)
        }
        for (let bay = 1 + (b.id % 2); bay < bays - 1; bay += 4) {
          const left = (bay + 0.1) / bays,
            right = (bay + 0.91) / bays
          for (let floor = 1; floor < Math.min(floors, 14); floor++) {
            const y = (floor * top) / floors + 0.04
            const l = vertex(left, 0.02, y),
              r = vertex(right, 0.02, y)
            const f = vertex(left, 0.94, y),
              g = vertex(right, 0.94, y)
            const ft = vertex(left, 0.94, y + 0.91),
              gt = vertex(right, 0.94, y + 0.91)
            quad(l, r, g, f, slab)
            quad(f, g, gt, ft, parapet)
            quad(l, f, ft, vertex(left, 0.02, y + 0.91), parapet)
            quad(g, r, vertex(right, 0.02, y + 0.91), gt, parapet)
          }
        }
      }
      indices.push(a, n + a, n + d, a, n + d, d)
    }
    start += ring.length
  }
  const vertices = Float32Array.from([...lower, ...upper].flat())
  world.createCollider(
    RAPIER.ColliderDesc.trimesh(
      vertices,
      Uint32Array.from(indices),
    ).setFriction(0.65),
    body,
  )
}

function addEntrancesAndNumbers(scene: THREE.Object3D, district: District) {
  const features = new Triangles(),
    signs = new Triangles()
  const named = district.roads.filter((r) => r.name)
  const numbers = [
    ...new Set(district.buildings.flatMap((b) => (b.number ? [b.number] : []))),
  ]
  const c = document.createElement('canvas')
  c.width = 1024
  c.height = Math.max(64, Math.ceil(numbers.length / 8) * 64)
  const ctx = c.getContext('2d')!
  numbers.forEach((value, i) => {
    const x = (i % 8) * 128,
      y = Math.floor(i / 8) * 64
    ctx.fillStyle = '#375578'
    ctx.fillRect(x, y, 128, 64)
    ctx.strokeStyle = '#e3ece6'
    ctx.lineWidth = 2
    ctx.strokeRect(x + 4, y + 4, 120, 56)
    ctx.fillStyle = '#f3f3e9'
    ctx.font = 'bold 43px Arial'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(value, x + 64, y + 33, 113)
  })
  const ink = new THREE.Color('white')
  for (const b of district.buildings) {
    if (b.base > 0 || (!b.number && !b.doors?.length)) continue
    const datum = foundation(b)
    const ring = b.rings[0],
      positive =
        THREE.ShapeUtils.area(ring.map(([x, z]) => new THREE.Vector2(x, z))) > 0
    const faces = ring.map(([x, z], i) => {
      const [ex, ez] = ring[(i + 1) % ring.length],
        length = Math.hypot(ex - x, ez - z) || 0.001
      const tx = (ex - x) / length,
        tz = (ez - z) / length,
        sign = positive ? 1 : -1
      return { x, z, length, tx, tz, nx: tz * sign, nz: -tx * sign }
    })
    function panel(
      f: (typeof faces)[number],
      p: XZ,
      y: number,
      width: number,
      height: number,
      forward: number,
      color: string,
      uv?: number[],
    ) {
      const at = (s: number, h: number) => [
        p[0] + s * f.tx + forward * f.nx,
        y + h + datum,
        p[1] + s * f.tz + forward * f.nz,
      ]
      const a = at(-width / 2, 0),
        tl = at(-width / 2, height),
        tr = at(width / 2, height),
        d = at(width / 2, 0)
      if (uv) {
        const [u, v, u1, v1] = uv
        // 'Right' on a face viewed from outside depends on the winding of the footprint.
        const left = positive ? u1 : u,
          right = positive ? u : u1
        signs.triangle(a, tl, tr, ink, [left, v, left, v1, right, v1])
        signs.triangle(a, tr, d, ink, [left, v, right, v1, right, v])
      } else {
        const tint = new THREE.Color(color)
        features.triangle(a, tl, tr, tint)
        features.triangle(a, tr, d, tint)
      }
    }
    for (const door of b.doors ?? []) {
      let best = faces[0],
        dist = Infinity
      for (const f of faces) {
        const along = Math.max(
          0,
          Math.min(f.length, (door[0] - f.x) * f.tx + (door[1] - f.z) * f.tz),
        )
        const gap = Math.hypot(
          f.x + along * f.tx - door[0],
          f.z + along * f.tz - door[1],
        )
        if (gap < dist) {
          best = f
          dist = gap
        }
      }
      panel(best, door, 0.02, 1.57, 2.42, 0.07, '#b6b1a5')
      panel(best, door, 0.04, 1.28, 2.2, 0.08, '#4f5b58')
      panel(best, door, 1.32, 0.86, 0.65, 0.09, '#81999c')
    }
    if (!b.number || !named.length) continue
    const target = nearestStreet(named, ring[0][0], ring[0][1]).point
    let bestFace: (typeof faces)[number] | undefined,
      bestScore = -Infinity
    for (const f of faces) {
      if (f.length < 3) continue
      const dx = target[0] - (f.x + (f.tx * f.length) / 2),
        dz = target[1] - (f.z + (f.tz * f.length) / 2)
      const dist = Math.hypot(dx, dz) || 1,
        score = (f.nx * dx + f.nz * dz) / dist - dist * 0.002
      if (score > bestScore) {
        bestScore = score
        bestFace = f
      }
    }
    if (bestFace) {
      const f = bestFace,
        dist = Math.min(1.5, f.length / 2),
        i = numbers.indexOf(b.number)
      const u = (i % 8) / 8,
        v = 1 - ((Math.floor(i / 8) + 1) * 64) / c.height
      panel(
        f,
        [f.x + f.tx * dist, f.z + f.tz * dist],
        Math.min(2.4, b.top - 0.6),
        1.02,
        0.51,
        0.085,
        'white',
        [u, v, u + 1 / 8, v + 64 / c.height],
      )
    }
  }
  features.finish(scene)
  const atlas = canvasTexture(c)
  signs.finish(scene, atlas)
  return atlas
}

function addStreetFurniture(
  scene: THREE.Object3D,
  world: RAPIER.World,
  district: District,
  body: RAPIER.RigidBody,
  tileSize: number,
) {
  const rng = seeded(883)
  const shapes = {
    trunk: new THREE.CylinderGeometry(0.67, 1, 1, 7),
    box: new THREE.BoxGeometry(),
  }
  type Shape = keyof typeof shapes
  const items: Record<Shape, { matrix: THREE.Matrix4; color: THREE.Color }[]> =
    { trunk: [], box: [] }
  const dummy = new THREE.Object3D()
  function instance(
    shape: Shape,
    color: string,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    yaw = 0,
  ) {
    dummy.position.set(x, y + groundHeight(x, z), z)
    dummy.scale.set(w, h, d)
    dummy.rotation.set(0, yaw, 0)
    dummy.updateMatrix()
    items[shape].push({
      matrix: dummy.matrix.clone(),
      color: new THREE.Color(color),
    })
  }
  for (const [x, z] of district.trees) {
    const h = 5 + rng() * 5
    // Preserve the sequence used for the imported trunk colliders.
    for (let i = 0; i < 4; i++) rng()
    world.createCollider(
      RAPIER.ColliderDesc.cylinder(h * 0.3, 0.16).setTranslation(
        x,
        h * 0.3 + groundHeight(x, z),
        z,
      ),
      body,
    )
  }
  const footprints = district.buildings
    .filter((b) => b.base < 4)
    .map((b) => b.rings)
  for (const marker of district.markers) {
    const [x, z] = marker.p,
      angle = marker.angle,
      dx = Math.cos(angle),
      dz = Math.sin(angle)
    if (marker.type === 'crossing') continue
    {
      const traffic = marker.type === 'traffic_signals'
      const point = roadsidePoint(marker, district.roads, footprints, tileSize)
      if (!point) continue
      const [px, pz] = point,
        h = traffic ? 4.7 : 7.0
      instance('trunk', '#747976', px, h / 2, pz, 0.086, h, 0.086)
      if (traffic) {
        instance('box', '#414944', px, 3.98, pz, 0.34, 1.03, 0.27, -angle)
        instance(
          'box',
          '#83ab81',
          px + dx * 0.15,
          3.67,
          pz + dz * 0.15,
          0.035,
          0.18,
          0.17,
          -angle,
        )
      } else {
        const side = (px - x) * dz - (pz - z) * dx > 0 ? -1 : 1
        instance(
          'box',
          '#667271',
          px + side * dz * 0.78,
          h,
          pz - side * dx * 0.78,
          0.095,
          0.1,
          1.62,
          -angle,
        )
        const fx = px + side * dz * 1.57,
          fz = pz - side * dx * 1.57
        instance('box', '#495455', fx, h - 0.025, fz, 0.32, 0.13, 0.65, -angle)
        instance('box', '#dedfce', fx, h - 0.103, fz, 0.25, 0.04, 0.51, -angle)
      }
      world.createCollider(
        RAPIER.ColliderDesc.cylinder(h / 2, 0.09).setTranslation(
          px,
          h / 2 + groundHeight(px, pz),
          pz,
        ),
        body,
      )
    }
  }
  for (const key of Object.keys(shapes) as Shape[]) {
    const list = items[key]
    const mesh = new THREE.InstancedMesh(
      shapes[key],
      new THREE.MeshStandardMaterial({ roughness: 0.96 }),
      list.length,
    )
    list.forEach((item, i) => {
      mesh.setMatrixAt(i, item.matrix)
      mesh.setColorAt(i, item.color)
    })
    mesh.castShadow = key !== 'box'
    mesh.receiveShadow = true
    scene.add(mesh)
  }
}

// Only shared boundaries between a road and a soft verge or sidewalk get a curb.
// Matched survey edges omit tile clipping lines and leave junctions open.
function curbGeometry(district: District, mesh: Triangles) {
  const roadEdges = new Set<string>()
  function edgeKey(a: XZ, b: XZ) {
    const f = a[0] < b[0] || (a[0] === b[0] && a[1] < b[1])
    return f ? a + '|' + b : b + '|' + a
  }
  const top = new THREE.Color('#aea99e'),
    side = new THREE.Color('#77766f')
  for (const surface of district.surfaces.filter((s) => s.kind === 'asphalt'))
    for (const rings of surface.polygons)
      for (const ring of rings)
        ring.forEach((a, i) =>
          roadEdges.add(edgeKey(a, ring[(i + 1) % ring.length])),
        )
  for (const surface of district.surfaces.filter((s) =>
    ['grass', 'yard', 'footpath'].includes(s.kind),
  ))
    for (const rings of surface.polygons)
      for (const ring of rings)
        ring.forEach((a, i) => {
          const b = ring[(i + 1) % ring.length]
          if (!roadEdges.has(edgeKey(a, b))) return
          const dx = b[0] - a[0],
            dz = b[1] - a[1],
            len = Math.hypot(dx, dz)
          if (len < 0.15) return
          const nx = (-dz / len) * 0.085,
            nz = (dx / len) * 0.085
          const point = (p: XZ, sign: number, y: number) => [
            p[0] + sign * nx,
            y,
            p[1] + sign * nz,
          ]
          const l = point(a, 1, 0.095),
            r = point(a, -1, 0.095)
          const ll = point(b, 1, 0.095),
            rr = point(b, -1, 0.095)
          mesh.ground(l, ll, r, top)
          mesh.ground(r, ll, rr, top)
          for (const sign of [1, -1]) {
            const u = point(a, sign, 0.095),
              v = point(b, sign, 0.095)
            const low = point(a, sign, 0.001),
              end = point(b, sign, 0.001)
            mesh.ground(u, v, low, side)
            mesh.ground(low, v, end, side)
          }
        })
}

function mixSatelliteVegetation(
  material: THREE.MeshStandardMaterial,
  cover: THREE.Texture,
) {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.landCover = { value: cover }
    shader.uniforms.coverExtent = {
      value: new THREE.Vector3(
        routeBounds.west,
        routeBounds.north,
        routeBounds.size,
      ),
    }
    shader.vertexShader =
      'uniform vec3 coverExtent; varying vec2 coverUv;\n' + shader.vertexShader
    shader.vertexShader = shader.vertexShader.replace(
      '#include <begin_vertex>',
      '#include <begin_vertex>\ncoverUv=(position.xz-coverExtent.xy)/coverExtent.z;',
    )
    shader.fragmentShader =
      'uniform sampler2D landCover; varying vec2 coverUv;\n' +
      shader.fragmentShader
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <map_fragment>',
      `
      #include <map_fragment>
      float edge=min(min(coverUv.x,coverUv.y),min(1.0-coverUv.x,1.0-coverUv.y));
      float leaf=smoothstep(.12,.74,texture2D(landCover,vec2(coverUv.x,1.0-coverUv.y)).r);
      vec3 tint=mix(vec3(1.19,.88,.68),vec3(.60,1.18,.67),leaf);
      diffuseColor.rgb*=mix(vec3(1.),tint,smoothstep(0.,.04,edge));
    `,
    )
  }
}

export function cityMaterials() {
  return {
    grain: grainTexture(),
    surfaces: new Map(
      ['asphalt', 'paving', 'gravel', 'lawn'].map((k) => [
        k,
        surfaceTexture(k),
      ]),
    ),
    shop: shopTexture(),
    frontageSigns: frontageSignsTexture(),
    trees: surfaceTexture('trees'),
    vegetation: new THREE.TextureLoader().load(
      './maps/vitebsk/route-vegetation.png',
    ),
    asphaltNormal: surfaceTexture('asphalt-normal', true),
    panel: surfaceTexture('facade-panel'),
    brick: surfaceTexture('facade-brick'),
    utility: surfaceTexture('facade-utility'),
  }
}

export function buildTile(
  world: RAPIER.World,
  district: District,
  textures: ReturnType<typeof cityMaterials>,
  tileSize: number,
  vergeTrees: XZ[] = [],
) {
  const scene = new THREE.Group()
  const body = world.createRigidBody(RAPIER.RigidBodyDesc.fixed())
  let addressTexture: THREE.Texture | undefined
  // Dispose partially created geometry as well if a malformed tile cannot be built.
  function dispose() {
    world.removeRigidBody(body)
    scene.removeFromParent()
    scene.traverse((node) => {
      if (node instanceof THREE.Mesh) {
        node.geometry.dispose()
        node.material.dispose()
        if (node instanceof THREE.InstancedMesh) node.dispose()
      }
    })
    addressTexture?.dispose()
  }
  try {
    const shop = new Triangles(),
      frontageSigns = new Triangles(),
      curbs = new Triangles(),
      paint = new Triangles(),
      roof = new Triangles()
    const walls = {
      panel: new Triangles(),
      brick: new Triangles(),
      utility: new Triangles(),
    }
    const surfaces = new Map<string, Triangles>()
    for (const surface of district.surfaces) {
      const [key, tint, meters] = groundTypes[surface.kind] ?? groundTypes.yard
      const ground = surfaces.get(key) ?? new Triangles()
      surfaces.set(key, ground)
      const color = new THREE.Color(tint)
      for (const polygon of surface.polygons) {
        const points = polygon.flat().map(([x, z]) => [x, 0, z])
        for (const [a, b, c] of triangulate(polygon)) {
          const vertices = [points[a], points[c], points[b]]
          ground.ground(vertices[0], vertices[1], vertices[2], color, meters)
        }
      }
    }
    for (const [key, ground] of surfaces) {
      const options =
        key === 'asphalt'
          ? {
              normalMap: textures.asphaltNormal,
              normalScale: new THREE.Vector2(0.32, 0.32),
            }
          : key === 'water'
            ? { roughness: 0.17, metalness: 0.32 }
            : {}
      const material = ground.finish(
        scene,
        textures.surfaces.get(key),
        false,
        options,
      )
      if (key === 'lawn' && material)
        mixSatelliteVegetation(material, textures.vegetation)
    }
    curbGeometry(district, curbs)
    curbs.finish(scene, textures.grain)
    const marking = new THREE.Color('#e4e0ce')
    for (const [a, b] of district.paint) {
      const dx = b[0] - a[0],
        dz = b[1] - a[1],
        len = Math.hypot(dx, dz)
      const ox = (-dz / len) * 0.075,
        oz = (dx / len) * 0.075
      const c = [a[0] + ox, 0.018, a[1] + oz],
        d = [b[0] + ox, 0.018, b[1] + oz],
        e = [b[0] - ox, 0.018, b[1] - oz],
        f = [a[0] - ox, 0.018, a[1] - oz]
      paint.ground(c, d, e, marking)
      paint.ground(c, e, f, marking)
    }
    // Conform the whole stripe to the road plane, including stripes across a terrain-cell seam.
    const stripeColor = new THREE.Color('#e2dcca')
    for (const marker of district.markers) {
      if (marker.type !== 'crossing') continue
      const [x, z] = marker.p,
        dx = Math.cos(marker.angle),
        dz = Math.sin(marker.angle)
      const point = (along: number, across: number) => [
        x + dx * along - dz * across,
        0.024,
        z + dz * along + dx * across,
      ]
      for (
        let off = -marker.width / 2 + 0.55;
        off <= marker.width / 2 - 0.25;
        off += 0.94
      ) {
        const a = point(-1.425, off - 0.22),
          b = point(1.425, off - 0.22),
          c = point(1.425, off + 0.22),
          d = point(-1.425, off + 0.22)
        paint.ground(a, c, b, stripeColor)
        paint.ground(a, d, c, stripeColor)
      }
    }
    paint.finish(scene, textures.grain)
    for (const mapped of district.buildings) {
      // At St Andrew's the mapped height includes the roof and gilded cupola.
      const b = mapped.id === 59959096 ? { ...mapped, top: 5.85, levels: 1 } : mapped
      const utility =
        b.kind === 'garage' || b.kind === 'garages' || b.kind === 'industrial'
      buildingGeometry(
        b,
        utility
          ? walls.utility
          : !routeStyle(b.id) && b.id % 3 === 0
            ? walls.brick
            : walls.panel,
        roof,
        world,
        body,
      )
      const style = routeStyle(b.id)
      if (style && b.id !== 575446720) {
        addRouteFacade(b, foundation(b), roof, shop)
      } else {
        const frontage = frontageFor(b.id)
        if (frontage) addFrontage(b, frontage, foundation(b), roof, shop, frontageSigns)
      }
    }
    frontageSigns.finish(scene, textures.frontageSigns, false, { alphaTest: 0.42 })
    shop.finish(scene, textures.shop, true, { roughness: 0.44 })
    roof.finish(scene, undefined, true)
    for (const key of ['panel', 'brick', 'utility'] as const)
      walls[key].finish(scene, textures[key], true)
    addressTexture = addEntrancesAndNumbers(scene, district)
    addTreeCrowns(
      scene,
      [
        ...district.trees,
        ...vergeTrees.filter(([x, z]) => clearForVergeTree(x, z)),
      ],
      textures.trees,
    )
    addStreetFurniture(scene, world, district, body, tileSize)
    return { group: scene, dispose }
  } catch (error) {
    dispose()
    throw error
  }
}
