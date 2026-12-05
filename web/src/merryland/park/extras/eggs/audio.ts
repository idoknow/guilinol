/**
 * 园区彩蛋音效（L1 · WebAudio 合成，零素材）：每个彩蛋只配一个短音效，走园区一次性音效口（park/audio/oneshot.ts）。
 *
 *   10 套圈大奖  铜锣三下：低频基音（带一点下滑）+ 不谐和泛音 + 长衰减，砸面一声短促的锤响；三下力度略递减
 *    6 鸽群      一哄而起的扑翅（带通噪声短拍，前密后疏）
 *    7 糖果灯杆  亮灯那一刻一声轻「叮」（玻璃铃）
 *    8 气球小贩  买到气球，橡皮气球「吱」一下
 *    9 绣球砸中  绣球落地一声闷「噗」（布团）
 *
 * 静音 / 后台标签页 / 手势前 / 距离衰减全由端口统一管；这里只管音色和每个声音听多远。
 */
import { createOneShotPort, type OneShotDeps, type OneShotVoice } from '../../audio/oneshot.ts'
import { JACKPOT } from './logic.ts'

/** 每个声音的满响半径 / 最远听距（米）。 */
export const EGG_HEAR = {
  gong: { refM: 5, radiusM: 55 },
  flutter: { refM: 4, radiusM: 32 },
  chime: { refM: 4, radiusM: 28 },
  squeak: { refM: 2, radiusM: 12 },
  thud: { refM: 3, radiusM: 26 },
} as const

export type EggVoiceId = keyof typeof EGG_HEAR

export interface EggSound {
  /** 套圈大奖第 i 下锣（0..2）；dist = 玩家到柜台的距离。 */
  gong(i: number, dist: number): number
  pigeons(dist: number): number
  lamp(dist: number): number
  balloon(): number
  xiuqiu(dist: number): number
  /** 验收探针：最近几次播放（voice、实际增益、AudioContext 时刻）。 */
  readonly log: readonly { readonly voice: EggVoiceId; readonly gain: number; readonly at: number }[]
  dispose(): void
}

type Seq = AudioScheduledSourceNode[]

/** src 播完断开 nodes（addEventListener，可叠多份收尾）。 */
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
/** 0.5 s 白噪声（每个 ctx 一份，确定性种子）。 */
function noise(ac: BaseAudioContext): AudioBuffer {
  let b = noiseCache.get(ac)
  if (b) return b
  const n = Math.floor(ac.sampleRate * 0.5)
  b = ac.createBuffer(1, n, ac.sampleRate)
  const d = b.getChannelData(0)
  let s = 0x2f6b1d
  for (let i = 0; i < n; i++) {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    d[i] = (s / 4294967296) * 2 - 1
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

/** 噪声短包：type 滤波，freq / q；返回 source。 */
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
  s.start(t, offset % 0.4)
  s.stop(t + attack + decay + 0.03)
  done(s, [s, f, g])
  return s
}

/** 正弦分音：频率 f0 → f1（ramp 秒内指数滑），包络 attack / decay。 */
function partial(ac: BaseAudioContext, out: AudioNode, t: number, f0: number, f1: number, ramp: number, peak: number, attack: number, decay: number): OscillatorNode {
  const o = ac.createOscillator()
  o.type = 'sine'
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

/** 铜锣基音（Hz）：约 B2，挂在立杆上的小手锣往低处压一点，听着「哐」而不「叮」。 */
export const GONG_F0 = 118
/**
 * 铜锣分音：[频率比, 相对幅度, 衰减秒]。比值取圆板振型一类的不谐和数（不是整数倍），
 * 低处两根成对微失谐出「嗡嗡」拍频，高处衰得快，越往后越只剩低沉的长尾。
 */
export const GONG_PARTIALS: readonly (readonly [number, number, number])[] = [
  [1, 0.5, 5.8],
  [1.006, 0.22, 5.4],
  [1.53, 0.3, 4.4],
  [2.08, 0.24, 3.4],
  [2.71, 0.17, 2.6],
  [3.37, 0.12, 2.0],
  [4.14, 0.08, 1.4],
  [5.29, 0.05, 1.0],
  [6.83, 0.03, 0.7],
]
/** 锣声总长（秒，含尾巴）：最长分音 5.8 s + 起音。 */
export const GONG_TAIL_S = 5.9

/** 铜锣一下：vel 0..1。 */
export const gongVoice: OneShotVoice = (ac, out, t, vel) => {
  const srcs: Seq = []
  // 锣面整体走一个低通：砸下去亮、尾巴发闷；离得远（vel 小）本来就闷一些
  const lp = ac.createBiquadFilter()
  lp.type = 'lowpass'
  lp.Q.value = 0.5
  lp.frequency.setValueAtTime(3600 + 2400 * vel, t)
  lp.frequency.exponentialRampToValueAtTime(800, t + 3)
  const bus = ac.createGain()
  bus.gain.value = 0.55 * vel
  lp.connect(bus).connect(out)
  // 基音带一点下滑（中国锣「哐——」往下走的那一下）；泛音跟着微滑
  for (const [r, a, d] of GONG_PARTIALS) {
    const f = GONG_F0 * r
    const glide = r < 2.2 ? 1.025 : 1.008
    srcs.push(partial(ac, lp, t, f * glide, f, 0.5, a, r < 1.6 ? 0.012 : 0.004, d))
  }
  // 中段泛音慢慢「涨」上来再落（锣特有的余音膨胀）
  srcs.push(partial(ac, lp, t, GONG_F0 * 3.02, GONG_F0 * 3.0, 1.2, 0.07 * vel, 0.35, 1.6))
  // 锤头砸面：短促的木头敲击 + 一丝金属擦响
  srcs.push(partial(ac, bus, t, 190, 80, 0.06, 0.45, 0.002, 0.07))
  srcs.push(burst(ac, bus, t, 0.22 * vel, 0.001, 0.05, 'bandpass', 2400, 1.2, 0.07))
  done(srcs[0]!, [lp, bus])
  return srcs
}

/** 鸽群起飞：两股扑翅交错，前 0.4 s 密、后面疏，整体 ≈ 0.9 s。 */
export const flutterVoice: OneShotVoice = (ac, out, t, vel) => {
  const srcs: Seq = []
  let k = 0
  for (const [t0, gap, n, freq] of [
    [0, 0.055, 11, 1150],
    [0.03, 0.07, 8, 820],
  ] as const) {
    let at = t + t0
    for (let i = 0; i < n; i++) {
      const fade = 1 - i / n
      const jit = ((Math.imul(k + 7, 2654435761) >>> 0) / 4294967296) * 0.012
      srcs.push(burst(ac, out, at + jit, 0.32 * vel * (0.35 + 0.65 * fade), 0.004, 0.03, 'bandpass', freq * (0.9 + 0.2 * fade), 0.9, k * 0.031))
      at += gap * (1 + (1 - fade) * 0.8)
      k++
    }
  }
  return srcs
}

/** 糖果灯亮：一声轻「叮」（玻璃铃：基音 + 2.76 / 5.4 倍不谐和泛音），≈ 1.2 s。 */
export const chimeVoice: OneShotVoice = (ac, out, t, vel) => [
  partial(ac, out, t, 1318.5, 1318.5, 0, 0.16 * vel, 0.003, 1.15),
  partial(ac, out, t, 1318.5 * 2.76, 1318.5 * 2.76, 0, 0.05 * vel, 0.002, 0.45),
  partial(ac, out, t, 1318.5 * 5.4, 1318.5 * 5.4, 0, 0.02 * vel, 0.001, 0.18),
]

/** 买到气球：橡皮「吱」——带通锯齿，音高上挑再回落，≈ 0.25 s。 */
export const squeakVoice: OneShotVoice = (ac, out, t, vel) => {
  const o = ac.createOscillator()
  o.type = 'sawtooth'
  o.frequency.setValueAtTime(520, t)
  o.frequency.exponentialRampToValueAtTime(780, t + 0.09)
  o.frequency.exponentialRampToValueAtTime(610, t + 0.22)
  const vib = ac.createOscillator()
  vib.frequency.value = 31
  const vg = ac.createGain()
  vg.gain.value = 18
  vib.connect(vg).connect(o.frequency)
  const f = ac.createBiquadFilter()
  f.type = 'bandpass'
  f.frequency.value = 1300
  f.Q.value = 3.2
  const g = ac.createGain()
  env(g, t, 0.4 * vel, 0.02, 0.22)
  o.connect(f).connect(g).connect(out)
  o.start(t)
  o.stop(t + 0.28)
  vib.start(t)
  vib.stop(t + 0.28)
  done(o, [o, vib, vg, f, g])
  return [o, vib]
}

/** 绣球落地：布团闷「噗」——低通噪声 + 下滑低音，≈ 0.15 s。 */
export const thudVoice: OneShotVoice = (ac, out, t, vel) => [
  burst(ac, out, t, 0.42 * vel, 0.003, 0.11, 'lowpass', 520, 0.7, 0.21),
  partial(ac, out, t, 95, 52, 0.1, 0.38 * vel, 0.003, 0.12),
]

export function createEggSound(deps: OneShotDeps & { readonly trace?: boolean } = {}): EggSound {
  const port = createOneShotPort(deps)
  const log: { voice: EggVoiceId; gain: number; at: number }[] = []
  const play = (voice: EggVoiceId, fn: OneShotVoice, dist: number | undefined, vel: number) => {
    const g = port.play(fn, { dist, vel, ...EGG_HEAR[voice] })
    if (deps.trace && g > 0) {
      log.push({ voice, gain: g, at: port.now() })
      if (log.length > 12) log.shift()
    }
    return g
  }
  return {
    gong: (i, dist) => play('gong', gongVoice, dist, JACKPOT.gongVel[i] ?? 0.7),
    pigeons: dist => play('flutter', flutterVoice, dist, 0.8),
    lamp: dist => play('chime', chimeVoice, dist, 0.7),
    balloon: () => play('squeak', squeakVoice, undefined, 0.8),
    xiuqiu: dist => play('thud', thudVoice, dist, 0.8),
    log,
    dispose: () => port.dispose(),
  }
}
