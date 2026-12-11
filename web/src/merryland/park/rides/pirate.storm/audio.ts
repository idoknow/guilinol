/**
 * 惊涛骇浪（pirate.storm）纯程序化海洋雷暴声景引擎（L2 · WebAudio）。
 *
 * 严格复用园区共享 createOneShotPort：零新建 / 关闭 AudioContext，完全遵守静音开关、
 * 用户手势门禁、后台静默与距离衰减规则。所有节点播完自断，dispose() 瞬间收束，零音频文件体积。
 */
import {createOneShotPort, type OneShotDeps, type OneShotPort, type OneShotVoice} from '../../audio/oneshot.ts'
import { PARK_SYNTH_NOISE } from '../../audio/park-out.ts'

export interface StormAudio {
  /** 手摇浪箱：木质咯吱 + 浪潮涌起扫频 + 铜铃签声。 */
  playWaveBox(dist?: number): void
  /** 海盗铜号启航长鸣；epic = 5 币海神金潮低沉三度铜管史诗和弦。 */
  playHorn(epic: boolean): void
  /** 破浪斩：perfect 随连击沿五声音阶爬升的鎏金钟磬 + 浪花爆裂；great 柔和清音；miss 低沉闷响。 */
  playStrike(grade: 'perfect' | 'great' | 'miss', combo: number): void
  /** 雷暴闪电：高频电弧噼啪 + 深沉低通滚动雷鸣（压在合理音量内）。 */
  playThunder(intensity: number): void
  /** 击破巨浪 Boss：双音海神号角 + 能量冲击。 */
  playBossClear(): void
  /** 投币升舱金币叮当；upgrade = 鎏金珍藏升级更华丽。 */
  playCoin(upgrade: boolean): void
  /** 凯旋结算五声部航海凯歌 + 奖券 / 秘宝掉落（评级越高越华丽）。 */
  playVictory(rank: string): void
  dispose(): void
}

const noiseCache = new WeakMap<BaseAudioContext, AudioBuffer>()

function getNoiseBuffer(ac: BaseAudioContext): AudioBuffer {
  const cached = noiseCache.get(ac)
  if (cached) return cached
  const sr = ac.sampleRate || 44100
  const len = Math.max(1, Math.floor(sr * 1.5))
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

function midiHz(m: number): number {
  return 440 * 2 ** ((m - 69) / 12)
}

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
    try {
      osc.disconnect()
    } catch {
      /* noop */
    }
    try {
      g.disconnect()
    } catch {
      /* noop */
    }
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
    try {
      src.disconnect()
    } catch {
      /* noop */
    }
    try {
      flt.disconnect()
    } catch {
      /* noop */
    }
    try {
      g.disconnect()
    } catch {
      /* noop */
    }
  }
  src.start(t, (t * 0.37) % 0.4, dur + 0.02)
  return src
}

// 大调五声音阶（C5 起两八度）：破浪连击越叠越燃。
const PENTA = [72, 74, 76, 79, 81, 84, 86, 88, 91, 93, 96]

export function createStormAudio(deps: OneShotDeps = {}): StormAudio {
  const port: OneShotPort = createOneShotPort({master: 0.42, ...deps})
  const fire = (v: OneShotVoice, vel = 1, dist?: number) => {
    port.play(v, dist === undefined ? {vel} : {vel, dist})
  }

  return {
    playWaveBox(dist) {
      fire(
        (ac, out, t, k) => {
          const nodes: AudioScheduledSourceNode[] = []
          // 木质浪箱摇动咯吱
          nodes.push(tone(ac, out, t, 118, 0.14, 0.13 * k, 'triangle', 74, 0.01))
          nodes.push(tone(ac, out, t + 0.16, 96, 0.12, 0.1 * k, 'triangle', 66, 0.01))
          // 浪潮涌起白噪带通扫频
          nodes.push(noiseBurst(ac, out, t + 0.1, 0.55, 0.12 * k, 'bandpass', 320, 1500, 1.4))
          // 清脆铜铃签声
          nodes.push(tone(ac, out, t + 0.5, 1568, 0.5, 0.14 * k, 'sine', undefined, 0.004))
          nodes.push(tone(ac, out, t + 0.5, 2349, 0.3, 0.06 * k, 'sine', undefined, 0.004))
          return nodes
        },
        0.85,
        dist,
      )
    },

    playHorn(epic) {
      fire((ac, out, t, k) => {
        const nodes: AudioScheduledSourceNode[] = []
        if (epic) {
          // 海神金潮：低沉三度铜管史诗和弦（Eb3–G3–Bb3–Eb4）
          for (const f of [155.56, 196.0, 233.08, 311.13]) {
            nodes.push(tone(ac, out, t, f, 1.5, 0.12 * k, 'sawtooth', f * 0.988, 0.09))
            nodes.push(tone(ac, out, t, f * 1.005, 1.5, 0.06 * k, 'triangle', f * 0.995, 0.11))
          }
          nodes.push(noiseBurst(ac, out, t + 0.06, 1.1, 0.08 * k, 'bandpass', 900, 380, 1.3))
          nodes.push(tone(ac, out, t, 77.78, 1.6, 0.12 * k, 'sine', 74, 0.12))
        } else {
          for (const f of [233.08, 311.13]) {
            nodes.push(tone(ac, out, t, f, 0.95, 0.13 * k, 'sawtooth', f * 0.985, 0.06))
            nodes.push(tone(ac, out, t, f * 1.006, 0.95, 0.06 * k, 'triangle', f * 0.99, 0.08))
          }
          nodes.push(noiseBurst(ac, out, t + 0.04, 0.7, 0.07 * k, 'bandpass', 1600, 640, 1.7))
        }
        return nodes
      }, 0.9)
    },

    playStrike(grade, combo) {
      if (grade === 'miss') {
        fire(
          (ac, out, t, k) => [
            tone(ac, out, t, 92, 0.18, 0.16 * k, 'sine', 58, 0.004),
            noiseBurst(ac, out, t, 0.14, 0.08 * k, 'lowpass', 420, 160, 0.9),
          ],
          0.6,
        )
        return
      }
      if (grade === 'great') {
        fire(
          (ac, out, t, k) => [
            tone(ac, out, t, 880, 0.2, 0.13 * k, 'sine', undefined, 0.004),
            noiseBurst(ac, out, t, 0.12, 0.05 * k, 'highpass', 1800, 3200, 1.2),
          ],
          0.7,
        )
        return
      }
      const idx = Math.min(PENTA.length - 1, Math.max(0, (combo | 0) - 1))
      const f = midiHz(PENTA[idx]!)
      fire((ac, out, t, k) => {
        const nodes: AudioScheduledSourceNode[] = []
        // 鎏金钟磬 + 泛音
        nodes.push(tone(ac, out, t, f, 0.34, 0.22 * k, 'triangle', f * 1.008, 0.003))
        nodes.push(tone(ac, out, t, f * 2, 0.24, 0.12 * k, 'sine', undefined, 0.003))
        nodes.push(tone(ac, out, t, f * 3.01, 0.12, 0.05 * k, 'sine', undefined, 0.002))
        // 爽快浪花爆裂
        nodes.push(noiseBurst(ac, out, t, 0.2, 0.12 * k, 'highpass', 1400, 4600, 1.3))
        if (combo > 0 && combo % 5 === 0)
          nodes.push(tone(ac, out, t + 0.06, f * 1.5, 0.4, 0.12 * k, 'sine', undefined, 0.005))
        return nodes
      }, 0.9)
    },

    playThunder(intensity) {
      const s = Math.max(0.15, Math.min(1, intensity))
      fire((ac, out, t, k) => {
        const nodes: AudioScheduledSourceNode[] = []
        // 高频电弧噼啪
        nodes.push(noiseBurst(ac, out, t, 0.07, 0.14 * s * k, 'highpass', 3200, 6400, 1.1))
        nodes.push(noiseBurst(ac, out, t + 0.05, 0.05, 0.09 * s * k, 'highpass', 4200, 2600, 1.4))
        // 深沉低通滚动雷鸣
        nodes.push(noiseBurst(ac, out, t + 0.08, 1.25, 0.17 * s * k, 'lowpass', 260, 62, 0.8))
        nodes.push(tone(ac, out, t + 0.1, 56, 1.1, 0.1 * s * k, 'sine', 38, 0.05))
        return nodes
      }, 0.85)
    },

    playBossClear() {
      fire((ac, out, t, k) => {
        const nodes: AudioScheduledSourceNode[] = []
        // 双音海神号角
        nodes.push(tone(ac, out, t, 392, 0.4, 0.17 * k, 'sawtooth', 388, 0.02))
        nodes.push(tone(ac, out, t + 0.22, 523.25, 0.7, 0.18 * k, 'sawtooth', 520, 0.02))
        nodes.push(tone(ac, out, t + 0.22, 659.25, 0.7, 0.1 * k, 'triangle', undefined, 0.03))
        // 能量冲击
        nodes.push(noiseBurst(ac, out, t, 0.45, 0.14 * k, 'bandpass', 700, 2600, 1.2))
        nodes.push(tone(ac, out, t, 82, 0.4, 0.15 * k, 'sine', 46, 0.01))
        return nodes
      }, 0.95)
    },

    playCoin(upgrade) {
      fire((ac, out, t, k) => {
        const nodes: AudioScheduledSourceNode[] = []
        nodes.push(tone(ac, out, t, 1318.5, 0.14, 0.16 * k, 'sine', undefined, 0.002))
        nodes.push(tone(ac, out, t + 0.07, 1760, 0.24, 0.15 * k, 'sine', undefined, 0.002))
        if (upgrade) {
          for (const [i, m] of [84, 88, 91, 96].entries()) {
            nodes.push(tone(ac, out, t + 0.16 + i * 0.06, midiHz(m), 0.42, 0.13 * k, 'sine', undefined, 0.003))
          }
          nodes.push(noiseBurst(ac, out, t + 0.12, 0.3, 0.05 * k, 'highpass', 3600, 6200, 1.2))
        }
        return nodes
      }, 0.85)
    },

    playVictory(rank) {
      const grand = rank === 'S' || rank === 'SS' || rank === 'SSS'
      const epic = rank === 'SS' || rank === 'SSS'
      fire((ac, out, t, k) => {
        const nodes: AudioScheduledSourceNode[] = []
        // 五声部航海凯歌
        const voices = epic ? [60, 64, 67, 72, 79] : grand ? [60, 64, 67, 72] : [60, 67, 72]
        for (const [i, m] of voices.entries()) {
          nodes.push(
            tone(ac, out, t + i * 0.09, midiHz(m), 1.2, 0.12 * k, i < 2 ? 'triangle' : 'sine', undefined, 0.02),
          )
        }
        // 奖券掉落叮当
        const drops = epic ? 7 : grand ? 5 : 3
        for (let i = 0; i < drops; i++) {
          const m = [79, 84, 86, 88, 91, 93, 96][i % 7]!
          nodes.push(tone(ac, out, t + 0.5 + i * 0.07, midiHz(m), 0.3, 0.12 * k, 'sine', undefined, 0.003))
        }
        if (epic) {
          // 秘宝掉落金钟
          nodes.push(tone(ac, out, t + 1.0, midiHz(96), 0.9, 0.14 * k, 'sine', undefined, 0.004))
          nodes.push(tone(ac, out, t + 1.0, midiHz(103), 0.9, 0.08 * k, 'sine', undefined, 0.004))
          nodes.push(noiseBurst(ac, out, t + 0.95, 0.5, 0.05 * k, 'highpass', 3800, 6800, 1.2))
        }
        return nodes
      }, 0.9)
    },

    dispose() {
      port.dispose()
    },
  }
}
