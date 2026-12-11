/**
 * 梦幻旅程「星髓探照 · 破界寻宝」纯逻辑引擎（L0 · 零 THREE / DOM，Node 单测直跑）。
 *
 * - 15 处沿途动态秘宝靶标分布在轨道 A/B/C/D 四条车道旁（不堵轨道、不与 stamp.ts STOPS 过点重叠），
 *   其中 5 处隐藏金脉仅 gilded / royal 票档显形。过点时刻 cross 由调用方用 stamp.ts 的 arcOf / crossTau
 *   按本车厢弧长算好传入，与 5 站打卡同源。
 * - 每趟按 seed 抽一种奇遇（ENCOUNTERS），对应幕靶标得分 ×1.5。
 * - 探照光束 aim ∈ [-1,1] 跟随 A/D 输入并温和磁吸最近活跃靶标；过点前 3.2 s 至过点后 0.4 s 为捕获窗；
 *   命中充能过载，满 100 触发 8 s FEVER（得分 ×2）；错过断连击（gilded / royal 有 1 次护盾）。
 * - 进入第 5 幕（tau 超过第 12 靶标过点或外部通知）：royal 票档或高连击 + 过载 → 龙脉觉醒。
 *
 * 时间口径：tau = 园区时钟 − 本趟 run.start，与 stamp.ts / seat.ts 同源。
 */
import {RIDE_TIERS, type RideTierId} from './economy.ts'
import {rng} from './stamp.ts'

export type HuntKind = 'crystal' | 'ember' | 'star' | 'valve' | 'chalice' | 'vein'

export interface HuntTarget {
  readonly id: string
  readonly name: string
  readonly act: number
  /** 轨道过点（占地局部 x, z，车道 A z 2.4 / B 0 / C −2.4 / D −4.6）。 */
  readonly lanePos: readonly [number, number]
  /** 3D 挂点（占地局部，y ∈ [1.1, 3.6]，偏离车道不堵轨道）。 */
  readonly pos: readonly [number, number, number]
  /** 左 / 中 / 右，对应玩家 A/D 瞄准方向。 */
  readonly side: -1 | 0 | 1
  readonly kind: HuntKind
  readonly points: number
  /** 隐藏金脉：仅 gilded / royal 显形。 */
  readonly hidden?: boolean
}

export const HUNT_TARGETS: readonly HuntTarget[] = [
  {id: 't01', name: '萤晶簇', act: 0, lanePos: [7.2, 2.4], pos: [7.2, 1.6, 3.3], side: 1, kind: 'crystal', points: 100},
  {
    id: 't02',
    name: '矿脉余烬',
    act: 0,
    lanePos: [2.0, 2.4],
    pos: [2.0, 2.2, 1.5],
    side: -1,
    kind: 'ember',
    points: 120,
  },
  {
    id: 't03',
    name: '隐萤金脉',
    act: 0,
    lanePos: [-4.5, 2.4],
    pos: [-4.5, 2.8, 3.4],
    side: 1,
    kind: 'vein',
    points: 260,
    hidden: true,
  },
  {
    id: 't04',
    name: '峡谷星屑',
    act: 1,
    lanePos: [-8.2, 0],
    pos: [-8.2, 1.4, -1.0],
    side: -1,
    kind: 'star',
    points: 110,
  },
  {
    id: 't05',
    name: '石笋晶盏',
    act: 1,
    lanePos: [-5.6, 0],
    pos: [-5.6, 2.0, 1.1],
    side: 1,
    kind: 'chalice',
    points: 140,
  },
  {
    id: 't06',
    name: '隐壁龙鳞',
    act: 1,
    lanePos: [-0.8, 0],
    pos: [-0.8, 3.2, -1.1],
    side: -1,
    kind: 'vein',
    points: 280,
    hidden: true,
  },
  {id: 't07', name: '漩涡星核', act: 2, lanePos: [2.4, 0], pos: [2.4, 3.2, 0], side: 0, kind: 'star', points: 150},
  {id: 't08', name: '星门汽阀', act: 2, lanePos: [6.8, 0], pos: [6.8, 1.8, -1.0], side: -1, kind: 'valve', points: 160},
  {
    id: 't09',
    name: '隐曜金脉',
    act: 2,
    lanePos: [7.9, 0],
    pos: [7.9, 2.8, 1.1],
    side: 1,
    kind: 'vein',
    points: 300,
    hidden: true,
  },
  {
    id: 't10',
    name: '车头灯晶',
    act: 3,
    lanePos: [5.4, -2.4],
    pos: [5.4, 1.5, -3.4],
    side: -1,
    kind: 'crystal',
    points: 150,
  },
  {
    id: 't11',
    name: '蒸汽金阀',
    act: 3,
    lanePos: [0.6, -2.4],
    pos: [0.6, 2.4, -1.4],
    side: 1,
    kind: 'valve',
    points: 170,
  },
  {
    id: 't12',
    name: '隐焰龙息',
    act: 3,
    lanePos: [-4.2, -2.4],
    pos: [-4.2, 3.4, -3.4],
    side: -1,
    kind: 'ember',
    points: 320,
    hidden: true,
  },
  {
    id: 't13',
    name: '归途星盏',
    act: 4,
    lanePos: [-6.4, -4.6],
    pos: [-6.4, 1.3, -3.6],
    side: 1,
    kind: 'chalice',
    points: 180,
  },
  {
    id: 't14',
    name: '宝箱余烬',
    act: 4,
    lanePos: [2.2, -4.6],
    pos: [2.2, 2.85, -5.12],
    side: -1,
    kind: 'ember',
    points: 200,
  },
  {
    id: 't15',
    name: '隐世龙髓',
    act: 4,
    lanePos: [9.6, -4.6],
    pos: [9.6, 3.4, -5.05],
    side: -1,
    kind: 'vein',
    points: 360,
    hidden: true,
  },
]

export type EncounterId = 'meteor' | 'steam_surge' | 'gold_rush' | 'crystal_echo'

export interface EncounterDef {
  readonly id: EncounterId
  readonly name: string
  /** 本奇遇加分的幕（×1.5）。 */
  readonly act: number
  /** 专属特效标记（3D 侧按它挂粒子 / 光效）。 */
  readonly fx: string
}

export const ENCOUNTERS: readonly EncounterDef[] = [
  {id: 'meteor', name: '流星雨', act: 2, fx: 'fx.meteor'},
  {id: 'steam_surge', name: '蒸汽喷涌', act: 3, fx: 'fx.steam'},
  {id: 'gold_rush', name: '黄金潮', act: 4, fx: 'fx.goldrush'},
  {id: 'crystal_echo', name: '晶簇回响', act: 0, fx: 'fx.echo'},
]

/** 捕获窗（相对过点，秒）。 */
export const HUNT_WIN_LO = -3.2
export const HUNT_WIN_HI = 0.4
/** 光束响应速度（aim 单位 / 秒）与磁吸权重。 */
export const AIM_SPEED = 5
export const MAGNET = 0.3
/** 命中容差 = FIRE_TOL × 票档 beamWidth。 */
export const FIRE_TOL = 0.65
export const OVERDRIVE_HIT = 12
export const OVERDRIVE_STOP = 22
export const FEVER_S = 8
export const FEVER_MULT = 2
export const ENCOUNTER_MULT = 1.5
export const STOP_POINTS = 180
/** 非 royal 觉醒门槛：连击 ≥ 10 且过载 ≥ 50（或 FEVER 中）。 */
export const DRAGON_COMBO = 10
export const DRAGON_CHARGE = 50
/** 第 5 幕入口 = 第 12 靶标（下标 11）过点。 */
export const DRAGON_GATE_INDEX = 11

/** 0 未出 / 1 活跃 / 2 命中 / 3 错过 / 4 隐藏未解锁。 */
export type TargetState = 0 | 1 | 2 | 3 | 4

export type HuntGrade = 'B' | 'A' | 'S' | 'SR' | 'SSR' | 'SSS'

export interface FireHit {
  hit: true
  targetIndex: number
  points: number
  combo: number
  feverTriggered: boolean
  isHidden: boolean
}
export interface FireMiss {
  hit: false
}
export type FireResult = FireHit | FireMiss

export interface ActiveTarget {
  index: number
  side: -1 | 0 | 1
  /** 捕获窗进度 0..1（供脉动高亮 / 光束锁定）。 */
  progress: number
}

export interface HuntSnapshot {
  tau: number
  aim: number
  overdrive: number
  feverLeft: number
  score: number
  combo: number
  maxCombo: number
  hits: number
  dragonAwakened: boolean
  encounter: EncounterId
  states: number[]
  active: ActiveTarget[]
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))

export class HuntRound {
  readonly cross: readonly number[]
  readonly tier: RideTierId
  readonly beamWidth: number
  readonly chargeMult: number
  readonly encounter: EncounterDef
  readonly states: Uint8Array
  aim = 0
  overdrive = 0
  feverLeft = 0
  score = 0
  combo = 0
  maxCombo = 0
  hits = 0
  dragonAwakened = false
  /** gilded / royal 各 1 次护盾：错过免断连击。 */
  private shield: number

  constructor(cross: readonly number[], tier: RideTierId, seed: number, chargeMult = 1) {
    this.cross = cross
    this.tier = tier
    this.beamWidth = RIDE_TIERS[tier].beamWidth
    this.chargeMult = chargeMult
    this.encounter = ENCOUNTERS[Math.floor(rng(seed)() * ENCOUNTERS.length)] ?? ENCOUNTERS[0]
    this.states = new Uint8Array(HUNT_TARGETS.length)
    const veins = RIDE_TIERS[tier].hiddenVeins
    HUNT_TARGETS.forEach((t, i) => {
      if (t.hidden && !veins) this.states[i] = 4
    })
    this.shield = veins ? 1 : 0
  }

  /** 当前活跃且未命中的靶标（供渲染高亮 / 光束锁定）。 */
  activeTargets(tau: number): ActiveTarget[] {
    const out: ActiveTarget[] = []
    for (let i = 0; i < HUNT_TARGETS.length; i++) {
      if (this.states[i] !== 1) continue
      const c = this.cross[i]
      out.push({
        index: i,
        side: HUNT_TARGETS[i].side,
        progress: clamp((tau - (c + HUNT_WIN_LO)) / (HUNT_WIN_HI - HUNT_WIN_LO), 0, 1),
      })
    }
    return out
  }

  private charge(amount: number): boolean {
    this.overdrive = Math.min(100, this.overdrive + amount * this.chargeMult)
    if (this.overdrive >= 100) {
      this.overdrive = 0
      this.feverLeft = FEVER_S
      return true
    }
    return false
  }

  private comboUp(): void {
    this.combo += 1
    this.maxCombo = Math.max(this.maxCombo, this.combo)
  }

  /** 推进一帧：光束跟随 + 磁吸、靶标出窗 / 错过、FEVER 衰减、第 5 幕觉醒判定。 */
  step(dt: number, tau: number, axisX: number): void {
    if (!(dt > 0) || !Number.isFinite(dt)) return
    // 靶标活跃窗推进
    for (let i = 0; i < HUNT_TARGETS.length; i++) {
      const c = this.cross[i]
      if (!Number.isFinite(c)) continue
      if (this.states[i] === 0 && tau >= c + HUNT_WIN_LO) this.states[i] = 1
      else if (this.states[i] === 1 && tau > c + HUNT_WIN_HI) {
        this.states[i] = 3
        if (this.shield > 0) this.shield -= 1
        else this.combo = 0
      }
    }
    // 光束：输入响应 + 温和磁吸最近活跃靶标
    let desired = clamp(axisX, -1, 1)
    let nearest = -1
    let best = Infinity
    for (const a of this.activeTargets(tau)) {
      const d = Math.abs(this.cross[a.index] - tau)
      if (d < best) {
        best = d
        nearest = a.index
      }
    }
    if (nearest >= 0) desired += (HUNT_TARGETS[nearest].side - desired) * MAGNET
    this.aim += clamp(desired - this.aim, -AIM_SPEED * dt, AIM_SPEED * dt)
    this.aim = clamp(this.aim, -1, 1)
    this.feverLeft = Math.max(0, this.feverLeft - dt)
    // 第 5 幕觉醒
    const gate = this.cross[DRAGON_GATE_INDEX]
    if (!this.dragonAwakened && Number.isFinite(gate) && tau > gate) {
      if (
        this.tier === 'royal' ||
        (this.maxCombo >= DRAGON_COMBO && (this.overdrive >= DRAGON_CHARGE || this.feverLeft > 0))
      )
        this.dragonAwakened = true
    }
  }

  /** 外部通知进入第 5 幕（如编组姿态直接报幕）。 */
  awakenDragon(): void {
    this.dragonAwakened = true
  }

  /** 发射探照：窗内最靠近光束的活跃靶标，角差 ≤ 0.65 × beamWidth 命中。 */
  fire(tau: number): FireResult {
    let pick = -1
    let best = Infinity
    for (let i = 0; i < HUNT_TARGETS.length; i++) {
      if (this.states[i] !== 1) continue
      const c = this.cross[i]
      if (tau < c + HUNT_WIN_LO || tau > c + HUNT_WIN_HI) continue
      const d = Math.abs(this.aim - HUNT_TARGETS[i].side)
      if (d < best) {
        best = d
        pick = i
      }
    }
    if (pick < 0 || best > FIRE_TOL * this.beamWidth) return {hit: false}
    const t = HUNT_TARGETS[pick]
    this.states[pick] = 2
    this.hits += 1
    this.comboUp()
    let points = t.points
    if (this.encounter.act === t.act) points *= ENCOUNTER_MULT
    if (this.feverLeft > 0) points *= FEVER_MULT
    points = Math.round(points)
    this.score += points
    const feverTriggered = this.charge(OVERDRIVE_HIT)
    return {hit: true, targetIndex: pick, points, combo: this.combo, feverTriggered, isHidden: t.hidden === true}
  }

  /** 5 站主打卡命中：同步叠连击、+180 分、+22 过载充能。返回是否触发 FEVER。 */
  onMajorStopHit(_tau: number): boolean {
    this.comboUp()
    this.score += STOP_POINTS
    return this.charge(OVERDRIVE_STOP)
  }

  grade(): HuntGrade {
    if (this.score >= 3800) return 'SSS'
    if (this.score >= 3000) return 'SSR'
    if (this.score >= 2300) return 'SR'
    if (this.score >= 1600) return 'S'
    if (this.score >= 900) return 'A'
    return 'B'
  }

  snapshot(tau: number): HuntSnapshot {
    return {
      tau,
      aim: this.aim,
      overdrive: this.overdrive,
      feverLeft: this.feverLeft,
      score: this.score,
      combo: this.combo,
      maxCombo: this.maxCombo,
      hits: this.hits,
      dragonAwakened: this.dragonAwakened,
      encounter: this.encounter.id,
      states: Array.from(this.states),
      active: this.activeTargets(tau),
    }
  }
}
