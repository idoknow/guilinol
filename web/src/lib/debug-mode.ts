// 环境变量控制的 DEBUG 模式（支持构建时 GLOL_DEBUG/VITE_GLOL_DEBUG 或运行时后端 /api/health 返回 debug: true）。
let debugEnabled = typeof __GLOL_DEBUG__ !== 'undefined' && __GLOL_DEBUG__
const listeners = new Set<(enabled: boolean) => void>()
let probed = false

function setDebugEnabled(value: boolean) {
  if (debugEnabled === value) return
  debugEnabled = value
  for (const listener of listeners) listener(debugEnabled)
}

function probeRuntimeDebug() {
  if (probed || debugEnabled || typeof fetch === 'undefined') return
  probed = true
  void fetch('/api/health', {cache: 'no-store'})
    .then(res => (res.ok ? res.json() : null))
    .then((data: {debug?: unknown} | null) => {
      if (data?.debug === true) setDebugEnabled(true)
    })
    .catch(() => {})
}

export function isDebugMode(): boolean {
  probeRuntimeDebug()
  return debugEnabled
}

export function onDebugMode(listener: (enabled: boolean) => void): () => void {
  probeRuntimeDebug()
  listeners.add(listener)
  listener(debugEnabled)
  return () => listeners.delete(listener)
}

let banner: HTMLElement | null = null

/** 在页面顶部居中展示醒目的 DEBUG 环境横幅，提醒不要用于生产。 */
export function mountDebugBanner() {
  if (typeof document === 'undefined') return
  onDebugMode(enabled => {
    if (!enabled) {
      banner?.remove()
      banner = null
      return
    }
    if (banner?.isConnected) return
    const el = document.createElement('div')
    el.className = 'glol-debug-banner'
    el.setAttribute('role', 'status')
    el.textContent = 'DEBUG 环境 · 请勿用于生产'
    Object.assign(el.style, {
      position: 'fixed',
      top: 'max(8px, env(safe-area-inset-top))',
      left: '50%',
      transform: 'translateX(-50%)',
      zIndex: '9999',
      padding: '4px 12px',
      borderRadius: '999px',
      background: 'rgba(180, 42, 26, 0.92)',
      color: '#fff8ec',
      border: '1px solid rgba(255, 224, 160, 0.65)',
      boxShadow: '0 2px 10px rgba(0, 0, 0, 0.28)',
      font: '600 12px/1.4 system-ui, -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif',
      letterSpacing: '0.08em',
      whiteSpace: 'nowrap',
      pointerEvents: 'none',
      userSelect: 'none',
    })
    document.body.append(el)
    banner = el
  })
}
