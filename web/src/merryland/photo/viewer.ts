/**
 * 票根相册（12-09）：拍完弹出的横版票根查看层，固定一屏不滚动。
 *
 * - 本次游园最近 ALBUM_CAP 张可左右翻（← / → 键、‹ › 按钮、手指左右划）；挤出相册的那张当场回收 blob URL；
 * - 保存（朱印主动作）/ 分享（系统分享面板，支持带图片分享时才出现）/ 关闭（匾）；Esc 由 ui.ts 统一处理；
 * - 版式：宽屏票在上、按键一排在下；横屏手机（宽高比 ≥ 19:10 或高 ≤ 460 px）票在左、按键竖排在右；
 *   按键可点区 44 px，桌面键鼠与触屏同一套；根节点保留 .mld-postcard 类（园区净屏规则与触屏防穿透都认它）。
 */
import type {TicketCaptureResult} from '../park/play/ticket-postcard.ts'

export const ALBUM_CAP = 6

export interface TicketViewerHooks {
  /** 打开时：净屏、收起地图 / 返程确认、释放指针锁定与移动输入。 */
  onOpen(): void
  onClose(): void
}

export interface TicketViewer {
  readonly root: HTMLElement
  readonly open: boolean
  /** 新出的一张：入相册并翻到它。 */
  show(res: TicketCaptureResult): void
  close(): void
  /** 打开时的翻页键（← / →）；处理了返回 true。 */
  key(e: KeyboardEvent): boolean
  dispose(): void
}

const STYLE_ID = 'mld-tkv-style'

const CSS = `
.mld-postcard{position:fixed;inset:0;z-index:30;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:16px;
  padding:max(16px,env(safe-area-inset-top)) max(18px,env(safe-area-inset-right)) max(16px,env(safe-area-inset-bottom)) max(18px,env(safe-area-inset-left));
  background:rgba(10,15,32,.9);pointer-events:auto;touch-action:none;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none}
.mld-postcard[hidden]{display:none}
.mld-tkv__stage{position:relative;flex:1 1 auto;align-self:stretch;min-width:0;min-height:0;max-width:1440px;margin:0 auto;width:100%}
.mld-tkv__img{position:absolute;inset:0;margin:auto;display:block;max-width:100%;max-height:100%;width:auto;height:auto;
  border-radius:10px;box-shadow:0 2px 0 rgba(0,0,0,.25),0 22px 52px rgba(0,0,0,.5);-webkit-user-drag:none;pointer-events:none}
.mld-tkv__img[data-in="1"]{animation:mld-tkv-in .32s cubic-bezier(.2,.8,.2,1)}
.mld-tkv__img[data-in="l"]{animation:mld-tkv-l .2s cubic-bezier(.2,.8,.2,1)}
.mld-tkv__img[data-in="r"]{animation:mld-tkv-r .2s cubic-bezier(.2,.8,.2,1)}
@keyframes mld-tkv-in{from{opacity:0;transform:translateY(14px) scale(.985)}to{opacity:1;transform:none}}
@keyframes mld-tkv-l{from{opacity:.2;transform:translateX(-26px)}to{opacity:1;transform:none}}
@keyframes mld-tkv-r{from{opacity:.2;transform:translateX(26px)}to{opacity:1;transform:none}}
@media (prefers-reduced-motion:reduce){.mld-tkv__img[data-in]{animation:none}}
.mld-tkv__rail{flex:0 0 auto;display:flex;align-items:center;justify-content:center;gap:10px}
.mld-postcard .mld-tkv__btn{height:44px;min-width:44px;padding:0 18px;gap:8px;font-size:15px}
.mld-postcard .mld-tkv__btn svg{width:19px;height:19px;flex:none}
.mld-tkv__btn[hidden],.mld-tkv__pager[hidden]{display:none}
.mld-tkv__pager{display:flex;align-items:center;gap:6px}
.mld-postcard .mld-tkv__nav{width:44px;padding:0}
.mld-tkv__count{min-width:54px;text-align:center;color:var(--mld-cream,#f7edd5);font:700 15px/1 var(--mld-num,Rockwell,Georgia,serif);letter-spacing:.08em;opacity:.88}
@media (min-aspect-ratio:19/10),(max-height:460px){
  .mld-postcard{flex-direction:row;gap:14px}
  .mld-tkv__stage{align-self:stretch;height:auto}
  .mld-tkv__rail{flex-direction:column;align-items:stretch;gap:8px;width:104px}
  .mld-postcard .mld-tkv__btn{padding:0 12px}
  .mld-tkv__pager{flex-wrap:wrap;justify-content:space-between;row-gap:4px}
  .mld-tkv__count{order:-1;width:100%;padding:4px 0}
}
`

const SVG_NS = 'http://www.w3.org/2000/svg'

/** 刻线小像：stroke = currentColor，24 网格。 */
function icon(paths: readonly string[]): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('fill', 'none')
  svg.setAttribute('stroke', 'currentColor')
  svg.setAttribute('stroke-width', '1.8')
  svg.setAttribute('stroke-linecap', 'round')
  svg.setAttribute('stroke-linejoin', 'round')
  svg.setAttribute('aria-hidden', 'true')
  for (const d of paths) {
    const p = document.createElementNS(SVG_NS, 'path')
    p.setAttribute('d', d)
    svg.append(p)
  }
  return svg
}

/** 印章（印钮 + 印台 + 盖下的印痕）：保存。 */
const ICON_SEAL = [
  'M9.5 3.5h5v3.2c0 1-.6 1.6-1.4 2l-.1.1v1.7h-2v-1.7l-.1-.1c-.8-.4-1.4-1-1.4-2z',
  'M6 10.5h12v3.5H6z',
  'M4 19h16',
  'M9 16.6h6',
]
/** 寄明信片（信封 + 右上邮票齿边）：分享。 */
const ICON_POST = ['M3.5 7.5h11.5', 'M3.5 7.5v11h17v-7', 'M3.5 8l8.5 6 4-2.8', 'M16.5 3.5h4.5v5h-4.5z', 'M18 5.2v1.6']
const ICON_PREV = ['M14.5 5.5 8 12l6.5 6.5']
const ICON_NEXT = ['M9.5 5.5 16 12l-6.5 6.5']

function button(cls: string, label: string, paths: readonly string[] | null, aria?: string): HTMLButtonElement {
  const b = document.createElement('button')
  b.type = 'button'
  b.className = `mld-btn mld-tkv__btn ${cls}`
  if (paths) b.append(icon(paths))
  if (label) {
    const s = document.createElement('span')
    s.textContent = label
    b.append(s)
  }
  if (aria) b.setAttribute('aria-label', aria)
  return b
}

function canShareFiles(): boolean {
  try {
    const nav = navigator as Navigator & {canShare?: (d: ShareData) => boolean}
    return (
      typeof nav.share === 'function' &&
      typeof nav.canShare === 'function' &&
      nav.canShare({files: [new File([''], 't.jpg', {type: 'image/jpeg'})]})
    )
  } catch {
    return false
  }
}

export function createTicketViewer(hooks: TicketViewerHooks): TicketViewer {
  if (!document.getElementById(STYLE_ID)) {
    const st = document.createElement('style')
    st.id = STYLE_ID
    st.textContent = CSS
    document.head.append(st)
  }
  const root = document.createElement('div')
  root.className = 'mld-postcard'
  root.hidden = true
  root.setAttribute('role', 'dialog')
  root.setAttribute('aria-modal', 'true')
  root.setAttribute('aria-label', '笑满天纪念票根')
  const stage = document.createElement('div')
  stage.className = 'mld-tkv__stage'
  const img = document.createElement('img')
  img.className = 'mld-tkv__img'
  img.alt = '兴安笑满天横版纪念票根'
  img.decoding = 'async'
  img.draggable = false
  stage.append(img)

  const rail = document.createElement('div')
  rail.className = 'mld-tkv__rail'
  const save = button('mld-btn--seal mld-tkv__save', '保存', ICON_SEAL, '保存票根')
  const share = button('mld-tkv__share', '分享', ICON_POST, '分享票根')
  share.hidden = !canShareFiles()
  const pager = document.createElement('div')
  pager.className = 'mld-tkv__pager'
  const prev = button('mld-tkv__nav', '', ICON_PREV, '上一张')
  const count = document.createElement('span')
  count.className = 'mld-tkv__count'
  const next = button('mld-tkv__nav', '', ICON_NEXT, '下一张')
  pager.append(prev, count, next)
  const close = button('mld-btn--ghost mld-tkv__close', '关闭', null, '关闭票根')
  rail.append(save, share, pager, close)
  root.append(stage, rail)

  const album: TicketCaptureResult[] = []
  let idx = -1
  let isOpen = false
  let sharing = false

  const revoke = (r: TicketCaptureResult) => {
    if (r.dataUrl.startsWith('blob:')) URL.revokeObjectURL(r.dataUrl)
  }

  const paint = (dir: '1' | 'l' | 'r') => {
    const cur = album[idx]
    if (!cur) return
    img.removeAttribute('data-in')
    void img.offsetWidth
    img.src = cur.dataUrl
    img.dataset.in = dir
    pager.hidden = album.length < 2
    count.textContent = `${idx + 1} / ${album.length}`
    prev.disabled = idx <= 0
    next.disabled = idx >= album.length - 1
  }

  const go = (d: -1 | 1): boolean => {
    const n = idx + d
    if (n < 0 || n >= album.length) return false
    idx = n
    paint(d < 0 ? 'l' : 'r')
    return true
  }

  const setOpen = (v: boolean) => {
    if (isOpen === v) return
    isOpen = v
    root.hidden = !v
    if (v) {
      hooks.onOpen()
      save.focus({preventScroll: true})
    } else {
      img.removeAttribute('src')
      hooks.onClose()
    }
  }

  save.addEventListener('click', () => album[idx]?.download())
  share.addEventListener('click', () => {
    const cur = album[idx]
    if (!cur || sharing) return
    sharing = true
    void fetch(cur.dataUrl)
      .then(r => r.blob())
      .then(b => {
        const ext = b.type === 'image/png' ? 'png' : 'jpg'
        const file = new File([b], `笑满天票根-${cur.serial.replace(/[^0-9A-Za-z]+/g, '')}.${ext}`, {
          type: b.type || 'image/jpeg',
        })
        return navigator.share({files: [file], title: '兴安笑满天 · 纪念票根'})
      })
      .catch(() => {})
      .finally(() => {
        sharing = false
      })
  })
  prev.addEventListener('click', () => go(-1))
  next.addEventListener('click', () => go(1))
  close.addEventListener('click', () => setOpen(false))

  // 点票外空白处关闭；票面上左右划翻页（票所在舞台区：轻点票外 = 关闭）
  let downX = 0
  let downY = 0
  let downId = -1
  root.addEventListener('pointerdown', e => {
    if (e.target === root) {
      setOpen(false)
      return
    }
    if (e.target === stage) {
      downId = e.pointerId
      downX = e.clientX
      downY = e.clientY
    }
  })
  root.addEventListener('pointerup', e => {
    if (e.pointerId !== downId) return
    downId = -1
    const dx = e.clientX - downX
    const dy = e.clientY - downY
    if (Math.abs(dx) > 42 && Math.abs(dx) > Math.abs(dy) * 1.4) {
      go(dx < 0 ? 1 : -1)
      return
    }
    if (Math.abs(dx) < 8 && Math.abs(dy) < 8) {
      const r = img.getBoundingClientRect()
      if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) setOpen(false)
    }
  })
  root.addEventListener('pointercancel', () => {
    downId = -1
  })
  for (const ev of ['wheel', 'contextmenu'] as const) {
    root.addEventListener(ev, e => {
      e.stopPropagation()
      if (ev === 'contextmenu' && e.target !== img) e.preventDefault()
    })
  }

  return {
    root,
    get open() {
      return isOpen
    },
    show(res) {
      album.push(res)
      for (const old of album.splice(0, Math.max(0, album.length - ALBUM_CAP))) revoke(old)
      idx = album.length - 1
      setOpen(true)
      paint('1')
    },
    close() {
      setOpen(false)
    },
    key(e) {
      if (!isOpen) return false
      if (e.code !== 'ArrowLeft' && e.code !== 'ArrowRight') return false
      e.preventDefault()
      if (!e.repeat) go(e.code === 'ArrowLeft' ? -1 : 1)
      return true
    },
    dispose() {
      setOpen(false)
      for (const r of album) revoke(r)
      album.length = 0
      idx = -1
      root.remove()
    },
  }
}
