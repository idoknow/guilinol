/**
 * 轰天雷（west.htl）V4 合成音效（零素材）：只留真跳楼机上听得到的几样。
 *
 * - 升塔：链条棘爪「咔、咔、咔」（越到顶越慢）；塔顶：只有风；「放」：锁扣一声闷「咔」；
 *   坠落：风声随速度涨；刹车：磁刹低吼 + 长嘶；落底：气炮「轰」三下（一下比一下小）。尖叫是园区共享人声（ride-phase cue），这里不出。
 * - 借主城共享的 AudioContext（city-audio.ts）：不新建、不关闭；没开声 / 被挂起就静默跳过。
 * - 静音跟乘坐音效同一个开关（localStorage glol.rideSoundMuted = '1'）；页面隐藏不出声。
 * - 一次性节点 onended 即断开；持续风噪复用单一循环噪声源；dispose() 全部停止并释放。
 */
import { existingCityAudio, resumeCityAudio } from '../../../../city-audio.ts'
import { PARK_SYNTH_NOISE, parkSfxOut } from '../../audio/park-out.ts'

const MUTE_KEY = 'glol.rideSoundMuted'
const MASTER = 0.5
const AUDIBLE_M = 60

export interface HtlAudio {
  /** 用户手势里调：把挂起的共享 AudioContext 叫醒。 */
  wake(): void
  /** 离塔距离衰减：在座全音量；场外 0..60 m 平滑衰减。 */
  setDistance(distM: number, riding: boolean): void
  /** 链条棘爪一声（升塔每过一节）。 */
  clack(): void
  /** 风：随竖直速度（m/s）调制；只在座上响。 */
  wind(speedMps: number, riding: boolean): void
  /** 「放」：锁扣松开的一声闷响。 */
  release(): void
  /** 磁刹：低吼 + 长嘶。 */
  brake(): void
  /** 气炮「轰」（power 0..1，三下一下比一下小）。 */
  boom(power: number): void
  dispose(): void
}

const clamp01 = (v: number) => (Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0)

export function createHtlAudio(): HtlAudio {
  let ctx: AudioContext | null = null
  let out: GainNode | null = null
  let comp: DynamicsCompressorNode | null = null
  let noise: AudioBuffer | null = null
  let windBuf: AudioBuffer | null = null
  let distK = 0
  let windSrc: AudioBufferSourceNode | null = null
  let windBp: BiquadFilterNode | null = null
  let windGain: GainNode | null = null
  let windHp: BiquadFilterNode | null = null
  let windWhistle: GainNode | null = null
  const live = new Set<AudioScheduledSourceNode>()

  const muted = () => {
    if (typeof document !== 'undefined' && document.hidden) return true
    try {
      return globalThis.localStorage?.getItem(MUTE_KEY) === '1'
    } catch {
      return false
    }
  }

  const stopWind = () => {
    if (windSrc) {
      try {
        windSrc.stop()
      } catch {
        /* 已停 */
      }
    }
    for (const n of [windSrc, windBp, windGain, windHp, windWhistle]) n?.disconnect()
    windSrc = null
    windBp = null
    windGain = null
    windHp = null
    windWhistle = null
  }

  const ready = (): AudioContext | null => {
    if (muted() || distK <= 0.001) return null
    const ac = existingCityAudio()
    if (!ac || ac.state !== 'running') return null
    if (ac !== ctx) {
      stopWind()
      out?.disconnect()
      comp?.disconnect()
      ctx = ac
      comp = ac.createDynamicsCompressor()
      comp.threshold.value = -14
      comp.ratio.value = 6
      comp.connect(parkSfxOut(ac))
      out = ac.createGain()
      out.gain.value = MASTER * distK
      out.connect(comp)
      noise = null
      windBuf = null
    }
    return ac
  }

  const fillNoise = (buf: AudioBuffer, seed: number) => {
    const d = buf.getChannelData(0)
    let s = seed >>> 0
    for (let i = 0; i < d.length; i++) {
      s = (s * 1664525 + 1013904223) >>> 0
      d[i] = (s / 2147483648 - 1) * PARK_SYNTH_NOISE
    }
    return buf
  }
  const noiseBuf = (ac: AudioContext) => {
    noise ??= fillNoise(ac.createBuffer(1, Math.floor(ac.sampleRate * 0.4), ac.sampleRate), 0x9e3779b9)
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
    o.frequency.setValueAtTime(Math.max(20, f0), t)
    if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + attack + decay)
    const g = ac.createGain()
    envelope(g, t, peak, attack, decay)
    o.connect(g).connect(out!)
    o.start(t)
    o.stop(t + attack + decay + 0.05)
    track(o, [o, g])
  }
  const hiss = (ac: AudioContext, t: number, peak: number, decay: number, type: BiquadFilterType, f0: number, q = 0.8, attack = 0.004, f1 = f0) => {
    const s = ac.createBufferSource()
    s.buffer = noiseBuf(ac)
    const f = ac.createBiquadFilter()
    f.type = type
    f.frequency.setValueAtTime(Math.max(40, f0), t)
    if (f1 !== f0) f.frequency.exponentialRampToValueAtTime(Math.max(40, f1), t + attack + decay)
    f.Q.value = q
    const g = ac.createGain()
    envelope(g, t, peak, attack, decay)
    s.connect(f).connect(g).connect(out!)
    s.start(t, (t * 0.37) % 0.3)
    s.stop(t + attack + decay + 0.05)
    track(s, [s, f, g])
  }

  const ensureWind = (ac: AudioContext) => {
    if (windSrc) return
    windBuf ??= fillNoise(ac.createBuffer(1, Math.floor(ac.sampleRate * 2), ac.sampleRate), 0x85ebca6b)
    const src = ac.createBufferSource()
    src.buffer = windBuf
    src.loop = true
    const bp = ac.createBiquadFilter()
    bp.type = 'bandpass'
    bp.frequency.value = 260
    bp.Q.value = 0.55
    const wg = ac.createGain()
    wg.gain.value = 0
    src.connect(bp).connect(wg).connect(out!)
    const hp = ac.createBiquadFilter()
    hp.type = 'highpass'
    hp.frequency.value = 2900
    hp.Q.value = 0.7
    const sg = ac.createGain()
    sg.gain.value = 0
    src.connect(hp).connect(sg).connect(out!)
    src.start()
    windSrc = src
    windBp = bp
    windGain = wg
    windHp = hp
    windWhistle = sg
  }
  const windSilence = (fast: boolean) => {
    if (!ctx || !windGain || !windWhistle) return
    const t = ctx.currentTime
    const tc = fast ? 0.04 : 0.15
    windGain.gain.setTargetAtTime(0, t, tc)
    windWhistle.gain.setTargetAtTime(0, t, tc)
  }

  return {
    wake() {
      const ac = existingCityAudio()
      if (ac && ac.state !== 'running') void resumeCityAudio(ac)
    },
    setDistance(distM, riding) {
      const d = Number.isFinite(distM) ? Math.max(0, distM) : AUDIBLE_M
      distK = riding ? 1 : Math.pow(clamp01(1 - d / AUDIBLE_M), 1.4)
      if (ctx && out) out.gain.setTargetAtTime(MASTER * distK, ctx.currentTime, 0.1)
      if (!riding) windSilence(false)
    },
    clack() {
      const ac = ready()
      if (!ac) return
      const t = ac.currentTime + 0.005
      tone(ac, 'square', 520, 210, t, 0.07, 0.03, 0.001)
      hiss(ac, t, 0.08, 0.035, 'bandpass', 2400, 2.4, 0.001)
      tone(ac, 'sine', 110, 70, t, 0.12, 0.06, 0.002)
    },
    wind(speedMps, riding) {
      const v = Number.isFinite(speedMps) ? Math.abs(speedMps) : 0
      const ac = ready()
      if (!ac || !riding || v < 0.6) {
        windSilence(true)
        return
      }
      ensureWind(ac)
      const s = clamp01(v / 24)
      const t = ac.currentTime
      windBp!.frequency.setTargetAtTime(240 + s * 1600, t, 0.08)
      windGain!.gain.setTargetAtTime(0.4 * Math.pow(s, 1.1), t, 0.08)
      windWhistle!.gain.setTargetAtTime(0.1 * Math.pow(s, 2), t, 0.08)
    },
    release() {
      const ac = ready()
      if (!ac) return
      const t = ac.currentTime + 0.005
      tone(ac, 'square', 260, 120, t, 0.16, 0.05, 0.001)
      tone(ac, 'sine', 90, 50, t, 0.3, 0.12, 0.002)
      hiss(ac, t, 0.12, 0.05, 'highpass', 2200, 1, 0.001)
    },
    brake() {
      const ac = ready()
      if (!ac) return
      const t = ac.currentTime + 0.005
      tone(ac, 'sawtooth', 180, 62, t, 0.16, 0.7, 0.02)
      tone(ac, 'sine', 92, 44, t, 0.45, 0.5, 0.01)
      hiss(ac, t + 0.1, 0.24, 1.3, 'bandpass', 3000, 0.7, 0.06, 1400)
    },
    boom(power) {
      const ac = ready()
      if (!ac) return
      const p = 0.3 + 0.7 * clamp01(power)
      const t = ac.currentTime + 0.005
      tone(ac, 'sine', 78, 28, t, 0.75 * p, 0.7 * p + 0.15, 0.004)
      hiss(ac, t, 0.5 * p, 0.45 * p + 0.1, 'lowpass', 900, 0.8, 0.003, 140)
      hiss(ac, t + 0.02, 0.14 * p, 0.6, 'bandpass', 1800, 0.6, 0.02, 700)
    },
    dispose() {
      stopWind()
      for (const s of live) {
        try {
          s.stop()
        } catch {
          /* 已停 */
        }
      }
      live.clear()
      out?.disconnect()
      comp?.disconnect()
      out = null
      comp = null
      ctx = null
      noise = null
      windBuf = null
    },
  }
}
