import assert from 'node:assert/strict'
import test from 'node:test'
import RAPIER from '@dimforge/rapier3d-compat'
import { DriveClock } from '../src/driveClock.ts'
import { STEP, Vehicle } from '../src/vehicle.ts'

await RAPIER.init()
const coast = { gas: false, brake: false, turn: 0, handbrake: false }

for (const fps of [144, 60, 5, 2]) {
  test(`60 km/h covers 166.67 metres in ten seconds at ${fps} FPS`, (t) => {
    const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 })
    t.after(() => world.free())
    world.timestep = STEP
    world.createCollider(RAPIER.ColliderDesc.cuboid(260, 1, 260).setTranslation(0, -1, 0))
    const car = new Vehicle(world, { x: 0, y: 0.55, z: 0 })
    for (let i = 0; i < 60; i++) {
      car.step(coast)
      world.step()
    }
    // Disable drag so the calibration speed stays constant along the straight.
    car.body.setLinearDamping(0)
    car.body.setLinvel({ x: 0, y: 0, z: -60 / 3.6 }, true)
    const startZ = car.body.translation().z

    const clock = new DriveClock(STEP)
    for (let frame = 0; frame <= 10 * fps; frame++) {
      const { steps } = clock.advance(1000 + frame * 1000 / fps)
      for (let i = 0; i < steps; i++) {
        car.step(coast)
        world.step()
      }
    }
    const meters = startZ - car.body.translation().z
    assert.ok(Math.abs(car.forwardSpeed() * 3.6 - 60) < 0.01)
    assert.ok(Math.abs(meters - 166.67) < 0.02, `travelled ${meters} m`)
  })
}

test('resuming starts a fresh interval and excludes time spent inactive', () => {
  const clock = new DriveClock(STEP)
  clock.advance(1000)
  const beforePause = clock.advance(1025)
  assert.equal(beforePause.steps, 1)
  assert.ok(Math.abs(beforePause.alpha - 0.5) < 1e-8)
  clock.reset()
  assert.deepEqual(clock.advance(61025), { steps: 0, alpha: 0, delta: 0, interrupted: false })
  assert.equal(clock.advance(61125).steps, 6)
})

test('a suspended browser requests a pause before any catch-up physics runs', () => {
  const clock = new DriveClock(STEP)
  clock.advance(1000)
  assert.equal(clock.advance(3000).steps, 120)
  const afterSleep = clock.advance(183000)
  assert.equal(afterSleep.steps, 0)
  assert.equal(afterSleep.interrupted, true)
  assert.equal(clock.advance(183500).steps, 0)
})
