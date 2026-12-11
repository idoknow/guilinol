/**
 * 尖叫塔（dream.scream）专属程序化音景：零外部音频文件，全部 Web Audio 合成。
 * 借主城共享 AudioContext（city-audio.ts）：不新建、不关闭；静音跟 rideSoundMuted 同一个开关。
 * 连续层 = 布朗噪声风啸（随速度扫频、失重瞬间屏息压低）+ 暖调三角波和弦底噪；
 * 其余为一次性事件音（液压 / 摘星 / 破空 / 快门 / 入账 / 地面助威）。Node / 无头环境下全部安全空转。
 */
import { existingCityAudio, resumeCityAudio } from '../../../../city-audio.ts'
import { ONE_SHOT_MASTER, pageHidden, rideSoundMuted, userActivated } from '../../audio/oneshot.ts'
import { PARK_SYNTH_NOISE, parkSfxOut } from '../../audio/park-out.ts'

export interface ScreamRideState {
  active: boolean
  speed01: number
  weightless01: number
  resonance: number
  fever: boolean
  distM: number
}

export interface ScreamAudio {
  wake(): void
  updateRide(s: ScreamRideState): void
  playHydraulic(down: boolean): void
  playStar(combo: number): void
  playApex(grade: 'perfect' | 'great', fever: boolean): void
  playShutter(): void
  playCoin(big?: boolean): void
  playGroundShout(top: boolean): void
  stopAll(): void
  dispose(): void
}

/** 起声提前量，避免首采样被截。 */
const LEAD_S = 0.005
/** 桂花金星五声音阶：C5 D5 E5 G5 A5 C6 D6 E6（MIDI）。 */
const STAR_SCALE = [72, 74, 76, 79, 81, 84, 86, 88] as const
const midiHz = (m: number): number => 440 * Math.pow(2, (m - 69) / 12)

const num = (v: number | undefined, fallback = 0): number => (typeof v === 'number' && Number.isFinite(v) ? v : fallback)
const clamp01 = (v: number): number => Math.min(1, Math.max(0, num(v)))

function pSet(p: AudioParam, v: number, t: number): void {
  try {
    if (Number.isFinite(v) && Number.isFinite(t)) p.setValueAtTime(v, Math.max(0, t))
  } catch {
    /* 参数越界 / 上下文已失效 */
  }
}
function pLin(p: AudioParam, v: number, t: number): void {
  try {
    if (Number.isFinite(v) && Number.isFinite(t)) p.linearRampToValueAtTime(v, Math.max(0, t))
  } catch {
    /* 同上 */
  }
}
function pExp(p: AudioParam, v: number, t: number): void {
  try {
    if (Number.isFinite(v) && Number.isFinite(t)) p.exponentialRampToValueAtTime(Math.max(1e-4, v), Math.max(0, t))
  } catch {
    /* 同上 */
  }
}
function pTarget(p: AudioParam, v: number, t: number, tc: number): void {
  try {
    if (Number.isFinite(v) && Number.isFinite(t) && Number.isFinite(tc) && tc > 0) {
      p.setTargetAtTime(Math.max(0, v), Math.max(0, t), tc)
    }
  } catch {
    /* 同上 */
  }
}

interface Rig {
  ac: AudioContext
  master: GainNode
  windSrc: AudioBufferSourceNode
  windFilter: BiquadFilterNode
  windGain: GainNode
  padOscs: OscillatorNode[]
  padFilter: BiquadFilterNode
  padGain: GainNode
  brownBuf: AudioBuffer
  whiteBuf: AudioBuffer
}

interface LiveShot {
  src: AudioScheduledSourceNode
  gain: GainNode
  nodes: AudioNode[]
}

function makeNoiseBuffer(ac: AudioContext, seconds: number, brown: boolean): AudioBuffer {
  const len = Math.max(1, Math.floor(ac.sampleRate * seconds))
  const buf = ac.createBuffer(1, len, ac.sampleRate)
  const d = buf.getChannelData(0)
  let last = 0
  for (let i = 0; i < len; i++) {
    const w = (Math.random() * 2 - 1) * PARK_SYNTH_NOISE // rng:audio
    if (brown) {
      last = (last + 0.02 * w) / 1.02
      d[i] = last * 3.5
    } else {
      d[i] = w
    }
  }
  return buf
}

function buildRig(ac: AudioContext): Rig {
  const master = ac.createGain()
  master.gain.value = ONE_SHOT_MASTER
  master.connect(parkSfxOut(ac))

  const brownBuf = makeNoiseBuffer(ac, 2.5, true)
  const whiteBuf = makeNoiseBuffer(ac, 1, false)

  const windSrc = ac.createBufferSource()
  windSrc.buffer = brownBuf
  windSrc.loop = true
  const windFilter = ac.createBiquadFilter()
  windFilter.type = 'bandpass'
  windFilter.frequency.value = 180
  windFilter.Q.value = 0.9
  const windGain = ac.createGain()
  windGain.gain.value = 0
  windSrc.connect(windFilter)
  windFilter.connect(windGain)
  windGain.connect(master)
  windSrc.start()

  // 暖调和弦：C3 G3 E4 三角波 → 低通
  const padFilter = ac.createBiquadFilter()
  padFilter.type = 'lowpass'
  padFilter.frequency.value = 420
  padFilter.Q.value = 0.5
  const padGain = ac.createGain()
  padGain.gain.value = 0
  padFilter.connect(padGain)
  padGain.connect(master)
  const padOscs = [130.81, 196.0, 329.63].map((f, i) => {
    const o = ac.createOscillator()
    o.type = 'triangle'
    o.frequency.value = f
    o.detune.value = i === 1 ? 3 : i === 2 ? -3 : 0
    const g = ac.createGain()
    g.gain.value = i === 2 ? 0.4 : 0.7
    o.connect(g)
    g.connect(padFilter)
    o.start()
    return o
  })

  return { ac, master, windSrc, windFilter, windGain, padOscs, padFilter, padGain, brownBuf, whiteBuf }
}

function teardownRig(rig: Rig): void {
  const stop = (s: AudioScheduledSourceNode): void => {
    try {
      s.stop()
    } catch {
      /* 已停 */
    }
  }
  stop(rig.windSrc)
  for (const o of rig.padOscs) stop(o)
  for (const n of [rig.windSrc, rig.windFilter, rig.windGain, ...rig.padOscs, rig.padFilter, rig.padGain, rig.master]) {
    try {
      n.disconnect()
    } catch {
      /* 已断 */
    }
  }
}

/** 距离衰减：6 m 内满响，48 m 外静，平方曲线。 */
function distGain(distM: number): number {
  const d = num(distM, 0)
  if (d <= 6) return 1
  if (d >= 48) return 0
  const k = (48 - d) / 42
  return k * k
}

export function createScreamAudio(): ScreamAudio {
  let rig: Rig | null = null
  const live = new Set<LiveShot>()

  const audible = (): boolean => !rideSoundMuted() && !pageHidden() && userActivated()

  const ensureRig = (needRunning: boolean): Rig | null => {
    const ac = existingCityAudio()
    if (!ac) return null
    if (needRunning && ac.state !== 'running') return null
    if (rig && rig.ac !== ac) {
      teardownRig(rig)
      rig = null
    }
    if (!rig) {
      try {
        rig = buildRig(ac)
      } catch {
        rig = null
      }
    }
    return rig
  }

  const silenceLoop = (r: Rig): void => {
    const t = r.ac.currentTime
    pTarget(r.windGain.gain, 0, t, 0.05)
    pTarget(r.padGain.gain, 0, t, 0.05)
  }

  const track = (r: Rig, src: AudioScheduledSourceNode, gain: GainNode, nodes: AudioNode[]): void => {
    const shot: LiveShot = { src, gain, nodes }
    live.add(shot)
    src.addEventListener(
      'ended',
      () => {
        live.delete(shot)
        for (const n of nodes) {
          try {
            n.disconnect()
          } catch {
            /* 已断 */
          }
        }
      },
      { once: true },
    )
  }

  /** 单音：振荡器 + 包络，播完自断。 */
  const tone = (
    r: Rig,
    t: number,
    freq: number,
    peak: number,
    attack: number,
    decay: number,
    type: OscillatorType = 'sine',
    glideTo?: number,
  ): void => {
    const ac = r.ac
    const o = ac.createOscillator()
    o.type = type
    pSet(o.frequency, freq, t)
    if (glideTo !== undefined) pExp(o.frequency, glideTo, t + decay)
    const g = ac.createGain()
    pSet(g.gain, 0.0001, t)
    pLin(g.gain, peak, t + attack)
    pExp(g.gain, 0.0001, t + attack + decay)
    o.connect(g)
    g.connect(r.master)
    o.start(t)
    o.stop(t + attack + decay + 0.05)
    track(r, o, g, [o, g])
  }

  /** 噪声爆发：缓冲源 + 滤波 + 包络。 */
  const burst = (
    r: Rig,
    t: number,
    opts: {
      brown?: boolean
      type: BiquadFilterType
      freq: number
      freqTo?: number
      q?: number
      peak: number
      attack: number
      decay: number
    },
  ): void => {
    const ac = r.ac
    const s = ac.createBufferSource()
    s.buffer = opts.brown ? r.brownBuf : r.whiteBuf
    s.loop = true
    const f = ac.createBiquadFilter()
    f.type = opts.type
    pSet(f.frequency, opts.freq, t)
    if (opts.freqTo !== undefined) pExp(f.frequency, opts.freqTo, t + opts.attack + opts.decay)
    f.Q.value = num(opts.q, 1)
    const g = ac.createGain()
    pSet(g.gain, 0.0001, t)
    pLin(g.gain, opts.peak, t + opts.attack)
    pExp(g.gain, 0.0001, t + opts.attack + opts.decay)
    s.connect(f)
    f.connect(g)
    g.connect(r.master)
    s.start(t)
    s.stop(t + opts.attack + opts.decay + 0.05)
    track(r, s, g, [s, f, g])
  }

  /** 钟 / 马林巴：基音 + 泛音，指数衰减。 */
  const bell = (r: Rig, t: number, freq: number, peak: number, decay: number, marimba = false): void => {
    tone(r, t, freq, peak, 0.004, decay, 'sine')
    tone(r, t, freq * (marimba ? 4 : 2.76), peak * (marimba ? 0.22 : 0.12), 0.002, decay * 0.4, 'sine')
    if (!marimba) tone(r, t, freq * 5.4, peak * 0.05, 0.002, decay * 0.22, 'sine')
  }

  const shotTime = (r: Rig): number => r.ac.currentTime + LEAD_S

  const killShots = (fade: boolean): void => {
    if (!rig) {
      live.clear()
      return
    }
    const t = rig.ac.currentTime
    for (const s of live) {
      if (fade) {
        pTarget(s.gain.gain, 0, t, 0.02)
        try {
          s.src.stop(t + 0.12)
        } catch {
          /* 已停 */
        }
      } else {
        try {
          s.src.stop()
        } catch {
          /* 已停 */
        }
      }
    }
    if (!fade) live.clear()
  }

  return {
    wake() {
      if (rideSoundMuted()) return
      const ac = existingCityAudio()
      if (!ac) return
      if (ac.state !== 'running') {
        try {
          void resumeCityAudio(ac)
        } catch {
          /* 唤醒失败静默 */
        }
      }
      ensureRig(false)
    },

    updateRide(s) {
      if (!rig) {
        if (!s.active || !audible()) return
        ensureRig(true)
        if (!rig) return
      }
      const r = rig
      if (!s.active || !audible()) {
        silenceLoop(r)
        return
      }
      const t = r.ac.currentTime
      const speed = clamp01(s.speed01)
      const w = clamp01(s.weightless01)
      const res = clamp01(s.resonance)
      const dk = distGain(s.distM)
      // 失重 > 0.65 平滑压低至「屏息悬空」
      const duck = w <= 0.65 ? 1 : 1 - Math.min(1, (w - 0.65) / 0.25) * 0.85
      const windHz = 180 + Math.pow(speed, 1.3) * (1450 - 180)
      const windLevel = (0.05 + Math.pow(speed, 1.6) * 0.5) * duck * dk
      pTarget(r.windFilter.frequency, windHz, t, 0.12)
      pTarget(r.windGain.gain, windLevel, t, 0.09)
      const fever = Boolean(s.fever)
      pTarget(r.padFilter.frequency, 420 + res * 900 + (fever ? 600 : 0), t, 0.2)
      pTarget(r.padGain.gain, (0.05 + res * 0.1 + (fever ? 0.08 : 0)) * dk * duck, t, 0.15)
    },

    playHydraulic(down) {
      if (!audible()) return
      const r = ensureRig(true)
      if (!r) return
      const t = shotTime(r)
      const f = down ? 1100 : 1600
      burst(r, t, {
        type: 'bandpass',
        freq: f * 1.4,
        freqTo: f * 0.7,
        q: 0.7,
        peak: 0.4,
        attack: 0.015,
        decay: down ? 0.5 : 0.4,
      })
      const c1 = down ? 2400 : 1800
      const c2 = down ? 1700 : 2500
      tone(r, t + 0.03, c1, 0.18, 0.001, 0.035, 'triangle')
      tone(r, t + 0.11, c2, 0.15, 0.001, 0.045, 'triangle')
    },

    playStar(combo) {
      if (!audible()) return
      const r = ensureRig(true)
      if (!r) return
      const t = shotTime(r)
      const idx = Math.min(STAR_SCALE.length - 1, Math.max(0, Math.round(num(combo, 1)) - 1))
      const f = midiHz(STAR_SCALE[idx] ?? 72)
      bell(r, t, f, 0.5, 0.6, true)
      bell(r, t + 0.02, f * 2, 0.1, 0.35, true)
    },

    playApex(grade, fever) {
      if (!audible()) return
      const r = ensureRig(true)
      if (!r) return
      const t = shotTime(r)
      const perfect = grade === 'perfect'
      // Sub-bass 澎湃一击：92 → 38 Hz 指数滑降
      tone(r, t, 92, perfect ? 0.85 : 0.7, 0.008, 0.9, 'sine', 38)
      // 水晶钟鸣和弦
      const chord = perfect ? [84, 88, 91, 96] : [84, 88, 91]
      chord.forEach((m, i) => bell(r, t + 0.03 + i * 0.02, midiHz(m), (perfect ? 0.3 : 0.24) / (1 + i * 0.3), 1.2))
      // 柔和人群欢呼声浪
      burst(r, t + 0.05, {
        brown: true,
        type: 'bandpass',
        freq: 700,
        freqTo: 1100,
        q: 0.4,
        peak: perfect ? 0.26 : 0.2,
        attack: 0.18,
        decay: 1.4,
      })
      if (fever) {
        // 华丽五度泛音璀璨尾韵
        chord.forEach((m, i) => bell(r, t + 0.14 + i * 0.05, midiHz(m) * 1.5, 0.12, 1.8))
        bell(r, t + 0.3, midiHz(96) * 2, 0.08, 2)
      }
    },

    playShutter() {
      if (!audible()) return
      const r = ensureRig(true)
      if (!r) return
      const t = shotTime(r)
      burst(r, t, { type: 'highpass', freq: 2500, q: 0.8, peak: 0.5, attack: 0.001, decay: 0.03 })
      burst(r, t + 0.055, { type: 'bandpass', freq: 1500, q: 2, peak: 0.35, attack: 0.001, decay: 0.05 })
    },

    playCoin(big) {
      if (!audible()) return
      const r = ensureRig(true)
      if (!r) return
      const t = shotTime(r)
      if (big) {
        ;[88, 91, 96].forEach((m, i) => bell(r, t + i * 0.09, midiHz(m), 0.4, 0.45, true))
      } else {
        bell(r, t, midiHz(83), 0.35, 0.3, true)
        bell(r, t + 0.08, midiHz(88), 0.35, 0.4, true)
      }
    },

    playGroundShout(top) {
      if (!audible()) return
      const r = ensureRig(true)
      if (!r) return
      const t = shotTime(r)
      if (top) {
        ;[72, 76, 79, 84, 88].forEach((m, i) => bell(r, t + i * 0.055, midiHz(m), 0.32, 0.5))
      } else {
        tone(r, t, 392, 0.22, 0.02, 0.28, 'triangle')
        tone(r, t, 587.33, 0.08, 0.02, 0.22, 'sine')
      }
    },

    stopAll() {
      if (rig) silenceLoop(rig)
      killShots(true)
    },

    dispose() {
      killShots(false)
      if (rig) {
        teardownRig(rig)
        rig = null
      }
    },
  }
}