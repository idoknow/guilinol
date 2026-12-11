/**
 * 惊涛骇浪（pirate.storm）专属音效（12-10 重做，WebAudio 合成，零素材）：全部走园区一次性音效口
 * （park/audio/oneshot.ts → parkSfxOut）——不新建 / 关闭 AudioContext，静音跟 glol.rideSoundMuted、音量跟主城总音量，
 * 手势前 / 后台标签页不出声，距离衰减由端口统一管；dispose 掐断全部在响节点。
 * 只用乐音（老板 12-09：嘈杂尖锐的都不要；园区噪声源 PARK_SYNTH_NOISE = 0，这里干脆不用噪声）：
 *
 * shipBell  船钟：开船前「当当当」三下、停稳后两下（站台附近都听得到）
 * horn      起浪汽笛：低沉双音，主盘起转时一声
 * clank     压杠落锁 / 松开一记金属声
 * beep      抓拍倒数提示音（last = 最后一声高八度）
 * shutter   抓拍快门 + 卷片（音高短促，不用噪声）
 */
import {createOneShotPort, type OneShotDeps, type OneShotVoice} from '../../audio/oneshot.ts'

/** 每个声音的满响半径 / 最远听距（米）；倒数 / 快门就在耳边，不设距离。 */
export const STORM_HEAR = {
  bell: {refM: 8, radiusM: 60},
  horn: {refM: 10, radiusM: 80},
  clank: {refM: 4, radiusM: 30},
} as const

export interface StormSound {
  /** 船钟；n = 敲几下，dist = 听者到设备距离（米）。 */
  shipBell(n: number, dist?: number): number
  /** 起浪汽笛。 */
  horn(dist?: number): number
  /** 压杠落锁 / 松开。 */
  clank(dist?: number): number
  beep(last: boolean): number
  shutter(): number
  dispose(): void
}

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

/** 安全包络：t 起 attack 秒升到 peak，再 decay 秒指数衰到静音（绝无阶跃爆音）。 */
function env(g: GainNode, t: number, peak: number, attack: number, decay: number): void {
  g.gain.setValueAtTime(0.0001, t)
  g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t + attack)
  g.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay)
}

/** 单分音：f0 → f1（ramp 秒内指数滑，ramp 0 = 不滑）。 */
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
  if (f1 !== f0 && ramp > 0) o.frequency.exponentialRampToValueAtTime(f1, t + ramp)
  const g = ac.createGain()
  env(g, t, peak, attack, decay)
  o.connect(g).connect(out)
  o.start(t)
  o.stop(t + attack + decay + 0.05)
  done(o, [o, g])
  return o
}

/** 铜船钟一击（基音 + 非谐泛音，长尾）。 */
function bellStrike(ac: BaseAudioContext, out: AudioNode, t: number, vel: number): OscillatorNode[] {
  const f = 587.33
  return [
    partial(ac, out, t, f, f, 0, 0.15 * vel, 0.003, 1.6),
    partial(ac, out, t, f * 2.0, f * 2.0, 0, 0.06 * vel, 0.002, 0.9),
    partial(ac, out, t, f * 2.74, f * 2.74, 0, 0.035 * vel, 0.002, 0.5),
    partial(ac, out, t, f * 0.5, f * 0.5, 0, 0.05 * vel, 0.01, 1.9),
  ]
}

const bellVoice =
  (n: number): OneShotVoice =>
  (ac, out, t, vel) => {
    const srcs: OscillatorNode[] = []
    for (let i = 0; i < n; i++) srcs.push(...bellStrike(ac, out, t + i * 0.42, vel * (i === n - 1 ? 1 : 0.85)))
    return srcs
  }

/** 汽笛：锯齿双音（D2 + A2）过低通，缓起 1.7 s。 */
const hornVoice: OneShotVoice = (ac, out, t, vel) => {
  const lp = ac.createBiquadFilter()
  lp.type = 'lowpass'
  lp.frequency.value = 520
  lp.Q.value = 0.6
  const g = ac.createGain()
  g.gain.setValueAtTime(0.0001, t)
  g.gain.exponentialRampToValueAtTime(0.11 * vel, t + 0.25)
  g.gain.setValueAtTime(0.11 * vel, t + 1.3)
  g.gain.exponentialRampToValueAtTime(0.0001, t + 1.75)
  lp.connect(g).connect(out)
  const oscs: OscillatorNode[] = []
  for (const f of [73.42, 110, 146.83]) {
    const o = ac.createOscillator()
    o.type = 'sawtooth'
    o.frequency.setValueAtTime(f * 0.97, t)
    o.frequency.exponentialRampToValueAtTime(f, t + 0.3)
    o.connect(lp)
    o.start(t)
    o.stop(t + 1.8)
    oscs.push(o)
  }
  done(oscs[0], [...oscs, lp, g])
  return oscs
}

/** 压杠：低沉金属「咚」+ 一记短高泛音。 */
const clankVoice: OneShotVoice = (ac, out, t, vel) => [
  partial(ac, out, t, 330, 300, 0.05, 0.12 * vel, 0.002, 0.16, 'triangle'),
  partial(ac, out, t, 1240, 1240, 0, 0.03 * vel, 0.001, 0.06),
]

const beepVoice =
  (last: boolean): OneShotVoice =>
  (ac, out, t, vel) => [partial(ac, out, t, last ? 1760 : 880, last ? 1760 : 880, 0, 0.07 * vel, 0.004, 0.09)]

/** 快门：两记短促音高「咔-嚓」+ 卷片三下轻响。 */
const shutterVoice: OneShotVoice = (ac, out, t, vel) => {
  const srcs: OscillatorNode[] = [
    partial(ac, out, t, 1900, 1400, 0.02, 0.09 * vel, 0.001, 0.03, 'triangle'),
    partial(ac, out, t + 0.07, 1500, 1100, 0.02, 0.07 * vel, 0.001, 0.035, 'triangle'),
  ]
  for (let k = 0; k < 3; k++) srcs.push(partial(ac, out, t + 0.15 + k * 0.055, 2200 + k * 120, 2200 + k * 120, 0, 0.02 * vel, 0.001, 0.015))
  return srcs
}

export function createStormSound(deps: OneShotDeps = {}): StormSound {
  const port = createOneShotPort(deps)
  return {
    shipBell: (n, dist) => port.play(bellVoice(Math.max(1, Math.min(4, Math.round(n)))), {dist, vel: 0.85, ...STORM_HEAR.bell}),
    horn: dist => port.play(hornVoice, {dist, vel: 0.9, ...STORM_HEAR.horn}),
    clank: dist => port.play(clankVoice, {dist, vel: 0.8, ...STORM_HEAR.clank}),
    beep: last => port.play(beepVoice(last), {vel: 0.8}),
    shutter: () => port.play(shutterVoice, {vel: 0.8}),
    dispose: () => port.dispose(),
  }
}
