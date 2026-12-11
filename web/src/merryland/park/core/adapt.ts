/**
 * 帧时自适应画质（12-10，老板：本机先满血；负载高就降画质 / 特效保流畅，流畅度第一、手机尤其；票根 = 拍照 = 展示满血）。
 *
 * 起步一律满血（第 0 级），按实测帧时（EMA）逐级让，回落按反序逐级还：
 * - 桌面：1 倒影只留天际线层 + 阴影收近 → 2 像素比 ×0.85 → 3 像素比 ×0.7 + 关特效 → 4 关太阳阴影；
 * - 手机：1 像素比 ×0.85 → 2 ×0.7 → 3 ×0.6 → 4 关特效（人群也已收到 ≥ 0.95 才关）。手机本就不画倒影、不投影；
 *   降档节奏比桌面快一倍（1 s 一级），流畅优先。
 * 人群名额（park.ts 帧压力）照旧另算：桌面帧慢立即计入；手机先让像素比扛，像素比到底才计入。
 * 任何档都不碰主体可见性：特效只在绘制那一下临时藏（模块自己的显隐不动），阴影只淡到 0（不改 castShadow，不重编材质）。
 *
 * 满血时刻：`pause()`（拍票根 / 出片，可嵌套）与 `showcase`（自由机位 / 宣传片机位）期间有效档恒为 0，
 * 像素比还给宿主；恢复后帧计时重新起算（出片那几帧的长帧不计）。
 * 自动化环境（navigator.webdriver）不启用：无头后台节流会误伤验收计数。
 */
import * as THREE from 'three'
import type {MldTier} from './types.ts'

/** 一级画质：像素比倍率、特效开关、倒影最少收到哪一层、阴影收近 / 关。 */
export interface AdaptRung {
  readonly dpr: number
  readonly fx: boolean
  /** 倒影档下限：0 全量 / 1 天际线 + 桥梁镜像 / 2 只天际线（pass-yield 的 MirrorLevel 取两者较粗）。 */
  readonly mirrorMin: 0 | 1 | 2
  readonly shadowNear: boolean
  readonly shadowOff: boolean
  /** 这一级要等人群压力先收到该值以上才降（手机关特效前先减人）。 */
  readonly needPressure: number
}

const FULL: AdaptRung = {dpr: 1, fx: true, mirrorMin: 0, shadowNear: false, shadowOff: false, needPressure: 0}

export const ADAPT_LADDER: Readonly<Record<MldTier, readonly AdaptRung[]>> = {
  desktop: [
    FULL,
    {...FULL, mirrorMin: 2, shadowNear: true},
    {...FULL, dpr: 0.85, mirrorMin: 2, shadowNear: true},
    {...FULL, dpr: 0.7, fx: false, mirrorMin: 2, shadowNear: true},
    {...FULL, dpr: 0.7, fx: false, mirrorMin: 2, shadowNear: true, shadowOff: true},
  ],
  mobile: [
    FULL,
    {...FULL, dpr: 0.85},
    {...FULL, dpr: 0.7},
    {...FULL, dpr: 0.6},
    {...FULL, dpr: 0.6, fx: false, needPressure: 0.95},
  ],
}

/** 帧时阈值（ms）：EMA 高于 slow 降一级；低于 calm 且持续 recoverMs 才还一级。 */
export const ADAPT_SLOW_MS = 21
export const ADAPT_CALM_MS = 17.5
/** 降档最短间隔（ms）：手机快一倍。 */
export const ADAPT_DOWN_MS: Readonly<Record<MldTier, number>> = {desktop: 2000, mobile: 1000}
export const ADAPT_RECOVER_MS = 6000
/** 像素比下限（宿主像素比本身更低时以宿主为准）。 */
export const ADAPT_DPR_MIN = 0.6

export interface FrameAdaptOptions {
  readonly tier: MldTier
  /** false = 不按帧时降档（自动化环境）；pause / showcase 照常生效。 */
  readonly enabled: boolean
}

export interface FrameAdapt {
  /** 当前有效档（暂停 / 展示时为 FULL）。 */
  readonly rung: AdaptRung
  readonly level: number
  readonly paused: boolean
  /** pause() 计数 > 0（出片中）：不采样、不改像素比、不动人群名额。 */
  readonly held: boolean
  /**
   * 每帧采样一次：更新帧时 EMA、按需换档。返回给人群压力用的慢帧系数（0 不慢 / 1 临界 / >1 超出倍数）。
   * `pressure` = park 当前人群压力（0–1），决定 needPressure 档能否下。暂停 / 展示时不采样、返回 0。
   */
  sample(now: number, pressure: number): number
  /** 有效档自上次取过之后变了（含暂停 / 展示切换）：取一次即清。 */
  takeChanged(): boolean
  pause(): void
  resume(now: number): void
  setShowcase(on: boolean): void
  /** 调试：钉住某级（-1 = 解除）。 */
  force(level: number, now: number): void
  stats(): {readonly level: number; readonly frameMs: number; readonly paused: boolean; readonly showcase: boolean}
}

export function createFrameAdapt(o: FrameAdaptOptions): FrameAdapt {
  const ladder = ADAPT_LADDER[o.tier]
  const at = (i: number): AdaptRung => ladder[i] ?? FULL
  const top = ladder.length - 1
  const downMs = ADAPT_DOWN_MS[o.tier]
  let level = 0
  let frameMs = 16.7
  let lastAt = 0
  let movedAt = 0
  let pausedN = 0
  let showcase = false
  let pinnedUntil = 0
  let lastRung: AdaptRung = FULL
  const full = () => pausedN > 0 || showcase
  const api: FrameAdapt = {
    get rung() {
      return full() ? FULL : at(level)
    },
    get level() {
      return full() ? 0 : level
    },
    get paused() {
      return full()
    },
    get held() {
      return pausedN > 0
    },
    sample(now, pressure) {
      if (!o.enabled || full()) return 0
      const ms = lastAt > 0 ? now - lastAt : 16.7
      lastAt = now
      // 切页 / 卡死回来的超长帧不计入
      if (ms < 250) frameMs += (ms - frameMs) * 0.05
      if (now >= pinnedUntil) {
        if (
          frameMs > ADAPT_SLOW_MS &&
          now - movedAt >= downMs &&
          level < top &&
          pressure >= at(level + 1).needPressure
        ) {
          level++
          movedAt = now
        } else if (
          frameMs < ADAPT_CALM_MS &&
          now - movedAt >= ADAPT_RECOVER_MS &&
          level > 0 &&
          (o.tier !== 'mobile' || pressure <= 0 || at(level - 1).dpr === at(level).dpr)
        ) {
          // 手机还原顺序：先回特效，人群随压力自然回，人群回满后才回像素比
          level--
          movedAt = now
        }
      }
      const slow = frameMs > 25 ? frameMs / 25 : frameMs < 19 ? 0 : 1
      // 手机先让像素比扛：像素比还没到底，帧慢不减人
      return o.tier === 'mobile' && at(level).dpr > at(top).dpr ? Math.min(slow, 0.99) : slow
    },
    takeChanged() {
      const r = api.rung
      if (r === lastRung) return false
      lastRung = r
      return true
    },
    pause() {
      pausedN++
    },
    resume(now) {
      if (pausedN === 0 || --pausedN > 0) return
      lastAt = 0
      movedAt = now
    },
    setShowcase(on) {
      if (showcase === on) return
      showcase = on
      lastAt = 0
    },
    force(l, now) {
      if (l < 0) {
        pinnedUntil = 0
        return
      }
      level = Math.max(0, Math.min(top, l))
      pinnedUntil = now + 60_000
    },
    stats: () => ({level, frameMs: Math.round(frameMs * 10) / 10, paused: pausedN > 0, showcase}),
  }
  return api
}

/** 宿主像素比同步：园区按倍率改，宿主自己改过（resize / 主城自适应）就以它为新基准；restore 还给宿主。 */
export function createDprSync() {
  let host = 0
  let applied = 0
  let renderer: THREE.WebGLRenderer | null = null
  return {
    sync(r: THREE.WebGLRenderer, scale: number) {
      renderer = r
      const cur = r.getPixelRatio()
      if (applied === 0 || Math.abs(cur - applied) > 1e-3) host = cur
      const want = scale >= 1 ? host : Math.max(Math.min(ADAPT_DPR_MIN, host), Math.round(host * scale * 20) / 20)
      if (Math.abs(want - cur) > 1e-3) r.setPixelRatio(want)
      applied = want
    },
    /** 只在园区改过、宿主之后没再改时还原。 */
    restore() {
      if (
        renderer &&
        applied > 0 &&
        host > 0 &&
        Math.abs(renderer.getPixelRatio() - applied) < 1e-3 &&
        Math.abs(applied - host) > 1e-3
      ) {
        renderer.setPixelRatio(host)
      }
      applied = 0
    },
    stats: () => ({hostDpr: host, appliedDpr: applied}),
  }
}

// 可关的特效：点精灵 / 加色混合 / 名字带 fx、particle、confetti、sparkle 的网格（不含主体、水面、接触阴影）
const FX_NAME = /(^|[-:._])(v?fx|particles?|confetti|sparkles?|mood-air)([-:._]|$)/i
export function cuttableFx(o: THREE.Object3D): boolean {
  // userData.mldKeep：玩法信息（如过山车神秘单词字牌），降档也不藏
  if (o.userData.mldKeep === true) return false
  if ((o as THREE.Points).isPoints || FX_NAME.test(o.name)) return true
  const m = (o as THREE.Mesh).material
  return !!m && !Array.isArray(m) && m.blending === THREE.AdditiveBlending
}

/** 绘制那一下临时藏特效：hide() 在 render 前、show() 在 render 后（finally 里也要调）。2 s 重扫一次场景树（skip 的子树整棵跳过）。 */
export function createFxCut(root: THREE.Object3D, skip: (o: THREE.Object3D) => boolean) {
  const list: THREE.Object3D[] = []
  const hidden: THREE.Object3D[] = []
  let scanAt = -Infinity
  // skip 掉的整棵子树都不进（远景代理组里的合批不当特效藏）
  const walk = (o: THREE.Object3D) => {
    for (const c of o.children) {
      if (skip(c)) continue
      if (cuttableFx(c)) list.push(c)
      walk(c)
    }
  }
  return {
    hide(now: number) {
      if (now - scanAt > 2000) {
        scanAt = now
        list.length = 0
        walk(root)
      }
      for (const o of list) {
        if (!o.visible) continue
        o.visible = false
        hidden.push(o)
      }
    },
    show() {
      for (const o of hidden) o.visible = true
      hidden.length = 0
    },
    count: () => list.length,
  }
}
