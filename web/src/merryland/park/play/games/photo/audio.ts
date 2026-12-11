/**
 * IDOK-644 V1 合影打卡音效（WebAudio 合成，零素材）：走园区一次性音效口（park/audio/oneshot.ts）。
 *
 *   tick     3·2·1 每拍一声木鱼（最后一拍高一点）
 *   shutter  老木箱相机快门「咔—嚓」+ 镁光灯「噗」
 *   good     本机这张笑得正好：两声清亮小铃
 *
 * 静音 / 后台标签页 / 手势前由端口统一管；声源就在耳边（本机在座才响）。
 */
import {createOneShotPort, type OneShotDeps, type OneShotVoice} from '../../../audio/oneshot.ts'

export interface PhotoAudio {
  tick(last: boolean): void
  shutter(): void
  good(): void
  dispose(): void
}

const done = (src: AudioScheduledSourceNode, nodes: readonly AudioNode[]) => {
  src.addEventListener(
    'ended',
    () => {
      for (const n of nodes) {
        try {
          n.disconnect()
        } catch {
          /* 已断开 */
        }
      }
    },
    {once: true},
  )
}

const noiseCache = new WeakMap<BaseAudioContext, AudioBuffer>()
/** 0.3 s 白噪声（每个 ctx 一份，确定性种子）。 */
function noise(ac: BaseAudioContext): AudioBuffer {
  let b = noiseCache.get(ac)
  if (b) return b
  const n = Math.floor(ac.sampleRate * 0.3)
  b = ac.createBuffer(1, n, ac.sampleRate)
  const d = b.getChannelData(0)
  let s = 0x2f6e1d
  for (let i = 0; i < n; i++) {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    d[i] = (s / 4294967296) * 2 - 1
  }
  noiseCache.set(ac, b)
  return b
}

function env(g: GainNode, t: number, peak: number, attack: number, decay: number): void {
  g.gain.setValueAtTime(0.0001, t)
  g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t + attack)
  g.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay)
}

function tone(
  ac: BaseAudioContext,
  out: AudioNode,
  t: number,
  type: OscillatorType,
  f0: number,
  f1: number,
  peak: number,
  attack: number,
  decay: number,
): OscillatorNode {
  const o = ac.createOscillator()
  o.type = type
  o.frequency.setValueAtTime(f0, t)
  if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(f1, t + attack + decay)
  const g = ac.createGain()
  env(g, t, peak, attack, decay)
  o.connect(g).connect(out)
  o.start(t)
  o.stop(t + attack + decay + 0.03)
  done(o, [o, g])
  return o
}

function burst(
  ac: BaseAudioContext,
  out: AudioNode,
  t: number,
  type: BiquadFilterType,
  freq: number,
  q: number,
  peak: number,
  attack: number,
  decay: number,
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
  s.start(t)
  s.stop(t + attack + decay + 0.02)
  done(s, [s, f, g])
  return s
}

const tick =
  (last: boolean): OneShotVoice =>
  (ac, out, t, vel) => [
    tone(ac, out, t, 'triangle', last ? 1180 : 880, last ? 1100 : 820, 0.32 * vel, 0.003, 0.09),
    burst(ac, out, t, 'bandpass', 2400, 3, 0.12 * vel, 0.002, 0.025),
  ]

const shutter: OneShotVoice = (ac, out, t, vel) => [
  // 咔：机械拨片
  burst(ac, out, t, 'highpass', 2600, 0.8, 0.42 * vel, 0.002, 0.035),
  tone(ac, out, t, 'sine', 170, 90, 0.3 * vel, 0.003, 0.07),
  // 嚓：帘幕回位
  burst(ac, out, t + 0.075, 'highpass', 3400, 0.8, 0.3 * vel, 0.002, 0.04),
  // 噗：镁光盘
  burst(ac, out, t + 0.01, 'bandpass', 900, 0.7, 0.2 * vel, 0.012, 0.32),
]

const good: OneShotVoice = (ac, out, t, vel) => [
  tone(ac, out, t + 0.12, 'sine', 1318.5, 1318.5, 0.16 * vel, 0.004, 0.32),
  tone(ac, out, t + 0.2, 'sine', 1760, 1760, 0.13 * vel, 0.004, 0.42),
]

export function createPhotoAudio(deps?: OneShotDeps): PhotoAudio {
  const port = createOneShotPort(deps)
  return {
    tick: last => void port.play(tick(last), {vel: 1}),
    shutter: () => void port.play(shutter, {vel: 1}),
    good: () => void port.play(good, {vel: 1}),
    dispose: () => port.dispose(),
  }
}
