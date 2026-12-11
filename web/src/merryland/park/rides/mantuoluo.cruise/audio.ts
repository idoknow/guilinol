/**
 * 灵湖御舟 · 百灯画舫（mantuoluo.cruise）程序化游湖声景（L2 · WebAudio 合成，零外部音频）。
 *
 * 复用主城共享 AudioContext（city-audio.ts：existingCityAudio / resumeCityAudio），绝不新建 / 关闭上下文；
 * 乐器音色走园区合成器 voices.ts 的 playNote（古筝 pluck / 古琴 guqin / 竹笛 flute / 八音盒 musicbox），
 * 水波 / 木桨 / 礼花等瞬态用本地正弦分音 + 滤波噪声合成。所有一次性节点 onended 自动 disconnect，
 * 持续水波底噪在 stop / dispose 时淡出并安全断开。静音跟 localStorage 'glol.rideSoundMuted' === '1'，
 * Node / SSR / 无共享上下文 / 手势前一律安全空操作。
 */
import { existingCityAudio, resumeCityAudio } from '../../../../city-audio.ts'
import { playNote } from '../../audio/voices.ts'
import { PARK_SYNTH_NOISE, parkSfxOut } from '../../audio/park-out.ts'

/** 园区统一静音键（与旋转木马等共用）。 */
export const MUTE_KEY = 'glol.rideSoundMuted'

/** 放灯五声音阶 C5 D5 E5 G5 A5 C6 D6 E6（MIDI），combo 越高越清越。 */
export const LANTERN_SCALE = [72, 74, 76, 79, 81, 84, 86, 88] as const

/** combo（首次放灯 = 1）→ 音阶 MIDI，越界钳到两端。纯函数，Node 可测。 */
export function lanternMidi(combo: number): number {
  const c = Number.isFinite(combo) ? Math.floor(combo) - 1 : 0
  return LANTERN_SCALE[Math.max(0, Math.min(LANTERN_SCALE.length - 1, c))]!
}

export interface CruiseAudio {
  /** 启航：温润编钟 / 古铜轻鸣。 */
  playDepartureGong(): void
  /** 放灯：水滴落水 + 古筝五声音阶随 combo 递增泛音。 */
  playLanternDrop(combo: number): void
  /** 锦鲤跃水：清冽水花 + 竹笛轻韵。 */
  playKoiSplash(): void
  /** 湖心礼花：升空轻哨 + 柔和低频水波闷响 + 细碎星火。 */
  playFireworkSalvo(): void
  /** 湖心合影：古琴 / 八音盒暖和弦。 */
  playShutterChord(): void
  /** 升舱：清越祥钟，档位越高和弦越华丽。 */
  playTierUpgrade(tier: 'standard' | 'royal' | 'celestial'): void
  /** 翻动锦鲤木桨：木声；golden 时叠金鳞清响。 */
  playPaddleFlip(golden: boolean): void
  /** 船舷水波底噪：speed01 ∈ [0,1]，active=false / 静音时淡出并断开。 */
  stepWaterBed(speed01: number, active: boolean): void
  /** 彻底停止并释放全部持续节点。 */
  dispose(): void
}

/** 静音检查：无 localStorage（Node / SSR / 隐私模式）视为不静音。 */
function muted(): boolean {
  try {
    return (globalThis as { localStorage?: { getItem(k: string): string | null } }).localStorage?.getItem(MUTE_KEY) === '1'
  } catch {
    return false
  }
}

const noiseCache = new WeakMap<BaseAudioContext, AudioBuffer>()
/** 2 s 偏粉白噪声（每个 ctx 一份，确定性种子）：水波 / 水花 / 星火共用。 */
function waterNoise(ac: BaseAudioContext): AudioBuffer {
  let b = noiseCache.get(ac)
  if (b) return b
  const n = Math.max(1, Math.floor(ac.sampleRate * 2))
  b = ac.createBuffer(1, n, ac.sampleRate)
  const d = b.getChannelData(0)
  let s = 0x1a2b3c
  let p0 = 0
  let p1 = 0
  let p2 = 0
  for (let i = 0; i < n; i++) {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    const w = (s / 4294967296) * 2 - 1
    p0 = 0.997 * p0 + w * 0.029
    p1 = 0.985 * p1 + w * 0.084
    p2 = 0.95 * p2 + w * 0.153
    d[i] = Math.max(-0.98, Math.min(0.98, (p0 + p1 + p2 + w * 0.18) * 0.9)) * PARK_SYNTH_NOISE
  }
  noiseCache.set(ac, b)
  return b
}

/** 确定性抖动 0..1（音色微差，纯视觉 / 音效，不进模拟）。 */
const jit = (k: number): number => (Math.imul(k + 29, 2654435761) >>> 0) / 4294967296

/** 指数包络：t 起 attack 秒升到 peak，再 decay 秒衰到静音（绝无阶跃爆音）。 */
function env(g: GainNode, t: number, peak: number, attack: number, decay: number): void {
  g.gain.setValueAtTime(0.0001, t)
  g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t + attack)
  g.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay)
}

export function createCruiseAudio(): CruiseAudio {
  let disposed = false
  /** 本引擎自建的在响一次性声源（playNote 的节点由其自身 onended 管理），dispose 时统一掐断。 */
  const live = new Set<AudioScheduledSourceNode>()

  /** src 播完自动 disconnect 全部关联节点，并移出在响集合。 */
  const done = (src: AudioScheduledSourceNode, nodes: readonly AudioNode[]): void => {
    live.add(src)
    src.onended = () => {
      src.onended = null
      live.delete(src)
      for (const n of nodes) {
        try {
          n.disconnect()
        } catch {
          /* 已断 */
        }
      }
    }
  }

  /** 取共享上下文：静音 / 已释放 / 无上下文 → null；顺手请求 resume（手势前不出声由调度自然吞掉）。 */
  const ctx = (): AudioContext | null => {
    if (disposed || muted()) return null
    const ac = existingCityAudio()
    if (!ac) return null
    void resumeCityAudio(ac)
    return ac
  }

  /** 正弦分音：f0 → f1（ramp 秒内指数滑，ramp 0 = 不滑）。 */
  const partial = (ac: BaseAudioContext, out: AudioNode, t: number, f0: number, f1: number, ramp: number, peak: number, attack: number, decay: number, type: OscillatorType = 'sine'): void => {
    const o = ac.createOscillator()
    o.type = type
    o.frequency.setValueAtTime(f0, t)
    if (f1 !== f0 && ramp > 0) o.frequency.exponentialRampToValueAtTime(f1, t + ramp)
    const g = ac.createGain()
    env(g, t, peak, attack, decay)
    o.connect(g).connect(out)
    o.start(t)
    o.stop(t + attack + decay + 0.05)
    done(o, [o, g])
  }

  /** 噪声短包：type 滤波，freq / q。 */
  const burst = (ac: BaseAudioContext, out: AudioNode, t: number, peak: number, attack: number, decay: number, type: BiquadFilterType, freq: number, q: number, offset: number): void => {
    const s = ac.createBufferSource()
    s.buffer = waterNoise(ac)
    const f = ac.createBiquadFilter()
    f.type = type
    f.frequency.value = freq
    f.Q.value = q
    const g = ac.createGain()
    env(g, t, peak, attack, decay)
    s.connect(f).connect(g).connect(out)
    s.start(t, offset % 1.5)
    s.stop(t + attack + decay + 0.03)
    done(s, [s, f, g])
  }

  /** 编钟一音：基频 + 2x / 2.98x 双泛音，清越不刺耳。 */
  const bell = (ac: BaseAudioContext, out: AudioNode, t: number, midi: number, vel: number, tail: number): void => {
    const f = 440 * Math.pow(2, (midi - 69) / 12)
    partial(ac, out, t, f, f, 0, 0.2 * vel, 0.004, tail)
    partial(ac, out, t, f * 2, f * 2, 0, 0.075 * vel, 0.003, tail * 0.5)
    partial(ac, out, t, Math.min(11000, f * 2.98), f * 2.98, 0, 0.028 * vel, 0.002, tail * 0.24)
  }

  /** 持续水波底噪链：循环粉噪 → 低通 → 增益 → destination。 */
  let bed: { ac: AudioContext; src: AudioBufferSourceNode; lp: BiquadFilterNode; gain: GainNode } | null = null

  const stopBed = (fade: boolean): void => {
    const b = bed
    bed = null
    if (!b) return
    if (fade) {
      const t = b.ac.currentTime
      b.gain.gain.setTargetAtTime(0, t, 0.12)
      try {
        b.src.stop(t + 0.7)
      } catch {
        /* 已停 */
      }
      done(b.src, [b.src, b.lp, b.gain])
    } else {
      live.delete(b.src)
      b.src.onended = null
      try {
        b.src.stop()
      } catch {
        /* 已停 */
      }
      for (const n of [b.src, b.lp, b.gain]) {
        try {
          n.disconnect()
        } catch {
          /* 已断 */
        }
      }
    }
  }

  return {
    playDepartureGong() {
      const ac = ctx()
      if (!ac) return
      const t = ac.currentTime + 0.03
      // 古铜轻鸣：G3 基频 + 微失谐泛音，长余韵
      partial(ac, parkSfxOut(ac), t, 196, 196, 0, 0.22, 0.01, 2.4)
      partial(ac, parkSfxOut(ac), t, 196 * 1.006, 196, 0.5, 0.1, 0.008, 2.0)
      partial(ac, parkSfxOut(ac), t, 196 * 2.08, 196 * 2.08, 0, 0.07, 0.005, 1.2)
      partial(ac, parkSfxOut(ac), t, 196 * 2.98, 196 * 2.98, 0, 0.03, 0.003, 0.6)
      burst(ac, parkSfxOut(ac), t, 0.06, 0.002, 0.05, 'bandpass', 2200, 1.2, 0.13)
      // 八音盒点缀两音，温润不炸
      playNote(ac, parkSfxOut(ac), 'musicbox', t + 0.08, 67, 0.45, 1.2)
      playNote(ac, parkSfxOut(ac), 'musicbox', t + 0.32, 72, 0.3, 1.0)
    },

    playLanternDrop(combo) {
      const ac = ctx()
      if (!ac) return
      const t = ac.currentTime + 0.03
      // 水滴落水：高音快速下坠 + 极轻水花
      partial(ac, parkSfxOut(ac), t, 820, 260, 0.12, 0.12, 0.002, 0.16)
      burst(ac, parkSfxOut(ac), t + 0.05, 0.05, 0.002, 0.08, 'bandpass', 1500, 1.4, 0.31)
      // 古筝泛音随 combo 爬五声音阶
      const midi = lanternMidi(combo)
      playNote(ac, parkSfxOut(ac), 'pluck', t + 0.07, midi, 0.7, 0.9)
      if (combo >= 4) playNote(ac, parkSfxOut(ac), 'musicbox', t + 0.12, midi + 12, 0.22, 0.6)
    },

    playKoiSplash() {
      const ac = ctx()
      if (!ac) return
      const t = ac.currentTime + 0.03
      // 清冽水花：主泼溅 + 余波小溅
      burst(ac, parkSfxOut(ac), t, 0.24, 0.003, 0.24, 'bandpass', 1200, 1.0, 0.17)
      burst(ac, parkSfxOut(ac), t + 0.1, 0.1, 0.003, 0.14, 'bandpass', 2000, 1.2, 0.53)
      partial(ac, parkSfxOut(ac), t, 420, 180, 0.1, 0.07, 0.003, 0.12)
      // 竹笛轻韵：A5 → C6 两音
      playNote(ac, parkSfxOut(ac), 'flute', t + 0.14, 81, 0.45, 0.35)
      playNote(ac, parkSfxOut(ac), 'flute', t + 0.34, 84, 0.35, 0.5)
    },

    playFireworkSalvo() {
      const ac = ctx()
      if (!ac) return
      const t = ac.currentTime + 0.03
      // 升空轻哨：850 → 2300 Hz 上扬 + 轻颤
      const o = ac.createOscillator()
      o.type = 'sine'
      o.frequency.setValueAtTime(750, t)
      o.frequency.exponentialRampToValueAtTime(2200, t + 0.34)
      const vib = ac.createOscillator()
      vib.frequency.value = 11
      const vg = ac.createGain()
      vg.gain.value = 16
      vib.connect(vg).connect(o.frequency)
      const og = ac.createGain()
      env(og, t, 0.07, 0.05, 0.3)
      o.connect(og).connect(parkSfxOut(ac))
      o.start(t)
      o.stop(t + 0.38)
      vib.start(t)
      vib.stop(t + 0.38)
      done(o, [o, vib, vg, og])
      // 柔和低频水波闷响：92 → 36 Hz 下潜 + 低通噪声浪
      const bt = t + 0.38
      partial(ac, parkSfxOut(ac), bt, 92, 36, 0.45, 0.32, 0.006, 0.8)
      const n = ac.createBufferSource()
      n.buffer = waterNoise(ac)
      n.loop = true
      const lp = ac.createBiquadFilter()
      lp.type = 'lowpass'
      lp.Q.value = 0.6
      lp.frequency.setValueAtTime(520, bt)
      lp.frequency.exponentialRampToValueAtTime(220, bt + 0.7)
      const ng = ac.createGain()
      env(ng, bt, 0.26, 0.005, 0.85)
      n.connect(lp).connect(ng).connect(parkSfxOut(ac))
      n.start(bt, 0.41)
      n.stop(bt + 0.95)
      done(n, [n, lp, ng])
      // 细碎星火：前密后疏、越来越轻
      for (let k = 0; k < 9; k++) {
        const u = (k + 1) / 10
        const at = bt + 0.14 + 1.0 * u * u + (jit(k) - 0.5) * 0.05
        burst(ac, parkSfxOut(ac), at, 0.05 * (1 - u * 0.7), 0.001, 0.018, 'highpass', 4400, 0.7, k * 0.057)
      }
    },

    playShutterChord() {
      const ac = ctx()
      if (!ac) return
      const t = ac.currentTime + 0.03
      // 轻快门一下（克制，不抢和弦）
      burst(ac, parkSfxOut(ac), t, 0.1, 0.001, 0.016, 'bandpass', 3200, 0.9, 0.07)
      // 古琴暖和弦 C4 E4 G4 C5 缓拨 + 八音盒星光
      const chord = [60, 64, 67, 72]
      chord.forEach((m, i) => playNote(ac, parkSfxOut(ac), 'guqin', t + 0.06 + i * 0.08, m, 0.5, 1.4))
      playNote(ac, parkSfxOut(ac), 'musicbox', t + 0.42, 84, 0.2, 0.8)
    },

    playTierUpgrade(tier) {
      const ac = ctx()
      if (!ac) return
      const t = ac.currentTime + 0.03
      const chord = tier === 'celestial' ? [72, 76, 79, 84, 88] : tier === 'royal' ? [72, 76, 79, 84] : [72, 76, 79]
      chord.forEach((m, i) => {
        bell(ac, parkSfxOut(ac), t + i * 0.1, m, 0.85 - i * 0.06, 1.5)
        playNote(ac, parkSfxOut(ac), 'musicbox', t + i * 0.1, m, 0.3, 0.9)
      })
      if (tier === 'celestial') {
        // 星河龙舫：低铜钟垫底 + 高八度星光收尾
        partial(ac, parkSfxOut(ac), t, 130.8, 130.8, 0, 0.14, 0.012, 2.2)
        bell(ac, parkSfxOut(ac), t + chord.length * 0.1 + 0.08, 100, 0.3, 1.1)
      }
    },

    playPaddleFlip(golden) {
      const ac = ctx()
      if (!ac) return
      const t = ac.currentTime + 0.03
      // 木桨翻动：短木叩 + 木质闷响
      burst(ac, parkSfxOut(ac), t, 0.16, 0.001, 0.03, 'bandpass', 900, 2.0, 0.23)
      partial(ac, parkSfxOut(ac), t, 240, 170, 0.05, 0.12, 0.002, 0.09, 'triangle')
      burst(ac, parkSfxOut(ac), t + 0.07, 0.06, 0.002, 0.06, 'lowpass', 500, 0.8, 0.61)
      if (golden) {
        // 金鳞清响：两记高铃 + 八音盒
        bell(ac, parkSfxOut(ac), t + 0.09, 88, 0.4, 0.7)
        bell(ac, parkSfxOut(ac), t + 0.18, 93, 0.3, 0.6)
        playNote(ac, parkSfxOut(ac), 'musicbox', t + 0.26, 96, 0.2, 0.5)
      }
    },

    stepWaterBed(speed01, active) {
      const speed = Math.max(0, Math.min(1, Number.isFinite(speed01) ? speed01 : 0))
      if (disposed || !active || speed <= 0.02 || muted()) {
        stopBed(true)
        return
      }
      const ac = ctx()
      if (!ac) {
        stopBed(true)
        return
      }
      if (bed && bed.ac !== ac) stopBed(false)
      if (!bed) {
        const src = ac.createBufferSource()
        src.buffer = waterNoise(ac)
        src.loop = true
        const lp = ac.createBiquadFilter()
        lp.type = 'lowpass'
        lp.Q.value = 0.5
        lp.frequency.value = 180
        const gain = ac.createGain()
        gain.gain.value = 0
        src.connect(lp).connect(gain).connect(parkSfxOut(ac))
        src.start()
        bed = { ac, src, lp, gain }
      }
      const t = ac.currentTime
      bed.lp.frequency.setTargetAtTime(160 + 520 * speed, t, 0.25)
      bed.gain.gain.setTargetAtTime(0.045 + 0.085 * speed, t, 0.25)
    },

    dispose() {
      disposed = true
      stopBed(false)
      for (const src of [...live]) {
        src.onended = null
        try {
          src.stop()
        } catch {
          /* 已停 */
        }
        try {
          src.disconnect()
        } catch {
          /* 已断 */
        }
      }
      live.clear()
    },
  }
}