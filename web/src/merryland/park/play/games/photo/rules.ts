/**
 * IDOK-644 V1 合影打卡（L0 · 纯逻辑 · 零 THREE / DOM，Node 单测）。
 *
 * 欢乐中国城老照相馆：一排站位面朝木箱相机，连拍三张；每张 3·2·1 倒数（一拍 1 秒）后按快门，快门前按 F 笑。
 * - 计分（每张）：快门时站在自己的位上、笑还挂着（按下后 smileS 秒内）= 2 分；笑早了笑僵 = 1 分；没笑 / 出框 = 0。
 * - 只认倒数里的笑、一张只认第一次（连按不刷分）；全员都笑得正好 → 每人再 +1（齐）。
 * - 三张之间换站位（左右对调 → 依次轮位），全员（含 NPC）到齐提前倒数，最多等 gatherS / moveS 上限。
 * - NPC：按手感掷这张笑得准不准（准 / 早 / 走神）；到没到位由宿主按真实位置报（place），没报的当已到位。
 * - 快门签（宿主 HUD）：countU() 倒数走到哪（0..1）、pressU(id) 本张在哪一刻按的笑，金格 = 最后 smileS 秒（SMILE_U 起）。
 * - 同 seed + 同输入序列 → 同结果。
 */
import { between, createScoreBoard, mulberry32, pickSkill, type BotSkill, type Minigame, type MinigameEvent } from '../../minigame.ts'
import type { RoomRules } from '../../session-room.ts'

export const PHOTO = {
  shots: 3,
  /** 一排站位数。 */
  spots: 6,
  /** 第一张走位（开局集合）：最少 / 最多秒，全员到位提前倒数（NPC 从远处借来要走一阵）。 */
  gatherS: [2, 9] as const,
  /** 之后每张换位。 */
  moveS: [1.2, 4] as const,
  /** 3·2·1 倒数（一拍 1 秒），到点快门。 */
  countS: 3,
  /** 快门后亮灯 + 看分。 */
  flashS: 1.1,
  /** 笑挂多久（= 快门签金格宽）。 */
  smileS: 0.7,
  good: 2,
  stiff: 1,
  /** 全员笑得正好每人加。 */
  all: 1,
  /** NPC：笑准概率 = good[0] + good[1] × 准度；不准时 early 概率笑早，其余走神。 */
  bot: { good: [0.4, 0.45] as const, early: 0.6 },
} as const

/** 快门签金格起点（倒数进度 0..1）：此后按笑，快门时笑还挂着。 */
export const SMILE_U = 1 - PHOTO.smileS / PHOTO.countS

export const PHOTO_ROOM: RoomRules = { min: 1, max: 6, spectators: 10, lobbyS: 8, countdownS: 3, resultS: 6, npcFill: 4, lateJoin: false }

/** 入座顺序 → 站位（从中间往两边排）。 */
const SEAT = [2, 3, 1, 4, 0, 5] as const

/** 第 shot 张时第 i 位入座者站第几个位（n = 本局人数）；同一张里两两不同。 */
export function spotOf(i: number, shot: number, n: number): number {
  if (shot === 1) return PHOTO.spots - 1 - SEAT[i]
  if (shot >= 2) return SEAT[(i + 1) % n]
  return SEAT[i]
}

export type PhotoPhase = 'move' | 'count' | 'flash' | 'done'

/** at：宿主按位置报本机在不在自己的站位；smile：笑。 */
export type PhotoInput = { readonly kind: 'at'; readonly ok: boolean } | { readonly kind: 'smile' }

export type ShotGrade = 'good' | 'stiff' | 'blank' | 'out'

export type PhotoFx =
  | { readonly kind: 'smile'; readonly id: string }
  | { readonly kind: 'shutter'; readonly shot: number; readonly grades: ReadonlyMap<string, ShotGrade>; readonly all: boolean }

export interface PhotoGame extends Minigame<PhotoInput, PhotoFx> {
  readonly phase: PhotoPhase
  /** 第几张（0 起）。 */
  readonly shot: number
  phaseLeft(): number
  /** 倒数读秒 3 / 2 / 1（不在倒数 0）。 */
  count(): number
  /** 倒数进度 0..1（快门签指针）；不在倒数时 flash = 1、其余 0。 */
  countU(): number
  /** 本张在倒数进度几时按的笑（0..1）；没按 null。快门后到下一张开拍前仍可读。 */
  pressU(id: string): number | null
  /** 宿主报 NPC 到没到自己的站位（只认 NPC；真人走 input 'at'）。 */
  place(id: string, ok: boolean): void
  /** 本张还没到位的人数（含 NPC）。 */
  waiting(): number
  /** 本张站第几个位。 */
  spot(id: string): number
  /** 笑还挂着。 */
  smiling(id: string): boolean
  /** 上一张的成绩（还没拍 null）。 */
  grade(id: string): ShotGrade | null
  /** 三张里笑得正好几张。 */
  goods(id: string): number
}

export interface PhotoOptions {
  readonly seed: number
  readonly ids: readonly string[]
  readonly bots: ReadonlySet<string>
}

interface Bot {
  readonly skill: BotSkill
  /** 本张打算几时笑（相对本张倒数开始；null = 走神）。 */
  at: number | null
}

export function createPhoto(o: PhotoOptions): PhotoGame {
  const P = PHOTO
  const ids = [...o.ids].slice(0, P.spots)
  const rng = mulberry32(o.seed)
  const board = createScoreBoard(ids)
  const dropped = new Set<string>()
  // 真人等宿主报 'at'；NPC 没人报就当已到位（纯逻辑单测 / 无宿主）
  const inSpot = new Map(ids.map(id => [id, o.bots.has(id)]))
  /** 本张第一次笑的时刻（clock）。 */
  const smileAt = new Map<string, number>()
  const last = new Map<string, ShotGrade>()
  const goodN = new Map(ids.map(id => [id, 0]))
  const bots = new Map<string, Bot>()
  for (const id of ids) if (o.bots.has(id)) bots.set(id, { skill: pickSkill(rng), at: null })
  let clock = 0
  let phase: PhotoPhase = 'move'
  let shot = 0
  let t0 = 0
  let opened = false
  const ev: MinigameEvent<PhotoFx>[] = []
  const live = () => ids.filter(id => !dropped.has(id))
  const smile = (id: string) => {
    if (phase !== 'count' || smileAt.has(id)) return false
    smileAt.set(id, clock)
    ev.push({ type: 'fx', fx: { kind: 'smile', id } })
    return true
  }
  const plan = () => {
    for (const b of bots.values()) {
      const r = rng()
      const good = P.bot.good[0] + P.bot.good[1] * b.skill.aim
      // 准：快门前 smileS 内；早：倒数前半段；走神：不笑
      b.at = r < good ? P.countS - between(rng, 0.08, P.smileS - 0.08) : rng() < P.bot.early ? between(rng, 0.2, P.countS - P.smileS - 0.25) : null
    }
  }
  const shutter = () => {
    const grades = new Map<string, ShotGrade>()
    for (const id of live()) {
      const at = smileAt.get(id)
      const g: ShotGrade = !bots.has(id) && !inSpot.get(id) ? 'out' : at === undefined ? 'blank' : clock - at <= P.smileS ? 'good' : 'stiff'
      grades.set(id, g)
      last.set(id, g)
    }
    const ls = live()
    const all = ls.length >= 2 && ls.every(id => grades.get(id) === 'good')
    for (const [id, g] of grades) {
      const pts = (g === 'good' ? P.good : g === 'stiff' ? P.stiff : 0) + (all ? P.all : 0)
      if (g === 'good') goodN.set(id, goodN.get(id)! + 1)
      if (pts) ev.push({ type: 'score', id, delta: pts, total: board.add(id, pts) })
    }
    ev.push({ type: 'fx', fx: { kind: 'shutter', shot, grades, all } })
  }
  const enter = (p: PhotoPhase) => {
    phase = p
    t0 = clock
  }
  const moveLimits = () => (shot === 0 ? P.gatherS : P.moveS)
  return {
    players: ids,
    get round() {
      return phase === 'done' ? P.shots : shot + 1
    },
    rounds: P.shots,
    get done() {
      return phase === 'done'
    },
    get phase() {
      return phase
    },
    get shot() {
      return shot
    },
    phaseLeft() {
      const e = clock - t0
      if (phase === 'move') return Math.max(0, moveLimits()[1] - e)
      if (phase === 'count') return Math.max(0, P.countS - e)
      if (phase === 'flash') return Math.max(0, P.flashS - e)
      return 0
    },
    count() {
      if (phase !== 'count') return 0
      return Math.max(1, Math.ceil(((P.countS - (clock - t0)) / P.countS) * 3))
    },
    spot(id) {
      const i = ids.indexOf(id)
      return i < 0 ? -1 : spotOf(i, shot, ids.length)
    },
    countU() {
      if (phase === 'flash') return 1
      return phase === 'count' ? Math.min(1, (clock - t0) / P.countS) : 0
    },
    pressU(id) {
      const at = smileAt.get(id)
      if (at === undefined || (phase !== 'count' && phase !== 'flash')) return null
      const c0 = phase === 'count' ? t0 : t0 - P.countS
      return Math.max(0, Math.min(1, (at - c0) / P.countS))
    },
    place(id, ok) {
      if (bots.has(id) && !dropped.has(id)) inSpot.set(id, !!ok)
    },
    waiting: () => live().filter(id => !inSpot.get(id)).length,
    smiling(id) {
      const at = smileAt.get(id)
      return at !== undefined && clock - at <= P.smileS && phase !== 'done'
    },
    grade: id => last.get(id) ?? null,
    goods: id => goodN.get(id) ?? 0,
    step(dt) {
      if (phase === 'done') return ev.splice(0)
      clock += Math.max(0, dt)
      if (!opened) {
        opened = true
        ev.push({ type: 'round', round: 1, rounds: P.shots })
      }
      if (phase === 'move') {
        const [lo, hi] = moveLimits()
        const e = clock - t0
        if (e >= hi || (e >= lo && live().every(id => inSpot.get(id)))) {
          enter('count')
          plan()
        }
      }
      if (phase === 'count') {
        for (const [id, b] of bots) if (!dropped.has(id) && b.at !== null && clock - t0 >= b.at) smile(id)
        if (clock - t0 >= P.countS) {
          shutter()
          enter('flash')
        }
      }
      if (phase === 'flash' && clock - t0 >= P.flashS) {
        smileAt.clear()
        if (shot + 1 >= P.shots) {
          phase = 'done'
          ev.push({ type: 'done', rows: board.rows() })
        } else {
          shot++
          enter('move')
          ev.push({ type: 'round', round: shot + 1, rounds: P.shots })
        }
      }
      if (phase !== 'done' && live().length === 0) {
        phase = 'done'
        ev.push({ type: 'done', rows: board.rows() })
      }
      return ev.splice(0)
    },
    input(id, input) {
      if (phase === 'done' || dropped.has(id) || !inSpot.has(id) || bots.has(id)) return false
      if (input.kind === 'smile') return smile(id)
      inSpot.set(id, !!input.ok)
      return true
    },
    drop(id) {
      dropped.add(id)
    },
    scores: () => board.rows(),
  }
}

// ── 合影点几何（世界 xz）──

type XZ = readonly [number, number]

/** 合影点：站位排中心 c，n = 人面朝相机（背对园路）；站位沿 t = (n.z, −n.x) 一字排开、两头微微往前兜成弧。 */
export interface PhotoSite {
  readonly id: 'game.photo'
  readonly name: string
  readonly c: XZ
  readonly n: XZ
  /** 站位间距。 */
  readonly gap: number
  /** 相机离站位排多远。 */
  readonly camD: number
  readonly joinR: number
}

export const photoT = (s: PhotoSite): XZ => [s.n[1], -s.n[0]]
/** 弧度：两头往相机兜 bow × 横距²。 */
const BOW = 0.1
/** 站在位心多近算到位。 */
export const SPOT_R = 0.45

/** 第 j 个站位（世界坐标 + 朝相机的 heading）。 */
export function spotAt(s: PhotoSite, j: number): { x: number; z: number; face: number } {
  const [tx, tz] = photoT(s)
  const a = (j - (PHOTO.spots - 1) / 2) * s.gap
  const d = BOW * a * a
  const x = s.c[0] + tx * a + s.n[0] * d
  const z = s.c[1] + tz * a + s.n[1] * d
  const cam = camAt(s)
  return { x, z, face: Math.atan2(cam.x - x, cam.z - z) }
}

export function camAt(s: PhotoSite): { x: number; z: number } {
  return { x: s.c[0] + s.n[0] * s.camD, z: s.c[1] + s.n[1] * s.camD }
}

/** 等开局 / 观战时的候场位（站位排后 1.4 m，按入座序左右散开）。 */
export function photoHome(s: PhotoSite, i: number): { x: number; z: number; face: number } {
  const p = spotAt(s, SEAT[i % PHOTO.spots])
  return { x: p.x - s.n[0] * 1.2, z: p.z - s.n[1] * 1.2, face: p.face }
}

export const onSpot = (s: PhotoSite, j: number, x: number, z: number) => {
  const p = spotAt(s, j)
  return Math.hypot(x - p.x, z - p.z) <= SPOT_R
}

/** 本机在合影点范围（站位排前后 + 到相机之间）。 */
export const nearPhoto = (s: PhotoSite, x: number, z: number, margin = 0) => {
  const [tx, tz] = photoT(s)
  const dx = x - s.c[0]
  const dz = z - s.c[1]
  const along = dx * tx + dz * tz
  const fwd = dx * s.n[0] + dz * s.n[1]
  return Math.abs(along) <= (PHOTO.spots / 2) * s.gap + 0.8 + margin && fwd >= -2.2 - margin && fwd <= s.camD - 0.6 + margin
}
