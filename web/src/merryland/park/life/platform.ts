/**
 * 站台（L0 纯逻辑，零 THREE / DOM；12-10 晚从 sim.ts 拆出）：
 * - spreadSeats：玩家那班坐不满时把连号座位均匀撒开；
 * - stackOffset：上座点同点叠人的错开量；
 * - createExitFile：离场单列——离座走线 + 出口通道上的人（NPC、本机玩家、联机真人）按离出口通道终点的剩余米数
 *   （Rider.exitLeft）排成一列，后一位停在前一位身后 EXIT_GAP_M（有真人 EXIT_GAP_HUMAN_M），过了出口通道终点（出口闸外）才散开。
 *   按位置排、不按身份排：谁离出口近谁先走，玩家插进人流后身后的 NPC 让他，前面的 NPC 照走，真人之间同理。
 */
import type {FlowPeerState} from '../play/peers.ts'
import {makeTrack, projectOn, type Rider, type Track} from '../play/ride-flow.ts'
import type {XZ} from '../survey.ts'
import type {SeatLayout} from './ride-groups.ts'

const STACK_COL = [0, 0.6, -0.6] as const

/**
 * 玩家那班坐不满时把连号座位均匀撒开（隔座分），环绕帧里不留整片空座。seats[k] = 第 k 个 pick 的座号（原地改）；group[k] = 组 id（-1 单人）。
 * 多节（car < capacity）：用到的节按节号升序第 u 名（共 U 节）→ 新节 floor(u × nCars / U)，节内位置不变（同组不跨节）。
 * 单节：同组相邻的 pick 合成一个单元，C − T 个空座平均插进单元之间：第 u 单元新起座 = cum + floor(u × (C − T) / 单元数)，单元内相对偏移不变（大组后面不多空）。
 * 前提不满足（坐满、越界、重号、单节单元座号不连续）→ 不改，返回 false。
 */
export function spreadSeats(seats: number[][], group: readonly number[], layout: SeatLayout): boolean {
  const C = layout.capacity
  let T = 0
  const seen = new Set<number>()
  for (const ss of seats) {
    for (const v of ss) {
      if (!Number.isInteger(v) || v < 0 || v >= C || seen.has(v)) return false
      seen.add(v)
      T++
    }
  }
  if (T === 0 || T >= C) return false
  const car = Math.max(1, Math.floor(layout.car))
  if (car < C) {
    const nCars = Math.floor(C / car)
    // 同组（含玩家与远端同伴）必须在同一节，否则按节撒会拆组 → 不改
    for (let k = 0; k < seats.length; k++) {
      const ss = seats[k]
      if (ss.length === 0) continue
      const c0 = Math.floor(ss[0] / car)
      for (const v of ss) if (Math.floor(v / car) !== c0) return false
      for (let m = k + 1; m < seats.length; m++) {
        if (group[m] !== -1 && group[m] === group[k] && seats[m].length > 0 && Math.floor(seats[m][0] / car) !== c0)
          return false
      }
    }
    const used = [...new Set([...seen].map(v => Math.floor(v / car)))].sort((x, y) => x - y)
    const U = used.length
    if (U >= nCars || used[U - 1] >= nCars) return false
    for (const ss of seats) {
      for (let j = 0; j < ss.length; j++) {
        const u = used.indexOf(Math.floor(ss[j] / car))
        ss[j] = Math.floor((u * nCars) / U) * car + (ss[j] % car)
      }
    }
    return true
  }
  // 单节：切单元（同组相邻 pick 合一），每单元座号须从最小号起连续
  const starts: number[] = []
  const ends: number[] = []
  const unitGroups = new Set<number>()
  for (let k = 0; k < seats.length; k++) {
    if (seats[k].length === 0) continue
    const g = group[k]
    if (starts.length > 0 && g !== -1 && g === group[ends[ends.length - 1]]) ends[ends.length - 1] = k
    else {
      // 同组号隔开出现（不相邻）→ 撒开会拆组，不改
      if (g !== -1) {
        if (unitGroups.has(g)) return false
        unitGroups.add(g)
      }
      starts.push(k)
      ends.push(k)
    }
  }
  const mins: number[] = []
  for (let u = 0; u < starts.length; u++) {
    let lo = Infinity
    let n = 0
    for (let k = starts[u]; k <= ends[u]; k++)
      for (const v of seats[k]) {
        lo = Math.min(lo, v)
        n++
      }
    for (let k = starts[u]; k <= ends[u]; k++) for (const v of seats[k]) if (v - lo >= n) return false
    mins.push(lo)
  }
  let cum = 0
  const nU = starts.length
  for (let u = 0; u < nU; u++) {
    const shift = cum + Math.floor((u * (C - T)) / nU) - mins[u]
    for (let k = starts[u]; k <= ends[u]; k++) {
      const ss = seats[k]
      for (let j = 0; j < ss.length; j++) ss[j] += shift
      cum += ss.length
    }
  }
  return true
}

/** 第 slot 座在上座点的错开量（米）：k = slot % 6，横 [0, 0.6, -0.6][k % 3]，向后 k < 3 ? 0 : 0.6；yaw = 0 朝 -Z，右 = (cos y, -sin y)，后 = (sin y, cos y)。 */
export function stackOffset(slot: number, yaw: number, out: {x: number; z: number}): void {
  const k = Number.isFinite(slot) && slot > 0 ? Math.floor(slot) % 6 : 0
  const col = STACK_COL[k % 3]
  const row = k < 3 ? 0 : 0.6
  const c = Math.cos(yaw)
  const s = Math.sin(yaw)
  out.x = col * c + row * s
  out.z = -col * s + row * c
}

/** 离场单列：NPC 之间的前后间距（米，同排队 GAP_QUEUE 档）。 */
export const EXIT_GAP_M = 0.6
/** 离场单列：前后有一方是真人（本机玩家 / 联机）时的间距（米，同排队 GAP_PLAYER）。 */
export const EXIT_GAP_HUMAN_M = 0.8
/** 联机真人离出口通道中线这么近（米）才算走在通道里。 */
const PEER_LANE_M = 1.2
/** 离座中的联机真人离出口通道起点这么近（米）才排进来（站台另一头还没起身的不挡人）。 */
const PEER_MERGE_M = 3
/** 本机玩家 exitLeft 多久没报（秒）就当已经不在离场（flow-session 每帧报）。 */
const PLAYER_LIVE_S = 0.5
/** 出口闸「同时在闸口」的计数半径（米，沿通道前后各这么远 = 1 m 长闸道）：验收 / 诊断用。 */
export const EXIT_GATE_ZONE_M = 0.5

const K_NPC = 0
const K_PLAYER = 1
const K_PEER = 2

export interface ExitFile {
  /** 本机玩家离场：报本帧 exitLeft（项目 id；NaN = 不在离场），返回上一步算出的下限（-Infinity = 无限制）。 */
  player(id: string, left: number, now: number): number
  /**
   * 每步一次（NPC 步进前）：项目 id 的离座 / 出口段的人按 exitLeft 从小到大排，后一位下限 = 前一位 exitLeft + 间距；
   * 返回这一步离出口闸 EXIT_GATE_ZONE_M 内的人数（诊断）。
   */
  sync(
    id: string,
    exitPath: readonly XZ[],
    exitGate: XZ,
    riders: ReadonlyMap<number, Rider>,
    peers: readonly Readonly<FlowPeerState>[],
    now: number,
  ): number
}

export function createExitFile(): ExitFile {
  const tracks = new Map<string, {t: Track; gateLeft: number}>()
  // 本步排队表（复用，零分配）：left / 种类 / 骑手
  const left: number[] = []
  const kind: number[] = []
  const who: (Rider | null)[] = []
  const order: number[] = []
  let pId = ''
  let pLeft = Number.NaN
  let pAt = -Infinity
  let pCap = -Infinity

  function trackOf(id: string, exitPath: readonly XZ[], exitGate: XZ): {t: Track; gateLeft: number} {
    let e = tracks.get(id)
    if (!e) {
      const t = makeTrack(exitPath)
      e = {t, gateLeft: t.len - projectOn(t, exitGate[0], exitGate[1]).s}
      tracks.set(id, e)
    }
    return e
  }

  function push(l: number, k: number, r: Rider | null): void {
    const n = order.length
    left[n] = l
    kind[n] = k
    who[n] = r
    // 插入排序（每个项目同时离场的人 ≤ 一班 + 几位真人）
    let j = n
    while (j > 0 && left[order[j - 1]] > l) {
      order[j] = order[j - 1]
      j--
    }
    order[j] = n
  }

  return {
    player(id, l, now) {
      if (id !== pId) pCap = -Infinity
      pId = id
      pLeft = l
      pAt = now
      return Number.isFinite(l) ? pCap : -Infinity
    },
    sync(id, exitPath, exitGate, riders, peers, now) {
      order.length = 0
      for (const r of riders.values()) {
        const st = r.stage
        if (st !== 'unseating' && st !== 'exit') continue
        const l = r.exitLeft
        if (Number.isFinite(l)) push(l, K_NPC, r)
      }
      const playerHere = pId === id && now - pAt <= PLAYER_LIVE_S && Number.isFinite(pLeft)
      if (playerHere) push(pLeft, K_PLAYER, null)
      if (peers.length > 0) {
        const {t} = trackOf(id, exitPath, exitGate)
        const e0 = exitPath[0]
        for (const p of peers) {
          if (p.stage === 'exit') {
            const pr = projectOn(t, p.x, p.z)
            if (pr.d <= PEER_LANE_M && pr.s < t.len - 1e-3) push(t.len - pr.s, K_PEER, null)
          } else if (p.stage === 'unseating') {
            const d = Math.hypot(p.x - e0[0], p.z - e0[1])
            if (d <= PEER_MERGE_M) push(t.len + d, K_PEER, null)
          }
        }
      }
      if (order.length === 0) {
        if (pId === id) pCap = -Infinity
        return 0
      }
      const gateLeft = trackOf(id, exitPath, exitGate).gateLeft
      let atGate = 0
      for (let k = 0; k < order.length; k++) {
        const i = order[k]
        let cap = -Infinity
        if (k > 0) {
          const j = order[k - 1]
          cap = left[j] + (kind[i] !== K_NPC || kind[j] !== K_NPC ? EXIT_GAP_HUMAN_M : EXIT_GAP_M)
        }
        if (kind[i] === K_NPC) who[i]?.setExitCap(cap)
        else if (kind[i] === K_PLAYER) pCap = cap
        if (Math.abs(left[i] - gateLeft) <= EXIT_GATE_ZONE_M) atGate++
      }
      if (!playerHere && pId === id) pCap = -Infinity
      return atGate
    },
  }
}
