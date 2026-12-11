/**
 * 笑满天攻略入口（L1）。对外：
 * - openMerrylandGuide(tab?)：打开攻略（tab = 'play' | 'quan' | 'rides' | 'clock'，也认中文名「怎么玩 / 券 / 设施 / 日夜」）。
 *   触屏顶栏「攻略」键（touch/hud.ts）、桌面 H 键、券气泡「看攻略」都走它；也挂在 globalThis 上。
 * - bindMerrylandGuide(opts)：ui.ts 建园区 HUD 时绑定（根节点、松开输入、地图 painter / 位姿、时间条状态），
 *   同时开始盯「券」：首次露出弹一句说明（每台设备一次），点「余 N 券」也能弹。
 * - merrylandGuideKey(e)：ui.ts 键盘入口先问它；面板 / 气泡开着时由它吃键。
 *
 * 面板与价目数据（panel.ts / data.ts，连带各设施经济常量）首次打开时才懒加载，不进 HUD 首包。
 */
import type { MapPose, ParkMapPainter } from '../park/minimap.ts'
import type { GuidePanel } from './panel.ts'
import { hideQuanTip, quanTipOpen, showQuanTip, watchQuan, type QuanHost } from './quan.ts'
import { GUIDE_CSS, GUIDE_STYLE_ID } from './style.ts'
import { guideTabOf, type GuideTabId } from './tabs.ts'

export { GUIDE_TABS, QUAN_LINE, guideTabOf, type GuideTabId } from './tabs.ts'

export interface GuideBindOptions {
  /** .mld-ui 根节点（面板与气泡挂在里面）。 */
  readonly root: HTMLElement
  /** 打开面板前松开园区输入（停走、退指针锁定、收地图等）。 */
  readonly release?: () => void
  readonly painter?: () => ParkMapPainter | null
  readonly pose?: () => MapPose | null
  /** 顶部时间条当前状态字（「日游」「灵湖烟花盛典」…）。 */
  readonly status?: () => string
  /** 直达模式（不返程、不闭园送返）。 */
  readonly direct?: boolean
}

/** panel.ts 用的宿主。 */
export interface GuideHost {
  readonly root: HTMLElement
  readonly direct: boolean
  release(): void
  painter(): ParkMapPainter | null
  pose(): MapPose | null
  status(): string
  touch(): boolean
  onClose(): void
}

let bound: GuideHost | null = null
let panel: GuidePanel | null = null
let panelHost: GuideHost | null = null
let loading: Promise<GuidePanel | null> | null = null
/** 已请求打开（面板可能还在懒加载）。 */
let want: GuideTabId | null = null
let lastTab: GuideTabId = 'play'
let styleRefs = 0

function makeHost(o: GuideBindOptions): GuideHost {
  return {
    root: o.root,
    direct: !!o.direct,
    release: () => o.release?.(),
    painter: () => o.painter?.() ?? null,
    pose: () => o.pose?.() ?? null,
    status: () => o.status?.() ?? '',
    touch: () => o.root.dataset.touch === '1',
    onClose: () => {
      want = null
    },
  }
}

function hostNow(): GuideHost | null {
  if (bound?.root.isConnected) return bound
  const root = typeof document === 'undefined' ? null : document.querySelector<HTMLElement>('.mld-ui')
  return root ? makeHost({ root }) : null
}

function addStyle(): void {
  styleRefs++
  if (document.getElementById(GUIDE_STYLE_ID)) return
  const s = document.createElement('style')
  s.id = GUIDE_STYLE_ID
  s.textContent = GUIDE_CSS
  document.head.append(s)
}

function dropStyle(): void {
  styleRefs = Math.max(0, styleRefs - 1)
  if (!styleRefs) document.getElementById(GUIDE_STYLE_ID)?.remove()
}

function panelFor(h: GuideHost): Promise<GuidePanel | null> {
  if (panel && panelHost === h) return Promise.resolve(panel)
  if (loading) return loading
  loading = import('./panel.ts')
    .then(m => {
      panel?.dispose()
      panel = m.createGuidePanel(h)
      panelHost = h
      return panel
    })
    .catch(err => {
      console.warn('[merryland] 攻略面板加载失败', err)
      want = null
      return null
    })
    .finally(() => {
      loading = null
    })
  return loading
}

/** 打开笑满天攻略；tab 缺省 = 上次看的页签（首次「怎么玩」）。 */
export function openMerrylandGuide(tab?: GuideTabId | string | number): void {
  if (typeof document === 'undefined') return
  const h = hostNow()
  if (!h) return
  if (!bound) addStyle()
  const id = guideTabOf(tab) ?? lastTab
  lastTab = id
  hideQuanTip()
  h.release()
  want = id
  void panelFor(h).then(p => {
    if (p && want !== null) p.open(want)
  })
}

export function closeMerrylandGuide(): void {
  want = null
  panel?.close()
}

export function isMerrylandGuideOpen(): boolean {
  return want !== null || !!panel?.isOpen
}

/** 一句话说明「券」（anchor 缺省 = 顶部居中）。 */
export function explainQuan(anchor: Element | null = null): void {
  const h = hostNow()
  if (h) showQuanTip(quanHostOf(h), anchor)
}

/** ui.ts 键盘入口：面板 / 券气泡开着时吃键，返回 true。 */
export function merrylandGuideKey(e: KeyboardEvent): boolean {
  if (panel?.isOpen) return panel.key(e)
  if (want !== null) {
    // 面板还在懒加载：Esc / H 取消，其余键先吞掉
    if (e.code === 'Escape' || e.code === 'KeyH') {
      e.preventDefault()
      want = null
    }
    return true
  }
  if (quanTipOpen() && e.code === 'Escape') {
    e.preventDefault()
    hideQuanTip()
    return true
  }
  return false
}

const quanHosts = new WeakMap<GuideHost, QuanHost>()
function quanHostOf(h: GuideHost): QuanHost {
  let q = quanHosts.get(h)
  if (!q) {
    q = { root: h.root, openGuide: () => openMerrylandGuide('quan'), busy: () => isMerrylandGuideOpen() }
    quanHosts.set(h, q)
  }
  return q
}

/** ui.ts 建园区 HUD 时调用；返回解绑。 */
export function bindMerrylandGuide(o: GuideBindOptions): { dispose(): void } {
  if (typeof document === 'undefined') return { dispose() {} }
  const h = makeHost(o)
  bound = h
  addStyle()
  const stop = watchQuan(quanHostOf(h))
  const g = globalThis as { openMerrylandGuide?: unknown }
  g.openMerrylandGuide = openMerrylandGuide
  return {
    dispose() {
      stop()
      if (panelHost === h) {
        panel?.dispose()
        panel = null
        panelHost = null
        want = null
      }
      if (bound === h) {
        bound = null
        if (g.openMerrylandGuide === openMerrylandGuide) delete g.openMerrylandGuide
      }
      dropStyle()
    },
  }
}
