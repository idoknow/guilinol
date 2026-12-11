// 笑满天触屏顶栏瘦身（只在 .mld-ui[data-touch="1"] 下生效；桌面键鼠 HUD 不变）：
// 片区名 + 时间 / 夜场 / 拍票根并成一条细栏（style.ts 排版；这里量片区宽、给长文案配短字），
// 换区时大字片区名 3 秒后收起；小地图点一下放大、放大时再点开全园图；「攻略」入口（guide 导出
// openMerrylandGuide 才露出）；全屏键（Fullscreen API 含 webkit 前缀，iPhone 不支持就提示加主屏幕）。
import { icon } from './arc.ts'
import { fsHint, isIos, shortClock, shortNight } from './short.ts'

export interface TouchHudOpts {
  readonly root: HTMLElement
  readonly park: HTMLElement
  /** 全屏键插在它后面（「键位」键）。 */
  readonly after: HTMLElement
}

export interface TouchHud {
  dispose(): void
}

const ZONE_MS = 3000
const MAP_BIG_MS = 4000

const ICON = {
  guide: 'M12 6.6C10.4 5.3 8.1 4.6 4 4.6v13c4.1 0 6.4.7 8 2 1.6-1.3 3.9-2 8-2v-13c-4.1 0-6.4.7-8 2zM12 6.6v13',
  fsOn: 'M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5',
  fsOff: 'M9 4v5H4M20 9h-5V4M15 20v-5h5M4 15h5v5',
} as const

type GuideFn = () => unknown

/** 攻略面板由 guide/** 导出 openMerrylandGuide；还没有这个目录 / 导出时返回 null（按钮保持隐藏）。 */
async function findGuide(): Promise<GuideFn | null> {
  const g = (globalThis as { openMerrylandGuide?: unknown }).openMerrylandGuide
  if (typeof g === 'function') return g as GuideFn
  let mods: Record<string, () => Promise<unknown>> = {}
  try {
    mods = import.meta.glob('../guide/*.ts')
  } catch {
    return null
  }
  const keys = Object.keys(mods).sort((a, b) => Number(b.endsWith('/index.ts')) - Number(a.endsWith('/index.ts')))
  for (const k of keys) {
    try {
      const m = (await mods[k]!()) as { openMerrylandGuide?: unknown }
      if (typeof m.openMerrylandGuide === 'function') return m.openMerrylandGuide as GuideFn
    } catch {
      /* 攻略模块坏了不影响顶栏 */
    }
  }
  return null
}

// ── 全屏（Fullscreen API + webkit 前缀）。不 import ui/orientation.ts：它带无扩展名导入，Node 单测经 ui.ts 会解析失败。 ──
type MaybeP = Promise<void> | void
interface FsDocX {
  fullscreenElement?: Element | null
  webkitFullscreenElement?: Element | null
  fullscreenEnabled?: boolean
  webkitFullscreenEnabled?: boolean
  exitFullscreen?: () => MaybeP
  webkitExitFullscreen?: () => MaybeP
}
interface FsRootX {
  requestFullscreen?: (o?: { navigationUI?: string }) => MaybeP
  webkitRequestFullscreen?: () => MaybeP
}
const fsDoc = () => document as unknown as FsDocX
const fsRoot = () => document.documentElement as unknown as FsRootX
const fsOn = () => !!(fsDoc().fullscreenElement ?? fsDoc().webkitFullscreenElement)
function fsCan(): boolean {
  const r = fsRoot()
  if (typeof r.requestFullscreen !== 'function' && typeof r.webkitRequestFullscreen !== 'function') return false
  return (fsDoc().fullscreenEnabled ?? fsDoc().webkitFullscreenEnabled) !== false
}
/** 同步发起请求（保住这次点按的用户激活），再等结果；webkit 老接口不回 Promise 就等 change 事件 / 超时。 */
function fsEnter(): Promise<boolean> {
  const r = fsRoot()
  return new Promise<boolean>(resolve => {
    let done = false
    const evs = ['fullscreenchange', 'webkitfullscreenchange', 'fullscreenerror', 'webkitfullscreenerror']
    const fin = () => {
      if (done) return
      done = true
      clearTimeout(t)
      for (const e of evs) document.removeEventListener(e, fin)
      resolve(fsOn())
    }
    for (const e of evs) document.addEventListener(e, fin)
    const t = setTimeout(fin, 1200)
    try {
      const p = typeof r.requestFullscreen === 'function' ? r.requestFullscreen({ navigationUI: 'hide' }) : r.webkitRequestFullscreen?.()
      if (p && typeof p.then === 'function') p.then(fin, fin)
    } catch {
      fin()
    }
  })
}
async function fsExit(): Promise<void> {
  try {
    const d = fsDoc()
    await (typeof d.exitFullscreen === 'function' ? d.exitFullscreen() : d.webkitExitFullscreen?.())
  } catch {
    /* 已在退出或浏览器自己退了 */
  }
}
type OrientX = { lock?: (o: string) => Promise<void>; unlock?: () => void }
const orient = (): OrientX | undefined => (typeof screen === 'object' ? (screen.orientation as unknown as OrientX | undefined) : undefined)
/** 锁横屏：只在全屏里可能成功（Android Chrome）；iOS / 桌面没有 lock，失败一律忽略。 */
async function lockLandscape(): Promise<void> {
  try {
    await orient()?.lock?.('landscape')
  } catch {
    /* 系统方向锁 / 平板 / 不支持：忽略 */
  }
}
function unlockOrient(): void {
  try {
    orient()?.unlock?.()
  } catch {
    /* 尽力而为 */
  }
}

function standalone(): boolean {
  const mm = (q: string) => typeof matchMedia === 'function' && matchMedia(q).matches
  // 只认「从主屏幕打开」；display-mode: fullscreen 在网页全屏 / 窗口全屏时也会命中，那时还得留着键来退出。
  return mm('(display-mode: standalone)') || (navigator as { standalone?: boolean }).standalone === true
}

export function mountTouchHud(o: TouchHudOpts): TouchHud {
  const { root, park } = o
  const touchOn = () => root.dataset.touch === '1'
  let disposed = false
  const offs: Array<() => void> = []

  // ── 长文案配短字（CSS 用 attr(data-tk-short) 显示，原文留给读屏与桌面） ──
  const time = park.querySelector<HTMLElement>('.mld-moodbar__time')
  const night = park.querySelector<HTMLElement>('.mld-moodbar__night')
  const setShort = (n: HTMLElement | null, v: string) => {
    if (n && n.dataset.tkShort !== v) n.dataset.tkShort = v
  }
  const syncShort = () => {
    if (time) setShort(time, shortClock(time.textContent ?? ''))
    if (night) setShort(night, shortNight(night.textContent ?? '', night.dataset.kind ?? ''))
  }
  syncShort()
  if (typeof MutationObserver === 'function') {
    const mo = new MutationObserver(syncShort)
    for (const n of [time, night]) {
      if (n) mo.observe(n, { childList: true, characterData: true, subtree: true, attributes: true, attributeFilter: ['data-kind'] })
    }
    offs.push(() => mo.disconnect())
  }

  // ── 换区大字：片区名变了（或重新进园）在画面上方亮 3 秒，细栏里一直是小字 ──
  const zoneName = park.querySelector<HTMLElement>('.mld-zone__name')
  const veil = root.querySelector<HTMLElement>('.mld-veil')
  let card: HTMLElement | null = null
  let cardTimer: ReturnType<typeof setTimeout> | undefined
  let waitTimer: ReturnType<typeof setTimeout> | undefined
  let lastShown = ''
  let lastAt = 0
  function showZone(tries = 0): void {
    clearTimeout(waitTimer)
    const name = zoneName?.dataset.name ?? ''
    if (disposed || !name || !touchOn()) return
    // 票根幕还在 / 园区未显示：等它让开再亮（最多等 15 秒）。
    if (park.hidden || (veil && !veil.hidden)) {
      if (tries < 40) waitTimer = setTimeout(() => showZone(tries + 1), 400)
      return
    }
    if (park.dataset.photo === '1') return
    const now = performance.now()
    if (name === lastShown && now - lastAt < 1500) return
    lastShown = name
    lastAt = now
    card?.remove()
    clearTimeout(cardTimer)
    const c = document.createElement('div')
    c.className = 'mld-tk-zone'
    c.setAttribute('aria-hidden', 'true')
    const cut = name.indexOf(' · ')
    if (cut < 0) c.textContent = name
    else {
      const tail = document.createElement('small')
      tail.textContent = name.slice(cut)
      c.append(name.slice(0, cut), tail)
    }
    park.append(c)
    card = c
    cardTimer = setTimeout(() => {
      c.remove()
      if (card === c) card = null
    }, ZONE_MS + 200)
  }
  if (typeof MutationObserver === 'function') {
    const mo = new MutationObserver(() => showZone())
    if (zoneName) mo.observe(zoneName, { attributes: true, attributeFilter: ['data-name'] })
    // 重新进园（片区名没变）也亮一次。
    const po = new MutationObserver(() => {
      if (!park.hidden) {
        lastShown = ''
        showZone()
      }
    })
    po.observe(park, { attributes: true, attributeFilter: ['hidden'] })
    offs.push(() => {
      mo.disconnect()
      po.disconnect()
    })
  }

  // ── 小地图：触屏默认缩小；真手指点一下放大（4 秒后自己缩回），放大时再点才开全园图。
  //    弧形「地图」键是程序点击（isTrusted=false），照旧直接开全园图。 ──
  const map = park.querySelector<HTMLElement>('.mld-map')
  let mapTimer: ReturnType<typeof setTimeout> | undefined
  const shrinkMap = () => {
    clearTimeout(mapTimer)
    if (map) delete map.dataset.tkBig
  }
  const onMapClick = (e: MouseEvent) => {
    if (!map || !touchOn() || !e.isTrusted) return
    if (!(e.target instanceof Node) || !map.contains(e.target)) return
    if (map.dataset.tkBig === '1') {
      shrinkMap()
      return
    }
    e.stopImmediatePropagation()
    e.preventDefault()
    map.dataset.tkBig = '1'
    clearTimeout(mapTimer)
    mapTimer = setTimeout(shrinkMap, MAP_BIG_MS)
  }
  park.addEventListener('click', onMapClick, true)
  offs.push(() => {
    park.removeEventListener('click', onMapClick, true)
    shrinkMap()
  })

  // ── 「攻略」：顶栏留位，guide 导出 openMerrylandGuide 后才露出 ──
  const guide = document.createElement('button')
  guide.type = 'button'
  guide.className = 'mld-tk-guide'
  guide.hidden = true
  guide.setAttribute('aria-label', '笑满天攻略')
  const guideTxt = document.createElement('span')
  guideTxt.textContent = '攻略'
  guide.append(icon(ICON.guide), guideTxt)
  let openGuide: GuideFn | null = null
  guide.addEventListener('click', () => {
    shrinkMap()
    try {
      void openGuide?.()
    } catch {
      /* 面板自己报错不连累顶栏 */
    }
  })
  if (map) map.after(guide)
  else park.append(guide)
  void findGuide().then(fn => {
    if (disposed || !fn) return
    openGuide = fn
    guide.hidden = false
    scheduleFit()
  })

  // ── 片区宽 → 时间条紧贴其右（两块拼成一条）；放不下（窄竖屏 + 长片区名 / 长状态字）先收集印数，再截片区名，
  //    保证细栏不压「攻略」/ 小地图。ResizeObserver 里只排队，量与改放到下一拍（不触发 RO 循环告警）。 ──
  const zone = park.querySelector<HTMLElement>('.mld-zone')
  const mood = park.querySelector<HTMLElement>('.mld-moodbar')
  let fitTimer: ReturnType<typeof setTimeout> | undefined
  function fit(): void {
    if (disposed || !zone) return
    park.style.removeProperty('--tk-zmax')
    delete park.dataset.tkTight
    let w = zone.getBoundingClientRect().width
    const lim = (!guide.hidden ? guide : map)?.getBoundingClientRect().left ?? 0
    if (touchOn() && mood && lim > 0 && park.dataset.photo !== '1') {
      const room = lim - 8 - zone.getBoundingClientRect().left - mood.getBoundingClientRect().width
      if (w > room) {
        park.dataset.tkTight = '1'
        w = zone.getBoundingClientRect().width
        if (w > room) {
          park.style.setProperty('--tk-zmax', `${Math.max(48, Math.floor(room))}px`)
          w = zone.getBoundingClientRect().width
        }
      }
    }
    park.style.setProperty('--tk-zw', `${w}px`)
  }
  const scheduleFit = () => {
    clearTimeout(fitTimer)
    fitTimer = setTimeout(fit, 0)
  }
  if (typeof ResizeObserver === 'function') {
    const ro = new ResizeObserver(scheduleFit)
    for (const n of [zone, mood, park]) if (n) ro.observe(n)
    offs.push(() => {
      ro.disconnect()
      clearTimeout(fitTimer)
    })
  }
  if (typeof MutationObserver === 'function') {
    const fo = new MutationObserver(scheduleFit)
    fo.observe(park, { attributes: true, attributeFilter: ['data-photo', 'hidden'] })
    fo.observe(root, { attributes: true, attributeFilter: ['data-touch'] })
    offs.push(() => fo.disconnect())
  }
  fit()

  // ── 全屏键：「键位」左边；已从主屏幕打开（standalone）就不要它 ──
  const fs = document.createElement('button')
  fs.type = 'button'
  fs.className = 'mld-tk-fs'
  fs.hidden = standalone()
  const fsIco = icon(ICON.fsOn)
  fs.append(fsIco)
  const syncFs = () => {
    const on = fsOn()
    fs.dataset.on = on ? '1' : '0'
    fs.setAttribute('aria-label', on ? '退出全屏' : '全屏')
    fs.setAttribute('aria-pressed', String(on))
    fsIco.firstElementChild?.setAttribute('d', on ? ICON.fsOff : ICON.fsOn)
  }
  syncFs()
  for (const t of ['fullscreenchange', 'webkitfullscreenchange']) {
    document.addEventListener(t, syncFs)
    offs.push(() => document.removeEventListener(t, syncFs))
  }
  let note: HTMLElement | null = null
  let noteTimer: ReturnType<typeof setTimeout> | undefined
  const say = (text: string) => {
    note?.remove()
    clearTimeout(noteTimer)
    const n = document.createElement('div')
    n.className = 'mld-tk-note'
    n.setAttribute('role', 'status')
    n.textContent = text
    park.append(n)
    note = n
    noteTimer = setTimeout(() => {
      n.remove()
      if (note === n) note = null
    }, 3700)
  }
  let busy = false
  fs.addEventListener('click', () => {
    if (busy) return
    if (fsOn()) {
      busy = true
      unlockOrient()
      void fsExit().finally(() => {
        busy = false
        syncFs()
      })
      return
    }
    if (!fsCan()) {
      say(fsHint(isIos(navigator.userAgent, navigator.platform, navigator.maxTouchPoints || 0)))
      return
    }
    busy = true
    void fsEnter()
      .then(async ok => {
        if (!ok) {
          say(fsHint(false))
          return
        }
        // 横屏进全屏时顺手锁横屏（Android Chrome 支持；失败忽略）；竖屏玩的人不强转。
        if (innerWidth > innerHeight) await lockLandscape()
      })
      .finally(() => {
        busy = false
        syncFs()
      })
  })
  o.after.after(fs)

  return {
    dispose() {
      disposed = true
      for (const f of offs.splice(0)) f()
      clearTimeout(cardTimer)
      clearTimeout(waitTimer)
      clearTimeout(noteTimer)
      card?.remove()
      note?.remove()
      guide.remove()
      fs.remove()
      park.style.removeProperty('--tk-zw')
      park.style.removeProperty('--tk-zmax')
      delete park.dataset.tkTight
    },
  }
}
