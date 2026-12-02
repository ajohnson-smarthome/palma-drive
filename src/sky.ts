import * as THREE from 'three'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'

export function addScenery(
  scene: THREE.Scene,
  renderer: THREE.WebGLRenderer,
  coastal = true,
) {
  const studio = new RoomEnvironment()
  const generator = new THREE.PMREMGenerator(renderer)
  scene.environment = generator.fromScene(studio, 0.025).texture
  scene.environmentIntensity = 0.29
  studio.dispose()
  generator.dispose()
  const sky = new THREE.Mesh(
    new THREE.SphereGeometry(560, 40, 24),
    new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      vertexShader: `
        varying vec3 dir;
        void main() { dir=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }
      `,
      fragmentShader: `
        varying vec3 dir;
        float hash(vec2 p){ return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453); }
        float noise(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f);
          return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+1.),f.x),f.y); }
        void main(){
          vec3 v=normalize(dir), sun=normalize(vec3(-.35,.205,-1.));
          float y=max(v.y,0.);
          vec3 col=mix(vec3(.98,.72,.49),vec3(.57,.76,.82),smoothstep(.0,.34,y));
          col=mix(col,vec3(.27,.52,.68),smoothstep(.28,.97,y));
          vec2 p=v.xz/max(.08,y+.08)*vec2(3.,7.);
          float n=noise(p)*.53+noise(p*2.1)*.29+noise(p*4.5)*.18;
          float clouds=smoothstep(.57,.77,n)*smoothstep(.015,.12,y)*(1.-smoothstep(.42,.8,y));
          col=mix(col,vec3(1.,.86,.72),clouds*.48);
          float dist=length(v-sun);
          col+=vec3(.25,.145,.04)*exp(-dist*5.);
          col=mix(col,vec3(1.,.956,.77),1.-smoothstep(.030,.034,dist));
          gl_FragColor=vec4(col,1.);
        }`,
    }),
  )
  sky.renderOrder = -5
  scene.add(sky)
  scene.fog = new THREE.FogExp2('#e7c0a4', coastal ? 0.0055 : 0.0025)
  const hemi = new THREE.HemisphereLight('#e5f2fc', '#d6b297', 1.68)
  scene.add(hemi)
  const sun = new THREE.DirectionalLight('#ffe1ac', 2.55)
  sun.castShadow = true
  sun.shadow.mapSize.set(2048, 2048)
  Object.assign(sun.shadow.camera, {
    left: -38,
    right: 38,
    top: 38,
    bottom: -38,
    near: 1,
    far: 165,
  })
  sun.shadow.normalBias = 0.045
  sun.shadow.bias = -0.00036
  scene.add(sun, sun.target)
  if (coastal) addCoastalBackdrop(scene)
  return function follow(x: number, z: number) {
    sky.position.set(x, 0, z)
    const sx = Math.round(x * 8) / 8,
      sz = Math.round(z * 8) / 8
    sun.target.position.set(sx, 0, sz)
    sun.position.set(sx - 43, 58, sz - 51)
  }
}

function addCoastalBackdrop(scene: THREE.Scene) {
  let seed = 718
  function random() {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
    return seed / 4294967296
  }
  // Distant headlands form a continuous silhouette as the chase camera turns.
  for (let layer = 0; layer < 2; layer++) {
    const vertices: number[] = [],
      colors: number[] = []
    const color = new THREE.Color(layer ? '#b2aca3' : '#8f9e99')
    const radii = [230 + layer * 50, 283 + layer * 51, 338 + layer * 48]
    const rings = radii.map((r, j) =>
      Array.from({ length: 129 }, (_, i) => {
        const a = ((i % 128) * Math.PI) / 64
        const waves =
          12 * Math.sin(3 * a + 0.7) +
          6 * Math.sin(7 * a) +
          5 * Math.cos(11 * a + layer)
        const height =
          j === 0 ? -6 : 16 + j * 5 + waves + random() * 5 + layer * 13
        return new THREE.Vector3(Math.sin(a) * r, height, Math.cos(a) * r)
      }),
    )
    for (let j = 0; j < 2; j++)
      for (let i = 0; i < 128; i++) {
        const ts = [
          rings[j][i],
          rings[j + 1][i + 1],
          rings[j][i + 1],
          rings[j][i],
          rings[j + 1][i],
          rings[j + 1][i + 1],
        ]
        const c = color.clone().multiplyScalar(0.86 + random() * 0.19)
        ts.forEach((v) => {
          vertices.push(...v.toArray())
          colors.push(c.r, c.g, c.b)
        })
      }
    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3))
    geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3))
    scene.add(
      new THREE.Mesh(
        geo,
        new THREE.MeshBasicMaterial({
          vertexColors: true,
          side: THREE.DoubleSide,
        }),
      ),
    )
  }
  const distant = new THREE.Group()
  const towerGeo = new THREE.BoxGeometry()
  const towerColors = ['#c4b1a2', '#a6b4ad', '#cbaea2', '#b5b3a9'].map(
    (c) => new THREE.MeshStandardMaterial({ color: c }),
  )
  const bandMat = new THREE.MeshStandardMaterial({ color: '#819493' })
  for (let i = 0; i < 52; i++) {
    const east = i > 34,
      x = east ? 149 + random() * 34 : -144 + random() * 294,
      z = east ? -120 + random() * 239 : -169 - random() * 35
    const w = 6 + random() * 10,
      d = 7 + random() * 9,
      h = 9 + random() ** 1.5 * 37
    const tower = new THREE.Mesh(towerGeo, towerColors[i % 4])
    tower.position.set(x, h / 2, z)
    tower.scale.set(w, h, d)
    distant.add(tower)
    for (let yy = 4; yy < h - 1; yy += 3.5) {
      const band = new THREE.Mesh(towerGeo, bandMat)
      band.scale.set(w + 0.04, 0.55, d + 0.04)
      band.position.set(x, yy, z)
      distant.add(band)
    }
  }
  // Batch distant towers too, since their facade strips do not move.
  const parts = distant.children as THREE.Mesh[]
  for (const mat of [...towerColors, bandMat]) {
    const matches = parts.filter((p) => p.material === mat),
      mesh = new THREE.InstancedMesh(towerGeo, mat, matches.length)
    matches.forEach((p, i) => {
      p.updateMatrix()
      mesh.setMatrixAt(i, p.matrix)
    })
    scene.add(mesh)
  }
  const water = new THREE.Mesh(
    new THREE.PlaneGeometry(200, 345),
    new THREE.MeshStandardMaterial({ color: '#5ca9a8', roughness: 0.28 }),
  )
  water.rotation.x = -Math.PI / 2
  water.position.set(-215, -0.2, 4)
  scene.add(water)
}
