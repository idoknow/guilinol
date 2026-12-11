/**
 * 梦幻水世界 `dream.water` 专属程序水韵音效（L2 · WebAudio 合成，零素材）。
 * 一次性音效全部走园区一次性音效口（park/audio/oneshot.ts）：不新建 / 不关闭 AudioContext，
 * 静音 / 后台 / 手势前 / 距离衰减由端口统一管；Node / 无头环境下全部安全空转。
 */
import { createOneShotPort, type OneShotDeps, type OneShotVoice } from '../../audio/oneshot.ts'
import type { PickupKind } from './rules.ts'
import { PARK_SYNTH_NOISE } from '../../audio/park-out.ts'

/** 水琴五声音阶（MIDI）：C5 D5 E5 G5 A5 C6 D6 E6 G6，随 combo 逐级升调封顶。 */
export const WATER_SCALE = [72, 74, 76, 79, 81, 84, 86, 88, 91] as const

const midiHz = (m: number): number => 440 * Math.pow(2, (m - 69) / 12)

export interface WaterAudio {
  /** 吃道具：五声水琴随 combo 升调；star / goldPearl 叠高八度双音，ring 叠上扬风铃滑音。 */
  pickup(combo: number, kind: PickupKind, dist?: number): number
  /** 登塔踩点蓄能水滴鼓音；perfect 叠高音泛音。 */
  charge(perfect: boolean, dist?: number): number
  /** 涡流喷射：滤波白噪上扫 + 低频脉冲（~0.55 s）。 */
  boost(dist?: number): number
  /** 落水 / 大水桶砸池巨浪水爆；big 加倍浑厚冲击。 */
  splash(big: boolean, dist?: number): number
  /** 黄金潮汐秀：竖琴琶音上行和弦 + 欢呼微声。 */
  goldenShow(dist?: number): number
  /** 解锁坐骑 / SSS 达成：明亮大调凯旋和弦。 */
  unlock(dist?: number): number
  /** 扣券 / 赢券：清脆铜币双叮。 */
  coin(dist?: number): number
  dispose(): void
}

type Seq = AudioScheduledSourceNode[]

/** src 播完断开 nodes。 */
const done = (src: AudioScheduledSourceNode, nodes: readonly AudioNode[]): void => {
  src.addEventListener(
    'ended',
    () => {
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

const noiseCache = new WeakMap<BaseAudioContext, { white: AudioBuffer; pink: AudioBuffer }>()
/** 2 s 白噪 + 粉噪（确定性种子，每个 ctx 一份）：水爆 / 喷射 / 欢呼共用。 */
function noiseBank(ac: BaseAudioContext): { white: AudioBuffer; pink: AudioBuffer } {
  const hit = noiseCache.get(ac)
  if (hit) return hit
  const n = Math.max(1, Math.floor(ac.sampleRate * 2))
  const white = ac.createBuffer(1, n, ac.sampleRate)
  const pink = ac.createBuffer(1, n, ac.sampleRate)
  const w = white.getChannelData(0)
  const p = pink.getChannelData(0)
  let s = 0x5eedf1
  let b0 = 0
  let b1 = 0
  let b2 = 0
  for (let i = 0; i < n; i++) {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    const x = ((s / 4294967296) * 2 - 1) * PARK_SYNTH_NOISE
    w[i] = x
    b0 = 0.997 * b0 + x * 0.029
    b1 = 0.985 * b1 + x * 0.084
    b2 = 0.95 * b2 + x * 0.153
    p[i] = Math.max(-0.98, Math.min(0.98, (b0 + b1 + b2 + x * 0.18) * 0.9))
  }
  const bank = { white, pink }
  noiseCache.set(ac, bank)
  return bank
}

/** 指数包络：t 起 attack 秒到 peak，再 decay 秒衰到静音。 */
function env(g: GainNode, t: number, peak: number, attack: number, decay: number): void {
  g.gain.setValueAtTime(0.0001, t)
  g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t + attack)
  g.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay)
}

/** 单分音：f0 → f1（ramp 秒指数滑），包络 attack / decay。 */
function partial(ac: BaseAudioContext, out: AudioNode, t: number, f0: number, f1: number, ramp: number, peak: number, attack: number, decay: number, type: OscillatorType = 'sine'): OscillatorNode {
  const o = ac.createOscillator()
  o.type = type
  o.frequency.setValueAtTime(f0, t)
  if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(f1, t + ramp)
  const g = ac.createGain()
  env(g, t, peak, attack, decay)
  o.connect(g).connect(out)
  o.start(t)
  o.stop(t + attack + decay + 0.05)
  done(o, [o, g])
  return o
}

/** 水琴 / 马林巴单音：正弦基音 + 快衰四次泛音。 */
function bell(ac: BaseAudioContext, out: AudioNode, t: number, freq: number, peak: number, decay: number): Seq {
  return [
    partial(ac, out, t, freq, freq, 0, peak, 0.004, decay),
    partial(ac, out, t, freq * 4, freq * 4, 0, peak * 0.22, 0.002, Math.min(0.09, decay * 0.3)),
  ]
}

/** 噪声短包：buffer 选白 / 粉，type 滤波，freq → freqTo 指数扫。 */
function burst(ac: BaseAudioContext, out: AudioNode, t: number, pink: boolean, peak: number, attack: number, decay: number, type: BiquadFilterType, freq: number, freqTo: number, q: number, offset: number): AudioBufferSourceNode {
  const s = ac.createBufferSource()
  s.buffer = pink ? noiseBank(ac).pink : noiseBank(ac).white
  s.loop = true
  const f = ac.createBiquadFilter()
  f.type = type
  f.frequency.setValueAtTime(freq, t)
  if (freqTo !== freq) f.frequency.exponentialRampToValueAtTime(freqTo, t + attack + decay)
  f.Q.value = q
  const g = ac.createGain()
  env(g, t, peak, attack, decay)
  s.connect(f).connect(g).connect(out)
  s.start(t, offset % 1.5)
  s.stop(t + attack + decay + 0.05)
  done(s, [s, f, g])
  return s
}

/** 吃道具：五声水琴升调；star / goldPearl 高八度清亮双音；ring 上扬风铃滑音。 */
const pickupVoice = (combo: number, kind: PickupKind): OneShotVoice => (ac, out, t, vel) => {
  const idx = Math.max(0, Math.min(WATER_SCALE.length - 1, Math.floor(combo) - 1))
  const f = midiHz(WATER_SCALE[idx]!)
  const srcs: Seq = bell(ac, out, t, f, 0.3 * vel, 0.6)
  if (kind === 'star' || kind === 'goldPearl') {
    srcs.push(...bell(ac, out, t + 0.02, f * 2, 0.14 * vel, 0.4))
    if (kind === 'goldPearl') srcs.push(partial(ac, out, t + 0.06, f * 3, f * 3, 0, 0.06 * vel, 0.002, 0.3, 'triangle'))
  }
  if (kind === 'ring') {
    srcs.push(partial(ac, out, t + 0.03, f * 1.5, f * 3, 0.18, 0.1 * vel, 0.01, 0.35, 'triangle'))
    srcs.push(partial(ac, out, t + 0.12, f * 2, f * 4, 0.16, 0.06 * vel, 0.01, 0.3))
  }
  return srcs
}

/** 蓄能水滴鼓：短促音高下滑水滴 + 带通嗒声；perfect 叠高音泛音。 */
const chargeVoice = (perfect: boolean): OneShotVoice => (ac, out, t, vel) => {
  const srcs: Seq = [
    partial(ac, out, t, 920, 320, 0.09, 0.26 * vel, 0.003, 0.14),
    burst(ac, out, t, false, 0.1 * vel, 0.001, 0.03, 'bandpass', 2400, 2400, 2, 0.31),
  ]
  if (perfect) srcs.push(...bell(ac, out, t + 0.02, midiHz(91), 0.12 * vel, 0.35))
  return srcs
}

/** 涡流喷射：白噪带通上扫 300 → 3200 Hz + 低频正弦脉冲 70 → 150 Hz（~0.55 s）。 */
const boostVoice: OneShotVoice = (ac, out, t, vel) => [
  burst(ac, out, t, false, 0.4 * vel, 0.04, 0.5, 'bandpass', 300, 3200, 1.2, 0.17),
  partial(ac, out, t, 70, 150, 0.4, 0.34 * vel, 0.015, 0.5),
  partial(ac, out, t + 0.05, 180, 420, 0.35, 0.1 * vel, 0.02, 0.4, 'triangle'),
]

/** 巨浪水爆：粉噪带通轰隆 + 低通闷响 + 高频水花嘶鸣；big 加倍浑厚并叠低频冲击。 */
const splashVoice = (big: boolean): OneShotVoice => (ac, out, t, vel) => {
  const k = big ? 1.9 : 1
  const dur = big ? 1.15 : 0.7
  const srcs: Seq = [
    burst(ac, out, t, true, 0.4 * k * vel, 0.02, dur, 'bandpass', 1800, 300, 0.9, 0.23),
    burst(ac, out, t, true, 0.3 * k * vel, 0.01, dur * 0.8, 'lowpass', 520, 180, 0.7, 0.51),
    burst(ac, out, t + 0.03, false, 0.14 * k * vel, 0.005, dur * 0.55, 'highpass', 3800, 5200, 0.8, 0.77),
    partial(ac, out, t, big ? 120 : 145, big ? 38 : 52, 0.2, 0.3 * k * vel, 0.006, 0.24),
  ]
  if (big) srcs.push(burst(ac, out, t + 0.12, true, 0.2 * vel, 0.03, 1.3, 'bandpass', 900, 240, 0.8, 0.95))
  return srcs
}

/** 黄金潮汐秀：C 大调竖琴琶音上行（C5 E5 G5 C6 E6 G6 C7）+ 柔和欢呼声浪。 */
const goldenShowVoice: OneShotVoice = (ac, out, t, vel) => {
  const srcs: Seq = []
  const arp = [72, 76, 79, 84, 88, 91, 96]
  for (let i = 0; i < arp.length; i++) {
    srcs.push(...bell(ac, out, t + i * 0.07, midiHz(arp[i]!), (0.24 / (1 + i * 0.12)) * vel, 1.1))
  }
  srcs.push(burst(ac, out, t + 0.25, true, 0.12 * vel, 0.25, 1.6, 'bandpass', 750, 1150, 0.5, 0.61))
  return srcs
}

/** 凯旋和弦：C5 E5 G5 C6 齐鸣 + 高八度星砂尾韵。 */
const unlockVoice: OneShotVoice = (ac, out, t, vel) => {
  const srcs: Seq = []
  const chord = [72, 76, 79, 84]
  for (let i = 0; i < chord.length; i++) {
    srcs.push(...bell(ac, out, t + i * 0.025, midiHz(chord[i]!), (0.26 / (1 + i * 0.25)) * vel, 1.3))
  }
  srcs.push(partial(ac, out, t + 0.16, midiHz(96), midiHz(96), 0, 0.08 * vel, 0.004, 1.6))
  return srcs
}

/** 铜币双叮：两下清脆金属铃（基音 + 2.76 倍不谐和泛音）。 */
const coinVoice: OneShotVoice = (ac, out, t, vel) => [
  partial(ac, out, t, 1318.5, 1318.5, 0, 0.2 * vel, 0.002, 0.3),
  partial(ac, out, t, 1318.5 * 2.76, 1318.5 * 2.76, 0, 0.05 * vel, 0.001, 0.12),
  partial(ac, out, t + 0.07, 1760, 1760, 0, 0.16 * vel, 0.002, 0.35),
  partial(ac, out, t + 0.07, 1760 * 2.76, 1760 * 2.76, 0, 0.04 * vel, 0.001, 0.14),
]

export function createWaterAudio(deps: OneShotDeps = {}): WaterAudio {
  const port = createOneShotPort(deps)
  return {
    pickup: (combo, kind, dist) => port.play(pickupVoice(combo, kind), { dist, vel: 0.85 }),
    charge: (perfect, dist) => port.play(chargeVoice(perfect), { dist, vel: perfect ? 0.9 : 0.75 }),
    boost: dist => port.play(boostVoice, { dist, vel: 0.9 }),
    splash: (big, dist) => port.play(splashVoice(big), { dist, vel: big ? 1 : 0.8, refM: 6, radiusM: 60 }),
    goldenShow: dist => port.play(goldenShowVoice, { dist, vel: 0.95, refM: 12, radiusM: 120 }),
    unlock: dist => port.play(unlockVoice, { dist, vel: 0.9 }),
    coin: dist => port.play(coinVoice, { dist, vel: 0.8 }),
    dispose: () => port.dispose(),
  }
}