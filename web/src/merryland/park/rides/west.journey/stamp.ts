/**
 * 梦幻旅程 V2「同车厢打卡」纯逻辑（无 three，单测直跑）。
 *
 * - 沿途 5 处已有布景（B 道峡谷石笋 / 星穹、C 道迎面火车头、D 道金堆 / 宝箱）各配一盏岩墙顶小灯；本车厢经过该处前 PRE_S 秒灯渐亮，
 *   过点前后 [WIN_LO, WIN_HI] 秒为判定窗，窗内按 F = 打卡。窗外按不扣分，只短锁 LOCK_S 防连按。
 * - 同车厢 4 座：本机玩家按键；同组真人（联机注入）走 pressSeat；同车 NPC 按各自命中率（NPC_RATE）在窗内自动打。
 * - 车厢小牌 = 座 × 站灯格 + 两位打卡数；到站一行 toast。成就：同组 ≥ 2 真人全员全中 → ACH_CREW；本人全中 → ACH_STAMP。
 *
 * 时间口径：tau = 园区时钟 − 本趟 run.start（seat.ts JourneyRun），与编组姿态同源。
 */

/** 灯提前亮（秒）。 */
export const PRE_S = 1.6
/** 判定窗（相对过点，秒）：偏前——窗开时灯还在前方 2 m 多、视野里，过了身边再 0.2 s 关。 */
export const WIN_LO = -0.9
export const WIN_HI = 0.2
/** 窗外按键短锁（秒）。 */
export const LOCK_S = 0.5
/** 同车 NPC 命中率范围（每人一个）。 */
export const NPC_RATE = [0.5, 0.85] as const
export const ACH_CREW = 'merryland.journey.crew'
export const ACH_STAMP = 'merryland.journey.stamp'

type XZ = readonly [number, number]
type XYZ = readonly [number, number, number]

export interface StampStop {
  readonly name: string
  /** 车道上的过点（占地局部 x, z）。 */
  readonly at: XZ
  /** 小灯（占地局部，坐在低岩墙顶 y 1.0）。 */
  readonly lamp: XYZ
}

/**
 * 5 站（占地局部；车道 A z 2.4 / B 0 / C −2.4 / D −4.6，岩墙 z 1.2 / −1.2 / −3.5，墙顶 y 1.0）。
 * A 道矿洞不设站：停站时整列压在 A 道 x −9…3，后 4 节一发车就过矿洞，灯来不及提前亮。
 */
export const STOPS: readonly StampStop[] = [
  { name: '峡谷', at: [-3.0, 0], lamp: [-3.0, 1.0, -1.2] },
  { name: '星穹', at: [4.6, 0], lamp: [4.6, 1.0, 1.2] },
  { name: '火车头', at: [-7.0, -2.4], lamp: [-7.0, 1.0, -3.5] },
  { name: '金堆', at: [-2.3, -4.6], lamp: [-2.3, 1.0, -3.5] },
  { name: '宝箱', at: [6.6, -4.6], lamp: [6.6, 1.0, -3.5] },
]

/** 闭合折线（pts 末点 = 首点，acc 累计弧长）上离 (x, z) 最近点的弧长。 */
export function arcOf(pts: readonly { x: number; z: number }[], acc: readonly number[], x: number, z: number): number {
  let best = Infinity
  let s = 0
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1]
    const b = pts[i]
    const dx = b.x - a.x
    const dz = b.z - a.z
    const l2 = dx * dx + dz * dz
    const u = l2 > 1e-12 ? Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / l2)) : 0
    const d = Math.hypot(a.x + dx * u - x, a.z + dz * u - z)
    if (d < best) {
      best = d
      s = acc[i - 1] + (acc[i] - acc[i - 1]) * u
    }
  }
  return s
}

/**
 * 车厢弧长 sAt(tau)（单调不减、不取模）第一次越过 target（+ k·L）的时刻；(lo, hi] 内没越过 = NaN。
 * 先按 step 采样找区间，再二分到 1 ms。
 */
export function crossTau(sAt: (tau: number) => number, target: number, L: number, lo: number, hi: number, step = 1 / 30): number {
  const s0 = sAt(lo)
  let goal = target
  while (goal <= s0) goal += L
  let a = lo
  for (let t = lo + step; t < hi + step; t += step) {
    const b = Math.min(t, hi)
    if (sAt(b) >= goal) {
      let x = a
      let y = b
      while (y - x > 1e-3) {
        const m = (x + y) / 2
        if (sAt(m) >= goal) y = m
        else x = m
      }
      return y
    }
    a = b
  }
  return NaN
}

export type SeatRole = 'me' | 'real' | 'npc' | 'empty'

export interface StampSeat {
  readonly role: SeatRole
  /** 组 id（单人 −1）。 */
  readonly group: number
}

/** 0 = 未到 / 1 = 打上 / 2 = 错过。 */
export type Cell = 0 | 1 | 2
export type Press = 'hit' | 'early' | 'again' | 'none'

export interface StampResult {
  /** 本人打上几站 / 一共几站。 */
  readonly mine: number
  readonly n: number
  /** 本车厢打卡数 / 满数（有人的座 × 站）。 */
  readonly car: number
  readonly carMax: number
  /** 本人所在组的真人数 / 其中全中的人数。 */
  readonly real: number
  readonly realFull: number
  readonly awards: readonly string[]
}

/** 小 PRNG（mulberry32）。 */
export function rng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** 灯态：0 灭 / 1 预亮（k 0…1）/ 2 窗开 / 3 本人打上 / 4 本人错过。 */
export interface LampState {
  readonly s: 0 | 1 | 2 | 3 | 4
  readonly k: number
}

export class StampRound {
  /** 每站本车厢过点时刻（tau；NaN = 本趟不经过）。 */
  readonly cross: readonly number[]
  /** 按经过先后排的站下标（车厢小牌列序）。 */
  readonly order: readonly number[]
  readonly seats: readonly StampSeat[]
  /** cells[seat × n + stop]。 */
  readonly cells: Uint8Array
  /** 同车 NPC 本站打卡时刻（NaN = 这站没打上）。 */
  readonly npcAt: Float64Array
  readonly rates: readonly number[]
  readonly n: number
  readonly me: number
  private lock = -Infinity
  private closed: boolean[]

  constructor(cross: readonly number[], seats: readonly StampSeat[], seed: number) {
    this.cross = cross
    this.n = cross.length
    this.seats = seats
    this.me = seats.findIndex(s => s.role === 'me')
    this.order = cross.map((_, i) => i).filter(i => Number.isFinite(cross[i])).sort((a, b) => cross[a] - cross[b])
    this.cells = new Uint8Array(seats.length * this.n)
    this.npcAt = new Float64Array(seats.length * this.n).fill(NaN)
    this.closed = cross.map(c => !Number.isFinite(c))
    const r = rng(seed)
    this.rates = seats.map(s => (s.role === 'npc' ? NPC_RATE[0] + (NPC_RATE[1] - NPC_RATE[0]) * r() : 0))
    seats.forEach((s, k) => {
      if (s.role !== 'npc') return
      for (let i = 0; i < this.n; i++) {
        const hit = r() < this.rates[k]
        const u = r()
        if (hit && Number.isFinite(cross[i])) this.npcAt[k * this.n + i] = cross[i] + WIN_LO + 0.1 + (WIN_HI - WIN_LO - 0.2) * u
      }
    })
  }

  /** 此刻窗开着的站（没有 = −1）。 */
  openAt(tau: number): number {
    for (const i of this.order) if (tau >= this.cross[i] + WIN_LO && tau <= this.cross[i] + WIN_HI) return i
    return -1
  }

  /** 下一站（窗还没关的最早一站；全过 = −1）。 */
  nextAt(tau: number): number {
    for (const i of this.order) if (tau <= this.cross[i] + WIN_HI) return i
    return -1
  }

  /** 某座按键（seat 缺省 = 本机）。窗内且这站没打过 = hit；窗外短锁。 */
  press(tau: number, seat = this.me): Press {
    if (seat < 0 || seat >= this.seats.length) return 'none'
    const isMe = seat === this.me
    if (isMe && tau < this.lock) return 'none'
    const i = this.openAt(tau)
    if (i < 0) {
      if (isMe) this.lock = tau + LOCK_S
      return 'early'
    }
    const c = seat * this.n + i
    if (this.cells[c] === 1) return 'again'
    this.cells[c] = 1
    return 'hit'
  }

  /** 推进到 tau：NPC 到点打卡、窗关了没打的记错过。返回本帧新打上的格（seat × n + stop）。 */
  advance(tau: number): number[] {
    const lit: number[] = []
    for (let k = 0; k < this.seats.length; k++) {
      if (this.seats[k].role !== 'npc') continue
      for (let i = 0; i < this.n; i++) {
        const c = k * this.n + i
        if (this.cells[c] === 0 && tau >= this.npcAt[c]) {
          this.cells[c] = 1
          lit.push(c)
        }
      }
    }
    for (const i of this.order) {
      if (this.closed[i] || tau <= this.cross[i] + WIN_HI) continue
      this.closed[i] = true
      for (let k = 0; k < this.seats.length; k++) {
        const c = k * this.n + i
        if (this.seats[k].role !== 'empty' && this.cells[c] === 0) this.cells[c] = 2
      }
    }
    return lit
  }

  /** 所有站的窗都关了。 */
  get done(): boolean {
    return this.closed.every(Boolean)
  }

  hits(seat: number): number {
    let h = 0
    for (let i = 0; i < this.n; i++) if (this.cells[seat * this.n + i] === 1) h++
    return h
  }

  /** 本车厢打卡数。 */
  get car(): number {
    let h = 0
    for (const c of this.cells) if (c === 1) h++
    return h
  }

  lamp(i: number, tau: number): LampState {
    const c = this.cross[i]
    if (!Number.isFinite(c)) return { s: 0, k: 0 }
    const mine = this.me >= 0 ? this.cells[this.me * this.n + i] : 0
    if (mine === 1) return { s: 3, k: 1 }
    if (tau > c + WIN_HI) return this.me >= 0 ? { s: 4, k: 1 } : { s: 0, k: 0 }
    if (tau >= c + WIN_LO) return { s: 2, k: 1 }
    const pre = c + WIN_LO - PRE_S
    if (tau >= pre) return { s: 1, k: (tau - pre) / PRE_S }
    return { s: 0, k: 0 }
  }

  result(): StampResult {
    const n = this.order.length
    const myGroup = this.me >= 0 ? this.seats[this.me].group : -2
    let real = 0
    let realFull = 0
    let carMax = 0
    this.seats.forEach((s, k) => {
      if (s.role !== 'empty') carMax += n
      if ((s.role === 'me' || s.role === 'real') && (k === this.me || s.group === myGroup)) {
        real++
        if (this.hits(k) === n) realFull++
      }
    })
    const mine = this.me >= 0 ? this.hits(this.me) : 0
    return { mine, n, car: this.car, carMax, real, realFull, awards: stampAwards(mine, n, real, realFull) }
  }
}

/** 成就：同组 ≥ 2 真人全员全中 → 同车好友；本人全中 → 全程打卡。 */
export function stampAwards(mine: number, n: number, real: number, realFull: number): string[] {
  const a: string[] = []
  if (n <= 0) return a
  if (real >= 2 && realFull === real) a.push(ACH_CREW)
  if (mine === n) a.push(ACH_STAMP)
  return a
}

const ACH_LABEL: Record<string, string> = { [ACH_CREW]: '同车好友', [ACH_STAMP]: '一站不落' }

/** 到站一行 toast。 */
export function stampToast(r: StampResult): string {
  const tail = r.awards.map(a => ACH_LABEL[a]).filter(Boolean)
  return `梦幻旅程打卡 ${r.mine}/${r.n} · 这节车厢 ${r.car}/${r.carMax}${tail.length ? ` · ${tail.join(' · ')}` : ''}`
}

/** HUD 一行（乘坐段）。 */
export function stampHud(round: StampRound, tau: number): string {
  const open = round.openAt(tau)
  if (open >= 0) {
    const got = round.me >= 0 && round.cells[round.me * round.n + open] === 1
    return got ? `打上了 · ${STOPS[open]?.name ?? ''}` : `F 打卡 · ${STOPS[open]?.name ?? ''}`
  }
  const next = round.nextAt(tau)
  if (next >= 0) {
    const pre = round.cross[next] + WIN_LO - PRE_S
    return tau >= pre ? `${STOPS[next]?.name ?? ''}的灯亮了 · 准备 F` : `沿途灯亮按 F 打卡 · 车厢 ${round.car}`
  }
  const r = round.result()
  return `你 ${r.mine}/${r.n} · 车厢 ${r.car}/${r.carMax}`
}
