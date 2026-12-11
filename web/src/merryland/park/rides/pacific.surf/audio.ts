/**
 * 飞艇冲浪电影级程序化声景（L2 · WebAudio 合成，零素材）：链条爬坡 / 火山苏醒 / 完美起航铜锣 /
 * 巨浪砸池 / 五声编钟拾珠 / 涡流破风 / 涡轮点燃 / 翡翠捞网 / FEVER 号角 / 凯旋礼花 / 票根盖印 / 消费与盲盒。
 * 全部一次性音效走园区一次性音效口（park/audio/oneshot.ts）：共享 AudioContext 不新建不关闭，
 * 静音 / 后台 / 手势前 / ctx 非 running 全由端口统一拦截。白噪缓冲按 ctx 缓存，零重复分配。
 */
import {createOneShotPort, type OneShotDeps, type OneShotVoice} from '../../audio/oneshot.ts'
import { PARK_SYNTH_NOISE } from '../../audio/park-out.ts'

/** 拾珠五声宫商角徵羽升调（Hz）：C5 D5 E5 G5 A5 C6 D6 E6 G6，随 combo 递升、封顶。 */
export const PEARL_SCALE = [523.25, 587.33, 659.25, 783.99, 880, 1046.5, 1174.66, 1318.51, 1567.98] as const

/** 巨浪砸池听距：岸边远听也闻其声，满响半径从水池算。 */
export const SPLASH_HEAR = {refM: 10, radiusM: 90} as const

export type PearlRarity = 'normal' | 'gold' | 'relic'
export type SealGrade = 'SSS' | 'SS' | 'S' | 'A' | 'B'

export interface SurfAudio {
  /** 链条爬坡机械咔哒：progress 0..1 音高微升、紧迫感渐强。 */
  chainTick(progress: number): number
  /** 火山顶苏醒低沉隆隆：带通噪声 + 55→38 Hz 低频扫频。 */
  volcanoRumble(intensity: number): number
  /** 完美起航：铜锣金属泛音群 + 气浪爆鸣 + 上扬和弦。 */
  perfectDrop(): number
  /** 15 米巨浪砸入水池：Sub-Bass 撞击 + 1.2 s 宽频滚涌；dist = 听者到水池距离（米）。 */
  splashdown(power?: number, dist?: number): number
  /** 拾珠编钟：combo 步进五声音阶；gold 叠双倍高频泛音、relic 叠三连璀璨琶音。 */
  pearlPickup(combo: number, rarity: PearlRarity): number
  /** 穿过涡流加速环：清亮上行带通破风 + 振翅双音。 */
  ringBoost(combo: number): number
  /** 点燃船尾双涡轮：澎湃低频推动 + 高频气嘶冲刺。 */
  turboIgnite(): number
  /** F 键翡翠水波捞网：空挥清爽拨水；命中险捞水波脆响 + 亮金高音叮。 */
  waveGrab(hit: boolean): number
  /** FEVER 狂潮金身：激昂五声上行号角琶音。 */
  feverStart(): number
  /** 凯旋水门礼花齐鸣：上升烟花哨 + 爆裂 + 暖和弦；royal 更绚丽。 */
  archFinale(royal: boolean): number
  /** 结算票根盖印：厚重低频「咚」，S 级以上叠凯旋音阶。 */
  stampSeal(grade: SealGrade): number
  /** 消费叮响。 */
  coinSpend(): number
  /** 开盲盒璀璨音效；SSR 更辉煌。 */
  gachaReveal(isSSR: boolean): number
  /** 摸冲浪板清脆竹木叮咚。 */
  boardTouch(): number
  dispose(): void
}

type Seq = AudioScheduledSourceNode[]

const clamp01 = (v: number): number => Math.max(0, Math.min(1, v))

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
/** 2 s 白噪（每个 ctx 一份，确定性种子）：浪声 / 轰鸣 / 气嘶 / 噼啪共用。 */
function whiteNoise(ac: BaseAudioContext): AudioBuffer {
  let b = noiseCache.get(ac)
  if (b) return b
  const n = Math.floor(ac.sampleRate * 2)
  b = ac.createBuffer(1, n, ac.sampleRate)
  const d = b.getChannelData(0)
  let s = 0x5eed5a1f
  for (let i = 0; i < n; i++) {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    d[i] = ((s / 4294967296) * 2 - 1) * PARK_SYNTH_NOISE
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
  s.buffer = whiteNoise(ac)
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

/** 宽频噪声滚涌：低通 / 带通从 f0 扫到 f1，dur 秒。 */
function swell(
  ac: BaseAudioContext,
  out: AudioNode,
  t: number,
  peak: number,
  attack: number,
  dur: number,
  type: BiquadFilterType,
  f0: number,
  f1: number,
  q: number,
  offset: number,
): AudioBufferSourceNode {
  const s = ac.createBufferSource()
  s.buffer = whiteNoise(ac)
  s.loop = true
  const f = ac.createBiquadFilter()
  f.type = type
  f.Q.value = q
  f.frequency.setValueAtTime(f0, t)
  f.frequency.exponentialRampToValueAtTime(f1, t + dur)
  const g = ac.createGain()
  env(g, t, peak, attack, dur)
  s.connect(f).connect(g).connect(out)
  s.start(t, offset % 1.5)
  s.stop(t + attack + dur + 0.05)
  done(s, [s, f, g])
  return s
}

/** 链条咔哒：低通短脉冲 + 金属轻击，progress 越高越尖越紧。 */
const chainTickVoice =
  (progress: number): OneShotVoice =>
  (ac, out, t, vel) => {
    const p = clamp01(progress)
    const f = 620 + 520 * p
    return [
      burst(ac, out, t, (0.24 + 0.18 * p) * vel, 0.001, 0.028, 'lowpass', f, 1.2, 0.13),
      partial(ac, out, t, f * 1.7, f * 1.25, 0.02, 0.06 * vel, 0.001, 0.03, 'square'),
    ]
  }

/** 火山苏醒：带通噪声隆隆 + 55→38 Hz 正弦下潜。 */
const volcanoVoice: OneShotVoice = (ac, out, t, vel) => [
  swell(ac, out, t, 0.42 * vel, 0.09, 1.15, 'bandpass', 150, 62, 0.8, 0.31),
  partial(ac, out, t, 55, 38, 0.9, 0.4 * vel, 0.06, 1.2),
  partial(ac, out, t + 0.12, 82, 50, 0.7, 0.12 * vel, 0.08, 0.9, 'triangle'),
]

/** 完美起航：铜锣不谐和泛音群 + 气浪爆鸣 + C 大调上扬和弦。 */
const perfectDropVoice: OneShotVoice = (ac, out, t, vel) => {
  const srcs: Seq = []
  const base = 185
  for (const [r, a] of [
    [1, 0.3],
    [1.52, 0.16],
    [2.13, 0.1],
    [2.94, 0.06],
    [3.76, 0.035],
  ] as const)
    srcs.push(partial(ac, out, t, base * r, base * r * 0.985, 1.2, a * vel, 0.004, 1.35))
  srcs.push(swell(ac, out, t, 0.3 * vel, 0.008, 0.5, 'bandpass', 700, 2400, 0.9, 0.57))
  const chord = [523.25, 659.25, 783.99]
  for (let k = 0; k < chord.length; k++)
    srcs.push(partial(ac, out, t + 0.06 * (k + 1), chord[k]!, chord[k]!, 0, 0.13 * vel, 0.006, 0.5, 'triangle'))
  return srcs
}

/** 巨浪砸池：浑厚 Sub-Bass 撞击 + 1.2 s 宽频白噪低通扫频滚涌 + 碎浪嘶声。 */
const splashVoice: OneShotVoice = (ac, out, t, vel) => [
  partial(ac, out, t, 76, 28, 0.4, 0.55 * vel, 0.006, 0.72),
  swell(ac, out, t, 0.42 * vel, 0.012, 1.18, 'lowpass', 2600 + 1600 * vel, 240, 0.6, 0.71),
  burst(ac, out, t + 0.03, 0.14 * vel, 0.004, 0.22, 'highpass', 2100, 0.7, 0.97),
]

/** 拾珠编钟：五声基音 + 三角泛音；gold 叠双倍高频泛音，relic 叠三连璀璨琶音。 */
const pearlVoice =
  (combo: number, rarity: PearlRarity): OneShotVoice =>
  (ac, out, t, vel) => {
    const idx = Math.max(0, Math.min(PEARL_SCALE.length - 1, Math.floor(combo)))
    const f = PEARL_SCALE[idx]!
    const srcs: Seq = [
      partial(ac, out, t, f, f, 0, 0.27 * vel, 0.004, 0.7),
      partial(ac, out, t, f * 2, f * 2, 0, 0.08 * vel, 0.003, 0.34, 'triangle'),
      partial(ac, out, t, f * 3.01, f * 3.01, 0, 0.03 * vel, 0.002, 0.14),
    ]
    if (rarity === 'gold') {
      srcs.push(partial(ac, out, t, f * 4, f * 4, 0, 0.06 * vel, 0.002, 0.26))
      srcs.push(partial(ac, out, t, f * 6.02, f * 6.02, 0, 0.035 * vel, 0.002, 0.18))
    }
    if (rarity === 'relic') {
      const steps = [2, 2.5, 3]
      for (let k = 0; k < steps.length; k++)
        srcs.push(partial(ac, out, t + 0.065 * (k + 1), f * steps[k]!, f * steps[k]!, 0, 0.08 * vel, 0.002, 0.32))
    }
    return srcs
  }

/** 涡流加速环：上行带通破风 + 随 combo 递升的振翅双音。 */
const ringBoostVoice =
  (combo: number): OneShotVoice =>
  (ac, out, t, vel) => {
    const idx = Math.max(0, Math.min(PEARL_SCALE.length - 1, Math.floor(combo)))
    const f = PEARL_SCALE[idx]! * 0.5
    const s = swell(ac, out, t, 0.3 * vel, 0.02, 0.42, 'bandpass', 480, 3400, 1.1, 0.43)
    return [
      s,
      partial(ac, out, t + 0.04, f, f * 1.5, 0.16, 0.14 * vel, 0.01, 0.3, 'triangle'),
      partial(ac, out, t + 0.1, f * 1.5, f * 2, 0.16, 0.1 * vel, 0.01, 0.28, 'triangle'),
    ]
  }

/** 双涡轮点燃：低频锯齿推动 + 高频气嘶冲刺。 */
const turboVoice: OneShotVoice = (ac, out, t, vel) => {
  const srcs: Seq = []
  const o = ac.createOscillator()
  o.type = 'sawtooth'
  o.frequency.setValueAtTime(55, t)
  o.frequency.exponentialRampToValueAtTime(118, t + 0.45)
  const lp = ac.createBiquadFilter()
  lp.type = 'lowpass'
  lp.frequency.value = 320
  lp.Q.value = 0.8
  const g = ac.createGain()
  env(g, t, 0.36 * vel, 0.03, 0.62)
  o.connect(lp).connect(g).connect(out)
  o.start(t)
  o.stop(t + 0.72)
  done(o, [o, g, lp])
  srcs.push(o)
  srcs.push(swell(ac, out, t + 0.05, 0.18 * vel, 0.05, 0.55, 'highpass', 2400, 5400, 0.7, 1.13))
  srcs.push(partial(ac, out, t, 42, 60, 0.3, 0.24 * vel, 0.02, 0.5))
  return srcs
}

/** 翡翠捞网：空挥清爽拨水；命中叠亮金双叮。 */
const waveGrabVoice =
  (hit: boolean): OneShotVoice =>
  (ac, out, t, vel) => {
    const srcs: Seq = [swell(ac, out, t, 0.24 * vel, 0.006, 0.16, 'bandpass', 900, 1900, 0.8, 0.19)]
    if (hit) {
      srcs.push(partial(ac, out, t + 0.03, 1567.98, 1567.98, 0, 0.16 * vel, 0.002, 0.3))
      srcs.push(partial(ac, out, t + 0.09, 2093, 2093, 0, 0.12 * vel, 0.002, 0.34))
      srcs.push(partial(ac, out, t + 0.03, 1567.98 * 2.76, 1567.98 * 2.76, 0, 0.035 * vel, 0.001, 0.12))
    }
    return srcs
  }

/** FEVER 号角：五声上行锯齿琶音过低通，收尾叠八度亮音。 */
const feverVoice: OneShotVoice = (ac, out, t, vel) => {
  const srcs: Seq = []
  const lp = ac.createBiquadFilter()
  lp.type = 'lowpass'
  lp.frequency.value = 2400
  lp.Q.value = 0.7
  lp.connect(out)
  const notes = [523.25, 659.25, 783.99, 1046.5, 1318.51]
  for (let k = 0; k < notes.length; k++) {
    const at = t + 0.07 * k
    const o = ac.createOscillator()
    o.type = 'sawtooth'
    o.frequency.value = notes[k]!
    const g = ac.createGain()
    env(g, at, 0.15 * vel, 0.012, 0.32)
    o.connect(g).connect(lp)
    o.start(at)
    o.stop(at + 0.4)
    done(o, [o, g])
    srcs.push(o)
  }
  srcs.push(partial(ac, out, t + 0.36, 1567.98, 1567.98, 0, 0.1 * vel, 0.006, 0.5))
  done(srcs[0]!, [lp])
  return srcs
}

/** 凯旋礼花：上升哨声 + 渐稀爆裂 + 暖和弦；royal 加三连星辰与更密礼花。 */
const finaleVoice =
  (royal: boolean): OneShotVoice =>
  (ac, out, t, vel) => {
    const srcs: Seq = [partial(ac, out, t, 620, 1900, 0.5, 0.11 * vel, 0.02, 0.52)]
    const count = royal ? 7 : 4
    for (let k = 0; k < count; k++) {
      const u = (k + 1) / (count + 1)
      srcs.push(
        burst(
          ac,
          out,
          t + 0.42 + 0.9 * u * u,
          0.14 * vel * (1 - u * 0.6),
          0.001,
          0.05,
          'highpass',
          3000,
          0.8,
          k * 0.061,
        ),
      )
    }
    for (const f of [523.25, 659.25, 783.99])
      srcs.push(partial(ac, out, t + 0.45, f, f, 0, 0.11 * vel, 0.02, 0.85, 'triangle'))
    if (royal) {
      const stars = [1567.98, 2093, 2637.02]
      for (let k = 0; k < stars.length; k++)
        srcs.push(partial(ac, out, t + 0.55 + 0.08 * k, stars[k]!, stars[k]!, 0, 0.07 * vel, 0.002, 0.4))
    }
    return srcs
  }

/** 票根盖印：低频印章落纸「咚」+ 纸面轻拍；S 级以上叠凯旋音阶（越高越长）。 */
const sealVoice =
  (grade: SealGrade): OneShotVoice =>
  (ac, out, t, vel) => {
    const srcs: Seq = [
      partial(ac, out, t, 95, 42, 0.09, 0.5 * vel, 0.003, 0.3),
      burst(ac, out, t, 0.18 * vel, 0.001, 0.05, 'lowpass', 1200, 0.8, 0.83),
    ]
    const steps = grade === 'SSS' ? 5 : grade === 'SS' ? 4 : grade === 'S' ? 3 : 0
    const notes = [783.99, 1046.5, 1318.51, 1567.98, 2093]
    for (let k = 0; k < steps; k++)
      srcs.push(partial(ac, out, t + 0.14 + 0.09 * k, notes[k]!, notes[k]!, 0, 0.12 * vel, 0.004, 0.42, 'triangle'))
    return srcs
  }

/** 消费叮响：黄铜双音。 */
const coinSpendVoice: OneShotVoice = (ac, out, t, vel) => [
  partial(ac, out, t, 1318.5, 1318.5, 0, 0.18 * vel, 0.002, 0.28),
  partial(ac, out, t, 1318.5 * 2.76, 1318.5 * 2.76, 0, 0.045 * vel, 0.001, 0.12),
  partial(ac, out, t + 0.055, 1760, 1760, 0, 0.14 * vel, 0.002, 0.32),
]

/** 开盲盒：璀璨上行琶音；SSR 加高层星辰与低频衬底。 */
const gachaVoice =
  (isSSR: boolean): OneShotVoice =>
  (ac, out, t, vel) => {
    const srcs: Seq = []
    const notes = isSSR ? [1046.5, 1318.51, 1567.98, 2093, 2637.02] : [1046.5, 1318.51, 1567.98]
    for (let k = 0; k < notes.length; k++) {
      const at = t + 0.07 * k
      srcs.push(partial(ac, out, at, notes[k]!, notes[k]!, 0, 0.14 * vel, 0.003, 0.42))
      srcs.push(partial(ac, out, at, notes[k]! * 2, notes[k]! * 2, 0, 0.035 * vel, 0.002, 0.18, 'triangle'))
    }
    if (isSSR) srcs.push(partial(ac, out, t, 130.81, 261.63, 0.4, 0.14 * vel, 0.03, 0.7))
    return srcs
  }

/** 摸冲浪板：竹木两声清脆叮咚。 */
const boardTouchVoice: OneShotVoice = (ac, out, t, vel) => [
  burst(ac, out, t, 0.26 * vel, 0.001, 0.04, 'bandpass', 1150, 2.2, 0.29),
  partial(ac, out, t, 880, 860, 0.03, 0.12 * vel, 0.001, 0.09),
  burst(ac, out, t + 0.09, 0.2 * vel, 0.001, 0.045, 'bandpass', 1520, 2.2, 0.67),
  partial(ac, out, t + 0.09, 1174.66, 1150, 0.03, 0.1 * vel, 0.001, 0.11),
]

export function createSurfAudio(deps: OneShotDeps = {}): SurfAudio {
  const port = createOneShotPort(deps)
  return {
    chainTick: progress => port.play(chainTickVoice(progress), {vel: 0.55 + 0.4 * clamp01(progress)}),
    volcanoRumble: intensity => port.play(volcanoVoice, {vel: 0.35 + 0.65 * clamp01(intensity)}),
    perfectDrop: () => port.play(perfectDropVoice, {vel: 0.95}),
    splashdown: (power = 1, dist) => port.play(splashVoice, {dist, vel: clamp01(power), ...SPLASH_HEAR}),
    pearlPickup: (combo, rarity) => port.play(pearlVoice(combo, rarity), {vel: 0.85}),
    ringBoost: combo => port.play(ringBoostVoice(combo), {vel: 0.85}),
    turboIgnite: () => port.play(turboVoice, {vel: 0.9}),
    waveGrab: hit => port.play(waveGrabVoice(hit), {vel: hit ? 0.9 : 0.7}),
    feverStart: () => port.play(feverVoice, {vel: 0.95}),
    archFinale: royal => port.play(finaleVoice(royal), {vel: royal ? 1 : 0.85}),
    stampSeal: grade => port.play(sealVoice(grade), {vel: 0.9}),
    coinSpend: () => port.play(coinSpendVoice, {vel: 0.8}),
    gachaReveal: isSSR => port.play(gachaVoice(isSSR), {vel: isSSR ? 1 : 0.85}),
    boardTouch: () => port.play(boardTouchVoice, {vel: 0.8}),
    dispose: () => port.dispose(),
  }
}
