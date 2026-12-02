import assert from 'node:assert/strict'
import test from 'node:test'
import { locateStreet, pickStreet } from '../src/navigation.ts'

function road(id, name, points, width = 8, type = 'residential') {
  return { id, name, points, width, type, lanes: 2, oneway: 'no' }
}
const east = road(1, 'улица Правды', [
  [-50, 0],
  [50, 0],
])
const north = road(2, 'улица Гагарина', [
  [0, 50],
  [0, -50],
])

test('a map click snaps to a named road segment within its zoom-dependent tolerance', () => {
  const selected = pickStreet([east, north], 3, -28, 4)
  assert.deepEqual(selected, { name: north.name, x: 0, z: -28 })
  assert.equal(pickStreet([east, north], 26, 26, 10), undefined)
  assert.deepEqual(pickStreet([east], 53, 1, 5), { name: east.name, x: 50, z: 0 })
  assert.equal(
    pickStreet(
      [
        road(3, undefined, [
          [3, -25],
          [3, -32],
        ]),
      ],
      3,
      -28,
      10,
    ),
    undefined,
  )
})

test('a junction keeps the present street until the turn aligns with the crossing street', () => {
  assert.equal(locateStreet([east, north], 0, 0, Math.PI / 2).road, east)
  assert.equal(locateStreet([north, east], 0, 0, Math.PI / 4, east).road, east)
  assert.equal(locateStreet([east, north], 0, -3, 0, east).road, north)
  assert.equal(locateStreet([east, north], 0, -8, Math.PI).road, north)
})

test('a nearby parallel street is selected when driving on its carriageway', () => {
  const side = road(
    3,
    'Горный переулок',
    [
      [-50, 9],
      [50, 9],
    ],
    5,
  )
  assert.equal(locateStreet([side, east], 6, 8.3, Math.PI / 2, east).road, side)
})

test('an access drive and an off-road position keep their nearby named street as context', () => {
  const drive = road(
    4,
    undefined,
    [
      [0, 5],
      [0, 40],
    ],
    4,
    'service',
  )
  const onDrive = locateStreet([east, drive], 1, 18, 0)
  assert.equal(onDrive.title, 'Дворовый проезд')
  assert.match(onDrive.detail, /улица Правды/)
  const lawn = locateStreet([east, drive], 16, 25, 0)
  assert.equal(lawn.title, 'Вне проезжей части')
  assert.match(lawn.detail, /улица Правды/)
  assert.equal(locateStreet([], 0, 0, 0).detail, '')
})
