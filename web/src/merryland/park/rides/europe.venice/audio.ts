/**
 * 威尼斯商店（europe.venice）程序化巴洛克音景引擎（零外部音频文件）。
 *
 * 羽管键琴 + 曼陀林 6/8 船歌氛围、玻璃琴换面具琶音、熔炉吹气持续声、四档揭幕音效。
 * 非浏览器环境（Node 单测 / SSR）安全降级为空实现；wake() 须在用户手势后调用。
 * 氛围调度用 setInterval 前瞻排程（音频专用，不是渲染循环），dispose() 全部收束。
 * 借主城共享 AudioContext（不新建、不关闭），经 park-out 总线出声：跟主城总音量 / 静音走，切后台随共享 ctx 一起停。
 */
import { existingCityAudio } from '../../../../city-audio.ts'
import { parkSfxOut } from '../../audio/park-out.ts'

export type VeniceAudioRarity = 'R' | 'SR' | 'SSR' | 'UR'
export type VeniceStrikeGrade = 'normal' | 'good' | 'perfect'

export interface VeniceAudio {
  /** 用户手势后懒创建 / resume AudioContext。 */
  wake(): void
  setMuted(muted: boolean): void
  isMuted(): boolean
  /** 进店 / 工坊氛围；离开平滑淡出。night ≥ 0.45 换夜曲进行。 */
  setAmbience(active: boolean, night: number): void
  playMaskChime(index: number, isGold: boolean): void
  /** 熔炉吹气持续声：暖低频炉火 + 随 heat01 上升的玻璃共振泛音；松手即停。 */
  setBlowHeat(active: boolean, heat01: number): void
  playStrike(grade: VeniceStrikeGrade): void
  playReveal(rarity: VeniceAudioRarity): void
  playCoin(): void
  playCraft(): void
  dispose(): void
}

const midiHz = (m: number): number => 440 * Math.pow(2, (m - 69) / 12)

const pageHidden = (): boolean => typeof document !== 'undefined' && Boolean(document.hidden)

function audioCtor(): typeof AudioContext | null {
  if (typeof window === 'undefined') return null
  const w = window as Window & { webkitAudioContext?: typeof AudioContext }
  return window.AudioContext ?? w.webkitAudioContext ?? null
}

/** 单音排程：拨弦包络，播完自断。 */
function tone(
  ac: BaseAudioContext,
  out: AudioNode,
  t: number,
  freq: number,
  dur: number,
  peak: number,
  type: OscillatorType = 'sine',
  attack = 0.006,
  freqEnd?: number,
): void {
  const osc = ac.createOscillator()
  const g = ac.createGain()
  osc.type = type
  osc.frequency.setValueAtTime(Math.max(30, freq), t)
  if (freqEnd !== undefined) osc.frequency.exponentialRampToValueAtTime(Math.max(30, freqEnd), t + dur)
  g.gain.setValueAtTime(0.0001, t)
  g.gain.linearRampToValueAtTime(Math.max(0.0002, peak), t + Math.min(attack, dur * 0.4))
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur)
  osc.connect(g)
  g.connect(out)
  osc.onended = () => {
    try { osc.disconnect() } catch { /* noop */ }
    try { g.disconnect() } catch { /* noop */ }
  }
  osc.start(t)
  osc.stop(t + dur + 0.02)
}

/** 羽管键琴拨弦：锯齿波过低通，极细拨弦包络。 */
function pluck(
  ac: BaseAudioContext,
  out: AudioNode,
  t: number,
  midi: number,
  dur: number,
  peak: number,
  cutoff = 1800,
): void {
  const osc = ac.createOscillator()
  const flt = ac.createBiquadFilter()
  const g = ac.createGain()
  osc.type = 'sawtooth'
  osc.frequency.setValueAtTime(midiHz(midi), t)
  flt.type = 'lowpass'
  flt.frequency.setValueAtTime(cutoff, t)
  flt.frequency.exponentialRampToValueAtTime(Math.max(200, cutoff * 0.35), t + dur)
  flt.Q.value = 0.7
  g.gain.setValueAtTime(0.0001, t)
  g.gain.linearRampToValueAtTime(peak, t + 0.004)
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur)
  osc.connect(flt)
  flt.connect(g)
  g.connect(out)
  osc.onended = () => {
    try { osc.disconnect() } catch { /* noop */ }
    try { flt.disconnect() } catch { /* noop */ }
    try { g.disconnect() } catch { /* noop */ }
  }
  osc.start(t)
  osc.stop(t + dur + 0.02)
}

/** 曼陀林 tremolo：同音两连拨。 */
function mandolin(ac: BaseAudioContext, out: AudioNode, t: number, midi: number, peak: number): void {
  pluck(ac, out, t, midi, 0.3, peak, 2400)
  pluck(ac, out, t + 0.055, midi, 0.26, peak * 0.7, 2200)
}

function chime(ac: BaseAudioContext, out: AudioNode, t: number, midi: number, dur: number, peak: number): void {
  const f = midiHz(midi)
  tone(ac, out, t, f, dur, peak, 'sine', 0.003)
  tone(ac, out, t, f * 2.76, dur * 0.5, peak * 0.35, 'sine', 0.002)
}

const noopAudio = (): VeniceAudio => {
  let muted = false
  return {
    wake() {},
    setMuted(m) { muted = m },
    isMuted: () => muted,
    setAmbience() {},
    playMaskChime() {},
    setBlowHeat() {},
    playStrike() {},
    playReveal() {},
    playCoin() {},
    playCraft() {},
    dispose() {},
  }
}

// 6/8 船歌和弦进行（midi 根音 + 琶音音级）：日景 F 大调明朗，夜景 d 小调温柔
const DAY_PROG: readonly (readonly number[])[] = [
  [53, 57, 60, 65], // F
  [48, 55, 60, 64], // C
  [50, 57, 62, 65], // Dm
  [46, 53, 58, 62], // Bb
  [53, 57, 60, 65], // F
  [45, 52, 57, 61], // A7
  [50, 57, 62, 65], // Dm
  [48, 55, 60, 64], // C
]
const NIGHT_PROG: readonly (readonly number[])[] = [
  [50, 57, 62, 65], // Dm
  [46, 53, 58, 62], // Bb
  [43, 50, 55, 58], // Gm
  [45, 52, 57, 61], // A7
  [50, 57, 62, 65], // Dm
  [46, 53, 58, 62], // Bb
  [45, 52, 57, 61], // A7
  [50, 57, 62, 69], // Dm(add6)
]
// 每小节 6 个八分音符的琶音索引（0=根音低八度贝斯位）
const ARP = [1, 2, 3, 2, 3, 2] as const

interface BlowNodes {
  hum: OscillatorNode
  humGain: GainNode
  glass: OscillatorNode
  glass2: OscillatorNode
  glassGain: GainNode
}

export function createVeniceAudio(): VeniceAudio {
  const Ctor = audioCtor()
  if (!Ctor) return noopAudio()

  let ac: AudioContext | null = null
  let master: GainNode | null = null
  let ambGain: GainNode | null = null
  let muted = false
  let disposed = false
  let ambActive = false
  let night = 0
  let timer: ReturnType<typeof setInterval> | null = null
  let nextTime = 0
  let step = 0
  let blow: BlowNodes | null = null

  const wake = (): void => {
    if (disposed) return
    const shared = existingCityAudio()
    if (!shared) return
    if (ac !== shared) {
      master?.disconnect()
      ac = shared
      master = ac.createGain()
      master.gain.value = muted ? 0 : 0.9
      master.connect(parkSfxOut(ac))
      ambGain = ac.createGain()
      ambGain.gain.value = ambActive ? 1 : 0.0001
      ambGain.connect(master)
    }
    if (ac.state === 'suspended' && !pageHidden()) void ac.resume().catch(() => {})
  }

  const stopAmbTimer = (): void => {
    if (timer !== null) {
      clearInterval(timer)
      timer = null
    }
  }

  const scheduleAmbience = (): void => {
    if (!ac || !ambGain || !ambActive || disposed || pageHidden()) return
    // 后台节流 / ctx 挂起后回来：不补排落下的拍子，从现在接着走
    if (nextTime < ac.currentTime + 0.02) nextTime = ac.currentTime + 0.05
    const eighth = night >= 0.45 ? 0.28 : 0.24
    const prog = night >= 0.45 ? NIGHT_PROG : DAY_PROG
    const cutoff = night >= 0.45 ? 1300 : 1800
    while (nextTime < ac.currentTime + 0.45) {
      const bar = Math.floor(step / 6) % prog.length
      const beat = step % 6
      const chord = prog[bar]!
      if (beat === 0) {
        // 曼陀林低音根音
        mandolin(ac, ambGain, nextTime, chord[0]! - 12, 0.035)
      } else if (beat === 3) {
        mandolin(ac, ambGain, nextTime, chord[0]! - 5, 0.028)
      }
      // 羽管键琴琶音（极轻）
      pluck(ac, ambGain, nextTime, chord[ARP[beat]!]! + 12, eighth * 1.9, 0.025, cutoff)
      if (night >= 0.45 && beat === 5 && bar % 2 === 1) {
        chime(ac, ambGain, nextTime, chord[3]! + 24, 0.9, 0.012)
      }
      nextTime += eighth
      step += 1
    }
  }

  const stopBlow = (fade: number): void => {
    if (!ac || !blow) return
    const b = blow
    blow = null
    const t = ac.currentTime
    b.humGain.gain.setTargetAtTime(0.0001, t, fade / 3)
    b.glassGain.gain.setTargetAtTime(0.0001, t, fade / 3)
    b.hum.stop(t + fade + 0.1)
    b.glass.stop(t + fade + 0.1)
    b.glass2.stop(t + fade + 0.1)
    b.hum.onended = () => {
      try { b.hum.disconnect() } catch { /* noop */ }
      try { b.humGain.disconnect() } catch { /* noop */ }
      try { b.glass.disconnect() } catch { /* noop */ }
      try { b.glass2.disconnect() } catch { /* noop */ }
      try { b.glassGain.disconnect() } catch { /* noop */ }
    }
  }

  const bus = (): { a: AudioContext; out: GainNode } | null =>
    ac && master && !disposed && !muted ? { a: ac, out: master } : null

  return {
    wake,

    setMuted(m) {
      muted = m
      if (ac && master) master.gain.setTargetAtTime(m ? 0 : 0.9, ac.currentTime, 0.03)
    },

    isMuted: () => muted,

    setAmbience(active, n) {
      if (disposed) return
      night = Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0
      if (active === ambActive) return
      ambActive = active
      if (!ac) wake()
      if (!ac || !ambGain) return
      const t = ac.currentTime
      if (active) {
        ambGain.gain.cancelScheduledValues(t)
        ambGain.gain.setValueAtTime(Math.max(0.0001, ambGain.gain.value), t)
        ambGain.gain.linearRampToValueAtTime(1, t + 1.2)
        nextTime = t + 0.1
        step = 0
        stopAmbTimer()
        timer = setInterval(scheduleAmbience, 120)
        scheduleAmbience()
      } else {
        stopAmbTimer()
        ambGain.gain.cancelScheduledValues(t)
        ambGain.gain.setValueAtTime(Math.max(0.0001, ambGain.gain.value), t)
        ambGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.8)
      }
    },

    playMaskChime(index, isGold) {
      const b = bus()
      if (!b) return
      const { a, out } = b
      const t = a.currentTime + 0.01
      const base = 76 + (((index % 4) + 4) % 4) * 2
      const notes = isGold ? [base, base + 4, base + 7, base + 12] : [base, base + 4, base + 7]
      for (const [i, m] of notes.entries()) {
        chime(a, out, t + i * 0.07, m, 0.55, 0.11)
      }
      if (isGold) {
        tone(a, out, t + 0.28, midiHz(base + 16), 0.7, 0.06, 'sine', 0.01)
        tone(a, out, t + 0.28, midiHz(base + 19), 0.7, 0.05, 'sine', 0.01)
      }
    },

    setBlowHeat(active, heat01) {
      if (disposed) return
      const h = Number.isFinite(heat01) ? Math.min(1, Math.max(0, heat01)) : 0
      if (!active) {
        stopBlow(0.12)
        return
      }
      if (!ac || !master) wake()
      if (!ac || !master) return
      const t = ac.currentTime
      if (!blow) {
        const hum = ac.createOscillator()
        const humGain = ac.createGain()
        hum.type = 'sine'
        hum.frequency.value = 52
        humGain.gain.value = 0.0001
        hum.connect(humGain)
        humGain.connect(master)
        const glass = ac.createOscillator()
        const glass2 = ac.createOscillator()
        const glassGain = ac.createGain()
        glass.type = 'sine'
        glass2.type = 'sine'
        glassGain.gain.value = 0.0001
        glass.connect(glassGain)
        glass2.connect(glassGain)
        glassGain.connect(master)
        hum.start(t)
        glass.start(t)
        glass2.start(t)
        blow = { hum, humGain, glass, glass2, glassGain }
      }
      blow.humGain.gain.setTargetAtTime(0.045 + h * 0.02, t, 0.08)
      blow.hum.frequency.setTargetAtTime(52 + h * 14, t, 0.1)
      const gf = 880 + h * 1500
      blow.glass.frequency.setTargetAtTime(gf, t, 0.06)
      blow.glass2.frequency.setTargetAtTime(gf * 2.02, t, 0.06)
      blow.glassGain.gain.setTargetAtTime(0.006 + h * 0.03, t, 0.08)
    },

    playStrike(grade) {
      const b = bus()
      if (!b) return
      const { a, out } = b
      const t = a.currentTime + 0.01
      if (grade === 'normal') {
        chime(a, out, t, 81, 0.35, 0.14)
      } else if (grade === 'good') {
        chime(a, out, t, 84, 0.45, 0.15)
        chime(a, out, t + 0.06, 88, 0.5, 0.12)
      } else {
        for (const [i, m] of [72, 76, 79, 84, 88].entries()) {
          chime(a, out, t + i * 0.04, m, 0.8, 0.15)
        }
        tone(a, out, t, midiHz(60), 0.6, 0.1, 'triangle', 0.01)
        tone(a, out, t + 0.1, 2400, 0.35, 0.05, 'sine', 0.005, 4200)
      }
    },

    playReveal(rarity) {
      const b = bus()
      if (!b) return
      const { a, out } = b
      const t = a.currentTime + 0.01
      if (rarity === 'R') {
        for (const [i, m] of [60, 64, 67].entries()) {
          tone(a, out, t + i * 0.05, midiHz(m), 0.8, 0.13, 'triangle', 0.02)
        }
      } else if (rarity === 'SR') {
        for (const [i, m] of [62, 66, 69, 74, 78, 81].entries()) {
          pluck(a, out, t + i * 0.07, m, 0.7, 0.13, 2600)
        }
      } else if (rarity === 'SSR') {
        for (const m of [55, 62, 67, 71]) {
          tone(a, out, t, midiHz(m), 1.1, 0.11, 'sawtooth', 0.05)
          tone(a, out, t, midiHz(m) * 1.005, 1.1, 0.06, 'triangle', 0.05)
        }
        for (let i = 0; i < 6; i++) {
          chime(a, out, t + 0.3 + i * 0.08, 88 + (i % 3) * 4, 0.6, 0.09)
        }
      } else {
        // UR：管风琴圣歌大七和弦 + 十二声星尘风铃余韵
        for (const m of [48, 55, 60, 64, 67, 71]) {
          tone(a, out, t, midiHz(m), 2.4, 0.09, 'sawtooth', 0.35)
          tone(a, out, t, midiHz(m) * 2, 2.4, 0.045, 'sine', 0.4)
        }
        const dust = [84, 88, 91, 93, 96, 98, 100, 103, 105, 108, 110, 112]
        for (const [i, m] of dust.entries()) {
          chime(a, out, t + 0.5 + i * 0.11, m, 0.9, 0.07)
        }
      }
    },

    playCoin() {
      const b = bus()
      if (!b) return
      const { a, out } = b
      const t = a.currentTime + 0.01
      tone(a, out, t, 1568, 0.12, 0.12, 'sine', 0.002)
      tone(a, out, t + 0.06, 2093, 0.22, 0.1, 'sine', 0.002)
    },

    playCraft() {
      const b = bus()
      if (!b) return
      const { a, out } = b
      const t = a.currentTime + 0.01
      for (let i = 0; i < 3; i++) {
        tone(a, out, t + i * 0.09, 2600 - i * 300, 0.04, 0.07, 'square', 0.001, 1400)
      }
      chime(a, out, t + 0.3, 79, 0.9, 0.1)
      chime(a, out, t + 0.38, 86, 0.9, 0.08)
    },

    dispose() {
      if (disposed) return
      disposed = true
      stopAmbTimer()
      stopBlow(0.05)
      ambActive = false
      if (ac && master) {
        // 共享 AudioContext 不关：本店总推子 40 ms 淡出后断开
        const m = master
        m.gain.setTargetAtTime(0, ac.currentTime, 0.04)
        setTimeout(() => m.disconnect(), 250)
      }
      ac = null
      master = null
      ambGain = null
    },
  }
}