import * as THREE from 'three'
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js'

export async function addScenery(scene: THREE.Scene, coastal: boolean) {
  const sky = await new HDRLoader().loadAsync('./art/sky.hdr')
  sky.mapping = THREE.EquirectangularReflectionMapping
  scene.background = sky
  scene.environment = sky
  scene.backgroundIntensity = 0.85
  scene.environmentIntensity = 0.48
  scene.fog = new THREE.FogExp2('#c4d4de', coastal ? 0.004 : 0.00185)

  // The sun is at 48 degrees elevation in the photographed sky.
  const direction = new THREE.Vector3(0.554, 0.743, 0.375).normalize()
  const sun = new THREE.DirectionalLight('#fff1dd', 2.35)
  sun.castShadow = true
  sun.shadow.mapSize.set(2048, 2048)
  Object.assign(sun.shadow.camera, {
    left: -65,
    right: 65,
    top: 65,
    bottom: -65,
    near: 1,
    far: 230,
  })
  sun.shadow.normalBias = 0.035
  sun.shadow.bias = -0.00016
  scene.add(sun, sun.target)
  if (coastal) addCoastalBackdrop(scene)

  // Quantize in shadow-camera space so stationary details hold steady while driving.
  const across = new THREE.Vector3(direction.z, 0, -direction.x).normalize()
  const up = direction.clone().cross(across)
  const target = new THREE.Vector3()
  const texel = 130 / sun.shadow.mapSize.x
  return function follow(x: number, z: number, y=0) {
    target.set(x, y, z)
    const u = target.dot(across),
      v = target.dot(up)
    target.addScaledVector(across, Math.round(u / texel) * texel - u)
    target.addScaledVector(up, Math.round(v / texel) * texel - v)
    sun.target.position.copy(target)
    sun.position.copy(target).addScaledVector(direction, 118)
  }
}

function addCoastalBackdrop(scene: THREE.Scene) {
  let seed = 718
  function random() {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
    return seed / 4294967296
  }
  // Distant headlands form a continuous silhouette as the chase camera turns.
  for (let layer = 0; layer < 2; layer++) {
    const vertices: number[] = [],
      colors: number[] = []
    const color = new THREE.Color(layer ? '#b2aca3' : '#8f9e99')
    const radii = [230 + layer * 50, 283 + layer * 51, 338 + layer * 48]
    const rings = radii.map((r, j) =>
      Array.from({ length: 129 }, (_, i) => {
        const a = ((i % 128) * Math.PI) / 64
        const waves =
          12 * Math.sin(3 * a + 0.7) +
          6 * Math.sin(7 * a) +
          5 * Math.cos(11 * a + layer)
        const height =
          j === 0 ? -6 : 16 + j * 5 + waves + random() * 5 + layer * 13
        return new THREE.Vector3(Math.sin(a) * r, height, Math.cos(a) * r)
      }),
    )
    for (let j = 0; j < 2; j++)
      for (let i = 0; i < 128; i++) {
        const ts = [
          rings[j][i],
          rings[j + 1][i + 1],
          rings[j][i + 1],
          rings[j][i],
          rings[j + 1][i],
          rings[j + 1][i + 1],
        ]
        const c = color.clone().multiplyScalar(0.86 + random() * 0.19)
        ts.forEach((v) => {
          vertices.push(...v.toArray())
          colors.push(c.r, c.g, c.b)
        })
      }
    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3))
    geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3))
    scene.add(
      new THREE.Mesh(
        geo,
        new THREE.MeshBasicMaterial({
          vertexColors: true,
          side: THREE.DoubleSide,
        }),
      ),
    )
  }
  const distant = new THREE.Group()
  const towerGeo = new THREE.BoxGeometry()
  const towerColors = ['#c4b1a2', '#a6b4ad', '#cbaea2', '#b5b3a9'].map(
    (c) => new THREE.MeshStandardMaterial({ color: c }),
  )
  const bandMat = new THREE.MeshStandardMaterial({ color: '#819493' })
  for (let i = 0; i < 52; i++) {
    const east = i > 34,
      x = east ? 149 + random() * 34 : -144 + random() * 294,
      z = east ? -120 + random() * 239 : -169 - random() * 35
    const w = 6 + random() * 10,
      d = 7 + random() * 9,
      h = 9 + random() ** 1.5 * 37
    const tower = new THREE.Mesh(towerGeo, towerColors[i % 4])
    tower.position.set(x, h / 2, z)
    tower.scale.set(w, h, d)
    distant.add(tower)
    for (let yy = 4; yy < h - 1; yy += 3.5) {
      const band = new THREE.Mesh(towerGeo, bandMat)
      band.scale.set(w + 0.04, 0.55, d + 0.04)
      band.position.set(x, yy, z)
      distant.add(band)
    }
  }
  // Batch distant towers too, since their facade strips do not move.
  const parts = distant.children as THREE.Mesh[]
  for (const mat of [...towerColors, bandMat]) {
    const matches = parts.filter((p) => p.material === mat),
      mesh = new THREE.InstancedMesh(towerGeo, mat, matches.length)
    matches.forEach((p, i) => {
      p.updateMatrix()
      mesh.setMatrixAt(i, p.matrix)
    })
    scene.add(mesh)
  }
  const water = new THREE.Mesh(
    new THREE.PlaneGeometry(200, 345),
    new THREE.MeshStandardMaterial({ color: '#5ca9a8', roughness: 0.28 }),
  )
  water.rotation.x = -Math.PI / 2
  water.position.set(-215, -0.2, 4)
  scene.add(water)
}
