import { groundHeight } from './routeTerrain'
import * as THREE from 'three'
import RAPIER from '@dimforge/rapier3d-compat'
import { Vehicle, STEP, TOP_SPEED_KMH } from './vehicle'
import { DriveClock } from './driveClock'
import { createCity, spawn as coastalSpawn, streetName } from './city'
import { initialPosition, containsPoint, vitebskStart } from './osm'
import { CityStream, loadIndex } from './cityStream'
import { createNavigation } from './navigation'
import { carReflections } from './carReflections'
import { createSedan } from './car'
import { addScenery } from './sky'
import { makeMap } from './map'
import { ChaseCamera } from './camera'
import './style.css'
import './navigation.css'

const element = <T extends HTMLElement>(id: string) =>
  document.getElementById(id) as T
const overlay = element('overlay'),
  resume = element<HTMLButtonElement>('resume')
const view = element<HTMLCanvasElement>('view'),
  pause = element<HTMLButtonElement>('pause')
const title = element('dialog-title'),
  subtitle = element('dialog-text')

async function start() {
  const coastal = new URLSearchParams(location.search).get('map') === 'palma'
  const [, index] = await Promise.all([
    RAPIER.init(),
    coastal ? null : loadIndex(),
  ])
  element('attribution').hidden = coastal
  element('district').textContent = coastal
    ? 'Свободная езда'
    : 'Витебск · Свободная езда'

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
    followSun = await addScenery(scene, coastal)
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 })
  world.timestep = STEP
  const mapCanvas = element<HTMLCanvasElement>('map')
  const city = index ? new CityStream(scene, world, index) : null
  const { x, z, street } = vitebskStart
  await city?.prime(x, z)
  const drawCoastalMap = city
    ? null
    : makeMap(mapCanvas, createCity(scene, world).panels)
  let spawn = city
    ? initialPosition({ roads: city.roads }, x, z, street)
    : { ...coastalSpawn, heading: 0 }
  const car = new Vehicle(world, spawn, spawn.heading),
    sedan = createSedan()
  scene.add(sedan.root, sedan.contact)
  const camera = new ChaseCamera()
  const reflectCity = carReflections(renderer, scene, sedan.root, sedan.finishes)
  let previousSafe = { ...spawn },
    latestSafe = { ...spawn }
  let mapNotice = '',
    noticeUntil = 0
  const speedText = element('speed'),
    tripText = element('trip'),
    gearText = element('gear'),
    stateText = element('drive-state'),
    streetText = element('street')
  const ticks = document.querySelector<HTMLElement>('.ticks')!
  const oldPosition = new THREE.Vector3(),
    oldRotation = new THREE.Quaternion()
  const clock = new DriveClock(STEP)
  const distanceFormat = new Intl.NumberFormat('ru-RU', {
    maximumFractionDigits: 0,
  })
  let tripMeters = 0
  let speedKmh = 0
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
    snap = true,
    lastHUD = -1
  let selectingStart = false
  async function startAtStreet(x: number, z: number, street: string) {
    if (!city || !index || selectingStart) return
    selectingStart = true
    try {
      await city.prime(x, z)
      const start = initialPosition({ roads: city.roads }, x, z, street)
      if (
        !containsPoint(index.boundary, start.x, start.z) ||
        city.waterAt(start.x, start.z)
      )
        throw new Error('Выбери точку чуть дальше от края дороги')
      // Newly streamed geometry may not have reached Rapier's broad phase while the map is open.
      const hull = new RAPIER.Cuboid(0.91, 0.36, 2.17)
      const center = { x: start.x, y: start.y + 0.405, z: start.z }
      const rotation = {
        x: 0,
        y: -Math.sin(start.heading / 2),
        z: 0,
        w: Math.cos(start.heading / 2),
      }
      let wall = false
      world.forEachCollider((collider) => {
        if (!wall && collider.parent()?.handle !== car.body.handle)
          wall = collider.intersectsShape(hull, center, rotation)
      })
      if (wall) throw new Error('Место занято. Выбери другую точку на улице')
      if (navigation?.isOpen) {
        spawn = start
        restart()
        mapNotice = ''
        noticeUntil = 0
      }
    } finally {
      selectingStart = false
    }
  }
  const navigation = index
    ? createNavigation(index, mapCanvas, {
        onOpenChange: clearInput,
        canOpen: () => !paused,
        onStartAt: startAtStreet,
      })
    : null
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
  function restart(recovery?: typeof spawn) {
    codes.clear()
    clock.reset()
    if (!recovery) tripMeters = 0
    speedKmh = 0
    const position = recovery ?? spawn
    car.reset(position, position.heading)
    latestSafe = previousSafe = { ...position }
    rememberPose()
    snap = true
    lastHUD = -1
  }
  function clearInput() {
    codes.clear()
    clock.reset()
    rememberPose()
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
    if (navigation?.handleKey(event)) return
    if (navigation?.isOpen) return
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
    if (
      document.hidden ||
      paused ||
      windowInactive ||
      selectingStart ||
      navigation?.isOpen
    )
      return
    const startPosition = car.body.translation()
    if (city && !city.update(startPosition.x, startPosition.z)) {
      clock.reset()
      rememberPose()
      streetText.textContent = 'Загрузка квартала…'
      return
    }
    const { steps, alpha, delta, interrupted } = clock.advance(time)
    if (interrupted) {
      setPause(true)
      subtitle.textContent = 'Браузер возобновил работу после перерыва.'
      return
    }
    input.gas = codes.has('KeyW') || codes.has('ArrowUp')
    input.brake = codes.has('KeyS') || codes.has('ArrowDown')
    input.turn =
      Number(codes.has('KeyD') || codes.has('ArrowRight')) -
      Number(codes.has('KeyA') || codes.has('ArrowLeft'))
    input.handbrake = codes.has('Space')
    for (let i = 0; i < steps; i++) {
      rememberPose()
      car.step(input)
      world.step()
      const position = car.body.translation()
      const traveled = Math.hypot(
        position.x - oldPosition.x,
        position.z - oldPosition.z,
        city ? groundHeight(position.x,position.z)-groundHeight(oldPosition.x,oldPosition.z) : 0,
      )
      tripMeters += traveled
      speedKmh = (traveled / STEP) * 3.6
    }
    const bodyPosition = car.body.translation()
    if (index && city) {
      const inWater = city.waterAt(bodyPosition.x, bodyPosition.z)
      if (
        inWater ||
        !containsPoint(index.boundary, bodyPosition.x, bodyPosition.z)
      ) {
        restart({ ...previousSafe, heading: previousSafe.heading + Math.PI })
        mapNotice = inWater
          ? 'Водоём · возврат на сушу'
          : 'Граница Витебска · разворот'
        noticeUntil = time + 3200
      } else if (
        Math.hypot(
          bodyPosition.x - latestSafe.x,
          bodyPosition.z - latestSafe.z,
        ) > 15
      ) {
        previousSafe = latestSafe
        latestSafe = {
          x: bodyPosition.x,
          y: bodyPosition.y,
          z: bodyPosition.z,
          heading: car.heading(),
        }
      }
    }
    if (bodyPosition.y < (city ? groundHeight(bodyPosition.x,bodyPosition.z) : 0) - 5) restart()
    sedan.sync(car)
    sedan.root.position.lerp(oldPosition, 1 - alpha)
    sedan.root.quaternion.slerp(oldRotation, 1 - alpha)
    const pos = sedan.root.position
    const groundY = city ? groundHeight(pos.x,pos.z) : 0
    sedan.groundShadow(groundY,city ? groundHeight : undefined)
    camera.update(world, car, pos, delta, snap)
    snap = false
    followSun(pos.x, pos.z, groundY)
    if (lastHUD < 0 || time - lastHUD >= 65) {
      const speed = Math.round(speedKmh)
      speedText.textContent = String(speed)
      tripText.textContent = distanceFormat.format(tripMeters) + ' м'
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
      ticks.style.setProperty('--fill', Math.min(100, 4 + (speed / TOP_SPEED_KMH) * 96) + '%')
      if (navigation && city)
        navigation.update(
          pos.x,
          pos.z,
          car.heading(),
          city.roads,
          time < noticeUntil ? mapNotice : undefined,
        )
      else {
        streetText.textContent = streetName(pos.x, pos.z)
        drawCoastalMap?.(pos.x, pos.z, car.heading())
      }
      lastHUD = time
    }
    renderer.render(scene, camera.view)
    reflectCity()
  }
  requestAnimationFrame(frame)
}
start().catch((error) => {
  console.error(error)
  overlay.hidden = false
  title.textContent = 'Не удалось открыть город'
  subtitle.textContent =
    error instanceof Error && error.message.includes('данные карты')
      ? error.message
      : 'Проверь загрузку карты и аппаратное ускорение браузера, затем обнови страницу.'
})
