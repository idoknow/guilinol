/**
 * 镭射战船 V2 对战（纯逻辑，无 three；可单测）。
 *
 * 一班 8 艘客船在墨绿池里开：玩家那艘吃输入轴（x 转向、y 油门），其余 7 艘 NPC 驾驶（选目标、绕岛、躲池边、对准了开炮，
 * 各有命中率）。船体按圆（BOAT_R）与池边 / 码头弧 / 火山岛 / 别的船 / 内圈背景艇做简单碰撞反弹。
 * 开炮是瞬时激光：沿船头方向找最近一艘对得上的船（被岛挡住不算），中了 +1、对方晃一下停火片刻。
 * 时间线（T = 本班乘坐段已过秒数，乘坐段长 = LASER_RUN）：
 *   0 – FIRE_T 出码头（能开不能打）→ FIRE_T – homeT 对战 → homeT – arriveT 全队自动回各自泊位 → 停稳等 landed。
 * 回港走极坐标插值（半径先收、角度跟上，半径不越过码头弧 / 岛），终点就是绕岛版 laserPose 的泊位位姿，交回时不跳。
 */
import { LASER_CAPACITY, LASER_RADIUS, LASER_RUN, berthAngle } from './seat.ts'

const TAU = Math.PI * 2
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a))
const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v)
const smooth = (u: number) => {
  const k = clamp(u, 0, 1)
  return k * k * (3 - 2 * k)
}

// ── 场地 ────────────────────────────────────────────────────────────────

/** 船体（黑胶圈）半径。 */
export const BOAT_R = 1.05
/** 火山岛半径（boats.ts LASER_ISLAND_R）。 */
export const ISLAND_R = 3.6
/** 石砌池半径 / 驳岸半厚（boats.ts laserPool：s.r、rect ±0.45）。 */
export const POOL_R = 13
const KERB = 0.45
/** 船心可到的最内 / 最外半径。 */
export const R_IN = ISLAND_R + BOAT_R + 0.15
export const R_OUT = POOL_R - KERB - BOAT_R - 0.1
/** 西岸码头弧（index.ts 浮桥：泊位外 2.4 m、宽 2.5 m）在泊位角 ±1 rad 内；船心不越过泊位半径。 */
export const PIER_A = -Math.PI / 2
export const PIER_HALF = 1.1
const PIER_RAMP = 0.35

/** 船心在角 a（相对池心，x = sin a、z = cos a）处的最大半径：码头弧内 = 泊位半径，往外 0.35 rad 内平滑放到 R_OUT。 */
export function wallR(a: number): number {
  const d = Math.abs(wrap(a - PIER_A))
  return LASER_RADIUS + (R_OUT - LASER_RADIUS) * smooth((d - PIER_HALF) / PIER_RAMP)
}

/** 对战时背景艇收到贴岛一圈的半径（让出中圈给客船）。 */
export const R_BG = ISLAND_R + BOAT_R + 0.1

/**
 * 内圈背景艇（i ≥ LASER_CAPACITY，boats.ts laserPose 同式）：池心相对位置与朝向。
 * tight ∈ [0, 1]：0 = 原样（与 laserPose 一致），1 = 收到 R_BG 贴岛开（对战中）。
 */
export function bgBoatAt(t: number, i: number, fleet: number, tight = 0): { x: number; z: number; yaw: number } {
  const a = (TAU * (i - LASER_CAPACITY)) / (fleet - LASER_CAPACITY) + 0.21 * t
  const r0 = 6.7 + 0.35 * Math.sin(t * 0.32 + i)
  const r = r0 + (R_BG - r0) * tight
  return { x: Math.sin(a) * r, z: Math.cos(a) * r, yaw: a + Math.PI / 2 + 0.08 * Math.sin(0.6 * t + i) }
}

// ── 时间线与手感 ─────────────────────────────────────────────────────────

/** 开炮解禁（出码头）。 */
export const FIRE_T = 1.5
/** 出码头时双号泊位的船被推离码头弧多远（单双错开，免得首尾相顶）。 */
export const PUSH_M = 2.4
/** 回港用时、停稳余量。 */
export const HOME_S = 7
export const SETTLE_S = 1
/** 船速（m/s）、倒车、油门响应（1/s）、转向（rad/s）。 */
export const VMAX = 3.6
const VBACK = 1.6
const ACCEL = 2.2
const TURN = 1.9
/** 激光射程、瞄准宽容（船心离射线的横向距离 ≤ BOAT_R + AIM_SLACK 就算对上）。 */
export const RANGE = 15
export const AIM_SLACK = 0.35
/** 玩家 / NPC 开炮冷却、被击中后停火与打转秒数。 */
export const PLAYER_COOL = 0.6
const NPC_COOL = [1.5, 2.6] as const
const STUN_S = 0.9
const BOUNCE = 0.6

// ── 状态 ────────────────────────────────────────────────────────────────

export interface Boat {
  /** 池心相对坐标（x = sin、z = cos 与 laserPose 同系）。 */
  x: number
  z: number
  yaw: number
  /** 油门速度（沿船头，m/s）。 */
  v: number
  /** 碰撞反弹速度（m/s），按指数衰减。 */
  kx: number
  kz: number
  /** 被撞 / 被击中的打转角速度。 */
  spin: number
  hits: number
  cool: number
  stun: number
  /** 最近一次被击中 / 碰撞的晃动量 0..1（视觉用）。 */
  wob: number
  /** NPC 驾驶参数。 */
  acc: number
  target: number
  retarget: number
  start: number
}

export interface Shot {
  readonly from: number
  /** 中了谁（-1 = 没中）。 */
  readonly to: number
  /** 起点（炮口）与终点（池心相对 xz）。 */
  readonly ax: number
  readonly az: number
  readonly bx: number
  readonly bz: number
  /** 开炮时刻（T）。 */
  readonly t: number
}

export interface BattleOptions {
  /** 玩家座位号（0..7）；-1 = 没有玩家（全 NPC）。 */
  readonly slot: number
  /** 池里船总数（含背景艇）。 */
  readonly fleet: number
  readonly seed?: number
  /** 乘坐段长（缺省 LASER_RUN）。 */
  readonly rideS?: number
}

export type Phase = 'launch' | 'fight' | 'home' | 'still'
export type FireResult = 'hit' | 'miss' | 'cool' | 'off'

export interface Battle {
  readonly boats: readonly Boat[]
  readonly slot: number
  /** 本班乘坐段已过秒数。 */
  readonly T: number
  readonly homeT: number
  readonly arriveT: number
  phase(): Phase
  /** 背景艇收拢量（0..1，见 bgBoatAt）。 */
  tight(): number
  /** 最近的炮（视觉用，按 T 自己淡出）；只留 SHOT_KEEP 秒内的。 */
  readonly shots: readonly Shot[]
  /** 推进 dt 秒；t = 园区动画时钟（背景艇同一时基）；axis = 玩家输入轴。 */
  step(dt: number, t: number, axis: { readonly x: number; readonly y: number }): void
  /** 玩家按 F。 */
  fire(): FireResult
  /** 名次（1 起，同分同名次）。 */
  rank(i: number): number
  result(): { hits: number; rank: number; captain: boolean }
}

export const SHOT_KEEP = 0.4

/** 泊位（池心相对）：与 laserPose 在 u = 0 / 1 的位置、朝向一致。 */
export function berth(i: number): { x: number; z: number; yaw: number } {
  const a = berthAngle(i)
  return { x: Math.sin(a) * LASER_RADIUS, z: Math.cos(a) * LASER_RADIUS, yaw: wrap(a + Math.PI / 2) }
}

function rng(seed: number): () => number {
  let s = seed >>> 0 || 1
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let r = Math.imul(s ^ (s >>> 15), 1 | s)
    r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296
  }
}

/** 线段 (ax,az)→(bx,bz) 与池心圆（半径 r）第一次相交的参数 s ∈ [0, 1]；不相交 = null。 */
export function segCircle(ax: number, az: number, bx: number, bz: number, r: number): number | null {
  const dx = bx - ax
  const dz = bz - az
  const a = dx * dx + dz * dz
  const b = 2 * (ax * dx + az * dz)
  const c = ax * ax + az * az - r * r
  if (c <= 0) return 0
  const disc = b * b - 4 * a * c
  if (disc < 0 || a < 1e-9) return null
  const s = (-b - Math.sqrt(disc)) / (2 * a)
  return s >= 0 && s <= 1 ? s : null
}

/**
 * 命中判定：从 i 号船船头沿 yaw 打出去，射程内、船心离射线横向 ≤ BOAT_R + slack、前方的船里取最近的一艘；
 * 岛挡在中间不算。返回 { to, dist }（to = -1 没对上，dist = 射线终点距离：中了是到对方船心，没中是射程或撞岛）。
 */
export function aim(boats: readonly Boat[], i: number, yaw = boats[i].yaw, slack = AIM_SLACK): { to: number; dist: number } {
  const b = boats[i]
  const fx = Math.sin(yaw)
  const fz = Math.cos(yaw)
  let to = -1
  let best = RANGE
  for (let j = 0; j < boats.length; j++) {
    if (j === i) continue
    const o = boats[j]
    const dx = o.x - b.x
    const dz = o.z - b.z
    const along = dx * fx + dz * fz
    if (along <= 0.3 || along > RANGE) continue
    const side = Math.abs(dx * fz - dz * fx)
    if (side > BOAT_R + slack) continue
    if (along < best) {
      best = along
      to = j
    }
  }
  // 岛挡：射线到终点之间先撞上岛，就停在岛上
  const s = segCircle(b.x, b.z, b.x + fx * best, b.z + fz * best, ISLAND_R)
  if (s !== null) return { to: -1, dist: best * s }
  return { to, dist: best }
}

export function createBattle(o: BattleOptions): Battle {
  const rand = rng(o.seed ?? 0x1a5e7)
  const rideS = o.rideS ?? LASER_RUN
  const arriveT = rideS - SETTLE_S
  const homeT = arriveT - HOME_S
  const boats: Boat[] = []
  for (let i = 0; i < LASER_CAPACITY; i++) {
    const p = berth(i)
    boats.push({
      ...p, v: 0, kx: 0, kz: 0, spin: 0, hits: 0, cool: 0, stun: 0, wob: 0,
      acc: 0.3 + rand() * 0.25, target: -1, retarget: 0, start: 0.2 + rand() * 0.8,
    })
  }
  const shots: Shot[] = []
  let T = 0
  let t = 0
  /** 回港起点（极坐标）。 */
  let home: { r: number; a: number; yaw: number }[] | null = null

  const phase = (): Phase => (T < FIRE_T ? 'launch' : T < homeT ? 'fight' : T < arriveT ? 'home' : 'still')
  const tight = () => (T < homeT ? smooth(T / 2) : 1 - smooth((T - homeT) / (arriveT - homeT)))
  const rank = (i: number) => 1 + boats.filter((b, j) => j !== i && b.hits > boats[i].hits).length

  const shoot = (i: number, roll: boolean): FireResult => {
    const b = boats[i]
    if (phase() !== 'fight' || b.stun > 0) return 'off'
    if (b.cool > 0) return 'cool'
    let dir = b.yaw
    let hit = aim(boats, i)
    // NPC 有命中率：没掷中就偏出去一点（偏后再判一次，偏到别的船上也算中）
    if (roll && hit.to >= 0 && rand() > b.acc) {
      dir = b.yaw + (rand() < 0.5 ? -1 : 1) * (0.16 + rand() * 0.1)
      hit = aim(boats, i, dir, 0)
    }
    const fx = Math.sin(dir)
    const fz = Math.cos(dir)
    shots.push({ from: i, to: hit.to, ax: b.x + fx * 0.55, az: b.z + fz * 0.55, bx: b.x + fx * hit.dist, bz: b.z + fz * hit.dist, t: T })
    b.cool = i === o.slot ? PLAYER_COOL : NPC_COOL[0] + rand() * (NPC_COOL[1] - NPC_COOL[0])
    if (hit.to < 0) return 'miss'
    b.hits++
    const v = boats[hit.to]
    v.stun = STUN_S
    v.wob = 1
    v.spin = (rand() < 0.5 ? -1 : 1) * 2.4
    v.kx += fx * 0.8
    v.kz += fz * 0.8
    return 'hit'
  }

  /** NPC 驾驶：选目标 → 想去的朝向（绕岛 / 躲边）→ 转向 + 油门；对上了就开炮。 */
  const drive = (i: number, dt: number): { x: number; y: number } => {
    const b = boats[i]
    if (T < b.start) return { x: 0, y: 0 }
    b.retarget -= dt
    if (b.retarget <= 0 || b.target < 0 || b.target === i) {
      let pick = -1
      if (o.slot >= 0 && o.slot !== i && rand() < 0.4) pick = o.slot
      else {
        let best = Infinity
        for (let j = 0; j < boats.length; j++) {
          if (j === i) continue
          const d = Math.hypot(boats[j].x - b.x, boats[j].z - b.z) * (0.7 + rand() * 0.6)
          if (d < best) {
            best = d
            pick = j
          }
        }
      }
      b.target = pick
      b.retarget = 3 + rand() * 3
    }
    const tg = boats[b.target]
    const dx = tg.x - b.x
    const dz = tg.z - b.z
    const d = Math.hypot(dx, dz)
    let want = Math.atan2(dx, dz)
    // 岛挡着：沿岛切向绕（往目标那一侧）
    if (segCircle(b.x, b.z, tg.x, tg.z, ISLAND_R + 0.8) !== null) {
      const ra = Math.atan2(b.x, b.z)
      const side = b.x * dz - b.z * dx > 0 ? -1 : 1
      want = ra + side * (Math.PI / 2) * 1.15
    }
    const r = Math.hypot(b.x, b.z)
    const a = Math.atan2(b.x, b.z)
    const inward = Math.atan2(-b.x, -b.z)
    const edge = wallR(a) - r
    if (edge < 1.8) want += wrap(inward - want) * clamp(1 - edge / 1.8, 0, 1) * 0.8
    const core = r - R_IN
    if (core < 1.4) want += wrap(a - want) * clamp(1 - core / 1.4, 0, 1) * 0.8
    const err = wrap(want - b.yaw)
    let y = d > 8 ? 1 : d > 4.5 ? 0.65 : -0.25
    if (Math.abs(err) > 1.3) y *= 0.35
    if (phase() === 'fight' && b.cool <= 0 && b.stun <= 0 && d < RANGE) {
      const look = aim(boats, i)
      if (look.to >= 0) shoot(i, true)
    }
    return { x: clamp(-err * 1.8, -1, 1), y }
  }

  const integrate = (b: Boat, inp: { x: number; y: number }, dt: number) => {
    const want = inp.y >= 0 ? inp.y * VMAX : inp.y * VBACK
    b.v += (want - b.v) * Math.min(1, dt * ACCEL)
    b.yaw = wrap(b.yaw - inp.x * TURN * dt + b.spin * dt)
    const kd = Math.exp(-2.5 * dt)
    b.kx *= kd
    b.kz *= kd
    b.spin *= Math.exp(-3 * dt)
    b.x += (Math.sin(b.yaw) * b.v + b.kx) * dt
    b.z += (Math.cos(b.yaw) * b.v + b.kz) * dt
  }

  /** 推出圆外并按法线反弹（n 指向推出方向）。 */
  const bounce = (b: Boat, nx: number, nz: number) => {
    const vx = Math.sin(b.yaw) * b.v + b.kx
    const vz = Math.cos(b.yaw) * b.v + b.kz
    const vn = vx * nx + vz * nz
    if (vn >= 0) return
    b.kx -= nx * vn * (1 + BOUNCE)
    b.kz -= nz * vn * (1 + BOUNCE)
    // 正撞掉速多，擦边贴着滑几乎不掉（码头弧上出发就是贴边）
    b.v *= 1 - 0.65 * clamp(-vn / Math.max(Math.hypot(vx, vz), 0.1), 0, 1)
    b.wob = Math.max(b.wob, Math.min(1, -vn / VMAX))
  }

  const collide = () => {
    for (const b of boats) {
      const r = Math.hypot(b.x, b.z) || 1e-6
      const ux = b.x / r
      const uz = b.z / r
      const R = wallR(Math.atan2(b.x, b.z))
      if (r > R) {
        b.x = ux * R
        b.z = uz * R
        bounce(b, -ux, -uz)
      } else if (r < R_IN) {
        b.x = ux * R_IN
        b.z = uz * R_IN
        bounce(b, ux, uz)
      }
    }
    for (let i = 0; i < boats.length; i++) {
      for (let j = i + 1; j < boats.length; j++) {
        const p = boats[i]
        const q = boats[j]
        let dx = q.x - p.x
        let dz = q.z - p.z
        let d = Math.hypot(dx, dz)
        if (d >= 2 * BOAT_R) continue
        if (d < 1e-6) {
          dx = 1
          dz = 0
          d = 1e-6
        }
        const nx = dx / d
        const nz = dz / d
        const push = (2 * BOAT_R - d) / 2
        p.x -= nx * push
        p.z -= nz * push
        q.x += nx * push
        q.z += nz * push
        // 等质量沿法线交换相对速度
        const rv = (Math.sin(q.yaw) * q.v + q.kx - Math.sin(p.yaw) * p.v - p.kx) * nx + (Math.cos(q.yaw) * q.v + q.kz - Math.cos(p.yaw) * p.v - p.kz) * nz
        if (rv < 0) {
          const j2 = (-(1 + BOUNCE) * rv) / 2
          p.kx -= nx * j2
          p.kz -= nz * j2
          q.kx += nx * j2
          q.kz += nz * j2
          p.v *= 0.6
          q.v *= 0.6
          const w = Math.min(1, -rv / VMAX)
          p.wob = Math.max(p.wob, w)
          q.wob = Math.max(q.wob, w)
        }
      }
    }
    for (let k = LASER_CAPACITY; k < o.fleet; k++) {
      const g = bgBoatAt(t, k, o.fleet, tight())
      for (const b of boats) {
        const dx = b.x - g.x
        const dz = b.z - g.z
        const d = Math.hypot(dx, dz)
        if (d >= 2 * BOAT_R || d < 1e-6) continue
        const nx = dx / d
        const nz = dz / d
        b.x = g.x + nx * 2 * BOAT_R
        b.z = g.z + nz * 2 * BOAT_R
        bounce(b, nx, nz)
      }
    }
    // 推开别的船 / 背景艇后可能又被挤出边：再夹一次（不反弹）
    for (const b of boats) {
      const r = Math.hypot(b.x, b.z) || 1e-6
      const R = wallR(Math.atan2(b.x, b.z))
      const k = r > R ? R / r : r < R_IN ? R_IN / r : 1
      b.x *= k
      b.z *= k
    }
  }

  /** 回港：极坐标插值（半径 0.55 程内收到泊位半径，角度全程跟上；半径不越过 wallR），朝向先顺行进方向，最后对齐泊位。 */
  const homePose = (i: number, u: number, out: { x: number; z: number; yaw: number }) => {
    const h = home![i]
    const bt = berth(i)
    const ab = berthAngle(i)
    const a = h.a + wrap(ab - h.a) * smooth(u)
    const r = Math.min(h.r + (LASER_RADIUS - h.r) * smooth(u / 0.55), wallR(a))
    out.x = Math.sin(a) * r
    out.z = Math.cos(a) * r
    return bt
  }

  const P = { x: 0, z: 0, yaw: 0 }
  const Q = { x: 0, z: 0, yaw: 0 }
  const stepHome = () => {
    if (!home) home = boats.map(b => ({ r: Math.hypot(b.x, b.z), a: Math.atan2(b.x, b.z), yaw: b.yaw }))
    const u = clamp((T - homeT) / (arriveT - homeT), 0, 1)
    for (let i = 0; i < boats.length; i++) {
      const b = boats[i]
      const bt = homePose(i, u, P)
      homePose(i, Math.min(1, u + 0.02), Q)
      const dx = Q.x - P.x
      const dz = Q.z - P.z
      const travel = Math.hypot(dx, dz) > 1e-4 ? Math.atan2(dx, dz) : bt.yaw
      const y0 = home[i].yaw + wrap(travel - home[i].yaw) * smooth(u / 0.2)
      b.yaw = wrap(y0 + wrap(bt.yaw - y0) * smooth((u - 0.6) / 0.4))
      b.x = P.x
      b.z = P.z
      b.v = 0
      b.kx = b.kz = b.spin = 0
      if (u >= 1) {
        b.x = bt.x
        b.z = bt.z
        b.yaw = bt.yaw
      }
    }
  }

  return {
    boats,
    slot: o.slot,
    get T() {
      return T
    },
    homeT,
    arriveT,
    phase,
    tight,
    shots,
    step(dt, now, axis) {
      if (!(dt > 0)) return
      dt = Math.min(dt, 0.1)
      T += dt
      t = now
      for (let k = shots.length - 1; k >= 0; k--) if (T - shots[k].t > SHOT_KEEP) shots.splice(k, 1)
      for (const b of boats) {
        b.cool = Math.max(0, b.cool - dt)
        b.stun = Math.max(0, b.stun - dt)
        b.wob = Math.max(0, b.wob - dt * 1.4)
      }
      const ph = phase()
      if (ph === 'home' || ph === 'still') {
        stepHome()
        return
      }
      if (ph === 'launch') {
        // 码头工撑船：双号船往池心推开 PUSH_M，和单号船错开
        const d = PUSH_M * (smooth(T / FIRE_T) - smooth((T - dt) / FIRE_T))
        for (let i = 0; i < boats.length; i += 2) {
          const b = boats[i]
          const r = Math.hypot(b.x, b.z) || 1
          b.x -= (b.x / r) * d
          b.z -= (b.z / r) * d
        }
      }
      for (let i = 0; i < boats.length; i++) {
        const inp = i === o.slot ? { x: clamp(axis.x, -1, 1) || 0, y: clamp(axis.y, -1, 1) || 0 } : drive(i, dt)
        integrate(boats[i], inp, dt)
      }
      collide()
    },
    fire: () => (o.slot >= 0 ? shoot(o.slot, false) : 'off'),
    rank,
    result() {
      const i = o.slot
      const hits = i >= 0 ? boats[i].hits : 0
      const r = i >= 0 ? rank(i) : 0
      return { hits, rank: r, captain: r === 1 && hits > 0 }
    },
  }
}
