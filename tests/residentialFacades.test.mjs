import test from 'node:test'
import assert from 'node:assert/strict'
import { addResidentialFacade } from '../src/residentialFacades.ts'

test('an entrance node on a straight wall does not interrupt the row of balconies', () => {
  function build(front) {
    const triangles = []
    const batch = {
      triangle(a, b, c, color, uv) {
        triangles.push([a, b, c, color.getHex(), uv])
      },
    }
    const building = {
      id: 55800180,
      top: 15,
      base: 0,
      levels: 5,
      kind: 'apartments',
      rings: [[[0, 10], ...front, [30, 10], [30, 0], [0, 0]]],
    }
    addResidentialFacade(building, 'greenBlock', 4, batch, batch)
    return triangles
  }
  const uninterrupted = build([])
  assert.ok(uninterrupted.some(([a, b, c]) => [a, b, c].some((p) => p[2] > 10.8 && p[1] > 8)))
  assert.deepEqual(
    build([
      [11, 10],
      [13, 10],
    ]),
    uninterrupted,
  )
})
