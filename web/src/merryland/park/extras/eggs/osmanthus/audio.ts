/**
 * 进门桂花 · 音效（L1 · WebAudio 合成，零素材），走园区一次性音效口（静音 / 后台 / 手势前 / 距离衰减统一由端口管）。
 *
 *   rustle  摇树：一声枝干闷响 + 一大片叶子沙沙（带通噪声，先密后疏）
 *   gust    阵风：低通噪声一口气涌上来再落下（约 2.4 s），离树 30 m 外听不到
 *   chime   领到券：五声音阶四个小铃往上走（宫商角徵），落花声里一串金
 */
import { createOneShotPort, type OneShotDeps, type OneShotVoice } from '../../../audio/oneshot.ts'

export const OSM_HEAR = {
  rustle: { refM: 5, radiusM: 30 },
  gust: { refM: 8, radiusM: 32 },
  chime: { refM: 2, radiusM: 10 },
} as const

const noiseCache = new WeakMap<BaseAudioContext, AudioBuffer>()
function noise(ac: BaseAudioContext): AudioBuffer {
  let b = noiseCache.get(ac)
  if (b) return b
  const n = Math.floor(ac.sampleRate * 1.2)
  b = ac.createBuffer(1, n, ac.sampleRate)
  const d = b.getChannelData(0)
  let s = 0x51a7e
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

function band(ac: BaseAudioContext, out: AudioNode, t: number, peak: number, attack: number, decay: number, type: BiquadFilterType, freq: number, q: number, offset: number): AudioBufferSourceNode {
  const s = ac.createBufferSource()
  s.buffer = noise(ac)
  const f = ac.createBiquadFilter()
  f.type = type
  f.frequency.value = freq
  f.Q.value = q
  const g = ac.createGain()
  env(g, t, peak, attack, decay)
  s.connect(f).connect(g).connect(out)
  s.start(t, offset % 1)
  s.stop(t + attack + decay + 0.05)
  return s
}

function bell(ac: BaseAudioContext, out: AudioNode, t: number, f0: number, peak: number, decay: number): OscillatorNode[] {
  return [
    [1, peak],
    [2.76, peak * 0.3],
    [5.4, peak * 0.1],
  ].map(([m, p]) => {
    const o = ac.createOscillator()
    o.type = 'sine'
    o.frequency.value = f0 * m!
    const g = ac.createGain()
    env(g, t, p!, 0.003, decay / m!)
    o.connect(g).connect(out)
    o.start(t)
    o.stop(t + decay + 0.05)
    return o
  })
}

/** 摇树：枝干一下闷响 + 叶子沙沙（≈ 1.1 s）。 */
export const rustleVoice: OneShotVoice = (ac, out, t, vel) => {
  const srcs: AudioScheduledSourceNode[] = []
  srcs.push(band(ac, out, t, 0.5 * vel, 0.006, 0.16, 'lowpass', 260, 0.9, 0.1))
  srcs.push(band(ac, out, t + 0.02, 0.22 * vel, 0.12, 0.85, 'bandpass', 2400, 0.7, 0.33))
  let at = t + 0.03
  for (let i = 0; i < 16; i++) {
    const fade = 1 - i / 16
    srcs.push(band(ac, out, at, 0.16 * vel * (0.3 + 0.7 * fade), 0.008, 0.06, 'bandpass', 3300 + ((i * 977) % 1400), 1.1, i * 0.071))
    at += 0.045 * (1 + (1 - fade) * 1.2)
  }
  return srcs
}

/** 阵风：低通噪声涌起落下，截止频率跟着走（≈ 2.4 s）。 */
export const gustVoice: OneShotVoice = (ac, out, t, vel) => {
  const s = ac.createBufferSource()
  s.buffer = noise(ac)
  s.loop = true
  const f = ac.createBiquadFilter()
  f.type = 'lowpass'
  f.Q.value = 0.6
  f.frequency.setValueAtTime(420, t)
  f.frequency.exponentialRampToValueAtTime(1500, t + 0.9)
  f.frequency.exponentialRampToValueAtTime(380, t + 2.4)
  const g = ac.createGain()
  g.gain.setValueAtTime(0.0001, t)
  g.gain.exponentialRampToValueAtTime(Math.max(0.0002, 0.2 * vel), t + 0.8)
  g.gain.exponentialRampToValueAtTime(0.0001, t + 2.4)
  s.connect(f).connect(g).connect(out)
  s.start(t)
  s.stop(t + 2.5)
  return [s]
}

/** 领券：E6 G6 A6 C7 四个小铃往上走，最后一个留长一点。 */
export const chimeVoice: OneShotVoice = (ac, out, t, vel) => [
  ...bell(ac, out, t + 0.05, 1318.5, 0.1 * vel, 0.6),
  ...bell(ac, out, t + 0.14, 1568.0, 0.1 * vel, 0.6),
  ...bell(ac, out, t + 0.23, 1760.0, 0.11 * vel, 0.7),
  ...bell(ac, out, t + 0.34, 2093.0, 0.12 * vel, 1.2),
]

export interface OsmSound {
  rustle(dist: number): number
  gust(dist: number, power: number): number
  chime(): number
  dispose(): void
}

export function createOsmSound(deps: OneShotDeps = {}): OsmSound {
  const port = createOneShotPort(deps)
  return {
    rustle: dist => port.play(rustleVoice, { dist, ...OSM_HEAR.rustle, vel: 0.9 }),
    gust: (dist, power) => port.play(gustVoice, { dist, ...OSM_HEAR.gust, vel: 0.5 + 0.5 * power }),
    chime: () => port.play(chimeVoice, { ...OSM_HEAR.chime, vel: 0.8 }),
    dispose: () => port.dispose(),
  }
}
