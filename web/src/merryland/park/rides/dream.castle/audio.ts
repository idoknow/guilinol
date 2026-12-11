/**
 * 梦幻城堡（dream.castle）梦幻交响 WebAudio 音效（L2）。
 *
 * 严格复用园区共享 createOneShotPort（静音开关 / 用户手势门禁 / 后台静默 / 距离衰减，
 * 不新建、不关闭 AudioContext）；Node 环境下 port.play 直接静默返回 0。
 * 全部音色只用 sine / triangle + 滤波噪声：平滑起音（≥ 8 ms）+ 指数衰减，零爆音零蜂鸣。
 */
import { createOneShotPort, type OneShotDeps, type OneShotVoice } from '../../audio/oneshot.ts'
import { PARK_SYNTH_NOISE } from '../../audio/park-out.ts'

export interface CastleAudio {
  /** 立体书翻页：滤波纸页沙沙 + 按 chapter(0..3) 切换调式的水晶竖琴上行琶音。 */
  playPageTurn(chapter: number, dist?: number): void
  /** 12 级踏光阶梯八音盒音阶（ascending=false 时下行）。 */
  playStepChime(stepIndex: number, ascending?: boolean, dist?: number): void
  /** 游览星轨音游命中：combo 沿利底亚音阶递进；perfect 双泛音竖琴+金铃 / good 风铃 / miss 低音木琴。 */
  playNoteHit(grade: 'perfect' | 'good' | 'miss', combo: number, dist?: number): void
  /** 喷泉许愿：柔和上扬水滴 + 透明晶体泛音。 */
  playFountainWish(dist?: number): void
  /** 二层阳台圣光破穹：大九和弦竖琴瀑布 + 铃铛华彩（themeIdx 换调）。 */
  playClimaxFanfare(themeIdx: number, dist?: number): void
  /** 城堡烟花升空细柔哨音。 */
  playFireworkLaunch(dist?: number): void
  /** 烟花高空绽放：低频共鸣 + 带通噪声碎金星雨。 */
  playFireworkBurst(big?: boolean, dist?: number): void
  /** 5币星光席 / 20币城堡之主消费确认：金币叮当 + 尊贵加冕和弦。 */
  playCoinUpgrade(tier: 'royal' | 'sovereign', dist?: number): void
  /** 皇家拍立得快门机械咔嚓 + 印章落铃。 */
  playShutter(dist?: number): void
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
    d[i] = ((s / 2147483648) - 1) * PARK_SYNTH_NOISE
  }
  noiseCache.set(ac, buf)
  return buf
}

function midiHz(m: number): number {
  return 440 * Math.pow(2, (m - 69) / 12)
}

/** 单音：只允许 sine / triangle，起音 ≥ 8 ms，指数收尾，播完自断。 */
function tone(
  ac: BaseAudioContext,
  out: AudioNode,
  t: number,
  freq: number,
  dur: number,
  gainPeak: number,
  type: 'sine' | 'triangle' = 'sine',
  freqEnd?: number,
  attack = 0.012,
): OscillatorNode {
  const osc = ac.createOscillator()
  const g = ac.createGain()
  const atk = Math.min(Math.max(0.008, attack), dur * 0.4)
  osc.type = type
  osc.frequency.setValueAtTime(Math.max(30, freq), t)
  if (freqEnd !== undefined) osc.frequency.exponentialRampToValueAtTime(Math.max(30, freqEnd), t + dur)
  g.gain.setValueAtTime(0.0001, t)
  g.gain.linearRampToValueAtTime(Math.max(0.0002, gainPeak), t + atk)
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

/** 滤波噪声（纸页 / 星雨 / 机械咔嚓）：永远经 biquad，无裸噪声。 */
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
  const atk = Math.min(Math.max(0.008, dur * 0.3), dur * 0.4)
  g.gain.setValueAtTime(0.0001, t)
  g.gain.linearRampToValueAtTime(Math.max(0.0002, gainPeak), t + atk)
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

/** 水晶竖琴单音：基音 triangle + 八度泛音 sine，通透明亮不刺耳。 */
function harp(
  ac: BaseAudioContext,
  out: AudioNode,
  t: number,
  midi: number,
  dur: number,
  gainPeak: number,
): OscillatorNode[] {
  const f = midiHz(midi)
  return [
    tone(ac, out, t, f, dur, gainPeak, 'triangle', undefined, 0.01),
    tone(ac, out, t, f * 2, dur * 0.6, gainPeak * 0.35, 'sine', undefined, 0.01),
  ]
}

/** 金铃单音：基音 + 非整数泛音（4.1×）模拟铃体金属感，量小柔和。 */
function bell(
  ac: BaseAudioContext,
  out: AudioNode,
  t: number,
  midi: number,
  dur: number,
  gainPeak: number,
): OscillatorNode[] {
  const f = midiHz(midi)
  return [
    tone(ac, out, t, f, dur, gainPeak, 'sine', undefined, 0.008),
    tone(ac, out, t, f * 4.1, dur * 0.35, gainPeak * 0.18, 'sine', undefined, 0.008),
  ]
}

// 四章调式（各 4 音上行）：晨光 C 利底亚 / 碧波 D 多利亚 / 星辉 E 利底亚 / 圣光 F 利底亚
const CHAPTER_ARPS: readonly (readonly number[])[] = [
  [72, 76, 79, 84],
  [74, 77, 81, 86],
  [76, 80, 83, 88],
  [77, 81, 84, 89],
]

// 12 级踏光阶梯：C 大调五声延展两个八度
const STEP_SCALE = [72, 74, 76, 79, 81, 84, 86, 88, 91, 93, 96, 98]

// 梦幻利底亚（C Lydian）连击递进
const LYDIAN = [72, 74, 76, 78, 79, 81, 83, 84, 86, 88, 90, 91, 93, 95, 96]

// 高潮主题根音：C / D / F / G
const FANFARE_ROOTS = [60, 62, 65, 67]

export function createCastleAudio(deps: OneShotDeps = {}): CastleAudio {
  const port = createOneShotPort({ ...deps, master: 0.42 })
  const fire = (v: OneShotVoice, dist?: number, vel = 1, refM?: number, radiusM?: number) => {
    port.play(v, { dist, vel, refM, radiusM })
  }

  return {
    playPageTurn(chapter, dist) {
      const arp = CHAPTER_ARPS[Math.max(0, Math.min(3, chapter | 0))]!
      fire((ac, out, t, k) => {
        const nodes: AudioScheduledSourceNode[] = []
        // 纸页沙沙：低通白噪轻扫
        nodes.push(noiseBurst(ac, out, t, 0.32, 0.05 * k, 'lowpass', 1400, 380, 0.9))
        for (const [i, m] of arp.entries()) {
          nodes.push(...harp(ac, out, t + 0.06 + i * 0.09, m, 0.9, 0.12 * k))
        }
        return nodes
      }, dist, 0.85)
    },

    playStepChime(stepIndex, ascending = true, dist) {
      const n = STEP_SCALE.length
      const raw = Math.max(0, Math.min(n - 1, stepIndex | 0))
      const idx = ascending ? raw : n - 1 - raw
      const m = STEP_SCALE[idx]!
      fire((ac, out, t, k) => {
        const f = midiHz(m)
        return [
          tone(ac, out, t, f, 0.7, 0.16 * k, 'sine', undefined, 0.008),
          tone(ac, out, t, f * 3, 0.22, 0.05 * k, 'sine', undefined, 0.008),
          tone(ac, out, t + 0.02, f * 2, 0.4, 0.06 * k, 'sine', undefined, 0.008),
        ]
      }, dist, 0.8)
    },

    playNoteHit(grade, combo, dist) {
      const idx = Math.max(0, Math.min(LYDIAN.length - 1, (combo | 0) - 1))
      const m = LYDIAN[idx]!
      fire((ac, out, t, k) => {
        const nodes: AudioScheduledSourceNode[] = []
        if (grade === 'perfect') {
          nodes.push(...harp(ac, out, t, m, 0.6, 0.2 * k))
          nodes.push(...bell(ac, out, t + 0.045, m + 12, 0.55, 0.12 * k))
        } else if (grade === 'good') {
          const f = midiHz(m)
          nodes.push(tone(ac, out, t, f * 1.5, 0.35, 0.14 * k, 'sine', undefined, 0.008))
          nodes.push(tone(ac, out, t + 0.03, f * 2, 0.28, 0.08 * k, 'sine', undefined, 0.008))
        } else {
          // 轻柔低音木琴：不惩罚、不刺耳
          const f = midiHz(50)
          nodes.push(tone(ac, out, t, f, 0.28, 0.12 * k, 'sine', f * 0.97, 0.008))
          nodes.push(tone(ac, out, t, f * 4, 0.1, 0.03 * k, 'sine', undefined, 0.008))
        }
        return nodes
      }, dist, grade === 'miss' ? 0.6 : 0.9)
    },

    playFountainWish(dist) {
      fire((ac, out, t, k) => {
        const nodes: AudioScheduledSourceNode[] = []
        // 水滴：柔和频率上扬
        nodes.push(tone(ac, out, t, 620, 0.18, 0.1 * k, 'sine', 1180, 0.01))
        // 透明晶体泛音
        for (const [i, m] of [88, 93, 96].entries()) {
          nodes.push(tone(ac, out, t + 0.12 + i * 0.08, midiHz(m), 1.2, 0.08 * k, 'sine', undefined, 0.02))
        }
        return nodes
      }, dist, 0.8)
    },

    playClimaxFanfare(themeIdx, dist) {
      const root = FANFARE_ROOTS[Math.abs(themeIdx | 0) % FANFARE_ROOTS.length]!
      fire((ac, out, t, k) => {
        const nodes: AudioScheduledSourceNode[] = []
        // 温暖低音垫（根音 + 五度）
        nodes.push(tone(ac, out, t, midiHz(root - 12), 2.2, 0.1 * k, 'triangle', undefined, 0.08))
        nodes.push(tone(ac, out, t, midiHz(root - 5), 2.2, 0.08 * k, 'triangle', undefined, 0.08))
        // 大九和弦竖琴瀑布：根 3 5 7 9 8度 10度 12度
        const chord = [0, 4, 7, 11, 14, 12, 16, 19]
        for (const [i, iv] of chord.entries()) {
          nodes.push(...harp(ac, out, t + i * 0.055, root + iv, 1.6, 0.11 * k))
        }
        // 铃铛华彩
        for (const [i, iv] of [24, 28, 31].entries()) {
          nodes.push(...bell(ac, out, t + 0.55 + i * 0.12, root + iv, 1.1, 0.09 * k))
        }
        return nodes
      }, dist, 1, 6, 70)
    },

    playFireworkLaunch(dist) {
      fire((ac, out, t, k) => [
        tone(ac, out, t, 480, 0.9, 0.05 * k, 'sine', 1400, 0.05),
        noiseBurst(ac, out, t, 0.8, 0.02 * k, 'highpass', 1200, 3200, 0.8),
      ], dist, 0.75, 8, 80)
    },

    playFireworkBurst(big = false, dist) {
      fire((ac, out, t, k) => {
        const nodes: AudioScheduledSourceNode[] = []
        // 低频共鸣（胸腔感而非炸裂感）
        nodes.push(tone(ac, out, t, big ? 120 : 105, big ? 0.7 : 0.5, (big ? 0.26 : 0.18) * k, 'sine', 52, 0.01))
        // 碎金星雨：带通噪声下滑
        nodes.push(noiseBurst(ac, out, t + 0.03, big ? 1.1 : 0.7, (big ? 0.1 : 0.07) * k, 'bandpass', 3800, 1300, 1.4))
        // 零落星铃（固定错位，可复现）
        const stars = big ? [93, 96, 100, 98] : [93, 98]
        for (const [i, m] of stars.entries()) {
          nodes.push(tone(ac, out, t + 0.18 + i * 0.13, midiHz(m), 0.5, 0.05 * k, 'sine', undefined, 0.01))
        }
        return nodes
      }, dist, big ? 1 : 0.85, 10, 110)
    },

    playCoinUpgrade(tier, dist) {
      fire((ac, out, t, k) => {
        const nodes: AudioScheduledSourceNode[] = []
        // 金币叮当
        nodes.push(...bell(ac, out, t, 96, 0.24, 0.13 * k))
        nodes.push(...bell(ac, out, t + 0.07, 101, 0.28, 0.11 * k))
        // 加冕和弦：城堡之主更恢弘
        const chord = tier === 'sovereign' ? [60, 67, 72, 76, 79, 84, 88] : [72, 76, 79, 84]
        for (const [i, m] of chord.entries()) {
          nodes.push(...harp(ac, out, t + 0.16 + i * 0.05, m, tier === 'sovereign' ? 1.5 : 1.0, 0.1 * k))
        }
        if (tier === 'sovereign') {
          nodes.push(tone(ac, out, t + 0.16, midiHz(48), 1.8, 0.1 * k, 'triangle', undefined, 0.06))
        }
        return nodes
      }, dist, 0.95)
    },

    playShutter(dist) {
      fire((ac, out, t, k) => {
        const nodes: AudioScheduledSourceNode[] = []
        // 机械咔嚓：两段极短滤波噪声 + 轻木质闷响
        nodes.push(noiseBurst(ac, out, t, 0.035, 0.12 * k, 'bandpass', 2400, 4200, 1.5))
        nodes.push(noiseBurst(ac, out, t + 0.06, 0.03, 0.09 * k, 'bandpass', 3200, 1500, 2))
        nodes.push(tone(ac, out, t, 300, 0.05, 0.07 * k, 'triangle', 170, 0.008))
        // 印章落铃
        nodes.push(...bell(ac, out, t + 0.14, 91, 0.6, 0.1 * k))
        return nodes
      }, dist, 0.85)
    },

    dispose() {
      port.dispose()
    },
  }
}