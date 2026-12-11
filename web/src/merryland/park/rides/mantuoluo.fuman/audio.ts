/**
 * 《福满云天》东方古乐与仪式感音效（WebAudio 合成，零素材）：走园区一次性音效口（park/audio/oneshot.ts）。
 *
 *   chime          首层「采福共振」命中：D 宫五声古琴泛音 + 玉磬清响，随连击上行
 *   harmonicChord  全阁共鸣 / 连击满格：编钟五声和弦（错峰 40 ms 拨弦 + 温润泛音尾韵）
 *   cloudBell      二楼平座「击云钟」：深沉古铜大钟（FM 非谐波钟体 + 低通衰减轰鸣，余韵 3.8 s）
 *   lanternLaunch  放飞孔明天灯：暖风上升滤波噪声 + 风铃金粉星闪；tier 2 叠加五声琶音上扬
 *   sealStamp      出口御赐龙印落纸：玉印咚响 + 纸面沙沙；绝品 / 传说追加编钟金声
 *   coinUpgrade    请灯 / 续签 / 盛典升级：青铜玉佩双清响（非街机电子音）
 *   miss           节拍偏离：轻柔闷木鱼，克制不刺耳
 *
 * 静音 / 后台标签页 / 手势前 / 距离衰减全由端口统一管；这里只管音色和每个声音听多远。
 */
import { createOneShotPort, type OneShotDeps, type OneShotVoice } from '../../audio/oneshot.ts'
import { PARK_SYNTH_NOISE } from '../../audio/park-out.ts'

/** 每个声音的满响半径 / 最远听距（米）。 */
export const FUMAN_HEAR = {
  chime: { refM: 4, radiusM: 30 },
  chord: { refM: 6, radiusM: 48 },
  cloudBell: { refM: 10, radiusM: 90 },
  lantern: { refM: 5, radiusM: 44 },
  seal: { refM: 2, radiusM: 14 },
  coin: { refM: 3, radiusM: 22 },
  miss: { refM: 2, radiusM: 12 },
} as const

export interface FumanAudio {
  /** 采福命中第 comboIndex 拍（0 起，沿五声天梯上行，封顶最高音）；dist = 玩家到阁的距离。 */
  chime(comboIndex: number, dist?: number): number
  /** 全阁共鸣破 80% / 连击满格：编钟五声和弦。 */
  harmonicChord(dist?: number): number
  /** 二楼平座击云钟一下。 */
  cloudBell(dist?: number): number
  /** 放飞孔明天灯：tier 0 普通 / 1 珍品 / 2 九霄金龙御灯。 */
  lanternLaunch(tier: 0 | 1 | 2, dist?: number): number
  /** 御赐龙印落纸：rarity 0 凡品 / 1 良品 / 2 绝品 / 3 传说。 */
  sealStamp(rarity: 0 | 1 | 2 | 3, dist?: number): number
  /** 请灯 / 续签 / 盛典升级确认：古钱金玉双清响。 */
  coinUpgrade(dist?: number): number
  /** 节拍偏离：轻柔闷木鱼。 */
  miss(dist?: number): number
  dispose(): void
}

type Seq = AudioScheduledSourceNode[]

/** D 宫五声天梯（Hz）：D4 E4 F#4 A4 B4 D5 E5 F#5。 */
export const FUMAN_SCALE: readonly number[] = [293.66, 329.63, 369.99, 440, 493.88, 587.33, 659.25, 739.99]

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
  let s = 0x51f7a3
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

/** 循环白噪声源（长于 0.5 s 的噪声段用；从 offset 起播，免得每次同一段）。 */
function wash(ac: BaseAudioContext, t: number, len: number, offset: number): AudioBufferSourceNode {
  const s = ac.createBufferSource()
  s.buffer = noise(ac)
  s.loop = true
  s.start(t, offset % 0.4)
  s.stop(t + len)
  return s
}

/** 确定性小抖动（拨弦错峰 / 星闪散点用，纯视觉听感抖动，可复现）。 */
function jit(k: number, span: number): number {
  return (((Math.imul(k + 13, 2654435761) >>> 0) / 4294967296) - 0.5) * span
}

/**
 * 古琴泛音一拨：丝弦基音带极轻微下坠（按弦入木那一下），2 / 3 倍泛音衰得更快，
 * 再加一根 2.98 倍微失谐泛音出温润木感；指甲触弦一丝极轻的带通噪声。
 */
function pluck(ac: BaseAudioContext, out: AudioNode, t: number, f: number, peak: number, decay: number): Seq {
  return [
    partial(ac, out, t, f * 1.012, f, 0.09, peak, 0.004, decay),
    partial(ac, out, t, f * 2, f * 2, 0, peak * 0.36, 0.003, decay * 0.5),
    partial(ac, out, t, f * 2.98, f * 2.98, 0, peak * 0.14, 0.002, decay * 0.3),
    partial(ac, out, t, f * 4, f * 4, 0, peak * 0.06, 0.002, decay * 0.18),
    burst(ac, out, t, peak * 0.12, 0.001, 0.02, 'bandpass', f * 3, 1.4, 0.09),
  ]
}

/** 玉磬清响：石磬非谐和分音（1 / 2.76 / 5.4），挂在高音区、量很轻。 */
function jadeQing(ac: BaseAudioContext, out: AudioNode, t: number, f: number, peak: number): Seq {
  return [
    partial(ac, out, t, f, f, 0, peak, 0.002, 1.0),
    partial(ac, out, t, f * 2.76, f * 2.76, 0, peak * 0.32, 0.001, 0.4),
    partial(ac, out, t, f * 5.4, f * 5.4, 0, peak * 0.12, 0.001, 0.16),
  ]
}

/** 编钟一音（中高音区）：正鼓基音 + 微失谐拍频 + 侧鼓非谐和泛音，尾韵温润。 */
function bianzhong(ac: BaseAudioContext, out: AudioNode, t: number, f: number, peak: number, decay: number): Seq {
  return [
    partial(ac, out, t, f, f, 0, peak, 0.003, decay),
    partial(ac, out, t, f * 1.004, f * 1.004, 0, peak * 0.3, 0.003, decay * 0.9),
    partial(ac, out, t, f * 2.0, f * 2.0, 0, peak * 0.4, 0.002, decay * 0.55),
    partial(ac, out, t, f * 2.76, f * 2.76, 0, peak * 0.18, 0.002, decay * 0.35),
    partial(ac, out, t, f * 4.07, f * 4.07, 0, peak * 0.07, 0.001, decay * 0.2),
  ]
}

/** 采福命中第 i 拍：古琴泛音沿五声上行，叠一层同度玉磬清响。 */
export function chimeVoice(comboIndex: number): OneShotVoice {
  const i = Math.max(0, Math.min(FUMAN_SCALE.length - 1, Math.floor(Number.isFinite(comboIndex) ? comboIndex : 0)))
  const f = FUMAN_SCALE[i]!
  return (ac, out, t, vel) => [...pluck(ac, out, t, f, 0.3 * vel, 1.5), ...jadeQing(ac, out, t + 0.006, f * 2, 0.055 * vel)]
}

/** 全阁共鸣：D4 F#4 A4 D5 F#5 编钟五声和弦，错峰 40 ms 依次拨响，尾韵交叠。 */
export const chordVoice: OneShotVoice = (ac, out, t, vel) => {
  const srcs: Seq = []
  const notes = [293.66, 369.99, 440, 587.33, 739.99]
  notes.forEach((f, k) => {
    srcs.push(...bianzhong(ac, out, t + k * 0.04 + jit(k, 0.006), f, 0.15 * vel * (1 - k * 0.08), 2.4 - k * 0.25))
  })
  return srcs
}

/** 云钟基音（Hz）：D3，口径逾丈的古铜大钟。 */
export const CLOUD_BELL_F0 = 146.83
/** 云钟分音：[频率比, 相对幅度, 衰减秒]。哼音 0.5 衰得最慢；2.756 倍是钟体非谐和偏音。 */
export const CLOUD_BELL_PARTIALS: readonly (readonly [number, number, number])[] = [
  [0.5, 0.24, 3.8],
  [1, 0.3, 3.4],
  [1.005, 0.12, 3.2],
  [1.19, 0.14, 2.4],
  [1.5, 0.09, 2.0],
  [2.0, 0.12, 1.6],
  [2.756, 0.08, 1.2],
  [3.37, 0.05, 0.9],
  [4.14, 0.03, 0.6],
]
/** 云钟余韵总长（秒，含尾巴）。 */
export const CLOUD_BELL_TAIL_S = 3.9

/** 击云钟：FM 非谐波钟体（2.756× 偏音调制）+ 低通衰减轰鸣 + 木槌撞钟一下闷响。 */
export const cloudBellVoice: OneShotVoice = (ac, out, t, vel) => {
  const srcs: Seq = []
  const lp = ac.createBiquadFilter()
  lp.type = 'lowpass'
  lp.Q.value = 0.5
  lp.frequency.setValueAtTime(1400 + 2600 * vel, t)
  lp.frequency.exponentialRampToValueAtTime(300, t + 3)
  const bus = ac.createGain()
  bus.gain.value = 0.62 * vel
  lp.connect(bus).connect(out)
  for (const [r, a, d] of CLOUD_BELL_PARTIALS) srcs.push(partial(ac, lp, t, CLOUD_BELL_F0 * r, CLOUD_BELL_F0 * r, 0, a, r < 1.6 ? 0.006 : 0.003, d))
  // FM 钟体：2.756× 非谐波偏音短暂调制基音，撞钟那一瞬的金属「嗡」
  const car = ac.createOscillator()
  car.type = 'sine'
  car.frequency.value = CLOUD_BELL_F0
  const mod = ac.createOscillator()
  mod.type = 'sine'
  mod.frequency.value = CLOUD_BELL_F0 * 2.756
  const mg = ac.createGain()
  mg.gain.setValueAtTime(CLOUD_BELL_F0 * 1.1, t)
  mg.gain.exponentialRampToValueAtTime(0.5, t + 0.9)
  mod.connect(mg).connect(car.frequency)
  const cg = ac.createGain()
  env(cg, t, 0.16, 0.004, 1.4)
  car.connect(cg).connect(lp)
  car.start(t)
  car.stop(t + 1.5)
  mod.start(t)
  mod.stop(t + 1.5)
  done(car, [car, mod, mg, cg])
  srcs.push(car, mod)
  // 轰鸣：一股下沉的低频气浪
  srcs.push(partial(ac, bus, t, CLOUD_BELL_F0 * 0.5, CLOUD_BELL_F0 * 0.42, 0.8, 0.16, 0.02, 2.6))
  // 木槌撞钟：极短的闷木一下 + 一丝铜擦
  srcs.push(partial(ac, bus, t, 130, 70, 0.07, 0.34, 0.002, 0.1))
  srcs.push(burst(ac, bus, t, 0.14, 0.001, 0.035, 'bandpass', 1900, 1.2, 0.17))
  done(srcs[0]!, [lp, bus])
  return srcs
}

/** 天灯暖风时长（秒）。 */
export const LANTERN_WIND_S = 1.8

/** 放飞孔明天灯：暖风上升 + 金粉星闪；tier 2 九霄金龙御灯叠加五声琶音上扬。 */
export function lanternVoice(tier: 0 | 1 | 2): OneShotVoice {
  return (ac, out, t, vel) => {
    const srcs: Seq = []
    const len = LANTERN_WIND_S + tier * 0.3
    // 暖风：带通噪声从 240 Hz 缓升到 1500 Hz，起得慢、收得轻
    const n = wash(ac, t, len + 0.05, 0.23)
    const f = ac.createBiquadFilter()
    f.type = 'bandpass'
    f.Q.value = 1.1
    f.frequency.setValueAtTime(240, t)
    f.frequency.exponentialRampToValueAtTime(1500, t + len)
    const ng = ac.createGain()
    ng.gain.setValueAtTime(0.0001, t)
    ng.gain.exponentialRampToValueAtTime((0.13 + tier * 0.03) * vel, t + len * 0.4)
    ng.gain.exponentialRampToValueAtTime(0.0001, t + len)
    n.connect(f).connect(ng).connect(out)
    done(n, [n, f, ng])
    srcs.push(n)
    // 金粉星闪：高处风铃碎金，前疏后密再渐稀
    const sparks = 5 + tier * 2
    const high = [1174.66, 1318.51, 1479.98, 1760, 1975.53, 2349.32]
    for (let k = 0; k < sparks; k++) {
      const u = (k + 1) / (sparks + 1)
      const at = t + 0.25 + (len - 0.5) * u + jit(k, 0.09)
      const sf = high[k % high.length]!
      srcs.push(partial(ac, out, at, sf, sf, 0, 0.035 * vel * (1 - u * 0.4), 0.002, 0.5))
      srcs.push(partial(ac, out, at, sf * 2.76, sf * 2.76, 0, 0.01 * vel, 0.001, 0.2))
    }
    // 九霄金龙御灯：辉煌五声琶音一路扬上去
    if (tier === 2) {
      FUMAN_SCALE.forEach((sf, k) => {
        srcs.push(...pluck(ac, out, t + 0.3 + k * 0.09, sf, 0.16 * vel, 1.1))
      })
      srcs.push(...jadeQing(ac, out, t + 0.3 + FUMAN_SCALE.length * 0.09, 1479.98, 0.06 * vel))
    }
    return srcs
  }
}

/** 御赐龙印落纸：沉实玉印咚 + 纸面沙沙；rarity ≥ 2 追加清越编钟金声（传说再加一声高五度）。 */
export function sealVoice(rarity: 0 | 1 | 2 | 3): OneShotVoice {
  return (ac, out, t, vel) => {
    const srcs: Seq = [
      partial(ac, out, t, 225, 140, 0.06, 0.3 * vel, 0.002, 0.18),
      partial(ac, out, t, 540, 430, 0.04, 0.08 * vel, 0.001, 0.07),
      // 纸面沙沙：印底压纸 + 抬起时两下轻摩擦
      burst(ac, out, t + 0.01, 0.12 * vel, 0.004, 0.06, 'lowpass', 1100, 0.7, 0.29),
      burst(ac, out, t + 0.1, 0.07 * vel, 0.006, 0.1, 'bandpass', 2200, 0.8, 0.37),
    ]
    if (rarity >= 2) {
      srcs.push(...bianzhong(ac, out, t + 0.14, 1174.66, 0.11 * vel, 1.6))
      if (rarity === 3) srcs.push(...bianzhong(ac, out, t + 0.3, 1760, 0.07 * vel, 1.3))
    }
    return srcs
  }
}

/** 古钱双清响：青铜非谐和分音（1 / 2.32 / 4.25）两枚相击，E6 → A6 纯四度，偏玉佩温润。 */
export const coinVoice: OneShotVoice = (ac, out, t, vel) => {
  const srcs: Seq = []
  const strikes: readonly (readonly [number, number])[] = [
    [0, 1318.51],
    [0.09, 1760],
  ]
  for (const [dt, f] of strikes) {
    srcs.push(partial(ac, out, t + dt, f, f, 0, 0.13 * vel, 0.002, 0.7))
    srcs.push(partial(ac, out, t + dt, f * 2.32, f * 2.32, 0, 0.045 * vel, 0.001, 0.32))
    srcs.push(partial(ac, out, t + dt, f * 4.25, f * 4.25, 0, 0.016 * vel, 0.001, 0.14))
    srcs.push(burst(ac, out, t + dt, 0.04 * vel, 0.001, 0.015, 'bandpass', f * 2, 1.6, dt + 0.05))
  }
  return srcs
}

/** 节拍偏离：闷木鱼轻叩一声，短而圆，不刺耳。 */
export const missVoice: OneShotVoice = (ac, out, t, vel) => [
  partial(ac, out, t, 640, 560, 0.04, 0.14 * vel, 0.002, 0.09),
  burst(ac, out, t, 0.08 * vel, 0.001, 0.025, 'bandpass', 1200, 2, 0.13),
]

export function createFumanAudio(deps: OneShotDeps = {}): FumanAudio {
  const port = createOneShotPort(deps)
  return {
    chime: (comboIndex, dist) => port.play(chimeVoice(comboIndex), { dist, vel: 0.85, ...FUMAN_HEAR.chime }),
    harmonicChord: dist => port.play(chordVoice, { dist, vel: 0.9, ...FUMAN_HEAR.chord }),
    cloudBell: dist => port.play(cloudBellVoice, { dist, vel: 1, ...FUMAN_HEAR.cloudBell }),
    lanternLaunch: (tier, dist) => port.play(lanternVoice(tier), { dist, vel: 0.85, ...FUMAN_HEAR.lantern }),
    sealStamp: (rarity, dist) => port.play(sealVoice(rarity), { dist, vel: 0.85, ...FUMAN_HEAR.seal }),
    coinUpgrade: dist => port.play(coinVoice, { dist, vel: 0.8, ...FUMAN_HEAR.coin }),
    miss: dist => port.play(missVoice, { dist, vel: 0.7, ...FUMAN_HEAR.miss }),
    dispose: () => port.dispose(),
  }
}