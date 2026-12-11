/**
 * 碰碰车音效（L1 · WebAudio 合成，零素材）。
 *
 * - 借主城共享的 AudioContext（city-audio.ts）：不新建、不关闭；没开声 / 被挂起就静默跳过。
 * - 相撞「咚」+ 橡胶「啪」+ 电刷火花「嗞」（按力度与远近）；撞墙闷一声；冲刺「呼」；三连撞双音喇叭「嘀嘀」；
 *   开局前每秒一声短哔，开撞一声长哔；收车一声低鸣。
 * - 静音跟乘坐音效同一个开关（localStorage glol.rideSoundMuted = '1'）；页面隐藏不出声。
 */
import { existingCityAudio, resumeCityAudio } from '../../../../city-audio.ts'
import { PARK_SYNTH_NOISE, parkSfxOut } from '../../audio/park-out.ts'

const MUTE_KEY = 'glol.rideSoundMuted'
const MASTER = 0.42

export interface BumpAudio {
  /** 用户手势里调：把挂起的共享 AudioContext 叫醒。 */
  wake(): void
  /** 两车相撞：power = 相对速度（m/s），k = 远近音量 0..1。 */
  bump(power: number, k: number): void
  wall(power: number, k: number): void
  boost(k: number): void
  horn(): void
  /** 倒数短哔 / 开撞长哔。 */
  beep(go: boolean): void
  /** 收车。 */
  end(): void
  dispose(): void
}

export function createBumpAudio(): BumpAudio {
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

  const tone = (ac: AudioContext, type: OscillatorType, f0: number, f1: number, t: number, peak: number, decay: number, attack = 0.004) => {
    const o = ac.createOscillator()
    o.type = type
    o.frequency.setValueAtTime(f0, t)
    if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(f1, t + attack + decay)
    const g = ac.createGain()
    envelope(g, t, peak, attack, decay)
    o.connect(g).connect(out!)
    o.start(t)
    o.stop(t + attack + decay + 0.05)
    track(o, [o, g])
  }

  const hiss = (ac: AudioContext, t: number, peak: number, decay: number, type: BiquadFilterType, freq: number, q = 0.8, attack = 0.004) => {
    const s = ac.createBufferSource()
    s.buffer = noiseBuf(ac)
    const f = ac.createBiquadFilter()
    f.type = type
    f.frequency.value = freq
    f.Q.value = q
    const g = ac.createGain()
    envelope(g, t, peak, attack, decay)
    s.connect(f).connect(g).connect(out!)
    s.start(t, Math.random() * 0.1) // rng:audio
    s.stop(t + attack + decay + 0.05)
    track(s, [s, f, g])
  }

  return {
    wake() {
      const ac = existingCityAudio()
      if (ac && ac.state !== 'running') void resumeCityAudio(ac)
    },
    bump(power, k) {
      const ac = ready()
      if (!ac || k <= 0.02) return
      const a = Math.min(1, power / 4) * k
      const t = ac.currentTime + 0.005
      tone(ac, 'sine', 120, 52, t, 0.7 * a + 0.05 * k, 0.16)
      hiss(ac, t, 0.28 * a, 0.05, 'bandpass', 900, 1.1)
      if (power > 1.1) hiss(ac, t + 0.01, 0.2 * a, 0.12, 'highpass', 5200)
    },
    wall(power, k) {
      const ac = ready()
      if (!ac || k <= 0.02) return
      const a = Math.min(1, power / 4) * k
      const t = ac.currentTime + 0.005
      tone(ac, 'sine', 95, 48, t, 0.45 * a, 0.12)
      hiss(ac, t, 0.12 * a, 0.04, 'lowpass', 700)
    },
    boost(k) {
      const ac = ready()
      if (!ac || k <= 0.02) return
      const t = ac.currentTime + 0.005
      hiss(ac, t, 0.22 * k, 0.32, 'bandpass', 1400, 0.7, 0.06)
      tone(ac, 'sawtooth', 70, 140, t, 0.06 * k, 0.3, 0.05)
    },
    horn() {
      const ac = ready()
      if (!ac) return
      const t = ac.currentTime + 0.01
      for (const [dt, f] of [[0, 523], [0.16, 659]] as const) {
        tone(ac, 'square', f, f, t + dt, 0.09, 0.12, 0.01)
        tone(ac, 'square', f * 1.26, f * 1.26, t + dt, 0.06, 0.12, 0.01)
      }
    },
    beep(go) {
      const ac = ready()
      if (!ac) return
      const t = ac.currentTime + 0.01
      if (go) tone(ac, 'square', 880, 880, t, 0.12, 0.5, 0.01)
      else tone(ac, 'square', 660, 660, t, 0.1, 0.12, 0.01)
    },
    end() {
      const ac = ready()
      if (!ac) return
      const t = ac.currentTime + 0.01
      tone(ac, 'sawtooth', 220, 110, t, 0.12, 0.7, 0.02)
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
