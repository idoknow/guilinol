/**
 * D式漂移 `europe.kart`（欧洲岛）项目插件（12-10 自查重做，见 PLAN.md「12-10 自查」）。
 *
 * 乘坐流程（围合 / 闸 / 出口通道 / 同队 / 视角）由框架按 ./flow.ts 全自动（12-10 起默认车后跟拍）；分座（维修道向西一字排开 6 辆，
 * 按 ctx.slot 坐，同班错时起步）+ 视线平滑在片区 lands/europe/karts.ts（registerSeat），赛道数学在 lands/europe/kart.ts。
 * 本文件管：
 *   - 大奖赛接管（race.ts，2 圈）：看灯 → 跑两圈冲线 → 冷却圈自动回车位；顶中小牌报灯 / 名次 / 圈（ride-hud.ts），冲线盖印；
 *     底部提示只在头几秒和漂移时出现（F / 触屏「冲」= 攒满放冲刺，松开方向也会自动冲）；
 *   - 车模：原位换成 kart-mesh.ts 高精车身（0 新增 DC）；漂移在路面留胎印（skid.ts，1 DC）；引擎 / 倒数 / 冲线声（audio.ts，走 parkSfxOut）；
 *   - 陈设：迷宫外沿轮胎旗杆、出口闸外照片取件亭（group.userData.exitHook）、彩蛋「起跑灯试反应」灯柱（F 起灯，灯灭瞬间再按 F）。
 *
 * 12-10 删掉的 V3 外壳（文件留着、不再引用，见 PLAN.md 孤儿清单）：车手俱乐部 / 涂装 / 改装 / 赛事门票 / 冲线战报海报（career / club-ui / poster）、
 * 发光赛道贴片 + 旋转金车展台（scenery 的 createTrackAtmosphere / createTrophyShowcase）、发光粒子与幽灵车（vfx）、英雄驾驶舱（hero-rig）。
 *
 * 预算：静态陈设 1 DC（起跑灯柱五盏灯同一网格，灯色改顶点色）+ 计时牌 1 DC + 胎印 1 DC（有印才画）；
 * 离设施 / 迷宫 / 牌坊 / 灯柱都超 70 m（移动 40 m）整组隐藏。`group.userData.budget` / `raceBudget` 实时给。
 */
import * as THREE from 'three'
import type { MldObstacle } from '../../../contract.ts'
import { insideObstacle, isWater } from '../../../collision.ts'
import { Bucket, Kit } from '../../../kit.ts'
import { getPathQuery } from '../../core/paths.ts'
import { pathEdgeDist } from '../../dress/queue-maze.ts'
import type { ModCtx, ModInstance, ModKey, ParkMod } from '../../mods/host.ts'
import { groundHeight } from '../../terrain.ts'
import { KART_RACERS, KART_SEATS, KART_TOWER, kartFrame, kartTrack, type KartFrame, type KartPose } from '../../lands/europe/kart.ts'
import { createLocalLink } from '../../play/glol-link.ts'
import { rideMovingHook } from '../../play/ride-flow.ts'
import { createKartAudio } from './audio.ts'
import { createBoard, type BoardShow } from './board.ts'
import flow from './flow.ts'
import { kartHelm } from './helm.ts'
import { createKartRigPatcher } from './kart-mesh.ts'
import {
  FAULT_S, KART_C, LIGHT_N, MOD_LABEL, REACT_MAX_S, RIDE_ID, deriveArch, deriveExitGate, faultAt, holdFor, lightsAt, pickBesideExit,
  pickPoles, reactionLabel, type LightState, type PlaceCtx, type XZ,
} from './layout.ts'
import { createKartNpcHook } from './npc.ts'
import { carPose, createRace, type RaceView } from './race.ts'
import { createKartRideHud, type KartHudShow } from './ride-hud.ts'
import { drawClubPavilion, drawGrandLightPost, drawGrandPole } from './scenery.ts'
import { createKartSkid } from './skid.ts'

const HIDE_M = { desktop: 70, mobile: 40 } as const
/** 大奖赛：第一名记「漂移王」。 */
const ACH_ID = 'merryland.kart.king'
const STEER_WORD = '开车'
/** 玩家在本项目这几段时，大奖赛接管自己这一班车（排队前不接管，V1 照旧）。 */
const ARMED_STAGES = new Set(['gate', 'load', 'seating', 'ride', 'landed'])
const SEATED_STAGES = new Set(['seating', 'ride', 'landed'])
/** 灯灭后五盏转绿的时长（秒）。 */
const GREEN_S = 1.5
/** 灯灭后底部「怎么开」提示留几秒。 */
const HINT_S = 6
/** F 触发半径（米）。 */
const NEAR_M = 2.1

const LIT_RED = 0xff2a20
const OFF = 0x3a1a18
const LIT_GREEN = 0x35e070
const LIT_AMBER = 0xffc21a

/** 赛中底栏（桌面）：F 不常驻，只在漂移提示里出现。 */
const RIDE_KEYS: readonly ModKey[] = [
  { k: 'W S', label: '油门 / 刹车' },
  { k: 'A D', label: '转向 · 弯心打满漂移' },
  { k: 'C', label: '换视角' },
  { k: 'R', label: '回正' },
]

/** 本网格顶点数（Bucket 非索引累计：part 的 index.count 之和）。 */
function vcount(b: Bucket): number {
  let n = 0
  for (const p of b.parts) n += p.geo.index ? p.geo.index.count : p.geo.attributes.position.count
  return n
}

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
    drawGrandPole(k, s, groundHeight(s.x, s.z), mobile)
    own.push({ kind: 'circle', x: s.x, z: s.z, r: 0.45, label: MOD_LABEL })
  }
  const kiosk = gate ? pickBesideExit(pc, gate, arch ? [[arch.x, arch.z]] : [], 6) : null
  if (kiosk) own.push(drawClubPavilion(k, kiosk, groundHeight(kiosk.x, kiosk.z), mobile))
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
    const info = drawGrandLightPost(k, post, groundHeight(post.x, post.z), mobile)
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

  const audio = createKartAudio()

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
  let eggLit = 0
  let eggGo = false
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

  // ── 大奖赛 ──
  const seats = ctx.tier === 'desktop' ? KART_SEATS : 4
  const race = createRace({ seats, seed: 0x6b617274 })
  const board = createBoard(ctx)
  if (board.mesh) group.add(board.mesh)
  const skid = createKartSkid(mobile, groundHeight)
  group.add(skid.mesh)
  const patcher = createKartRigPatcher(ctx.tier)
  let patched = false
  const hud = createKartRideHud()
  const link = createLocalLink(typeof localStorage === 'undefined' ? null : localStorage)
  let axisX = 0
  let axisY = 0
  let stagePrev: string | null = null
  let rideT = Infinity
  let goSeenT = -Infinity
  let told = false
  /** 这一趟玩家车真被大奖赛接管并发了车（免得接管失败时把上一场成绩再报一遍）。 */
  let raced = false
  /** 这一趟已盖过冲线印。 */
  let sealed = false
  let races = 0
  let prevLit = 0
  let prevBoost = false
  let finaleLine: string | null = null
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
  const skidPose: KartPose = { x: 0, z: 0, yaw: 0, roll: 0 }
  /** 复用传给 board.update / hud.sync，免得 step 每帧建对象。 */
  const boardShow: { -readonly [K in keyof BoardShow]: BoardShow[K] } = {
    lit: 0, green: false, lap: 0, laps: 0, rank: 0, charge: 0, drift: false, flash: false, boost: false,
  }
  const hudShow: { -readonly [K in keyof KartHudShow]: KartHudShow[K] } = {
    show: false, go: false, lit: 0, green: false, rank: 0, field: 0, lap: 0, laps: 0,
  }
  const probePose: KartPose = { x: 0, z: 0, yaw: 0, roll: 0 }
  const probeFrame: KartFrame = { x: 0, z: 0, psi: 0, k: 0 }
  let probeTr: ReturnType<typeof kartTrack> | null = null
  const probeTrack = () => (probeTr ??= kartTrack())
  /** 冲线 / 时间到那一刻：盖印 + 冲线声（一趟一次）。 */
  const finale = (v: RaceView) => {
    if (sealed) return
    sealed = true
    // 冲线这一刻整场多半还没收赛（race.result() 要等收赛才有），成绩取玩家这班的实时读数
    const solo = v.field < 2
    const secs = v.finished && Number.isFinite(v.lapT) && v.lapT > 0 ? `${v.lapT.toFixed(2)} 秒` : null
    const win = !solo && v.rank === 1 && v.finished
    let line: string
    if (v.timeUp) line = solo ? '时间到 · 冷却圈回车位' : `时间到 · 第 ${v.rank} 名`
    else if (solo) line = secs ? `${v.laps} 圈 ${secs}` : `跑完 ${v.laps} 圈`
    else line = `第 ${v.rank} 名${win ? ' · 漂移王' : ''}${secs ? ` · ${secs}` : ''}`
    finaleLine = line
    hud?.finale(v.timeUp ? '完赛' : '冲线', line)
    audio.playFinish(win)
  }
  const settle = () => {
    // landed 起：一班只结算一次（名次 + 圈速；第一名且不止一辆车记「漂移王」，首次解锁才弹提示，成绩已在冲线印上）
    if (told || !raced) return
    const r = race.result()
    if (!r) return
    told = true
    const king = r.rank === 1 && r.field >= 2 && r.finished
    const fresh = king ? link.achievement(ACH_ID) : false
    lastRes = { rank: r.rank, field: r.field, lapT: Number.isFinite(r.lapT) ? +r.lapT.toFixed(2) : null, finished: r.finished, king }
    if (fresh) toasts.push('解锁成就「漂移王」')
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
    // dyaw = 相机前向相对车头的水平偏角（度）
    const cv = me ? board.view() : null
    const a = cv ? Math.atan2(cv.fx, cv.fz) - probePose.yaw : NaN
    const dyaw = cv && Math.hypot(cv.fx, cv.fz) > 1e-6 ? +((Math.atan2(Math.sin(a), Math.cos(a)) * 180) / Math.PI).toFixed(1) : null
    return {
      stage: r?.stage ?? null, slot: r ? r.slot : null, races, hooked: live && kartHelm.pose === helmPose, steer: steering(), axis: [axisX, axisY],
      view, last: lastRes, board: board.mesh?.visible ?? false, pod: board.pod, dyaw,
      hud: { ...hudShow }, sealed, finale: finaleLine, patched, skid: skid.alive(),
      // 截图探针：玩家车位姿与牌面中心（都是 kart 局部系）
      me,
      boardAt: [KART_TOWER.x - KART_TOWER.hw - 0.12, KART_TOWER.z],
      cars: race.cars.map(c => (c ? { k: c.k, ph: c.ph, r: +c.r.toFixed(2), q: +c.q.toFixed(2), d: +c.d.toFixed(2), v: +c.v.toFixed(2), fin: Number.isFinite(c.finT) ? +(c.finT - c.heat.go).toFixed(2) : null } : null)),
      budget: { dc: (board.mesh ? 1 : 0) + 1, tri: board.tri + skid.tri },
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
  group.userData.raceBudget = { dc: (board.mesh ? 1 : 0) + 1, tri: board.tri + skid.tri }
  if (verify) ((globalThis as Record<string, unknown>).__mldKart as Record<string, unknown>).raceState = raceState
  const unhook = () => {
    live = false
    if (kartHelm.racer === helmRacer) kartHelm.racer = null
  }
  /** 漂移中的车在路面留胎印（玩家这一班 + 背景绕圈车；id 0..5 座位、6.. 绕圈车）。 */
  const markSkids = () => {
    const [cx, cz] = KART_C
    for (let i = 0; i < race.cars.length; i++) {
      const c = race.cars[i]
      if (c && c.drift && carPose(c, skidPose)) skid.mark(i, cx + skidPose.x, cz + skidPose.z, skidPose.yaw)
      else skid.lift(i)
    }
    for (let i = 0; i < race.bgs.length; i++) {
      const c = race.bgs[i]
      const id = KART_SEATS + i
      if (c && c.drift && carPose(c, skidPose)) skid.mark(id, cx + skidPose.x, cz + skidPose.z, skidPose.yaw)
      else skid.lift(id)
    }
  }

  return {
    group,
    busy: riding,
    steer: () => (steering() ? STEER_WORD : null),
    keys: () => (riding() ? RIDE_KEYS : null),
    axis(x, y) {
      axisX = x
      axisY = y
    },
    hud() {
      if (riding()) {
        // 看灯 / 名次 / 圈 / 冲线都在顶中小牌上；底部只在「刚开跑教一次」和「漂移攒气」时出声（其余返回 null = 不占底栏、触屏不出空键）
        const v = view
        if (!v || !v.go || !v.driving) return null
        if (v.drift && v.charge >= 1) return { prompt: '攒满了 · 松开冲', act: '冲' }
        if (v.drift) return { prompt: '漂移攒气 · 满了松开就冲', act: '冲' }
        if (v.lap === 1 && v.lapT < HINT_S) return { prompt: mobile ? '推摇杆加油 · 过弯往弯心打满就漂移' : 'W 加油 · 过弯往弯心打满方向就漂移', act: '冲' }
        return null
      }
      if (!canUse()) return null
      const s = stateNow()
      if (s.phase === 'count') return { prompt: '灯还没灭——别抢跑', act: '按' }
      if (s.phase === 'go' && s.since < REACT_MAX_S) return { prompt: '灯灭了！按', act: '起跑' }
      return { prompt: runs === 0 ? '起跑灯试反应 · 五灯全灭的瞬间再按一下' : '再来一把 · 起跑灯试反应', act: '起灯' }
    },
    interact() {
      audio.wake()
      if (riding()) {
        // 乘坐段 F / 触屏「冲」：蓄满时立刻放冲刺；没满按了也接住，免得落回乘坐流程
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
        audio.playFault()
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
    step(dt, t) {
      clock = t
      // ── 大奖赛：玩家这一班 ──
      const r = rideNow()
      const stage = r?.stage ?? null
      if (stage === 'ride' && stagePrev !== 'ride') {
        rideT = t
        races++
        told = false
        raced = false
        sealed = false
        finaleLine = null
        prevLit = 0
        prevBoost = false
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
      const me = pk >= 0 ? race.cars[pk] : null
      if (onBoard && view) {
        if (view.go && goSeenT < 0) goSeenT = t
        if (!view.go) goSeenT = -Infinity
        const posed = !!me && me.heat.player && stage === 'ride' && carPose(me, mePose)
        const green = view.go && t - goSeenT < GREEN_S
        boardShow.lit = view.lit
        boardShow.green = green
        boardShow.lap = view.lap
        boardShow.laps = view.laps
        boardShow.rank = view.rank
        boardShow.charge = view.charge
        boardShow.drift = view.drift
        boardShow.flash = view.flash
        boardShow.boost = view.boost
        board.update(boardShow, posed ? mePose : null, t, posed && !podCarProbe() ? board.view() : null)
        // 顶中小牌：乘坐段才出，冲线 / 时间到后收起（印章接手）
        hudShow.show = stage === 'ride' && !view.finished && !view.timeUp
        hudShow.go = view.go
        hudShow.lit = view.lit
        hudShow.green = green
        hudShow.rank = view.rank
        hudShow.field = view.field
        hudShow.lap = view.lap
        hudShow.laps = view.laps
        // 声：灯一盏一响、灭灯号、放冲刺、冲线
        if (stage === 'ride') {
          if (!view.go && view.lit > prevLit) audio.playCountBeep(view.lit)
          if (view.go && prevLit > 0) audio.playGoHorn()
          prevLit = view.go ? 0 : view.lit
          if (view.boost && !prevBoost) audio.playBoostPad()
          prevBoost = view.boost
          if (view.finished || view.timeUp) finale(view)
        }
      } else hudShow.show = false
      hud?.sync(hudShow)
      if (stage === 'ride' && view && me) {
        const charge = me.drift ? me.charge : 0
        audio.setDriveState({
          active: true,
          speed: me.v,
          throttle: drive ? Math.max(0, axisY) : 0.4,
          driftTier: !me.drift ? 0 : charge >= 1 ? 3 : charge >= 0.5 ? 2 : 1,
          boost: me.boostT > 0,
          idle: !view.go,
        })
      } else audio.setDriveState({ active: false, speed: 0, throttle: 0, driftTier: 0, boost: false, idle: false })

      // 车模：原位换高精车身（0 新增 DC，dispose 还原；队色照旧，不给玩家另涂）
      const pr = patcher.sync(group.parent?.parent ?? group.parent ?? null, pk >= 0 ? KART_RACERS + pk : null, null)
      if (pr.patched) patched = true

      const px = ctx.player.x
      const pz = ctx.player.z
      let d = Infinity
      for (const [x, z] of keys) d = Math.min(d, Math.hypot(px - x, pz - z))
      group.visible = d < hideM || onBoard
      if (!group.visible) return
      if (race.busy()) markSkids()
      skid.update(dt)
      if (!C) return
      const s = stateNow()
      if (s.phase === 'count') {
        if (s.lit > eggLit) audio.playCountBeep(s.lit)
        eggLit = s.lit
        eggGo = false
      } else if (s.phase === 'go' && !eggGo) {
        eggGo = true
        audio.playGoHorn()
      } else if (s.phase === 'idle') {
        eggLit = 0
        eggGo = false
      }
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
      skid.reset()
      hudShow.show = false
      hud?.sync(hudShow)
      audio.setDriveState({ active: false, speed: 0, throttle: 0, driftTier: 0, boost: false, idle: false })
      paint(0, LIT_RED)
    },
    dispose() {
      unhook()
      if (kartHelm.pose === helmPose) kartHelm.pose = null
      if (rideMovingHook.get(RIDE_ID) === npc.moving) rideMovingHook.delete(RIDE_ID)
      board.dispose()
      skid.dispose()
      patcher.restore()
      hud?.dispose()
      audio.dispose()
      if (verify) delete (globalThis as Record<string, unknown>).__mldKart
      for (let i = ctx.extra.length - 1; i >= 0; i--) if (ctx.extra[i].label === MOD_LABEL) ctx.extra.splice(i, 1)
      for (const m of meshes) m.geometry.dispose()
      group.clear()
    },
  }
}

const mod: ParkMod = { id: RIDE_ID, flow, mount }
export default mod
