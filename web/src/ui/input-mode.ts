// 输入模式单一事实来源（桌面键鼠 desktop ↔ 手机触屏 touch）：
// 1. 初始模式按设备能力推断：桌面操作系统（Windows / macOS / 非 Android Linux）默认 desktop，移动端 / 纯触屏默认 touch；
// 2. 运行期不再死绑静态媒体查询，而是以「用户最近的真实输入」实时切换：
//    - 按下键盘按键、鼠标点击/移动或滚轮操作 → 立即切为 desktop（过滤触屏后 650ms 内的模拟鼠标事件防误切）；
//    - 手指触摸屏幕（pointerType === 'touch' / touchstart）→ 立即切为 touch；
// 3. 同步写入 <html data-input-mode="desktop|touch">（触屏时额外带 data-touch="1" 兼容旧样式）并广播 glol:input-mode。

export const TOUCH_UI_QUERY = '(pointer:coarse) and (not (any-pointer:fine))'
export type InputMode = 'desktop' | 'touch'

const TOUCH_MOUSE_GRACE_MS = 650

function detectInitialMode(): InputMode {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return 'desktop'
  const ua = navigator.userAgent || ''
  const isMobileUa = /Android|iPhone|iPad|iPod|HarmonyOS|Mobile/i.test(ua)
  const isDesktopOs = /Windows NT|Macintosh|CrOS|Linux/i.test(ua) && !isMobileUa
  if (isMobileUa) return 'touch'
  if (isDesktopOs) return 'desktop'
  return typeof matchMedia === 'function' && matchMedia(TOUCH_UI_QUERY).matches ? 'touch' : 'desktop'
}

let mode: InputMode = detectInitialMode()
let lastTouchAt = mode === 'touch' ? performance.now() : -Infinity

function syncDom(next: InputMode) {
  if (typeof document === 'undefined') return
  const el = document.documentElement
  el.dataset.inputMode = next
  if (next === 'touch') el.dataset.touch = '1'
  else delete el.dataset.touch
}

/** 当前输入模式（'desktop' | 'touch'）。 */
export const inputMode = (): InputMode => mode

/** 当前是否处于触屏 UI 模式。 */
export const touchUi = (): boolean => mode === 'touch'

/** 显式切换输入模式，并在变化时同步 DOM 属性与广播事件。 */
export function setInputMode(next: InputMode) {
  if (next === mode) return
  mode = next
  syncDom(mode)
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('glol:input-mode', {detail: {mode}}))
  }
}

syncDom(mode)

if (typeof window !== 'undefined') {
  const fromTouch = () => {
    lastTouchAt = performance.now()
    setInputMode('touch')
  }
  const fromDesktop = (ignoreGrace = false) => {
    if (!ignoreGrace && performance.now() - lastTouchAt < TOUCH_MOUSE_GRACE_MS) return
    setInputMode('desktop')
  }

  window.addEventListener(
    'pointerdown',
    event => {
      if (event.pointerType === 'touch') fromTouch()
      else if (event.pointerType === 'mouse') fromDesktop()
    },
    {capture: true, passive: true},
  )
  window.addEventListener(
    'touchstart',
    () => {
      fromTouch()
    },
    {capture: true, passive: true},
  )
  window.addEventListener(
    'pointermove',
    event => {
      if (event.pointerType === 'mouse' && Math.hypot(event.movementX || 0, event.movementY || 0) >= 2) {
        fromDesktop()
      }
    },
    {capture: true, passive: true},
  )
  window.addEventListener(
    'wheel',
    event => {
      if (Math.abs(event.deltaY) >= 1 || Math.abs(event.deltaX) >= 1) fromDesktop()
    },
    {capture: true, passive: true},
  )
  window.addEventListener(
    'keydown',
    event => {
      // 任意真实按键（排除纯音量/媒体键与 IME 过程键）立刻切回桌面键鼠 UI
      if (event.isComposing || event.key === 'Unidentified' || event.key === 'Process') return
      if (/^(AudioVolume|Media|Browser|Launch)/.test(event.code)) return
      fromDesktop(true)
    },
    {capture: true, passive: true},
  )
}
