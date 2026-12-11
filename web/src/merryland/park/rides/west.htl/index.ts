/**
 * 轰天雷 `west.htl`（美国西部）V4 · 30 m 图腾跳楼机。12-10 玩家投诉后整套重做：玩法回到跳楼机本身——
 * 慢慢被拉上去、在塔顶吊着等「数到三」、突然放、失重往下掉、气炮「轰」一下弹回半空。
 *
 * 模块分工（全部在 park/rides/west.htl/**）：
 * - ./timing.ts：一轮 44 s 的运行曲线（升 11 s → 悬停 2.6–5.2 s（每轮不同，中途假掉一下）→ 1.1 g 推落 → 气垫刹车 → 气炮三弹 → 缓降）；
 * - ./tower.ts：塔本体（片区 lands/west/rides.ts 调 htlTower）；./seat.ts / ./flow.ts / ./cam.ts：分座、上下台走位、相机；
 * - ./rider.ts：借本机角色坐上去：四个姿势（扶杠 / 举手 / 张臂 / 捂眼），失重时腿飘起来、刹车时压进座椅；第一视角缩头；
 * - ./game.ts：塔顶报数台词、「举手到底」判定、落体抓拍时刻（纯逻辑）；
 * - ./ui.ts：座上 HUD（姿势签条 / 高度牌 / 报数字幕 / 朱印）；./audio.ts：棘爪、风、锁扣、磁刹、气炮；
 * - ./fx.ts：气炮扬尘（单 Points，0 Mesh）；./props.ts：栈道、候车廊、炸药箱、马灯、引爆器（落底那一下把手压到底）。
 *
 * 乘坐中：F / 点签 = 换姿势；「放」后 0.3 s 自动按快门记一张票根（不弹窗，进票根册）；整段自由落体举着手 → 朱印「举手到底」+ 奖券 1 张。
 * 第一视角落体：眼位上浮、视角放宽（失重）；刹车：下压 + 轻抖（sin，不用随机）。
 *
 * 红线（park/kits/night-lamp.test.mjs）：桌面 = 1 个 night 网格 + 0 夜灯变体；移动 = 整组 1 个 Mesh（静态桶 + lightLamps）；
 * 扬尘是 Points 不算 Mesh；零 全局随机数。离塔 / 迷宫超 HIDE_M 整组隐藏（在座不隐藏）。
 */
import * as THREE from 'three'
import type { MldObstacle } from '../../../contract.ts'
import { insideObstacle, isWater } from '../../../collision.ts'
import { Bucket } from '../../../kit.ts'
import { requestTicket } from '../../../photo/ticket-api.ts'
import { getPathQuery } from '../../core/paths.ts'
import { pathEdgeDist } from '../../dress/queue-maze.ts'
import { lightLamps } from '../../kits/night-lamp.ts'
import type { ModCtx, ModInstance, ModKey, ModToast, ParkMod } from '../../mods/host.ts'
import { MLD_TICKET_STORAGE_KEY, createLocalLink } from '../../play/glol-link.ts'
import { browserStampStorage } from '../../play/stamps.ts'
import { groundHeight } from '../../terrain.ts'
import { createHtlAudio } from './audio.ts'
import { htlOrbitYaw } from './cam.ts'
import flow from './flow.ts'
import { createHtlDust } from './fx.ts'
import { HTL_RAISE_REWARD, createHtlTrip, htlLineAt, type HtlCallKind } from './game.ts'
import { buildHtlProps, type MazeRect, type PropKind } from './props.ts'
import { HTL_POSES, createHtlRider, type HtlPose } from './rider.ts'
import { HTL_DECK, htlUnseatPath } from './seat.ts'
import { HTL_CYCLE, HTL_POP_AFTER_DROP, HTL_TRAVEL_M, htlDropAt, htlDropCrossed, htlFeel, htlKin, type HtlStage } from './timing.ts'
import { createHtlHud } from './ui.ts'

export type { MazeRect, PropKind } from './props.ts'

type XZ = readonly [number, number]

export const RIDE_ID = 'west.htl'
const MOD_LABEL = `mod:${RIDE_ID}`

/** 第一视角低头角（rad，叠在座位视线 -7° 上）：升塔看远景；到顶半秒后低头看脚下；落体低着头；刹住抬回。 */
function tiltAt(k: { readonly stage: string; readonly u: number }): number {
  switch (k.stage) {
    case 'rise':
      return 0.06
    case 'hold':
      return k.u > 0.5 ? 0.62 : 0.12
    case 'drop':
      return 0.5
    case 'brake':
    case 'settle':
    case 'pop':
      return 0.18
    default:
      return 0
  }
}
const QLABEL = `queue:${RIDE_ID}`
const HIDE_M = { desktop: 95, mobile: 55 } as const
/** 塔位（MLD_SITES.hongtianlei 压缩后，与 lands/west/rides.ts 一致）。 */
const TOWER_C: XZ = [208.3, -27.9]
/** 出口通道（围合规划实测）：下客点 → 出口闸中点 → 园路端。 */
const UNLOAD: XZ = [214.48, -24.45]
const EXIT_GATE: XZ = [213.74, -27.22]
const EXIT_OUT: XZ = [213.43, -28.36]
/** 上客路末段（上客闸 → 上座点），陈设让开。 */
const LOAD_GATE: XZ = [212.24, -30.04]
/** 座面离站台地面（m）：高度牌 = 这个 + 升起量。 */
const SEAT_ABOVE_GROUND = HTL_DECK + 0.5
/** 升塔棘爪每过一节响一声（m）。 */
const CLACK_M = 1.5
/** 气炮三下的力度。 */
const BOOM_POWER = [1, 0.45, 0.2] as const

const VERIFY_MODE = (() => {
  try {
    return typeof location !== 'undefined' && new URLSearchParams(location.search).has('verify')
  } catch {
    return false
  }
})()

type Box = Extract<MldObstacle, { kind: 'box' }>
const isBox = (o: MldObstacle): o is Box => o.kind === 'box'
const dot = (a: XZ, b: XZ) => a[0] * b[0] + a[1] * b[1]

/** 碰撞表里本项目迷宫栏 → 外包矩形（u = 最长栏方向）。 */
export function deriveMazeRect(extra: readonly MldObstacle[]): MazeRect | null {
  const pts: XZ[] = []
  let u: XZ = [1, 0]
  let best = 0
  for (const o of extra) {
    if (o.label !== QLABEL || !isBox(o) || Math.abs(o.hd - 0.06) > 1e-3 || o.hw < 0.4) continue
    const r = o.rot ?? 0
    const d: XZ = [Math.cos(r), -Math.sin(r)]
    pts.push([o.x - d[0] * o.hw, o.z - d[1] * o.hw], [o.x + d[0] * o.hw, o.z + d[1] * o.hw])
    if (o.hw > best) {
      best = o.hw
      u = d
    }
  }
  if (pts.length < 6) return null
  const v: XZ = [-u[1], u[0]]
  let s0 = Infinity
  let s1 = -Infinity
  let t0 = Infinity
  let t1 = -Infinity
  for (const p of pts) {
    s0 = Math.min(s0, dot(p, u))
    s1 = Math.max(s1, dot(p, u))
    t0 = Math.min(t0, dot(p, v))
    t1 = Math.max(t1, dot(p, v))
  }
  return { o: [u[0] * s0 + v[0] * t0, u[1] * s0 + v[1] * t0], u, v, depth: s1 - s0, width: t1 - t0 }
}

/** 牌坊：两根 0.5 m 方柱中点。 */
export function deriveArchXZ(extra: readonly MldObstacle[]): XZ | null {
  const ps = extra.filter((o): o is Box => o.label === QLABEL && isBox(o) && Math.abs(o.hw - 0.25) < 1e-3 && Math.abs(o.hd - 0.25) < 1e-3)
  return ps.length >= 2 ? [(ps[0]!.x + ps[1]!.x) / 2, (ps[0]!.z + ps[1]!.z) / 2] : null
}

const rectAt = (m: MazeRect, s: number, t: number): XZ => [m.o[0] + m.u[0] * s + m.v[0] * t, m.o[1] + m.u[1] * s + m.v[1] * t]

function segDist(p: XZ, a: XZ, b: XZ): number {
  const dx = b[0] - a[0]
  const dz = b[1] - a[1]
  const L = dx * dx + dz * dz || 1
  const k = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / L))
  return Math.hypot(p[0] - a[0] - dx * k, p[1] - a[1] - dz * k)
}

export interface HtlLayout {
  readonly maze: MazeRect | null
  readonly props: readonly { readonly at: XZ; readonly kind: PropKind; readonly ry: number }[]
  readonly posts: readonly (XZ | null)[]
  readonly plunger: { readonly at: XZ; readonly ry: number } | null
}

const PROP_R: Record<PropKind, number> = { plunger: 0.45, crates: 0.7, lamp: 0.25 }

/** 纯布局（单测可直接调）：extra = 碰撞表（含迷宫栏 / 围合）。 */
export function planHtl(
  extra: readonly MldObstacle[],
  edgeDist: (x: number, z: number) => number,
  mobile: boolean,
  water: (x: number, z: number) => boolean = isWater,
): HtlLayout {
  const maze = deriveMazeRect(extra)
  const arch = deriveArchXZ(extra)
  const own: MldObstacle[] = []
  const free = (p: XZ, r: number, road = 0.35) =>
    edgeDist(p[0], p[1]) >= road && !water(p[0], p[1]) && insideObstacle(p[0], p[1], r, [...extra, ...own]) === null
  const load = flow.load ?? TOWER_C
  const keepOff = (p: XZ) => {
    if (arch && Math.hypot(p[0] - arch[0], p[1] - arch[1]) < 2.4) return false
    if (Math.hypot(p[0] - TOWER_C[0], p[1] - TOWER_C[1]) < 7.2) return false
    if (segDist(p, LOAD_GATE, load) < 1.6) return false
    return segDist(p, UNLOAD, EXIT_GATE) > 1.4 && segDist(p, EXIT_GATE, EXIT_OUT) > 1.6
  }
  const props: { at: XZ; kind: PropKind; ry: number }[] = []
  const posts: (XZ | null)[] = []
  if (maze) {
    for (const s of [0, maze.depth / 2, maze.depth]) {
      for (const [t, sgn] of [[0, -1], [maze.width, 1]] as const) {
        let got: XZ | null = null
        for (const off of [0.35, 0.6, 0.9]) {
          const p = rectAt(maze, s, t + sgn * off)
          if (free(p, 0.16, 0.1) && keepOff(p)) {
            got = p
            break
          }
        }
        posts.push(got)
        if (got) own.push({ kind: 'circle', x: got[0], z: got[1], r: 0.16, label: MOD_LABEL })
      }
    }
    const cand: XZ[] = []
    const per = 2 * (maze.depth + maze.width)
    for (let d = 0.9; d < per; d += 2.4) {
      let s: number
      let t: number
      if (d < maze.depth) [s, t] = [d, -1.0]
      else if (d < maze.depth + maze.width) [s, t] = [maze.depth + 1.0, d - maze.depth]
      else if (d < 2 * maze.depth + maze.width) [s, t] = [2 * maze.depth + maze.width - d, maze.width + 1.0]
      else [s, t] = [-1.0, per - d]
      cand.push(rectAt(maze, s, t))
    }
    if (arch) cand.sort((a, b) => Math.hypot(a[0] - arch[0], a[1] - arch[1]) - Math.hypot(b[0] - arch[0], b[1] - arch[1]))
    const cap = mobile ? 6 : 11
    const rot: PropKind[] = ['lamp', 'crates']
    let n = 0
    for (const p of cand) {
      if (props.length >= cap) break
      const kind: PropKind = props.length === 0 ? 'plunger' : rot[n % rot.length]!
      const r = PROP_R[kind]
      if (!free(p, r) || !keepOff(p)) continue
      const ry = kind === 'plunger' && arch ? Math.atan2(arch[0] - p[0], arch[1] - p[1]) : Math.atan2(maze.u[0], maze.u[1]) + props.length * 0.7
      props.push({ at: p, kind, ry })
      own.push({ kind: 'circle', x: p[0], z: p[1], r, label: MOD_LABEL })
      if (kind !== 'plunger') n++
    }
  }
  const pl = props.find(p => p.kind === 'plunger')
  return { maze, props, posts, plunger: pl ? { at: pl.at, ry: pl.ry } : null }
}

const smooth = (x: number) => {
  const k = Math.max(0, Math.min(1, x))
  return k * k * (3 - 2 * k)
}

/** 引爆器把手压下量（0 = 拔起，1 = 压到底）：气炮「轰」前 0.35 s 压下，压着 1.5 s，3 s 慢慢弹回。 */
export function plungerPress(t: number): number {
  if (!Number.isFinite(t)) return 0
  const k = Math.floor(t / HTL_CYCLE)
  for (const kk of [k, k - 1]) {
    const d = t - (kk * HTL_CYCLE + htlDropAt(kk) + HTL_POP_AFTER_DROP)
    if (d >= -0.35 && d < 0) return ((d + 0.35) / 0.35) ** 2
    if (d >= 0 && d < 1.5) return 1
    if (d >= 1.5 && d < 4.5) return 1 - smooth((d - 1.5) / 3)
  }
  return 0
}

const RIDE_KEYS: readonly ModKey[] = [
  { k: 'F', label: '换姿势' },
  { k: 'C', label: '换视角' },
  { k: 'R', label: '回正' },
]

const SHOT_LINE: Record<HtlPose, string> = {
  hold: '死死抓着护杠，从塔顶掉下来',
  raise: '双手离杠，从塔顶掉下来',
  spread: '张开双臂，从塔顶掉下来',
  cover: '捂着眼睛，从塔顶掉下来',
}
const shotLine = (pose: HtlPose, call: HtlCallKind) => (call === 'two' ? '说好数到三，数到二就放了' : SHOT_LINE[pose])

function mount(ctx: ModCtx): ModInstance {
  const mobile = ctx.tier === 'mobile'
  const edgeDist = pathEdgeDist(ctx.paths ?? getPathQuery())
  const L = planHtl(ctx.extra, edgeDist, mobile)
  const own: MldObstacle[] = []

  // ── 1. 陈设（静态桶 + 夜灯桶；移动档并成一个 Mesh） ─────────────────────────
  const sb = new Bucket()
  const lb = mobile ? sb : new Bucket()
  const built = buildHtlProps({ sb, lb, mobile, maze: L.maze, posts: L.posts, props: L.props, towerC: TOWER_C })
  for (const p of L.posts) if (p) own.push({ kind: 'circle', x: p[0], z: p[1], r: 0.16, label: MOD_LABEL })
  for (const pr of L.props) own.push({ kind: 'circle', x: pr.at[0], z: pr.at[1], r: PROP_R[pr.kind], label: MOD_LABEL })

  const group = new THREE.Group()
  group.name = MOD_LABEL
  const meshes: THREE.Mesh[] = []
  const add = (g: THREE.BufferGeometry | null, slot: 'cutout' | 'night', name: string) => {
    if (!g) return null
    const mesh = new THREE.Mesh(g, ctx.toon.slot(slot, g))
    mesh.name = name
    mesh.matrixAutoUpdate = false
    mesh.castShadow = false
    group.add(mesh)
    meshes.push(mesh)
    return mesh
  }
  const stat = add(sb.build(), 'cutout', `${RIDE_ID}-dress`)
  if (!mobile) add(lb.build(), 'night', `${RIDE_ID}-lamps`)
  else lightLamps(ctx.toon, stat, 'cutout')
  const dyn = built.bindDynamic(stat?.geometry ?? null)

  const dust = createHtlDust(mobile)
  group.add(dust.group)
  ctx.extra.push(...own)

  // ── 2. 座上：角色、玩法、HUD、声音 ─────────────────────────────────────────
  const rider = createHtlRider({ ctx, group, mobile })
  const trip = createHtlTrip()
  const audio = createHtlAudio()
  const link = createLocalLink(browserStampStorage(), MLD_TICKET_STORAGE_KEY)
  const cam = (ctx.player as unknown as { camera?: THREE.PerspectiveCamera }).camera ?? null

  const toasts: ModToast[] = []
  const toast = (text: string, prio: 'self' | 'npc' = 'self') => {
    if (toasts.length > 4) toasts.shift()
    toasts.push({ text, prio })
  }
  const rideNow = () => {
    const r = ctx.ride?.()
    return r && r.id === RIDE_ID ? r : null
  }
  const riding = () => rideNow()?.stage === 'ride'
  const cyclePose = () => {
    const i = HTL_POSES.findIndex(p => p.id === rider.pose)
    rider.setPose(HTL_POSES[(i + 1) % HTL_POSES.length]!.id)
  }
  const hud = createHtlHud({
    onPick: p => {
      audio.wake()
      if (riding() && rider.seated) rider.setPose(p)
    },
  })

  let clock = 0
  let prevT = NaN
  let prevStage: HtlStage | null = null
  let prevU = 0
  let popN = 0
  let clackN = -1
  let camFloat = 0
  /** 第一视角低头角（rad，平滑后）。 */
  let camTilt = 0
  let hinted = false
  let shots = 0
  let granted = 0
  let lastShot: { pose: HtlPose; call: HtlCallKind; ok: boolean | null } | null = null

  const keys: XZ[] = [TOWER_C]
  if (L.maze) keys.push(rectAt(L.maze, L.maze.depth / 2, L.maze.width / 2))
  const hideM = HIDE_M[ctx.tier]
  const baseY = groundHeight(TOWER_C[0], TOWER_C[1])

  const shoot = (t: number, pose: HtlPose, call: HtlCallKind) => {
    rider.holdVisible(0.6)
    const frame = rider.shotFrame(t)
    const m = Math.round(SEAT_ABOVE_GROUND + htlKin(t).lift * HTL_TRAVEL_M)
    const ok = requestTicket({
      source: 'west.htl',
      title: '轰天雷',
      line: shotLine(pose, call),
      stamp: '失重一刻',
      tag: { pose, call, m },
      open: false,
      ...(frame ? { frame } : {}),
    })
    lastShot = { pose, call, ok }
    if (ok) shots++
  }

  /**
   * 第一视角叠加（每帧乘坐相机重设基准，这里只往上叠）：失重眼位上浮 + 视角放宽，刹车 / 气炮下压 + 轻抖；
   * 到顶半秒后低头——看见自己的腿悬在 37 m 半空、脚下整个园子，落体里一直低着头，刹住再抬回来。
   */
  const stepCamera = (dt: number, t: number, on: boolean) => {
    camTilt += ((on ? tiltAt(htlKin(t)) : 0) - camTilt) * (1 - Math.exp(-dt * 2.2))
    const want = on ? htlFeel(t).g : 1
    const f = want < 0.6 ? (0.6 - want) / 0.6 : want > 1.4 ? -Math.min(1, (want - 1.4) / 2) : 0
    camFloat += (f - camFloat) * (1 - Math.exp(-dt * 10))
    if (!cam || !on || (Math.abs(camFloat) < 1e-3 && camTilt < 1e-3)) return
    if (camTilt > 1e-3) cam.rotateX(-camTilt)
    if (camFloat > 0) {
      cam.position.y += 0.07 * camFloat
      cam.fov += 7 * camFloat
    } else {
      const p = -camFloat
      cam.position.y -= 0.09 * p
      cam.position.x += Math.sin(t * 41) * 0.022 * p
      cam.position.z += Math.cos(t * 37) * 0.018 * p
      cam.fov -= 2 * p
    }
    cam.updateProjectionMatrix()
    cam.updateMatrixWorld()
  }

  const probe = () => {
    const kin = htlKin(clock)
    const r = rideNow()
    return {
      stage: r?.stage ?? 'idle',
      slot: r?.slot ?? null,
      c: kin.c,
      k: kin.k,
      phase: kin.stage,
      lift: kin.lift,
      heightM: SEAT_ABOVE_GROUND + kin.lift * HTL_TRAVEL_M,
      line: htlLineAt(clock)?.text ?? null,
      seated: rider.seated,
      first: rider.first,
      pose: rider.pose,
      trip: trip.state(),
      shots,
      granted,
      lastShot,
      dust: dust.stats(),
      press: plungerPress(clock),
      setPose: (p: HtlPose) => rider.setPose(p),
    }
  }
  group.userData.htlState = probe
  if (VERIFY_MODE) (globalThis as Record<string, unknown>).__mldHtl = probe

  return {
    group,
    busy: () => riding(),
    keys: () => (riding() ? RIDE_KEYS : null),
    clearAt: () => rider.clearAt(),
    interact() {
      if (!riding()) return false
      audio.wake()
      if (rider.seated) cyclePose()
      return true
    },

    step(dt, t, night) {
      clock = t
      const px = ctx.player.x
      const pz = ctx.player.z
      let d = Infinity
      for (const [x, z] of keys) d = Math.min(d, Math.hypot(px - x, pz - z))
      const dTower = Math.hypot(px - TOWER_C[0], pz - TOWER_C[1])
      const r = rideNow()
      const inRide = r?.stage === 'ride'
      group.visible = inRide || !!r || d < hideM

      rider.step(dt, t)
      const onSeat = inRide && rider.seated
      const kin = htlKin(t)
      const near = group.visible

      // 声音与扬尘：跟塔的同一条时钟走（排队的人一样听到看到）
      audio.setDistance(dTower, onSeat)
      if (near) {
        if (kin.stage === 'rise') {
          const n = Math.floor((kin.lift * HTL_TRAVEL_M) / CLACK_M)
          if (clackN >= 0 && n !== clackN) audio.clack()
          clackN = n
        } else clackN = -1
        if (!isNaN(htlDropCrossed(prevT, t))) audio.release()
        if (kin.stage === 'brake' && prevStage === 'drop') audio.brake()
        if (kin.stage === 'pop' && (prevStage !== 'pop' || kin.u < prevU - 1e-6)) {
          const p = BOOM_POWER[Math.min(popN, BOOM_POWER.length - 1)]!
          audio.boom(p)
          dust.burst(TOWER_C[0], baseY + 0.3, TOWER_C[1], p)
          popN++
        }
        if (kin.stage !== 'pop' && kin.stage !== 'settle') popN = 0
      }
      audio.wind(Math.abs(htlFeel(t).vel), onSeat)
      prevStage = kin.stage
      prevU = kin.u
      prevT = t
      dyn.update(near ? plungerPress(t) : 0)
      dust.step(dt, night)

      // 一趟的玩法：提示一次 → 报数 → 「放」后抓拍 → 落完判「举手到底」
      trip.step(t, dt, onSeat, rider.pose)
      if (onSeat && !hinted && kin.stage === 'rise' && kin.u > 3) {
        hinted = true
        toast('举着手一路掉到底，送奖券 1 张')
      }
      for (let e = trip.take(); e; e = trip.take()) {
        if (e.kind === 'shot') shoot(e.t, e.pose, e.call)
        else if (e.ok) {
          granted += HTL_RAISE_REWARD
          link.grantTickets(HTL_RAISE_REWARD, 'merryland.htl.raise')
          hud?.seal('举手到底', `奖券 +${HTL_RAISE_REWARD}`)
          if (lastShot) lastShot.ok = true
        } else if (e.share >= 0.3) toast('手半路放下了——举到落地才算')
      }
      if (!inRide) hinted = false

      const line = onSeat ? htlLineAt(t) : null
      hud?.sync({
        on: onSeat,
        pose: rider.pose,
        heightM: onSeat ? SEAT_ABOVE_GROUND + kin.lift * HTL_TRAVEL_M : -1,
        cap: line ? { key: `${kin.k}:${line.at}`, text: line.text, count: line.count } : null,
      })
      stepCamera(dt, t, onSeat && rider.first)
    },

    takeToast: () => toasts.shift() ?? null,

    reset() {
      trip.reset()
      dust.reset()
      dyn.reset()
      audio.wind(0, false)
      toasts.length = 0
      prevT = NaN
      prevStage = null
      popN = 0
      clackN = -1
      camFloat = 0
      camTilt = 0
      hinted = false
      hud?.sync({ on: false, pose: rider.pose, heightM: -1, cap: null })
    },

    dispose() {
      hud?.dispose()
      audio.dispose()
      rider.dispose()
      dust.dispose()
      for (let i = ctx.extra.length - 1; i >= 0; i--) if (ctx.extra[i]!.label === MOD_LABEL) ctx.extra.splice(i, 1)
      for (const m of meshes) m.geometry.dispose()
      if ((globalThis as Record<string, unknown>).__mldHtl === probe) delete (globalThis as Record<string, unknown>).__mldHtl
    },
  }
}

const mod: ParkMod = { id: RIDE_ID, flow: { ...flow, unseatPath: htlUnseatPath, camera: { ...flow.camera, orbitYaw: htlOrbitYaw } }, mount }
export default mod
