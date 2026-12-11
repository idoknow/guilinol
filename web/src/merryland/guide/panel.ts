/**
 * 笑满天攻略面板（L1 · DOM，index.ts 首次打开时懒加载）。
 *
 * 固定视口单屏：头（印 + 题 + 四页签 + 收）/ 身（当页内容，零滚动）/ 脚（当页小标 + 翻页）。
 * 内容按实际高度自动分页（换方向 / 改窗口重排），← → / 滑动翻页，1–4 切页签，Esc / H 收起。
 * 设施页：左（竖屏上）全园图，点一行设施就在图上落红印并标距离。
 */
import { mldIcon } from '../brand/icons.ts'
import type { MapPose } from '../park/minimap.ts'
import { createLocalLink } from '../park/play/glol-link.ts'
import { PHASE_STATUS_LABEL, parkClockAt, parseBjTimeOverride, type ParkPhase } from '../park/style/park-clock.ts'
import {
  CLOCK_TIPS,
  EARN_LINES,
  FACILITIES,
  PRICE_ROWS,
  SPEND_LINES,
  ZONE_ORDER,
  atlasPoint,
  clockRows,
  priceText,
  zoneName,
  type Facility,
  type GuideLine,
} from './data.ts'
import type { GuideHost } from './index.ts'
import { GUIDE_TABS, QUAN_LINE, type GuideTabId } from './tabs.ts'
import { touchKeys } from '../touch/say.ts'

export interface GuidePanel {
  readonly isOpen: boolean
  open(tab: GuideTabId): void
  close(): void
  /** 面板开着时的键（ui.ts 已 stopPropagation）；返回 true = 吃掉。 */
  key(e: KeyboardEvent): boolean
  dispose(): void
}

type Line = { readonly k: string; readonly t: string; readonly keys?: readonly string[] }

const TOUCH_LINES: readonly Line[] = [
  { k: '摇杆', t: '左下拖动走路，推到底就跑' },
  { k: '转头', t: '右半屏拖动；双指捏合拉远拉近' },
  { k: '互动', t: '走近设施或小游戏，右下出现红色互动键，点它' },
  { k: '地图', t: '点小地图放大，再点看全园' },
  { k: '全屏', t: '顶栏全屏键；iPhone 用「添加到主屏幕」' },
]

const deskLines = (direct: boolean): readonly Line[] => [
  { k: '行走', t: '按住 Shift 跑', keys: ['W', 'A', 'S', 'D'] },
  { k: '转头', t: '鼠标拖拽；双击锁定视角，Esc 解锁', keys: [] },
  { k: '互动', t: '走近设施或小游戏时按', keys: ['F'] },
  { k: '地图', t: '全园地图', keys: ['M'] },
  { k: '攻略', t: '打开 / 收起本页', keys: ['H'] },
  direct ? { k: '关弹窗', t: '关掉地图、攻略等弹窗', keys: ['Esc'] } : { k: '返程', t: '回桂林市区', keys: ['Esc'] },
]

const FLOW_LINES: readonly Line[] = [
  { k: '排队', t: '走到设施牌坊前，按 F（手机点互动键）' },
  { k: '上座', t: '轮到你自动过闸，再按一次 F；10 秒不按自动坐下' },
  { k: '选座位', t: '落座后底部出现座位档：普通座免费，升级花券' },
  { k: '离座', t: '到站按 F 下来；20 秒不按自动下' },
  { k: '离队', t: '排队时再按 F 就离开队伍' },
]

const OFF_POSE: MapPose = { x: -1e6, z: -1e6, yaw: 0, heading: 0 }

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text?: string): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag)
  if (cls) e.className = cls
  if (text !== undefined) e.textContent = text
  return e
}

function balanceNow(): number | null {
  try {
    const s = globalThis.localStorage ?? null
    return s ? createLocalLink(s).balance() : null
  } catch {
    return null
  }
}

function phaseNow(status: string): ParkPhase {
  // 顶部时间条的状态字最准（含调时）；对不上再按北京时间算。
  for (const [p, label] of Object.entries(PHASE_STATUS_LABEL) as [ParkPhase, string][]) if (status && status.includes(label)) return p
  try {
    return parkClockAt(Date.now(), parseBjTimeOverride(typeof location === 'undefined' ? '' : location.search)).phase
  } catch {
    return 'day'
  }
}

export function createGuidePanel(host: GuideHost): GuidePanel {
  const wrap = el('div', 'mld-gd')
  wrap.hidden = true
  wrap.setAttribute('role', 'dialog')
  wrap.setAttribute('aria-modal', 'true')
  wrap.setAttribute('aria-label', '笑满天攻略')
  const paper = el('div', 'mld-gd__paper')
  paper.tabIndex = -1

  // 头 / 脚 / 页签条一律用 div：主城全局样式给 footer / nav 等标签套了定位与底色。
  const head = el('div', 'mld-gd__head')
  const seal = el('b', 'mld-gd__seal', '攻')
  seal.setAttribute('aria-hidden', 'true')
  const title = el('h2', 'mld-gd__title', '笑满天攻略')
  const tabs = el('div', 'mld-gd__tabs')
  tabs.setAttribute('role', 'tablist')
  const tabBtns = new Map<GuideTabId, HTMLButtonElement>()
  for (const [i, t] of GUIDE_TABS.entries()) {
    const b = el('button', 'mld-gd__tab', t.label)
    b.type = 'button'
    b.setAttribute('role', 'tab')
    b.title = `${t.label}（${i + 1}）`
    b.addEventListener('click', () => setTab(t.id))
    tabBtns.set(t.id, b)
    tabs.append(b)
  }
  const closeBtn = el('button', 'mld-gd__close')
  closeBtn.type = 'button'
  closeBtn.setAttribute('aria-label', '收起攻略（Esc）')
  closeBtn.append(mldIcon('close'))
  closeBtn.addEventListener('click', () => close())
  head.append(seal, title, tabs, closeBtn)

  const body = el('div', 'mld-gd__body')
  body.setAttribute('role', 'tabpanel')
  const mapBox = el('div', 'mld-gd__map')
  const canvas = el('canvas')
  const pin = el('i', 'mld-gd__pin')
  const pinLabel = el('span')
  pin.append(pinLabel)
  mapBox.append(canvas, pin)
  const list = el('div', 'mld-gd__list')
  body.append(mapBox, list)

  const foot = el('div', 'mld-gd__foot')
  const where = el('span', 'mld-gd__where')
  const pager = el('div', 'mld-gd__pager')
  const prev = el('button', 'mld-gd__pg', '‹')
  prev.type = 'button'
  prev.setAttribute('aria-label', '上一页（←）')
  const num = el('span', 'mld-gd__num')
  const next = el('button', 'mld-gd__pg', '›')
  next.type = 'button'
  next.setAttribute('aria-label', '下一页（→）')
  pager.append(prev, num, next)
  foot.append(where, pager)
  paper.append(head, body, foot)
  wrap.append(paper)
  host.root.append(wrap)

  let open = false
  let tab: GuideTabId = 'play'
  let blocks: HTMLElement[] = []
  let pages: number[][] = []
  let page = 0
  const pageOf = new Map<GuideTabId, number>()
  let picked: Facility | null = null
  let mapRect = { l: 0, t: 0, w: 0, h: 0 }

  // ── 内容块 ──
  /** 小标：data-head = '1'（大段）/ 'zone'（分区小段），分页按段整体挪页。 */
  const headBlock = (text: string, zone = false) => {
    const h = el('h3', zone ? 'mld-gd__h mld-gd__h--zone' : 'mld-gd__h', text)
    h.dataset.head = zone ? 'zone' : '1'
    return h
  }
  const lineBlock = (l: Line | GuideLine) => {
    const p = el('p', 'mld-gd__ln')
    const k = el('b', '', l.k)
    const t = el('span')
    const keys = (l as Line).keys
    if (keys?.length) for (const c of keys) t.append(el('kbd', '', c))
    // 触屏：桌面键名走 touch/say.ts 改写层（「按 F」→「点互动键」）；桌面原文不动。
    t.append(host.touch() ? touchKeys(l.t) : l.t)
    p.append(k, t)
    return p
  }

  function buildPlay(): HTMLElement[] {
    const touchPart = [headBlock('手机'), ...TOUCH_LINES.map(lineBlock)]
    const flowPart = [headBlock('坐设施'), ...FLOW_LINES.map(lineBlock)]
    // 触屏不列「电脑」键位段（W A S D / F / M / H / Esc 全是桌面键）；切回键鼠时由下方监听重排。
    if (host.touch()) return [...touchPart, ...flowPart]
    const deskPart = [headBlock('电脑'), ...deskLines(host.direct).map(lineBlock)]
    return [...deskPart, ...flowPart, ...touchPart]
  }

  function buildQuan(): HTMLElement[] {
    const lead = el('div', 'mld-gd__lead')
    const say = el('span')
    say.append(el('b', '', '券'), QUAN_LINE.slice(1))
    lead.append(say)
    const bal = balanceNow()
    if (bal !== null) {
      const b = el('span', 'mld-gd__bal', '余')
      b.append(el('em', '', String(bal)), '券')
      lead.append(b)
    }
    const out: HTMLElement[] = [lead, headBlock('怎么得'), ...EARN_LINES.map(lineBlock), headBlock('怎么花'), ...SPEND_LINES.map(lineBlock)]
    out.push(headBlock('各设施价目'))
    const zones = [...ZONE_ORDER, null]
    for (const z of zones) {
      const rows = PRICE_ROWS.filter(r => r.zone === z)
      if (!rows.length) continue
      out.push(headBlock(z ? zoneName(z) : '全园', true))
      for (const r of rows) {
        const p = el('p', 'mld-gd__ln mld-gd__ln--menu')
        p.append(el('b', '', r.name), el('i'), el('span', '', priceText(r)))
        out.push(p)
      }
    }
    return out
  }

  function buildRides(): HTMLElement[] {
    const out: HTMLElement[] = []
    let zone: string | null = null
    for (const f of FACILITIES) {
      if (f.zone !== zone) {
        zone = f.zone
        out.push(headBlock(zoneName(f.zone), true))
      }
      const b = el('button', 'mld-gd__pick')
      b.type = 'button'
      b.dataset.id = f.id
      b.setAttribute('aria-pressed', 'false')
      b.append(f.name, el('span', '', f.kind === 'game' ? '小游戏' : ''))
      b.addEventListener('click', () => pick(f))
      out.push(b)
    }
    return out
  }

  function buildClock(): HTMLElement[] {
    const now = phaseNow(host.status())
    const out: HTMLElement[] = [headBlock('营业时间')]
    for (const r of clockRows(host.direct)) {
      const p = el('p', 'mld-gd__ln mld-gd__ln--clock')
      if (r.phase === now) p.dataset.now = '1'
      p.append(el('em', '', r.at), el('b', '', r.label), el('span', '', r.t))
      out.push(p)
    }
    out.push(headBlock('小贴士'), ...CLOCK_TIPS.map(lineBlock))
    return out
  }

  // ── 分页：按实际高度装页，零滚动 ──
  // 新页整段放得下的一段，本页又快满了（大段剩不到六成、分区小段剩不到四成）就整段挪页，不拆；
  // 小标不落页尾；拆开的段不让最后一行孤零零落到下一页。换页只落在行首（网格同一行 offsetTop 相同），单页显示时排版与整列一致。
  function paginate(): void {
    for (const b of blocks) b.hidden = false
    const H = list.clientHeight + 0.5
    const n = blocks.length
    const bot = (i: number) => blocks[i].offsetTop + blocks[i].offsetHeight
    const sectionEnd = (i: number) => {
      const zone = blocks[i].dataset.head === 'zone'
      for (let j = i + 1; j < n; j++) {
        const h = blocks[j].dataset.head
        if (h === '1' || (zone && h === 'zone')) return j
      }
      return n
    }
    const nextHead = (i: number) => {
      for (let j = i + 1; j < n; j++) if (blocks[j].dataset.head) return j
      return n
    }
    const out: number[][] = []
    let cur: number[] = []
    for (let i = 0; i < n; i++) {
      const b = blocks[i]
      if (cur.length) {
        const top = blocks[cur[0]].offsetTop
        const over = bot(i) - top > H
        let keep = false
        if (!over && b.dataset.head) {
          const end = bot(sectionEnd(i) - 1)
          keep = end - b.offsetTop <= H && end - top > H && H - (b.offsetTop - top) < H * (b.dataset.head === '1' ? 0.6 : 0.4)
        }
        if (over || keep) {
          const carry: number[] = []
          // 这一段只剩最后一行（设施页是两列网格，一行可能两块）要落到新页：本页再带一行过去
          if (over && !b.dataset.head && blocks[nextHead(i) - 1].offsetTop === b.offsetTop) {
            const tailTop = blocks[cur[cur.length - 1]].offsetTop
            const row = cur.filter(k => blocks[k].offsetTop === tailTop)
            if (row.length < cur.length - 1 && row.every(k => !blocks[k].dataset.head)) carry.push(...cur.splice(cur.length - row.length))
          }
          while (cur.length > 1 && blocks[cur[cur.length - 1]].dataset.head) carry.unshift(cur.pop() as number)
          out.push(cur)
          cur = carry
        }
      }
      cur.push(i)
    }
    if (cur.length) out.push(cur)
    pages = out.length ? out : [[]]
  }

  function labelOf(p: number): string {
    const first = pages[p]?.[0] ?? 0
    for (let i = first; i >= 0; i--) {
      const b = blocks[i]
      if (b?.dataset.head) return b.textContent ?? ''
    }
    return ''
  }

  function showPage(p: number): void {
    page = Math.max(0, Math.min(pages.length - 1, p))
    pageOf.set(tab, page)
    const on = new Set(pages[page])
    blocks.forEach((b, i) => {
      b.hidden = !on.has(i)
    })
    pager.hidden = pages.length <= 1
    num.textContent = `${page + 1} / ${pages.length}`
    prev.disabled = page === 0
    next.disabled = page >= pages.length - 1
    where.textContent = labelOf(page)
    if (tab === 'rides') {
      const inPage = picked && blocks.some((b, i) => on.has(i) && b.dataset.id === picked?.id)
      if (!inPage) {
        const firstBtn = pages[page].map(i => blocks[i]).find(b => b.dataset.id)
        const f = firstBtn ? FACILITIES.find(x => x.id === firstBtn.dataset.id) : null
        if (f) pick(f)
      }
    }
  }

  function layout(keepFirst = true): void {
    const firstBlock = keepFirst ? (pages[page]?.[0] ?? 0) : 0
    drawMap()
    paginate()
    const p = keepFirst ? Math.max(0, pages.findIndex(pg => pg.includes(firstBlock))) : (pageOf.get(tab) ?? 0)
    showPage(p)
  }

  function setTab(id: GuideTabId): void {
    tab = id
    for (const [k, b] of tabBtns) b.setAttribute('aria-selected', k === id ? 'true' : 'false')
    body.dataset.tab = id
    blocks = id === 'play' ? buildPlay() : id === 'quan' ? buildQuan() : id === 'rides' ? buildRides() : buildClock()
    list.replaceChildren(...blocks)
    const painter = id === 'rides' ? host.painter() : null
    body.dataset.map = painter ? '1' : '0'
    mapBox.hidden = !painter
    pages = []
    page = 0
    layout(false)
  }

  // ── 全园图 ──
  function drawMap(): void {
    const painter = tab === 'rides' ? host.painter() : null
    if (!painter || mapBox.hidden) return
    const bw = mapBox.clientWidth
    const bh = mapBox.clientHeight
    if (!bw || !bh) return
    const a = painter.aspect > 0 ? painter.aspect : 1
    let w = bw
    let h = bw / a
    if (h > bh) {
      h = bh
      w = bh * a
    }
    w = Math.floor(w)
    h = Math.floor(h)
    const l = Math.round((bw - w) / 2)
    const t = Math.round((bh - h) / 2)
    Object.assign(canvas.style, { width: `${w}px`, height: `${h}px`, left: `${l}px`, top: `${t}px` })
    const dpr = Math.min(2, typeof devicePixelRatio === 'number' ? devicePixelRatio : 1)
    const pw = Math.round(w * dpr)
    const ph = Math.round(h * dpr)
    if (canvas.width !== pw || canvas.height !== ph) {
      canvas.width = pw
      canvas.height = ph
    }
    const g = canvas.getContext('2d')
    if (g) painter.atlas(g, w, h, dpr, host.pose() ?? OFF_POSE)
    mapRect = { l, t, w, h }
    placePin()
  }

  function placePin(): void {
    const f = picked
    if (!f || mapBox.hidden || !mapRect.w) {
      pin.hidden = true
      return
    }
    const pt = atlasPoint(f.x, f.z, mapRect.w, mapRect.h)
    const x = mapRect.l + pt.x
    const y = mapRect.t + pt.y
    const pose = host.pose()
    const d = pose ? Math.hypot(pose.x - f.x, pose.z - f.z) : null
    pinLabel.textContent = d !== null && d < 5000 ? `${f.name} · ${d < 20 ? '就在附近' : `${Math.round(d / 10) * 10} m`}` : f.name
    pin.hidden = false
    pin.dataset.align = pt.x < mapRect.w * 0.22 ? 'l' : pt.x > mapRect.w * 0.78 ? 'r' : 'c'
    pin.dataset.flip = pt.y < 40 ? '1' : '0'
    pin.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`
  }

  function pick(f: Facility): void {
    picked = f
    for (const b of blocks) if (b.dataset.id) b.setAttribute('aria-pressed', b.dataset.id === f.id ? 'true' : 'false')
    placePin()
  }

  // ── 交互 ──
  prev.addEventListener('click', () => showPage(page - 1))
  next.addEventListener('click', () => showPage(page + 1))
  wrap.addEventListener('pointerdown', e => {
    e.stopPropagation()
    if (e.target === wrap) close()
  })
  // 滑动翻页（触屏 / 笔；横向 ≥ 48 px 且明显横向）
  let swipe: { id: number; x: number; y: number } | null = null
  body.addEventListener('pointerdown', e => {
    if (e.pointerType === 'mouse') return
    swipe = { id: e.pointerId, x: e.clientX, y: e.clientY }
  })
  body.addEventListener('pointerup', e => {
    if (!swipe || swipe.id !== e.pointerId) return
    const dx = e.clientX - swipe.x
    const dy = e.clientY - swipe.y
    swipe = null
    if (Math.abs(dx) >= 48 && Math.abs(dx) > Math.abs(dy) * 1.5) showPage(page + (dx < 0 ? 1 : -1))
  })
  body.addEventListener('pointercancel', () => {
    swipe = null
  })

  let raf = 0
  const onResize = () => {
    if (!open || raf) return
    raf = requestAnimationFrame(() => {
      raf = 0
      if (open) layout(true)
    })
  }

  // 开着时切触屏 / 键鼠（.mld-ui[data-touch]）：玩法页按新模式重排，其余页无键名。
  const modeMo =
    typeof MutationObserver === 'undefined'
      ? null
      : new MutationObserver(() => {
          if (open && tab === 'play') setTab('play')
        })
  modeMo?.observe(host.root, { attributes: true, attributeFilter: ['data-touch'] })

  function close(): void {
    if (!open) return
    open = false
    wrap.hidden = true
    removeEventListener('resize', onResize)
    cancelAnimationFrame(raf)
    raf = 0
    if (document.activeElement instanceof HTMLElement && wrap.contains(document.activeElement)) document.activeElement.blur()
    host.onClose()
  }

  return {
    get isOpen() {
      return open
    },
    open(id) {
      const wasOpen = open
      open = true
      wrap.hidden = false
      if (!wasOpen) {
        addEventListener('resize', onResize)
        paper.style.animation = 'none'
        void paper.offsetWidth
        paper.style.animation = ''
      }
      setTab(id)
      paper.focus({ preventScroll: true })
    },
    close,
    key(e) {
      const c = e.code
      if (c === 'Escape' || c === 'KeyH') {
        e.preventDefault()
        if (!e.repeat) close()
        return true
      }
      if (c === 'ArrowLeft' || c === 'PageUp') {
        e.preventDefault()
        showPage(page - 1)
        return true
      }
      if (c === 'ArrowRight' || c === 'PageDown') {
        e.preventDefault()
        showPage(page + 1)
        return true
      }
      const n = /^(?:Digit|Numpad)([1-4])$/.exec(c)
      if (n) {
        e.preventDefault()
        const t = GUIDE_TABS[Number(n[1]) - 1]
        if (t && t.id !== tab) setTab(t.id)
        return true
      }
      // Tab / Enter / 空格留给按钮本身（焦点切换、点按）；其余键吞掉，不漏给园区。
      return true
    },
    dispose() {
      close()
      modeMo?.disconnect()
      wrap.remove()
    },
  }
}
