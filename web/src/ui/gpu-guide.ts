import './gpu-guide.css'
import {safeShowModal} from '../lib/dom-guards'
import {browserGuide, detectBrowser, isMobileDevice, probeGpu, type GpuProbe} from '../lib/gpu-probe'

/**
 * IDOK-962 硬件加速引导。entry.ts 在标题页之前调用一次：电脑上检测到软件渲染（或 WebGL 完全不可用）时，
 * 弹一张卡片说明原因、按浏览器给出设置步骤和可复制的设置页地址。
 * 浏览器不允许网页打开 chrome:// / edge:// 页面，也不允许网页改这个设置，所以只能复制地址让玩家自己粘贴。
 * URL 参数 `?gpucheck=force` 强制显示（验收用），`?gpucheck=off` 关闭检测。
 */

const MUTE_KEY = 'glol.gpuGuide.mute'
const SEEN_KEY = 'glol.gpuGuide.seen'

const store = (s: () => Storage, key: string, value?: string) => {
  try { if (value === undefined) return s().getItem(key); s().setItem(key, value) } catch { /* private mode */ }
  return null
}

export function maybeShowGpuGuide(params: URLSearchParams = new URLSearchParams(location.search)): GpuProbe | null {
  const mode = params.get('gpucheck')
  if (mode === 'off') return null
  const force = mode === 'force'
  const uaData = (navigator as Navigator & {userAgentData?: {brands?: {brand: string}[]; mobile?: boolean}}).userAgentData
  const coarseOnly = matchMedia('(pointer:coarse)').matches && !matchMedia('(any-pointer:fine)').matches
  if (!force) {
    // Automated browsers (Playwright on SwiftShader) and phones / tablets (no such switch) never see it.
    if (navigator.webdriver || isMobileDevice(navigator.userAgent, uaData, coarseOnly, navigator.maxTouchPoints ?? 0)) return null
    if (store(() => localStorage, MUTE_KEY) || store(() => sessionStorage, SEEN_KEY)) return null
  }
  const probe = force ? {verdict: 'software' as const, renderer: ''} : probeGpu()
  if (probe.verdict === 'hardware') return probe
  // A forced preview must not hide the real check later in this tab.
  if (!force) store(() => sessionStorage, SEEN_KEY, '1')
  show(probe, detectBrowser(navigator.userAgent, uaData))
  return probe
}

function show(probe: GpuProbe, browser: ReturnType<typeof detectBrowser>) {
  const guide = browserGuide(browser)
  const card = document.createElement('dialog')
  card.className = 'ui-panel gpu-guide'
  card.tabIndex = -1
  card.setAttribute('aria-labelledby', 'gpu-guide-title')
  card.dataset.verdict = probe.verdict
  const why = probe.verdict === 'none'
    ? '浏览器现在没法调用显卡（WebGL 不可用），3D 城市可能打不开。多数是因为关掉了「硬件加速」。'
    : '浏览器正在用 CPU 代替显卡画 3D 画面，会非常卡（通常每秒只有几帧）。多数是因为关掉了「硬件加速」。'
  card.innerHTML = `
<header class="gpu-guide-head"><span class="gpu-guide-seal" aria-hidden="true">显</span><h2 id="gpu-guide-title">打开硬件加速，画面才流畅</h2></header>
<div class="gpu-guide-body">
<p class="gpu-guide-why"></p>
<ol></ol>
<div class="gpu-guide-url" hidden><input readonly aria-label="设置页地址"><button type="button" class="ui-btn ui-btn--line" data-act="copy">复制</button></div>
<p class="gpu-guide-note"></p>
</div>
<footer class="gpu-guide-actions"><button type="button" class="ui-btn ui-btn--ghost" data-act="mute">不再提示</button><button type="button" class="ui-btn ui-btn--paper" data-act="ok">知道了</button></footer>`
  card.querySelector('.gpu-guide-why')!.textContent = why
  const list = card.querySelector('ol')!
  for (const step of guide.steps) list.append(Object.assign(document.createElement('li'), {textContent: step}))
  const note = card.querySelector('.gpu-guide-note')!
  note.textContent = guide.url
    ? `浏览器不允许网页直接打开设置页：复制上面的地址，粘贴到新标签页的地址栏回车。已经开着仍然卡，请更新显卡驱动或不要在远程桌面里玩。`
    : '已经开着仍然卡，请更新显卡驱动，或换用 Chrome / Edge，或不要在远程桌面里玩。'
  if (guide.url) {
    const row = card.querySelector<HTMLElement>('.gpu-guide-url')!
    const input = row.querySelector('input')!
    input.value = guide.url
    row.hidden = false
    input.addEventListener('focus', () => input.select())
    const copy = row.querySelector<HTMLButtonElement>('[data-act=copy]')!
    copy.addEventListener('click', async () => {
      let ok = false
      try { await navigator.clipboard.writeText(guide.url!); ok = true } catch {
        input.select()
        try { ok = document.execCommand('copy') } catch { /* ignore */ }
      }
      copy.textContent = ok ? '已复制' : '请手动复制'
    })
  }
  // safeShowModal falls back to the open attribute where <dialog> is not native; close() may not exist there.
  const close = () => {
    try { if (typeof card.close === 'function' && card.open) card.close() } catch { /* fallback below */ }
    card.removeAttribute('open')
    card.remove()
  }
  card.querySelector('[data-act=ok]')!.addEventListener('click', close)
  card.querySelector('[data-act=mute]')!.addEventListener('click', () => { store(() => localStorage, MUTE_KEY, '1'); close() })
  card.addEventListener('close', () => card.remove())
  document.body.append(card)
  safeShowModal(card)
  card.focus({preventScroll: true})
}
