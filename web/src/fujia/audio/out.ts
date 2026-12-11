/**
 * 桌游自己的一条声音线：配乐、音效两条总线 + 一个小厅混响。
 * 总音量、静音跟主城设置走；切到后台挂起，回来再续上。主城那条共享声音线进馆时由 door.ts 挂起。
 */
import {audioCtor} from '../../city-audio'
import {masterVolume, RIDE_SOUND_EVENT, rideSoundMuted, VOLUME_EVENT} from '../../walk/ride-sound-pref'

export interface Out {
  ctx: AudioContext
  /** 配乐总线（后面接一道低通：下雨时闷一点） */
  music: GainNode
  /** 配乐音色：低通截止频率 */
  tone: BiquadFilterNode
  /** 配乐进混响的量 */
  musicWet: GainNode
  sfx: GainNode
  /** 直接送混响（音效里要拖尾的那几声） */
  verb: GainNode
  /** 1.5 秒白噪声，各种气声、沙沙声共用 */
  noise: AudioBuffer
  /** 弱机：每个音少叠几支振荡器，伴奏不走十六分 */
  lite: boolean
  /** 声音能出来：上下文在跑、没静音 */
  live(): boolean
  dispose(): void
}

/** 小厅混响的冲激响应：两声道衰减噪声，越往后越闷 */
function impulse(ctx: AudioContext, secs: number): AudioBuffer {
  const n = Math.floor(ctx.sampleRate * secs)
  const buf = ctx.createBuffer(2, n, ctx.sampleRate)
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch)
    let lp = 0
    for (let i = 0; i < n; i++) {
      const k = i / n
      // 一阶低通的系数随时间变小：尾巴越来越暗
      const a = 0.65 - k * 0.5
      lp += a * (Math.random() * 2 - 1 - lp) // rng:audio
      d[i] = lp * (1 - k) ** 2.6 * (i < 40 ? i / 40 : 1)
    }
  }
  return buf
}

function noiseBuffer(ctx: AudioContext, secs: number): AudioBuffer {
  const n = Math.floor(ctx.sampleRate * secs)
  const buf = ctx.createBuffer(1, n, ctx.sampleRate)
  const d = buf.getChannelData(0)
  for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1 // rng:audio
  return buf
}

export function createOut(): Out | null {
  const Ctor = audioCtor()
  if (!Ctor) return null
  let ctx: AudioContext
  try {
    ctx = new Ctor({latencyHint: 'interactive'})
  } catch {
    return null
  }
  const master = ctx.createGain()
  const comp = ctx.createDynamicsCompressor()
  comp.threshold.value = -16
  comp.knee.value = 12
  comp.ratio.value = 3
  comp.attack.value = 0.006
  comp.release.value = 0.25
  master.connect(comp).connect(ctx.destination)

  const conv = ctx.createConvolver()
  conv.buffer = impulse(ctx, 2.4)
  const verb = ctx.createGain()
  const wet = ctx.createGain()
  wet.gain.value = 0.3
  verb.connect(conv).connect(wet).connect(master)

  const music = ctx.createGain()
  music.gain.value = 0
  const tone = ctx.createBiquadFilter()
  tone.type = 'lowpass'
  tone.frequency.value = 14000
  tone.Q.value = 0.5
  music.connect(tone).connect(master)
  const musicWet = ctx.createGain()
  musicWet.gain.value = 0.32
  tone.connect(musicWet).connect(verb)

  const sfx = ctx.createGain()
  sfx.gain.value = 0.85
  sfx.connect(master)
  const sfxWet = ctx.createGain()
  sfxWet.gain.value = 0.18
  sfx.connect(sfxWet).connect(verb)

  const level = () => (rideSoundMuted() ? 0 : masterVolume() * 0.9)
  master.gain.value = level()
  const apply = () => master.gain.setTargetAtTime(level(), ctx.currentTime, 0.06)
  addEventListener(VOLUME_EVENT, apply)
  addEventListener(RIDE_SOUND_EVENT, apply)

  // 浏览器要一次点按才肯出声：进馆那下按键多半已经够了，不够就等下一次点
  let heard = false
  const resume = () => {
    if (!document.hidden && ctx.state === 'suspended') void ctx.resume().catch(() => {})
  }
  const onGesture = () => {
    heard = true
    resume()
  }
  const onVis = () => {
    if (document.hidden) void ctx.suspend().catch(() => {})
    else if (heard) resume()
  }
  addEventListener('pointerdown', onGesture, {capture: true, passive: true})
  addEventListener('keydown', onGesture, {capture: true})
  document.addEventListener('visibilitychange', onVis)
  resume()

  return {
    ctx,
    music,
    tone,
    musicWet,
    sfx,
    verb,
    noise: noiseBuffer(ctx, 1.5),
    lite:
      (navigator.hardwareConcurrency || 4) <= 4 ||
      (navigator.maxTouchPoints > 1 && Math.min(screen.width, screen.height) <= 900),
    live: () => ctx.state === 'running' && level() > 0,
    dispose() {
      removeEventListener(VOLUME_EVENT, apply)
      removeEventListener(RIDE_SOUND_EVENT, apply)
      removeEventListener('pointerdown', onGesture, {capture: true})
      removeEventListener('keydown', onGesture, {capture: true})
      document.removeEventListener('visibilitychange', onVis)
      master.gain.setTargetAtTime(0, ctx.currentTime, 0.05)
      setTimeout(() => void ctx.close().catch(() => {}), 200)
    },
  }
}
