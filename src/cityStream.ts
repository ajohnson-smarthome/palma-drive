import { addRouteTransit } from './routeTransit'
import { terrainMesh } from './routeTerrain'
import * as THREE from 'three'
import RAPIER from '@dimforge/rapier3d-compat'
import { buildTile, cityMaterials } from './osmCity'
import {
  containsPoint,
  type CityIndex,
  type District,
  type Road,
  type Rings,
} from './osm'

const BASE = './maps/vitebsk/'
export async function loadIndex(): Promise<CityIndex> {
  const response = await fetch(BASE + 'index.json')
  if (!response.ok)
    throw new Error('Не удалось загрузить данные карты. Обнови страницу.')
  return response.json()
}

async function readTile(key: string): Promise<District> {
  const response = await fetch(BASE + 'tiles/' + key + '.json.gz')
  if (!response.ok) throw new Error('Недоступен участок карты ' + key)
  // Some static hosts decode Content-Encoding automatically, others serve the gzip asset verbatim.
  const bytes = new Uint8Array(await response.arrayBuffer())
  if (bytes[0] === 0x1f && bytes[1] === 0x8b) {
    const stream = new Blob([bytes])
      .stream()
      .pipeThrough(new DecompressionStream('gzip'))
    return new Response(stream).json()
  }
  return JSON.parse(new TextDecoder().decode(bytes))
}

export function surroundingTiles(
  x: number,
  z: number,
  size: number,
  radius: number,
) {
  const centerX = Math.floor(x / size),
    centerZ = Math.floor(z / size)
  const cells = []
  for (let ix = centerX - radius; ix <= centerX + radius; ix++)
    for (let iz = centerZ - radius; iz <= centerZ + radius; iz++)
      cells.push({
        key: ix + '_' + iz,
        distance: Math.hypot((ix + 0.5) * size - x, (iz + 0.5) * size - z),
      })
  return cells.sort((a, b) => a.distance - b.distance).map((c) => c.key)
}

export class CityStream {
  readonly index: CityIndex
  roads: Road[] = []
  private scene: THREE.Scene
  private world: RAPIER.World
  private materials = cityMaterials()
  private available: Set<string>
  private tiles = new Map<
    string,
    { dispose: () => void; roads: Road[]; water: Rings[] }
  >()
  private wanted: string[] = []
  private busy = false
  private failedAt = new Map<string, number>()
  private lastCell = ''
  // Covers up to two seconds of catch-up at the maximum forward speed.
  private groundMargin = 110

  constructor(scene: THREE.Scene, world: RAPIER.World, index: CityIndex) {
    this.scene = scene
    this.world = world
    this.index = index
    this.available = new Set(index.tiles)
    const corners = index.boundary.flat(2),
      bounds = new THREE.Box2().setFromPoints(
        corners.map(([x, z]) => new THREE.Vector2(x, z)),
      )
    const center = bounds.getCenter(new THREE.Vector2()),
      size = bounds.getSize(new THREE.Vector2())
    world.createCollider(
      RAPIER.ColliderDesc.cuboid(size.x / 2 + 50, 0.5, size.y / 2 + 50)
        .setTranslation(center.x, -0.5, center.y)
        .setFriction(0.85),
    )
    const terrain = terrainMesh()
    world.createCollider(
      RAPIER.ColliderDesc.trimesh(
        terrain.positions,
        terrain.indices,
      ).setFriction(0.85),
    )
    const horizon = new THREE.Mesh(
      new THREE.PlaneGeometry(size.x + 2200, size.y + 2200),
      new THREE.MeshStandardMaterial({ color: '#9faa8b', roughness: 1 }),
    )
    horizon.rotation.x = -Math.PI / 2
    horizon.position.set(center.x, -0.1, center.y)
    scene.add(horizon)
    addRouteTransit(scene, world, this.materials.surfaces.get('gravel')!)
  }
  private async load(key: string) {
    const data = await readTile(key)
    if (!this.wanted.includes(key) || this.tiles.has(key)) return
    const tile = buildTile(
      this.world,
      data,
      this.materials,
      this.index.tileSize,
      this.index.vergeTrees?.[key],
    )
    this.scene.add(tile.group)
    const water = data.surfaces
      .filter((s) => s.kind === 'water')
      .flatMap((s) => s.polygons)
    this.tiles.set(key, { dispose: tile.dispose, roads: data.roads, water })
    this.roads = Array.from(this.tiles.values()).flatMap((t) => t.roads)
    this.failedAt.delete(key)
  }
  private setPosition(x: number, z: number) {
    const s = this.index.tileSize,
      cell = Math.floor(x / s) + '_' + Math.floor(z / s)
    if (cell === this.lastCell) return
    this.lastCell = cell
    this.wanted = surroundingTiles(x, z, s, 1).filter((key) =>
      this.available.has(key),
    )
    for (const [key, tile] of this.tiles) {
      if (!this.wanted.includes(key)) {
        tile.dispose()
        this.tiles.delete(key)
      }
    }
    this.roads = Array.from(this.tiles.values()).flatMap((t) => t.roads)
  }
  async prime(x: number, z: number) {
    this.setPosition(x, z)
    // The spawn straddles the junction of four tiles. Load all four before enabling physics.
    const keys = this.required(x, z)
    await Promise.all(keys.map((key) => this.load(key)))
  }
  private required(x: number, z: number) {
    const s = this.index.tileSize,
      keys = []
    for (
      let ix = Math.floor((x - this.groundMargin) / s);
      ix <= Math.floor((x + this.groundMargin) / s);
      ix++
    )
      for (
        let iz = Math.floor((z - this.groundMargin) / s);
        iz <= Math.floor((z + this.groundMargin) / s);
        iz++
      ) {
        const key = ix + '_' + iz
        if (this.available.has(key)) keys.push(key)
      }
    return keys
  }
  waterAt(x: number, z: number) {
    const size = this.index.tileSize
    const tile = this.tiles.get(
      Math.floor(x / size) + '_' + Math.floor(z / size),
    )
    return tile ? containsPoint(tile.water, x, z) : false
  }
  update(x: number, z: number) {
    this.setPosition(x, z)
    const required = this.required(x, z)
    if (!this.busy) {
      const now = performance.now()
      const next = [...required, ...this.wanted].find(
        (key) =>
          !this.tiles.has(key) &&
          now - (this.failedAt.get(key) ?? -Infinity) > 1500,
      )
      if (next) {
        this.busy = true
        void this.load(next)
          .catch((error) => {
            this.failedAt.set(next, performance.now())
            console.error(error)
          })
          .finally(() => {
            this.busy = false
          })
      }
    }
    return required.every((key) => this.tiles.has(key))
  }
}
