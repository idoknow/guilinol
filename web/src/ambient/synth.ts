import {createPinkNoiseBuffer} from '../mifen/audio/synth.ts'
import type {ContinuousLayerGraph, TransientVoiceSpawner} from './engine.ts'
import {AMBIENT_LAYER_IDS, type AmbientLayerId, type FootstepSurface} from './types.ts'

/**
 * Calibrated continuous bed gains (non-fatiguing headroom below e-bike, horn, helicopter and shop audio).
 * Levels are checked by scripts/ambient-mix.mjs (busy street about -36 dBFS RMS).
 */
const BED_LEVELS = {
  streetHum: 0.0128,
  trafficWhoosh: 0.0150,
  trafficRumble: 0.0094,
  waterBody: 0.0320,
  waterRipple: 0.0128,
  rainSheet: 0.0498,
  rainShimmer: 0.0166,
} as const

/**
 * Build the persistent 7-layer ambient WebAudio graph on the shared AudioContext.
 * Total persistent source count = 13 (leaves 11 slots inside the 24-voice cap for transient birds/crickets/footsteps).
 * Per-frame updates only touch AudioParam values — zero AudioNode allocations in steady state.
 */
export function buildFullAmbientGraph(ctx: BaseAudioContext, masterInput: GainNode, maxVoices = Infinity): ContinuousLayerGraph {
  const noiseBuffer = createPinkNoiseBuffer(ctx, 5.4, 20261130)
  const sources: AudioScheduledSourceNode[] = []
  const disposables: AudioNode[] = []
  const stopAll = () => {
    for (const s of sources) {
      try {
        s.stop()
      } catch {
        // already stopped
      }
    }
    for (const n of disposables) {
      try {
        n.disconnect()
      } catch {
        // ignore
      }
    }
  }
  /** A layer is built whole or not at all, so a small explicit budget drops the last layers first. */
  const fits = (voices: number) => sources.length + voices <= maxVoices

  try {
  const trackNode = <T extends AudioNode>(node: T): T => {
    disposables.push(node)
    return node
  }
  const trackSrc = <T extends AudioScheduledSourceNode>(src: T): T => {
    sources.push(src)
    disposables.push(src)
    return src
  }

  // Shared exterior enclosure lowpass + ducking bus (indoor / underground / car / helicopter muffling).
  const envFilter = trackNode(ctx.createBiquadFilter())
  envFilter.type = 'lowpass'
  envFilter.frequency.value = 18000
  envFilter.Q.value = 0.68

  const envDuckGain = trackNode(ctx.createGain())
  envDuckGain.gain.value = 1
  envFilter.connect(envDuckGain)
  envDuckGain.connect(masterInput)

  const layerGains = {} as Record<AmbientLayerId, GainNode>
  for (const id of AMBIENT_LAYER_IDS) {
    const g = trackNode(ctx.createGain())
    g.gain.value = 0
    // Footsteps bypass exterior muffling so indoor/underground footsteps stay natural.
    if (id === 'footsteps') {
      g.connect(masterInput)
    } else {
      g.connect(envFilter)
    }
    layerGains[id] = g
  }

  const startNoiseLoop = (offsetSec: number): AudioBufferSourceNode => {
    const src = trackSrc(ctx.createBufferSource())
    src.buffer = noiseBuffer
    src.loop = true
    src.start(0, offsetSec % Math.max(0.25, noiseBuffer.duration - 0.1))
    return src
  }

  const startLfo = (freqHz: number, type: OscillatorType, depth: number, target: AudioParam): OscillatorNode => {
    const osc = trackSrc(ctx.createOscillator())
    osc.type = type
    osc.frequency.value = freqHz
    const g = trackNode(ctx.createGain())
    g.gain.value = depth
    osc.connect(g)
    g.connect(target)
    osc.start(0)
    return osc
  }

  // Real city air is a deep, uneven rumble with no steady hiss in the 0.5–4 kHz band: a stationary band of
  // mid-range noise reads as an untuned radio (IDOK-1158). Street + traffic beds therefore stay below ~400 Hz
  // (two cascaded low-passes) and breathe with slow, incommensurate swells so the level is never flat.
  const deepLowpass = (src: AudioNode, cutoffHz: number): BiquadFilterNode => {
    const hp = trackNode(ctx.createBiquadFilter())
    hp.type = 'highpass'
    hp.frequency.value = 45
    const lpA = trackNode(ctx.createBiquadFilter())
    lpA.type = 'lowpass'
    lpA.frequency.value = cutoffHz
    lpA.Q.value = 0.6
    const lpB = trackNode(ctx.createBiquadFilter())
    lpB.type = 'lowpass'
    lpB.frequency.value = cutoffHz
    lpB.Q.value = 0.6
    src.connect(hp)
    hp.connect(lpA)
    lpA.connect(lpB)
    return lpB
  }

  // 1) Street ambience: distant city rumble that slowly swells and settles (3 voices)
  if (fits(3)) {
    const humSrc = startNoiseLoop(0.15)
    const humGain = trackNode(ctx.createGain())
    humGain.gain.value = BED_LEVELS.streetHum
    deepLowpass(humSrc, 190).connect(humGain)
    humGain.connect(layerGains.street)
    startLfo(0.061, 'sine', BED_LEVELS.streetHum * 0.42, humGain.gain)
    startLfo(0.157, 'sine', BED_LEVELS.streetHum * 0.26, humGain.gain)
  }

  // 2) Traffic bed: low road roar whose cutoff follows nearby traffic speed, swelling like cars passing (4 voices)
  const trafficBandFilter = trackNode(ctx.createBiquadFilter())
  trafficBandFilter.type = 'lowpass'
  trafficBandFilter.frequency.value = 300
  trafficBandFilter.Q.value = 0.6
  if (fits(4)) {
    const whooshSrc = startNoiseLoop(2.35)
    const whooshGain = trackNode(ctx.createGain())
    whooshGain.gain.value = BED_LEVELS.trafficWhoosh
    deepLowpass(whooshSrc, 420).connect(trafficBandFilter)
    trafficBandFilter.connect(whooshGain)
    whooshGain.connect(layerGains.traffic)
    const swell = startLfo(0.083, 'sine', BED_LEVELS.trafficWhoosh * 0.5, whooshGain.gain)
    startLfo(0.211, 'sine', BED_LEVELS.trafficWhoosh * 0.3, whooshGain.gain)

    const rumbleSrc = startNoiseLoop(0.6)
    const rumbleGain = trackNode(ctx.createGain())
    rumbleGain.gain.value = BED_LEVELS.trafficRumble
    deepLowpass(rumbleSrc, 140).connect(rumbleGain)
    rumbleGain.connect(layerGains.traffic)
    // The engine roar rises with the same passing swell as the tyre noise.
    const rumbleSwell = trackNode(ctx.createGain())
    rumbleSwell.gain.value = BED_LEVELS.trafficRumble * 0.55
    swell.connect(rumbleSwell)
    rumbleSwell.connect(rumbleGain.gain)
  }

  // 3) Water bed: calm Lijiang/lake flow body + silky wind-ripple shimmer (4 voices)
  if (fits(4)) {
    const flowSrc = startNoiseLoop(3.15)
    const flowBp = trackNode(ctx.createBiquadFilter())
    flowBp.type = 'bandpass'
    flowBp.frequency.value = 490
    flowBp.Q.value = 0.65
    const flowGain = trackNode(ctx.createGain())
    flowGain.gain.value = BED_LEVELS.waterBody
    flowSrc.connect(flowBp)
    flowBp.connect(flowGain)
    flowGain.connect(layerGains.water)
    startLfo(0.13, 'sine', 115, flowBp.frequency)

    const rippleSrc = startNoiseLoop(4.2)
    const rippleBp = trackNode(ctx.createBiquadFilter())
    rippleBp.type = 'bandpass'
    rippleBp.frequency.value = 2150
    rippleBp.Q.value = 1.35
    const rippleGain = trackNode(ctx.createGain())
    rippleGain.gain.value = BED_LEVELS.waterRipple
    rippleSrc.connect(rippleBp)
    rippleBp.connect(rippleGain)
    rippleGain.connect(layerGains.water)
    startLfo(0.29, 'sine', 380, rippleBp.frequency)
  }

  // 4) Rain bed: soft steady rain sheet + fine drizzle high texture (2 voices)
  if (fits(2)) {
    const sheetSrc = startNoiseLoop(0.95)
    const sheetBp = trackNode(ctx.createBiquadFilter())
    sheetBp.type = 'bandpass'
    sheetBp.frequency.value = 1750
    sheetBp.Q.value = 0.52
    const sheetGain = trackNode(ctx.createGain())
    sheetGain.gain.value = BED_LEVELS.rainSheet
    sheetSrc.connect(sheetBp)
    sheetBp.connect(sheetGain)
    sheetGain.connect(layerGains.rain)

    const drizzleSrc = startNoiseLoop(2.85)
    const drizzleHp = trackNode(ctx.createBiquadFilter())
    drizzleHp.type = 'highpass'
    drizzleHp.frequency.value = 3800
    drizzleHp.Q.value = 0.65
    const drizzleLp = trackNode(ctx.createBiquadFilter())
    drizzleLp.type = 'lowpass'
    drizzleLp.frequency.value = 8400
    const drizzleGain = trackNode(ctx.createGain())
    drizzleGain.gain.value = BED_LEVELS.rainShimmer
    drizzleSrc.connect(drizzleHp)
    drizzleHp.connect(drizzleLp)
    drizzleLp.connect(drizzleGain)
    drizzleGain.connect(layerGains.rain)
  }

  return {
    persistentVoices: sources.length,
    layerGains,
    envFilter,
    envDuckGain,
    trafficBandFilter,
    noiseBuffer,
    stopAll,
  }
  } catch (error) {
    stopAll()
    throw error
  }
}

function attachCleanup(
  sources: AudioScheduledSourceNode[],
  nodes: AudioNode[],
  onEnded: () => void,
): () => void {
  let released = false
  const cleanup = () => {
    if (released) return
    released = true
    onEnded()
    for (const node of nodes) {
      try {
        node.disconnect()
      } catch {
        // ignore
      }
    }
  }
  sources[0].onended = cleanup
  return () => {
    for (const source of sources) {
      try {
        source.stop()
      } catch {
        // already stopped
      }
    }
    cleanup()
  }
}

/**
 * Transient voice spawner for mountain/park bird calls, night cricket phrases, and 4-surface footsteps.
 */
export const ambientTransientSpawner: TransientVoiceSpawner = {
  spawnBird(ctx, dest, now, rng, gainScale, onEnded) {
    const motif = Math.floor(rng() * 4)
    const pitch = 0.88 + rng() * 0.26
    const level = (0.0265 + rng() * 0.005) * gainScale
    const osc = ctx.createOscillator()
    const env = ctx.createGain()
    const filter = ctx.createBiquadFilter()
    filter.type = 'bandpass'
    filter.frequency.setValueAtTime(3200 * pitch, now)
    filter.Q.setValueAtTime(1.4, now)

    osc.type = motif === 1 ? 'triangle' : 'sine'
    env.gain.setValueAtTime(0.0001, now)

    let totalDur = 0.22
    if (motif === 0) {
      // Quick ascending double chirp ("tsip-tsip")
      for (let i = 0; i < 2; i++) {
        const t = now + i * 0.135
        osc.frequency.setValueAtTime(2550 * pitch, t)
        osc.frequency.exponentialRampToValueAtTime(3900 * pitch, t + 0.075)
        env.gain.setValueAtTime(0.0001, t)
        env.gain.linearRampToValueAtTime(level, t + 0.012)
        env.gain.exponentialRampToValueAtTime(0.0001, t + 0.088)
      }
      totalDur = 0.26
    } else if (motif === 1) {
      // Melodic falling-rising whistle ("tweee-ooh")
      osc.frequency.setValueAtTime(3950 * pitch, now)
      osc.frequency.exponentialRampToValueAtTime(2720 * pitch, now + 0.13)
      osc.frequency.exponentialRampToValueAtTime(3360 * pitch, now + 0.23)
      env.gain.linearRampToValueAtTime(level * 0.9, now + 0.022)
      env.gain.setValueAtTime(level * 0.78, now + 0.15)
      env.gain.exponentialRampToValueAtTime(0.0001, now + 0.25)
      totalDur = 0.27
    } else if (motif === 2) {
      // 3-note woodland warble
      const notes = [2950, 3680, 3220]
      notes.forEach((hz, idx) => {
        const t = now + idx * 0.085
        osc.frequency.setValueAtTime(hz * pitch, t)
        osc.frequency.exponentialRampToValueAtTime(hz * pitch * (idx === 1 ? 1.12 : 0.94), t + 0.06)
        env.gain.setValueAtTime(0.0001, t)
        env.gain.linearRampToValueAtTime(level * (idx === 1 ? 1 : 0.8), t + 0.01)
        env.gain.exponentialRampToValueAtTime(0.0001, t + 0.072)
      })
      totalDur = 0.27
    } else {
      // Soft distant single call
      osc.frequency.setValueAtTime(2280 * pitch, now)
      osc.frequency.exponentialRampToValueAtTime(2920 * pitch, now + 0.08)
      osc.frequency.exponentialRampToValueAtTime(2420 * pitch, now + 0.18)
      env.gain.linearRampToValueAtTime(level * 0.72, now + 0.025)
      env.gain.exponentialRampToValueAtTime(0.0001, now + 0.19)
      totalDur = 0.21
    }

    osc.connect(filter)
    filter.connect(env)
    env.connect(dest)
    osc.start(now)
    osc.stop(now + totalDur + 0.02)
    const stop = attachCleanup([osc], [osc, filter, env], onEnded)
    return {voices: 1, durationSec: totalDur + 0.02, stop}
  },

  spawnCricketChirp(ctx, dest, now, rng, waterMasking, onEnded) {
    const distant = rng() < 0.7
    const pulses = 2 + (rng() > 0.65 ? 1 : 0)
    const freq = distant ? 580 + rng() * 180 : 850 + rng() * 250
    const level = distant ? 0.003 : 0.007 + 0.033 * waterMasking
    const osc = ctx.createOscillator()
    const env = ctx.createGain()
    osc.type = 'sine'
    osc.frequency.setValueAtTime(freq, now)
    env.gain.setValueAtTime(0.0001, now)

    for (let i = 0; i < pulses; i++) {
      const t = now + i * 0.072
      env.gain.setValueAtTime(0.0001, t)
      env.gain.linearRampToValueAtTime(level, t + 0.022)
      env.gain.exponentialRampToValueAtTime(0.0001, t + 0.052)
    }
    const totalDur = pulses * 0.072 + 0.04
    osc.connect(env)
    env.connect(dest)
    osc.start(now)
    osc.stop(now + totalDur)
    const stop = attachCleanup([osc], [osc, env], onEnded)
    return {voices: 1, durationSec: totalDur, stop}
  },

  spawnFootstep(ctx, dest, noiseBuf, now, surface, effort, leftFoot, rng, onEnded, wetness = 0) {
    const running = effort === 'run'
    const sidePitch = (leftFoot ? 0.96 : 1.04) * (0.94 + rng() * 0.12) * (effort === 'land' ? 0.76 : 1)
    const energy = effort === 'land' ? 1.5 : running ? 1.28 : 0.92
    const wet = Math.max(0, Math.min(1, wetness))
    const stepGain = ctx.createGain()
    stepGain.gain.setValueAtTime(energy, now)
    stepGain.connect(dest)

    // 1) Tonal impact body
    const bodyOsc = ctx.createOscillator()
    const bodyGain = ctx.createGain()
    const bodyFilter = ctx.createBiquadFilter()

    // 2) Filtered surface scuff noise
    const scuffSrc = ctx.createBufferSource()
    scuffSrc.buffer = noiseBuf
    scuffSrc.loop = true
    const scuffFilter = ctx.createBiquadFilter()
    const scuffGain = ctx.createGain()

    let dur = 0.075
    if (surface === 'stone') {
      // Crisp granite/flagstone heel tap; when rainy, soften dry click into subtle damp bluestone slap
      const damp = wet > 0.1 ? wet : 0
      bodyOsc.type = 'triangle'
      bodyOsc.frequency.setValueAtTime((198 - damp * 26) * sidePitch, now)
      bodyOsc.frequency.exponentialRampToValueAtTime((92 - damp * 14) * sidePitch, now + 0.036 + damp * 0.008)
      bodyFilter.type = 'bandpass'
      bodyFilter.frequency.setValueAtTime((420 - damp * 60) * sidePitch, now)
      bodyFilter.Q.setValueAtTime(1.6 - damp * 0.35, now)
      bodyGain.gain.setValueAtTime(0.0001, now)
      bodyGain.gain.linearRampToValueAtTime(0.11 * (1 - damp * 0.14), now + 0.003)
      bodyGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.042 + damp * 0.01)

      scuffFilter.type = 'bandpass'
      scuffFilter.frequency.setValueAtTime(((running ? 2800 : 2450) + damp * 950) * sidePitch, now)
      scuffFilter.Q.setValueAtTime(2.0 - damp * 0.85, now)
      scuffGain.gain.setValueAtTime(0.0001, now)
      scuffGain.gain.linearRampToValueAtTime(0.095 + damp * 0.032, now + 0.003 + damp * 0.004)
      scuffGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.035 + damp * 0.028)
      dur = 0.06 + damp * 0.022
    } else if (surface === 'grass') {
      // Soft muffled turf thump + gentle leafy rustle
      bodyOsc.type = 'sine'
      bodyOsc.frequency.setValueAtTime(84 * sidePitch, now)
      bodyOsc.frequency.exponentialRampToValueAtTime(44 * sidePitch, now + 0.055)
      bodyFilter.type = 'lowpass'
      bodyFilter.frequency.setValueAtTime(180, now)
      bodyGain.gain.setValueAtTime(0.0001, now)
      bodyGain.gain.linearRampToValueAtTime(0.075, now + 0.01)
      bodyGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.06)

      scuffFilter.type = 'bandpass'
      scuffFilter.frequency.setValueAtTime(2700 * sidePitch, now)
      scuffFilter.frequency.exponentialRampToValueAtTime(1550 * sidePitch, now + 0.078)
      scuffFilter.Q.setValueAtTime(0.95, now)
      scuffGain.gain.setValueAtTime(0.0001, now)
      scuffGain.gain.linearRampToValueAtTime(0.085, now + 0.012)
      scuffGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.084)
      dur = 0.095
    } else if (surface === 'wood') {
      // Hollow wooden plank bridge knock + light timber brush
      bodyOsc.type = 'triangle'
      bodyOsc.frequency.setValueAtTime(242 * sidePitch, now)
      bodyOsc.frequency.exponentialRampToValueAtTime(138 * sidePitch, now + 0.058)
      bodyFilter.type = 'bandpass'
      bodyFilter.frequency.setValueAtTime(470 * sidePitch, now)
      bodyFilter.Q.setValueAtTime(3.6, now)
      bodyGain.gain.setValueAtTime(0.0001, now)
      bodyGain.gain.linearRampToValueAtTime(0.145, now + 0.004)
      bodyGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.068)

      scuffFilter.type = 'bandpass'
      scuffFilter.frequency.setValueAtTime(1180 * sidePitch, now)
      scuffFilter.Q.setValueAtTime(1.5, now)
      scuffGain.gain.setValueAtTime(0.0001, now)
      scuffGain.gain.linearRampToValueAtTime(0.072, now + 0.004)
      scuffGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.05)
      dur = 0.08
    } else if (surface === 'bridge' || surface === 'shore' || surface === 'indoor') {
      const bridge = surface === 'bridge', shore = surface === 'shore'
      dur = bridge ? 0.14 : shore ? 0.12 : 0.055
      bodyOsc.type = bridge ? 'triangle' : 'sine'
      bodyOsc.frequency.setValueAtTime((bridge ? 176 : shore ? 72 : 320) * sidePitch, now)
      bodyOsc.frequency.exponentialRampToValueAtTime((bridge ? 111 : shore ? 40 : 166) * sidePitch, now + dur * 0.6)
      bodyFilter.type = 'lowpass'
      bodyFilter.frequency.setValueAtTime(bridge ? 870 : shore ? 250 : 720, now)
      bodyGain.gain.setValueAtTime(0.0001, now)
      bodyGain.gain.linearRampToValueAtTime(shore ? 0.075 : 0.13, now + 0.003)
      bodyGain.gain.exponentialRampToValueAtTime(0.0001, now + dur)
      scuffFilter.type = 'bandpass'
      scuffFilter.frequency.setValueAtTime((shore ? 3400 : bridge ? 840 : 1900) * sidePitch, now)
      scuffFilter.frequency.exponentialRampToValueAtTime(shore ? 950 : bridge ? 620 : 1600, now + dur)
      scuffGain.gain.setValueAtTime(0.0001, now)
      scuffGain.gain.linearRampToValueAtTime(shore ? 0.14 : 0.06, now + 0.004)
      scuffGain.gain.exponentialRampToValueAtTime(0.0001, now + dur)
    } else {
      bodyOsc.type = 'sine'
      bodyOsc.frequency.setValueAtTime(122 * sidePitch, now)
      bodyOsc.frequency.exponentialRampToValueAtTime(56 * sidePitch, now + 0.048)
      bodyFilter.type = 'lowpass'
      bodyFilter.frequency.setValueAtTime(280, now)
      bodyGain.gain.setValueAtTime(0.0001, now)
      bodyGain.gain.linearRampToValueAtTime(0.095, now + 0.004)
      bodyGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.052)

      scuffFilter.type = 'bandpass'
      scuffFilter.frequency.setValueAtTime((running ? 1680 : 1420) * sidePitch, now)
      scuffFilter.Q.setValueAtTime(1.15, now)
      scuffGain.gain.setValueAtTime(0.0001, now)
      scuffGain.gain.linearRampToValueAtTime(0.08, now + 0.004)
      scuffGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.045)
      dur = 0.07
    }

    bodyOsc.connect(bodyFilter)
    bodyFilter.connect(bodyGain)
    bodyGain.connect(stepGain)

    scuffSrc.connect(scuffFilter)
    scuffFilter.connect(scuffGain)
    scuffGain.connect(stepGain)

    const offset = (rng() * Math.max(0.5, noiseBuf.duration - 0.2))
    bodyOsc.start(now)
    bodyOsc.stop(now + dur + 0.015)
    scuffSrc.start(now, offset)
    scuffSrc.stop(now + dur + 0.015)

    const stop = attachCleanup(
      [scuffSrc, bodyOsc],
      [bodyOsc, bodyFilter, bodyGain, scuffSrc, scuffFilter, scuffGain, stepGain],
      onEnded,
    )
    return {voices: 2, durationSec: dur + 0.015, stop}
  },
  // IDOK-1228: brushing through roadside shrubs. A leafy band-passed swish plus a few twig ticks; intensity 0..1.
  spawnRustle(ctx, dest, noiseBuf, now, intensity, rng, onEnded) {
    const k = Math.max(0, Math.min(1, intensity))
    const dur = 0.2 + rng() * 0.12 + k * 0.08
    const out = ctx.createGain()
    out.gain.setValueAtTime(0.3 + 0.7 * k, now)
    out.connect(dest)

    const leaf = ctx.createBufferSource()
    leaf.buffer = noiseBuf
    leaf.loop = true
    const leafFilter = ctx.createBiquadFilter()
    leafFilter.type = 'bandpass'
    const f0 = 2600 + rng() * 1300
    leafFilter.frequency.setValueAtTime(f0, now)
    leafFilter.frequency.exponentialRampToValueAtTime(f0 * 0.62, now + dur)
    leafFilter.Q.setValueAtTime(0.75, now)
    const leafGain = ctx.createGain()
    leafGain.gain.setValueAtTime(0.0001, now)
    leafGain.gain.linearRampToValueAtTime(0.16, now + 0.035)
    leafGain.gain.setValueAtTime(0.13, now + dur * 0.5)
    leafGain.gain.exponentialRampToValueAtTime(0.0001, now + dur)
    leaf.connect(leafFilter)
    leafFilter.connect(leafGain)
    leafGain.connect(out)

    const twig = ctx.createBufferSource()
    twig.buffer = noiseBuf
    twig.loop = true
    const twigFilter = ctx.createBiquadFilter()
    twigFilter.type = 'highpass'
    twigFilter.frequency.setValueAtTime(4800, now)
    const twigGain = ctx.createGain()
    twigGain.gain.setValueAtTime(0.0001, now)
    const ticks = 2 + Math.floor(rng() * 3 + k * 2)
    for (let i = 0; i < ticks; i++) {
      const at = now + 0.02 + rng() * (dur - 0.05)
      twigGain.gain.setValueAtTime(0.0001, at)
      twigGain.gain.linearRampToValueAtTime(0.05 + rng() * 0.05, at + 0.002)
      twigGain.gain.exponentialRampToValueAtTime(0.0001, at + 0.012)
    }
    twig.connect(twigFilter)
    twigFilter.connect(twigGain)
    twigGain.connect(out)

    const span = Math.max(0.5, noiseBuf.duration - 0.6)
    leaf.start(now, rng() * span)
    leaf.stop(now + dur + 0.02)
    twig.start(now, rng() * span)
    twig.stop(now + dur + 0.02)
    const stop = attachCleanup([leaf, twig], [leaf, leafFilter, leafGain, twig, twigFilter, twigGain, out], onEnded)
    return {voices: 2, durationSec: dur + 0.02, stop}
  },
}
