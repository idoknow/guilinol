/**
 * 水枪大战音效（L1 · WebAudio 合成，零素材；照 shooting/audio.ts）。
 *
 * - 借主城共享的 AudioContext（city-audio.ts）：不新建、不关闭；没开声 / 被挂起就静默跳过。
 * - 本机喷水「嘶」：低通噪声短包，喷水中每 0.12 s 补一包；泡泡破「啵」；被浇「哗」；小黄鸭「嘎——」；开局铃。
 * - 静音跟乘坐音效同一个开关（localStorage glol.rideSoundMuted = '1'）；页面隐藏不出声。
 */
import { existingCityAudio, resumeCityAudio } from '../../../../city-audio.ts'
import { PARK_SYNTH_NOISE, parkSfxOut } from '../../audio/park-out.ts'

const MUTE_KEY = 'glol.rideSoundMuted'
const MASTER = 0.4

export interface WaterAudio {
  wake(): void
  /** 本机喷水中逐帧调（内部按 0.12 s 补噪声包）。 */
  spray(dt: number): void
  pop(mine: boolean): void
  splash(): void
  quack(): void
  bell(): void
  dispose(): void
}

export function createWaterAudio(): WaterAudio {
  let ctx: AudioContext | null = null
  let out: GainNode | null = null
  let noise: AudioBuffer | null = null
  let sprayT = 0
  const live = new Set<AudioScheduledSourceNode>()

  const muted = () => {
    if (typeof document !== 'undefined' && document.hidden) return true
    try {
      return globalThis.localStorage?.getItem(MUTE_KEY) === '1'
    } catch {
      return false
    }
  }

  const ready = (): AudioContext | null => {
    if (muted()) return null
    const ac = existingCityAudio()
    if (!ac || ac.state !== 'running') return null
    if (ac !== ctx) {
      out?.disconnect()
      ctx = ac
      out = ac.createGain()
      out.gain.value = MASTER
      out.connect(parkSfxOut(ac))
      noise = null
    }
    return ac
  }

  const noiseBuf = (ac: AudioContext) => {
    if (noise) return noise
    const n = Math.floor(ac.sampleRate * 0.4)
    noise = ac.createBuffer(1, n, ac.sampleRate)
    const d = noise.getChannelData(0)
    for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * PARK_SYNTH_NOISE // rng:audio
    return noise
  }

  const track = (src: AudioScheduledSourceNode, nodes: readonly AudioNode[]) => {
    live.add(src)
    src.onended = () => {
      live.delete(src)
      for (const n of nodes) n.disconnect()
    }
  }

  const envelope = (g: GainNode, t: number, peak: number, attack: number, decay: number) => {
    g.gain.setValueAtTime(0.0001, t)
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t + attack)
    g.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay)
  }

  const tone = (ac: AudioContext, type: OscillatorType, f0: number, f1: number, t: number, peak: number, decay: number) => {
    const o = ac.createOscillator()
    o.type = type
    o.frequency.setValueAtTime(f0, t)
    if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(f1, t + decay)
    const g = ac.createGain()
    envelope(g, t, peak, 0.006, decay)
    o.connect(g).connect(out!)
    o.start(t)
    o.stop(t + decay + 0.05)
    track(o, [o, g])
  }

  const hiss = (ac: AudioContext, t: number, peak: number, attack: number, decay: number, type: BiquadFilterType, freq: number) => {
    const s = ac.createBufferSource()
    s.buffer = noiseBuf(ac)
    const f = ac.createBiquadFilter()
    f.type = type
    f.frequency.value = freq
    f.Q.value = 0.7
    const g = ac.createGain()
    envelope(g, t, peak, attack, decay)
    s.connect(f).connect(g).connect(out!)
    s.start(t, Math.random() * 0.15) // rng:audio
    s.stop(t + attack + decay + 0.05)
    track(s, [s, f, g])
  }

  return {
    wake() {
      const ac = existingCityAudio()
      if (ac && ac.state !== 'running') void resumeCityAudio(ac)
    },
    spray(dt) {
      sprayT -= dt
      if (sprayT > 0) return
      sprayT = 0.12
      const ac = ready()
      if (!ac) return
      hiss(ac, ac.currentTime + 0.005, 0.16, 0.03, 0.14, 'lowpass', 2400)
    },
    pop(mine) {
      const ac = ready()
      if (!ac) return
      const k = mine ? 1 : 0.35
      const t = ac.currentTime + 0.01
      tone(ac, 'sine', 900, 260, t, 0.4 * k, 0.09)
      hiss(ac, t, 0.18 * k, 0.004, 0.12, 'highpass', 3000)
    },
    splash() {
      const ac = ready()
      if (!ac) return
      hiss(ac, ac.currentTime + 0.01, 0.32, 0.01, 0.4, 'bandpass', 1200)
    },
    quack() {
      const ac = ready()
      if (!ac) return
      const t = ac.currentTime + 0.02
      for (const [d, f0, f1] of [[0, 520, 380], [0.2, 560, 300]] as const) {
        const o = ac.createOscillator()
        o.type = 'sawtooth'
        o.frequency.setValueAtTime(f0, t + d)
        o.frequency.exponentialRampToValueAtTime(f1, t + d + 0.16)
        const f = ac.createBiquadFilter()
        f.type = 'bandpass'
        f.frequency.value = 1100
        f.Q.value = 2.5
        const g = ac.createGain()
        envelope(g, t + d, 0.45, 0.01, 0.16)
        o.connect(f).connect(g).connect(out!)
        o.start(t + d)
        o.stop(t + d + 0.22)
        track(o, [o, f, g])
      }
    },
    bell() {
      const ac = ready()
      if (!ac) return
      const t = ac.currentTime + 0.05
      tone(ac, 'sine', 880, 880, t, 0.25, 1.4)
      tone(ac, 'sine', 1320, 1320, t, 0.1, 1.0)
    },
    dispose() {
      for (const s of live) {
        try {
          s.stop()
        } catch {
          /* 已停 */
        }
      }
      live.clear()
      out?.disconnect()
      out = null
      ctx = null
      noise = null
    },
  }
}
