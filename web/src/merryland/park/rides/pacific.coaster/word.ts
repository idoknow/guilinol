/**
 * 破浪过山车「神秘单词」L0 纯逻辑（零 THREE / 零 DOM，确定性可单测）。
 *
 * 每班按班号（全局时钟 ÷ 一班周期，同班乘客同一个词）从 56 个简单英文词里取一个，
 * 三圈行驶段按顺序逐个亮出字母：每个字母在视野内的随机位置弹出、停留一会儿后碎成光点消失。
 * 下车后拼词：字母块 = 单词字母 + 2 个干扰字母，打乱；最多 3 次，第 2 次错后锁定首字母提示。
 * 拼对按长度 / 次数 / 用时给奖券与评级（奖券走园内 GlolPlayLink 本地钱包，见 play/glol-link.ts）。
 */
import { COASTER_CYCLE } from '../../life/ride-phase.ts'

/** 56 个词：3 字母 16 个、4 字母 24 个、5 字母 16 个；全大写、只含 A–Z、互不重复。 */
export const WORDS: readonly string[] = [
  'SEA', 'SUN', 'SKY', 'FUN', 'JOY', 'FLY', 'RUN', 'ZOO', 'OWL', 'CAT', 'DOG', 'BEE', 'CUP', 'HAT', 'KEY', 'MAP',
  'WAVE', 'FISH', 'BOAT', 'STAR', 'SHIP', 'MOON', 'SAND', 'BIRD', 'CAKE', 'KITE', 'BELL', 'LION',
  'FROG', 'DUCK', 'BEAR', 'TREE', 'LAMP', 'GIFT', 'SNOW', 'RAIN', 'WIND', 'SONG', 'JUMP', 'PARK',
  'OCEAN', 'SHARK', 'WHALE', 'PEARL', 'CORAL', 'BEACH', 'CLOUD', 'HAPPY', 'SMILE', 'MAGIC', 'CANDY', 'TIGER',
  'HORSE', 'APPLE', 'RIVER', 'LIGHT',
]

/** 行驶段里铺字母的区间（一班内秒数）：停站 14 s 结束后 3 s 起，第 3 圈回站（67.9 s）前收完。 */
export const WORD_FROM = 17
export const WORD_TO = 66
/** 单个字母：弹出 / 停留 / 消失（s）。 */
export const LETTER_IN = 0.35
export const LETTER_HOLD = 2.6
export const LETTER_OUT = 0.5
export const LETTER_LIFE = LETTER_IN + LETTER_HOLD + LETTER_OUT
export const WORD_TRIES = 3
export const WORD_DECOYS = 2
/** 首次拼对且不超过这么久（ms）记 SSS。 */
export const WORD_FAST_MS = 10_000

export type LetterPhase = 'hidden' | 'in' | 'hold' | 'out' | 'gone'

export interface LetterSlot {
  readonly index: number
  readonly char: string
  /** 弹出时刻（一班内秒数）。 */
  readonly at: number
  /** 视野落点：side −1 左 / +1 右；u 0..1 = 离中线由近到远；v 0..1 = 由低到高。显示层按画幅换算成 NDC。 */
  readonly side: -1 | 1
  readonly u: number
  readonly v: number
}

export interface WordPlan {
  readonly cycle: number
  readonly word: string
  readonly letters: readonly LetterSlot[]
}

// ── 确定性哈希（32 位整数混合；同班号同结果，多人同班一致） ──
export function hash32(a: number, b = 0): number {
  let h = (Math.imul(a | 0, 0x9e3779b1) ^ Math.imul((b | 0) + 0x7f4a7c15, 0x85ebca77)) >>> 0
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d) >>> 0
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b) >>> 0
  return (h ^ (h >>> 16)) >>> 0
}
const unit = (a: number, b: number): number => hash32(a, b) / 4294967296

/** 56 个词的固定洗牌顺序：连续 56 班不重样。 */
const ORDER: readonly number[] = (() => {
  const a = WORDS.map((_, i) => i)
  for (let i = a.length - 1; i > 0; i--) {
    const j = hash32(0x5eed, i) % (i + 1)
    const t = a[i]
    a[i] = a[j]
    a[j] = t
  }
  return a
})()

/** 全局时钟 t（s）所在班号。 */
export const cycleOf = (t: number): number => Math.floor(t / COASTER_CYCLE)

export function wordFor(cycle: number): string {
  const n = WORDS.length
  return WORDS[ORDER[((cycle % n) + n) % n]]
}

/** 每班的单词与字母时刻 / 落点。字母在 [WORD_FROM, WORD_TO] 均分，各自小幅抖动；左右交替，避免连着两个落在同一边。 */
export function planWord(cycle: number): WordPlan {
  const word = wordFor(cycle)
  const n = word.length
  const span = (WORD_TO - WORD_FROM - LETTER_LIFE) / n
  const first: -1 | 1 = hash32(cycle, 0x51de) & 1 ? 1 : -1
  const letters: LetterSlot[] = []
  for (let i = 0; i < n; i++) {
    const jitter = (unit(cycle, 0x100 + i) - 0.5) * 0.3 * span
    letters.push({
      index: i,
      char: word[i],
      at: WORD_FROM + (i + 0.5) * span + jitter,
      side: (i % 2 === 0 ? first : -first) as -1 | 1,
      u: unit(cycle, 0x200 + i),
      v: unit(cycle, 0x300 + i),
    })
  }
  return { cycle, word, letters }
}

/** 一班内 c 秒时第 i 个字母的阶段与阶段内进度 0..1。 */
export function letterPhase(slot: LetterSlot, c: number): { phase: LetterPhase; k: number } {
  const dt = c - slot.at
  if (dt < 0) return { phase: 'hidden', k: 0 }
  if (dt < LETTER_IN) return { phase: 'in', k: dt / LETTER_IN }
  if (dt < LETTER_IN + LETTER_HOLD) return { phase: 'hold', k: (dt - LETTER_IN) / LETTER_HOLD }
  if (dt < LETTER_LIFE) return { phase: 'out', k: (dt - LETTER_IN - LETTER_HOLD) / LETTER_OUT }
  return { phase: 'gone', k: 1 }
}

const DECOY_POOL = 'AEIOURSTLNMDCPBGHKWY'

/** 拼词字母块：单词字母 + 2 个不在词里的干扰字母，按班号确定性打乱（保证不与原顺序相同）。 */
export function wordTiles(word: string, cycle: number): string[] {
  const pool = [...DECOY_POOL].filter(ch => !word.includes(ch))
  const tiles = [...word]
  for (let k = 0; k < WORD_DECOYS && pool.length > 0; k++) {
    const j = hash32(cycle, 0x400 + k) % pool.length
    tiles.push(pool[j])
    pool.splice(j, 1)
  }
  for (let i = tiles.length - 1; i > 0; i--) {
    const j = hash32(cycle, 0x500 + i) % (i + 1)
    const t = tiles[i]
    tiles[i] = tiles[j]
    tiles[j] = t
  }
  // 洗完前几块正好是原词（概率很小）就整体错位一格
  if (tiles.slice(0, word.length).join('') === word) tiles.push(tiles.shift()!)
  return tiles
}

export interface SpellOutcome {
  readonly solved: boolean
  /** 用掉的次数 1..3（没拼对 = 3 或中途放弃时已用次数）。 */
  readonly tries: number
  /** 从面板弹出到拼对的毫秒数；没拼对为 null。 */
  readonly ms: number | null
}

export type WordRank = 'SSS' | 'SS' | 'S' | 'A' | 'B'

export function wordRank(o: SpellOutcome): WordRank {
  if (!o.solved) return 'B'
  if (o.tries <= 1) return o.ms !== null && o.ms <= WORD_FAST_MS ? 'SSS' : 'SS'
  return o.tries === 2 ? 'S' : 'A'
}

/** 分数：拼对 1200 + 每字母 300 + 首次 900 / 第二次 400 + 用时 15 s 内每快 15 ms 加 1（≤ 1000）；没拼对 0。 */
export function wordScore(len: number, o: SpellOutcome): number {
  if (!o.solved) return 0
  const tries = o.tries <= 1 ? 900 : o.tries === 2 ? 400 : 0
  const speed = o.ms === null ? 0 : Math.max(0, Math.min(1000, Math.round((15_000 - o.ms) / 15)))
  return 1200 + 300 * len + tries + speed
}

const TICKET_CAP = 42
/** 奖券：拼对 3 + 字母数 + 首次拼对 2；没拼对 1（参与奖）；× VIP 2 × 连坐倍率，封顶 42。 */
export function wordTickets(len: number, o: SpellOutcome, vip: boolean, streakMult: number): number {
  const base = o.solved ? 3 + len + (o.tries <= 1 ? 2 : 0) : 1
  return Math.min(TICKET_CAP, Math.round(base * (vip ? 2 : 1) * streakMult))
}

/** 只认原词（同字母异序的别的词也算错：字母是按顺序亮的）。大小写 / 空白不敏感。 */
export const spellOk = (word: string, input: string): boolean => input.replace(/\s+/g, '').toUpperCase() === word
