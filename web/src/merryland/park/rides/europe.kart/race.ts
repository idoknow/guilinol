/**
 * D式漂移 V2 大奖赛（纯逻辑，零 three；karts.ts 经 helm.ts 钩子来问位姿）。
 *
 * 一场 = 同一班（V1 同一出发时刻 depT）坐上的全部车：维修道车位 → 出站并线 → 跑 RACE_LAPS 圈到龙门冲线 → 收油巡航一圈 → 西端进站 → 回自己车位停稳。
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

/**
 * 圈数（12-10 自查改 2）：乘坐结束看 rideMovingHook（车回车位停稳才算完），不再受 40 s rideS 限制。
 * 2 圈（离线时间线，6 车位）：好好开 24–27 s 冲线、自己停稳 42–62 s；不踩油门 34–37 s 冲线、53–55 s 停稳；一直刹车 40 s 限时到、57–58 s 停稳。
 * 全场停稳最晚 ≈ 65 s，比玩家排队时的 60 s 发车间隔晚 ≤ 5 s：下一班过闸走到车位要 5–7 s，车没停稳框架也不让坐（见 PLAN「12-10 自查」）。
 */
export const RACE_LAPS = 2
/** 出发后限时（秒）：到点还没冲线的按里程定名次，直接回站（2 圈巡航 ≈ 35 s，留 5 s）。 */
export const CLOSE_S = 40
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

// ── 背景绕圈车（P06b：独跑陪跑 + 让道） ─────────────────────────────

/** karts.ts 最近这么多秒内问过绕圈车位姿（钩子活着）才接管；不活 = 照旧当推不动的障碍。 */
const BG_LIVE_S = 0.5
/** 追相位：误差增益、最快 / 最慢（× V1 限速剖面）；落后这么多米以内追，再远就放慢等它套一圈。 */
const BG_GAIN = 0.8
const BG_FAST = 1.2
const BG_SLOW = 0.5
const BG_CATCH_M = 15
/** 让道：同横带跟比赛车至少隔（车身长之外）多少米、往前看多远、往后看多远。 */
const BG_FOLLOW_M = 3
const BG_LOOK_M = 16
const BG_BACK_M = 12
/** V1 绕圈车车身偏航（kart.ts poseAt 同式）：曲率 × 1.6 × min(1, v / 5)，夹 ±0.5。 */
const BG_YAW_MAX = 0.5
/** 跑在相位前头超过这么多米（要减速等）就靠边慢行。 */
const BG_ASIDE_M = 2
/** 独跑对手集结位：玩家并线那一刻在并线点前后多少米、横向（避开并线车道 d = D_EDGE）。 */
const OPP_SLOTS: readonly (readonly [number, number])[] = [[3, 1.0], [-6, 0.2], [-15, -0.4]]
/** 对手配速（× V_TOP）：好好开能赢、光巡航会输。 */
const OPP_PACE = 0.84
const OPP_PACE_U = 0.08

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
/** 背景绕圈车接管后的角色：back = 让道 + 追回自己的 V1 相位（追上就交还）；form = 独跑对手在出站口集结；race = 对手参赛。 */
export type BgRole = 'back' | 'form' | 'race'

export interface Car {
  /** 乘坐车 = 车位号；绕圈车 = 100 + 序号（只用于并列时排序）。 */
  readonly k: number
  /** 绕圈车序号（−1 = 乘坐车）。 */
  readonly bg: number
  /** 绕圈车：未参赛时挂在占位场（不在 heats 里），独跑当对手时并进玩家那一场。 */
  heat: Heat
  role: BgRole | null
  /** form：集结目标（并线点前后米数 fo、横向 fd、到位时刻 ft）。 */
  fo: number
  fd: number
  ft: number
  /** back：追相位的带符号误差（米）。逐帧连续跟踪，不因被挡落后几米就从「追」翻成「等一圈」；NaN = 刚转回，重新选追 / 等。 */
  eb: number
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
  /** 绕圈车：同带前车贴着（自己也走不动），后面的比赛车不能把它往前顶，照常自己停。 */
  jam: boolean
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
  /** V3：当前漂移蓄力档位（仅 arcadeV3 开启时给出）。 */
  driftTier?: 0 | 1 | 2 | 3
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

// ── V3 极速深度玩法（setConfig({ arcadeV3: true }) 开启；不开 = 与 V2 逐帧一致） ──

export interface RacePadSpec { readonly id: number; readonly s: number; readonly d: number; readonly len: number; readonly wid: number }
export interface RaceApexSpec { readonly id: number; readonly s0: number; readonly s1: number; readonly inside: 1 | -1 }
export interface RaceV3Config {
  readonly arcadeV3?: boolean
  readonly speedMul?: number
  readonly chargeMul?: number
  readonly boostAddS?: number
  readonly gripMul?: number
  readonly draftMul?: number
  readonly launchMul?: number
  readonly driftMult?: number
  readonly eliteAi?: boolean
  readonly boostPads?: readonly RacePadSpec[]
  readonly apexZones?: readonly RaceApexSpec[]
}
export type RaceEvent =
  | { readonly kind: 'count_beep'; readonly step: number }
  | { readonly kind: 'go' }
  | { readonly kind: 'rocket' }
  | { readonly kind: 'drift_tier'; readonly tier: 1 | 2 | 3 }
  | { readonly kind: 'apex'; readonly combo: number; readonly bonus: number }
  | { readonly kind: 'boost_pad'; readonly padId: number }
  | { readonly kind: 'overtake'; readonly newRank: number; readonly bonus: number }
  | { readonly kind: 'finish'; readonly rank: number; readonly win: boolean }

export interface RaceTelemetry {
  readonly speedMps: number
  /** 赛道速度映射为卡丁赛感时速：v × 8.2。 */
  readonly speedKmh: number
  readonly driftTier: 0 | 1 | 2 | 3
  readonly charge: number
  readonly boosting: boolean
  readonly drafting: boolean
  readonly inApex: boolean
  readonly combo: number
  readonly maxCombo: number
  readonly driftScore: number
  readonly apexHits: number
  readonly rocketLaunch: boolean
  readonly topSpeedKmh: number
  readonly steer: number
  readonly ghostLog: readonly { readonly t: number; readonly x: number; readonly z: number; readonly yaw: number; readonly roll: number }[]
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
/** V1 限速剖面（kart.ts poseAt 同一插值）。 */
const profV = (s: number) => {
  const L = LOOP.length
  const f = (((s % L) + L) % L) / LOOP.step
  const a = Math.floor(f) % LOOP.n
  const b = (a + 1) % LOOP.n
  return LOOP.speed[a] + (LOOP.speed[b] - LOOP.speed[a]) * (f - Math.floor(f))
}
/** V1 绕圈车在弧长 s、车速 v 时的甩尾偏航。 */
const bgYaw = (s: number, d: number, v: number) => clampAbs(YAW_GAIN * kEff(loopK(s), d) * Math.min(1, v / 5), BG_YAW_MAX)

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
  /** 钩子：第 i 辆背景绕圈车位姿；null = 不归大奖赛管（照 V1 kartPose）。 */
  racer(i: number, t: number, out: KartPose): boolean | null
  /** 还有车归大奖赛管（含接管中的绕圈车）。 */
  busy(): boolean
  readonly cars: (Car | null)[]
  /** 接管中的绕圈车（null = 照 V1）。 */
  readonly bgs: (Car | null)[]
  readonly heats: Heat[]
  clock(): number
  rankOf(c: Car): number
  /** V3：随时安全更新配置；不调用或 arcadeV3 不为 true 时行为与 V2 完全一致。 */
  setConfig(cfg: RaceV3Config): void
  /** V3：玩家车当前局实时遥测；不在玩家场时返回全 0 静态快照。 */
  telemetry(): RaceTelemetry
  /** V3：取出并清空自上次调用以来产生的高光事件。 */
  consumeEvents(): RaceEvent[]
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
  /** 背景绕圈车：接管中的车、karts.ts 最后一次问位姿的时刻、未参赛时挂的占位场（不进 heats）。 */
  const bgs: (Car | null)[] = new Array(KART_RACERS).fill(null)
  let bgCallT = -Infinity
  const BG_HEAT: Heat = { id: 0, depT: NaN, go: NaN, closed: false, player: false, wait: false, cars: [] }
  const isBg = (c: Car | null | undefined): boolean => !!c && c.bg >= 0 && c.role !== 'race'

  // ── V3 状态（arcadeV3 不开时下面这些全部不参与物理） ──
  const v3 = {
    on: false, speedMul: 1, chargeMul: 1, boostAddS: 0, gripMul: 1, draftMul: 1, launchMul: 1, driftMult: 1, eliteAi: false,
    pads: [] as readonly RacePadSpec[], zones: [] as readonly RaceApexSpec[],
  }
  const events: RaceEvent[] = []
  const tierOf = (charge: number): 0 | 1 | 2 | 3 => (charge >= 1 ? 3 : charge >= 0.7 ? 2 : charge >= 0.38 ? 1 : 0)
  let scoreAcc = 0
  let apexHits = 0
  let combo = 0
  let maxCombo = 0
  let rocketLaunch = false
  let rocketPending = false
  let topV = 0
  let drafting = false
  let draftAccum = 0
  let lastTier: 0 | 1 | 2 | 3 = 0
  let lastLit = 0
  let lastGo = false
  let prevRank = 0
  let throttleT = -Infinity
  let ghostAcc = 0
  const ghost: { t: number; x: number; z: number; yaw: number; roll: number }[] = []
  const padCool = new Map<number, number>()
  const apexDone = new Set<string>()
  const v3Reset = () => {
    scoreAcc = 0; apexHits = 0; combo = 0; maxCombo = 0
    rocketLaunch = false; rocketPending = false; topV = 0
    drafting = false; draftAccum = 0; lastTier = 0; lastLit = 0; lastGo = false; prevRank = 0
    ghostAcc = 0; ghost.length = 0; padCool.clear(); apexDone.clear()
  }
  /** 玩家车当前压着的弯心区（弧段按圈取模）。 */
  const zoneAt = (c: Car): RaceApexSpec | null => {
    const w = ((c.r % LOOP_L) + LOOP_L) % LOOP_L
    for (const z of v3.zones) {
      const span = (((z.s1 - z.s0) % LOOP_L) + LOOP_L) % LOOP_L
      const off = (((w - z.s0) % LOOP_L) + LOOP_L) % LOOP_L
      if (off <= span) return z
    }
    return null
  }
  const ZERO_TELEMETRY: RaceTelemetry = {
    speedMps: 0, speedKmh: 0, driftTier: 0, charge: 0, boosting: false, drafting: false, inApex: false,
    combo: 0, maxCombo: 0, driftScore: 0, apexHits: 0, rocketLaunch: false, topSpeedKmh: 0, steer: 0, ghostLog: [],
  }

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
    v3Reset()
  }
  const addCar = (k: number, h: Heat, dep: number): Car => {
    const r = rng((o.seed ^ (h.id * 0x9e37)) + k * 7919)
    const c: Car = {
      k, bg: -1, heat: h, role: null, fo: 0, fd: 0, ft: NaN, eb: NaN, dep, ph: 'grid', q: bayQOut(k), r: 0, d: 0, dl: 0, sy: 0, v: 0,
      react: 0.1 + 0.3 * r(), u: r(), pace: 0.9, line: 0.5 + 0.5 * r(), bias: (r() - 0.5) * 1.2, drifter: false,
      drift: false, charge: 0, boostT: 0, fullT: -Infinity, yawD: 0,
      finT: NaN, place: NaN, dnf: 0, pitR: NaN, dEntry: D_EDGE, side: 0, sideT: -Infinity, pushed: false, jam: false,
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
    if (v3.on && v3.eliteAi) c.pace = Math.min(0.96, c.pace + 0.05)
    c.drifter = c.pace > 0.9
  }
  const removeCar = (c: Car) => {
    cars[c.k] = null
    const h = c.heat
    const i = h.cars.indexOf(c)
    if (i >= 0) h.cars.splice(i, 1)
    if (h.cars.some(j => j.bg < 0)) return
    // 乘坐车都交还了：陪跑的绕圈车退场，回去追自己的 V1 相位
    for (const j of h.cars) toBack(j)
    h.cars.length = 0
    heats.splice(heats.indexOf(h), 1)
  }
  const toBack = (c: Car) => {
    c.heat = BG_HEAT
    c.role = 'back'
    c.eb = NaN
    c.drift = false
    c.charge = 0
    c.boostT = 0
  }

  // ── 背景绕圈车 ──
  /** 有比赛在跑（或玩家已坐上、要发灯）：绕圈车全部接管，让道 / 陪跑。 */
  const raceOn = (): boolean => {
    for (const c of cars) if (c && (c.ph === 'out' || c.ph === 'loop' || c.ph === 'in' || (c.ph === 'grid' && !Number.isNaN(c.heat.go)))) return true
    for (const h of heats) if (h.player && !h.closed) return true
    return false
  }
  /** 在 t0 时刻按 V1 位姿接过第 i 辆绕圈车（弧长、车速、偏航都与 kartPose 同式 → 不瞬移）。 */
  const takeBg = (i: number, t0: number) => {
    const s = kartRacerS(i, t0)
    const v = profV(s)
    const r = rng((o.seed ^ 0x6267) + i * 7919)
    const c: Car = {
      k: 100 + i, bg: i, heat: BG_HEAT, role: 'back', fo: 0, fd: 0, ft: NaN, eb: NaN, dep: NaN, ph: 'loop', q: 0, r: s, d: 0, dl: 0, sy: 0, v,
      react: 0, u: r(), pace: 1, line: 0.5 + 0.5 * r(), bias: (r() - 0.5) * 1.2, drifter: false,
      drift: false, charge: 0, boostT: 0, fullT: -Infinity, yawD: bgYaw(s, 0, v),
      finT: NaN, place: NaN, dnf: 0, pitR: NaN, dEntry: D_EDGE, side: 0, sideT: -Infinity, pushed: false, jam: false,
    }
    bgs[i] = c
  }
  /** 独跑（玩家这场灯灭时只有自己）：挑能在玩家并线时赶到并线点前后的绕圈车当对手。 */
  const recruit = (h: Heat, t: number) => {
    const me = h.cars.find(isPlayer)
    if (!me) return
    const rem = Math.max(0, OUT_LEN - bayQOut(me.k))
    // 玩家车出站到并线（起步 A_THR 加到巡航，估算）
    const tA = V_CRUISE / A_THR
    const dA = (V_CRUISE * tA) / 2
    const tm = h.go + (rem <= dA ? Math.sqrt((2 * rem) / A_THR) : tA + (rem - dA) / V_CRUISE)
    const span = Math.max(0, tm - t)
    const free = bgs.filter((b): b is Car => !!b && b.role === 'back')
    const used: Car[] = []
    const predOf = (b: Car) => wrapL(b.r + b.v * span - MERGE_S)
    for (const [fo, fd] of OPP_SLOTS) {
      let best: Car | null = null
      let bestE = Infinity
      for (const b of free) {
        if (used.includes(b)) continue
        // 要少跑 lose 米：最多慢到 2 m/s 等；要多跑只能靠 BG_FAST 追一点
        const lose = predOf(b) - fo
        if (lose < -(BG_FAST - 1) * b.v * span - 0.5 || lose > Math.max(0, b.v - 2) * span * 0.85) continue
        if (Math.abs(lose) < bestE) {
          bestE = Math.abs(lose)
          best = b
        }
      }
      if (best) {
        used.push(best)
        join(best, h, fo, fd, tm)
      }
    }
    if (used.length > 0 || free.length === 0) return
    // 兜底（几何上不该发生）：离并线点最近的一辆
    const b = free.reduce((a, x) => (Math.abs(predOf(x)) < Math.abs(predOf(a)) ? x : a))
    join(b, h, OPP_SLOTS[0][0], OPP_SLOTS[0][1], tm)
  }
  const join = (b: Car, h: Heat, fo: number, fd: number, tm: number) => {
    b.role = 'form'
    b.heat = h
    b.fo = fo
    b.fd = fd
    b.ft = tm
    // 展开弧长挪到并线点同一圈（冲线 / 名次与乘坐车同一把尺）
    b.r = MERGE_S + wrapL(b.r - MERGE_S)
    b.finT = NaN
    b.place = NaN
    b.dnf = 0
    b.pace = OPP_PACE + OPP_PACE_U * b.u
    if (v3.on && v3.eliteAi) b.pace = Math.min(0.96, b.pace + 0.05)
    b.drifter = b.pace > 0.88
    b.sideT = -Infinity
    h.cars.push(b)
  }
  /**
   * 没比赛了：接管中的绕圈车全部追上各自 V1 相位（位置、横向、偏航都对上）后一齐交还 V1。
   * 必须一齐交：交还的车按 V1 走、推不动，接管中的车还在它前面减速追相位时会被 resolve 顶着同速跑，永远收不回来。
   */
  const releaseBg = () => {
    if (raceOn()) return
    let any = false
    for (let i = 0; i < KART_RACERS; i++) {
      const c = bgs[i]
      if (!c) continue
      if (c.role !== 'back') return
      const s = racerS[i]
      if (Math.abs(wrapL(s - c.r)) >= 0.06 || Math.abs(c.d) >= 0.03 || Math.abs(c.dl) >= 0.05 || Math.abs(c.sy) >= 0.01 || Math.abs(c.yawD - bgYaw(s, 0, profV(s))) >= 0.03) return
      any = true
    }
    if (any) bgs.fill(null)
  }

  // ── 一步 ──
  const closeHeat = (h: Heat) => {
    h.closed = true
    for (const c of h.cars) {
      c.dnf = progress(c)
      if (Number.isNaN(c.finT)) {
        c.finT = Infinity
        // 陪跑的绕圈车不进站（下一步转回追相位）
        if (c.bg < 0) c.pitR = c.ph === 'loop' && c.r >= PIT_R1 - HOLD_BACK - 2 ? PIT_R2 : PIT_R1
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
    let wall = c.pitR - HOLD_BACK
    for (const j of c.heat.cars) {
      if (j === c || j.ph !== 'loop' || Number.isNaN(j.pitR)) continue
      const inBand = j.d > 0 && j.r > j.pitR - COOL_EDGE
      if (cleared(j) && !inBand) continue
      // 已轮到进站却还压在弯心带里、且跑在我后面的车——停到它身后，让它先横穿出去，别并排卡死
      // （12-10 自查：原先只在 V3 开；关 V3 后 2 圈冲线顺序一变就互锁，改常开；停等线不压到自己身后＝原地停，不往回拽）
      if (cleared(j) && inBand && j.r < c.r) {
        wall = Math.min(wall, Math.max(c.r, j.r - HOLD_GAP))
        continue
      }
      if (j.pitR - j.r < c.pitR - c.r || (j.pitR - j.r === c.pitR - c.r && j.k < c.k)) n++
    }
    return Math.min(wall, c.pitR - HOLD_BACK - n * HOLD_GAP)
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
    if (c.bg >= 0) {
      // 陪跑对手冲线 / 收赛：不进站，转回追相位
      if (c.role === 'race' && mode(c, t) === 'cool') {
        c.role = 'back'
        c.eb = NaN
      }
      if (c.role !== 'race') return stepBg(c, t, dt)
    }
    if (c.ph === 'park') return
    if (c.ph === 'grid') {
      if (!Number.isNaN(h.go) && t >= h.go + (isPlayer(c) ? 0 : c.react)) {
        c.ph = 'out'
        if (v3.on && rocketPending && isPlayer(c)) {
          rocketPending = false
          c.boostT = 0.95
          scoreAcc += 150 * v3.driftMult
          events.push({ kind: 'rocket' })
        }
      } else return
    }
    const m = mode(c, t)
    const v3p = v3.on && isPlayer(c)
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
      // V3 火箭起步：出站段也吃冲刺推力（沿路线走，不会出路）
      let boostOut = false
      if (v3p && c.ph === 'out' && c.boostT > 0) {
        c.boostT = Math.max(0, c.boostT - dt)
        vt = Math.max(vt, c.v) + BOOST_DV
        boostOut = true
      }
      const a = vt > c.v ? (boostOut ? BOOST_A : m === 'drive' && inp.y > 0.05 ? A_THR * inp.y * (v3p ? v3.launchMul : 1) : A_THR) : m === 'drive' && inp.y < -0.05 ? A_BRAKE * -inp.y : 4
      c.v = vt > c.v ? Math.min(vt, c.v + a * dt) : Math.max(vt, c.v - a * dt)
      if (v3p) c.v = Math.min(c.v, 15.5)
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
      vt = inp.y > 0.05 ? (v3p ? V_TOP * v3.speedMul : V_TOP) : inp.y < -0.05 ? 0 : V_CRUISE
      if (v3p) {
        // 尾流吸气：前方 2..8 m 同横带有车且自己够快，攒满 0.45 s 进入 drafting
        let near = false
        for (const e of obs) {
          if (e.lane !== 0 || e.c === c) continue
          const ds = wrapL(e.s - c.r)
          if (ds >= 2 && ds <= 8 && Math.abs(e.d - c.d) < 1.35) { near = true; break }
        }
        draftAccum = near && c.v > 4.5 ? draftAccum + dt : 0
        drafting = draftAccum >= 0.45
        if (drafting) vt += 1.35 * v3.draftMul
      }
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
      // 背景绕圈车从后面追上来：让到一边（接管后的绕圈车自己会让，这里只是兜底）
      for (const e of obs) {
        if (e.lane !== 0 || !(e.c === null || isBg(e.c))) continue
        const back = wrapL(c.r - e.s)
        if (back > 0 && back < CAR_LEN + 6 && e.v > c.v - 0.5 && Math.abs(c.d - e.d) < CAR_WID + 0.05) dt0 = clampAbs(e.d + (c.d - e.d >= 0 ? 1 : -1) * (CAR_WID + 0.1), D_MAX)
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
    const apexZone = v3p ? zoneAt(c) : null
    const apexNow = !!apexZone && c.d * apexZone.inside > 0.55
    if (wantDrift) {
      c.drift = true
      const was = c.charge
      if (v3p) {
        c.charge = Math.min(1, c.charge + (dt / (CHARGE_S / v3.chargeMul)) * (apexNow ? 1.45 : 1))
        scoreAcc += dt * c.v * 18 * Math.max(1, combo) * v3.driftMult
        const tier = tierOf(c.charge)
        for (let tt = lastTier + 1; tt <= tier; tt++) events.push({ kind: 'drift_tier', tier: tt as 1 | 2 | 3 })
        lastTier = tier
      } else {
        c.charge = Math.min(1, c.charge + dt / CHARGE_S)
      }
      if (was < 1 && c.charge >= 1) c.fullT = t
    } else if (c.drift) {
      c.drift = false
      if (v3p) {
        const tier = tierOf(c.charge)
        c.boostT = tier >= 3 ? BOOST_S + v3.boostAddS : tier === 2 ? 0.9 : tier === 1 ? 0.55 : 0
      } else if (c.charge >= 1) c.boostT = BOOST_S
      c.charge = 0
      lastTier = 0
    }
    if (fireReq && isPlayer(c) && (v3p ? c.charge >= 0.7 : c.charge >= 1)) {
      c.drift = false
      if (v3p) {
        const tier = tierOf(c.charge)
        c.boostT = tier >= 3 ? BOOST_S + v3.boostAddS : 0.9
      } else c.boostT = BOOST_S
      c.charge = 0
      lastTier = 0
    }
    const boosting = c.boostT > 0
    if (boosting) {
      c.boostT = Math.max(0, c.boostT - dt)
      vt = Math.max(vt, c.v) + BOOST_DV
    }
    // 纵向
    let a: number
    if (vt > c.v) a = boosting ? BOOST_A : m === 'drive' ? (inp.y > 0.05 ? A_THR * inp.y * (v3p ? v3.launchMul : 1) : A_CRUISE) : A_THR * (0.8 + 0.2 * c.pace)
    else a = m === 'drive' ? (inp.y < -0.05 ? A_BRAKE * -inp.y : A_COAST) : 6
    c.v = vt > c.v ? Math.min(vt, c.v + a * dt) : Math.max(vt, c.v - a * dt)
    c.v = Math.min(c.v, v3p ? 15.5 : V_TOP + BOOST_DV)
    const d0 = c.d
    // 超速：掉速并甩向弯外
    const cap = capOf(kE, (c.drift ? DRIFT_GRIP : 1) * (v3p ? v3.gripMul : 1))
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
    for (const e of obs) {
      if (e.lane !== 0 || !(e.c === null || isBg(e.c))) continue
      const back = wrapL(c.r - e.s)
      if (back > 0 && back < CAR_LEN + 1 && Math.abs(dn - e.d) < CAR_WID) dn += clampAbs(e.d + (dn - e.d >= 0 ? 1 : -1) * CAR_WID - dn, 4 * dt)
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

  /**
   * 接管中的绕圈车（不参赛 / 集结中）：
   * - 让道：同横带不贴近比赛车（隔车身 + BG_FOLLOW_M）；后面有比赛车追上来，先横移到它的另一侧、让开了再松油放它过；
   *   前面慢车（停等进站的、刹车的）从另一侧绕；
   * - 追相位：其余时候按「自己 V1 相位 − 当前位置」调车速（快不过限速剖面 ×1.12，慢不过 ×0.5），追上且横向回中就交还 V1；
   * - 集结（独跑对手）：按玩家并线时刻赶到并线点前后 fo 米、横向 fd，玩家上了主赛道就转成参赛（race）。
   */
  const stepBg = (c: Car, t: number, dt: number) => {
    const k = loopK(c.r)
    const prof = profV(c.r)
    let vt: number
    let dT = 0
    if (c.role === 'form') {
      const p = c.heat.cars.find(isPlayer)
      if (t >= c.ft || !p || p.ph === 'loop' || p.ph === 'in' || p.ph === 'park') {
        c.role = 'race'
        stepCar(c, t, dt)
        return
      }
      vt = Math.max(1.5, Math.min(BG_FAST * prof, (MERGE_S + c.fo - c.r) / Math.max(0.3, c.ft - t)))
      dT = c.fd
    } else {
      // c.r 是上一帧（t − dt）的位置：和 V1 同一时刻比误差，前馈用 V1 这一帧实走的速度 → 追上后逐帧重合，交还零跳变
      const s0 = kartRacerS(c.bg, t - dt)
      const raw = wrapL(s0 - c.r)
      let e = raw > BG_CATCH_M ? raw - LOOP_L : raw
      if (!Number.isNaN(c.eb)) e = c.eb + wrapL(raw - c.eb)
      c.eb = e
      vt = Math.max(BG_SLOW * prof, Math.min(BG_FAST * prof, wrapL(racerS[c.bg] - s0) / dt + BG_GAIN * e))
    }
    // 想跑的速度（被前车挡之前）：比同带前车快得多就从另一侧超（追相位 / 去集结点）
    const want = vt
    // 让谁：比赛车（前 9 m / 后 BG_BACK_M）优先，其次同带要超的慢车；挑最近的一辆，往它的另一侧让
    let nearDs = Infinity
    let nearD = 0
    let nearR = false
    let keep = 0
    let blocked = false
    c.jam = false
    for (const e of obs) {
      if (e.lane !== 0 || e.c === c) continue
      const ds = wrapL(e.s - c.r)
      const racing = !!e.c && !isBg(e.c)
      // 同带 = 横距不到一个车宽（与 resolve 同一把尺）：并排贴着（横距 = CAR_WID）不算挡，否则会和要靠边进站的比赛车互相等死
      const same = Math.abs(e.d - c.d) < CAR_WID - 0.01
      let near = false
      if (ds >= 0 && ds < BG_LOOK_M) {
        if (same) {
          const gap = ds - gapNeed(c.r + ds / 2, (c.d + e.d) / 2)
          const room = gap - (racing ? BG_FOLLOW_M : 0.6)
          vt = Math.min(vt, Math.sqrt(Math.max(0, e.v * e.v + 2 * 4 * room)))
          blocked = true
          if (gap < 1 && e.v < c.v + 1) c.jam = true
        }
        near = ds < 9 && (racing || e.v < c.v - 0.5 || want > e.v + (same ? 0.5 : 0))
      } else if (racing && ds < 0 && ds > -BG_BACK_M && e.v > c.v - 0.5) {
        near = true
        // 还在同一横带：先别减速（别在它车头前刹车）；让开了再松油
        if (same) keep = Math.max(keep, Math.min(e.v, BG_FAST * prof))
        else vt = Math.min(vt, Math.max(BG_SLOW * prof, e.v - 1.2))
      }
      if (near && (racing && !nearR ? true : racing === nearR && Math.abs(ds) < Math.abs(nearDs))) {
        nearDs = ds
        // 出站并线 / 已轮到进站的比赛车要贴左边线（D_EDGE）：往右让；还没轮到进站、正靠右 HOLD_D 停等的车按真实位置让（免得背景车也挤到右侧把停等带锁死）
        // （12-10 自查：原先只在 V3 开；关 V3 时背景车全挤到右侧停等带，和停等车互锁，改常开）
        nearD = racing && (e.c!.ph !== 'loop' || (Number.isFinite(e.c!.finT) && cleared(e.c!))) ? -D_MAX : e.d
        nearR = racing
      }
    }
    if (Number.isFinite(nearDs)) dT = nearD >= 0 ? -(D_MAX - 0.05) : D_MAX - 0.05
    // 跑到自己相位前头、正减速等相位：靠边（+ 侧）慢行，让后面的车从另一侧过
    else if (c.role === 'back' && c.eb < -BG_ASIDE_M) dT = D_MAX - 0.05
    if (!blocked) vt = Math.max(vt, keep)
    // 横向（同比赛车：响应平滑、并排不许横移进别人的车道、夹在路内）
    const latT = clampAbs((dT - c.d) * 2.5, LAT_V)
    c.dl += (latT - c.dl) * (1 - Math.exp(-dt / LAT_TAU))
    const d0 = c.d
    let dn = c.d + c.dl * dt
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
    // 纵向（加速 4、减速 6 m/s²；V1 绕圈车剖面本身 ≤ 3 / 5）
    c.v = vt > c.v ? Math.min(vt, c.v + 4 * dt) : Math.max(vt, c.v - 6 * dt)
    c.drift = false
    c.charge = 0
    c.yawD += (bgYaw(c.r, c.d, c.v) - c.yawD) * (1 - Math.exp(-dt / YAW_TAU))
    c.r += (c.v * dt) / Math.max(0.3, 1 + k * c.d)
  }

  /** 主赛道 / 维修道障碍表（含背景绕圈车：接管中的用实际状态，否则按 V1 相位）。 */
  const collect = (t: number) => {
    obs.length = 0
    for (let i = 0; i < KART_RACERS; i++) {
      racerS[i] = kartRacerS(i, t)
      racerV[i] = wrapL(kartRacerS(i, t + 0.05) - racerS[i]) / 0.05
      const b = bgs[i]
      obs.push(b ? { c: b, lane: 0, s: b.r, d: b.d, v: b.v } : { c: null, lane: 0, s: racerS[i], d: 0, v: racerV[i] })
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
    for (const c of bgs) if (c) c.pushed = false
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
          // 接管中的绕圈车让比赛车：它在前面被追尾时让它往前让，不把比赛车顶回去
          if (a.c && !a.c.pushed && !(isBg(b.c) && !isBg(a.c) && !b.c!.jam)) {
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
    // 陪跑对手：只认冲线（不进站）
    for (const c of bgs) {
      if (c && c.role === 'race' && Number.isNaN(c.finT) && !c.heat.closed && c.r >= FINISH_R) c.finT = t - (c.r - FINISH_R) / Math.max(0.5, c.v)
    }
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
          if (v3.on && isPlayer(c)) {
            const rank = rankOf(c)
            events.push({ kind: 'finish', rank, win: rank === 1 })
          }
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

  /** V3 每步高光结算（只在 arcadeV3 开启时跑；只读物理结果 + 记事件，不改车辆运动）。 */
  const v3Tick = (t: number, dt: number) => {
    const c = playerCar()
    if (!c) return
    const h = c.heat
    const goNow = !Number.isNaN(h.go) && t >= h.go
    const goT = Number.isNaN(h.go) ? goTarget(h) : h.go
    const lit = goNow ? 0 : Math.max(0, Math.min(LIGHTS, Math.floor(((t - (goT - LIGHT_S)) / LIGHT_S) * LIGHTS) + 1))
    if (!goNow) {
      for (let s = lastLit + 1; s <= lit; s++) events.push({ kind: 'count_beep', step: s })
    } else if (!lastGo) {
      events.push({ kind: 'go' })
    }
    lastLit = lit
    lastGo = goNow
    topV = Math.max(topV, c.v)
    if (mode(c, t) !== 'drive') { drafting = false; draftAccum = 0 }
    // 弯心切线：每弯每圈一次
    if (c.ph === 'loop' && c.drift) {
      const z = zoneAt(c)
      if (z && c.d * z.inside > 0.55) {
        const key = `${z.id}:${Math.floor(c.r / LOOP_L)}`
        if (!apexDone.has(key)) {
          apexDone.add(key)
          apexHits++
          combo = Math.min(6, combo + 1)
          maxCombo = Math.max(maxCombo, combo)
          const bonus = Math.round(120 * combo * v3.driftMult)
          scoreAcc += bonus
          events.push({ kind: 'apex', combo, bonus })
        }
      }
    }
    // 加速箭带（单带 2.5 s 冷却）
    if (c.ph === 'loop') {
      for (const pad of v3.pads) {
        if (Math.abs(wrapL(c.r - pad.s)) > pad.len * 0.55 || Math.abs(c.d - pad.d) > pad.wid * 0.75) continue
        const lastT = padCool.get(pad.id) ?? -Infinity
        if (t - lastT < 2.5) continue
        padCool.set(pad.id, t)
        c.boostT = Math.max(c.boostT, 0.85 + v3.boostAddS * 0.4)
        scoreAcc += Math.round(80 * v3.driftMult)
        events.push({ kind: 'boost_pad', padId: pad.id })
      }
    }
    // 实打实超车：主赛道阶段名次比上一帧变小
    if (c.ph === 'loop' && goNow && Number.isNaN(c.finT) && !h.closed) {
      const rank = rankOf(c)
      if (prevRank > 0 && rank < prevRank) {
        const bonus = Math.round(100 * v3.driftMult)
        combo = Math.min(6, combo + 1)
        maxCombo = Math.max(maxCombo, combo)
        scoreAcc += bonus
        events.push({ kind: 'overtake', newRank: rank, bonus })
      }
      prevRank = rank
    } else prevRank = 0
    // 幽灵车采样：灯灭到冲线，每 0.10 s 一帧
    if (goNow && Number.isNaN(c.finT) && c.ph !== 'grid') {
      ghostAcc += dt
      while (ghostAcc >= 0.1 && ghost.length < 300) {
        ghostAcc -= 0.1
        carPose(c, tmpPose)
        ghost.push({ t, x: tmpPose.x, z: tmpPose.z, yaw: tmpPose.yaw, roll: tmpPose.roll })
      }
      if (ghost.length >= 300) ghostAcc = 0
    }
  }

  const step = (t: number, dt: number) => {
    // 有比赛就接管全部绕圈车（钩子活着才接：没接 karts.ts 钩子时照旧当推不动的障碍）
    if (t - bgCallT < BG_LIVE_S && raceOn()) for (let i = 0; i < KART_RACERS; i++) if (!bgs[i]) takeBg(i, t - dt)
    for (const h of heats) {
      if (Number.isNaN(h.go) && t >= goTarget(h)) {
        h.go = goTarget(h)
        for (const c of h.cars) setPace(c)
        // 独跑：绕圈车下场陪跑
        if (h.player && h.cars.length === 1) recruit(h, t)
        // V3 火箭弹射：灯灭前 0.7 s 内或灯灭瞬间踩着油门
        if (v3.on && h.player && driving && (inp.y > 0.35 || (Number.isFinite(throttleT) && h.go - throttleT <= 0.7))) {
          rocketPending = true
          rocketLaunch = true
        }
      }
      if (!h.closed && !Number.isNaN(h.go) && t >= h.go + CLOSE_S) closeHeat(h)
    }
    collect(t)
    // 前车先算（横移约束读到的是前车新位置）
    const order = [...cars, ...bgs].filter((c): c is Car => !!c).sort((a, b) => progress(b) - progress(a))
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
    if (v3.on) v3Tick(t, dt)
    releaseBg()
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

  const racer = (i: number, t: number, out: KartPose): boolean | null => {
    if (!(i >= 0 && i < KART_RACERS)) return null
    if (Number.isFinite(t)) bgCallT = Math.max(bgCallT, t)
    advance(t)
    const c = bgs[i]
    if (!c) return null
    loopPose(c, out)
    return true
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
      ...(v3.on ? { driftTier: (c.drift ? tierOf(c.charge) : 0) as 0 | 1 | 2 | 3 } : {}),
    }
  }

  return {
    pose,
    racer,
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
      if (inp.y > 0.35) throttleT = T
    },
    fire() {
      const c = playerCar()
      if (!c || c.charge < (v3.on ? 0.7 : 1)) return false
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
    busy: () => cars.some(c => !!c) || bgs.some(c => !!c),
    cars,
    bgs,
    heats,
    clock: () => T,
    rankOf,
    setConfig(cfg) {
      const num = (v: number | undefined, lo: number, hi: number, cur: number) =>
        typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : cur
      if (typeof cfg.arcadeV3 === 'boolean') v3.on = cfg.arcadeV3
      v3.speedMul = num(cfg.speedMul, 0.5, 1.55, v3.speedMul)
      v3.chargeMul = num(cfg.chargeMul, 0.25, 4, v3.chargeMul)
      v3.boostAddS = num(cfg.boostAddS, 0, 2, v3.boostAddS)
      v3.gripMul = num(cfg.gripMul, 0.5, 2, v3.gripMul)
      v3.draftMul = num(cfg.draftMul, 0, 3, v3.draftMul)
      v3.launchMul = num(cfg.launchMul, 0.5, 2, v3.launchMul)
      v3.driftMult = num(cfg.driftMult, 0, 5, v3.driftMult)
      if (typeof cfg.eliteAi === 'boolean') v3.eliteAi = cfg.eliteAi
      if (Array.isArray(cfg.boostPads)) v3.pads = cfg.boostPads
      if (Array.isArray(cfg.apexZones)) v3.zones = cfg.apexZones
    },
    telemetry() {
      const c = playerCar()
      if (!c) return ZERO_TELEMETRY
      const z = c.ph === 'loop' ? zoneAt(c) : null
      return {
        speedMps: c.v,
        speedKmh: c.v * 8.2,
        driftTier: c.drift ? tierOf(c.charge) : 0,
        charge: c.charge,
        boosting: c.boostT > 0,
        drafting,
        inApex: !!z && c.drift && c.d * z.inside > 0.55,
        combo,
        maxCombo,
        driftScore: Math.round(scoreAcc),
        apexHits,
        rocketLaunch,
        topSpeedKmh: topV * 8.2,
        steer: c.sy,
        ghostLog: ghost,
      }
    },
    consumeEvents() {
      return events.splice(0, events.length)
    },
  }
}
