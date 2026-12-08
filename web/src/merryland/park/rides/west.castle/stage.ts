// V2 请上台：举手窗、点人、上台走位、选牌、揭牌的纯逻辑（无 three，单测直接跑）。
// 时钟 t = 玩家本趟 rideT：0–5.5 s 入场，5.5–34.5 s 就座看演出，34.5–40 s 散场（seat.ts 同一组常数）。

export const walkSeconds = 5.5
export const showSeconds = 40
export const seatedEnd = showSeconds - walkSeconds
export const rows = 8
export const columns = 5
/** 魔术帽（台中）z；台面前沿 / 后沿 z、台面高、帽口高（帽口朝上搁在黄铜高脚架上）。 */
export const stageZ = -5.05
export const stageFront = -3.85
export const stageBack = -5.85
export const stageTop = 0.49
export const hatTop = 1.62

export const raiseFrom = 6
export const raiseTo = 10.5
export const walkMps = 1.7
export const cardCount = 4
/** 台上不再按 F 这么久就定下高亮那张。 */
export const holdSeconds = 2
export const npcPressGap = 0.75
/** 被选牌缩没 → 帽里同一张升起 → 停一会再回座。 */
export const vanishSeconds = 0.4
export const riseSeconds = 1.6
export const revealSeconds = 3
/** 回到座位后离散场起步至少留这么多。 */
export const backMargin = 0.4
export const raiseChance = 0.4

export function chair(row: number, column: number) {
  return {
    x: (column - 2) * 0.75,
    z: -2.85 + row * 0.87,
    y: 0.48 + row * 0.18,
  }
}

export type P3 = readonly [number, number, number]

/** 舞台台口正中两级木阶（局部 x、宽、每级高、台口 z、总进深）。 */
export const stairs = { x: 0, w: 0.7, step: 0.165, front: stageFront, depth: 0.3 }
/** 台上站位（眼位）：台口偏右，侧身对着帽、牌扇和魔术师，不挡观众看帽。 */
export const spot: P3 = [0.55, stageTop + 1.6, -4.0]
/** 魔术师站位：帽左后方，侧身朝帽和台上助手；远离帽子一侧的手举杖（magician.ts），不压牌扇。 */
export const magician = { x: -0.95, z: -5.3, yaw: 0.9 }
/** 悬球：魔术师魔杖指着的牌扇上方。 */
export const orb = { x: 0, y: 2.9, z: -5.62 }
/** 牌扇：帽后黄铜立杆顶上张开四张大扑克，牌心离轴 r、相邻夹角 step；越右越靠前。 */
export const card = { w: 0.4, h: 0.56 }
export const fan = { x: 0, y: 1.55, z: -5.5, r: 0.55, step: 0.5 }
export const cards = Array.from({ length: cardCount }, (_, i) => {
  const roll = ((cardCount - 1) / 2 - i) * fan.step
  return { x: fan.x - Math.sin(roll) * fan.r, y: fan.y + Math.cos(roll) * fan.r, z: fan.z + i * 0.02, roll }
})
export const hatCard = { x: 0, y0: hatTop - 0.17, y1: 2.12, z: stageZ }
/** 台上第一视角看的点：选牌看帽、牌扇、魔术师三者中间，略跟高亮那张；揭牌看帽口和升起的牌。 */
export const pickView = { x: -0.05, y: 1.93, z: -5.35, follow: 0.15 }
export const revealView = { x: -0.1, y: 2, z: -5.2 }

/** 两侧走道中线（座区块外沿 ±2.125，侧墙内面 ±2.42）。 */
export const lane = 2.15
/** 走哪侧走道：左两列走左、右两列走右，正中一列按排单双分。 */
export const side = (slot: number) => {
  const col = slot % columns
  return col < 2 ? -1 : col > 2 ? 1 : Math.floor(slot / columns) % 2 ? -1 : 1
}

/** 本排座位 → 本排前沿 → 侧走道逐排下 → 第一排前横走到台中 → 两级台阶 → 台口站位（眼位，大厅局部系）。 */
export function tripPath(slot: number): P3[] {
  const row = Math.floor(slot / columns) % rows
  const c = chair(row, slot % columns)
  const sx = side(slot)
  const aisle = (r: number) => {
    const k = chair(r, 0)
    return [sx * lane, k.y - 0.35 + 1.6, k.z - 0.35] as P3
  }
  const pts: P3[] = [[c.x, c.y + 0.82, c.z], [c.x, c.y - 0.35 + 1.6, c.z - 0.35]]
  for (let r = row; r >= 0; r--) pts.push(aisle(r))
  const s = stairs.step
  const f = stairs.front
  pts.push([sx * 2.0, 1.6, f + 0.45], [stairs.x, 1.6, f + 0.45], [stairs.x, 1.6 + s, f + 0.23], [stairs.x, 1.6 + s * 2, f + 0.07], [stairs.x + 0.2, spot[1], f - 0.1], spot)
  return pts
}

export function pathLength(pts: readonly P3[]): number {
  let n = 0
  for (let i = 1; i < pts.length; i++) n += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1], pts[i][2] - pts[i - 1][2])
  return n
}

/** 沿折线走 d 米：写 out 位置，返回该段水平走向（单位 xz）。 */
export function along(pts: readonly P3[], d: number, out: number[]): [number, number] {
  let rest = Math.max(0, d)
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i]
    const len = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2])
    if (rest <= len || i === pts.length - 1) {
      const u = len > 0 ? Math.min(1, rest / len) : 1
      for (let k = 0; k < 3; k++) out[k] = a[k] + (b[k] - a[k]) * u
      const h = Math.hypot(b[0] - a[0], b[2] - a[2]) || 1
      return [(b[0] - a[0]) / h, (b[2] - a[2]) / h]
    }
    rest -= len
  }
  for (let k = 0; k < 3; k++) out[k] = pts[0][k]
  return [0, -1]
}

const lengths = Array.from({ length: rows * columns }, (_, s) => pathLength(tripPath(s)))
export const tripLength = (slot: number) => lengths[((slot % lengths.length) + lengths.length) % lengths.length]
/** 回座最晚起步时刻：保证散场前坐回原位。 */
export const backBy = (slot: number) => seatedEnd - tripLength(slot) / walkMps - backMargin

/** 本班除玩家外有 n 位游客：按座号顺序占座（框架放行时按队序给 0..批量-1）。 */
export function npcSlots(n: number, playerSlot: number): number[] {
  const out: number[] = []
  for (let s = 0; s < rows * columns && out.length < n; s++) if (s !== playerSlot) out.push(s)
  return out
}

/** 举手的游客：每人按概率，最多 max 人；有游客就至少一位举手，免得没人上台。 */
export function pickRaisers(slots: readonly number[], rand: () => number, max: number, chance = raiseChance): number[] {
  const up = slots.filter(() => rand() < chance).slice(0, max)
  if (!up.length && slots.length && max > 0) up.push(slots[Math.floor(rand() * slots.length)])
  return up
}

export type Who = 'player' | 'npc' | null

/** 玩家举了手必选玩家；否则从举手游客里抽两位挑离台近的那位。 */
export function chooseVolunteer(playerRaised: boolean, playerSlot: number, raisers: readonly number[], rand: () => number): { who: Who; slot: number } {
  if (playerRaised) return { who: 'player', slot: playerSlot }
  if (!raisers.length) return { who: null, slot: -1 }
  const a = raisers[Math.floor(rand() * raisers.length)]
  const b = raisers[Math.floor(rand() * raisers.length)]
  return { who: 'npc', slot: tripLength(a) <= tripLength(b) ? a : b }
}

export type Phase = 'wait' | 'raise' | 'go' | 'pick' | 'reveal' | 'back' | 'done'

export interface Show {
  phase: Phase
  raised: boolean
  raisers: number[]
  who: Who
  slot: number
  /** 沿 tripPath 走出的米数（0 = 坐在原位）。 */
  d: number
  hi: number
  chosen: number
  /** 选定后的秒数（-1 = 还没选）。 */
  revealT: number
  idle: number
  presses: number
  npcT: number
  /** 玩家本次已完成选牌（成就发放用）。 */
  assisted: boolean
}

export function createShow(): Show {
  return { phase: 'wait', raised: false, raisers: [], who: null, slot: -1, d: 0, hi: 0, chosen: -1, revealT: -1, idle: 0, presses: 0, npcT: 0, assisted: false }
}

export interface ShowEnv {
  readonly playerSlot: number
  /** 本班游客占的座号。 */
  readonly npcs: readonly number[]
  readonly rand: () => number
  readonly maxRaisers: number
}

function confirm(s: Show): void {
  s.chosen = s.hi
  s.revealT = 0
  if (s.who === 'player') s.assisted = true
}

/** 推进到 t（本趟 rideT）。 */
export function stepShow(s: Show, dt: number, t: number, env: ShowEnv): void {
  if (s.revealT >= 0) s.revealT += dt
  switch (s.phase) {
    case 'wait':
      if (t >= raiseFrom) {
        s.phase = 'raise'
        s.raisers = pickRaisers(env.npcs, env.rand, env.maxRaisers)
      }
      return
    case 'raise': {
      if (t < raiseTo) return
      const v = chooseVolunteer(s.raised, env.playerSlot, s.raisers, env.rand)
      s.who = v.who
      s.slot = v.slot
      if (!v.who) {
        // 没人上台：魔术师自己抽一张。
        s.hi = Math.floor(env.rand() * cardCount)
        confirm(s)
        s.phase = 'done'
        return
      }
      s.hi = 0
      s.presses = v.who === 'npc' ? 1 + Math.floor(env.rand() * 4) : 0
      s.phase = 'go'
      return
    }
    case 'go':
      s.d = Math.min(tripLength(s.slot), s.d + walkMps * dt)
      if (t >= backBy(s.slot)) {
        if (s.d >= tripLength(s.slot)) confirm(s)
        s.phase = 'back'
      } else if (s.d >= tripLength(s.slot)) {
        s.phase = 'pick'
        s.idle = 0
        s.npcT = 0
      }
      return
    case 'pick':
      s.idle += dt
      if (s.who === 'npc' && s.presses > 0) {
        s.npcT += dt
        if (s.npcT >= npcPressGap) {
          s.npcT = 0
          s.presses--
          s.hi = (s.hi + 1) % cardCount
          s.idle = 0
        }
      }
      if (s.idle >= holdSeconds || t >= backBy(s.slot)) {
        confirm(s)
        s.phase = t >= backBy(s.slot) ? 'back' : 'reveal'
      }
      return
    case 'reveal':
      if (s.revealT >= revealSeconds || t >= backBy(s.slot)) s.phase = 'back'
      return
    case 'back':
      s.d = Math.max(0, s.d - walkMps * dt)
      if (s.d <= 0) s.phase = 'done'
      return
    case 'done':
      return
  }
}

/** 玩家按 F：举手窗里举手，台上换牌；接住返回 true。 */
export function pressShow(s: Show): boolean {
  if (s.phase === 'raise') {
    s.raised = true
    return true
  }
  if (s.phase === 'pick' && s.who === 'player') {
    s.hi = (s.hi + 1) % cardCount
    s.idle = 0
    return true
  }
  return false
}

export function showBusy(s: Show): boolean {
  return s.phase === 'raise' || (s.phase === 'pick' && s.who === 'player')
}

export function showHud(s: Show): { prompt: string; act: string } | null {
  if (s.phase === 'raise') return s.raised ? { prompt: '手举着，等魔术师点人', act: '举手' } : { prompt: '魔术师要找助手', act: '举手' }
  if (s.phase === 'pick' && s.who === 'player') return { prompt: 'F 换一张，停手就定', act: '换牌' }
  return null
}

const ease = (u: number) => {
  const x = Math.min(1, Math.max(0, u))
  return x * x * (3 - 2 * x)
}
/** 被选那张缩没的比例（1 = 原样）。 */
export const vanish = (s: Show) => (s.revealT < 0 ? 1 : 1 - ease(s.revealT / vanishSeconds))
/** 帽里那张升起的进度（0 = 藏在帽里）。 */
export const rise = (s: Show) => (s.revealT < 0 ? 0 : ease((s.revealT - vanishSeconds) / (riseSeconds - vanishSeconds)))
