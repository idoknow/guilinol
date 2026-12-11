/**
 * 蹦极跳 `pacific.bungee` V2 玩法核心（L0 · 纯逻辑，零 THREE / DOM，Node 可直接单测）。
 *
 * - createBungeeSession：5 幕跳跃状态机（绝壁脉搏 → 极速下坠穿环 → 蜻蜓点水 → 高G双回弹 → 回收艇凯旋），
 *   固定步长由宿主给定，随机全部走 seed 确定性流（可复现，零裸随机调用）。
 * - createBungeeProfile：持久化勇者档案（存储键 mld.bungee.v3.profile，存储可注入便于单测），
 *   管段位 / 尾焰 / 海报版式 / 图鉴 / 每日特训 / 英雄榜，返券一律经 GlolPlayLink。
 */
import {
  BUNGEE_ALBUM,
  BUNGEE_FRAMES,
  BUNGEE_RANKS,
  BUNGEE_RIVALS,
  BUNGEE_TRAILS,
  bungeeTier,
  type BungeeFrameId,
  type BungeeTierId,
  type BungeeTrailId,
} from './constants.ts'
import type { GlolPlayLink } from '../../play/glol-link.ts'

const TAU = Math.PI * 2
const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v))
const smooth = (x: number): number => {
  const u = clamp(x, 0, 1)
  return u * u * (3 - 2 * u)
}

/** mulberry32 确定性随机流（同 seed 同局，可回放）。 */
function seededRandom(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

// ── 战绩 / 评级 ────────────────────────────────────────────────────────────

export type BungeeGrade = 'B' | 'A' | 'S' | 'SS' | 'SSS'
const GRADES: readonly BungeeGrade[] = ['B', 'A', 'S', 'SS', 'SSS']
const GRADE_AT: readonly number[] = [0, 1800, 3400, 5000, 6400]
const GRADE_TICKETS: readonly number[] = [1, 2, 3, 4, 5]

function gradeIndexOf(score: number): number {
  let i = 0
  for (let g = 1; g < GRADE_AT.length; g++) if (score >= GRADE_AT[g]) i = g
  return i
}
export function bungeeGrade(score: number): BungeeGrade {
  return GRADES[gradeIndexOf(score)]
}

export interface BungeeRunSummary {
  readonly score: number
  readonly grade: BungeeGrade
  /** 贴水距离（m，厘米级）。 */
  readonly clearanceM: number
  readonly peakG: number
  readonly ringsHit: number
  readonly maxCombo: number
  readonly stuntsDone: number
  readonly tier: BungeeTierId
  readonly night: boolean
  readonly ticketsWon: number
  readonly netProfit: number
  readonly title: string
  readonly serialNo: string
}

// ── 5 幕跳跃状态机 ─────────────────────────────────────────────────────────

export type BungeePhase = 'ledge' | 'dive' | 'kiss' | 'rebound' | 'skiff'

export type BungeeEvent =
  | { readonly type: 'leap'; readonly grade: 'perfect' | 'good' | 'auto'; readonly score: number }
  | { readonly type: 'ring'; readonly index: number; readonly combo: number; readonly score: number }
  | { readonly type: 'water-kiss'; readonly clearanceM: number; readonly perfect: boolean; readonly score: number }
  | { readonly type: 'stunt'; readonly count: number; readonly name: string; readonly score: number }
  | { readonly type: 'orb'; readonly index: number }
  | { readonly type: 'firework' }
  | { readonly type: 'phase'; readonly phase: BungeePhase }
  | { readonly type: 'done' }

export interface BungeeSessionOpts {
  readonly tier: BungeeTierId
  readonly seed: number
  /** 挂点离水面落差（m，dropAnchorWorld 给出）。 */
  readonly dropHeightM: number
  readonly night: boolean
  /** 入场时连跳热度 0..5。 */
  readonly streak: number
  readonly paidCost: number
  readonly slot: number
}

export interface RingState {
  readonly x: number
  readonly z: number
  readonly depthM: number
  readonly hit: boolean
}
export interface OrbState {
  readonly x: number
  readonly z: number
  readonly depthM: number
  readonly taken: boolean
}

export interface BungeeState {
  readonly phase: BungeePhase
  readonly runT: number
  readonly depthM: number
  readonly altitudeM: number
  readonly speedMps: number
  readonly gForce: number
  readonly latX: number
  readonly latZ: number
  readonly flipAngle: number
  readonly rollAngle: number
  readonly tension: number
  readonly pulsePos: number
  readonly inPulseSweet: boolean
  readonly waterWindow: boolean
  readonly waterSweet: number
  readonly stuntWindow: boolean
  readonly freezeLeft: number
  readonly skiffU: number
  readonly rings: readonly RingState[]
  readonly orbs: readonly OrbState[]
  readonly score: number
  readonly combo: number
  readonly maxCombo: number
  readonly ringsHit: number
  readonly stuntsDone: number
  readonly clearanceM: number
  readonly waterKissed: boolean
  readonly grade: BungeeGrade
}

export interface BungeeSession {
  step(dt: number, axisX: number, axisY: number): BungeeEvent[]
  /** F 键 / 触屏主按钮：按当前幕路由（起跳 / 点水 / 特技）。 */
  triggerAction(): boolean
  state(): BungeeState
  finalize(): BungeeRunSummary
}

const LEDGE_MAX = 3.0
const DIVE_S = 3.8
const KISS_HALF = 0.45
const REBOUND_S = 8.2
const RUN_END = 24.5
const PULSE_HALF_S = 0.75
const SWEET_LO = 0.42
const SWEET_HI = 0.58
const SAFE_RADIUS = 2.45
const RING_RADIUS = 1.45
const RING_FRACS: readonly number[] = [0.16, 0.32, 0.48, 0.64, 0.8]
/** 回弹深度比例关键帧（波峰 0.36 / 0.54，两次 stunt 窗各 1.6 s）。 */
const REBOUND_KEYS: readonly (readonly [number, number])[] = [[0, 1], [0.22, 0.36], [0.44, 0.88], [0.62, 0.54], [0.82, 0.8], [1, 0.74]]
const STUNT_NAMES: readonly string[] = ['360° 云端翻腾', '南洋凤凰展翅']
const STUNT_CENTERS: readonly number[] = [0.22, 0.62]
const STUNT_HALF_V = 0.8 / REBOUND_S

function reboundFrac(v: number): number {
  const u = clamp(v, 0, 1)
  for (let i = 1; i < REBOUND_KEYS.length; i++) {
    const [t1, f1] = REBOUND_KEYS[i]
    if (u <= t1) {
      const [t0, f0] = REBOUND_KEYS[i - 1]
      return f0 + (f1 - f0) * smooth((u - t0) / (t1 - t0))
    }
  }
  return REBOUND_KEYS[REBOUND_KEYS.length - 1][1]
}

/** 下坠深度比例：前 55% 重力加速（占 72% 深度），后 45% 绳拉减速到 0 速触底。 */
function diveFrac(u: number): number {
  const t = clamp(u, 0, 1)
  if (t < 0.55) return 0.72 * (t / 0.55) ** 2
  const w = (t - 0.55) / 0.45
  return 0.72 + 0.28 * (1 - (1 - w) ** 2)
}

export function createBungeeSession(opts: BungeeSessionOpts): BungeeSession {
  const tier = bungeeTier(opts.tier)
  const rand = seededRandom(opts.seed)
  const safeClear = Math.max(1.6, tier.waterClearMinM + 1.4)

  // 火环 / 金贝确定性布点
  const ringBase = RING_FRACS.map(frac => ({
    frac,
    bx: (rand() * 2 - 1) * 1.55,
    bz: (rand() * 2 - 1) * 1.55,
    ph: rand() * TAU,
    hit: false,
  }))
  const orbBase = Array.from({ length: 6 }, () => ({
    frac: 0.4 + rand() * 0.45,
    x: (rand() * 2 - 1) * 2.0,
    z: (rand() * 2 - 1) * 2.0,
    taken: false,
  }))

  let runT = 0
  let phase: BungeePhase = 'ledge'
  let jumpAt = LEDGE_MAX + 0.35
  let leapDone = false
  let score = 0
  let combo = 0
  let maxCombo = 0
  let ringsHit = 0
  let stuntsDone = 0
  let stuntAnimT = -1
  let stuntKind = 0
  let waterKissed = false
  let kissResolved = false
  let achievedClear = safeClear
  let targetClear = safeClear
  let curClear = safeClear
  let freezeLeft = 0
  let latX = 0
  let latZ = 0
  let latVX = 0
  let latVZ = 0
  let depthM = 0
  let prevDepth = 0
  let speed = 0
  let prevSpeedSigned = 0
  let gForce = 0
  let peakG = 0
  let fireworkTimer = 0
  let doneSent = false
  let summary: BungeeRunSummary | null = null
  // triggerAction 在 step 之外被按：事件先挂起，下一次 step 随帧抛出
  let pendingLeap: BungeeEvent | null = null
  let pendingKiss: BungeeEvent | null = null
  let pendingStunt: BungeeEvent | null = null

  const pulseOffset = opts.slot * 0.25
  const bottomT = (): number => jumpAt + DIVE_S
  const kissEnd = (): number => bottomT() + KISS_HALF
  const reboundEnd = (): number => kissEnd() + REBOUND_S
  const maxDepth = (): number => Math.max(1, opts.dropHeightM - curClear)

  const pulsePos = (): number => {
    const ph = ((runT + pulseOffset) / PULSE_HALF_S) % 2
    return ph < 1 ? ph : 2 - ph
  }
  const inSweet = (): boolean => {
    const p = pulsePos()
    return p >= SWEET_LO && p <= SWEET_HI
  }

  const ringXZ = (i: number): [number, number] => {
    const r = ringBase[i]
    const amp = tier.ringMoveAmp
    return [r.bx + Math.sin(runT * 0.7 + r.ph) * amp, r.bz + Math.cos(runT * 0.55 + r.ph * 1.3) * amp * 0.8]
  }

  const phaseAt = (t: number): BungeePhase => {
    if (t < jumpAt) return 'ledge'
    if (t < bottomT() - KISS_HALF) return 'dive'
    if (t <= kissEnd()) return 'kiss'
    if (t <= reboundEnd()) return 'rebound'
    return 'skiff'
  }

  const depthAt = (t: number): number => {
    const md = maxDepth()
    if (t < jumpAt) return 0
    if (t <= kissEnd()) return md * diveFrac((t - jumpAt) / DIVE_S)
    if (t <= reboundEnd()) return md * reboundFrac((t - kissEnd()) / REBOUND_S)
    const w = clamp((t - reboundEnd()) / Math.max(0.1, RUN_END - reboundEnd()), 0, 1)
    return md * (0.74 + 0.26 * smooth(w / 0.4)) + (opts.dropHeightM - md) * smooth(w / 0.4)
  }

  const stuntWindowNow = (): boolean => {
    if (phase !== 'rebound' || stuntsDone >= 2) return false
    const v = (runT - kissEnd()) / REBOUND_S
    const idx = stuntsDone
    return Math.abs(v - STUNT_CENTERS[idx]) <= STUNT_HALF_V
  }

  const doLeap = (g: 'perfect' | 'good' | 'auto', delay: number): BungeeEvent => {
    leapDone = true
    jumpAt = runT + delay
    const pts = g === 'perfect' ? 500 : g === 'good' ? 220 : 100
    score += pts
    return { type: 'leap', grade: g, score: pts }
  }

  const resolveKiss = (): void => {
    kissResolved = true
    if (!waterKissed) {
      achievedClear = safeClear
      targetClear = safeClear
    }
  }

  const stuntRoll = (): number => {
    if (stuntAnimT < 0) return 0
    const u = clamp(1 - stuntAnimT / 1.4, 0, 1)
    if (stuntKind === 0) return TAU * smooth(u)
    return 0.85 * Math.sin(Math.PI * u)
  }

  const flipAngle = (): number => {
    if (phase === 'ledge') return 0
    if (phase === 'dive' || phase === 'kiss') return Math.PI * smooth((runT - jumpAt) / 0.9)
    if (phase === 'rebound') return Math.PI * (1 - smooth((runT - kissEnd()) / (REBOUND_S * 0.5)))
    return 0
  }

  const tensionNow = (): number => {
    if (phase === 'ledge') return 0.15
    if (phase === 'dive' || phase === 'kiss') return smooth(((runT - jumpAt) / DIVE_S - 0.45) / 0.55)
    if (phase === 'rebound') return clamp(0.7 + 0.3 * Math.sin(((runT - kissEnd()) / REBOUND_S) * Math.PI * 4), 0, 1)
    return 0.15 * (1 - smooth((runT - reboundEnd()) / 1.2))
  }

  const provisionalGrade = (): BungeeGrade => bungeeGrade(score)

  const titleFor = (g: BungeeGrade, clear: number): string => {
    if (g === 'SSS') return '天降战神'
    if (waterKissed && clear <= 0.3) return '贴水传说'
    if (ringsHit >= 5) return '穿环宗师'
    if (g === 'SS' || g === 'S') return '南洋飞鹰'
    if (g === 'A') return '破风行者'
    return '云端跃客'
  }

  return {
    triggerAction(): boolean {
      if (runT >= RUN_END) return false
      if (phase === 'ledge' && !leapDone) {
        const sweet = inSweet()
        pendingLeap = doLeap(sweet ? 'perfect' : 'good', sweet ? 0.35 : 0.55)
        return true
      }
      if ((phase === 'dive' || phase === 'kiss') && !kissResolved && !waterKissed) {
        const err = Math.abs(runT - bottomT())
        if (err > KISS_HALF) return false
        waterKissed = true
        const e = clamp(err / KISS_HALF, 0, 1)
        achievedClear = tier.waterClearMinM + e * 1.15
        targetClear = achievedClear
        const perfect = e <= 0.18
        const pts = Math.round(1400 - e * 800)
        score += pts
        freezeLeft = 0.35
        pendingKiss = { type: 'water-kiss', clearanceM: achievedClear, perfect, score: pts }
        return true
      }
      if (phase === 'rebound' && stuntWindowNow()) {
        stuntKind = stuntsDone
        stuntsDone++
        stuntAnimT = 1.4
        score += 450
        pendingStunt = { type: 'stunt', count: stuntsDone, name: STUNT_NAMES[stuntKind], score: 450 }
        return true
      }
      return false
    },

    step(dt: number, axisX: number, axisY: number): BungeeEvent[] {
      const events: BungeeEvent[] = []
      if (runT >= RUN_END) {
        if (!doneSent) {
          doneSent = true
          events.push({ type: 'done' })
        }
        return events
      }
      const h = clamp(dt, 0, 0.1)
      const prevPhase = phase
      runT = Math.min(RUN_END, runT + h)

      // 绝壁脉搏超时自动起跳
      if (phase === 'ledge' && !leapDone && runT >= LEDGE_MAX) events.push(doLeap('auto', 0.35))

      phase = phaseAt(runT)
      if (phase !== prevPhase) events.push({ type: 'phase', phase })

      // 点水窗口关闭：未按 F 则安全回弹
      if (!kissResolved && runT > kissEnd()) resolveKiss()
      if (pendingLeap) {
        events.push(pendingLeap)
        pendingLeap = null
      }
      if (pendingKiss) {
        events.push(pendingKiss)
        pendingKiss = null
      }
      if (pendingStunt) {
        events.push(pendingStunt)
        pendingStunt = null
      }

      // 贴水距离平滑逼近（避免深度曲线跳变）
      curClear += (targetClear - curClear) * Math.min(1, h * 8)

      // 横向二阶平滑操控（安全圆柱内）
      const tx = clamp(axisX, -1, 1) * SAFE_RADIUS
      const tz = clamp(axisY, -1, 1) * SAFE_RADIUS
      const spring = 26
      const damp = 9.5
      latVX += ((tx - latX) * spring - latVX * damp) * h
      latVZ += ((tz - latZ) * spring - latVZ * damp) * h
      latX += latVX * h
      latZ += latVZ * h
      const rad = Math.hypot(latX, latZ)
      if (rad > SAFE_RADIUS) {
        latX *= SAFE_RADIUS / rad
        latZ *= SAFE_RADIUS / rad
      }

      // 深度 / 速度 / 过载
      prevDepth = depthM
      depthM = depthAt(runT)
      const vSigned = h > 0 ? (depthM - prevDepth) / h : 0
      speed = Math.abs(vSigned)
      const aUp = h > 0 ? -(vSigned - prevSpeedSigned) / h : 0
      prevSpeedSigned = vSigned
      const gTarget = clamp((aUp + 9.8) / 9.8, 0, 4.5)
      gForce += (gTarget - gForce) * Math.min(1, h * 10)
      peakG = Math.max(peakG, gForce)

      // 穿环判定（深度跨越 + 水平距离）
      if (phase === 'dive' || phase === 'kiss') {
        for (let i = 0; i < ringBase.length; i++) {
          const r = ringBase[i]
          if (r.hit) continue
          const rd = r.frac * maxDepth()
          if (prevDepth < rd && depthM >= rd) {
            const [rx, rz] = ringXZ(i)
            if (Math.hypot(latX - rx, latZ - rz) <= RING_RADIUS) {
              r.hit = true
              combo++
              maxCombo = Math.max(maxCombo, combo)
              ringsHit++
              const pts = 260 * combo
              score += pts
              events.push({ type: 'ring', index: i, combo, score: pts })
            } else {
              combo = 0
            }
          }
        }
      }

      // 回弹金贝吸取
      if (phase === 'rebound') {
        for (let i = 0; i < orbBase.length; i++) {
          const o = orbBase[i]
          if (o.taken) continue
          if (Math.abs(depthM - o.frac * maxDepth()) < 1.3 && Math.hypot(latX - o.x, latZ - o.z) < 1.7) {
            o.taken = true
            score += 120
            events.push({ type: 'orb', index: i })
          }
        }
      }

      // 特技翻滚动画 countdown
      if (stuntAnimT >= 0) {
        stuntAnimT -= h
        if (stuntAnimT < 0) stuntAnimT = -1
      }
      if (freezeLeft > 0) freezeLeft = Math.max(0, freezeLeft - h)

      // 礼花：至尊档回弹起全程，其余 S 级以上凯旋段
      const showFire = tier.vipShow ? phase === 'rebound' || phase === 'skiff' : phase === 'skiff' && gradeIndexOf(score) >= 2
      if (showFire) {
        fireworkTimer += h
        if (fireworkTimer >= 1.4) {
          fireworkTimer -= 1.4
          events.push({ type: 'firework' })
        }
      } else {
        fireworkTimer = 0
      }

      if (runT >= RUN_END && !doneSent) {
        doneSent = true
        events.push({ type: 'done' })
      }
      return events
    },

    state(): BungeeState {
      const waterWin = !kissResolved && runT >= bottomT() - 0.75 && runT <= kissEnd()
      const reboundV = phase === 'rebound' ? (runT - kissEnd()) / REBOUND_S : 0
      const glide = clamp(latVX * 0.12, -0.35, 0.35)
      const skiffW = phase === 'skiff' ? clamp((runT - reboundEnd()) / Math.max(0.1, RUN_END - reboundEnd()), 0, 1) : 0
      return {
        phase,
        runT,
        depthM,
        altitudeM: Math.max(0, opts.dropHeightM - depthM),
        speedMps: speed,
        gForce,
        latX,
        latZ,
        flipAngle: flipAngle(),
        rollAngle: glide + stuntRoll(),
        tension: tensionNow(),
        pulsePos: pulsePos(),
        inPulseSweet: phase === 'ledge' && inSweet(),
        waterWindow: waterWin,
        waterSweet: waterWin ? clamp(1 - Math.abs(runT - bottomT()) / 0.75, 0, 1) : 0,
        stuntWindow: stuntWindowNow(),
        freezeLeft,
        skiffU: phase === 'skiff' ? smooth((skiffW - 0.35) / 0.65) : 0,
        rings: ringBase.map((r, i) => {
          const [x, z] = ringXZ(i)
          return { x, z, depthM: r.frac * maxDepth(), hit: r.hit }
        }),
        orbs: orbBase.map(o => ({ x: o.x, z: o.z, depthM: o.frac * maxDepth(), taken: o.taken })),
        score,
        combo,
        maxCombo,
        ringsHit,
        stuntsDone,
        clearanceM: kissResolved || waterKissed ? achievedClear : curClear,
        waterKissed,
        grade: provisionalGrade(),
      }
    },

    finalize(): BungeeRunSummary {
      if (summary) return summary
      const g = provisionalGrade()
      const gi = gradeIndexOf(score)
      const clear = waterKissed ? achievedClear : safeClear
      const streakMult = 1 + 0.1 * clamp(opts.streak, 0, 5)
      const ticketsWon = Math.max(1, Math.floor(GRADE_TICKETS[gi] * tier.rewardMult * streakMult))
      const serial = ((Math.imul(opts.seed, 2654435761) ^ Math.imul(score, 97) ^ opts.slot) >>> 0).toString(36).toUpperCase().padStart(4, '0').slice(-4)
      summary = {
        score,
        grade: g,
        clearanceM: Math.round(clear * 100) / 100,
        peakG: Math.round(peakG * 10) / 10,
        ringsHit,
        maxCombo,
        stuntsDone,
        tier: opts.tier,
        night: opts.night,
        ticketsWon,
        netProfit: ticketsWon - opts.paidCost,
        title: titleFor(g, clear),
        serialNo: `#GLOL-644-${serial}`,
      }
      return summary
    },
  }
}

// ── 持久化勇者档案 ─────────────────────────────────────────────────────────

export const BUNGEE_PROFILE_KEY = 'mld.bungee.v3.profile'

export interface ProfileStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

export interface BungeeProfile {
  xp: number
  bestScore: number
  bestClearanceM: number | null
  totalJumps: number
  streak: number
  unlockedTrails: BungeeTrailId[]
  equippedTrail: BungeeTrailId
  unlockedFrames: BungeeFrameId[]
  equippedFrame: BungeeFrameId
  selectedTier: BungeeTierId
  albumUnlocked: string[]
  bellDay: string
  dailyKey: string
  dailyDone: boolean
  recentRuns: BungeeRunSummary[]
}

export type DailyChallengeKind = 'clearance' | 'rings' | 'grade' | 'night'
export interface DailyChallenge {
  readonly kind: DailyChallengeKind
  readonly text: string
  readonly rewardTickets: number
}

export interface LeaderboardEntry {
  readonly name: string
  readonly score: number
  readonly clearanceM: number
  readonly title: string
  readonly isPlayer: boolean
}

export interface ActionResult {
  readonly ok: boolean
  readonly reason: string
}

export interface RecordResult {
  readonly unlockedAlbum: readonly string[]
  readonly ticketsGranted: number
  readonly rankUp: boolean
  readonly rankIndex: number
  readonly dailyCompleted: boolean
}

export interface BungeeProfileStore {
  get(): BungeeProfile
  selectTier(id: BungeeTierId): void
  unlockOrEquipTrail(id: BungeeTrailId, link: GlolPlayLink): ActionResult
  unlockOrEquipFrame(id: BungeeFrameId, link: GlolPlayLink): ActionResult
  claimBellBlessing(dayStr: string, link: GlolPlayLink): ActionResult & { readonly tickets: number }
  getDailyChallenge(dayStr: string): DailyChallenge
  getRank(xp: number): { readonly index: number; readonly name: string; readonly nextXp: number | null }
  getLeaderboard(): readonly LeaderboardEntry[]
  recordRun(summary: BungeeRunSummary, link: GlolPlayLink, dayStr?: string): RecordResult
}

const TRAIL_IDS: readonly BungeeTrailId[] = BUNGEE_TRAILS.map(t => t.id)
const FRAME_IDS: readonly BungeeFrameId[] = BUNGEE_FRAMES.map(f => f.id)
const TIER_IDS: readonly BungeeTierId[] = ['free', 'ember', 'abyss', 'sovereign']
const ALBUM_IDS: readonly string[] = BUNGEE_ALBUM.map(a => a.id)

function todayKey(): string {
  const d = new Date()
  const m = `${d.getMonth() + 1}`.padStart(2, '0')
  const day = `${d.getDate()}`.padStart(2, '0')
  return `${d.getFullYear()}-${m}-${day}`
}

/** 日期字符串确定性哈希（djb2，今日特训每日固定）。 */
function dayHash(s: string): number {
  let h = 5381
  for (let i = 0; i < s.length; i++) h = (Math.imul(h, 33) ^ s.charCodeAt(i)) >>> 0
  return h
}

const DAILY_KINDS: readonly DailyChallengeKind[] = ['clearance', 'rings', 'grade', 'night']
const DAILY_TEXT: Readonly<Record<DailyChallengeKind, string>> = {
  clearance: '今日特训：蜻蜓点水贴水 < 0.5 m',
  rings: '今日特训：单跳连穿 4 座火环',
  grade: '今日特训：单跳达成 S 级以上',
  night: '今日特训：完成夜间一跃',
}

function num(v: unknown, fallback: number): number {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : fallback
}
function str(v: unknown, fallback: string): string {
  return typeof v === 'string' ? v : fallback
}
function pickIds<T extends string>(v: unknown, allowed: readonly T[], must: T): T[] {
  const arr = Array.isArray(v) ? v.filter((x): x is T => typeof x === 'string' && (allowed as readonly string[]).includes(x)) : []
  return arr.includes(must) ? [...new Set(arr)] : [must, ...arr]
}
function oneOf<T extends string>(v: unknown, allowed: readonly T[], fallback: T): T {
  return typeof v === 'string' && (allowed as readonly string[]).includes(v) ? (v as T) : fallback
}

function parseProfile(raw: string | null): BungeeProfile {
  const base: BungeeProfile = {
    xp: 0,
    bestScore: 0,
    bestClearanceM: null,
    totalJumps: 0,
    streak: 0,
    unlockedTrails: ['ember'],
    equippedTrail: 'ember',
    unlockedFrames: ['postcard'],
    equippedFrame: 'postcard',
    selectedTier: 'free',
    albumUnlocked: [],
    bellDay: '',
    dailyKey: '',
    dailyDone: false,
    recentRuns: [],
  }
  if (!raw) return base
  try {
    const v: unknown = JSON.parse(raw)
    if (!v || typeof v !== 'object') return base
    const o = v as Record<string, unknown>
    const unlockedTrails = pickIds(o.unlockedTrails, TRAIL_IDS, 'ember')
    const unlockedFrames = pickIds(o.unlockedFrames, FRAME_IDS, 'postcard')
    const bc = o.bestClearanceM
    return {
      xp: Math.floor(num(o.xp, 0)),
      bestScore: Math.floor(num(o.bestScore, 0)),
      bestClearanceM: typeof bc === 'number' && Number.isFinite(bc) && bc > 0 ? bc : null,
      totalJumps: Math.floor(num(o.totalJumps, 0)),
      streak: clamp(Math.floor(num(o.streak, 0)), 0, 5),
      unlockedTrails,
      equippedTrail: oneOf(o.equippedTrail, unlockedTrails, 'ember'),
      unlockedFrames,
      equippedFrame: oneOf(o.equippedFrame, unlockedFrames, 'postcard'),
      selectedTier: oneOf(o.selectedTier, TIER_IDS, 'free'),
      albumUnlocked: Array.isArray(o.albumUnlocked) ? o.albumUnlocked.filter((x): x is string => typeof x === 'string' && ALBUM_IDS.includes(x)) : [],
      bellDay: str(o.bellDay, ''),
      dailyKey: str(o.dailyKey, ''),
      dailyDone: o.dailyDone === true,
      recentRuns: Array.isArray(o.recentRuns) ? (o.recentRuns.slice(0, 6) as BungeeRunSummary[]) : [],
    }
  } catch {
    return base
  }
}

export function createBungeeProfile(storage: ProfileStorage | null = null): BungeeProfileStore {
  const load = (): BungeeProfile => {
    try {
      return parseProfile(storage ? storage.getItem(BUNGEE_PROFILE_KEY) : null)
    } catch {
      return parseProfile(null)
    }
  }
  const save = (p: BungeeProfile): void => {
    if (!storage) return
    try {
      storage.setItem(BUNGEE_PROFILE_KEY, JSON.stringify(p))
    } catch {
      /* 配额满只记内存 */
    }
  }
  // 无存储时的内存兜底
  let mem: BungeeProfile | null = storage ? null : load()
  const get = (): BungeeProfile => (storage ? load() : (mem ??= load()))
  const put = (p: BungeeProfile): void => {
    if (storage) save(p)
    else mem = p
  }

  const rankIndex = (xp: number): number => {
    let i = 0
    for (let r = 1; r < BUNGEE_RANKS.length; r++) if (xp >= BUNGEE_RANKS[r].xp) i = r
    return i
  }

  const challengeOf = (dayStr: string): DailyChallenge => {
    const kind = DAILY_KINDS[dayHash(dayStr) % DAILY_KINDS.length]
    return { kind, text: DAILY_TEXT[kind], rewardTickets: 3 }
  }

  const dailyMet = (kind: DailyChallengeKind, s: BungeeRunSummary): boolean => {
    if (kind === 'clearance') return s.clearanceM < 0.5
    if (kind === 'rings') return s.ringsHit >= 4
    if (kind === 'grade') return gradeIndexOf(s.score) >= 2
    return s.night
  }

  return {
    get,

    selectTier(id: BungeeTierId): void {
      const p = get()
      p.selectedTier = id
      put(p)
    },

    unlockOrEquipTrail(id: BungeeTrailId, link: GlolPlayLink): ActionResult {
      const trail = BUNGEE_TRAILS.find(t => t.id === id)
      if (!trail) return { ok: false, reason: '未知尾焰' }
      const p = get()
      if (p.unlockedTrails.includes(id)) {
        p.equippedTrail = id
        put(p)
        return { ok: true, reason: `已装备「${trail.name}」` }
      }
      if (rankIndex(p.xp) >= trail.unlockRank || trail.cost === 0) {
        p.unlockedTrails.push(id)
        p.equippedTrail = id
        put(p)
        return { ok: true, reason: `段位达成，免费解锁「${trail.name}」` }
      }
      if (link.spendTickets(trail.cost, `蹦极尾焰·${trail.name}`) === null) return { ok: false, reason: '奖券不足' }
      p.unlockedTrails.push(id)
      p.equippedTrail = id
      put(p)
      return { ok: true, reason: `已解锁并装备「${trail.name}」` }
    },

    unlockOrEquipFrame(id: BungeeFrameId, link: GlolPlayLink): ActionResult {
      const frame = BUNGEE_FRAMES.find(f => f.id === id)
      if (!frame) return { ok: false, reason: '未知版式' }
      const p = get()
      if (p.unlockedFrames.includes(id)) {
        p.equippedFrame = id
        put(p)
        return { ok: true, reason: `已装备「${frame.name}」` }
      }
      if (frame.cost > 0 && link.spendTickets(frame.cost, `蹦极海报·${frame.name}`) === null) return { ok: false, reason: '奖券不足' }
      p.unlockedFrames.push(id)
      p.equippedFrame = id
      put(p)
      return { ok: true, reason: `已解锁并装备「${frame.name}」` }
    },

    claimBellBlessing(dayStr: string, link: GlolPlayLink): ActionResult & { tickets: number } {
      const p = get()
      if (p.bellDay === dayStr) return { ok: false, reason: '今日铜铃已敲过，明天再来祈福', tickets: 0 }
      p.bellDay = dayStr
      if (!p.albumUnlocked.includes('bell-echo')) {
        p.albumUnlocked.push('bell-echo')
        link.achievement('mld.bungee.album.bell-echo')
      }
      put(p)
      link.grantTickets(2, '蹦极铜铃每日首敲')
      return { ok: true, reason: '铜铃祈福 +2 券，图鉴「战鼓铜铃祈福」点亮', tickets: 2 }
    },

    getDailyChallenge(dayStr: string): DailyChallenge {
      return challengeOf(dayStr)
    },

    getRank(xp: number) {
      const index = rankIndex(xp)
      return {
        index,
        name: BUNGEE_RANKS[index].name,
        nextXp: index + 1 < BUNGEE_RANKS.length ? BUNGEE_RANKS[index + 1].xp : null,
      }
    },

    getLeaderboard(): readonly LeaderboardEntry[] {
      const p = get()
      const rows: LeaderboardEntry[] = BUNGEE_RIVALS.map(r => ({ name: r.name, score: r.score, clearanceM: r.clearanceM, title: r.title, isPlayer: false }))
      if (p.totalJumps > 0 || p.bestScore > 0) {
        rows.push({ name: '你', score: p.bestScore, clearanceM: p.bestClearanceM ?? 9.99, title: BUNGEE_RANKS[rankIndex(p.xp)].name, isPlayer: true })
      }
      rows.sort((a, b) => b.score - a.score)
      return rows.slice(0, 8)
    },

    recordRun(s: BungeeRunSummary, link: GlolPlayLink, dayStr: string = todayKey()): RecordResult {
      const p = get()
      const prevRank = rankIndex(p.xp)
      p.xp += Math.max(0, Math.round(s.score))
      p.bestScore = Math.max(p.bestScore, s.score)
      if (s.clearanceM > 0) p.bestClearanceM = p.bestClearanceM === null ? s.clearanceM : Math.min(p.bestClearanceM, s.clearanceM)
      p.totalJumps++
      p.streak = Math.min(5, p.streak + 1)
      p.recentRuns = [s, ...p.recentRuns].slice(0, 6)

      let tickets = Math.max(0, s.ticketsWon)
      if (s.ticketsWon > 0) link.grantTickets(s.ticketsWon, `蹦极结算 ${s.serialNo}`)

      // 图鉴解锁（bell-echo 只走每日首敲）
      const met: Readonly<Record<string, boolean>> = {
        'first-leap': p.totalJumps >= 1,
        'night-flare': s.night,
        'kiss-water': s.clearanceM <= 0.5,
        'five-rings': s.ringsHit >= 5,
        'sovereign-sky': s.tier === 'sovereign' && gradeIndexOf(s.score) >= 2,
      }
      const unlockedAlbum: string[] = []
      for (const a of BUNGEE_ALBUM) {
        if (a.id === 'bell-echo' || p.albumUnlocked.includes(a.id) || !met[a.id]) continue
        p.albumUnlocked.push(a.id)
        unlockedAlbum.push(a.id)
        tickets += a.rewardTickets
        link.grantTickets(a.rewardTickets, `蹦极图鉴·${a.title}`)
        link.achievement(`mld.bungee.album.${a.id}`)
      }

      // 每日特训
      if (p.dailyKey !== dayStr) {
        p.dailyKey = dayStr
        p.dailyDone = false
      }
      let dailyCompleted = false
      const ch = challengeOf(dayStr)
      if (!p.dailyDone && dailyMet(ch.kind, s)) {
        p.dailyDone = true
        dailyCompleted = true
        tickets += ch.rewardTickets
        link.grantTickets(ch.rewardTickets, '蹦极每日特训')
      }

      const newRank = rankIndex(p.xp)
      const rankUp = newRank > prevRank
      if (rankUp) link.achievement(`mld.bungee.rank.${newRank}`)
      put(p)
      return { unlockedAlbum, ticketsGranted: tickets, rankUp, rankIndex: newRank, dailyCompleted }
    },
  }
}