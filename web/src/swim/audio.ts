/**
 * Lightweight procedural WebAudio swimming sound effects (IDOK-951).
 *
 * Uses filtered pink noise bursts & soft water resonance (zero external audio files, zero per-frame allocations).
 * Respects global `rideSoundMuted()` & `masterVolume()`, and degrades cleanly in headless/Node environments.
 */

import {createPinkNoiseBuffer} from '../mifen/audio/synth'
import {masterVolume, rideSoundMuted} from '../walk/ride-sound-pref'
import type {SwimFxEvent} from './types'

export interface SwimAudioHandle {
  playEvent(ev: SwimFxEvent): void
  playGasp(): void
  dispose(): void
}

export function createSwimAudio(): SwimAudioHandle {
  let ctx: AudioContext | null = null
  let noise: AudioBuffer | null = null
  let lastPlayMs = 0

  function ensureContext(): AudioContext | null {
    if (typeof window === 'undefined') return null
    if (rideSoundMuted()) return null
    const vol = masterVolume()
    if (!(vol > 0.001)) return null
    const Ctor = window.AudioContext ?? (window as unknown as {webkitAudioContext?: typeof AudioContext}).webkitAudioContext
    if (!Ctor) return null
    if (!ctx) {
      try {
        ctx = new Ctor()
      } catch {
        return null
      }
    }
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {})
      return null
    }
    if (!noise) {
      noise = createPinkNoiseBuffer(ctx, 2.2, 20261206)
    }
    return ctx
  }

  function playBurst(
    freqHz: number,
    endFreqHz: number,
    q: number,
    durSec: number,
    gainPeak: number,
    filterType: BiquadFilterType = 'bandpass',
  ): void {
    const ac = ensureContext()
    if (!ac || !noise) return
    const now = ac.currentTime
    const vol = masterVolume() * gainPeak
    if (vol <= 0.0005) return

    const src = ac.createBufferSource()
    src.buffer = noise
    src.loop = true
    const filter = ac.createBiquadFilter()
    filter.type = filterType
    filter.Q.value = q
    filter.frequency.setValueAtTime(freqHz, now)
    filter.frequency.exponentialRampToValueAtTime(Math.max(40, endFreqHz), now + durSec)

    const envGain = ac.createGain()
    envGain.gain.setValueAtTime(0.0001, now)
    envGain.gain.linearRampToValueAtTime(vol, now + Math.min(0.035, durSec * 0.25))
    envGain.gain.exponentialRampToValueAtTime(0.0001, now + durSec)

    src.connect(filter)
    filter.connect(envGain)
    envGain.connect(ac.destination)

    const offset = (now * 0.37) % Math.max(0.2, noise.duration - durSec)
    src.start(now, offset, durSec + 0.02)
    src.stop(now + durSec + 0.03)
  }

  function playBubblePop(power: number): void {
    const ac = ensureContext()
    if (!ac) return
    const now = ac.currentTime
    const vol = masterVolume() * Math.min(0.14, 0.055 * power)
    if (vol <= 0.0005) return

    const osc = ac.createOscillator()
    osc.type = 'sine'
    const base = 360 + ((now * 173) % 240)
    osc.frequency.setValueAtTime(base, now)
    osc.frequency.exponentialRampToValueAtTime(base * 1.9, now + 0.065)

    const gain = ac.createGain()
    gain.gain.setValueAtTime(0.0001, now)
    gain.gain.linearRampToValueAtTime(vol, now + 0.012)
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.075)

    osc.connect(gain)
    gain.connect(ac.destination)
    osc.start(now)
    osc.stop(now + 0.085)
  }

  function playEvent(ev: SwimFxEvent): void {
    const nowMs = typeof performance !== 'undefined' ? performance.now() : 0
    if (nowMs - lastPlayMs < 55 && ev.kind !== 'plunge' && ev.kind !== 'breach') return
    lastPlayMs = nowMs

    const p = Math.max(0.3, Math.min(2.0, ev.power))
    switch (ev.kind) {
      case 'plunge':
        // Deep low-end thump + crisp surface spray hiss.
        playBurst(280, 95, 0.9, 0.36, 0.22 * Math.min(1.4, p), 'lowpass')
        playBurst(1400, 520, 0.8, 0.44, 0.16 * Math.min(1.4, p), 'bandpass')
        break
      case 'stroke':
        playBurst(720 + p * 180, 320, 1.1, 0.24, 0.085 * p, 'bandpass')
        break
      case 'kick':
        playBurst(1050, 480, 1.2, 0.14, 0.055 * p, 'bandpass')
        break
      case 'wade':
        playBurst(680, 340, 1.3, 0.18, 0.065 * p, 'bandpass')
        break
      case 'dive':
        playBurst(520, 140, 0.85, 0.34, 0.15 * p, 'lowpass')
        break
      case 'breach':
        playBurst(480, 1280, 0.9, 0.32, 0.15 * p, 'bandpass')
        break
      case 'climb':
        playBurst(840, 420, 1.0, 0.22, 0.09 * p, 'bandpass')
        break
      case 'bubble':
        playBubblePop(p)
        break
    }
  }

  function playGasp(): void {
    playBurst(920, 1650, 1.8, 0.28, 0.11, 'bandpass')
  }

  function dispose(): void {
    if (ctx) {
      ctx.close().catch(() => {})
      ctx = null
      noise = null
    }
  }

  return {playEvent, playGasp, dispose}
}
