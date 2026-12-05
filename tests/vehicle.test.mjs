import assert from 'node:assert/strict'
import test from 'node:test'
import RAPIER from '@dimforge/rapier3d-compat'
import { Vector3 } from 'three'
import { spawn } from '../src/city.ts'
import { ChaseCamera } from '../src/camera.ts'
import { Vehicle, STEP } from '../src/vehicle.ts'

await RAPIER.init()
const idle = { gas: false, brake: false, turn: 0, handbrake: false }
function fixture(t, position = { x: 0, y: 0.8, z: 0 }) {
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 })
  t.after(() => world.free())
  world.timestep = STEP
  world.createCollider(
    RAPIER.ColliderDesc.cuboid(500, 1, 4000).setTranslation(0, -1, 0),
  )
  const car = new Vehicle(world, position)
  function drive(frames, input = {}) {
    for (let i = 0; i < frames; ++i) {
      car.step({ ...idle, ...input })
      world.step()
    }
  }
  drive(90)
  return { car, drive, world }
}

test('positive gas travels nose first, then brakes before reversing', (t) => {
  const { car, drive } = fixture(t)
  drive(150, { gas: true })
  assert.ok(car.body.translation().z < -12)
  assert.ok(car.forwardSpeed() > 10)
  const before = car.forwardSpeed()
  drive(12, { brake: true })
  assert.ok(car.forwardSpeed() < before && car.forwardSpeed() > 0)
  drive(230, { brake: true })
  assert.ok(car.forwardSpeed() < -2)
  drive(180, { gas: true })
  assert.ok(car.forwardSpeed() > 1)
  car.reset()
  assert.deepEqual({ ...car.body.linvel() }, { x: 0, y: 0, z: 0 })
  assert.equal(car.body.translation().z, 0)
})

test('full throttle reaches 100 km/h within three seconds from rest', (t) => {
  const { car, drive } = fixture(t)
  drive(3 / STEP, { gas: true })
  assert.ok(car.forwardSpeed() * 3.6 >= 100)
})

test('on a long straight full throttle reaches and holds 300 km/h by distance travelled', (t) => {
  const { car, drive } = fixture(t)
  for (let second = 1; second <= 35; second++) {
    const start = car.body.translation()
    drive(1 / STEP, { gas: true })
    const end = car.body.translation()
    const kmh = Math.hypot(end.x - start.x, end.z - start.z) * 3.6
    assert.ok(kmh < 300.5, `exceeded the limit at ${kmh} km/h`)
    if (second >= 25) assert.equal(Math.round(kmh), 300)
  }
})

test('right steer changes heading and the rear steps out with the handbrake', (t) => {
  function corner(handbrake) {
    const { car, drive } = fixture(t)
    drive(150, { gas: true })
    drive(25, { turn: 1, handbrake })
    const velocity = car.body.linvel()
    const heading = car.heading()
    const slip = Math.abs(Math.atan2(velocity.x, -velocity.z) - heading)
    return { heading, slip }
  }
  const regular = corner(false)
  const sliding = corner(true)
  assert.ok(regular.heading > 0.02)
  assert.ok(
    sliding.slip > regular.slip + 0.025,
    JSON.stringify({ regular, sliding }),
  )
})

test('suspension climbs a low curb and the chassis stays outside a wall', (t) => {
  const { car, drive, world } = fixture(t)
  world.createCollider(
    RAPIER.ColliderDesc.cuboid(1, 0.08, 8).setTranslation(1.15, 0, -14),
  )
  world.createCollider(
    RAPIER.ColliderDesc.cuboid(8, 2, 0.5).setTranslation(0, 2, -30),
  )
  drive(94, { gas: true })
  assert.ok(Math.abs(car.body.rotation().z) > 0.003)
  drive(190, { gas: true })
  assert.ok(car.body.translation().z > -30 && car.body.translation().z < -25)
})

test('the district reset gives all four wheels traction on the first step', (t) => {
  const { car, drive } = fixture(t, spawn)
  drive(60, { gas: true })
  car.reset()
  drive(1, { gas: true })
  for (let i = 0; i < 4; i++) assert.ok(car.wheels.wheelIsInContact(i))
  assert.ok(car.forwardSpeed() > 0)
})

test('the chase camera moves in front of an intervening wall', (t) => {
  const { car, world, drive } = fixture(t, spawn)
  const camera = new ChaseCamera()
  const position = new Vector3().copy(car.body.translation())
  camera.update(world, car, position, STEP, true)
  assert.ok(camera.view.position.z > spawn.z + 6)
  world.createCollider(
    RAPIER.ColliderDesc.cuboid(4, 4, 0.25).setTranslation(
      spawn.x,
      3,
      spawn.z + 3,
    ),
  )
  drive(1)
  camera.update(world, car, position, STEP)
  assert.ok(camera.view.position.z < spawn.z + 2.75)
  assert.ok(camera.view.position.z > spawn.z)
})
