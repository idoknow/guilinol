/**
 * 富甲天下棋盘小世界：渲染器、光照、镜头、天气，把 hall / board / scenery / skyworld / actors / carriers /
 * pieces / 卡 / 小剧场串起来。开场在桌游馆大厅里，四个人围着桌上的棋盘；镜头升到桌顶俯看，再穿云扎进去，
 * 之后跟拍当前行动的人。
 */
import * as THREE from 'three'
import type {CreateScene, FujiaScene, MapLive, MapPt, SceneOptions, Weather} from '../contract'
import {ROLE_IDS, type RoleId} from '../roles'
import {createActors} from './actors'
import {HALL_K, TABLE_Y, buildBoard, type Shared} from './board'
import {createCard3d} from './card-art'
import {createCarriers} from './carriers'
import {pureChunks} from './chunks'
import {cut} from './cutaway'
import {createDrama} from './drama'
import {createFestoon} from './festoon'
import {createFx} from './fx'
import {FLOOR_Y, HALL_ROOM, HALL_SPOTS, HALL_SUN, LAMP_X, LAMP_Y, buildHall} from './hall'
import {buildScenery} from './landmarks'
import {LOT_POS, OUTLINE, PLINTH_BOTTOM, TILE_DIR, TILE_POS, heightAt} from './layout'
import {newSky, skyAt} from './light'
import {mapShape, shootPortraits} from './mapview'
import {createPieces} from './pieces'
import {TIERS, createPost} from './post'
import {createSkills} from './skills'
import {buildSkyWorld} from './skyworld'
import {Bin, Tweens, clamp, easeInOut, easeOut, lerp, rng, smooth} from './util'

const PEAKS = [620, 560, 460, 340, 240]
const TREES = [2300, 2000, 1500, 1050, 700]
const BASE_EL = 0.92,
  EL_MIN = 0.55,
  EL_MAX = 1.3,
  AZ_SPAN = 0.6
/** 跟拍：离人 18、仰 35°、偏到身后侧 34° */
const CHASE_DIST = 18,
  CHASE_EL = 0.52,
  CHASE_SIDE = 0.6
const SHOP_FOV = 32,
  IN_FOV = 56
/** 大厅里的镜头：看桌面上方一点，从西南俯 23° 看过去，0 号（你）站在桌北冲着镜头 */
const HALL_T = new THREE.Vector3(0, TABLE_Y + 0.28 * HALL_K, 0)
const HALL_AZ = -0.35,
  HALL_EL = 0.4
/** 推镜起点：门口进来，略偏东 */
const ENTER_AZ = 0.32,
  ENTER_EL = 0.12
const HALL_SUN_COL = new THREE.Color(1, 0.76, 0.5)
const HALL_SKY = new THREE.Color(1, 0.88, 0.74)
const HALL_GROUND = new THREE.Color(0.32, 0.2, 0.12)
const HALL_FOG = new THREE.Color(0x2a1d14)
const TAU = Math.PI * 2
const wrap = (a: number) => a - TAU * Math.floor((a + Math.PI) / TAU)

function pickTier(opt?: number): {at: number; locked: boolean} {
  const q = new URLSearchParams(location.search).get('cardgfx')
  if (q !== null && /^[0-4]$/.test(q)) return {at: Number(q), locked: true}
  if (opt !== undefined) return {at: clamp(Math.round(opt), 0, 4), locked: true}
  let main: string | null = null
  try {
    main = localStorage.getItem('glol.gfx')
  } catch {
    /* 隐私模式 */
  }
  const small = matchMedia('(pointer: coarse)').matches || Math.min(screen.width, screen.height) < 700
  const cores = navigator.hardwareConcurrency || 8
  const weak = cores <= 4 || ((navigator as {deviceMemory?: number}).deviceMemory ?? 8) <= 4
  const auto = small ? (weak ? 3 : 2) : cores <= 4 ? 1 : 0
  const at = navigator.webdriver ? 3 : main === 'low' ? 3 : main === 'mid' ? Math.max(1, auto) : auto
  return {at, locked: false}
}
export const createScene: CreateScene = (opts: SceneOptions): FujiaScene => {
  const {canvas, tiles, seats} = opts
  const calm = !!opts.reducedMotion
  const picked = pickTier(opts.tier)
  let tierAt = picked.at
  let tier = TIERS[tierAt]

  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    stencil: false,
    powerPreference: 'high-performance',
  })
  const ratioOf = () => Math.min(Math.max(1, devicePixelRatio || 1), tier.ratio)
  renderer.setPixelRatio(ratioOf())
  renderer.outputColorSpace = THREE.SRGBColorSpace
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = THREE.PCFSoftShadowMap
  pureChunks(renderer)

  const bin = new Bin()
  const tweens = new Tweens()
  const scene = new THREE.Scene()
  const bg = new THREE.Color(0x07080c)
  scene.background = bg
  const fog = new THREE.FogExp2(0x101418, 0.0008)
  scene.fog = fog
  const camera = new THREE.PerspectiveCamera(SHOP_FOV, 1, 1, 3200)

  // 环境反射：暗屋里一盏暖灯、一扇冷窗，给漆木、骰子、棋子留高光。
  // 大厅另做一张：冷窗换成西窗斜阳，漆桌、地板掠射时反出来的是暖光，不是一片蓝
  let hallEnv: THREE.Texture | null = null
  {
    const env = new THREE.Scene()
    const parts: {dispose(): void}[] = []
    const box = new THREE.BoxGeometry(1, 1, 1),
      plane = new THREE.PlaneGeometry(1, 1)
    parts.push(box, plane)
    const add = (
      c: THREE.Color,
      geo: THREE.BufferGeometry,
      side: THREE.Side,
      sx: number,
      sy: number,
      sz: number,
      x: number,
      y: number,
      z: number,
      rx = 0,
    ) => {
      const mat = new THREE.MeshBasicMaterial({color: c, side})
      parts.push(mat)
      const m = new THREE.Mesh(geo, mat)
      m.scale.set(sx, sy, sz)
      m.position.set(x, y, z)
      m.rotation.x = rx
      env.add(m)
      return m
    }
    add(new THREE.Color(0x0b0806), box, THREE.BackSide, 44, 30, 44, 0, 8, 0)
    add(new THREE.Color(1, 0.62, 0.32).multiplyScalar(8), plane, THREE.DoubleSide, 6, 6, 1, 0, 17, 0, Math.PI / 2)
    const win = add(
      new THREE.Color(0.36, 0.48, 0.9).multiplyScalar(2.2),
      plane,
      THREE.DoubleSide,
      18,
      12,
      1,
      0,
      7,
      -21.5,
    )
    add(new THREE.Color(1, 0.5, 0.2).multiplyScalar(2), plane, THREE.DoubleSide, 2, 2.6, 1, -14, 10, 20)
    add(new THREE.Color(1, 0.5, 0.2).multiplyScalar(2), plane, THREE.DoubleSide, 2, 2.6, 1, 14, 10, 20)
    const pmrem = new THREE.PMREMGenerator(renderer)
    const target = bin.add(pmrem.fromScene(env, 0.03))
    ;(win.material as THREE.MeshBasicMaterial).color.setRGB(1, 0.6, 0.28).multiplyScalar(2.6)
    win.position.set(-21.5, 5, 0)
    win.rotation.set(0, Math.PI / 2, 0)
    hallEnv = bin.add(pmrem.fromScene(env, 0.03)).texture
    pmrem.dispose()
    for (const p of parts) p.dispose()
    scene.environment = target.texture
  }

  // ── 内容 ──
  const shared: Shared = {time: {value: 0}, night: {value: 0}, rain: {value: 0}}
  const board = buildBoard(tiles, shared, bin, tierAt >= 3)
  const scenery = buildScenery(shared, bin, PEAKS[tierAt], TREES[tierAt])
  const fx = createFx(bin, tier.density * (calm ? 0.5 : 1))
  const skyworld = buildSkyWorld(bin, tierAt >= 3)
  scene.add(skyworld.group, board.group, scenery.group, fx.group)

  // ── 灯 ──
  const sun = new THREE.DirectionalLight(0xffffff, 2)
  sun.shadow.bias = -0.0004
  sun.shadow.normalBias = 0.05
  sun.shadow.camera.near = 1
  sun.shadow.camera.far = 640
  const applyShadow = () => {
    sun.castShadow = tier.shadow > 0
    if (tier.shadow && sun.shadow.mapSize.x !== tier.shadow) {
      sun.shadow.mapSize.set(tier.shadow, tier.shadow)
      sun.shadow.map?.dispose()
      sun.shadow.map = null
    }
  }
  applyShadow()
  const hemi = new THREE.HemisphereLight(0xffffff, 0x222222, 0.8)
  const warm = new THREE.PointLight(0xffb070, 0, 150, 1.2)
  scene.add(sun, sun.target, hemi, warm)

  // 桌游馆大厅：入盘前的布景
  const hall = buildHall(bin)
  scene.add(hall.group)
  // 漆桌、托盘和大厅只在店里露面，挂大厅那张暖环境图。
  // 材质不自带 envMap 时 three 用 scene.environmentIntensity 顶掉 envMapIntensity，所以显式挂上
  for (const o of [...board.shop, hall.group]) {
    o.traverse(n => {
      const m = (n as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined
      if (!m?.isMeshStandardMaterial) return
      m.envMap = hallEnv
      m.envMapIntensity = 0.45
    })
  }

  // ── 镜头 ──
  // hall：桌游馆大厅里看四个人围桌；chase：入盘后跟在当前行动的人身后；aerial：入盘后拉高看整片天地
  type Mode = 'hall' | 'chase' | 'aerial'
  let mode: Mode = 'hall'
  /** 0 在店里，1 在棋盘小世界里 */
  let inside = 0
  /** 1 还在大厅（开场），0 已入盘。灯光按 hallK × (1 − inside) 从大厅过渡到小世界 */
  let hallK = 1
  /** 大厅镜头的广角：1 平视大厅，0 收成俯看棋盘的长焦 */
  let hallLens = 1
  let hallT = 0,
    hallDist = 728,
    hallFov = 44
  /** 开场推镜还没开始：镜头停在门口等 */
  let staged = false
  /** 开场推镜中：点屏幕快进 */
  let skippable = false
  const OVERVIEW = new THREE.Vector3(0, 0, 4)
  const cam = {target: OVERVIEW.clone(), dist: 260, az: 0, el: BASE_EL}
  const want = {target: OVERVIEW.clone(), dist: 260, az: 0, el: BASE_EL}
  let userAz = 0,
    userEl = 0,
    userZoom = 1,
    orbit = 0
  let overviewDist = 260
  // 横屏全景压低仰角：竖长的沙盘斜着看才铺得开，也看得见峰林的侧影
  let overEl = BASE_EL,
    overAz = 0,
    fitLow = -0.8
  let followP: THREE.Vector3 | null = null,
    followNear = 1
  let flying = true
  let running: {back: boolean} | null = null
  let W = 1,
    H = 1

  const fitPts: THREE.Vector3[] = []
  for (let i = 0; i < OUTLINE.length; i += 6) {
    const [x, z] = OUTLINE[i]
    const g = (Math.hypot(x, z) + 3) / Math.hypot(x, z)
    fitPts.push(new THREE.Vector3(x * g, PLINTH_BOTTOM, z * g), new THREE.Vector3(x * g, 6, z * g))
  }
  const tmpCam = new THREE.PerspectiveCamera()
  const tv = new THREE.Vector3()
  function place(c: THREE.PerspectiveCamera, t: THREE.Vector3, dist: number, az: number, el: number): void {
    c.position.set(
      t.x + Math.sin(az) * Math.cos(el) * dist,
      t.y + Math.sin(el) * dist,
      t.z + Math.cos(az) * Math.cos(el) * dist,
    )
    c.lookAt(t)
  }
  function fitDist(): number {
    tmpCam.copy(camera)
    tmpCam.fov = SHOP_FOV
    tmpCam.updateProjectionMatrix()
    for (let d = 60; d < 1200; d *= 1.03) {
      place(tmpCam, OVERVIEW, d, overAz, overEl)
      tmpCam.updateMatrixWorld()
      let ok = true
      for (const p of fitPts) {
        tv.copy(p).project(tmpCam)
        if (Math.abs(tv.x) > 0.94 || tv.y > 0.84 || tv.y < fitLow) {
          ok = false
          break
        }
      }
      if (ok) return d
    }
    return 1200
  }
  /** 大厅里镜头别穿墙：离墙、离书架留 1 m */
  function roomFit(dist: number, az: number, el: number): number {
    const sx = Math.abs(Math.sin(az)),
      sz = Math.abs(Math.cos(az))
    const h = Math.min(sx > 1e-3 ? (HALL_ROOM.x * HALL_K) / sx : 1e9, sz > 1e-3 ? (HALL_ROOM.z * HALL_K) / sz : 1e9)
    return Math.min(dist, h / Math.cos(el))
  }
  /** 门口的推镜起点 */
  function enterPose(): void {
    cam.target.copy(HALL_T).setY(FLOOR_Y + 1.15 * HALL_K)
    cam.az = ENTER_AZ
    cam.el = ENTER_EL
    cam.dist = roomFit(1600, ENTER_AZ, ENTER_EL)
  }
  /** 跟拍方位：人身后，偏到没有房子的那一侧，房子和前路都在画里 */
  function chaseAz(tile: number): number {
    const d = TILE_DIR[tile],
      p = TILE_POS[tile],
      lot = LOT_POS[tile]
    const sx = -d.z,
      sz = d.x
    const lotSide = Math.sign(sx * (lot.x - p.x) + sz * (lot.z - p.z)) || 1
    const vx = -d.x * Math.cos(CHASE_SIDE) - sx * lotSide * Math.sin(CHASE_SIDE)
    const vz = -d.z * Math.cos(CHASE_SIDE) - sz * lotSide * Math.sin(CHASE_SIDE)
    return Math.atan2(vx, vz)
  }

  // ── 后期 ──
  const post = createPost(renderer, scene, camera, tier)

  // ── 人、棋子、载具、卡、小剧场 ──
  const follow = (p: THREE.Vector3 | null, near = 1) => {
    followP = p
    followNear = p ? near : 1
  }
  // 本地开发：控制台 / 无头截图把镜头钉在某块地上看建筑（不给 near 就走正式的 look）
  if (import.meta.env.DEV)
    Object.assign(window, {
      __fujiaLook: (t: number | null, near?: number) =>
        near === undefined ? api.look(t) : follow(t === null ? null : LOT_POS[t].clone(), near),
    })
  /** look(tile)：镜头看着的那块地和那个点 */
  let looking: number | null = null
  let lookP: THREE.Vector3 | null = null
  /** 落定后冲着跟拍镜头、四分之三侧身，略偏向自家地块那边 */
  const faceYaw = (tile: number) => {
    const az = chaseAz(tile)
    const p = TILE_POS[tile],
      lot = LOT_POS[tile]
    const lotYaw = Math.atan2(lot.x - p.x, lot.z - p.z)
    return az + clamp(wrap(lotYaw - az), -0.62, 0.62)
  }
  const actors = createActors({tweens, fx, board, tiles, seats, bin, follow, faceYaw})
  const pieces = createPieces({
    scene,
    camera,
    tweens,
    fx,
    board,
    tiles,
    seats,
    bin,
    shared,
    actors,
    smoke: scenery.smoke,
    follow,
  })
  const carriers = createCarriers({tweens, fx, bin, group: fx.group, actors, follow})
  const card3d = createCard3d({camera, tweens, bin, from: seat => actors.head(seat)})
  const drama = createDrama({
    tweens,
    fx,
    bin,
    group: fx.group,
    camera,
    actors,
    carriers,
    tiles,
    owned: seat => pieces.owned(seat),
    follow,
    calm,
    die: () => pieces.die(),
    roof: tile => pieces.roofOf(tile),
  })
  const festoon = createFestoon({
    tweens,
    fx,
    bin,
    pieces,
    follow,
    calm,
    tier: () => tierAt,
    night: () => shared.night.value,
  })
  const skills = createSkills({tweens, fx, bin, group: fx.group, camera, actors, follow, calm, tier: () => tierAt})
  scene.add(actors.group, pieces.group, festoon.group, camera)
  let active = 0

  // ── 天色 / 天气 ──
  const sky = newSky()
  let hour = 6
  let mist = 0,
    rain = 0,
    weatherMist = 0
  const fogCol = new THREE.Color()
  const inCol = new THREE.Color()
  const RAIN_GREY = new THREE.Color(0.42, 0.45, 0.47)
  skyAt(hour, sky)

  function applySky(): void {
    skyAt(hour, sky)
    // 大厅：西窗斜阳、暖色天光、两盏宫灯；扎进棋盘时随 inside 换成小世界的天色
    const hk = hallK * (1 - inside)
    const dim = 1 - rain * 0.5 - mist * 0.35
    sun.color.copy(sky.sunColor).lerp(HALL_SUN_COL, hk)
    sun.intensity = lerp(sky.sunI * dim, 3.4, hk)
    hemi.color.copy(sky.hemiSky).lerp(HALL_SKY, hk)
    hemi.groundColor.copy(sky.hemiGround).lerp(HALL_GROUND, hk)
    hemi.intensity = lerp(sky.hemiI * (1 + mist * 0.25), 0.9, hk)
    shared.night.value = sky.night
    renderer.toneMappingExposure = lerp(sky.exposure, 1.05, hk)
    scene.environmentIntensity = lerp(sky.envI, 0.5, hk)
    // 店里：雾跟屋子一样暗，远处桌面沉进暗里。小世界里：雾是天边的颜色，远山一层层淡进天里
    inCol.copy(sky.haze).lerp(RAIN_GREY, rain * 0.45)
    bg.copy(sky.room).lerp(inCol, inside).lerp(HALL_FOG, hk)
    fogCol
      .copy(sky.room)
      .lerp(sky.haze, 0.18 * mist + 0.06)
      .lerp(inCol, inside)
      .lerp(HALL_FOG, hk)
    fog.color.copy(fogCol)
    const roomD = 0.00045 + mist * 0.0009 + rain * 0.0005
    const inD = (0.0034 + mist * 0.006 + rain * 0.003) * clamp(36 / Math.max(36, cam.dist), 0.12, 1)
    fog.density = lerp(lerp(roomD, inD, inside), 0.00007, hk)
    warm.intensity = lerp(sky.night * 120 * (1 - inside * 0.5), 2600, hk)
    warm.distance = lerp(150, 3200, hk)
    const inShop = inside < 0.5
    hall.group.visible = inShop && hallK > 0
    for (const o of board.shop) o.visible = inShop
  }

  // ── 输入：拖动转镜头、双指 / 滚轮缩放、点格子看地契、双击复位 ──
  const pointers = new Map<number, {x: number; y: number}>()
  let moved = 0,
    pinch0 = 0,
    zoom0 = 1
  let pickCb: ((tile: number) => void) | null = null
  const elBase = () => (mode === 'chase' ? CHASE_EL : mode === 'hall' ? HALL_EL : overEl)
  const onDown = (e: PointerEvent) => {
    canvas.setPointerCapture(e.pointerId)
    if (skippable) tweens.speed = 4
    pointers.set(e.pointerId, {x: e.clientX, y: e.clientY})
    moved = 0
    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()]
      pinch0 = Math.hypot(a.x - b.x, a.y - b.y)
      zoom0 = userZoom
    }
  }
  const onMove = (e: PointerEvent) => {
    const p = pointers.get(e.pointerId)
    if (!p) return
    const dx = e.clientX - p.x,
      dy = e.clientY - p.y
    p.x = e.clientX
    p.y = e.clientY
    moved += Math.abs(dx) + Math.abs(dy)
    if (pointers.size === 1) {
      const span = mode === 'chase' ? Math.PI : mode === 'hall' ? 1.4 : AZ_SPAN
      userAz = clamp(userAz - dx * 0.005, -span, span)
      const [lo, hi] = mode === 'chase' ? [0.14, 1.25] : mode === 'hall' ? [0.08, 1] : [EL_MIN, EL_MAX]
      userEl = clamp(userEl + dy * 0.004, lo - elBase(), hi - elBase())
    } else if (pointers.size === 2 && pinch0 > 0) {
      const [a, b] = [...pointers.values()]
      userZoom = clamp((zoom0 * pinch0) / Math.max(20, Math.hypot(a.x - b.x, a.y - b.y)), 0.45, 1.8)
    }
  }
  const onUp = (e: PointerEvent) => {
    const was = pointers.size
    pointers.delete(e.pointerId)
    if (was === 1 && moved < 8 && pickCb) {
      const rect = canvas.getBoundingClientRect()
      const x = e.clientX - rect.left,
        y = e.clientY - rect.top
      let best = -1,
        bd = 36
      for (let i = 0; i < tiles.length; i++) {
        const s = api.tileScreen(i)
        if (!s) continue
        const d = Math.hypot(s.x - x, s.y - y)
        if (d < bd) {
          bd = d
          best = i
        }
      }
      if (best >= 0) pickCb(best)
    }
    if (pointers.size < 2) pinch0 = 0
  }
  const onWheel = (e: WheelEvent) => {
    e.preventDefault()
    userZoom = clamp(userZoom * Math.exp(e.deltaY * 0.0012), 0.45, 1.8)
  }
  const onDbl = () => {
    userAz = userEl = 0
    userZoom = 1
  }
  canvas.addEventListener('pointerdown', onDown)
  canvas.addEventListener('pointermove', onMove)
  canvas.addEventListener('pointerup', onUp)
  canvas.addEventListener('pointercancel', onUp)
  canvas.addEventListener('wheel', onWheel, {passive: false})
  canvas.addEventListener('dblclick', onDbl)
  canvas.style.touchAction = 'none'

  // ── 镜头每帧 ──
  const tileP = (t: number) => new THREE.Vector3(TILE_POS[t].x, board.tileTop[t], TILE_POS[t].z)
  let shadowSpan = 0
  let lens = -1
  function updateLens(): void {
    const fov = lerp(lerp(SHOP_FOV, hallFov, hallLens * hallK), IN_FOV, inside)
    // 大厅 18 × 22 m，窗外山景在 17 m 外：远裁剪面拉远
    const far = hallK * (1 - inside) > 0.01 ? 7000 : 3200
    if (Math.abs(fov - lens) < 0.01 && far === camera.far) return
    lens = fov
    camera.fov = fov
    camera.far = far
    camera.near = lerp(1, 0.25, inside)
    camera.updateProjectionMatrix()
  }
  function updateCamera(dt: number): void {
    if (mode === 'chase') {
      const a = actors.list[active]
      const p = followP ?? a.root.position
      want.target.set(p.x, p.y + (followP ? 0.6 : 1.05), p.z)
      want.dist = Math.max(5, CHASE_DIST * followNear) * userZoom
      // 跑动时跟在身后，顺着跑的方向转；站定后回到地块旁的侧后方
      const lookAt = looking !== null && followP !== null && followP === lookP
      want.az =
        (lookAt && looking !== null
          ? chaseAz(looking)
          : running
            ? a.root.rotation.y + (running.back ? 0 : Math.PI) + 0.42
            : chaseAz(a.tile)) + userAz
      want.el = CHASE_EL + userEl
    } else if (mode === 'hall') {
      // 推镜结束后慢慢左右摇，90 秒一个来回
      hallT += dt
      want.target.copy(HALL_T)
      want.az = HALL_AZ + Math.sin(hallT * 0.07) * 0.18 + userAz
      want.el = HALL_EL + userEl
      want.dist = roomFit(hallDist * userZoom, want.az, want.el)
    } else {
      want.target.copy(OVERVIEW)
      want.dist = overviewDist * userZoom
      want.az = overAz + userAz
      want.el = overEl + userEl
    }
    if (!flying) {
      const k = 1 - Math.exp(-dt * (mode === 'chase' ? 3.4 : 2.6))
      cam.target.lerp(want.target, k)
      cam.dist = lerp(cam.dist, want.dist, k)
      userAz += orbit * dt
      cam.az += wrap(want.az - cam.az) * (1 - Math.exp(-dt * (mode === 'chase' ? 1.8 : 3)))
      cam.el = lerp(cam.el, want.el, 1 - Math.exp(-dt * 3))
    }
    place(camera, cam.target, cam.dist, cam.az, cam.el)
    // 跟拍时把挡在镜头和人之间的山树楼挖空
    cut.cam.value.copy(camera.position)
    cut.target.value.copy(cam.target)
    cut.strength.value = lerp(cut.strength.value, mode === 'chase' ? inside : 0, 1 - Math.exp(-dt * 4))
    // 太阳和影子跟着镜头看的地方；大厅里太阳钉在西窗外，影子罩住整间屋
    const inHall = hallK * (1 - inside) > 0.5
    if (inHall) {
      sun.target.position.set(0, FLOOR_Y, 0)
      sun.position.set(0, FLOOR_Y, 0).addScaledVector(HALL_SUN, 2600)
      // 暖灯挂在东边那盏宫灯里：漆桌上的高光正好是那盏灯的倒影，跟西窗斜阳一左一右
      warm.position.set(LAMP_X * HALL_K, FLOOR_Y + (LAMP_Y + 0.1) * HALL_K, 0)
    } else {
      sun.target.position.copy(cam.target)
      sun.position.copy(cam.target).addScaledVector(sky.sun, 300)
      warm.position.copy(cam.target).y += mode === 'chase' ? 12 : 28
    }
    const span = inHall ? 1650 : clamp(cam.dist * 0.75, 26, 190)
    if (Math.abs(span - shadowSpan) > 2) {
      shadowSpan = span
      const sc = sun.shadow.camera
      sc.left = sc.bottom = -span
      sc.right = sc.top = span
      sc.far = inHall ? 5200 : 640
      sc.updateProjectionMatrix()
      sun.shadow.normalBias = inHall ? 2 : 0.05
    }
  }

  // ── 掉帧降档 ──
  let acc = 0,
    frames = 0,
    spent = 0,
    warmUp = 0
  function watch(gap: number): void {
    if (picked.locked || gap > 0.25) return
    if (warmUp < 45) {
      warmUp++
      return
    }
    frames++
    spent += gap * tier.fps
    if (frames < 100) return
    const slow = spent / frames > 1.45
    frames = spent = 0
    if (slow && tierAt < TIERS.length - 1) {
      warmUp = 0
      tierAt++
      tier = TIERS[tierAt]
      renderer.setPixelRatio(ratioOf())
      renderer.setSize(W, H, false)
      post.setTier(tier)
      post.setSize(W, H, ratioOf())
      applyShadow()
    }
  }

  const litTo = (tile: number, v: number, ms: number) => {
    const l = scenery.lit[tile]
    const v0 = l.value
    void tweens.add(ms, k => {
      l.value = lerp(v0, v, k)
    })
  }

  let disposed = false
  const live: MapLive = {seats: seats.map((): MapPt | null => null), cam: {x: 0, z: 0, dx: 0, dz: -1}}
  let shots: string[] = []
  /** 拍胸像：手里的东西先举到胸前，拍完放下 */
  function shoot(list: readonly number[]): string[] {
    const ws = list.map(i => actors.gearOf(i))
    for (const w of ws) if (w) w.raise = 1
    actors.pose()
    const out = shootPortraits(
      renderer,
      list.map(i => ({actor: actors.list[i], color: seats[i].color})),
    )
    for (const w of ws) if (w) w.raise = 0
    actors.pose()
    return out
  }
  let gearCache: Promise<Partial<Record<RoleId, string>>> | null = null
  const api: FujiaScene = {
    ready: Promise.resolve(),
    async hall() {
      // 四个人围桌站好；镜头从门口推进来，绕到桌子西南，0 号（你）冲着镜头挥手
      await api.ready
      if (disposed) return
      mode = 'hall'
      staged = true
      hallK = hallLens = 1
      actors.list.forEach((a, i) => {
        const [x, z] = HALL_SPOTS[i % HALL_SPOTS.length]
        a.root.position.set(x * HALL_K, FLOOR_Y, z * HALL_K)
        a.root.rotation.y = Math.atan2(-x, -z * 0.35)
        a.root.scale.setScalar((1.72 * HALL_K) / a.height)
        a.raft.visible = false
        a.root.visible = true
      })
      enterPose()
      const tg0 = cam.target.clone(),
        d0 = cam.dist
      const d1 = roomFit(hallDist, HALL_AZ, HALL_EL)
      flying = skippable = true
      await tweens.add(calm ? 600 : 5600, k => {
        const e = easeInOut(k)
        cam.target.lerpVectors(tg0, HALL_T, e)
        cam.dist = roomFit(lerp(d0, d1, e), cam.az, cam.el)
        cam.az = lerp(ENTER_AZ, HALL_AZ, easeInOut(Math.min(1, k * 1.1)))
        cam.el = lerp(ENTER_EL, HALL_EL, e)
      })
      skippable = false
      tweens.speed = 1
      hallT = userAz = userEl = 0
      userZoom = 1
      flying = false
      void actors.wave(0, 1600)
    },
    async intro() {
      // ① 大厅里：镜头升到桌顶，俯看整张棋盘，焦距慢慢收长
      if (!staged) await api.hall()
      flying = skippable = true
      {
        const tg0 = cam.target.clone(),
          d0 = cam.dist,
          az0 = cam.az,
          el0 = cam.el
        const az1 = az0 + wrap(overAz - az0)
        await tweens.add(calm ? 600 : 2800, k => {
          const e = easeInOut(k)
          cam.target.lerpVectors(tg0, OVERVIEW, e)
          cam.dist = lerp(d0, overviewDist, e)
          cam.az = lerp(az0, az1, e)
          cam.el = lerp(el0, overEl, e)
          hallLens = 1 - e
        })
      }
      await tweens.wait(calm ? 100 : 500)
      // ② 扎进去：穿过一层云，店里的暗退掉，天地亮起来
      const at = tileP(0).setY(tileP(0).y + 1.05)
      const tg0 = cam.target.clone(),
        dist0 = cam.dist,
        az0 = cam.az,
        el0 = cam.el
      // 落地先停在一个低一点、远一点的机位：看得见十字街背后的城和峰林天际线，之后跟拍慢慢收近
      const az1 = chaseAz(0),
        dist1 = CHASE_DIST * 2.1
      const m0 = mist
      let left = false
      await tweens.add(calm ? 900 : 3200, k => {
        const e = easeInOut(k)
        cam.target.lerpVectors(tg0, at, easeOut(Math.min(1, k * 1.25)))
        cam.dist = dist0 * (dist1 / dist0) ** e
        cam.az = az0 + wrap(az1 - az0) * e
        cam.el = lerp(el0, CHASE_EL - 0.06, e)
        inside = smooth(0.3, 0.8, k)
        mist = Math.max(lerp(m0, weatherMist, k), Math.sin(Math.PI * smooth(0.2, 0.85, k)) * 0.9)
        // 雾最浓时大厅连同四个大人一起退场，人缩回棋子大小，等着从天上落下来
        if (!left && inside >= 0.5) {
          left = true
          for (const a of actors.list) {
            a.root.visible = false
            a.root.scale.setScalar(1)
          }
        }
      })
      skippable = false
      tweens.speed = 1
      hallK = 0
      inside = 1
      mist = weatherMist
      mode = 'chase'
      active = 0
      cam.az = wrap(cam.az)
      flying = false
      // ③ 四个人从天上落到十字街
      await Promise.all(seats.map((_, i) => actors.drop(i, i * (calm ? 120 : 420))))
    },
    async setClock(h, ms = 2400) {
      const d = (((h - hour) % 24) + 24) % 24
      if (d < 0.001) return
      const h0 = hour
      if (calm) ms = Math.min(ms, 600)
      await tweens.add(ms, k => {
        hour = (h0 + d * easeInOut(k)) % 24
      })
    },
    setWeather(w: Weather, ms = 2200) {
      const tr = w === 'rain' ? 1 : 0
      const tm = w === 'mist' ? 1 : w === 'rain' ? 0.3 : 0
      weatherMist = tm
      const r0 = rain,
        m0 = mist
      void tweens.add(calm ? 300 : ms, k => {
        rain = lerp(r0, tr, k)
        mist = lerp(m0, tm, k)
        shared.rain.value = rain
      })
    },
    rollDice(seat, values) {
      active = seat
      return pieces.rollDice(seat, values)
    },
    async move(seat, path, back) {
      active = seat
      running = {back: !!back}
      try {
        await actors.move(seat, path, back, calm ? 300 : seats[seat].ai ? 340 : 440)
      } finally {
        running = null
      }
    },
    fly(seat, path) {
      active = seat
      return path.length ? carriers.jet(seat, path[path.length - 1]) : Promise.resolve()
    },
    warp(seat, tile, by) {
      active = seat
      return carriers.warp(seat, tile, by)
    },
    async build(tile, seat, level) {
      if (level >= 4) litTo(tile, 1, 1200)
      await pieces.build(tile, seat, level)
    },
    async demolish(tile, level) {
      await drama.strike(tile)
      if (level < 4) litTo(tile, 0, 600)
      await pieces.demolish(tile, level)
    },
    coins(from, to, amount) {
      return pieces.coins(from, to, amount)
    },
    houseCoins(seat, toSeat, amount) {
      return pieces.houseCoins(seat, toSeat, amount)
    },
    card(seat, c) {
      return card3d.show(seat, c, calm ? 900 : 1500)
    },
    drama(seat, cardId) {
      return drama.card(seat, cardId)
    },
    item(seat, it, use) {
      return drama.item(seat, it, use)
    },
    arrive(seat, tile) {
      return drama.arrive(seat, tile)
    },
    async bankrupt(seat, owned) {
      for (const t of owned) litTo(t, 0, 800)
      await pieces.bankrupt(seat, owned)
    },
    async victory(seat) {
      active = seat
      followP = null
      void actors.cheer(seat)
      await tweens.wait(calm ? 300 : 1400)
      // 拉高：整张棋盘浮在云海上，胜者的房子一栋栋亮灯
      overviewDist = fitDist()
      userAz = userEl = 0
      userZoom = 1.05
      mode = 'aerial'
      const mine = [...pieces.houses.entries()].filter(([, h]) => h.seat === seat).map(([t]) => t)
      for (const t of mine) litTo(t, 1, 900)
      const lights = pieces.victoryLights(seat)
      const cols = ['#ffd890', '#d8e4ff']
      const pillars = scenery.pagodas.map((p, i) => fx.pillar(p, cols[i % 2], 46))
      void tweens.add(1400, k => {
        for (const pl of pillars) pl.set(Math.sin((k * Math.PI) / 2))
      })
      orbit = calm ? 0 : 0.08
      const r = rng(seat + 5)
      const shots = calm ? 4 : 16
      for (let i = 0; i < shots; i++) {
        void tweens.wait(600 + i * 320).then(() => {
          if (disposed) return
          const base =
            r() < 0.5 && scenery.pagodas.length
              ? scenery.pagodas[Math.floor(r() * scenery.pagodas.length)]
              : actors.pos(seat)
          const p = new THREE.Vector3(base.x + (r() - 0.5) * 26, 20 + r() * 14, base.z + (r() - 0.5) * 26)
          fx.firework(p, ['#ffcf73', '#ff8a5c', '#f4e9d0', seats[seat].color][i % 4])
        })
      }
      await lights
      await tweens.wait(calm ? 400 : 3600)
    },
    groupLit(list, seat) {
      return festoon.groupLit(list, seat)
    },
    mortgage(tile, on) {
      return pieces.mortgage(tile, on)
    },
    setSeason(list) {
      festoon.setSeason(list)
    },
    skill(seat, role, target) {
      active = seat
      return skills.skill(seat, role, target)
    },
    async setRole(seat, role) {
      await actors.ready
      if (disposed) return
      actors.setGear(seat, role)
      // 头一批胸像还没拍（ready 还在编译）就等它一起拍
      if (shots.length) {
        shots = shots.slice()
        shots[seat] = shoot([seat])[0]
      }
    },
    gearShots() {
      gearCache ??= (async () => {
        await api.ready
        const out: Partial<Record<RoleId, string>> = {}
        if (disposed || !actors.list[0]?.rig) return out
        const keep = actors.gearOf(0)?.role ?? null
        for (const id of ROLE_IDS) if (actors.setGear(0, id)) out[id] = shoot([0])[0]
        actors.setGear(0, keep)
        actors.pose()
        return out
      })()
      return gearCache
    },
    look(tile) {
      if (tile === null || !LOT_POS[tile]) {
        if (lookP && followP === lookP) follow(null)
        looking = null
        lookP = null
        return
      }
      const lot = LOT_POS[tile]
      looking = tile
      lookP = new THREE.Vector3(lot.x, heightAt(lot.x, lot.z) + 1, lot.z)
      follow(lookP, 0.62)
    },
    setActive(seat) {
      if (seat !== active) userAz = 0
      active = seat
    },
    tileScreen(tile) {
      tv.copy(tileP(tile)).project(camera)
      if (tv.z > 1 || Math.abs(tv.x) > 1.05 || Math.abs(tv.y) > 1.05) return null
      return {x: ((tv.x + 1) / 2) * W, y: ((1 - tv.y) / 2) * H}
    },
    onPick(cb) {
      pickCb = cb
    },
    mapShape,
    mapLive() {
      actors.list.forEach((a, i) => {
        live.seats[i] = hallK === 0 && a.root.visible && !a.out ? [a.root.position.x, a.root.position.z] : null
      })
      live.cam.x = camera.position.x
      live.cam.z = camera.position.z
      live.cam.dx = -Math.sin(cam.az)
      live.cam.dz = -Math.cos(cam.az)
      return live
    },
    portraits: () => shots,
    resize(w, h) {
      W = Math.max(1, Math.round(w))
      H = Math.max(1, Math.round(h))
      renderer.setPixelRatio(ratioOf())
      renderer.setSize(W, H, false)
      camera.aspect = W / H
      camera.updateProjectionMatrix()
      // 横屏全景从西边看：十字街在左、漓江下阳朔往右，沙盘长边横着铺满
      const wide = W > H * 1.15
      overEl = wide ? 0.74 : BASE_EL
      overAz = wide ? -Math.PI / 2 : 0
      fitLow = wide ? -0.7 : -0.8
      overviewDist = fitDist()
      post.setSize(W, H, ratioOf())
      // 竖屏：广角放大、镜头退远一点，四个人都在画里
      hallFov = W < H ? 58 : 44
      hallDist = 728 * Math.max(1, (1.25 / (W / H)) ** 0.45)
      if (!staged) enterPose()
    },
    frame(dt) {
      if (disposed) return
      acc += dt
      if (acc < 1 / tier.fps - 0.004) return
      const step = Math.min(acc, 0.1)
      watch(acc)
      acc = 0
      tweens.tick(step)
      applySky()
      board.update(sky, step)
      scenery.update(step, sky.night)
      actors.update(step)
      pieces.update(step)
      updateLens()
      updateCamera(step)
      // 招牌朝镜头、旺季花瓣要赶在 fx.update 之前补进粒子池
      skills.update(step)
      festoon.update(step)
      skyworld.update(step, sky, camera, inside, mist, rain)
      const a = actors.list[active]
      fx.ring.position.set(a.root.position.x, a.root.position.y + 0.05, a.root.position.z)
      fx.ring.visible = mode === 'chase' && a.root.visible && !a.out
      fx.update(step, {
        night: sky.night,
        rain,
        mist,
        focus: cam.target,
        camera,
        pxScale: (H * ratioOf()) / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))),
        smoke: scenery.smoke,
        lamps: scenery.lamps,
      })
      // 大厅里平视时不要移轴，升到桌顶俯看棋盘再慢慢加回来
      const hk = hallK * (1 - inside)
      const golden = clamp(1 - Math.abs(hour - 18) / 2.5) + clamp(1 - Math.abs(hour - 6.5) / 1.5) * 0.6
      post.setMood(lerp(sky.night, 0.45, hk), lerp(golden, 0.85, hk))
      post.setTilt((1 - inside * 0.85) * (1 - hallLens * hk * 0.85))
      post.render()
    },
    dispose() {
      if (disposed) return
      disposed = true
      tweens.clear()
      canvas.removeEventListener('pointerdown', onDown)
      canvas.removeEventListener('pointermove', onMove)
      canvas.removeEventListener('pointerup', onUp)
      canvas.removeEventListener('pointercancel', onUp)
      canvas.removeEventListener('wheel', onWheel)
      canvas.removeEventListener('dblclick', onDbl)
      festoon.dispose()
      skills.dispose()
      // 角色模型的几何体、贴图和主城共用缓存：交给角色管线自己放
      actors.dispose()
      scene.remove(actors.group)
      const seen = new Set<{dispose(): void}>()
      scene.traverse(o => {
        const m = o as THREE.Mesh
        if (m.geometry) seen.add(m.geometry)
        const mats = m.material ? (Array.isArray(m.material) ? m.material : [m.material]) : []
        for (const mat of mats) {
          seen.add(mat)
          for (const v of Object.values(mat)) if (v instanceof THREE.Texture) seen.add(v)
        }
      })
      for (const x of seen) x.dispose()
      bin.dispose()
      post.dispose()
      sun.shadow.map?.dispose()
      renderer.dispose()
      renderer.forceContextLoss()
    },
  }

  enterPose()
  applySky()
  updateLens()
  updateCamera(0)
  api.ready = (async () => {
    try {
      await renderer.compileAsync(scene, camera)
    } catch {
      /* 老驱动没有并行编译 */
    }
    await actors.ready
    if (disposed) return
    shots = shoot(seats.map((_, i) => i))
  })()
  return api
}
