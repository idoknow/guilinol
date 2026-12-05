/**
 * 园区彩蛋音效（L1 · WebAudio 合成，零素材）：每个瞬间只配一个短音效，走园区一次性音效口（park/audio/oneshot.ts）。
 *
 * 第一批：
 *    1 吉祥物      击掌「啪」（几道极短的带通噪声叠成一拍）；合影快门「咔嚓」（反光镜 + 帘幕两下轻响）
 *    2 钟楼整点    小铜钟「当」：钟的五根主分音（哼音 / 基音 / 小三度 / 五度 / 名义音）+ 高处泛音 + 锤头一下金属轻响
 *    3 锦鲤喂食    鱼食落水「扑通」（上滑的气泡音 + 一丝水溅）；锦鲤抢食一阵水花（前密后疏的拍水）
 *    4 夜场烟花    出水哨音（上扬的细哨 + 气声）；炸开「嘭」（低频闷响 + 宽带爆音 + 一串渐稀的噼啪）；都按距离 / 343 m/s 晚到
 *    5 隐藏印章    石印落纸「咚」（短促的木石闷响）
 *
 * 第二批：
 *   10 套圈大奖  铜锣三下：低频基音（带一点下滑）+ 不谐和泛音 + 长衰减，砸面一声短促的锤响；三下力度略递减
 *    6 鸽群      一哄而起的扑翅（带通噪声短拍，前密后疏）
 *    7 糖果灯杆  亮灯那一刻一声轻「叮」（玻璃铃）
 *    8 气球小贩  买到气球，橡皮气球「吱」一下
 *    9 绣球砸中  绣球落地一声闷「噗」（布团）
 *
 * 静音 / 后台标签页 / 手势前 / 距离衰减全由端口统一管；这里只管音色和每个声音听多远。
 */
import { createOneShotPort, type OneShotDeps, type OneShotVoice } from '../../audio/oneshot.ts'
import { FIREWORK, JACKPOT, soundDelay } from './logic.ts'

/** 每个声音的满响半径 / 最远听距（米）。 */
export const EGG_HEAR = {
  gong: { refM: 5, radiusM: 55 },
  flutter: { refM: 4, radiusM: 32 },
  chime: { refM: 4, radiusM: 28 },
  squeak: { refM: 2, radiusM: 12 },
  thud: { refM: 3, radiusM: 26 },
  // 第一批
  bell: { refM: 8, radiusM: 50 },
  whistle: { refM: 30, radiusM: 230 },
  /** 炸点在 28–42 m 高空：满响半径从炸点算，最远听距盖住整个可见距离（桌面 260 m）。 */
  boom: { refM: 45, radiusM: 330 },
  clap: { refM: 2, radiusM: 14 },
  shutter: { refM: 2, radiusM: 10 },
  plop: { refM: 3, radiusM: 20 },
  splash: { refM: 4, radiusM: 24 },
  stamp: { refM: 2, radiusM: 12 },
} as const

export type EggVoiceId = keyof typeof EGG_HEAR

export interface EggSound {
  /** 钟楼一下（锤砸上钟身那一帧）；dist = 玩家到楼脚的距离。 */
  bell(dist: number): number
  /** 烟花出水哨音；dist = 听者到出水点直线距离，声音晚 dist / 343 秒到。 */
  whistle(dist: number): number
  /** 烟花炸开；dist = 听者到炸点直线距离，声音晚 dist / 343 秒到。 */
  boom(dist: number): number
  /** 和皮索击掌；dist = 玩家到皮索。 */
  clap(dist: number): number
  /** 合影快门（玩家自己拍，就在耳边）。 */
  shutter(): number
  /** 头一粒鱼食落水；dist = 玩家到落水点。 */
  plop(dist: number): number
  /** 锦鲤抢食水花；dist = 玩家到咬饵那条鱼。 */
  splash(dist: number): number
  /** 隐藏印章落纸；dist = 玩家到印台。 */
  stamp(dist: number): number
  /** 套圈大奖第 i 下锣（0..2）；dist = 玩家到柜台的距离。 */
  gong(i: number, dist: number): number
  pigeons(dist: number): number
  lamp(dist: number): number
  balloon(): number
  xiuqiu(dist: number): number
  /** 验收探针：最近几次播放（voice、实际增益、排声那一帧的 AudioContext 时刻、传声延迟秒）。 */
  readonly log: readonly { readonly voice: EggVoiceId; readonly gain: number; readonly at: number; readonly delay: number }[]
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

/** 循环白噪声源（长于 0.5 s 的噪声段用；从 offset 起播，免得每次同一段）。 */
function wash(ac: BaseAudioContext, t: number, len: number, offset: number): AudioBufferSourceNode {
  const s = ac.createBufferSource()
  s.buffer = noise(ac)
  s.loop = true
  s.start(t, offset % 0.4)
  s.stop(t + len)
  return s
}

// ── 第一批 ────────────────────────────────────────────────────────────────

/** 小铜钟基音（Hz）：口径不到 1 m 的钟亭小钟，约 G4，钟楼「当」而不「叮」。 */
export const BELL_F0 = 392
/**
 * 钟的分音：[频率比, 相对幅度, 衰减秒]。教堂钟的经典五音（哼音 0.5 / 基音 1 / 小三度 1.2 / 五度 1.5 / 名义音 2）
 * 再加几根高处泛音；基音旁一根微失谐出慢拍频，哼音衰得最慢，尾巴越往后越低沉。
 */
export const BELL_PARTIALS: readonly (readonly [number, number, number])[] = [
  [0.5, 0.26, 2.8],
  [1, 0.34, 2.2],
  [1.004, 0.12, 2.0],
  [1.19, 0.2, 1.6],
  [1.5, 0.1, 1.2],
  [2.0, 0.2, 1.1],
  [2.51, 0.07, 0.75],
  [2.66, 0.05, 0.6],
  [3.01, 0.045, 0.5],
  [4.07, 0.025, 0.32],
]
/** 一下钟声总长（秒，含尾巴）。 */
export const BELL_TAIL_S = 2.9

/** 钟楼一下：vel 0..1（远处 vel 小，低通也压得更低）。 */
export const bellVoice: OneShotVoice = (ac, out, t, vel) => {
  const srcs: Seq = []
  const lp = ac.createBiquadFilter()
  lp.type = 'lowpass'
  lp.Q.value = 0.5
  lp.frequency.setValueAtTime(2200 + 3400 * vel, t)
  lp.frequency.exponentialRampToValueAtTime(1100, t + 2)
  const bus = ac.createGain()
  bus.gain.value = 0.5 * vel
  lp.connect(bus).connect(out)
  for (const [r, a, d] of BELL_PARTIALS) srcs.push(partial(ac, lp, t, BELL_F0 * r, BELL_F0 * r, 0, a, r < 1.6 ? 0.004 : 0.002, d))
  // 锤头砸钟：一下极短的金属轻响
  srcs.push(burst(ac, bus, t, 0.16 * vel, 0.001, 0.025, 'bandpass', 3200, 1.4, 0.13))
  done(srcs[0]!, [lp, bus])
  return srcs
}

/** 哨音时长：出水到将近炸点（略短于升空，炸响前收住）。 */
export const WHISTLE_S = FIREWORK.riseS * 0.92

/** 烟花出水：细哨从 1.1 kHz 上扬到 2.6 kHz，带一点颤和气声，越往上越弱。 */
export const whistleVoice: OneShotVoice = (ac, out, t, vel) => {
  const len = WHISTLE_S
  const o = ac.createOscillator()
  o.type = 'sine'
  o.frequency.setValueAtTime(1100, t)
  o.frequency.exponentialRampToValueAtTime(2600, t + len)
  const vib = ac.createOscillator()
  vib.frequency.value = 13
  const vg = ac.createGain()
  vg.gain.value = 22
  vib.connect(vg).connect(o.frequency)
  const g = ac.createGain()
  g.gain.setValueAtTime(0.0001, t)
  g.gain.exponentialRampToValueAtTime(0.14 * vel, t + 0.06)
  g.gain.exponentialRampToValueAtTime(0.085 * vel, t + len * 0.7)
  g.gain.exponentialRampToValueAtTime(0.0001, t + len)
  o.connect(g).connect(out)
  o.start(t)
  o.stop(t + len + 0.02)
  vib.start(t)
  vib.stop(t + len + 0.02)
  // 气声：跟着哨走的窄带噪声
  const n = wash(ac, t, len + 0.02, 0.17)
  const f = ac.createBiquadFilter()
  f.type = 'bandpass'
  f.Q.value = 4
  f.frequency.setValueAtTime(1500, t)
  f.frequency.exponentialRampToValueAtTime(3000, t + len)
  const ng = ac.createGain()
  ng.gain.setValueAtTime(0.0001, t)
  ng.gain.exponentialRampToValueAtTime(0.07 * vel, t + 0.05)
  ng.gain.exponentialRampToValueAtTime(0.0001, t + len)
  n.connect(f).connect(ng).connect(out)
  done(o, [o, vib, vg, g])
  done(n, [n, f, ng])
  return [o, vib, n]
}

/** 炸开尾巴里噼啪的个数 / 时长（秒）。 */
const CRACKLE = { n: 9, span: 1.3 } as const
/** 炸开整声长（秒）：闷响 ≈ 1 s，噼啪拖到 ≈ 1.6 s。 */
export const BOOM_TAIL_S = 1.7

/** 烟花炸开「嘭」：低频闷响 + 宽带爆音（远处 vel 小，低通压得更闷）+ 一串渐稀的噼啪（近处才有）。 */
export const boomVoice: OneShotVoice = (ac, out, t, vel) => {
  const srcs: Seq = []
  const lp = ac.createBiquadFilter()
  lp.type = 'lowpass'
  lp.Q.value = 0.6
  lp.frequency.setValueAtTime(500 + 3200 * vel, t)
  lp.frequency.exponentialRampToValueAtTime(260 + 600 * vel, t + 0.6)
  lp.connect(out)
  // 闷响：下沉的低频
  srcs.push(partial(ac, out, t, 82, 36, 0.45, 0.38 * vel, 0.006, 0.95))
  // 爆音：宽带噪声，起得快、散得慢
  const n = wash(ac, t, 1.05, 0.29)
  const ng = ac.createGain()
  env(ng, t, 0.45 * vel, 0.004, 1)
  n.connect(ng).connect(lp)
  srcs.push(n)
  done(n, [n, ng, lp])
  // 噼啪：火星烧开，前密后疏、越来越轻
  if (vel > 0.2) {
    for (let k = 0; k < CRACKLE.n; k++) {
      const u = (k + 1) / (CRACKLE.n + 1)
      const at = t + 0.18 + CRACKLE.span * u * u + (((Math.imul(k + 3, 2654435761) >>> 0) / 4294967296) - 0.5) * 0.05
      srcs.push(burst(ac, out, at, 0.07 * vel * (1 - u * 0.7), 0.001, 0.018, 'highpass', 3800, 0.7, k * 0.043))
    }
  }
  return srcs
}

/** 击掌「啪」：三道极短的带通噪声（两只手掌先后碰上）叠一下短尾，≈ 0.12 s。皮索戴着绒手套，中频偏闷。 */
export const clapVoice: OneShotVoice = (ac, out, t, vel) => [
  burst(ac, out, t, 0.8 * vel, 0.001, 0.012, 'bandpass', 1250, 1.1, 0.05),
  burst(ac, out, t + 0.007, 0.66 * vel, 0.001, 0.012, 'bandpass', 1500, 1.1, 0.11),
  burst(ac, out, t + 0.015, 0.56 * vel, 0.001, 0.09, 'bandpass', 1100, 0.8, 0.19),
]

/** 合影快门「咔嚓」：反光镜抬起一下、帘幕落下一下，≈ 0.11 s。 */
export const shutterVoice: OneShotVoice = (ac, out, t, vel) => [
  burst(ac, out, t, 0.36 * vel, 0.001, 0.016, 'bandpass', 3400, 0.9, 0.07),
  partial(ac, out, t, 1900, 1500, 0.02, 0.07 * vel, 0.001, 0.025),
  burst(ac, out, t + 0.07, 0.28 * vel, 0.001, 0.022, 'bandpass', 2600, 0.9, 0.23),
]

/** 鱼食落水「扑通」：气泡上滑的一声 + 一丝水溅，≈ 0.15 s。 */
export const plopVoice: OneShotVoice = (ac, out, t, vel) => [
  partial(ac, out, t, 360, 980, 0.07, 0.24 * vel, 0.002, 0.11),
  burst(ac, out, t, 0.1 * vel, 0.002, 0.05, 'bandpass', 2400, 0.8, 0.31),
  partial(ac, out, t, 150, 90, 0.05, 0.12 * vel, 0.002, 0.06),
]

/** 锦鲤抢食：一阵拍水（带通噪声短拍，前密后疏、越拍越轻）夹两个小气泡，≈ 0.7 s。 */
export const splashVoice: OneShotVoice = (ac, out, t, vel) => {
  const srcs: Seq = []
  let at = t
  for (let k = 0; k < 7; k++) {
    const fade = 1 - k / 7
    const jit = ((Math.imul(k + 11, 2654435761) >>> 0) / 4294967296) * 0.02
    srcs.push(burst(ac, out, at + jit, 0.55 * vel * (0.35 + 0.65 * fade), 0.002, 0.05 + 0.03 * (1 - fade), 'bandpass', 1300 + 500 * fade, 0.8, k * 0.053))
    at += 0.05 + 0.06 * (1 - fade)
  }
  srcs.push(partial(ac, out, t + 0.09, 520, 1250, 0.05, 0.14 * vel, 0.002, 0.07))
  srcs.push(partial(ac, out, t + 0.31, 610, 1400, 0.05, 0.1 * vel, 0.002, 0.06))
  return srcs
}

/** 石印落纸「咚」：短促的木石闷响（下沉的低中频 + 一下贴纸的轻拍），≈ 0.18 s。 */
export const stampVoice: OneShotVoice = (ac, out, t, vel) => [
  partial(ac, out, t, 240, 165, 0.05, 0.32 * vel, 0.002, 0.16),
  partial(ac, out, t, 560, 480, 0.03, 0.08 * vel, 0.001, 0.05),
  burst(ac, out, t, 0.18 * vel, 0.001, 0.03, 'lowpass', 1500, 0.7, 0.37),
]

/** 把 voice 整体往后挪 s 秒（声音从远处传来：同帧排声、晚到耳边）。 */
export function delayed(voice: OneShotVoice, s: number): OneShotVoice {
  if (!(s > 0)) return voice
  return (ac, out, t, vel) => voice(ac, out, t + s, vel)
}

export function createEggSound(deps: OneShotDeps & { readonly trace?: boolean } = {}): EggSound {
  const port = createOneShotPort(deps)
  const log: { voice: EggVoiceId; gain: number; at: number; delay: number }[] = []
  const play = (voice: EggVoiceId, fn: OneShotVoice, dist: number | undefined, vel: number, delay = 0) => {
    const g = port.play(delayed(fn, delay), { dist, vel, ...EGG_HEAR[voice] })
    if (deps.trace && g > 0) {
      log.push({ voice, gain: g, at: port.now(), delay })
      if (log.length > 24) log.shift()
    }
    return g
  }
  return {
    bell: dist => play('bell', bellVoice, dist, 0.9),
    whistle: dist => play('whistle', whistleVoice, dist, 0.8, soundDelay(dist)),
    boom: dist => play('boom', boomVoice, dist, 1, soundDelay(dist)),
    clap: dist => play('clap', clapVoice, dist, 0.85),
    shutter: () => play('shutter', shutterVoice, undefined, 0.8),
    plop: dist => play('plop', plopVoice, dist, 0.8),
    splash: dist => play('splash', splashVoice, dist, 0.8),
    stamp: dist => play('stamp', stampVoice, dist, 0.85),
    gong: (i, dist) => play('gong', gongVoice, dist, JACKPOT.gongVel[i] ?? 0.7),
    pigeons: dist => play('flutter', flutterVoice, dist, 0.8),
    lamp: dist => play('chime', chimeVoice, dist, 0.7),
    balloon: () => play('squeak', squeakVoice, undefined, 0.8),
    xiuqiu: dist => play('thud', thudVoice, dist, 0.8),
    log,
    dispose: () => port.dispose(),
  }
}
