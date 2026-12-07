// 首屏视野半径：崩溃恢复、弱网时先用短视野（IDOK-495 / IDOK-715）。IDOK-1128 从 main.ts 拆出，start() 开头调用一次。
import {compactTextures} from '../compact-textures'
import {armCrashGuard, markCrashReported, readCrashReported, takeCrash} from '../crash-guard'
import {previousEntry} from '../entry-trace'
import {isWeakNetwork} from '../lib/network'
import {setFogMetrics} from '../look/time'
import {loadRenderConfig, RenderRangeStore} from '../render-range'
import {captureSignal} from '../sentry'

export function initRenderRange(params: URLSearchParams) {
  const crash = compactTextures && !params.has('verify') ? takeCrash(sessionStorage) : null
  const renderConfig = loadRenderConfig(params)
  // The page was killed for memory: come back with the short range, unless the player chose one.
  // IDOK-495: same on a weak network (saveData / 2g / 3g / ?net=slow) — the first ring then fits the link.
  const weakRange = isWeakNetwork() && !crash?.reduced && renderConfig.source === 'default'
  const reducedRange = (!!crash?.reduced && renderConfig.source === 'default') || weakRange
  const rangeStore = new RenderRangeStore(
    reducedRange ? {preset: 'fast', radius: 256, source: 'default'} : renderConfig,
  )
  if (crash)
    armCrashGuard(sessionStorage, {
      get hidden() {
        return document.hidden
      },
      on(type, run) {
        if (type === 'hide') addEventListener('pagehide', run)
        else document.addEventListener('visibilitychange', run)
      },
    })
  if (crash?.crashed && !readCrashReported(sessionStorage)) {
    // 手机前台被系统杀掉属于产品事实而不是错误：降为 info，每标签页只报一次（IDOK-715 J）
    markCrashReported(sessionStorage)
    captureSignal(
      'Page reloaded after a foreground crash',
      {
        radius: rangeStore.getMetrics().radius,
        dpr: devicePixelRatio,
        reduced: !!crash.reduced,
        previousEntry: previousEntry(),
      },
      {level: 'info', fingerprint: ['foreground-crash']},
    )
  }
  const initialMetrics = rangeStore.getMetrics()
  setFogMetrics(initialMetrics)
  return {crash, weakRange, reducedRange, rangeStore, initialMetrics}
}
