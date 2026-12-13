/**
 * 摆摊通用音效（contract.ts `StallSfx`）：全部现场合成，不加音频文件。借城市共用的 AudioContext（`city-audio.ts`），
 * 没有或被挂起就安静跳过；音量跟总音量设置走。
 */
import {existingCityAudio, resumeCityAudio} from '../../city-audio'
import {masterVolume} from '../../walk/ride-sound-pref'
import type {StallSfx} from '../contract'

type Out = {ctx: AudioContext; bus: GainNode}
let out: Out | null = null
let noise: AudioBuffer | null = null

function bus(): Out | null {
  const ctx = existingCityAudio()
  if (!ctx) return null
  if (ctx.state === 'suspended') void resumeCityAudio(ctx)
  if (!out || out.ctx !== ctx) {
    const comp = ctx.createDynamicsCompressor()
    comp.threshold.value = -16
    comp.ratio.value = 4
    const gain = ctx.createGain()
    gain.connect(comp)
    comp.connect(ctx.destination)
    out = {ctx, bus: gain}
    noise = null
  }
  out.bus.gain.value = 0.5 * masterVolume()
  return out.bus.gain.value > 0 ? out : null
}

function noiseBuf(ctx: AudioContext): AudioBuffer {
  if (noise) return noise
  const buf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 0.8), ctx.sampleRate)
  const d = buf.getChannelData(0)
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1 // rng:audio
  noise = buf
  return buf
}

function tone(o: Out, type: OscillatorType, f0: number, f1: number, at: number, dur: number, vol: number) {
  const t = o.ctx.currentTime + at
  const osc = o.ctx.createOscillator()
  const g = o.ctx.createGain()
  osc.type = type
  osc.frequency.setValueAtTime(f0, t)
  osc.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur)
  g.gain.setValueAtTime(0.0001, t)
  g.gain.exponentialRampToValueAtTime(vol, t + Math.min(0.012, dur / 4))
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur)
  osc.connect(g).connect(o.bus)
  osc.start(t)
  osc.stop(t + dur + 0.02)
}

function hiss(o: Out, filter: BiquadFilterType, freq: number, q: number, at: number, dur: number, vol: number) {
  const t = o.ctx.currentTime + at
  const src = o.ctx.createBufferSource()
  src.buffer = noiseBuf(o.ctx)
  const f = o.ctx.createBiquadFilter()
  f.type = filter
  f.frequency.value = freq
  f.Q.value = q
  const g = o.ctx.createGain()
  g.gain.setValueAtTime(0.0001, t)
  g.gain.exponentialRampToValueAtTime(vol, t + Math.min(0.01, dur / 5))
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur)
  src.connect(f).connect(g).connect(o.bus)
  src.start(t, Math.random() * 0.3) // rng:audio
  src.stop(t + dur + 0.02)
}

export function playStallSfx(name: StallSfx): void {
  const o = bus()
  if (!o) return
  switch (name) {
    case 'coin':
      tone(o, 'triangle', 1960, 1900, 0, 0.09, 0.32)
      tone(o, 'triangle', 2620, 2600, 0.07, 0.22, 0.26)
      break
    case 'ding':
      tone(o, 'sine', 1320, 1310, 0, 0.5, 0.3)
      tone(o, 'sine', 2640, 2630, 0, 0.25, 0.08)
      break
    case 'pop':
      tone(o, 'sine', 420, 900, 0, 0.07, 0.3)
      break
    case 'tap':
      tone(o, 'square', 900, 700, 0, 0.03, 0.08)
      break
    case 'chop':
      hiss(o, 'bandpass', 2400, 1.4, 0, 0.05, 0.5)
      tone(o, 'triangle', 180, 90, 0, 0.06, 0.35)
      break
    case 'sizzle':
      hiss(o, 'highpass', 4200, 0.7, 0, 0.7, 0.16)
      break
    case 'shake':
      for (let i = 0; i < 4; i++) hiss(o, 'bandpass', 3000 + i * 400, 2, i * 0.07, 0.06, 0.28)
      break
    case 'pour':
      hiss(o, 'lowpass', 900, 1, 0, 0.45, 0.22)
      break
    case 'bag':
      hiss(o, 'bandpass', 1600, 0.8, 0, 0.18, 0.3)
      hiss(o, 'bandpass', 2200, 0.8, 0.12, 0.14, 0.22)
      break
    case 'cheer':
      tone(o, 'triangle', 660, 660, 0, 0.12, 0.2)
      tone(o, 'triangle', 880, 880, 0.1, 0.12, 0.2)
      tone(o, 'triangle', 1320, 1320, 0.2, 0.3, 0.22)
      break
    case 'sigh':
      tone(o, 'sine', 420, 260, 0, 0.45, 0.12)
      break
  }
}
