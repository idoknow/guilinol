/**
 * 生成式配乐，全用五声音阶，不用任何现成曲子：
 * 晨·竹笛清亮，午·琵琶古筝带鼓点，暮·竹笛放慢，夜·羽调古筝衬笙；雨天放慢、收鼓、闷一点，雾天混响多一点。
 * 8 小节一句，每句现编：动机 → 顺着和弦变奏 → 对句 → 落回主音。换风格只在句头换，不会半句断掉。
 * 模块每帧调一次 update()，往前排 0.35 秒的音；切后台时上下文挂起，回来从当下接着排，不补旧音。
 */
import type {Weather} from '../contract'
import type {Out} from './out'
import {bass, bell, block, drum, flute, midi, pad, pluck, tick} from './voices'

type Slot = 'dawn' | 'day' | 'dusk' | 'night'
type Section = 'intro' | 'light' | 'full' | 'break'
type Lead = 'flute' | 'pluck'

interface Style {
  bpm: number
  /** 宫音（MIDI），旋律从这里往上两个八度内走 */
  root: number
  mode: readonly number[]
  /** 鼓点多少 0–1 */
  drums: number
  /** 旋律密度 0–1 */
  busy: number
  lead: Lead | 'both'
  pad: boolean
  /** 4 个和弦一组，按音阶级数（0 宫 1 商 2 角 3 徵 4 羽） */
  progs: readonly (readonly number[])[]
}

const GONG = [0, 2, 4, 7, 9]
const YU = [0, 3, 5, 7, 10]

const STYLES: Record<Slot, Style> = {
  dawn: {
    bpm: 92,
    root: 62,
    mode: GONG,
    drums: 0.35,
    busy: 0.5,
    lead: 'flute',
    pad: false,
    progs: [
      [0, 4, 1, 3],
      [0, 3, 4, 0],
      [0, 2, 4, 3],
    ],
  },
  day: {
    bpm: 112,
    root: 67,
    mode: GONG,
    drums: 1,
    busy: 0.72,
    lead: 'both',
    pad: false,
    progs: [
      [0, 3, 4, 3],
      [0, 4, 3, 0],
      [0, 1, 3, 0],
      [4, 3, 1, 3],
    ],
  },
  dusk: {
    bpm: 96,
    root: 65,
    mode: GONG,
    drums: 0.55,
    busy: 0.55,
    lead: 'flute',
    pad: false,
    progs: [
      [0, 4, 2, 3],
      [4, 3, 0, 0],
      [0, 2, 3, 4],
    ],
  },
  night: {
    bpm: 76,
    root: 64,
    mode: YU,
    drums: 0.12,
    busy: 0.38,
    lead: 'pluck',
    pad: true,
    progs: [
      [0, 2, 3, 0],
      [0, 4, 3, 2],
      [0, 3, 2, 0],
    ],
  },
}

export function slotOf(hour: number): Slot {
  const h = ((hour % 24) + 24) % 24
  return h >= 5 && h < 9.5 ? 'dawn' : h < 16.5 && h >= 9.5 ? 'day' : h >= 16.5 && h < 19.5 ? 'dusk' : 'night'
}

/** 配乐自己的小随机数：只管编旋律，跟模拟无关 */
function seeded(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = s
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

interface Note {
  step: number
  len: number
  idx: number
  v: number
}

const BAR = 16
const PHRASE = BAR * 8
const LEVEL = 0.34

/** 一拍里落音的位置（16 分音符 0–3）和要多“忙”才会选到 */
const CELLS: readonly [readonly number[], number, number][] = [
  [[0], 0, 3],
  [[0, 2], 0.25, 3],
  [[0, 3], 0.45, 1.4],
  [[2], 0.35, 0.8],
  [[0, 2, 3], 0.55, 1.6],
  [[0, 1, 2], 0.68, 1],
  [[0, 1, 2, 3], 0.85, 0.8],
]

export interface Music {
  start(): void
  stop(): void
  mood(hour?: number, weather?: Weather): void
  /** 隔着门听（闷、远）；门推开时放开 */
  muffle(on: boolean): void
  /** 让开几秒（胜利、破产那一段），然后慢慢回来 */
  hush(secs: number): void
  /** 当前调的音阶第 i 级（MIDI，可为负或超过一个八度），音效跟着配乐的调走 */
  note(i: number): number
  update(): void
}

export function createMusic(o: Out): Music {
  const rand = seeded((Math.random() * 2 ** 32) >>> 0) // rng:audio
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)]
  let slot: Slot = 'day'
  let weather: Weather = 'clear'
  let style = STYLES[slot]
  let on = false
  let next = 0
  let step = 0
  let count = 0
  let section: Section = 'intro'
  let chords: number[] = []
  let leadAt: (Note | undefined)[] = []
  let leadVoice: Lead = 'flute'
  let gliss = false
  let rain = false
  let stepDur = 60 / style.bpm / 4
  let lastF = 0
  let lastEnd = 0
  let muffled = false
  /** 配乐音色：隔门最闷，雨天次之，雾天微闷 */
  const tone = (tc: number) => {
    const now = o.ctx.currentTime
    const f = muffled ? 520 : weather === 'rain' ? 2600 : weather === 'mist' ? 6500 : 14000
    o.tone.frequency.setTargetAtTime(f, now, tc)
    o.musicWet.gain.setTargetAtTime(
      muffled ? 0.12 : weather === 'rain' ? 0.42 : weather === 'mist' ? 0.52 : 0.32,
      now,
      tc,
    )
  }

  const noteOf = (st: Style, i: number) => st.root + st.mode[((i % 5) + 5) % 5] + 12 * Math.floor(i / 5)
  const tonesOf = (r: number) => [r % 5, (r + 2) % 5, (r + 3) % 5]
  const nearTone = (idx: number, r: number) => {
    const set = tonesOf(r)
    for (const d of [0, -1, 1, -2, 2]) if (set.includes((((idx + d) % 5) + 5) % 5)) return idx + d
    return idx
  }

  /** 两小节的动机：一拍一拍挑节奏型，音高小步走，强拍落和弦音 */
  function motif(bars: readonly number[], busy: number, from: number, at: number): Note[] {
    const out: Note[] = []
    let idx = from
    bars.forEach((r, b) => {
      for (let beat = 0; beat < 4; beat++) {
        // 每两小节最后一拍多半空着换气
        if (b === bars.length - 1 && beat === 3 && rand() < 0.7) continue
        const ok = CELLS.filter(c => c[1] <= busy)
        let w = rand() * (ok.reduce((n, c) => n + c[2], 0) + (b + beat ? 0.5 : 0))
        let cell: readonly number[] = []
        for (const c of ok) {
          w -= c[2]
          if (w <= 0) {
            cell = c[0]
            break
          }
        }
        for (const off of cell) {
          const x = rand()
          const size = x < 0.12 ? 0 : x < 0.58 ? 1 : x < 0.88 ? 2 : 3
          const up = idx < 3 ? 0.75 : idx > 8 ? 0.25 : 0.5
          idx = Math.max(0, Math.min(10, idx + (rand() < up ? size : -size)))
          if (off === 0 && (beat === 0 || beat === 2)) idx = nearTone(idx, r)
          out.push({step: at + b * BAR + beat * 4 + off, len: 2, idx, v: off === 0 ? 1 : 0.78})
        }
      }
    })
    return out
  }

  function compose(): void {
    // 句头：该换风格就换
    style = STYLES[slot]
    rain = weather === 'rain'
    stepDur = 60 / (style.bpm * (rain ? 0.92 : 1)) / 4
    const night = style.drums < 0.2
    section =
      count === 0
        ? 'intro'
        : section === 'break'
          ? night
            ? 'light'
            : 'full'
          : (() => {
              const x = rand()
              if (night || rain) return x < 0.62 ? 'light' : x < 0.85 ? 'break' : 'full'
              return x < 0.55 ? 'full' : x < 0.84 ? 'light' : 'break'
            })()
    count++
    leadVoice =
      style.lead === 'both'
        ? count % 2
          ? 'pluck'
          : 'flute'
        : style.lead === 'flute' && rand() < 0.2
          ? 'pluck'
          : style.lead === 'flute'
            ? 'flute'
            : 'pluck'
    const p = pick(style.progs)
    // 后四小节收到徵 → 宫，句子有个落脚
    chords = [p[0], p[1], p[2], p[3], p[0], p[1], 3, 0]
    const busy = style.busy * (section === 'full' ? 1.1 : section === 'light' ? 0.85 : 0.7)
    const a = motif([chords[0], chords[1]], busy, nearTone(5, chords[0]), 0)
    // 变奏：照搬动机，跟着和弦挪，强拍再落一次和弦音，末一个音换个方向
    const shift = chords[2] - chords[0]
    const a2 = a.map(n => {
      const bar = Math.floor(n.step / BAR) + 2
      let idx = n.idx + shift
      if (n.step % 8 === 0) idx = nearTone(idx, chords[bar])
      return {...n, step: n.step + BAR * 2, idx: Math.max(0, Math.min(10, idx))}
    })
    if (a2.length) a2[a2.length - 1].idx = nearTone(a2[a2.length - 1].idx + (rand() < 0.5 ? 1 : -1), chords[3])
    const b = motif([chords[4], chords[5]], busy, a2.length ? a2[a2.length - 1].idx : 5, BAR * 4)
    // 收句：第 7 小节往主音走三四步，第 8 小节一个长音
    const last = b.length ? b[b.length - 1].idx : 6
    const home = last > 7 ? 10 : 5
    const run: Note[] = []
    let idx = last
    for (let s = 0; s < 16; s += pick([4, 4, 2, 6])) {
      idx += idx > home ? -1 : idx < home ? 1 : 0
      run.push({step: BAR * 6 + s, len: 2, idx: s >= 12 ? nearTone(idx, 3) : idx, v: s ? 0.8 : 1})
    }
    run.push({step: BAR * 7, len: 12, idx: home, v: 1})
    let lead = [...a, ...a2, ...b, ...run]
    if (section === 'intro') lead = lead.filter(n => n.step >= BAR * 4)
    lead.sort((x, y) => x.step - y.step)
    leadAt = new Array(PHRASE)
    lead.forEach((n, i) => {
      const nx = lead[i + 1]
      n.len = Math.max(1, Math.min(nx ? nx.step - n.step : PHRASE - n.step, n.len > 2 ? n.len : 8))
      leadAt[n.step] = n
    })
    gliss = section === 'intro' || section === 'break' || rand() < 0.3
  }

  function play(s: number, t: number): void {
    if (s === 0) compose()
    const st = style
    const bar = s >> 4
    const i = s & 15
    const r = chords[bar]
    const hum = () => (rand() - 0.5) * 0.01
    const bus = o.music
    const full = section === 'full'
    const d = st.drums * (rain ? 0.5 : 1) * (weather === 'mist' ? 0.75 : 1)

    // 句头一声碰铃；古筝刮奏
    if (s === 0 || (section === 'break' && s === BAR * 4))
      bell(o, bus, t, midi(noteOf(st, 10 + (count % 2 ? 0 : 2))), 0.045, 2.4)
    if (s === 0 && gliss)
      for (let k = 0; k < 9; k++) pluck(o, bus, t + k * 0.042, midi(noteOf(st, k - 4 + r)), 0.05 + k * 0.012, 1.1)

    // 古筝伴奏：低一个八度，节奏随段落
    const tones = [r - 5, r - 3, r - 2, r, r + 2]
    const pat16 = [0, 1, 2, 3, 2, 1, 2, 1, 0, 1, 2, 3, 4, 3, 2, 1]
    const pat8 = [0, 2, 1, 2, 3, 2, 1, 2]
    {
      let ti = -1
      let v = 0.13
      if (full && st.busy > 0.6 && !o.lite) ti = pat16[i]
      else if (full || (section === 'light' && st.busy >= 0.45)) ti = i % 2 ? -1 : pat8[i >> 1]
      else if (i % 4 === 0) ti = [0, 2, 1, 3][i >> 2]
      if (ti >= 0) {
        if (i === 0) v = 0.18
        else if (i % 4) v = 0.1
        if (section === 'break') v *= 0.8
        pluck(o, bus, t + hum(), midi(noteOf(st, tones[ti])), v, st.drums < 0.2 ? 2.2 : 1.4, 0.8)
      }
    }

    // 低音
    if (section !== 'intro' && section !== 'break') {
      if (i === 0) bass(o, bus, t, midi(noteOf(st, r - 10)), 0.24, 0.9)
      if (full && i === 8) bass(o, bus, t, midi(noteOf(st, r - 10)), 0.16, 0.5)
      if (full && i === 14 && bar % 2) bass(o, bus, t, midi(noteOf(st, r - 7)), 0.13, 0.3)
    }

    // 鼓：堂鼓、木鱼、板
    if (full && d > 0.05) {
      if (i === 0) drum(o, bus, t, 0.3 * d)
      if (i === 10) drum(o, bus, t + hum(), 0.18 * d, 150)
      if (i % 4 === 2) block(o, bus, t + hum(), i % 8 === 2 ? 1060 : 1320, 0.085 * d)
      if (i === 4 || i === 12) tick(o, bus, t + hum(), 0.07 * d)
      // 句尾加花
      if (bar === 7 && i >= 12) block(o, bus, t, 1180 + (i - 12) * 90, (0.05 + (i - 12) * 0.02) * d)
    } else if (section === 'light' && d > 0.25) {
      if (i === 4 || i === 12) block(o, bus, t + hum(), 1180, 0.06 * d)
    }

    // 笙：夜里、雨里垫一层
    if ((st.pad || rain) && i === 0 && bar % 2 === 0) {
      const fs = tonesOf(r).map(x => midi(noteOf(st, x - 5)))
      pad(o, bus, t, fs, stepDur * BAR * 2, 0.028 + (rain ? 0.012 : 0))
    }

    // 旋律
    const n = leadAt[s]
    if (n) {
      const f = midi(noteOf(st, n.idx))
      const dur = n.len * stepDur
      const breakLead = section === 'break'
      if (leadVoice === 'flute' && !breakLead) {
        // 紧挨着上一个音时偶尔滑上去（笛子的“打音”），不是每个都滑
        const legato = Math.abs(lastEnd - t) < 0.02 && lastF > 0 && rand() < 0.35
        flute(o, bus, t, f, dur * 0.94, 0.19 * n.v, legato ? lastF : undefined)
      } else if (dur > stepDur * 5 && !breakLead) {
        // 琵琶长音用轮指：一串快速的轻弹
        const k = Math.max(3, Math.floor(dur / 0.07))
        for (let j = 0; j < k; j++) pluck(o, bus, t + j * 0.07, f, (j ? 0.1 : 0.22) * n.v, 0.3, 1.3)
      } else pluck(o, bus, t + hum(), f, (breakLead ? 0.17 : 0.24) * n.v, breakLead ? 1.8 : 0.7, breakLead ? 0.9 : 1.3)
      lastF = f
      lastEnd = t + dur
    }
  }

  return {
    start() {
      if (on) return
      on = true
      count = 0
      step = 0
      next = 0
      const now = o.ctx.currentTime
      o.music.gain.cancelScheduledValues(now)
      o.music.gain.setTargetAtTime(LEVEL, now, 0.9)
    },
    stop() {
      on = false
      const now = o.ctx.currentTime
      o.music.gain.cancelScheduledValues(now)
      o.music.gain.setTargetAtTime(0, now, 0.25)
    },
    mood(hour, w) {
      if (hour !== undefined) slot = slotOf(hour)
      if (w !== undefined) weather = w
      tone(1.2)
      // 还没开始放：直接用新的风格
      if (!on) style = STYLES[slot]
    },
    muffle(on) {
      if (muffled === on) return
      muffled = on
      tone(on ? 0.02 : 0.45)
    },
    hush(secs) {
      if (!on) return
      const now = o.ctx.currentTime
      o.music.gain.cancelScheduledValues(now)
      o.music.gain.setTargetAtTime(0, now, 0.12)
      o.music.gain.setTargetAtTime(LEVEL, now + secs, 1)
    },
    note: i => noteOf(style, i),
    update() {
      if (!on || o.ctx.state !== 'running') return
      const now = o.ctx.currentTime
      if (next < now) next = now + 0.05
      while (next < now + 0.35) {
        play(step, next)
        next += stepDur
        step = (step + 1) % PHRASE
      }
    },
  }
}
