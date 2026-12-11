/**
 * 蹦极跳（pacific.bungee）V2 程序化 WebAudio 音效（L2）。
 *
 * 严格复用园区共享 createOneShotPort（静音开关 / 用户手势门禁 / 后台静默 / 不新建不关闭 AudioContext）。
 * 全部正弦 / 三角 / 滤波白噪声 + 包络合成，零外部音频文件；节点播完自断，dispose() 瞬间收束。
 */
import { createOneShotPort, type OneShotDeps, type OneShotPort, type OneShotVoice } from '../../audio/oneshot.ts'
import { PARK_SYNTH_NOISE } from '../../audio/park-out.ts'

export interface BungeeAudio {
  /** 古铜钟波（回弹绳铃 / 塔顶传声），dist 为听者距离（m）。 */
  bellWave(dist?: number): void
  /** 绝壁脉搏心跳（intensity 0..1 越临近起跳越沉）。 */
  heartbeat(intensity: number): void
  /** 跳台玻璃应力微响（abyss / sovereign 档）。 */
  glassCrack(): void
  /** 起跳风切；perfect 追加铜锣冲击。 */
  leap(perfect: boolean): void
  /** 穿环：南洋木琴 + 铜铃，音高随 combo 1..5 递升。 */
  ringHit(combo: number): void
  /** 蜻蜓点水：水压震荡 + 浪花碎瀑 + 快门双喀哒；perfect 水冠更亮。 */
  waterKiss(perfect: boolean): void
  /** 空中特技：绳索弹性震颤 + 英雄铜管滑音（0 翻腾 / 1 展翅）。 */
  stunt(index: number): void
  /** 远处礼花升空破响 + 碎星噼啪。 */
  firework(): void
  /** 奖券落袋；big 带凯旋和弦。 */
  coinWin(big: boolean): void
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
  let s = 644202612
  for (let i = 0; i < len; i++) {
    s = (s * 1664525 + 1013904223) >>> 0
    d[i] = (s / 2147483648 - 1) * PARK_SYNTH_NOISE
  }
  noiseCache.set(ac, buf)
  return buf
}

const midiHz = (m: number): number => 440 * Math.pow(2, (m - 69) / 12)

/** 单音：起声软 attack + 指数衰减，播完自断。 */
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
  osc.frequency.setValueAtTime(Math.max(28, freq), t)
  if (freqEnd !== undefined) osc.frequency.exponentialRampToValueAtTime(Math.max(28, freqEnd), t + dur)
  g.gain.setValueAtTime(0.0001, t)
  g.gain.linearRampToValueAtTime(Math.max(0.0002, gainPeak), t + Math.min(attack, dur * 0.4))
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur)
  osc.connect(g)
  g.connect(out)
  osc.onended = () => {
    try { osc.disconnect() } catch { /* 已断 */ }
    try { g.disconnect() } catch { /* 已断 */ }
  }
  osc.start(t)
  osc.stop(t + dur + 0.02)
  return osc
}

/** 滤波白噪声 burst：风切 / 浪花 / 快门 / 噼啪共用。 */
function noiseBurst(
  ac: BaseAudioContext,
  out: AudioNode,
  t: number,
  dur: number,
  gainPeak: number,
  filterType: BiquadFilterType,
  freqStart: number,
  freqEnd: number,
  q = 1.6,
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
  g.gain.linearRampToValueAtTime(Math.max(0.0002, gainPeak), t + Math.min(0.02, dur * 0.25))
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur)
  src.connect(flt)
  flt.connect(g)
  g.connect(out)
  src.onended = () => {
    try { src.disconnect() } catch { /* 已断 */ }
    try { flt.disconnect() } catch { /* 已断 */ }
    try { g.disconnect() } catch { /* 已断 */ }
  }
  src.start(t, (t * 0.37) % 0.4, dur + 0.02)
  return src
}

/** 大调五声音阶（C5 起）：穿环 combo 递升。 */
const PENTA = [72, 74, 76, 79, 81, 84]

export function createBungeeAudio(deps: OneShotDeps = {}): BungeeAudio {
  const port: OneShotPort = createOneShotPort(deps)
  const fire = (v: OneShotVoice, vel = 1, dist?: number) => {
    port.play(v, dist === undefined ? { vel } : { vel, dist, refM: 6, radiusM: 60 })
  }

  return {
    bellWave(dist?: number) {
      fire((ac, out, t, k) => {
        const nodes: AudioScheduledSourceNode[] = []
        // 古铜钟基频 + 金属泛音（非整数比），长衰减
        const f0 = 196
        nodes.push(tone(ac, out, t, f0, 2.4, 0.2 * k, 'sine', f0 * 0.995, 0.004))
        nodes.push(tone(ac, out, t, f0 * 2.76, 1.5, 0.09 * k, 'sine', undefined, 0.003))
        nodes.push(tone(ac, out, t, f0 * 5.4, 0.7, 0.05 * k, 'sine', undefined, 0.002))
        nodes.push(tone(ac, out, t, f0 * 1.5, 1.8, 0.08 * k, 'triangle', undefined, 0.006))
        // 上行五声音波回弹（铃声顺绳窜上塔顶）
        for (const [i, m] of [72, 76, 79, 84].entries()) {
          nodes.push(tone(ac, out, t + 0.28 + i * 0.11, midiHz(m), 0.5, 0.07 * k, 'sine', undefined, 0.01))
        }
        return nodes
      }, 0.9, dist)
    },

    heartbeat(intensity: number) {
      const s = Math.max(0, Math.min(1, intensity))
      fire((ac, out, t, k) => [
        tone(ac, out, t, 58, 0.16, (0.14 + 0.12 * s) * k, 'sine', 38, 0.006),
        tone(ac, out, t + 0.19, 52, 0.14, (0.1 + 0.09 * s) * k, 'sine', 36, 0.006),
      ], 0.55 + s * 0.4)
    },

    glassCrack() {
      fire((ac, out, t, k) => [
        noiseBurst(ac, out, t, 0.03, 0.09 * k, 'highpass', 3600, 6200, 1.2),
        tone(ac, out, t + 0.012, 2900, 0.09, 0.05 * k, 'sine', 2400, 0.002),
        noiseBurst(ac, out, t + 0.07, 0.025, 0.06 * k, 'highpass', 4200, 2600, 1.6),
      ], 0.6)
    },

    leap(perfect: boolean) {
      fire((ac, out, t, k) => {
        const nodes: AudioScheduledSourceNode[] = []
        // 强力风切：带通白噪声滑频上扬
        nodes.push(noiseBurst(ac, out, t, 0.75, 0.2 * k, 'bandpass', 420, 2600, 1.1))
        nodes.push(noiseBurst(ac, out, t + 0.1, 0.55, 0.1 * k, 'highpass', 900, 3400, 0.9))
        if (perfect) {
          // 完美起跳铜锣：低频冲击 + 金属泛音
          nodes.push(tone(ac, out, t, 128, 1.3, 0.22 * k, 'triangle', 96, 0.004))
          nodes.push(tone(ac, out, t, 128 * 2.41, 0.9, 0.1 * k, 'sine', undefined, 0.003))
          nodes.push(tone(ac, out, t, 128 * 3.89, 0.5, 0.06 * k, 'sine', undefined, 0.002))
        }
        return nodes
      }, perfect ? 1 : 0.8)
    },

    ringHit(combo: number) {
      const idx = Math.min(PENTA.length - 1, Math.max(0, (combo | 0) - 1))
      const m = PENTA[idx]
      fire((ac, out, t, k) => {
        const f = midiHz(m)
        return [
          // 南洋木琴：短促三角波 + 高八度泛音
          tone(ac, out, t, f, 0.24, 0.22 * k, 'triangle', f * 1.005, 0.003),
          tone(ac, out, t, f * 2, 0.14, 0.1 * k, 'sine', undefined, 0.002),
          // 铜铃尾韵
          tone(ac, out, t + 0.045, f * 1.5, 0.4, 0.09 * k, 'sine', undefined, 0.004),
        ]
      }, 0.75 + Math.min(0.25, idx * 0.05))
    },

    waterKiss(perfect: boolean) {
      fire((ac, out, t, k) => {
        const nodes: AudioScheduledSourceNode[] = []
        // 低频水压震荡
        nodes.push(tone(ac, out, t, 72, 0.5, 0.22 * k, 'sine', 34, 0.008))
        // 浪花碎瀑（perfect 更亮更长）
        nodes.push(noiseBurst(ac, out, t + 0.03, perfect ? 0.7 : 0.45, 0.16 * k, 'highpass', 1600, perfect ? 5200 : 3200, 0.9))
        nodes.push(noiseBurst(ac, out, t + 0.12, 0.35, 0.09 * k, 'bandpass', 2600, 1200, 1.4))
        // 相机快门双喀哒
        nodes.push(noiseBurst(ac, out, t + 0.05, 0.024, 0.18 * k, 'highpass', 2000, 5000, 1.2))
        nodes.push(noiseBurst(ac, out, t + 0.115, 0.02, 0.13 * k, 'bandpass', 3200, 1500, 2.2))
        if (perfect) nodes.push(tone(ac, out, t + 0.16, midiHz(88), 0.6, 0.1 * k, 'sine', undefined, 0.006))
        return nodes
      }, perfect ? 1 : 0.85)
    },

    stunt(index: number) {
      fire((ac, out, t, k) => {
        const nodes: AudioScheduledSourceNode[] = []
        // 绳索低频弹性震颤
        nodes.push(tone(ac, out, t, 92, 0.45, 0.16 * k, 'triangle', 58, 0.005))
        nodes.push(tone(ac, out, t + 0.06, 138, 0.3, 0.08 * k, 'sine', 98, 0.005))
        // 英雄铜管和弦滑音（展翅比翻腾高小三度）
        const root = index === 0 ? 60 : 63
        for (const [i, m] of [root, root + 4, root + 7, root + 12].entries()) {
          const f = midiHz(m)
          nodes.push(tone(ac, out, t + 0.08 + i * 0.04, f, 0.7, 0.11 * k, 'sawtooth', f * 1.06, 0.03))
        }
        return nodes
      }, 0.9)
    },

    firework() {
      fire((ac, out, t, k) => {
        const nodes: AudioScheduledSourceNode[] = []
        // 远处沉闷升空
        nodes.push(noiseBurst(ac, out, t, 0.4, 0.06 * k, 'bandpass', 500, 1600, 1.2))
        // 破响（低通压闷，远场）
        nodes.push(tone(ac, out, t + 0.42, 90, 0.35, 0.16 * k, 'sine', 46, 0.004))
        nodes.push(noiseBurst(ac, out, t + 0.42, 0.22, 0.1 * k, 'lowpass', 1400, 300, 0.8))
        // 碎星噼啪尾音
        for (let i = 0; i < 5; i++) {
          nodes.push(noiseBurst(ac, out, t + 0.6 + i * 0.07, 0.02, 0.045 * k, 'highpass', 3400, 5600, 1.4))
        }
        return nodes
      }, 0.7)
    },

    coinWin(big: boolean) {
      fire((ac, out, t, k) => {
        const nodes: AudioScheduledSourceNode[] = []
        const count = big ? 8 : 4
        const scale = [79, 84, 86, 88, 91, 93, 96, 100]
        for (let i = 0; i < count; i++) {
          const f = midiHz(scale[i % scale.length])
          nodes.push(tone(ac, out, t + i * 0.06, f, 0.3, 0.15 * k, 'sine', f * 1.004, 0.003))
          nodes.push(tone(ac, out, t + i * 0.06, f * 2.5, 0.12, 0.06 * k, 'sine', undefined, 0.002))
        }
        if (big) {
          // 凯旋和弦
          for (const m of [60, 64, 67, 72]) {
            nodes.push(tone(ac, out, t + 0.5, midiHz(m), 1.3, 0.12 * k, 'triangle', undefined, 0.03))
          }
          nodes.push(tone(ac, out, t + 0.5, midiHz(76), 1.4, 0.1 * k, 'sine', undefined, 0.03))
        }
        return nodes
      }, big ? 1 : 0.8)
    },

    dispose() {
      port.dispose()
    },
  }
}