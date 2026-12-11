/**
 * 极限旋转（china.spin）专属音效（12-10 重做，WebAudio 合成，零素材）：全部走园区一次性音效口
 * （park/audio/oneshot.ts）——不新建 / 关闭 AudioContext，静音跟 glol.rideSoundMuted，
 * 手势前 / 后台标签页不出声，距离衰减由端口统一管；dispose 掐断全部在响节点。
 * 只做真设备会有的声音（原编钟 / 战鼓 / 烟花 / 铜锣一律撤掉）：
 *
 * startBell  开机电铃（操作室按下启动前一响，站台上的人都听得到）
 * lockHiss   压杠气缸落锁 / 松开「嗤」一声
 * rush       车盘掠过最低点的风声（只给坐在车上的自己，vel = 此刻摆速）
 * beep       抓拍倒数提示音（摆端相机，last = 最后一声快门前高八度）
 * shutter    抓拍快门 + 卷片
 * tumblerBell 不倒翁铜铃；连拨三下转晕时三连小锣
 */
import {createOneShotPort, type OneShotDeps, type OneShotVoice} from '../../audio/oneshot.ts'
import {PARK_SYNTH_NOISE} from '../../audio/park-out.ts'

/** 每个声音的满响半径 / 最远听距（米）；自己车上的风声 / 倒数 / 快门就在耳边，不设距离。 */
export const SPIN_HEAR = {
  bell: {refM: 8, radiusM: 60},
  hiss: {refM: 4, radiusM: 30},
  tumbler: {refM: 3, radiusM: 22},
} as const

export interface SpinAudio {
  /** 开机电铃；dist = 听者到操作室距离（米）。 */
  startBell(dist?: number): number
  /** 压杠落锁 / 松开。 */
  lockHiss(dist?: number): number
  /** 过最低点风声；vel 0..1 = 此刻摆速占满摆最大摆速的比例。 */
  rush(vel: number): number
  /** 抓拍倒数提示音。 */
  beep(last: boolean): number
  /** 抓拍快门 + 卷片。 */
  shutter(): number
  /** 不倒翁拨一下；dizzy = 连拨三下转晕（三连小锣）。 */
  tumblerBell(dizzy: boolean, dist?: number): number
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

const noiseCache = new WeakMap<BaseAudioContext, AudioBuffer>()
/** 1 s 白噪声（每个 ctx 一份，确定性种子）。 */
function noise(ac: BaseAudioContext): AudioBuffer {
  let b = noiseCache.get(ac)
  if (b) return b
  const n = Math.floor(ac.sampleRate)
  b = ac.createBuffer(1, n, ac.sampleRate)
  const d = b.getChannelData(0)
  let s = 0x51c7a3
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

/** 正弦分音：f0 → f1（ramp 秒内指数滑，ramp 0 = 不滑）。 */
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
): OscillatorNode {
  const o = ac.createOscillator()
  o.type = 'sine'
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

/** 循环白噪声源（长于单包的噪声段用）。 */
function wash(ac: BaseAudioContext, t: number, len: number, offset: number): AudioBufferSourceNode {
  const s = ac.createBufferSource()
  s.buffer = noise(ac)
  s.loop = true
  s.start(t, offset % 0.9)
  s.stop(t + len)
  return s
}

/** 不倒翁清脆铜铃一下。 */
const tumblerSingleVoice: OneShotVoice = (ac, out, t, vel) => [
  partial(ac, out, t, 1046.5, 1046.5, 0, 0.16 * vel, 0.003, 0.7),
  partial(ac, out, t, 1046.5 * 2.76, 1046.5 * 2.76, 0, 0.05 * vel, 0.002, 0.26),
  partial(ac, out, t, 1046.5 * 5.4, 1046.5 * 5.4, 0, 0.018 * vel, 0.001, 0.1),
  burst(ac, out, t, 0.06 * vel, 0.001, 0.02, 'bandpass', 3200, 1.4, 0.53),
]

/** 转晕：三连喜庆小锣（音高递升）+ 笑声感颤音收尾。 */
const tumblerDizzyVoice: OneShotVoice = (ac, out, t, vel) => {
  const srcs: Seq = []
  const f0s = [523.25, 659.25, 783.99] as const
  f0s.forEach((f0, i) => {
    const at = t + i * 0.15
    const v = vel * (0.9 - i * 0.12)
    srcs.push(partial(ac, out, at, f0 * 1.015, f0, 0.3, 0.2 * v, 0.006, 0.7))
    srcs.push(partial(ac, out, at, f0 * 1.53, f0 * 1.53, 0, 0.09 * v, 0.004, 0.45))
    srcs.push(partial(ac, out, at, f0 * 2.08, f0 * 2.08, 0, 0.05 * v, 0.003, 0.28))
    srcs.push(burst(ac, out, at, 0.08 * v, 0.001, 0.03, 'bandpass', 2600, 1.2, 0.61 + i * 0.07))
  })
  // 笑声感颤音：三角波快颤 + 两下幅度起伏，像「哈哈」一颤
  const at = t + 0.5
  const o = ac.createOscillator()
  o.type = 'triangle'
  o.frequency.setValueAtTime(880, at)
  o.frequency.exponentialRampToValueAtTime(660, at + 0.5)
  const vib = ac.createOscillator()
  vib.frequency.value = 11
  const vg = ac.createGain()
  vg.gain.value = 42
  vib.connect(vg).connect(o.frequency)
  const bp = ac.createBiquadFilter()
  bp.type = 'bandpass'
  bp.frequency.value = 900
  bp.Q.value = 1.6
  const g = ac.createGain()
  g.gain.setValueAtTime(0.0001, at)
  g.gain.exponentialRampToValueAtTime(0.12 * vel, at + 0.03)
  g.gain.exponentialRampToValueAtTime(0.04 * vel, at + 0.16)
  g.gain.exponentialRampToValueAtTime(0.11 * vel, at + 0.24)
  g.gain.exponentialRampToValueAtTime(0.0001, at + 0.52)
  o.connect(bp).connect(g).connect(out)
  o.start(at)
  o.stop(at + 0.56)
  vib.start(at)
  vib.stop(at + 0.56)
  done(o, [o, vib, vg, bp, g])
  srcs.push(o, vib)
  return srcs
}

/** 拍立得「咔嚓」+ 卷片棘轮三下轻响。 */
const shutterVoice: OneShotVoice = (ac, out, t, vel) => {
  const srcs: Seq = [
    burst(ac, out, t, 0.34 * vel, 0.001, 0.016, 'bandpass', 3400, 0.9, 0.07),
    partial(ac, out, t, 1900, 1500, 0.02, 0.06 * vel, 0.001, 0.025),
    burst(ac, out, t + 0.07, 0.26 * vel, 0.001, 0.022, 'bandpass', 2600, 0.9, 0.23),
  ]
  for (let k = 0; k < 3; k++) {
    srcs.push(
      burst(ac, out, t + 0.14 + k * 0.055, 0.05 * vel, 0.001, 0.014, 'bandpass', 1800 + k * 150, 2.0, 0.41 + k * 0.09),
    )
  }
  return srcs
}

/** 开机电铃：方波 1.1 kHz 经 22 Hz 断续，1.4 s。 */
const startBellVoice: OneShotVoice = (ac, out, t, vel) => {
  const o = ac.createOscillator()
  o.type = 'square'
  o.frequency.setValueAtTime(1100, t)
  const lp = ac.createBiquadFilter()
  lp.type = 'lowpass'
  lp.frequency.value = 3200
  const g = ac.createGain()
  g.gain.setValueAtTime(0.0001, t)
  const n = 30
  for (let i = 0; i < n; i++) {
    const at = t + i / 22
    g.gain.setValueAtTime(0.0001, at)
    g.gain.linearRampToValueAtTime(0.05 * vel, at + 0.006)
    g.gain.linearRampToValueAtTime(0.0001, at + 0.03)
  }
  o.connect(lp).connect(g).connect(out)
  o.start(t)
  o.stop(t + n / 22 + 0.05)
  done(o, [o, lp, g])
  return [o]
}

/** 压杠气缸：高通噪声「嗤」+ 一记金属咔哒。 */
const lockHissVoice: OneShotVoice = (ac, out, t, vel) => [
  burst(ac, out, t, 0.08 * vel, 0.02, 0.45, 'highpass', 3800, 0.7, 0.31),
  burst(ac, out, t + 0.02, 0.12 * vel, 0.001, 0.03, 'bandpass', 1500, 2.2, 0.57),
]

/** 过最低点风声：带通噪声 0.9 s 起落，中心频率随摆速上扬。 */
const rushVoice: OneShotVoice = (ac, out, t, vel) => {
  const s = wash(ac, t, 1.2, 0.17 + vel)
  const f = ac.createBiquadFilter()
  f.type = 'bandpass'
  f.Q.value = 0.8
  f.frequency.setValueAtTime(420 + 300 * vel, t)
  f.frequency.exponentialRampToValueAtTime(900 + 900 * vel, t + 0.45)
  f.frequency.exponentialRampToValueAtTime(380, t + 1.1)
  const g = ac.createGain()
  g.gain.setValueAtTime(0.0001, t)
  g.gain.exponentialRampToValueAtTime(Math.max(0.0002, 0.16 * vel), t + 0.42)
  g.gain.exponentialRampToValueAtTime(0.0001, t + 1.15)
  s.connect(f).connect(g).connect(out)
  done(s, [s, f, g])
  return [s]
}

const beepVoice =
  (last: boolean): OneShotVoice =>
  (ac, out, t, vel) => [partial(ac, out, t, last ? 1760 : 880, last ? 1760 : 880, 0, 0.07 * vel, 0.004, 0.09)]

export function createSpinAudio(deps: OneShotDeps = {}): SpinAudio {
  const port = createOneShotPort(deps)
  return {
    startBell: dist => port.play(startBellVoice, {dist, vel: 0.9, ...SPIN_HEAR.bell}),
    lockHiss: dist => port.play(lockHissVoice, {dist, vel: 0.8, ...SPIN_HEAR.hiss}),
    rush: vel => (vel > 0.15 ? port.play(rushVoice, {vel: Math.min(1, vel)}) : 0),
    beep: last => port.play(beepVoice(last), {vel: 0.8}),
    shutter: () => port.play(shutterVoice, {vel: 0.8}),
    tumblerBell: (dizzy, dist) =>
      port.play(dizzy ? tumblerDizzyVoice : tumblerSingleVoice, {
        dist,
        vel: 0.85,
        ...SPIN_HEAR.tumbler,
      }),
    dispose: () => port.dispose(),
  }
}
