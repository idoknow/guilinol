// 第三幕「飞牌喊停」纯逻辑（无 three）：魔术师亮一张牌让观众记住，翻回背面一洗，大牌面开始飞快换牌，
// 观众在那张牌出现的一瞬喊「停」（F / 空格 / 回车 / 触屏「停」），只有一次机会。
// 牌一共 8 种（A、K 各四花色），诱饵专挑同点或同色的「像它的牌」，越翻越快，目标出现两次（第二次更快）。
// 时钟 t = 本幕本地时间（0 = 本幕起点）。同一 seed 同一副翻牌序列。
import { clamp01, rng, smooth, table } from './stage.ts'

/** 牌面：0–3 = A ♥♦♠♣，4–7 = K ♥♦♠♣。 */
export const CARD_FACES = ['红桃 A', '方块 A', '黑桃 A', '梅花 A', '红桃 K', '方块 K', '黑桃 K', '梅花 K'] as const
export const FACE_COUNT = CARD_FACES.length
export const faceRank = (f: number) => (f < 4 ? 'A' : 'K')
/** 0 ♥ 1 ♦ 2 ♠ 3 ♣ */
export const faceSuit = (f: number) => f % 4
export const faceRed = (f: number) => faceSuit(f) < 2
/** 像目标牌：同点或同色同字。 */
const looksLike = (f: number, target: number) => f !== target && (faceRank(f) === faceRank(target) || faceSuit(f) === faceSuit(target) || faceRed(f) === faceRed(target))

/** 大牌立在桌心（中心 x / z、宽高、牌底离桌面）。 */
export const bigCard = { x: table.x, z: table.z, w: 0.75, h: 1.05, y: table.top + 0.1 + 1.05 / 2 }

/** 段落：升起（背面）→ 亮牌记住 → 翻回背面洗一下 → 飞快换牌 → 停 / 揭晓 → 收牌。 */
export const CARD = { rise: 0.8, show: 1.8, shuffle: 0.6, reveal: 1.4, leave: 0.6 } as const
export const RIFFLE_N = 14
/** 换牌间隔：第一张 0.6 s，最后一张 0.28 s。 */
export const riffleS = (i: number) => 0.6 + (0.28 - 0.6) * (i / (RIFFLE_N - 1))
export const showFrom = CARD.rise
export const shuffleFrom = showFrom + CARD.show
export const riffleFrom = shuffleFrom + CARD.shuffle
/** 第 i 张牌亮出的时刻。 */
export const riffleAt: readonly number[] = (() => {
  const out: number[] = []
  let t = riffleFrom
  for (let i = 0; i < RIFFLE_N; i++) {
    out.push(t)
    t += riffleS(i)
  }
  return out
})()
export const riffleTo = riffleAt[RIFFLE_N - 1] + riffleS(RIFFLE_N - 1)
export const cardSeconds = riffleTo + CARD.reveal + CARD.leave
/** 刚翻走目标牌后的宽限（秒）：手比眼慢一点也算。 */
export const GRACE_S = 0.08

export interface CardPlan {
  readonly seed: number
  readonly target: number
  /** 依次亮出的牌面（长 RIFFLE_N）。 */
  readonly faces: readonly number[]
}

/** 翻牌序列：目标出现两次（第 5–8 张一次、第 11–14 张一次），其余是诱饵，六成挑像它的；不连着两张一样。 */
export function createCardPlan(seed: number): CardPlan {
  const s = Math.floor(Number.isFinite(seed) ? seed : 0) >>> 0
  const next = rng(s ^ 0x85ebca6b)
  const target = Math.floor(next() * FACE_COUNT) % FACE_COUNT
  const i1 = 4 + (Math.floor(next() * 4) % 4)
  const i2 = 10 + (Math.floor(next() * 4) % 4)
  const faces: number[] = []
  const like = Array.from({ length: FACE_COUNT }, (_, f) => f).filter(f => looksLike(f, target))
  const other = Array.from({ length: FACE_COUNT }, (_, f) => f).filter(f => f !== target)
  for (let i = 0; i < RIFFLE_N; i++) {
    if (i === i1 || i === i2) {
      faces.push(target)
      continue
    }
    // 目标前后一张一定是像它的牌
    const near = i === i1 - 1 || i === i2 - 1 || i === i1 + 1 || i === i2 + 1
    const pool = near || next() < 0.6 ? like : other
    let f = pool[Math.floor(next() * pool.length) % pool.length]
    if (f === faces[i - 1]) f = pool[(pool.indexOf(f) + 1) % pool.length]
    if (f === faces[i - 1]) f = other.find(o => o !== faces[i - 1])!
    faces.push(f)
  }
  return { seed: s, target, faces }
}

/** 第几张正在亮（-1 = 不在换牌段）。 */
export function riffleIndex(t: number): number {
  if (t < riffleFrom || t >= riffleTo) return -1
  let i = RIFFLE_N - 1
  while (i > 0 && t < riffleAt[i]) i--
  return i
}

export type CardPhase = 'rise' | 'show' | 'shuffle' | 'riffle' | 'reveal' | 'leave' | 'done'
export function cardPhase(t: number): CardPhase {
  if (t < showFrom) return 'rise'
  if (t < shuffleFrom) return 'show'
  if (t < riffleFrom) return 'shuffle'
  if (t < riffleTo) return 'riffle'
  if (t < riffleTo + CARD.reveal) return 'reveal'
  if (t < cardSeconds) return 'leave'
  return 'done'
}

/** 本机玩家这一幕：喊停时刻（-1 = 没喊）、停在哪张、是否中、是否已结算。 */
export interface CardScore {
  at: number
  face: number
  hit: boolean
  settled: boolean
}
export function createCardScore(): CardScore {
  return { at: -1, face: -1, hit: false, settled: false }
}

/** 喊停：只在换牌段、只认第一下。返回 true = 这一下算数。 */
export function pressStop(sc: CardScore, plan: CardPlan, t: number): boolean {
  const i = riffleIndex(t)
  if (sc.at >= 0 || i < 0) return false
  sc.at = t
  sc.face = plan.faces[i]
  sc.hit = plan.faces[i] === plan.target || (i > 0 && plan.faces[i - 1] === plan.target && t - riffleAt[i] < GRACE_S)
  if (sc.hit) sc.face = plan.target
  return true
}

export interface CardSettled {
  readonly hit: boolean
  readonly face: number
  readonly target: number
  /** 没喊停（换牌翻完了）。 */
  readonly missed: boolean
}
/** 推进结算：喊停当帧或换牌翻完时结一次。 */
export function settleCard(sc: CardScore, plan: CardPlan, t: number): CardSettled | null {
  if (sc.settled || (sc.at < 0 && t < riffleTo)) return null
  sc.settled = true
  return { hit: sc.hit, face: sc.face, target: plan.target, missed: sc.at < 0 }
}

/** 大牌位姿：中心、绕竖轴转角（0 = 正面朝观众）、缩放、当前牌面（-1 = 背面朝外）、snap = 刚换牌的弹一下 0..1。 */
export interface CardPose {
  x: number
  y: number
  z: number
  yaw: number
  scale: number
  face: number
  snap: number
}

/** t 时刻大牌（喊停后定格在停住那张；没喊停揭晓目标牌）。 */
export function cardPose(plan: CardPlan, sc: CardScore, t: number, out: CardPose): CardPose {
  out.x = bigCard.x
  out.z = bigCard.z
  out.y = bigCard.y
  out.yaw = 0
  out.scale = 1
  out.snap = 0
  out.face = plan.target
  const ph = cardPhase(t)
  if (ph === 'rise') {
    // 从桌面下升起，背面朝外，正面在 showFrom 前 0.2 s 翻出来
    const k = smooth(t / CARD.rise)
    out.y = bigCard.y - (1 - k) * 0.9
    out.scale = 0.3 + 0.7 * k
    out.yaw = Math.PI * (1 - smooth((t - (CARD.rise - 0.35)) / 0.35))
  } else if (ph === 'shuffle') {
    // 转一圈半落在背面，再转回正面开始换牌
    const u = clamp01((t - shuffleFrom) / CARD.shuffle)
    out.yaw = Math.PI * 2 * smooth(u)
    out.face = plan.faces[0]
    if (u < 0.5) out.face = plan.target
  } else if (ph === 'riffle') {
    const i = sc.at >= 0 ? -1 : riffleIndex(t)
    if (i >= 0) {
      out.face = plan.faces[i]
      out.snap = 1 - clamp01((t - riffleAt[i]) / 0.12)
    } else {
      out.face = sc.face
      out.snap = 1 - clamp01((t - sc.at) / 0.25)
    }
  } else if (ph === 'reveal') {
    out.face = sc.at >= 0 ? sc.face : plan.target
    if (sc.at < 0) out.snap = 1 - clamp01((t - riffleTo) / 0.25)
  } else if (ph === 'leave' || ph === 'done') {
    out.face = sc.at >= 0 ? sc.face : plan.target
    const k = smooth((t - riffleTo - CARD.reveal) / CARD.leave)
    out.y = bigCard.y + k * 1.4
    out.yaw = k * Math.PI * 3
    out.scale = 1 - k
  }
  return out
}
