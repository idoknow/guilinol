/**
 * 酸嘢工作台的做单状态（bench.ts 拥有，steps / anim / tickets 只读或按它的规矩改）：
 * 菜墩上排着的整果、三只摇盒各自装了什么、秤上的袋子、手上拿的工具、倒秤进度。
 */
import * as T from 'three'
import {SY, TUB_LIDS} from './layout'
import {type FruitId, type SeasonId, SHAKES} from './sim'

export type Space = 'root' | 'tub' | 'bag'

export interface Piece {
  fruit: number
  /** 克：这一大块的克数平均分给它的小块。 */
  grams: number
  at: 'fly' | 'board' | 'slide' | 'tub' | 'fall' | 'bag'
  space: Space
  /** 在哪只摇盒里（`space === 'tub'` 时有意义；滑进盒的路上也记着去哪只）。 */
  tub: number
  p: T.Vector3
  from: T.Vector3
  to: T.Vector3
  t: number
  dur: number
  arc: number
  rot: T.Euler
  spin: T.Vector3
  size: number
  /** 板上整块时的相对位置（切开后按刀数散开）。 */
  home: T.Vector3
  /** 挂粉程度 0–1 与粉色（落袋时定格）。 */
  mix: number
  mixHex: number
}

/** 菜墩上的一只整果（最多排三只，排头那只在中间挨刀）。 */
export interface BoardFruit {
  fruit: number
  chops: number
  pieces: Piece[]
  /** 在菜墩上排第几（0 = 中间挨刀的位置）。动画里慢慢挪过去。 */
  slot: number
}

export interface Tub {
  grams: number
  fruits: Set<FruitId>
  season: Set<SeasonId>
  shakes: number
  /** 0 打开（翻过来搁在盒后） … 1 扣在盒上。 */
  lidOn: number
  lidGoal: number
  /** 甩够了几秒后自己开盖。 */
  lidAutoOpen: number
  /** 0 盒在原位 … 1 端到秤上倾倒。 */
  carry: number
  /** 倾倒角度 0…1（停在秤上时半倾）。 */
  tilt: number
  shakeKick: number
  drag: number
  /** 选中时轻轻一跳。 */
  bump: number
}

export type ToolId = 'hand' | 'knife'

export interface SyState {
  pieces: Piece[]
  board: BoardFruit[]
  tubs: Tub[]
  /** 正在用的摇盒。 */
  cur: number
  bag: {grams: number; fruits: Set<FruitId>; season: Set<SeasonId>; shake: number}
  tool: ToolId
  /** 正在倒的是谁按着（键盘 / 指针 id）和从哪只盒倒。 */
  pourBy: 'key' | number | null
  pourTub: number
  pourHeld: number
  pourTail: number
  /** 松手后盒子还在秤上停的秒数。 */
  pourLinger: number
  /** 上一次松开倒的时刻：补秤连点刚好到斤两时，紧跟着的那一下不当打包。 */
  pourUpAt: number
  pourDebt: number
  lastKeyDir: number
  /** 一刀的动画 0..1。 */
  knifeT: number
  /** 刀拿起来 0..1（手上拿刀时举在菜墩上方）。 */
  knifeUp: number
  spoonT: number[]
  spoonDust: number[]
  /** 每把勺这次撒进哪只盒。 */
  spoonTub: number[]
  packing: {t: number; orderId: string; served: boolean} | null
  /** 新袋子冒出来 0..1。 */
  bagIn: number
}

/** 一只盒最多装多少克（一斤要夹三只，留点余量）。 */
export const TUB_MAX = 760
/** 菜墩最多排几只整果。 */
export const BOARD_MAX = 3
/** 倒秤积分步长（秒），跟帧率无关。 */
export const POUR_SUB_S = 1 / 60
/** 卡帧时一帧最多倒这么多秒的量（秒）。 */
export const POUR_FRAME_MAX_S = 1 / 20

export const tubHome = (i: number) => new T.Vector3(SY.tubs.xs[i], 0, SY.tubs.z)
export const TUB_HOMES = SY.tubs.xs.map((_, i) => tubHome(i))
export const TUB_POUR = new T.Vector3(SY.scale.x + 0.11, 0.2, SY.scale.z)
// 盒盖翻过来口朝上搁着：拱顶 0.03 m 高，抬这么多才不穿进台面
export const LID_RESTS = SY.tubs.xs.map(x => new T.Vector3(x, 0.032, SY.tubs.lidZ))
export const BOARD_C = new T.Vector3(SY.board.x + 0.02, SY.board.t, SY.board.z + 0.01)
/** 菜墩上排队的整果位置（相对 BOARD_C）：中间挨刀，后两只靠墩边。 */
export const BOARD_SLOTS = [new T.Vector3(0, 0, 0), new T.Vector3(0.06, 0, 0.075), new T.Vector3(-0.06, 0, 0.075)]
export const KNIFE_REST = new T.Vector3(SY.board.x + 0.13, SY.board.t + 0.004, SY.board.z - 0.075)
export const KNIFE_HELD = new T.Vector3(SY.board.x + 0.1, SY.board.t + 0.12, SY.board.z - 0.02)
export const KNIFE_UP = new T.Vector3(SY.board.x + 0.08, SY.board.t + 0.1, SY.board.z + 0.01)

export const lidName = (i: number) => TUB_LIDS[i]?.name ?? `第${i + 1}盒`

const SEASON_HEX: Record<SeasonId, number> = {chili: 0xc8321e, plum: 0x6e3236, salt: 0xf4efe2}

/** 粉的混合色：辣椒最显色、酸梅其次，盐只让颜色发白一点。 */
const hexCache = new Map<string, number>()
export function seasonHex(s: ReadonlySet<SeasonId>): number {
  if (!s.size) return 0
  const key = [...s].sort().join()
  const hit = hexCache.get(key)
  if (hit != null) return hit
  const c = new T.Color(0, 0, 0)
  let w = 0
  for (const id of s) {
    const k = id === 'chili' ? 1 : id === 'plum' ? 0.7 : 0.25
    c.add(new T.Color(SEASON_HEX[id]).multiplyScalar(k))
    w += k
  }
  const hex = c.multiplyScalar(1 / w).getHex()
  hexCache.set(key, hex)
  return hex
}

export const ease = (t: number) => 1 - (1 - Math.min(1, Math.max(0, t))) ** 3

/** 盒里的粉挂了多少（颜色混合比例）。 */
export const tubMix = (t: Tub) => (t.season.size ? 0.15 + 0.45 * (t.shakes / SHAKES) : 0)

const newTub = (): Tub => ({
  grams: 0,
  fruits: new Set(),
  season: new Set(),
  shakes: 0,
  lidOn: 0,
  lidGoal: 0,
  lidAutoOpen: 0,
  carry: 0,
  tilt: 0,
  shakeKick: 0,
  drag: 0,
  bump: 0,
})

export function clearTub(t: Tub) {
  t.grams = 0
  t.fruits.clear()
  t.season.clear()
  t.shakes = 0
}

export function newState(): SyState {
  return {
    pieces: [],
    board: [],
    tubs: SY.tubs.xs.map(newTub),
    cur: 0,
    bag: {grams: 0, fruits: new Set(), season: new Set(), shake: 1},
    tool: 'hand',
    pourBy: null,
    pourTub: 0,
    pourHeld: 0,
    pourTail: 0,
    pourLinger: 0,
    pourUpAt: 0,
    pourDebt: 0,
    lastKeyDir: 0,
    knifeT: 1,
    knifeUp: 0,
    spoonT: [1, 1, 1],
    spoonDust: [0, 0, 0],
    spoonTub: [0, 0, 0],
    packing: null,
    bagIn: 1,
  }
}

/** 盒里果块的摆放（盒局部坐标；抖动是纯视觉随机）。 */
const jit = () => Math.random() - 0.5 // rng:visual
export const tubSpot = (i: number) =>
  new T.Vector3(
    Math.cos(i * 2.4) * (0.01 + ((i * 7) % 5) * 0.0085),
    0.014 + Math.floor(i / 9) * 0.013 + jit() * 0.006,
    Math.sin(i * 2.4) * (0.01 + ((i * 7) % 5) * 0.0085),
  )
export const bagSpot = (i: number) =>
  new T.Vector3(
    Math.cos(i * 2.1) * (0.01 + ((i * 5) % 4) * 0.012),
    0.016 + Math.floor(i / 7) * 0.013 + jit() * 0.006,
    Math.sin(i * 2.1) * (0.008 + ((i * 5) % 4) * 0.009),
  )
export {jit}
