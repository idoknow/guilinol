/**
 * 《云霄青花 · 疯狂秋千》纯 WebAudio 国风声景与互动音效引擎。
 * 0 外部音频文件：复用城市共享 AudioContext（不新建/关闭）与园区 playNote 音色；
 * 尊重 'glol.rideSoundMuted' 静音键；Node / 无 AudioContext 环境安全静默。
 * 所有临时节点 onended 自动 disconnect；风声常驻链不活跃时淡出并停止，不空耗 CPU。
 */
import { existingCityAudio, resumeCityAudio } from '../../../../city-audio.ts'
import { playNote } from '../../audio/voices.ts'
import { PARK_SYNTH_NOISE, parkSfxOut } from '../../audio/park-out.ts'

export interface SwingAudio {
  /** 高空呼啸风声：乘坐中或距离 < 24 m 时驱动，随速度与冲刺平滑调制。 */
  updateWind(speed01: number, boost01: number, distM: number, active: boolean): void
  /** 伞冠升起：D 宫五声上行古筝滑音琶序曲。 */
  playAscend(): void
  /** 收集连击：音高沿 D 五声音阶随 combo 攀升。 */
  playCollect(kind: 'star' | 'ring' | 'golden_slipper', combo: number): void
  /** 换幕报锣：铜锣非谐分音 + 噪声沙沙；高潮幕双锣，收势一声低锣。 */
  playGong(act: number): void
  /** 失拍：轻木鱼一叩（比余额不足更轻）。 */
  playMiss(): void
  /** 「御风腾云」冲刺：气流扫频 + 玉笛古琴滑音。 */
  playBoost(): void
  /** 烟花：升空哨音 → 0.55 s 后低频绽放 + 星雨噼啪。 */
  playFirework(wave: number): void
  /** 高空抓拍：机械双咔嚓 + 温柔确认叮咚。 */
  playShutter(): void
  /** 消费成功铜钱金铃双音；余额不足低沉木鱼轻叩。 */
  playPurchase(ok: boolean): void
  /** 淡出并停止所有常驻风声，静默已排程音效。 */
  stopAll(): void
  /** 彻底断开全部节点，防止音频泄漏；之后所有方法为空操作。 */
  dispose(): void
}

const MUTE_KEY = 'glol.rideSoundMuted'
/** D 宫五声连击天梯：D5 E5 F#5 A5 B5 D6 E6 F#6 A6（MIDI）。 */
const COMBO_SCALE: readonly number[] = [74, 76, 78, 81, 83, 86, 88, 90, 93]
/** 风声可闻半径（m）与满响半径（m）。 */
const WIND_FAR_M = 24
const WIND_NEAR_M = 6

function clamp01(v: number): number {
  return Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0
}

function midiHz(m: number): number {
  return 440 * Math.pow(2, (m - 69) / 12)
}

function scaleNote(i: number): number {
  return COMBO_SCALE[Math.max(0, Math.min(COMBO_SCALE.length - 1, Math.floor(i)))] ?? 74
}

function readMuted(): boolean {
  try {
    return localStorage.getItem(MUTE_KEY) === '1'
  } catch {
    return false
  }
}

/** 确定性小随机（音效抖动用，按 wave 播种，可复现）。 */
function lcg(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a * 1664525 + 1013904223) >>> 0
    return a / 4294967296
  }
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

function autoEnd(primary: AudioScheduledSourceNode, nodes: readonly AudioNode[]): void {
  primary.onended = () => {
    primary.onended = null
    safeDisconnect(nodes)
  }
}

interface WindChain {
  readonly src: AudioBufferSourceNode
  readonly filt: BiquadFilterNode
  readonly gain: GainNode
}

interface NoiseBank {
  readonly white: AudioBuffer
  readonly pink: AudioBuffer
}

function makeNoiseBank(ac: BaseAudioContext): NoiseBank {
  const rate = ac.sampleRate || 44100
  const len = Math.max(1, Math.floor(rate * 1.5))
  const white = ac.createBuffer(1, len, rate)
  const pink = ac.createBuffer(1, len, rate)
  const w = white.getChannelData(0)
  const p = pink.getChannelData(0)
  const rnd = lcg(0x94d049bb)
  let b0 = 0
  let b1 = 0
  let b2 = 0
  for (let i = 0; i < len; i++) {
    const x = (rnd() * 2 - 1) * PARK_SYNTH_NOISE
    w[i] = x
    b0 = 0.997 * b0 + x * 0.029
    b1 = 0.985 * b1 + x * 0.032
    b2 = 0.95 * b2 + x * 0.048
    p[i] = Math.max(-0.98, Math.min(0.98, (b0 + b1 + b2 + x * 0.16) * 1.35))
  }
  return { white, pink }
}

/** 单振荡器短音：f0 → f1 指数滑频（glideEnd 秒），峰值 peak，dur 秒指数衰减。 */
function oscTone(
  ac: BaseAudioContext,
  dest: AudioNode,
  t: number,
  type: OscillatorType,
  f0: number,
  f1: number,
  glideEnd: number,
  dur: number,
  peak: number,
): void {
  if (peak <= 0.001) return
  const osc = ac.createOscillator()
  const env = ac.createGain()
  osc.type = type
  osc.frequency.setValueAtTime(Math.max(20, f0), t)
  if (f1 !== f0) osc.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + Math.max(0.01, glideEnd))
  env.gain.setValueAtTime(0.0001, t)
  env.gain.linearRampToValueAtTime(peak, t + 0.006)
  env.gain.exponentialRampToValueAtTime(0.0001, t + Math.max(0.03, dur))
  osc.connect(env)
  env.connect(dest)
  osc.start(t)
  osc.stop(t + Math.max(0.03, dur) + 0.03)
  autoEnd(osc, [osc, env])
}

/** 短噪声包络：滤波 f0 → f1 扫频，用完即断。 */
function noiseHit(
  ac: BaseAudioContext,
  dest: AudioNode,
  bank: NoiseBank,
  t: number,
  dur: number,
  peak: number,
  filterType: BiquadFilterType,
  f0: number,
  f1: number,
  q: number,
  pink = false,
  offset = 0,
): void {
  if (peak <= 0.001) return
  const src = ac.createBufferSource()
  src.buffer = pink ? bank.pink : bank.white
  const filt = ac.createBiquadFilter()
  filt.type = filterType
  filt.frequency.setValueAtTime(Math.max(30, f0), t)
  if (f1 !== f0) filt.frequency.exponentialRampToValueAtTime(Math.max(30, f1), t + Math.max(0.01, dur * 0.9))
  filt.Q.value = q
  const env = ac.createGain()
  env.gain.setValueAtTime(0.0001, t)
  env.gain.linearRampToValueAtTime(peak, t + Math.min(0.005, dur * 0.3))
  env.gain.exponentialRampToValueAtTime(0.0001, t + Math.max(0.02, dur))
  src.connect(filt)
  filt.connect(env)
  env.connect(dest)
  src.start(t, offset % 1)
  src.stop(t + Math.max(0.02, dur) + 0.03)
  autoEnd(src, [src, filt, env])
}

export function createSwingAudio(): SwingAudio {
  let disposed = false
  let muted = false
  let muteCheckedAt = -1
  let master: GainNode | null = null
  let silenced = false
  let wind: WindChain | null = null
  let bank: NoiseBank | null = null

  function getCtx(): AudioContext | null {
    if (disposed || typeof window === 'undefined') return null
    return existingCityAudio()
  }

  function getBank(ac: BaseAudioContext): NoiseBank {
    if (!bank) bank = makeNoiseBank(ac)
    return bank
  }

  /** 一次性音效入口：查静音、取共享 ctx、恢复运行、走本实例总线。 */
  function trigger(fn: (ac: AudioContext, out: GainNode, t: number) => void): void {
    const ac = getCtx()
    if (!ac || readMuted()) return
    try {
      void resumeCityAudio(ac)
      if (!master) {
        master = ac.createGain()
        master.gain.value = 0.9
        master.connect(parkSfxOut(ac))
        silenced = false
      } else if (silenced) {
        master.gain.cancelScheduledValues(ac.currentTime)
        master.gain.setTargetAtTime(0.9, ac.currentTime, 0.02)
        silenced = false
      }
      fn(ac, master, ac.currentTime + 0.02)
    } catch {
      // 自动播放策略 / 节点异常：静默
    }
  }

  function killWind(fade: boolean): void {
    const w = wind
    if (!w) return
    wind = null
    const ac = getCtx()
    const nodes = [w.src, w.filt, w.gain]
    if (!ac || ac.state !== 'running' || !fade) {
      try {
        w.src.stop()
      } catch {
        // 已停止
      }
      safeDisconnect(nodes)
      return
    }
    const now = ac.currentTime
    try {
      w.gain.gain.cancelScheduledValues(now)
      w.gain.gain.setTargetAtTime(0, now, 0.09)
      w.src.stop(now + 0.55)
      autoEnd(w.src, nodes)
    } catch {
      try {
        w.src.stop()
      } catch {
        // 已停止
      }
      safeDisconnect(nodes)
    }
  }

  function buildWind(ac: AudioContext): WindChain {
    const src = ac.createBufferSource()
    src.buffer = getBank(ac).pink
    src.loop = true
    const filt = ac.createBiquadFilter()
    filt.type = 'bandpass'
    filt.frequency.value = 220
    filt.Q.value = 0.8
    const gain = ac.createGain()
    gain.gain.value = 0
    src.connect(filt)
    filt.connect(gain)
    gain.connect(master ?? parkSfxOut(ac))
    src.start(ac.currentTime, 0.37)
    return { src, filt, gain }
  }

  return {
    updateWind(speed01: number, boost01: number, distM: number, active: boolean): void {
      const ac = getCtx()
      if (!ac) return
      const now = ac.currentTime
      // 静音键热更新：至多每 0.4 s 读一次 localStorage，避免每帧同步 IO。
      if (muteCheckedAt < 0 || now - muteCheckedAt > 0.4 || now < muteCheckedAt) {
        muted = readMuted()
        muteCheckedAt = now
      }
      const s = clamp01(speed01)
      const b = clamp01(boost01)
      const d = Number.isFinite(distM) ? Math.max(0, distM) : Number.POSITIVE_INFINITY
      const audible = !muted && (active || d < WIND_FAR_M)
      if (!audible) {
        killWind(true)
        return
      }
      try {
        if (!master) {
          master = ac.createGain()
          master.gain.value = 0.9
          master.connect(parkSfxOut(ac))
          silenced = false
        }
        if (!wind) {
          void resumeCityAudio(ac)
          wind = buildWind(ac)
        }
        const att = active ? 1 : Math.pow(Math.max(0, (WIND_FAR_M - d) / (WIND_FAR_M - WIND_NEAR_M)), 2)
        const g = att * (0.045 + s * 0.2 + b * 0.14)
        const f = 220 + s * 760 + b * 420
        wind.gain.gain.setTargetAtTime(g, now, 0.16)
        wind.filt.frequency.setTargetAtTime(f, now, 0.12)
        wind.filt.Q.setTargetAtTime(0.7 + s * 1.1, now, 0.2)
      } catch {
        killWind(false)
      }
    },

    playAscend(): void {
      trigger((ac, out, t) => {
        const phrase = [74, 76, 78, 81, 83, 86] as const
        for (let i = 0; i < phrase.length; i++) {
          const m = phrase[i] ?? 74
          const nt = t + i * 0.1
          playNote(ac, out, 'guqin', nt, m, 0.45 + i * 0.07, i === phrase.length - 1 ? 0.95 : 0.5)
          playNote(ac, out, 'musicbox', nt + 0.02, m + 12, 0.14, 0.3)
        }
      })
    },

    playCollect(kind: 'star' | 'ring' | 'golden_slipper', combo: number): void {
      trigger((ac, out, t) => {
        const idx = Math.max(0, Math.min(COMBO_SCALE.length - 1, Math.floor(Number.isFinite(combo) ? combo : 1) - 1))
        const m = scaleNote(idx)
        if (kind === 'star') {
          playNote(ac, out, 'musicbox', t, m, 0.72, 0.42)
          playNote(ac, out, 'musicbox', t + 0.015, m + 12, 0.16, 0.25)
        } else if (kind === 'ring') {
          playNote(ac, out, 'guqin', t, m, 0.7, 0.6)
          playNote(ac, out, 'steeldrum', t + 0.03, m + 7, 0.5, 0.75)
        } else {
          for (let i = 0; i < 3; i++) {
            playNote(ac, out, 'musicbox', t + i * 0.075, scaleNote(idx + i * 2), 0.6 + i * 0.04, 0.35)
          }
          playNote(ac, out, 'musicbox', t + 0.22, scaleNote(idx + 4) + 12, 0.4, 0.5)
        }
      })
    },

    playGong(act: number): void {
      trigger((ac, out, t) => {
        const a = Number.isFinite(act) ? Math.max(0, Math.floor(act)) : 0
        const hits = a === 3 ? 2 : 1
        const f = a === 4 ? 92 : 118
        for (let h = 0; h < hits; h++) {
          const ht = t + h * 0.32
          // 铜锣：基音下滑 + 1.52 / 2.11 / 2.94 倍非谐分音，长尾
          oscTone(ac, out, ht, 'sine', f * 1.06, f, 0.25, 1.8, 0.34)
          oscTone(ac, out, ht, 'sine', f * 1.52, f * 1.49, 0.4, 1.3, 0.13)
          oscTone(ac, out, ht, 'sine', f * 2.11, f * 2.08, 0.4, 0.9, 0.09)
          oscTone(ac, out, ht, 'triangle', f * 2.94, f * 2.9, 0.3, 0.6, 0.05)
          noiseHit(ac, out, getBank(ac), ht, 0.5, 0.08, 'bandpass', 1800, 900, 1.2, true, 0.21 + h * 0.3)
        }
      })
    },

    playMiss(): void {
      trigger((ac, out, t) => {
        oscTone(ac, out, t, 'triangle', 280, 200, 0.05, 0.1, 0.1)
        noiseHit(ac, out, getBank(ac), t, 0.025, 0.05, 'lowpass', 900, 500, 0.9, true, 0.41)
      })
    },

    playBoost(): void {
      trigger((ac, out, t) => {
        const nb = getBank(ac)
        // 呼啸气流：带通 300 → 2600 → 700 Hz 扫频
        const src = ac.createBufferSource()
        src.buffer = nb.pink
        src.loop = true
        const bp = ac.createBiquadFilter()
        bp.type = 'bandpass'
        bp.Q.value = 1.6
        bp.frequency.setValueAtTime(300, t)
        bp.frequency.exponentialRampToValueAtTime(2600, t + 0.18)
        bp.frequency.exponentialRampToValueAtTime(700, t + 0.5)
        const env = ac.createGain()
        env.gain.setValueAtTime(0.0001, t)
        env.gain.linearRampToValueAtTime(0.3, t + 0.05)
        env.gain.exponentialRampToValueAtTime(0.0001, t + 0.55)
        src.connect(bp)
        bp.connect(env)
        env.connect(out)
        src.start(t, 0.61)
        src.stop(t + 0.6)
        autoEnd(src, [src, bp, env])
        // 高亢玉笛滑音 + 古琴绰注应和
        oscTone(ac, out, t + 0.03, 'sine', 660, 1560, 0.3, 0.5, 0.16)
        playNote(ac, out, 'guqin', t + 0.05, 86, 0.45, 0.5)
      })
    },

    playFirework(wave: number): void {
      trigger((ac, out, t) => {
        const w = Number.isFinite(wave) ? Math.max(0, Math.floor(wave)) : 0
        const rnd = lcg(0x5f3a + w * 7919)
        const nb = getBank(ac)
        // 升空哨音：420 → 1350 Hz，0.45 s
        const wh = ac.createOscillator()
        const whEnv = ac.createGain()
        wh.type = 'sine'
        wh.frequency.setValueAtTime(420, t)
        wh.frequency.exponentialRampToValueAtTime(1350, t + 0.45)
        whEnv.gain.setValueAtTime(0.0001, t)
        whEnv.gain.linearRampToValueAtTime(0.12, t + 0.05)
        whEnv.gain.setValueAtTime(0.11, t + 0.38)
        whEnv.gain.exponentialRampToValueAtTime(0.0001, t + 0.5)
        wh.connect(whEnv)
        whEnv.connect(out)
        wh.start(t)
        wh.stop(t + 0.53)
        autoEnd(wh, [wh, whEnv])
        // 0.55 s 后绽放：低频隆隆 + 低通噪声冲击
        const bt = t + 0.55
        oscTone(ac, out, bt, 'sine', 140 + (w % 3) * 15, 46, 0.28, 0.6, 0.5)
        noiseHit(ac, out, nb, bt, 0.65, 0.3, 'lowpass', 700, 120, 0.8, true, rnd())
        // 星雨噼啪：短噪声颗粒散落
        const crackles = 8 + (w % 4) * 2
        for (let i = 0; i < crackles; i++) {
          const ct = bt + 0.06 + rnd() * 0.85
          noiseHit(ac, out, nb, ct, 0.02 + rnd() * 0.03, 0.05 + rnd() * 0.06, 'bandpass', 2800 + rnd() * 4200, 2800, 2.5, false, rnd())
        }
      })
    },

    playShutter(): void {
      trigger((ac, out, t) => {
        const nb = getBank(ac)
        // 机械双咔嚓：亮噪声瞬态 + 低木体短叩
        noiseHit(ac, out, nb, t, 0.014, 0.3, 'bandpass', 2600, 2600, 1.5, false, 0.13)
        oscTone(ac, out, t, 'triangle', 300, 130, 0.03, 0.045, 0.12)
        noiseHit(ac, out, nb, t + 0.075, 0.014, 0.22, 'bandpass', 2100, 2100, 1.5, false, 0.47)
        oscTone(ac, out, t + 0.075, 'triangle', 260, 115, 0.03, 0.045, 0.1)
        // 温柔确认叮咚
        playNote(ac, out, 'musicbox', t + 0.17, 88, 0.35, 0.35)
        playNote(ac, out, 'musicbox', t + 0.3, 83, 0.3, 0.4)
      })
    },

    playPurchase(ok: boolean): void {
      trigger((ac, out, t) => {
        if (ok) {
          // 铜钱金铃落袋双音 + 轻金属泛光
          playNote(ac, out, 'musicbox', t, 86, 0.55, 0.3)
          playNote(ac, out, 'musicbox', t + 0.085, 93, 0.5, 0.4)
          playNote(ac, out, 'steeldrum', t + 0.085, 93, 0.22, 0.3)
        } else {
          // 低沉木鱼轻叩
          oscTone(ac, out, t, 'triangle', 300, 205, 0.05, 0.13, 0.22)
          noiseHit(ac, out, getBank(ac), t, 0.03, 0.1, 'lowpass', 900, 500, 0.9, true, 0.29)
        }
      })
    },

    stopAll(): void {
      killWind(true)
      const ac = getCtx()
      if (ac && master) {
        try {
          master.gain.cancelScheduledValues(ac.currentTime)
          master.gain.setTargetAtTime(0, ac.currentTime, 0.03)
          silenced = true
        } catch {
          // 忽略
        }
      }
    },

    dispose(): void {
      if (disposed) return
      killWind(false)
      if (master) safeDisconnect([master])
      master = null
      bank = null
      wind = null
      disposed = true
    },
  }
}