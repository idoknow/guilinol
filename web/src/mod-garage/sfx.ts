/**
 * 桂火改装的程序化音效（改装台装件、炸街连击 / 断连 / 结算）。全部现场合成，不加音频文件。
 * 借城市共用的 AudioContext（`city-audio.ts`），没有或被浏览器挂起就安静跳过；音量跟总音量设置走。
 */
import {existingCityAudio, resumeCityAudio} from '../city-audio'
import {masterVolume} from '../walk/ride-sound-pref'

let out: {ctx: AudioContext; bus: GainNode} | null = null
let noise: AudioBuffer | null = null

function bus(): {ctx: AudioContext; bus: GainNode} | null {
  const ctx = existingCityAudio()
  if (!ctx) return null
  if (ctx.state === 'suspended') void resumeCityAudio(ctx)
  if (!out || out.ctx !== ctx) {
    const comp = ctx.createDynamicsCompressor()
    comp.threshold.value = -14
    comp.ratio.value = 5
    const gain = ctx.createGain()
    gain.connect(comp)
    comp.connect(ctx.destination)
    out = {ctx, bus: gain}
    noise = null
  }
  out.bus.gain.value = 0.55 * masterVolume()
  return out.bus.gain.value > 0 ? out : null
}

function noiseBuf(ctx: AudioContext): AudioBuffer {
  if (noise) return noise
  const buf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 0.6), ctx.sampleRate)
  const d = buf.getChannelData(0)
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1 // rng:audio
  noise = buf
  return buf
}

/** 一个带包络的振荡器音。 */
function tone(
  o: {ctx: AudioContext; bus: GainNode},
  type: OscillatorType,
  f0: number,
  f1: number,
  at: number,
  dur: number,
  peak: number,
  lowpass = 0,
): void {
  const {ctx} = o
  const osc = ctx.createOscillator()
  osc.type = type
  osc.frequency.setValueAtTime(f0, at)
  if (f1 !== f0) osc.frequency.exponentialRampToValueAtTime(f1, at + dur)
  const g = ctx.createGain()
  g.gain.setValueAtTime(0.0001, at)
  g.gain.exponentialRampToValueAtTime(peak, at + 0.008)
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur)
  let tail: AudioNode = g
  osc.connect(g)
  if (lowpass > 0) {
    const lp = ctx.createBiquadFilter()
    lp.type = 'lowpass'
    lp.frequency.value = lowpass
    g.connect(lp)
    tail = lp
  }
  tail.connect(o.bus)
  osc.start(at)
  osc.stop(at + dur + 0.02)
  osc.onended = () => tail.disconnect()
}

/** 一段滤波噪声（气动扳手、轮胎、烟）。`pulseHz` > 0 时按方波断续（扳手的「哒哒哒」）。 */
function hiss(
  o: {ctx: AudioContext; bus: GainNode},
  at: number,
  dur: number,
  freq: number,
  q: number,
  peak: number,
  pulseHz = 0,
): void {
  const {ctx} = o
  const src = ctx.createBufferSource()
  src.buffer = noiseBuf(ctx)
  // 噪声缓冲只有 0.6 s，长的（烧胎 1.5 s）要循环，结尾由 stop 截
  src.loop = true
  const bp = ctx.createBiquadFilter()
  bp.type = 'bandpass'
  bp.frequency.value = freq
  bp.Q.value = q
  const g = ctx.createGain()
  g.gain.setValueAtTime(0.0001, at)
  if (pulseHz > 0) {
    const n = Math.max(2, Math.round(dur * pulseHz))
    for (let i = 0; i < n; i++) {
      const t = at + i / pulseHz
      g.gain.setValueAtTime(peak, t)
      g.gain.setValueAtTime(peak * 0.12, t + 0.45 / pulseHz)
    }
    g.gain.setValueAtTime(peak * 0.12, at + dur)
    g.gain.exponentialRampToValueAtTime(0.0001, at + dur + 0.03)
  } else {
    g.gain.exponentialRampToValueAtTime(peak, at + 0.01)
    g.gain.exponentialRampToValueAtTime(0.0001, at + dur)
  }
  src.connect(bp)
  bp.connect(g)
  g.connect(o.bus)
  src.start(at)
  src.stop(at + dur + 0.05)
  src.onended = () => g.disconnect()
}

const semi = (n: number) => 2 ** (n / 12)
/** 大调五声音阶：连击一级升一格，听起来一直往上走不刺耳。 */
const PENTA = [0, 2, 4, 7, 9]
const pentaStep = (i: number) => PENTA[i % 5] + 12 * Math.floor(i / 5)

/** 改装台装上一件：气动扳手「哒哒哒」+ 金属落定 + 一声叮（`step` 连着装越装越高）。卸件 `down` 走降调。 */
export function playWrench(step: number, down = false): void {
  const o = bus()
  if (!o) return
  const t = o.ctx.currentTime + 0.01
  hiss(o, t, 0.2, 2100, 1.4, 0.5, 42)
  tone(o, 'sine', 150, 62, t + 0.2, 0.12, 0.6)
  const f = down ? 660 * semi(-5) : 660 * semi(pentaStep(Math.min(step, 9)))
  tone(o, 'triangle', f, f, t + 0.23, 0.42, 0.32)
  tone(o, 'sine', f * 2, f * 2, t + 0.23, 0.22, 0.12)
}

/** 升档盖章：一记重鼓 + 向上的大三和弦。 */
export function playTierUp(): void {
  const o = bus()
  if (!o) return
  const t = o.ctx.currentTime + 0.34
  tone(o, 'sine', 110, 40, t, 0.35, 0.9)
  hiss(o, t, 0.18, 900, 0.8, 0.35)
  for (const [i, n] of [0, 4, 7, 12].entries())
    tone(o, 'sawtooth', 330 * semi(n), 330 * semi(n), t + i * 0.045, 0.9, 0.12, 1800)
}

/** 炸街连击：每一招一声，连击越高音越高、越亮。 */
export function playTrick(combo: number, big: boolean): void {
  const o = bus()
  if (!o) return
  const t = o.ctx.currentTime + 0.005
  const f = 520 * semi(pentaStep(Math.min(combo, 14)))
  tone(o, 'square', f, f, t, big ? 0.28 : 0.16, big ? 0.13 : 0.09, 2600)
  tone(o, 'triangle', f * 1.5, f * 1.5, t + 0.05, big ? 0.32 : 0.18, 0.1)
  if (big) tone(o, 'sine', 90, 45, t, 0.25, 0.6)
}

/** 断连：一声闷响往下掉。 */
export function playBust(): void {
  const o = bus()
  if (!o) return
  const t = o.ctx.currentTime + 0.005
  tone(o, 'sawtooth', 220, 70, t, 0.4, 0.22, 900)
  hiss(o, t, 0.25, 400, 0.7, 0.3)
}

/** 炸街开场 / 结算：三声倒数或一串落定。 */
export function playCount(final: boolean): void {
  const o = bus()
  if (!o) return
  const t = o.ctx.currentTime + 0.005
  const f = final ? 880 : 440
  tone(o, 'square', f, f, t, final ? 0.5 : 0.14, 0.14, 2400)
}

export function playFinale(tierIndex: number): void {
  const o = bus()
  if (!o) return
  const t = o.ctx.currentTime + 0.02
  tone(o, 'sine', 100, 38, t, 0.5, 0.9)
  const notes = [0, 4, 7, 12, 16].slice(0, 2 + Math.min(3, tierIndex))
  for (const [i, n] of notes.entries()) tone(o, 'sawtooth', 262 * semi(n), 262 * semi(n), t + 0.08 * i, 1.1, 0.11, 2000)
}

/** 连击入账：两声清脆的「叮——铃」，连击越长越高。 */
export function playBank(combo: number): void {
  const o = bus()
  if (!o) return
  const t = o.ctx.currentTime + 0.005
  const f = 1046 * semi(pentaStep(Math.min(6, Math.floor(combo / 2))))
  tone(o, 'triangle', f, f, t, 0.16, 0.15)
  tone(o, 'triangle', f * semi(7), f * semi(7), t + 0.07, 0.34, 0.13)
  tone(o, 'sine', f * 2, f * 2, t + 0.07, 0.2, 0.05)
}

/** 热点炸开：一阵人群起哄（循环噪声涌起再落、带七赫兹的嘈杂起伏）+ 两声口哨 + 低频鼓。 */
export function playRoar(big: boolean): void {
  const o = bus()
  if (!o) return
  const {ctx} = o
  const t = ctx.currentTime + 0.01
  const dur = big ? 2.4 : 1.6
  const src = ctx.createBufferSource()
  src.buffer = noiseBuf(ctx)
  src.loop = true
  const bp = ctx.createBiquadFilter()
  bp.type = 'bandpass'
  bp.Q.value = 0.8
  bp.frequency.setValueAtTime(480, t)
  bp.frequency.linearRampToValueAtTime(1300, t + 0.35)
  bp.frequency.linearRampToValueAtTime(760, t + dur)
  const g = ctx.createGain()
  g.gain.setValueAtTime(0.0001, t)
  g.gain.exponentialRampToValueAtTime(big ? 0.62 : 0.46, t + 0.28)
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur)
  const lfo = ctx.createOscillator()
  lfo.frequency.value = 7
  const depth = ctx.createGain()
  depth.gain.value = 0.12
  lfo.connect(depth)
  depth.connect(g.gain)
  src.connect(bp)
  bp.connect(g)
  g.connect(o.bus)
  src.start(t)
  lfo.start(t)
  src.stop(t + dur + 0.05)
  lfo.stop(t + dur + 0.05)
  src.onended = () => {
    g.disconnect()
    depth.disconnect()
  }
  tone(o, 'sine', 120, 42, t, 0.4, 0.8)
  for (const [i, at] of [0.18, 0.5].entries()) tone(o, 'sine', 1700 + i * 300, 2700 + i * 200, t + at, 0.22, 0.07)
}

/**
 * 改装台试烧胎（选中烧胎烟时循环演示）：电机尖啸爬升、轮胎原地搓地的尖叫，`holdSec` 后松开弹射的一声闷吼。
 * 和骑行时 `walk/ebike-audio.ts` 的烧胎声同一个思路（电机 92 → 370 Hz、带通噪声、弹射扫频），音量压低一点给展台。
 */
export function playBurnoutRev(holdSec: number): void {
  const o = bus()
  // 太短的一截（中途切进来只剩零点几秒）包络排不开，不放
  if (!o || holdSec < 0.3) return
  const {ctx} = o
  const t = ctx.currentTime + 0.01
  const end = t + holdSec
  const motor = ctx.createOscillator()
  motor.type = 'sawtooth'
  motor.frequency.setValueAtTime(92, t)
  motor.frequency.exponentialRampToValueAtTime(350, t + 0.28)
  motor.frequency.linearRampToValueAtTime(385, end)
  const lp = ctx.createBiquadFilter()
  lp.type = 'lowpass'
  lp.frequency.value = 1900
  const g = ctx.createGain()
  g.gain.setValueAtTime(0.0001, t)
  g.gain.exponentialRampToValueAtTime(0.07, t + 0.12)
  g.gain.setValueAtTime(0.07, end - 0.04)
  g.gain.exponentialRampToValueAtTime(0.0001, end + 0.05)
  motor.connect(lp)
  lp.connect(g)
  g.connect(o.bus)
  motor.start(t)
  motor.stop(end + 0.08)
  motor.onended = () => g.disconnect()
  // 轮胎搓地：高处一条尖叫 + 低处一层沙沙的胶皮声
  hiss(o, t + 0.1, holdSec - 0.1, 2300, 7, 0.09, 13)
  hiss(o, t + 0.05, holdSec - 0.05, 720, 0.9, 0.08)
  // 松开：弹射
  tone(o, 'sawtooth', 170, 540, end, 0.34, 0.09, 1900)
  hiss(o, end, 0.26, 760, 1.1, 0.13)
}
