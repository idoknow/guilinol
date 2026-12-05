/**
 * IDOK-644 V1 猜灯谜（L0 · 纯逻辑 · 零 THREE / DOM，Node 单测）。
 *
 * 中国城灯谜摊：灯楼挂出谜面，前面扇形三盏宫灯各垂一张谜签（三个答案）。
 * 看谜面 → 跑到认定的那盏灯下按 F 挂签（挂了不能改）→ 全员挂完或到点揭晓。
 *
 * - 计分：答对按挂签先后 3 / 2 / 1 分（第三个起都 1 分），答错、没挂 0 分；抢快和答准要权衡。
 * - 每局 RIDDLE.rounds 题，从题库按种子抽、不重复；每题三个答案按种子洗位。
 * - NPC：看题要几秒（反应慢的更久），按手感决定「真会」还是「蒙」，然后走到那盏灯（宿主报路程秒数）再挂。
 * - 同 seed + 同输入序列 → 同结果（抽题、洗位、NPC 判断都走种子随机数）。
 */
import { between, createScoreBoard, mulberry32, pickSkill, type BotSkill, type Minigame, type MinigameEvent } from '../../minigame.ts'
import type { RoomRules } from '../../session-room.ts'

export const RIDDLE = {
  rounds: 5,
  lanterns: 3,
  /** 开局先亮灯多久再出第一题。 */
  leadS: 1.5,
  /** 每题作答时限。 */
  answerS: 12,
  /** 揭晓停留。 */
  revealS: 3,
  /** 灯下多近能挂签（米）。 */
  lockR: 1.7,
  /** 答对按先后得分；超出的按最后一档。 */
  points: [3, 2, 1],
  // ── 场子（局部米：+z = 灯楼方向，起步点在 −z 一侧靠园路） ──
  start: [0, -2.6] as const,
  /** 三盏灯在起步点前方扇形：半径 / 两侧偏角。中间那盏（二）挂在灯楼下枋，谜面卷轴在它上头，不互相挡。 */
  fanR: 4.6,
  fanRad: 0.9,
  /** 大厅站位：起步点周围的弧半径。 */
  homeR: 1.5,
  bot: {
    /** 真会的概率 = know[0] + know[1] × 准度。 */
    know: [0.3, 0.55] as const,
    /** 看题秒数（另加反应 × 2）。 */
    readS: [1.8, 4.5] as const,
    /** 宿主没报路程时按这个算。 */
    travelS: 2.8,
  },
} as const

export const RIDDLE_ROOM: RoomRules = { min: 2, max: 8, spectators: 12, lobbyS: 6, countdownS: 3.5, resultS: 5, npcFill: 5, lateJoin: false }

/** 一条灯谜：opts[0] 是谜底，另两个是干扰项。 */
export interface Riddle {
  readonly q: string
  readonly kind: string
  readonly opts: readonly [string, string, string]
}

/** 题库：传统民间字谜 / 物谜 + 几条桂林本地景物、小吃谜（答案 ≤ 4 字，竖写挂得下）。 */
export const RIDDLES: readonly Riddle[] = [
  { q: '一口咬掉牛尾巴', kind: '打一字', opts: ['告', '午', '生'] },
  { q: '千里相逢', kind: '打一字', opts: ['重', '逢', '里'] },
  { q: '一人一张口，口下长只手', kind: '打一字', opts: ['拿', '合', '舍'] },
  { q: '半个月亮', kind: '打一字', opts: ['胖', '朋', '肖'] },
  { q: '一夜又一夜', kind: '打一字', opts: ['多', '夕', '名'] },
  { q: '一大二小', kind: '打一字', opts: ['奈', '尖', '奔'] },
  { q: '上不在上，下不在下，人有它大，天没它大', kind: '打一字', opts: ['一', '卜', '大'] },
  { q: '左边绿，右边红，相遇起凉风', kind: '打一字', opts: ['秋', '灶', '烁'] },
  { q: '麻屋子，红帐子，里面住着白胖子', kind: '打一物', opts: ['花生', '红枣', '莲子'] },
  { q: '有面没有口，有脚没有手，四只脚不走', kind: '打一物', opts: ['桌子', '板凳', '木床'] },
  { q: '兄弟七八个，围着柱子坐，一旦分了家，衣服都扯破', kind: '打一物', opts: ['大蒜', '洋葱', '橘子'] },
  { q: '小小诸葛亮，独坐中军帐，摆下八卦阵，专捉飞来将', kind: '打一动物', opts: ['蜘蛛', '螳螂', '燕子'] },
  { q: '红关公，白刘备，黑张飞，三结义', kind: '打一水果', opts: ['荔枝', '龙眼', '杨梅'] },
  { q: '身穿绿衣裳，肚里水汪汪，生的子儿多，个个黑脸膛', kind: '打一水果', opts: ['西瓜', '葡萄', '冬瓜'] },
  { q: '有洞不见虫，有巢不见蜂，有丝不见蚕，撑伞不见人', kind: '打一植物', opts: ['荷', '竹', '芭蕉'] },
  { q: '一个老头，不跑不走，请他睡觉，他就摇头', kind: '打一玩具', opts: ['不倒翁', '陀螺', '风筝'] },
  { q: '千条线，万条线，掉到水里看不见', kind: '打一天象', opts: ['雨', '雪', '雾'] },
  { q: '看看没有，摸摸却有，像冰不化，像水不流', kind: '打一物', opts: ['玻璃', '镜子', '冰糖'] },
  { q: '大象江边伸鼻饮，千年不肯把头抬', kind: '打桂林一景', opts: ['象鼻山', '伏波山', '叠彩山'] },
  { q: '平地一峰插王城', kind: '打桂林一景', opts: ['独秀峰', '尧山', '老人山'] },
  { q: '北斗七星落人间', kind: '打桂林一景', opts: ['七星山', '芦笛岩', '南溪山'] },
  { q: '一碗白龙汤里卧，卤水花生酸笋陪', kind: '打桂林一小吃', opts: ['米粉', '油茶', '马蹄糕'] },
]

// ── 场子 ──

export interface RiddleCourt {
  /** 场心（世界 xz）。 */
  readonly at: readonly [number, number]
  /** 局部 +x 转到世界的角（弧度，绕 y，同 contract 约定）；局部 +z → 世界 (sin rot, cos rot)。 */
  readonly rot: number
  /** 场子半径：入座判定；走出 r + 1 = 离座。 */
  readonly r: number
}

export interface Spot {
  readonly x: number
  readonly z: number
  /** 朝向（atan2(dx, dz)）。 */
  readonly face: number
}

/** 局部 → 世界。 */
export function riddleWorld(c: RiddleCourt, lx: number, lz: number): [number, number] {
  const cs = Math.cos(c.rot)
  const sn = Math.sin(c.rot)
  return [c.at[0] + lx * cs + lz * sn, c.at[1] - lx * sn + lz * cs]
}

const faceTo = (c: RiddleCourt, from: readonly [number, number], lx: number, lz: number) => {
  const [tx, tz] = riddleWorld(c, lx, lz)
  return Math.atan2(tx - from[0], tz - from[1])
}

/** 第 i 盏灯（局部）：起步点前方扇形，0 = 局部 −x 侧。 */
export function lanternLocal(i: number): [number, number] {
  const R = RIDDLE
  const a = (i - (R.lanterns - 1) / 2) * R.fanRad
  return [R.start[0] + Math.sin(a) * R.fanR, R.start[1] + Math.cos(a) * R.fanR]
}

/** 第 i 盏灯（世界）；face = 谜签朝起步点。 */
export function lanternSpot(c: RiddleCourt, i: number): Spot {
  const [lx, lz] = lanternLocal(i)
  const p = riddleWorld(c, lx, lz)
  return { x: p[0], z: p[1], face: faceTo(c, p, RIDDLE.start[0], RIDDLE.start[1]) }
}

/** 灯楼（谜面）= 中间那盏灯的位置；face = 朝起步点。 */
export function boardSpot(c: RiddleCourt): Spot {
  return lanternSpot(c, (RIDDLE.lanterns - 1) / 2)
}

/** 大厅站位：起步点后半圈弧，面朝灯楼。 */
export function homeSpot(c: RiddleCourt, i: number, n: number): Spot {
  const R = RIDDLE
  const k = Math.max(1, n)
  const a = Math.PI + ((i + 0.5) / k - 0.5) * 2.2
  const p = riddleWorld(c, R.start[0] + Math.sin(a) * R.homeR, R.start[1] + Math.cos(a) * R.homeR)
  return { x: p[0], z: p[1], face: faceTo(c, p, ...lanternLocal((R.lanterns - 1) / 2)) }
}

export function inRiddle(c: RiddleCourt, x: number, z: number, margin = 0): boolean {
  return Math.hypot(x - c.at[0], z - c.at[1]) <= c.r + margin
}

/** 站在哪盏灯下（够得着挂签）；都不够返回 −1。 */
export function nearLantern(c: RiddleCourt, x: number, z: number): number {
  let best = -1
  let bd: number = RIDDLE.lockR
  for (let i = 0; i < RIDDLE.lanterns; i++) {
    const s = lanternSpot(c, i)
    const d = Math.hypot(x - s.x, z - s.z)
    if (d <= bd) {
      bd = d
      best = i
    }
  }
  return best
}

// ── 一局 ──

export type RiddlePhase = 'lead' | 'ask' | 'reveal' | 'done'

export type RiddleFx =
  /** 出题：riddle = 题库下标；opts = 洗位后三盏灯的答案。 */
  | { readonly kind: 'ask'; readonly round: number; readonly riddle: number; readonly opts: readonly string[] }
  /** 有人挂签：n = 这盏灯下现在几张签。 */
  | { readonly kind: 'lock'; readonly id: string; readonly opt: number; readonly n: number }
  /** 揭晓：right 按挂签先后。 */
  | { readonly kind: 'reveal'; readonly round: number; readonly answer: number; readonly right: readonly string[] }

export interface RiddleRound {
  readonly riddle: Riddle
  /** 洗位后的三个答案（下标 = 灯号）。 */
  readonly opts: readonly string[]
  /** 谜底灯号；作答中 −1（揭晓才给）。 */
  readonly answer: number
}

export interface RiddleGame extends Minigame<number, RiddleFx> {
  readonly phase: RiddlePhase
  current(): RiddleRound | null
  /** 本题挂在哪盏灯；没挂 −1。 */
  pick(id: string): number
  /** 第 i 盏灯下本题挂了几张签。 */
  hung(i: number): number
  /** NPC 本题要去的灯；还在看题 / 不是 NPC 返回 −1。 */
  aim(id: string): number
  /** 本局答对几题。 */
  right(id: string): number
  /** 当前阶段还剩几秒。 */
  phaseLeft(): number
  /** 整局最多还剩几秒（提前揭晓会更短）。 */
  timeLeft(): number
  readonly clock: number
}

export interface RiddleOptions {
  readonly seed: number
  readonly ids: readonly string[]
  readonly bots: ReadonlySet<string>
  /** NPC 从现在的位置走到第 opt 盏灯要几秒（宿主按实际位置算）。 */
  readonly travelS?: (id: string, opt: number) => number
}

interface Bot {
  readonly skill: BotSkill
  /** 本题：看完题的时刻 / 要去的灯 / 挂签时刻。 */
  aimAt: number
  opt: number
  lockAt: number
}

interface Lock {
  readonly id: string
  readonly opt: number
  readonly t: number
}

/** 按种子抽 n 题（不重复）。 */
export function pickRiddles(seed: number, n: number): number[] {
  const rng = mulberry32(seed ^ 0x5a17)
  const idx = RIDDLES.map((_, i) => i)
  for (let i = idx.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1))
    ;[idx[i], idx[j]] = [idx[j], idx[i]]
  }
  return idx.slice(0, Math.min(n, idx.length))
}

/** 答对第 k 个（0 起）得几分。 */
export const pointsFor = (k: number) => RIDDLE.points[Math.min(k, RIDDLE.points.length - 1)]

export function createRiddle(o: RiddleOptions): RiddleGame {
  const R = RIDDLE
  const ids = [...o.ids]
  const rng = mulberry32(o.seed)
  const picks = pickRiddles(o.seed, R.rounds)
  const rounds = picks.length
  /** 每题洗位：order[j] = 第 j 盏灯放原 opts 的第几个。 */
  const orders = picks.map(() => {
    const a = [0, 1, 2]
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1))
      ;[a[i], a[j]] = [a[j], a[i]]
    }
    return a
  })
  const board = createScoreBoard(ids)
  const bots = new Map<string, Bot>()
  for (const id of ids) if (o.bots.has(id)) bots.set(id, { skill: pickSkill(rng), aimAt: Infinity, opt: -1, lockAt: Infinity })
  const travel = o.travelS ?? (() => R.bot.travelS)
  const out = new Set<string>()
  const rights = new Map<string, number>(ids.map(id => [id, 0]))
  const pending: MinigameEvent<RiddleFx>[] = []
  let locks: Lock[] = []
  let phase: RiddlePhase = 'lead'
  let round = 0
  let clock = 0
  let phaseEnd = R.leadS
  let done = false

  const cur = (): RiddleRound | null => {
    if (round < 1) return null
    const k = round - 1
    const rd = RIDDLES[picks[k]]
    const ord = orders[k]
    return { riddle: rd, opts: ord.map(j => rd.opts[j]), answer: phase === 'reveal' || phase === 'done' ? ord.indexOf(0) : -1 }
  }
  const answerOf = (k: number) => orders[k].indexOf(0)
  const pickOf = (id: string) => locks.find(l => l.id === id)?.opt ?? -1
  const hungOn = (i: number) => locks.reduce((n, l) => n + (l.opt === i ? 1 : 0), 0)

  const lock = (id: string, opt: number, t: number) => {
    locks.push({ id, opt, t })
    pending.push({ type: 'fx', fx: { kind: 'lock', id, opt, n: hungOn(opt) } })
  }

  const ask = () => {
    round++
    phase = 'ask'
    locks = []
    // 到点切换按上一段的终点接续（不累积帧误差）
    const t0 = phaseEnd
    phaseEnd = t0 + R.answerS
    const k = round - 1
    const ans = answerOf(k)
    for (const id of ids) {
      const b = bots.get(id)
      if (!b) continue
      const know = rng() < R.bot.know[0] + R.bot.know[1] * b.skill.aim
      const guess = Math.floor(rng() * R.lanterns)
      b.opt = know ? ans : guess
      b.aimAt = t0 + between(rng, R.bot.readS[0], R.bot.readS[1]) + b.skill.react * 2
      b.lockAt = Infinity
    }
    pending.push({ type: 'round', round, rounds })
    pending.push({ type: 'fx', fx: { kind: 'ask', round, riddle: picks[k], opts: cur()!.opts } })
  }

  const reveal = () => {
    phase = 'reveal'
    phaseEnd = Math.min(clock, phaseEnd) + R.revealS
    const ans = answerOf(round - 1)
    const right = locks.filter(l => l.opt === ans && !out.has(l.id)).map(l => l.id)
    right.forEach((id, k) => {
      const d = pointsFor(k)
      rights.set(id, (rights.get(id) ?? 0) + 1)
      pending.push({ type: 'score', id, delta: d, total: board.add(id, d) })
    })
    pending.push({ type: 'fx', fx: { kind: 'reveal', round, answer: ans, right } })
  }

  const allIn = () => ids.every(id => out.has(id) || pickOf(id) >= 0)

  return {
    players: ids,
    get round() {
      return round
    },
    rounds,
    get done() {
      return done
    },
    get phase() {
      return phase
    },
    get clock() {
      return clock
    },
    step(dt) {
      if (done) return []
      clock += dt
      if (phase === 'ask') {
        // NPC：看完题定灯 → 宿主报路程 → 到点挂签（按时刻先后，同刻按座次）。
        for (const [id, b] of bots) {
          if (out.has(id) || b.lockAt !== Infinity || clock < b.aimAt || pickOf(id) >= 0) continue
          b.lockAt = b.aimAt + Math.max(0.3, travel(id, b.opt))
        }
        const due = [...bots].filter(([id, b]) => !out.has(id) && pickOf(id) < 0 && b.lockAt <= Math.min(clock, phaseEnd))
        due.sort((a, b) => a[1].lockAt - b[1].lockAt)
        for (const [id, b] of due) lock(id, b.opt, b.lockAt)
        if (allIn() || clock >= phaseEnd) reveal()
      } else if (clock >= phaseEnd) {
        if (round < rounds) ask()
        else {
          phase = 'done'
          done = true
          pending.push({ type: 'done', rows: board.rows() })
        }
      }
      return pending.splice(0)
    },
    input(id, opt) {
      if (phase !== 'ask' || bots.has(id) || out.has(id) || !ids.includes(id)) return false
      if (!Number.isInteger(opt) || opt < 0 || opt >= R.lanterns || pickOf(id) >= 0) return false
      lock(id, opt, clock)
      return true
    },
    drop(id) {
      out.add(id)
    },
    scores: () => board.rows(),
    current: cur,
    pick: id => (phase === 'ask' || phase === 'reveal' ? pickOf(id) : -1),
    hung: i => (phase === 'ask' || phase === 'reveal' ? hungOn(i) : 0),
    aim(id) {
      const b = bots.get(id)
      if (!b || (phase !== 'ask' && phase !== 'reveal')) return -1
      return clock >= b.aimAt || pickOf(id) >= 0 ? b.opt : -1
    },
    right: id => rights.get(id) ?? 0,
    phaseLeft: () => (done ? 0 : Math.max(0, phaseEnd - clock)),
    timeLeft() {
      if (done) return 0
      const left = Math.max(0, phaseEnd - clock)
      const after = rounds - Math.max(round, 0)
      const tail = phase === 'lead' ? rounds * (R.answerS + R.revealS) : phase === 'ask' ? R.revealS + after * (R.answerS + R.revealS) : after * (R.answerS + R.revealS)
      return left + tail
    },
  }
}
