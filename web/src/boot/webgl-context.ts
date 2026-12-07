// 主画布 WebGL 上下文丢失与恢复：提示条、恢复看门狗（降画质 / 重载）、glGuard，以及 verify 下的丢失注入。
// IDOK-1128 从 main.ts 拆出。start() 自己的状态（步行着色器是否已预热、开场分块批次、帧时间戳、兜底帧）经 `owner`
// 回调按原顺序改；`hooks` 里的字段由后面的启动步骤补上，事件发生时读当时的值。
import type * as THREE from 'three'
import {createWebGLContextGuard} from '../shader-warmup'
import {createWebGLRestoreWatchdog, type WebGLRecoveryReport} from '../lib/webgl-recovery'
import {resetWaterMirror} from '../look/water'
import {invalidateSunShadows} from '../look/sun-shadows'
import {entryAgeMs, entrySnapshot} from '../entry-trace'
import {breadcrumb, captureSignal} from '../sentry'
import {hideGraphicsLost, showGraphicsLost} from '../ui/gl-lost'

export type ContextLossHooks = {
  notifyToast?: (text: string, ms?: number) => void
  saveStateBeforeReload?: () => void
  downgradeForContextLoss?: (lossesInWindow: number) => boolean
  readQuality: () => string
  readDpr: () => number
  /** The viewport resize, once the display is set up (was `onResizeReady`). */
  resize?: () => void
}

export function createContextLoss(
  renderer: THREE.WebGLRenderer,
  params: URLSearchParams,
  owner: {programsLost(): void; lostFrames(): void; restoreOpening(): void; resetClock(): void},
) {
  let contextLostBanner: HTMLDivElement | null = null
  const showContextLostBanner = (message = '画面中断了，正在恢复…') => {
    if (contextLostBanner) {
      const span = contextLostBanner.querySelector('span')
      if (span) span.textContent = message
      return
    }
    const bar = document.createElement('div')
    bar.className = 'update-pill show'
    bar.setAttribute('role', 'alert')
    bar.innerHTML = '<i aria-hidden="true">!</i><span></span><b role="button" tabindex="0">刷新</b>'
    const span = bar.querySelector('span')
    if (span) span.textContent = message
    const reload = () => location.reload()
    bar.querySelector('b')?.addEventListener('click', reload)
    bar.querySelector('b')?.addEventListener('keydown', event => {
      if (event.key === 'Enter' || event.key === ' ') reload()
    })
    document.body.append(bar)
    contextLostBanner = bar
  }
  const hideContextLostBanner = () => {
    contextLostBanner?.remove()
    contextLostBanner = null
    hideGraphicsLost()
  }
  const faultAllowed = import.meta.env.DEV || params.has('verify')
  const restoreTimeoutParam = faultAllowed ? Number(params.get('restoreTimeoutMs')) : NaN
  const restoreTimeoutMs =
    Number.isFinite(restoreTimeoutParam) && restoreTimeoutParam >= 200 ? restoreTimeoutParam : undefined
  const hooks: ContextLossHooks = {readQuality: () => 'unknown', readDpr: () => 1}
  const webglWatchdog = createWebGLRestoreWatchdog({
    timeoutMs: restoreTimeoutMs,
    storage: typeof sessionStorage !== 'undefined' ? sessionStorage : null,
    isVisible: () => document.visibilityState !== 'hidden',
    getQuality: () => hooks.readQuality(),
    getDpr: () => hooks.readDpr(),
    onDowngrade: losses => hooks.downgradeForContextLoss?.(losses) ?? false,
    onBeforeReload: () => {
      showContextLostBanner('画面未能恢复，正在重新载入…')
      hooks.saveStateBeforeReload?.()
    },
    reload: () => location.reload(),
    onManualFallback: () => {
      hideContextLostBanner()
      showGraphicsLost(() => {
        hooks.saveStateBeforeReload?.()
        location.reload()
      })
    },
    onReport(report: WebGLRecoveryReport) {
      // IDOK-781: a loss during the entry carries the entry's phase marks and its longest main-thread stalls.
      const entry = entrySnapshot()
      const detail = entry && entryAgeMs() < 120_000 ? {...report, entry} : {...report}
      breadcrumb('webglRecovery', detail)
      // 只有没恢复成功才值得一条 error：恢复成功也上报会把 H/9 的结局重复记一遍（IDOK-715 W）
      if (!report.recovered) captureSignal('webgl_recovery_failed', detail, {fingerprint: ['webgl_recovery_failed']})
    },
  })
  document.addEventListener('visibilitychange', () => {
    webglWatchdog.setVisible(document.visibilityState !== 'hidden')
  })
  let awaitingRestoredFrame = false
  function confirmRestoredFrame() {
    if (!awaitingRestoredFrame || glGuard.lost) return
    awaitingRestoredFrame = false
    webglWatchdog.onRestored()
    hideContextLostBanner()
    hooks.notifyToast?.('画面已恢复', 2400)
  }
  const glGuard = createWebGLContextGuard(renderer, {
    onLoopStopped: confirmRestoredFrame,
    onLost() {
      awaitingRestoredFrame = false
      owner.programsLost()
      showContextLostBanner()
      webglWatchdog.onLost()
      owner.lostFrames()
      console.warn('[webgl] context lost; rendering paused until restored')
    },
    onRestored(hasLoop) {
      owner.programsLost()
      hooks.resize?.()
      invalidateSunShadows()
      renderer.shadowMap.needsUpdate = true
      resetWaterMirror()
      owner.restoreOpening()
      owner.resetClock()
      awaitingRestoredFrame = true
      if (!hasLoop) confirmRestoredFrame()
    },
  })
  let activeLoseExt: {loseContext?: () => void; restoreContext?: () => void} | null = null
  function restoreWebGLContext() {
    if (activeLoseExt && typeof activeLoseExt.restoreContext === 'function') {
      try {
        activeLoseExt.restoreContext()
      } catch (err) {
        console.warn('[webgl] restoreContext failed', err)
      }
      return 'ext' as const
    }
    renderer.domElement.dispatchEvent(new Event('webglcontextrestored'))
    return 'synthetic' as const
  }
  function triggerWebGLContextLoss(restoreDelayMs = 800) {
    const canvas = renderer.domElement
    const gl = renderer.getContext()
    const ext = gl?.getExtension?.('WEBGL_lose_context') as {
      loseContext?: () => void
      restoreContext?: () => void
    } | null
    if (ext && typeof ext.loseContext === 'function') {
      activeLoseExt = ext
      ext.loseContext()
      if (restoreDelayMs > 0) window.setTimeout(() => restoreWebGLContext(), restoreDelayMs)
      return 'ext' as const
    }
    activeLoseExt = null
    canvas.dispatchEvent(new Event('webglcontextlost', {cancelable: true}))
    if (restoreDelayMs > 0) window.setTimeout(() => restoreWebGLContext(), restoreDelayMs)
    return 'synthetic' as const
  }
  return {
    glGuard,
    webglWatchdog,
    hooks,
    faultAllowed,
    showContextLostBanner,
    confirmRestoredFrame,
    restoreWebGLContext,
    triggerWebGLContextLoss,
    get awaitingRestoredFrame() {
      return awaitingRestoredFrame
    },
  }
}
