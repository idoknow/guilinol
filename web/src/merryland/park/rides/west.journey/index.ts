/**
 * 梦幻旅程 `west.journey`（美国西部，室内暗乘矿车）V1 项目插件。
 *
 * 乘坐流程（围合 / 闸 / 出口通道 / 同队 / 自由视角）由框架按 ./flow.ts 全自动；编组与分座 + 进馆走位在 ./seat.ts（片区 rides.ts 登记）。
 * 本文件：
 * - 拖挂车厢：编组后 5 节（头车是片区运转层骨），同一份 drawCart 几何并成一个网格，逐帧按 seat.ts 姿态改顶点；
 *   只在玩家进馆（上座 / 乘坐 / 落站）时显示。
 * - 排队区陈设：迷宫上空白柱黄檐骑楼（两片），迷宫外沿木桶 / 告示牌（无字色块）/ 矿车轮轮换。
 * - 出口外照片取件亭（V2 钩子占位）：`group.userData.exitHook`。
 * - 彩蛋「淘金槽」：迷宫外沿一条木淘金槽，F 晃锡盘，第 5 次淘出一块金块（金块顶点并在静态网格末尾，只改 y）。
 * - V2 同车厢打卡（./stamp.ts 纯逻辑 + ./stamp-view.ts 场景件）：乘坐段沿途 5 盏马灯到点亮，窗内 F 打卡；
 *   同车厢 NPC 按命中率自动打；本车厢前沿小牌显示 4 座 × 5 站灯格 + 打卡数；到站一行 toast + 成就。
 *
 * - V2 暗乘五幕（./acts.ts 纯逻辑 + ./act-view.ts 叠加发光网格）：幕灯跟本机乘客那节车厢渐亮渐暗，没人坐整馆待机；
 *   宝箱（箱体 + 铰在后沿的盖子）并在拖车网格末尾，本车厢接近时盖子 1 s 缓出掀开、箱里金光（幕灯网格通道 5）跟着亮，过后合上。
 *
 * 预算：一个静态 cutout 网格 + 一个拖车网格（含宝箱），二者互斥（进馆藏静态、出馆藏拖车）→ 任意时刻 1 DC（两档）；
 * 进馆另加幕灯网格 1 DC（只在馆内显示）；坐本项目时另加打卡网格 1 DC（desktop 292△ / mobile 220△），不坐不显示。
 */
import * as THREE from 'three'
import type { MldObstacle } from '../../../contract.ts'
import { Bucket, Kit } from '../../../kit.ts'
import { getPathQuery } from '../../core/paths.ts'
import { pathEdgeDist } from '../../dress/queue-maze.ts'
import { carMates, PLAYER_GROUP, playerBatch, rideBatch, rideQueue } from '../../life/ride-groups.ts'
import type { ModCtx, ModInstance, ParkMod } from '../../mods/host.ts'
import { createLocalLink } from '../../play/glol-link.ts'
import { npcBoardEnd, rideMovingHook } from '../../play/ride-flow.ts'
import type { RideStage } from '../../play/ride-flow.ts'
import { groundHeight } from '../../terrain.ts'
import flow from './flow.ts'
import { journeyOrbitYaw } from './cam.ts'
import { HALL, HIDE_M, inHall, MOD_LABEL, planJourney, PROP_R, rectAt, RIDE_ID, TROUGH_R, type XZ } from './layout.ts'
import { CART_GAP, CART_SEATS, drawCart, JOURNEY_CARS, journeyNpcMoving, journeyNpcWalk, journeyTrain, journeyUnseatPath, leadS, PARK_S, seatOf, type JourneyTrain } from './seat.ts'
import { arcOf, crossTau, StampRound, stampHud, STOPS, stampToast, type StampSeat } from './stamp.ts'
import { createStampView, PAL } from './stamp-view.ts'
import { ACTS, ActLights, actAt, actRanges, arcNear, CHEST, CHEST_BOX, ChestLid, LID_MAX, type ActRanges } from './acts.ts'
import { createActView } from './act-view.ts'

const verify = (() => {
  try {
    return typeof location !== 'undefined' && new URLSearchParams(location.search).has('verify')
  } catch {
    return false
  }
})()

const WHITE = 0xf2f0e6
const YELLOW = 0xf2c94c
const WOOD = 0x9a6a3e
const WOOD_D = 0x5e3a22
const IRON = 0x2b2d30
const RED = 0xc83a2a
const WATER = 0x5f9fc0
const GOLD = 0xf0c030
const TIN = 0x9a9890
const CHEST_WOOD = 0x8a5228
const CHEST_WOOD_L = 0xa86a36
const BRASS = 0xd8a830

// ── 绘制 ─────────────────────────────────────────────────────────────────────

const ROOF_H = 3.3

/** 骑楼檐（四角 a b c d）：两根木梁 + 黄檐板 + 外沿白挂板红压条。 */
function drawEave(k: Kit, corners: readonly XZ[], y: number, mobile: boolean): void {
  const [a, b, , d] = corners
  const cx = (corners[0][0] + corners[1][0] + corners[2][0] + corners[3][0]) / 4
  const cz = (corners[0][1] + corners[1][1] + corners[2][1] + corners[3][1]) / 4
  const lx = Math.hypot(b[0] - a[0], b[1] - a[1])
  const lz = Math.hypot(d[0] - a[0], d[1] - a[1])
  const ry = Math.atan2(b[0] - a[0], b[1] - a[1])
  const p = k.at(cx, y, cz, ry)
  for (const e of [-1, 1]) p.box(WOOD_D, 0.16, 0.2, lx + 0.4, e * (lz / 2), -0.12, 0)
  p.box(YELLOW, lz + 0.7, 0.1, lx + 0.2, 0, 0.03, 0)
  if (mobile) return
  for (const e of [-1, 1]) {
    p.box(WHITE, 0.06, 0.32, lx + 0.2, e * (lz / 2 + 0.35), -0.1, 0)
    p.box(RED, 0.08, 0.06, lx + 0.24, e * (lz / 2 + 0.36), 0.1, 0)
  }
}

function drawPost(k: Kit, x: number, y: number, z: number, mobile: boolean): void {
  k.block(WHITE, 0.34, 0.22, 0.34, x, y, z)
  k.cyl(WHITE, 0.13, 0.11, ROOF_H - 0.22, mobile ? 5 : 8, x, y + 0.22, z)
  if (!mobile) k.block(YELLOW, 0.3, 0.12, 0.3, x, y + ROOF_H - 0.32, z)
}

function drawBarrel(k: Kit, mobile: boolean): void {
  k.cyl(WOOD, 0.3, 0.3, 0.8, mobile ? 6 : 8, -0.15, 0, 0)
  if (!mobile) for (const y of [0.12, 0.62]) k.cyl(IRON, 0.31, 0.31, 0.06, 8, -0.15, y, 0, 0, 0, 0, true)
  k.cyl(WOOD, 0.22, 0.22, 0.56, mobile ? 6 : 8, 0.32, 0, 0.22)
}

function drawPoster(k: Kit, mobile: boolean): void {
  // 西部告示牌：两根木腿 + 木框 + 黄底色块（无字：红条 + 黑矿车剪影色块）
  for (const e of [-1, 1]) k.block(WOOD_D, 0.1, 1.9, 0.1, e * 0.45, 0, 0)
  k.box(WOOD_D, 1.06, 0.8, 0.08, 0, 1.45, 0)
  k.box(YELLOW, 0.9, 0.64, 0.02, 0, 1.45, 0.05)
  if (!mobile) {
    k.box(RED, 0.9, 0.08, 0.02, 0, 1.73, 0.06)
    k.box(IRON, 0.4, 0.18, 0.02, 0, 1.38, 0.065)
    for (const e of [-1, 1]) k.box(IRON, 0.1, 0.1, 0.02, e * 0.13, 1.25, 0.065)
  }
}

function drawWheel(k: Kit, mobile: boolean): void {
  // 斜靠木墩的矿车轮：铁轮圈 + 木毂 + 十字辐条
  k.block(WOOD, 0.5, 0.18, 0.5, 0.35, 0, -0.3)
  const p = k.at(0, 0, 0, 0, -0.25)
  p.cyl(IRON, 0.5, 0.5, 0.08, mobile ? 6 : 10, 0, 0.5, 0, 0, Math.PI / 2, 0, true)
  p.cyl(WOOD_D, 0.1, 0.1, 0.12, 6, 0, 0.5, -0.06, 0, Math.PI / 2)
  if (!mobile) for (const r of [0, Math.PI / 2]) p.box(WOOD_D, 0.9, 0.06, 0.04, 0, 0.5, 0, 0, 0, r)
}

/** 淘金槽（局部：槽身沿 x）：木腿 + 斜槽 + 水面 + 挡条 + 锡盘 + 麻袋。 */
function drawTrough(k: Kit, mobile: boolean): void {
  for (const x of [-0.8, 0.8]) for (const z of [-0.22, 0.22]) k.block(WOOD_D, 0.08, x < 0 ? 0.78 : 0.64, 0.08, x, 0, z)
  k.box(WOOD, 1.9, 0.1, 0.56, 0, 0.72, 0, 0, 0, -0.08)
  for (const z of [-0.27, 0.27]) k.box(WOOD_D, 1.9, 0.18, 0.04, 0, 0.8, z, 0, 0, -0.08)
  k.box(WATER, 1.8, 0.02, 0.48, 0, 0.79, 0, 0, 0, -0.08)
  if (!mobile) for (const x of [-0.4, 0.15, 0.6]) k.box(WOOD_D, 0.04, 0.05, 0.48, x, 0.81 - x * 0.08, 0)
  k.cyl(TIN, 0.26, 0.2, 0.06, mobile ? 6 : 10, -1.2, 0.05, 0.1)
  if (!mobile) k.cyl(0xc8a878, 0.2, 0.14, 0.42, 6, 1.2, 0, 0.12)
}

/** 金块（放在锡盘里），淘出前压到地下。 */
function drawNugget(k: Kit): void {
  k.cone(GOLD, 0.12, 0.14, 5, -1.2, 0.11, 0.1)
  k.cone(GOLD, 0.07, 0.09, 5, -1.1, 0.11, 0.17)
}

function drawPhoto(k: Kit, x: number, y: number, z: number, ry: number, mobile: boolean): void {
  const p = k.at(x, y, z, ry)
  // 白柱黄顶取件亭：台座 + 黄柜台 + 四白柱 + 黄顶红边 + 样片板（V2 照片取件钩子，无字）
  p.block(WOOD_D, 1.9, 0.12, 1.4, 0, 0, 0)
  p.block(YELLOW, 1.7, 1.0, 0.45, 0, 0.12, 0.42)
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) p.block(WHITE, 0.12, 2.3, 0.12, sx * 0.85, 0.12, sz * 0.62)
  p.box(YELLOW, 2.1, 0.12, 1.7, 0, 2.48, 0)
  if (!mobile) p.box(RED, 2.14, 0.08, 1.74, 0, 2.38, 0)
  p.box(IRON, 1.2, 0.8, 0.04, 0, 1.6, -0.6)
  if (!mobile) for (let i = 0; i < 4; i++) p.box([0xf4c9a0, 0x9cc7e0, 0xb8d89a, 0xf6e08a][i], 0.22, 0.26, 0.02, -0.42 + i * 0.28, 1.6, -0.57)
}

/** 宝箱箱体（箱局部：原点 = 箱底中心，箱口 +z）：木箱 + 箱里一层金 + 铜箍 / 锁扣。 */
function drawChestBody(k: Kit, mobile: boolean): void {
  const { w, h, d } = CHEST_BOX
  k.block(CHEST_WOOD, w, h, d, 0, 0, 0)
  k.box(GOLD, w - 0.1, 0.06, d - 0.1, 0, h, 0)
  if (mobile) return
  for (const x of [-0.3, 0.3]) k.box(BRASS, 0.07, h + 0.02, d + 0.02, x, h / 2, 0)
  k.box(BRASS, 0.14, 0.16, 0.03, 0, h - 0.09, d / 2 + 0.01)
}

/** 宝箱盖（盖局部：原点 = 后沿铰轴，盖身往 +z 伸）：盖板 + 拱顶一级 + 铜箍 + 前沿搭扣。 */
function drawChestLid(k: Kit, mobile: boolean): void {
  const { w, d } = CHEST_BOX
  k.box(CHEST_WOOD, w + 0.02, 0.16, d + 0.02, 0, 0.08, d / 2)
  if (mobile) return
  k.box(CHEST_WOOD_L, w + 0.02, 0.07, d - 0.15, 0, 0.19, d / 2)
  for (const x of [-0.3, 0.3]) k.box(BRASS, 0.07, 0.24, d + 0.04, x, 0.11, d / 2)
  k.box(BRASS, 0.12, 0.12, 0.03, 0, 0.02, d + 0.02)
}

function vcount(b: Bucket): number {
  let n = 0
  for (const p of b.parts) n += p.geo.index ? p.geo.index.count : p.geo.attributes.position.count
  return n
}

/** 第几盘出金。 */
export const PAN_GOLD_AT = 5
const PAN_M = 1.7
const PAN_TOASTS = ['晃了晃锡盘：只有河沙', '又是一盘沙，盘底亮了一下', '几粒金砂贴在盘沿上', '盘底沉着一层金砂——再来一盘']
const GOLD_TOAST = '金块！锡盘里躺着一块狗头金——梦幻旅程的金矿就在馆里'

function mount(ctx: ModCtx): ModInstance {
  const mobile = ctx.tier === 'mobile'
  const edgeDist = pathEdgeDist(ctx.paths ?? getPathQuery())
  const L = planJourney(ctx.extra, edgeDist, mobile)
  // V2-A：NPC 上下车跟本机玩家这一趟走（见 seat.ts journeyNpcMoving）
  rideMovingHook.set(RIDE_ID, journeyNpcMoving)
  const own: MldObstacle[] = []
  const sb = new Bucket()
  const k = new Kit(sb)

  if (L.maze) {
    const m = L.maze
    for (const p of L.posts) {
      if (!p) continue
      drawPost(k, p[0], groundHeight(p[0], p[1]), p[1], mobile)
      own.push({ kind: 'circle', x: p[0], z: p[1], r: 0.18, label: MOD_LABEL })
    }
    const yTop = groundHeight(...rectAt(m, m.depth / 2, m.width / 2)) + ROOF_H
    for (const [s0, s1] of [[0, m.depth / 2], [m.depth / 2, m.depth]] as const) {
      drawEave(k, [rectAt(m, s0 + 0.1, -0.45), rectAt(m, s1 - 0.1, -0.45), rectAt(m, s1 - 0.1, m.width + 0.45), rectAt(m, s0 + 0.1, m.width + 0.45)], yTop, mobile)
    }
  }
  for (const pr of L.props) {
    const [x, z] = pr.at
    const p = k.at(x, groundHeight(x, z), z, pr.ry)
    if (pr.kind === 'barrel') drawBarrel(p, mobile)
    else if (pr.kind === 'poster') drawPoster(p, mobile)
    else drawWheel(p, mobile)
    own.push({ kind: 'circle', x, z, r: PROP_R[pr.kind], label: MOD_LABEL })
  }
  if (L.photo) {
    const [x, z] = L.photo.at
    drawPhoto(k, x, groundHeight(x, z), z, L.photo.ry, mobile)
    own.push({ kind: 'circle', x, z, r: 1.0, label: MOD_LABEL })
  }
  // 淘金槽 + 金块（金块顶点在静态网格末尾，出金前压到地下）
  let nv0 = 0
  let nv1 = 0
  if (L.trough) {
    const [x, z] = L.trough.at
    const p = k.at(x, groundHeight(x, z), z, L.trough.ry)
    drawTrough(p, mobile)
    own.push({ kind: 'circle', x, z, r: TROUGH_R, label: MOD_LABEL })
    nv0 = vcount(sb)
    drawNugget(p)
    nv1 = vcount(sb)
  }

  const group = new THREE.Group()
  group.name = MOD_LABEL
  const meshes: THREE.Mesh[] = []
  const sg = sb.build()
  const stat = sg ? new THREE.Mesh(sg, ctx.toon.slot('cutout', sg)) : null
  if (stat) {
    stat.name = `${RIDE_ID}-dress`
    stat.matrixAutoUpdate = false
    group.add(stat)
    meshes.push(stat)
  }

  // 拖挂车厢（编组第 2…6 节）：同一份车厢几何复制 5 份，逐帧按 seat.ts 姿态改顶点 / 法线
  const tb = new Bucket()
  const tk = new Kit(tb)
  const trailers = JOURNEY_CARS - 1
  const perCar: number[] = []
  for (let i = 0; i < trailers; i++) {
    const v0 = vcount(tb)
    drawCart(tk, mobile)
    perCar.push(vcount(tb) - v0)
  }
  // 宝箱（V2）：箱体 + 盖子并在拖车网格末尾（同一 DC、同一套进馆显示）；箱体首帧定位一次，盖子按开合角重算
  const chestA = vcount(tb)
  drawChestBody(tk, mobile)
  const lidA = vcount(tb)
  drawChestLid(tk, mobile)
  const lidB = vcount(tb)
  const tg = tb.build()
  const train = tg && !tg.index ? new THREE.Mesh(tg, ctx.toon.slot('cutout', tg)) : null
  const baseP = train ? ((train.geometry.attributes.position as THREE.BufferAttribute).array as Float32Array).slice() : null
  const nAttr = train ? (train.geometry.attributes.normal as THREE.BufferAttribute | undefined) : undefined
  const baseN = nAttr ? (nAttr.array as Float32Array).slice() : null
  if (train) {
    train.name = `${RIDE_ID}-train`
    train.matrixAutoUpdate = false
    train.frustumCulled = false
    train.visible = false
    ;(train.geometry.attributes.position as THREE.BufferAttribute).setUsage(THREE.DynamicDrawUsage)
    nAttr?.setUsage(THREE.DynamicDrawUsage)
    group.add(train)
    meshes.push(train)
  }
  const cm = new THREE.Matrix4()
  const nm = new THREE.Matrix3()
  const v = new THREE.Vector3()
  const writeTrain = (t: number) => {
    const tr = journeyTrain()
    if (!train || !baseP || !tr) return
    const P = train.geometry.attributes.position as THREE.BufferAttribute
    const pa = P.array as Float32Array
    const na = nAttr ? (nAttr.array as Float32Array) : null
    let o = 0
    for (let i = 0; i < trailers; i++) {
      tr.carLocal(i + 1, t, cm)
      cm.premultiply(tr.site)
      nm.getNormalMatrix(cm)
      for (let j = 0; j < perCar[i]; j++, o++) {
        v.fromArray(baseP, o * 3).applyMatrix4(cm).toArray(pa, o * 3)
        if (na && baseN) v.fromArray(baseN, o * 3).applyMatrix3(nm).normalize().toArray(na, o * 3)
      }
    }
    P.needsUpdate = true
    if (nAttr) nAttr.needsUpdate = true
  }
  const chestM = new THREE.Matrix4()
  const lidM = new THREE.Matrix4()
  const hingeM = new THREE.Matrix4()
  const rotM = new THREE.Matrix4()
  let chestSite: THREE.Matrix4 | null = null
  let lidDrawn = NaN
  /** 宝箱：箱体随 site 定一次，盖子绕后沿铰轴（箱局部 x 轴）往后掀 angle 弧度。拖车每帧整条上传，这里只改顶点。 */
  const writeChest = (site: THREE.Matrix4, angle: number) => {
    if (!train || !baseP) return
    const pa = (train.geometry.attributes.position as THREE.BufferAttribute).array as Float32Array
    const na = nAttr ? (nAttr.array as Float32Array) : null
    const xf = (a: number, b: number, M: THREE.Matrix4) => {
      nm.getNormalMatrix(M)
      for (let o = a; o < b; o++) {
        v.fromArray(baseP, o * 3).applyMatrix4(M).toArray(pa, o * 3)
        if (na && baseN) v.fromArray(baseN, o * 3).applyMatrix3(nm).normalize().toArray(na, o * 3)
      }
    }
    if (chestSite !== site) {
      chestSite = site
      chestM.makeRotationY(CHEST.ry).setPosition(CHEST.at[0], CHEST.at[1], CHEST.at[2]).premultiply(site)
      xf(chestA, lidA, chestM)
      lidDrawn = NaN
    }
    if (Math.abs(angle - lidDrawn) < 1e-4) return
    lidDrawn = angle
    hingeM.makeTranslation(0, CHEST_BOX.h, -CHEST_BOX.d / 2)
    lidM.multiplyMatrices(chestM, hingeM).multiply(rotM.makeRotationX(-angle))
    xf(lidA, lidB, lidM)
  }

  // ── V2 暗乘五幕：幕灯（叠加发光网格，进馆显示）+ 宝箱开合 ──
  const av = createActView(mobile)
  if (av.mesh) group.add(av.mesh)
  const lights = new ActLights()
  const lid = new ChestLid()
  let ranges: ActRanges | null = null
  let chestS = 0
  let actRef: number | null = null
  let spin = 0

  ctx.extra.push(...own)
  group.userData.exitHook = L.photo ? { x: L.photo.at[0], z: L.photo.at[1], yaw: L.photo.ry, kind: 'photo' } : null
  group.userData.easterEgg = L.trough ? { x: L.trough.at[0], z: L.trough.at[1], kind: 'gold-pan' } : null

  // 金块显隐：改写静态网格末尾那段顶点的 y
  const SP = stat ? (stat.geometry.attributes.position as THREE.BufferAttribute) : null
  const nBase = SP && nv1 > nv0 ? (SP.array as Float32Array).slice(nv0 * 3, nv1 * 3) : null
  if (SP && nBase) SP.setUsage(THREE.DynamicDrawUsage)
  const showNugget = (on: boolean) => {
    if (!SP || !nBase) return
    const a = SP.array as Float32Array
    const dy = on ? 0 : -2
    for (let i = 0; i < nv1 - nv0; i++) a[(nv0 + i) * 3 + 1] = nBase[i * 3 + 1] + dy
    SP.clearUpdateRanges()
    SP.addUpdateRange(nv0 * 3, (nv1 - nv0) * 3)
    SP.needsUpdate = true
  }
  showNugget(false)

  let pans = 0
  const toasts: string[] = []
  const nearTrough = () => {
    if (!L.trough || ctx.blocked()) return false
    return Math.hypot(ctx.player.x - L.trough.at[0], ctx.player.z - L.trough.at[1]) < PAN_M
  }

  // ── V2 同车厢打卡 ──
  const sv = createStampView(ctx, CART_SEATS)
  if (sv.mesh) group.add(sv.mesh)
  const link = createLocalLink(typeof localStorage === 'undefined' ? null : localStorage)
  let round: StampRound | null = null
  /** 本轮已结算（小牌在落站段继续亮着结果）。 */
  let ended = false
  let runKey = NaN
  let seats: StampSeat[] = []
  let myCar = 0
  let tau = 0
  let stage: RideStage = 'idle'
  let lastResult: ReturnType<StampRound['result']> | null = null
  let stopS: number[] | null = null
  const hitT = STOPS.map(() => -Infinity)
  const carM = new THREE.Matrix4()
  const tmpC = new THREE.Color()
  const myRide = () => {
    const r = ctx.ride?.()
    return r && r.id === RIDE_ID ? r : null
  }
  const riding = () => myRide()?.stage === 'ride'
  const live = () => (round && !ended ? round : null)
  /** 本车厢 4 座谁坐（玩家那一班的名单；名单里没有玩家 = 只有自己）。 */
  const seatsOf = (slot: number): StampSeat[] => {
    const { car, k } = seatOf(slot)
    const out: StampSeat[] = Array.from({ length: CART_SEATS }, () => ({ role: 'empty' as const, group: -1 }))
    const b = playerBatch(RIDE_ID)
    if (b && b.layout.car === CART_SEATS && b.seats.some(x => x.kind === 'player' && seatOf(x.seat).car === car)) {
      for (const x of carMates(b, slot)) out[x.seat % CART_SEATS] = { role: x.kind === 'player' ? 'me' : x.kind === 'remote' ? 'real' : 'npc', group: x.group }
    }
    for (let i = 0; i < CART_SEATS; i++) if (i !== k && out[i].role === 'me') out[i] = { role: 'empty', group: -1 }
    out[k] = { role: 'me', group: PLAYER_GROUP }
    return out
  }
  const begin = (tr: JourneyTrain, slot: number) => {
    const L = tr.track.length
    stopS ??= STOPS.map(st => arcOf(tr.track.pts, tr.track.acc, st.at[0], st.at[1]))
    const run = tr.run
    myCar = seatOf(slot).car
    const off = myCar * CART_GAP
    const sAt = (x: number) => (x >= run.end ? PARK_S + L : leadS(run, run.start + x, L)) - off
    const cross = stopS.map(s => crossTau(sAt, s, L, 0, run.end))
    seats = seatsOf(slot)
    round = new StampRound(cross, seats, ((run.start * 1000) | 0) ^ (slot * 7919))
    runKey = run.start
    ended = false
    hitT.fill(-Infinity)
    lastResult = null
  }
  const finish = () => {
    const r = round
    if (!r || ended) return
    ended = true
    r.advance(Infinity)
    const res = r.result()
    lastResult = res
    if (res.n <= 0) return
    for (const a of res.awards) link.achievement(a)
    toasts.push(stampToast(res))
  }
  const pulse = (k: number) => 0.5 + 0.5 * Math.sin(k)
  /** 逐帧上色：马灯（本车厢的时刻）+ 小牌灯格 / 座标 / 打卡数。 */
  const paint = () => {
    const r = round
    for (let i = 0; i < STOPS.length; i++) {
      const st = r ? r.lamp(i, tau) : { s: 0, k: 0 }
      const c =
        st.s === 1 ? tmpC.copy(PAL.lampOff).lerp(PAL.lampPre, st.k)
        : st.s === 2 ? tmpC.copy(PAL.lampPre).lerp(PAL.lampOpen, pulse(tau * 14))
        : st.s === 3 ? tmpC.copy(PAL.lampDone).lerp(PAL.lampHit, Math.max(0, 1 - (tau - hitT[i]) / 0.5))
        : st.s === 4 ? PAL.lampMiss
        : PAL.lampOff
      sv.setLamp(i, c)
    }
    const open = r ? r.openAt(tau) : -1
    for (let k = 0; k < CART_SEATS; k++) {
      const role = seats[k]?.role ?? 'empty'
      sv.setMark(k, role === 'me' ? PAL.markMe : role === 'empty' ? PAL.cellEmpty : PAL.markSeat)
      for (let c = 0; c < sv.stops; c++) {
        const i = r ? (r.order[c] ?? -1) : c
        let col: THREE.Color = PAL.cellEmpty
        if (role !== 'empty') {
          const v = r && i >= 0 ? r.cells[k * r.n + i] : 0
          col = v === 1 ? (role === 'me' ? PAL.cellMine : PAL.cellHit) : v === 2 ? PAL.cellMiss : i === open && i >= 0 ? tmpC.copy(PAL.cellWait).lerp(PAL.cellOpen, pulse(tau * 14)) : PAL.cellWait
        }
        sv.setCell(k, c, col)
      }
    }
    sv.setCount(r ? r.car : lastResult ? lastResult.car : 0)
    sv.flush()
  }
  /** 打卡状态（验收 / Agent 探针用，只读）；?verify 下另挂 globalThis.__mldJourney。 */
  const stampState = () => {
    const r = round
    return {
      on: !!r && !ended, ended, stage, car: myCar, tau: +tau.toFixed(2),
      seats: seats.map(s => s.role),
      groups: seats.map(s => s.group),
      cross: r ? r.cross.map(x => +x.toFixed(2)) : null,
      order: r ? [...r.order] : null,
      open: r ? r.openAt(tau) : -1,
      next: r ? r.nextAt(tau) : -1,
      cells: r ? Array.from({ length: CART_SEATS }, (_, k) => [...r.cells.slice(k * r.n, (k + 1) * r.n)]) : null,
      carHits: r ? r.car : lastResult?.car ?? 0,
      mine: r && r.me >= 0 ? r.hits(r.me) : lastResult?.mine ?? 0,
      result: lastResult,
      visible: sv.mesh?.visible ?? false,
      budget: { dc: sv.mesh ? 1 : 0, tri: sv.tri },
    }
  }
  group.userData.stampState = stampState
  /** 幕灯 / 宝箱状态（验收 / Agent 探针用，只读）。 */
  const actState = () => ({
    act: actRef === null || !ranges ? -1 : actAt(actRef, ranges),
    name: actRef === null || !ranges ? '待机' : ACTS[actAt(actRef, ranges)].name,
    ref: actRef === null ? null : +actRef.toFixed(2),
    levels: Array.from(lights.level, x => +x.toFixed(3)),
    lid: +lid.p.toFixed(3),
    angle: +lid.angle.toFixed(3),
    visible: av.mesh?.visible ?? false,
    budget: { dc: av.mesh ? 1 : 0, tri: av.tri, trailerTri: train ? Math.round((train.geometry.attributes.position as THREE.BufferAttribute).count / 3) : 0 },
  })
  group.userData.actState = actState
  if (verify) {
    ;(globalThis as Record<string, unknown>).__mldJourney = {
      stampState,
      acts: actState,
      /** 排队牌坊口（F 入队点）与迷宫框（世界坐标），无头脚本找入队点用。 */
      geo: () => ({ arch: L.arch, maze: L.maze }),
      queue: () => rideQueue(RIDE_ID),
      batch: () => playerBatch(RIDE_ID),
      lastBatch: () => rideBatch(RIDE_ID),
    }
  }

  const keys: XZ[] = [HALL]
  if (L.maze) keys.push(rectAt(L.maze, L.maze.depth / 2, L.maze.width / 2))
  if (L.photo) keys.push(L.photo.at)
  const hideM = HIDE_M[ctx.tier]

  return {
    group,
    busy: riding,
    hud() {
      if (riding()) {
        const r = live()
        return { prompt: r ? stampHud(r, tau) : '沿途灯亮按 F 打卡', act: '打卡' }
      }
      return nearTrough() ? { prompt: pans >= PAN_GOLD_AT ? 'F 再晃一盘' : 'F 淘金', act: '淘金' } : null
    },
    interact() {
      if (riding()) {
        // 乘坐段 F 全归打卡（窗外按不扣分，只短锁防连按）
        const r = live()
        if (r && r.press(tau) === 'hit') {
          const i = r.openAt(tau)
          if (i >= 0) hitT[i] = tau
        }
        return true
      }
      if (!nearTrough()) return false
      pans++
      if (pans === PAN_GOLD_AT) {
        showNugget(true)
        toasts.push(GOLD_TOAST)
      } else toasts.push(pans > PAN_GOLD_AT ? '金块还在盘里——金矿在馆里头' : PAN_TOASTS[Math.min(pans - 1, PAN_TOASTS.length - 1)])
      return true
    },
    step(dt, t) {
      const px = ctx.player.x
      const pz = ctx.player.z
      // 进馆（上座 / 乘坐 / 落站）：显示拖车、藏排队陈设；馆外反之（任意时刻 1 DC）。列车状态还没绑上时按馆外算（拖车 / 宝箱没变换过，不能露）
      const tr = journeyTrain()
      const inside = !!tr && inHall(px, pz, 0.3)
      if (train) {
        train.visible = inside
        if (inside) writeTrain(t)
      }
      if (stat) stat.visible = !inside
      // V2 打卡：本项目上座 / 乘坐 / 落站时显示（马灯 + 本车厢小牌），乘坐段开新一轮、离开乘坐段结算
      const now = myRide()
      const st: RideStage = now ? now.stage : 'idle'
      if (st === 'ride' && tr && (!round || runKey !== tr.run.start)) begin(tr, now!.slot)
      if (st !== 'ride' && stage === 'ride') finish()
      if (st === 'seating' && stage !== 'seating' && now) {
        round = null
        ended = false
        seats = seatsOf(now.slot)
        myCar = seatOf(now.slot).car
        lastResult = null
      }
      stage = st
      const show = !!tr && (st === 'seating' || st === 'ride' || st === 'landed')
      if (sv.mesh) sv.mesh.visible = show
      if (show && tr) {
        tau = t - tr.run.start
        live()?.advance(tau)
        sv.place(tr.site, tr.carLocal(myCar, t, carM))
        paint()
      }
      // V2 暗乘五幕：参考点 = 本机乘客那节车厢的弧长（上座 / 乘坐 / 落站），否则整馆待机；宝箱跟同一参考点开合
      actRef = null
      if (tr) {
        if (!ranges) {
          ranges = actRanges(tr.track.pts, tr.track.acc)
          chestS = arcNear(tr.track.pts, tr.track.acc, CHEST.pass[0], CHEST.pass[1])
        }
        if (now && (st === 'seating' || st === 'ride' || st === 'landed')) actRef = leadS(tr.run, t, tr.track.length) - seatOf(now.slot).car * CART_GAP
      }
      const h = Math.min(0.25, Math.max(0, Number.isFinite(dt) ? dt : 0))
      if (ranges) {
        lights.step(h, actRef, ranges)
        lid.step(h, actRef, chestS, ranges.L)
      }
      if (av.mesh) av.mesh.visible = inside && !!tr
      if (inside && tr) {
        writeChest(tr.site, lid.angle)
        // 星河旋臂：待机慢转，星河幕亮起时转快一点（跟亮度连续变化，不跳）
        spin = (spin + h * (0.08 + 0.3 * lights.level[2])) % (Math.PI * 2)
        av.place(tr.site)
        av.spin(spin)
        av.setLevels(lights.level, lid.angle / LID_MAX)
        av.flush()
      }
      let d = Infinity
      for (const [x, z] of keys) d = Math.min(d, Math.hypot(px - x, pz - z))
      group.visible = d < hideM
    },
    takeToast: () => toasts.shift() ?? null,
    reset() {
      pans = 0
      showNugget(false)
      toasts.length = 0
      round = null
      ended = false
      lastResult = null
      stage = 'idle'
      if (sv.mesh) sv.mesh.visible = false
      lid.p = 0
      lights.reset()
      actRef = null
    },
    dispose() {
      if (verify) delete (globalThis as Record<string, unknown>).__mldJourney
      if (rideMovingHook.get(RIDE_ID) === journeyNpcMoving) rideMovingHook.delete(RIDE_ID)
      npcBoardEnd.delete(RIDE_ID)
      sv.dispose()
      av.dispose()
      for (let i = ctx.extra.length - 1; i >= 0; i--) if (ctx.extra[i].label === MOD_LABEL) ctx.extra.splice(i, 1)
      for (const m of meshes) m.geometry.dispose()
      group.clear()
    },
  }
}

const mod: ParkMod = { id: RIDE_ID, flow: { ...flow, unseatPath: journeyUnseatPath, npcWalk: journeyNpcWalk, camera: { ...flow.camera, orbitYaw: journeyOrbitYaw } }, mount }
export default mod
