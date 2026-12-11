/**
 * 高空飞翔专属音效（L1 · WebAudio 合成，零素材）。12-10 重做后乘坐只用：开转电铃 / 吊链哗啦 / 快门 / 奖券到账，
 * 外加随高度起伏的高空风声 + 随转速爬升的塔心电机嗡声（setWind 第三参）。穿环 / 振翼 / 烟花 / 铜币几种是旧 V3 玩法的，
 * 现在没人调，留着等总调度清理（本会话不删文件）。一次性音效走园区一次性音效口（park/audio/oneshot.ts），
 * 静音 / 后台 / 手势前 / 共享 AudioContext 全由端口统一管；风声循环也只在同一套门禁全过时才惰性建立。
 */
import {existingCityAudio} from '../../../../city-audio.ts'
import {createOneShotPort, type OneShotDeps, type OneShotVoice} from '../../audio/oneshot.ts'
import {PARK_SYNTH_NOISE, parkSfxOut} from '../../audio/park-out.ts'

/** 穿环五声音阶（Hz）：C5 D5 E5 G5 A5 C6 D6 E6，随 combo 递升、封顶。 */
export const RING_SCALE = [523.25, 587.33, 659.25, 783.99, 880, 1046.5, 1174.66, 1318.51] as const

/** 高空烟花听距：炸点在高空，满响半径从炸点算，最远听距盖住整个可见距离。 */
export const FIREWORK_HEAR = {refM: 28, radiusM: 240} as const

export type RingKind = 'gold' | 'boost' | 'wish'

export interface FlyingAudio {
  /** 穿环一下：combo 递升音阶；wish 叠三连璀璨星辰琶音。返回实际播放增益（0 = 没出声）。 */
  ringHit(combo: number, kind: RingKind): number
  /** 高空振翼音爆：带通扫频风浪 + 暖铜五度双音冲击。 */
  boostFlare(): number
  /** 高空烟花爆裂：低频下潜轰鸣 + 滤波噪声碎星；dist = 听者到炸点直线距离（米）。 */
  fireworkBurst(tier: 1 | 2 | 3, dist?: number): number
  /** 复古机械相机快门「咔嚓」。 */
  shutter(): number
  /** 复古黄铜币清脆叮当双音（花钱）。 */
  coinSpend(): number
  /** 奖券到账三连扬音。 */
  coinReward(): number
  /** 开转电铃（12-10 重做）：老游乐场那种「叮铃铃——」一声长铃，约 1.5 s。 */
  bell(): number
  /** 吊链哗啦（起转 / 落座）：一串细碎金属碰撞。 */
  chains(): number
  /**
   * 乘坐底噪：intensity ∈ [0,1] 高空风声；hum ∈ [0,1] 塔心电机低频嗡声（随转速）。
   * active=false / 静音 / 后台时平滑淡出。
   */
  setWind(intensity: number, active: boolean, hum?: number): void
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

const windNoiseCache = new WeakMap<BaseAudioContext, AudioBuffer>()
/** 2 s 粉噪（偏粉白的风感，每个 ctx 一份，确定性种子）：风声循环与噪声短包共用。 */
function windNoise(ac: BaseAudioContext): AudioBuffer {
  let b = windNoiseCache.get(ac)
  if (b) return b
  const n = Math.floor(ac.sampleRate * 2)
  b = ac.createBuffer(1, n, ac.sampleRate)
  const d = b.getChannelData(0)
  let s = 0x5eedf1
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
  windNoiseCache.set(ac, b)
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
  s.buffer = windNoise(ac)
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

/** 穿环铃：正弦基音 + 三角泛音；boost 叠一根上滑五度暖音，wish 叠三连星辰琶音。 */
const ringVoice =
  (combo: number, kind: RingKind): OneShotVoice =>
  (ac, out, t, vel) => {
    const idx = Math.max(0, Math.min(RING_SCALE.length - 1, Math.floor(combo)))
    const f = RING_SCALE[idx] ?? 523.25
    const srcs: Seq = [
      partial(ac, out, t, f, f, 0, 0.3 * vel, 0.004, 0.85),
      partial(ac, out, t, f * 2, f * 2, 0, 0.09 * vel, 0.003, 0.4, 'triangle'),
      partial(ac, out, t, f * 3.01, f * 3.01, 0, 0.035 * vel, 0.002, 0.16),
    ]
    if (kind === 'boost') srcs.push(partial(ac, out, t, f * 0.5, f * 0.75, 0.14, 0.12 * vel, 0.012, 0.3, 'triangle'))
    if (kind === 'wish') {
      const steps = [2, 2.5, 3]
      for (const step of steps) {
        srcs.push(partial(ac, out, t + 0.07 * (steps.indexOf(step) + 1), f * step, f * step, 0, 0.08 * vel, 0.002, 0.3))
      }
    }
    return srcs
  }

/** 振翼音爆：带通噪声扫频风浪（320 → 2600 → 620 Hz）+ 暖铜五度双音（220 / 330 Hz 锯齿过低通）。 */
const flareVoice: OneShotVoice = (ac, out, t, vel) => {
  const srcs: Seq = []
  const n = ac.createBufferSource()
  n.buffer = windNoise(ac)
  n.loop = true
  const bp = ac.createBiquadFilter()
  bp.type = 'bandpass'
  bp.Q.value = 1.1
  bp.frequency.setValueAtTime(320, t)
  bp.frequency.exponentialRampToValueAtTime(2600, t + 0.22)
  bp.frequency.exponentialRampToValueAtTime(620, t + 0.6)
  const ng = ac.createGain()
  env(ng, t, 0.5 * vel, 0.03, 0.58)
  n.connect(bp).connect(ng).connect(out)
  n.start(t, 0.37)
  n.stop(t + 0.66)
  done(n, [n, bp, ng])
  srcs.push(n)
  const lp = ac.createBiquadFilter()
  lp.type = 'lowpass'
  lp.frequency.value = 1400
  lp.Q.value = 0.7
  lp.connect(out)
  for (const [f, a] of [
    [220, 0.2],
    [330, 0.14],
  ] as const) {
    const o = ac.createOscillator()
    o.type = 'sawtooth'
    o.frequency.value = f
    const g = ac.createGain()
    env(g, t, a * vel, 0.02, 0.45)
    o.connect(g).connect(lp)
    o.start(t)
    o.stop(t + 0.52)
    done(o, [o, g])
    srcs.push(o)
  }
  done(n, [lp])
  return srcs
}

/** 烟花爆裂：低频正弦下潜轰鸣 + 低通宽带爆音 + 一串渐稀的碎星噼啪，档位越高越响越密。 */
const burstVoice =
  (tier: 1 | 2 | 3): OneShotVoice =>
  (ac, out, t, vel) => {
    const srcs: Seq = []
    srcs.push(partial(ac, out, t, 88, 30, 0.5, 0.42 * vel, 0.006, 1.05))
    const n = ac.createBufferSource()
    n.buffer = windNoise(ac)
    n.loop = true
    const lp = ac.createBiquadFilter()
    lp.type = 'lowpass'
    lp.Q.value = 0.6
    lp.frequency.setValueAtTime(400 + 3000 * vel, t)
    lp.frequency.exponentialRampToValueAtTime(240 + 500 * vel, t + 0.6)
    const ng = ac.createGain()
    env(ng, t, 0.4 * vel, 0.004, 0.9)
    n.connect(lp).connect(ng).connect(out)
    n.start(t, 0.11)
    n.stop(t + 1)
    done(n, [n, lp, ng])
    srcs.push(n)
    const count = 3 + tier * 3
    for (let k = 0; k < count; k++) {
      const u = (k + 1) / (count + 1)
      const jit = ((Math.imul(k + 5, 2654435761) >>> 0) / 4294967296 - 0.5) * 0.05
      const at = t + 0.15 + 1.1 * u * u + jit
      srcs.push(burst(ac, out, at, 0.06 * vel * (1 - u * 0.7), 0.001, 0.018, 'highpass', 3600, 0.7, k * 0.043))
    }
    return srcs
  }

/** 快门「咔嚓」：反光镜抬起一下、帘幕落下一下，两道短促带通冲击。 */
const shutterVoice: OneShotVoice = (ac, out, t, vel) => [
  burst(ac, out, t, 0.34 * vel, 0.001, 0.016, 'bandpass', 3300, 0.9, 0.07),
  partial(ac, out, t, 1800, 1400, 0.02, 0.06 * vel, 0.001, 0.025),
  burst(ac, out, t + 0.065, 0.26 * vel, 0.001, 0.022, 'bandpass', 2500, 0.9, 0.23),
]

/** 黄铜币叮当双音：两下清脆金属铃（基音 + 2.76 倍不谐和泛音）。 */
const coinSpendVoice: OneShotVoice = (ac, out, t, vel) => [
  partial(ac, out, t, 1318.5, 1318.5, 0, 0.2 * vel, 0.002, 0.3),
  partial(ac, out, t, 1318.5 * 2.76, 1318.5 * 2.76, 0, 0.05 * vel, 0.001, 0.12),
  partial(ac, out, t + 0.055, 1760, 1760, 0, 0.16 * vel, 0.002, 0.35),
  partial(ac, out, t + 0.055, 1760 * 2.76, 1760 * 2.76, 0, 0.04 * vel, 0.001, 0.14),
]

/** 奖券到账：G5 → C6 → E6 三连扬音。 */
const coinRewardVoice: OneShotVoice = (ac, out, t, vel) => {
  const srcs: Seq = []
  const notes = [783.99, 1046.5, 1318.5]
  for (let k = 0; k < notes.length; k++) {
    const at = t + 0.08 * k
    const hz = notes[k] ?? 1046.5
    srcs.push(partial(ac, out, at, hz, hz, 0, 0.18 * vel, 0.003, 0.4))
    srcs.push(partial(ac, out, at, hz * 2, hz * 2, 0, 0.05 * vel, 0.002, 0.18, 'triangle'))
  }
  return srcs
}

/** 开转电铃：1960 Hz 铃 + 2.76 倍不谐和泛音，17 Hz 方波敲击调幅，1.5 s。 */
const bellVoice: OneShotVoice = (ac, out, t, vel) => {
  const dur = 1.5
  const g = ac.createGain()
  g.gain.setValueAtTime(0, t)
  g.gain.linearRampToValueAtTime(0.13 * vel, t + 0.02)
  g.gain.setValueAtTime(0.13 * vel, t + dur - 0.18)
  g.gain.linearRampToValueAtTime(0, t + dur)
  const am = ac.createGain()
  am.gain.value = 0.5
  const lfo = ac.createOscillator()
  lfo.type = 'square'
  lfo.frequency.value = 17
  const lfoG = ac.createGain()
  lfoG.gain.value = 0.5
  lfo.connect(lfoG).connect(am.gain)
  const o1 = ac.createOscillator()
  o1.frequency.value = 1960
  const o2 = ac.createOscillator()
  o2.frequency.value = 1960 * 2.76
  const g2 = ac.createGain()
  g2.gain.value = 0.28
  o1.connect(am)
  o2.connect(g2).connect(am)
  am.connect(g).connect(out)
  for (const src of [lfo, o1, o2]) {
    src.start(t)
    src.stop(t + dur + 0.05)
  }
  done(o1, [lfo, lfoG, o1, o2, g2, am, g])
  return [lfo, o1, o2]
}

/** 吊链哗啦：9 下高频带通噪声短包，间隔不匀（确定性）。 */
const chainsVoice: OneShotVoice = (ac, out, t, vel) => {
  const srcs: Seq = []
  const gaps = [0, 0.05, 0.08, 0.14, 0.17, 0.23, 0.3, 0.34, 0.42]
  for (let k = 0; k < gaps.length; k++) {
    const at = t + (gaps[k] ?? 0)
    const f = 3200 + ((k * 1373) % 2600)
    srcs.push(burst(ac, out, at, (0.12 - k * 0.008) * vel, 0.001, 0.03, 'bandpass', f, 6, (k * 0.137) % 1.5))
  }
  return srcs
}

export function createFlyingAudio(deps: OneShotDeps = {}): FlyingAudio {
  const port = createOneShotPort(deps)
  const getCtx = deps.context ?? (() => existingCityAudio())
  let wind: {ac: BaseAudioContext; src: AudioBufferSourceNode; bp: BiquadFilterNode; gain: GainNode} | null = null
  /** 电机嗡声单独一套（hum > 0.02 才建），跟风声各自起停。 */
  let motor: {ac: BaseAudioContext; osc: OscillatorNode; lp: BiquadFilterNode; gain: GainNode} | null = null

  /** 停一套循环声：fade = 平滑降到 0 再 stop（done 收尾），否则立刻 stop + disconnect。 */
  const stopLoop = (
    src: AudioScheduledSourceNode,
    gain: GainNode,
    nodes: readonly AudioNode[],
    ac: BaseAudioContext,
    fade: boolean,
  ) => {
    if (fade) {
      const t = ac.currentTime
      gain.gain.setTargetAtTime(0, t, 0.12)
      try {
        src.stop(t + 0.7)
      } catch {
        /* 已停 */
      }
      done(src, nodes)
      return
    }
    try {
      src.stop()
    } catch {
      /* 已停 */
    }
    for (const n of nodes) {
      try {
        n.disconnect()
      } catch {
        /* 已断 */
      }
    }
  }
  const stopWind = (fade: boolean) => {
    const w = wind
    wind = null
    if (w) stopLoop(w.src, w.gain, [w.src, w.bp, w.gain], w.ac, fade)
  }
  const stopMotor = (fade: boolean) => {
    const m = motor
    motor = null
    if (m) stopLoop(m.osc, m.gain, [m.osc, m.lp, m.gain], m.ac, fade)
  }

  const setWind = (intensity: number, active: boolean, hum = 0) => {
    const i = Math.max(0, Math.min(1, intensity))
    const h = Math.max(0, Math.min(1, hum))
    const wantW = active && i > 0.02
    const wantM = active && h > 0.02
    const ac = (wantW || wantM) && port.ready() ? getCtx() : null
    if (!ac || !wantW) stopWind(true)
    if (!ac || !wantM) stopMotor(true)
    if (!ac) return
    if (wind && wind.ac !== ac) stopWind(false)
    if (motor && motor.ac !== ac) stopMotor(false)
    const t = ac.currentTime
    if (wantW) {
      if (!wind) {
        const src = ac.createBufferSource()
        src.buffer = windNoise(ac)
        src.loop = true
        const bp = ac.createBiquadFilter()
        bp.type = 'bandpass'
        bp.Q.value = 0.8
        bp.frequency.value = 240
        const gain = ac.createGain()
        gain.gain.value = 0
        src.connect(bp).connect(gain).connect(parkSfxOut(ac))
        src.start()
        wind = {ac, src, bp, gain}
      }
      wind.bp.frequency.setTargetAtTime(240 + 860 * i, t, 0.2)
      wind.gain.gain.setTargetAtTime(0.11 * i, t, 0.2)
    }
    if (wantM) {
      if (!motor) {
        // 塔心电机：锯齿波低通，频率随转速爬升
        const osc = ac.createOscillator()
        osc.type = 'sawtooth'
        osc.frequency.value = 38
        const lp = ac.createBiquadFilter()
        lp.type = 'lowpass'
        lp.frequency.value = 180
        lp.Q.value = 0.7
        const gain = ac.createGain()
        gain.gain.value = 0
        osc.connect(lp).connect(gain).connect(parkSfxOut(ac))
        osc.start()
        motor = {ac, osc, lp, gain}
      }
      motor.osc.frequency.setTargetAtTime(38 + 46 * h, t, 0.4)
      motor.gain.gain.setTargetAtTime(0.045 * h, t, 0.3)
    }
  }

  return {
    ringHit: (combo, kind) => port.play(ringVoice(combo, kind), {vel: 0.85}),
    boostFlare: () => port.play(flareVoice, {vel: 0.9}),
    fireworkBurst: (tier, dist) =>
      port.play(burstVoice(tier), {dist, vel: tier === 3 ? 1 : tier === 2 ? 0.8 : 0.6, ...FIREWORK_HEAR}),
    shutter: () => port.play(shutterVoice, {vel: 0.8}),
    coinSpend: () => port.play(coinSpendVoice, {vel: 0.8}),
    coinReward: () => port.play(coinRewardVoice, {vel: 0.85}),
    bell: () => port.play(bellVoice, {vel: 0.9}),
    chains: () => port.play(chainsVoice, {vel: 0.8}),
    setWind,
    dispose() {
      stopWind(false)
      stopMotor(false)
      port.dispose()
    },
  }
}
