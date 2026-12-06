/**
 * D式漂移 `europe.kart`（欧洲岛）V1 项目插件。
 *
 * 乘坐流程（围合 / 闸 / 出口通道 / 同队 / 自由视角）由框架按 ./flow.ts 全自动；分座（维修道向西一字排开 6 辆，
 * 按 ctx.slot 坐，同班错时起步）+ 视线平滑在片区 lands/europe/karts.ts（registerSeat），赛道数学在 lands/europe/kart.ts。
 * 本文件只管陈设与彩蛋：
 *   - 迷宫外沿「轮胎旗杆」：红白间色轮胎摞 + 黑白格旗（赛场味，替代空地画线；红白轮胎 = 赛道路肩色）；
 *   - 出口闸外「照片取件亭」：小亭占位（V2 照片取件钩子，group.userData.exitHook）；
 *   - 彩蛋「起跑灯试反应」：出口外路边一根五连起跑灯柱，F 起灯（红灯逐盏亮满）→ 随机停一会 → 齐灭 → 灯灭瞬间再按 F 出反应成绩；
 *     灭灯前抢按 = 抢跑，五灯红黄闪罚一次；记本次最好成绩。
 *
 * 预算：两档都是 1 DC（静态 cutout，与起跑灯柱的五盏灯同一网格，灯色改顶点色，不另起 DC）；
 * 桌面 ≈ 0.9k △、移动 ≈ 0.4k △（另：乘坐车队桌面 +5 辆 ≈ 2.1k △、移动 +3 辆 ≈ 1.1k △，走原有两张 InstancedMesh，不增 DC）（`group.userData.budget` 实时给）。离设施 / 迷宫 / 牌坊 / 灯柱都超 70 m（移动 40 m）整组隐藏。
 */
import * as THREE from 'three'
import type { MldObstacle } from '../../../contract.ts'
import { insideObstacle, isWater } from '../../../collision.ts'
import { Bucket, Kit } from '../../../kit.ts'
import { getPathQuery } from '../../core/paths.ts'
import { pathEdgeDist } from '../../dress/queue-maze.ts'
import type { ModCtx, ModInstance, ParkMod } from '../../mods/host.ts'
import { groundHeight } from '../../terrain.ts'
import { KART_SEATS, KART_TOWER, kartFrame, kartTrack, type KartFrame, type KartPose } from '../../lands/europe/kart.ts'
import { createLocalLink } from '../../play/glol-link.ts'
import { rideMovingHook } from '../../play/ride-flow.ts'
import { createBoard, type BoardShow } from './board.ts'
import flow from './flow.ts'
import { kartHelm } from './helm.ts'
import { createKartNpcHook } from './npc.ts'
import { carPose, createRace, type RaceView } from './race.ts'
import {
  FAULT_S, KART_C, LIGHT_N, MOD_LABEL, REACT_MAX_S, RIDE_ID, deriveArch, deriveExitGate, faultAt, holdFor, lightsAt, pickBesideExit,
  pickPoles, reactionLabel, type LightState, type PlaceCtx, type Spot, type XZ,
} from './layout.ts'

const HIDE_M = { desktop: 70, mobile: 40 } as const
/** V2 大奖赛：第一名记「漂移王」。 */
const ACH_ID = 'merryland.kart.king'
const STEER_WORD = '开车'
/** 玩家在本项目这几段时，大奖赛接管自己这一班车（排队前不接管，V1 照旧）。 */
const ARMED_STAGES = new Set(['gate', 'load', 'seating', 'ride', 'landed'])
const SEATED_STAGES = new Set(['seating', 'ride', 'landed'])
/** 灯灭后五盏转绿的时长（秒）。 */
const GREEN_S = 1.5
/** F 触发半径（米）。 */
const NEAR_M = 2.1

const RED = 0xd8262a
const WHITE = 0xf4f1ea
const INK = 0x1b1b1f
const STEEL = 0x8b9099
const ASPH = 0x3a3a3c
const YEL = 0xf2c21a
const BLUE = 0x2f7fd8
const CREAM = 0xf2ead8
const LIT_RED = 0xff2a20
const OFF = 0x3a1a18
const LIT_GREEN = 0x35e070
const LIT_AMBER = 0xffc21a

// ── 绘制 ─────────────────────────────────────────────────────────────

/** 轮胎旗杆（局部 +z = 朝迷宫）：三摞红白间色轮胎（每摞一只圆柱，色带按层）+ 钢杆 + 黑白格旗。 */
function drawPole(k: Kit, s: Spot, mobile: boolean): void {
  const p = k.at(s.x, groundHeight(s.x, s.z), s.z, s.ry)
  const seg = mobile ? 6 : 8
  const cols = [RED, WHITE, RED]
  for (let i = 0; i < cols.length; i++) p.cyl(i % 2 ? WHITE : cols[i], 0.4, 0.4, 0.2, seg, 0, i * 0.2, 0)
  p.cyl(INK, 0.2, 0.2, 0.04, seg, 0, 0.6, 0)
  p.cyl(STEEL, 0.035, 0.03, 2.3, 4, 0, 0.62, 0)
  // 旗：白底 + 两块黑格（四格对角），朝迷宫挑出
  const f = p.at(0.02, 2.25, 0.02)
  f.box(WHITE, 0.02, 0.4, 0.62, 0, 0, 0.32)
  f.box(INK, 0.024, 0.2, 0.31, 0, 0.1, 0.155)
  f.box(INK, 0.024, 0.2, 0.31, 0, -0.1, 0.465)
}

/** 照片取件亭（局部 +z = 正面朝出口闸）：矮柜台 + 两侧立柱 + 蓝顶 + 黑白格檐饰 + 样片板（V2 接照片购买）。 */
function drawKiosk(k: Kit, s: Spot, mobile: boolean): MldObstacle {
  const p = k.at(s.x, groundHeight(s.x, s.z), s.z, s.ry)
  const W = 1.8
  const D = 0.9
  p.block(ASPH, W, 1.0, D, 0, 0.5, 0)
  p.box(CREAM, W + 0.1, 0.06, D + 0.1, 0, 1.03, 0)
  for (const e of [-1, 1]) p.block(STEEL, 0.07, 1.4, 0.07, e * (W / 2 - 0.05), 1.7, -D / 2 + 0.07)
  p.box(BLUE, W + 0.3, 0.12, D + 0.35, 0, 2.45, -0.05)
  if (!mobile) for (let i = 0; i < 6; i++) p.box(i % 2 ? INK : WHITE, (W + 0.3) / 6, 0.1, 0.03, -(W + 0.3) / 2 + ((i + 0.5) * (W + 0.3)) / 6, 2.3, D / 2 + 0.14)
  p.box(YEL, 1.1, 0.7, 0.04, 0, 1.75, -D / 2 + 0.12)
  const pics = [0x8fc4e8, 0xf4c9a0, 0xb8d89a, 0xf0a8b8]
  for (let i = 0; i < 4; i++) p.plane(pics[i], 0.42, 0.28, -0.24 + (i % 2) * 0.48, 1.9 - Math.floor(i / 2) * 0.32, -D / 2 + 0.15)
  return { kind: 'box', x: s.x, z: s.z, hw: W / 2 + 0.15, hd: D / 2 + 0.2, rot: s.ry, label: MOD_LABEL }
}

/** 起跑灯柱静态部分（局部 +z = 朝出口闸）：圆墩 + 钢杆 + 黑灯排壳（五盏灯另画，顶点色逐帧改）。 */
function drawLightPost(k: Kit, s: Spot, mobile: boolean): { readonly gy: number; readonly ry: number } {
  const gy = groundHeight(s.x, s.z)
  const p = k.at(s.x, gy, s.z, s.ry)
  p.cyl(ASPH, 0.34, 0.38, 0.18, mobile ? 6 : 8, 0, 0, 0)
  p.cyl(STEEL, 0.05, 0.05, 1.8, 4, 0, 0.18, 0)
  p.box(INK, 1.0, 0.3, 0.14, 0, 2.15, 0)
  p.box(YEL, 1.06, 0.05, 0.16, 0, 2.33, 0)
  p.box(YEL, 1.06, 0.05, 0.16, 0, 1.97, 0)
  return { gy, ry: s.ry }
}

/** 本网格顶点数（Bucket 非索引累计：part 的 index.count 之和）。 */
function vcount(b: Bucket): number {
  let n = 0
  for (const p of b.parts) n += p.geo.index ? p.geo.index.count : p.geo.attributes.position.count
  return n
}

// ── 插件 ─────────────────────────────────────────────────────────────

const verify = (() => {
  try {
    return typeof location !== 'undefined' && new URLSearchParams(location.search).has('verify')
  } catch {
    return false
  }
})()

/** verify 专用探针（线上恒 false）：截图修前 / 修后同一时刻对照用，置 true = 亮格照旧挂车头（改前行为）。 */
const podCarProbe = () => verify && (globalThis as { __mldKartPodCar?: unknown }).__mldKartPodCar === true

function mount(ctx: ModCtx): ModInstance {
  const mobile = ctx.tier === 'mobile'
  const edgeDist = pathEdgeDist(ctx.paths ?? getPathQuery())
  const own: MldObstacle[] = []
  const pc: PlaceCtx = {
    edgeDist,
    blocked: (x, z, r) => insideObstacle(x, z, r, [...ctx.extra, ...own]) !== null,
    water: isWater,
  }
  const arch = deriveArch(ctx.extra)
  const gate = deriveExitGate(ctx.extra)
  const sb = new Bucket()
  const k = new Kit(sb)

  const poles = pickPoles(ctx.extra, pc, mobile ? 1 : 3)
  for (const s of poles) {
    drawPole(k, s, mobile)
    own.push({ kind: 'circle', x: s.x, z: s.z, r: 0.45, label: MOD_LABEL })
  }
  const kiosk = gate ? pickBesideExit(pc, gate, arch ? [[arch.x, arch.z]] : [], 6) : null
  if (kiosk) own.push(drawKiosk(k, kiosk, mobile))
  // 灯柱：离亭 ≥ 3.5 m、离牌坊 ≥ 7 m（两个 F 不抢）、离闸 ≥ 3 m（别堵出口）
  const avoid: XZ[] = []
  if (arch) avoid.push([arch.x, arch.z])
  const post = gate
    ? pickBesideExit(pc, gate, kiosk ? [...avoid, [kiosk.x, kiosk.z]] : avoid, kiosk ? 3.5 : 7, 0.9, 3)
    : null
  let postY = 0
  const lights: { v0: number; v1: number }[] = []
  if (post) {
    own.push({ kind: 'circle', x: post.x, z: post.z, r: 0.4, label: MOD_LABEL })
    const info = drawLightPost(k, post, mobile)
    postY = info.gy
    // 五盏灯（最后画，顶点色逐帧改写）：灯排局部系 x = −0.4…0.4，间距 0.2，贴灯排壳正面
    const pk = k.at(post.x, info.gy, post.z, post.ry)
    for (let i = 0; i < LIGHT_N; i++) {
      const v0 = vcount(sb)
      pk.box(OFF, 0.14, 0.14, 0.05, -0.4 + i * 0.2, 2.15, 0.09)
      lights.push({ v0, v1: vcount(sb) })
    }
  }
  const tri = Math.round(vcount(sb) / 3)

  const group = new THREE.Group()
  group.name = `mod:${RIDE_ID}`
  const meshes: THREE.Mesh[] = []
  const g = sb.build()
  const stat = g ? new THREE.Mesh(g, ctx.toon.slot('cutout', g)) : null
  if (stat) {
    stat.name = `${RIDE_ID}-dress`
    stat.matrixAutoUpdate = false
    stat.castShadow = false
    group.add(stat)
    meshes.push(stat)
  }
  ctx.extra.push(...own)
  group.userData.exitHook = kiosk ? { x: kiosk.x, z: kiosk.z, yaw: kiosk.ry, kind: 'photo', gate } : null
  group.userData.budget = { dc: meshes.length, tri }
  group.userData.easterEgg = post ? { x: post.x, z: post.z, y: postY, kind: 'start-lights' } : null

  // ── 彩蛋：起跑灯试反应 ──
  const C = stat ? (stat.geometry.attributes.color as THREE.BufferAttribute) : null
  const tmp = new THREE.Color()
  let lastKey = ''
  /** 五盏灯着色：lit 盏亮 hex 色，其余熄；key 没变不重写。 */
  const paint = (lit: number, hex: number) => {
    if (!C) return
    const key = `${lit}:${hex}`
    if (key === lastKey) return
    lastKey = key
    const a = C.array as Float32Array
    for (let i = 0; i < lights.length; i++) {
      tmp.setHex(i < lit ? hex : OFF)
      for (let v = lights[i].v0; v < lights[i].v1; v++) {
        a[v * 3] = tmp.r
        a[v * 3 + 1] = tmp.g
        a[v * 3 + 2] = tmp.b
      }
    }
    const first = lights[0].v0 * 3
    C.clearUpdateRanges()
    C.addUpdateRange(first, lights[lights.length - 1].v1 * 3 - first)
    C.needsUpdate = true
  }

  let clock = 0
  let startT = -Infinity
  let hold = 1
  let faultT = -Infinity
  let winT = -Infinity
  let runs = 0
  let faults = 0
  let wins = 0
  let best = Infinity
  let last = Infinity
  const toasts: string[] = []
  const near = (x: number, z: number, r: number) => Math.hypot(ctx.player.x - x, ctx.player.z - z) <= r
  const canUse = () => post !== null && !ctx.blocked() && near(post.x, post.z, NEAR_M)
  const stateNow = (): LightState => {
    if (clock - faultT < FAULT_S) return faultAt(clock - faultT)
    return lightsAt(clock - startT, hold)
  }
  const eggState = () => {
    const s = stateNow()
    return { at: post ? [post.x, post.z] : null, phase: s.phase, lit: s.lit, runs, faults, wins, best: Number.isFinite(best) ? best : null, last: Number.isFinite(last) ? last : null, poles: poles.length, kiosk: kiosk ? [kiosk.x, kiosk.z] : null }
  }
  group.userData.eggState = eggState
  if (verify) (globalThis as Record<string, unknown>).__mldKart = { eggState }

  const hideM = HIDE_M[ctx.tier]
  const keys: XZ[] = [KART_C]
  if (arch) keys.push([arch.x, arch.z])
  for (const s of poles) keys.push([s.x, s.z])
  if (kiosk) keys.push([kiosk.x, kiosk.z])
  if (post) keys.push([post.x, post.z])

  // ── V2 大奖赛 ──
  const seats = ctx.tier === 'desktop' ? KART_SEATS : 4
  const race = createRace({ seats, seed: 0x6b617274 })
  const board = createBoard(ctx)
  if (board.mesh) group.add(board.mesh)
  const link = createLocalLink(typeof localStorage === 'undefined' ? null : localStorage)
  let axisX = 0
  let axisY = 0
  let stagePrev: string | null = null
  let rideT = Infinity
  let goSeenT = -Infinity
  let told = false
  /** 这一趟玩家车真被大奖赛接管并发了车（免得接管失败时把上一场成绩再报一遍）。 */
  let raced = false
  let races = 0
  let lastRes: { rank: number; field: number; lapT: number | null; finished: boolean; king: boolean } | null = null
  const rideNow = () => {
    const r = ctx.ride?.()
    return r && r.id === RIDE_ID ? r : null
  }
  const riding = () => rideNow()?.stage === 'ride'
  let view: RaceView | null = null
  const steering = () => riding() && !!view && view.driving
  /** NPC 等车停稳再下：每辆车最近一次钩子调用的 (t, v1u, 大奖赛返回)，npc.moving 挂 rideMovingHook（sim 每帧每座位最多问一次；不分配）。 */
  const npc = createKartNpcHook(seats)
  /** 大奖赛接管乘坐车中（kartHelm.pose 常挂着记 V1 读数；不接管时返回 null = V1 行为不变）。 */
  let live = false
  const helmPose = (k: number, t: number, out: KartPose, v1u: number) => {
    const res = live ? race.pose(k, t, out, v1u) : null
    npc.log(k, t, v1u, res)
    return res
  }
  kartHelm.pose = helmPose
  rideMovingHook.set(RIDE_ID, npc.moving)
  /** 探针：绕圈车钩子最近一次被 karts.ts 问到的时刻。 */
  let racerCallT = NaN
  const helmRacer = (i: number, t: number, out: KartPose) => {
    racerCallT = t
    return race.racer(i, t, out)
  }
  const mePose: KartPose = { x: 0, z: 0, yaw: 0, roll: 0 }
  /** 复用传给 board.update，免得 step 每帧建对象。 */
  const boardShow: { -readonly [K in keyof BoardShow]: BoardShow[K] } = {
    lit: 0, green: false, lap: 0, laps: 0, rank: 0, charge: 0, drift: false, flash: false, boost: false,
  }
  const probePose: KartPose = { x: 0, z: 0, yaw: 0, roll: 0 }
  const probeFrame: KartFrame = { x: 0, z: 0, psi: 0, k: 0 }
  let probeTr: ReturnType<typeof kartTrack> | null = null
  const probeTrack = () => (probeTr ??= kartTrack())
  const settle = () => {
    // landed 起：一班只结算一次（名次 + 圈速；第一名且不止一辆车记「漂移王」）
    if (told || !raced) return
    const r = race.result()
    if (!r) return
    told = true
    const king = r.rank === 1 && r.field >= 2 && r.finished
    const fresh = king ? link.achievement(ACH_ID) : false
    lastRes = { rank: r.rank, field: r.field, lapT: Number.isFinite(r.lapT) ? +r.lapT.toFixed(2) : null, finished: r.finished, king }
    // 这趟只有自己一辆（前后没人同批上座）：只报圈速
    const head = r.field < 2
      ? r.finished ? `圈速 ${r.lapT.toFixed(2)} 秒 · 这趟就你一辆` : '时间到 · 这趟就你一辆'
      : r.finished ? `第 ${r.rank} 名 · 圈速 ${r.lapT.toFixed(2)} 秒` : `时间到 · 第 ${r.rank} 名`
    toasts.push(fresh ? `${head} · 解锁「漂移王」` : king ? `${head} · 漂移王` : head)
  }
  const raceState = () => {
    const r = rideNow()
    const c = r ? race.cars[Math.max(0, Math.min(KART_SEATS - 1, Math.floor(r.slot))) % seats] : null
    const me = (() => {
      if (!c) return null
      carPose(c, probePose)
      // inside = 往弯心打满的横轴符号（直道 = 0），截图脚本用它演示漂移
      const bend = c.ph === 'loop' ? kartFrame(probeTrack(), c.r + 1.5, probeFrame).k : 0
      const inside = bend < -1e-3 ? 1 : bend > 1e-3 ? -1 : 0
      return { x: +probePose.x.toFixed(2), z: +probePose.z.toFixed(2), yaw: +probePose.yaw.toFixed(3), ph: c.ph, inside }
    })()
    // dyaw = 相机前向相对车头的水平偏角（度）：第一人称漂移时就是改前亮格偏离画面中线的角度
    const cv = me ? board.view() : null
    const a = cv ? Math.atan2(cv.fx, cv.fz) - probePose.yaw : NaN
    const dyaw = cv && Math.hypot(cv.fx, cv.fz) > 1e-6 ? +((Math.atan2(Math.sin(a), Math.cos(a)) * 180) / Math.PI).toFixed(1) : null
    return {
      stage: r?.stage ?? null, slot: r ? r.slot : null, races, hooked: live && kartHelm.pose === helmPose, steer: steering(), axis: [axisX, axisY],
      view, last: lastRes, board: board.mesh?.visible ?? false, pod: board.pod, dyaw,
      // 截图探针：玩家车位姿与牌面中心（都是 kart 局部系）
      me,
      boardAt: [KART_TOWER.x - KART_TOWER.hw - 0.12, KART_TOWER.z],
      cars: race.cars.map(c => (c ? { k: c.k, ph: c.ph, r: +c.r.toFixed(2), q: +c.q.toFixed(2), d: +c.d.toFixed(2), v: +c.v.toFixed(2), fin: Number.isFinite(c.finT) ? +(c.finT - c.heat.go).toFixed(2) : null } : null)),
      budget: { dc: board.mesh ? 1 : 0, tri: board.tri },
      v1: npc.v1Log.map(([a, b]) => [+a.toFixed(2), Number.isFinite(b) ? +b.toFixed(2) : null]),
      // NPC 上下车钩子此刻对每辆车的回答（true = 在跑，false = 停在车位，null = 照 rideS）
      npc: npc.v1Log.map((_, k) => npc.moving(k, clock)),
      heats: race.heats.map(h => ({ id: h.id, depT: +h.depT.toFixed(2), go: Number.isNaN(h.go) ? null : +h.go.toFixed(2), player: h.player, n: h.cars.length, closed: h.closed })),
      // 背景绕圈车：接管中的角色 / 位置（null = 照 V1）；racerT = karts.ts 最近一次问绕圈车钩子的时刻（NaN = karts.ts 没接钩子）
      bg: race.bgs.map(c => (c ? { role: c.role, r: +c.r.toFixed(2), d: +c.d.toFixed(2), v: +c.v.toFixed(2), rank: c.heat.player ? race.rankOf(c) : null, fin: Number.isFinite(c.finT) ? +(c.finT - c.heat.go).toFixed(2) : null } : null)),
      racerT: Number.isFinite(racerCallT) ? +racerCallT.toFixed(2) : null,
      clock: +race.clock().toFixed(2),
    }
  }
  group.userData.raceState = raceState
  group.userData.raceBudget = { dc: board.mesh ? 1 : 0, tri: board.tri }
  if (verify) ((globalThis as Record<string, unknown>).__mldKart as Record<string, unknown>).raceState = raceState
  const unhook = () => {
    live = false
    if (kartHelm.racer === helmRacer) kartHelm.racer = null
  }

  return {
    group,
    busy: riding,
    steer: () => (steering() ? STEER_WORD : null),
    axis(x, y) {
      axisX = x
      axisY = y
    },
    hud() {
      if (riding()) {
        const v = view
        if (!v) return { prompt: '看灯，灯灭就走', act: '冲' }
        if (!v.go) return { prompt: '看灯，灯灭就走', act: '冲' }
        const solo = v.field < 2
        if (v.timeUp) return { prompt: solo ? '时间到' : `时间到 · 第 ${v.rank} 名`, act: '冲' }
        if (v.finished) return { prompt: solo ? '冲线' : `冲线 · 第 ${v.rank} 名`, act: '冲' }
        if (v.drift && v.charge >= 1) return { prompt: '满了，松开冲', act: '冲' }
        if (v.drift) return { prompt: '漂着呢，满了松开', act: '冲' }
        if (v.lapT < 5) return { prompt: '前推油门，往弯心打满能漂移', act: '冲' }
        return { prompt: solo ? `圈 ${v.lap}/${v.laps}` : `第 ${v.rank} 名 · 圈 ${v.lap}/${v.laps}`, act: '冲' }
      }
      if (!canUse()) return null
      const s = stateNow()
      if (s.phase === 'count') return { prompt: '灯还没灭——别抢跑', act: '按' }
      if (s.phase === 'go' && s.since < REACT_MAX_S) return { prompt: '灯灭了！按', act: '起跑' }
      return { prompt: runs === 0 ? '起跑灯试反应 · 五灯全灭的瞬间再按一下' : '再来一把 · 起跑灯试反应', act: '起灯' }
    },
    interact() {
      if (riding()) {
        // 乘坐段 F 全归「冲」（蓄满时立刻放冲刺；没满按了也接住，免得落回乘坐流程）
        race.fire()
        return true
      }
      if (!canUse()) return false
      const s = stateNow()
      if (s.phase === 'count') {
        // 抢跑
        faultT = clock
        startT = -Infinity
        faults++
        toasts.push(faults === 1 ? '抢跑！五灯一起闪——灯灭才能走，再来一把' : '又抢跑了，罚站')
        return true
      }
      if (s.phase === 'go') {
        startT = -Infinity
        if (s.since >= REACT_MAX_S) {
          toasts.push('灯早灭了——慢了，再来一把')
          return true
        }
        last = s.since
        wins++
        winT = clock
        const record = last < best
        if (record) best = last
        toasts.push(`反应 ${last.toFixed(2)} 秒 · ${reactionLabel(last)}${record && wins > 1 ? ' · 新纪录' : ''}`)
        return true
      }
      if (s.phase === 'fault') return true
      runs++
      hold = holdFor(runs)
      startT = clock
      faultT = -Infinity
      winT = -Infinity
      if (runs === 1) toasts.push('五盏红灯逐盏亮满、齐灭的瞬间再按 F——越快越好，灭灯前按算抢跑')
      return true
    },
    step(_dt, t) {
      clock = t
      // ── 大奖赛：玩家这一班 ──
      const r = rideNow()
      const stage = r?.stage ?? null
      if (stage === 'ride' && stagePrev !== 'ride') {
        rideT = t
        races++
        told = false
        raced = false
      }
      if (stage !== 'ride' && stage !== 'landed') rideT = Infinity
      stagePrev = stage
      const armed = !!stage && ARMED_STAGES.has(stage)
      race.arm(armed)
      const pk = r ? Math.max(0, Math.min(KART_SEATS - 1, Math.floor(r.slot))) % seats : -1
      race.setPlayer(pk, !!stage && SEATED_STAGES.has(stage), rideT, stage === 'ride')
      const drive = steering()
      race.input(drive ? axisX : 0, drive ? axisY : 0)
      if (armed || race.busy()) {
        if (kartHelm.pose !== helmPose) kartHelm.pose = helmPose
        live = true
        if (kartHelm.racer !== helmRacer) kartHelm.racer = helmRacer
        race.advance(t)
      } else unhook()
      view = armed ? race.view() : null
      if (stage === 'ride' && view?.go) raced = true
      if (!drive) axisX = axisY = 0
      if (stage === 'landed') settle()
      const onBoard = !!view && !!stage && SEATED_STAGES.has(stage)
      if (board.mesh) board.mesh.visible = onBoard
      if (onBoard && view) {
        if (view.go && goSeenT < 0) goSeenT = t
        if (!view.go) goSeenT = -Infinity
        const me = pk >= 0 ? race.cars[pk] : null
        const posed = !!me && me.heat.player && stage === 'ride' && carPose(me, mePose)
        boardShow.lit = view.lit
        boardShow.green = view.go && t - goSeenT < GREEN_S
        boardShow.lap = view.lap
        boardShow.laps = view.laps
        boardShow.rank = view.rank
        boardShow.charge = view.charge
        boardShow.drift = view.drift
        boardShow.flash = view.flash
        boardShow.boost = view.boost
        board.update(boardShow, posed ? mePose : null, t, posed && !podCarProbe() ? board.view() : null)
      }
      const px = ctx.player.x
      const pz = ctx.player.z
      let d = Infinity
      for (const [x, z] of keys) d = Math.min(d, Math.hypot(px - x, pz - z))
      group.visible = d < hideM || onBoard
      if (!group.visible || !C) return
      const s = stateNow()
      if (s.phase === 'fault') paint(s.lit, Math.floor((clock - faultT) / 0.15) % 2 ? LIT_AMBER : LIT_RED)
      else if (clock - winT < 1.6) paint(LIGHT_N, LIT_GREEN)
      else paint(s.phase === 'count' ? s.lit : 0, LIT_RED)
    },
    takeToast: () => toasts.shift() ?? null,
    reset() {
      unhook()
      axisX = axisY = 0
      startT = -Infinity
      faultT = -Infinity
      winT = -Infinity
      paint(0, LIT_RED)
    },
    dispose() {
      unhook()
      if (kartHelm.pose === helmPose) kartHelm.pose = null
      if (rideMovingHook.get(RIDE_ID) === npc.moving) rideMovingHook.delete(RIDE_ID)
      board.dispose()
      if (verify) delete (globalThis as Record<string, unknown>).__mldKart
      for (let i = ctx.extra.length - 1; i >= 0; i--) if (ctx.extra[i].label === MOD_LABEL) ctx.extra.splice(i, 1)
      for (const m of meshes) m.geometry.dispose()
      group.clear()
    },
  }
}

const mod: ParkMod = { id: RIDE_ID, flow, mount }
export default mod
