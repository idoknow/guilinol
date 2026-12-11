/**
 * D式漂移（europe.kart）赛手声浪（L2 · WebAudio 合成，零素材）：
 * 连续声床 = 引擎双振荡器（sawtooth 55..220 Hz + triangle 次谐波）过低通、3 档换挡转速曲线、
 * 怠速突突 LFO；漂移胎啸 = 循环白噪过 bandpass Q 6.5（1250..1880 Hz 随 driftTier 抬升）；
 * 氮气 = 双锯齿嗡鸣过带通。一次性音效（起跑灯 / 起跑号 / 弹射 / 蓄力跃迁 / 弯心 / 加速带 /
 * 超车 / 冲线 / 投币 / 解锁 / 抢跑）走园区一次性音效口（park/audio/oneshot.ts）。
 * 全部借主城共享 AudioContext（city-audio.ts）：不新建、不关闭；静音 / 后台 / 手势前不出声，
 * 连续声床在同一套门禁下平滑压到 0；dispose 掐断全部在响节点。
 */
import { existingCityAudio, resumeCityAudio } from '../../../../city-audio.ts'
import { createOneShotPort, type OneShotDeps, type OneShotVoice } from '../../audio/oneshot.ts'
import { PARK_SYNTH_NOISE, parkSfxOut } from '../../audio/park-out.ts'

export interface KartDriveAudioState {
  active: boolean
  /** 车速 m/s（巡航 7、满油 10、氮气约 13）。 */
  speed: number
  /** 油门 0..1。 */
  throttle: number
  /** 漂移蓄力阶：0 未漂 / 1..3 蓄力递进。 */
  driftTier: 0 | 1 | 2 | 3
  /** 氮气冲刺中。 */
  boost: boolean
  /** 怠速（车位上 / 松油停住）。 */
  idle: boolean
}

export interface KartAudio {
  /** 用户手势时尝试唤醒共享 AudioContext。 */
  wake(): void
  /** 连续声床：引擎 + 胎啸 + 氮气；active=false / 静音 / 后台时增益平滑压到 0。 */
  setDriveState(s: KartDriveAudioState): void
  /** F1 五连红灯逐灯滴声（step 1..5，高音略递进）。 */
  playCountBeep(step: number): void
  /** 灯灭起跑双音爆发号。 */
  playGoHorn(): void
  /** 完美弹射起步：音爆 + 涡轮推力。 */
  playRocketLaunch(): void
  /** 三阶蓄力跃迁金属清鸣（音高递进）。 */
  playDriftTier(tier: 1 | 2 | 3): void
  /** 弯心切线确认音：随 combo 逐级升半音，最多升 7 阶。 */
  playApexHit(combo: number): void
  /** 压过加速带能量跃升扫频。 */
  playBoostPad(): void
  /** 超车破风 + 上扬和音。 */
  playOvertake(): void
  /** 冲线黑白旗和弦；win=true 加香槟啵声与冠军金铃。 */
  playFinish(win: boolean): void
  /** 投币清脆金属双音。 */
  playCoinSpend(): void
  /** 解锁涂装 / 改装辉煌短和弦。 */
  playUnlock(): void
  /** 起跑灯彩蛋抢跑低沉双蜂鸣。 */
  playFault(): void
  /** 停连续源、断节点、dispose 一次性端口；不关共享 AudioContext。 */
  dispose(): void
}

/** 声床覆盖的最高车速（氮气冲刺封顶，m/s）。 */
export const KART_V_MAX = 13
/** 3 档换挡点（m/s）：到点转速回落再爬。 */
export const GEAR_SHIFTS = [4.2, 7.6] as const
/** 各档起步基频（Hz）：升档后转速掉回这里再往上爬。 */
const GEAR_LOW = [55, 90, 120] as const

/** 车速 → 档位与锯齿基频（55..220 Hz）：档内单调爬升、换挡点回落。纯函数，Node 可测。 */
export function engineCurve(speed: number): { gear: 0 | 1 | 2; hz: number } {
  const v = Number.isFinite(speed) ? Math.max(0, Math.min(KART_V_MAX, speed)) : 0
  const gear: 0 | 1 | 2 = v < GEAR_SHIFTS[0] ? 0 : v < GEAR_SHIFTS[1] ? 1 : 2
  const lo = gear === 0 ? 0 : GEAR_SHIFTS[gear - 1]!
  const hi = gear === 2 ? KART_V_MAX : GEAR_SHIFTS[gear]!
  const low = GEAR_LOW[gear]!
  return { gear, hz: low + (220 - low) * ((v - lo) / (hi - lo)) }
}

/** 漂移胎啸中心频率（Hz）：0 阶 1250，每阶 +210，3 阶 1880。纯函数，Node 可测。 */
export function driftHz(tier: number): number {
  const t = Number.isFinite(tier) ? Math.max(0, Math.min(3, Math.floor(tier))) : 0
  return 1250 + 210 * t
}

/** 弯心确认音（Hz）：combo 从 1 起每级升半音，封顶升 7 阶。纯函数，Node 可测。 */
export function apexHz(combo: number): number {
  const step = Number.isFinite(combo) ? Math.max(0, Math.min(7, Math.floor(combo) - 1)) : 0
  return 880 * Math.pow(2, step / 12)
}

/** 起跑灯滴声（Hz）：第 1..5 盏逐盏升半音。纯函数，Node 可测。 */
export function countBeepHz(step: number): number {
  const s = Number.isFinite(step) ? Math.max(1, Math.min(5, Math.floor(step))) : 1
  return 740 * Math.pow(2, (s - 1) / 12)
}

/** 蓄力跃迁清鸣基频（Hz）：C6 起每阶升小三度。 */
const driftTierHz = (tier: 1 | 2 | 3) => 1046.5 * Math.pow(2, ((tier - 1) * 3) / 12)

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
    { once: true },
  )
}

const noiseCache = new WeakMap<BaseAudioContext, AudioBuffer>()
/** 1 s 白噪声（每个 ctx 一份，确定性种子）：胎啸循环与噪声短包共用。 */
function noise(ac: BaseAudioContext): AudioBuffer {
  let b = noiseCache.get(ac)
  if (b) return b
  const n = Math.floor(ac.sampleRate)
  b = ac.createBuffer(1, n, ac.sampleRate)
  const d = b.getChannelData(0)
  let s = 0x4b617274
  for (let i = 0; i < n; i++) {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    d[i] = ((s / 4294967296) * 2 - 1) * PARK_SYNTH_NOISE
  }
  noiseCache.set(ac, b)
  return b
}

/** 安全包络：t 起 attack 秒升到 peak，再 decay 秒指数衰到静音（绝无阶跃爆音）。 */
function env(g: GainNode, t: number, peak: number, attack: number, decay: number): void {
  g.gain.setValueAtTime(0.0001, t)
  g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t + attack)
  g.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay)
}

/** 单分音：频率 f0 → f1（ramp 秒内指数滑，ramp 0 = 不滑），包络 attack / decay。 */
function partial(ac: BaseAudioContext, out: AudioNode, t: number, f0: number, f1: number, ramp: number, peak: number, attack: number, decay: number, type: OscillatorType = 'sine'): OscillatorNode {
  const o = ac.createOscillator()
  o.type = type
  o.frequency.setValueAtTime(f0, t)
  if (f1 !== f0 && ramp > 0) o.frequency.exponentialRampToValueAtTime(f1, t + ramp)
  const g = ac.createGain()
  env(g, t, peak, attack, decay)
  o.connect(g).connect(out)
  o.start(t)
  o.stop(t + attack + decay + 0.05)
  done(o, [o, g])
  return o
}

/** 噪声短包：type 滤波，freq / q。 */
function burst(ac: BaseAudioContext, out: AudioNode, t: number, peak: number, attack: number, decay: number, type: BiquadFilterType, freq: number, q: number, offset: number): AudioBufferSourceNode {
  const s = ac.createBufferSource()
  s.buffer = noise(ac)
  const f = ac.createBiquadFilter()
  f.type = type
  f.frequency.value = freq
  f.Q.value = q
  const g = ac.createGain()
  env(g, t, peak, attack, decay)
  s.connect(f).connect(g).connect(out)
  s.start(t, offset % 0.9)
  s.stop(t + attack + decay + 0.03)
  done(s, [s, f, g])
  return s
}

/** 带通白噪扫频：f0 → f1（sweep 秒），长于短包的气浪 / 破风用。 */
function sweep(ac: BaseAudioContext, out: AudioNode, t: number, f0: number, f1: number, sweepS: number, peak: number, attack: number, decay: number, q: number, offset: number): AudioBufferSourceNode {
  const n = ac.createBufferSource()
  n.buffer = noise(ac)
  n.loop = true
  const bp = ac.createBiquadFilter()
  bp.type = 'bandpass'
  bp.Q.value = q
  bp.frequency.setValueAtTime(f0, t)
  bp.frequency.exponentialRampToValueAtTime(f1, t + sweepS)
  const g = ac.createGain()
  env(g, t, peak, attack, decay)
  n.connect(bp).connect(g).connect(out)
  n.start(t, offset % 0.9)
  n.stop(t + attack + decay + 0.03)
  done(n, [n, bp, g])
  return n
}

/** 金属铃一音：基频 + 2.76 / 5.4 倍不谐和泛音。 */
function bell(ac: BaseAudioContext, out: AudioNode, t: number, f: number, vel: number, tail: number): Seq {
  return [
    partial(ac, out, t, f, f, 0, 0.2 * vel, 0.003, tail),
    partial(ac, out, t, f * 2.76, f * 2.76, 0, 0.05 * vel, 0.002, tail * 0.4),
    partial(ac, out, t, Math.min(11000, f * 5.4), f * 5.4, 0, 0.018 * vel, 0.001, tail * 0.16),
  ]
}

/** 逐灯滴声：短促方波基音 + 一丝高八度亮边。 */
const countBeepVoice = (step: number): OneShotVoice => (ac, out, t, vel) => {
  const f = countBeepHz(step)
  return [
    partial(ac, out, t, f, f, 0, 0.22 * vel, 0.004, 0.12, 'square'),
    partial(ac, out, t, f * 2, f * 2, 0, 0.045 * vel, 0.003, 0.05),
  ]
}

/** 灯灭起跑：C5 + E5 双锯齿爆发号过低通，起音带一丝气口。 */
const goHornVoice: OneShotVoice = (ac, out, t, vel) => {
  const srcs: Seq = []
  const lp = ac.createBiquadFilter()
  lp.type = 'lowpass'
  lp.frequency.value = 2600
  lp.Q.value = 0.7
  lp.connect(out)
  for (const [f, a] of [[523.25, 0.26], [659.25, 0.2]] as const) {
    const o = ac.createOscillator()
    o.type = 'sawtooth'
    o.frequency.value = f
    const g = ac.createGain()
    env(g, t, a * vel, 0.012, 0.55)
    o.connect(g).connect(lp)
    o.start(t)
    o.stop(t + 0.62)
    done(o, [o, g])
    srcs.push(o)
  }
  srcs.push(burst(ac, out, t, 0.12 * vel, 0.002, 0.06, 'highpass', 3000, 0.8, 0.05))
  done(srcs[0]!, [lp])
  return srcs
}

/** 完美弹射：低频音爆下潜 + 宽带爆裂 + 涡轮上爬锯齿 + 带通白噪推力扫频。 */
const rocketVoice: OneShotVoice = (ac, out, t, vel) => [
  partial(ac, out, t, 130, 32, 0.4, 0.5 * vel, 0.004, 0.8),
  burst(ac, out, t, 0.4 * vel, 0.002, 0.35, 'lowpass', 900, 0.6, 0.13),
  partial(ac, out, t + 0.05, 180, 760, 0.7, 0.16 * vel, 0.03, 0.75, 'sawtooth'),
  sweep(ac, out, t, 300, 4200, 0.8, 0.3 * vel, 0.06, 0.9, 1.4, 0.21),
]

/** 蓄力跃迁：金属清鸣，阶越高音越高、余韵越长。 */
const driftTierVoice = (tier: 1 | 2 | 3): OneShotVoice => (ac, out, t, vel) => {
  const f = driftTierHz(tier)
  const srcs = bell(ac, out, t, f, vel, 0.5 + 0.25 * tier)
  srcs.push(partial(ac, out, t + 0.06, f * 1.5, f * 1.5, 0, 0.07 * vel, 0.003, 0.3, 'triangle'))
  return srcs
}

/** 弯心切线确认：半音递进短叮 + 极轻胎面擦响。 */
const apexHitVoice = (combo: number): OneShotVoice => (ac, out, t, vel) => {
  const f = apexHz(combo)
  return [
    partial(ac, out, t, f, f, 0, 0.22 * vel, 0.003, 0.35),
    partial(ac, out, t, f * 2, f * 2, 0, 0.06 * vel, 0.002, 0.14, 'triangle'),
    burst(ac, out, t, 0.04 * vel, 0.001, 0.03, 'bandpass', 2800, 1.6, 0.37),
  ]
}

/** 加速带：锯齿上滑 + 带通白噪能量扫频 + 到位确认叮。 */
const boostPadVoice: OneShotVoice = (ac, out, t, vel) => [
  partial(ac, out, t, 220, 880, 0.3, 0.16 * vel, 0.015, 0.34, 'sawtooth'),
  sweep(ac, out, t, 500, 3600, 0.32, 0.24 * vel, 0.03, 0.36, 1.2, 0.43),
  partial(ac, out, t + 0.3, 1318.5, 1318.5, 0, 0.14 * vel, 0.003, 0.3),
]

/** 超车：破风白噪掠过 + G5 → B5 上扬和音。 */
const overtakeVoice: OneShotVoice = (ac, out, t, vel) => {
  const srcs: Seq = [sweep(ac, out, t, 600, 2600, 0.2, 0.26 * vel, 0.02, 0.42, 1.0, 0.55)]
  srcs.push(partial(ac, out, t + 0.08, 659.25, 659.25, 0, 0.15 * vel, 0.004, 0.3))
  srcs.push(partial(ac, out, t + 0.2, 987.77, 987.77, 0, 0.15 * vel, 0.004, 0.42))
  srcs.push(partial(ac, out, t + 0.2, 987.77 * 1.5, 987.77 * 1.5, 0, 0.05 * vel, 0.003, 0.2, 'triangle'))
  return srcs
}

/** 冲线黑白旗和弦；win 加香槟「啵」与冠军金铃三连。 */
const finishVoice = (win: boolean): OneShotVoice => (ac, out, t, vel) => {
  const chord = win ? [523.25, 659.25, 783.99, 1046.5] : [440, 523.25, 659.25]
  const srcs: Seq = []
  chord.forEach((f, i) => {
    const at = t + i * 0.05
    srcs.push(partial(ac, out, at, f, f, 0, 0.2 * vel, 0.006, 1.1))
    srcs.push(partial(ac, out, at, f * 2, f * 2, 0, 0.06 * vel, 0.004, 0.5, 'triangle'))
  })
  if (win) {
    srcs.push(burst(ac, out, t + 0.5, 0.3 * vel, 0.001, 0.05, 'highpass', 2500, 0.9, 0.33))
    srcs.push(partial(ac, out, t + 0.5, 900, 300, 0.05, 0.2 * vel, 0.001, 0.09))
    ;[1318.5, 1567.98, 2093].forEach((f, i) => {
      srcs.push(...bell(ac, out, t + 0.68 + i * 0.12, f, vel * 0.8, 0.9))
    })
  }
  return srcs
}

/** 投币：两下清脆金属叮（基音 + 2.76 倍不谐和泛音）。 */
const coinSpendVoice: OneShotVoice = (ac, out, t, vel) => [
  partial(ac, out, t, 1318.5, 1318.5, 0, 0.2 * vel, 0.002, 0.3),
  partial(ac, out, t, 1318.5 * 2.76, 1318.5 * 2.76, 0, 0.05 * vel, 0.001, 0.12),
  partial(ac, out, t + 0.055, 1760, 1760, 0, 0.16 * vel, 0.002, 0.35),
  partial(ac, out, t + 0.055, 1760 * 2.76, 1760 * 2.76, 0, 0.04 * vel, 0.001, 0.14),
]

/** 解锁涂装 / 改装：C5 E5 G5 C6 辉煌铃音琶音。 */
const unlockVoice: OneShotVoice = (ac, out, t, vel) => {
  const srcs: Seq = []
  ;[523.25, 659.25, 783.99, 1046.5].forEach((f, i) => {
    srcs.push(...bell(ac, out, t + i * 0.09, f, vel * (0.95 - i * 0.07), 1.2))
  })
  return srcs
}

/** 抢跑：两声低沉方波蜂鸣过低通，闷而明确。 */
const faultVoice: OneShotVoice = (ac, out, t, vel) => {
  const srcs: Seq = []
  for (let k = 0; k < 2; k++) {
    const at = t + k * 0.26
    const o = ac.createOscillator()
    o.type = 'square'
    o.frequency.value = 110
    const lp = ac.createBiquadFilter()
    lp.type = 'lowpass'
    lp.frequency.value = 480
    lp.Q.value = 0.8
    const g = ac.createGain()
    env(g, at, 0.3 * vel, 0.008, 0.2)
    o.connect(lp).connect(g).connect(out)
    o.start(at)
    o.stop(at + 0.26)
    done(o, [o, lp, g])
    srcs.push(o)
  }
  return srcs
}

/** 连续声床总推子。 */
const BED_MASTER = 0.5

interface Bed {
  ac: BaseAudioContext
  master: GainNode
  osc: OscillatorNode
  sub: OscillatorNode
  lp: BiquadFilterNode
  engGain: GainNode
  lfo: OscillatorNode
  lfoGain: GainNode
  driftSrc: AudioBufferSourceNode
  driftBp: BiquadFilterNode
  driftGain: GainNode
  boostOsc: OscillatorNode
  boostOsc2: OscillatorNode
  boostBp: BiquadFilterNode
  boostGain: GainNode
}

const clamp01 = (v: number) => (Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0)

export function createKartAudio(deps: OneShotDeps = {}): KartAudio {
  const port = createOneShotPort(deps)
  const getCtx = deps.context ?? (() => existingCityAudio())
  let bed: Bed | null = null

  const bedNodes = (b: Bed): AudioNode[] => [b.master, b.osc, b.sub, b.lp, b.engGain, b.lfo, b.lfoGain, b.driftSrc, b.driftBp, b.driftGain, b.boostOsc, b.boostOsc2, b.boostBp, b.boostGain]
  const bedSrcs = (b: Bed): AudioScheduledSourceNode[] => [b.osc, b.sub, b.lfo, b.driftSrc, b.boostOsc, b.boostOsc2]

  const stopBed = (fade: boolean) => {
    const b = bed
    bed = null
    if (!b) return
    if (fade) {
      const t = b.ac.currentTime
      b.master.gain.setTargetAtTime(0, t, 0.1)
      for (const s of bedSrcs(b)) {
        try {
          s.stop(t + 0.7)
        } catch {
          /* 已停 */
        }
      }
      done(b.osc, bedNodes(b))
    } else {
      for (const s of bedSrcs(b)) {
        try {
          s.stop()
        } catch {
          /* 已停 */
        }
      }
      for (const n of bedNodes(b)) {
        try {
          n.disconnect()
        } catch {
          /* 已断 */
        }
      }
    }
  }

  const buildBed = (ac: BaseAudioContext): Bed => {
    const master = ac.createGain()
    master.gain.value = 0
    master.connect(parkSfxOut(ac))
    // 引擎：锯齿主音 + 三角次谐波 → 低通 → 引擎推子（LFO 做怠速突突）
    const osc = ac.createOscillator()
    osc.type = 'sawtooth'
    osc.frequency.value = 55
    const sub = ac.createOscillator()
    sub.type = 'triangle'
    sub.frequency.value = 27.5
    const lp = ac.createBiquadFilter()
    lp.type = 'lowpass'
    lp.frequency.value = 400
    lp.Q.value = 0.9
    const engGain = ac.createGain()
    engGain.gain.value = 0.05
    osc.connect(lp)
    sub.connect(lp)
    lp.connect(engGain).connect(master)
    const lfo = ac.createOscillator()
    lfo.type = 'sine'
    lfo.frequency.value = 12
    const lfoGain = ac.createGain()
    lfoGain.gain.value = 0
    lfo.connect(lfoGain).connect(engGain.gain)
    // 漂移胎啸：循环白噪 → bandpass Q 6.5 → 推子
    const driftSrc = ac.createBufferSource()
    driftSrc.buffer = noise(ac)
    driftSrc.loop = true
    const driftBp = ac.createBiquadFilter()
    driftBp.type = 'bandpass'
    driftBp.frequency.value = 1250
    driftBp.Q.value = 6.5
    const driftGain = ac.createGain()
    driftGain.gain.value = 0
    driftSrc.connect(driftBp).connect(driftGain).connect(master)
    // 氮气嗡鸣：双锯齿（96 / 193 Hz 微失谐）→ 带通 → 推子
    const boostOsc = ac.createOscillator()
    boostOsc.type = 'sawtooth'
    boostOsc.frequency.value = 96
    const boostOsc2 = ac.createOscillator()
    boostOsc2.type = 'sawtooth'
    boostOsc2.frequency.value = 193
    const boostBp = ac.createBiquadFilter()
    boostBp.type = 'bandpass'
    boostBp.frequency.value = 750
    boostBp.Q.value = 2
    const boostGain = ac.createGain()
    boostGain.gain.value = 0
    boostOsc.connect(boostBp)
    boostOsc2.connect(boostBp)
    boostBp.connect(boostGain).connect(master)
    const t = ac.currentTime
    for (const s of [osc, sub, lfo, driftSrc, boostOsc, boostOsc2]) s.start(t)
    return { ac, master, osc, sub, lp, engGain, lfo, lfoGain, driftSrc, driftBp, driftGain, boostOsc, boostOsc2, boostBp, boostGain }
  }

  const setDriveState = (s: KartDriveAudioState) => {
    if (!(s.active && port.ready())) {
      stopBed(true)
      return
    }
    const ac = getCtx()
    if (!ac) {
      stopBed(true)
      return
    }
    if (bed && bed.ac !== ac) stopBed(false)
    if (!bed) bed = buildBed(ac)
    const t = ac.currentTime
    const thr = clamp01(s.throttle)
    const { hz } = engineCurve(s.speed)
    const rpm01 = (hz - 55) / 165
    bed.master.gain.setTargetAtTime(BED_MASTER, t, 0.08)
    bed.osc.frequency.setTargetAtTime(hz, t, 0.05)
    bed.sub.frequency.setTargetAtTime(hz / 2, t, 0.05)
    bed.lp.frequency.setTargetAtTime(320 + 2400 * rpm01 * (0.35 + 0.65 * thr), t, 0.08)
    bed.engGain.gain.setTargetAtTime(0.05 + 0.13 * (0.35 * clamp01(s.speed / KART_V_MAX) + 0.65 * thr), t, 0.09)
    bed.lfo.frequency.setTargetAtTime(s.idle ? 12 : 30, t, 0.2)
    bed.lfoGain.gain.setTargetAtTime(s.idle ? 0.03 : 0.004, t, 0.15)
    const tier = Math.max(0, Math.min(3, Math.floor(s.driftTier))) as 0 | 1 | 2 | 3
    bed.driftBp.frequency.setTargetAtTime(driftHz(tier), t, 0.06)
    bed.driftGain.gain.setTargetAtTime(tier > 0 ? 0.05 + 0.045 * tier : 0, t, 0.07)
    bed.boostGain.gain.setTargetAtTime(s.boost ? 0.11 : 0, t, 0.06)
  }

  return {
    wake() {
      const ac = getCtx()
      if (ac && ac.state !== 'running') void resumeCityAudio(ac as AudioContext)
    },
    setDriveState,
    playCountBeep: step => void port.play(countBeepVoice(step), { vel: 0.85 }),
    playGoHorn: () => void port.play(goHornVoice, { vel: 1 }),
    playRocketLaunch: () => void port.play(rocketVoice, { vel: 1 }),
    playDriftTier: tier => void port.play(driftTierVoice(tier), { vel: 0.7 + 0.1 * tier }),
    playApexHit: combo => void port.play(apexHitVoice(combo), { vel: 0.85 }),
    playBoostPad: () => void port.play(boostPadVoice, { vel: 0.9 }),
    playOvertake: () => void port.play(overtakeVoice, { vel: 0.85 }),
    playFinish: win => void port.play(finishVoice(win), { vel: win ? 1 : 0.75 }),
    playCoinSpend: () => void port.play(coinSpendVoice, { vel: 0.8 }),
    playUnlock: () => void port.play(unlockVoice, { vel: 0.9 }),
    playFault: () => void port.play(faultVoice, { vel: 0.9 }),
    dispose() {
      stopBed(false)
      port.dispose()
    },
  }
}