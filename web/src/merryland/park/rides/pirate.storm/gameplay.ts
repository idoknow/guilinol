/**
 * 惊涛骇浪（pirate.storm）48 秒「怒海御浪传奇」四幕竞技纯逻辑引擎（L0 · 零 THREE / DOM，Node 单测）。
 *
 * 对齐 lands/pirate/rides.ts 的 STORM_CYCLE = 48s：0–10 启航准备 / 10–22 涌浪冲刺 /
 * 22–38 巅峰海神雷暴（9.5 rpm，3 波 Boss 巨浪约 24.5 / 29.5 / 34.5s）/ 38–48 破晓凯旋。
 * 内部用独立累计进度 elapsed 驱动（从任意 cycleT 起乘都能玩完整局），snapshot 同步暴露机械相位 cycleT。
 * 刷浪 / NPC 曲线全部由 seed 决定性生成，同 seed 同输入可完整复现。
 */
import {STORM_TIERS, type StormGrade, type StormTierId} from './economy.ts'

export type StormAct = 'prepare' | 'surge' | 'tempest' | 'dawn'
export type WaveGateKind = 'azure' | 'amber' | 'crimson' | 'chest' | 'boss'
export type JudgeGrade = 'perfect' | 'great' | 'miss'

export interface StormWaveTarget {
  readonly id: number
  /** 命中时刻（elapsed 秒）。 */
  readonly t: number
  readonly kind: WaveGateKind
  /** 海神金潮档额外刷出的高价值金浪。 */
  readonly gold: boolean
  /** 浪口方向（舵角目标，[-1, 1]）。 */
  readonly angle: number
  /** 跃浪姿态目标（[-1, 1]）。 */
  readonly pitch: number
  resolved: boolean
  grade: JudgeGrade | null
}

export interface StormCrewMember {
  readonly seat: number
  readonly name: string
  readonly score: number
}

export interface StormMomentSnapshot {
  readonly t: number
  /** 瞬时 G 力估算 1.4G ~ 3.8G。 */
  readonly gForce: number
  readonly combo: number
  readonly helmAngle: number
  readonly pitchBias: number
  readonly act: StormAct
  readonly weather: 'calm' | 'swell' | 'thunder' | 'dawn'
}

export interface StormRunSummary {
  readonly score: number
  readonly grade: StormGrade
  readonly maxCombo: number
  readonly perfectRate: number
  readonly wavesCleared: number
  readonly chestsOpened: number
  readonly bossesCleared: number
  readonly peakG: number
  /** 全场名次 1~24。 */
  readonly rank: number
  readonly crew: readonly StormCrewMember[]
  readonly highlight: StormMomentSnapshot | null
  readonly tier: StormTierId
  readonly elapsed: number
}

export type StormEvent =
  | {type: 'strike'; t: number; grade: JudgeGrade; kind: WaveGateKind | null; gain: number; combo: number}
  | {type: 'boss_clear'; t: number; index: number}
  | {type: 'overdrive'; t: number}
  | {type: 'lightning'; t: number; intensity: number}
  | {type: 'act_change'; t: number; act: StormAct}
  | {type: 'highlight_capture'; t: number; moment: StormMomentSnapshot}

export interface StormGameSnapshot {
  readonly act: StormAct
  readonly elapsed: number
  readonly cycleT: number
  readonly helmAngle: number
  readonly pitchBias: number
  readonly combo: number
  readonly comboMult: number
  readonly score: number
  /** 海神充能 0..1，满 1 自动触发 Overdrive。 */
  readonly charge: number
  readonly overdriveLeft: number
  readonly rank: number
  readonly crew: readonly StormCrewMember[]
  readonly targets: readonly StormWaveTarget[]
  readonly next: StormWaveTarget | null
  readonly highlight: StormMomentSnapshot | null
  readonly peakG: number
  readonly finished: boolean
  readonly summary: StormRunSummary | null
}

export interface StormGameplay {
  setAxis(x: number, y: number): void
  triggerStrike(): JudgeGrade
  step(dt: number, cycleT: number): void
  finish(): StormRunSummary
  drainEvents(): StormEvent[]
  snapshot(): StormGameSnapshot
}

export interface StormGameplayOpts {
  readonly slot: number
  readonly tier: StormTierId
  readonly fortuneBonus?: number
  readonly crewSeats?: readonly {seat: number; name: string}[]
  readonly seed: number
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))
const smooth = (u: number) => {
  const x = clamp(u, 0, 1)
  return x * x * (3 - 2 * x)
}
const round = (v: number, p: number) => Math.round(v * 10 ** p) / 10 ** p

const actOf = (t: number): StormAct => (t < 10 ? 'prepare' : t < 22 ? 'surge' : t < 38 ? 'tempest' : 'dawn')
const WEATHER: Readonly<Record<StormAct, StormMomentSnapshot['weather']>> = {
  prepare: 'calm',
  surge: 'swell',
  tempest: 'thunder',
  dawn: 'dawn',
}

/** NPC 得分节奏（分/秒）：随幕次平滑爬升，同舱与散客共用一条曲线形状。 */
const pace = (t: number): number =>
  t < 10 ? 8 : t < 22 ? 8 + 54 * smooth((t - 10) / 3) : t < 38 ? 62 + 56 * smooth((t - 22) / 2) : 24

const gradeOf = (s: number): StormGrade =>
  s >= 26000 ? 'SSS' : s >= 18000 ? 'SS' : s >= 11000 ? 'S' : s >= 6000 ? 'A' : s >= 2500 ? 'B' : 'C'

const BASE_SCORE: Readonly<Record<WaveGateKind, number>> = {azure: 260, amber: 260, crimson: 260, chest: 420, boss: 680}
const GOLD_BASE = 380
const BOSS_TIMES: readonly number[] = [24.5, 29.5, 34.5]
const DEFAULT_CREW: readonly {seat: number; name: string}[] = [
  {seat: 1, name: '大副老鲨'},
  {seat: 2, name: '炮手阿澜'},
  {seat: 3, name: '瞭望手小鸥'},
]

interface Npc {
  readonly seat: number
  readonly name: string
  readonly skill: number
  readonly isCrew: boolean
  score: number
}

export function createStormGameplay(opts: StormGameplayOpts): StormGameplay {
  const tier = STORM_TIERS[opts.tier] ?? STORM_TIERS.free
  const fortuneBonus = clamp(opts.fortuneBonus ?? 0, 0, 1)
  const rng = mulberry32(opts.seed)

  // ── 决定性刷浪 ──
  const targets: StormWaveTarget[] = []
  const push = (t: number, kind: WaveGateKind, gold = false) => {
    targets.push({
      id: 0,
      t,
      kind,
      gold,
      angle: (rng() * 2 - 1) * 0.75,
      pitch: (rng() * 2 - 1) * 0.5,
      resolved: false,
      grade: null,
    })
  }
  // 第 2 幕：6–8 道浪峰门沿圆周节奏排开，宝箱放在门与门的中点避免判定重叠。
  const n = 6 + Math.floor(rng() * 3)
  const gateT: number[] = []
  for (let i = 0; i < n; i++) {
    const t = 10.6 + (i * 10.2) / (n - 1)
    gateT.push(t)
    push(t, (['azure', 'amber', 'crimson'] as const)[i % 3]!)
  }
  push((gateT[1]! + gateT[2]!) / 2, 'chest')
  push((gateT[n - 3]! + gateT[n - 2]!) / 2, 'chest')
  if (opts.tier === 'poseidon') {
    // 5 币海神金潮：额外 3 道高价值金浪（占空闲门间中点）+ 2 只金宝箱（第 3 幕 Boss 波间隙）。
    push((gateT[0]! + gateT[1]!) / 2, 'amber', true)
    push((gateT[2]! + gateT[3]!) / 2, 'amber', true)
    push((gateT[n - 2]! + gateT[n - 1]!) / 2, 'amber', true)
    push(26.7, 'chest', true)
    push(31.3, 'chest', true)
  }
  // 第 3 幕：密集高能冲浪门 + 3 波海神巨浪 Boss。
  for (let t = 22.7; t <= 37.3; t += 1.15) {
    if (BOSS_TIMES.some(b => Math.abs(t - b) < 0.55)) continue
    push(t, Math.floor(t / 1.15) % 2 === 0 ? 'crimson' : 'amber')
  }
  for (const b of BOSS_TIMES) push(b, 'boss')
  targets.sort((a, b) => a.t - b.t)
  targets.forEach((tg, i) => {
    ;(tg as {id: number}).id = i
    if (tg.kind === 'boss') (tg as {angle: number}).angle *= 0.4
  })

  const perfectT = (kind: WaveGateKind) => (0.13 + tier.windowBonus * 0.35) * (kind === 'boss' ? 1.35 : 1)
  const greatT = (kind: WaveGateKind) => (0.32 + tier.windowBonus * 0.6) * (kind === 'boss' ? 1.35 : 1)
  const perfectA = 0.28 + tier.windowBonus * 0.6
  const greatA = 0.65 + tier.windowBonus * 0.8

  // ── 同班 24 人：玩家 + 同舱 3 搭档 + 其余乘客 ──
  const crewSeats = (opts.crewSeats ?? DEFAULT_CREW).slice(0, 3)
  const npcs: Npc[] = crewSeats.map(c => ({
    seat: c.seat,
    name: c.name,
    skill: 0.5 + rng() * 0.6,
    isCrew: true,
    score: 0,
  }))
  const others = 23 - npcs.length
  for (let i = 0; i < others; i++) {
    npcs.push({seat: 4 + i, name: `同船水手${i + 1}`, skill: 0.35 + rng() * 0.8, isCrew: false, score: 0})
  }

  const lightnings: readonly {t: number; intensity: number}[] = (() => {
    const out: {t: number; intensity: number}[] = []
    for (let t = 23; t < 37.5; t += 2.1) out.push({t, intensity: 0.5 + rng() * 0.5})
    return out
  })()

  let elapsed = 0
  let cycleT = 0
  let act: StormAct = 'prepare'
  let targetHelm = 0
  let targetPitch = 0
  let helmAngle = 0
  let helmVel = 0
  let pitchBias = 0
  let pitchVel = 0
  let combo = 0
  let maxCombo = 0
  let score = 0
  let charge = 0
  let overdriveLeft = 0
  let perfects = 0
  let greats = 0
  let misses = 0
  let wavesCleared = 0
  let chestsOpened = 0
  let bossesCleared = 0
  let peakG = 1.4
  let highlight: StormMomentSnapshot | null = null
  let highlightCombo = 0
  let lightningIdx = 0
  let bossIdx = 0
  let finished = false
  let summary: StormRunSummary | null = null
  const events: StormEvent[] = []

  const rankNow = () => 1 + npcs.filter(p => p.score > score).length
  const comboMultOf = (c: number) => Math.min(5, 1 + c * 0.25)
  const gNow = () => {
    const intensity = act === 'prepare' ? 0 : act === 'surge' ? 0.45 : act === 'tempest' ? 1 : 0.25
    return clamp(1.4 + intensity * 1.7 + Math.abs(pitchBias) * 0.7 + Math.abs(helmVel) * 0.2, 1.4, 3.8)
  }
  const moment = (): StormMomentSnapshot => ({
    t: round(elapsed, 2),
    gForce: round(gNow(), 2),
    combo,
    helmAngle: round(helmAngle, 3),
    pitchBias: round(pitchBias, 3),
    act,
    weather: WEATHER[act],
  })
  const captureHighlight = () => {
    highlight = moment()
    highlightCombo = combo
    events.push({type: 'highlight_capture', t: elapsed, moment: highlight})
  }

  const finish = (): StormRunSummary => {
    if (summary) return summary
    finished = true
    const judged = perfects + greats + misses
    summary = {
      score,
      grade: gradeOf(score),
      maxCombo,
      perfectRate: judged > 0 ? round(perfects / judged, 3) : 0,
      wavesCleared,
      chestsOpened,
      bossesCleared,
      peakG: round(peakG, 2),
      rank: rankNow(),
      crew: npcs.filter(p => p.isCrew).map(p => ({seat: p.seat, name: p.name, score: Math.round(p.score)})),
      highlight,
      tier: opts.tier,
      elapsed: round(elapsed, 2),
    }
    return summary
  }

  return {
    setAxis(x, y) {
      targetHelm = clamp(Number.isFinite(x) ? x : 0, -1, 1)
      targetPitch = clamp(Number.isFinite(y) ? y : 0, -1, 1)
    },

    triggerStrike(): JudgeGrade {
      if (finished) return 'miss'
      let best: StormWaveTarget | null = null
      let bestDt = Infinity
      for (const tg of targets) {
        if (tg.resolved) continue
        const dt = Math.abs(tg.t - elapsed)
        if (dt <= greatT(tg.kind) && dt < bestDt) {
          best = tg
          bestDt = dt
        }
      }
      let grade: JudgeGrade = 'miss'
      let gain = 0
      if (best) {
        const alignErr = Math.abs(helmAngle - best.angle)
        if (bestDt <= perfectT(best.kind) && alignErr <= perfectA) grade = 'perfect'
        else if (alignErr <= greatA) grade = 'great'
      }
      if (grade === 'miss') {
        misses++
        combo = 0
        if (best) {
          best.resolved = true
          best.grade = 'miss'
        }
        events.push({type: 'strike', t: elapsed, grade, kind: best?.kind ?? null, gain: 0, combo: 0})
        return grade
      }
      const tg = best!
      tg.resolved = true
      tg.grade = grade
      combo++
      maxCombo = Math.max(maxCombo, combo)
      if (grade === 'perfect') perfects++
      else greats++
      if (tg.kind === 'chest') chestsOpened++
      else if (tg.kind === 'boss') bossesCleared++
      else wavesCleared++
      const base = tg.gold ? (tg.kind === 'chest' ? 560 : GOLD_BASE) : BASE_SCORE[tg.kind]
      const crewAssist = tg.kind === 'boss' && npcs.some(p => p.isCrew) ? 1.15 : 1
      gain = Math.round(
        base * comboMultOf(combo - 1) * tier.scoreMult * (overdriveLeft > 0 ? 2 : 1) * (1 + fortuneBonus) * crewAssist,
      )
      score += gain
      charge += grade === 'perfect' ? 0.22 : 0.1
      events.push({type: 'strike', t: elapsed, grade, kind: tg.kind, gain, combo})
      if (tg.kind === 'boss') {
        events.push({type: 'boss_clear', t: elapsed, index: bossIdx++})
        if (grade === 'perfect') captureHighlight()
      } else if (combo > highlightCombo && combo >= 3) {
        captureHighlight()
      }
      if (charge >= 1) {
        charge -= 1
        overdriveLeft = 5
        events.push({type: 'overdrive', t: elapsed})
      }
      return grade
    },

    step(dt, cyc) {
      if (finished) return
      const h = clamp(Number.isFinite(dt) ? dt : 0, 0, 0.25)
      cycleT = Number.isFinite(cyc) ? cyc : 0
      elapsed += h
      // 欠阻尼弹簧：平滑阻尼 + 惯性回弹，不生硬。
      helmVel += (targetHelm - helmAngle) * 30 * h
      helmVel *= Math.exp(-6 * h)
      helmAngle = clamp(helmAngle + helmVel * h, -1.15, 1.15)
      pitchVel += (targetPitch - pitchBias) * 30 * h
      pitchVel *= Math.exp(-6 * h)
      pitchBias = clamp(pitchBias + pitchVel * h, -1.15, 1.15)

      const nextAct = actOf(elapsed)
      if (nextAct !== act) {
        act = nextAct
        events.push({type: 'act_change', t: elapsed, act})
      }
      while (lightningIdx < lightnings.length && elapsed >= lightnings[lightningIdx]!.t) {
        const l = lightnings[lightningIdx]!
        events.push({type: 'lightning', t: l.t, intensity: l.intensity})
        lightningIdx++
      }
      // 浪峰错过判定窗自动 miss 断连击。
      for (const tg of targets) {
        if (!tg.resolved && elapsed > tg.t + greatT(tg.kind)) {
          tg.resolved = true
          tg.grade = 'miss'
          misses++
          combo = 0
          events.push({type: 'strike', t: elapsed, grade: 'miss', kind: tg.kind, gain: 0, combo: 0})
        }
      }
      overdriveLeft = Math.max(0, overdriveLeft - h)
      for (const p of npcs) p.score += pace(elapsed) * p.skill * h
      peakG = Math.max(peakG, gNow())
      if (elapsed >= 44) finish()
    },

    finish,

    drainEvents() {
      return events.splice(0, events.length)
    },

    snapshot(): StormGameSnapshot {
      return {
        act,
        elapsed,
        cycleT,
        helmAngle,
        pitchBias,
        combo,
        comboMult: comboMultOf(combo),
        score,
        charge,
        overdriveLeft,
        rank: rankNow(),
        crew: npcs.filter(p => p.isCrew).map(p => ({seat: p.seat, name: p.name, score: Math.round(p.score)})),
        targets,
        next: targets.find(tg => !tg.resolved) ?? null,
        highlight,
        peakG,
        finished,
        summary,
      }
    },
  }
}
