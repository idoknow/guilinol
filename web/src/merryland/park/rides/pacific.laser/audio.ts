/**
 * 镭射战船专属音效（L2 · WebAudio 纯合成，零素材）：激光主炮 / 命中晶振 / 被击过载 / 涡轮冲刺 /
 * 太阳神超载 / 海面道具 / 金盾反震 / 火山狂暴与引爆 / 岸边试炮信标 / 军械库开箱 / 凯旋号角。
 * 全部一次性音效走园区一次性音效口（park/audio/oneshot.ts）：借主城共享 AudioContext，不新建不关闭；
 * 静音 / 后台 / 手势前 / ctx 非 running 全由端口统一门禁，方法返回实际增益（0 = 没出声）。
 */
import {createOneShotPort, type OneShotDeps, type OneShotVoice} from '../../audio/oneshot.ts'
import { PARK_SYNTH_NOISE } from '../../audio/park-out.ts'

/** 命中五声音阶（Hz）：C5 D5 E5 G5 A5 C6 D6 E6，mine=true 时随 combo 递升、封顶。 */
export const LASER_HIT_SCALE = [523.25, 587.33, 659.25, 783.99, 880, 1046.5, 1174.66, 1318.5] as const

/** 岸边试炮信标三相位对应的火山共振铜钟基音（Hz）：G4 C5 E5。 */
export const BEACON_NOTES = [392, 523.25, 659.25] as const

export type LaserPickupKind = 'core' | 'triple' | 'shield' | 'bounty'
export type LaserRarity = 'classic' | 'rare' | 'epic' | 'legend'

export interface LaserAudio {
  /** 激光主炮：电磁啸叫下扫（combo 每层 +45 Hz 封顶 +360）+ 低频炮膛脉冲；triple 叠双侧谐波齐射；dist 不给 = 耳边满响。 */
  fire(combo: number, triple: boolean, dist?: number): number
  /** 激光命中：晶振爆裂 + 电浆冲击；mine 按五声音阶随 combo 升调，crit 加清亮金属和弦。 */
  hit(combo: number, crit: boolean, mine: boolean): number
  /** 己方船被击中：电磁过载嗡鸣 + 护盾火花噪音冲击。 */
  gotHit(): number
  /** 涡轮氮气冲刺：上扬涡轮啸叫 + 滤波白噪声劈波嘶鸣。 */
  boost(): number
  /** 太阳神超载巨炮：0.08 s 蓄能上扫 + Sub-Bass 雷鸣 + 金色和弦扫频。 */
  overdrive(): number
  /** 拾取海面道具：core 双音上行 / triple 上膛三连 / shield 展开和弦 / bounty 五金币琶音。 */
  pickup(kind: LaserPickupKind): number
  /** 海神金盾抵消伤害并反震：晶盾震荡波 + 反推低频冲击。 */
  shieldBreak(): number
  /** 火山沸腾·双倍狂暴开启：深处轰鸣 + 两声警报铜号。 */
  volcanoErupt(): number
  /** 击破熔岩核心引爆全池闪电：能量爆裂 + 连环电弧 + 铜管胜利三和弦。 */
  volcanoKill(): number
  /** 岸边试炮仪打中火山顶：试射激光 + 0.14 s 后远处铜钟回响（phase 0/1/2 不同音高）。 */
  beacon(phase: number): number
  /** 军械库购装 / 海神宝箱开箱：legend 奏海洋铜钟与鎏金大三和弦琶音。 */
  shopReveal(rarity: LaserRarity): number
  /** 凯旋结算：rank=1 / captain 航海铜管四连音，2-3 名欢呼和弦，其余柔和收尾。 */
  victory(rank: number, isCaptain: boolean): number
  /** 释放一次性音效口并清空缓存噪声 buffer（不关共享 AudioContext）。 */
  dispose(): void
}

type Seq = AudioScheduledSourceNode[]

/** src 播完断开 nodes。 */
const done = (src: AudioScheduledSourceNode, nodes: readonly AudioNode[]) => {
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
    {once: true},
  )
}

/** 指数包络：t 起 attack 秒到 peak，再 decay 秒衰到静音。 */
function env(g: GainNode, t: number, peak: number, attack: number, decay: number): void {
  g.gain.setValueAtTime(0.0001, t)
  g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t + attack)
  g.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay)
}

/** 单分音：频率 f0 → f1（ramp 秒内指数滑），包络 attack / decay。 */
function partial(
  ac: BaseAudioContext,
  out: AudioNode,
  t: number,
  f0: number,
  f1: number,
  ramp: number,
  peak: number,
  attack: number,
  decay: number,
  type: OscillatorType = 'sine',
): OscillatorNode {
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

/** 噪声短包：type 滤波，freq / q，offset 取噪声 buffer 内起点。 */
function burst(
  ac: BaseAudioContext,
  out: AudioNode,
  buf: AudioBuffer,
  t: number,
  peak: number,
  attack: number,
  decay: number,
  type: BiquadFilterType,
  freq: number,
  q: number,
  offset: number,
): AudioBufferSourceNode {
  const s = ac.createBufferSource()
  s.buffer = buf
  const f = ac.createBiquadFilter()
  f.type = type
  f.frequency.value = freq
  f.Q.value = q
  const g = ac.createGain()
  env(g, t, peak, attack, decay)
  s.connect(f).connect(g).connect(out)
  s.start(t, offset % 1.2)
  s.stop(t + attack + decay + 0.03)
  done(s, [s, f, g])
  return s
}

/** 铜管单音：锯齿过低通，航海号角的暖亮质感。 */
function brass(
  ac: BaseAudioContext,
  out: AudioNode,
  t: number,
  f: number,
  peak: number,
  attack: number,
  decay: number,
): OscillatorNode {
  const o = ac.createOscillator()
  o.type = 'sawtooth'
  o.frequency.value = f
  const lp = ac.createBiquadFilter()
  lp.type = 'lowpass'
  lp.frequency.value = 1400
  lp.Q.value = 0.6
  const g = ac.createGain()
  env(g, t, peak, attack, decay)
  o.connect(lp).connect(g).connect(out)
  o.start(t)
  o.stop(t + attack + decay + 0.05)
  done(o, [o, lp, g])
  return o
}

const clampIdx = (v: number, max: number) => Math.max(0, Math.min(max, Math.floor(v)))

export function createLaserAudio(deps: OneShotDeps = {}): LaserAudio {
  const port = createOneShotPort(deps)
  const noiseCache = new Map<BaseAudioContext, AudioBuffer>()
  /** 1.5 s 白噪（每个 ctx 一份，确定性种子）：炮口碎响 / 劈波 / 轰鸣 / 电弧共用。 */
  const noise = (ac: BaseAudioContext): AudioBuffer => {
    let b = noiseCache.get(ac)
    if (b) return b
    const n = Math.floor(ac.sampleRate * 1.5)
    b = ac.createBuffer(1, n, ac.sampleRate)
    const d = b.getChannelData(0)
    let s = 0x1a5e47
    for (let i = 0; i < n; i++) {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0
      d[i] = ((s / 4294967296) * 2 - 1) * PARK_SYNTH_NOISE
    }
    noiseCache.set(ac, b)
    return b
  }

  /** 主炮：高频电磁啸叫下扫 + 厚重炮膛脉冲；triple 双侧高频谐波 +15 ms 微延迟。 */
  const fireVoice =
    (combo: number, triple: boolean): OneShotVoice =>
    (ac, out, t, vel) => {
      const f0 = 1100 + Math.min(360, Math.max(0, combo) * 45)
      const srcs: Seq = [
        partial(ac, out, t, f0, 240, 0.12, 0.26 * vel, 0.003, 0.16, 'sawtooth'),
        partial(ac, out, t, f0 * 2, 480, 0.1, 0.07 * vel, 0.002, 0.09, 'square'),
        partial(ac, out, t, 140, 55, 0.14, 0.42 * vel, 0.003, 0.24),
        burst(ac, out, noise(ac), t, 0.16 * vel, 0.001, 0.06, 'highpass', 3000, 0.8, 0.13),
      ]
      if (triple) {
        srcs.push(
          partial(ac, out, t + 0.015, f0 * 1.5, 360, 0.11, 0.12 * vel, 0.002, 0.14, 'sawtooth'),
          partial(ac, out, t + 0.015, f0 * 2.02, 485, 0.1, 0.09 * vel, 0.002, 0.12, 'square'),
        )
      }
      return srcs
    }

  /** 命中：晶振爆裂（基音 + 2.76 倍不谐和泛音）+ 低频电浆冲击；crit 叠清亮金属和弦。 */
  const hitVoice =
    (combo: number, crit: boolean, mine: boolean): OneShotVoice =>
    (ac, out, t, vel) => {
      const f = mine ? LASER_HIT_SCALE[clampIdx(combo, LASER_HIT_SCALE.length - 1)] : 987.77
      const srcs: Seq = [
        partial(ac, out, t, f, f, 0, 0.24 * vel, 0.002, 0.3),
        partial(ac, out, t, f * 2.76, f * 2.76, 0, 0.06 * vel, 0.001, 0.1),
        burst(ac, out, noise(ac), t, 0.2 * vel, 0.001, 0.05, 'bandpass', 4200, 2, 0.31),
        partial(ac, out, t, 180, 60, 0.1, 0.3 * vel, 0.002, 0.18),
      ]
      if (crit) {
        for (const m of [1.5, 2, 2.5])
          srcs.push(partial(ac, out, t + 0.02, f * m, f * m, 0, 0.09 * vel, 0.002, 0.45, 'triangle'))
      }
      return srcs
    }

  /** 被击中：低沉电磁过载嗡鸣 + 两下尖锐护盾火花。 */
  const gotHitVoice: OneShotVoice = (ac, out, t, vel) => [
    partial(ac, out, t, 110, 48, 0.3, 0.3 * vel, 0.01, 0.42, 'sawtooth'),
    partial(ac, out, t, 55, 40, 0.35, 0.28 * vel, 0.01, 0.5),
    burst(ac, out, noise(ac), t, 0.3 * vel, 0.001, 0.1, 'highpass', 3800, 1, 0.53),
    burst(ac, out, noise(ac), t + 0.05, 0.18 * vel, 0.001, 0.07, 'highpass', 5200, 1, 0.71),
  ]

  /** 涡轮冲刺：220 → 880 Hz 上扬啸叫 + 带通扫频白噪声水浪。 */
  const boostVoice: OneShotVoice = (ac, out, t, vel) => {
    const srcs: Seq = [
      partial(ac, out, t, 220, 880, 0.45, 0.2 * vel, 0.05, 0.5, 'sawtooth'),
      partial(ac, out, t, 440, 1760, 0.45, 0.06 * vel, 0.05, 0.4),
    ]
    const n = ac.createBufferSource()
    n.buffer = noise(ac)
    n.loop = true
    const bp = ac.createBiquadFilter()
    bp.type = 'bandpass'
    bp.Q.value = 0.9
    bp.frequency.setValueAtTime(600, t)
    bp.frequency.exponentialRampToValueAtTime(2400, t + 0.5)
    const g = ac.createGain()
    env(g, t, 0.3 * vel, 0.06, 0.55)
    n.connect(bp).connect(g).connect(out)
    n.start(t, 0.29)
    n.stop(t + 0.68)
    done(n, [n, bp, g])
    srcs.push(n)
    return srcs
  }

  /** 超载巨炮：0.08 s 蓄能上扫 → 95 → 32 Hz Sub-Bass 雷鸣 + 金色和弦扫频。 */
  const overdriveVoice: OneShotVoice = (ac, out, t, vel) => {
    const srcs: Seq = [
      partial(ac, out, t, 200, 1600, 0.08, 0.16 * vel, 0.01, 0.1),
      partial(ac, out, t + 0.08, 95, 32, 0.6, 0.55 * vel, 0.005, 1.15),
      burst(ac, out, noise(ac), t + 0.08, 0.4 * vel, 0.004, 0.9, 'lowpass', 300, 0.7, 0.61),
    ]
    const chord = [523.25, 659.25, 783.99, 1046.5]
    for (const f of chord) srcs.push(partial(ac, out, t + 0.08, f, f * 2, 0.5, 0.09 * vel, 0.02, 0.8, 'triangle'))
    return srcs
  }

  /** 道具：core 充盈双音 / triple 金属上膛三连 / shield 晶莹展开和弦 / bounty 金币五音琶音。 */
  const pickupVoice =
    (kind: LaserPickupKind): OneShotVoice =>
    (ac, out, t, vel) => {
      const srcs: Seq = []
      const note = (at: number, f: number, peak: number, decay: number, type: OscillatorType = 'sine') => {
        srcs.push(partial(ac, out, at, f, f, 0, peak * vel, 0.003, decay, type))
      }
      if (kind === 'core') {
        note(t, 659.25, 0.2, 0.3)
        note(t + 0.09, 987.77, 0.22, 0.45)
        note(t + 0.09, 1975.53, 0.05, 0.2, 'triangle')
      } else if (kind === 'triple') {
        const steps = [880, 1108.73, 1318.5]
        for (let k = 0; k < steps.length; k++) {
          const at = t + 0.06 * k
          note(at, steps[k], 0.18, 0.12, 'square')
          srcs.push(partial(ac, out, at, steps[k] * 2.76, steps[k] * 2.76, 0, 0.05 * vel, 0.001, 0.06))
          srcs.push(burst(ac, out, noise(ac), at, 0.1 * vel, 0.001, 0.02, 'highpass', 4000, 1, k * 0.17))
        }
      } else if (kind === 'shield') {
        const chord = [783.99, 987.77, 1174.66, 1567.98]
        for (let k = 0; k < chord.length; k++) note(t + 0.05 * k, chord[k], 0.14, 0.7)
      } else {
        const arp = [1046.5, 1318.5, 1567.98, 2093, 2637.02]
        for (let k = 0; k < arp.length; k++) {
          const at = t + 0.07 * k
          note(at, arp[k], 0.16, 0.35)
          srcs.push(partial(ac, out, at, arp[k] * 2.76, arp[k] * 2.76, 0, 0.04 * vel, 0.001, 0.12))
        }
      }
      return srcs
    }

  /** 金盾反震：清脆晶盾震荡波 + 反推低频冲击。 */
  const shieldBreakVoice: OneShotVoice = (ac, out, t, vel) => [
    partial(ac, out, t, 1567.98, 1567.98, 0, 0.22 * vel, 0.002, 0.5),
    partial(ac, out, t, 2093, 2093, 0, 0.12 * vel, 0.002, 0.35),
    partial(ac, out, t, 1567.98 * 2.76, 1567.98 * 2.76, 0, 0.05 * vel, 0.001, 0.15),
    burst(ac, out, noise(ac), t, 0.2 * vel, 0.001, 0.2, 'bandpass', 3000, 3, 0.83),
    partial(ac, out, t + 0.03, 160, 50, 0.2, 0.35 * vel, 0.003, 0.3),
  ]

  /** 火山狂暴开启：带通噪声深处轰鸣 + 68 Hz 隆隆 + 两声警报铜号。 */
  const volcanoEruptVoice: OneShotVoice = (ac, out, t, vel) => {
    const srcs: Seq = []
    const n = ac.createBufferSource()
    n.buffer = noise(ac)
    n.loop = true
    const bp = ac.createBiquadFilter()
    bp.type = 'bandpass'
    bp.Q.value = 0.8
    bp.frequency.setValueAtTime(70, t)
    bp.frequency.exponentialRampToValueAtTime(160, t + 0.7)
    bp.frequency.exponentialRampToValueAtTime(90, t + 1.5)
    const g = ac.createGain()
    env(g, t, 0.45 * vel, 0.15, 1.4)
    n.connect(bp).connect(g).connect(out)
    n.start(t, 0.41)
    n.stop(t + 1.6)
    done(n, [n, bp, g])
    srcs.push(n)
    srcs.push(partial(ac, out, t, 68, 52, 1.2, 0.4 * vel, 0.08, 1.5))
    srcs.push(brass(ac, out, t + 0.25, 466.16, 0.16 * vel, 0.02, 0.32))
    srcs.push(brass(ac, out, t + 0.65, 622.25, 0.16 * vel, 0.02, 0.32))
    return srcs
  }

  /** 熔岩核心引爆：震天能量爆裂 + 连环电弧高频闪烁 + 铜管胜利三和弦。 */
  const volcanoKillVoice: OneShotVoice = (ac, out, t, vel) => {
    const srcs: Seq = [
      partial(ac, out, t, 120, 28, 0.7, 0.5 * vel, 0.004, 1.2),
      burst(ac, out, noise(ac), t, 0.45 * vel, 0.003, 0.8, 'lowpass', 900, 0.7, 0.97),
    ]
    for (let k = 0; k < 7; k++) {
      const jit = ((Math.imul(k + 3, 2654435761) >>> 0) / 4294967296 - 0.5) * 0.03
      const at = t + 0.12 + 0.09 * k + jit
      srcs.push(burst(ac, out, noise(ac), at, 0.1 * vel * (1 - k / 9), 0.001, 0.03, 'highpass', 4500, 1, k * 0.11))
      srcs.push(partial(ac, out, at, 2400 + k * 300, 4800 + k * 200, 0.04, 0.05 * vel, 0.001, 0.05))
    }
    const triad = [523.25, 659.25, 783.99]
    for (const f of triad) srcs.push(brass(ac, out, t + 0.55, f, 0.14 * vel, 0.02, 0.9))
    return srcs
  }

  /** 试炮信标：清脆试射激光 + 0.14 s 后远处火山共振铜钟（phase 定音高）。 */
  const beaconVoice =
    (phase: number): OneShotVoice =>
    (ac, out, t, vel) => {
      const f = BEACON_NOTES[clampIdx(phase, BEACON_NOTES.length - 1)]
      return [
        partial(ac, out, t, 1400, 500, 0.08, 0.18 * vel, 0.002, 0.1, 'square'),
        burst(ac, out, noise(ac), t, 0.1 * vel, 0.001, 0.04, 'highpass', 3500, 1, 0.19),
        partial(ac, out, t + 0.14, f, f, 0, 0.16 * vel, 0.004, 1.2),
        partial(ac, out, t + 0.14, f * 2.76, f * 2.76, 0, 0.04 * vel, 0.002, 0.5),
        partial(ac, out, t + 0.14, f * 0.5, f * 0.5, 0, 0.08 * vel, 0.004, 1.4),
      ]
    }

  /** 开箱：档位越高越盛大；legend 海洋铜钟 + 鎏金大三和弦琶音。 */
  const shopVoice =
    (rarity: LaserRarity): OneShotVoice =>
    (ac, out, t, vel) => {
      const srcs: Seq = []
      const note = (at: number, f: number, peak: number, decay: number, type: OscillatorType = 'sine') => {
        srcs.push(partial(ac, out, at, f, f, 0, peak * vel, 0.003, decay, type))
      }
      if (rarity === 'classic') {
        note(t, 659.25, 0.18, 0.3)
        note(t + 0.09, 880, 0.2, 0.45)
      } else if (rarity === 'rare') {
        const arp = [523.25, 659.25, 783.99]
        for (let k = 0; k < arp.length; k++) note(t + 0.08 * k, arp[k], 0.18, 0.5)
        note(t + 0.16, 1567.98, 0.05, 0.3, 'triangle')
      } else if (rarity === 'epic') {
        const arp = [523.25, 659.25, 783.99, 1046.5]
        for (let k = 0; k < arp.length; k++) {
          note(t + 0.07 * k, arp[k], 0.17, 0.7)
          srcs.push(partial(ac, out, t + 0.07 * k, arp[k] * 2, arp[k] * 2, 0, 0.04 * vel, 0.002, 0.3, 'triangle'))
        }
      } else {
        note(t, 261.63, 0.3, 1.6)
        srcs.push(partial(ac, out, t, 261.63 * 2.76, 261.63 * 2.76, 0, 0.08 * vel, 0.002, 0.7))
        note(t, 523.25, 0.12, 1.2)
        const arp = [523.25, 659.25, 783.99, 1046.5, 1318.5]
        for (let k = 0; k < arp.length; k++) {
          const at = t + 0.15 + 0.09 * k
          note(at, arp[k], 0.16, 0.8)
          srcs.push(partial(ac, out, at, arp[k] * 2.76, arp[k] * 2.76, 0, 0.04 * vel, 0.001, 0.25))
        }
      }
      return srcs
    }

  /** 凯旋：冠军 / 船长铜管四连音，2-3 名轻快欢呼和弦，其余柔和收尾。 */
  const victoryVoice =
    (rank: number, isCaptain: boolean): OneShotVoice =>
    (ac, out, t, vel) => {
      const srcs: Seq = []
      if (rank === 1 || isCaptain) {
        const fanfare = [392, 523.25, 659.25, 783.99]
        for (let k = 0; k < fanfare.length; k++)
          srcs.push(brass(ac, out, t + 0.16 * k, fanfare[k], 0.18 * vel, 0.02, k === 3 ? 0.9 : 0.3))
        srcs.push(partial(ac, out, t + 0.48, 1567.98, 1567.98, 0, 0.05 * vel, 0.02, 0.7, 'triangle'))
      } else if (rank === 2 || rank === 3) {
        const chords = [
          [523.25, 659.25, 783.99],
          [587.33, 739.99, 880],
        ]
        for (let c = 0; c < chords.length; c++) {
          for (const f of chords[c]) {
            srcs.push(partial(ac, out, t + 0.22 * c, f, f, 0, 0.11 * vel, 0.01, 0.5))
            srcs.push(partial(ac, out, t + 0.22 * c, f * 2, f * 2, 0, 0.03 * vel, 0.01, 0.25, 'triangle'))
          }
        }
      } else {
        srcs.push(partial(ac, out, t, 659.25, 659.25, 0, 0.14 * vel, 0.01, 0.6))
        srcs.push(partial(ac, out, t + 0.25, 523.25, 523.25, 0, 0.12 * vel, 0.01, 0.9))
      }
      return srcs
    }

  return {
    fire: (combo, triple, dist) => port.play(fireVoice(combo, triple), {dist, vel: 0.9}),
    hit: (combo, crit, mine) => port.play(hitVoice(combo, crit, mine), {vel: 0.85}),
    gotHit: () => port.play(gotHitVoice, {vel: 0.9}),
    boost: () => port.play(boostVoice, {vel: 0.9}),
    overdrive: () => port.play(overdriveVoice, {vel: 1}),
    pickup: kind => port.play(pickupVoice(kind), {vel: 0.85}),
    shieldBreak: () => port.play(shieldBreakVoice, {vel: 0.9}),
    volcanoErupt: () => port.play(volcanoEruptVoice, {vel: 1}),
    volcanoKill: () => port.play(volcanoKillVoice, {vel: 1}),
    beacon: phase => port.play(beaconVoice(phase), {vel: 0.85}),
    shopReveal: rarity => port.play(shopVoice(rarity), {vel: 0.85}),
    victory: (rank, isCaptain) => port.play(victoryVoice(rank, isCaptain), {vel: 0.9}),
    dispose() {
      port.dispose()
      noiseCache.clear()
    },
  }
}
