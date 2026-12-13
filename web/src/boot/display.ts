// 画布像素比（?dpr、自适应 DPR、手机档位、丢上下文后的降级）与视口尺寸同步。IDOK-1128 从 main.ts 拆出。
// 拥有 currentDpr 和缓存的视口宽高；其他系统经返回对象的只读 getter 读当前值。
import * as THREE from 'three'
import {AdaptiveDprController, initialAdaptiveDpr} from '../lib/adaptive-dpr'
import {readWebGLDprPenalty} from '../lib/webgl-recovery'
import type {gfxState} from '../look/gfx-state'
import {gfxPrefs, onGfxPrefs} from '../look/gfx-prefs'
import {isStrictMobileDevice} from '../render-range'
import {touchUi} from '../ui/input-mode'
import {createViewportSync} from '../viewport'
import type {ContextLossHooks} from './webgl-context'

export function createDisplay(
  renderer: THREE.WebGLRenderer,
  camera: THREE.PerspectiveCamera,
  params: URLSearchParams,
  gfx: ReturnType<typeof gfxState>,
  hooks: ContextLossHooks,
) {
  const dprQuery = params.get('dpr')
  const forcedDprParam = dprQuery && dprQuery !== 'auto' ? parseFloat(dprQuery) : NaN
  const forcedDpr =
    Number.isFinite(forcedDprParam) && forcedDprParam > 0 ? Math.min(Math.max(forcedDprParam, 0.5), 2) : null
  const adaptiveDprEnabled = forcedDpr === null && (dprQuery === 'auto' || !params.has('verify'))
  const mobilePerfProfile = isStrictMobileDevice()
  const isMobileLowNoMirror = () => mobilePerfProfile && gfx.quality === 'low'
  let webglDprPenalty = readWebGLDprPenalty(typeof sessionStorage !== 'undefined' ? sessionStorage : null)
  function dprBounds() {
    const native = Math.max(0.5, devicePixelRatio || 1)
    if (forcedDpr !== null) return {min: forcedDpr, max: forcedDpr}
    // IDOK-1173：渲染比例（50–100%）按设备上限等比缩，100% 与改版前一致。
    const baseMax = Math.min(native, mobilePerfProfile ? 1.1 : touchUi() ? 1.25 : 1.5) * gfxPrefs().renderScale
    const max = Math.max(0.5, baseMax - webglDprPenalty)
    return {min: Math.min(0.75, max), max}
  }
  let currentDpr = initialAdaptiveDpr(dprBounds(), mobilePerfProfile)
  const dprController = new AdaptiveDprController({mobile: mobilePerfProfile})
  function applyDpr(next: number) {
    const rounded = Math.round(next * 20) / 20
    if (Math.abs(rounded - currentDpr) < 0.01) return
    currentDpr = rounded
    renderer.setPixelRatio(currentDpr)
  }
  hooks.readQuality = () => gfx.quality
  hooks.readDpr = () => currentDpr
  hooks.downgradeForContextLoss = () => {
    let changed = false
    const nextPenalty = Math.max(
      webglDprPenalty,
      readWebGLDprPenalty(typeof sessionStorage !== 'undefined' ? sessionStorage : null),
      0.25,
    )
    if (nextPenalty > webglDprPenalty) {
      webglDprPenalty = nextPenalty
      changed = true
    }
    if (gfx.quality === 'high') {
      gfx.select('mid')
      changed = true
    } else if (gfx.quality === 'mid') {
      gfx.select('low')
      changed = true
    }
    if (forcedDpr === null) {
      const {min, max} = dprBounds()
      const lowered = Math.min(max, Math.max(min, Math.round((currentDpr - 0.25) * 20) / 20))
      if (lowered < currentDpr - 0.01) {
        applyDpr(lowered)
        dprController.noteExternalChange(performance.now())
        changed = true
      }
    }
    return changed
  }
  const viewportSize = new THREE.Vector2()
  let cachedViewW = Math.max(1, innerWidth),
    cachedViewH = Math.max(1, innerHeight)
  function resize() {
    cachedViewW = Math.max(1, innerWidth)
    cachedViewH = Math.max(1, innerHeight)
    const {min, max} = dprBounds()
    currentDpr = Math.min(max, Math.max(min, currentDpr))
    renderer.setPixelRatio(currentDpr)
    renderer.setSize(cachedViewW, cachedViewH)
    camera.aspect = cachedViewW / cachedViewH
    camera.updateProjectionMatrix()
  }
  hooks.resize = resize
  // IDOK-480: iOS Safari can resume or rotate with a stale innerWidth/innerHeight on the resize
  // event (or none at all), leaving a portrait canvas in a landscape page. Re-check every frame.
  // perf: innerWidth/innerHeight force a synchronous layout when read after a DOM write. Read them on resize and
  // orientation events and at most twice a second (the IDOK-480 stale-size safety net stays).
  let pageW = innerWidth,
    pageH = innerHeight,
    pageZoom = window.visualViewport?.scale ?? 1,
    pageReadAt = performance.now()
  const readPage = () => {
    pageW = innerWidth
    pageH = innerHeight
    pageZoom = window.visualViewport?.scale ?? 1
    pageReadAt = performance.now()
  }
  window.addEventListener('resize', readPage)
  window.addEventListener('orientationchange', readPage)
  window.visualViewport?.addEventListener('resize', readPage)
  const viewport = createViewportSync({
    size: () => {
      if (performance.now() - pageReadAt > 500) readPage()
      return {width: pageW, height: pageH, zoom: pageZoom}
    },
    applied: () => renderer.getSize(viewportSize),
    resize,
  })
  resize()
  window.addEventListener('resize', resize)
  let lastScale = gfxPrefs().renderScale
  onGfxPrefs(next => {
    if (next.renderScale === lastScale) return
    lastScale = next.renderScale
    // 调高比例时直接升到新上限，免得自适应 DPR 慢慢爬；调低由 resize 夹到新上限。
    if (forcedDpr === null) currentDpr = dprBounds().max
    resize()
    dprController.noteExternalChange(performance.now())
  })
  return {
    adaptiveDprEnabled,
    mobilePerfProfile,
    isMobileLowNoMirror,
    dprBounds,
    dprController,
    applyDpr,
    viewport,
    get currentDpr() {
      return currentDpr
    },
    get cachedViewW() {
      return cachedViewW
    },
    get cachedViewH() {
      return cachedViewH
    },
  }
}
