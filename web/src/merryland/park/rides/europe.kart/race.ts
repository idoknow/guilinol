/**
 * D式漂移 V2 大奖赛（纯逻辑，零 three；karts.ts 经 helm.ts 钩子来问位姿）。
 *
 * 一场 = 同一班（V1 同一出发时刻 depT）坐上的全部车：维修道车位 → 出站并线 → 跑一圈到龙门冲线 → 收油巡航一圈 → 西端进站 → 回自己车位停稳。
 * - 坐标：主赛道用「展开弧长 r + 横向偏移 d」（d 右正，弯心在右 = 顺时针发夹弯内侧 d > 0）；维修道出站 / 进站各一条开放路线，用路线弧长 q。
 * - 驾驶：W / S 油门刹车，松手回巡航；A / D 横移（夹在路面内，过弯超速会被甩向外侧并掉速）；往弯心打满 = 漂移攒气，攒满松开 = 短冲刺。
 * - 名次：先冲线的按冲线时刻排，没冲线的按里程排；限时到了还没冲线的按当时里程定名次、直接回站。
 * - 不碰撞、不重叠：同一横向带里后车不得进前车车身长度内（后车减速 / 被背景绕圈车顶着走）；并排时不许横移进别人的车道。
 * - 回站：只能按车位号从东到西（小号先）进站，没轮到的在西发夹出口外侧靠边停等。
 * 全部常数在本文件；随机只来自种子（同种子同结果，单测锁死）。
 */
import {
  KART_HAIR_X, KART_LANE_N, KART_PIT_Z, KART_RACERS, kartFrame, kartPath, kartRacerS, kartRidePoseSlot, kartSlotWait, kartTrack,
  type KartFrame, type KartPose, type KartTrack,
} from '../../lands/europe/kart.ts'

// ── 赛制 ─────────────────────────────────────────────────────────────

/** 圈数：乘坐段只有 40 s，一圈 ≈ 105 m + 冷却圈 87 m + 回站 ≈ 35 s 已贴线（2 圈收不回车位，见 PLAN）。 */
export const RACE_LAPS = 1
/** 出发后限时（秒）：到点还没冲线的按里程定名次，直接回站。 */
export const CLOSE_S = 20
/** 五盏起跑灯：灯灭（GO）前 LIGHT_S 秒起逐盏亮。 */
export const LIGHTS = 5
export const LIGHT_S = 1.5
/** V1 出发时刻后多久灯灭；玩家这班最晚等玩家坐稳后 1 s，但不超过 GO_MAX。 */
const GO_DELAY = 0.3
const GO_MAX = 2.6
const GO_AFTER_SEAT = 1.0

// ── 车辆 ─────────────────────────────────────────────────────────────

export const V_TOP = 10
export const V_CRUISE = 7
const A_THR = 4.2
const A_CRUISE = 2.4
const A_COAST = 2.0
const A_BRAKE = 8
/** 抓地：过弯限速 = √(A_GRIP / |κ|)，漂移时 ×DRIFT_GRIP。 */
const A_GRIP = 6.0
const DRIFT_GRIP = 1.15
/** 横移：满舵横向速度、响应时间常数；漂移中减半。 */
const LAT_V = 3.0
const LAT_TAU = 0.12
/** 漂移：舵量阈值、曲率阈值、最低车速、攒满秒数；冲刺：秒数、加速度、超速上限。 */
const DRIFT_X = 0.8
const DRIFT_K = 0.1
const DRIFT_V = 3.5
export const CHARGE_S = 0.9
export const BOOST_S = 1.1
const BOOST_A = 7
const BOOST_DV = 3
/** 车身：漂移甩尾偏航（V1 增益 + 漂移额外量，平滑）、侧倾。 */
const YAW_GAIN = 1.6
const YAW_DRIFT = 0.28
const YAW_MAX = 0.75
const YAW_TAU = 0.2
const ROLL_GAIN = 0.45
const ROLL_MAX = 0.14
const FRONT_AXLE = 0.6
/** 车身包络：维修道前后最小间距（车位间距 2.1）/ 主赛道前后最小间距（留甩尾余量）/ 并排最小横距（车长 1.95、宽 1.5）。 */
export const CAR_LEN = 2.05
export const CAR_LEN_LOOP = 2.2
export const CAR_WID = 1.6
/** 横向可用范围（半路宽 2.5 − 半车宽 0.75）、靠左边线（冷却 / 进出站）。 */
export const D_MAX = 1.75
export const D_EDGE = -1.6
/** 维修道限速、进站滑停减速度、冷却圈车速。 */
const V_PIT = 7
const A_STOP = 3.5
/** 冲线后巡航配速（× V_TOP）。 */
const COOL_PACE = 1.0
/** 进站口入弯车速、冷却圈靠左起点（进站口前多少米）。 */
const V_PIT_IN = 5.5
const COOL_EDGE = 25
/** 没轮到进站的车在进站口前靠弯心单列停等的横向位置；轮到的车走外侧（维修道一侧）直接进。 */
const HOLD_D = 1.3
const HOLD_GAP = 2.9

// ── 赛道几何 ─────────────────────────────────────────────────────────

const LOOP: KartTrack = kartTrack()
export const LOOP_L = LOOP.length
const sx = (x: number) => x + KART_HAIR_X
/** 龙门（x = 0）主赛道弧长 / 并线点 / 进站点。 */
export const FINISH_S = sx(0)
const MERGE_X = 13
const PIN_X = -17
export const MERGE_S = sx(MERGE_X)
export const PIT_IN_S = sx(PIN_X)
/** 冲线展开弧长：并线点在龙门之后，第一次过龙门就是跑满一圈。 */
export const FINISH_R = FINISH_S + LOOP_L * RACE_LAPS
/** 进站展开弧长：限时到了还没过第一圈进站口 → 直接进；冲线后 → 冷却一圈再进。 */
export const PIT_R1 = PIT_IN_S + LOOP_L
export const PIT_R2 = PIT_IN_S + LOOP_L * (RACE_LAPS + 1)
/** 没轮到进站的车停等处（进站口前，西发夹出口外侧）。 */
const HOLD_BACK = 4

const sCurve = (x0: number, z0: number, x1: number, z1: number, n: number): [number, number][] => {
  const out: [number, number][] = []
  for (let i = 0; i <= n; i++) {
    const u = i / n
    out.push([x0 + (x1 - x0) * u, z0 + ((z1 - z0) * (1 - Math.cos(Math.PI * u))) / 2])
  }
  return out
}
/** 出站路线：最西车位再往西 0.5 m 起沿维修道直行 → S 弯并到北直道左边线（d = D_EDGE）。 */
const OUT_X0 = -8.6
const OUT_X1 = 5
const OUT: KartTrack = (() => {
  const p: [number, number][] = []
  for (let x = OUT_X0; x < OUT_X1; x += 0.25) p.push([x, KART_PIT_Z])
  p.push(...sCurve(OUT_X1, KART_PIT_Z, MERGE_X, KART_LANE_N + D_EDGE, 64))
  return kartPath(p)
})()
export const OUT_LEN = (OUT.n - 1) * OUT.step
/** 进站路线：北直道左边线 x = −15 起 S 弯切回维修道（x = −9），直行过 0 号车位 0.6 m。 */
const IN_X1 = -9
const IN_END_X = 3.0
const IN: KartTrack = (() => {
  const p: [number, number][] = sCurve(PIN_X, KART_LANE_N + D_EDGE, IN_X1, KART_PIT_Z, 64)
  for (let x = IN_X1 + 0.25; x <= IN_END_X + 1e-6; x += 0.25) p.push([x, KART_PIT_Z])
  return kartPath(p)
})()
export const IN_LEN = (IN.n - 1) * IN.step

/** 第 k 号车位在出站路线 / 进站路线上的弧长。 */
export const bayQOut = (k: number) => kartSlotWait(k).x - OUT_X0
export const bayQIn = (k: number) => IN_LEN - (IN_END_X - kartSlotWait(k).x)

// ── 随机 ─────────────────────────────────────────────────────────────

export function rng(seed: number): () => number {
  let a = seed >>> 0 || 0x9e3779b9
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

// ── 状态 ─────────────────────────────────────────────────────────────

export type Phase = 'grid' | 'out' | 'loop' | 'in' | 'park'

export interface Car {
  readonly k: number
  readonly heat: Heat
  /** 这辆车本趟的 V1 出发时刻（同一场里各车可以不同：先坐上的车在车位上等玩家）。 */
  readonly dep: number
  ph: Phase
  /** 出站 / 进站路线弧长。 */
  q: number
  /** 主赛道展开弧长。 */
  r: number
  d: number
  dl: number
  /** 车头转向偏角（按实际横移速度算、平滑过，低速横挪不甩头）。 */
  sy: number
  v: number
  /** 起步反应（秒）、配速种子 / 配速、过弯走线深度、直道偏位、会不会漂。 */
  readonly react: number
  readonly u: number
  pace: number
  readonly line: number
  readonly bias: number
  drifter: boolean
  drift: boolean
  charge: number
  boostT: number
  /** 攒满那一刻（闪一下）。 */
  fullT: number
  yawD: number
  /** 冲线时刻（NaN = 还没；Infinity = 限时到未完赛）。 */
  finT: number
  /** 收赛那刻定下的名次（之后有车停好交还、退出名单也不变）；没收赛 = NaN */
  place: number
  /** 限时到时的里程（未完赛排名用）。 */
  dnf: number
  pitR: number
  dEntry: number
  side: number
  sideT: number
  pushed: boolean
}

export interface Heat {
  readonly id: number
  /** 排灯用的出发时刻：玩家那一场 = 玩家车的 V1 出发时刻，其余 = 这一班的。 */
  depT: number
  /** 灯灭时刻（NaN = 还没定）。 */
  go: number
  closed: boolean
  player: boolean
  /** 玩家已在本项目（检票到上座）还没坐上：这一场先在车位上等着，玩家坐上就并进来一起发。 */
  wait: boolean
  readonly cars: Car[]
}

export interface RaceInput {
  x: number
  y: number
}

export interface RaceView {
  /** 玩家这班：已亮灯数（灯灭后 0）。 */
  lit: number
  go: boolean
  lap: number
  laps: number
  rank: number
  field: number
  finished: boolean
  timeUp: boolean
  drift: boolean
  charge: number
  boost: boolean
  /** 攒满后 0.5 s 内（闪一下）。 */
  flash: boolean
  driving: boolean
  lapT: number
}

export interface RaceResult {
  rank: number
  field: number
  lapT: number
  finished: boolean
}

export interface RaceOpts {
  /** 车位数（桌面 6、移动 4）。 */
  seats: number
  seed: number
}

const clampAbs = (v: number, m: number) => Math.max(-m, Math.min(m, v))
const wrapL = (ds: number) => ds - LOOP_L * Math.round(ds / LOOP_L)
const fr: KartFrame = { x: 0, z: 0, psi: 0, k: 0 }
const tmpPose: KartPose = { x: 0, z: 0, yaw: 0, roll: 0 }

/** 有效曲率（横移 d 后的走线）。 */
const kEff = (k: number, d: number) => k / Math.max(0.3, 1 + k * d)
const capOf = (k: number, grip: number) => Math.sqrt((A_GRIP * grip) / Math.max(1e-4, Math.abs(k)))
const loopK = (r: number) => kartFrame(LOOP, r, fr).k
/** 主赛道两车（中点弧长 s、平均横移 d）不重叠需要的中心线弧长差：弯里内侧走线短，按 1 + κd 折算。 */
const STEER_TAU = 0.15
/** 横移速度 → 车头偏角（分母压到 ≥ 2.5 m/s：停等 / 低速挪车不甩头）。 */
const steerOf = (lat: number, v: number) => clampAbs(-0.8 * Math.atan2(lat, Math.max(2.5, v)), 0.3)
export const gapNeed = (s: number, d: number) => CAR_LEN_LOOP / Math.max(0.3, 1 + loopK(s) * d)

/** 主赛道位姿：中心线 + 横移；绕前轴甩尾。 */
function loopPose(c: Car, out: KartPose): KartPose {
  kartFrame(LOOP, c.r, fr)
  const psi = fr.psi
  const cx = fr.x - c.d * Math.cos(psi)
  const cz = fr.z + c.d * Math.sin(psi)
  return bodyPose(c, cx, cz, psi, kEff(fr.k, c.d), out)
}

function pathPose(c: Car, tr: KartTrack, q: number, off: number, out: KartPose): KartPose {
  kartFrame(tr, q, fr)
  const psi = fr.psi
  return bodyPose(c, fr.x - off * Math.cos(psi), fr.z + off * Math.sin(psi), psi, fr.k, out)
}

function bodyPose(c: Car, cx: number, cz: number, psi: number, k: number, out: KartPose): KartPose {
  const g = Math.min(1, c.v / 5)
  const steer = c.sy
  const yaw = psi + clampAbs(steer + c.yawD, YAW_MAX)
  const fx = cx + Math.sin(psi) * FRONT_AXLE
  const fz = cz + Math.cos(psi) * FRONT_AXLE
  out.x = fx - Math.sin(yaw) * FRONT_AXLE
  out.z = fz - Math.cos(yaw) * FRONT_AXLE
  out.yaw = yaw
  out.roll = clampAbs(ROLL_GAIN * k * g, ROLL_MAX)
  return out
}

/** 车位姿（场心局部系）；返回是否在开。 */
export function carPose(c: Car, out: KartPose): boolean {
  switch (c.ph) {
    case 'grid':
    case 'park': {
      const w = kartSlotWait(c.k)
      out.x = w.x
      out.z = w.z
      out.yaw = w.yaw
      out.roll = 0
      return false
    }
    case 'out':
      pathPose(c, OUT, c.q, 0, out)
      return true
    case 'in':
      pathPose(c, IN, c.q, (c.dEntry - D_EDGE) * Math.max(0, 1 - c.q / 3), out)
      return true
    default:
      loopPose(c, out)
      return true
  }
}

/** V1 在 v1u 时这辆车是否还停在自己车位上（接管 / 交还都只在这时做，保证不瞬移）。 */
export function v1AtBay(k: number, v1u: number): boolean {
  if (!Number.isFinite(v1u)) return true
  kartRidePoseSlot(v1u, k, tmpPose)
  const w = kartSlotWait(k)
  return Math.abs(tmpPose.x - w.x) < 1e-3 && Math.abs(tmpPose.z - w.z) < 1e-3
}

// ── 大奖赛 ───────────────────────────────────────────────────────────

export interface Race {
  /** 钩子：第 k 辆车位姿；null = 不归大奖赛管（照 V1）。 */
  pose(k: number, t: number, out: KartPose, v1u: number): boolean | null
  /** 推进到 t（同一 t 重复调用无副作用）。 */
  advance(t: number): void
  /** 玩家：车位号（-1 = 不在车上）、是否已坐上、乘坐段开始时刻（还没开始 = Infinity）、是否在开（乘坐段内）。 */
  setPlayer(k: number, seated: boolean, rideT: number, driving: boolean): void
  input(x: number, y: number): void
  /** 攒满时手动放冲刺（触屏按钮 / F）。 */
  fire(): boolean
  /** 接管新班次（有玩家在附近时 true）。 */
  arm(on: boolean): void
  view(): RaceView | null
  /** 玩家这班完赛结果（冲线或限时到后才有）。 */
  result(): RaceResult | null
  /** 还有车归大奖赛管。 */
  busy(): boolean
  readonly cars: (Car | null)[]
  readonly heats: Heat[]
  clock(): number
  rankOf(c: Car): number
}

export function createRace(o: RaceOpts): Race {
  const seats = Math.max(1, Math.min(6, o.seats | 0))
  const cars: (Car | null)[] = new Array(seats).fill(null)
  const heats: Heat[] = []
  /** 上次钩子调用时 V1 不在跑（NaN）= 这一帧之前画的是车位。 */
  const wasIdle = new Array<boolean>(seats).fill(true)
  let armed = false
  let heatN = 0
  let T = NaN
  let pk = -1
  let seated = false
  let rideT = Infinity
  let driving = false
  const inp: RaceInput = { x: 0, y: 0 }
  let fireReq = false

  const goTarget = (h: Heat): number => {
    if (h.wait) return Infinity
    const base = h.depT + GO_DELAY
    if (!h.player) return base
    return Math.min(h.depT + GO_MAX, Math.max(base, rideT + GO_AFTER_SEAT))
  }
  const progress = (c: Car): number => {
    if (c.ph === 'grid' || c.ph === 'out') return MERGE_S - (OUT_LEN - (c.ph === 'grid' ? bayQOut(c.k) : c.q))
    if (c.ph === 'loop') return c.r
    return c.pitR + c.q
  }
  const rankOf = (c: Car): number => {
    if (!Number.isNaN(c.place)) return c.place
    let n = 1
    for (const j of c.heat.cars) {
      if (j === c) continue
      if (ahead(j, c)) n++
    }
    return n
  }
  /** j 排在 c 前面？ */
  const ahead = (j: Car, c: Car): boolean => {
    const fj = Number.isFinite(j.finT)
    const fc = Number.isFinite(c.finT)
    if (fj !== fc) return fj
    if (fj) return j.finT < c.finT || (j.finT === c.finT && j.k < c.k)
    const pj = c.heat.closed ? j.dnf : progress(j)
    const pc = c.heat.closed ? c.dnf : progress(c)
    return pj > pc || (pj === pc && j.k < c.k)
  }
  const playerCar = (): Car | null => {
    if (pk < 0 || pk >= seats) return null
    const c = cars[pk]
    return c && c.heat.player ? c : null
  }
  const isPlayer = (c: Car) => c.k === pk && c.heat.player
  /** 玩家那一班收赛时定格的成绩（新一班玩家上车时清掉）。 */
  let last: RaceResult | null = null

  const newHeat = (depT: number, wait: boolean): Heat => {
    const h: Heat = { id: ++heatN, depT, go: NaN, closed: false, player: false, wait, cars: [] }
    heats.push(h)
    return h
  }
  /**
   * 这一班（V1 出发时刻 depT）编进哪一场。V1 按座位陆续发车（同一批游客前后差十几秒），
   * 所以玩家在本项目时（检票 → 落地）：灯还没灭的玩家场、或等玩家的场，后来坐上的车都并进去一起发。
   */
  const heatFor = (depT: number): Heat => {
    for (const h of heats) if (!h.closed && Math.abs(h.depT - depT) < 1e-3) return h
    if (armed) {
      const p = heats.find(h => h.player && !h.closed)
      if (p) return Number.isNaN(p.go) ? p : newHeat(depT, false)
      return heats.find(h => h.wait) ?? newHeat(depT, true)
    }
    return newHeat(depT, false)
  }
  /** 玩家坐进 h：灯按玩家车的出发时刻排，先到的车一起等灯。 */
  const claim = (h: Heat, c: Car) => {
    if (h.player) return
    h.player = true
    h.wait = false
    h.depT = c.dep
    last = null
  }
  const addCar = (k: number, h: Heat, dep: number): Car => {
    const r = rng((o.seed ^ (h.id * 0x9e37)) + k * 7919)
    const c: Car = {
      k, heat: h, dep, ph: 'grid', q: bayQOut(k), r: 0, d: 0, dl: 0, sy: 0, v: 0,
      react: 0.1 + 0.3 * r(), u: r(), pace: 0.9, line: 0.5 + 0.5 * r(), bias: (r() - 0.5) * 1.2, drifter: false,
      drift: false, charge: 0, boostT: 0, fullT: -Infinity, yawD: 0,
      finT: NaN, place: NaN, dnf: 0, pitR: NaN, dEntry: D_EDGE, side: 0, sideT: -Infinity, pushed: false,
    }
    h.cars.push(c)
    cars[k] = c
    if (k === pk && seated) claim(h, c)
    // 灯已灭才坐上的（迟到）：现在定配速，下一步就起步
    if (!Number.isNaN(h.go)) setPace(c)
    return c
  }
  /** 配速（灯灭时定）：发车位在玩家前面的慢一点、后面的快一点——好好开能赢，光巡航会输；玩家车自动驾驶时 0.95。 */
  const setPace = (c: Car) => {
    if (isPlayer(c)) {
      c.pace = 0.95
      c.drifter = false
      return
    }
    const front = c.heat.player && pk >= 0 && c.k < pk
    c.pace = front ? 0.7 + 0.08 * c.u : 0.86 + 0.08 * c.u
    c.drifter = c.pace > 0.9
  }
  const removeCar = (c: Car) => {
    cars[c.k] = null
    const i = c.heat.cars.indexOf(c)
    if (i >= 0) c.heat.cars.splice(i, 1)
    if (c.heat.cars.length === 0) heats.splice(heats.indexOf(c.heat), 1)
  }

  // ── 一步 ──
  const closeHeat = (h: Heat) => {
    h.closed = true
    for (const c of h.cars) {
      c.dnf = progress(c)
      if (Number.isNaN(c.finT)) {
        c.finT = Infinity
        c.pitR = c.ph === 'loop' && c.r >= PIT_R1 - HOLD_BACK - 2 ? PIT_R2 : PIT_R1
      }
    }
    const places = h.cars.map(rankOf)
    h.cars.forEach((c, i) => (c.place = places[i]))
    const me = h.cars.find(isPlayer)
    if (me) last = { rank: me.place, field: h.cars.length, lapT: Number.isFinite(me.finT) ? me.finT - h.go : NaN, finished: Number.isFinite(me.finT) }
  }
  /** 车 c 能进站了吗：同班更小车位号的都已进站。 */
  const cleared = (c: Car) => {
    for (const j of c.heat.cars) if (j.k < c.k && j.ph !== 'in' && j.ph !== 'park') return false
    return true
  }
  /**
   * 没轮到进站的车停等线：进站口前 HOLD_BACK 米起，排在前面的每辆再往后 HOLD_GAP。
   * 「排在前面」= 同班停等车，加上还压在弯心停等带里的已轮到车——这样停等车不会和它并排卡死（它要横穿到外侧）。
   */
  const holdWall = (c: Car): number => {
    let n = 0
    for (const j of c.heat.cars) {
      if (j === c || j.ph !== 'loop' || Number.isNaN(j.pitR)) continue
      if (cleared(j) && !(j.d > 0 && j.r > j.pitR - COOL_EDGE)) continue
      if (j.pitR - j.r < c.pitR - c.r || (j.pitR - j.r === c.pitR - c.r && j.k < c.k)) n++
    }
    return c.pitR - HOLD_BACK - n * HOLD_GAP
  }
  /** 当前模式：玩家亲自开 / 比赛 AI / 冷却回站。 */
  const mode = (c: Car, t: number): 'drive' | 'race' | 'cool' => {
    if (!Number.isNaN(c.finT) || c.heat.closed) return 'cool'
    if (isPlayer(c) && driving && t >= c.heat.go) return 'drive'
    return 'race'
  }

  interface Obs {
    c: Car | null
    lane: 0 | 1
    s: number
    d: number
    v: number
  }
  const obs: Obs[] = []
  const racerS = new Float64Array(KART_RACERS)
  const racerV = new Float64Array(KART_RACERS)

  /** 主赛道上挡在 c 前方 [0, range) 内、同一横带的最近障碍（距离、速度、是不是停等车）。 */
  const nearAhead = (c: Car, s: number, d: number, range: number, wid = CAR_WID) => {
    let best = Infinity
    let bv = 0
    let held = false
    for (const e of obs) {
      if (e.lane !== 0 || e.c === c) continue
      if (Math.abs(e.d - d) >= wid) continue
      const ds = wrapL(e.s - s)
      if (ds >= 0 && ds < range && ds < best) {
        best = ds
        bv = e.v
        held = !!e.c && !Number.isNaN(e.c.pitR) && !cleared(e.c)
      }
    }
    return { ds: best, v: bv, held }
  }

  const stepCar = (c: Car, t: number, dt: number) => {
    const h = c.heat
    if (c.ph === 'park') return
    if (c.ph === 'grid') {
      if (!Number.isNaN(h.go) && t >= h.go + (isPlayer(c) ? 0 : c.react)) c.ph = 'out'
      else return
    }
    const m = mode(c, t)
    if (c.ph === 'out' || c.ph === 'in') {
      const tr = c.ph === 'out' ? OUT : IN
      const k = kartFrame(tr, c.q, fr).k
      let vt: number
      if (c.ph === 'in') {
        const left = Math.max(0, bayQIn(c.k) - c.q)
        vt = Math.max(left > 0.02 ? 0.3 : 0, Math.min(V_PIT, Math.sqrt(2 * A_STOP * left)))
      } else if (m === 'drive') vt = inp.y > 0.05 ? V_TOP : inp.y < -0.05 ? 0 : V_CRUISE
      else vt = c.pace * V_TOP
      for (let x = 0; x <= 6; x += 2) vt = Math.min(vt, Math.sqrt(capOf(kartFrame(tr, c.q + x, fr).k, 1) ** 2 + 2 * 6 * x))
      const a = vt > c.v ? (m === 'drive' && inp.y > 0.05 ? A_THR * inp.y : A_THR) : m === 'drive' && inp.y < -0.05 ? A_BRAKE * -inp.y : 4
      c.v = vt > c.v ? Math.min(vt, c.v + a * dt) : Math.max(vt, c.v - a * dt)
      c.q += c.v * dt
      // 横向速度只管车头朝向：进站口并线那 3 m 按并线斜率，其余回 0（平滑，不甩头）
      const dlT = c.ph === 'in' && c.q < 3 ? -((c.dEntry - D_EDGE) / 3) * c.v : 0
      c.dl += (dlT - c.dl) * (1 - Math.exp(-dt / LAT_TAU))
      c.yawD += (YAW_GAIN * 0.5 * k * Math.min(1, c.v / 5) - c.yawD) * (1 - Math.exp(-dt / YAW_TAU))
      c.sy += (steerOf(c.dl, c.v) - c.sy) * (1 - Math.exp(-dt / STEER_TAU))
      return
    }
    // ── 主赛道 ──
    const k = loopK(c.r)
    const inside = k < -1e-3 ? 1 : k > 1e-3 ? -1 : 0
    const kE = kEff(k, c.d)
    // 横向目标速度
    let latT: number
    let wantDrift = false
    let vt: number
    if (m === 'drive') {
      latT = LAT_V * inp.x
      wantDrift = Math.abs(inp.x) > DRIFT_X && Math.sign(inp.x) === inside && Math.abs(k) > DRIFT_K && c.v > DRIFT_V
      vt = inp.y > 0.05 ? V_TOP : inp.y < -0.05 ? 0 : V_CRUISE
    } else {
      // AI 走线：弯里往弯心、直道按偏位；超车 / 让绕圈车 / 回站靠左
      const kA = loopK(c.r + 4)
      const inA = kA < -1e-3 ? 1 : kA > 1e-3 ? -1 : 0
      const edge = m === 'cool' && !Number.isNaN(c.pitR) && c.r > c.pitR - COOL_EDGE
      let dt0 = edge ? (cleared(c) ? D_EDGE : HOLD_D) : Math.abs(kA) > 0.08 ? inA * c.line * D_MAX : c.bias
      if (!edge) {
        const front = nearAhead(c, c.r, c.d, 7)
        if (front.ds < 7 && (front.v < c.v - 0.2 || front.held)) {
          if (t - c.sideT > 1.2) {
            c.side = c.d >= 0 ? (c.d + CAR_WID + 0.15 <= D_MAX ? 1 : -1) : c.d - CAR_WID - 0.15 >= -D_MAX ? -1 : 1
            c.sideT = t
          }
        }
        if (t - c.sideT < 1.2) dt0 = clampAbs(c.d + c.side * (CAR_WID + 0.2), D_MAX)
      }
      // 背景绕圈车从后面追上来：让到一边
      for (let i = 0; i < KART_RACERS; i++) {
        const back = wrapL(c.r - racerS[i])
        if (back > 0 && back < CAR_LEN + 6 && racerV[i] > c.v - 0.5 && Math.abs(c.d) < CAR_WID + 0.05) dt0 = (c.d >= 0 ? 1 : -1) * (CAR_WID + 0.1)
      }
      // 冷却圈按进站顺序理队：后面有该先进站（车位号更小）的同班车追上来就靠弯心让开、松点油；自己该先进站就走外侧超
      let yieldC = false
      if (m === 'cool' && !Number.isNaN(c.pitR)) {
        for (const j of c.heat.cars) {
          if (j === c || j.ph !== 'loop' || Number.isNaN(j.pitR) || mode(j, t) !== 'cool') continue
          const ahead = (j.pitR - j.r) - (c.pitR - c.r)
          if (j.k < c.k && ahead > 0 && ahead < 10) yieldC = true
          if (j.k > c.k && ahead < 0 && ahead > -12 && !edge) dt0 = D_EDGE
        }
        if (yieldC) dt0 = HOLD_D
      }
      // 玩家踩着油门从后面贴上来且更快：比赛车让出一条道（游乐场赛，不堵人；光巡航不让）
      let yieldP = false
      const p = pk >= 0 ? cars[pk] : null
      if (p && p !== c && p.heat === c.heat && p.ph === 'loop' && m === 'race' && mode(p, t) === 'drive' && (inp.y > 0.3 || p.boostT > 0)) {
        const back = c.r - p.r
        if (back > 0 && back < 7 && p.v > c.v - 0.3) {
          yieldP = true
          dt0 = p.d >= 0 ? Math.max(-D_MAX, p.d - CAR_WID - 0.25) : Math.min(D_MAX, p.d + CAR_WID + 0.25)
          if (Math.abs(dt0 - p.d) < CAR_WID) dt0 = p.d >= 0 ? -D_MAX : D_MAX
        }
      }
      latT = clampAbs((dt0 - c.d) * 2.5, m === 'cool' ? 4.5 : LAT_V)
      wantDrift = m === 'race' && c.drifter && Math.abs(k) > DRIFT_K && c.v > DRIFT_V && c.d * inside > 0.4
      // 车速：配速 × 前瞻弯道限速
      const grip = 0.9 + 0.1 * c.pace
      vt = m === 'cool' ? COOL_PACE * V_TOP : c.pace * V_TOP * (1 + 0.025 * Math.sin(0.7 * t + c.k * 1.9))
      for (let x = 0; x <= 12; x += 2) {
        const kk = kEff(loopK(c.r + x), dt0)
        vt = Math.min(vt, Math.sqrt(capOf(kk, grip * (wantDrift ? DRIFT_GRIP : 1)) ** 2 + 2 * 6 * x))
      }
      if (yieldP) vt *= 0.85
      if (yieldC) vt *= 0.75
      // 进站口前收到入弯车速；没轮到进站：在进站口前停等
      if (m === 'cool' && !Number.isNaN(c.pitR)) vt = Math.min(vt, Math.sqrt(V_PIT_IN ** 2 + 2 * 4 * Math.max(0, c.pitR - c.r)))
      if (m === 'cool' && !Number.isNaN(c.pitR) && !cleared(c)) {
        const wall = holdWall(c)
        vt = Math.min(vt, Math.sqrt(2 * 2.5 * Math.max(0, wall - c.r - 0.05)))
      }
    }
    // 漂移 / 冲刺
    if (wantDrift) {
      c.drift = true
      const was = c.charge
      c.charge = Math.min(1, c.charge + dt / CHARGE_S)
      if (was < 1 && c.charge >= 1) c.fullT = t
    } else if (c.drift) {
      c.drift = false
      if (c.charge >= 1) c.boostT = BOOST_S
      c.charge = 0
    }
    if (fireReq && isPlayer(c) && c.charge >= 1) {
      c.drift = false
      c.charge = 0
      c.boostT = BOOST_S
    }
    const boosting = c.boostT > 0
    if (boosting) {
      c.boostT = Math.max(0, c.boostT - dt)
      vt = Math.max(vt, c.v) + BOOST_DV
    }
    // 纵向
    let a: number
    if (vt > c.v) a = boosting ? BOOST_A : m === 'drive' ? (inp.y > 0.05 ? A_THR * inp.y : A_CRUISE) : A_THR * (0.8 + 0.2 * c.pace)
    else a = m === 'drive' ? (inp.y < -0.05 ? A_BRAKE * -inp.y : A_COAST) : 6
    c.v = vt > c.v ? Math.min(vt, c.v + a * dt) : Math.max(vt, c.v - a * dt)
    c.v = Math.min(c.v, V_TOP + BOOST_DV)
    const d0 = c.d
    // 超速：掉速并甩向弯外
    const cap = capOf(kE, c.drift ? DRIFT_GRIP : 1)
    if (c.v > cap) {
      const over = c.v - cap
      c.v = Math.max(cap, c.v - (2.5 + 3 * over) * dt)
      c.d += Math.sign(k) * 0.5 * over * dt
    }
    // 横向
    const lat = c.drift ? 0.5 : 1
    c.dl += (latT * lat - c.dl) * (1 - Math.exp(-dt / LAT_TAU))
    let dn = c.d + c.dl * dt
    // 被绕圈车从后面贴上：往一边让（限速横移，让不开就由 resolve 顶着往前走）
    for (let i = 0; i < KART_RACERS; i++) {
      const back = wrapL(c.r - racerS[i])
      if (back > 0 && back < CAR_LEN + 1 && Math.abs(dn) < CAR_WID) dn += clampAbs((dn >= 0 ? 1 : -1) * CAR_WID - dn, 4 * dt)
    }
    // 并排不许横移进别人的车道
    for (const e of obs) {
      if (e.lane !== 0 || e.c === c) continue
      const de = wrapL(e.s - c.r)
      if (Math.abs(de) >= gapNeed(c.r + de / 2, (d0 + e.d) / 2) + 0.1) continue
      if (Math.abs(d0 - e.d) < CAR_WID - 1e-6) continue
      if (d0 < e.d) dn = Math.min(dn, e.d - CAR_WID)
      else dn = Math.max(dn, e.d + CAR_WID)
    }
    if (Math.abs(dn) > D_MAX) {
      dn = clampAbs(dn, D_MAX)
      c.dl = 0
    }
    c.sy += (steerOf((dn - d0) / dt, c.v) - c.sy) * (1 - Math.exp(-dt / STEER_TAU))
    c.d = dn
    // 甩尾偏航（平滑，第一人称不甩头）
    const g = Math.min(1, c.v / 5)
    const yd = YAW_GAIN * kEff(k, c.d) * g * (c.drift ? 1 : 0.7) + (c.drift ? YAW_DRIFT * Math.sign(k) : 0)
    c.yawD += (clampAbs(yd, YAW_MAX) - c.yawD) * (1 - Math.exp(-dt / YAW_TAU))
    // 前进（横移后走线长短不同）
    c.r += (c.v * dt) / Math.max(0.3, 1 + k * c.d)
  }

  /** 主赛道 / 维修道障碍表（含背景绕圈车）。 */
  const collect = (t: number) => {
    obs.length = 0
    for (let i = 0; i < KART_RACERS; i++) {
      racerS[i] = kartRacerS(i, t)
      racerV[i] = wrapL(kartRacerS(i, t + 0.05) - racerS[i]) / 0.05
      obs.push({ c: null, lane: 0, s: racerS[i], d: 0, v: racerV[i] })
    }
    for (const c of cars) {
      if (!c) continue
      if (c.ph === 'loop') obs.push({ c, lane: 0, s: c.r, d: c.d, v: c.v })
      else if (c.ph === 'out' || c.ph === 'in') {
        kartFrame(c.ph === 'out' ? OUT : IN, c.q, fr)
        obs.push({ c, lane: 1, s: fr.x, d: 0, v: c.v })
        // 出站 / 进站 S 弯段也挂在北直道上（真实横距 d = z − 车道线），并线时和主赛道车互让
        if (c.ph === 'out' ? fr.x > OUT_X1 : fr.x < IN_X1) obs.push({ c, lane: 0, s: sx(fr.x), d: fr.z - KART_LANE_N, v: c.v })
      }
    }
  }
  /** 每步纠偏上限（米）：正常跟车每步只差几厘米；万一横带突变也只是几帧内慢慢分开，不瞬移。 */
  const SHIFT_MAX = 0.45
  const shiftLeft = new Map<Car, number>()
  const shift = (c: Car, ds: number): number => {
    const left = shiftLeft.get(c) ?? SHIFT_MAX
    const d = clampAbs(ds, left)
    shiftLeft.set(c, left - Math.abs(d))
    if (c.ph === 'loop') c.r += d
    else c.q = Math.max(0, c.q + d)
    return d
  }
  /** 一维不重叠：后车退到前车车身长度外；被绕圈车（推不动）顶着的车往前推。 */
  const resolve = (t: number) => {
    for (const c of cars) if (c) c.pushed = false
    shiftLeft.clear()
    for (let pass = 0; pass < 6; pass++) {
      collect(t)
      let moved = false
      for (const a of obs) {
        for (const b of obs) {
          if (a === b || a.lane !== b.lane || a.c === b.c) continue
          // 和背景绕圈车（推不动）按真车宽 1.45 m 判并排，留出贴边并线的余量
          if (a.lane === 0 && Math.abs(a.d - b.d) >= (a.c && b.c ? CAR_WID : 1.45)) continue
          const ds = a.lane === 0 ? wrapL(b.s - a.s) : b.s - a.s
          const need = a.lane === 0 ? gapNeed(a.s + ds / 2, (a.d + b.d) / 2) : CAR_LEN
          // b 在 a 前方且重叠
          if (!(ds >= 0 && ds < need - 1e-6)) continue
          if (ds === 0 && a.c && b.c && a.c.k > b.c.k) continue
          const over = need - ds
          let got = 0
          if (a.c && !a.c.pushed) {
            got = -shift(a.c, -over)
            a.c.v = Math.min(a.c.v, b.v)
          } else if (b.c) {
            got = shift(b.c, over)
            b.c.pushed = true
            b.c.v = Math.max(b.c.v, a.v)
          }
          if (got > 1e-6) moved = true
        }
      }
      if (!moved) break
    }
  }

  const transitions = (t: number) => {
    for (const c of cars) {
      if (!c) continue
      if (c.ph === 'out' && c.q >= OUT_LEN) {
        c.r = MERGE_S + (c.q - OUT_LEN)
        c.d = D_EDGE
        c.ph = 'loop'
      }
      if (c.ph === 'loop') {
        if (Number.isNaN(c.finT) && !c.heat.closed && c.r >= FINISH_R) {
          c.finT = t - (c.r - FINISH_R) / Math.max(0.5, c.v)
          c.pitR = PIT_R2
        }
        const clr = cleared(c)
        if (!Number.isNaN(c.pitR) && c.r >= (clr ? c.pitR : holdWall(c))) {
          if (clr) {
            c.dEntry = c.d
            c.q = c.r - c.pitR
            c.ph = 'in'
            c.drift = false
            c.boostT = 0
          } else {
            c.r = Math.max(c.r - 0.45, holdWall(c))
            c.v = 0
          }
        }
      }
      if (c.ph === 'in' && c.q >= bayQIn(c.k) - 0.01) {
        c.q = bayQIn(c.k)
        c.v = 0
        c.ph = 'park'
        c.yawD = 0
      }
    }
  }

  const step = (t: number, dt: number) => {
    for (const h of heats) {
      if (Number.isNaN(h.go) && t >= goTarget(h)) {
        h.go = goTarget(h)
        for (const c of h.cars) setPace(c)
      }
      if (!h.closed && !Number.isNaN(h.go) && t >= h.go + CLOSE_S) closeHeat(h)
    }
    collect(t)
    // 前车先算（横移约束读到的是前车新位置）
    const order = cars.filter((c): c is Car => !!c).sort((a, b) => progress(b) - progress(a))
    for (const c of order) {
      stepCar(c, t, dt)
      // 障碍表跟上这辆的新位置（后面的车横移约束读到的是新的）
      if (c.ph === 'loop') for (const e of obs) if (e.c === c && e.lane === 0) {
        e.s = c.r
        e.d = c.d
        e.v = c.v
      }
    }
    resolve(t)
    transitions(t)
    fireReq = false
  }

  const advance = (t: number) => {
    if (!Number.isFinite(t)) return
    if (Number.isNaN(T)) {
      T = t
      return
    }
    let span = t - T
    if (!(span > 0)) return
    if (span > 60) {
      T = t - 60
      span = 60
    }
    const n = Math.ceil(span / (1 / 30))
    const h = span / n
    for (let i = 1; i <= n; i++) step(T + h * i, h)
    T = t
  }

  /** 每辆车上一场的 V1 出发时刻：跑完交还后同一班不再接（免得停好又跑一趟）。 */
  const doneDep = new Array<number>(seats).fill(NaN)
  const pose = (k: number, t: number, out: KartPose, v1u: number): boolean | null => {
    if (k < 0 || k >= seats) return null
    advance(t)
    const idle = !Number.isFinite(v1u)
    const fresh = wasIdle[k]
    wasIdle[k] = idle
    const depT = t - v1u
    let c = cars[k]
    if (c && (c.ph === 'park' || c.ph === 'grid')) {
      // 停在车位上才交接（V1 此刻也画车位 → 不瞬移）
      const same = !idle && Math.abs(c.dep - depT) < 1e-3
      if (idle || (!same && !armed) || (same && c.ph === 'park' && !armed && v1AtBay(k, v1u))) {
        if (c.ph === 'park') doneDep[k] = c.dep
        removeCar(c)
        return null
      }
      if (!same) {
        // 这辆车换了新一班：有玩家在附近就直接编进新一班
        if (c.ph === 'park') doneDep[k] = c.dep
        removeCar(c)
        c = addCar(k, heatFor(depT), depT)
      }
    }
    if (c) return carPose(c, out)
    if (idle || !armed || Math.abs(doneDep[k] - depT) < 1e-3) return null
    if (!(fresh || v1AtBay(k, v1u))) return null
    return carPose(addCar(k, heatFor(depT), depT), out)
  }

  const view = (): RaceView | null => {
    const c = playerCar()
    if (!c) return null
    const h = c.heat
    const t = T
    const go = !Number.isNaN(h.go) && t >= h.go
    const goT = Number.isNaN(h.go) ? goTarget(h) : h.go
    const lit = go ? 0 : Math.max(0, Math.min(LIGHTS, Math.floor(((t - (goT - LIGHT_S)) / LIGHT_S) * LIGHTS) + 1))
    return {
      lit, go, lap: Math.min(RACE_LAPS, Math.max(1, c.ph === 'loop' ? Math.floor((c.r - FINISH_S) / LOOP_L) + 1 : 1)), laps: RACE_LAPS,
      rank: rankOf(c), field: h.cars.length, finished: Number.isFinite(c.finT), timeUp: h.closed && c.finT === Infinity,
      drift: c.drift, charge: c.charge, boost: c.boostT > 0, flash: t - c.fullT < 0.5, driving: mode(c, t) === 'drive',
      lapT: Number.isFinite(c.finT) ? c.finT - h.go : go ? t - h.go : 0,
    }
  }

  return {
    pose,
    advance,
    setPlayer(k, s, rt, dr) {
      pk = k
      seated = s
      rideT = rt
      driving = dr
      if (k >= 0 && k < seats && s) {
        const c = cars[k]
        if (c && !c.heat.player && c.ph === 'grid') claim(c.heat, c)
      }
    },
    input(x, y) {
      inp.x = Number.isFinite(x) ? clampAbs(x, 1) : 0
      inp.y = Number.isFinite(y) ? clampAbs(y, 1) : 0
    },
    fire() {
      const c = playerCar()
      if (!c || c.charge < 1) return false
      fireReq = true
      return true
    },
    arm(on) {
      armed = on
      // 玩家走了：等着的车按自己那班的时刻发
      if (!on) for (const h of heats) h.wait = false
    },
    view,
    result() {
      // 收赛时定格；车停好交还 V1 后照样能取（落地结算可能晚于交还）。还在比 = null
      const c = playerCar()
      return c && !c.heat.closed ? null : last
    },
    busy: () => cars.some(c => !!c),
    cars,
    heats,
    clock: () => T,
    rankOf,
  }
}
