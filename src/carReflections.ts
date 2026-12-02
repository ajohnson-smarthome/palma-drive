import * as THREE from 'three'

export function carReflections(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  car: THREE.Group,
  finishes: THREE.MeshStandardMaterial[],
) {
  const target = new THREE.WebGLCubeRenderTarget(64, {
    type: THREE.HalfFloatType,
  })
  const camera = new THREE.CubeCamera(0.4, 145, target)
  camera.coordinateSystem = renderer.coordinateSystem
  camera.updateCoordinateSystem()
  let face = 6,
    ready = false
  return () => {
    if (face === 6) {
      if (ready && camera.position.distanceToSquared(car.position) < 55 * 55)
        return
      camera.position.copy(car.position)
      camera.position.y += 0.65
      camera.updateMatrixWorld()
      face = 0
    }
    // Update one side per frame. Keep the previous filtered reflection until all six are ready.
    const previous = renderer.getRenderTarget(),
      shadows = renderer.shadowMap.autoUpdate
    try {
      renderer.shadowMap.autoUpdate = false
      car.visible = false
      renderer.setRenderTarget(target, face)
      renderer.render(scene, camera.children[face] as THREE.PerspectiveCamera)
    } finally {
      renderer.setRenderTarget(previous)
      car.visible = true
      renderer.shadowMap.autoUpdate = shadows
    }
    if (++face === 6) {
      target.texture.needsPMREMUpdate = true
      if (!ready) {
        for (const material of finishes) {
          material.envMap = target.texture
          material.needsUpdate = true
        }
        ready = true
      }
    }
  }
}
