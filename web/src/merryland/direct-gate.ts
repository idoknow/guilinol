import type { Home } from '../ui/home'

/**
 * `?merryland=direct` 笑满天直达模式开关（实现见 direct.ts）。页面入口 entry.ts 最先读它：开了就不进标题页、
 * 不注册预缓存、不启动桂林主城引擎。正式站（rcpd.cc）仍守「线上只走站台」，那里只有 DEV / `?verify` 认这个参数。
 */
export function isMerrylandDirect(search: string, hostname: string, dev = Boolean(import.meta.env.DEV)): boolean {
  const params = new URLSearchParams(search)
  if (params.get('merryland') !== 'direct') return false
  return dev || params.has('verify') || !/(^|\.)rcpd\.cc$/i.test(hostname)
}

/** 直达模式不建标题页（省掉首页轮播图与直播挂件）：entry.ts 的 title 换成空壳，直达分支不会调到它。 */
export function directTitle(): Home {
  return { open() {}, close() {}, idle() {}, shown: false, launch: () => Promise.resolve() }
}

type PreWindow = Window & { __bootSlowTimers?: number[]; __mldPreTimers?: number[] }

/** 内联底幕自己的「网络较慢」计时器（index.html）。 */
const clearPreTimers = () => (window as PreWindow).__mldPreTimers?.splice(0).forEach(clearTimeout)

/** 撤掉主城 #boot 进城遮罩：index.html 见到 verify / mode 等深链参数会先亮出它，直达不启动主城，没人会关。 */
export function liftBoot(): void {
  const win = window as PreWindow
  win.__bootSlowTimers?.splice(0).forEach(clearTimeout)
  const boot = document.getElementById('boot')
  if (boot && !boot.hidden) boot.hidden = true
}

/** index.html 内联的「正在发车…」底幕（#mld-pre）：票根幕盖上后淡出移除；失败提示态不撤。 */
export function dropPre(fade = true): void {
  const pre = document.getElementById('mld-pre')
  if (!pre || pre.dataset.failed) return
  clearPreTimers()
  if (!fade) {
    pre.remove()
    return
  }
  pre.style.transition = 'opacity .32s ease'
  pre.style.opacity = '0'
  setTimeout(() => {
    if (!pre.dataset.failed) pre.remove()
  }, 360)
}

/** 启动失败兜底：底幕（已撤就现建，样式在 index.html 内联）写上提示，默认轻点 / 按键整页重进。 */
export function failPre(text: string, retry = true): void {
  let pre = document.getElementById('mld-pre')
  if (!pre) {
    pre = document.createElement('div')
    pre.id = 'mld-pre'
    pre.append(document.createElement('p'))
    document.body.append(pre)
  }
  clearPreTimers()
  pre.dataset.failed = '1'
  pre.hidden = false
  pre.style.opacity = '1'
  const line = pre.querySelector('p')
  if (line) line.textContent = text
  if (!retry) return
  const again = () => location.reload()
  window.addEventListener('pointerdown', again, { once: true })
  window.addEventListener('keydown', again, { once: true })
}
