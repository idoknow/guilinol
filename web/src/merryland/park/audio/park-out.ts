/**
 * 园区设施 / 小游戏 / 彩蛋音效的统一出口 + 「BGM 让位」信号。
 *
 * - parkSfxOut(ac)：每个 AudioContext 一条总线：推子 → 限幅 → destination。推子 = 主城总音量（glol.masterVolume）
 *   × 静音开关（glol.rideSoundMuted），任一变化立刻生效——播到一半点静音，已经排好的音一起停。
 *   各设施原来直连 destination 的都改接这里；oneshot.ts 端口也接这里。
 * - PARK_SYNTH_NOISE：设施里用随机噪声合成的风声 / 水声 / 引擎 / 溅水 / 沙沙底噪，
 *   在各自噪声缓冲构造处乘这个系数（老板 12-09：「嘈杂尖锐的声音都不需要」）。0 = 只留乐音；想恢复改回 1。
 * - setParkBgmDuck(on)：坐上设施 / 玩小游戏时 BGM 让位 PARK_BGM_DUCK_DB（runtime 每帧报，ambience 每帧读）。
 */
import {masterVolume, RIDE_SOUND_EVENT, rideSoundMuted, VOLUME_EVENT} from '../../../walk/ride-sound-pref.ts'

export const PARK_SYNTH_NOISE = 0
export const PARK_BGM_DUCK_DB = -10

const MUTE_KEY = 'glol.rideSoundMuted'
const VOLUME_KEY = 'glol.masterVolume'
const FADER_TAU_S = 0.03

const buses = new WeakMap<BaseAudioContext, GainNode>()
const live = new Map<GainNode, BaseAudioContext>()
let listening = false
let duckOn = false

/** 推子目标值：静音 0，否则主城总音量（0..1）。 */
export function parkSfxLevel(): number {
  return rideSoundMuted() ? 0 : masterVolume()
}

function syncFaders(): void {
  const level = parkSfxLevel()
  for (const [g, ac] of live) {
    if (ac.state === 'closed') {
      live.delete(g)
      continue
    }
    if (typeof g.gain.setTargetAtTime === 'function') g.gain.setTargetAtTime(level, ac.currentTime, FADER_TAU_S)
    else g.gain.value = level
  }
}

function listen(): void {
  if (listening || typeof window === 'undefined' || typeof window.addEventListener !== 'function') return
  listening = true
  window.addEventListener(RIDE_SOUND_EVENT, syncFaders)
  window.addEventListener(VOLUME_EVENT, syncFaders)
  window.addEventListener('storage', e => {
    if (e.key === MUTE_KEY || e.key === VOLUME_KEY) syncFaders()
  })
}

/** 园区音效总线入口（同一个 AudioContext 只建一条；测试里的假 ctx 没有 createGain 就直接给 destination）。 */
export function parkSfxOut(ac: BaseAudioContext): AudioNode {
  const hit = buses.get(ac)
  if (hit) return hit
  if (typeof ac.createGain !== 'function') return ac.destination
  const fader = ac.createGain()
  fader.gain.value = parkSfxLevel()
  let tail: AudioNode = fader
  try {
    // 只当安全限幅：-6 dBFS 以上 20:1 快压，平时不动声音。
    const lim = ac.createDynamicsCompressor()
    lim.threshold.value = -6
    lim.knee.value = 0
    lim.ratio.value = 20
    lim.attack.value = 0.003
    lim.release.value = 0.25
    fader.connect(lim)
    tail = lim
  } catch {
    /* 测试假 ctx 没有限幅器：推子直连 */
  }
  tail.connect(ac.destination)
  buses.set(ac, fader)
  live.set(fader, ac)
  listen()
  return fader
}

/** 玩家此刻是否坐在设施上 / 在玩小游戏（runtime 每帧报）。 */
export function setParkBgmDuck(on: boolean): void {
  duckOn = on
}

export function parkBgmDuckOn(): boolean {
  return duckOn
}
