/**
 * 海盗船音景（12-10 重做 · WebAudio 程序合成，删炮声 / 怪吼 / 金币雨 / 号角）：只留真船上听得到的——
 * 龙骨吱呀（过低点受力最大时）、开船 / 停船铜铃、举手过顶的一阵风啸、停稳盖印的一记木槌。
 *
 * 全部经 createOneShotPort 出声：借主城共享 AudioContext（不新建 / 不关闭），静音、用户手势、后台静默由端口把关。
 * Node 无 AudioContext 时端口直接静默，零副作用。
 */
import {createOneShotPort, type OneShotDeps, type OneShotVoice} from '../../audio/oneshot.ts'
import {PARK_SYNTH_NOISE} from '../../audio/park-out.ts'

/** 船体大、声场远：满响 8 m，70 m 外听不见。 */
export const PIRATE_HEAR = {refM: 8, radiusM: 70} as const

const hz = (midi: number): number => 440 * Math.pow(2, (midi - 69) / 12)
const clamp01 = (v: number): number => Math.min(1, Math.max(0, Number.isFinite(v) ? v : 0))

const noiseCache = new WeakMap<BaseAudioContext, AudioBuffer>()
function whiteNoise(ac: BaseAudioContext): AudioBuffer {
  const cached = noiseCache.get(ac)
  if (cached) return cached
  const rate = ac.sampleRate || 44100
  const buf = ac.createBuffer(1, Math.max(1, Math.floor(rate * 1.5)), rate)
  const data = buf.getChannelData(0)
  let s = 0x9e3779b9 >>> 0
  for (let i = 0; i < data.length; i++) {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    data[i] = ((s / 4294967296) * 2 - 1) * PARK_SYNTH_NOISE
  }
  noiseCache.set(ac, buf)
  return buf
}

/** 一次发声的排线台：收集源与节点，播完统一自断。 */
interface Rig {
  ac: BaseAudioContext
  out: AudioNode
  t: number
  vel: number
  srcs: AudioScheduledSourceNode[]
  nodes: AudioNode[]
}

function env(rig: Rig, t: number, peak: number, atk: number, end: number): GainNode {
  const g = rig.ac.createGain()
  g.gain.setValueAtTime(0.0001, t)
  g.gain.linearRampToValueAtTime(Math.max(0.0002, peak), t + Math.max(0.002, atk))
  g.gain.exponentialRampToValueAtTime(0.0001, t + Math.max(atk + 0.02, end))
  rig.nodes.push(g)
  return g
}

/** 低音冲击：正弦频率下坠（炮轰 / 战鼓 / 巨怪拍浪）。 */
function thump(rig: Rig, t: number, f0: number, f1: number, dur: number, peak: number): void {
  const o = rig.ac.createOscillator()
  o.type = 'sine'
  o.frequency.setValueAtTime(Math.max(20, f0), t)
  o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur)
  const g = env(rig, t, peak, 0.006, dur)
  o.connect(g)
  g.connect(rig.out)
  o.start(t)
  o.stop(t + dur + 0.03)
  rig.srcs.push(o)
  rig.nodes.push(o)
}

/** 噪声爆发 / 风啸 / 泡沫：白噪过滤波扫频。 */
function noiseSweep(
  rig: Rig,
  t: number,
  dur: number,
  f0: number,
  f1: number,
  peak: number,
  type: BiquadFilterType,
  q = 1.2,
): void {
  const src = rig.ac.createBufferSource()
  src.buffer = whiteNoise(rig.ac)
  src.loop = true
  const f = rig.ac.createBiquadFilter()
  f.type = type
  f.Q.value = q
  f.frequency.setValueAtTime(Math.max(60, f0), t)
  f.frequency.exponentialRampToValueAtTime(Math.max(60, f1), t + dur)
  const g = env(rig, t, peak, dur * 0.25, dur)
  src.connect(f)
  f.connect(g)
  g.connect(rig.out)
  src.start(t, 0.37)
  src.stop(t + dur + 0.03)
  rig.srcs.push(src)
  rig.nodes.push(src, f)
}

/** 铜钟 / 金币：正弦泛音列（1 / 2 / 2.98 / 4.2），高次衰得快。 */
function bell(rig: Rig, t: number, freq: number, vel: number, dur: number): void {
  const partials: readonly [number, number][] = [
    [1, 1],
    [2, 0.4],
    [2.98, 0.2],
    [4.2, 0.09],
  ]
  for (const [k, amp] of partials) {
    const o = rig.ac.createOscillator()
    o.type = 'sine'
    o.frequency.setValueAtTime(Math.min(12000, freq * k), t)
    const tail = dur / (1 + (k - 1) * 0.7)
    const g = env(rig, t, 0.2 * vel * amp, 0.004, tail)
    o.connect(g)
    g.connect(rig.out)
    o.start(t)
    o.stop(t + tail + 0.03)
    rig.srcs.push(o)
    rig.nodes.push(o)
  }
}

function voice(build: (rig: Rig) => void): OneShotVoice {
  return (ac, out, t, vel) => {
    const rig: Rig = {ac, out, t, vel, srcs: [], nodes: []}
    build(rig)
    const primary = rig.srcs[rig.srcs.length - 1]
    if (primary) {
      primary.addEventListener(
        'ended',
        () => {
          for (const n of rig.nodes) {
            try {
              n.disconnect()
            } catch {
              /* 已断开 */
            }
          }
        },
        {once: true},
      )
    }
    return rig.srcs
  }
}

export interface PirateAudio {
  /** 龙骨吱呀（intensity 0..1 = 角速度占比）。 */
  playWoodCreak(intensity: number, dist?: number): number
  /** 开船 / 停船铜铃：两记（停船一记）。 */
  playBell(strikes: 1 | 2, dist?: number): number
  /** 举手过顶：一阵风从耳边刮过（乘客本人听，不衰减）。 */
  playWhoosh(intensity: number): number
  /** 停稳盖印：木槌一记 + 档次越高尾音越亮。 */
  playSeal(tier: 0 | 1 | 2): number
  dispose(): void
}

export function createPirateAudio(deps?: OneShotDeps): PirateAudio {
  const port = createOneShotPort(deps)
  const hear = {refM: PIRATE_HEAR.refM, radiusM: PIRATE_HEAR.radiusM}
  return {
    playWoodCreak(intensity, dist) {
      const k = clamp01(intensity)
      return port.play(
        voice(rig => {
          const {t, vel} = rig
          const o = rig.ac.createOscillator()
          o.type = 'sawtooth'
          o.frequency.setValueAtTime(150, t)
          o.frequency.linearRampToValueAtTime(215, t + 0.32)
          o.frequency.linearRampToValueAtTime(132, t + 0.7)
          const bp = rig.ac.createBiquadFilter()
          bp.type = 'bandpass'
          bp.frequency.value = 760
          bp.Q.value = 9
          const g = env(rig, t, 0.12 * vel, 0.16, 0.75)
          o.connect(bp)
          bp.connect(g)
          g.connect(rig.out)
          o.start(t)
          o.stop(t + 0.8)
          rig.srcs.push(o)
          rig.nodes.push(o, bp)
          noiseSweep(rig, t + 0.05, 0.45, 480, 300, 0.05 * vel, 'bandpass', 3)
        }),
        {dist, ...hear, vel: 0.25 + 0.75 * k},
      )
    },
    playBell(strikes, dist) {
      return port.play(
        voice(rig => {
          const {t, vel} = rig
          for (let i = 0; i < strikes; i++) bell(rig, t + i * 0.42, hz(79), vel * 0.9, 1.6)
        }),
        {dist, ...hear, vel: 0.8},
      )
    },
    playWhoosh(intensity) {
      const k = clamp01(intensity)
      return port.play(
        voice(rig => {
          const {t, vel} = rig
          noiseSweep(rig, t, 0.9, 300, 1500, 0.2 * vel, 'bandpass', 0.9)
          noiseSweep(rig, t + 0.25, 0.8, 1400, 380, 0.12 * vel, 'lowpass', 0.7)
        }),
        {vel: 0.35 + 0.55 * k},
      )
    },
    playSeal(tier) {
      return port.play(
        voice(rig => {
          const {t, vel} = rig
          thump(rig, t, 180, 60, 0.18, 0.4 * vel)
          noiseSweep(rig, t, 0.09, 2400, 900, 0.14 * vel, 'bandpass', 2)
          if (tier >= 1) bell(rig, t + 0.12, hz(84), vel * 0.5, 0.9)
          if (tier >= 2) bell(rig, t + 0.24, hz(91), vel * 0.42, 1.1)
        }),
        {vel: 0.8},
      )
    },
    dispose() {
      port.dispose()
    },
  }
}
