/**
 * 月老阁（mantuoluo.yuelao）东方古韵一次性音效（L2 · WebAudio）。
 *
 * 严格复用园区共享 createOneShotPort（静音开关 / 用户手势门禁 / 后台静默 / 距离衰减，不新建不关闭 AudioContext）。
 * 全部音高走 D 宫五声音阶（D / E / F# / A / B），合成克制清脆；节点播完自断，dispose() 瞬间收束。
 * 摇签噪声用确定性 LCG（同 west.journey/audio.ts），不引入 全局随机数。
 */
import { createOneShotPort, type OneShotPort, type OneShotVoice } from '../../audio/oneshot.ts'
import { PARK_SYNTH_NOISE } from '../../audio/park-out.ts'

export type FortuneTier = 'minor' | 'good' | 'great' | 'supreme' | 'mythic'
export type LanternKind = 'lotus' | 'sky'

export interface YuelaoAudio {
  /** 敬香清磬：单音泛音长尾，空灵温润。 */
  incense(dist?: number): void
  /** 紫檀签筒摇签：3–4 次带通竹木脆响。 */
  shake(dist?: number): void
  /** 揭签雅乐：品级递进和弦；mythic 六音古筝琶音 + 金钟回响。 */
  fortune(tier: FortuneTier, dist?: number): void
  /** 同心红绳：相扣上行 / 解开下行的清越铜铃双音。 */
  knot(locked: boolean, dist?: number): void
  /** 放灯许愿：柔和上行风铃微音（莲灯短 / 天灯长）。 */
  lantern(kind: LanternKind, dist?: number): void
  /** 三生红鸾大典：庄严鎏金编钟五声华彩。 */
  grandCeremony(dist?: number): void
  dispose(): void
}

/** D 宫五声（MIDI，八度 4 起）：D4 E4 F#4 A4 B4；纯常量便于单测。 */
export const YUELAO_PENTA_MIDI: readonly number[] = [62, 64, 66, 69, 71]

export function midiHz(m: number): number {
  return 440 * Math.pow(2, (m - 69) / 12)
}

/** D 宫五声基频（Hz，与 YUELAO_PENTA_MIDI 一一对应）。 */
export const YUELAO_PENTA_HZ: readonly number[] = YUELAO_PENTA_MIDI.map(midiHz)

/** 五声第 i 级（可跨八度：i 超出 0..4 自动进位）。 */
function penta(i: number): number {
  const oct = Math.floor(i / 5)
  const deg = ((i % 5) + 5) % 5
  return midiHz(YUELAO_PENTA_MIDI[deg] + 12 * oct)
}

const noiseCache = new WeakMap<BaseAudioContext, AudioBuffer>()

function getNoiseBuffer(ac: BaseAudioContext): AudioBuffer {
  const cached = noiseCache.get(ac)
  if (cached) return cached
  const sr = ac.sampleRate || 44100
  const len = Math.max(1, Math.floor(sr * 0.6))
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

/** 单音：起声 → 指数长尾，播完自断。 */
function tone(
  ac: BaseAudioContext,
  out: AudioNode,
  t: number,
  freq: number,
  dur: number,
  peak: number,
  type: OscillatorType = 'sine',
  attack = 0.008,
): OscillatorNode {
  const osc = ac.createOscillator()
  const g = ac.createGain()
  osc.type = type
  osc.frequency.setValueAtTime(Math.max(30, freq), t)
  g.gain.setValueAtTime(0.0001, t)
  g.gain.linearRampToValueAtTime(Math.max(0.0002, peak), t + Math.min(attack, dur * 0.4))
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur)
  osc.connect(g)
  g.connect(out)
  osc.onended = () => {
    try { osc.disconnect() } catch { /* noop */ }
    try { g.disconnect() } catch { /* noop */ }
  }
  osc.start(t)
  osc.stop(t + dur + 0.02)
  return osc
}

/** 磬 / 编钟 / 铜铃：基频 + 非谐泛音（2.76 / 5.4），金属长尾。 */
function bell(
  ac: BaseAudioContext,
  out: AudioNode,
  t: number,
  freq: number,
  dur: number,
  peak: number,
): OscillatorNode[] {
  const partials: readonly (readonly [number, number])[] = [[1, 1], [2.76, 0.32], [5.4, 0.1]]
  return partials.map(([ratio, amp]) =>
    tone(ac, out, t, freq * ratio, dur * (ratio === 1 ? 1 : 0.55), peak * amp, 'sine', 0.004))
}

/** 古筝拨弦：三角波快起声 + 倍频微光，短促清亮。 */
function pluck(ac: BaseAudioContext, out: AudioNode, t: number, freq: number, dur: number, peak: number): OscillatorNode[] {
  return [
    tone(ac, out, t, freq, dur, peak, 'triangle', 0.004),
    tone(ac, out, t, freq * 2, dur * 0.45, peak * 0.28, 'sine', 0.003),
  ]
}

/** 竹木脆响：带通噪声短击。 */
function woodTap(ac: BaseAudioContext, out: AudioNode, t: number, dur: number, peak: number, f0: number, f1: number): AudioBufferSourceNode {
  const src = ac.createBufferSource()
  src.buffer = getNoiseBuffer(ac)
  const flt = ac.createBiquadFilter()
  flt.type = 'bandpass'
  flt.Q.value = 2.6
  flt.frequency.setValueAtTime(Math.max(40, f0), t)
  flt.frequency.exponentialRampToValueAtTime(Math.max(40, f1), t + dur)
  const g = ac.createGain()
  g.gain.setValueAtTime(0.0001, t)
  g.gain.linearRampToValueAtTime(Math.max(0.0002, peak), t + Math.min(0.006, dur * 0.3))
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur)
  src.connect(flt)
  flt.connect(g)
  g.connect(out)
  src.onended = () => {
    try { src.disconnect() } catch { /* noop */ }
    try { flt.disconnect() } catch { /* noop */ }
    try { g.disconnect() } catch { /* noop */ }
  }
  src.start(t, (t * 0.37) % 0.3, dur + 0.02)
  return src
}

export function createYuelaoAudio(port: OneShotPort = createOneShotPort({ master: 0.4 })): YuelaoAudio {
  let shakeCount = 0
  const fire = (v: OneShotVoice, dist: number | undefined, vel: number, refM = 4, radiusM = 40) => {
    port.play(v, { dist, vel, refM, radiusM })
  }

  return {
    incense(dist) {
      fire((ac, out, t, k) => [
        ...bell(ac, out, t, penta(5), 2.8, 0.2 * k),
        tone(ac, out, t, penta(0), 2.2, 0.05 * k, 'sine', 0.03),
      ], dist, 0.85)
    },

    shake(dist) {
      const n = 3 + (shakeCount++ & 1)
      fire((ac, out, t, k) => {
        const nodes: AudioScheduledSourceNode[] = []
        for (let i = 0; i < n; i++) {
          const dt = i * 0.095 + (i % 2) * 0.018
          nodes.push(woodTap(ac, out, t + dt, 0.05, 0.16 * k, 1500 + i * 260, 850))
          nodes.push(tone(ac, out, t + dt, 230 + i * 34, 0.045, 0.06 * k, 'triangle', 0.002))
        }
        return nodes
      }, dist, 0.75)
    },

    fortune(tier, dist) {
      fire((ac, out, t, k) => {
        const nodes: AudioScheduledSourceNode[] = []
        if (tier === 'minor') {
          nodes.push(...pluck(ac, out, t, penta(0), 0.9, 0.13 * k))
        } else if (tier === 'good') {
          for (const [i, deg] of [0, 3].entries()) nodes.push(...pluck(ac, out, t + i * 0.1, penta(deg), 0.9, 0.14 * k))
        } else if (tier === 'great') {
          for (const [i, deg] of [0, 2, 3, 5].entries()) nodes.push(...pluck(ac, out, t + i * 0.085, penta(deg), 1.0, 0.15 * k))
        } else if (tier === 'supreme') {
          for (const [i, deg] of [0, 2, 3, 4, 5].entries()) nodes.push(...pluck(ac, out, t + i * 0.075, penta(deg), 1.1, 0.16 * k))
          nodes.push(...bell(ac, out, t + 0.42, penta(5), 1.6, 0.08 * k))
        } else {
          // mythic：六音古筝琶音 + 金钟两重回响
          for (const [i, deg] of [0, 1, 2, 3, 4, 5].entries()) nodes.push(...pluck(ac, out, t + i * 0.07, penta(deg), 1.2, 0.17 * k))
          nodes.push(...bell(ac, out, t + 0.55, penta(5), 2.4, 0.14 * k))
          nodes.push(...bell(ac, out, t + 1.05, penta(8), 2.0, 0.07 * k))
        }
        return nodes
      }, dist, tier === 'mythic' ? 1 : 0.9)
    },

    knot(locked, dist) {
      fire((ac, out, t, k) => {
        const pair = locked ? [5, 8] : [8, 5]
        const nodes: AudioScheduledSourceNode[] = []
        for (const [i, deg] of pair.entries()) {
          nodes.push(...bell(ac, out, t + i * 0.11, penta(deg), 0.6, (locked ? 0.16 : 0.12) * k))
        }
        return nodes
      }, dist, 0.85)
    },

    lantern(kind, dist) {
      fire((ac, out, t, k) => {
        const nodes: AudioScheduledSourceNode[] = []
        const degs = kind === 'lotus' ? [5, 7, 8] : [5, 6, 7, 8, 9]
        const dur = kind === 'lotus' ? 0.8 : 1.2
        for (const [i, deg] of degs.entries()) {
          const f = penta(deg)
          nodes.push(tone(ac, out, t + i * 0.13, f, dur, 0.09 * k, 'sine', 0.015))
          nodes.push(tone(ac, out, t + i * 0.13, f * 2, dur * 0.5, 0.03 * k, 'sine', 0.01))
        }
        return nodes
      }, dist, 0.7)
    },

    grandCeremony(dist) {
      fire((ac, out, t, k) => {
        const nodes: AudioScheduledSourceNode[] = []
        // 低音编钟齐鸣（D3 A3 D4）
        for (const deg of [-5, -2, 0]) nodes.push(...bell(ac, out, t, penta(deg), 3.2, 0.13 * k))
        // 五声华彩上行（编钟 + 拨弦叠色）
        for (const [i, deg] of [0, 1, 2, 3, 4, 5, 6, 7].entries()) {
          const dt = 0.5 + i * 0.12
          nodes.push(...bell(ac, out, t + dt, penta(deg), 1.4, 0.12 * k))
          nodes.push(...pluck(ac, out, t + dt, penta(deg + 5), 0.7, 0.05 * k))
        }
        // 高钟收束长鸣
        nodes.push(...bell(ac, out, t + 1.6, penta(10), 3.0, 0.1 * k))
        return nodes
      }, dist, 1, 6, 70)
    },

    dispose() {
      port.dispose()
    },
  }
}