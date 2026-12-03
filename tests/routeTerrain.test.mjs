import { clearForVergeTree } from '../src/routeTransit.ts'
import assert from 'node:assert/strict'
import test from 'node:test'
import RAPIER from '@dimforge/rapier3d-compat'
import {
  groundHeight,
  projectGround,
  routeBounds,
  terrainMesh,
} from '../src/routeTerrain.ts'

test('street surfaces and markings follow each collision triangle through corners and tile seams', () => {
  for (const tri of [
    [
      [-244, 0.024, 1681],
      [-91, 0.024, 1763],
      [-190, 0.024, 1316],
    ],
    [
      [-641, 0.024, 1275],
      [-600, 0.024, 1310],
      [-643, 0.024, 1303],
    ],
    [
      [-1320, 0.024, 960],
      [-1198, 0.024, 990],
      [-1204, 0.024, 858],
    ],
  ]) {
    const area = ([a, b, c]) =>
      Math.abs((b[0] - a[0]) * (c[2] - a[2]) - (c[0] - a[0]) * (b[2] - a[2])) /
      2
    let total = 0
    projectGround(...tri, (a, b, c) => {
      total += area([a, b, c])
      const x = (a[0] + b[0] + c[0]) / 3,
        z = (a[2] + b[2] + c[2]) / 3
      assert.ok(
        Math.abs((a[1] + b[1] + c[1]) / 3 - 0.024 - groundHeight(x, z)) < 1e-6,
      )
    })
    assert.ok(Math.abs(total - area(tri)) < 1e-5)
  }
})

test('Rapier and the visible road agree to a centimetre across the complete three-street terrain', async () => {
  await RAPIER.init()
  const w = new RAPIER.World({ x: 0, y: -9.81, z: 0 }),
    mesh = terrainMesh()
  try {
    w.createCollider(RAPIER.ColliderDesc.trimesh(mesh.positions, mesh.indices))
    w.step()
    for (let x = routeBounds.west + 3; x < routeBounds.west + routeBounds.size; x += 157)
      for (let z = routeBounds.north + 3; z < routeBounds.north + routeBounds.size; z += 163) {
        const ray = new RAPIER.Ray({ x, y: 200, z }, { x: 0, y: -1, z: 0 })
        const hit = w.castRay(ray, 210, true)
        assert.ok(
          hit && Math.abs(200 - hit.timeOfImpact - groundHeight(x, z)) < 0.01,
        )
      }
    assert.equal(groundHeight(-4500, 6000), 0)
  } finally {
    w.free()
  }
})

test('decorative planting leaves the tram rails and boarding areas clear', () => {
  assert.equal(clearForVergeTree(225.22, 826.9), false)
  assert.equal(clearForVergeTree(-157.83, 1503.34), false)
  assert.equal(clearForVergeTree(-350, 1400), true)
})
