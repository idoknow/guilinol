/**
 * 笑满天声景纯逻辑模块（L0：零 THREE / DOM / WebAudio 依赖）。
 * 负责片区 BGM 权重平滑、空间声源挑选、距离衰减、人群/虫鸣增益、纯音序器与 8 种主题乐园 BGM 曲谱。
 */
import type { BgmMood, LandId, SoundSourceSpec } from '../core/types.ts'

/** 夜间 BGM 相对白天的压低量（dB）。 */
export const nightBgmDb = -4

/** 程序合成乐器音色标识。 */
export type VoiceKind =
  | 'pluck'
  | 'musicbox'
  | 'banjo'
  | 'accordion'
  | 'steeldrum'
  | 'guqin'
  | 'brass'
  | 'bass'
  | 'flute'
  | 'marimba'

/** 循环曲谱中的单条音符事件（以四分音符拍为单位）。 */
export interface PatternEvent {
  readonly beat: number
  readonly note: number
  readonly vel: number
  readonly voice: VoiceKind
  readonly durBeats: number
}

/** 单种 mood 的循环乐段。 */
export interface Pattern {
  readonly mood: BgmMood
  readonly bars: number
  readonly beatsPerBar: number
  readonly totalBeats: number
  readonly events: readonly PatternEvent[]
}

/** 音序器单次产出的待调度音符。 */
export interface ScheduledNote {
  readonly time: number
  readonly note: number
  readonly vel: number
  readonly voice: VoiceKind
  readonly dur: number
}

/** 纯音序器句柄。 */
export interface Sequencer {
  readonly bpm: number
  readonly pattern: Pattern
  readonly origin: number | null
  step(currentTime: number, lookahead?: number): ScheduledNote[]
  reset(startTime?: number): void
}

/** 确定性伪随机数（mulberry32，零外部依赖）。 */
export function createSeededRng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** FNV-1a 32 位字符串哈希，用于为声源 id 生成确定性种子。 */
export function hashString(text: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return h >>> 0
}

/** MIDI 音高转赫兹（A4 = 69 -> 440 Hz）。 */
export function midiToHz(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12)
}

/** 分贝转线性增益。 */
export function dbToGain(db: number): number {
  return Math.pow(10, db / 20)
}

/**
 * 片区 BGM 权重指数平滑：缺键视 0，输出权重非负且和恒为 1（当两输入均空时返回空对象）。
 */
export function bgmWeightsSmooth(
  prev: Readonly<Partial<Record<LandId, number>>>,
  target: Readonly<Partial<Record<LandId, number>>>,
  dt: number,
  tauS = 3,
): Partial<Record<LandId, number>> {
  const keys = new Set<LandId>()
  for (const k of Object.keys(prev) as LandId[]) keys.add(k)
  for (const k of Object.keys(target) as LandId[]) keys.add(k)
  if (keys.size === 0) return {}

  let prevSum = 0
  let targetSum = 0
  for (const k of keys) {
    const pv = prev[k]
    const tv = target[k]
    if (typeof pv === 'number' && Number.isFinite(pv) && pv > 0) prevSum += pv
    if (typeof tv === 'number' && Number.isFinite(tv) && tv > 0) targetSum += tv
  }

  const out: Partial<Record<LandId, number>> = {}
  if (prevSum <= 0 && targetSum <= 0) return out

  // 仅一方有效时直接归一化返回，保证和为 1 且无跳变
  if (prevSum <= 0) {
    for (const k of keys) {
      const tv = target[k]
      out[k] = typeof tv === 'number' && Number.isFinite(tv) && tv > 0 ? tv / targetSum : 0
    }
    return out
  }
  if (targetSum <= 0) {
    for (const k of keys) {
      const pv = prev[k]
      out[k] = typeof pv === 'number' && Number.isFinite(pv) && pv > 0 ? pv / prevSum : 0
    }
    return out
  }

  const safeDt = Number.isFinite(dt) && dt > 0 ? dt : 0
  const safeTau = Number.isFinite(tauS) && tauS > 0 ? tauS : 0
  const alpha = safeDt === 0 ? 0 : safeTau === 0 ? 1 : 1 - Math.exp(-safeDt / safeTau)

  let outSum = 0
  for (const k of keys) {
    const pv = prev[k]
    const tv = target[k]
    const pNorm = typeof pv === 'number' && Number.isFinite(pv) && pv > 0 ? pv / prevSum : 0
    const tNorm = typeof tv === 'number' && Number.isFinite(tv) && tv > 0 ? tv / targetSum : 0
    const blended = pNorm + (tNorm - pNorm) * alpha
    const clamped = blended > 0 ? blended : 0
    out[k] = clamped
    outSum += clamped
  }

  if (outSum > 0) {
    for (const k of keys) {
      out[k] = (out[k] ?? 0) / outSum
    }
  }
  return out
}

/**
 * 片区权重里落在「没有曲子」的区域（桥、未迁移片区）的那份，交给最近一次有曲的片区 fallback。
 * 返回新权重和无曲份额 orphan（0..1，给总线略降用）；fallback 为空则原样丢掉（静音，同旧行为）。
 */
export function bgmCarryWeights(
  weights: Readonly<Partial<Record<LandId, number>>>,
  hasBgm: (land: LandId) => boolean,
  fallback: LandId | null,
): { weights: Partial<Record<LandId, number>>; orphan: number; top: LandId | null } {
  const out: Partial<Record<LandId, number>> = {}
  let orphan = 0
  let total = 0
  let top: LandId | null = null
  let topW = 0
  for (const k of Object.keys(weights) as LandId[]) {
    const v = weights[k]
    if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) continue
    total += v
    if (!hasBgm(k)) {
      orphan += v
      continue
    }
    out[k] = v
    if (v > topW) {
      top = k
      topW = v
    }
  }
  const carry = top ?? fallback
  if (orphan > 0 && carry) out[carry] = (out[carry] ?? 0) + orphan
  return { weights: out, orphan: total > 0 && carry ? orphan / total : 0, top }
}

interface VoiceCandidate {
  id: string
  dist: number
}

/**
 * 挑选半径内（dist ≤ radiusM）最近的 ≤ max 个声源，白天排除 nightOnly，距离相同按 id 稳定排序。
 */
export function pickVoices(
  sources: readonly SoundSourceSpec[],
  x: number,
  z: number,
  night: number | boolean,
  max = 8,
  out?: string[],
): string[] {
  const result = out ?? []
  result.length = 0
  const limit = Math.max(0, Math.floor(Number.isFinite(max) ? max : 0))
  if (limit === 0 || sources.length === 0) return result

  const isNight = typeof night === 'boolean' ? night : Number.isFinite(night) && night >= 0.5
  const candidates: VoiceCandidate[] = []

  for (const s of sources) {
    if (s.nightOnly && !isNight) continue
    if (!Number.isFinite(s.radiusM) || s.radiusM <= 0) continue
    const dist = Math.hypot(s.at[0] - x, s.at[1] - z)
    if (dist <= s.radiusM + 1e-9) {
      candidates.push({ id: s.id, dist })
    }
  }

  candidates.sort((a, b) => {
    const diff = a.dist - b.dist
    if (Math.abs(diff) > 1e-9) return diff
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
  })

  const count = Math.min(limit, candidates.length)
  for (let i = 0; i < count; i++) {
    const c = candidates[i]
    if (c) result.push(c.id)
  }
  return result
}

/**
 * 距离衰减（inverse 模型叠加平滑余弦窗，在 radiusM 处 C¹ 平滑归零，全程单调非增）。
 */
export function distanceGain(dist: number, refM = 6, radiusM = 60): number {
  if (!Number.isFinite(dist) || !Number.isFinite(radiusM) || radiusM <= 0) return 0
  const d = Math.max(0, dist)
  if (d >= radiusM) return 0
  const ref = Number.isFinite(refM) && refM > 0 ? refM : 6
  if (radiusM <= ref) {
    const u = d / radiusM
    return 0.5 * (1 + Math.cos(Math.PI * u))
  }
  if (d <= ref) return 1
  const inv = ref / d
  const t = (d - ref) / (radiusM - ref)
  const edgeFade = 0.5 * (1 + Math.cos(Math.PI * t))
  return inv * edgeFade
}

/**
 * 与 WebAudio PannerNode(distanceModel='inverse', rolloff=1) 搭配的边界补偿因子：
 * Panner 已施加 ref/d，此处仅补乘余弦淡出窗，确保总响应等于 distanceGain 且不在 radiusM 硬切。
 */
export function distanceEdgeFade(dist: number, refM = 6, radiusM = 60): number {
  if (!Number.isFinite(dist) || !Number.isFinite(radiusM) || radiusM <= 0) return 0
  const d = Math.max(0, dist)
  if (d >= radiusM) return 0
  const ref = Number.isFinite(refM) && refM > 0 ? refM : 6
  if (radiusM <= ref) return 0.5 * (1 + Math.cos(Math.PI * (d / radiusM)))
  if (d <= ref) return 1
  const t = (d - ref) / (radiusM - ref)
  return 0.5 * (1 + Math.cos(Math.PI * t))
}

/**
 * 人群底噪增益：0 人为 0，60 人约 0.35 柔和饱和，夜间 ×0.5。
 */
export function crowdBedGain(crowdNear: number, night: number | boolean): number {
  const n = Number.isFinite(crowdNear) ? Math.max(0, crowdNear) : 0
  if (n <= 0) return 0
  const base = 0.35 * Math.tanh(n / 24)
  const nightAmt =
    typeof night === 'boolean'
      ? night
        ? 1
        : 0
      : Math.max(0, Math.min(1, Number.isFinite(night) ? night : 0))
  return base * (1 - 0.5 * nightAmt)
}

/** 夜间虫鸣床底增益：白天为 0，入夜平滑抬升至 0.16。 */
export function nightInsectGain(night: number | boolean): number {
  const n =
    typeof night === 'boolean'
      ? night
        ? 1
        : 0
      : Math.max(0, Math.min(1, Number.isFinite(night) ? night : 0))
  if (n <= 0.2) return 0
  const t = (n - 0.2) / 0.8
  return 0.16 * t * t * (3 - 2 * t)
}

/**
 * 纯音序器：以整数 (loopIndex, eventIndex) 游标推进，严格按 (prevWindow, currentTime + lookahead] 产出待调度音符。
 * 同输入同输出，零累积漂移，不丢拍、不重复。
 */
export function createSequencer(bpm: number, pattern: Pattern, startTime?: number): Sequencer {
  const safeBpm = Number.isFinite(bpm) && bpm > 0 ? Math.max(20, Math.min(300, bpm)) : 100
  const beatSec = 60 / safeBpm
  const totalBeats = Math.max(1, pattern.totalBeats)
  // 拷贝并按 beat 稳定排序，确保游标单调扫描
  const sorted = [...pattern.events].sort((a, b) => a.beat - b.beat)

  let originTime: number | null = typeof startTime === 'number' && Number.isFinite(startTime) ? startTime : null
  let loopIdx = 0
  let eventIdx = 0
  let lastWindowEnd = -Infinity

  return {
    bpm: safeBpm,
    pattern,
    get origin() {
      return originTime
    },
    reset(nextStartTime?: number): void {
      originTime = typeof nextStartTime === 'number' && Number.isFinite(nextStartTime) ? nextStartTime : null
      loopIdx = 0
      eventIdx = 0
      lastWindowEnd = -Infinity
    },
    step(currentTime: number, lookahead = 0.1): ScheduledNote[] {
      if (!Number.isFinite(currentTime) || sorted.length === 0) return []
      const safeLook = Number.isFinite(lookahead) && lookahead >= 0 ? lookahead : 0.1
      const windowEnd = currentTime + safeLook

      if (originTime === null) {
        originTime = currentTime
      }
      if (windowEnd < lastWindowEnd - 1e-12) {
        return []
      }
      lastWindowEnd = windowEnd

      const out: ScheduledNote[] = []
      const eps = 1e-9

      while (true) {
        const ev = sorted[eventIdx]
        if (!ev) break
        const evTime = originTime + (loopIdx * totalBeats + ev.beat) * beatSec
        if (evTime > windowEnd + eps) break
        out.push({
          time: evTime,
          note: ev.note,
          vel: ev.vel,
          voice: ev.voice,
          dur: Math.max(0.03, ev.durBeats * beatSec),
        })
        eventIdx += 1
        if (eventIdx >= sorted.length) {
          eventIdx = 0
          loopIdx += 1
        }
      }
      return out
    },
  }
}

// ── 8 种主题乐园 BGM 循环曲谱（童年网游式原创：3 轨、主奏木管 / 木琴 / 八音盒、伴奏与低音压低，久听不吵） ──

type NoteTuple = readonly [beat: number, midi: number, durBeats: number, vel: number]

function buildPattern(
  mood: BgmMood,
  bars: number,
  beatsPerBar: number,
  tracks: ReadonlyArray<{ readonly voice: VoiceKind; readonly notes: readonly NoteTuple[] }>,
): Pattern {
  const totalBeats = bars * beatsPerBar
  const events: PatternEvent[] = []
  for (const track of tracks) {
    for (const [beat, note, durBeats, vel] of track.notes) {
      if (beat >= 0 && beat < totalBeats) {
        events.push({
          beat,
          note,
          vel,
          voice: track.voice,
          durBeats,
        })
      }
    }
  }
  events.sort((a, b) => a.beat - b.beat || a.note - b.note)
  return { mood, bars, beatsPerBar, totalBeats, events }
}

function barNotes(
  bars: readonly (readonly [offset: number, midi: number, dur: number, vel?: number])[],
  beatsPerBar: number,
  defaultVel: number,
): NoteTuple[] {
  const out: NoteTuple[] = []
  for (let b = 0; b < bars.length; b++) {
    const bar = bars[b]
    if (!bar) continue
    const base = b * beatsPerBar
    for (let i = 0; i < bar.length; i += 4) {
      // 仅用于扁平数组占位；下方使用二维小节表辅助
      void base
      void i
    }
  }
  return out
}
void barNotes

type BarEntry = readonly [offset: number, midi: number, dur: number, vel?: number]

function fromBars(
  beatsPerBar: number,
  defaultVel: number,
  bars: readonly (readonly BarEntry[])[],
): NoteTuple[] {
  const out: NoteTuple[] = []
  for (let b = 0; b < bars.length; b++) {
    const entries = bars[b]
    if (!entries) continue
    const base = b * beatsPerBar
    for (const [off, midi, dur, vel] of entries) {
      out.push([base + off, midi, dur, vel ?? defaultVel])
    }
  }
  return out
}

// 1. march：大门迎宾（F 大调，16 小节 4/4，轻快木管领奏 + 木琴弱拍分解 + 温和托底低音）
const MARCH_PATTERN = buildPattern('march', 16, 4, [
  {
    voice: 'flute',
    notes: fromBars(4, 0.56, [
      [[0, 69, 0.7], [1, 72, 0.45], [1.5, 74, 0.45], [2, 77, 1.1]],
      [[0, 76, 0.7], [1, 72, 0.45], [1.5, 74, 0.45], [2, 72, 1.0]],
      [[0, 74, 0.7], [1, 77, 0.45], [1.5, 76, 0.45], [2, 74, 0.65], [3, 69, 0.5]],
      [[0, 70, 0.8], [1, 74, 0.8], [2, 72, 1.2]],
      [[0, 69, 0.7], [1, 72, 0.45], [1.5, 74, 0.45], [2, 77, 0.7], [3, 81, 0.5]],
      [[0, 79, 0.7], [1, 77, 0.45], [1.5, 74, 0.45], [2, 70, 1.1]],
      [[0, 74, 0.65], [1, 72, 0.45], [1.5, 70, 0.45], [2, 69, 0.65], [3, 67, 0.5]],
      [[0, 65, 1.4], [2, 69, 0.9]],
      [[0, 74, 0.7], [1, 77, 0.7], [2, 74, 0.45], [2.5, 70, 0.8]],
      [[0, 72, 0.7], [1, 77, 0.7], [2, 72, 0.45], [2.5, 69, 0.8]],
      [[0, 70, 0.7], [1, 74, 0.45], [1.5, 72, 0.45], [2, 70, 0.65], [3, 67, 0.5]],
      [[0, 72, 0.8], [1, 76, 0.75], [2, 79, 1.1]],
      [[0, 81, 0.7], [1, 79, 0.45], [1.5, 77, 0.45], [2, 74, 1.1]],
      [[0, 77, 0.7], [1, 74, 0.45], [1.5, 70, 0.45], [2, 74, 1.0]],
      [[0, 72, 0.65], [1, 70, 0.45], [1.5, 69, 0.45], [2, 67, 0.65], [3, 72, 0.5]],
      [[0, 69, 0.8], [1, 65, 1.6]],
    ]),
  },
  {
    voice: 'marimba',
    notes: fromBars(4, 0.32, [
      [[1, 60, 0.4], [2, 65, 0.4], [3, 60, 0.4]],
      [[1, 60, 0.4], [2, 64, 0.4], [3, 67, 0.4]],
      [[1, 57, 0.4], [2, 62, 0.4], [3, 65, 0.4]],
      [[1, 58, 0.4], [2, 62, 0.4], [3, 60, 0.4]],
      [[1, 60, 0.4], [2, 65, 0.4], [3, 69, 0.4]],
      [[1, 58, 0.4], [2, 62, 0.4], [3, 65, 0.4]],
      [[1, 58, 0.4], [2, 60, 0.4], [3, 64, 0.4]],
      [[1, 60, 0.45], [2, 65, 0.45], [3, 60, 0.45]],
      [[1, 62, 0.4], [2, 65, 0.4], [3, 62, 0.4]],
      [[1, 60, 0.4], [2, 65, 0.4], [3, 60, 0.4]],
      [[1, 58, 0.4], [2, 62, 0.4], [3, 58, 0.4]],
      [[1, 60, 0.4], [2, 64, 0.4], [3, 67, 0.4]],
      [[1, 62, 0.4], [2, 65, 0.4], [3, 69, 0.4]],
      [[1, 58, 0.4], [2, 62, 0.4], [3, 65, 0.4]],
      [[1, 58, 0.4], [2, 64, 0.4], [3, 67, 0.4]],
      [[1, 60, 0.45], [2, 65, 0.45], [3, 64, 0.45]],
    ]),
  },
  {
    voice: 'bass',
    notes: fromBars(4, 0.36, [
      [[0, 41, 0.85], [2, 48, 0.85]],
      [[0, 48, 0.85], [2, 43, 0.85]],
      [[0, 50, 0.85], [2, 45, 0.85]],
      [[0, 46, 0.85], [2, 48, 0.85]],
      [[0, 41, 0.85], [2, 45, 0.85]],
      [[0, 46, 0.85], [2, 41, 0.85]],
      [[0, 43, 0.85], [2, 48, 0.85]],
      [[0, 41, 1.3], [2, 48, 0.85]],
      [[0, 46, 0.85], [2, 41, 0.85]],
      [[0, 45, 0.85], [2, 48, 0.85]],
      [[0, 43, 0.85], [2, 50, 0.85]],
      [[0, 48, 0.85], [2, 43, 0.85]],
      [[0, 50, 0.85], [2, 45, 0.85]],
      [[0, 46, 0.85], [2, 41, 0.85]],
      [[0, 43, 0.85], [2, 48, 0.85]],
      [[0, 41, 1.3], [2, 48, 0.9]],
    ]),
  },
])

// 2. pentatonic：中华区白天（纯 D 宫五声 D-E-F#-A-B，16 小节 4/4，轻盈拨弦 + 柔笛长音衬底）
const PENTATONIC_PATTERN = buildPattern('pentatonic', 16, 4, [
  {
    voice: 'pluck',
    notes: fromBars(4, 0.56, [
      [[0, 74, 0.7], [1, 78, 0.45], [1.5, 76, 0.45], [2, 74, 1.0]],
      [[0, 71, 0.7], [1, 74, 0.45], [1.5, 71, 0.45], [2, 69, 1.1]],
      [[0, 66, 0.45], [0.5, 69, 0.45], [1, 71, 0.75], [2, 76, 1.1]],
      [[0, 74, 0.7], [1, 71, 0.45], [1.5, 69, 0.45], [2, 66, 1.0]],
      [[0, 64, 0.45], [0.5, 69, 0.45], [1, 71, 0.75], [2, 74, 0.65], [3, 76, 0.5]],
      [[0, 78, 0.7], [1, 74, 0.45], [1.5, 71, 0.45], [2, 74, 1.0]],
      [[0, 76, 0.45], [0.5, 74, 0.45], [1, 71, 0.75], [2, 69, 1.1]],
      [[0, 66, 0.7], [1, 69, 0.45], [1.5, 74, 1.4]],
      [[0, 81, 0.7], [1, 78, 0.45], [1.5, 74, 0.45], [2, 71, 1.0]],
      [[0, 78, 0.7], [1, 81, 0.45], [1.5, 78, 0.45], [2, 76, 1.1]],
      [[0, 74, 0.45], [0.5, 76, 0.45], [1, 78, 0.75], [2, 76, 0.65], [3, 71, 0.5]],
      [[0, 69, 0.75], [1, 71, 0.45], [1.5, 76, 1.3]],
      [[0, 78, 0.45], [0.5, 81, 0.45], [1, 83, 0.8], [2, 81, 0.65], [3, 78, 0.5]],
      [[0, 74, 0.7], [1, 76, 0.45], [1.5, 74, 0.45], [2, 71, 1.0]],
      [[0, 69, 0.45], [0.5, 71, 0.45], [1, 74, 0.7], [2, 71, 0.45], [2.5, 69, 0.8]],
      [[0, 66, 0.7], [1, 69, 0.45], [1.5, 74, 1.4]],
    ]),
  },
  {
    voice: 'flute',
    notes: fromBars(4, 0.28, [
      [[0, 62, 1.6], [2.5, 69, 1.0]],
      [[0, 59, 1.6], [2.5, 66, 1.0]],
      [[0, 57, 1.6], [2.5, 64, 1.0]],
      [[0, 62, 1.8], [2.5, 69, 1.0]],
      [[0, 64, 1.6], [2.5, 71, 1.0]],
      [[0, 59, 1.6], [2.5, 66, 1.0]],
      [[0, 57, 1.6], [2.5, 64, 1.0]],
      [[0, 62, 2.2]],
      [[0, 66, 1.6], [2.5, 71, 1.0]],
      [[0, 69, 1.6], [2.5, 64, 1.0]],
      [[0, 64, 1.6], [2.5, 69, 1.0]],
      [[0, 69, 1.8], [2.5, 64, 1.0]],
      [[0, 66, 1.6], [2.5, 74, 1.0]],
      [[0, 59, 1.6], [2.5, 66, 1.0]],
      [[0, 57, 1.6], [2.5, 64, 1.0]],
      [[0, 62, 2.0], [2.5, 69, 1.0]],
    ]),
  },
  {
    voice: 'bass',
    notes: fromBars(4, 0.34, [
      [[0, 38, 1.6], [2, 45, 1.2]],
      [[0, 47, 1.6], [2, 42, 1.2]],
      [[0, 45, 1.6], [2, 40, 1.2]],
      [[0, 38, 1.6], [2, 45, 1.2]],
      [[0, 40, 1.6], [2, 47, 1.2]],
      [[0, 47, 1.6], [2, 42, 1.2]],
      [[0, 45, 1.6], [2, 52, 1.2]],
      [[0, 38, 2.2], [2.5, 45, 1.0]],
      [[0, 47, 1.6], [2, 42, 1.2]],
      [[0, 42, 1.6], [2, 45, 1.2]],
      [[0, 40, 1.6], [2, 47, 1.2]],
      [[0, 45, 1.6], [2, 40, 1.2]],
      [[0, 38, 1.6], [2, 45, 1.2]],
      [[0, 47, 1.6], [2, 42, 1.2]],
      [[0, 45, 1.6], [2, 40, 1.2]],
      [[0, 38, 2.0], [2.5, 45, 1.0]],
    ]),
  },
])

// 3. banjo：西部区（G 大调，8 小节 4/4，轻快带呼吸乡村拨弦 + 木琴弱拍轻点）
const BANJO_PATTERN = buildPattern('banjo', 8, 4, [
  {
    voice: 'banjo',
    notes: fromBars(4, 0.5, [
      [[0, 67, 0.45], [0.5, 71, 0.45], [1, 74, 0.7], [2, 71, 0.45], [2.5, 74, 0.65]],
      [[0, 76, 0.45], [0.5, 74, 0.45], [1, 69, 0.8], [2.5, 71, 0.65]],
      [[0, 72, 0.45], [0.5, 76, 0.45], [1, 79, 0.7], [2, 76, 0.45], [2.5, 72, 0.65]],
      [[0, 74, 0.8], [1, 71, 0.45], [1.5, 67, 1.2]],
      [[0, 71, 0.45], [0.5, 74, 0.45], [1, 76, 0.7], [2, 79, 0.45], [2.5, 76, 0.65]],
      [[0, 74, 0.45], [0.5, 72, 0.45], [1, 76, 0.75], [2, 72, 0.9]],
      [[0, 69, 0.45], [0.5, 72, 0.45], [1, 74, 0.7], [2, 78, 0.45], [2.5, 74, 0.65]],
      [[0, 71, 0.45], [0.5, 69, 0.45], [1, 67, 1.3], [3, 69, 0.45]],
    ]),
  },
  {
    voice: 'marimba',
    notes: fromBars(4, 0.3, [
      [[1, 59, 0.35], [3, 62, 0.35]],
      [[1, 57, 0.35], [3, 62, 0.35]],
      [[1, 60, 0.35], [3, 64, 0.35]],
      [[1, 59, 0.35], [3, 62, 0.35]],
      [[1, 59, 0.35], [3, 64, 0.35]],
      [[1, 60, 0.35], [3, 64, 0.35]],
      [[1, 60, 0.35], [3, 66, 0.35]],
      [[1, 59, 0.35], [3, 62, 0.35]],
    ]),
  },
  {
    voice: 'bass',
    notes: fromBars(4, 0.36, [
      [[0, 43, 0.7], [2, 50, 0.7]],
      [[0, 50, 0.7], [2, 45, 0.7]],
      [[0, 48, 0.7], [2, 43, 0.7]],
      [[0, 43, 0.7], [2, 50, 0.7]],
      [[0, 40, 0.7], [2, 47, 0.7]],
      [[0, 48, 0.7], [2, 43, 0.7]],
      [[0, 45, 0.7], [2, 50, 0.7]],
      [[0, 43, 1.1], [2, 50, 0.8]],
    ]),
  },
])

// 4. music-box：梦幻世界（C 大调，16 小节 3/4，童话星空八音盒 + 轻柔木琴伴奏）
const MUSIC_BOX_PATTERN = buildPattern('music-box', 16, 3, [
  {
    voice: 'musicbox',
    notes: fromBars(3, 0.56, [
      [[0, 76, 0.85], [1, 81, 0.85], [2, 79, 0.5]],
      [[0, 74, 1.1], [1.5, 79, 0.85]],
      [[0, 76, 0.85], [1, 84, 0.85], [2, 81, 0.5]],
      [[0, 79, 1.2], [1.5, 76, 0.8]],
      [[0, 77, 0.85], [1, 81, 0.85], [2, 79, 0.5]],
      [[0, 76, 1.1], [1.5, 72, 0.85]],
      [[0, 74, 0.85], [1, 77, 0.85], [2, 81, 0.5]],
      [[0, 79, 1.8]],
      [[0, 81, 0.85], [1, 84, 0.85], [2, 81, 0.5]],
      [[0, 79, 1.1], [1.5, 83, 0.8]],
      [[0, 84, 0.85], [1, 79, 0.85], [2, 76, 0.5]],
      [[0, 81, 1.2], [1.5, 76, 0.8]],
      [[0, 77, 0.85], [1, 81, 0.85], [2, 74, 0.5]],
      [[0, 79, 0.85], [1, 76, 0.85], [2, 74, 0.5]],
      [[0, 71, 0.85], [1, 74, 0.85], [2, 77, 0.5]],
      [[0, 72, 2.0]],
    ]),
  },
  {
    voice: 'marimba',
    notes: fromBars(3, 0.26, [
      [[1, 60, 0.5], [2, 64, 0.5]],
      [[1, 59, 0.5], [2, 62, 0.5]],
      [[1, 60, 0.5], [2, 64, 0.5]],
      [[1, 59, 0.5], [2, 64, 0.5]],
      [[1, 60, 0.5], [2, 65, 0.5]],
      [[1, 60, 0.5], [2, 64, 0.5]],
      [[1, 60, 0.5], [2, 62, 0.5]],
      [[1, 59, 0.5], [2, 62, 0.5]],
      [[1, 60, 0.5], [2, 65, 0.5]],
      [[1, 62, 0.5], [2, 67, 0.5]],
      [[1, 59, 0.5], [2, 64, 0.5]],
      [[1, 60, 0.5], [2, 64, 0.5]],
      [[1, 57, 0.5], [2, 62, 0.5]],
      [[1, 59, 0.5], [2, 62, 0.5]],
      [[1, 59, 0.5], [2, 65, 0.5]],
      [[1, 60, 0.5], [2, 64, 0.5]],
    ]),
  },
  {
    voice: 'bass',
    notes: fromBars(3, 0.3, [
      [[0, 48, 2.0]],
      [[0, 47, 2.0]],
      [[0, 45, 2.0]],
      [[0, 40, 2.0]],
      [[0, 41, 2.0]],
      [[0, 40, 2.0]],
      [[0, 50, 2.0]],
      [[0, 43, 2.0]],
      [[0, 41, 2.0]],
      [[0, 43, 2.0]],
      [[0, 40, 2.0]],
      [[0, 45, 2.0]],
      [[0, 50, 2.0]],
      [[0, 43, 2.0]],
      [[0, 43, 2.0]],
      [[0, 48, 2.2]],
    ]),
  },
])

// 5. shanty：海盗区（E Dorian，16 小节 6/8 船歌摇摆〔每小节 3 四分拍 = 2 组 3×0.5〕，诙谐轻巧）
const SHANTY_PATTERN = buildPattern('shanty', 16, 3, [
  {
    voice: 'accordion',
    notes: fromBars(3, 0.52, [
      [[0, 64, 0.45], [0.5, 67, 0.45], [1, 71, 0.45], [1.5, 76, 0.9]],
      [[0, 74, 0.85], [1, 71, 0.45], [1.5, 69, 0.9]],
      [[0, 67, 0.45], [0.5, 71, 0.45], [1, 74, 0.45], [1.5, 71, 0.9]],
      [[0, 69, 0.85], [1, 66, 0.45], [1.5, 69, 0.85]],
      [[0, 71, 0.45], [0.5, 76, 0.45], [1, 74, 0.45], [1.5, 71, 0.9]],
      [[0, 74, 0.45], [0.5, 79, 0.45], [1, 78, 0.45], [1.5, 74, 0.9]],
      [[0, 73, 0.85], [1, 76, 0.45], [1.5, 73, 0.45], [2, 69, 0.5]],
      [[0, 71, 0.85], [1, 67, 0.45], [1.5, 64, 1.0]],
      [[0, 79, 0.85], [1, 74, 0.45], [1.5, 71, 0.9]],
      [[0, 78, 0.85], [1, 74, 0.45], [1.5, 69, 0.9]],
      [[0, 76, 0.45], [0.5, 73, 0.45], [1, 69, 0.45], [1.5, 73, 0.9]],
      [[0, 76, 0.85], [1, 71, 0.45], [1.5, 67, 0.9]],
      [[0, 71, 0.45], [0.5, 74, 0.45], [1, 79, 0.45], [1.5, 76, 0.9]],
      [[0, 73, 0.45], [0.5, 76, 0.45], [1, 78, 0.45], [1.5, 73, 0.9]],
      [[0, 74, 0.85], [1, 71, 0.45], [1.5, 69, 0.45], [2, 66, 0.5]],
      [[0, 67, 0.45], [0.5, 66, 0.45], [1, 64, 1.3]],
    ]),
  },
  {
    voice: 'pluck',
    notes: fromBars(3, 0.3, [
      [[1, 59, 0.35], [2.5, 64, 0.35]],
      [[1, 57, 0.35], [2.5, 62, 0.35]],
      [[1, 59, 0.35], [2.5, 64, 0.35]],
      [[1, 57, 0.35], [2.5, 66, 0.35]],
      [[1, 59, 0.35], [2.5, 67, 0.35]],
      [[1, 59, 0.35], [2.5, 62, 0.35]],
      [[1, 57, 0.35], [2.5, 61, 0.35]],
      [[1, 59, 0.35], [2.5, 64, 0.35]],
      [[1, 59, 0.35], [2.5, 62, 0.35]],
      [[1, 57, 0.35], [2.5, 62, 0.35]],
      [[1, 57, 0.35], [2.5, 61, 0.35]],
      [[1, 59, 0.35], [2.5, 64, 0.35]],
      [[1, 59, 0.35], [2.5, 67, 0.35]],
      [[1, 61, 0.35], [2.5, 64, 0.35]],
      [[1, 57, 0.35], [2.5, 62, 0.35]],
      [[1, 59, 0.35], [2.5, 62, 0.35]],
    ]),
  },
  {
    voice: 'bass',
    notes: fromBars(3, 0.36, [
      [[0, 40, 0.9], [1.5, 47, 0.8]],
      [[0, 50, 0.9], [1.5, 45, 0.8]],
      [[0, 40, 0.9], [1.5, 47, 0.8]],
      [[0, 50, 0.9], [1.5, 45, 0.8]],
      [[0, 40, 0.9], [1.5, 47, 0.8]],
      [[0, 43, 0.9], [1.5, 50, 0.8]],
      [[0, 45, 0.9], [1.5, 52, 0.8]],
      [[0, 40, 1.1], [1.5, 47, 0.8]],
      [[0, 43, 0.9], [1.5, 50, 0.8]],
      [[0, 50, 0.9], [1.5, 45, 0.8]],
      [[0, 45, 0.9], [1.5, 52, 0.8]],
      [[0, 40, 0.9], [1.5, 47, 0.8]],
      [[0, 43, 0.9], [1.5, 50, 0.8]],
      [[0, 45, 0.9], [1.5, 52, 0.8]],
      [[0, 50, 0.9], [1.5, 45, 0.8]],
      [[0, 40, 1.1], [1.5, 50, 0.8]],
    ]),
  },
])

// 6. island：南太平洋区（C 大调，8 小节 4/4，悠闲海风钢鼓 + 轻切分拨弦）
const ISLAND_PATTERN = buildPattern('island', 8, 4, [
  {
    voice: 'steeldrum',
    notes: fromBars(4, 0.54, [
      [[0, 76, 0.85], [1, 79, 0.45], [1.5, 84, 0.85], [2.5, 79, 0.7]],
      [[0, 74, 0.85], [1, 79, 0.45], [1.5, 83, 0.85], [2.5, 79, 0.7]],
      [[0, 81, 0.85], [1, 76, 0.45], [1.5, 79, 0.85], [2.5, 76, 0.7]],
      [[0, 77, 0.85], [1, 74, 0.45], [1.5, 72, 1.4]],
      [[0, 77, 0.85], [1, 81, 0.45], [1.5, 84, 0.85], [2.5, 81, 0.7]],
      [[0, 79, 0.85], [1, 76, 0.45], [1.5, 72, 0.85], [2.5, 76, 0.7]],
      [[0, 74, 0.85], [1, 77, 0.45], [1.5, 79, 0.85], [2.5, 74, 0.7]],
      [[0, 76, 0.85], [1, 74, 0.45], [1.5, 72, 1.6]],
    ]),
  },
  {
    voice: 'pluck',
    notes: fromBars(4, 0.3, [
      [[0.5, 64, 0.35], [2, 67, 0.35], [3.5, 64, 0.35]],
      [[0.5, 62, 0.35], [2, 67, 0.35], [3.5, 62, 0.35]],
      [[0.5, 60, 0.35], [2, 64, 0.35], [3.5, 60, 0.35]],
      [[0.5, 60, 0.35], [2, 65, 0.35], [3.5, 60, 0.35]],
      [[0.5, 65, 0.35], [2, 69, 0.35], [3.5, 65, 0.35]],
      [[0.5, 64, 0.35], [2, 67, 0.35], [3.5, 64, 0.35]],
      [[0.5, 62, 0.35], [2, 67, 0.35], [3.5, 62, 0.35]],
      [[0.5, 64, 0.35], [2, 67, 0.35], [3.5, 67, 0.35]],
    ]),
  },
  {
    voice: 'bass',
    notes: fromBars(4, 0.35, [
      [[0, 48, 1.4], [2.5, 43, 0.9]],
      [[0, 43, 1.4], [2.5, 50, 0.9]],
      [[0, 45, 1.4], [2.5, 40, 0.9]],
      [[0, 41, 1.4], [2.5, 48, 0.9]],
      [[0, 41, 1.4], [2.5, 45, 0.9]],
      [[0, 48, 1.4], [2.5, 40, 0.9]],
      [[0, 50, 1.4], [2.5, 43, 0.9]],
      [[0, 48, 1.6], [2.5, 43, 0.9]],
    ]),
  },
])

// 7. waltz：欧洲区（G 大调，16 小节 3/4，可爱木管圆舞曲 + 轻柔手风琴弱拍垫音）
const WALTZ_PATTERN = buildPattern('waltz', 16, 3, [
  {
    voice: 'flute',
    notes: fromBars(3, 0.56, [
      [[0, 74, 0.85], [1, 79, 0.85], [2, 76, 0.5]],
      [[0, 78, 1.1], [1.5, 74, 0.85]],
      [[0, 76, 0.85], [1, 79, 0.85], [2, 74, 0.5]],
      [[0, 71, 1.2], [1.5, 74, 0.8]],
      [[0, 72, 0.85], [1, 76, 0.85], [2, 79, 0.5]],
      [[0, 74, 1.1], [1.5, 71, 0.85]],
      [[0, 72, 0.85], [1, 69, 0.85], [2, 72, 0.5]],
      [[0, 74, 1.8]],
      [[0, 76, 0.85], [1, 79, 0.85], [2, 81, 0.5]],
      [[0, 78, 1.1], [1.5, 81, 0.85]],
      [[0, 83, 0.85], [1, 79, 0.85], [2, 74, 0.5]],
      [[0, 76, 1.2], [1.5, 71, 0.8]],
      [[0, 72, 0.85], [1, 76, 0.85], [2, 72, 0.5]],
      [[0, 74, 0.85], [1, 78, 0.85], [2, 74, 0.5]],
      [[0, 72, 0.85], [1, 71, 0.85], [2, 69, 0.5]],
      [[0, 67, 1.9]],
    ]),
  },
  {
    voice: 'accordion',
    notes: fromBars(3, 0.26, [
      [[1, 59, 0.45], [2, 62, 0.45]],
      [[1, 57, 0.45], [2, 62, 0.45]],
      [[1, 59, 0.45], [2, 64, 0.45]],
      [[1, 59, 0.45], [2, 66, 0.45]],
      [[1, 60, 0.45], [2, 64, 0.45]],
      [[1, 59, 0.45], [2, 62, 0.45]],
      [[1, 60, 0.45], [2, 64, 0.45]],
      [[1, 57, 0.45], [2, 66, 0.45]],
      [[1, 60, 0.45], [2, 64, 0.45]],
      [[1, 62, 0.45], [2, 66, 0.45]],
      [[1, 59, 0.45], [2, 62, 0.45]],
      [[1, 59, 0.45], [2, 64, 0.45]],
      [[1, 60, 0.45], [2, 64, 0.45]],
      [[1, 57, 0.45], [2, 62, 0.45]],
      [[1, 60, 0.45], [2, 66, 0.45]],
      [[1, 59, 0.45], [2, 62, 0.45]],
    ]),
  },
  {
    voice: 'bass',
    notes: fromBars(3, 0.34, [
      [[0, 43, 1.1]],
      [[0, 42, 1.1]],
      [[0, 40, 1.1]],
      [[0, 47, 1.1]],
      [[0, 48, 1.1]],
      [[0, 47, 1.1]],
      [[0, 45, 1.1]],
      [[0, 50, 1.1]],
      [[0, 48, 1.1]],
      [[0, 50, 1.1]],
      [[0, 47, 1.1]],
      [[0, 40, 1.1]],
      [[0, 45, 1.1]],
      [[0, 50, 1.1]],
      [[0, 50, 1.1]],
      [[0, 43, 1.5]],
    ]),
  },
])

// 8. guqin：中华区夜 / 曼陀罗湖心（E 羽五声 E-G-A-B-D，8 小节 4/4，空灵琴箫合鸣）
const GUQIN_PATTERN = buildPattern('guqin', 8, 4, [
  {
    voice: 'guqin',
    notes: fromBars(4, 0.54, [
      [[0, 64, 1.6], [2, 67, 1.1]],
      [[0, 71, 1.8], [2.5, 69, 0.9]],
      [[0, 67, 1.3], [1.5, 69, 1.4]],
      [[0, 71, 2.2]],
      [[0, 74, 1.5], [2, 76, 1.1]],
      [[0, 79, 1.6], [2, 74, 1.2]],
      [[0, 71, 1.1], [1.5, 69, 0.9], [2.5, 67, 0.9]],
      [[0, 64, 2.6]],
    ]),
  },
  {
    voice: 'flute',
    notes: fromBars(4, 0.24, [
      [[1, 59, 2.2]],
      [[1, 62, 2.2]],
      [[1, 64, 2.2]],
      [[1.5, 62, 1.8]],
      [[1, 67, 2.2]],
      [[1, 69, 2.2]],
      [[1, 64, 1.5], [2.5, 59, 1.1]],
      [[1.5, 59, 1.8]],
    ]),
  },
  {
    voice: 'bass',
    notes: fromBars(4, 0.28, [
      [[0, 40, 2.8]],
      [[0, 43, 2.8]],
      [[0, 45, 2.8]],
      [[0, 47, 2.8]],
      [[0, 43, 2.8]],
      [[0, 50, 2.8]],
      [[0, 45, 1.6], [2, 47, 1.4]],
      [[0, 40, 3.0]],
    ]),
  },
])

export const BGM_PATTERNS: Readonly<Record<BgmMood, Pattern>> = {
  march: MARCH_PATTERN,
  pentatonic: PENTATONIC_PATTERN,
  banjo: BANJO_PATTERN,
  'music-box': MUSIC_BOX_PATTERN,
  shanty: SHANTY_PATTERN,
  island: ISLAND_PATTERN,
  waltz: WALTZ_PATTERN,
  guqin: GUQIN_PATTERN,
}
