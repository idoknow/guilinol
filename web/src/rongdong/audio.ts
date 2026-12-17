/**
 * 洞里的声音：全用 WebAudio 现合成，不加载音频文件。
 * 底噪（低沉的洞风 + 远处的嗡鸣）、滴水（落水那一刻响，按距离衰减，长混响）、脚步、转镜石的石头摩擦、
 * 光束的嗡声、灯芯照满时往上爬的音、点亮的钟声和弦、终章五声音阶琶音。主音量跟设置里的总音量走。
 */
import {audioCtor} from '../city-audio'
import {masterVolume} from '../walk/ride-sound-pref'

const BELLS: Record<string, number[]> = {
  red: [392.0, 493.88, 587.33],
  green: [440.0, 554.37, 659.25],
  violet: [493.88, 587.33, 739.99],
}
// 宫商角徵羽（D 调），终章琶音
const PENTA = [293.66, 329.63, 369.99, 440.0, 493.88]

export type CaveAudio = ReturnType<typeof createCaveAudio>

export function createCaveAudio() {
  const Ctor = audioCtor()
  if (!Ctor) return null
  let ctx: AudioContext
  try {
    ctx = new Ctor()
  } catch {
    return null
  }
  const master = ctx.createGain()
  master.gain.value = masterVolume() * 0.9
  const comp = ctx.createDynamicsCompressor()
  comp.threshold.value = -16
  comp.ratio.value = 3
  master.connect(comp).connect(ctx.destination)
  // 混响：程序生成的衰减噪声当脉冲响应（3.4 s，溶洞大厅）
  const verb = ctx.createConvolver()
  {
    const len = Math.floor(ctx.sampleRate * 3.4)
    const ir = ctx.createBuffer(2, len, ctx.sampleRate)
    let seed = 1234567
    const rnd = (): number => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff
      return (seed / 0x7fffffff) * 2 - 1
    }
    for (let c = 0; c < 2; c++) {
      const d = ir.getChannelData(c)
      for (let i = 0; i < len; i++) {
        const t = i / ctx.sampleRate
        d[i] = rnd() * (1 - i / len) ** 2.2 * Math.exp(-t * 0.9) * (t < 0.012 ? t / 0.012 : 1)
      }
    }
    verb.buffer = ir
  }
  const wet = ctx.createGain()
  wet.gain.value = 0.55
  verb.connect(wet).connect(master)
  const dry = ctx.createGain()
  dry.connect(master)
  dry.connect(verb)

  // 白噪声缓冲（2 s，循环用）
  const noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate)
  {
    const d = noise.getChannelData(0)
    let b = 0
    let seed = 42
    for (let i = 0; i < d.length; i++) {
      seed = (seed * 1664525 + 1013904223) >>> 0
      const w = (seed / 4294967296) * 2 - 1
      b = (b + 0.02 * w) / 1.02
      d[i] = w * 0.4 + b * 6
    }
  }
  const noiseSrc = (): AudioBufferSourceNode => {
    const s = ctx.createBufferSource()
    s.buffer = noise
    s.loop = true
    s.loopStart = Math.random() * 1.5 // rng:audio
    return s
  }

  // ── 底噪 ──
  const amb = noiseSrc()
  const ambLp = ctx.createBiquadFilter()
  ambLp.type = 'lowpass'
  ambLp.frequency.value = 220
  const ambG = ctx.createGain()
  ambG.gain.value = 0.16
  amb.connect(ambLp).connect(ambG).connect(dry)
  amb.start()
  const drones = [55, 82.4, 110.3].map((f, i) => {
    const o = ctx.createOscillator()
    o.type = 'sine'
    o.frequency.value = f
    const g = ctx.createGain()
    g.gain.value = 0.014 / (i + 1)
    o.connect(g).connect(dry)
    o.start()
    return {o, g}
  })

  // ── 光束嗡声 ──
  const humG = ctx.createGain()
  humG.gain.value = 0
  humG.connect(dry)
  const hums = [146.83, 220.0, 293.66 * 1.003].map(f => {
    const o = ctx.createOscillator()
    o.type = 'sine'
    o.frequency.value = f
    o.connect(humG)
    o.start()
    return o
  })
  // ── 照满爬升 ──
  const chargeO = ctx.createOscillator()
  chargeO.type = 'triangle'
  const chargeG = ctx.createGain()
  chargeG.gain.value = 0
  chargeO.connect(chargeG).connect(dry)
  chargeO.start()

  const now = (): number => ctx.currentTime
  function env(g: GainNode, t: number, a: number, peak: number, d: number): void {
    g.gain.setValueAtTime(0.0001, t)
    g.gain.exponentialRampToValueAtTime(peak, t + a)
    g.gain.exponentialRampToValueAtTime(0.0001, t + a + d)
  }
  function bell(f: number, t: number, peak: number, decay = 2.6, out: AudioNode = dry): void {
    for (const [mul, amp] of [
      [1, 1],
      [2.76, 0.35],
      [5.4, 0.12],
    ] as const) {
      const o = ctx.createOscillator()
      o.frequency.value = f * mul
      const g = ctx.createGain()
      env(g, t, 0.004, peak * amp, decay / mul ** 0.5)
      o.connect(g).connect(out)
      o.start(t)
      o.stop(t + decay + 0.1)
    }
  }

  let lastStep = 0
  return {
    resume(): void {
      if (ctx.state !== 'running') void ctx.resume().catch(() => {})
    },
    setVolume(v: number): void {
      master.gain.setTargetAtTime(v * 0.9, now(), 0.1)
    },
    /** 滴水：落水那一刻。d = 离玩家的距离（米） */
    drip(d: number): void {
      const t = now()
      const g = ctx.createGain()
      const k = Math.min(1, 6 / (1 + d * d * 0.05))
      if (k < 0.04) return
      const o = ctx.createOscillator()
      o.type = 'sine'
      const f0 = 1500 + Math.random() * 900 // rng:audio
      o.frequency.setValueAtTime(f0, t)
      o.frequency.exponentialRampToValueAtTime(f0 * 0.45, t + 0.09)
      env(g, t, 0.003, 0.09 * k, 0.11)
      o.connect(g).connect(dry)
      o.start(t)
      o.stop(t + 0.2)
    },
    step(): void {
      const t = now()
      if (t - lastStep < 0.18) return
      lastStep = t
      const s = noiseSrc()
      const bp = ctx.createBiquadFilter()
      bp.type = 'bandpass'
      bp.frequency.value = 700 + Math.random() * 500 // rng:audio
      bp.Q.value = 1.4
      const g = ctx.createGain()
      env(g, t, 0.005, 0.07, 0.09)
      s.connect(bp).connect(g).connect(dry)
      s.start(t)
      s.stop(t + 0.15)
    },
    /** 转镜石：石头摩擦 + 卡进档位的一声闷响 */
    grind(): void {
      const t = now()
      const s = noiseSrc()
      const bp = ctx.createBiquadFilter()
      bp.type = 'bandpass'
      bp.frequency.setValueAtTime(260, t)
      bp.frequency.linearRampToValueAtTime(420, t + 0.3)
      bp.Q.value = 2.2
      const g = ctx.createGain()
      env(g, t, 0.04, 0.22, 0.32)
      s.connect(bp).connect(g).connect(dry)
      s.start(t)
      s.stop(t + 0.45)
      const o = ctx.createOscillator()
      o.frequency.setValueAtTime(95, t + 0.3)
      o.frequency.exponentialRampToValueAtTime(48, t + 0.42)
      const og = ctx.createGain()
      env(og, t + 0.3, 0.004, 0.2, 0.16)
      o.connect(og).connect(dry)
      o.start(t + 0.3)
      o.stop(t + 0.6)
    },
    /** 光束重新长出去：一声细亮的划过 */
    zing(): void {
      const t = now()
      const o = ctx.createOscillator()
      o.type = 'triangle'
      o.frequency.setValueAtTime(700, t)
      o.frequency.exponentialRampToValueAtTime(1400, t + 0.35)
      const g = ctx.createGain()
      env(g, t, 0.02, 0.03, 0.5)
      o.connect(g).connect(dry)
      o.start(t)
      o.stop(t + 0.6)
    },
    /** 光束嗡声大小（0–1，离光束越近越大） */
    hum(k: number): void {
      humG.gain.setTargetAtTime(k * 0.035, now(), 0.15)
      hums[2].detune.setTargetAtTime(Math.sin(now() * 0.7) * 8, now(), 0.3)
    },
    /** 灯芯照满进度（0–1）：音往上爬 */
    charge(k: number): void {
      chargeG.gain.setTargetAtTime(k > 0 ? 0.02 + k * 0.03 : 0, now(), 0.05)
      chargeO.frequency.setTargetAtTime(330 * 2 ** k, now(), 0.05)
    },
    lit(color: string): void {
      const t = now()
      ;(BELLS[color] ?? BELLS.red).forEach((f, i) => {
        bell(f, t + i * 0.09, 0.09, 3.4)
      })
      bell((BELLS[color] ?? BELLS.red)[0] / 2, t, 0.07, 4.5)
    },
    found(): void {
      const t = now()
      bell(880, t, 0.04, 1.4)
      bell(1174.66, t + 0.12, 0.035, 1.6)
    },
    /** 终章：琶音一路往上，底下铺一层暖和弦 */
    finale(): void {
      const t = now() + 0.2
      for (let i = 0; i < 16; i++) {
        const f = PENTA[i % 5] * 2 ** Math.floor(i / 5)
        bell(f, t + i * 0.32 + (i % 2) * 0.04, 0.05 + i * 0.002, 3.2)
      }
      for (const f of [146.83, 220.0, 293.66, 369.99]) {
        const o = ctx.createOscillator()
        o.type = 'sawtooth'
        o.frequency.value = f
        const lp = ctx.createBiquadFilter()
        lp.type = 'lowpass'
        lp.frequency.setValueAtTime(300, t)
        lp.frequency.linearRampToValueAtTime(1300, t + 5)
        const g = ctx.createGain()
        g.gain.setValueAtTime(0.0001, t)
        g.gain.exponentialRampToValueAtTime(0.018, t + 2.5)
        g.gain.setValueAtTime(0.018, t + 6)
        g.gain.exponentialRampToValueAtTime(0.0001, t + 10)
        o.connect(lp).connect(g).connect(dry)
        o.start(t)
        o.stop(t + 10.2)
      }
    },
    dispose(): void {
      try {
        amb.stop()
        chargeO.stop()
        for (const h of hums) h.stop()
        for (const d of drones) d.o.stop()
      } catch {
        /* 已停 */
      }
      void ctx.close().catch(() => {})
    },
  }
}
