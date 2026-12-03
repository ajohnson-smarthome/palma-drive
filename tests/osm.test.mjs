import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import {
  containsPoint,
  initialPosition,
  nearestStreet,
  roadsidePoint,
  vitebskStart,
} from '../src/osm.ts'

const base = new URL('../public/maps/vitebsk/', import.meta.url)
const index = JSON.parse(readFileSync(new URL('index.json', base), 'utf8'))
const tile = (key) =>
  JSON.parse(
    gunzipSync(
      readFileSync(new URL('tiles/' + key + '.json.gz', base)),
    ).toString(),
  )

test('start on Stroiteley faces the Chkalova junction in a westbound lane', () => {
  const { x, z, street } = vitebskStart
  const key = Math.floor(x / index.tileSize) + '_' + Math.floor(z / index.tileSize)
  const { roads } = tile(key)
  const start = initialPosition({ roads }, x, z, street)
  const road = nearestStreet(
    roads.filter((r) => r.name === 'проспект Строителей'),
    start.x,
    start.z,
  )
  assert.ok(road.distance < road.road.width / 2)
  assert.ok(road.distance > 1)
  assert.ok(Math.sin(start.heading) < -0.9)
  assert.ok(containsPoint(index.boundary, start.x, start.z))
  assert.ok(
    Math.sin(start.heading) * road.dx - Math.cos(start.heading) * road.dz >
      0.99,
  )
})

test('the detached northern district has streets and its own reachable start', () => {
  const island = index.streets.find(
    (s) => s.name === '1-я Лесная улица' && s.points[0][1] < -10000,
  )
  assert.ok(island)
  const [x, z] = island.points[Math.floor(island.points.length / 2)]
  const key =
    Math.floor(x / index.tileSize) + '_' + Math.floor(z / index.tileSize)
  const start = initialPosition(tile(key), x, z, island.name)
  assert.ok(containsPoint(index.boundary, start.x, start.z))
  assert.ok(Math.hypot(start.x, start.z) > 7000)
})

test('traffic signals at the Kirova junction stay outside each intersecting carriageway', () => {
  const district = tile('-3_-2')
  const marker = district.markers.find(
    (m) =>
      m.type === 'traffic_signals' &&
      Math.hypot(m.p[0] + 1358.14, m.p[1] + 743.11) < 0.1,
  )
  assert.ok(marker)
  const post = roadsidePoint(
    marker,
    district.roads,
    district.buildings.map((b) => b.rings),
    index.tileSize,
  )
  assert.ok(post)
  for (const road of district.roads)
    assert.ok(nearestStreet([road], ...post).distance >= road.width / 2 + 0.59)
})
