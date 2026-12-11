/**
 * 魔术城堡「三帽藏鸽」专属音效（L2 · WebAudio 合成，零素材）。show.ts 里的用法：
 * curtainRise 开幕 / candleLight 白鸽亮相扑翅 / cardFlip 每次换帽的掠风声 / cardLock 押帽 /
 * chargePulse 猜测最后 3 s 倒数 / reveal 揭帽（没中 N、猜中 SR、终场全中 UR + perfect）/
 * coinUpgrade 发券（gold 每轮、astral 全中加赏）/ hatTap 帽子落桌。
 * 全部走园区一次性音效口（park/audio/oneshot.ts）：不新建 AudioContext，静音 / 后台 / 手势前由端口统一管，
 * Node 环境（无共享 AudioContext）所有方法静默跳过、返回 0。
 */
import {createOneShotPort, type OneShotDeps, type OneShotVoice} from '../../audio/oneshot.ts'
import { PARK_SYNTH_NOISE } from '../../audio/park-out.ts'

/** 揭晓档：N 轻琶音，SR / SSR / UR 大竖琴 + 星铃（越高星铃越多），perfect 叠铜锣 + 掌声。 */
export type CardRarity = 'N' | 'SR' | 'SSR' | 'UR'

export interface CastleAudio {
  /** 开幕：低沉大提琴 / 暖弦乐五度和弦 + 绒幕微风噪音。 */
  curtainRise(): number
  /** 悬浮蜡烛逐排点燃：温暖玻璃铃 + 轻火星，音高随 index 微微上扬。 */
  candleLight(index: number): number
  /** 切牌：清脆纸牌拨动 + 轻微铜铃泛音。 */
  cardFlip(index: number): number
  /** 锁定秘术牌：机械怀表咔哒 + 暗金共鸣。 */
  cardLock(): number
  /** 星仪共振窗口升调脉冲：progress ∈ [0,1]。 */
  chargePulse(progress: number): number
  /** 揭牌高潮：N 轻快竖琴琶音；SR/SSR/UR + PERFECT 铜锣 + 七度大竖琴 + 星铃 + 掌声。 */
  reveal(rarity: CardRarity, perfect: boolean): number
  /** 消费升舱：双金币落盘 + 皇家号角短音。 */
  coinUpgrade(tier: 'gold' | 'astral'): number
  /** 场外敲礼帽：木桌轻叩 + 魔法叮咚。 */
  hatTap(): number
  dispose(): void
}

type Seq = AudioScheduledSourceNode[]

const clamp01 = (v: number) => Math.max(0, Math.min(1, Number.isFinite(v) ? v : 0))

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

const noiseCache = new WeakMap<BaseAudioContext, AudioBuffer>()
/** 2 s 粉噪（确定性种子，每个 ctx 一份）：绒幕微风 / 火星 / 纸牌 / 掌声共用。 */
function pinkNoise(ac: BaseAudioContext): AudioBuffer {
  let b = noiseCache.get(ac)
  if (b) return b
  const n = Math.floor(ac.sampleRate * 2)
  b = ac.createBuffer(1, n, ac.sampleRate)
  const d = b.getChannelData(0)
  let s = 0xca571e
  let p0 = 0
  let p1 = 0
  let p2 = 0
  for (let i = 0; i < n; i++) {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    const w = ((s / 4294967296) * 2 - 1) * PARK_SYNTH_NOISE
    p0 = 0.997 * p0 + w * 0.029
    p1 = 0.985 * p1 + w * 0.084
    p2 = 0.95 * p2 + w * 0.153
    d[i] = (p0 + p1 + p2 + w * 0.18) * 0.9
  }
  noiseCache.set(ac, b)
  return b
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

/** 噪声短包：type 滤波，freq / q。 */
function burst(
  ac: BaseAudioContext,
  out: AudioNode,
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
  s.buffer = pinkNoise(ac)
  const f = ac.createBiquadFilter()
  f.type = type
  f.frequency.value = freq
  f.Q.value = q
  const g = ac.createGain()
  env(g, t, peak, attack, decay)
  s.connect(f).connect(g).connect(out)
  s.start(t, offset % 1.5)
  s.stop(t + attack + decay + 0.03)
  done(s, [s, f, g])
  return s
}

/** 玻璃铃 / 铜铃：基音 + 2.76 倍不谐和泛音 + 高八度微光。 */
function bell(ac: BaseAudioContext, out: AudioNode, t: number, f: number, peak: number, decay: number): Seq {
  return [
    partial(ac, out, t, f, f, 0, peak, 0.002, decay),
    partial(ac, out, t, f * 2.76, f * 2.76, 0, peak * 0.25, 0.001, decay * 0.4),
    partial(ac, out, t, f * 2, f * 2, 0, peak * 0.18, 0.002, decay * 0.6, 'triangle'),
  ]
}

/** 开幕：C2/G2/C3 五度暖弦（锯齿过低通，慢起音）+ 绒幕低通微风渐起渐落。 */
const curtainVoice: OneShotVoice = (ac, out, t, vel) => {
  const srcs: Seq = []
  const lp = ac.createBiquadFilter()
  lp.type = 'lowpass'
  lp.frequency.setValueAtTime(320, t)
  lp.frequency.linearRampToValueAtTime(900, t + 1.2)
  lp.Q.value = 0.6
  lp.connect(out)
  for (const [f, a] of [
    [65.41, 0.22],
    [98, 0.16],
    [130.81, 0.14],
  ] as const) {
    const o = ac.createOscillator()
    o.type = 'sawtooth'
    o.frequency.value = f
    const g = ac.createGain()
    env(g, t, a * vel, 0.45, 1.9)
    o.connect(g).connect(lp)
    o.start(t)
    o.stop(t + 2.5)
    done(o, [o, g])
    srcs.push(o)
  }
  const n = ac.createBufferSource()
  n.buffer = pinkNoise(ac)
  n.loop = true
  const bp = ac.createBiquadFilter()
  bp.type = 'bandpass'
  bp.frequency.setValueAtTime(420, t)
  bp.frequency.linearRampToValueAtTime(1100, t + 1.4)
  bp.Q.value = 0.5
  const ng = ac.createGain()
  env(ng, t, 0.16 * vel, 0.6, 1.6)
  n.connect(bp).connect(ng).connect(out)
  n.start(t, 0.21)
  n.stop(t + 2.3)
  done(n, [n, bp, ng])
  srcs.push(n)
  done(srcs[0], [lp])
  return srcs
}

/** 点烛：玻璃铃音高随排数微升（每排 +半音的 1/4，封顶 12 排）+ 一撮高通火星。 */
const candleVoice =
  (index: number): OneShotVoice =>
  (ac, out, t, vel) => {
    const i = Math.max(0, Math.min(12, Math.floor(Number.isFinite(index) ? index : 0)))
    const f = 880 * 2 ** (i / 24)
    const srcs: Seq = bell(ac, out, t, f, 0.2 * vel, 0.7)
    srcs.push(burst(ac, out, t + 0.01, 0.08 * vel, 0.002, 0.06, 'highpass', 5200, 0.8, i * 0.13))
    return srcs
  }

/** 切牌：短促带通纸牌拨动 + 轻微铜铃泛音（音高随 index 微动）。 */
const flipVoice =
  (index: number): OneShotVoice =>
  (ac, out, t, vel) => {
    const i = Math.max(0, Math.floor(Number.isFinite(index) ? index : 0)) % 8
    const srcs: Seq = [
      burst(ac, out, t, 0.3 * vel, 0.001, 0.03, 'bandpass', 2600 + i * 90, 1.2, i * 0.07),
      partial(ac, out, t, 1900 + i * 60, 1500 + i * 60, 0.02, 0.05 * vel, 0.001, 0.04),
    ]
    srcs.push(...bell(ac, out, t + 0.015, 1567.98 + i * 40, 0.05 * vel, 0.22))
    return srcs
  }

/** 锁定：两下怀表机械咔哒 + 低沉暗金共鸣铃。 */
const lockVoice: OneShotVoice = (ac, out, t, vel) => {
  const srcs: Seq = [
    burst(ac, out, t, 0.32 * vel, 0.001, 0.014, 'bandpass', 2100, 1.4, 0.05),
    partial(ac, out, t, 240, 110, 0.03, 0.16 * vel, 0.001, 0.06),
    burst(ac, out, t + 0.09, 0.24 * vel, 0.001, 0.018, 'bandpass', 1600, 1.4, 0.31),
    partial(ac, out, t + 0.09, 180, 90, 0.04, 0.14 * vel, 0.001, 0.08),
  ]
  srcs.push(...bell(ac, out, t + 0.1, 523.25, 0.12 * vel, 0.9))
  srcs.push(partial(ac, out, t + 0.1, 130.81, 130.81, 0, 0.08 * vel, 0.01, 0.8, 'triangle'))
  return srcs
}

/** 共振脉冲：300 → 1200 Hz 随 progress 升调的短促双分音脉冲。 */
const pulseVoice =
  (progress: number): OneShotVoice =>
  (ac, out, t, vel) => {
    const p = clamp01(progress)
    const f = 300 + 900 * p
    return [
      partial(ac, out, t, f, f * 1.12, 0.09, (0.1 + 0.1 * p) * vel, 0.004, 0.14, 'triangle'),
      partial(ac, out, t, f * 2, f * 2.24, 0.09, 0.04 * vel, 0.003, 0.08),
    ]
  }

/** 竖琴琶音：一串快速上行拨弦（基音 + 柔三角泛音）。 */
function harp(
  ac: BaseAudioContext,
  out: AudioNode,
  t: number,
  notes: readonly number[],
  step: number,
  peak: number,
  vel: number,
): Seq {
  const srcs: Seq = []
  for (let k = 0; k < notes.length; k++) {
    const at = t + step * k
    const f = notes[k]
    srcs.push(partial(ac, out, at, f, f, 0, peak * vel, 0.003, 0.55))
    srcs.push(partial(ac, out, at, f * 2, f * 2, 0, peak * 0.22 * vel, 0.002, 0.25, 'triangle'))
  }
  return srcs
}

const HARP_LIGHT = [523.25, 659.25, 783.99, 1046.5] as const
/** 七度大竖琴上行：C5 D5 E5 G5 A5 B5 C6 E6。 */
const HARP_GRAND = [523.25, 587.33, 659.25, 783.99, 880, 987.77, 1046.5, 1318.51] as const

/** 揭牌：N 轻快琶音；SR+ 加长琶音 + 星铃；SR+ 且 PERFECT 再叠铜锣定音 + 掌声噪声包络。 */
const revealVoice =
  (rarity: CardRarity, perfect: boolean): OneShotVoice =>
  (ac, out, t, vel) => {
    const srcs: Seq = []
    const grand = rarity !== 'N'
    if (!grand) {
      srcs.push(...harp(ac, out, t, HARP_LIGHT, 0.07, 0.18, vel))
      return srcs
    }
    const epic = perfect
    if (epic) {
      // 深沉铜锣：低频下潜 + 两层不谐和泛音，长衰。
      srcs.push(partial(ac, out, t, 98, 62, 0.7, 0.4 * vel, 0.008, 1.8))
      srcs.push(partial(ac, out, t, 98 * 1.51, 98 * 1.48, 0.7, 0.14 * vel, 0.01, 1.4, 'triangle'))
      srcs.push(partial(ac, out, t, 98 * 2.73, 98 * 2.7, 0.6, 0.07 * vel, 0.01, 1.0))
      srcs.push(burst(ac, out, t, 0.14 * vel, 0.004, 0.5, 'lowpass', 900, 0.7, 0.63))
    }
    const at = epic ? t + 0.18 : t
    srcs.push(...harp(ac, out, at, HARP_GRAND, epic ? 0.075 : 0.06, epic ? 0.2 : 0.15, vel))
    // 金箔微粒高频星铃：渐稀的一串高音叮。
    const stars = rarity === 'UR' ? 9 : rarity === 'SSR' ? 7 : 5
    for (let k = 0; k < stars; k++) {
      const u = (k + 1) / (stars + 1)
      const f = 2093 * 2 ** ((k % 5) / 12)
      srcs.push(partial(ac, out, at + 0.25 + 0.9 * u * u, f, f, 0, 0.06 * vel * (1 - u * 0.6), 0.001, 0.3))
    }
    if (epic) {
      // 柔化剧场掌声：带通粉噪双层，慢起慢落。
      for (const [freq, peak, attack, decay, off] of [
        [1400, 0.16, 0.18, 1.3, 0.4],
        [2600, 0.08, 0.25, 1.1, 1.1],
      ] as const) {
        const n = ac.createBufferSource()
        n.buffer = pinkNoise(ac)
        n.loop = true
        const bp = ac.createBiquadFilter()
        bp.type = 'bandpass'
        bp.frequency.value = freq
        bp.Q.value = 0.6
        const g = ac.createGain()
        env(g, t + 0.3, peak * vel, attack, decay)
        n.connect(bp).connect(g).connect(out)
        n.start(t + 0.3, off)
        n.stop(t + 0.3 + attack + decay + 0.05)
        done(n, [n, bp, g])
        srcs.push(n)
      }
    }
    return srcs
  }

/** 升舱：双金币落盘（清脆金属双音）+ 皇家号角短音；astral 号角多扬一度。 */
const upgradeVoice =
  (tier: 'gold' | 'astral'): OneShotVoice =>
  (ac, out, t, vel) => {
    const srcs: Seq = [...bell(ac, out, t, 1318.5, 0.2 * vel, 0.3), ...bell(ac, out, t + 0.07, 1760, 0.16 * vel, 0.35)]
    const lp = ac.createBiquadFilter()
    lp.type = 'lowpass'
    lp.frequency.value = 1800
    lp.Q.value = 0.7
    lp.connect(out)
    const motif =
      tier === 'astral'
        ? ([
            [392, 0],
            [523.25, 0.14],
            [659.25, 0.28],
          ] as const)
        : ([
            [392, 0],
            [523.25, 0.14],
          ] as const)
    for (let k = 0; k < motif.length; k++) {
      const [f, dt] = motif[k]
      const o = ac.createOscillator()
      o.type = 'sawtooth'
      o.frequency.value = f
      const g = ac.createGain()
      env(g, t + 0.16 + dt, 0.12 * vel, 0.02, k === motif.length - 1 ? 0.5 : 0.16)
      o.connect(g).connect(lp)
      o.start(t + 0.16 + dt)
      o.stop(t + 0.16 + dt + 0.6)
      done(o, [o, g])
      srcs.push(o)
    }
    done(srcs[0], [lp])
    return srcs
  }

/** 敲礼帽：木桌轻叩（低通噪声 + 短木音）+ 魔法叮咚两声高音铃。 */
const hatVoice: OneShotVoice = (ac, out, t, vel) => {
  const srcs: Seq = [
    burst(ac, out, t, 0.26 * vel, 0.001, 0.035, 'lowpass', 620, 0.8, 0.09),
    partial(ac, out, t, 150, 95, 0.03, 0.16 * vel, 0.001, 0.07),
  ]
  srcs.push(...bell(ac, out, t + 0.08, 1318.5, 0.12 * vel, 0.4))
  srcs.push(...bell(ac, out, t + 0.2, 1046.5, 0.1 * vel, 0.5))
  return srcs
}

export function createCastleAudio(deps: OneShotDeps = {}): CastleAudio {
  const port = createOneShotPort(deps)
  return {
    curtainRise: () => port.play(curtainVoice, {vel: 0.9}),
    candleLight: index => port.play(candleVoice(index), {vel: 0.75}),
    cardFlip: index => port.play(flipVoice(index), {vel: 0.8}),
    cardLock: () => port.play(lockVoice, {vel: 0.85}),
    chargePulse: progress => port.play(pulseVoice(progress), {vel: 0.7}),
    reveal: (rarity, perfect) => port.play(revealVoice(rarity, perfect), {vel: rarity === 'N' ? 0.8 : 1}),
    coinUpgrade: tier => port.play(upgradeVoice(tier), {vel: 0.85}),
    hatTap: () => port.play(hatVoice, {vel: 0.8}),
    dispose: () => port.dispose(),
  }
}
