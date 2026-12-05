/**
 * IDOK-644 V2 同班分组（12-05）：排队与分座的单位从「人」扩成「组」（1–4 人，组 id）。纯逻辑，无 three / DOM，Node 单测。
 *
 * - 组：一家人 / 一对情侣 / 几个朋友一起进牌坊、在队里挨着站、上同一班、坐同一节车厢（同一排相邻座）。
 *   游客的组由人流（life/sim.ts）在出发去流程项目时就地拉伴、或开场 / 跟随落位时按 rollGroupSize 成组；
 *   玩家的组 = 玩家 + 同房间的真人同伴（setRideParty 注入；没联机 = 单人组）。
 * - 分座 planBoarding：按队序一组一组放；放不下就整组等下一班（不拆组），它后面只有单人组能补空位（单人补空），别的组照队序等。
 * - 座位布局 SEAT_LAYOUT：car = 每节车厢 / 每舱座数，row = 每排座数；没登记的项目整班当一节、一排（按队序连续坐）。
 * - 本班名单 publishBatch / rideBatch：人流放行时登记，项目插件（如梦幻旅程打卡）按座位找同车厢的人。
 */

/** 队列里的一个人；group < 0 = 单人（不与任何人成组）；size = 占几个座（玩家带真人同伴时 > 1）。 */
export interface QueueEntry {
  readonly id: number
  readonly group: number
  readonly size?: number
}

export interface SeatLayout {
  /** 本班座位数。 */
  readonly capacity: number
  /** 每节车厢（舱）座数：同组不跨节。 */
  readonly car: number
  /** 每排座数：≤ row 人的组坐同一排相邻座。 */
  readonly row: number
}

/** 各项目座位布局（座号 = 节 × car + 排 × row + 列，与项目 seat 函数的 slot 口径一致）。 */
export const SEAT_LAYOUT: Readonly<Record<string, { readonly car: number; readonly row: number }>> = {
  // 6 节 × 2 排 × 2 座（rides/west.journey/seat.ts seatOf：前排左右 = 0 1，后排左右 = 2 3）
  'west.journey': { car: 4, row: 2 },
  // 8 节客车 × 1 排 × 2 座（rides/pacific.coaster/seat.ts seatList：每节外侧 = 偶数号，站台侧 = 奇数号）
  'pacific.coaster': { car: 2, row: 2 },
  // 画舫 3 舱 × 2 排 × 2 张双人凳（rides/mantuoluo.cruise/crew.ts seatXZ：每排左起 0 1 | 2 3，凳 = 相邻两座）
  'mantuoluo.cruise': { car: 8, row: 2 },
}

export function seatLayout(id: string, capacity: number): SeatLayout {
  const cap = Math.max(1, Math.floor(capacity))
  const l = SEAT_LAYOUT[id]
  const car = Math.max(1, Math.min(cap, l?.car ?? cap))
  const row = Math.max(1, Math.min(car, l?.row ?? car))
  return { capacity: cap, car, row }
}

export interface SeatPick {
  /** 队列下标（queue[index]）。 */
  readonly index: number
  readonly id: number
  readonly group: number
  /** 首座号；size > 1 的条目占 seat … seat + size − 1（同排先、再下一排）。 */
  readonly seats: readonly number[]
}

export interface BoardPlan {
  /** 本班上车的人（按队序）。 */
  readonly picks: readonly SeatPick[]
  /** 留在队里的队列下标（按原队序）。 */
  readonly rest: readonly number[]
}

/** 单人补空最多往后看几人（队首 capacity 人之外再看这么多）。 */
export const FILL_LOOKAHEAD = 8

interface Unit {
  readonly idx: number[]
  readonly size: number
}

/** 连续同组（group ≥ 0）并成一个单位；group < 0 各自一个单位。 */
function unitsOf(q: readonly QueueEntry[]): Unit[] {
  const out: Unit[] = []
  for (let i = 0; i < q.length; i++) {
    const e = q[i]
    const sz = Math.max(1, Math.floor(e.size ?? 1))
    const last = out[out.length - 1]
    if (last && e.group >= 0 && q[last.idx[last.idx.length - 1]].group === e.group) {
      last.idx.push(i)
      ;(last as { size: number }).size += sz
    } else out.push({ idx: [i], size: sz })
  }
  return out
}

/**
 * 一班放行：返回上车名单（含座号）与留队下标。
 * 规则：按队序逐组放；能放就放（同节车厢、≤ row 人同一排相邻），放不下整组留队等下一班；
 * 第一个放不下的组之后，只有单人组（1 座）还能补空位，且只看队首 capacity + FILL_LOOKAHEAD 人以内。
 */
export function planBoarding(queue: readonly QueueEntry[], layout: SeatLayout, lookahead = FILL_LOOKAHEAD): BoardPlan {
  const { capacity, car, row } = layout
  const nCars = Math.ceil(capacity / car)
  // 每排已坐几人（列从左往右坐，空位总在右端）
  const rowsPerCar = Math.ceil(car / row)
  const rowLen = (c: number, r: number) => Math.max(0, Math.min(row, Math.min(car, capacity - c * car) - r * row))
  const used: number[][] = Array.from({ length: nCars }, () => new Array<number>(rowsPerCar).fill(0))
  const freeIn = (c: number) => {
    let n = 0
    for (let r = 0; r < rowsPerCar; r++) n += rowLen(c, r) - used[c][r]
    return n
  }
  let free = capacity

  /** 第 c 节某排还剩几座。 */
  const left = (c: number, r: number) => rowLen(c, r) - used[c][r]
  /** 同一排装得下 size 人的最紧那排（没有 = -1）。 */
  const rowFit = (c: number, size: number) => {
    let best = -1
    for (let r = 0; r < rowsPerCar; r++) if (left(c, r) >= size && (best < 0 || left(c, r) < left(c, best))) best = r
    return best
  }
  /** 把 size 人放进第 c 节：能同排就同排（最紧那排）；否则空排优先（一家人前后两排），余下放最紧装得下的一排，再不行按排序补。 */
  const fitCar = (c: number, size: number): number[] | null => {
    if (freeIn(c) < size) return null
    const plan: [number, number][] = []
    const r0 = size <= row ? rowFit(c, size) : -1
    if (r0 >= 0) plan.push([r0, size])
    else {
      const u = used[c].slice()
      let need = size
      for (let r = 0; r < rowsPerCar && need > 0; r++) {
        const len = rowLen(c, r)
        if (u[r] === 0 && len > 0 && len <= need) {
          plan.push([r, len])
          u[r] = len
          need -= len
        }
      }
      while (need > 0) {
        let best = -1
        for (let r = 0; r < rowsPerCar; r++) {
          const l = rowLen(c, r) - u[r]
          if (l >= need && (best < 0 || l < rowLen(c, best) - u[best])) best = r
        }
        if (best < 0) for (let r = 0; r < rowsPerCar && best < 0; r++) if (rowLen(c, r) - u[r] > 0) best = r
        if (best < 0) return null
        const n = Math.min(need, rowLen(c, best) - u[best])
        plan.push([best, n])
        u[best] += n
        need -= n
      }
      plan.sort((a, b) => a[0] - b[0])
    }
    const out: number[] = []
    for (const [r, n] of plan) {
      for (let k = 0; k < n; k++) out.push(c * car + r * row + used[c][r] + k)
      used[c][r] += n
    }
    return out
  }

  /** 单人：最满的那节补空（同样满取靠前）；组：先找能同排的最前一节，再找装得下的最前一节；比一节还大：从空节起连放几节。 */
  const place = (size: number): number[] | null => {
    if (size > free) return null
    if (size > car) {
      const k = Math.ceil(size / car)
      for (let c = 0; c + k <= nCars; c++) {
        let ok = true
        for (let j = 0; j < k; j++) if (freeIn(c + j) !== Math.min(car, capacity - (c + j) * car)) ok = false
        if (!ok) continue
        const out: number[] = []
        let need = size
        for (let j = 0; need > 0; j++) {
          const n = Math.min(need, freeIn(c + j))
          out.push(...fitCar(c + j, n)!)
          need -= n
        }
        return out
      }
      return null
    }
    if (size === 1) {
      let best = -1
      for (let c = 0; c < nCars; c++) {
        const f = freeIn(c)
        if (f > 0 && (best < 0 || f < freeIn(best))) best = c
      }
      return best < 0 ? null : fitCar(best, 1)
    }
    if (size <= row) for (let c = 0; c < nCars; c++) if (rowFit(c, size) >= 0) return fitCar(c, size)
    for (let c = 0; c < nCars; c++) if (freeIn(c) >= size) return fitCar(c, size)
    return null
  }

  const picks: SeatPick[] = []
  const taken = new Set<number>()
  const limit = capacity + Math.max(0, lookahead)
  let blocked = false
  for (const u of unitsOf(queue)) {
    if (free <= 0) break
    if (blocked) {
      if (u.idx[0] >= limit) break
      if (u.size !== 1) continue
    }
    const seats = place(u.size)
    if (!seats) {
      blocked = true
      continue
    }
    free -= u.size
    let o = 0
    for (const i of u.idx) {
      const e = queue[i]
      const n = Math.max(1, Math.floor(e.size ?? 1))
      picks.push({ index: i, id: e.id, group: e.group, seats: seats.slice(o, o + n) })
      o += n
      taken.add(i)
    }
  }
  const rest: number[] = []
  for (let i = 0; i < queue.length; i++) if (!taken.has(i)) rest.push(i)
  return { picks, rest }
}

/** 同组在队里挨着站：组心落在原来的整数队位上，组员往组心收拢（不越过前后组，玩家单人队位不变）。 */
export const GROUP_PACK = 0.6

/** 队列每人的队位（可为小数，喂 Rider.setSlot / 队位采样）。 */
export function queueSlots(queue: readonly QueueEntry[], out: number[] = []): number[] {
  out.length = queue.length
  let i = 0
  while (i < queue.length) {
    let j = i + 1
    const g = queue[i].group
    if (g >= 0) while (j < queue.length && queue[j].group === g) j++
    const n = j - i
    const mid = i + (n - 1) / 2
    for (let k = i; k < j; k++) out[k] = mid + (k - mid) * (n > 1 ? GROUP_PACK : 1)
    i = j
  }
  return out
}

/** 游客成组比例：单人 / 两人（情侣、朋友）/ 三口之家 / 四人。 */
export const GROUP_MIX: readonly (readonly [number, number])[] = [
  [1, 0.35],
  [2, 0.35],
  [3, 0.18],
  [4, 0.12],
]

/** u ∈ [0, 1) → 组人数（按 GROUP_MIX）。 */
export function rollGroupSize(u: number): number {
  let acc = 0
  for (const [n, p] of GROUP_MIX) {
    acc += p
    if (u < acc) return n
  }
  return GROUP_MIX[GROUP_MIX.length - 1][0]
}

/** 拉伴半径（米）：出发去流程项目时，身边这么近、正在逛的游客一起走。 */
export const RECRUIT_M = 5

// ── 本班名单（人流放行 → 项目插件） ─────────────────────────────────────

export type BatchKind = 'player' | 'remote' | 'npc'

export interface BatchSeat {
  readonly seat: number
  readonly kind: BatchKind
  /** 游客下标 / 玩家 -1 / 同伴在 party 里的序号。 */
  readonly id: number
  /** 组 id（单人 -1；玩家组 = PLAYER_GROUP）。 */
  readonly group: number
}

export interface RideBatch {
  /** 第几班（同一项目递增）。 */
  readonly serial: number
  readonly layout: SeatLayout
  readonly seats: readonly BatchSeat[]
}

/** 玩家组的组 id（与游客组 id 不撞）。 */
export const PLAYER_GROUP = 1 << 30

const batches = new Map<string, RideBatch>()
const mine = new Map<string, RideBatch>()

export function publishBatch(id: string, layout: SeatLayout, seats: readonly BatchSeat[]): RideBatch {
  const b: RideBatch = { serial: (batches.get(id)?.serial ?? 0) + 1, layout, seats }
  batches.set(id, b)
  if (seats.some(s => s.kind === 'player')) mine.set(id, b)
  return b
}

/** 玩家最近坐的那一班（玩家坐着时后面又放了一班也不变）；没坐过 = null。 */
export function playerBatch(id: string): RideBatch | null {
  return mine.get(id) ?? null
}

/** 这个项目最近一班的名单（没放行过 = null）。 */
export function rideBatch(id: string): RideBatch | null {
  return batches.get(id) ?? null
}

const queues = new Map<string, readonly QueueEntry[]>()

/** 人流重排队位时登记当前队列（队首在前；验收 / Agent 探针看成组用）。 */
export function publishQueue(id: string, q: readonly QueueEntry[]): void {
  queues.set(id, q.map(e => ({ id: e.id, group: e.group, size: e.size })))
}

/** 这个项目当前队列（没登记 = 空）。 */
export function rideQueue(id: string): readonly QueueEntry[] {
  return queues.get(id) ?? []
}

/** 某座所在车厢的全部人（含自己），按座号。 */
export function carMates(b: RideBatch, seat: number): BatchSeat[] {
  const c = Math.floor(seat / b.layout.car)
  return b.seats.filter(s => Math.floor(s.seat / b.layout.car) === c).sort((x, y) => x.seat - y.seat)
}

// ── 玩家的组（联机后由房间层注入同伴） ─────────────────────────────────

let party: () => readonly string[] = () => []

/** 注入「同房间的真人同伴」（不含自己）；没联机不调用 = 单人组。 */
export function setRideParty(fn: (() => readonly string[]) | null): void {
  party = fn ?? (() => [])
}

/** 玩家组的真人同伴 id（不含自己）。 */
export function rideParty(): readonly string[] {
  return party()
}
