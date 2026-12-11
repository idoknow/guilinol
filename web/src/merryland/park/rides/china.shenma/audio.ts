/**
 * 神马影院 `china.shenma` 2.0 电影音效引擎（L2 · WebAudio 纯程序合成）。
 *
 * 全部经 createOneShotPort 出声：借主城共享 AudioContext（不新建 / 不关闭），静音、用户手势、
 * 后台静默红线全由端口把关；这里只排节点。音色走古风五声（宫商角徵羽）：编钟泛音、古筝拨弦、
 * 粉红噪喝彩声浪、Sub Bass 破壁冲击。节点播完自断，dispose 只掐断本引擎还在响的源。
 */
import { createOneShotPort, type OneShotDeps, type OneShotVoice } from '../../audio/oneshot.ts'
import type { SkinRarity } from './catalog.ts'
import { PARK_SYNTH_NOISE } from '../../audio/park-out.ts'

/** 五声音阶（宫商角徵羽）半音偏移。 */
const PENTA = [0, 2, 4, 7, 9] as const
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

/** 编钟 / 古磬：正弦泛音列（1 / 2 / 2.98 / 4.2），高次衰得快。 */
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

/** 古筝拨弦：三角波 + 低通扫频快衰。 */
function pluck(rig: Rig, t: number, freq: number, vel: number, dur = 0.7): void {
  const o = rig.ac.createOscillator()
  o.type = 'triangle'
  o.frequency.setValueAtTime(freq * 0.985, t)
  o.frequency.exponentialRampToValueAtTime(freq, t + 0.04)
  const lp = rig.ac.createBiquadFilter()
  lp.type = 'lowpass'
  lp.frequency.setValueAtTime(Math.min(6000, freq * 6), t)
  lp.frequency.exponentialRampToValueAtTime(Math.max(300, freq * 1.6), t + dur * 0.85)
  const g = env(rig, t, 0.22 * vel, 0.005, dur)
  o.connect(lp)
  lp.connect(g)
  g.connect(rig.out)
  o.start(t)
  o.stop(t + dur + 0.03)
  rig.srcs.push(o)
  rig.nodes.push(o, lp)
}

/** 破风 / 声浪：白噪带通扫频。 */
function whoosh(rig: Rig, t: number, dur: number, f0: number, f1: number, peak: number, q = 1.4): void {
  const src = rig.ac.createBufferSource()
  src.buffer = whiteNoise(rig.ac)
  src.loop = true
  const bp = rig.ac.createBiquadFilter()
  bp.type = 'bandpass'
  bp.Q.value = q
  bp.frequency.setValueAtTime(Math.max(60, f0), t)
  bp.frequency.exponentialRampToValueAtTime(Math.max(60, f1), t + dur)
  const g = env(rig, t, peak, dur * 0.3, dur)
  src.connect(bp)
  bp.connect(g)
  g.connect(rig.out)
  src.start(t, 0.37)
  src.stop(t + dur + 0.03)
  rig.srcs.push(src)
  rig.nodes.push(src, bp)
}

/** 低音冲击 / 鼓点：正弦频率下坠。 */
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

/** 暖和弦铺底：失谐三角波过低通，慢起慢收。 */
function pad(rig: Rig, t: number, midis: readonly number[], dur: number, peak: number): void {
  const lp = rig.ac.createBiquadFilter()
  lp.type = 'lowpass'
  lp.frequency.value = 900
  const g = env(rig, t, peak, dur * 0.25, dur)
  lp.connect(g)
  g.connect(rig.out)
  rig.nodes.push(lp)
  for (const m of midis) {
    const o = rig.ac.createOscillator()
    o.type = 'triangle'
    o.frequency.setValueAtTime(hz(m) * 0.998, t)
    const og = rig.ac.createGain()
    og.gain.value = 0.5
    o.connect(og)
    og.connect(lp)
    o.start(t)
    o.stop(t + dur + 0.05)
    rig.srcs.push(o)
    rig.nodes.push(o, og)
  }
}

/** 号角：锯齿过低通扫频，亮起温收。 */
function horn(rig: Rig, t: number, midi: number, vel: number, dur: number): void {
  const f = hz(midi)
  const o = rig.ac.createOscillator()
  o.type = 'sawtooth'
  o.frequency.setValueAtTime(f * 0.99, t)
  o.frequency.exponentialRampToValueAtTime(f, t + 0.05)
  const lp = rig.ac.createBiquadFilter()
  lp.type = 'lowpass'
  lp.frequency.setValueAtTime(Math.max(400, f * 1.4), t)
  lp.frequency.exponentialRampToValueAtTime(Math.min(4000, f * 5), t + 0.06)
  lp.frequency.exponentialRampToValueAtTime(Math.max(500, f * 2), t + dur)
  const g = env(rig, t, 0.14 * vel, 0.03, dur)
  o.connect(lp)
  lp.connect(g)
  g.connect(rig.out)
  o.start(t)
  o.stop(t + dur + 0.03)
  rig.srcs.push(o)
  rig.nodes.push(o, lp)
}

function voice(build: (rig: Rig) => void): OneShotVoice {
  return (ac, out, t, vel) => {
    const rig: Rig = { ac, out, t, vel, srcs: [], nodes: [] }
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
        { once: true },
      )
    }
    return rig.srcs
  }
}

export interface ShenmaAudio {
  curtainOpen(): void
  cheerHit(combo: number): void
  cheerWave(ratio: number): void
  ringPass(perfect: boolean): void
  horseBreakout(): void
  patCloud(): void
  gachaReveal(rarity: SkinRarity): void
  charterFanfare(): void
  finaleFanfare(tier: number): void
  dispose(): void
}

export function createShenmaAudio(deps?: OneShotDeps): ShenmaAudio {
  const port = createOneShotPort(deps)
  return {
    curtainOpen() {
      port.play(
        voice(rig => {
          const { t, vel } = rig
          // 古筝泛音扫弦：五声上行六连拨
          const seq = [60, 62, 64, 67, 69, 72]
          for (let i = 0; i < seq.length; i++) pluck(rig, t + i * 0.075, hz(seq[i]!), vel * (0.7 + i * 0.05), 0.9)
          pad(rig, t + 0.1, [36, 43, 48], 2.2, 0.16 * vel)
        }),
        { vel: 0.9 },
      )
    },
    cheerHit(combo: number) {
      const c = Math.max(0, Math.floor(Number.isFinite(combo) ? combo : 0))
      const step = Math.min(c, 14)
      const midi = 76 + PENTA[step % 5]! + 12 * Math.floor(step / 5)
      port.play(
        voice(rig => {
          bell(rig, rig.t, hz(midi), rig.vel, 0.55)
          // 短促金色泛音
          bell(rig, rig.t + 0.02, hz(midi + 24), rig.vel * 0.35, 0.16)
        }),
        { vel: 0.55 + 0.4 * (Math.min(c, 12) / 12) },
      )
    },
    cheerWave(ratio: number) {
      const k = clamp01(ratio)
      port.play(
        voice(rig => {
          const { t, vel } = rig
          whoosh(rig, t, 1.0, 500, 1600, 0.3 * vel, 0.9)
          whoosh(rig, t + 0.08, 0.85, 1200, 700, 0.16 * vel, 1.6)
          pad(rig, t + 0.05, [48, 55, 60, 64], 1.1, 0.12 * vel)
        }),
        { vel: 0.35 + 0.65 * k },
      )
    },
    ringPass(perfect: boolean) {
      port.play(
        voice(rig => {
          const { t, vel } = rig
          whoosh(rig, t, 0.3, 900, 2600, 0.14 * vel, 2)
          const chord = perfect ? [84, 88, 91, 96] : [84, 88, 91]
          for (let i = 0; i < chord.length; i++) bell(rig, t + 0.03 + i * 0.045, hz(chord[i]!), vel * 0.6, 0.5)
        }),
        { vel: perfect ? 0.95 : 0.7 },
      )
    },
    horseBreakout() {
      port.play(
        voice(rig => {
          const { t, vel } = rig
          // Sub Bass sweep
          thump(rig, t, 95, 28, 0.7, 0.55 * vel)
          whoosh(rig, t, 0.5, 300, 90, 0.3 * vel, 0.8)
          // 马嘶：锯齿滑音 + 颤音过带通
          const o = rig.ac.createOscillator()
          o.type = 'sawtooth'
          o.frequency.setValueAtTime(780, t + 0.08)
          o.frequency.exponentialRampToValueAtTime(1450, t + 0.26)
          o.frequency.exponentialRampToValueAtTime(620, t + 0.72)
          const vib = rig.ac.createOscillator()
          vib.type = 'sine'
          vib.frequency.setValueAtTime(26, t)
          const vibG = rig.ac.createGain()
          vibG.gain.value = 55
          vib.connect(vibG)
          vibG.connect(o.frequency)
          const bp = rig.ac.createBiquadFilter()
          bp.type = 'bandpass'
          bp.frequency.value = 1500
          bp.Q.value = 1.6
          const g = env(rig, t + 0.08, 0.2 * vel, 0.05, 0.7)
          o.connect(bp)
          bp.connect(g)
          g.connect(rig.out)
          o.start(t + 0.08)
          o.stop(t + 0.78)
          vib.start(t)
          vib.stop(t + 0.78)
          rig.srcs.push(o, vib)
          rig.nodes.push(o, vib, vibG, bp)
          // 羽翼振风两下
          whoosh(rig, t + 0.3, 0.22, 500, 240, 0.24 * vel, 1)
          whoosh(rig, t + 0.52, 0.24, 420, 200, 0.2 * vel, 1)
        }),
        { vel: 1 },
      )
    },
    patCloud() {
      port.play(
        voice(rig => {
          const seq = [72, 76, 79, 84, 88]
          for (let i = 0; i < seq.length; i++) bell(rig, rig.t + i * 0.11, hz(seq[i]!), rig.vel * 0.55, 0.7)
        }),
        { vel: 0.7 },
      )
    },
    gachaReveal(rarity: SkinRarity) {
      const vel = rarity === 'legend' ? 1 : rarity === 'epic' ? 0.85 : rarity === 'rare' ? 0.7 : 0.55
      port.play(
        voice(rig => {
          const { t } = rig
          if (rarity === 'legend') {
            // 九霄圣马：盛大古风钟磬齐鸣
            thump(rig, t, 120, 40, 0.5, 0.35 * rig.vel)
            const chord = [48, 55, 60, 64, 67, 72, 76, 84]
            for (let i = 0; i < chord.length; i++) bell(rig, t + i * 0.06, hz(chord[i]!), rig.vel * (0.7 - i * 0.04), 2.4 - i * 0.15)
            whoosh(rig, t + 0.2, 1.4, 2000, 5200, 0.1 * rig.vel, 2.5)
            pad(rig, t + 0.1, [36, 48, 55], 2.6, 0.16 * rig.vel)
          } else {
            const seq = rarity === 'epic' ? [67, 72, 76, 84] : rarity === 'rare' ? [64, 69, 76] : [64, 72]
            for (let i = 0; i < seq.length; i++) bell(rig, t + i * 0.09, hz(seq[i]!), rig.vel * 0.65, 0.8)
            if (rarity === 'epic') whoosh(rig, t + 0.1, 0.7, 2400, 4600, 0.08 * rig.vel, 3)
          }
        }),
        { vel },
      )
    },
    charterFanfare() {
      port.play(
        voice(rig => {
          const { t, vel } = rig
          horn(rig, t, 60, vel, 0.22)
          horn(rig, t + 0.2, 67, vel, 0.22)
          horn(rig, t + 0.4, 72, vel, 0.5)
          bell(rig, t + 0.42, hz(84), vel * 0.7, 1.2)
          bell(rig, t + 0.5, hz(91), vel * 0.4, 0.9)
        }),
        { vel: 0.9 },
      )
    },
    finaleFanfare(tier: number) {
      const k = Math.max(0, Math.min(3, Math.floor(Number.isFinite(tier) ? tier : 0)))
      port.play(
        voice(rig => {
          const { t, vel } = rig
          if (k === 0) {
            pad(rig, t, [48, 55, 60], 1.4, 0.14 * vel)
            return
          }
          const drums = 2 + k * 2
          for (let i = 0; i < drums; i++) thump(rig, t + i * 0.16, 150, 46, 0.18, 0.3 * vel)
          const chord = k >= 3 ? [60, 64, 67, 72, 76] : k === 2 ? [60, 64, 67, 72] : [60, 64, 67]
          for (let i = 0; i < chord.length; i++) horn(rig, t + 0.1 + i * 0.05, chord[i]!, vel * 0.8, 0.9)
          for (let i = 0; i < k + 1; i++) bell(rig, t + 0.3 + i * 0.12, hz(84 + PENTA[i % 5]!), vel * 0.5, 1.1)
          if (k >= 2) whoosh(rig, t + 0.2, 1.2, 1500, 4800, 0.1 * vel, 2)
        }),
        { vel: 0.45 + 0.18 * k },
      )
    },
    dispose() {
      port.dispose()
    },
  }
}