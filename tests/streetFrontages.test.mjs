import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { addFrontage, frontageFor } from '../src/streetFrontages.ts'
import { groundHeight, routeBounds } from '../src/routeTerrain.ts'
import { clearForVergeTree } from '../src/routeTransit.ts'
import transit from '../src/data/route-transit.json' with { type: 'json' }

function tileAt(x, z) {
  const name = Math.floor(x / 640) + '_' + Math.floor(z / 640)
  const file = new URL('../public/maps/vitebsk/tiles/' + name + '.json.gz', import.meta.url)
  return JSON.parse(gunzipSync(readFileSync(file)))
}

test('both ends of each street have facade geometry and lie inside the terrain and imagery', () => {
  const examples = [
    [181597562, -1016, 1630],
    [733508978, 2261, 2304],
    [55807344, -140, 972],
    [239923290, 213, 4008],
    [226447144, -913, 549],
    [434203190, 5383, 2115],
  ]
  for (const [id, x, z] of examples) {
    const b = tileAt(x, z).buildings.find((b) => b.id === id)
    const entry = frontageFor(id)
    assert.ok(b && entry)
    assert.ok(x > routeBounds.west && x < routeBounds.west + routeBounds.size)
    assert.ok(z > routeBounds.north && z < routeBounds.north + routeBounds.size)
    assert.ok(groundHeight(x, z) > 0)
    let triangles = 0
    const batch = {
      triangle(a, b, c) {
        assert.ok([...a, ...b, ...c].every(Number.isFinite))
        triangles++
      },
    }
    addFrontage(b, entry, groundHeight(x, z), batch, batch, batch)
    assert.ok(triangles > 0)
  }
})

test('the depot footprint stays south of both Stroiteley carriageways', () => {
  const depot = tileAt(1720, 2230).buildings.find((b) => b.id === 55800380)
  assert.ok(depot.rings[0].every(([, z]) => z > 2200))
  assert.ok(depot.rings[0].some(([x, z]) => Math.abs(x - 1708.32) < 1 && Math.abs(z - 2248.84) < 1))
})

test('new boarding areas on the outer streets remain clear of illustrative trees', () => {
  const outer = transit.stops.filter((s) => s.x > 2400 || s.z > 3100)
  assert.ok(outer.length > 0)
  for (const s of outer) assert.equal(clearForVergeTree(s.x, s.z), false)
})
