import transit from './data/route-transit.json' with {type:'json'}
import { routeBounds } from './routeTerrain.ts'
import type { Rings, Road, XZ } from './osm'

interface StreetLine {
  name?: string
  type?: string
  points: XZ[]
}
export interface NavigationIndex {
  boundary: Rings[]
  water?: Rings[]
  streets: StreetLine[]
  places?: { name: string; point: XZ }[]
  tileSize: number
  tiles: string[]
}

interface Bounds {
  left: number
  right: number
  top: number
  bottom: number
}
const boundsCache = new WeakMap<XZ[], Bounds>()
function bounds(points: XZ[]): Bounds {
  const cached = boundsCache.get(points)
  if (cached) return cached
  const box = { left: Infinity, right: -Infinity, top: Infinity, bottom: -Infinity }
  for (const [x, z] of points) {
    box.left = Math.min(box.left, x)
    box.right = Math.max(box.right, x)
    box.top = Math.min(box.top, z)
    box.bottom = Math.max(box.bottom, z)
  }
  boundsCache.set(points, box)
  return box
}
function overlaps(a: Bounds, b: Bounds) {
  return a.left <= b.right && a.right >= b.left && a.top <= b.bottom && a.bottom >= b.top
}
function sameStreet(a: Road | undefined, b: Road) {
  return a?.id === b.id || Boolean(a?.name && a.name === b.name)
}

interface MapPoint {
  x: number
  z: number
  name: string
}
function fractionAlong(
  x: number,
  z: number,
  ax: number,
  az: number,
  dx: number,
  dz: number,
  length2: number,
) {
  return Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / length2))
}
export function pickStreet(streets: StreetLine[], x: number, z: number, radius: number) {
  let selection: MapPoint | undefined
  for (const road of streets) {
    if (!road.name) continue
    const b = bounds(road.points)
    if (x + radius < b.left || x - radius > b.right || z + radius < b.top || z - radius > b.bottom)
      continue
    for (let i = 1; i < road.points.length; i++) {
      const [ax, az] = road.points[i - 1],
        [bx, bz] = road.points[i]
      const dx = bx - ax,
        dz = bz - az,
        length2 = dx * dx + dz * dz
      if (!length2) continue
      const t = fractionAlong(x, z, ax, az, dx, dz, length2),
        px = ax + t * dx,
        pz = az + t * dz
      const distance = Math.hypot(x - px, z - pz)
      if (distance <= radius) {
        selection = { x: px, z: pz, name: road.name }
        radius = distance
      }
    }
  }
  return selection
}

const unnamed: Record<string, string> = {
  service: 'Дворовый проезд',
  track: 'Грунтовая дорога',
  living_street: 'Жилая зона',
  motorway_link: 'Съезд',
  trunk_link: 'Съезд',
  primary_link: 'Съезд',
  secondary_link: 'Съезд',
  tertiary_link: 'Съезд',
}
export function locateStreet(roads: Road[], x: number, z: number, heading: number, previous?: Road) {
  const aheadX = Math.sin(heading),
    aheadZ = -Math.cos(heading)
  const search = { left: x - 350, right: x + 350, top: z - 350, bottom: z + 350 }
  let selected: Road | undefined,
    nearestName = ''
  let bestScore = Infinity,
    nearestNamedDistance = 350
  for (const road of roads) {
    if (!overlaps(bounds(road.points), search)) continue
    const radius = road.width / 2
    for (let i = 1; i < road.points.length; i++) {
      const [ax, az] = road.points[i - 1],
        [bx, bz] = road.points[i]
      const dx = bx - ax,
        dz = bz - az,
        squaredLength = dx * dx + dz * dz
      if (!squaredLength) continue
      const t = fractionAlong(x, z, ax, az, dx, dz, squaredLength)
      const distance = Math.hypot(x - ax - t * dx, z - az - t * dz)
      if (road.name && distance < nearestNamedDistance) {
        nearestName = road.name
        nearestNamedDistance = distance
      }
      const outside = Math.max(0, distance - radius)
      if (outside > 2.2) continue
      // Two-way streets and reversing use the same alignment. A small continuity
      // bonus prevents swapping to the crossing street in the middle of a turn.
      const alignment = Math.abs(dx * aheadX + dz * aheadZ) / Math.sqrt(squaredLength)
      const score =
        distance * 0.5 + outside * 2.5 + (1 - alignment) * 5 - (sameStreet(previous, road) ? 1.5 : 0)
      if (score < bestScore) {
        selected = road
        bestScore = score
      }
    }
  }
  const title = selected
    ? selected.name || unnamed[selected.type] || 'Улица без названия'
    : 'Вне проезжей части'
  const detail = !selected?.name && nearestName ? 'Поблизости · ' + nearestName : ''
  return { road: selected, title, detail }
}

interface MapView {
  x: number
  z: number
  scale: number
}
interface Pose {
  x: number
  z: number
  heading: number
}
interface Label {
  name: string
  x: number
  y: number
  angle: number
  importance: number
  place?: boolean
}
const ranks: Record<string, number> = {
  motorway: 3,
  trunk: 3,
  primary: 3,
  secondary: 2,
  tertiary: 2,
  residential: 1,
  unclassified: 1,
  living_street: 1,
  motorway_link: 1,
  trunk_link: 1,
  primary_link: 1,
}
function shortName(name: string) {
  return name.replace(
    /(^| )(улица|переулок|проспект|набережная)(?= |$)/gi,
    (match, space: string, kind: string) =>
      space +
      ({ улица: 'ул.', переулок: 'пер.', проспект: 'пр-т', набережная: 'наб.' }[kind.toLowerCase()] ??
        match),
  )
}
function linePath(ctx: CanvasRenderingContext2D, points: XZ[]) {
  if (!points.length) return
  ctx.moveTo(points[0][0], points[0][1])
  for (let i = 1; i < points.length; i++) ctx.lineTo(points[i][0], points[i][1])
}

function drawMap(
  canvas: HTMLCanvasElement,
  view: MapView,
  index: NavigationIndex,
  pose: Pose,
  roads: StreetLine[],
  current: Road | undefined,
  expanded: boolean,
  selection?: MapPoint,
  satellite?: HTMLImageElement,
) {
  const width = canvas.clientWidth,
    height = canvas.clientHeight
  if (!width || !height) return
  const dpr = Math.min(window.devicePixelRatio || 1, 2)
  if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
    canvas.width = Math.round(width * dpr)
    canvas.height = Math.round(height * dpr)
  }
  const ctx = canvas.getContext('2d')!
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  ctx.fillStyle = '#1c2f33'
  ctx.fillRect(0, 0, width, height)
  const { scale } = view
  const left = view.x - width / (2 * scale),
    top = view.z - height / (2 * scale)
  const area = { left, right: left + width / scale, top, bottom: top + height / scale }
  ctx.save()
  ctx.scale(scale, scale)
  ctx.translate(-left, -top)
  const polygons = (items: Rings[], fill: string, edge?: string) => {
    ctx.fillStyle = fill
    for (const rings of items) {
      if (!rings[0] || !overlaps(bounds(rings[0]), area)) continue
      ctx.beginPath()
      for (const ring of rings) {
        linePath(ctx, ring)
        ctx.closePath()
      }
      ctx.fill('evenodd')
      if (edge) {
        ctx.strokeStyle = edge
        ctx.lineWidth = 1 / scale
        ctx.stroke()
      }
    }
  }
  polygons(index.boundary, '#304640', expanded ? '#647a62' : undefined)
  if(satellite?.naturalWidth) {
    const {west,north,size}=routeBounds
    ctx.globalAlpha=expanded ? 0.84 : 0.52
    ctx.drawImage(satellite,west,north,size,size)
    ctx.globalAlpha=1
  }
  polygons(index.water ?? [], '#356879')
  const groups: StreetLine[][] = [[], [], [], [], []]
  const labels: Label[] = []
  const carX = (pose.x - left) * scale,
    carY = (pose.z - top) * scale
  for (const road of roads) {
    if (!overlaps(bounds(road.points), area)) continue
    const rank = ranks[road.type ?? 'residential'] ?? 0
    const active = Boolean(
      current &&
      (current === road ||
        (current.name && current.name === road.name) ||
        ('id' in road && road.id === current.id)),
    )
    groups[active ? 4 : rank].push(road)
    if (!road.name || (expanded && scale < 0.085 && rank < 2 && !active)) continue
    let anchor: Label | undefined
    for (let i = 1; i < road.points.length; i++) {
      const [ax, az] = road.points[i - 1],
        [bx, bz] = road.points[i]
      const dx = (bx - ax) * scale,
        dy = (bz - az) * scale,
        length = Math.hypot(dx, dy)
      if (length < 0.5) continue
      const x1 = (ax - left) * scale,
        y1 = (az - top) * scale
      // Center the label on the visible part, including streets whose endpoints are off-screen.
      const center = ((width / 2 - x1) * dx + (height / 2 - y1) * dy) / (length * length)
      let angle = Math.atan2(dy, dx)
      if (angle > Math.PI / 2) angle -= Math.PI
      if (angle < -Math.PI / 2) angle += Math.PI
      // Move text a short distance off the centerline to leave the road visible.
      // A phone-sized map may only have room for a name on one side of the arrow.
      for (const offset of expanded ? [0] : [0, -44, 44]) {
        const t = Math.max(0.05, Math.min(0.95, center + offset / length))
        const lx = x1 + t * dx + Math.sin(angle) * 8,
          ly = y1 + t * dy - Math.cos(angle) * 8
        if (lx < 2 || lx > width - 2 || ly < 2 || ly > height - 2) continue
        const nearCar = Math.abs(lx - carX) < 40 && Math.abs(ly - carY) < 17
        const importance =
          (active ? 140 : 0) +
          rank * 18 +
          Math.min(85, length) * 0.22 -
          Math.hypot(lx - width / 2, ly - height / 2) * 0.018 -
          (nearCar ? 90 : 0)
        const candidate = { x: lx, y: ly, angle, name: road.name, importance }
        if (!expanded) {
          labels.push(candidate, {
            ...candidate,
            x: lx - Math.sin(angle) * 16,
            y: ly + Math.cos(angle) * 16,
            importance: importance - 2,
          })
        } else if (!anchor || importance > anchor.importance) anchor = candidate
      }
    }
    if (anchor) labels.push(anchor)
  }
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  const colors = ['#607168', '#839182', '#b9bc9f', '#d6c79e', '#ffca74']
  const weights = [2.6, 5, 7, 10, 8.5]
  const minWidths = [0.45, 0.65, 1.15, 1.6, 2.4]
  groups.forEach((group, rank) => {
    ctx.strokeStyle = colors[rank]
    ctx.lineWidth = Math.max(minWidths[rank], Math.min(20, weights[rank] * scale)) / scale
    ctx.beginPath()
    for (const road of group) linePath(ctx, road.points)
    ctx.stroke()
  })
  ctx.restore()
  for (const place of index.places ?? []) {
    const x = (place.point[0] - left) * scale,
      y = (place.point[1] - top) * scale
    if (x > 0 && x < width && y > 0 && y < height)
      labels.push({ name: place.name, x, y, angle: 0, importance: expanded ? 88 : 32, place: true })
  }
  if(expanded && scale>=0.65) for(const stop of transit.stops){
    const x=(stop.x-left)*scale,y=(stop.z-top)*scale
    if(x<3||y<3||x>width-3||y>height-3)continue
    ctx.fillStyle='#477ba3';ctx.fillRect(x-3,y-3,6,6)
    labels.push({name:stop.name,x,y,angle:0,importance:110,place:true})
  }
  const occupied: Bounds[] = [{ left: carX - 9, right: carX + 9, top: carY - 10, bottom: carY + 10 }]
  if (!expanded)
    occupied.push(
      { left: width - 57, right: width, top: height - 22, bottom: height },
      { left: width - 26, right: width, top: 0, bottom: 27 },
    )
  const drawn = new Set<string>()
  const size = expanded ? 12 : 10
  ctx.font = '600 ' + size + 'px Arial, sans-serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.lineJoin = 'round'
  ctx.lineWidth = expanded ? 3.6 : 3.1
  for (const label of labels.sort((a, b) => b.importance - a.importance)) {
    if (drawn.has(label.name)) continue
    const title = shortName(label.name),
      half = ctx.measureText(title).width / 2
    const c = Math.abs(Math.cos(label.angle)),
      s = Math.abs(Math.sin(label.angle))
    const w = half * c + (size * s) / 2 + 2,
      h = half * s + (size * c) / 2 + 2
    const y = label.place ? label.y - 10 : label.y
    const box = {
      left: label.x - w,
      right: label.x + w,
      top: y - h,
      bottom: label.place ? label.y + 3 : y + h,
    }
    if (
      box.left < 2 ||
      box.right > width - 2 ||
      box.top < 2 ||
      box.bottom > height - 2 ||
      occupied.some((other) => overlaps(other, box))
    )
      continue
    occupied.push(box)
    drawn.add(label.name)
    ctx.save()
    ctx.translate(label.x, y)
    ctx.rotate(label.angle)
    ctx.strokeStyle = '#233a37'
    ctx.strokeText(title, 0, 0)
    ctx.fillStyle = label.place ? '#b9e7dc' : '#f0eedb'
    ctx.fillText(title, 0, 0)
    if (label.place) {
      ctx.beginPath()
      ctx.arc(0, 10, 2.6, 0, Math.PI * 2)
      ctx.fill()
    }
    ctx.restore()
    if (drawn.size >= (expanded ? 115 : 7)) break
  }
  ctx.save()
  ctx.translate(carX, carY)
  ctx.beginPath()
  ctx.arc(0, 0, expanded ? 14 : 12, 0, Math.PI * 2)
  ctx.fillStyle = '#203336bb'
  ctx.fill()
  ctx.rotate(pose.heading)
  ctx.beginPath()
  ctx.moveTo(0, -9)
  ctx.lineTo(6.5, 7)
  ctx.lineTo(0, 4.6)
  ctx.lineTo(-6.5, 7)
  ctx.closePath()
  ctx.strokeStyle = '#182b30'
  ctx.lineWidth = 2.4
  ctx.stroke()
  ctx.fillStyle = '#ffd58a'
  ctx.fill()
  ctx.restore()
  if (selection) {
    const x = (selection.x - left) * scale,
      y = (selection.z - top) * scale
    ctx.beginPath()
    ctx.arc(x, y, 7, 0, Math.PI * 2)
    ctx.fillStyle = '#203833'
    ctx.fill()
    ctx.strokeStyle = '#b5f4d2'
    ctx.lineWidth = 2
    ctx.stroke()
    ctx.beginPath()
    ctx.arc(x, y, 2.3, 0, Math.PI * 2)
    ctx.fillStyle = '#b5f4d2'
    ctx.fill()
  }
}

interface NavigationOptions {
  onStartAt?: (x: number, z: number, name: string) => Promise<void>
  onOpenChange?: (open: boolean) => void
  canOpen?: () => boolean
}

export function createNavigation(
  index: NavigationIndex,
  mapCanvas: HTMLCanvasElement,
  options: NavigationOptions = {},
) {
  const item = <T extends HTMLElement>(id: string) => document.getElementById(id) as T
  const card = mapCanvas.closest<HTMLElement>('.location')!
  const openButton = item<HTMLButtonElement>('open-city-map'),
    dialog = item<HTMLDialogElement>('city-map-dialog')
  const atlas = item<HTMLCanvasElement>('city-map'),
    street = item('street'),
    detail = item('street-detail')
  const plus = item<HTMLButtonElement>('atlas-plus'),
    minus = item<HTMLButtonElement>('atlas-minus')
  const compass = ['↑ С', '↗ СВ', '→ В', '↘ ЮВ', '↓ Ю', '↙ ЮЗ', '← З', '↖ СЗ']
  const city = { left: Infinity, right: -Infinity, top: Infinity, bottom: -Infinity }
  for (const [outline] of index.boundary) {
    if (!outline) continue
    const b = bounds(outline)
    city.left = Math.min(city.left, b.left)
    city.top = Math.min(city.top, b.top)
    city.right = Math.max(city.right, b.right)
    city.bottom = Math.max(city.bottom, b.bottom)
  }
  const overview: MapView = { x: 0, z: 0, scale: 1 }
  let pose: Pose = { x: 0, z: 0, heading: 0 },
    roads: Road[] = [],
    current: Road | undefined
  let lastMini: Pose | undefined, lastRoads: Road[] | undefined
  let nearestReference: { x: number; z: number; detail: string } | undefined
  let atlasFrame = 0,
    lastFit = true
  let selection: MapPoint | undefined,
    starting = false
  const submit = item<HTMLButtonElement>('atlas-start'),
    dismiss = item<HTMLButtonElement>('close-city-map')
  const choice = item('atlas-choice'),
    choiceError = item('atlas-error')
  card.querySelector<HTMLElement>('.atlas-start')!.hidden = !options.onStartAt
  card.classList.add('has-navigation')
  card.querySelector<HTMLElement>('.nav-heading')!.hidden = false
  openButton.hidden = false

  const satellite=new Image()
  satellite.onload=()=>{if(lastMini)mini();requestAtlas()}
  satellite.src='./maps/vitebsk/route-satellite.webp'
  function mini() {
    drawMap(mapCanvas, { x: pose.x, z: pose.z, scale: 0.49 }, index, pose, roads, current, false, undefined, satellite)
    lastMini = { ...pose }
  }
  function fitScale() {
    return (
      0.93 *
      Math.min(
        atlas.clientWidth / Math.max(1, city.right - city.left),
        atlas.clientHeight / Math.max(1, city.bottom - city.top),
      )
    )
  }
  function paintAtlas() {
    atlasFrame = 0
    if (!dialog.open) return
    // The street index covers the whole city. Around the car, show the short
    // unnamed drives from the currently loaded, more detailed road tiles too.
    const lines =
      overview.scale > 0.12 ? [...index.streets, ...roads.filter((r) => !r.name)] : index.streets
    drawMap(atlas, overview, index, pose, lines, current, true, selection, satellite)
    const meters = 60 / overview.scale
    const magnitude = 10 ** Math.floor(Math.log10(meters)),
      norm = meters / magnitude
    const step = (norm >= 5 ? 5 : norm >= 2 ? 2 : 1) * magnitude
    const scale = item('atlas-scale')
    scale.textContent = step >= 1000 ? (step / 1000).toLocaleString('ru') + ' км' : step + ' м'
    scale.style.width = step * overview.scale + 'px'
    plus.disabled = overview.scale >= 2
    minus.disabled = overview.scale <= fitScale() * 1.001
  }
  function requestAtlas() {
    if (dialog.open && !atlasFrame) atlasFrame = requestAnimationFrame(paintAtlas)
  }
  function fit() {
    overview.x = (city.left + city.right) / 2
    overview.z = (city.top + city.bottom) / 2
    overview.scale = fitScale()
    lastFit = true
    requestAtlas()
  }
  function constrain() {
    overview.x = Math.max(city.left, Math.min(city.right, overview.x))
    overview.z = Math.max(city.top, Math.min(city.bottom, overview.z))
    lastFit = false
    requestAtlas()
  }
  function zoom(factor: number, offsetX = 0, offsetY = 0) {
    const old = overview.scale,
      min = fitScale()
    overview.scale = Math.max(min, Math.min(2, old * factor))
    if (overview.scale <= min) {
      fit()
      return
    }
    overview.x += offsetX * (1 / old - 1 / overview.scale)
    overview.z += offsetY * (1 / old - 1 / overview.scale)
    constrain()
  }
  function open() {
    if (dialog.open || options.canOpen?.() === false) return
    selection = undefined
    choice.textContent = 'Выберите улицу на карте для старта'
    choiceError.hidden = true
    submit.hidden = true
    dialog.showModal()
    fit()
    options.onOpenChange?.(true)
  }
  function close() {
    if (!dialog.open || starting) return
    dialog.close()
    options.onOpenChange?.(false)
  }
  openButton.addEventListener('click', open)
  dismiss.addEventListener('click', close)
  function selectPoint(offsetX: number, offsetY: number, tolerance: number) {
    if (!options.onStartAt || starting) return
    selection = pickStreet(
      index.streets,
      overview.x + offsetX / overview.scale,
      overview.z + offsetY / overview.scale,
      tolerance / overview.scale,
    )
    choice.textContent = selection?.name ?? 'Нажмите ближе к линии улицы'
    choiceError.hidden = true
    submit.hidden = !selection
    requestAtlas()
  }
  submit.addEventListener('click', async () => {
    if (!selection || !options.onStartAt || starting) return
    starting = true
    submit.disabled = dismiss.disabled = true
    submit.textContent = 'Загрузка…'
    choiceError.hidden = true
    try {
      await options.onStartAt(selection.x, selection.z, selection.name)
      starting = false
      close()
    } catch (error) {
      choiceError.textContent =
        error instanceof Error && /^[А-ЯЁ]/u.test(error.message)
          ? error.message
          : 'Не удалось начать заезд. Повторите или выберите другую точку.'
      choiceError.hidden = false
    } finally {
      starting = false
      submit.disabled = dismiss.disabled = false
      submit.textContent = 'Начать заезд здесь'
    }
  })
  dialog.addEventListener('cancel', (event) => {
    event.preventDefault()
    close()
  })
  dialog.addEventListener('click', (event) => {
    const b = dialog.getBoundingClientRect()
    if (
      event.target === dialog &&
      (event.clientX < b.left ||
        event.clientX > b.right ||
        event.clientY < b.top ||
        event.clientY > b.bottom)
    )
      close()
  })
  item('atlas-locate').addEventListener('click', () => {
    overview.x = pose.x
    overview.z = pose.z
    overview.scale = Math.max(fitScale(), 0.75)
    constrain()
  })
  item('atlas-fit').addEventListener('click', fit)
  plus.addEventListener('click', () => zoom(1.7))
  minus.addEventListener('click', () => zoom(1 / 1.7))
  atlas.addEventListener(
    'wheel',
    (event) => {
      event.preventDefault()
      const rect = atlas.getBoundingClientRect()
      const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? rect.height : 1)
      zoom(
        Math.exp(-Math.max(-240, Math.min(240, delta)) * 0.0025),
        event.clientX - rect.left - rect.width / 2,
        event.clientY - rect.top - rect.height / 2,
      )
    },
    { passive: false },
  )
  let pointer: { id: number; x: number; y: number; dragging: boolean } | undefined
  atlas.addEventListener('pointerdown', (event) => {
    if (pointer || event.button !== 0) return
    pointer = { id: event.pointerId, x: event.clientX, y: event.clientY, dragging: false }
    atlas.setPointerCapture(event.pointerId)
  })
  atlas.addEventListener('pointermove', (event) => {
    if (pointer?.id !== event.pointerId) return
    if (!pointer.dragging && Math.hypot(event.clientX - pointer.x, event.clientY - pointer.y) < 5) return
    pointer.dragging = true
    overview.x -= (event.clientX - pointer.x) / overview.scale
    overview.z -= (event.clientY - pointer.y) / overview.scale
    pointer.x = event.clientX
    pointer.y = event.clientY
    constrain()
  })
  atlas.addEventListener('pointerup', (event) => {
    if (pointer?.id !== event.pointerId || pointer.dragging) return
    const rect = atlas.getBoundingClientRect()
    selectPoint(
      event.clientX - rect.left - rect.width / 2,
      event.clientY - rect.top - rect.height / 2,
      event.pointerType === 'touch' ? 16 : 10,
    )
  })
  atlas.addEventListener('lostpointercapture', () => {
    pointer = undefined
  })
  new ResizeObserver(() => {
    if (lastMini) mini()
  }).observe(mapCanvas)
  new ResizeObserver(() => {
    if (!dialog.open) return
    if (lastFit) fit()
    else {
      overview.scale = Math.max(fitScale(), overview.scale)
      requestAtlas()
    }
  }).observe(atlas)

  return {
    get isOpen() {
      return dialog.open
    },
    close,
    handleKey(event: KeyboardEvent) {
      if (event.code === 'KeyM' && (dialog.open || options.canOpen?.() !== false)) {
        event.preventDefault()
        if (!event.repeat) {
          if (dialog.open) close()
          else open()
        }
        return true
      }
      if (!dialog.open) return false
      if (event.code === 'Enter' && document.activeElement === atlas) {
        event.preventDefault()
        selectPoint(0, 0, 10)
      }
      if (event.code === 'Escape') {
        event.preventDefault()
        if (!event.repeat) close()
      }
      if (event.code === 'Equal' || event.code === 'NumpadAdd') {
        event.preventDefault()
        zoom(1.7)
      }
      if (event.code === 'Minus' || event.code === 'NumpadSubtract') {
        event.preventDefault()
        zoom(1 / 1.7)
      }
      const directions: Record<string, XZ> = {
        ArrowLeft: [-1, 0],
        ArrowRight: [1, 0],
        ArrowUp: [0, -1],
        ArrowDown: [0, 1],
      }
      const pan = directions[event.code]
      if (pan) {
        event.preventDefault()
        overview.x += (pan[0] * 55) / overview.scale
        overview.z += (pan[1] * 55) / overview.scale
        constrain()
      }
      return true
    },
    update(x: number, z: number, heading: number, nearbyRoads: Road[], notice?: string) {
      pose = { x, z, heading }
      roads = nearbyRoads
      const location = locateStreet(roads, x, z, heading, current)
      const changedRoad = location.road !== current
      current = location.road
      if (street.textContent !== location.title) {
        street.textContent = location.title
        item('atlas-street').textContent = location.title
      }
      let secondary = notice || location.detail
      if (!secondary && !current?.name) {
        if (!nearestReference || Math.hypot(x - nearestReference.x, z - nearestReference.z) > 25) {
          const near = pickStreet(index.streets, x, z, Infinity)
          let reference = ''
          if (near) {
            const meters = Math.hypot(near.x - x, near.z - z)
            const away =
              meters >= 1000
                ? (meters / 1000).toLocaleString('ru', { maximumFractionDigits: 1 }) + ' км'
                : Math.round(meters / 10) * 10 + ' м'
            reference = 'Ближайшая улица · ' + near.name + ' (' + away + ')'
          }
          nearestReference = { x, z, detail: reference }
        }
        secondary = nearestReference.detail
      }
      if (detail.textContent !== secondary) detail.textContent = secondary
      detail.hidden = !secondary
      const octant = ((Math.round(heading / (Math.PI / 4)) % 8) + 8) % 8
      const bearing = item('bearing')
      if (bearing.textContent !== compass[octant]) bearing.textContent = compass[octant]
      if (
        changedRoad ||
        lastRoads !== roads ||
        !lastMini ||
        Math.hypot(lastMini.x - x, lastMini.z - z) > 0.8 ||
        Math.abs(lastMini.heading - heading) > 0.017
      ) {
        mini()
        requestAtlas()
      }
      lastRoads = roads
    },
  }
}
