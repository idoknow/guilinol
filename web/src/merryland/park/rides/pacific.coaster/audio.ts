/**
 * 破浪过山车 L2 · 清脆音乐化 WebAudio 音效引擎（纯程序合成，零音频资源）。
 *
 * 全部经 createOneShotPort 出声：借主城共享 AudioContext（不新建 / 不关闭），glol.rideSoundMuted 静音、
 * userActivation 手势、后台静默红线全由端口把关；这里只排节点。音色走热带海洋五声马林巴 / 钢鼓 / 波利尼西亚手鼓：
 * 干净正弦下扫鼓、木琴亮音、柔和带通滤波水声（无沙沙白噪声）。节点播完自断，dispose 只掐断本引擎还在响的源。
 */
import { createOneShotPort, type OneShotDeps, type OneShotVoice } from '../../audio/oneshot.ts'
import { PARK_SYNTH_NOISE } from '../../audio/park-out.ts'

const hz = (midi: number): number => 440 * Math.pow(2, (midi - 69) / 12)
const clampIdx = (v: number, n: number): number => Math.min(n - 1, Math.max(0, Math.floor(Number.isFinite(v) ? v : 0)))

/** 热带海洋五声上行音阶（C5 D5 E5 G5 A5 C6 D6 E6）。 */
const SURF_SCALE = [72, 74, 76, 79, 81, 84, 86, 88] as const

const noiseCache = new WeakMap<BaseAudioContext, AudioBuffer>()
function noiseBuffer(ac: BaseAudioContext): AudioBuffer {
  const cached = noiseCache.get(ac)
  if (cached) return cached
  const rate = ac.sampleRate || 44100
  const buf = ac.createBuffer(1, Math.max(1, Math.floor(rate * 1.2)), rate)
  const data = buf.getChannelData(0)
  let s = 0x9e3779b9 >>> 0
  for (let i = 0; i < data.length; i++) {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    data[i] = ((s / 4294967296) * 2 - 1) * PARK_SYNTH_NOISE
  }
  noiseCache.set(ac, buf)
  return buf
}

/** 一次发声的排线台：收集源与节点，播完统一自断。 */
interface Rig {
  ac: BaseAudioContext
  out: AudioNode
  t: number
  vel: number
  srcs: AudioScheduledSourceNode[]
  nodes: AudioNode[]
}

function env(rig: Rig, t: number, peak: number, atk: number, end: number): GainNode {
  const g = rig.ac.createGain()
  g.gain.setValueAtTime(0.0001, t)
  g.gain.linearRampToValueAtTime(Math.max(0.0002, peak), t + Math.max(0.002, atk))
  g.gain.exponentialRampToValueAtTime(0.0001, t + Math.max(atk + 0.02, end))
  rig.nodes.push(g)
  return g
}

/** 波利尼西亚手鼓 / 低鼓：干净低频正弦下扫（无噪声）。 */
function drum(rig: Rig, t: number, f0: number, f1: number, dur: number, peak: number): void {
  const o = rig.ac.createOscillator()
  o.type = 'sine'
  o.frequency.setValueAtTime(Math.max(20, f0), t)
  o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur)
  const g = env(rig, t, peak, 0.005, dur)
  o.connect(g)
  g.connect(rig.out)
  o.start(t)
  o.stop(t + dur + 0.03)
  rig.srcs.push(o)
  rig.nodes.push(o)
}

/** 马林巴 / 木琴：正弦基频 + 3.98 / 9.1 倍泛音（木质亮音），快起快衰。 */
function marimba(rig: Rig, t: number, freq: number, vel: number, dur = 0.5): void {
  const partials: readonly [number, number][] = [
    [1, 1],
    [3.98, 0.32],
    [9.1, 0.08],
  ]
  for (const [k, amp] of partials) {
    const o = rig.ac.createOscillator()
    o.type = 'sine'
    o.frequency.setValueAtTime(Math.min(12000, freq * k), t)
    const tail = dur / (1 + (k - 1) * 0.55)
    const g = env(rig, t, 0.24 * vel * amp, 0.003, tail)
    o.connect(g)
    g.connect(rig.out)
    o.start(t)
    o.stop(t + tail + 0.03)
    rig.srcs.push(o)
    rig.nodes.push(o)
  }
}

/** 钢鼓：1 / 2.02 / 2.94 近谐泛音 + 轻带通金属光泽。 */
function steel(rig: Rig, t: number, freq: number, vel: number, dur = 0.7): void {
  const bp = rig.ac.createBiquadFilter()
  bp.type = 'bandpass'
  bp.frequency.value = Math.min(6000, freq * 2.2)
  bp.Q.value = 0.8
  const g = env(rig, t, 0.22 * vel, 0.004, dur)
  bp.connect(g)
  g.connect(rig.out)
  rig.nodes.push(bp)
  const partials: readonly [number, number][] = [
    [1, 1],
    [2.02, 0.42],
    [2.94, 0.18],
  ]
  for (const [k, amp] of partials) {
    const o = rig.ac.createOscillator()
    o.type = 'sine'
    o.frequency.setValueAtTime(Math.min(12000, freq * k), t)
    const og = rig.ac.createGain()
    og.gain.value = amp
    o.connect(og)
    og.connect(bp)
    o.start(t)
    o.stop(t + dur + 0.03)
    rig.srcs.push(o)
    rig.nodes.push(o, og)
  }
}

/** 清亮金铃：高八度钟泛音。 */
function goldBell(rig: Rig, t: number, freq: number, vel: number, dur = 1.0): void {
  const partials: readonly [number, number][] = [
    [1, 1],
    [2.76, 0.35],
    [5.4, 0.12],
  ]
  for (const [k, amp] of partials) {
    const o = rig.ac.createOscillator()
    o.type = 'sine'
    o.frequency.setValueAtTime(Math.min(14000, freq * k), t)
    const tail = dur / (1 + (k - 1) * 0.5)
    const g = env(rig, t, 0.16 * vel * amp, 0.003, tail)
    o.connect(g)
    g.connect(rig.out)
    o.start(t)
    o.stop(t + tail + 0.03)
    rig.srcs.push(o)
    rig.nodes.push(o)
  }
}

/** 极短高通噪声脉冲（链条棘爪咔嗒；非沙沙声，单次瞬态）。 */
function click(rig: Rig, t: number, hpHz: number, dur: number, peak: number): void {
  const src = rig.ac.createBufferSource()
  src.buffer = noiseBuffer(rig.ac)
  const hp = rig.ac.createBiquadFilter()
  hp.type = 'highpass'
  hp.frequency.value = hpHz
  const g = env(rig, t, peak, 0.001, dur)
  src.connect(hp)
  hp.connect(g)
  g.connect(rig.out)
  src.start(t, 0.41)
  src.stop(t + dur + 0.02)
  rig.srcs.push(src)
  rig.nodes.push(src, hp)
}

/** 柔和破浪哗啦：带通滤波噪声包络（中心频率下扫，湿润不刺耳）。 */
function wash(rig: Rig, t: number, dur: number, f0: number, f1: number, peak: number): void {
  const src = rig.ac.createBufferSource()
  src.buffer = noiseBuffer(rig.ac)
  src.loop = true
  const bp = rig.ac.createBiquadFilter()
  bp.type = 'bandpass'
  bp.Q.value = 0.9
  bp.frequency.setValueAtTime(Math.max(80, f0), t)
  bp.frequency.exponentialRampToValueAtTime(Math.max(80, f1), t + dur)
  const g = env(rig, t, peak, dur * 0.22, dur)
  src.connect(bp)
  bp.connect(g)
  g.connect(rig.out)
  src.start(t, 0.13)
  src.stop(t + dur + 0.03)
  rig.srcs.push(src)
  rig.nodes.push(src, bp)
}

/** 柔美和弦尾韵：失谐三角波过低通，慢起慢收。 */
function pad(rig: Rig, t: number, midis: readonly number[], dur: number, peak: number): void {
  const lp = rig.ac.createBiquadFilter()
  lp.type = 'lowpass'
  lp.frequency.value = 1100
  const g = env(rig, t, peak, dur * 0.3, dur)
  lp.connect(g)
  g.connect(rig.out)
  rig.nodes.push(lp)
  for (const m of midis) {
    const o = rig.ac.createOscillator()
    o.type = 'triangle'
    o.frequency.setValueAtTime(hz(m) * 0.998, t)
    const og = rig.ac.createGain()
    og.gain.value = 0.5
    o.connect(og)
    og.connect(lp)
    o.start(t)
    o.stop(t + dur + 0.05)
    rig.srcs.push(o)
    rig.nodes.push(o, og)
  }
}

function voice(build: (rig: Rig) => void): OneShotVoice {
  return (ac, out, t, vel) => {
    const rig: Rig = { ac, out, t, vel, srcs: [], nodes: [] }
    build(rig)
    const primary = rig.srcs[rig.srcs.length - 1]
    if (primary) {
      primary.addEventListener(
        'ended',
        () => {
          for (const n of rig.nodes) {
            try {
              n.disconnect()
            } catch {
              /* 已断开 */
            }
          }
        },
        { once: true },
      )
    }
    return rig.srcs
  }
}

export interface CoasterAudio {
  /** 神秘单词字母亮起：五声马林巴上行（第 n 个越来越高）+ 金铃；last = 最后一个字母多一串琶音。 */
  letterChime(n: number, last: boolean): void
  /** 拼词点字母块：短木质轻敲。 */
  tileTap(): void
  /** 拼错：两声下行闷马林巴。 */
  wordWrong(): void
  /** 首圈链条爬坡咔嗒：短促木质双击（每 0.24 s 一声）。 */
  chainClack(): void
  /** 第 2 / 3 圈站台弹射：低频推背下扫 + 上扬气流啸声。 */
  launchWhoosh(): void
  /** 黄铜游乐币花费叮当。 */
  coinSpend(): void
  /** 游乐币进账：爆奖连响钢鼓乐段（big = 长琶音 + 金铃）。 */
  coinWin(big: boolean): void
  /** 盲盒开奖：紧张上行琶音；rare 叠大奖亮铃。 */
  gachaReveal(rare: boolean): void
  dispose(): void
}

export function createCoasterAudio(deps?: OneShotDeps): CoasterAudio {
  const port = createOneShotPort(deps)
  return {
    letterChime(n, all) {
      const c = clampIdx(n - 1, SURF_SCALE.length - 2)
      port.play(
        voice(rig => {
          const { t, vel } = rig
          marimba(rig, t, hz(SURF_SCALE[c]!), vel * 0.75, 0.35)
          marimba(rig, t + 0.06, hz(SURF_SCALE[c + 2] ?? 88), vel * 0.85, 0.45)
          goldBell(rig, t + 0.1, hz((SURF_SCALE[c + 2] ?? 88) + 12), vel * 0.4, 0.7)
          if (all) {
            const arp = [72, 76, 79, 84, 88, 91]
            for (let i = 0; i < arp.length; i++) steel(rig, t + 0.24 + i * 0.08, hz(arp[i]!), vel * (0.8 - i * 0.06), 0.8)
            goldBell(rig, t + 0.75, hz(100), vel * 0.6, 1.3)
          }
        }),
        { vel: all ? 1 : 0.8 },
      )
    },
    tileTap() {
      port.play(
        voice(rig => {
          const { t, vel } = rig
          click(rig, t, 2600, 0.008, 0.12 * vel)
          marimba(rig, t, hz(84), vel * 0.35, 0.08)
        }),
        { vel: 0.6 },
      )
    },
    wordWrong() {
      port.play(
        voice(rig => {
          const { t, vel } = rig
          marimba(rig, t, hz(62), vel * 0.7, 0.22)
          marimba(rig, t + 0.12, hz(57), vel * 0.6, 0.3)
        }),
        { vel: 0.7 },
      )
    },
    chainClack() {
      port.play(
        voice(rig => {
          const { t, vel } = rig
          // 链条棘爪：两声极短木质敲击（高通瞬态 + 低木音），不做沙沙底噪
          click(rig, t, 1800, 0.012, 0.22 * vel)
          drum(rig, t + 0.002, 420, 260, 0.05, 0.16 * vel)
          click(rig, t + 0.07, 2200, 0.01, 0.14 * vel)
        }),
        { vel: 0.6 },
      )
    },
    launchWhoosh() {
      port.play(
        voice(rig => {
          const { t, vel } = rig
          // 推背低鼓 + 0.9 s 上扬扫频清啸 + 带通气流
          drum(rig, t, 90, 34, 0.6, 0.5 * vel)
          const o = rig.ac.createOscillator()
          o.type = 'sine'
          o.frequency.setValueAtTime(220, t)
          o.frequency.exponentialRampToValueAtTime(1500, t + 0.9)
          const g = env(rig, t, 0.12 * vel, 0.25, 1.0)
          o.connect(g)
          g.connect(rig.out)
          o.start(t)
          o.stop(t + 1.05)
          rig.srcs.push(o)
          rig.nodes.push(o)
          wash(rig, t, 1.1, 500, 2600, 0.16 * vel)
        }),
        { vel: 0.9 },
      )
    },
    coinSpend() {
      port.play(
        voice(rig => {
          const { t, vel } = rig
          // 黄铜币叮当：两声短金属亮音
          marimba(rig, t, hz(96), vel * 0.7, 0.12)
          marimba(rig, t + 0.06, hz(91), vel * 0.5, 0.1)
        }),
        { vel: 0.7 },
      )
    },
    coinWin(big) {
      port.play(
        voice(rig => {
          const { t, vel } = rig
          const run = big ? [72, 76, 79, 84, 88, 91, 96] : [72, 76, 79, 84]
          for (let i = 0; i < run.length; i++) steel(rig, t + i * 0.08, hz(run[i]!), vel * (0.8 - i * 0.06), 0.6)
          if (big) {
            goldBell(rig, t + run.length * 0.08, hz(100), vel * 0.7, 1.2)
            pad(rig, t + 0.2, [60, 67, 72], 1.2, 0.1 * vel)
          }
        }),
        { vel: big ? 1 : 0.75 },
      )
    },
    gachaReveal(rare) {
      port.play(
        voice(rig => {
          const { t, vel } = rig
          // 紧张上行琶音
          const arp = [69, 72, 76, 79]
          for (let i = 0; i < arp.length; i++) marimba(rig, t + i * 0.07, hz(arp[i]!), vel * (0.55 + i * 0.1), 0.35)
          if (rare) {
            goldBell(rig, t + 0.32, hz(96), vel * 0.85, 1.3)
            goldBell(rig, t + 0.4, hz(103), vel * 0.5, 1.0)
            wash(rig, t + 0.3, 0.7, 2400, 5200, 0.06 * vel)
          }
        }),
        { vel: rare ? 1 : 0.7 },
      )
    },
    dispose() {
      port.dispose()
    },
  }
}