import RAPIER from '@dimforge/rapier3d-compat'

export const STEP = 1 / 60
export const TOP_SPEED_KMH = 300
const TOP_SPEED_MPS = TOP_SPEED_KMH / 3.6
export const WHEEL_RADIUS = 0.355
export const MOUNT_Y = 0.16
export const WHEELS = [
  { x: -0.89, z: -1.47 },
  { x: 0.89, z: -1.47 },
  { x: -0.89, z: 1.38 },
  { x: 0.89, z: 1.38 },
]
export interface Controls {
  gas: boolean
  brake: boolean
  turn: number
  handbrake: boolean
}
export interface Point {
  x: number
  y: number
  z: number
}

export class Vehicle {
  readonly body: RAPIER.RigidBody
  readonly wheels: RAPIER.DynamicRayCastVehicleController
  readonly spawn: Point
  private readonly startRotation: { x: number; y: number; z: number; w: number }
  steer = 0
  braking = false
  reversing = false
  private rearGrip = 1

  constructor(world: RAPIER.World, spawn: Point, heading = 0) {
    this.spawn = { ...spawn }
    this.startRotation = {
      x: 0,
      y: -Math.sin(heading / 2),
      z: 0,
      w: Math.cos(heading / 2),
    }
    this.body = world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(spawn.x, spawn.y, spawn.z)
        .setRotation(this.startRotation)
        .setCanSleep(false)
        .setCcdEnabled(true)
        .setAngularDamping(0.65)
        .setLinearDamping(0.12),
    )
    const chassis = RAPIER.ColliderDesc.roundCuboid(0.92, 0.24, 2.17, 0.09)
      .setTranslation(0, 0.13, 0)
      .setFriction(0.45)
      .setMassProperties(
        1320,
        { x: 0, y: -0.28, z: 0 },
        { x: 2100, y: 2500, z: 690 },
        { x: 0, y: 0, z: 0, w: 1 },
      )
    world.createCollider(chassis, this.body)
    world.createCollider(
      RAPIER.ColliderDesc.roundCuboid(0.71, 0.25, 0.91, 0.08)
        .setTranslation(0, 0.64, 0.04)
        .setDensity(0),
      this.body,
    )
    this.wheels = world.createVehicleController(this.body)
    this.wheels.indexUpAxis = 1
    this.wheels.setIndexForwardAxis = 2
    for (const [i, wheel] of WHEELS.entries()) {
      this.wheels.addWheel(
        { ...wheel, y: MOUNT_Y },
        { x: 0, y: -1, z: 0 },
        { x: 1, y: 0, z: 0 },
        0.38,
        WHEEL_RADIUS,
      )
      this.wheels.setWheelSuspensionStiffness(i, 36)
      this.wheels.setWheelSuspensionCompression(i, 4.5)
      this.wheels.setWheelSuspensionRelaxation(i, 5.4)
      this.wheels.setWheelMaxSuspensionTravel(i, 0.2)
      this.wheels.setWheelMaxSuspensionForce(i, 22000)
      this.wheels.setWheelFrictionSlip(i, 2.45)
    }
  }

  heading() {
    const q = this.body.rotation()
    return Math.atan2(
      -2 * (q.x * q.z + q.w * q.y),
      1 - 2 * (q.x * q.x + q.y * q.y),
    )
  }

  forwardSpeed() {
    const velocity = this.body.linvel()
    const heading = this.heading()
    return velocity.x * Math.sin(heading) - velocity.z * Math.cos(heading)
  }

  step(input: Controls) {
    const speed = this.forwardSpeed()
    const demand = Number(input.gas) - Number(input.brake)
    const opposing = demand * speed < -0.55
    const desiredSteer = -input.turn * (0.16 + 0.41 / (1 + Math.abs(speed) / 9))
    this.steer += (desiredSteer - this.steer) * (input.turn ? 0.16 : 0.23)
    this.rearGrip +=
      ((input.handbrake ? 0.105 : 1) - this.rearGrip) *
      (input.handbrake ? 0.32 : 0.065)
    let thrust = 0
    if (!opposing && demand > 0) {
      const velocity = this.body.linvel()
      const roadSpeed = Math.hypot(velocity.x, velocity.y, velocity.z)
      const engineForce = 20000 - 5000 * (roadSpeed / TOP_SPEED_MPS) ** 2
      // Limit the wheel impulse to the speed the car can still gain this step.
      const forceToLimit = this.body.mass() * (TOP_SPEED_MPS - roadSpeed) / STEP
      thrust = Math.max(0, Math.min(engineForce, forceToLimit))
    } else if (!opposing && demand < 0) {
      thrust = -5700 * Math.max(0, 1 - Math.abs(speed) / 10)
    }
    this.braking = opposing || input.handbrake || (input.gas && input.brake)
    this.reversing = speed < -0.55
    const serviceBrake = opposing || (input.gas && input.brake) ? 68 : 0
    const parkingBrake = !demand && Math.abs(speed) < 0.35 ? 8 : 0
    for (let i = 0; i < 4; i++) {
      const rear = i >= 2
      this.wheels.setWheelSteering(i, rear ? 0 : this.steer)
      this.wheels.setWheelEngineForce(i, thrust * (rear ? 0.3 : 0.2))
      this.wheels.setWheelBrake(
        i,
        Math.max(serviceBrake, parkingBrake, rear && input.handbrake ? 100 : 0),
      )
      this.wheels.setWheelSideFrictionStiffness(i, rear ? this.rearGrip : 1)
      this.wheels.setWheelFrictionSlip(
        i,
        rear ? 0.65 + 1.8 * this.rearGrip : 2.45,
      )
    }
    this.wheels.updateVehicle(STEP, RAPIER.QueryFilterFlags.EXCLUDE_DYNAMIC)
  }

  reset(position: Point = this.spawn, heading?: number) {
    const zero = { x: 0, y: 0, z: 0 }
    this.body.setTranslation(position, true)
    this.body.setRotation(
      heading === undefined
        ? this.startRotation
        : { ...zero, y: -Math.sin(heading / 2), w: Math.cos(heading / 2) },
      true,
    )
    this.body.setLinvel(zero, true)
    this.body.setAngvel(zero, true)
    this.steer = 0
    this.rearGrip = 1
    this.braking = this.reversing = false
  }
}
