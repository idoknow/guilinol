/**
 * 梦幻旅程（west.journey）多轨程序化 WebAudio 音效引擎（L2）。
 *
 * 严格复用园区共享 createOneShotPort（遵守静音开关、用户手势门禁、后台静默、不新建/不关闭 AudioContext）。
 * 所有节点播完即自动断开，dispose() 瞬间收束，零外部音频文件体积。
 */
import { createOneShotPort, type OneShotPort, type OneShotVoice } from '../../audio/oneshot.ts'
import { PARK_SYNTH_NOISE } from '../../audio/park-out.ts'

export type JourneyRarity = 'N' | 'R' | 'SR' | 'SSR' | 'SSS'

export interface JourneyAudio {
  /** 矿车过铁轨接缝轻响（速度越快越清脆）。 */
  railClack(speedNorm?: number): void
  /** 进入幕区氛围音（0 矿洞 / 1 峡谷 / 2 星渊 / 3 蒸汽巨兽 / 4 黄金圣殿 / 5 龙脉隐藏幕）。 */
  actCue(act: number): void
  /** 蒸汽巨兽近距鸣笛 + 喷汽。 */
  trainHorn(): void
  /** 捕获秘宝 / 共振节点命中（随连击音高阶梯上升，带来强多巴胺正反馈）。 */
  beamHit(combo: number, isMajorStop?: boolean): void
  /** 探照光束未命中时的轻柔黄铜机械回弹声。 */
  beamMiss(): void
  /** 星辉过载槽爆发。 */
  overdrive(): void
  /** 宝箱开启 + 黄金瀑布叮当声（随稀有度增强和弦层数）。 */
  chestOpen(rarity: JourneyRarity): void
  /** 淘金摇盘沙水声。 */
  panShake(): void
  /** 淘金爆奖金属金块声。 */
  panWin(tier: 'sand' | 'dust' | 'nugget' | 'relic'): void
  /** 升舱购票黄铜检票钳打孔 + 驿站铃。 */
  ticketStamp(royal?: boolean): void
  /** 经典胶片机械快门声（高潮抓拍 / 冲印明信片）。 */
  shutter(): void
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
    d[i] = ((s / 2147483648) - 1) * PARK_SYNTH_NOISE
  }
  noiseCache.set(ac, buf)
  return buf
}

function midiHz(m: number): number {
  return 440 * Math.pow(2, (m - 69) / 12)
}

/** 通用单音色排程：返回 osc 给 port 管理生命周期，结束后自断连接。 */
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
    try { osc.disconnect() } catch { /* noop */ }
    try { g.disconnect() } catch { /* noop */ }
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
    try { src.disconnect() } catch { /* noop */ }
    try { flt.disconnect() } catch { /* noop */ }
    try { g.disconnect() } catch { /* noop */ }
  }
  src.start(t, (t * 0.37) % 0.4, dur + 0.02)
  return src
}

// 大调五声音阶（C5 起两八度）：连击越叠越燃
const PENTA = [72, 74, 76, 79, 81, 84, 86, 88, 91, 93, 96]

export function createJourneyAudio(port: OneShotPort = createOneShotPort({ master: 0.44 })): JourneyAudio {
  const fire = (v: OneShotVoice, vel = 1) => {
    port.play(v, { vel })
  }

  return {
    railClack(speedNorm = 0.7) {
      const s = Math.max(0.2, Math.min(1, speedNorm))
      fire((ac, out, t, k) => {
        const nodes: AudioScheduledSourceNode[] = []
        nodes.push(tone(ac, out, t, 145 + s * 45, 0.06, 0.14 * k, 'triangle', 72, 0.003))
        nodes.push(tone(ac, out, t + 0.085, 165 + s * 55, 0.055, 0.11 * k, 'triangle', 84, 0.003))
        nodes.push(noiseBurst(ac, out, t, 0.04, 0.05 * k, 'bandpass', 1100, 600, 2.4))
        return nodes
      }, 0.5 + s * 0.35)
    },

    actCue(act: number) {
      fire((ac, out, t, k) => {
        const nodes: AudioScheduledSourceNode[] = []
        if (act === 0) {
          // ① 幽蓝灵晶：空灵玻璃晶簇音阶
          for (const [idx, m] of [74, 81, 86, 93].entries()) {
            nodes.push(tone(ac, out, t + idx * 0.09, midiHz(m), 0.85, 0.14 * k, 'sine', undefined, 0.02))
          }
        } else if (act === 1) {
          // ② 赤焰丹霞：深沉西部五度号角共鸣
          for (const m of [50, 57, 62]) {
            nodes.push(tone(ac, out, t, midiHz(m), 1.1, 0.12 * k, 'sawtooth', midiHz(m) * 1.003, 0.08))
          }
          nodes.push(noiseBurst(ac, out, t + 0.05, 0.45, 0.06 * k, 'bandpass', 420, 220, 1.5))
        } else if (act === 2) {
          // ③ 苍穹星渊：清澈漂浮星辰和弦
          for (const [idx, m] of [69, 76, 83, 88, 95].entries()) {
            nodes.push(tone(ac, out, t + idx * 0.075, midiHz(m), 1.35, 0.11 * k, 'sine', midiHz(m) * 1.004, 0.06))
          }
        } else if (act === 3) {
          // ④ 蒸汽巨兽：低频压迫气浪 + 铁轨震鸣
          nodes.push(noiseBurst(ac, out, t, 0.65, 0.18 * k, 'bandpass', 950, 260, 1.2))
          nodes.push(tone(ac, out, t, 98, 0.6, 0.18 * k, 'sawtooth', 78, 0.03))
        } else if (act === 4) {
          // ⑤ 黄金圣殿：温暖恢弘大调竖琴琶音
          for (const [idx, m] of [60, 64, 67, 72, 76, 79, 84].entries()) {
            nodes.push(tone(ac, out, t + idx * 0.06, midiHz(m), 0.95, 0.13 * k, 'triangle', undefined, 0.01))
          }
        } else {
          // ⑥ 龙脉隐藏幕：天命金钟九和弦齐鸣
          for (const [idx, m] of [55, 62, 67, 71, 74, 79, 86, 91].entries()) {
            nodes.push(tone(ac, out, t + idx * 0.045, midiHz(m), 1.6, 0.14 * k, idx < 3 ? 'triangle' : 'sine', undefined, 0.015))
          }
        }
        return nodes
      }, 0.85)
    },

    trainHorn() {
      fire((ac, out, t, k) => {
        const nodes: AudioScheduledSourceNode[] = []
        // 经典西部三音蒸汽汽笛（略微失谐增强金属共鸣）
        const chord = [311.13, 370.0, 466.16]
        for (const f of chord) {
          nodes.push(tone(ac, out, t, f, 0.95, 0.13 * k, 'sawtooth', f * 0.985, 0.06))
          nodes.push(tone(ac, out, t, f * 1.006, 0.95, 0.07 * k, 'triangle', f * 0.99, 0.08))
        }
        nodes.push(noiseBurst(ac, out, t + 0.04, 0.85, 0.15 * k, 'bandpass', 1800, 720, 1.8))
        return nodes
      }, 0.9)
    },

    beamHit(combo: number, isMajorStop = false) {
      const idx = Math.min(PENTA.length - 1, Math.max(0, (combo | 0) - 1))
      const baseMidi = PENTA[idx]!
      fire((ac, out, t, k) => {
        const nodes: AudioScheduledSourceNode[] = []
        const f = midiHz(baseMidi)
        nodes.push(tone(ac, out, t, f, isMajorStop ? 0.52 : 0.28, 0.24 * k, 'triangle', f * 1.01, 0.004))
        nodes.push(tone(ac, out, t, f * 2, isMajorStop ? 0.42 : 0.2, 0.14 * k, 'sine', undefined, 0.004))
        if (isMajorStop || combo % 5 === 0) {
          nodes.push(tone(ac, out, t + 0.055, midiHz(baseMidi + 4), 0.48, 0.17 * k, 'sine', undefined, 0.005))
          nodes.push(tone(ac, out, t + 0.11, midiHz(baseMidi + 7), 0.62, 0.19 * k, 'sine', undefined, 0.005))
        }
        return nodes
      }, isMajorStop ? 0.95 : 0.78)
    },

    beamMiss() {
      fire((ac, out, t, k) => [
        tone(ac, out, t, 260, 0.07, 0.1 * k, 'triangle', 170, 0.003),
      ], 0.55)
    },

    overdrive() {
      fire((ac, out, t, k) => {
        const nodes: AudioScheduledSourceNode[] = []
        nodes.push(tone(ac, out, t, 261.63, 0.45, 0.18 * k, 'sawtooth', 784, 0.02))
        for (const [i, m] of [72, 76, 79, 84, 88].entries()) {
          nodes.push(tone(ac, out, t + 0.06 + i * 0.05, midiHz(m), 0.75, 0.17 * k, 'sine', undefined, 0.006))
        }
        nodes.push(noiseBurst(ac, out, t, 0.4, 0.1 * k, 'highpass', 1400, 4200, 1.4))
        return nodes
      }, 0.95)
    },

    chestOpen(rarity: JourneyRarity) {
      fire((ac, out, t, k) => {
        const nodes: AudioScheduledSourceNode[] = []
        // 铜锁弹开
        nodes.push(tone(ac, out, t, 180, 0.12, 0.22 * k, 'triangle', 95, 0.003))
        nodes.push(tone(ac, out, t + 0.04, 520, 0.09, 0.15 * k, 'square', 340, 0.002))
        // 金币瀑布叮当声（稀有度越高音符越华丽）
        const count = rarity === 'SSS' ? 11 : rarity === 'SSR' ? 8 : rarity === 'SR' ? 6 : 4
        const scale = [79, 84, 86, 88, 91, 93, 96, 98, 100, 103, 108]
        for (let i = 0; i < count; i++) {
          const dt = 0.12 + i * 0.058
          const f = midiHz(scale[i % scale.length]!)
          nodes.push(tone(ac, out, t + dt, f, 0.36, 0.16 * k, 'sine', f * 1.005, 0.003))
          nodes.push(tone(ac, out, t + dt, f * 2.5, 0.16, 0.07 * k, 'sine', undefined, 0.002))
        }
        if (rarity === 'SSR' || rarity === 'SSS') {
          nodes.push(tone(ac, out, t + 0.25, midiHz(60), 1.4, 0.18 * k, 'triangle', undefined, 0.04))
          nodes.push(tone(ac, out, t + 0.25, midiHz(67), 1.4, 0.15 * k, 'triangle', undefined, 0.04))
          nodes.push(tone(ac, out, t + 0.25, midiHz(72), 1.5, 0.16 * k, 'sine', undefined, 0.04))
        }
        return nodes
      }, 1.0)
    },

    panShake() {
      fire((ac, out, t, k) => [
        noiseBurst(ac, out, t, 0.28, 0.16 * k, 'bandpass', 1600, 2600, 2.0),
        noiseBurst(ac, out, t + 0.14, 0.22, 0.12 * k, 'bandpass', 2400, 1200, 1.8),
      ], 0.75)
    },

    panWin(tier) {
      fire((ac, out, t, k) => {
        const nodes: AudioScheduledSourceNode[] = []
        if (tier === 'sand') {
          nodes.push(tone(ac, out, t, 310, 0.11, 0.09 * k, 'sine', 240, 0.004))
        } else if (tier === 'dust') {
          nodes.push(tone(ac, out, t, 880, 0.24, 0.15 * k, 'sine', undefined, 0.003))
          nodes.push(tone(ac, out, t + 0.07, 1175, 0.28, 0.14 * k, 'sine', undefined, 0.003))
        } else if (tier === 'nugget') {
          for (const [i, m] of [79, 83, 86, 91].entries()) {
            nodes.push(tone(ac, out, t + i * 0.055, midiHz(m), 0.45, 0.2 * k, 'triangle', undefined, 0.004))
          }
        } else {
          for (const [i, m] of [72, 76, 79, 84, 88, 91, 96].entries()) {
            nodes.push(tone(ac, out, t + i * 0.048, midiHz(m), 0.72, 0.2 * k, 'sine', undefined, 0.004))
          }
        }
        return nodes
      }, 0.9)
    },

    ticketStamp(royal = false) {
      fire((ac, out, t, k) => {
        const nodes: AudioScheduledSourceNode[] = []
        // 黄铜检票钳咔嚓打孔
        nodes.push(noiseBurst(ac, out, t, 0.035, 0.2 * k, 'highpass', 2200, 4200, 1.5))
        nodes.push(tone(ac, out, t, 640, 0.06, 0.18 * k, 'square', 280, 0.002))
        // 驿站铜铃
        const notes = royal ? [79, 83, 86, 91, 96] : [79, 86]
        for (const [i, m] of notes.entries()) {
          nodes.push(tone(ac, out, t + 0.07 + i * 0.065, midiHz(m), 0.5, 0.18 * k, 'sine', undefined, 0.003))
        }
        return nodes
      }, 0.9)
    },

    shutter() {
      fire((ac, out, t, k) => [
        noiseBurst(ac, out, t, 0.028, 0.22 * k, 'highpass', 1800, 5000, 1.2),
        noiseBurst(ac, out, t + 0.055, 0.022, 0.16 * k, 'bandpass', 3200, 1400, 2.2),
        tone(ac, out, t, 420, 0.03, 0.1 * k, 'triangle', 160, 0.002),
      ], 0.85)
    },

    dispose() {
      port.dispose()
    },
  }
}
