/**
 * 金龍寨店内渲染：自建 WebGL 画布（不借主城渲染器），灯光、镜头、特效、拾取、投影。
 * 帧由玩法模块的 update 驱动，不起自己的循环。
 */
import * as THREE from 'three'
import {RoomEnvironment} from 'three/addons/environments/RoomEnvironment.js'
import {Glows, Particles, dotTexture, flameShell, puffTexture, stream} from './fx'
import {ease} from './kit'
import {CAMS, DOOR, POT, ROOM, TABLES, TALL_ROOM, tallPreset, type CamName, type CamPreset} from './layout'
import {glowTexture} from './paint'
import {buildRoom} from './room'
import {buildStove} from './stove'

export type ShopScene = ReturnType<typeof createShopScene>

export function createShopScene(canvas: HTMLCanvasElement, opts: {lowPower?: boolean} = {}) {
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    stencil: false,
    powerPreference: 'high-performance',
  })
  renderer.outputColorSpace = THREE.SRGBColorSpace
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  renderer.toneMappingExposure = 1.12
  renderer.shadowMap.enabled = !opts.lowPower
  renderer.shadowMap.type = THREE.PCFSoftShadowMap

  const scene = new THREE.Scene()
  scene.background = new THREE.Color(0x0b0a09)
  // 不开 scene.fog：城里 look/atmosphere.ts 把 fog_fragment 全局换成了城市大气（夜里暗蓝雾 + 街景调色），开了会把店里染暗
  const camera = new THREE.PerspectiveCamera(50, 1, 0.05, 40)
  // 一张很淡的室内环境图：只为让铁锅、铝壶有点冷色反光，不当主光
  const pmrem = new THREE.PMREMGenerator(renderer)
  const roomEnv = new RoomEnvironment()
  const envMap = pmrem.fromScene(roomEnv, 0.04).texture
  roomEnv.dispose()
  pmrem.dispose()

  const room = buildRoom()
  scene.add(room.group)
  const stove = buildStove()
  scene.add(stove.group)
  for (const m of stove.metals) {
    m.envMap = envMap
    m.envMapIntensity = 0.35
  }

  // ── 灯 ──
  const hemi = new THREE.HemisphereLight(0x6a5246, 0x2e1a0d, 0.95)
  scene.add(hemi)
  const spot = new THREE.SpotLight(0xffcf98, 16, 7, 0.68, 0.75, 2)
  spot.position.set(-0.1, 2.7, 0.55)
  spot.target.position.set(POT.x, POT.y - 0.1, POT.z - 0.05)
  spot.castShadow = !opts.lowPower
  spot.shadow.mapSize.set(1024, 1024)
  spot.shadow.bias = -0.0004
  spot.shadow.normalBias = 0.02
  spot.shadow.camera.near = 0.5
  spot.shadow.camera.far = 6
  scene.add(spot, spot.target)
  const fire = new THREE.PointLight(0xff7a2e, 3, 4.5, 2)
  fire.position.set(POT.x, POT.y - 0.14, POT.z + 0.44)
  scene.add(fire)
  for (const [, tz] of TABLES.filter((_, i) => i % 2 === 0)) {
    const l = new THREE.PointLight(0xffb36a, 9.5, 6.5, 2)
    l.position.set(0, 1.95, tz)
    scene.add(l)
  }
  const lanternLight = new THREE.PointLight(0xff4a26, 3.5, 6, 2)
  lanternLight.position.set(0, 2.3, -4.15)
  scene.add(lanternLight)
  const doorLight = new THREE.PointLight(0x7c96d8, 3, 6, 2)
  doorLight.position.set(DOOR.x, 1.6, DOOR.z - 0.4)
  scene.add(doorLight)

  // ── 特效 ──
  const glowTex = glowTexture()
  const puffTex = puffTexture()
  const dotTex = dotTexture()
  const glowItems = [
    ...room.lanternSpots.map(p => ({pos: p, color: 0xff3418, size: 0.95})),
    ...room.bulbSpots.map(p => ({pos: p, color: 0xffb46a, size: 0.55})),
    {pos: new THREE.Vector3(POT.x, POT.y - 0.13, POT.z + 0.36), color: 0xff6a1e, size: 0.8},
    {pos: new THREE.Vector3(DOOR.x, 1.2, DOOR.z - 0.6), color: 0x4a66a8, size: 2.6},
  ]
  const glows = new Glows(glowTex, glowItems)
  const FIRE_GLOW = glowItems.length - 2
  const DOOR_GLOW = glowItems.length - 1
  scene.add(glows.mesh)
  const flame = flameShell(POT.r, 0.2)
  flame.mesh.position.set(POT.x, POT.y - POT.depth - 0.02, POT.z)
  scene.add(flame.mesh)
  const steam = new Particles(90, puffTex, false, 0.25)
  const sparks = new Particles(70, dotTex, true, 0.05)
  const bits = new Particles(120, dotTex, false, 0.02)
  scene.add(steam.mesh, sparks.mesh, bits.mesh)
  const water = stream(0xb8c8d0)
  const tea = stream(0x8a6326)
  scene.add(water.mesh, tea.mesh)

  // ── 镜头 ──
  let W = 1,
    H = 1
  const from = {pos: new THREE.Vector3(), at: new THREE.Vector3(), fov: 50}
  const to = {pos: new THREE.Vector3(), at: new THREE.Vector3(), fov: 50}
  const cur = {pos: new THREE.Vector3(), at: new THREE.Vector3(), fov: 50}
  let camName: CamName = 'room'
  let camT = 1
  let shakeK = 0
  // 竖屏：横向视野窄，往后拉；大堂换俯机位
  const preset = (name: CamName): CamPreset =>
    W / H < 0.85 ? (name === 'room' ? TALL_ROOM : tallPreset(CAMS[name])) : CAMS[name]
  const load = (o: typeof to, p: CamPreset) => {
    o.pos.set(...p.pos)
    o.at.set(...p.at)
    o.fov = p.fov
  }
  load(cur, preset('room'))
  load(to, preset('room'))

  function setCam(name: CamName, instant = false): void {
    if (name === camName && !instant) return
    camName = name
    from.pos.copy(cur.pos)
    from.at.copy(cur.at)
    from.fov = cur.fov
    load(to, preset(name))
    camT = instant ? 1 : 0
    if (instant) {
      cur.pos.copy(to.pos)
      cur.at.copy(to.at)
      cur.fov = to.fov
    }
  }

  function resize(): void {
    const w = canvas.clientWidth || innerWidth,
      h = canvas.clientHeight || innerHeight
    if (w === W && h === H) return
    W = w
    H = h
    const budget = Math.sqrt((opts.lowPower ? 1.2e6 : 2.6e6) / (w * h))
    renderer.setPixelRatio(Math.max(0.75, Math.min(devicePixelRatio || 1, 2, budget)))
    renderer.setSize(w, h, false)
    camera.aspect = w / h
    load(to, preset(camName))
    if (camT >= 1) {
      cur.pos.copy(to.pos)
      cur.at.copy(to.at)
      cur.fov = to.fov
    }
  }

  // ── 夜色 ──
  let night = 1
  function setHour(hour: number): void {
    const h = ((hour % 24) + 24) % 24
    // 19 点到早 5 点算夜，7–17 点算昼，其间渐变
    night = h >= 19 || h < 5 ? 1 : h >= 7 && h < 17 ? 0 : h < 7 ? 1 - (h - 5) / 2 : (h - 17) / 2
    const day = 1 - night
    room.street.color.setRGB(1 + day * 1.6, 1 + day * 1.5, 1 + day * 1.25)
    doorLight.color.setHex(day > 0.5 ? 0xffe6c4 : 0x7c96d8, THREE.SRGBColorSpace)
    doorLight.intensity = 3 + day * 9
    hemi.intensity = 0.95 + day * 0.5
    glows.set(DOOR_GLOW, 0.5 + day * 1.2)
  }

  // ── 每帧 ──
  let heat = 0.4
  let time = 0
  const v = new THREE.Vector3()
  // 竖屏大堂看不全四张桌：镜头跟着要招呼的那桌横移（米）
  let panX = 0
  let panWant = 0
  function render(dt: number): void {
    time += dt
    resize()
    if (camT < 1) {
      camT = Math.min(1, camT + dt / 0.55)
      const k = ease.inOut(camT)
      cur.pos.lerpVectors(from.pos, to.pos, k)
      cur.at.lerpVectors(from.at, to.at, k)
      cur.fov = from.fov + (to.fov - from.fov) * k
    }
    shakeK *= Math.exp(-dt * 14)
    panX += ((W / H < 0.85 && camName === 'room' ? panWant : 0) - panX) * Math.min(1, dt * 2.5)
    camera.position.copy(cur.pos)
    camera.position.x += panX
    if (shakeK > 1e-3) camera.position.add(v.set(Math.sin(time * 91) * shakeK, Math.sin(time * 77 + 1) * shakeK, 0))
    camera.lookAt(v.copy(cur.at).setX(cur.at.x + panX))
    if (Math.abs(camera.fov - cur.fov) > 1e-3) {
      camera.fov = cur.fov
      camera.updateProjectionMatrix()
    }
    camera.updateProjectionMatrix()

    // 火：噪声闪 + 火候
    const flick = 0.82 + 0.12 * Math.sin(time * 13.1) + 0.08 * Math.sin(time * 27.7 + 1.3) + 0.06 * Math.sin(time * 5.3)
    fire.intensity = (1 + heat * 3.2) * flick
    flame.uniforms.time.value = time
    flame.uniforms.heat.value = heat * flick
    glows.set(FIRE_GLOW, (0.35 + heat * 0.9) * flick, 0.7 + heat * 0.5)
    // 灯笼轻轻晃
    room.lanterns.forEach((l, i) => {
      l.rotation.z = Math.sin(time * 0.9 + i * 1.7) * 0.035
      l.rotation.x = Math.sin(time * 0.7 + i) * 0.025
    })
    for (const [i, c] of room.curtains.entries())
      c.rotation.x = 0.03 + Math.sin(time * 1.1 + i * 0.8) * 0.025 * (0.6 + night)
    for (let i = 0; i < room.lanternSpots.length; i++) glows.set(i, 0.55 + 0.05 * Math.sin(time * 2.1 + i))
    glows.commit()
    // 火星
    const spark = Math.random() < dt * (2 + heat * 12) // rng:visual
    if (spark)
      sparks.spawn({
        x: POT.x + (Math.random() - 0.5) * 0.5, // rng:visual
        y: POT.y - 0.08,
        z: POT.z + 0.2 + Math.random() * 0.1, // rng:visual
        vx: (Math.random() - 0.5) * 0.3, // rng:visual
        vy: 0.6 + Math.random() * 0.8, // rng:visual
        vz: (Math.random() - 0.2) * 0.2, // rng:visual
        life: 0.6 + Math.random() * 0.7, // rng:visual
        size: 0.012 + Math.random() * 0.01, // rng:visual
        r: 1,
        g: 0.55,
        b: 0.18,
        drag: 1.5,
        lift: -0.4,
      })
    steam.step(dt)
    sparks.step(dt)
    bits.step(dt)
    water.tick(time)
    tea.tick(time)
    renderer.render(scene, camera)
  }

  // ── 拾取、投影 ──
  const ray = new THREE.Raycaster()
  const ndc = new THREE.Vector2()
  function pick(clientX: number, clientY: number, objects: THREE.Object3D[]): THREE.Object3D | null {
    const r = canvas.getBoundingClientRect()
    ndc.set(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1)
    ray.setFromCamera(ndc, camera)
    const hit = ray.intersectObjects(objects, false)[0]
    return hit?.object ?? null
  }
  /** 世界点 → 画布 CSS 像素 */
  function project(p: THREE.Vector3, out: {x: number; y: number; on: boolean}): {x: number; y: number; on: boolean} {
    v.copy(p).project(camera)
    out.x = (v.x * 0.5 + 0.5) * W
    out.y = (-v.y * 0.5 + 0.5) * H
    out.on = v.z < 1 && v.z > -1
    return out
  }
  /** 锅在屏幕上的圆心和半径（CSS 像素） */
  const potC = new THREE.Vector3(),
    potE = new THREE.Vector3()
  const tmpA = {x: 0, y: 0, on: false},
    tmpB = {x: 0, y: 0, on: false}
  function potScreen(): {x: number; y: number; r: number} {
    stove.pot.getWorldPosition(potC)
    project(potC, tmpA)
    camera.getWorldDirection(potE)
    potE.cross(camera.up).normalize().multiplyScalar(-POT.r).add(potC)
    project(potE, tmpB)
    return {x: tmpA.x, y: tmpA.y, r: Math.hypot(tmpB.x - tmpA.x, tmpB.y - tmpA.y)}
  }

  return {
    renderer,
    scene,
    camera,
    room,
    stove,
    steam,
    sparks,
    bits,
    water,
    tea,
    get camName() {
      return camName
    },
    get size() {
      return {w: W, h: H}
    },
    set heat(k: number) {
      heat = k
    },
    get heat() {
      return heat
    },
    setCam,
    /** 竖屏大堂镜头横移到这个 x（米，0 = 正中） */
    pan(x: number) {
      panWant = x
    },
    setHour,
    shake(k: number) {
      shakeK = Math.max(shakeK, k)
    },
    render,
    pick,
    project,
    potScreen,
    room_bounds: ROOM,
    dispose() {
      room.dispose()
      stove.dispose()
      glows.dispose()
      flame.dispose()
      steam.dispose()
      sparks.dispose()
      bits.dispose()
      water.dispose()
      tea.dispose()
      glowTex.dispose()
      envMap.dispose()
      puffTex.dispose()
      dotTex.dispose()
      spot.shadow.map?.dispose()
      renderer.dispose()
      renderer.forceContextLoss()
    },
  }
}
