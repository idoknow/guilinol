/**
 * 惊声尖叫 · 破空星潮（dream.scream 核心玩法 L0 · 纯逻辑 · 零 THREE / DOM）。
 *
 * 与设施本体同一时钟：摆角 / 座环自转直接取 life/ride-phase.ts 的 screamSwingAngle / screamSwingSpin
 * （60 s 一轮：9 s 上客 + 降地板 → 20 s 逐摆加幅 → 14 s 满幅 ±110° → 10 s 收摆 → 升地板下客），
 * 玩法不另起循环、不另算一套摆动，宿主把主循环的 t 交进来即可复现。
 *
 * 三层：
 * - 票务 / 皮肤 / 相框 / 持久化战绩（ScreamProfile，localStorage['mld.scream.meta.v1']，只存结构化战绩不存图片）；
 * - 物理与节奏纯函数（hydraulicDrop 降地板、screamPhysicsAt 摆角 / 角速度 / 速度 / G 值 / 失重感）；
 * - 局内状态机 ScreamSession（压浪共振、摘桂花金星、满幅破空窗 perfect / great、三破空沸腾、结算明信片）。
 *
 * 奖券只经 GlolPlayLink（grantTickets / spendTickets / achievement）记账，本模块不自己算余额；
 * 主站对接后由服务端裁定，这里的行为契约不变。随机性为零：编号、称号、短句全部由战绩确定性推出。
 */
import { SCREAM_SWING_CYCLE, screamSwingAngle, screamSwingSpin } from '../../life/ride-phase.ts'
import type { GlolPlayLink, LinkStorage } from '../../play/glol-link.ts'

// ── 通用小工具 ────────────────────────────────────────────────────────────

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v))
const clamp01 = (v: number): number => clamp(v, 0, 1)
const mod = (a: number, n: number): number => ((a % n) + n) % n
const smooth = (x: number): number => {
  const u = clamp01(x)
  return u * u * (3 - 2 * u)
}
/** 脏数（NaN / Infinity / 非数）退回缺省，玩法里任何一处都不许把 NaN 传染出去。 */
const num = (v: unknown, fallback = 0): number => (typeof v === 'number' && Number.isFinite(v) ? v : fallback)
const int = (v: unknown, fallback = 0): number => Math.max(0, Math.floor(num(v, fallback)))
const sign = (v: number): -1 | 1 => (v < 0 ? -1 : 1)

// ── 票务档位 ──────────────────────────────────────────────────────────────

export type TicketTierId = 'standard' | 'vip' | 'firework'
export type FrameId = 'classic' | 'goldfoil' | 'celestial' | 'nightstar'
export type TrailId = 'champagne' | 'sakura' | 'osmanthus' | 'aurora' | 'rainbow' | 'phoenix' | 'crystal' | 'dragon'

export interface TicketTier {
  readonly id: TicketTierId
  readonly name: string
  /** 入场奖券（standard 免费）。 */
  readonly cost: number
  /** 收益倍率（结算分与奖券都吃它）。 */
  readonly mult: number
  /** 该档默认明信片相框。 */
  readonly frame: FrameId
  readonly badge: string
}

export const TICKET_TIERS: Readonly<Record<TicketTierId, TicketTier>> = {
  standard: {id: 'standard', name: '游园体验', cost: 0, mult: 1.0, frame: 'classic', badge: '体验票'},
  vip: {id: 'vip', name: '星辉金座', cost: 5, mult: 2.5, frame: 'goldfoil', badge: '2.5× 收益 · 金羽拖尾'},
  firework: {id: 'firework', name: '烟花霸屏', cost: 15, mult: 4.0, frame: 'celestial', badge: '4× 收益 · 全园星火'},
}
export const TICKET_TIER_IDS: readonly TicketTierId[] = ['standard', 'vip', 'firework']

// ── 拖尾皮肤（马卡龙 + 暖金 / 樱花 / 天蓝 / 漓江青，不用赛博霓虹） ──────────────

export interface TrailSkin {
  readonly id: TrailId
  readonly name: string
  /** 直接解锁价（奖券）；0 = 默认就有。达成 unlockAch 也能免费拿到。 */
  readonly cost: number
  readonly unlockHint: string
  /** 三色渐变：头 / 腰 / 尾。 */
  readonly colors: readonly [string, string, string]
  readonly unlockAch?: ScreamAchievementId
}

export const TRAIL_SKINS: Readonly<Record<TrailId, TrailSkin>> = {
  champagne: {
    id: 'champagne',
    name: '香槟流光',
    cost: 0,
    unlockHint: '默认解锁 · 上座即得',
    colors: ['#f6dfb0', '#d99b38', '#8c5214'],
  },
  sakura: {
    id: 'sakura',
    name: '樱花初雪',
    cost: 6,
    unlockHint: '6 奖券 · 或累计乘坐 3 次',
    colors: ['#ffd1df', '#e86892', '#9c2752'],
    unlockAch: 'scream.regular',
  },
  osmanthus: {
    id: 'osmanthus',
    name: '桂花金雨',
    cost: 8,
    unlockHint: '8 奖券 · 或单局摘满 6 颗桂花金星',
    colors: ['#ffe596', '#e59a1a', '#995308'],
    unlockAch: 'scream.stars6',
  },
  aurora: {
    id: 'aurora',
    name: '漓江晨雾',
    cost: 10,
    unlockHint: '10 奖券 · 或单局峰值 ≥ 125 dB',
    colors: ['#b8ecef', '#2ca3ad', '#115e6b'],
    unlockAch: 'scream.db125',
  },
  rainbow: {
    id: 'rainbow',
    name: '虹桥糖霜',
    cost: 12,
    unlockHint: '12 奖券 · 或单局连击 ≥ 8',
    colors: ['#ff8a7a', '#f2b830', '#1e9e8c'],
    unlockAch: 'scream.combo8',
  },
  crystal: {
    id: 'crystal',
    name: '水晶薄荷',
    cost: 14,
    unlockHint: '14 奖券 · 或单局 3 次破空进沸腾',
    colors: ['#c4f5e2', '#26b389', '#0e6b53'],
    unlockAch: 'scream.fever',
  },
  phoenix: {
    id: 'phoenix',
    name: '凤羽暖金',
    cost: 16,
    unlockHint: '16 奖券 · 或单局拿到 SSR 评级',
    colors: ['#ffc878', '#e8562a', '#8f1e14'],
    unlockAch: 'scream.ssr',
  },
  dragon: {
    id: 'dragon',
    name: '龙脊青黛',
    cost: 20,
    unlockHint: '20 奖券 · 或连续入园 5 天',
    colors: ['#9ed0e0', '#2e7094', '#163b59'],
    unlockAch: 'scream.streak5',
  },
}
export const TRAIL_IDS: readonly TrailId[] = [
  'champagne',
  'sakura',
  'osmanthus',
  'aurora',
  'rainbow',
  'phoenix',
  'crystal',
  'dragon',
]

// ── 明信片相框 ────────────────────────────────────────────────────────────

export interface FrameStyle {
  readonly id: FrameId
  readonly name: string
  readonly caption: string
  /** 边框 / 烫线 / 纸面。 */
  readonly edge: string
  readonly accent: string
  readonly paper: string
  readonly unlockHint: string
  readonly unlockAch?: ScreamAchievementId
}

export const FRAME_STYLES: Readonly<Record<FrameId, FrameStyle>> = {
  classic: {
    id: 'classic',
    name: '瓷白票根',
    caption: '兴安笑满天 · 游园留念',
    edge: '#d6cab8',
    accent: '#aa7a2a',
    paper: '#f7f1e5',
    unlockHint: '默认解锁',
  },
  goldfoil: {
    id: 'goldfoil',
    name: '金羽烫箔',
    caption: '星辉金座 · 2.5× 收益纪念',
    edge: '#e3c98f',
    accent: '#b8862c',
    paper: '#fbf4e4',
    unlockHint: '首次乘坐星辉金座及以上',
    unlockAch: 'scream.vip',
  },
  celestial: {
    id: 'celestial',
    name: '全园星火',
    caption: '烟花霸屏 · 一嗓子点亮全园',
    edge: '#f2d3a0',
    accent: '#d98e4a',
    paper: '#fdf3e6',
    unlockHint: '首次乘坐烟花霸屏',
    unlockAch: 'scream.firework',
  },
  nightstar: {
    id: 'nightstar',
    name: '夜啸星潮',
    caption: '灵湖夜场 · 沸腾破空限定',
    edge: '#9fc3cf',
    accent: '#e8d6a8',
    paper: '#f2f5f4',
    unlockHint: '夜场单局 3 次破空进沸腾',
    unlockAch: 'scream.nightfever',
  },
}
export const FRAME_IDS: readonly FrameId[] = ['classic', 'goldfoil', 'celestial', 'nightstar']

// ── 成就 ──────────────────────────────────────────────────────────────────

export type ScreamAchievementId =
  | 'scream.first'
  | 'scream.regular'
  | 'scream.stars6'
  | 'scream.db125'
  | 'scream.combo8'
  | 'scream.ssr'
  | 'scream.fever'
  | 'scream.streak5'
  | 'scream.nightfever'
  | 'scream.gallery6'
  | 'scream.gild'
  | 'scream.vip'
  | 'scream.firework'

export const SCREAM_ACHIEVEMENTS: Readonly<Record<ScreamAchievementId, {readonly name: string; readonly hint: string}>> = {
  'scream.first': {name: '第一嗓子', hint: '首次乘坐惊声尖叫'},
  'scream.regular': {name: '摆锤常客', hint: '累计乘坐 3 次'},
  'scream.stars6': {name: '桂花摘星手', hint: '单局摘满 6 颗桂花金星'},
  'scream.db125': {name: '破空高音', hint: '单局峰值分贝 ≥ 125 dB'},
  'scream.combo8': {name: '八连共鸣', hint: '单局连击 ≥ 8'},
  'scream.ssr': {name: '星潮 SSR', hint: '单局拿到 SSR 评级'},
  'scream.fever': {name: '三破空沸腾', hint: '单局命中 3 次满幅破空'},
  'scream.streak5': {name: '五日连园', hint: '连续 5 天入园乘坐'},
  'scream.nightfever': {name: '夜啸沸腾', hint: '夜场单局进沸腾'},
  'scream.gallery6': {name: '六张票根', hint: '明信片册集满 6 张'},
  'scream.gild': {name: '第一张精修', hint: '首次精修明信片'},
  'scream.vip': {name: '星辉入座', hint: '首次乘坐星辉金座及以上'},
  'scream.firework': {name: '烟花霸屏', hint: '首次乘坐烟花霸屏档'},
}

// ── 规则常量 ──────────────────────────────────────────────────────────────

/** 摆臂长（m），与 lands/dream/rides.ts screamSwing 同值。 */
export const SCREAM_ARM_M = 14.5
export const SCREAM_CYCLE_S = SCREAM_SWING_CYCLE.cycle
export const SCREAM_AMP_RAD = SCREAM_SWING_CYCLE.amp
/** 降地板行程（m）与四个时刻（周期内秒）。 */
export const SCREAM_DROP = {downAt: 6, downEnd: 9, upAt: 53, upEnd: 56, depthM: 0.84} as const
/** 相位边界：prep 上客 + 降地板 / build 逐摆加幅 / climax 满幅 / cooldown 收摆 + 升地板下客。 */
export const SCREAM_PHASE_AT = {prep: 0, build: 9, climax: 29, cooldown: 43} as const
/** 满幅冲顶窗：摆角门槛、近极值角速度门槛、窗长、perfect 容差、同一波峰最小间隔。 */
export const APEX_ANGLE_RAD = 1.45
export const APEX_OMEGA_RAD = 0.3
export const APEX_WINDOW_S = 0.92
export const APEX_PERFECT_S = 0.34
export const APEX_GAP_S = 2.0
/** build 段从这一刻起的高幅波峰也算破空点（实测 23.1 s / 27.8 s 两个 + climax 三个）。 */
export const APEX_BUILD_FROM_S = 20
/** 摘星：顺向输入扫过 ±0.16 rad、贴脸 ±0.08 rad 自动吸入、按 F 主动甩手 ±0.26 rad。 */
export const STAR_SWEEP_RAD = 0.16
export const STAR_AUTO_RAD = 0.08
export const STAR_REACH_RAD = 0.26
export const STAR_ANGLES: readonly number[] = [0.66, -0.66, 1.08, -1.08, 1.48, -1.48]
/** 助威波冷却与共振增量；三破空进沸腾。 */
export const BOOST_COOLDOWN_S = 0.25
export const BOOST_RESONANCE = 0.18
export const FEVER_HITS = 3
export const SCREAM_DB_MIN = 102
export const SCREAM_DB_MAX = 133.5
/** 明信片精修价、出口尖叫计每日助威次数与每次奖券。 */
export const GILD_COST = 3
export const GROUND_SHOUT_DAILY = 5
export const GROUND_SHOUT_REWARD = 2
export const GALLERY_MAX = 6

const SPEED_MAX_MPS = 17.4
const GRAVITY = 9.81
const DIFF_H = 0.005

// ── 物理与节奏纯函数 ──────────────────────────────────────────────────────

/** 液压地板降下比例 0（平齐上客）… 1（降下 0.84 m）：6–9 s 降、9–53 s 保持、53–56 s 升起接脚。 */
export function hydraulicDrop(t: number): number {
  const c = mod(num(t), SCREAM_CYCLE_S)
  const D = SCREAM_DROP
  if (c < D.downAt) return 0
  if (c < D.downEnd) return smooth((c - D.downAt) / (D.downEnd - D.downAt))
  if (c < D.upAt) return 1
  if (c < D.upEnd) return 1 - smooth((c - D.upAt) / (D.upEnd - D.upAt))
  return 0
}

export type ScreamPhase = 'prep' | 'build' | 'climax' | 'cooldown'

export interface ScreamPhysics {
  readonly cycleT: number
  readonly phase: ScreamPhase
  readonly angle: number
  readonly omega: number
  readonly speedMps: number
  readonly speed01: number
  readonly gForce: number
  readonly weightless01: number
}

export function screamPhaseAt(cycleT: number): ScreamPhase {
  const P = SCREAM_PHASE_AT
  if (cycleT < P.build) return 'prep'
  if (cycleT < P.climax) return 'build'
  if (cycleT < P.cooldown) return 'climax'
  return 'cooldown'
}

/** 摆角中心差分求角速度（rad/s）；臂长 14.5 m 换算线速度、G 值与失重感。 */
export function screamPhysicsAt(t: number): ScreamPhysics {
  const tt = num(t)
  const cycleT = mod(tt, SCREAM_CYCLE_S)
  const angle = screamSwingAngle(tt)
  const omega = (screamSwingAngle(tt + DIFF_H) - screamSwingAngle(tt - DIFF_H)) / (2 * DIFF_H)
  const speedMps = Math.abs(omega) * SCREAM_ARM_M
  const speed01 = clamp01(speedMps / SPEED_MAX_MPS)
  const gForce = clamp(Math.cos(angle) + (omega * omega * SCREAM_ARM_M) / GRAVITY, 0.12, 3.95)
  const high = smooth((Math.abs(angle) - 0.85) / Math.max(1e-6, SCREAM_AMP_RAD - 0.85))
  const slow = 1 - smooth(speed01 / 0.45)
  return {
    cycleT,
    phase: screamPhaseAt(cycleT),
    angle,
    omega,
    speedMps,
    speed01,
    gForce,
    weightless01: clamp01(high * slow),
  }
}

/** 摆角二阶差分（角加速度 rad/s²），用来预测波峰时刻。 */
function swingAlpha(t: number): number {
  const h = 0.02
  return (screamSwingAngle(t + h) - 2 * screamSwingAngle(t) + screamSwingAngle(t - h)) / (h * h)
}

// ── 持久化战绩 ────────────────────────────────────────────────────────────

export const MLD_SCREAM_META_KEY = 'mld.scream.meta.v1'

export type ScreamRank = 'SSR' | 'SR' | 'R' | 'N'

/** 明信片只存结构化战绩（编号 / 称号 / 日期 / 档位 / 色系 / 是否精修），不存 base64 图片。 */
export interface PostcardRecord {
  readonly serial: string
  readonly day: string
  readonly at: number
  readonly tier: TicketTierId
  readonly trail: TrailId
  readonly frame: FrameId
  readonly palette: readonly [string, string, string]
  readonly score: number
  readonly maxDb: number
  readonly maxG: number
  readonly combo: number
  readonly stars: number
  readonly apexHits: number
  readonly rank: ScreamRank
  readonly title: string
  readonly quote: string
  readonly night: boolean
  readonly gilded: boolean
}

export interface ScreamProfile {
  totalRides: number
  bestDb: number
  bestScore: number
  bestCombo: number
  streak: number
  /** 最近一次乘坐的日期（YYYY-MM-DD），用来推进 streak。 */
  lastRideDay: string
  unlockedTrails: TrailId[]
  equippedTrail: TrailId
  unlockedFrames: FrameId[]
  equippedFrame: FrameId
  achievements: ScreamAchievementId[]
  dailyGroundDay: string
  dailyGroundCount: number
  gallery: PostcardRecord[]
}

export function defaultProfile(): ScreamProfile {
  return {
    totalRides: 0,
    bestDb: 0,
    bestScore: 0,
    bestCombo: 0,
    streak: 0,
    lastRideDay: '',
    unlockedTrails: ['champagne'],
    equippedTrail: 'champagne',
    unlockedFrames: ['classic'],
    equippedFrame: 'classic',
    achievements: [],
    dailyGroundDay: '',
    dailyGroundCount: 0,
    gallery: [],
  }
}

const isTrail = (v: unknown): v is TrailId => typeof v === 'string' && v in TRAIL_SKINS
const isFrame = (v: unknown): v is FrameId => typeof v === 'string' && v in FRAME_STYLES
const isTier = (v: unknown): v is TicketTierId => typeof v === 'string' && v in TICKET_TIERS
const isAch = (v: unknown): v is ScreamAchievementId => typeof v === 'string' && v in SCREAM_ACHIEVEMENTS
const isDay = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)
const uniq = <T>(a: readonly T[]): T[] => [...new Set(a)]

function parsePostcard(v: unknown): PostcardRecord | null {
  if (!v || typeof v !== 'object') return null
  const o = v as Record<string, unknown>
  if (typeof o.serial !== 'string' || !o.serial) return null
  if (!isTier(o.tier) || !isTrail(o.trail) || !isFrame(o.frame)) return null
  const colors = TRAIL_SKINS[o.trail].colors
  const rank: ScreamRank = o.rank === 'SSR' || o.rank === 'SR' || o.rank === 'R' ? o.rank : 'N'
  return {
    serial: o.serial,
    day: isDay(o.day) ? o.day : '',
    at: int(o.at),
    tier: o.tier,
    trail: o.trail,
    frame: o.frame,
    palette: [colors[0], colors[1], colors[2]],
    score: int(o.score),
    maxDb: num(o.maxDb),
    maxG: num(o.maxG),
    combo: int(o.combo),
    stars: int(o.stars),
    apexHits: int(o.apexHits),
    rank,
    title: typeof o.title === 'string' ? o.title : '',
    quote: typeof o.quote === 'string' ? o.quote : '',
    night: o.night === true,
    gilded: o.gilded === true,
  }
}

/** 脏数据一律丢弃 / 夹回合法区间；默认皮肤与相框永远在。 */
export function sanitizeProfile(v: unknown): ScreamProfile {
  const d = defaultProfile()
  if (!v || typeof v !== 'object') return d
  const o = v as Record<string, unknown>
  const trails = uniq((Array.isArray(o.unlockedTrails) ? o.unlockedTrails : []).filter(isTrail))
  const frames = uniq((Array.isArray(o.unlockedFrames) ? o.unlockedFrames : []).filter(isFrame))
  const achs = uniq((Array.isArray(o.achievements) ? o.achievements : []).filter(isAch))
  const gallery = (Array.isArray(o.gallery) ? o.gallery : [])
    .map(parsePostcard)
    .filter((r): r is PostcardRecord => r !== null)
    .slice(0, GALLERY_MAX)
  const unlockedTrails = uniq(['champagne' as TrailId, ...trails])
  const unlockedFrames = uniq(['classic' as FrameId, ...frames])
  return {
    totalRides: int(o.totalRides),
    bestDb: clamp(num(o.bestDb), 0, SCREAM_DB_MAX),
    bestScore: int(o.bestScore),
    bestCombo: int(o.bestCombo),
    streak: int(o.streak),
    lastRideDay: isDay(o.lastRideDay) ? o.lastRideDay : '',
    unlockedTrails,
    equippedTrail: isTrail(o.equippedTrail) && unlockedTrails.includes(o.equippedTrail) ? o.equippedTrail : 'champagne',
    unlockedFrames,
    equippedFrame: isFrame(o.equippedFrame) && unlockedFrames.includes(o.equippedFrame) ? o.equippedFrame : 'classic',
    achievements: achs,
    dailyGroundDay: isDay(o.dailyGroundDay) ? o.dailyGroundDay : '',
    dailyGroundCount: clamp(int(o.dailyGroundCount), 0, GROUND_SHOUT_DAILY),
    gallery,
  }
}

const cloneProfile = (p: ScreamProfile): ScreamProfile => ({
  ...p,
  unlockedTrails: [...p.unlockedTrails],
  unlockedFrames: [...p.unlockedFrames],
  achievements: [...p.achievements],
  gallery: p.gallery.map(r => ({...r})),
})

/** 多页签同开：累计数取大、解锁 / 成就取并集、明信片按编号合并取最近 6 张；装备与日期跟较新的一份。 */
function mergeProfile(a: ScreamProfile, b: ScreamProfile): ScreamProfile {
  const newer = a.lastRideDay >= b.lastRideDay ? a : b
  const ground = a.dailyGroundDay >= b.dailyGroundDay ? a : b
  const bySerial = new Map<string, PostcardRecord>()
  for (const r of [...b.gallery, ...a.gallery]) bySerial.set(r.serial, r)
  const gallery = [...bySerial.values()].sort((x, y) => y.at - x.at).slice(0, GALLERY_MAX)
  return {
    totalRides: Math.max(a.totalRides, b.totalRides),
    bestDb: Math.max(a.bestDb, b.bestDb),
    bestScore: Math.max(a.bestScore, b.bestScore),
    bestCombo: Math.max(a.bestCombo, b.bestCombo),
    streak: newer.streak,
    lastRideDay: newer.lastRideDay,
    unlockedTrails: uniq([...a.unlockedTrails, ...b.unlockedTrails]),
    equippedTrail: a.equippedTrail,
    unlockedFrames: uniq([...a.unlockedFrames, ...b.unlockedFrames]),
    equippedFrame: a.equippedFrame,
    achievements: uniq([...a.achievements, ...b.achievements]),
    dailyGroundDay: ground.dailyGroundDay,
    dailyGroundCount: ground.dailyGroundCount,
    gallery,
  }
}

/** 存储不可用时的内存兜底（本实例内有效）。 */
let memProfile: ScreamProfile = defaultProfile()

function readDisk(storage: LinkStorage | null): ScreamProfile | null {
  if (!storage) return null
  try {
    const raw = storage.getItem(MLD_SCREAM_META_KEY)
    return raw === null ? null : sanitizeProfile(JSON.parse(raw))
  } catch {
    return null
  }
}

export function loadProfile(storage: LinkStorage | null): ScreamProfile {
  const disk = readDisk(storage)
  memProfile = disk ? mergeProfile(disk, memProfile) : cloneProfile(memProfile)
  return cloneProfile(memProfile)
}

/** 写盘成功返回 true；没有存储或写抛错只记内存、返回 false。 */
export function saveProfile(storage: LinkStorage | null, profile: ScreamProfile): boolean {
  const clean = sanitizeProfile(profile)
  memProfile = cloneProfile(clean)
  if (!storage) return false
  try {
    storage.setItem(MLD_SCREAM_META_KEY, JSON.stringify(clean))
    return true
  } catch {
    return false
  }
}

export function resetProfile(storage: LinkStorage | null = null): ScreamProfile {
  memProfile = defaultProfile()
  try {
    storage?.removeItem?.(MLD_SCREAM_META_KEY)
  } catch {
    /* 删不掉也无妨：内存已归零，下次写盘覆盖 */
  }
  return cloneProfile(memProfile)
}

// ── 购买 / 解锁纯函数 ─────────────────────────────────────────────────────

export interface SpendResult {
  readonly ok: boolean
  readonly reason?: string
  readonly balance: number
}

/** 买断一款拖尾皮肤（已解锁不再扣券）；成功后顺手装上。成就免费解锁走 finish。 */
export function unlockTrail(profile: ScreamProfile, trailId: TrailId, link: GlolPlayLink): SpendResult {
  const skin = TRAIL_SKINS[trailId]
  if (!skin) return {ok: false, reason: 'unknown-trail', balance: link.balance()}
  if (profile.unlockedTrails.includes(trailId)) {
    profile.equippedTrail = trailId
    return {ok: false, reason: 'already-unlocked', balance: link.balance()}
  }
  if (skin.cost > 0) {
    const left = link.spendTickets(skin.cost, `mld.scream.trail.${trailId}`)
    if (left === null) return {ok: false, reason: 'insufficient', balance: link.balance()}
  }
  profile.unlockedTrails = uniq([...profile.unlockedTrails, trailId])
  profile.equippedTrail = trailId
  return {ok: true, balance: link.balance()}
}

/** 精修一张明信片（烫金 + 专属编号章），只改 gilded，不动战绩。 */
export function gildPostcard(profile: ScreamProfile, serial: string, link: GlolPlayLink): SpendResult {
  const card = profile.gallery.find(r => r.serial === serial)
  if (!card) return {ok: false, reason: 'not-found', balance: link.balance()}
  if (card.gilded) return {ok: false, reason: 'already-gilded', balance: link.balance()}
  const left = link.spendTickets(GILD_COST, `mld.scream.gild.${serial}`)
  if (left === null) return {ok: false, reason: 'insufficient', balance: link.balance()}
  profile.gallery = profile.gallery.map(r => (r.serial === serial ? {...r, gilded: true} : r))
  if (!profile.achievements.includes('scream.gild')) {
    profile.achievements = uniq([...profile.achievements, 'scream.gild'])
    link.achievement('scream.gild')
  }
  return {ok: true, balance: link.balance()}
}

export interface GroundShoutResult {
  /** 本次实发奖券（次数用尽为 0）。 */
  readonly awarded: number
  /** 今天还剩几次。 */
  readonly remaining: number
  readonly balance: number
}

/** 出口尖叫计每日助威：每天最多 5 次、每次 +2 奖券。跨天自动清零；调用方负责 saveProfile。 */
export function claimGroundShoutReward(profile: ScreamProfile, link: GlolPlayLink, dayStr: string): GroundShoutResult {
  const day = isDay(dayStr) ? dayStr : ''
  if (!day) return {awarded: 0, remaining: 0, balance: link.balance()}
  if (profile.dailyGroundDay !== day) {
    profile.dailyGroundDay = day
    profile.dailyGroundCount = 0
  }
  if (profile.dailyGroundCount >= GROUND_SHOUT_DAILY) {
    return {awarded: 0, remaining: 0, balance: link.balance()}
  }
  profile.dailyGroundCount += 1
  const balance = link.grantTickets(GROUND_SHOUT_REWARD, 'mld.scream.ground-shout')
  return {
    awarded: GROUND_SHOUT_REWARD,
    remaining: GROUND_SHOUT_DAILY - profile.dailyGroundCount,
    balance,
  }
}

// ── 局内事件与快照 ────────────────────────────────────────────────────────

export type ScreamJudge = 'perfect' | 'great' | 'boost' | 'miss'

export type ScreamEvent =
  | {readonly type: 'dropStart'; readonly t: number; readonly cycleT: number; readonly depthM: number}
  | {
      readonly type: 'starHit'
      readonly t: number
      readonly index: number
      readonly angle: number
      readonly auto: boolean
      readonly combo: number
      readonly gain: number
    }
  | {
      readonly type: 'apexOpen'
      readonly t: number
      readonly index: number
      readonly side: -1 | 1
      readonly peakT: number
      readonly windowS: number
    }
  | {readonly type: 'apexMiss'; readonly t: number; readonly index: number; readonly side: -1 | 1}
  | {
      readonly type: 'apexHit'
      readonly t: number
      readonly index: number
      readonly side: -1 | 1
      readonly judge: 'perfect' | 'great'
      readonly db: number
      readonly combo: number
      readonly apexHits: number
      readonly gain: number
    }
  | {readonly type: 'feverStart'; readonly t: number; readonly apexHits: number}
  | {
      readonly type: 'capturePhoto'
      readonly t: number
      readonly db: number
      readonly reason: 'first-perfect' | 'best-db'
    }
  | {readonly type: 'boost'; readonly t: number; readonly resonance: number; readonly gain: number}
  | {readonly type: 'tierUp'; readonly t: number; readonly tier: TicketTierId; readonly paid: number; readonly balance: number}

export interface SkyStar {
  readonly index: number
  /** 星环在摆动弧线上的角度（rad，正负两翼）。 */
  readonly angle: number
  readonly side: -1 | 1
  collected: boolean
  /** 视觉脉冲 0…1（摘到后亮起再衰）。 */
  pulse: number
}

export interface ApexWindow {
  readonly index: number
  readonly side: -1 | 1
  readonly peakT: number
  readonly startT: number
  readonly endT: number
  resolved: boolean
}

export interface ScreamSnapshot {
  readonly phase: ScreamPhase
  readonly cycleT: number
  readonly drop01: number
  readonly angle: number
  readonly speed01: number
  readonly gForce: number
  readonly weightless01: number
  readonly db: number
  readonly resonance: number
  readonly combo: number
  readonly score: number
  readonly fever: boolean
  readonly tier: TicketTierId
  readonly trail: TrailId
  readonly apexWindow: {readonly active: boolean; readonly progress01: number; readonly side: -1 | 1} | null
  readonly stars: readonly SkyStar[]
  readonly hits: number
  readonly totalApex: number
  readonly capturePulse: number
  readonly lastJudge: ScreamJudge | null
  /** 座环自转角（rad），给拖尾 / 星火朝向用。 */
  readonly spin: number
}

export interface RideSummary {
  readonly score: number
  /** 去掉档位倍率的本底分，评级与奖券都按它算（体验票也能冲 SSR）。 */
  readonly baseScore: number
  readonly maxDb: number
  readonly maxG: number
  readonly rank: ScreamRank
  readonly title: string
  readonly quote: string
  readonly rewardTickets: number
  readonly balance: number
  readonly stars: number
  readonly apexHits: number
  readonly totalApex: number
  readonly maxCombo: number
  readonly fever: boolean
  readonly night: boolean
  readonly tier: TicketTierId
  readonly trail: TrailId
  readonly frame: FrameId
  readonly streak: number
  readonly newTrails: readonly TrailId[]
  readonly newFrames: readonly FrameId[]
  readonly newAchievements: readonly ScreamAchievementId[]
  readonly postcard: PostcardRecord
}

export interface ScreamSessionOptions {
  readonly tier: TicketTierId
  readonly trail: TrailId
  readonly streak: number
  readonly night: boolean
  readonly slot: number
}

const todayStr = (): string => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
const prevDay = (day: string): string => {
  const ms = Date.parse(`${day}T00:00:00Z`)
  if (!Number.isFinite(ms)) return ''
  return new Date(ms - 86400000).toISOString().slice(0, 10)
}

const RANK_TITLE: Readonly<Record<ScreamRank, string>> = {
  SSR: '破空星潮 · 满园回声',
  SR: '桂花金星 · 摘星人',
  R: '浪尖共鸣 · 稳嗓客',
  N: '初试嗓子 · 入园人',
}

function quoteOf(rank: ScreamRank, db: number, stars: number, night: boolean): string {
  const where = night ? '灵湖夜场' : '兴安笑满天'
  const tail = '下一嗓子，轮到你。'
  if (rank === 'SSR') return `${where}「惊声尖叫」${db.toFixed(1)} dB 破空，${stars} 颗桂花金星全摘——这一嗓子，全园都听见了。${tail}`
  if (rank === 'SR') return `${where}「惊声尖叫」喊到 ${db.toFixed(1)} dB，摘了 ${stars} 颗桂花金星，差一嗓子就满园回声。${tail}`
  if (rank === 'R') return `${where}「惊声尖叫」${db.toFixed(1)} dB，压浪压住了，星还差几颗。${tail}`
  return `${where}「惊声尖叫」第一嗓子 ${db.toFixed(1)} dB，地板降下去那一下真的腿软。${tail}`
}

// ── 局内状态机 ────────────────────────────────────────────────────────────

export class ScreamSession {
  readonly slot: number
  readonly night: boolean
  readonly streak: number
  tier: TicketTierId
  trail: TrailId

  private paid: number
  private started = false
  private finished = false
  private summary: RideSummary | null = null
  private lastT = Number.NaN
  private cycleId = Number.NaN
  private dropFired = false
  private phys: ScreamPhysics = screamPhysicsAt(0)
  private drop01 = 0
  private spin = 0

  private resonance = 0
  private combo = 0
  private maxCombo = 0
  private score = 0
  private db = 86
  private maxDb = 0
  private maxG = 0
  private fever = false
  private apexHits = 0
  private totalApex = 0
  private apexSeq = 0
  private lastApexT = Number.NaN
  private window: ApexWindow | null = null
  private lastJudge: ScreamJudge | null = null
  private lastActionT = Number.NaN
  private lastPressT = Number.NaN
  private capturePhoto = false
  private capturePulse = 0
  private firstPerfectShot = false
  private pending: ScreamEvent[] = []
  private readonly stars: SkyStar[] = STAR_ANGLES.map((angle, index) => ({
    index,
    angle,
    side: sign(angle),
    collected: false,
    pulse: 0,
  }))

  constructor(opts: ScreamSessionOptions) {
    this.tier = isTier(opts.tier) ? opts.tier : 'standard'
    this.trail = isTrail(opts.trail) ? opts.trail : 'champagne'
    this.streak = clamp(int(opts.streak), 0, 3650)
    this.night = opts.night === true
    this.slot = int(opts.slot)
    // 入场券由宿主在开局前扣好，这里视为已付当前档，升级只补差价。
    this.paid = TICKET_TIERS[this.tier].cost
  }

  private get mult(): number {
    return TICKET_TIERS[this.tier].mult
  }

  private get feverMult(): number {
    return this.fever ? 1.6 : 1
  }

  private get streakMult(): number {
    return 1 + Math.min(this.streak, 7) * 0.02
  }

  private get tierDbBonus(): number {
    return this.tier === 'firework' ? 6 : this.tier === 'vip' ? 3.5 : 0
  }

  /** prep 段升档：只补差价，扣券失败什么都不改。 */
  upgradeTier(tier: TicketTierId, link: GlolPlayLink): SpendResult {
    if (this.finished) return {ok: false, reason: 'finished', balance: link.balance()}
    if (!isTier(tier)) return {ok: false, reason: 'unknown-tier', balance: link.balance()}
    if (this.started && this.phys.phase !== 'prep') return {ok: false, reason: 'only-prep', balance: link.balance()}
    if (tier === this.tier) return {ok: false, reason: 'same-tier', balance: link.balance()}
    const target = TICKET_TIERS[tier]
    if (target.cost < TICKET_TIERS[this.tier].cost) return {ok: false, reason: 'no-downgrade', balance: link.balance()}
    const diff = Math.max(0, target.cost - this.paid)
    if (diff > 0) {
      const left = link.spendTickets(diff, `mld.scream.tier.${tier}`)
      if (left === null) return {ok: false, reason: 'insufficient', balance: link.balance()}
      this.paid += diff
    }
    this.tier = tier
    const at = Number.isFinite(this.lastT) ? this.lastT : 0
    this.pending.push({type: 'tierUp', t: at, tier, paid: diff, balance: link.balance()})
    return {ok: true, balance: link.balance()}
  }

  /** 主循环每帧交进来：dt 秒、世界时钟 t 秒、摇杆 / 按键横纵输入（-1…1）。 */
  step(dt: number, t: number, axisX: number, axisY: number): ScreamEvent[] {
    const events: ScreamEvent[] = []
    if (!Number.isFinite(t) || this.finished) return events
    const step = Number.isFinite(dt) && dt > 0 ? Math.min(dt, 0.25) : 0
    if (step <= 0) return events
    if (Number.isFinite(this.lastT) && t < this.lastT - 1e-6) {
      // 时钟回拨（回放 seek）：只重新对表，不补发事件。
      this.lastT = t
      return events
    }
    this.started = true
    this.lastT = t
    if (this.pending.length > 0) events.push(...this.pending.splice(0, this.pending.length))

    const phys = screamPhysicsAt(t)
    this.phys = phys
    this.drop01 = hydraulicDrop(t)
    this.spin = screamSwingSpin(t)
    const cycleId = Math.floor(t / SCREAM_CYCLE_S)
    if (cycleId !== this.cycleId) {
      this.cycleId = cycleId
      this.dropFired = false
    }
    const D = SCREAM_DROP
    if (!this.dropFired && phys.cycleT >= D.downAt && phys.cycleT < D.downEnd) {
      this.dropFired = true
      events.push({type: 'dropStart', t, cycleT: phys.cycleT, depthM: D.depthM})
    }

    const ax = clamp(num(axisX), -1, 1)
    const ay = clamp(num(axisY), -1, 1)
    this.updateResonance(step, phys, ax, ay)
    this.score += step * (5 + 24 * this.resonance) * this.mult * this.feverMult * this.streakMult
    this.sweepStars(t, phys, ax, events)
    this.updateApex(t, phys, events)

    // 环境尖叫底噪封顶 112 dB，破空那一嗓子（102–133.5 dB）才是峰值；尖峰按 18 dB/s 回落。
    const ambient = clamp(
      84 +
        18 * phys.speed01 +
        10 * this.resonance +
        Math.min(this.combo, 12) * 0.5 +
        (this.fever ? 3 : 0) +
        this.tierDbBonus * 0.4,
      80,
      112,
    )
    this.db = clamp(Math.max(ambient, this.db - step * 18), 80, SCREAM_DB_MAX)
    this.maxDb = Math.max(this.maxDb, this.db)
    this.maxG = Math.max(this.maxG, phys.gForce)
    this.capturePulse = Math.max(0, this.capturePulse - step / 0.9)
    for (const s of this.stars) s.pulse = Math.max(0, s.pulse - step / 0.6)
    return events
  }

  private updateResonance(dt: number, phys: ScreamPhysics, ax: number, ay: number): void {
    const dir = Math.abs(phys.omega) > 0.04 ? Math.sign(phys.omega) : 0
    // 极值附近角速度过零：共振保持，不让玩家在失重那一拍被清零。
    const push = dir === 0 ? this.resonance : Math.abs(ax) > 0.12 ? clamp01(ax * dir) : 0
    const target = clamp01(Math.max(push, this.resonance * 0.5) + Math.max(0, ay) * 0.12)
    const tau = target > this.resonance ? 0.22 : 0.85
    this.resonance = clamp01(this.resonance + (target - this.resonance) * (1 - Math.exp(-dt / tau)))
  }

  private collectStar(t: number, star: SkyStar, auto: boolean, events: ScreamEvent[], bonus = 1): void {
    star.collected = true
    star.pulse = 1
    this.combo += 1
    this.maxCombo = Math.max(this.maxCombo, this.combo)
    const gain = Math.round((55 + 32 * this.combo) * this.mult * this.feverMult * bonus)
    this.score += gain
    events.push({type: 'starHit', t, index: star.index, angle: star.angle, auto, combo: this.combo, gain})
  }

  private sweepStars(t: number, phys: ScreamPhysics, ax: number, events: ScreamEvent[]): void {
    const withInput = Math.abs(ax) > 0.15 && Math.sign(ax) === Math.sign(phys.omega)
    const justPressed = Number.isFinite(this.lastPressT) && t - this.lastPressT <= 0.35 && t >= this.lastPressT
    for (const s of this.stars) {
      if (s.collected) continue
      const d = Math.abs(phys.angle - s.angle)
      if (d <= STAR_AUTO_RAD) this.collectStar(t, s, true, events)
      else if (d <= STAR_SWEEP_RAD && (withInput || justPressed)) this.collectStar(t, s, false, events)
    }
  }

  private updateApex(t: number, phys: ScreamPhysics, events: ScreamEvent[]): void {
    const w = this.window
    if (w && t > w.endT) {
      if (!w.resolved) {
        this.lastJudge = 'miss'
        events.push({type: 'apexMiss', t, index: w.index, side: w.side})
      }
      this.window = null
    }
    if (this.window) return
    const highBuild = phys.phase === 'build' && phys.cycleT >= APEX_BUILD_FROM_S
    if (phys.phase !== 'climax' && !highBuild) return
    if (Math.abs(phys.angle) < APEX_ANGLE_RAD || Math.abs(phys.omega) > APEX_OMEGA_RAD) return
    if (Number.isFinite(this.lastApexT) && t - this.lastApexT < APEX_GAP_S) return
    const alpha = swingAlpha(t)
    const lead = Math.abs(alpha) > 1e-4 ? clamp(-phys.omega / alpha, 0, 0.8) : 0
    const peakT = t + lead
    this.apexSeq += 1
    this.totalApex += 1
    this.lastApexT = peakT
    this.window = {
      index: this.apexSeq,
      side: sign(phys.angle),
      peakT,
      startT: peakT - APEX_WINDOW_S / 2,
      endT: peakT + APEX_WINDOW_S / 2,
      resolved: false,
    }
    events.push({
      type: 'apexOpen',
      t,
      index: this.apexSeq,
      side: this.window.side,
      peakT,
      windowS: APEX_WINDOW_S,
    })
  }

  /** F / 空格 / 触屏大按钮：破空窗内判 perfect / great，近星环主动甩手摘星，否则轻助威波（不罚分）。 */
  pressAction(t: number): ScreamEvent[] {
    const events: ScreamEvent[] = []
    if (!Number.isFinite(t) || this.finished) return events
    this.lastPressT = t
    const w = this.window
    if (w && !w.resolved && t >= w.startT && t <= w.endT) {
      const center = (w.startT + w.endT) / 2
      const dist = Math.min(Math.abs(t - w.peakT), Math.abs(t - center))
      const judge: 'perfect' | 'great' = dist <= APEX_PERFECT_S ? 'perfect' : 'great'
      w.resolved = true
      this.lastJudge = judge
      this.lastActionT = t
      this.combo += 1
      this.maxCombo = Math.max(this.maxCombo, this.combo)
      this.apexHits += 1
      const db = this.apexDb(judge)
      const prevMaxDb = this.maxDb
      this.maxDb = Math.max(this.maxDb, db)
      this.db = Math.max(this.db, db)
      const gain = Math.round(
        (judge === 'perfect' ? 420 : 250) * this.mult * this.feverMult * (1 + 0.05 * Math.min(this.combo, 12)),
      )
      this.score += gain
      events.push({
        type: 'apexHit',
        t,
        index: w.index,
        side: w.side,
        judge,
        db,
        combo: this.combo,
        apexHits: this.apexHits,
        gain,
      })
      if (!this.firstPerfectShot && judge === 'perfect') {
        this.firstPerfectShot = true
        this.fireCapture(t, db, 'first-perfect', events)
      } else if (db > prevMaxDb) {
        this.fireCapture(t, db, 'best-db', events)
      }
      if (!this.fever && this.apexHits >= FEVER_HITS) {
        this.fever = true
        events.push({type: 'feverStart', t, apexHits: this.apexHits})
      }
      return events
    }
    let nearest: SkyStar | null = null
    let best = STAR_REACH_RAD
    for (const s of this.stars) {
      if (s.collected) continue
      const d = Math.abs(this.phys.angle - s.angle)
      if (d <= best) {
        best = d
        nearest = s
      }
    }
    if (nearest) {
      this.lastActionT = t
      this.collectStar(t, nearest, false, events, 1.2)
      return events
    }
    if (Number.isFinite(this.lastActionT) && t - this.lastActionT < BOOST_COOLDOWN_S) return events
    this.lastActionT = t
    this.lastJudge = 'boost'
    this.resonance = clamp01(this.resonance + BOOST_RESONANCE)
    const gain = Math.round(6 * this.mult)
    this.score += gain
    events.push({type: 'boost', t, resonance: this.resonance, gain})
    return events
  }

  private apexDb(judge: 'perfect' | 'great'): number {
    const base = judge === 'perfect' ? 118 : 110
    const db =
      base +
      6 * this.resonance +
      Math.min(this.combo, 12) * 0.55 +
      this.tierDbBonus +
      Math.min(this.streak, 7) * 0.35 +
      (this.fever ? 3 : 0) +
      (this.night ? 1.2 : 0)
    return clamp(db, SCREAM_DB_MIN, SCREAM_DB_MAX)
  }

  private fireCapture(t: number, db: number, reason: 'first-perfect' | 'best-db', events: ScreamEvent[]): void {
    this.capturePhoto = true
    this.capturePulse = 1
    events.push({type: 'capturePhoto', t, db, reason})
  }

  /** 结算：发奖券、推进 streak 与成就、生成明信片写进 profile 并落盘。重复调用返回同一份，不重复发奖。 */
  finish(profile: ScreamProfile, link: GlolPlayLink, storage: LinkStorage | null, dayStr: string = todayStr()): RideSummary {
    if (this.summary) return this.summary
    this.finished = true
    const day = isDay(dayStr) ? dayStr : todayStr()
    const score = Math.max(0, Math.round(this.score))
    const baseScore = Math.max(0, Math.round(score / this.mult))
    const stars = this.stars.filter(s => s.collected).length
    const rank = rankOf(baseScore, this.apexHits)
    const fever = this.fever
    const title = titleOf(rank, fever, this.night, this.apexHits, this.totalApex)
    const maxDb = Math.round(this.maxDb * 10) / 10
    const maxG = Math.round(this.maxG * 100) / 100
    const quote = quoteOf(rank, maxDb, stars, this.night)
    const rankBonus = rank === 'SSR' ? 3 : rank === 'SR' ? 2 : rank === 'R' ? 1 : 0
    const rawTickets =
      1 + Math.floor(baseScore / 1200) + Math.floor(stars / 2) + Math.floor(this.apexHits / 2) + rankBonus + (fever ? 2 : 0) + (this.night ? 1 : 0)
    const rewardTickets = clamp(Math.round(rawTickets * TICKET_TIERS[this.tier].mult), 1, 60)
    const balance = link.grantTickets(rewardTickets, 'mld.scream.ride')

    profile.totalRides += 1
    profile.bestDb = Math.max(profile.bestDb, maxDb)
    profile.bestScore = Math.max(profile.bestScore, score)
    profile.bestCombo = Math.max(profile.bestCombo, this.maxCombo)
    profile.streak =
      profile.lastRideDay === day ? Math.max(1, profile.streak) : profile.lastRideDay === prevDay(day) ? profile.streak + 1 : 1
    profile.lastRideDay = day

    const earned: ScreamAchievementId[] = ['scream.first']
    if (profile.totalRides >= 3) earned.push('scream.regular')
    if (stars >= this.stars.length) earned.push('scream.stars6')
    if (maxDb >= 125) earned.push('scream.db125')
    if (this.maxCombo >= 8) earned.push('scream.combo8')
    if (rank === 'SSR') earned.push('scream.ssr')
    if (fever) earned.push('scream.fever')
    if (profile.streak >= 5) earned.push('scream.streak5')
    if (fever && this.night) earned.push('scream.nightfever')
    if (this.tier !== 'standard') earned.push('scream.vip')
    if (this.tier === 'firework') earned.push('scream.firework')

    const newAchievements: ScreamAchievementId[] = []
    for (const id of uniq(earned)) {
      if (profile.achievements.includes(id)) continue
      profile.achievements = uniq([...profile.achievements, id])
      link.achievement(id)
      newAchievements.push(id)
    }

    const newTrails: TrailId[] = []
    for (const id of TRAIL_IDS) {
      const ach = TRAIL_SKINS[id].unlockAch
      if (!ach || profile.unlockedTrails.includes(id) || !profile.achievements.includes(ach)) continue
      profile.unlockedTrails = uniq([...profile.unlockedTrails, id])
      newTrails.push(id)
    }
    const newFrames: FrameId[] = []
    for (const id of FRAME_IDS) {
      const ach = FRAME_STYLES[id].unlockAch
      if (!ach || profile.unlockedFrames.includes(id) || !profile.achievements.includes(ach)) continue
      profile.unlockedFrames = uniq([...profile.unlockedFrames, id])
      newFrames.push(id)
    }
    const tierFrame = TICKET_TIERS[this.tier].frame
    const frame = profile.unlockedFrames.includes(tierFrame) ? tierFrame : profile.equippedFrame
    const colors = TRAIL_SKINS[this.trail].colors
    const postcard: PostcardRecord = {
      serial: `SC-${day.replace(/-/g, '')}-${String(profile.totalRides).padStart(4, '0')}`,
      day,
      at: Date.now(),
      tier: this.tier,
      trail: this.trail,
      frame,
      palette: [colors[0], colors[1], colors[2]],
      score,
      maxDb,
      maxG,
      combo: this.maxCombo,
      stars,
      apexHits: this.apexHits,
      rank,
      title,
      quote,
      night: this.night,
      gilded: false,
    }
    profile.gallery = [postcard, ...profile.gallery.filter(r => r.serial !== postcard.serial)].slice(0, GALLERY_MAX)
    if (profile.gallery.length >= GALLERY_MAX && !profile.achievements.includes('scream.gallery6')) {
      profile.achievements = uniq([...profile.achievements, 'scream.gallery6'])
      link.achievement('scream.gallery6')
      newAchievements.push('scream.gallery6')
    }
    saveProfile(storage, profile)

    this.summary = {
      score,
      baseScore,
      maxDb,
      maxG,
      rank,
      title,
      quote,
      rewardTickets,
      balance,
      stars,
      apexHits: this.apexHits,
      totalApex: this.totalApex,
      maxCombo: this.maxCombo,
      fever,
      night: this.night,
      tier: this.tier,
      trail: this.trail,
      frame,
      streak: profile.streak,
      newTrails,
      newFrames,
      newAchievements,
      postcard,
    }
    return this.summary
  }

  snapshot(): ScreamSnapshot {
    const w = this.window
    const t = Number.isFinite(this.lastT) ? this.lastT : 0
    return {
      phase: this.phys.phase,
      cycleT: this.phys.cycleT,
      drop01: this.drop01,
      angle: this.phys.angle,
      speed01: this.phys.speed01,
      gForce: this.phys.gForce,
      weightless01: this.phys.weightless01,
      db: this.db,
      resonance: this.resonance,
      combo: this.combo,
      score: Math.round(this.score),
      fever: this.fever,
      tier: this.tier,
      trail: this.trail,
      apexWindow: w
        ? {active: t >= w.startT && t <= w.endT && !w.resolved, progress01: clamp01((t - w.startT) / APEX_WINDOW_S), side: w.side}
        : null,
      stars: this.stars.map(s => ({...s})),
      hits: this.apexHits,
      totalApex: this.totalApex,
      capturePulse: this.capturePulse,
      lastJudge: this.lastJudge,
      spin: this.spin,
    }
  }

  /** 宿主取「这一局是否已触发拍照」用（capturePulse 会衰减，这个标志不会）。 */
  get photoCaptured(): boolean {
    return this.capturePhoto
  }
}

function rankOf(baseScore: number, apexHits: number): ScreamRank {
  if (baseScore >= 4000 && apexHits >= FEVER_HITS) return 'SSR'
  if (baseScore >= 2600 || apexHits >= FEVER_HITS) return 'SR'
  if (baseScore >= 1300) return 'R'
  return 'N'
}

function titleOf(rank: ScreamRank, fever: boolean, night: boolean, apexHits: number, totalApex: number): string {
  if (totalApex > 0 && apexHits >= totalApex && apexHits >= FEVER_HITS) return '零失误 · 破空之王'
  if (fever && night) return '夜啸星潮 · 全园共鸣'
  return RANK_TITLE[rank]
}