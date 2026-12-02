import * as THREE from 'three'
import RAPIER from '@dimforge/rapier3d-compat'
import type { Vehicle } from './vehicle'

export class ChaseCamera {
  readonly view = new THREE.PerspectiveCamera(61, 1, 0.12, 580)
  private yaw = 0
  private distance = 8.4
  private pivot = new THREE.Vector3()
  private direction = new THREE.Vector3()
  private look = new THREE.Vector3()
  private ray = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 1 })

  update(
    world: RAPIER.World,
    car: Vehicle,
    pos: THREE.Vector3,
    dt: number,
    snap = false,
  ) {
    const heading = car.heading(),
      speed = Math.abs(car.forwardSpeed())
    const diff = Math.atan2(
      Math.sin(heading - this.yaw),
      Math.cos(heading - this.yaw),
    )
    this.yaw = snap ? heading : this.yaw + diff * (1 - Math.exp(-5.8 * dt))
    const dx = Math.sin(this.yaw),
      dz = -Math.cos(this.yaw)
    this.pivot.copy(pos)
    this.pivot.y += 0.85
    this.direction
      .set(-dx, 0.345 + Math.min(speed, 40) * 0.0013, -dz)
      .normalize()
    const wanted = 8.15 + Math.min(speed, 40) * 0.046
    Object.assign(this.ray.origin, this.pivot)
    Object.assign(this.ray.dir, this.direction)
    const hit = world.castRay(
      this.ray,
      wanted,
      true,
      undefined,
      undefined,
      undefined,
      car.body,
    )
    const allowed = hit ? Math.max(0.15, hit.timeOfImpact - 0.36) : wanted
    this.distance =
      snap || allowed < this.distance
        ? allowed
        : THREE.MathUtils.lerp(this.distance, allowed, 1 - Math.exp(-3.8 * dt))
    this.view.position
      .copy(this.pivot)
      .addScaledVector(this.direction, this.distance)
    this.look.set(pos.x + dx * 3.1, pos.y + 1.03, pos.z + dz * 3.1)
    this.view.lookAt(this.look)
  }
}
