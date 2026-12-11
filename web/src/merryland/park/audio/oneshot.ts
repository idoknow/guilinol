/**
 * 园区一次性音效口（L2 · WebAudio）：彩蛋 / 插件「某一瞬间响一声」用，声音本身由调用方的 voice 合成。
 *
 * 规则与园区现有音效（ambience.ts 点声源、extras/*\/audio.ts 小游戏音效）一致：
 * - 借主城共享的 AudioContext（city-audio.ts）：不新建、不关闭；没有 / 没在跑就静默跳过。
 * - 用户手势前不出声：浏览器有 navigator.userActivation 就要求 hasBeenActive，并且 ctx 必须 running。
 * - 静音跟乘坐音效同一个开关（localStorage glol.rideSoundMuted = '1'）；后台标签页（document.hidden）不出声。
 * - 夜里不额外压低（园区只有 BGM 夜里 -4 dB，点声源 / 小游戏音效昼夜同响）。
 * - 距离衰减用 mix.ts 的 distanceGain（refM 内满响，往外 inverse + 余弦窗，radiusM 处归零）。
 *
 * 用法：`const port = createOneShotPort()`；`port.play(voice, { dist, refM, radiusM, vel })`，返回实际增益（0 = 没出声）。
 * voice(ac, out, t, vel) 在 t 时刻往 out 里排好节点并返回它的发声源（端口负责收尾与 dispose 时掐断）；节点播完自断。
 */
import { existingCityAudio } from '../../../city-audio.ts'
import { distanceGain } from './mix.ts'
import { parkSfxOut } from './park-out.ts'

const MUTE_KEY = 'glol.rideSoundMuted'
/** 端口总推子（与 extras/*\/audio.ts 的 0.4–0.42 同档）。 */
export const ONE_SHOT_MASTER = 0.42
/** 起声提前量：排到 currentTime 之后一点点，避免首个采样被截。 */
const LEAD_S = 0.005

/** 一次性音效的合成函数：在 t 时刻往 out 排节点，返回发声源。 */
export type OneShotVoice = (ac: BaseAudioContext, out: AudioNode, t: number, vel: number) => readonly AudioScheduledSourceNode[] | void

export interface OneShotPlay {
  /** 声源离听者多远（米）；不给 = 就在耳边。 */
  readonly dist?: number
  /** 满响半径（米），默认 4。 */
  readonly refM?: number
  /** 听得到的最远距离（米），默认 40。 */
  readonly radiusM?: number
  /** 力度 0..1（传给 voice）。 */
  readonly vel?: number
}

export interface OneShotPort {
  /** 此刻能不能出声（手势 / 静音 / 后台 / AudioContext 全过）。 */
  ready(): boolean
  /** 播一下；返回实际增益（vel × 距离衰减），0 = 没出声。 */
  play(voice: OneShotVoice, o?: OneShotPlay): number
  /** 当前 AudioContext 时刻（没接上 = 0）。 */
  now(): number
  /** 掐断还在响的、断开总推子（不关共享 AudioContext）。 */
  dispose(): void
}

export interface OneShotDeps {
  readonly master?: number
  /** 测试注入：取 AudioContext（默认 city-audio 共享的那个）。 */
  readonly context?: () => BaseAudioContext | null
  readonly muted?: () => boolean
  readonly hidden?: () => boolean
  /** 页面是否已有过用户手势。 */
  readonly activated?: () => boolean
}

export function rideSoundMuted(): boolean {
  try {
    return globalThis.localStorage?.getItem(MUTE_KEY) === '1'
  } catch {
    return false
  }
}

export function pageHidden(): boolean {
  return typeof document !== 'undefined' && Boolean(document.hidden)
}

/** 有 userActivation 就看 hasBeenActive；老内核没有这个 API 就交给 ctx.state === 'running'（自动播放策略同样卡手势）。 */
export function userActivated(): boolean {
  const ua = (globalThis.navigator as (Navigator & { userActivation?: { hasBeenActive?: boolean } }) | undefined)?.userActivation
  return ua && typeof ua.hasBeenActive === 'boolean' ? ua.hasBeenActive : true
}

/** 一次性音效的距离增益：refM 内 1，往外与园区点声源同一条衰减曲线，radiusM 外 0。 */
export function oneShotGain(dist: number | undefined, refM = 4, radiusM = 40): number {
  if (dist === undefined) return 1
  return distanceGain(dist, refM, radiusM)
}

export function createOneShotPort(deps: OneShotDeps = {}): OneShotPort {
  const master = deps.master ?? ONE_SHOT_MASTER
  const getCtx = deps.context ?? (() => existingCityAudio())
  const muted = deps.muted ?? rideSoundMuted
  const hidden = deps.hidden ?? pageHidden
  const activated = deps.activated ?? userActivated
  let ctx: BaseAudioContext | null = null
  let out: GainNode | null = null
  const live = new Set<AudioScheduledSourceNode>()

  const ready = (): BaseAudioContext | null => {
    if (muted() || hidden() || !activated()) return null
    const ac = getCtx()
    if (!ac || ac.state !== 'running') return null
    if (ac !== ctx) {
      out?.disconnect()
      ctx = ac
      out = ac.createGain()
      out.gain.value = master
      out.connect(parkSfxOut(ac))
    }
    return ac
  }

  return {
    ready: () => ready() !== null,
    now: () => ctx?.currentTime ?? 0,
    play(voice, o = {}) {
      const ac = ready()
      if (!ac || !out) return 0
      const vel = Math.max(0, Math.min(1, o.vel ?? 1))
      const k = vel * oneShotGain(o.dist, o.refM, o.radiusM)
      if (k <= 0.01) return 0
      const srcs = voice(ac, out, ac.currentTime + LEAD_S, k) ?? []
      for (const s of srcs) {
        live.add(s)
        s.addEventListener('ended', () => live.delete(s), { once: true })
      }
      return k
    },
    dispose() {
      for (const s of live) {
        try {
          s.stop()
        } catch {
          /* 已停 */
        }
      }
      live.clear()
      out?.disconnect()
      out = null
      ctx = null
    },
  }
}
