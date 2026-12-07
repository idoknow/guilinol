/**
 * IDOK-962 Is the browser drawing with the graphics card? Desktop browsers with 硬件加速 switched off (or without a
 * working GPU driver) fall back to a CPU rasteriser — SwiftShader / Microsoft Basic Render Driver / llvmpipe — and the
 * city runs at ~5 fps (prod telemetry 2026-11-27..12-04: 38 of 1445 desktop sessions, median 5.4 fps vs 59).
 *
 * A web page cannot read or change the browser setting itself, but WebGL tells us the outcome:
 *  · `failIfMajorPerformanceCaveat` refuses a context that would be software-rendered (or on a blocklisted driver);
 *  · the unmasked renderer string names the software rasteriser;
 *  · newer Chrome/Edge refuse WebGL entirely without a GPU, so "no context at all" counts too.
 * Pure helpers are exported for tests; `probeGpu()` touches the DOM and costs one throw-away context (~5–30 ms).
 */

export type GpuVerdict = 'hardware' | 'software' | 'none'
export type BrowserId = 'edge' | 'chrome' | 'qq' | '360' | 'sogou' | 'opera' | 'firefox' | 'safari' | 'other'

const SOFTWARE_RENDERER = /swiftshader|basic render|llvmpipe|softpipe|software (?:rasterizer|renderer)|mesa offscreen/i

export const isSoftwareRenderer = (renderer: string) => SOFTWARE_RENDERER.test(renderer)

type GL = WebGL2RenderingContext
// three ≥ r163 renders with WebGL 2 only, so a browser that offers just WebGL 1 counts as 'none'.
const context = (canvas: HTMLCanvasElement, caveat: boolean): GL | null => {
  const opts = {failIfMajorPerformanceCaveat: caveat, antialias: false, depth: false, stencil: false, powerPreference: 'high-performance' as const}
  try { return canvas.getContext('webgl2', opts) as GL | null } catch { return null }
}
const release = (gl: GL | null) => { try { gl?.getExtension('WEBGL_lose_context')?.loseContext() } catch { /* ignore */ } }

/**
 * IDOK-1182: can this browser make a WebGL 2 context at all? three ≥ r163 renders with WebGL 2 only, so a kernel
 * without it never draws a frame. Probed once and cached: the entry gate, the telemetry context and the GPU guide all
 * read the same answer, and only one throw-away context is ever created (~5–30 ms).
 */
let webgl2Once: boolean | undefined
export function supportsWebGL2(): boolean {
  if (webgl2Once !== undefined) return webgl2Once
  if (typeof document === 'undefined') return false
  const gl = context(document.createElement('canvas'), false)
  release(gl)
  webgl2Once = gl !== null
  return webgl2Once
}

/** 测试用：换掉 canvas 桩之后重新探测（线上不需要重置）。 */
export function resetWebGL2Probe() {
  webgl2Once = undefined
}

export interface GpuProbe { verdict: GpuVerdict; renderer: string }

export function probeGpu(): GpuProbe {
  if (typeof document === 'undefined') return {verdict: 'hardware', renderer: ''}
  // 连 WebGL 2 都拿不到就没有「软件渲染」这回事：省掉下面两次上下文创建，也和进场拦截、遥测用同一份结论。
  if (!supportsWebGL2()) return {verdict: 'none', renderer: ''}
  const fast = context(document.createElement('canvas'), true)
  if (fast) {
    let renderer = ''
    try {
      const ext = fast.getExtension('WEBGL_debug_renderer_info')
      renderer = String(ext ? fast.getParameter(ext.UNMASKED_RENDERER_WEBGL) : fast.getParameter(fast.RENDERER))
    } catch { /* masked */ }
    release(fast)
    return {verdict: isSoftwareRenderer(renderer) ? 'software' : 'hardware', renderer}
  }
  // The caveat refused it: either software rendering or no WebGL at all.
  const slow = context(document.createElement('canvas'), false)
  if (!slow) return {verdict: 'none', renderer: ''}
  let renderer = ''
  try {
    const ext = slow.getExtension('WEBGL_debug_renderer_info')
    renderer = String(ext ? slow.getParameter(ext.UNMASKED_RENDERER_WEBGL) : '')
  } catch { /* masked */ }
  release(slow)
  return {verdict: 'software', renderer}
}

interface UAData { brands?: {brand: string}[]; mobile?: boolean }

/** Which desktop browser, so the guide can name the right menu. Chinese shells first: they also claim Chrome. */
export function detectBrowser(ua: string, uaData?: UAData | null): BrowserId {
  const brands = (uaData?.brands ?? []).map(b => b.brand).join('|')
  if (/QQBrowser/i.test(ua)) return 'qq'
  if (/MetaSr|Sogou/i.test(ua)) return 'sogou'
  if (/QIHU|360SE|360EE/i.test(ua)) return '360'
  if (/Edg(?:e|A|iOS)?\//.test(ua) || /Microsoft Edge/.test(brands)) return 'edge'
  if (/OPR\/|Opera/.test(ua) || /Opera/.test(brands)) return 'opera'
  if (/Firefox\//.test(ua)) return 'firefox'
  if (/Google Chrome/.test(brands) || (/Chrome\//.test(ua) && !/Chromium/.test(brands))) return 'chrome'
  if (/Safari\//.test(ua) && /Version\//.test(ua)) return 'safari'
  return 'other'
}

/** Phones and tablets have no hardware-acceleration switch; the guide is desktop-only.
 *  `coarseOnly`: the page sees only coarse pointers; `maxTouchPoints`: navigator.maxTouchPoints. */
export function isMobileDevice(ua: string, uaData?: UAData | null, coarseOnly = false, maxTouchPoints = 0): boolean {
  if (uaData?.mobile) return true
  if (/Android|iPhone|iPad|iPod|HarmonyOS|Mobile/i.test(ua)) return true
  // iPadOS "desktop site" sends a Mac UA, even with a mouse or trackpad attached; real Macs report no touch points.
  if (/Macintosh/i.test(ua) && maxTouchPoints > 1) return true
  // Touch-only device with a desktop UA; a desktop without touch hardware is never skipped here.
  return coarseOnly && maxTouchPoints > 0
}

export interface BrowserGuide {
  name: string
  /** Settings page address to paste into the address bar; browsers forbid web pages from opening it directly. */
  url?: string
  steps: string[]
}

export function browserGuide(id: BrowserId): BrowserGuide {
  switch (id) {
    case 'edge': return {name: 'Edge', url: 'edge://settings/system/manageSystem', steps: ['打开「设置 → 系统和性能 → 系统」', '打开「在可用时使用图形加速」', '点「重启」按钮让浏览器重新打开']}
    case 'chrome': return {name: 'Chrome', url: 'chrome://settings/system', steps: ['打开「设置 → 系统」', '打开「使用图形加速功能（如果可用）」', '点「重新启动」']}
    case 'opera': return {name: 'Opera', url: 'opera://settings/system', steps: ['打开「设置 → 系统」', '打开「使用硬件加速（如果可用）」', '重启浏览器']}
    case 'qq': return {name: 'QQ 浏览器', steps: ['右上角菜单 → 设置 → 高级', '勾选「使用硬件加速模式（如果可用）」', '重启浏览器']}
    case '360': return {name: '360 浏览器', steps: ['右上角菜单 → 设置 → 实验室 / 高级设置', '勾选「开启 GPU 硬件加速」，并切换到极速模式', '重启浏览器']}
    case 'sogou': return {name: '搜狗浏览器', steps: ['菜单 → 选项 → 高级', '勾选「启用 GPU 硬件加速」，并切换到高速模式', '重启浏览器']}
    case 'firefox': return {name: 'Firefox', url: 'about:preferences#general', steps: ['打开「设置 → 常规 → 性能」', '取消「使用推荐的性能设置」，再勾选「自动启用硬件加速」', '重启浏览器']}
    case 'safari': return {name: 'Safari', steps: ['Safari 没有硬件加速开关', '请检查是否开着「低电量模式」，或换 Chrome / Edge 试试']}
    default: return {name: '浏览器', steps: ['在浏览器设置里搜索「硬件加速」或「图形加速」', '打开它', '重启浏览器']}
  }
}
