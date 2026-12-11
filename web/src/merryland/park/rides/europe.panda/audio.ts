/**
 * 熊猫城堡（europe.panda）WebAudio 音效引擎（L2）：国风五声阶 × 欧洲八音盒。
 *
 * 严格复用园区共享 createOneShotPort（静音开关 / 用户手势门禁 / 后台静默 / 距离衰减），
 * 绝不自己 new / close AudioContext；所有节点播完自断，dispose() 瞬间收束。
 */
import { midiToHz } from '../../audio/mix.ts'
import { createOneShotPort, type OneShotPort, type OneShotVoice } from '../../audio/oneshot.ts'
import { PARK_SYNTH_NOISE } from '../../audio/park-out.ts'

/** 羽调五声阶（C5 起），连击越高音越亮。 */
export const PENTATONIC = [72, 74, 76, 79, 81, 84, 86, 88, 91, 93] as const

export interface PandaAudioDeps {
  /** 测试注入 mock 端口；缺省用共享 createOneShotPort()。 */
  readonly port?: OneShotPort
  readonly master?: number
}

export interface PandaAudio {
  /** 黄铜兽首双叩 + 翡翠玉磬 + 小熊猫探头滑音；dist 为声源离听者米数。 */
  knock(dist?: number): void
  /** 星钥共鸣：五声阶随连击递增，perfect 叠高八度钟鸣，focused 再叠三度金声。 */
  resonate(combo: number, grade: 'perfect' | 'good', focused: boolean): void
  /** 三生魔镜琉璃管风琴五度和弦（左宫 / 右徵 / 中宏大满和弦）。 */
  mirrorChime(mirrorIndex: 0 | 1 | 2): void
  /** 极光穹顶绽放：六音上行琉璃竖琴瀑布 + 温暖铺底。 */
  feverBloom(): void
  /** 皇家金竹密匙开启：尊贵铜铃 + 金色和弦上扬。 */
  vipActivate(): void
  /** 藏品揭晓：R/SR 清雅玉铃，SSR/UR 皇家小号三连音 + 满天星铃。 */
  relicReveal(rarity: 'R' | 'SR' | 'SSR' | 'UR'): void
  /** 空按星尘涟漪：柔和竹风轻响。 */
  ripple(): void
  dispose(): void
}

const noiseCache = new WeakMap<BaseAudioContext, AudioBuffer>()

function getNoiseBuffer(ac: BaseAudioContext): AudioBuffer {
  const cached = noiseCache.get(ac)
  if (cached) return cached
  const sr = ac.sampleRate || 44100
  const len = Math.max(1, Math.floor(sr * 1.2))
  const buf = ac.createBuffer(1, len, sr)
  const d = buf.getChannelData(0)
  let s = 20261207
  for (let i = 0; i < len; i++) {
    s = (s * 1664525 + 1013904223) >>> 0
    d[i] = (s / 2147483648 - 1) * PARK_SYNTH_NOISE
  }
  noiseCache.set(ac, buf)
  return buf
}

/** 单音色排程：返回 osc 交给端口管理生命周期，播完自断。 */
function tone(
  ac: BaseAudioContext,
  out: AudioNode,
  t: number,
  freq: number,
  dur: number,
  gainPeak: number,
  type: OscillatorType = 'sine',
  freqEnd?: number,
  attack = 0.008,
): OscillatorNode {
  const osc = ac.createOscillator()
  const g = ac.createGain()
  osc.type = type
  osc.frequency.setValueAtTime(Math.max(30, freq), t)
  if (freqEnd !== undefined) osc.frequency.exponentialRampToValueAtTime(Math.max(30, freqEnd), t + dur)
  g.gain.setValueAtTime(0.0001, t)
  g.gain.linearRampToValueAtTime(Math.max(0.0002, gainPeak), t + Math.min(attack, dur * 0.4))
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur)
  osc.connect(g)
  g.connect(out)
  osc.onended = () => {
    try { osc.disconnect() } catch { /* 已断开 */ }
    try { g.disconnect() } catch { /* 已断开 */ }
  }
  osc.start(t)
  osc.stop(t + dur + 0.02)
  return osc
}

function noiseBurst(
  ac: BaseAudioContext,
  out: AudioNode,
  t: number,
  dur: number,
  gainPeak: number,
  filterType: BiquadFilterType,
  freqStart: number,
  freqEnd: number,
  q = 1.8,
): AudioBufferSourceNode {
  const src = ac.createBufferSource()
  src.buffer = getNoiseBuffer(ac)
  const flt = ac.createBiquadFilter()
  flt.type = filterType
  flt.Q.value = q
  flt.frequency.setValueAtTime(Math.max(40, freqStart), t)
  flt.frequency.exponentialRampToValueAtTime(Math.max(40, freqEnd), t + dur)
  const g = ac.createGain()
  g.gain.setValueAtTime(0.0001, t)
  g.gain.linearRampToValueAtTime(Math.max(0.0002, gainPeak), t + Math.min(0.025, dur * 0.25))
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur)
  src.connect(flt)
  flt.connect(g)
  g.connect(out)
  src.onended = () => {
    try { src.disconnect() } catch { /* 已断开 */ }
    try { flt.disconnect() } catch { /* 已断开 */ }
    try { g.disconnect() } catch { /* 已断开 */ }
  }
  src.start(t, (t * 0.37) % 0.4, dur + 0.02)
  return src
}

export function createPandaAudio(deps: PandaAudioDeps = {}): PandaAudio {
  const port = deps.port ?? createOneShotPort({ master: deps.master ?? 0.42 })
  const fire = (v: OneShotVoice, vel = 1, dist?: number) => port.play(v, { vel, dist, refM: 4, radiusM: 40 })

  return {
    knock(dist) {
      fire((ac, out, t, k) => {
        const nodes: AudioScheduledSourceNode[] = []
        // 黄铜兽首双叩击：低频阻尼三角波 + 带通金属碰撞。
        for (const dt of [0, 0.17]) {
          nodes.push(tone(ac, out, t + dt, 150, 0.14, 0.24 * k, 'triangle', 68, 0.003))
          nodes.push(noiseBurst(ac, out, t + dt, 0.05, 0.1 * k, 'bandpass', 1500, 700, 2.6))
        }
        // 翡翠玉磬清鸣：高频正弦泛音双音。
        nodes.push(tone(ac, out, t + 0.32, midiToHz(88), 0.7, 0.13 * k, 'sine', undefined, 0.006))
        nodes.push(tone(ac, out, t + 0.36, midiToHz(93), 0.8, 0.1 * k, 'sine', undefined, 0.006))
        // 小熊猫探头：俏皮升调滑音。
        nodes.push(tone(ac, out, t + 0.52, 540, 0.22, 0.09 * k, 'sine', 920, 0.02))
        return nodes
      }, 0.9, dist)
    },

    resonate(combo, grade, focused) {
      const idx = Math.min(PENTATONIC.length - 1, Math.max(0, (combo | 0) - 1))
      const base = PENTATONIC[idx]!
      fire((ac, out, t, k) => {
        const nodes: AudioScheduledSourceNode[] = []
        const f = midiToHz(base)
        // 水晶古筝拨弦 + 八音盒和弦（基音 + 五度）。
        nodes.push(tone(ac, out, t, f, 0.34, 0.22 * k, 'triangle', f * 1.008, 0.004))
        nodes.push(tone(ac, out, t + 0.02, midiToHz(base + 7), 0.42, 0.12 * k, 'sine', undefined, 0.005))
        if (grade === 'perfect') {
          // 高八度清亮钟声泛音。
          nodes.push(tone(ac, out, t + 0.03, f * 2, 0.55, 0.13 * k, 'sine', undefined, 0.004))
          nodes.push(tone(ac, out, t + 0.03, f * 3, 0.3, 0.05 * k, 'sine', undefined, 0.004))
        }
        if (focused) {
          // 三度金声泛音。
          nodes.push(tone(ac, out, t + 0.06, midiToHz(base + 4), 0.5, 0.11 * k, 'sine', undefined, 0.006))
        }
        return nodes
      }, grade === 'perfect' ? 0.9 : 0.72)
    },

    mirrorChime(mirrorIndex) {
      fire((ac, out, t, k) => {
        const nodes: AudioScheduledSourceNode[] = []
        // 左镜宫调 / 右镜徵调 / 中镜宏大满和弦：琉璃管风琴（缓起锯波 + 正弦泛音层）。
        const chord = mirrorIndex === 0 ? [60, 67, 72] : mirrorIndex === 1 ? [67, 74, 79] : [55, 62, 67, 72, 76, 79]
        for (const [i, m] of chord.entries()) {
          const f = midiToHz(m)
          const at = t + i * 0.03
          nodes.push(tone(ac, out, at, f, 1.3, 0.09 * k, 'sawtooth', f * 1.002, 0.12))
          nodes.push(tone(ac, out, at, f * 2, 1.1, 0.06 * k, 'sine', undefined, 0.1))
        }
        return nodes
      }, 0.85)
    },

    feverBloom() {
      fire((ac, out, t, k) => {
        const nodes: AudioScheduledSourceNode[] = []
        // 六音高速上行五声阶琉璃竖琴瀑布。
        for (const [i, m] of [72, 76, 79, 84, 88, 93].entries()) {
          const f = midiToHz(m)
          nodes.push(tone(ac, out, t + i * 0.055, f, 0.8, 0.15 * k, 'sine', f * 1.004, 0.005))
          nodes.push(tone(ac, out, t + i * 0.055, f * 2, 0.4, 0.05 * k, 'triangle', undefined, 0.004))
        }
        // 温暖铺底和弦。
        for (const m of [48, 55, 60, 64]) {
          nodes.push(tone(ac, out, t + 0.1, midiToHz(m), 1.6, 0.09 * k, 'triangle', undefined, 0.25))
        }
        return nodes
      }, 0.95)
    },

    vipActivate() {
      fire((ac, out, t, k) => {
        const nodes: AudioScheduledSourceNode[] = []
        // 尊贵铜铃（基音 + 非整倍泛音）。
        nodes.push(tone(ac, out, t, midiToHz(79), 0.9, 0.18 * k, 'triangle', undefined, 0.004))
        nodes.push(tone(ac, out, t, midiToHz(79) * 2.76, 0.5, 0.06 * k, 'sine', undefined, 0.004))
        // 金色和弦上扬。
        for (const [i, m] of [72, 76, 79, 84].entries()) {
          nodes.push(tone(ac, out, t + 0.12 + i * 0.09, midiToHz(m), 0.75, 0.13 * k, 'sine', midiToHz(m) * 1.01, 0.01))
        }
        return nodes
      }, 0.92)
    },

    relicReveal(rarity) {
      fire((ac, out, t, k) => {
        const nodes: AudioScheduledSourceNode[] = []
        if (rarity === 'R' || rarity === 'SR') {
          // 清雅玉铃。
          const notes = rarity === 'SR' ? [84, 88, 91] : [84, 88]
          for (const [i, m] of notes.entries()) {
            nodes.push(tone(ac, out, t + i * 0.09, midiToHz(m), 0.6, 0.14 * k, 'sine', undefined, 0.005))
          }
        } else {
          // 华丽皇家小号三连音。
          for (const [i, m] of [72, 76, 79].entries()) {
            const f = midiToHz(m)
            nodes.push(tone(ac, out, t + i * 0.13, f, 0.3, 0.15 * k, 'sawtooth', f * 1.005, 0.02))
            nodes.push(tone(ac, out, t + i * 0.13, f * 2, 0.24, 0.06 * k, 'triangle', undefined, 0.02))
          }
          // 满天星铃（UR 更密更亮）。
          const stars = rarity === 'UR' ? [91, 93, 96, 98, 100, 103, 105, 108] : [91, 93, 96, 98, 100]
          for (const [i, m] of stars.entries()) {
            const at = t + 0.42 + i * 0.06
            const f = midiToHz(m)
            nodes.push(tone(ac, out, at, f, 0.4, 0.1 * k, 'sine', f * 1.006, 0.003))
          }
          if (rarity === 'UR') {
            for (const m of [48, 55, 60]) {
              nodes.push(tone(ac, out, t + 0.4, midiToHz(m), 1.8, 0.1 * k, 'triangle', undefined, 0.2))
            }
          }
        }
        return nodes
      }, rarity === 'UR' ? 1 : rarity === 'SSR' ? 0.95 : 0.8)
    },

    ripple() {
      fire((ac, out, t, k) => [
        // 柔和竹风轻响：低通噪声拂过 + 一缕轻哨，绝不刺耳。
        noiseBurst(ac, out, t, 0.22, 0.05 * k, 'lowpass', 900, 420, 0.8),
        tone(ac, out, t + 0.02, 620, 0.16, 0.04 * k, 'sine', 760, 0.03),
      ], 0.5)
    },

    dispose() {
      port.dispose()
    },
  }
}