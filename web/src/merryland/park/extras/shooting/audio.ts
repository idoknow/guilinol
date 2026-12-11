/**
 * 牛仔打靶馆音效（L1 · WebAudio 合成，零素材）。
 *
 * - 借主城共享的 AudioContext（city-audio.ts）：不新建、不关闭；没开声 / 被挂起就静默跳过。
 * - 软木枪「啪」：短带通噪声 + 低频闷击；木靶「笃」、酒瓶「叮铃碎」、警长星「铮」、铜铃「当」。
 * - NPC 的枪声压到 0.3：只听得出旁边有人在打。
 * - 静音跟乘坐音效同一个开关（localStorage glol.rideSoundMuted = '1'）；页面隐藏不出声。
 */
import { existingCityAudio, resumeCityAudio } from '../../../../city-audio.ts'
import type { ShotSurface } from './rules.ts'
import { PARK_SYNTH_NOISE, parkSfxOut } from '../../audio/park-out.ts'

const MUTE_KEY = 'glol.rideSoundMuted'
const MASTER = 0.45
const BOT = 0.3

export interface ShootAudio {
  /** 用户手势里调：把挂起的共享 AudioContext 叫醒。 */
  wake(): void
  shot(mine: boolean): void
  hit(surface: ShotSurface | null, mine: boolean): void
  bell(): void
  dispose(): void
}

export function createShootAudio(): ShootAudio {
  let ctx: AudioContext | null = null
  let out: GainNode | null = null
  let noise: AudioBuffer | null = null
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
    const n = Math.floor(ac.sampleRate * 0.3)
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

  const envelope = (g: GainNode, t: number, peak: number, decay: number) => {
    g.gain.setValueAtTime(0.0001, t)
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t + 0.004)
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.004 + decay)
  }

  const tone = (ac: AudioContext, type: OscillatorType, f0: number, f1: number, t: number, peak: number, decay: number) => {
    const o = ac.createOscillator()
    o.type = type
    o.frequency.setValueAtTime(f0, t)
    if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(f1, t + decay)
    const g = ac.createGain()
    envelope(g, t, peak, decay)
    o.connect(g).connect(out!)
    o.start(t)
    o.stop(t + decay + 0.05)
    track(o, [o, g])
  }

  const hiss = (ac: AudioContext, t: number, peak: number, decay: number, type: BiquadFilterType, freq: number, q = 0.8) => {
    const s = ac.createBufferSource()
    s.buffer = noiseBuf(ac)
    const f = ac.createBiquadFilter()
    f.type = type
    f.frequency.value = freq
    f.Q.value = q
    const g = ac.createGain()
    envelope(g, t, peak, decay)
    s.connect(f).connect(g).connect(out!)
    s.start(t, Math.random() * 0.1) // rng:audio
    s.stop(t + decay + 0.05)
    track(s, [s, f, g])
  }

  return {
    wake() {
      const ac = existingCityAudio()
      if (ac && ac.state !== 'running') void resumeCityAudio(ac)
    },
    shot(mine) {
      const ac = ready()
      if (!ac) return
      const k = mine ? 1 : BOT
      const t = ac.currentTime + 0.005
      hiss(ac, t, 0.55 * k, 0.05, 'bandpass', 1900, 0.9)
      tone(ac, 'triangle', 190, 70, t, 0.42 * k, 0.09)
    },
    hit(surface, mine) {
      const ac = ready()
      if (!ac || !surface) return
      const k = mine ? 1 : BOT
      const t = ac.currentTime + 0.045
      switch (surface) {
        case 'wood':
          tone(ac, 'triangle', 640, 560, t, 0.36 * k, 0.07)
          tone(ac, 'sine', 960, 900, t, 0.16 * k, 0.05)
          hiss(ac, t, 0.1 * k, 0.03, 'bandpass', 2600, 1.2)
          return
        case 'glass':
          for (const [f, d] of [[2650, 0.32], [3970, 0.24], [5230, 0.18]] as const) tone(ac, 'sine', f, f, t, 0.1 * k, d)
          hiss(ac, t, 0.16 * k, 0.12, 'highpass', 4200)
          return
        case 'gold':
          tone(ac, 'sine', 1560, 1560, t, 0.22 * k, 0.5)
          tone(ac, 'sine', 2340, 2340, t, 0.12 * k, 0.35)
          return
        case 'wall':
          hiss(ac, t, 0.14 * k, 0.06, 'lowpass', 900)
          return
      }
    },
    bell() {
      const ac = ready()
      if (!ac) return
      const t = ac.currentTime + 0.06
      tone(ac, 'sine', 880, 880, t, 0.28, 1.8)
      tone(ac, 'sine', 1320, 1320, t, 0.1, 1.2)
      tone(ac, 'sine', 2429, 2429, t, 0.1, 0.8)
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
