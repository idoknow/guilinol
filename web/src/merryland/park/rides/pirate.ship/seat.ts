/**
 * 海盗船分座座位（V1 乘坐流程 `ctx.slot` → 具体座）：片区 lands/pirate/rides.ts 用它替换单座 rigSeat。
 *
 * - 座表：8 排 × 5 座 = 40 座 = capacity（V2-A 起不摆假人，座上是坐进来的人流游客），首座见 FIRST。
 *   座位眼位 = 排中心往背后 0.08 m、座面 0.42 + 0.75；视线朝排的朝向（中间 6 排朝船心、两端观景排朝船外），略俯。
 * - 上座（stage = seating）：上客点在南侧高台下，框架直线插值会穿 2.9 m 高台。自带走位：
 *   上客点 → 高台下往西 → 西端台阶脚 → 台阶顶 → 平台口 → 沿平台走到本排闸门 → 跨进本排 → 座位；停稳剩余时间内走完（2.6–4.5 m/s）。
 * - V2 下船（shipUnseatPath）：上客走南台、下客走北台，两线不交；经北侧高台 → 西端台阶 → 台阶脚出口（旧版空隙隐形坡已删）。
 * - 乘坐 / 停稳：座位随船体（rideBone 同一姿态矩阵 × 眼位），摆动时贴座不悬空。
 * - 每个 slot 自带走位状态（同批多人各走各的）。
 */
import * as THREE from 'three'
import {PIRATE_CYCLE, pirateAngle} from '../../life/ride-phase.ts'
import type {SeatCtx, SeatFn} from '../../life/seats.ts'
import type {NpcWalk, UnseatPt} from '../../play/ride-flow.ts'

/** 船体参数（rides.ts 同名常量的镜像）。 */
export const SHIP_ROW_X = [1.5, 3.1, 4.7, 6.3] as const
export const SHIP_ROW_FLOOR = [1.6, 2.05, 2.5, 2.95] as const
export const SHIP_SEAT_Z = [-1.84, -0.92, 0, 0.92, 1.84] as const
/** 上客平台面（离摆架底座）、平台内外沿 z、台阶。 */
const PLAT_Y = 2.9
const WALK_Z = 4.3
const GATE_Z = 3.35
const UNDER_Z = 3.7
const STAIR_FOOT: readonly [number, number] = [-9.6, 5.95]
const STAIR_TOP: readonly [number, number] = [-4.3, 5.95]
const LANDING: readonly [number, number] = [-3.35, 5.6]
/** 站立眼高（flow-session STAND_EYE_M）。 */
const EYE_M = 1.6
const WALK_MPS = 2.6
const FAST_MPS = 4.5
const MIN_DUR_S = 0.9
const LOOK_M = 1.6
/** 下客通道起点世界 xz：= flow.unload = 北台西端台阶脚（STAIR_FOOT 镜像到 −lz），单测 checkUnseat 互锁。 */
export const SHIP_UNSEAT_EXIT: readonly [number, number] = [72.4, -33.95]
/** 离座走线（平台局部系）：舷边内侧 z、眼位相对该排船底高度。 */
const UNSEAT_HULL_Z = 2.4
/** 台阶最低踏面中线外延到地面的 lx，踏面中心连线 h = 0.604·(lx + 9.15)。 */
const STAIR_BASE_X = -9.15
const SEAT_EYE_H = 0.42 + 0.75

export interface ShipSeatRef {
  /** 排号 0..3（离船心由近到远）。 */
  readonly j: number
  /** 船身 +x / −x 半边。 */
  readonly sx: -1 | 1
  /** 座号 0..4（排局部 x = SHIP_SEAT_Z[i]）。 */
  readonly i: number
}

/**
 * 玩家首座：+x 第 3 排（j = 2）南端靠平台那座，面朝船心——看得到对面几排乘客、桅帆与起落的天际线。
 * （+x 观景排面朝船尾甲板，甲板上翘高过眼睛，第一视角整屏是甲板与压腿杠，不当首座。）
 */
const FIRST: ShipSeatRef = {j: 2, sx: 1, i: 4}

/** 座表（40 座，两档同）：首座第一，其余按排由外到内、+x 先、座号顺序。 */
export function shipSeatList(): ShipSeatRef[] {
  const out: ShipSeatRef[] = [FIRST]
  for (let j = 3; j >= 0; j--) {
    for (const sx of [1, -1] as const) {
      for (let i = 0; i < 5; i++) {
        if (j === FIRST.j && sx === FIRST.sx && i === FIRST.i) continue
        out.push({j, sx, i})
      }
    }
  }
  return out
}

export const shipSeatFor = (list: readonly ShipSeatRef[], slot: number): ShipSeatRef =>
  list[((Math.floor(slot) % list.length) + list.length) % list.length]

/** 座位眼位与视线（船身局部，枢轴为原点）。 */
export function shipSeatLocal(
  ref: ShipSeatRef,
  keel: number,
): {eye: [number, number, number]; look: [number, number, number]} {
  const face = ref.j === 3 ? ref.sx : -ref.sx
  const xr = ref.sx * SHIP_ROW_X[ref.j]
  return {
    eye: [xr - 0.08 * face, keel + SHIP_ROW_FLOOR[ref.j] + 0.42 + 0.75, -face * SHIP_SEAT_Z[ref.i]],
    look: [face, -0.04, 0],
  }
}

/** 停稳剩余秒（摆动中 = 0）：pirateEnv 在 c < 2 与 c ≥ 39 为 0。 */
export function shipStopLeft(t: number): number {
  const C = PIRATE_CYCLE.cycle
  const c = ((t % C) + C) % C
  if (c >= 39) return C - c + 2
  return c < 2 ? 2 - c : 0
}

/** 上座走位折线（平台局部系，y = 脚下高度）：上客点局部 (lx, lz) → … → 本排闸门口。 */
export function shipBoardLocal(lx: number, lz: number, seatX: number): [number, number, number][] {
  const pts: [number, number, number][] = [
    [lx, 0, lz],
    [lx, 0, UNDER_Z],
    [-8.0, 0, UNDER_Z],
    [STAIR_FOOT[0], 0, STAIR_FOOT[1]],
    [STAIR_TOP[0], PLAT_Y, STAIR_TOP[1]],
    [LANDING[0], PLAT_Y, LANDING[1]],
    [LANDING[0], PLAT_Y, WALK_Z],
    [seatX, PLAT_Y, WALK_Z],
    [seatX, PLAT_Y, GATE_Z],
  ]
  return pts.filter(
    (p, k) => k === 0 || Math.hypot(p[0] - pts[k - 1][0], p[1] - pts[k - 1][1], p[2] - pts[k - 1][2]) > 1e-3,
  )
}

const smooth = (x: number) => x * x * (3 - 2 * x)

interface Walk {
  path: THREE.Vector3[]
  cum: number[]
  len: number
  t0: number
  dur: number
  lastT: number
  end0: THREE.Vector3
}

interface NpcPathCache {
  n: number
  path: readonly UnseatPt[]
}

interface ShipBound {
  readonly pose: (t: number, out: THREE.Matrix4) => void
  readonly plat: THREE.Matrix4
  readonly inv: THREE.Matrix4
  readonly keel: number
  readonly list: readonly ShipSeatRef[]
  readonly load: readonly [number, number] | null
  readonly boardCache: Map<number, NpcPathCache>
  readonly unseatCache: Map<number, NpcPathCache>
  lastT: number
}

/** 最近一次 shipSeat 登记的实例（片区每档只登记一次）。 */
let bound: ShipBound | null = null

/**
 * 片区登记用。pose = 船体姿态（rest × Rz(angle)）；plat = 摆架底座局部 → 世界（平台局部系）；keel = 龙骨 y（枢轴起算）；
 * load = 上座点世界 xz（flow 规划；null = 不走台阶，直接贴座）。
 */
export function shipSeat(
  pose: (t: number, out: THREE.Matrix4) => void,
  plat: THREE.Matrix4,
  keel: number,
  desk: boolean,
  load: readonly [number, number] | null,
): SeatFn {
  const list = shipSeatList()
  const m = new THREE.Matrix4()
  const inv = plat.clone().invert()
  const live = new THREE.Vector3()
  const liveF = new THREE.Vector3()
  const a = new THREE.Vector3()
  const b = new THREE.Vector3()
  const walks = new Map<number, Walk>()
  const lastStage = new Map<number, SeatCtx['stage']>()

  const at = (ref: ShipSeatRef, t: number, out: THREE.Vector3, f?: THREE.Vector3) => {
    const s = shipSeatLocal(ref, keel)
    pose(t, m)
    out.set(s.eye[0], s.eye[1], s.eye[2]).applyMatrix4(m)
    if (f) f.set(s.look[0], s.look[1], s.look[2]).transformDirection(m)
  }
  const pointAt = (w: Walk, s: number, out: THREE.Vector3) => {
    const p = w.path
    if (s <= 0) return out.copy(p[0])
    for (let i = 1; i < p.length; i++) {
      if (s <= w.cum[i])
        return out.lerpVectors(p[i - 1], p[i], (s - w.cum[i - 1]) / Math.max(1e-6, w.cum[i] - w.cum[i - 1]))
    }
    return out.copy(p[p.length - 1])
  }
  const build = (t: number, ref: ShipSeatRef): Walk | null => {
    if (!load) return null
    const end0 = new THREE.Vector3()
    at(ref, t, end0)
    const lp = new THREE.Vector3(load[0], 0, load[1]).applyMatrix4(inv)
    const se = end0.clone().applyMatrix4(inv)
    const path = shipBoardLocal(lp.x, lp.z, se.x).map(([x, y, z]) =>
      new THREE.Vector3(x, y + EYE_M, z).applyMatrix4(plat),
    )
    path.push(end0.clone())
    const cum = [0]
    for (let i = 1; i < path.length; i++) cum.push(cum[i - 1] + path[i].distanceTo(path[i - 1]))
    const len = cum[cum.length - 1]
    const dur = Math.max(MIN_DUR_S, len / FAST_MPS, Math.min(len / WALK_MPS, shipStopLeft(t) - 0.5))
    return {path, cum, len, t0: t, dur, lastT: t, end0}
  }

  const state: ShipBound = {
    pose,
    plat: plat.clone(),
    inv,
    keel,
    list,
    load,
    boardCache: new Map(),
    unseatCache: new Map(),
    lastT: NaN,
  }
  bound = state

  return (t, seat, fwd, ctx) => {
    state.lastT = t
    const stage = ctx?.stage ?? 'ride'
    const slot = ctx?.slot ?? 0
    const ref = shipSeatFor(list, slot)
    at(ref, t, live, liveF)
    let w = walks.get(slot) ?? null
    if (stage === 'seating' && (lastStage.get(slot) !== 'seating' || !w || t - w.lastT > 1.5)) {
      w = build(t, ref)
      if (w) walks.set(slot, w)
      else walks.delete(slot)
    }
    lastStage.set(slot, stage)
    if (w) w.lastT = t
    const tau = w ? (t - w.t0) / w.dur : 1
    if (!w || tau >= 1 || stage !== 'seating') {
      if (stage !== 'seating') walks.delete(slot)
      seat.copy(live)
      fwd.copy(liveF)
      return true
    }
    const tc = Math.max(0, tau)
    const u = 0.5 * tc + 0.5 * smooth(tc)
    const s = u * w.len
    pointAt(w, s, seat)
    // 终点跟活座位（停稳时船不动，差值≈0）
    seat.addScaledVector(b.subVectors(live, w.end0), u)
    pointAt(w, Math.min(w.len, s + LOOK_M), a)
    a.sub(pointAt(w, s, b))
    const h = Math.hypot(a.x, a.z)
    const dir =
      h > 1e-4 ? b.set(a.x / h, THREE.MathUtils.clamp(a.y / h, -0.3, 0.45) * 0.5 - 0.08, a.z / h) : b.copy(liveF)
    const k = THREE.MathUtils.clamp((w.len - s) / LOOK_M, 0, 1)
    fwd
      .copy(liveF)
      .normalize()
      .multiplyScalar(1 - k)
      .addScaledVector(dir, k)
    return true
  }
}

/**
 * V2 下船走线（上客走南台、下客走北台，两线不交；旧版空隙隐形坡已删）：
 * 停稳座位 → 船舱北舷边内侧 → 跨过空隙上北台本排闸门 → 台上走道 → 西端平台口 → 台阶顶 → 沿踏面中线下到台阶底 → 北台西端台阶脚出口。
 * t = 宿主此刻乘坐时钟（停站时刻），座位按它现算；缺省 = 渲染侧最近一次读座时刻 lastT（兼容旧调用 / 单测）。
 */
export function shipUnseatPath(slot: number, t?: number): readonly UnseatPt[] | null {
  if (!bound) return null
  const tt = t ?? bound.lastT
  if (!Number.isFinite(slot) || !Number.isFinite(tt)) return null
  const {pose, plat, inv, keel, list} = bound
  const ref = shipSeatFor(list, slot)
  const local = shipSeatLocal(ref, keel)
  const m = new THREE.Matrix4()
  pose(tt, m)
  const eyeW = new THREE.Vector3(local.eye[0], local.eye[1], local.eye[2]).applyMatrix4(m)
  const eyeL = eyeW.clone().applyMatrix4(inv)
  const hj = Math.max(0, eyeL.y - SEAT_EYE_H)
  const xr = eyeL.x
  const v = new THREE.Vector3()
  const toW = (x: number, z: number, h: number): readonly [number, number, number] => {
    v.set(x, 0, z).applyMatrix4(plat)
    return [v.x, v.z, h]
  }
  const mid: readonly (readonly [number, number, number])[] = [
    [eyeW.x, eyeW.z, hj],
    toW(xr, -UNSEAT_HULL_Z, hj),
    toW(xr, -GATE_Z, PLAT_Y),
    toW(xr, -WALK_Z, PLAT_Y),
    toW(LANDING[0], -WALK_Z, PLAT_Y),
    toW(LANDING[0], -LANDING[1], PLAT_Y),
    toW(STAIR_TOP[0], -STAIR_TOP[1], PLAT_Y),
    toW(STAIR_BASE_X, -STAIR_TOP[1], 0),
  ]
  const end: readonly [number, number, number] = [SHIP_UNSEAT_EXIT[0], SHIP_UNSEAT_EXIT[1], 0]
  const out: (readonly [number, number, number])[] = []
  for (const p of mid) {
    const prev = out[out.length - 1]
    if (!prev || Math.hypot(p[0] - prev[0], p[1] - prev[1]) >= 1e-3) out.push(p)
  }
  const prev = out[out.length - 1]
  if (!prev || Math.hypot(end[0] - prev[0], end[1] - prev[1]) >= 1e-3) out.push(end)
  else if (out.length > 1) out[out.length - 1] = end
  return out
}

/** 停站窗编号：窗覆盖 [n·45 + 39, (n+1)·45 + 2)，跨周期连续编号（NPC 走线缓存键）。 */
function shipStopWindow(t: number): number {
  return Math.floor((t - 39) / PIRATE_CYCLE.cycle)
}

/**
 * V2-A 线 NPC 上下座走线（HANDOFF §5.2 第 6 条）：按 (slot, 停站窗) 缓存同一数组引用。
 * board = 上客点（flow.load）经西端南侧台阶上 2.9 m 高台 → 本排闸门 → 座位眼位水平坐标（h = 该排船底高）；
 * unseat = 复用 shipUnseatPath（北台 → 西端北台阶 → SHIP_UNSEAT_EXIT）。
 */
export const shipNpcWalk: NpcWalk = {
  board(slot, t) {
    const b = bound
    if (!b || !b.load || !Number.isFinite(slot) || !Number.isFinite(t)) return null
    const total = b.list.length
    const s = ((Math.floor(slot) % total) + total) % total
    const n = shipStopWindow(t)
    const hit = b.boardCache.get(s)
    if (hit && hit.n === n) return hit.path
    const tw = n * PIRATE_CYCLE.cycle + 40
    const ref = shipSeatFor(b.list, s)
    const local = shipSeatLocal(ref, b.keel)
    const m = new THREE.Matrix4()
    b.pose(tw, m)
    const eyeW = new THREE.Vector3(local.eye[0], local.eye[1], local.eye[2]).applyMatrix4(m)
    const eyeL = eyeW.clone().applyMatrix4(b.inv)
    const lp = new THREE.Vector3(b.load[0], 0, b.load[1]).applyMatrix4(b.inv)
    const hj = Math.max(0, eyeL.y - SEAT_EYE_H)
    const v = new THREE.Vector3()
    const pts: [number, number, number][] = []
    const push = (x: number, z: number, h: number) => {
      const prev = pts[pts.length - 1]
      if (prev && Math.hypot(x - prev[0], z - prev[1]) < 1e-3) return
      pts.push([x, z, Math.max(0, h)])
    }
    for (const [x, y, z] of shipBoardLocal(lp.x, lp.z, eyeL.x)) {
      v.set(x, 0, z).applyMatrix4(b.plat)
      push(v.x, v.z, y)
    }
    push(eyeW.x, eyeW.z, hj)
    pts[0][0] = b.load[0]
    pts[0][1] = b.load[1]
    b.boardCache.set(s, {n, path: pts})
    return pts
  },
  unseat(slot, t) {
    const b = bound
    if (!b || !Number.isFinite(slot) || !Number.isFinite(t)) return null
    const total = b.list.length
    const s = ((Math.floor(slot) % total) + total) % total
    const n = shipStopWindow(t)
    const hit = b.unseatCache.get(s)
    if (hit && hit.n === n) return hit.path
    const path = shipUnseatPath(s, t)
    if (!path) return null
    b.unseatCache.set(s, {n, path})
    return path
  },
  left: shipStopLeft,
}

/** 环绕首选基准角：南偏西 38°（世界系 yaw 口径 (sin, cos)，南 = +z、西 = −x），避开 A 字支架与船体遮挡。 */
const ORBIT_BASE_YAW = (-38 * Math.PI) / 180

/**
 * 电影级环绕视角首选吊臂角（HANDOFF §5.2 第 13 条）：黄金 3/4 斜侧方（南偏西约 38°），
 * 随船体摆角平滑微摆 ±0.12 rad，让船首龙雕、战帆与船底湖面漩涡同框。未绑定 / 非有限输入返回 null。
 */
export function shipOrbitYaw(slot: number, t: number): number | null {
  if (!bound || !Number.isFinite(slot) || !Number.isFinite(t)) return null
  return ORBIT_BASE_YAW + 0.12 * (pirateAngle(t) / PIRATE_CYCLE.amp)
}

/**
 * 骑手（rider.ts）用：slot 座的排 / 边 / 座号 + t 时刻船体姿态（园区局部，枢轴为原点的船身系 → 园区）写进 out；
 * keel = 龙骨 y。片区还没登记座位（单测 / 未挂片区）返回 null。
 */
export function shipSeatPose(slot: number, t: number, out: THREE.Matrix4): {readonly ref: ShipSeatRef; readonly keel: number} | null {
  const b = bound
  if (!b || !Number.isFinite(slot) || !Number.isFinite(t)) return null
  b.pose(t, out)
  return {ref: shipSeatFor(b.list, slot), keel: b.keel}
}
