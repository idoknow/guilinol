/**
 * 做单视图（docs/stall.md「做单」）：镜头推到摊主站的位置、锁住走动、指针交给摊种工作台。
 * 用一个全屏透明的模态 `<dialog>` 承载：模态 dialog 自带挡走路键、挡 Esc 暂停菜单、挡触屏穿透（walk/input-guard.ts）。
 * 里面几层：指针捕获层（转成 `StallPointer`）、物件标注层、准星、左上状态条（离开 / 收摊 / 钱箱 / 剩余 / 口碑）、
 * 左列（新手引导卡 + 订单）、底中 `panel`（摊种的步骤条）+ 物品栏（工具）+ 桌面快捷键、右侧快捷键、右下主操作键。
 * 镜头：摊种给的默认机位 + 玩家的环顾角，只听玩家的，不自己转（12-12：不要视角自动锁定）。
 * 屏幕正中的准星 = 选中：对上能点的东西就显示「动作 · 名字」。桌面锁鼠标，鼠标一动就是转头，左键点准星；
 * Alt 放出光标点界面。触屏手指拖画面 = 环顾（拖哪里都行），右下主操作键点准星；轻点物件也算点它。滚轮换工具。
 * 每次开摊第一次进来先播摊种的开摊 CG（`tour`）。
 */
import * as THREE from 'three'
import type {
  StallBenchView,
  StallClick,
  StallGuide,
  StallMark,
  StallPads,
  StallPointer,
  StallTool,
  StallTourShot,
} from '../contract'
import {safeShowModal} from '../../lib/dom-guards'
import {touchUi} from '../../ui/input-mode'
import {createHalos} from './halos'
import {createPads} from './pads'

/** 默认机位：摊主身后斜看台面（counter 局部坐标，顾客在 +z）。 */
/** 做单镜头按这个宽高比设计；更窄的屏幕把镜头往后拉。 */
const BENCH_ASPECT = 1.6
export const DEFAULT_BENCH_VIEW: StallBenchView = {eye: [0, 0.92, -0.95], at: [0, -0.04, 0.12], fov: 50}
const BLEND_S = 0.45
/** 环顾默认上限（弧度）与拖动灵敏度（弧度 / 像素）。 */
const LOOK = {yaw: 0.9, pitch: 0.35}
const LOOK_PER_PX = 0.0042
/** 触屏轻点：手指挪动不超过这么多 px、按下不超过这么久才算点东西，否则是拖画面转视角。 */
const TAP_SLOP_PX = 10
const TAP_MS = 380
/** 锁鼠标时一像素转多少弧度（跟街上差不多）。 */
const LOCK_PER_PX = 0.0028
/** 触屏主操作键「点准星」时用的指针 id（跟真手指错开）。 */
const THUMB_PTR = 7777
/** 滚轮换工具的最短间隔（毫秒）：触控板一划不连跳。 */
const WHEEL_MS = 140
const X_ICON =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg>'

export interface BenchDeps {
  camera: THREE.PerspectiveCamera
  counter: THREE.Object3D
  view: StallBenchView
  accent: string
  /** `down` 返回 false：没点到东西，底座拿这次拖动环顾。 */
  onPointer(e: StallPointer): boolean | undefined
  /** 返回 true 表示工作台处理了。 */
  onKey(code: string, down: boolean): boolean
  /** 物品栏点了一件 / 滚轮切到一件。 */
  onTool(id: string): void
  /** 开摊 CG：这个做单视图（每次开摊一个）第一次打开时播。 */
  tour?: readonly StallTourShot[]
  /** Esc / F / 离开按钮。 */
  onLeave(): void
  /** 收摊按钮。 */
  onClose(): void
}

const ease = (t: number) => 1 - (1 - t) ** 3
const smooth = (t: number) => {
  const x = Math.min(1, Math.max(0, t))
  return x * x * (3 - 2 * x)
}

export function createBench(deps: BenchDeps) {
  const dlg = document.createElement('dialog')
  dlg.className = 'stall-ui stall-bench'
  dlg.style.setProperty('--accent', deps.accent)
  const catcher = document.createElement('div')
  catcher.className = 'stall-bench-catch'
  const top = document.createElement('div')
  top.className = 'stall-bench-top'
  const leave = document.createElement('button')
  leave.type = 'button'
  leave.className = 'stall-bench-btn'
  leave.innerHTML = '<kbd>Esc</kbd><span>离开</span>'
  const close = document.createElement('button')
  close.type = 'button'
  close.className = 'stall-bench-btn is-close'
  close.textContent = '收摊'
  const stats = document.createElement('div')
  stats.className = 'stall-bench-stats'
  top.append(leave, close, stats)
  const panel = document.createElement('div')
  panel.className = 'stall-bench-panel'
  const pads = createPads(
    (code, down) => {
      deps.onKey(code, down)
    },
    down => thumbHit(down),
  )
  // 底中：摊种的面板（步骤条）在上，下面一行是物品栏（工具）+ 桌面快捷键
  const toolBar = document.createElement('div')
  toolBar.className = 'stall-tools'
  const bar = document.createElement('div')
  bar.className = 'stall-bar'
  bar.append(toolBar, pads.mid)
  const bottom = document.createElement('div')
  bottom.className = 'stall-bench-bottom'
  bottom.append(panel, bar)
  // 准星：锁鼠标时在屏幕正中；对上能点的东西时变成圈并显示名字
  const aimDot = document.createElement('div')
  aimDot.className = 'stall-aim'
  // 准星右下角挂着手上拿的工具
  const aimIc = document.createElement('i')
  aimIc.className = 'stall-aim__ic'
  aimIc.hidden = true
  const aimTag = document.createElement('div')
  aimTag.className = 'stall-aim__tag'
  aimTag.hidden = true
  const aimTagT = document.createElement('span')
  const aimTagK = document.createElement('kbd')
  aimTag.append(aimTagT, aimTagK)
  const note = document.createElement('div')
  note.className = 'stall-bench-note'
  note.hidden = true
  const markLayer = document.createElement('div')
  markLayer.className = 'stall-marks'
  const guideCard = document.createElement('div')
  guideCard.className = 'stall-guide'
  guideCard.hidden = true
  // 左列：引导卡在上，摊种的竖排内容（订单）在下，自然堆叠不互相压
  const sideCol = document.createElement('div')
  sideCol.className = 'stall-bench-side'
  const sideSlot = document.createElement('div')
  sideSlot.className = 'stall-bench-side__slot'
  sideCol.append(guideCard, sideSlot)
  // 开摊 CG：上下黑边、字幕、进度、跳过（样式同车行 CG）
  const tourEl = document.createElement('div')
  tourEl.className = 'stall-tour'
  tourEl.hidden = true
  tourEl.innerHTML = `
    <div class="stall-cg__bar is-top"><button type="button" class="stall-cg__skip"><span>跳过</span><kbd>Esc</kbd></button></div>
    <div class="stall-cg__bar is-bottom"><i class="stall-cg__prog"></i><div class="stall-cg__cap"><b></b><span></span></div></div>`
  const tourCap = tourEl.querySelector('.stall-cg__cap') as HTMLElement
  const tourTitle = tourCap.querySelector('b') as HTMLElement
  const tourText = tourCap.querySelector('span') as HTMLElement
  const tourProg = tourEl.querySelector('.stall-cg__prog') as HTMLElement
  tourEl.querySelector('.stall-cg__skip')?.addEventListener('click', () => endTour())
  dlg.append(catcher, markLayer, aimDot, aimIc, aimTag, top, sideCol, note, bottom, pads.right, pads.thumb, tourEl)
  document.body.append(dlg)

  leave.addEventListener('click', () => deps.onLeave())
  close.addEventListener('click', () => deps.onClose())
  dlg.addEventListener('cancel', e => {
    e.preventDefault()
    if (tour) endTour()
    else deps.onLeave()
  })
  const held = new Set<string>()
  let openedAt = 0
  dlg.addEventListener('keydown', e => {
    if (e.code === 'Escape') return
    if (tour) {
      // CG 里：空格 / 回车下一镜，别的键吞掉
      e.preventDefault()
      if (!e.repeat && (e.code === 'Space' || e.code === 'Enter' || e.code === 'NumpadEnter')) nextShot()
      return
    }
    if (e.code === 'AltLeft' || e.code === 'AltRight') {
      // 跟街上一样：Alt 放出光标点界面，再按一下锁回去
      e.preventDefault()
      if (!e.repeat) {
        if (locked()) document.exitPointerLock?.()
        else tryLock()
      }
      return
    }
    if (e.code === 'KeyF') {
      if (!e.repeat && performance.now() - openedAt > 280) deps.onLeave()
      e.preventDefault()
      return
    }
    if ((e.target as HTMLElement)?.tagName === 'INPUT') return
    if (deps.onKey(e.code, true)) {
      held.add(e.code)
      e.preventDefault()
    }
  })
  dlg.addEventListener('keyup', e => {
    if (e.code === 'Escape' || e.code === 'KeyF') return
    if (tour) {
      e.preventDefault()
      return
    }
    if (e.code === 'AltLeft' || e.code === 'AltRight') {
      e.preventDefault()
      return
    }
    // 按下时被吃掉的键，松开一定转给摊种（按住倒、空格主操作要靠松手收尾）
    const wasHeld = held.delete(e.code)
    if (deps.onKey(e.code, false) || wasHeld) e.preventDefault()
  })

  const ray = new THREE.Raycaster()
  const ndc = {x: 0, y: 0}
  const v2 = new THREE.Vector2()
  /** `x` `y` 是视口像素（锁鼠标时给屏幕正中 / 拖动时累加出来的虚拟位置）。 */
  const pointer = (type: StallPointer['type'], id: number, x: number, y: number) => {
    const r = catcher.getBoundingClientRect()
    ndc.x = ((x - r.left) / Math.max(1, r.width)) * 2 - 1
    ndc.y = -((y - r.top) / Math.max(1, r.height)) * 2 + 1
    ray.setFromCamera(v2.set(ndc.x, ndc.y), deps.camera)
    return deps.onPointer({type, id, x, y, ndc: {x: ndc.x, y: ndc.y}, ray})
  }

  // 锁鼠标（桌面）：跟街上的转头一样，鼠标移动 = 视角
  const locked = () => document.pointerLockElement === catcher
  function tryLock() {
    if (!open || touchUi() || locked() || typeof catcher.requestPointerLock !== 'function') return
    try {
      ;(catcher.requestPointerLock() as unknown as Promise<void> | undefined)?.catch?.(() => {})
    } catch {
      // 浏览器拒了（没有用户手势）：留着光标，点空白处再锁
    }
  }
  const onLockChange = () => {
    const on = locked()
    dlg.classList.toggle('is-locked', on)
    if (!on && dragBy) {
      pointer('cancel', dragBy.id, dragBy.x, dragBy.y)
      dragBy = null
    }
  }
  document.addEventListener('pointerlockchange', onLockChange)

  // 环顾：工作台说没点到东西的那根手指 / 鼠标，拖动转头；锁鼠标时直接跟鼠标走
  const lim = deps.view.look ?? LOOK
  let lookBy: {id: number; x: number; y: number; tap?: {x: number; y: number; t: number} | null} | null = null
  /** 锁鼠标时按住了某件东西（摇盒子之类）：鼠标横移交给工作台，用虚拟光标累加。 */
  let dragBy: {id: number; x: number; y: number} | null = null
  let yawGoal = 0
  let pitchGoal = 0
  let yaw = 0
  let pitch = 0
  /** 桌面光标在捕获层上的位置（没锁时准星用它）；离开了为 null。 */
  let mouseAt: {x: number; y: number} | null = null
  const turn = (dx: number, dy: number, per: number) => {
    yawGoal = THREE.MathUtils.clamp(yawGoal - dx * per, -lim.yaw, lim.yaw)
    pitchGoal = THREE.MathUtils.clamp(pitchGoal - dy * per, -lim.pitch * 0.6, lim.pitch)
  }
  catcher.addEventListener('pointerdown', e => {
    e.preventDefault()
    if (tour) {
      // CG 里点一下 = 下一镜
      if (e.button === 0) nextShot()
      return
    }
    if (locked()) {
      if (e.button !== 0 || dragBy) return
      const cx = innerWidth / 2
      const cy = innerHeight / 2
      if (pointer('down', e.pointerId, cx, cy) !== false) dragBy = {id: e.pointerId, x: cx, y: cy}
      return
    }
    catcher.setPointerCapture?.(e.pointerId)
    if (e.pointerType === 'touch') {
      // 触屏：手指在画面上拖 = 转视角；轻点才算点那样东西（松手时再发），免得想转头却夹了一只果。
      // 按住、拖着甩这类操作走右下大键
      if (!lookBy)
        lookBy = {id: e.pointerId, x: e.clientX, y: e.clientY, tap: {x: e.clientX, y: e.clientY, t: performance.now()}}
      return
    }
    const hit = pointer('down', e.pointerId, e.clientX, e.clientY)
    if (hit === false && !lookBy) {
      lookBy = {id: e.pointerId, x: e.clientX, y: e.clientY}
      // 桌面点空白处：锁鼠标进入转头（锁不上就照旧拖动环顾）
      if (e.pointerType === 'mouse' && e.button === 0) tryLock()
    }
  })
  catcher.addEventListener('pointermove', e => {
    if (tour) return
    if (locked()) {
      if (dragBy) {
        dragBy.x += e.movementX
        dragBy.y += e.movementY
        pointer('move', dragBy.id, dragBy.x, dragBy.y)
      } else turn(e.movementX, e.movementY, LOCK_PER_PX)
      return
    }
    if (e.pointerType === 'mouse') mouseAt = {x: e.clientX, y: e.clientY}
    if (lookBy?.id === e.pointerId) {
      const tap = lookBy.tap
      if (tap && Math.hypot(e.clientX - tap.x, e.clientY - tap.y) > TAP_SLOP_PX) lookBy.tap = null
      turn(e.clientX - lookBy.x, e.clientY - lookBy.y, LOOK_PER_PX)
      lookBy.x = e.clientX
      lookBy.y = e.clientY
      return
    }
    pointer('move', e.pointerId, e.clientX, e.clientY)
  })
  catcher.addEventListener('pointerleave', () => {
    mouseAt = null
  })
  const release = (type: 'up' | 'cancel') => (e: PointerEvent) => {
    if (dragBy) {
      pointer(type, dragBy.id, dragBy.x, dragBy.y)
      dragBy = null
      return
    }
    if (locked() || tour) return
    if (lookBy?.id === e.pointerId) {
      const tap = lookBy.tap
      lookBy = null
      if (
        type === 'up' &&
        tap &&
        performance.now() - tap.t <= TAP_MS &&
        pointer('down', e.pointerId, tap.x, tap.y) !== false
      )
        pointer('up', e.pointerId, tap.x, tap.y)
      return
    }
    pointer(type, e.pointerId, e.clientX, e.clientY)
  }
  catcher.addEventListener('pointerup', release('up'))
  catcher.addEventListener('pointercancel', release('cancel'))
  catcher.addEventListener('contextmenu', e => e.preventDefault())

  // 物品栏：手上拿什么。点 / 滚轮换，工作台决定换不换，再把新的传回来
  let toolList: readonly StallTool[] = []
  let heldTool: string | null = null
  let toolSig = ''
  let midN = 0
  const fitBar = () => {
    const n = toolList.length + midN
    bar.classList.toggle('is-some', n >= 6)
    bar.classList.toggle('is-many', n >= 7)
  }
  function setTools(list: readonly StallTool[], held: string | null) {
    const sig = `${list.map(t => `${t.id}|${t.text}|${t.key ?? ''}|${t.icon.length}|${t.hot ? 1 : 0}${t.dim ? 1 : 0}${t.instant ? 1 : 0}`).join('/')}#${held}`
    if (sig === toolSig) return
    toolSig = sig
    toolList = list
    heldTool = held
    while (toolBar.children.length > list.length) toolBar.lastElementChild?.remove()
    list.forEach((t, i) => {
      let b = toolBar.children[i] as HTMLButtonElement | undefined
      if (!b) {
        b = document.createElement('button')
        b.type = 'button'
        b.tabIndex = -1
        b.className = 'stall-pad stall-tool'
        b.append(document.createElement('i'), document.createElement('span'), document.createElement('kbd'))
        toolBar.append(b)
      }
      const [ic, tx, k] = Array.from(b.children) as HTMLElement[]
      b.dataset.tool = t.id
      b.classList.toggle('is-held', t.id === held)
      b.classList.toggle('is-instant', !!t.instant)
      b.classList.toggle('is-hot', !!t.hot && t.id !== held)
      b.classList.toggle('is-dim', !!t.dim)
      if (ic.dataset.k !== t.icon) {
        ic.dataset.k = t.icon
        ic.className = 'stall-pad__ic'
        ic.innerHTML = t.icon
      }
      if (tx.textContent !== t.text) tx.textContent = t.text
      if (k.textContent !== (t.key ?? '')) k.textContent = t.key ?? ''
      k.hidden = !t.key
    })
    const h = list.find(t => t.id === held)
    aimIc.innerHTML = h?.icon ?? ''
    aimIc.hidden = !h
    fitBar()
  }
  toolBar.addEventListener('pointerdown', e => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-tool]')
    if (!b) return
    // 不抢焦点：键盘还在做单视图上
    e.preventDefault()
    b.classList.add('is-down')
    deps.onTool(b.dataset.tool as string)
  })
  const toolUp = (e: Event) => (e.target as HTMLElement).closest('[data-tool]')?.classList.remove('is-down')
  toolBar.addEventListener('pointerup', toolUp)
  toolBar.addEventListener('pointercancel', toolUp)
  toolBar.addEventListener('pointerleave', toolUp, true)
  let wheelAt = 0
  catcher.addEventListener(
    'wheel',
    e => {
      e.preventDefault()
      if (tour) return
      const list = toolList.filter(t => !t.instant)
      const now = performance.now()
      if (list.length < 2 || now - wheelAt < WHEEL_MS || Math.abs(e.deltaY) < 1) return
      wheelAt = now
      const i = Math.max(
        0,
        list.findIndex(t => t.id === heldTool),
      )
      deps.onTool(list[(i + (e.deltaY > 0 ? 1 : list.length - 1)) % list.length].id)
    },
    {passive: false},
  )

  // 触屏主操作键：准星正对着能点的东西时，按它 = 点准星（跟锁鼠标时左键一样）
  let thumbAim = false
  function thumbHit(down: boolean): boolean {
    const cx = innerWidth / 2
    const cy = innerHeight / 2
    if (!down) {
      if (thumbAim) pointer('up', THUMB_PTR, cx, cy)
      thumbAim = false
      return true
    }
    if (!touchUi() || tour) return false
    const c = over ? clickList.find(k => k.id === over) : null
    if (!c || c.act === '') return false
    thumbAim = pointer('down', THUMB_PTR, cx, cy) !== false
    return thumbAim
  }

  // 能点的东西：脚下光圈 + 准星对上时的名字
  let clickList: readonly StallClick[] = []
  let clickObjs: THREE.Object3D[] = []
  const hotIds = new Set<string>()
  const halos = createHalos(deps.counter, deps.accent)
  let over: string | null = null
  let overSig = ''
  const pickRay = new THREE.Raycaster()
  /** 准星对着的：锁鼠标、触屏都看屏幕正中；桌面放出光标时看光标。 */
  const centered = () => locked() || touchUi()
  function hover(): string | null {
    if (!clickObjs.length) return null
    let x: number
    let y: number
    if (centered()) {
      x = 0
      y = 0
    } else if (mouseAt) {
      x = (mouseAt.x / Math.max(1, innerWidth)) * 2 - 1
      y = -(mouseAt.y / Math.max(1, innerHeight)) * 2 + 1
    } else return null
    pickRay.setFromCamera(v2.set(x, y), deps.camera)
    const hit = pickRay.intersectObjects(clickObjs, true)[0]
    if (!hit) return null
    for (let o: THREE.Object3D | null = hit.object; o; o = o.parent) {
      const i = clickObjs.indexOf(o)
      if (i >= 0) return clickList[i].id
    }
    return null
  }
  function showOver(id: string | null) {
    over = id
    const c = id ? clickList.find(k => k.id === id) : null
    const off = c?.act === ''
    const sig = c ? `${c.id}|${c.act ?? '-'}|${c.text}|${c.key ?? ''}|${centered() ? 1 : 0}` : ''
    if (sig !== overSig) {
      overSig = sig
      aimTag.hidden = !c
      aimTag.dataset.id = c?.id ?? ''
      dlg.classList.toggle('is-over', !!c && !off)
      dlg.classList.toggle('is-off', !!c && off)
      if (c) {
        aimTagT.textContent = c.act ? `${c.act} · ${c.text}` : c.text
        aimTagK.textContent = c.key ?? ''
        aimTagK.hidden = !c.key || off
      }
    }
    if (!c) return
    // 准星在正中：名字挂在准星右边；放出光标时跟着光标
    const at = centered() ? {x: innerWidth / 2, y: innerHeight / 2} : mouseAt
    if (at) aimTag.style.transform = `translate(${at.x + 18}px, ${at.y - 10}px)`
  }
  // 触屏的主操作键跟着准星变：对着能点的东西就写那件东西的动作
  let kindPads: StallPads = {}
  let padKey = ''
  function syncPads() {
    const c = over ? clickList.find(k => k.id === over) : null
    const aimed = touchUi() && !!c && !!c.act
    const key = `${padVer}|${aimed ? `${c?.id}|${c?.act}` : ''}|${heldTool}`
    if (key === padKey) return
    padKey = key
    let thumb = kindPads.thumb ?? null
    if (aimed && c) {
      const h = toolList.find(t => t.id === heldTool)
      thumb = {code: thumb?.code ?? 'Space', text: c.act as string, icon: h?.icon ?? thumb?.icon, hot: true}
    }
    pads.set({mid: kindPads.mid, right: kindPads.right, thumb})
  }
  let padVer = 0

  // 标注：每帧把物件的世界位置投到屏幕上
  interface MarkEl {
    mark: StallMark
    el: HTMLElement
    shown: boolean
    /** 准星正对着它：签收起，只留光圈（准星旁已经写着同一件事）。 */
    aimed: boolean
  }
  const markEls = new Map<string, MarkEl>()
  let hotId: string | null = null
  const wp = new THREE.Vector3()
  function setMarks(list: readonly StallMark[]) {
    markLayer.textContent = ''
    markEls.clear()
    hotIds.clear()
    for (const m of list) hotIds.add(m.id)
    for (const m of list) {
      const el = document.createElement('div')
      el.className = 'stall-mark'
      el.dataset.id = m.id
      el.hidden = true
      const t = document.createElement('span')
      t.textContent = m.text
      el.append(t)
      if (m.key) {
        const k = document.createElement('kbd')
        k.textContent = m.key
        el.append(k)
      }
      const tip = document.createElement('em')
      tip.textContent = '点这里'
      el.append(tip)
      el.classList.toggle('is-hot', m.id === hotId)
      markLayer.append(el)
      markEls.set(m.id, {mark: m, el, shown: false, aimed: false})
    }
  }
  function placeMarks() {
    // 标注层铺满视口（position: absolute; inset: 0），直接用视口尺寸，不每帧读布局
    const w = innerWidth
    const h = innerHeight
    for (const m of markEls.values()) {
      const aimed = m.mark.id === over
      if (aimed !== m.aimed) {
        m.aimed = aimed
        m.el.classList.toggle('is-aimed', aimed)
      }
      m.mark.at.getWorldPosition(wp)
      wp.y += m.mark.lift ?? 0
      wp.project(deps.camera)
      const on = wp.z < 1 && Math.abs(wp.x) < 1.05 && Math.abs(wp.y) < 1.05 && m.mark.at.visible
      if (on !== m.shown) {
        m.shown = on
        m.el.hidden = !on
      }
      if (on)
        m.el.style.transform = `translate(${((wp.x + 1) / 2) * w}px, ${((1 - wp.y) / 2) * h}px) translate(-50%, -100%)`
    }
  }
  let guideSig = ''
  /** 玩家点了引导卡上的 ×：这次开摊不再显示。 */
  let guideOff = false

  // 开摊 CG
  const tourShots = deps.tour ?? []
  const tourLen = tourShots.reduce((a, s) => a + s.len, 0)
  let toured = false
  let tour: {i: number; t: number; done: number} | null = null
  let tourRingFor: StallTourShot | null = null
  let tourRing: readonly StallClick[] = []
  const tourHot = new Set<string>()
  function showShot(i: number) {
    const s = tourShots[i]
    tourTitle.textContent = s.title
    tourText.textContent = s.text
    tourCap.classList.remove('is-in')
    void tourCap.offsetWidth
    tourCap.classList.add('is-in')
  }
  function startTour() {
    tour = {i: 0, t: 0, done: 0}
    tourEl.hidden = false
    dlg.classList.add('is-tour')
    showShot(0)
  }
  function nextShot() {
    if (!tour) return
    tour.done += tourShots[tour.i].len
    tour.i++
    tour.t = 0
    if (tour.i >= tourShots.length) endTour()
    else showShot(tour.i)
  }
  /** CG 收尾：镜头从 CG 最后一镜缓到做单机位。 */
  function endTour() {
    if (!tour) return
    tour = null
    tourEl.hidden = true
    dlg.classList.remove('is-tour')
    fromPos.copy(deps.camera.position)
    fromQuat.copy(deps.camera.quaternion)
    fromFov = deps.camera.fov
    blend = 0
    settled = false
  }

  // 机位
  let open = false
  let blend = 0
  const fromPos = new THREE.Vector3()
  const fromQuat = new THREE.Quaternion()
  let fromFov = 50
  const eye = new THREE.Vector3()
  const at = new THREE.Vector3()
  const dir = new THREE.Vector3()
  const side = new THREE.Vector3()
  const goalQuat = new THREE.Quaternion()
  const m4 = new THREE.Matrix4()
  const up = new THREE.Vector3(0, 1, 0)
  // 台面局部：默认机位、aim 后的目标、平滑后的当前值
  const baseEye = new THREE.Vector3()
  const baseAt = new THREE.Vector3()
  const goalEye = new THREE.Vector3()
  const goalAt = new THREE.Vector3()
  const curEye = new THREE.Vector3()
  const curAt = new THREE.Vector3()
  let curFov = deps.view.fov
  let settled = false
  let lastStats = ''
  let noteTimer = 0
  // 城市 HUD 让路：沿用进店的 `data-shop-open`（各 HUD 的 CSS 已认它），只还原自己设过的
  let prevShop: string | undefined

  return {
    panel,
    side: sideSlot,
    get open() {
      return open
    },
    show() {
      if (open) return
      open = true
      openedAt = performance.now()
      blend = 0
      fromPos.copy(deps.camera.position)
      fromQuat.copy(deps.camera.quaternion)
      fromFov = deps.camera.fov
      settled = false
      yaw = yawGoal = pitch = pitchGoal = 0
      lookBy = null
      dragBy = null
      mouseAt = null
      prevShop = document.body.dataset.shopOpen
      document.body.dataset.shopOpen = '1'
      safeShowModal(dlg)
      dlg.focus({preventScroll: true})
      halos.mesh.visible = true
      padKey = ''
      // 每次开摊第一次进来：先播开摊 CG
      if (!toured && tourShots.length) {
        toured = true
        startTour()
      }
      // 桌面直接锁鼠标：街上已经锁着就是换个元素接着锁；没锁就借按 F 的那次按键（拒了就等玩家点一下）
      tryLock()
    },
    hide() {
      if (!open) return
      open = false
      held.clear()
      pads.releaseAll()
      thumbAim = false
      dragBy = null
      if (tour) {
        tour = null
        tourEl.hidden = true
        dlg.classList.remove('is-tour')
      }
      if (locked()) {
        // 锁着离开（F / 收摊）：锁直接交回街上的画布，接着转头走路，不用再点一下
        const city = document.body.firstElementChild
        if (city instanceof HTMLCanvasElement && typeof city.requestPointerLock === 'function') {
          try {
            ;(city.requestPointerLock() as unknown as Promise<void> | undefined)?.catch?.(() =>
              document.exitPointerLock?.(),
            )
          } catch {
            document.exitPointerLock?.()
          }
        } else document.exitPointerLock?.()
      }
      halos.mesh.visible = false
      showOver(null)
      if (dlg.open) dlg.close()
      if (prevShop === undefined) delete document.body.dataset.shopOpen
      else document.body.dataset.shopOpen = prevShop
      note.hidden = true
    },
    /** 做单视图里的提示（城市 toast 此时被收起）。 */
    toast(text: string, ms = 2600) {
      note.textContent = text
      note.hidden = false
      clearTimeout(noteTimer)
      noteTimer = window.setTimeout(() => {
        note.hidden = true
      }, ms)
    },
    marks: setMarks,
    hot(id: string | null) {
      if (id === hotId) return
      if (hotId) markEls.get(hotId)?.el.classList.remove('is-hot')
      hotId = id
      if (id) markEls.get(id)?.el.classList.add('is-hot')
    },
    guide(g: StallGuide | null) {
      const sig = g && !guideOff ? `${g.step}|${g.of}|${g.title}|${g.text}|${g.key ?? ''}` : ''
      if (sig === guideSig) return
      guideSig = sig
      guideCard.hidden = !sig
      if (!g || guideOff) return
      guideCard.textContent = ''
      const n = document.createElement('i')
      n.textContent = g.step > 0 ? `${g.step}/${g.of}` : '新手'
      const title = document.createElement('b')
      title.textContent = g.title
      const text = document.createElement('span')
      text.textContent = g.text
      guideCard.append(n, title, text)
      if (g.key) {
        const k = document.createElement('kbd')
        k.textContent = g.key
        guideCard.append(k)
      }
      const x = document.createElement('button')
      x.type = 'button'
      x.tabIndex = -1
      x.className = 'stall-guide__x'
      x.setAttribute('aria-label', '收起引导')
      x.innerHTML = X_ICON
      x.addEventListener('pointerdown', e => {
        e.preventDefault()
        guideOff = true
        guideSig = ''
        guideCard.hidden = true
      })
      guideCard.append(x)
    },
    /** 已停用：镜头只听玩家的（12-12 老板：不要视角自动锁定）。 */
    aim(_p: readonly [number, number, number] | null) {},
    /** 台面上能点的东西（光圈 + 准星「动作 · 名字」）。整表替换，可以每次状态变了就传。 */
    clicks(list: readonly StallClick[]) {
      clickList = list
      tourRingFor = null
      clickObjs = list.map(c => c.hit ?? c.at)
      overSig = ''
      padKey = ''
      if (over && !list.some(c => c.id === over)) showOver(null)
    },
    /** 屏幕按键：桌面快捷键（底中、右侧）、右下主操作。 */
    pads(p: StallPads) {
      kindPads = p
      midN = p.mid?.length ?? 0
      padVer++
      fitBar()
      syncPads()
    },
    /** 物品栏。 */
    tools: setTools,
    /** 准星对着的可点物 id。 */
    target: () => over,
    /** 验收用：正在播开摊 CG。 */
    get touring() {
      return !!tour
    },
    /** 左上状态。 */
    stats(text: string) {
      if (text === lastStats) return
      lastStats = text
      stats.textContent = text
    },
    /** 每帧在 follow 之前推镜头（主循环 gameplay 在 camera 之前）。 */
    update(dt: number) {
      if (!open) return
      blend = Math.min(1, blend + dt / BLEND_S)
      const v = deps.view
      deps.counter.updateWorldMatrix(true, false)
      // 屏幕比设计的窄（平板、竖屏）：镜头沿视线往后拉，横向还能看全台面
      const pull = Math.min(1.9, Math.max(1, BENCH_ASPECT / deps.camera.aspect))
      let goalFov = v.fov
      if (tour) {
        // CG：按镜头表缓动，不吃环顾
        tour.t += dt
        if (tour.t >= tourShots[tour.i].len) nextShot()
      }
      const shot = tour ? tourShots[tour.i] : null
      if (tour && shot) {
        const k = smooth(tour.t / shot.len)
        baseAt.fromArray(shot.at[0]).lerp(dir.fromArray(shot.at[1]), k)
        baseEye.fromArray(shot.eye[0]).lerp(dir.fromArray(shot.eye[1]), k).sub(baseAt).multiplyScalar(pull).add(baseAt)
        goalFov = shot.fov ?? v.fov
        tourProg.style.transform = `scaleX(${Math.min(1, (tour.done + tour.t) / Math.max(0.01, tourLen))})`
        yawGoal = pitchGoal = 0
      } else {
        baseAt.set(v.at[0], v.at[1], v.at[2])
        baseEye.set(v.eye[0], v.eye[1], v.eye[2]).sub(baseAt).multiplyScalar(pull).add(baseAt)
      }
      goalAt.copy(baseAt)
      goalEye.copy(baseEye)
      if (!settled || shot) {
        settled = true
        curEye.copy(goalEye)
        curAt.copy(goalAt)
        curFov = goalFov
      }
      const s = 1 - Math.exp(-dt * 4.5)
      curEye.lerp(goalEye, s)
      curAt.lerp(goalAt, s)
      curFov += (goalFov - curFov) * s
      const l = 1 - Math.exp(-dt * 12)
      yaw += (yawGoal - yaw) * l
      pitch += (pitchGoal - pitch) * l
      deps.counter.localToWorld(eye.copy(curEye))
      deps.counter.localToWorld(at.copy(curAt))
      // 环顾：绕世界竖轴转 yaw（往右拖 = 往右看），再绕视线右轴抬头 / 低头
      dir.subVectors(at, eye).applyAxisAngle(up, yaw)
      side.crossVectors(dir, up).normalize()
      dir.applyAxisAngle(side, pitch)
      at.addVectors(eye, dir)
      goalQuat.setFromRotationMatrix(m4.lookAt(eye, at, up))
      const k = ease(blend)
      const cam = deps.camera
      cam.position.lerpVectors(fromPos, eye, k)
      cam.quaternion.slerpQuaternions(fromQuat, goalQuat, k)
      const fov = fromFov + (curFov - fromFov) * k
      if (Math.abs(cam.fov - fov) > 1e-3) {
        cam.fov = fov
        cam.updateProjectionMatrix()
      }
      cam.updateMatrixWorld()
      placeMarks()
      showOver(shot ? null : hover())
      syncPads()
      if (shot) {
        // CG：只给这一镜讲的那件东西亮圈，其余不画（标注、准星由 is-tour 收起）
        if (tourRingFor !== shot) {
          tourRingFor = shot
          tourRing = clickList.filter(c => c.id === shot.focus)
          tourHot.clear()
          if (shot.focus) tourHot.add(shot.focus)
        }
        halos.update(dt, tourRing, tourHot, shot.focus ?? null, null)
      } else halos.update(dt, clickList, hotIds, hotId, over)
    },
    dispose() {
      clearTimeout(noteTimer)
      if (open) this.hide()
      if (dlg.open) dlg.close()
      document.removeEventListener('pointerlockchange', onLockChange)
      pads.clear()
      halos.dispose()
      dlg.remove()
    },
  }
}

export type Bench = ReturnType<typeof createBench>
