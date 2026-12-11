/**
 * 笑满天声景 WebAudio 合成器（L2）。
 * 纯程序合成 8 种乐器音色与 15 种园区音效；所有节点用完即 disconnect，绝不新建/关闭 AudioContext。
 */
import type { SoundKind } from '../core/types.ts'
import { createSeededRng, midiToHz, type VoiceKind } from './mix.ts'

/** 持续型声源句柄。 */
export interface SfxHandle {
  stop(t?: number): void
  setGain(g: number, t?: number): void
}

/** 主总线链：highpass 40 Hz -> DynamicsCompressor -> master -> destination。 */
export interface ParkMasterChain {
  readonly input: GainNode
  readonly master: GainNode
  dispose(): void
}

interface NoiseBank {
  readonly white: AudioBuffer
  readonly pink: AudioBuffer
}

const noiseCache = new WeakMap<BaseAudioContext, NoiseBank>()

function getNoiseBank(ctx: BaseAudioContext): NoiseBank {
  const cached = noiseCache.get(ctx)
  if (cached) return cached

  const sampleRate = ctx.sampleRate || 44100
  const len = Math.max(1, Math.floor(sampleRate * 2))
  const white = ctx.createBuffer(1, len, sampleRate)
  const pink = ctx.createBuffer(1, len, sampleRate)
  const wData = white.getChannelData(0)
  const pData = pink.getChannelData(0)
  const rnd = createSeededRng(20261129)

  let b0 = 0
  let b1 = 0
  let b2 = 0
  for (let i = 0; i < len; i++) {
    const w = rnd() * 2 - 1
    wData[i] = w
    b0 = 0.997 * b0 + w * 0.029
    b1 = 0.985 * b1 + w * 0.032
    b2 = 0.95 * b2 + w * 0.048
    const p = (b0 + b1 + b2 + w * 0.16) * 1.35
    pData[i] = Math.max(-0.98, Math.min(0.98, p))
  }

  const bank: NoiseBank = { white, pink }
  noiseCache.set(ctx, bank)
  return bank
}

function safeDisconnect(nodes: readonly AudioNode[]): void {
  for (const n of nodes) {
    try {
      n.disconnect()
    } catch {
      // 已断开忽略
    }
  }
}

function autoDisconnectOnEnd(primary: AudioScheduledSourceNode, nodes: readonly AudioNode[]): void {
  primary.onended = () => {
    primary.onended = null
    safeDisconnect(nodes)
  }
}

/** 构造园区共享主总线链（仿 drinks/audio/synth.ts：highpass 40 Hz -> DynamicsCompressor -> master）。 */
export function createParkMasterChain(ctx: BaseAudioContext, initialGain = 0.85): ParkMasterChain {
  const input = ctx.createGain()
  input.gain.value = 1

  const hp = ctx.createBiquadFilter()
  hp.type = 'highpass'
  hp.frequency.value = 40

  const comp = ctx.createDynamicsCompressor()
  comp.threshold.value = -14
  comp.knee.value = 14
  comp.ratio.value = 6
  comp.attack.value = 0.003
  comp.release.value = 0.12

  const master = ctx.createGain()
  master.gain.value = Math.max(0, Math.min(1, initialGain))

  input.connect(hp)
  hp.connect(comp)
  comp.connect(master)
  master.connect(ctx.destination)

  return {
    input,
    master,
    dispose() {
      safeDisconnect([input, hp, comp, master])
    },
  }
}

/** 判断某 SoundKind 是否默认以持续循环方式运行。 */
export function isContinuousSoundKind(kind: SoundKind): boolean {
  return kind === 'machine' || kind === 'water' || kind === 'insects' || kind === 'engine'
}

/**
 * 合成单个乐器音符。节点在发声结束后自动 disconnect。
 */
export function playNote(
  ctx: BaseAudioContext,
  dest: AudioNode,
  voice: VoiceKind,
  time: number,
  midi: number,
  vel: number,
  dur: number,
): void {
  const v = Math.max(0, Math.min(1, vel))
  if (v <= 0.001) return
  const t = Math.max(ctx.currentTime, time)
  const d = Math.max(0.04, dur)
  const freq = Math.max(25, Math.min(8000, midiToHz(midi)))
  const bank = getNoiseBank(ctx)

  switch (voice) {
    case 'pluck': {
      // 噪声激励 + 低通衰减滤波（简化 Karplus 拨弦）
      const body = ctx.createOscillator()
      const overtone = ctx.createOscillator()
      const exc = ctx.createBufferSource()
      const excFilter = ctx.createBiquadFilter()
      const excGain = ctx.createGain()
      const filter = ctx.createBiquadFilter()
      const env = ctx.createGain()

      body.type = 'triangle'
      body.frequency.setValueAtTime(freq, t)
      overtone.type = 'sine'
      overtone.frequency.setValueAtTime(freq * 2, t)

      exc.buffer = bank.white
      excFilter.type = 'bandpass'
      excFilter.frequency.setValueAtTime(Math.min(4800, freq * 3.5), t)
      excFilter.Q.value = 1.6
      excGain.gain.setValueAtTime(0.18 * v, t)
      excGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.018)

      filter.type = 'lowpass'
      filter.frequency.setValueAtTime(Math.min(5200, freq * 6), t)
      filter.frequency.exponentialRampToValueAtTime(Math.max(260, freq * 1.7), t + d * 0.85)
      filter.Q.value = 1.1

      const release = Math.max(d, 0.22)
      env.gain.setValueAtTime(0.0001, t)
      env.gain.linearRampToValueAtTime(0.24 * v, t + 0.005)
      env.gain.exponentialRampToValueAtTime(0.0001, t + release)

      const overGain = ctx.createGain()
      overGain.gain.value = 0.25

      body.connect(filter)
      overtone.connect(overGain)
      overGain.connect(filter)
      exc.connect(excFilter)
      excFilter.connect(excGain)
      excGain.connect(filter)
      filter.connect(env)
      env.connect(dest)

      const stopT = t + release + 0.03
      exc.start(t, (midi * 0.07) % 1)
      exc.stop(t + 0.025)
      body.start(t)
      body.stop(stopT)
      overtone.start(t)
      overtone.stop(stopT)
      autoDisconnectOnEnd(body, [body, overtone, overGain, exc, excFilter, excGain, filter, env])
      break
    }

    case 'musicbox': {
      // 基频正弦快衰 + 轻柔高次金属泛音
      const osc1 = ctx.createOscillator()
      const osc2 = ctx.createOscillator()
      const osc3 = ctx.createOscillator()
      const g1 = ctx.createGain()
      const g2 = ctx.createGain()
      const g3 = ctx.createGain()

      osc1.type = 'sine'
      osc1.frequency.setValueAtTime(freq, t)
      osc2.type = 'sine'
      osc2.frequency.setValueAtTime(Math.min(11000, freq * 2), t)
      osc3.type = 'sine'
      osc3.frequency.setValueAtTime(Math.min(12000, freq * 3.01), t)

      const tail = Math.min(1.6, Math.max(d * 1.5, 0.45))
      g1.gain.setValueAtTime(0.0001, t)
      g1.gain.linearRampToValueAtTime(0.21 * v, t + 0.003)
      g1.gain.exponentialRampToValueAtTime(0.0001, t + tail)

      g2.gain.setValueAtTime(0.0001, t)
      g2.gain.linearRampToValueAtTime(0.065 * v, t + 0.002)
      g2.gain.exponentialRampToValueAtTime(0.0001, t + tail * 0.45)

      g3.gain.setValueAtTime(0.0001, t)
      g3.gain.linearRampToValueAtTime(0.025 * v, t + 0.002)
      g3.gain.exponentialRampToValueAtTime(0.0001, t + tail * 0.22)

      osc1.connect(g1)
      g1.connect(dest)
      osc2.connect(g2)
      g2.connect(dest)
      osc3.connect(g3)
      g3.connect(dest)

      const stopT = t + tail + 0.03
      osc1.start(t)
      osc1.stop(stopT)
      osc2.start(t)
      osc2.stop(t + tail * 0.5 + 0.02)
      osc3.start(t)
      osc3.stop(t + tail * 0.26 + 0.02)
      autoDisconnectOnEnd(osc1, [osc1, osc2, osc3, g1, g2, g3])
      break
    }

    case 'banjo': {
      // 亮滤波拨弦：拨片瞬态 + 谐振亮低通锯齿/三角混音
      const oscA = ctx.createOscillator()
      const oscB = ctx.createOscillator()
      const pick = ctx.createBufferSource()
      const pickHp = ctx.createBiquadFilter()
      const pickGain = ctx.createGain()
      const toneFilter = ctx.createBiquadFilter()
      const bodyPeak = ctx.createBiquadFilter()
      const env = ctx.createGain()
      const mixA = ctx.createGain()
      const mixB = ctx.createGain()

      oscA.type = 'sawtooth'
      oscA.frequency.setValueAtTime(freq, t)
      oscB.type = 'triangle'
      oscB.frequency.setValueAtTime(freq * 1.0015, t)
      mixA.gain.value = 0.52
      mixB.gain.value = 0.48

      pick.buffer = bank.white
      pickHp.type = 'highpass'
      pickHp.frequency.value = 2100
      pickGain.gain.setValueAtTime(0.14 * v, t)
      pickGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.012)

      toneFilter.type = 'lowpass'
      toneFilter.frequency.setValueAtTime(Math.min(5800, freq * 7.5), t)
      toneFilter.frequency.exponentialRampToValueAtTime(Math.max(550, freq * 2.2), t + d * 0.7)
      toneFilter.Q.value = 2.4

      bodyPeak.type = 'peaking'
      bodyPeak.frequency.value = 1450
      bodyPeak.Q.value = 2.0
      bodyPeak.gain.value = 4.5

      const tail = Math.max(0.18, d * 1.05)
      env.gain.setValueAtTime(0.0001, t)
      env.gain.linearRampToValueAtTime(0.22 * v, t + 0.004)
      env.gain.exponentialRampToValueAtTime(0.0001, t + tail)

      oscA.connect(mixA)
      mixA.connect(toneFilter)
      oscB.connect(mixB)
      mixB.connect(toneFilter)
      pick.connect(pickHp)
      pickHp.connect(pickGain)
      pickGain.connect(toneFilter)
      toneFilter.connect(bodyPeak)
      bodyPeak.connect(env)
      env.connect(dest)

      const stopT = t + tail + 0.03
      pick.start(t, (midi * 0.11) % 1)
      pick.stop(t + 0.018)
      oscA.start(t)
      oscA.stop(stopT)
      oscB.start(t)
      oscB.stop(stopT)
      autoDisconnectOnEnd(oscA, [oscA, oscB, mixA, mixB, pick, pickHp, pickGain, toneFilter, bodyPeak, env])
      break
    }

    case 'accordion': {
      // 两路失谐锯齿 + 温暖低通 + 慢包络
      const osc1 = ctx.createOscillator()
      const osc2 = ctx.createOscillator()
      const filter = ctx.createBiquadFilter()
      const env = ctx.createGain()

      osc1.type = 'sawtooth'
      osc1.frequency.setValueAtTime(freq * 0.9968, t)
      osc2.type = 'sawtooth'
      osc2.frequency.setValueAtTime(freq * 1.0032, t)

      filter.type = 'lowpass'
      filter.frequency.setValueAtTime(Math.min(2300, freq * 3.6), t)
      filter.Q.value = 1.1

      const atk = Math.min(0.06, d * 0.28)
      const rel = 0.08
      env.gain.setValueAtTime(0.0001, t)
      env.gain.linearRampToValueAtTime(0.15 * v, t + atk)
      env.gain.setValueAtTime(0.14 * v, t + Math.max(atk + 0.01, d - 0.02))
      env.gain.exponentialRampToValueAtTime(0.0001, t + d + rel)

      osc1.connect(filter)
      osc2.connect(filter)
      filter.connect(env)
      env.connect(dest)

      const stopT = t + d + rel + 0.03
      osc1.start(t)
      osc1.stop(stopT)
      osc2.start(t)
      osc2.stop(stopT)
      autoDisconnectOnEnd(osc1, [osc1, osc2, filter, env])
      break
    }

    case 'steeldrum': {
      // 钢鼓正弦泛音组（1x + 2x + 3x + 橡胶槌短瞬态）
      const o1 = ctx.createOscillator()
      const o2 = ctx.createOscillator()
      const o3 = ctx.createOscillator()
      const g1 = ctx.createGain()
      const g2 = ctx.createGain()
      const g3 = ctx.createGain()
      const mallet = ctx.createBufferSource()
      const mFilt = ctx.createBiquadFilter()
      const mGain = ctx.createGain()

      o1.type = 'sine'
      o1.frequency.setValueAtTime(freq, t)
      o2.type = 'sine'
      o2.frequency.setValueAtTime(Math.min(9500, freq * 2), t)
      o3.type = 'sine'
      o3.frequency.setValueAtTime(Math.min(10500, freq * 2.99), t)

      const tail = Math.max(0.28, d * 1.15)
      g1.gain.setValueAtTime(0.0001, t)
      g1.gain.linearRampToValueAtTime(0.2 * v, t + 0.005)
      g1.gain.exponentialRampToValueAtTime(0.0001, t + tail)

      g2.gain.setValueAtTime(0.0001, t)
      g2.gain.linearRampToValueAtTime(0.11 * v, t + 0.004)
      g2.gain.exponentialRampToValueAtTime(0.0001, t + tail * 0.55)

      g3.gain.setValueAtTime(0.0001, t)
      g3.gain.linearRampToValueAtTime(0.04 * v, t + 0.003)
      g3.gain.exponentialRampToValueAtTime(0.0001, t + tail * 0.3)

      mallet.buffer = bank.pink
      mFilt.type = 'bandpass'
      mFilt.frequency.value = Math.min(3600, freq * 2.5)
      mFilt.Q.value = 2.0
      mGain.gain.setValueAtTime(0.09 * v, t)
      mGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.016)

      o1.connect(g1)
      g1.connect(dest)
      o2.connect(g2)
      g2.connect(dest)
      o3.connect(g3)
      g3.connect(dest)
      mallet.connect(mFilt)
      mFilt.connect(mGain)
      mGain.connect(dest)

      const stopT = t + tail + 0.03
      mallet.start(t, (midi * 0.13) % 1)
      mallet.stop(t + 0.022)
      o1.start(t)
      o1.stop(stopT)
      o2.start(t)
      o2.stop(t + tail * 0.6 + 0.02)
      o3.start(t)
      o3.stop(t + tail * 0.34 + 0.02)
      autoDisconnectOnEnd(o1, [o1, o2, o3, g1, g2, g3, mallet, mFilt, mGain])
      break
    }

    case 'guqin': {
      // 低拨弦 + 细腻滑音余韵（绰注起音 + 尾音微滑落）
      const osc = ctx.createOscillator()
      const sub = ctx.createOscillator()
      const brush = ctx.createBufferSource()
      const bFilt = ctx.createBiquadFilter()
      const bGain = ctx.createGain()
      const filter = ctx.createBiquadFilter()
      const env = ctx.createGain()
      const subGain = ctx.createGain()

      const tail = Math.max(0.75, d * 1.45)
      osc.type = 'triangle'
      osc.frequency.setValueAtTime(freq * 0.96, t)
      osc.frequency.exponentialRampToValueAtTime(freq, t + 0.055)
      osc.frequency.setValueAtTime(freq, t + Math.min(0.28, tail * 0.35))
      osc.frequency.exponentialRampToValueAtTime(freq * 0.988, t + tail * 0.9)

      sub.type = 'sine'
      sub.frequency.setValueAtTime(freq * 0.96, t)
      sub.frequency.exponentialRampToValueAtTime(freq, t + 0.055)
      sub.frequency.exponentialRampToValueAtTime(freq * 0.988, t + tail * 0.9)
      subGain.gain.value = 0.45

      brush.buffer = bank.pink
      bFilt.type = 'bandpass'
      bFilt.frequency.value = Math.min(1800, freq * 3)
      bFilt.Q.value = 1.8
      bGain.gain.setValueAtTime(0.08 * v, t)
      bGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.03)

      filter.type = 'lowpass'
      filter.frequency.setValueAtTime(Math.min(1800, freq * 3.4), t)
      filter.frequency.exponentialRampToValueAtTime(Math.max(220, freq * 1.3), t + tail * 0.85)

      env.gain.setValueAtTime(0.0001, t)
      env.gain.linearRampToValueAtTime(0.24 * v, t + 0.014)
      env.gain.exponentialRampToValueAtTime(0.0001, t + tail)

      osc.connect(filter)
      sub.connect(subGain)
      subGain.connect(filter)
      brush.connect(bFilt)
      bFilt.connect(bGain)
      bGain.connect(filter)
      filter.connect(env)
      env.connect(dest)

      const stopT = t + tail + 0.04
      brush.start(t, (midi * 0.17) % 1)
      brush.stop(t + 0.04)
      osc.start(t)
      osc.stop(stopT)
      sub.start(t)
      sub.stop(stopT)
      autoDisconnectOnEnd(osc, [osc, sub, subGain, brush, bFilt, bGain, filter, env])
      break
    }

    case 'flute': {
      // 清亮木管长音：正弦基频 + 轻柔二次泛音 + 极微颤音 + 缓起音
      const osc = ctx.createOscillator()
      const over = ctx.createOscillator()
      const overGain = ctx.createGain()
      const lfo = ctx.createOscillator()
      const lfoGain = ctx.createGain()
      const filter = ctx.createBiquadFilter()
      const env = ctx.createGain()

      osc.type = 'sine'
      osc.frequency.setValueAtTime(freq, t)
      over.type = 'sine'
      over.frequency.setValueAtTime(Math.min(9000, freq * 2), t)
      overGain.gain.value = 0.12

      lfo.type = 'sine'
      lfo.frequency.setValueAtTime(4.8, t)
      lfoGain.gain.setValueAtTime(freq * 0.0035, t)

      filter.type = 'lowpass'
      filter.frequency.setValueAtTime(Math.min(3200, freq * 3.5), t)
      filter.Q.value = 0.7

      const atk = Math.min(0.055, d * 0.3)
      const rel = 0.09
      const holdEnd = Math.max(t + atk + 0.01, t + d - 0.02)
      const endT = Math.max(holdEnd + 0.03, t + d + rel)

      env.gain.setValueAtTime(0.0001, t)
      env.gain.linearRampToValueAtTime(0.19 * v, t + atk)
      env.gain.setValueAtTime(0.175 * v, holdEnd)
      env.gain.exponentialRampToValueAtTime(0.0001, endT)

      lfo.connect(lfoGain)
      lfoGain.connect(osc.frequency)
      osc.connect(filter)
      over.connect(overGain)
      overGain.connect(filter)
      filter.connect(env)
      env.connect(dest)

      const stopT = endT + 0.03
      lfo.start(t)
      lfo.stop(stopT)
      osc.start(t)
      osc.stop(stopT)
      over.start(t)
      over.stop(stopT)
      autoDisconnectOnEnd(osc, [osc, over, overGain, lfo, lfoGain, filter, env])
      break
    }

    case 'marimba': {
      // 温暖木琴：正弦基频 + 快衰四次泛音 + 极轻软槌瞬态
      const o1 = ctx.createOscillator()
      const o2 = ctx.createOscillator()
      const g1 = ctx.createGain()
      const g2 = ctx.createGain()
      const mallet = ctx.createBufferSource()
      const mFilt = ctx.createBiquadFilter()
      const mGain = ctx.createGain()

      o1.type = 'sine'
      o1.frequency.setValueAtTime(freq, t)
      o2.type = 'sine'
      o2.frequency.setValueAtTime(Math.min(10000, freq * 4), t)

      const tail = Math.min(0.7, Math.max(0.22, d * 0.95))
      const overTail = Math.min(0.08, tail * 0.28)

      g1.gain.setValueAtTime(0.0001, t)
      g1.gain.linearRampToValueAtTime(0.23 * v, t + 0.004)
      g1.gain.exponentialRampToValueAtTime(0.0001, t + tail)

      g2.gain.setValueAtTime(0.0001, t)
      g2.gain.linearRampToValueAtTime(0.06 * v, t + 0.002)
      g2.gain.exponentialRampToValueAtTime(0.0001, t + overTail)

      mallet.buffer = bank.pink
      mFilt.type = 'bandpass'
      mFilt.frequency.setValueAtTime(Math.min(2200, freq * 2.2), t)
      mFilt.Q.value = 1.6
      mGain.gain.setValueAtTime(0.045 * v, t)
      mGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.014)

      o1.connect(g1)
      g1.connect(dest)
      o2.connect(g2)
      g2.connect(dest)
      mallet.connect(mFilt)
      mFilt.connect(mGain)
      mGain.connect(dest)

      const stopT = t + tail + 0.03
      mallet.start(t, (midi * 0.19) % 1)
      mallet.stop(t + 0.02)
      o1.start(t)
      o1.stop(stopT)
      o2.start(t)
      o2.stop(t + overTail + 0.02)
      autoDisconnectOnEnd(o1, [o1, o2, g1, g2, mallet, mFilt, mGain])
      break
    }

    case 'brass': {
      // 锯齿 + 低通扫频包络，温暖进行曲铜管
      const osc1 = ctx.createOscillator()
      const osc2 = ctx.createOscillator()
      const filter = ctx.createBiquadFilter()
      const env = ctx.createGain()

      osc1.type = 'sawtooth'
      osc1.frequency.setValueAtTime(freq * 0.9985, t)
      osc2.type = 'sawtooth'
      osc2.frequency.setValueAtTime(freq * 1.0015, t)

      const atk = Math.min(0.032, d * 0.25)
      filter.type = 'lowpass'
      filter.frequency.setValueAtTime(Math.max(320, freq * 1.25), t)
      filter.frequency.exponentialRampToValueAtTime(Math.min(3400, freq * 4.8), t + atk + 0.02)
      filter.frequency.exponentialRampToValueAtTime(Math.max(400, freq * 2.1), t + d)
      filter.Q.value = 1.4

      const rel = 0.06
      env.gain.setValueAtTime(0.0001, t)
      env.gain.linearRampToValueAtTime(0.16 * v, t + atk)
      env.gain.setValueAtTime(0.14 * v, t + Math.max(atk + 0.01, d - 0.015))
      env.gain.exponentialRampToValueAtTime(0.0001, t + d + rel)

      osc1.connect(filter)
      osc2.connect(filter)
      filter.connect(env)
      env.connect(dest)

      const stopT = t + d + rel + 0.03
      osc1.start(t)
      osc1.stop(stopT)
      osc2.start(t)
      osc2.stop(stopT)
      autoDisconnectOnEnd(osc1, [osc1, osc2, filter, env])
      break
    }

    case 'bass': {
      // 温厚低音：三角波 + 正弦底音 + 低通约束
      const tri = ctx.createOscillator()
      const sine = ctx.createOscillator()
      const sineGain = ctx.createGain()
      const filter = ctx.createBiquadFilter()
      const env = ctx.createGain()

      tri.type = 'triangle'
      tri.frequency.setValueAtTime(freq, t)
      sine.type = 'sine'
      sine.frequency.setValueAtTime(freq, t)
      sineGain.gain.value = 0.55

      filter.type = 'lowpass'
      filter.frequency.setValueAtTime(Math.min(540, freq * 3.2), t)

      const tail = Math.max(0.16, d * 1.05)
      env.gain.setValueAtTime(0.0001, t)
      env.gain.linearRampToValueAtTime(0.24 * v, t + 0.01)
      env.gain.exponentialRampToValueAtTime(0.0001, t + tail)

      tri.connect(filter)
      sine.connect(sineGain)
      sineGain.connect(filter)
      filter.connect(env)
      env.connect(dest)

      const stopT = t + tail + 0.03
      tri.start(t)
      tri.stop(stopT)
      sine.start(t)
      sine.stop(stopT)
      autoDisconnectOnEnd(tri, [tri, sine, sineGain, filter, env])
      break
    }
  }
}

/** 创建可统一淡出并 disconnect 的持续型句柄。 */
function makeContinuousHandle(
  ctx: BaseAudioContext,
  masterGain: GainNode,
  sources: readonly AudioScheduledSourceNode[],
  allNodes: readonly AudioNode[],
): SfxHandle {
  let stopped = false

  function forceCleanup(): void {
    for (const s of sources) {
      try {
        s.stop()
      } catch {
        // 已停止
      }
    }
    safeDisconnect(allNodes)
  }

  return {
    setGain(g: number, t?: number): void {
      if (stopped) return
      const target = Math.max(0, Math.min(2, Number.isFinite(g) ? g : 0))
      const at = typeof t === 'number' && Number.isFinite(t) ? t : ctx.currentTime
      masterGain.gain.setTargetAtTime(target, at, 0.05)
    },
    stop(t?: number): void {
      if (stopped) return
      stopped = true
      if (ctx.state !== 'running') {
        forceCleanup()
        return
      }
      const at = typeof t === 'number' && Number.isFinite(t) ? Math.max(ctx.currentTime, t) : ctx.currentTime
      const fadeEnd = at + 0.06
      try {
        masterGain.gain.cancelScheduledValues(at)
        masterGain.gain.setValueAtTime(Math.max(0.0001, masterGain.gain.value), at)
        masterGain.gain.exponentialRampToValueAtTime(0.0001, fadeEnd)
      } catch {
        // 退化处理
      }
      const stopT = fadeEnd + 0.02
      const primary = sources[0]
      if (primary) {
        autoDisconnectOnEnd(primary, allNodes)
      }
      for (const s of sources) {
        try {
          s.stop(stopT)
        } catch {
          // 已停止
        }
      }
    },
  }
}

/** 持续型园区人群底噪床底（双人声共振峰带通粉噪 + 慢速自然起伏）。 */
export function createCrowdBed(ctx: BaseAudioContext, dest: AudioNode, initialGain = 0): SfxHandle {
  const bank = getNoiseBank(ctx)
  const src = ctx.createBufferSource()
  src.buffer = bank.pink
  src.loop = true

  const fLow = ctx.createBiquadFilter()
  fLow.type = 'bandpass'
  fLow.frequency.value = 460
  fLow.Q.value = 1.3

  const fMid = ctx.createBiquadFilter()
  fMid.type = 'bandpass'
  fMid.frequency.value = 1220
  fMid.Q.value = 1.8

  const gLow = ctx.createGain()
  gLow.gain.value = 0.65
  const gMid = ctx.createGain()
  gMid.gain.value = 0.42

  const lfo = ctx.createOscillator()
  lfo.type = 'sine'
  lfo.frequency.value = 0.21
  const lfoDepth = ctx.createGain()
  lfoDepth.gain.value = 110

  const out = ctx.createGain()
  out.gain.value = Math.max(0, initialGain)

  lfo.connect(lfoDepth)
  lfoDepth.connect(fMid.frequency)

  src.connect(fLow)
  fLow.connect(gLow)
  gLow.connect(out)
  src.connect(fMid)
  fMid.connect(gMid)
  gMid.connect(out)
  out.connect(dest)

  const now = ctx.currentTime
  src.start(now, 0.3)
  lfo.start(now)
  return makeContinuousHandle(ctx, out, [src, lfo], [src, lfo, lfoDepth, fLow, fMid, gLow, gMid, out])
}

/**
 * 合成园区设施/环境音效。
 * 持续型（machine / water / insects / engine）返回 SfxHandle；一次性音效返回 undefined 且播完自动 disconnect。
 */
export function playSfx(
  ctx: BaseAudioContext,
  dest: AudioNode,
  kind: SoundKind,
  time: number,
  gain: number,
  seed = 1,
): SfxHandle | undefined {
  const lv = Math.max(0, Math.min(2, Number.isFinite(gain) ? gain : 0))
  const t = Math.max(ctx.currentTime, time)
  const bank = getNoiseBank(ctx)
  const rnd = createSeededRng((seed ^ 0x9e3779b9) >>> 0)

  switch (kind) {
    case 'machine': {
      // 低频调制噪声 + 机械嗡鸣（持续型）
      const noise = ctx.createBufferSource()
      noise.buffer = bank.pink
      noise.loop = true
      const filt = ctx.createBiquadFilter()
      filt.type = 'bandpass'
      filt.frequency.value = 190
      filt.Q.value = 1.6

      const hum = ctx.createOscillator()
      hum.type = 'sawtooth'
      hum.frequency.value = 58
      const humFilt = ctx.createBiquadFilter()
      humFilt.type = 'lowpass'
      humFilt.frequency.value = 180
      const humGain = ctx.createGain()
      humGain.gain.value = 0.22

      const lfo = ctx.createOscillator()
      lfo.type = 'sine'
      lfo.frequency.value = 2.8
      const lfoAmp = ctx.createGain()
      lfoAmp.gain.value = 65

      const out = ctx.createGain()
      out.gain.setValueAtTime(lv * 0.45, t)

      lfo.connect(lfoAmp)
      lfoAmp.connect(filt.frequency)
      noise.connect(filt)
      filt.connect(out)
      hum.connect(humFilt)
      humFilt.connect(humGain)
      humGain.connect(out)
      out.connect(dest)

      noise.start(t, rnd())
      hum.start(t)
      lfo.start(t)
      return makeContinuousHandle(
        ctx,
        out,
        [noise, hum, lfo],
        [noise, filt, hum, humFilt, humGain, lfo, lfoAmp, out],
      )
    }

    case 'water': {
      // 粉噪 + 低通 + 缓波起伏（持续型）
      const noise = ctx.createBufferSource()
      noise.buffer = bank.pink
      noise.loop = true
      const lp = ctx.createBiquadFilter()
      lp.type = 'lowpass'
      lp.frequency.value = 680
      lp.Q.value = 0.7

      const lfo = ctx.createOscillator()
      lfo.type = 'sine'
      lfo.frequency.value = 0.26
      const lfoDepth = ctx.createGain()
      lfoDepth.gain.value = 190

      const out = ctx.createGain()
      out.gain.setValueAtTime(lv * 0.42, t)

      lfo.connect(lfoDepth)
      lfoDepth.connect(lp.frequency)
      noise.connect(lp)
      lp.connect(out)
      out.connect(dest)

      noise.start(t, rnd())
      lfo.start(t)
      return makeContinuousHandle(ctx, out, [noise, lfo], [noise, lp, lfo, lfoDepth, out])
    }

    case 'insects': {
      // 夜间虫鸣：高频双窄带蟋蟀颤音（持续型）
      const c1 = ctx.createOscillator()
      const c2 = ctx.createOscillator()
      c1.type = 'sine'
      c1.frequency.value = 4150
      c2.type = 'sine'
      c2.frequency.value = 4820

      const mod = ctx.createOscillator()
      mod.type = 'sine'
      mod.frequency.value = 7.5
      const modGain = ctx.createGain()
      modGain.gain.value = 0.045

      const gate = ctx.createGain()
      gate.gain.value = 0.055

      const noise = ctx.createBufferSource()
      noise.buffer = bank.white
      noise.loop = true
      const bp = ctx.createBiquadFilter()
      bp.type = 'bandpass'
      bp.frequency.value = 4600
      bp.Q.value = 8
      const nGain = ctx.createGain()
      nGain.gain.value = 0.08

      const out = ctx.createGain()
      out.gain.setValueAtTime(lv, t)

      mod.connect(modGain)
      modGain.connect(gate.gain)
      c1.connect(gate)
      c2.connect(gate)
      gate.connect(out)
      noise.connect(bp)
      bp.connect(nGain)
      nGain.connect(out)
      out.connect(dest)

      c1.start(t)
      c2.start(t)
      mod.start(t)
      noise.start(t, rnd())
      return makeContinuousHandle(
        ctx,
        out,
        [c1, c2, mod, noise],
        [c1, c2, mod, modGain, gate, noise, bp, nGain, out],
      )
    }

    case 'engine': {
      // 游船 / 小火车低频气缸引擎（持续型）
      const osc = ctx.createOscillator()
      osc.type = 'sawtooth'
      osc.frequency.value = 54
      const lp = ctx.createBiquadFilter()
      lp.type = 'lowpass'
      lp.frequency.value = 210
      lp.Q.value = 1.5

      const chug = ctx.createOscillator()
      chug.type = 'triangle'
      chug.frequency.value = 8.5
      const chugAmt = ctx.createGain()
      chugAmt.gain.value = 0.14

      const amp = ctx.createGain()
      amp.gain.value = 0.3

      const noise = ctx.createBufferSource()
      noise.buffer = bank.pink
      noise.loop = true
      const nlp = ctx.createBiquadFilter()
      nlp.type = 'lowpass'
      nlp.frequency.value = 320
      const ng = ctx.createGain()
      ng.gain.value = 0.16

      const out = ctx.createGain()
      out.gain.setValueAtTime(lv * 0.55, t)

      chug.connect(chugAmt)
      chugAmt.connect(amp.gain)
      osc.connect(lp)
      lp.connect(amp)
      amp.connect(out)
      noise.connect(nlp)
      nlp.connect(ng)
      ng.connect(out)
      out.connect(dest)

      osc.start(t)
      chug.start(t)
      noise.start(t, rnd())
      return makeContinuousHandle(
        ctx,
        out,
        [osc, chug, noise],
        [osc, lp, chug, chugAmt, amp, noise, nlp, ng, out],
      )
    }

    case 'scream': {
      // 带通噪声 + 音高滑落，多人叠 2-3 声
      if (lv <= 0.001) return undefined
      const count = 2 + (rnd() > 0.45 ? 1 : 0)
      for (let i = 0; i < count; i++) {
        const dt = i * 0.075 + rnd() * 0.05
        const dur = 0.72 + rnd() * 0.35
        const startT = t + dt
        const f0 = 760 + i * 165 + rnd() * 140
        const f1 = f0 * (0.58 + rnd() * 0.14)

        const noise = ctx.createBufferSource()
        noise.buffer = bank.pink
        noise.loop = true
        const bp = ctx.createBiquadFilter()
        bp.type = 'bandpass'
        bp.Q.value = 5.5
        bp.frequency.setValueAtTime(f0, startT)
        bp.frequency.exponentialRampToValueAtTime(f1, startT + dur)

        const vocal = ctx.createOscillator()
        vocal.type = 'triangle'
        vocal.frequency.setValueAtTime(f0 * 0.92, startT)
        vocal.frequency.exponentialRampToValueAtTime(f1 * 0.9, startT + dur)
        const vGain = ctx.createGain()
        vGain.gain.value = 0.28

        const env = ctx.createGain()
        env.gain.setValueAtTime(0.0001, startT)
        env.gain.linearRampToValueAtTime((0.24 / count) * lv, startT + 0.06)
        env.gain.exponentialRampToValueAtTime(0.0001, startT + dur)

        noise.connect(bp)
        vocal.connect(vGain)
        vGain.connect(bp)
        bp.connect(env)
        env.connect(dest)

        const stopT = startT + dur + 0.03
        noise.start(startT, rnd())
        noise.stop(stopT)
        vocal.start(startT)
        vocal.stop(stopT)
        autoDisconnectOnEnd(noise, [noise, vocal, vGain, bp, env])
      }
      return undefined
    }

    case 'chain-lift': {
      // 过山车棘轮咔嗒脉冲列
      if (lv <= 0.001) return undefined
      const clicks = 9
      const stepS = 0.14
      for (let i = 0; i < clicks; i++) {
        const ct = t + i * stepS
        const noise = ctx.createBufferSource()
        noise.buffer = bank.white
        const bp = ctx.createBiquadFilter()
        bp.type = 'bandpass'
        bp.frequency.value = 1450 + (i % 2) * 180
        bp.Q.value = 3.2
        const clickOsc = ctx.createOscillator()
        clickOsc.type = 'triangle'
        clickOsc.frequency.setValueAtTime(340, ct)
        clickOsc.frequency.exponentialRampToValueAtTime(120, ct + 0.03)
        const env = ctx.createGain()
        env.gain.setValueAtTime(0.0001, ct)
        env.gain.linearRampToValueAtTime(0.26 * lv, ct + 0.003)
        env.gain.exponentialRampToValueAtTime(0.0001, ct + 0.045)

        noise.connect(bp)
        bp.connect(env)
        clickOsc.connect(env)
        env.connect(dest)

        noise.start(ct, (i * 0.19) % 1)
        noise.stop(ct + 0.055)
        clickOsc.start(ct)
        clickOsc.stop(ct + 0.055)
        autoDisconnectOnEnd(noise, [noise, bp, clickOsc, env])
      }
      return undefined
    }

    case 'splash': {
      if (lv <= 0.001) return undefined
      const noise = ctx.createBufferSource()
      noise.buffer = bank.white
      noise.loop = true
      const bp = ctx.createBiquadFilter()
      bp.type = 'bandpass'
      bp.Q.value = 1.1
      bp.frequency.setValueAtTime(2400, t)
      bp.frequency.exponentialRampToValueAtTime(380, t + 0.62)

      const thump = ctx.createOscillator()
      thump.type = 'sine'
      thump.frequency.setValueAtTime(145, t)
      thump.frequency.exponentialRampToValueAtTime(52, t + 0.18)
      const thumpGain = ctx.createGain()
      thumpGain.gain.setValueAtTime(0.32 * lv, t)
      thumpGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.2)

      const env = ctx.createGain()
      env.gain.setValueAtTime(0.0001, t)
      env.gain.linearRampToValueAtTime(0.42 * lv, t + 0.025)
      env.gain.exponentialRampToValueAtTime(0.0001, t + 0.68)

      noise.connect(bp)
      bp.connect(env)
      env.connect(dest)
      thump.connect(thumpGain)
      thumpGain.connect(dest)

      noise.start(t, rnd())
      noise.stop(t + 0.72)
      thump.start(t)
      thump.stop(t + 0.22)
      autoDisconnectOnEnd(noise, [noise, bp, env, thump, thumpGain])
      return undefined
    }

    case 'chime': {
      if (lv <= 0.001) return undefined
      const notes = [84, 88, 91] as const
      for (let i = 0; i < notes.length; i++) {
        const midi = notes[i]
        if (midi !== undefined) {
          playNote(ctx, dest, 'musicbox', t + i * 0.11, midi, Math.min(1, lv * 0.8), 0.55)
        }
      }
      return undefined
    }

    case 'whistle': {
      if (lv <= 0.001) return undefined
      const o1 = ctx.createOscillator()
      const o2 = ctx.createOscillator()
      const air = ctx.createBufferSource()
      const airBp = ctx.createBiquadFilter()
      const airGain = ctx.createGain()
      const env = ctx.createGain()

      const fBase = 1080 + rnd() * 140
      o1.type = 'sine'
      o1.frequency.setValueAtTime(fBase * 0.94, t)
      o1.frequency.exponentialRampToValueAtTime(fBase, t + 0.05)
      o2.type = 'sine'
      o2.frequency.setValueAtTime(fBase * 1.25 * 0.94, t)
      o2.frequency.exponentialRampToValueAtTime(fBase * 1.25, t + 0.05)

      air.buffer = bank.white
      airBp.type = 'bandpass'
      airBp.frequency.value = fBase * 1.6
      airBp.Q.value = 3.5
      airGain.gain.value = 0.08

      env.gain.setValueAtTime(0.0001, t)
      env.gain.linearRampToValueAtTime(0.22 * lv, t + 0.03)
      env.gain.setValueAtTime(0.2 * lv, t + 0.42)
      env.gain.exponentialRampToValueAtTime(0.0001, t + 0.58)

      o1.connect(env)
      o2.connect(env)
      air.connect(airBp)
      airBp.connect(airGain)
      airGain.connect(env)
      env.connect(dest)

      o1.start(t)
      o1.stop(t + 0.62)
      o2.start(t)
      o2.stop(t + 0.62)
      air.start(t, rnd())
      air.stop(t + 0.62)
      autoDisconnectOnEnd(o1, [o1, o2, air, airBp, airGain, env])
      return undefined
    }

    case 'gong': {
      if (lv <= 0.001) return undefined
      const partials: readonly [number, number][] = [
        [112, 0.24],
        [168, 0.16],
        [247, 0.12],
        [356, 0.08],
      ]
      const lp = ctx.createBiquadFilter()
      lp.type = 'lowpass'
      lp.frequency.setValueAtTime(2200, t)
      lp.frequency.exponentialRampToValueAtTime(420, t + 1.65)
      const out = ctx.createGain()
      out.gain.setValueAtTime(0.0001, t)
      out.gain.linearRampToValueAtTime(lv, t + 0.012)
      out.gain.exponentialRampToValueAtTime(0.0001, t + 1.85)
      lp.connect(out)
      out.connect(dest)

      const nodes: AudioNode[] = [lp, out]
      let primary: OscillatorNode | null = null
      for (const [hz, amp] of partials) {
        const osc = ctx.createOscillator()
        osc.type = 'sine'
        osc.frequency.setValueAtTime(hz, t)
        const g = ctx.createGain()
        g.gain.value = amp
        osc.connect(g)
        g.connect(lp)
        osc.start(t)
        osc.stop(t + 1.9)
        if (!primary) primary = osc
        nodes.push(osc, g)
      }
      if (primary) autoDisconnectOnEnd(primary, nodes)
      return undefined
    }

    case 'bird': {
      if (lv <= 0.001) return undefined
      const chirps = 2 + (rnd() > 0.5 ? 1 : 0)
      for (let i = 0; i < chirps; i++) {
        const ct = t + i * 0.14
        const f0 = 2400 + rnd() * 700
        const osc = ctx.createOscillator()
        const env = ctx.createGain()
        osc.type = 'sine'
        osc.frequency.setValueAtTime(f0, ct)
        osc.frequency.exponentialRampToValueAtTime(f0 * 1.38, ct + 0.045)
        osc.frequency.exponentialRampToValueAtTime(f0 * 0.92, ct + 0.095)

        env.gain.setValueAtTime(0.0001, ct)
        env.gain.linearRampToValueAtTime(0.16 * lv, ct + 0.012)
        env.gain.exponentialRampToValueAtTime(0.0001, ct + 0.1)

        osc.connect(env)
        env.connect(dest)
        osc.start(ct)
        osc.stop(ct + 0.12)
        autoDisconnectOnEnd(osc, [osc, env])
      }
      return undefined
    }

    case 'gull': {
      if (lv <= 0.001) return undefined
      for (let i = 0; i < 2; i++) {
        const ct = t + i * 0.34
        const f0 = 1620 + rnd() * 220
        const osc = ctx.createOscillator()
        const bp = ctx.createBiquadFilter()
        const env = ctx.createGain()

        osc.type = 'triangle'
        osc.frequency.setValueAtTime(f0 * 0.9, ct)
        osc.frequency.exponentialRampToValueAtTime(f0 * 1.12, ct + 0.07)
        osc.frequency.exponentialRampToValueAtTime(f0 * 0.66, ct + 0.26)

        bp.type = 'bandpass'
        bp.frequency.value = f0
        bp.Q.value = 3.0

        env.gain.setValueAtTime(0.0001, ct)
        env.gain.linearRampToValueAtTime(0.2 * lv, ct + 0.03)
        env.gain.exponentialRampToValueAtTime(0.0001, ct + 0.28)

        osc.connect(bp)
        bp.connect(env)
        env.connect(dest)
        osc.start(ct)
        osc.stop(ct + 0.31)
        autoDisconnectOnEnd(osc, [osc, bp, env])
      }
      return undefined
    }

    case 'turnstile': {
      // 闸机两短「嘀-嘀」确认音
      if (lv <= 0.001) return undefined
      const freqs = [2080, 2520] as const
      for (let i = 0; i < freqs.length; i++) {
        const ct = t + i * 0.085
        const osc = ctx.createOscillator()
        const env = ctx.createGain()
        osc.type = 'sine'
        osc.frequency.setValueAtTime(freqs[i] ?? 2080, ct)
        env.gain.setValueAtTime(0.0001, ct)
        env.gain.linearRampToValueAtTime(0.24 * lv, ct + 0.004)
        env.gain.exponentialRampToValueAtTime(0.0001, ct + 0.062)
        osc.connect(env)
        env.connect(dest)
        osc.start(ct)
        osc.stop(ct + 0.075)
        autoDisconnectOnEnd(osc, [osc, env])
      }
      return undefined
    }

    case 'announce': {
      // 广播底噪 + 经典叮咚双音
      if (lv <= 0.001) return undefined
      const noise = ctx.createBufferSource()
      noise.buffer = bank.pink
      noise.loop = true
      const bp = ctx.createBiquadFilter()
      bp.type = 'bandpass'
      bp.frequency.value = 1400
      bp.Q.value = 1.4
      const nEnv = ctx.createGain()
      nEnv.gain.setValueAtTime(0.0001, t)
      nEnv.gain.linearRampToValueAtTime(0.06 * lv, t + 0.04)
      nEnv.gain.setValueAtTime(0.05 * lv, t + 0.9)
      nEnv.gain.exponentialRampToValueAtTime(0.0001, t + 1.15)
      noise.connect(bp)
      bp.connect(nEnv)
      nEnv.connect(dest)
      noise.start(t, rnd())
      noise.stop(t + 1.2)
      autoDisconnectOnEnd(noise, [noise, bp, nEnv])

      const dingDong: readonly [number, number][] = [
        [0.06, 659.25],
        [0.34, 523.25],
      ]
      for (const [dt, hz] of dingDong) {
        const ct = t + dt
        const o1 = ctx.createOscillator()
        const o2 = ctx.createOscillator()
        const g1 = ctx.createGain()
        const g2 = ctx.createGain()
        o1.type = 'sine'
        o1.frequency.setValueAtTime(hz, ct)
        o2.type = 'triangle'
        o2.frequency.setValueAtTime(hz * 2, ct)

        g1.gain.setValueAtTime(0.0001, ct)
        g1.gain.linearRampToValueAtTime(0.24 * lv, ct + 0.008)
        g1.gain.exponentialRampToValueAtTime(0.0001, ct + 0.45)

        g2.gain.setValueAtTime(0.0001, ct)
        g2.gain.linearRampToValueAtTime(0.06 * lv, ct + 0.006)
        g2.gain.exponentialRampToValueAtTime(0.0001, ct + 0.24)

        o1.connect(g1)
        g1.connect(dest)
        o2.connect(g2)
        g2.connect(dest)
        o1.start(ct)
        o1.stop(ct + 0.48)
        o2.start(ct)
        o2.stop(ct + 0.28)
        autoDisconnectOnEnd(o1, [o1, o2, g1, g2])
      }
      return undefined
    }

    case 'music-box': {
      // 游乐设施八音盒短乐句
      if (lv <= 0.001) return undefined
      const phrase = [77, 81, 84, 81, 79, 77] as const
      for (let i = 0; i < phrase.length; i++) {
        const midi = phrase[i]
        if (midi !== undefined) {
          playNote(ctx, dest, 'musicbox', t + i * 0.24, midi, Math.min(1, lv * 0.78), 0.34)
        }
      }
      return undefined
    }

    default: {
      const _exhaustive: never = kind
      return _exhaustive
    }
  }
}
