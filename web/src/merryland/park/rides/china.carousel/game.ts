/**
 * 御马摘星 · 律动盛典（Star-Ring Rhythm & Steer）—— 旋转木马乘坐核心玩法纯逻辑（L0，零 Three/DOM）。
 *
 * 玩家坐上木马（stage === 'ride'）开一局：转盘带着玩家绕圈，世界坐标系里悬浮着一串固定方位角的星环，
 * 随转盘旋转稳定迎面而来。W/S（axisY）平滑策马高低，F（hit()）在角度 + 高度双窗口内摘星；
 * 连击 ≥ 5 点燃星海盛典（Fever，全场 ×1.5）。时钟全取 spec.carouselState（与画面 / 第一视角座位同拍）。
 *
 * 确定性：星环序列由 slot + startClockT 播种的私有 PRNG 生成，不碰 全局随机数；
 * 同输入同输出，可录制回放、可单测。view() 返回稳定引用（零分配），事件数组每次 step / hit 清空复用。
 */
import { MLD_SITES } from '../../../contract.ts'
import { CAROUSEL_RIG, carouselState } from '../../lands/china/spec.ts'

const PI = Math.PI
const TAU = PI * 2
const CX = MLD_SITES.carousel.x
const CZ = MLD_SITES.carousel.z

/** 马上眼位基高（rides.ts registerSeat 同式：HORSE_Y 1.52 + 鞍面 0.32 + 眼 0.8），星环高度档的基准。 */
export const HORSE_BASE_Y = 2.64
/** 站位眼位基高（DECK 0.45 + 盘面 0.16 + 1.6）。 */
export const STAND_BASE_Y = 2.21
/** 高度档间距（m）：lane -1 / 0 / +1 → y = HORSE_BASE_Y + lane * LANE_DY。 */
export const LANE_DY = 0.55
/** 转盘运动判定阈（归一化转速）：低于它不生成 / 不判 miss（上下客与停转段）。 */
export const SPAWN_SPEED_MIN = 0.08
/** Perfect / Good 角度窗（rad）与高度对齐窗（lane 差）。 */
export const PERFECT_ANGLE = 0.16
export const GOOD_ANGLE = 0.3
export const PERFECT_LANE = 0.58
export const GOOD_LANE = 0.95
/** 空挥轻冷却（s）：不扣连击，只防连打。 */
export const WHIFF_COOLDOWN_S = 0.18
/** 点燃 Fever 所需连击与盛典倍率。 */
export const FEVER_COMBO = 5
export const FEVER_MULT = 1.5
/** 星环生成前瞻（rad）与基础角间距（rad，满速 3.2 rpm ≈ 1.5–2.1 s 一枚）。 */
export const LOOKAHEAD_RAD = 2.4
export const RING_GAP_RAD = 0.5
/** 首枚星环在玩家前方多远（rad）。 */
export const FIRST_AHEAD_RAD = 1.0
/** 已结算星环保留给 3D 爆花动画的时长（s）。 */
export const RESOLVED_KEEP_S = 1.0

export type RingKind = 'star' | 'jade' | 'feast'
export type RingState = 'active' | 'perfect' | 'good' | 'missed'
export type HitGrade = 'perfect' | 'good'
export type Rank = 'NONE' | 'B' | 'A' | 'S' | 'SS' | 'SSS'

/** 基础分：鎏金摘星环 100 / 碧玉音符环 150 / 盛典祥云大环 300（每 5 环 1 枚）。 */
export const BASE_SCORE: Readonly<Record<RingKind, number>> = { star: 100, jade: 150, feast: 300 }
/** 中国五声上行音阶（C5 D5 E5 G5 A5 C6 D6 E6 G6），命中事件带索引给音频层。 */
export const STAR_SCALE = [72, 74, 76, 79, 81, 84, 86, 88, 91] as const

export interface StarRing {
  readonly id: number
  /** 世界方位角（atan2(x, z) 系，[0, TAU)）：固定悬浮，不随转盘转。 */
  readonly theta: number
  readonly lane: -1 | 0 | 1
  readonly kind: RingKind
  state: RingState
  /** 预计迎面时刻（园区时钟 s，随当前转速滚动更新）。 */
  hitT: number
  /** 世界坐标（y 为园区 root 相对高）。 */
  readonly x: number
  readonly y: number
  readonly z: number
  /** 结算时刻（未结算为 -1）。 */
  resolvedT: number
}

export interface GameEvent {
  type: 'perfect' | 'good' | 'miss' | 'fever-start' | 'ring-spawn'
  ringId: number
  x: number
  y: number
  z: number
  /** STAR_SCALE 索引（命中 = 连击音阶；其余 0）。 */
  note: number
  kind: RingKind
}

export interface NextRingView {
  /** 星环方位 − 玩家方位（rad，正 = 前方迎面）。 */
  signedDelta: number
  /** 接近度 0..1（1 = 贴脸）。 */
  approach: number
  lane: -1 | 0 | 1
  kind: RingKind
  inSweetSpot: boolean
}

export interface GameView {
  score: number
  combo: number
  maxCombo: number
  hits: number
  misses: number
  fever: boolean
  feverIntensity: number
  riderLane: number
  nextRing: NextRingView | null
  rings: readonly StarRing[]
  /** 玩家世界方位 / 归一化转速 / 世界坐标（含曲柄起伏），供准星与相机。 */
  angle: number
  speed: number
  playerX: number
  playerY: number
  playerZ: number
  r: number
}

export interface GameResult {
  score: number
  hits: number
  misses: number
  maxCombo: number
  accuracy: number
  grade: Rank
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
const clamp01 = (v: number) => clamp(v, 0, 1)
const wrapTau = (a: number) => a - Math.floor(a / TAU) * TAU
/** 角差归一 (-π, π]。 */
export const wrapPi = (a: number) => {
  const w = wrapTau(a)
  return w > PI ? w - TAU : w
}

/** 私有确定性 PRNG（mulberry32）：只为本玩法播种，不进 sim/random 的全局流。 */
function seededRng(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6d2b79f5) | 0
    let t = Math.imul(s ^ (s >>> 15), 1 | s)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export interface SeatSpot {
  readonly i: number
  readonly horse: boolean
  readonly r: number
  readonly a: number
}

/**
 * slot → 马位（与 lands/china/rides.ts carouselSeatSpots 同式：先马外圈优先，再同圈两马正中站位，
 * 移动档再补内 0.6 / 外 0.7 站位；马角 = (i + (r > 5 ? 0 : 0.5)) / n）。L0 不引 rides.ts（Three 依赖），
 * 公式照抄，game.test.mjs 与真表逐位交叉验证。
 */
export function seatSpot(slot: number, rings: readonly (readonly [number, number])[], desktop: boolean): SeatSpot {
  const horses: { r: number; a: number; n: number }[] = []
  for (const [r, n] of rings) for (let i = 0; i < n; i++) horses.push({ r, a: ((i + (r > 5 ? 0 : 0.5)) / n) * TAU, n })
  const order = horses.map((_, i) => i).sort((a, c) => horses[c].r - horses[a].r || a - c)
  const spots: SeatSpot[] = order.map(i => ({ i, horse: true, r: horses[i].r, a: horses[i].a }))
  for (const i of order) spots.push({ i, horse: false, r: horses[i].r, a: horses[i].a + PI / horses[i].n })
  if (!desktop) for (const dr of [-0.6, 0.7]) for (const i of order) spots.push({ i, horse: false, r: horses[i].r + dr, a: horses[i].a })
  const k = Math.max(0, Math.floor(slot))
  return spots[k % spots.length]
}

/**
 * 12-10 玩家恒坐马背：本机玩家分到马间站位（座号 ≥ 马数 H）时，与同序那匹马（(m − H) % H）对调——玩家上马、原马上的 NPC 让到站位；
 * 任何 NPC 读到玩家那匹马都让开（同马不叠两人）。
 * k = 被读的座号；mine = 本机玩家座号（< 0 = 不在木马上）；total = 座表长；npc = 替 NPC 读。返回座表下标。纯函数。
 */
export function carouselSlotSwap(k: number, mine: number, H: number, total: number, npc: boolean): number {
  const n = Math.max(1, Math.floor(total))
  const s = Math.max(0, Math.floor(Number.isFinite(k) ? k : 0)) % n
  if (!(mine >= 0) || H <= 0 || H >= n) return s
  const m = Math.floor(mine) % n
  const my = m < H ? m : (m - H) % H
  // NPC 撞上玩家那匹马（对调来的 / 本地 fastFlow 跳队没进班次时座号会重）→ 让到玩家原站位或该马的同序站位
  if (npc) return s === my ? (m < H ? H + m : m) : s
  return s === m ? my : s
}

/** 本机玩家自己那座的座表下标（rider / 环绕机位 / fx 同口径）。 */
export function carouselMySpot(slot: number, rings: readonly (readonly [number, number])[], desktop: boolean): number {
  let H = 0
  for (const [, n] of rings) H += n
  return carouselSlotSwap(slot, slot, H, desktop ? 2 * H : 4 * H, false)
}

/** 连击倍率：首击 ×1，每连 +0.1，封顶 ×2。 */
export const comboMult = (combo: number) => 1 + 0.1 * Math.min(Math.max(0, combo - 1), 10)

/** 评级：零命中挂机不发券（NONE），参与命中即有 B/A 保底，认真对准连击拿 SS/SSS。 */
export function gradeOf(score: number, hits: number, misses: number, maxCombo: number): Rank {
  const total = hits + misses
  if (total === 0 || hits === 0) return 'NONE'
  const acc = hits / total
  if (acc >= 0.95 && maxCombo >= 12 && score >= 2600) return 'SSS'
  if (acc >= 0.85 && maxCombo >= 8) return 'SS'
  if (acc >= 0.7) return 'S'
  if (acc >= 0.4 || score >= 500) return 'A'
  return 'B'
}

export interface CarouselGame {
  /** 开一局：slot 座位批号、startClockT 园区时钟（s）、rings 转盘圈表、desktop 桌面档、galaMult 盛典活动倍率。 */
  begin(slot: number, startClockT: number, rings: readonly (readonly [number, number])[], desktop: boolean, galaMult?: number): void
  /** 每帧推进（园区时钟 t + 策马轴 axisY ∈ [-1,1]）；返回本帧事件（内部数组，下次调用清空）。 */
  step(t: number, axisY: number): GameEvent[]
  /** F 摘星：返回命中评级；空挥 / 冷却中返回 null（不断连击）。事件同 step 口径。 */
  hit(): HitGrade | null
  /** 当前事件队列（与 step 返回同一数组；step / hit 时清空）。 */
  events(): GameEvent[]
  /** 结算评级。 */
  finish(): GameResult
  /** 稳定引用的只读快照（零分配）。 */
  view(): GameView
}

export function createCarouselGame(): CarouselGame {
  const events: GameEvent[] = []
  const rings: StarRing[] = []
  const nextRingView: NextRingView = { signedDelta: 0, approach: 0, lane: 0, kind: 'star', inSweetSpot: false }
  const view: GameView = {
    score: 0, combo: 0, maxCombo: 0, hits: 0, misses: 0,
    fever: false, feverIntensity: 0, riderLane: 0, nextRing: null, rings,
    angle: 0, speed: 0, playerX: CX, playerY: HORSE_BASE_Y, playerZ: CZ, r: 0,
  }

  let started = false
  let rng: () => number = seededRng(1)
  let spot: SeatSpot = { i: 0, horse: true, r: 6.15, a: 0 }
  let baseY = HORSE_BASE_Y
  let galaMult = 1
  let lastT = 0
  let phi = 0
  let omega = 0
  let crank = 0
  let cooldownUntil = -1
  let nextId = 0
  let spawned = 0
  let nextSpawnTheta = 0

  const playerX = () => CX + view.r * Math.sin(phi)
  const playerZ = () => CZ + view.r * Math.cos(phi)

  function emit(type: GameEvent['type'], ring: StarRing | null, note: number): void {
    events.push({
      type,
      ringId: ring ? ring.id : -1,
      x: ring ? ring.x : playerX(),
      y: ring ? ring.y : view.playerY,
      z: ring ? ring.z : playerZ(),
      note,
      kind: ring ? ring.kind : 'star',
    })
  }

  function spawnRing(theta: number, t: number): void {
    const lane = ([-1, 0, 1] as const)[Math.floor(rng() * 3)] ?? 0
    const kind: RingKind = spawned % 5 === 4 ? 'feast' : rng() < 0.35 ? 'jade' : 'star'
    const th = wrapTau(theta)
    const ring: StarRing = {
      id: nextId++,
      theta: th,
      lane,
      kind,
      state: 'active',
      hitT: t + wrapPi(th - phi) / Math.max(omega, 0.02),
      x: CX + view.r * Math.sin(th),
      y: HORSE_BASE_Y + lane * LANE_DY,
      z: CZ + view.r * Math.cos(th),
      resolvedT: -1,
    }
    spawned++
    rings.push(ring)
    emit('ring-spawn', ring, 0)
  }

  function refreshView(): void {
    view.angle = phi
    view.playerX = playerX()
    view.playerZ = playerZ()
    const bob = spot.horse ? CAROUSEL_RIG.bobA * Math.sin(crank + (spot.i % 2 ? PI : 0)) : 0
    view.playerY = baseY + view.riderLane * LANE_DY + bob
    let best: StarRing | null = null
    let bestAbs = Infinity
    for (const ring of rings) {
      if (ring.state !== 'active') continue
      const d = Math.abs(wrapPi(ring.theta - phi))
      if (d < bestAbs) {
        bestAbs = d
        best = ring
      }
    }
    if (best) {
      const delta = wrapPi(best.theta - phi)
      nextRingView.signedDelta = delta
      nextRingView.approach = clamp01(1 - clamp(delta, 0, LOOKAHEAD_RAD) / LOOKAHEAD_RAD)
      nextRingView.lane = best.lane
      nextRingView.kind = best.kind
      nextRingView.inSweetSpot = Math.abs(delta) <= PERFECT_ANGLE && Math.abs(view.riderLane - best.lane) <= PERFECT_LANE
      view.nextRing = nextRingView
    } else view.nextRing = null
  }

  return {
    begin(slot, startClockT, ringTable, desktop, mult = 1) {
      spot = seatSpot(slot, ringTable, desktop)
      view.r = spot.r + (spot.horse ? 0.15 : 0)
      baseY = spot.horse ? HORSE_BASE_Y : STAND_BASE_Y
      galaMult = Math.max(0, mult)
      rng = seededRng((Math.floor(slot) * 2654435761 ^ Math.floor(startClockT * 1000)) >>> 0)
      const st = carouselState(startClockT)
      phi = wrapTau(spot.a + st.angle)
      omega = st.speed * CAROUSEL_RIG.rpm * (TAU / 60)
      crank = st.crank
      view.speed = st.speed
      lastT = startClockT
      cooldownUntil = -1
      nextId = 0
      spawned = 0
      nextSpawnTheta = wrapTau(phi + FIRST_AHEAD_RAD)
      rings.length = 0
      events.length = 0
      view.score = 0
      view.combo = 0
      view.maxCombo = 0
      view.hits = 0
      view.misses = 0
      view.fever = false
      view.feverIntensity = 0
      view.riderLane = 0
      started = true
      refreshView()
    },

    step(t, axisY) {
      events.length = 0
      if (!started) return events
      const dt = clamp(t - lastT, 0, 0.25)
      lastT = t
      const st = carouselState(t)
      phi = wrapTau(spot.a + st.angle)
      omega = st.speed * CAROUSEL_RIG.rpm * (TAU / 60)
      crank = st.crank
      view.speed = st.speed

      // 策马高度：有输入敏捷跟随（≈9/s），松手缓慢回中（≈1.7/s）
      const ay = clamp(axisY, -1, 1)
      if (Math.abs(ay) > 0.08) view.riderLane += (ay - view.riderLane) * Math.min(1, dt * 9)
      else view.riderLane += -view.riderLane * Math.min(1, dt * 1.7)
      view.riderLane = clamp(view.riderLane, -1, 1)
      if (Math.abs(view.riderLane) < 0.002) view.riderLane = 0

      const moving = st.speed > SPAWN_SPEED_MIN
      if (moving) {
        // 沿玩家前方确定性补环：间距 0.5–0.72 rad，永远保持前瞻内有环
        for (let guard = 0; guard < 16; guard++) {
          const ahead = wrapPi(nextSpawnTheta - phi)
          if (ahead >= LOOKAHEAD_RAD || ahead < -0.5) break
          spawnRing(nextSpawnTheta, t)
          nextSpawnTheta = wrapTau(nextSpawnTheta + RING_GAP_RAD + rng() * 0.22)
        }
      }

      for (let i = rings.length - 1; i >= 0; i--) {
        const ring = rings[i]
        if (ring.state === 'active') {
          if (!moving) {
            // 停转 / 上下客：剩余星环优雅撤场，不判 miss
            rings.splice(i, 1)
            continue
          }
          const delta = wrapPi(ring.theta - phi)
          ring.hitT = t + delta / Math.max(omega, 0.02)
          if (delta < -GOOD_ANGLE) {
            ring.state = 'missed'
            ring.resolvedT = t
            view.misses++
            view.combo = 0
            view.fever = false
            emit('miss', ring, 0)
          }
        } else if (t - ring.resolvedT > RESOLVED_KEEP_S) rings.splice(i, 1)
      }

      // Fever 强度：点燃平滑升 1，断连优雅衰减
      const target = view.fever ? 1 : 0
      view.feverIntensity += (target - view.feverIntensity) * Math.min(1, dt * (view.fever ? 2.5 : 0.9))
      if (view.feverIntensity < 0.002) view.feverIntensity = 0

      refreshView()
      return events
    },

    hit() {
      events.length = 0
      if (!started || lastT < cooldownUntil) return null
      let best: StarRing | null = null
      let bestAbs = Infinity
      for (const ring of rings) {
        if (ring.state !== 'active') continue
        const d = Math.abs(wrapPi(ring.theta - phi))
        if (d < bestAbs) {
          bestAbs = d
          best = ring
        }
      }
      const delta = best ? wrapPi(best.theta - phi) : Infinity
      const laneDiff = best ? Math.abs(view.riderLane - best.lane) : Infinity
      let grade: HitGrade | null = null
      if (best && Math.abs(delta) <= PERFECT_ANGLE && laneDiff <= PERFECT_LANE) grade = 'perfect'
      else if (best && Math.abs(delta) <= GOOD_ANGLE && laneDiff <= GOOD_LANE) grade = 'good'
      if (!grade || !best) {
        cooldownUntil = lastT + WHIFF_COOLDOWN_S
        return null
      }
      best.state = grade
      best.resolvedT = lastT
      view.hits++
      view.combo++
      view.maxCombo = Math.max(view.maxCombo, view.combo)
      if (view.combo >= FEVER_COMBO && !view.fever) {
        view.fever = true
        emit('fever-start', null, 0)
      }
      const k = grade === 'perfect' ? 1 : 0.6
      view.score += Math.round(BASE_SCORE[best.kind] * k * comboMult(view.combo) * (view.fever ? FEVER_MULT : 1) * galaMult)
      emit(grade, best, Math.min(view.combo - 1, STAR_SCALE.length - 1))
      refreshView()
      return grade
    },

    events() {
      return events
    },

    finish() {
      started = false
      const total = view.hits + view.misses
      return {
        score: view.score,
        hits: view.hits,
        misses: view.misses,
        maxCombo: view.maxCombo,
        accuracy: total > 0 ? view.hits / total : 0,
        grade: gradeOf(view.score, view.hits, view.misses, view.maxCombo),
      }
    },

    view() {
      return view
    },
  }
}