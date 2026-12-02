import * as THREE from 'three'
import RAPIER from '@dimforge/rapier3d-compat'
import { Vehicle, STEP } from './vehicle'
import { createCity, spawn, streetName } from './city'
import { createSedan } from './car'
import { addScenery } from './sky'
import { makeMap } from './map'
import { ChaseCamera } from './camera'
import './style.css'

const element = <T extends HTMLElement>(id: string) =>
  document.getElementById(id) as T
const overlay = element('overlay'),
  resume = element<HTMLButtonElement>('resume')
const view = element<HTMLCanvasElement>('view'),
  pause = element<HTMLButtonElement>('pause')
const title = element('dialog-title'),
  subtitle = element('dialog-text')

async function start() {
  await RAPIER.init()
  const renderer = new THREE.WebGLRenderer({
    canvas: view,
    antialias: true,
    powerPreference: 'high-performance',
  })
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = THREE.PCFSoftShadowMap
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  renderer.toneMappingExposure = 1.0
  const scene = new THREE.Scene(),
    followSun = addScenery(scene, renderer)
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 })
  world.timestep = STEP
  const city = createCity(scene, world),
    car = new Vehicle(world, spawn),
    sedan = createSedan()
  scene.add(sedan.root)
  const camera = new ChaseCamera(),
    drawMap = makeMap(element<HTMLCanvasElement>('map'), city.panels)
  const speedText = element('speed'),
    gearText = element('gear'),
    stateText = element('drive-state'),
    streetText = element('street')
  const ticks = document.querySelector<HTMLElement>('.ticks')!
  const oldPosition = new THREE.Vector3(),
    oldRotation = new THREE.Quaternion()
  const input = { gas: false, brake: false, turn: 0, handbrake: false }
  const codes = new Set<string>(),
    driving = [
      'KeyW',
      'KeyS',
      'KeyA',
      'KeyD',
      'ArrowUp',
      'ArrowDown',
      'ArrowLeft',
      'ArrowRight',
      'Space',
      'KeyR',
    ]
  let paused = false,
    windowInactive = false,
    last = 0,
    accumulator = 0,
    snap = true,
    lastHUD = -1
  function resize() {
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.6))
    renderer.setSize(window.innerWidth, window.innerHeight, false)
    camera.view.aspect = window.innerWidth / window.innerHeight
    camera.view.updateProjectionMatrix()
  }
  resize()
  window.addEventListener('resize', resize)
  function rememberPose() {
    oldPosition.copy(car.body.translation())
    oldRotation.copy(car.body.rotation())
  }
  function restart() {
    codes.clear()
    accumulator = 0
    car.reset()
    rememberPose()
    snap = true
    lastHUD = -1
  }
  function clearInput() {
    codes.clear()
    accumulator = 0
    last = 0
  }
  function setPause(value: boolean) {
    paused = value
    clearInput()
    overlay.hidden = !value
    if (value) {
      title.textContent = 'Заезд на паузе'
      subtitle.textContent = streetText.textContent
      resume.hidden = false
      resume.focus()
    } else {
      resume.blur()
      pause.blur()
    }
  }
  window.addEventListener('keydown', (event) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return
    if (event.code === 'Escape') {
      event.preventDefault()
      if (!event.repeat) setPause(!paused)
      return
    }
    if (paused || !driving.includes(event.code)) return
    event.preventDefault()
    if (event.code === 'KeyR') {
      if (!event.repeat) restart()
      return
    }
    codes.add(event.code)
  })
  window.addEventListener('keyup', (event) => codes.delete(event.code))
  window.addEventListener('blur', () => {
    windowInactive = true
    clearInput()
  })
  window.addEventListener('focus', () => {
    windowInactive = false
    clearInput()
  })
  document.addEventListener('visibilitychange', clearInput)
  pause.addEventListener('click', () => setPause(true))
  resume.addEventListener('click', () => setPause(false))
  view.addEventListener('webglcontextlost', (event) => {
    event.preventDefault()
    setPause(true)
    title.textContent = 'Графика приостановлена'
    subtitle.textContent = 'Восстанавливаем изображение…'
    resume.hidden = true
  })
  view.addEventListener('webglcontextrestored', () => window.location.reload())
  for (let i = 0; i < 60; i++) {
    car.step(input)
    world.step()
  }
  rememberPose()
  overlay.hidden = true
  function frame(time: number) {
    requestAnimationFrame(frame)
    if (document.hidden || paused || windowInactive) return
    const dt = last ? Math.min((time - last) / 1000, 0.1) : 0
    last = time
    accumulator += dt
    input.gas = codes.has('KeyW') || codes.has('ArrowUp')
    input.brake = codes.has('KeyS') || codes.has('ArrowDown')
    input.turn =
      Number(codes.has('KeyD') || codes.has('ArrowRight')) -
      Number(codes.has('KeyA') || codes.has('ArrowLeft'))
    input.handbrake = codes.has('Space')
    while (accumulator >= STEP) {
      rememberPose()
      car.step(input)
      world.step()
      accumulator -= STEP
    }
    if (car.body.translation().y < -5) restart()
    sedan.sync(car)
    sedan.root.position.lerp(oldPosition, 1 - accumulator / STEP)
    sedan.root.quaternion.slerp(oldRotation, 1 - accumulator / STEP)
    const pos = sedan.root.position
    camera.update(world, car, pos, dt, snap)
    snap = false
    followSun(pos.x, pos.z)
    if (lastHUD < 0 || time - lastHUD >= 65) {
      const vel = car.body.linvel(),
        speed = Math.round(Math.hypot(vel.x, vel.z) * 3.6)
      speedText.textContent = String(speed)
      gearText.textContent = speed < 1 ? 'N' : car.reversing ? 'R' : 'D'
      stateText.textContent = input.handbrake
        ? 'Ручник'
        : speed < 1
          ? 'Стоянка'
          : car.reversing
            ? 'Задний ход'
            : car.braking
              ? 'Торможение'
              : 'Движение'
      streetText.textContent = streetName(pos.x, pos.z)
      ticks.style.setProperty('--fill', Math.min(100, 4 + speed * 0.7) + '%')
      drawMap(pos.x, pos.z, car.heading())
      lastHUD = time
    }
    renderer.render(scene, camera.view)
  }
  requestAnimationFrame(frame)
}
start().catch((error) => {
  console.error(error)
  overlay.hidden = false
  title.textContent = 'Не удалось открыть город'
  subtitle.textContent =
    'Включи аппаратное ускорение в браузере и обнови страницу.'
})
