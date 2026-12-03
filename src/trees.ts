import { groundHeight } from './routeTerrain'
import * as THREE from 'three'
import type { XZ } from './osm'

// Orthographic views baked from full tree models. Both views share the trunk origin.
function crownGeometry(conifer: boolean) {
  const positions: number[] = [],
    uv: number[] = [],
    normals: number[] = []
  const v = conifer ? 0 : 0.5
  for (let view = 0; view < 2; view++) {
    const u = view / 2
    const corners = [
      [-0.5, 0],
      [0.5, 0],
      [0.5, 1],
      [-0.5, 1],
    ]
    for (const i of [0, 1, 2, 0, 2, 3, 2, 1, 0, 3, 2, 0]) {
      const [s, h] = corners[i]
      positions.push(view ? 0 : s, h, view ? s : 0)
      normals.push(0, 1, 0)
      uv.push(u + (s + 0.5) * 0.5, v + h * 0.5)
    }
  }
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3))
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
  return geo
}

export function addTreeCrowns(
  group: THREE.Group,
  points: XZ[],
  texture: THREE.Texture,
) {
  const groups: { matrix: THREE.Matrix4; color: THREE.Color }[][] = [[], []]
  const transform = new THREE.Object3D()
  for (const [x, z] of points) {
    let seed =
      Math.imul(Math.round(x * 10), 73856093) ^
      Math.imul(Math.round(z * 10), 19349663)
    const random = () =>
      (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296
    const conifer = random() < 0.13,
      h = 6.2 + random() * 5.2
    const w = h * (conifer ? 1.17 : 0.86 + random() * 0.24)
    transform.position.set(x, groundHeight(x,z), z)
    transform.scale.set(w, h, w)
    transform.rotation.y = random() * Math.PI * 2
    transform.updateMatrix()
    const color = new THREE.Color().setHSL(
      0.16 + random() * 0.06,
      0.09 + random() * 0.09,
      0.79 + random() * 0.14,
    )
    groups[Number(conifer)].push({ matrix: transform.matrix.clone(), color })
  }
  groups.forEach((trees, type) => {
    if (!trees.length) return
    const material = new THREE.MeshStandardMaterial({
      map: texture,
      alphaTest: 0.27,
      roughness: 1,
      alphaToCoverage: true,
    })
    const mesh = new THREE.InstancedMesh(
      crownGeometry(type === 1),
      material,
      trees.length,
    )
    trees.forEach((tree, i) => {
      mesh.setMatrixAt(i, tree.matrix)
      mesh.setColorAt(i, tree.color)
    })
    mesh.castShadow = mesh.receiveShadow = true
    group.add(mesh)
  })
}
