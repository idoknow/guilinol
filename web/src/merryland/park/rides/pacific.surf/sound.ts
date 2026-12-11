/**
 * 飞艇冲浪 · 音效（12-10 重做，WebAudio 合成、零素材、无噪声——老板 12-09「嘈杂尖锐的声音都不需要」）。
 * 只五样：发船电铃、链条坡咔嗒、击水闷响（园里听得到别的船落水，按距离衰减）、快门、奖券到账。
 * 全走园区一次性音效口（park/audio/oneshot.ts → parkSfxOut），静音 / 后台 / 手势前 / 共享 AudioContext 由端口统一管。
 */
import {createOneShotPort, type OneShotDeps, type OneShotVoice} from '../../audio/oneshot.ts'

export interface SurfSound {
  bell(): number
  /** 链条坡一格咔嗒（坐在船上才调）。 */
  tick(): number
  /** 击水闷响；dist = 听者到落水点直线距离（米，缺省 = 就在船上）。 */
  splash(dist?: number): number
  shutter(): number
  reward(): number
  dispose(): void
}

type Seq = AudioScheduledSourceNode[]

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

function env(g: GainNode, t: number, peak: number, attack: number, decay: number): void {
  g.gain.setValueAtTime(0.0001, t)
  g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t + attack)
  g.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay)
}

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

/** 发船电铃：1960 Hz 铃 + 2.76 倍泛音，17 Hz 方波敲击调幅，1.2 s（同高空飞翔开转铃）。 */
const bellVoice: OneShotVoice = (ac, out, t, vel) => {
  const dur = 1.2
  const g = ac.createGain()
  g.gain.setValueAtTime(0, t)
  g.gain.linearRampToValueAtTime(0.12 * vel, t + 0.02)
  g.gain.setValueAtTime(0.12 * vel, t + dur - 0.18)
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

/** 链条咔嗒：低木音一下（三角波 190 → 120 Hz）+ 一点金属齿响（正弦 880 Hz，12 ms）。 */
const tickVoice: OneShotVoice = (ac, out, t, vel) => [
  partial(ac, out, t, 190, 120, 0.04, 0.16 * vel, 0.002, 0.06, 'triangle'),
  partial(ac, out, t, 880, 880, 0, 0.035 * vel, 0.001, 0.012),
]

/** 击水闷响：正弦 96 → 40 Hz 长尾 + 三角 210 → 85 Hz 中段 + 一声高半拍的水「啪」（正弦 620 → 300 Hz）。 */
const splashVoice: OneShotVoice = (ac, out, t, vel) => [
  partial(ac, out, t, 96, 40, 0.5, 0.5 * vel, 0.006, 0.9),
  partial(ac, out, t, 210, 85, 0.25, 0.2 * vel, 0.004, 0.45, 'triangle'),
  partial(ac, out, t + 0.02, 620, 300, 0.12, 0.06 * vel, 0.002, 0.16),
]

/** 快门：两下短促的木质咔嗒（反光镜 / 帘幕），不用噪声。 */
const shutterVoice: OneShotVoice = (ac, out, t, vel) => [
  partial(ac, out, t, 2100, 1500, 0.015, 0.09 * vel, 0.001, 0.022, 'triangle'),
  partial(ac, out, t + 0.065, 1700, 1200, 0.015, 0.08 * vel, 0.001, 0.028, 'triangle'),
]

/** 奖券到账：G5 → C6 → E6 三连扬音（同第 1 批）。 */
const rewardVoice: OneShotVoice = (ac, out, t, vel) => {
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

/** 别的船落水的听距：10 m 内满响，80 m 外不响。 */
const SPLASH_HEAR = {refM: 10, radiusM: 80} as const

export function createSurfSound(deps: OneShotDeps = {}): SurfSound {
  const port = createOneShotPort(deps)
  return {
    bell: () => port.play(bellVoice, {vel: 0.8}),
    tick: () => port.play(tickVoice, {vel: 0.7}),
    splash: dist => port.play(splashVoice, dist === undefined ? {vel: 1} : {vel: 0.85, dist, ...SPLASH_HEAR}),
    shutter: () => port.play(shutterVoice, {vel: 1}),
    reward: () => port.play(rewardVoice, {vel: 0.9}),
    dispose: () => port.dispose(),
  }
}
