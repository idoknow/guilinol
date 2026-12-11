/**
 * 卡丁车生涯（L0 · 纯逻辑 · 零 THREE / DOM，Node 单测）。
 * 涂装 / 漂移特效 / 性能改装 / 赛事模式目录 + 驾照段位 + 每日任务 + 全园百分比 + 幽灵车轨迹 + 持久化生涯管理器。
 * 钱只经 GlolPlayLink（奖券钱包）记账，本模块不存余额；生涯进度存 'mld.kart.career.v3'，坏数据安全兜底。
 */
import type { GlolPlayLink, LinkStorage } from '../../play/glol-link.ts'
import { kartFrame, kartTrack } from '../../lands/europe/kart.ts'

// ── 涂装目录（笑满天欧洲区 × 复古摩纳哥大奖赛） ─────────────────────────────────

export type LiveryId = 'monza_red' | 'lijiang_celadon' | 'riviera_ivory' | 'obsidian_gt' | 'sovereign_gold'

export interface LiverySpec {
  readonly id: LiveryId
  readonly name: string
  readonly seal: string
  readonly rarity: 'classic' | 'rare' | 'epic' | 'legend'
  readonly cost: number
  readonly primary: number
  readonly stripe: number
  readonly accent: number
  readonly rim: number
  readonly caliper: number
  readonly flame: number
  readonly hasGtWing: boolean
  readonly hasCrown: boolean
}

export const LIVERIES: readonly LiverySpec[] = [
  {
    id: 'monza_red', name: '兴安绯红', seal: '红', rarity: 'classic', cost: 0,
    primary: 0xc82829, stripe: 0xf7edd5, accent: 0x1c2b55, rim: 0xd9dfe6, caliper: 0xe8aa36, flame: 0xff7a22,
    hasGtWing: false, hasCrown: false,
  },
  {
    id: 'lijiang_celadon', name: '漓江青釉', seal: '釉', rarity: 'rare', cost: 30,
    primary: 0x1e7a72, stripe: 0xe8cfa0, accent: 0x10282a, rim: 0xd8c28a, caliper: 0xcf3a2b, flame: 0x38e0c4,
    hasGtWing: false, hasCrown: false,
  },
  {
    id: 'riviera_ivory', name: '摩纳哥象牙金', seal: '雅', rarity: 'rare', cost: 60,
    primary: 0xede5d2, stripe: 0x1c2b55, accent: 0xcfa14a, rim: 0xcfa14a, caliper: 0xcf3a2b, flame: 0xffd25a,
    hasGtWing: true, hasCrown: false,
  },
  {
    id: 'obsidian_gt', name: '黑曜碳纤GT', seal: '曜', rarity: 'epic', cost: 120,
    primary: 0x1e222a, stripe: 0xd83028, accent: 0xc89d42, rim: 0xc89d42, caliper: 0xff3a28, flame: 0xff4824,
    hasGtWing: true, hasCrown: false,
  },
  {
    id: 'sovereign_gold', name: '鎏金冠军版', seal: '冠', rarity: 'legend', cost: 280,
    primary: 0xc99838, stripe: 0x182444, accent: 0xf4e3b2, rim: 0xf4e3b2, caliper: 0xd8262a, flame: 0x58d8ff,
    hasGtWing: true, hasCrown: true,
  },
]

export const liverySpec = (id: LiveryId): LiverySpec => LIVERIES.find(l => l.id === id) ?? LIVERIES[0]

// ── 漂移特效目录 ─────────────────────────────────────────────────────────────

export type TrailFxId = 'classic_spark' | 'azure_arc' | 'sakura_drift' | 'sovereign_rain'

export interface TrailFxSpec {
  readonly id: TrailFxId
  readonly name: string
  readonly cost: number
  readonly sparkA: number
  readonly sparkB: number
  readonly smoke: number
  readonly flameCore: number
  readonly flameOuter: number
}

export const TRAIL_FX: readonly TrailFxSpec[] = [
  {
    id: 'classic_spark', name: '经典星火', cost: 0,
    sparkA: 0xffc860, sparkB: 0xff8030, smoke: 0xb8b0a4, flameCore: 0xffe8a0, flameOuter: 0xff7a22,
  },
  {
    id: 'azure_arc', name: '极光星穹焰', cost: 45,
    sparkA: 0x7ae8ff, sparkB: 0x4870ff, smoke: 0x8fa8c8, flameCore: 0xd8f4ff, flameOuter: 0x38a0ff,
  },
  {
    id: 'sakura_drift', name: '欧陆绯樱烟', cost: 80,
    sparkA: 0xffb8d0, sparkB: 0xff6898, smoke: 0xe8c8d4, flameCore: 0xffe0ec, flameOuter: 0xff5a8a,
  },
  {
    id: 'sovereign_rain', name: '鎏金星火雨', cost: 180,
    sparkA: 0xffe08a, sparkB: 0xf4b83a, smoke: 0xd8c8a0, flameCore: 0xfff4c8, flameOuter: 0x58d8ff,
  },
]

export const trailSpec = (id: TrailFxId): TrailFxSpec => TRAIL_FX.find(t => t.id === id) ?? TRAIL_FX[0]

// ── 性能改装目录 ─────────────────────────────────────────────────────────────

export type UpgradeKey = 'engine' | 'tires' | 'nitro' | 'aero'

export interface UpgradeSpec {
  readonly key: UpgradeKey
  readonly name: string
  readonly maxLv: 3
  readonly costs: readonly [number, number, number]
  readonly statLabel: string
}

export const UPGRADES: readonly UpgradeSpec[] = [
  { key: 'engine', name: '增压引擎', maxLv: 3, costs: [15, 35, 75], statLabel: '极速与起步' },
  { key: 'tires', name: '热熔漂移胎', maxLv: 3, costs: [15, 35, 75], statLabel: '抓地与漂移' },
  { key: 'nitro', name: '双缸氮气', maxLv: 3, costs: [20, 45, 90], statLabel: '冲刺时长' },
  { key: 'aero', name: '碳纤空力', maxLv: 3, costs: [15, 35, 75], statLabel: '蓄力与尾流' },
]

export const upgradeSpec = (key: UpgradeKey): UpgradeSpec => UPGRADES.find(u => u.key === key) ?? UPGRADES[0]

// ── 赛事模式目录 ─────────────────────────────────────────────────────────────

export type RaceModeId = 'standard' | 'gold_gp' | 'ghost_trial'

export interface RaceModeSpec {
  readonly id: RaceModeId
  readonly name: string
  readonly seal: string
  readonly entryFee: number
  readonly topReward: number
  readonly turboScale: number
  readonly driftMult: number
  readonly eliteAi: boolean
  readonly withGhost: boolean
}

export const RACE_MODES: readonly RaceModeSpec[] = [
  { id: 'standard', name: '标准排位赛', seal: '排', entryFee: 0, topReward: 15, turboScale: 1.0, driftMult: 1.0, eliteAi: false, withGhost: false },
  { id: 'gold_gp', name: '黄金涡轮大奖赛', seal: '金', entryFee: 20, topReward: 60, turboScale: 1.14, driftMult: 2.5, eliteAi: true, withGhost: false },
  { id: 'ghost_trial', name: '车神幽灵挑战', seal: '影', entryFee: 10, topReward: 45, turboScale: 1.08, driftMult: 1.5, eliteAi: false, withGhost: true },
]

export const modeSpec = (id: RaceModeId): RaceModeSpec => RACE_MODES.find(m => m.id === id) ?? RACE_MODES[0]

// ── 性能换算 ─────────────────────────────────────────────────────────────────

export interface PerfMods {
  readonly speedMul: number
  readonly chargeMul: number
  readonly boostAddS: number
  readonly gripMul: number
  readonly draftMul: number
  readonly launchMul: number
}

/** 阶梯权重：1 级 40%、2 级 75%、3 级满效（平滑递增，不一次跳满）。 */
const lvW = (lv: number): number => (lv <= 0 ? 0 : lv >= 3 ? 1 : lv === 1 ? 0.4 : 0.75)

/** 无改装 + standard → 全 1 / 0 基准；改装与涡轮模式按阶梯平滑增强。 */
export function computePerfMods(upgrades: Readonly<Record<UpgradeKey, number>>, mode: RaceModeSpec): PerfMods {
  const e = lvW(upgrades.engine)
  const t = lvW(upgrades.tires)
  const n = lvW(upgrades.nitro)
  const a = lvW(upgrades.aero)
  const turbo = mode.turboScale - 1
  return {
    speedMul: (1 + 0.08 * e) * mode.turboScale,
    chargeMul: 1 + 0.22 * a + 0.1 * n,
    boostAddS: 0.55 * n + turbo * 2,
    gripMul: 1 + 0.16 * t + 0.05 * a,
    draftMul: 1 + 0.18 * a,
    launchMul: (1 + 0.14 * e) * (1 + turbo * 0.5),
  }
}

// ── 驾照段位 ─────────────────────────────────────────────────────────────────

export interface LicenseRank {
  readonly code: 'D' | 'C' | 'B' | 'A' | 'S' | 'LEGEND'
  readonly title: string
  readonly minXp: number
  readonly maxLapS: number
}

export const LICENSES: readonly LicenseRank[] = [
  { code: 'D', title: '见习车手', minXp: 0, maxLapS: Infinity },
  { code: 'C', title: '街区好手', minXp: 60, maxLapS: 20 },
  { code: 'B', title: '弯道猎手', minXp: 180, maxLapS: 17 },
  { code: 'A', title: '漂移艺术家', minXp: 420, maxLapS: 15 },
  { code: 'S', title: '兴安车神', minXp: 900, maxLapS: 13.2 },
  { code: 'LEGEND', title: '鎏金传奇', minXp: 1800, maxLapS: 12.6 },
]

/** 段位 = XP 与最快圈双门槛都够的最高档；没有 PB（bestLapS ≤ 0 / 非有限）只拿 D。 */
export function licenseOf(xp: number, bestLapS: number): LicenseRank {
  const lap = Number.isFinite(bestLapS) && bestLapS > 0 ? bestLapS : Infinity
  for (let i = LICENSES.length - 1; i >= 0; i--) {
    const r = LICENSES[i]
    if (xp >= r.minXp && lap <= r.maxLapS) return r
  }
  return LICENSES[0]
}

// ── 全园排名百分比（平滑 S 曲线） ──────────────────────────────────────────────

/** 锚点（圈速 s → 超越全园百分比）；锚点间 smoothstep，两端指数渐近，夹 [5, 99.9]。 */
const PCT_ANCHORS: readonly (readonly [number, number])[] = [
  [11.2, 99.7], [12.6, 96.5], [13.8, 85], [15.2, 58], [18, 20],
]

export function percentileOf(lapS: number): number {
  if (!Number.isFinite(lapS) || lapS <= 0) return 5
  const A = PCT_ANCHORS
  let p: number
  if (lapS <= A[0][0]) {
    p = A[0][1] + (99.9 - A[0][1]) * (1 - Math.exp(-(A[0][0] - lapS) / 0.8))
  } else if (lapS >= A[A.length - 1][0]) {
    const last = A[A.length - 1]
    p = 5 + (last[1] - 5) * Math.exp(-(lapS - last[0]) / 2.2)
  } else {
    let i = 0
    while (i < A.length - 2 && lapS > A[i + 1][0]) i++
    const [x0, y0] = A[i]
    const [x1, y1] = A[i + 1]
    const u = (lapS - x0) / (x1 - x0)
    const s = u * u * (3 - 2 * u)
    p = y0 + (y1 - y0) * s
  }
  return Math.max(5, Math.min(99.9, p))
}

// ── 每日 3 任务（按 YYYY-MM-DD 确定性生成） ────────────────────────────────────

export interface DailyMission {
  id: string
  label: string
  kind: 'races' | 'wins' | 'apex' | 'rocket' | 'driftScore' | 'subLap'
  target: number
  reward: number
  progress: number
  claimed: boolean
}

type MissionKind = DailyMission['kind']

const MISSION_POOL: readonly { kind: MissionKind; label: string; target: number; reward: number }[] = [
  { kind: 'races', label: '完成 3 场比赛', target: 3, reward: 12 },
  { kind: 'wins', label: '夺得 2 次冠军', target: 2, reward: 18 },
  { kind: 'apex', label: '贴弯心过弯 12 次', target: 12, reward: 10 },
  { kind: 'rocket', label: '完美起步 2 次', target: 2, reward: 10 },
  { kind: 'driftScore', label: '单场漂移得分达到 800', target: 800, reward: 15 },
  { kind: 'subLap', label: '单圈跑进 14.5 秒', target: 14.5, reward: 15 },
]

const hashDate = (s: string): number => {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return h >>> 0
}

/** 确定性 PRNG（mulberry32 变体）：同一天全端同一组任务，不用 全局随机数。 */
const dateRng = (seed: number): (() => number) => () => {
  seed = (seed + 0x6d2b79f5) | 0
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}

export function dailyMissionsOf(date: string): DailyMission[] {
  const rng = dateRng(hashDate(date))
  const idx = MISSION_POOL.map((_, i) => i)
  for (let i = idx.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1))
    const tmp = idx[i]
    idx[i] = idx[j]
    idx[j] = tmp
  }
  return idx.slice(0, 3).map(i => {
    const m = MISSION_POOL[i]
    return { id: `${date}-${m.kind}`, label: m.label, kind: m.kind, target: m.target, reward: m.reward, progress: 0, claimed: false }
  })
}

// ── 幽灵车轨迹 ───────────────────────────────────────────────────────────────

export interface GhostSample {
  t: number
  x: number
  z: number
  yaw: number
  roll: number
}

const wrapPi = (a: number): number => Math.atan2(Math.sin(a), Math.cos(a))
const clampAbs = (v: number, m: number): number => Math.max(-m, Math.min(m, v))

/**
 * 二分 + 线性插值采样幽灵轨迹（零分配，结果写 out）。
 * yaw 走最短弧；t 夹在首尾样本之间，越界返回 false（仍写入夹后端点值），空轨迹返回 false。
 */
export function sampleGhost(
  samples: readonly GhostSample[],
  t: number,
  out: { x: number; z: number; yaw: number; roll: number },
): boolean {
  const n = samples.length
  if (n === 0) return false
  const first = samples[0]
  const last = samples[n - 1]
  const inside = t >= first.t && t <= last.t
  const tt = inside ? t : t < first.t ? first.t : last.t
  let lo = 0
  let hi = n - 1
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (samples[mid].t <= tt) lo = mid
    else hi = mid
  }
  const a = samples[lo]
  const b = samples[hi]
  const dt = b.t - a.t
  const u = dt > 1e-9 ? (tt - a.t) / dt : 0
  out.x = a.x + (b.x - a.x) * u
  out.z = a.z + (b.z - a.z) * u
  out.roll = a.roll + (b.roll - a.roll) * u
  out.yaw = a.yaw + wrapPi(b.yaw - a.yaw) * u
  return inside
}

/** 兴安车神 S 级标杆圈速（秒）。 */
export const BENCHMARK_LAP_S = 12.6

let benchMemo: GhostSample[] | null = null

/** 基于 kartTrack() 的 12.60 s 标杆轨迹：按赛道限速剖面形状压缩到标杆圈速，0.1 s 一帧，含甩尾偏航与侧倾。 */
export function generateBenchmarkGhost(): GhostSample[] {
  if (benchMemo) return benchMemo
  const tr = kartTrack()
  const scale = BENCHMARK_LAP_S / tr.total
  const DT = 0.1
  const steps = Math.round(BENCHMARK_LAP_S / DT)
  const fr = { x: 0, z: 0, psi: 0, k: 0 }
  const out: GhostSample[] = []
  for (let i = 0; i <= steps; i++) {
    const t = i * DT
    const tt = Math.min(tr.total, t / scale)
    let lo = 0
    let hi = tr.time.length - 1
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1
      if (tr.time[mid] <= tt) lo = mid
      else hi = mid
    }
    const dt = tr.time[hi] - tr.time[lo]
    const u = dt > 1e-9 ? (tt - tr.time[lo]) / dt : 0
    const s = (lo + u) * tr.step
    kartFrame(tr, s, fr)
    const ia = Math.min(tr.n - 1, Math.floor(s / tr.step))
    const ib = (ia + 1) % tr.n
    const v = tr.speed[ia] + (tr.speed[ib] - tr.speed[ia]) * u
    const g = Math.min(1, v / 5)
    const drift = clampAbs(1.6 * fr.k * g, 0.5)
    const yaw = fr.psi + drift
    const fx = fr.x + Math.sin(fr.psi) * 0.6
    const fz = fr.z + Math.cos(fr.psi) * 0.6
    out.push({
      t,
      x: fx - Math.sin(yaw) * 0.6,
      z: fz - Math.cos(yaw) * 0.6,
      yaw,
      roll: clampAbs(0.45 * fr.k * g, 0.14),
    })
  }
  benchMemo = out
  return out
}

// ── 持久化生涯管理器 ─────────────────────────────────────────────────────────

export const KART_CAREER_STORAGE_KEY = 'mld.kart.career.v3'
export const WELCOME_BONUS = 25
export const PB_BONUS = 15
export const GHOST_BONUS = 20
export const EGG_REACTION_S = 0.22
export const EGG_BONUS = 10

export interface RaceSettleInput {
  readonly mode: RaceModeId
  /** 1 起名次。 */
  readonly rank: number
  readonly field: number
  readonly finished: boolean
  /** 本场最快圈（秒）；无有效圈传 NaN / 0。 */
  readonly lapS: number
  readonly topSpeedKmh: number
  readonly driftScore: number
  readonly apexHits: number
  readonly rocketStart: boolean
  /** 本场击败活跃幽灵目标。 */
  readonly beatGhost: boolean
  /** 本场最快圈轨迹（破 PB 时存档）。 */
  readonly ghostSamples?: readonly GhostSample[] | null
}

export interface RaceSettleReport {
  readonly placeReward: number
  readonly streakBonus: number
  readonly pbBonus: number
  readonly ghostBonus: number
  readonly total: number
  readonly balance: number
  readonly streak: number
  readonly xpGain: number
  readonly newBestLap: boolean
  readonly percentile: number
  readonly license: LicenseRank
}

export interface CareerSnapshot {
  readonly balance: number
  readonly liveries: readonly LiveryId[]
  readonly livery: LiveryId
  readonly trails: readonly TrailFxId[]
  readonly trail: TrailFxId
  readonly upgrades: Readonly<Record<UpgradeKey, number>>
  readonly mode: RaceModeId
  readonly paidMode: RaceModeId | null
  readonly license: LicenseRank
  readonly xp: number
  /** 0 = 还没有 PB。 */
  readonly bestLapS: number
  readonly bestSpeedKmh: number
  readonly bestDriftScore: number
  readonly wins: number
  readonly races: number
  readonly streak: number
  readonly missions: readonly DailyMission[]
  /** 活跃幽灵：自己的 PB 轨迹，没有则内置 S 级标杆。 */
  readonly ghost: readonly GhostSample[]
  readonly ghostTargetS: number
  readonly percentile: number
  /** 当日反应彩蛋首破奖励是否已领。 */
  readonly eggClaimedToday: boolean
}

export interface KartCareer {
  snapshot(): CareerSnapshot
  selectMode(id: RaceModeId): void
  payForEntry(mode: RaceModeId): { ok: boolean; balance: number; shortfall: number }
  consumePaidMode(): RaceModeId
  buyOrEquipLivery(id: LiveryId): { ok: boolean; bought: boolean; balance: number; shortfall: number }
  buyOrEquipTrail(id: TrailFxId): { ok: boolean; bought: boolean; balance: number; shortfall: number }
  upgradePart(key: UpgradeKey): { ok: boolean; level: number; balance: number; shortfall: number }
  claimMission(id: string): { ok: boolean; reward: number; balance: number }
  recordEggReaction(sec: number): { bonus: number; firstToday: boolean }
  settleRace(input: RaceSettleInput): RaceSettleReport
}

interface CareerState {
  welcomeGranted: boolean
  liveries: LiveryId[]
  livery: LiveryId
  trails: TrailFxId[]
  trail: TrailFxId
  upgrades: Record<UpgradeKey, number>
  mode: RaceModeId
  paidMode: RaceModeId | null
  xp: number
  bestLapS: number
  bestSpeedKmh: number
  bestDriftScore: number
  wins: number
  races: number
  streak: number
  ghost: GhostSample[] | null
  ghostTargetS: number
  eggDate: string
  missionsDate: string
  missions: DailyMission[]
}

const freshState = (): CareerState => ({
  welcomeGranted: false,
  liveries: ['monza_red'],
  livery: 'monza_red',
  trails: ['classic_spark'],
  trail: 'classic_spark',
  upgrades: { engine: 0, tires: 0, nitro: 0, aero: 0 },
  mode: 'standard',
  paidMode: null,
  xp: 0,
  bestLapS: 0,
  bestSpeedKmh: 0,
  bestDriftScore: 0,
  wins: 0,
  races: 0,
  streak: 0,
  ghost: null,
  ghostTargetS: 0,
  eggDate: '',
  missionsDate: '',
  missions: [],
})

const num = (v: unknown, d: number): number => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : d)
const int = (v: unknown, d: number, max: number): number => Math.min(max, Math.floor(num(v, d)))
const str = (v: unknown, d: string): string => (typeof v === 'string' ? v : d)
const bool = (v: unknown): boolean => v === true

const isLivery = (v: unknown): v is LiveryId => LIVERIES.some(l => l.id === v)
const isTrail = (v: unknown): v is TrailFxId => TRAIL_FX.some(t => t.id === v)
const isMode = (v: unknown): v is RaceModeId => RACE_MODES.some(m => m.id === v)
const isUpgradeKey = (v: unknown): v is UpgradeKey => UPGRADES.some(u => u.key === v)

const validGhost = (v: unknown): GhostSample[] | null => {
  if (!Array.isArray(v) || v.length < 2 || v.length > 4000) return null
  const out: GhostSample[] = []
  let prevT = -Infinity
  for (const s of v) {
    if (!s || typeof s !== 'object') return null
    const o = s as Record<string, unknown>
    const t = o.t
    const x = o.x
    const z = o.z
    const yaw = o.yaw
    const roll = o.roll
    if (![t, x, z, yaw, roll].every(n => typeof n === 'number' && Number.isFinite(n))) return null
    if ((t as number) < prevT) return null
    prevT = t as number
    out.push({ t: t as number, x: x as number, z: z as number, yaw: yaw as number, roll: roll as number })
  }
  return out
}

const validMissions = (v: unknown, date: string): DailyMission[] => {
  if (!Array.isArray(v)) return []
  const out: DailyMission[] = []
  for (const m of v) {
    if (!m || typeof m !== 'object') continue
    const o = m as Record<string, unknown>
    const tpl = MISSION_POOL.find(p => p.kind === o.kind)
    if (!tpl || o.id !== `${date}-${tpl.kind}`) continue
    out.push({
      id: str(o.id, ''),
      label: str(o.label, tpl.label),
      kind: tpl.kind,
      target: num(o.target, tpl.target),
      reward: int(o.reward, tpl.reward, 999),
      progress: num(o.progress, 0),
      claimed: bool(o.claimed),
    })
  }
  return out
}

/** 坏数据安全兜底：解析失败 / 字段坏 → 逐项回落默认值。 */
const sanitize = (raw: string | null): CareerState => {
  const d = freshState()
  let o: Record<string, unknown>
  try {
    const v: unknown = raw ? JSON.parse(raw) : null
    if (!v || typeof v !== 'object') return d
    o = v as Record<string, unknown>
  } catch {
    return d
  }
  const liveries = Array.isArray(o.liveries) ? o.liveries.filter(isLivery) : []
  if (!liveries.includes('monza_red')) liveries.unshift('monza_red')
  const trails = Array.isArray(o.trails) ? o.trails.filter(isTrail) : []
  if (!trails.includes('classic_spark')) trails.unshift('classic_spark')
  const upRaw = o.upgrades && typeof o.upgrades === 'object' ? (o.upgrades as Record<string, unknown>) : {}
  const upgrades = { ...d.upgrades }
  for (const k of Object.keys(upgrades) as UpgradeKey[]) {
    if (isUpgradeKey(k)) upgrades[k] = int(upRaw[k], 0, 3)
  }
  const missionsDate = str(o.missionsDate, '')
  return {
    welcomeGranted: bool(o.welcomeGranted),
    liveries,
    livery: isLivery(o.livery) && liveries.includes(o.livery) ? o.livery : 'monza_red',
    trails,
    trail: isTrail(o.trail) && trails.includes(o.trail) ? o.trail : 'classic_spark',
    upgrades,
    mode: isMode(o.mode) ? o.mode : 'standard',
    paidMode: isMode(o.paidMode) ? o.paidMode : null,
    xp: int(o.xp, 0, Number.MAX_SAFE_INTEGER),
    bestLapS: num(o.bestLapS, 0),
    bestSpeedKmh: num(o.bestSpeedKmh, 0),
    bestDriftScore: num(o.bestDriftScore, 0),
    wins: int(o.wins, 0, Number.MAX_SAFE_INTEGER),
    races: int(o.races, 0, Number.MAX_SAFE_INTEGER),
    streak: int(o.streak, 0, 9999),
    ghost: validGhost(o.ghost),
    ghostTargetS: num(o.ghostTargetS, 0),
    eggDate: str(o.eggDate, ''),
    missionsDate,
    missions: missionsDate ? validMissions(o.missions, missionsDate) : [],
  }
}

const localDate = (): string => {
  const d = new Date()
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

export function createKartCareer(link: GlolPlayLink, storage: LinkStorage | null, nowDate: () => string = localDate): KartCareer {
  const read = (): CareerState => {
    try {
      return sanitize(storage ? storage.getItem(KART_CAREER_STORAGE_KEY) : null)
    } catch {
      return freshState()
    }
  }
  let st = read()
  const write = () => {
    if (!storage) return
    try {
      storage.setItem(KART_CAREER_STORAGE_KEY, JSON.stringify(st))
    } catch {
      /* 存不下只记内存 */
    }
  }
  const today = (): string => nowDate()
  const ensureMissions = () => {
    const d = today()
    if (st.missionsDate !== d || st.missions.length !== 3) {
      st.missionsDate = d
      st.missions = dailyMissionsOf(d)
      write()
    }
  }
  // 迎新试驾礼：只发一次（welcomeGranted 持久化防重）。
  if (!st.welcomeGranted) {
    st.welcomeGranted = true
    link.grantTickets(WELCOME_BONUS, 'kart-welcome')
    write()
  }
  ensureMissions()

  const buyOrEquip = <T extends string>(
    id: T,
    owned: T[],
    cost: number,
    reason: string,
  ): { ok: boolean; bought: boolean; balance: number; shortfall: number } => {
    if (owned.includes(id)) return { ok: true, bought: false, balance: link.balance(), shortfall: 0 }
    const after = link.spendTickets(cost, reason)
    if (after === null) {
      const balance = link.balance()
      return { ok: false, bought: false, balance, shortfall: Math.max(0, cost - balance) }
    }
    owned.push(id)
    return { ok: true, bought: true, balance: after, shortfall: 0 }
  }

  const advance = (kind: MissionKind, add: number, best = false) => {
    for (const m of st.missions) {
      if (m.kind !== kind || m.claimed) continue
      m.progress = Math.min(m.target, best ? Math.max(m.progress, add) : m.progress + add)
    }
  }

  return {
    snapshot(): CareerSnapshot {
      ensureMissions()
      const ghost = st.ghost ?? generateBenchmarkGhost()
      return {
        balance: link.balance(),
        liveries: [...st.liveries],
        livery: st.livery,
        trails: [...st.trails],
        trail: st.trail,
        upgrades: { ...st.upgrades },
        mode: st.mode,
        paidMode: st.paidMode,
        license: licenseOf(st.xp, st.bestLapS),
        xp: st.xp,
        bestLapS: st.bestLapS,
        bestSpeedKmh: st.bestSpeedKmh,
        bestDriftScore: st.bestDriftScore,
        wins: st.wins,
        races: st.races,
        streak: st.streak,
        missions: st.missions.map(m => ({ ...m })),
        ghost,
        ghostTargetS: st.ghostTargetS > 0 ? st.ghostTargetS : BENCHMARK_LAP_S,
        percentile: percentileOf(st.bestLapS),
        eggClaimedToday: st.eggDate === today(),
      }
    },
    selectMode(id) {
      if (!isMode(id)) return
      st.mode = id
      write()
    },
    payForEntry(mode) {
      if (!isMode(mode)) return { ok: false, balance: link.balance(), shortfall: 0 }
      const spec = modeSpec(mode)
      if (spec.entryFee <= 0) {
        st.paidMode = mode
        write()
        return { ok: true, balance: link.balance(), shortfall: 0 }
      }
      const after = link.spendTickets(spec.entryFee, `kart-entry-${mode}`)
      if (after === null) {
        const balance = link.balance()
        return { ok: false, balance, shortfall: Math.max(0, spec.entryFee - balance) }
      }
      st.paidMode = mode
      write()
      return { ok: true, balance: after, shortfall: 0 }
    },
    consumePaidMode() {
      const m = st.paidMode ?? 'standard'
      st.paidMode = null
      write()
      return m
    },
    buyOrEquipLivery(id) {
      if (!isLivery(id)) return { ok: false, bought: false, balance: link.balance(), shortfall: 0 }
      const r = buyOrEquip(id, st.liveries, liverySpec(id).cost, `kart-livery-${id}`)
      if (r.ok) {
        st.livery = id
        write()
      }
      return r
    },
    buyOrEquipTrail(id) {
      if (!isTrail(id)) return { ok: false, bought: false, balance: link.balance(), shortfall: 0 }
      const r = buyOrEquip(id, st.trails, trailSpec(id).cost, `kart-trail-${id}`)
      if (r.ok) {
        st.trail = id
        write()
      }
      return r
    },
    upgradePart(key) {
      if (!isUpgradeKey(key)) return { ok: false, level: 0, balance: link.balance(), shortfall: 0 }
      const lv = st.upgrades[key]
      if (lv >= 3) return { ok: false, level: lv, balance: link.balance(), shortfall: 0 }
      const cost = upgradeSpec(key).costs[lv]
      const after = link.spendTickets(cost, `kart-upgrade-${key}-${lv + 1}`)
      if (after === null) {
        const balance = link.balance()
        return { ok: false, level: lv, balance, shortfall: Math.max(0, cost - balance) }
      }
      st.upgrades[key] = lv + 1
      write()
      return { ok: true, level: lv + 1, balance: after, shortfall: 0 }
    },
    claimMission(id) {
      ensureMissions()
      const m = st.missions.find(x => x.id === id)
      if (!m || m.claimed || m.progress < m.target) return { ok: false, reward: 0, balance: link.balance() }
      m.claimed = true
      const balance = link.grantTickets(m.reward, `kart-mission-${m.kind}`)
      write()
      return { ok: true, reward: m.reward, balance }
    },
    recordEggReaction(sec) {
      if (!(Number.isFinite(sec) && sec > 0 && sec <= EGG_REACTION_S) || st.eggDate === today()) {
        return { bonus: 0, firstToday: false }
      }
      st.eggDate = today()
      link.grantTickets(EGG_BONUS, 'kart-egg-reaction')
      write()
      return { bonus: EGG_BONUS, firstToday: true }
    },
    settleRace(input) {
      ensureMissions()
      const spec = modeSpec(input.mode)
      const win = input.finished && input.rank === 1
      // 名次奖券
      const frac = !input.finished ? 0 : input.rank === 1 ? 1 : input.rank === 2 ? 0.6 : input.rank === 3 ? 0.35 : 0.15
      const placeReward = Math.round(spec.topReward * frac)
      // 连胜加成（第 2 连胜起 +3 / 连胜，封顶 +15）
      st.streak = win ? st.streak + 1 : 0
      const streakBonus = win ? Math.min(st.streak - 1, 5) * 3 : 0
      // 破 PB
      const lap = Number.isFinite(input.lapS) && input.lapS > 0 ? input.lapS : 0
      const newBestLap = lap > 0 && (st.bestLapS <= 0 || lap < st.bestLapS)
      const pbBonus = newBestLap ? PB_BONUS : 0
      if (newBestLap) {
        st.bestLapS = lap
        if (input.ghostSamples && input.ghostSamples.length > 1) {
          st.ghost = input.ghostSamples.map(s => ({ t: s.t, x: s.x, z: s.z, yaw: s.yaw, roll: s.roll }))
          st.ghostTargetS = lap
        }
      }
      // 击败幽灵
      const ghostBonus = input.beatGhost && input.finished ? GHOST_BONUS : 0
      // 累计与纪录
      st.races += 1
      if (win) st.wins += 1
      st.bestSpeedKmh = Math.max(st.bestSpeedKmh, num(input.topSpeedKmh, 0))
      st.bestDriftScore = Math.max(st.bestDriftScore, num(input.driftScore, 0))
      const driftPts = Math.floor(num(input.driftScore, 0) * spec.driftMult)
      const xpGain = 8 + Math.max(0, input.field - input.rank) * 4 + Math.floor(driftPts / 100) + (win ? 25 : 0) + (input.finished ? 6 : 0)
      st.xp += xpGain
      // 每日任务推进
      if (input.finished) advance('races', 1)
      if (win) advance('wins', 1)
      advance('apex', Math.max(0, Math.floor(num(input.apexHits, 0))))
      if (input.rocketStart) advance('rocket', 1)
      advance('driftScore', driftPts, true)
      if (lap > 0) {
        for (const m of st.missions) {
          if (m.kind === 'subLap' && !m.claimed && lap <= m.target) m.progress = m.target
        }
      }
      const total = placeReward + streakBonus + pbBonus + ghostBonus
      const balance = total > 0 ? link.grantTickets(total, `kart-race-${spec.id}`) : link.balance()
      write()
      return {
        placeReward,
        streakBonus,
        pbBonus,
        ghostBonus,
        total,
        balance,
        streak: st.streak,
        xpGain,
        newBestLap,
        percentile: percentileOf(st.bestLapS),
        license: licenseOf(st.xp, st.bestLapS),
      }
    },
  }
}