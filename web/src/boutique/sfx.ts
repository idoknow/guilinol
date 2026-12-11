/**
 * 漓尚服饰的程序化音效：全部现合成（噪声 + 振荡器 + 包络），不加载音频文件。
 * 借用城市共享 AudioContext（`city-audio.ts`），不新建、不关闭；音量跟随设置里的主音量。
 * 音高递进：连续选对时拨弦沿五声音阶往上走，断了回到根音。
 */
import {existingCityAudio, resumeCityAudio} from '../city-audio'
import {masterVolume, VOLUME_EVENT} from '../walk/ride-sound-pref'

const PENTA = [0, 2, 4, 7, 9, 12, 14, 16, 19, 21, 24]
const ROOT = 392 // G4

let bus: GainNode | null = null
let noise: AudioBuffer | null = null
let volume = masterVolume()

function ctx(): AudioContext | null {
  const c = existingCityAudio()
  if (!c) return null
  if (c.state !== 'running') void resumeCityAudio(c)
  if (!bus || bus.context !== c) {
    bus = c.createGain()
    const comp = c.createDynamicsCompressor()
    comp.threshold.value = -14
    comp.ratio.value = 3
    bus.connect(comp).connect(c.destination)
    noise = null
  }
  bus.gain.value = 0.55 * volume
  return c
}

function noiseBuffer(c: AudioContext): AudioBuffer {
  if (noise) return noise
  const buf = c.createBuffer(1, Math.floor(c.sampleRate * 0.6), c.sampleRate)
  const data = buf.getChannelData(0)
  // rng:audio — fixed LCG so the hiss is identical every session (not simulation randomness)
  let s = 0x2f6e2b1
  for (let i = 0; i < data.length; i++) {
    s = (s * 1664525 + 1013904223) >>> 0
    data[i] = s / 2147483648 - 1
  }
  noise = buf
  return buf
}

const freq = (step: number) => ROOT * 2 ** (PENTA[Math.max(0, Math.min(PENTA.length - 1, step))] / 12)

function env(c: AudioContext, at: number, peak: number, attack: number, decay: number): GainNode {
  const g = c.createGain()
  g.gain.setValueAtTime(0.0001, at)
  g.gain.exponentialRampToValueAtTime(peak, at + attack)
  g.gain.exponentialRampToValueAtTime(0.0001, at + attack + decay)
  if (bus) g.connect(bus)
  return g
}

function osc(
  c: AudioContext,
  type: OscillatorType,
  hz: number,
  at: number,
  dur: number,
  out: AudioNode,
  glideTo?: number,
): void {
  const o = c.createOscillator()
  o.type = type
  o.frequency.setValueAtTime(hz, at)
  if (glideTo) o.frequency.exponentialRampToValueAtTime(glideTo, at + dur)
  o.connect(out)
  o.start(at)
  o.stop(at + dur + 0.02)
  o.onended = () => o.disconnect()
}

function hiss(
  c: AudioContext,
  at: number,
  dur: number,
  out: AudioNode,
  filter: BiquadFilterType,
  from: number,
  to = from,
  q = 1,
): void {
  const src = c.createBufferSource()
  src.buffer = noiseBuffer(c)
  const bq = c.createBiquadFilter()
  bq.type = filter
  bq.Q.value = q
  bq.frequency.setValueAtTime(from, at)
  if (to !== from) bq.frequency.exponentialRampToValueAtTime(to, at + dur)
  src.connect(bq).connect(out)
  src.start(at, (at * 7.3) % 0.4, dur + 0.02)
  src.onended = () => {
    src.disconnect()
    bq.disconnect()
  }
}

function play(fn: (c: AudioContext, t: number) => void): void {
  const c = ctx()
  if (!c || volume <= 0) return
  try {
    fn(c, c.currentTime + 0.005)
  } catch {
    // An audio graph failure must never break the shop; the visual feedback carries the beat on its own.
  }
}

if (typeof window !== 'undefined')
  window.addEventListener(VOLUME_EVENT, () => {
    volume = masterVolume()
    if (bus) bus.gain.value = 0.55 * volume
  })

export const sfx = {
  /** 换上一件：布料唰的一下，音色随连击略升。 */
  swish(step = 0) {
    play((c, t) => hiss(c, t, 0.17, env(c, t, 0.28, 0.012, 0.16), 'bandpass', 700 + step * 90, 3600 + step * 220, 1.4))
  },
  /** 选对：五声拨弦，step 越高音越高。 */
  pluck(step: number) {
    play((c, t) => {
      const hz = freq(step)
      osc(c, 'triangle', hz, t, 0.42, env(c, t, 0.34, 0.004, 0.4))
      osc(c, 'sine', hz * 2, t, 0.25, env(c, t, 0.12, 0.003, 0.22))
      hiss(c, t, 0.03, env(c, t, 0.12, 0.001, 0.03), 'highpass', 5000)
    })
  },
  /** 半对（风格邻近 / 色调不对）：短促闷音。 */
  half(step: number) {
    play((c, t) => osc(c, 'triangle', freq(step) * 0.75, t, 0.2, env(c, t, 0.2, 0.004, 0.18)))
  },
  /** 选错：低沉一记。 */
  miss() {
    play((c, t) => {
      osc(c, 'sine', 150, t, 0.24, env(c, t, 0.42, 0.004, 0.22), 62)
      hiss(c, t, 0.08, env(c, t, 0.14, 0.002, 0.08), 'lowpass', 600)
    })
  },
  /** 对焦：两声短嘀。 */
  focus() {
    play((c, t) => {
      osc(c, 'square', 2093, t, 0.035, env(c, t, 0.05, 0.002, 0.03))
      osc(c, 'square', 2093, t + 0.1, 0.035, env(c, t + 0.1, 0.05, 0.002, 0.03))
    })
  },
  /** 快门：反光板抬起 + 落下两下机械声。 */
  shutter() {
    play((c, t) => {
      hiss(c, t, 0.025, env(c, t, 0.5, 0.001, 0.025), 'bandpass', 3200, 3200, 2)
      osc(c, 'sine', 180, t, 0.05, env(c, t, 0.3, 0.001, 0.05), 90)
      hiss(c, t + 0.07, 0.03, env(c, t + 0.07, 0.36, 0.001, 0.03), 'bandpass', 2400, 2400, 2)
    })
  },
  /** 评级和弦：S 大七琶音带闪光，A 大三，B 两音，C 小调下行。 */
  grade(grade: 'S' | 'A' | 'B' | 'C') {
    const steps = grade === 'S' ? [0, 2, 3, 5, 7] : grade === 'A' ? [0, 2, 3] : grade === 'B' ? [0, 2] : []
    play((c, t) => {
      if (grade === 'C') {
        ;[ROOT * 0.84, ROOT * 0.75, ROOT * 0.63].forEach((hz, i) => {
          osc(c, 'triangle', hz, t + i * 0.11, 0.3, env(c, t + i * 0.11, 0.22, 0.005, 0.28))
        })
        return
      }
      steps.forEach((s, i) => {
        const at = t + i * (grade === 'S' ? 0.065 : 0.09)
        osc(c, 'triangle', freq(s + 2), at, 0.7, env(c, at, 0.24, 0.004, 0.66))
        osc(c, 'sine', freq(s + 2) * 2, at, 0.5, env(c, at, 0.08, 0.004, 0.45))
      })
      if (grade === 'S') hiss(c, t + 0.3, 0.6, env(c, t + 0.3, 0.07, 0.05, 0.55), 'highpass', 7000)
    })
  },
  /** 收银：铃。 */
  till() {
    play((c, t) => {
      osc(c, 'sine', 1318.5, t, 0.9, env(c, t, 0.24, 0.002, 0.85))
      osc(c, 'sine', 2637, t, 0.6, env(c, t, 0.1, 0.002, 0.55))
      osc(c, 'sine', 1975.5, t + 0.08, 0.7, env(c, t + 0.08, 0.14, 0.002, 0.65))
    })
  },
  /** 翻页：纸声。 */
  page() {
    play((c, t) => hiss(c, t, 0.09, env(c, t, 0.16, 0.01, 0.08), 'highpass', 1800, 4200, 0.7))
  },
  /** 倒计时最后几秒：木鱼。 */
  tick(urgent = false) {
    play((c, t) => osc(c, 'sine', urgent ? 1240 : 980, t, 0.07, env(c, t, 0.22, 0.001, 0.06), urgent ? 900 : 720))
  },
  /** 轻点。 */
  tap() {
    play((c, t) => osc(c, 'sine', 1560, t, 0.04, env(c, t, 0.06, 0.001, 0.035)))
  },
}
