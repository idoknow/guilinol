/**
 * IDOK-644 项目 F 互动：入口旁按 F 排队 → 自动走到队里自己的位置、跟着队伍前移 → 轮到就第一视角乘坐 → 出口落地。
 *
 * - 排队由人群仿真管（sim.joinQueue / playerQueue）：游客排队至多 QUEUE_ROUNDS[kind] 批（演出 1 批、其余 2 批），玩家前面至多同样批数；
 * - 乘坐：片区登记了真实座位（life/seats.ts registerSeat）的坐在模型座位上；否则 7 台大设施走骨骼座位
 *   （RideLayer.seatOf，随转臂 / 船身 / 蹦极绳动）；其余按项目类型走解析路线（转圈 / 绕场 / 竖环 / 绕建筑参观）；鼠标可左右看；
 * - 排队中 F = 离队，乘坐中 F = 提前下来；公交接驳期间不接管。
 * - 有排队迷宫的项目（arches）：只在入口牌坊 3.5 m 内按 F；进队后沿迷宫折线逐个折点走到队位（不穿栏），面朝队首。
 */
import * as THREE from 'three'
import { MLD_PARK_Y, MLD_SITES, type MldSite } from '../contract.ts'
import type { AttractionSpec, CrowdSim } from './core/types.ts'
import type { BigRideId, RideLayer } from './life/rides.ts'
import type { SeatFn } from './life/seats.ts'
import type { ParkPlayer } from './player.ts'
import { groundHeight } from './terrain.ts'

const NEAR_M = 3.5
/** 站在项目占地外沿这么近也算到了（不必找准入口点）。 */
const EDGE_M = 4
const STUCK_S = 1.4
/** 排队最多等这么久：轮次没到也直接放行（长周期项目不让玩家干等几分钟）。 */
const MAX_WAIT_S = 25

/** MLD_SITES 键 → 大设施骨 id。 */
const BONE_OF: Readonly<Record<string, BigRideId>> = {
  flyingTower: 'flyingTower',
  screamSwing: 'screamSwing',
  bungee: 'bungee',
  pirateShip: 'pirateShip',
  hongtianlei: 'hongtianlei',
  coasterStation: 'coaster',
}
/** 摆动类：朝外看（速度方向每摆一次翻转，不能跟速度）。 */
const FACE_OUT = new Set<BigRideId>(['pirateShip', 'bungee', 'screamSwing'])

type Path = 'ring' | 'spin' | 'loop' | 'track' | 'water' | 'tour' | 'cruise'

function pathOf(a: AttractionSpec): Path {
  if (a.kind === 'show' || a.kind === 'walkthrough') return 'tour'
  switch (a.site) {
    case 'extremeSpin': return 'loop'
    case 'kart': return 'track'
    case 'waterWorld': case 'laserPool': return 'water'
    case 'cruisePier': return 'cruise'
    case 'stormWaves': case 'swing': case 'surfStation': return 'spin'
    case 'magicalJourney': return 'tour'
    default: return 'ring'
  }
}

export interface RideSession {
  /** park.step 内、骨骼推进之后调用：排队走位 / 乘坐相机。clock = 园区动画时钟（atmo.uTime，给登记座位用）。 */
  update(dt: number, clock?: number): void
  /** F 键文案（null = 附近没有项目且不在排队 / 乘坐）。 */
  hud(): string | null
  /** F：入队 / 离队 / 提前下来。没接住返回 false。 */
  interact(): boolean
  /** 排队或乘坐中（F 优先给这里）。 */
  readonly busy: boolean
  /** 探针：当前状态。 */
  state(): { phase: 'idle' | 'queue' | 'ride'; id: string | null }
}

export interface RideSessionOptions {
  readonly attractions: readonly AttractionSpec[]
  readonly sim: CrowdSim
  readonly player: ParkPlayer
  readonly camera: THREE.PerspectiveCamera
  readonly rides: RideLayer
  /** 片区登记的真实座位（attractionId → SeatFn）；优先于骨骼座位与解析路线。 */
  readonly seats?: ReadonlyMap<string, SeatFn>
  /** 排队迷宫入口牌坊（attractionId → 牌坊中心）；有则 F 只在牌坊旁触发，队列 = 迷宫折线。 */
  readonly arches?: ReadonlyMap<string, readonly [number, number]>
  /** 公交接驳中：不接管。 */
  readonly blocked: () => boolean
  /** 本地测试无等待模式：排队中按 F 直接进入游玩。 */
  readonly fastFlow?: boolean
}

function defaultFastFlow(): boolean {
  if (typeof location === 'undefined') return false
  const host = location.hostname
  if (host !== '127.0.0.1' && host !== 'localhost') return false
  const qs = new URLSearchParams(location.search)
  const off = (v: string | null) => v === '0' || v === 'false'
  if (off(qs.get('fastFlow'))) return false
  if (qs.has('fastFlow')) return true
  if (typeof navigator !== 'undefined' && navigator.webdriver) return false
  return qs.has('verify') && !off(qs.get('verify'))
}

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v))
const lerp = (a: number, b: number, t: number) => a + (b - a) * t

/** 折线上离 (x, z) 最近点的弧长与距离。 */
function project(pts: readonly (readonly [number, number])[], x: number, z: number): { s: number; d: number } {
  let best = { s: 0, d: Infinity }
  let acc = 0
  for (let i = 0; i + 1 < pts.length; i++) {
    const [ax, az] = pts[i]
    const [bx, bz] = pts[i + 1]
    const dx = bx - ax
    const dz = bz - az
    const L2 = dx * dx + dz * dz
    const L = Math.sqrt(L2)
    const t = L2 > 0 ? clamp(((x - ax) * dx + (z - az) * dz) / L2, 0, 1) : 0
    const d = Math.hypot(x - (ax + dx * t), z - (az + dz * t))
    if (d < best.d) best = { s: acc + t * L, d }
    acc += L
  }
  return best
}

/**
 * 迷宫排队走位：玩家不在队列折线上（还在牌坊外）→ 先走到队尾（牌坊）；在折线上 → 沿折线朝队位方向走到下一个折点；
 * 与队位同一段内 → null（直接走向队位）。
 */
export function queueWaypoint(pts: readonly (readonly [number, number])[], px: number, pz: number, qx: number, qz: number): readonly [number, number] | null {
  if (pts.length < 2) return null
  const me = project(pts, px, pz)
  const tail = pts[pts.length - 1]
  if (me.d > 0.9) return Math.hypot(tail[0] - px, tail[1] - pz) > 0.5 ? tail : null
  const slot = project(pts, qx, qz).s
  if (Math.abs(me.s - slot) < 0.05) return null
  // 下一个折点（朝队位方向，严格越过自己 0.05 m）
  let acc = 0
  const cum = [0]
  for (let i = 0; i + 1 < pts.length; i++) {
    acc += Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1])
    cum.push(acc)
  }
  // 离自己 0.4 m 内的折点跳过（不在拐角减速爬行；折返口净深 1.55 m，提前转向不会蹭到隔栏端头）
  const far = (i: number) => Math.hypot(pts[i][0] - px, pts[i][1] - pz) > 0.4
  if (slot < me.s) {
    for (let i = cum.length - 1; i >= 0; i--) if (cum[i] < me.s - 0.05 && far(i)) return cum[i] > slot ? pts[i] : null
  } else {
    for (let i = 0; i < cum.length; i++) if (cum[i] > me.s + 0.05 && far(i)) return cum[i] < slot ? pts[i] : null
  }
  return null
}

export function createRideSession(o: RideSessionOptions): RideSession {
  const list = o.attractions.filter(a => a.land !== 'gate' && a.site && a.site in MLD_SITES)
  const sites = MLD_SITES as Record<string, MldSite>
  let phase: 'idle' | 'queue' | 'ride' = 'idle'
  let cur: AttractionSpec | null = null
  let near: AttractionSpec | null = null
  let cool = 0
  // 排队卡住兜底
  let lastD = Infinity
  let stuckT = 0
  let queueInfo = { ahead: 0, round: 1, eta: 0 }
  let waited = 0
  // 乘坐
  let t = 0
  /** 园区动画时钟（登记座位用）。 */
  let clock = 0
  const seatFwd = new THREE.Vector3()
  let dur = 0
  let yaw0 = 0
  const seat = new THREE.Vector3()
  const prev = new THREE.Vector3()
  const dir = new THREE.Vector3(0, 0, -1)
  const fwd = new THREE.Vector3()
  const euler = new THREE.Euler(0, 0, 0, 'YXZ')
  let fresh = true

  const verb = (a: AttractionSpec) => (a.kind === 'show' || a.kind === 'walkthrough' ? '参观' : '乘坐')
  const footR = (s: MldSite) => s.r ?? Math.max(s.hw ?? 4, s.hd ?? 4)

  function findNear(): AttractionSpec | null {
    const { x, z } = o.player
    let best: AttractionSpec | null = null
    let bd = Infinity
    for (const a of list) {
      const s = sites[a.site!]
      const arch = o.arches?.get(a.id)
      // 有迷宫：只认入口牌坊 3.5 m 内；否则入口点 3.5 m 内，或占地外沿 4 m 内（按离外沿的距离比远近）
      const de = Math.hypot((arch ?? a.entrance)[0] - x, (arch ?? a.entrance)[1] - z)
      const edge = arch ? Infinity : Math.hypot(s.x - x, s.z - z) - footR(s)
      const d = Math.min(de - NEAR_M, edge - EDGE_M)
      if (d < 0 && d < bd) {
        bd = d
        best = a
      }
    }
    return best
  }

  function startRide(a: AttractionSpec): void {
    phase = 'ride'
    cur = a
    t = 0
    dur = clamp(a.cycleS * 0.6, 18, 40)
    yaw0 = o.player.yaw
    fresh = true
    o.player.stopWalk()
    o.player.concealed = true
  }

  function endRide(): void {
    const a = cur!
    phase = 'idle'
    cur = null
    cool = 1.5
    o.player.stopWalk()
    o.player.concealed = false
    const s = sites[a.site!]
    // 出口落地，背对项目
    const yaw = Math.atan2(-(s.x - a.exit[0]), -(s.z - a.exit[1])) + Math.PI
    o.player.place(a.exit[0], a.exit[1], yaw)
  }

  function leaveQueue(): void {
    o.sim.leaveQueue?.()
    o.player.stopWalk()
    phase = 'idle'
    cur = null
    cool = 1
  }

  /** 解析路线：写 seat（root 局部系）与前进方向 fwd。 */
  function analytic(a: AttractionSpec, u: number): void {
    const s = sites[a.site!]
    const R = footR(s)
    const gy = groundHeight(s.x, s.z)
    const rot = s.rot ?? 0
    const c = Math.cos(rot)
    const sn = Math.sin(rot)
    const toW = (lx: number, lz: number, y: number) => seat.set(s.x + lx * c + lz * sn, gy + y, s.z - lx * sn + lz * c)
    switch (pathOf(a)) {
      case 'ring': {
        const w = u * 0.45
        toW(Math.cos(w) * R * 0.7, Math.sin(w) * R * 0.7, 2.3 + Math.sin(u * 1.6) * 0.25)
        break
      }
      case 'spin': {
        const w = u * 1.1
        toW(Math.cos(w) * R * 0.75, Math.sin(w) * R * 0.75, 2.6 + Math.sin(u * 0.9) * 1.6)
        break
      }
      case 'loop': {
        // 竖环：沿长轴的竖直圆，翻过头顶
        const w = u * 1.0 - Math.PI / 2
        toW(Math.cos(w) * 5, 0, 6.5 + Math.sin(w) * 5)
        break
      }
      case 'track':
      case 'water': {
        // 圆角矩形绕场
        const hw = (s.hw ?? R) * 0.75
        const hd = (s.hd ?? R) * 0.75
        const per = 4 * (hw + hd)
        const speed = pathOf(a) === 'track' ? 8 : 3
        let d = (u * speed) % per
        let lx: number
        let lz: number
        if (d < 2 * hw) [lx, lz] = [-hw + d, -hd]
        else if ((d -= 2 * hw) < 2 * hd) [lx, lz] = [hw, -hd + d]
        else if ((d -= 2 * hd) < 2 * hw) [lx, lz] = [hw - d, hd]
        else [lx, lz] = [-hw, hd - (d - 2 * hw)]
        toW(lx, lz, pathOf(a) === 'track' ? 0.8 : 0.9 + Math.sin(u * 2.2) * 0.12)
        break
      }
      case 'tour': {
        const w = (u / dur) * Math.PI * 2
        toW(Math.cos(w) * (R + 5), Math.sin(w) * (R + 5), 3.2)
        break
      }
      case 'cruise': {
        // 码头正前方水面上一大圈
        const w = (u / dur) * Math.PI * 2 - Math.PI / 2
        toW(Math.cos(w) * 18, 20 + Math.sin(w) * 18, 1.2)
        seat.y = gy + 1.2
        break
      }
    }
  }

  function rideCamera(dt: number): void {
    const a = cur!
    const s = sites[a.site!]
    const bone = BONE_OF[a.site!]
    prev.copy(seat)
    const custom = o.seats?.get(a.id)
    seatFwd.set(0, 0, 0)
    const onSeat = custom !== undefined && custom(clock, seat, seatFwd)
    const onBone = !onSeat && bone !== undefined && o.rides.seatOf(bone, seat)
    if (onBone) seat.y += 1.0
    else if (!onSeat) analytic(a, t)
    if (fresh) {
      prev.copy(seat)
      fresh = false
    }
    // 朝向：摆动类朝外；巡游参观看建筑；其余跟速度（平滑）
    const path = pathOf(a)
    if (onSeat && seatFwd.lengthSq() > 1e-8) fwd.copy(seatFwd)
    else if (onSeat) fwd.subVectors(seat, prev)
    else if (onBone && FACE_OUT.has(bone)) fwd.set(seat.x - s.x, 0, seat.z - s.z)
    else if (!onBone && path === 'tour') fwd.set(s.x - seat.x, -1.2, s.z - seat.z)
    else fwd.subVectors(seat, prev)
    if (fwd.lengthSq() > 1e-6) {
      fwd.normalize()
      dir.lerp(fwd, 1 - Math.exp(-dt * 4)).normalize()
    }
    const horiz = Math.hypot(dir.x, dir.z)
    euler.set(clamp(Math.atan2(dir.y, horiz), -1.2, 1.2) - 0.08, Math.atan2(-dir.x, -dir.z) + (o.player.yaw - yaw0), 0)
    o.camera.position.set(seat.x, seat.y + MLD_PARK_Y, seat.z)
    o.camera.quaternion.setFromEuler(euler)
    o.camera.updateMatrixWorld()
    // 角色跟着座位走：流式 / 大设施显隐 / 片区判定都按玩家位置
    o.player.x = seat.x
    o.player.z = seat.z
    o.player.concealed = true
  }

  return {
    update(dt, now) {
      clock = now ?? clock + dt
      if (cool > 0) cool -= dt
      if (o.blocked()) {
        near = null
        return
      }
      if (phase === 'idle') {
        near = cool > 0 ? null : findNear()
        return
      }
      near = null
      if (phase === 'queue') {
        const q = o.sim.playerQueue?.() ?? null
        if (!q || q.id !== cur!.id) {
          leaveQueue()
          return
        }
        // 走迷宫的路上按 0.4 倍计等待（长迷宫不至于没走到队位就被放行）
        waited += Math.hypot(q.x - o.player.x, q.z - o.player.z) > 2 ? dt * 0.4 : dt
        if (q.boarded || waited >= MAX_WAIT_S) {
          if (!q.boarded) o.sim.leaveQueue?.()
          startRide(cur!)
          return
        }
        queueInfo = { ahead: q.ahead, round: q.round, eta: Math.ceil(Math.min(q.etaS, MAX_WAIT_S - waited)) }
        const wp = o.arches?.has(cur!.id) ? queueWaypoint(cur!.queue, o.player.x, o.player.z, q.x, q.z) : null
        if (wp) o.player.walkTo(wp[0], wp[1], Math.atan2(wp[0] - o.player.x, wp[1] - o.player.z))
        else o.player.walkTo(q.x, q.z, q.yaw + Math.PI)
        // 卡住判定看当前目标（折点或队位）
        const d = wp ? Math.hypot(wp[0] - o.player.x, wp[1] - o.player.z) : Math.hypot(q.x - o.player.x, q.z - o.player.z)
        // 被排队栏卡住走不过去：原地站 1.4 s 仍不前进就直接站进队位
        if (d > 0.4 && d > lastD - 0.02) stuckT += dt
        else stuckT = 0
        lastD = d
        if (stuckT > STUCK_S) {
          o.player.x = q.x
          o.player.z = q.z
          stuckT = 0
        }
        return
      }
      t += dt
      rideCamera(dt)
      if (t >= dur) endRide()
    },
    hud() {
      if (phase === 'ride' && cur) return `提前下来 · ${cur.name}`
      if (phase === 'queue' && cur) {
        return (o.fastFlow ?? defaultFastFlow())
          ? `下一流程 · 立即开始 · ${cur.name}`
          : `离队 · 前面 ${queueInfo.ahead} 人，约 ${queueInfo.eta} 秒`
      }
      if (!near) return null
      return near.queue.length >= 2 ? `排队${verb(near)} · ${near.name}` : `${verb(near)} · ${near.name}`
    },
    interact() {
      if (o.blocked()) return false
      if (phase === 'ride') {
        endRide()
        return true
      }
      if (phase === 'queue') {
        if (o.fastFlow ?? defaultFastFlow()) {
          o.sim.leaveQueue?.()
          startRide(cur!)
          return true
        }
        leaveQueue()
        return true
      }
      const a = near
      if (!a) return false
      const slot = o.sim.joinQueue?.(a.id)
      if (slot === undefined || slot < 0) {
        startRide(a)
        return true
      }
      phase = 'queue'
      cur = a
      lastD = Infinity
      stuckT = 0
      queueInfo = { ahead: 0, round: 1, eta: 0 }
      waited = 0
      return true
    },
    get busy() {
      return phase !== 'idle'
    },
    state() {
      return { phase, id: cur?.id ?? null }
    },
  }
}
