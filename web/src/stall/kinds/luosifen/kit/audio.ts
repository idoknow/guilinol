import {audioCtor, existingCityAudio, resumeCityAudio} from '../../../../city-audio'

/**
 * 摊位自带的声音：全部 WebAudio 现场合成（白噪声 + 滤波 + 包络），不带音频文件。
 * 接在主城的 AudioContext 上（主城让位时一起静音）；没有主城上下文（本地调试页）才自建一个，dispose 时关掉。
 *
 * 两条常驻底噪：`loop('sizzle')` 滋滋油响、`loop('boil')` 咕嘟滚汤，音量每帧按火力、串数设；
 * 其余是一次性的：`play('flip')`、`play('pour')`……
 */
export type LoopName = 'sizzle' | 'boil'
export type ShotName =
  | 'crackle'
  | 'flare'
  | 'flip'
  | 'fan'
  | 'shake'
  | 'pour'
  | 'ladle'
  | 'clink'
  | 'plop'
  | 'drip'
  | 'bowl'
  | 'stir'

export interface StallAudio {
  /** 设常驻底噪的音量 0..1（平滑过渡）。 */
  loop(name: LoopName, level: number): void
  /** 一次性音效；`gain` 0..1.5、`pitch` 音高倍率。 */
  play(name: ShotName, gain?: number, pitch?: number): void
  dispose(): void
}

const SILENT: StallAudio = {loop() {}, play() {}, dispose() {}}

export function createStallAudio(volume = 0.55): StallAudio {
  let ctx = existingCityAudio()
  let own = false
  if (!ctx) {
    const Ctor = audioCtor()
    if (!Ctor) return SILENT
    try {
      ctx = new Ctor()
      own = true
    } catch {
      return SILENT
    }
  }
  const c = ctx
  const out = c.createGain()
  out.gain.value = volume
  out.connect(c.destination)

  // 2 s 白噪声，所有声音共用
  const noise = c.createBuffer(1, c.sampleRate * 2, c.sampleRate)
  {
    const d = noise.getChannelData(0)
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1 // rng:audio
  }

  const noiseSrc = (loop: boolean): AudioBufferSourceNode => {
    const s = c.createBufferSource()
    s.buffer = noise
    s.loop = loop
    if (loop) s.loopStart = Math.random() * 1.5 // rng:audio
    return s
  }

  // ── 常驻底噪 ──
  const loops = new Map<LoopName, {gain: GainNode; stop: () => void}>()
  const makeLoop = (name: LoopName) => {
    const g = c.createGain()
    g.gain.value = 0
    g.connect(out)
    const src = noiseSrc(true)
    const nodes: AudioNode[] = []
    if (name === 'sizzle') {
      // 油滋滋：高频嘶 + 慢慢起伏
      const hp = c.createBiquadFilter()
      hp.type = 'highpass'
      hp.frequency.value = 2600
      const bp = c.createBiquadFilter()
      bp.type = 'peaking'
      bp.frequency.value = 6200
      bp.gain.value = 6
      const wob = c.createGain()
      wob.gain.value = 0.75
      const lfo = c.createOscillator()
      lfo.frequency.value = 3.1
      const lfoAmt = c.createGain()
      lfoAmt.gain.value = 0.25
      lfo.connect(lfoAmt).connect(wob.gain)
      lfo.start()
      src.connect(hp).connect(bp).connect(wob).connect(g)
      nodes.push(hp, bp, wob, lfo, lfoAmt)
    } else {
      // 滚汤：低沉的水声
      const lp = c.createBiquadFilter()
      lp.type = 'lowpass'
      lp.frequency.value = 520
      lp.Q.value = 3
      src.connect(lp).connect(g)
      nodes.push(lp)
    }
    src.start()
    loops.set(name, {
      gain: g,
      stop: () => {
        src.stop()
        for (const n of nodes) {
          if (n instanceof OscillatorNode) n.stop()
          n.disconnect()
        }
        src.disconnect()
        g.disconnect()
      },
    })
  }

  const env = (g: GainNode, t: number, peak: number, attack: number, decay: number) => {
    g.gain.setValueAtTime(0.0001, t)
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t + attack)
    g.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay)
  }

  /** 一段滤过的噪声。 */
  const burst = (
    t: number,
    type: BiquadFilterType,
    freq: number,
    q: number,
    peak: number,
    attack: number,
    decay: number,
    sweepTo?: number,
  ) => {
    const s = noiseSrc(false)
    const f = c.createBiquadFilter()
    f.type = type
    f.frequency.setValueAtTime(freq, t)
    if (sweepTo) f.frequency.exponentialRampToValueAtTime(sweepTo, t + attack + decay)
    f.Q.value = q
    const g = c.createGain()
    s.connect(f).connect(g).connect(out)
    env(g, t, peak, attack, decay)
    s.start(t, Math.random() * 1.5) // rng:audio
    s.stop(t + attack + decay + 0.05)
    s.onended = () => s.disconnect()
  }

  /** 一个衰减的正弦（叮、咚、咕嘟）。 */
  const tone = (t: number, f0: number, f1: number, peak: number, decay: number, type: OscillatorType = 'sine') => {
    const o = c.createOscillator()
    o.type = type
    o.frequency.setValueAtTime(f0, t)
    o.frequency.exponentialRampToValueAtTime(f1, t + decay)
    const g = c.createGain()
    o.connect(g).connect(out)
    env(g, t, peak, 0.004, decay)
    o.start(t)
    o.stop(t + decay + 0.05)
    o.onended = () => o.disconnect()
  }

  const shots: Record<ShotName, (t: number, k: number, p: number) => void> = {
    crackle: (t, k, p) => {
      for (let i = 0; i < 3; i++)
        burst(t + i * 0.018 * Math.random(), 'bandpass', (1800 + Math.random() * 2600) * p, 4, 0.5 * k, 0.002, 0.03) // rng:audio
    },
    flare: (t, k, p) => {
      burst(t, 'lowpass', 260 * p, 1, 0.9 * k, 0.03, 0.45, 1600 * p)
      for (let i = 0; i < 6; i++)
        burst(t + 0.05 + Math.random() * 0.3, 'bandpass', 2200 + Math.random() * 3000, 5, 0.45 * k, 0.002, 0.035) // rng:audio
    },
    flip: (t, k, p) => {
      tone(t, 950 * p, 700 * p, 0.12 * k, 0.05, 'triangle')
      burst(t + 0.03, 'highpass', 3000, 0.7, 0.55 * k, 0.02, 0.4)
    },
    fan: (t, k, p) => burst(t, 'bandpass', 520 * p, 1.2, 0.35 * k, 0.05, 0.16, 900 * p),
    shake: (t, k, p) => {
      for (let i = 0; i < 3; i++) burst(t + i * 0.07, 'highpass', 4200 * p, 0.8, 0.22 * k, 0.005, 0.05)
    },
    pour: (t, k, p) => burst(t, 'bandpass', 700 * p, 2.2, 0.5 * k, 0.06, 0.45, 1100 * p),
    ladle: (t, k, p) => {
      tone(t, 2300 * p, 2200 * p, 0.08 * k, 0.18)
      burst(t + 0.05, 'bandpass', 500 * p, 1.5, 0.3 * k, 0.05, 0.25, 900 * p)
    },
    clink: (t, k, p) => {
      tone(t, 2600 * p, 2550 * p, 0.12 * k, 0.22)
      tone(t, 3900 * p, 3850 * p, 0.06 * k, 0.14)
    },
    plop: (t, k, p) => {
      tone(t, 210 * p, 80 * p, 0.35 * k, 0.11)
      burst(t, 'bandpass', 900 * p, 2, 0.18 * k, 0.005, 0.08)
    },
    drip: (t, k, p) => tone(t, 700 * p, 1400 * p, 0.12 * k, 0.05),
    bowl: (t, k, p) => {
      tone(t, 1250 * p, 1200 * p, 0.14 * k, 0.3)
      tone(t, 3100 * p, 3000 * p, 0.05 * k, 0.12)
    },
    stir: (t, k, p) => burst(t, 'bandpass', 380 * p, 2.5, 0.35 * k, 0.08, 0.3, 520 * p),
  }

  let dead = false
  return {
    loop(name, level) {
      if (dead) return
      if (!loops.has(name)) {
        if (level <= 0.001) return
        makeLoop(name)
      }
      const l = loops.get(name)
      if (!l) return
      const base = name === 'sizzle' ? 0.32 : 0.5
      l.gain.gain.setTargetAtTime(Math.max(0, Math.min(1.2, level)) * base, c.currentTime, 0.12)
    },
    play(name, gain = 1, pitch = 1) {
      if (dead) return
      if (c.state !== 'running') void resumeCityAudio(c)
      shots[name](c.currentTime + 0.005, gain, pitch)
    },
    dispose() {
      if (dead) return
      dead = true
      for (const l of loops.values()) l.stop()
      loops.clear()
      out.disconnect()
      if (own) void c.close().catch(() => {})
    },
  }
}
