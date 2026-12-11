/**
 * 「券」一句话说明（L1 · DOM）：
 * 1. 首次看到：盯住 .mld-ui 与宿主 toast，第一次有带「券」的字真正露在屏幕上，就在它旁边弹一个小票根气泡
 *    「券＝乐园游玩币：玩小游戏赚，坐设施升级座位用」+「知道了」「看攻略」。每台设备只弹一次（localStorage）。
 * 2. 点余额：各设施的「余 N 券」字样（不在按钮里的）打上 data-mld-quan，点一下弹同一句说明。
 * 3. 站位：挂在锚上方（放不下才下方）；若会压到画面正中的人物区（主角、演出台上的人，QUAN_KEEP），
 *    改停左上提示区，叠在区域牌、设施说明卡等左上块下面，宽度收到人物区左沿外
 *    （12-10 魔术城堡验收：锚在底部押帽条时气泡正盖魔术师的帽和脸）。
 *    锚之后收起 / 移除（如城堡左上玩法签开演即收），气泡就地改停左上提示区，不留在原处压新出的操作板。
 *
 * 开销：MutationObserver 回调只收集候选，最多每 500 ms 扫一次；首次说明弹过后不再看显隐（只留余额打标）。
 */
import { QUAN_LINE } from './tabs.ts'

export const QUAN_SEEN_KEY = 'mld.guide.quanSeen.v1'
/** 余额字样：「余 45 券」「余额：12 券」「余 3 张奖券」。 */
export const QUAN_BALANCE_RE = /余额?\s*[:：]?\s*\d+\s*张?\s*(?:游园|奖)?券/

/** 攻略自己的节点、入园幕（票根上的「副券」是装饰字）不算「看到券」。 */
const SKIP = '.mld-gd, .mld-gd-tip, .mld-veil'
const NOT_TAG = 'button, a, input, select, textarea, label, [role="button"], [role="tab"]'
const SCAN_MS = 500

export interface QuanHost {
  readonly root: HTMLElement
  /** 「看攻略」。 */
  openGuide(): void
  /** 攻略面板开着时不自动弹。 */
  busy(): boolean
}

const store = (): Storage | null => {
  try {
    return globalThis.localStorage ?? null
  } catch {
    return null
  }
}

export function quanSeen(): boolean {
  try {
    return store()?.getItem(QUAN_SEEN_KEY) === '1'
  } catch {
    return false
  }
}

function markSeen(): void {
  try {
    store()?.setItem(QUAN_SEEN_KEY, '1')
  } catch {
    /* 隐私模式写不进：本次会话内靠 tip 状态兜住 */
  }
}

// ── 气泡 ────────────────────────────────────────────────────────────────

let tip: HTMLElement | null = null
let tipAnchor: Element | null = null
let tipHost: QuanHost | null = null
let anchorRo: ResizeObserver | null = null
let sessionSeen = false

export const quanTipOpen = (): boolean => !!tip && !tip.hidden

export function hideQuanTip(): void {
  if (!tip) return
  tip.hidden = true
  tipAnchor = null
  anchorRo?.disconnect()
  anchorRo = null
}

function buildTip(): HTMLElement {
  const t = document.createElement('div')
  t.className = 'mld-gd-tip'
  t.setAttribute('role', 'dialog')
  t.setAttribute('aria-label', '券是什么')
  t.hidden = true
  const p = document.createElement('p')
  p.className = 'mld-gd-tip__t'
  const b = document.createElement('b')
  b.textContent = '券'
  p.append(b, QUAN_LINE.slice(1))
  const row = document.createElement('div')
  row.className = 'mld-gd-tip__row'
  const ok = document.createElement('button')
  ok.type = 'button'
  ok.className = 'mld-gd-tip__ok'
  ok.textContent = '知道了'
  const more = document.createElement('button')
  more.type = 'button'
  more.className = 'mld-gd-tip__more'
  more.textContent = '看攻略'
  row.append(ok, more)
  t.append(p, row)
  ok.addEventListener('click', e => {
    e.stopPropagation()
    hideQuanTip()
  })
  more.addEventListener('click', e => {
    e.stopPropagation()
    hideQuanTip()
    tipHost?.openGuide()
  })
  // 气泡上的点按不漏给园区（转头层 / 摇杆）
  t.addEventListener('pointerdown', e => e.stopPropagation())
  return t
}

const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), Math.max(lo, hi))
const M = 10

/** 人物区（视口比例）：第三人称主角、演出台上的人都站在画面正中这块，气泡不压。 */
export const QUAN_KEEP = { x0: 0.3, x1: 0.7, y0: 0.08, y1: 0.82 } as const

export interface QuanRect {
  readonly left: number
  readonly top: number
  readonly width: number
  readonly height: number
}

const hitsKeep = (vw: number, vh: number, x: number, y: number, w: number, h: number): boolean =>
  x < vw * QUAN_KEEP.x1 && x + w > vw * QUAN_KEEP.x0 && y < vh * QUAN_KEEP.y1 && y + h > vh * QUAN_KEEP.y0

/** 挂在锚上方（放不下才下方）；锚不可见或这样会压人物区 → null（改停左上提示区）。 */
export function quanAnchorSpot(
  vw: number,
  vh: number,
  w: number,
  h: number,
  r: QuanRect | null,
): { x: number; y: number; side: 'above' | 'below'; nub: number } | null {
  if (!r || r.width + r.height <= 0) return null
  const cx = r.left + r.width / 2
  const x = clamp(cx - w / 2, M, vw - w - M)
  const below = r.top - h - 12 < M
  const y = below ? clamp(r.top + r.height + 12, M, vh - h - M) : r.top - h - 12
  if (hitsKeep(vw, vh, x, y, w, h)) return null
  return { x, y, side: below ? 'below' : 'above', nub: clamp(cx - x, 18, w - 18) }
}

/** 左上提示区：左上已占块（区域牌、设施说明卡…）最低沿下方 10px（一块都没有 = 顶部 16%），
 *  外框宽度（含内边距）收到人物区左沿外 8px（手机横屏约 230px，最窄 200px）。 */
export function quanDockSpot(vw: number, vh: number, taken: readonly QuanRect[]): { x: number; y: number; maxW: number } {
  const x = Math.max(M, taken.length ? Math.min(...taken.map((r) => r.left)) : 14)
  const y = taken.length ? Math.max(...taken.map((r) => r.top + r.height)) + 10 : Math.min(76, Math.max(M, vh * 0.16))
  return { x, y, maxW: Math.round(Math.max(200, Math.min(330, vw * QUAN_KEEP.x0 - 8 - x))) }
}

/** 左上提示区已占的块：可见、左沿在人物区左边、顶在上 45% 屏、不是整屏图层。只在弹气泡时扫一次。 */
function topLeftTaken(root: Element, tip: Element, vw: number, vh: number): QuanRect[] {
  const out: QuanRect[] = []
  const all = root.querySelectorAll('*')
  for (let i = 0; i < all.length && i < 3000; i++) {
    const el = all[i]
    if (tip.contains(el)) continue
    const r = el.getBoundingClientRect()
    if (r.width < 8 || r.height < 8 || r.width > vw * 0.6 || r.height > vh * 0.6) continue
    if (r.left >= vw * QUAN_KEEP.x0 || r.top >= vh * 0.45 || r.bottom <= 0 || r.right <= 0) continue
    if (el.checkVisibility?.({ opacityProperty: true, visibilityProperty: true }) === false) continue
    out.push(r)
  }
  return out
}

function place(t: HTMLElement, anchor: Element | null): void {
  const vw = innerWidth
  const vh = innerHeight
  t.style.visibility = 'hidden'
  t.style.transform = 'translate(0px, 0px)'
  t.style.maxWidth = ''
  t.style.boxSizing = ''
  const r = anchor?.isConnected ? anchor.getBoundingClientRect() : null
  const spot = quanAnchorSpot(vw, vh, t.offsetWidth, t.offsetHeight, r)
  let x: number
  let y: number
  if (spot) {
    x = spot.x
    y = spot.y
    t.dataset.side = spot.side
    t.style.setProperty('--nub-x', `${Math.round(spot.nub)}px`)
  } else {
    const d = quanDockSpot(vw, vh, tipHost ? topLeftTaken(tipHost.root, t, vw, vh) : [])
    t.style.boxSizing = 'border-box'
    t.style.maxWidth = `${d.maxW}px`
    x = d.x
    y = clamp(d.y, M, vh - t.offsetHeight - M)
    t.dataset.side = 'none'
  }
  t.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`
  t.style.visibility = ''
}

/** 锚收起（display: none）或移出文档 → 气泡改停左上提示区。只盯这一个锚，气泡收起即断开。 */
function followAnchor(t: HTMLElement, anchor: Element | null): void {
  anchorRo?.disconnect()
  anchorRo = null
  if (!anchor || typeof ResizeObserver === 'undefined') return
  const ro = new ResizeObserver(() => {
    if (tip !== t || t.hidden || tipAnchor !== anchor) return
    const r = anchor.getBoundingClientRect()
    if (anchor.isConnected && r.width + r.height > 0) return
    ro.disconnect()
    if (anchorRo === ro) anchorRo = null
    tipAnchor = null
    place(t, null)
  })
  ro.observe(anchor)
  anchorRo = ro
}

/** 弹出说明气泡（anchor 缺省 = 左上提示区）。同一个锚再点一次 = 收起。 */
export function showQuanTip(host: QuanHost, anchor: Element | null = null): void {
  if (typeof document === 'undefined') return
  if (!tip || tipHost !== host || !host.root.contains(tip)) {
    tip?.remove()
    tip = buildTip()
    tipHost = host
    host.root.append(tip)
  }
  sessionSeen = true
  markSeen()
  tipAnchor = anchor
  tip.hidden = false
  // 重新挂一次动画
  tip.style.animation = 'none'
  void tip.offsetWidth
  tip.style.animation = ''
  place(tip, anchor)
  followAnchor(tip, anchor)
}

// ── 盯「券」 ────────────────────────────────────────────────────────────

function visible(el: Element): boolean {
  const r = el.getBoundingClientRect()
  if (r.width < 2 || r.height < 2) return false
  if (r.bottom <= 0 || r.right <= 0 || r.top >= innerHeight || r.left >= innerWidth) return false
  const cv = (el as Element & { checkVisibility?: (o?: object) => boolean }).checkVisibility
  if (typeof cv === 'function') return cv.call(el, { opacityProperty: true, visibilityProperty: true })
  for (let e: Element | null = el; e; e = e.parentElement) {
    const s = getComputedStyle(e)
    if (s.display === 'none' || s.visibility === 'hidden' || Number(s.opacity) < 0.05) return false
  }
  return true
}

function* quanTexts(root: Node): Generator<Text> {
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: n => (n.nodeValue?.includes('券') ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP),
  })
  for (let n = w.nextNode(); n; n = w.nextNode()) yield n as Text
}

/** 屏幕上第一处露出来的「券」（优先余额字样，好让气泡指着它）。 */
function findVisibleQuan(roots: readonly Element[]): Element | null {
  let first: Element | null = null
  for (const root of roots) {
    for (const n of quanTexts(root)) {
      const el = n.parentElement
      if (!el || el.closest(SKIP) || !visible(el)) continue
      if (QUAN_BALANCE_RE.test(el.textContent ?? '')) return el
      first ??= el
    }
  }
  return first
}

function tagEl(el: Element | null): void {
  if (!el || el.closest(SKIP) || el.closest(NOT_TAG)) return
  for (let e: Element | null = el, d = 0; e && d < 2; e = e.parentElement, d++) {
    if (e.classList.contains('mld-ui') || e.classList.contains('mld-park')) return
    const s = e.textContent?.trim() ?? ''
    if (s.length > 16) return
    if (QUAN_BALANCE_RE.test(s)) {
      if (!e.hasAttribute('data-mld-quan')) {
        e.setAttribute('data-mld-quan', '1')
        if (!e.hasAttribute('title')) e.setAttribute('title', '券是什么？点一下')
      }
      return
    }
  }
}

function tagFrom(n: Node): void {
  if (n.nodeType === Node.TEXT_NODE) {
    tagEl(n.parentElement)
    return
  }
  if (n.nodeType === Node.ELEMENT_NODE) for (const t of quanTexts(n)) tagEl(t.parentElement)
}

/** 开始盯：返回停止函数。 */
export function watchQuan(host: QuanHost): () => void {
  if (typeof document === 'undefined' || typeof MutationObserver === 'undefined') return () => {}
  const root = host.root
  const pending = new Set<Node>()
  let timer: ReturnType<typeof setTimeout> | undefined
  let lastScan = 0
  let lookFirst = !quanSeen()
  const toastEl = () => document.querySelector<HTMLElement>('body > .toast')

  const scan = () => {
    timer = undefined
    lastScan = performance.now()
    for (const n of pending) if (n.isConnected) tagFrom(n)
    pending.clear()
    if (!lookFirst) return
    if (sessionSeen || quanSeen()) {
      lookFirst = false
      reobserve()
      return
    }
    if (host.busy() || quanTipOpen()) return
    const t = toastEl()
    const roots: Element[] = [root]
    if (t?.classList.contains('show')) roots.push(t)
    const hit = findVisibleQuan(roots)
    if (hit) {
      showQuanTip(host, hit)
      lookFirst = false
      reobserve()
    }
  }
  const schedule = () => {
    if (timer !== undefined) return
    timer = setTimeout(scan, Math.max(0, SCAN_MS - (performance.now() - lastScan)))
  }

  const mo = new MutationObserver(recs => {
    let hit = false
    for (const r of recs) {
      if (r.type === 'characterData') {
        if (r.target.nodeValue?.includes('券')) {
          pending.add(r.target)
          hit = true
        }
      } else if (r.type === 'childList') {
        for (let i = 0; i < r.addedNodes.length; i++) {
          const n = r.addedNodes[i]
          if (n.textContent?.includes('券')) {
            pending.add(n)
            hit = true
          }
        }
      } else if (lookFirst) hit = true
    }
    if (hit) schedule()
  })
  const reobserve = () => {
    mo.disconnect()
    // 首次说明前：连显隐（hidden / class / style）一起看；之后只看文字变化（余额打标）。
    const opts: MutationObserverInit = lookFirst
      ? { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['hidden', 'class', 'style'] }
      : { subtree: true, childList: true, characterData: true }
    mo.observe(root, opts)
    const t = toastEl()
    if (lookFirst && t) mo.observe(t, opts)
  }
  reobserve()

  const onClick = (e: Event) => {
    const t = e.target instanceof Element ? e.target.closest('[data-mld-quan]') : null
    if (!t || !root.contains(t)) return
    e.stopPropagation()
    e.preventDefault()
    if (quanTipOpen() && tipAnchor === t) hideQuanTip()
    else showQuanTip(host, t)
  }
  const onDown = (e: Event) => {
    const t = e.target instanceof Element ? e.target.closest('[data-mld-quan]') : null
    if (t && root.contains(t)) e.stopPropagation()
  }
  root.addEventListener('click', onClick, true)
  root.addEventListener('pointerdown', onDown, true)
  // 已挂在页面上的余额先打一遍标，首次说明也先查一遍
  tagFrom(root)
  schedule()

  return () => {
    mo.disconnect()
    clearTimeout(timer)
    pending.clear()
    root.removeEventListener('click', onClick, true)
    root.removeEventListener('pointerdown', onDown, true)
    if (tipHost === host) {
      tip?.remove()
      tip = null
      tipHost = null
      tipAnchor = null
      anchorRo?.disconnect()
      anchorRo = null
    }
  }
}
