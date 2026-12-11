/**
 * 合成的几样民乐音色：古筝/琵琶拨弦、竹笛、低音、木鱼、堂鼓、板、碰铃、笙。
 * 每个音现建现拆，到点 stop，节点自己回收。频率单位 Hz，时间是 AudioContext 秒。
 */
import type {Out} from './out'

export const midi = (n: number) => 440 * 2 ** ((n - 69) / 12)

function env(g: AudioParam, t: number, peak: number, attack: number, decay: number): void {
  g.setValueAtTime(0.0001, t)
  g.exponentialRampToValueAtTime(Math.max(0.0002, peak), t + attack)
  g.exponentialRampToValueAtTime(0.0001, t + attack + decay)
}

function osc(o: Out, type: OscillatorType, f: number): OscillatorNode {
  const x = o.ctx.createOscillator()
  x.type = type
  x.frequency.value = f
  return x
}

function noise(o: Out, t: number, dur: number): AudioBufferSourceNode {
  const n = o.ctx.createBufferSource()
  n.buffer = o.noise
  n.loop = true
  n.start(t, Math.random() * 1.2) // rng:audio
  n.stop(t + dur)
  return n
}

/** 拨弦：起音略高一点再落到音上（古筝按弦的味道），亮度随时间收 */
export function pluck(o: Out, bus: AudioNode, t: number, f: number, v: number, decay = 1.6, bright = 1): void {
  const c = o.ctx
  const g = c.createGain()
  const lp = c.createBiquadFilter()
  lp.type = 'lowpass'
  lp.Q.value = 0.8
  // 弱机只用一支锯齿（亮度靠滤波器给），强机三角 + 锯齿叠一层更圆
  const xs = o.lite ? [osc(o, 'sawtooth', f)] : [osc(o, 'triangle', f), osc(o, 'sawtooth', f)]
  for (const x of xs) {
    x.frequency.setValueAtTime(f * 1.012, t)
    x.frequency.exponentialRampToValueAtTime(f, t + 0.045)
  }
  if (o.lite) {
    const bg = c.createGain()
    bg.gain.value = 0.8
    xs[0].connect(bg).connect(lp)
  } else {
    xs[0].connect(lp)
    const bg = c.createGain()
    bg.gain.value = 0.2 * bright
    xs[1].detune.value = 5
    xs[1].connect(bg).connect(lp)
  }
  lp.connect(g).connect(bus)
  lp.frequency.setValueAtTime(Math.min(9000, f * (o.lite ? 5 : 8) * bright + 900), t)
  lp.frequency.exponentialRampToValueAtTime(Math.max(260, f * 1.4), t + decay * 0.55)
  env(g.gain, t, v, 0.004, decay)
  const end = t + decay + 0.05
  for (const x of xs) {
    x.start(t)
    x.stop(end)
  }
}

/** 竹笛：正弦为主，带一点三角波的边，起音一口气声，拉长了加颤音；from 给上一个音就滑过去 */
export function flute(o: Out, bus: AudioNode, t: number, f: number, dur: number, v: number, from?: number): void {
  const c = o.ctx
  const g = c.createGain()
  const a = osc(o, 'sine', f)
  const h = osc(o, 'triangle', f * 2)
  const hg = c.createGain()
  hg.gain.value = 0.07
  const vib = osc(o, 'sine', 5.4)
  const vg = c.createGain()
  vg.gain.setValueAtTime(0, t)
  vg.gain.linearRampToValueAtTime(dur > 0.3 ? f * 0.007 : 0, t + Math.min(0.4, dur * 0.7))
  vib.connect(vg)
  vg.connect(a.frequency)
  const f0 = from ?? f * 0.985
  a.frequency.setValueAtTime(f0, t)
  a.frequency.exponentialRampToValueAtTime(f, t + (from ? 0.07 : 0.035))
  h.frequency.setValueAtTime(f0 * 2, t)
  h.frequency.exponentialRampToValueAtTime(f * 2, t + (from ? 0.07 : 0.035))
  a.connect(g)
  h.connect(hg).connect(g)
  g.connect(bus)
  const rel = 0.16
  g.gain.setValueAtTime(0.0001, t)
  g.gain.exponentialRampToValueAtTime(v, t + 0.05)
  g.gain.setValueAtTime(v * 0.9, t + Math.max(0.06, dur))
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur + rel)
  // 气声
  const n = noise(o, t, dur + rel)
  const bp = c.createBiquadFilter()
  bp.type = 'bandpass'
  bp.frequency.value = Math.min(9000, f * 2.4)
  bp.Q.value = 1.4
  const ng = c.createGain()
  ng.gain.setValueAtTime(0.0001, t)
  ng.gain.exponentialRampToValueAtTime(v * 0.3, t + 0.02)
  ng.gain.exponentialRampToValueAtTime(v * 0.035, t + 0.14)
  ng.gain.setValueAtTime(v * 0.035, t + Math.max(0.15, dur))
  ng.gain.exponentialRampToValueAtTime(0.0001, t + dur + rel)
  n.connect(bp).connect(ng).connect(bus)
  const end = t + dur + rel + 0.02
  for (const x of [a, h, vib]) {
    x.start(t)
    x.stop(end)
  }
}

export function bass(o: Out, bus: AudioNode, t: number, f: number, v: number, dur = 0.7): void {
  const g = o.ctx.createGain()
  const a = osc(o, 'sine', f)
  const b = osc(o, 'triangle', f * 2)
  const bg = o.ctx.createGain()
  bg.gain.value = 0.12
  a.connect(g)
  b.connect(bg).connect(g)
  g.connect(bus)
  env(g.gain, t, v, 0.012, dur)
  for (const x of [a, b]) {
    x.start(t)
    x.stop(t + dur + 0.05)
  }
}

/** 木鱼：短促的空心一下 */
export function block(o: Out, bus: AudioNode, t: number, f: number, v: number): void {
  const g = o.ctx.createGain()
  const a = osc(o, 'sine', f)
  a.frequency.setValueAtTime(f * 1.18, t)
  a.frequency.exponentialRampToValueAtTime(f, t + 0.012)
  a.connect(g).connect(bus)
  env(g.gain, t, v, 0.002, 0.08)
  a.start(t)
  a.stop(t + 0.1)
  const n = noise(o, t, 0.03)
  const hp = o.ctx.createBiquadFilter()
  hp.type = 'highpass'
  hp.frequency.value = 2400
  const ng = o.ctx.createGain()
  env(ng.gain, t, v * 0.35, 0.001, 0.018)
  n.connect(hp).connect(ng).connect(bus)
}

/** 堂鼓：音高往下掉的一声闷响 */
export function drum(o: Out, bus: AudioNode, t: number, v: number, f = 130): void {
  const g = o.ctx.createGain()
  const a = osc(o, 'sine', f)
  a.frequency.setValueAtTime(f, t)
  a.frequency.exponentialRampToValueAtTime(f * 0.46, t + 0.18)
  a.connect(g).connect(bus)
  env(g.gain, t, v, 0.004, 0.42)
  a.start(t)
  a.stop(t + 0.5)
  const n = noise(o, t, 0.1)
  const lp = o.ctx.createBiquadFilter()
  lp.type = 'lowpass'
  lp.frequency.value = 520
  const ng = o.ctx.createGain()
  env(ng.gain, t, v * 0.5, 0.002, 0.07)
  n.connect(lp).connect(ng).connect(bus)
}

/** 板 / 小鼓边：脆的一下 */
export function tick(o: Out, bus: AudioNode, t: number, v: number, f = 2300): void {
  const n = noise(o, t, 0.07)
  const bp = o.ctx.createBiquadFilter()
  bp.type = 'bandpass'
  bp.frequency.value = f
  bp.Q.value = 2.2
  const g = o.ctx.createGain()
  env(g.gain, t, v, 0.001, 0.05)
  n.connect(bp).connect(g).connect(bus)
}

/** 碰铃：几个不成倍数的泛音，长尾巴 */
export function bell(o: Out, bus: AudioNode, t: number, f: number, v: number, decay = 2.2): void {
  const parts: [number, number, number][] = [
    [1, 1, 1],
    [2.41, 0.45, 0.6],
    [3.93, 0.22, 0.38],
    [5.62, 0.1, 0.24],
  ]
  for (const [m, a, d] of parts) {
    const g = o.ctx.createGain()
    const x = osc(o, 'sine', f * m)
    x.connect(g).connect(bus)
    env(g.gain, t, v * a, 0.002, decay * d)
    x.start(t)
    x.stop(t + decay * d + 0.05)
  }
}

/** 笙：几支微微走调的锯齿叠在一起，慢起慢收 */
export function pad(o: Out, bus: AudioNode, t: number, fs: readonly number[], dur: number, v: number): void {
  const c = o.ctx
  const g = c.createGain()
  const lp = c.createBiquadFilter()
  lp.type = 'lowpass'
  lp.frequency.value = 1300
  lp.Q.value = 0.4
  lp.connect(g).connect(bus)
  g.gain.setValueAtTime(0.0001, t)
  g.gain.exponentialRampToValueAtTime(v, t + Math.min(0.9, dur * 0.4))
  g.gain.setValueAtTime(v, t + dur * 0.7)
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur + 1.1)
  const end = t + dur + 1.2
  for (const f of fs)
    for (const cents of o.lite ? [0] : [-6, 6]) {
      const x = osc(o, 'sawtooth', f)
      x.detune.value = cents
      x.connect(lp)
      x.start(t)
      x.stop(end)
    }
}

/** 门轴“吱呀”：低频锯齿时紧时松地擦，过一道窄带通 */
export function creak(o: Out, bus: AudioNode, t: number, f: number, dur: number, v: number): void {
  const c = o.ctx
  const x = osc(o, 'sawtooth', f)
  const n = 24
  const fs = new Float32Array(n)
  const gs = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    const k = i / (n - 1)
    fs[i] = f * (1 + 0.5 * k + (Math.random() - 0.5) * 0.18) // rng:audio
    gs[i] = v * Math.sin(Math.PI * Math.min(1, k * 1.25)) * (0.45 + Math.random() * 0.55) // rng:audio
  }
  x.frequency.setValueCurveAtTime(fs, t, dur)
  const bp = c.createBiquadFilter()
  bp.type = 'bandpass'
  bp.frequency.value = 1250
  bp.Q.value = 3.5
  const g = c.createGain()
  g.gain.setValueAtTime(0, t)
  g.gain.setValueCurveAtTime(gs, t + 0.001, dur)
  x.connect(bp).connect(g).connect(bus)
  x.start(t)
  x.stop(t + dur + 0.05)
}

/** 一段噪声扫频：翻纸、衣袂、风 */
export function swish(o: Out, bus: AudioNode, t: number, dur: number, f0: number, f1: number, v: number): void {
  const n = noise(o, t, dur + 0.05)
  const bp = o.ctx.createBiquadFilter()
  bp.type = 'bandpass'
  bp.Q.value = 1.1
  bp.frequency.setValueAtTime(f0, t)
  bp.frequency.exponentialRampToValueAtTime(f1, t + dur)
  const g = o.ctx.createGain()
  g.gain.setValueAtTime(0.0001, t)
  g.gain.exponentialRampToValueAtTime(v, t + dur * 0.3)
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur)
  n.connect(bp).connect(g).connect(bus)
}
