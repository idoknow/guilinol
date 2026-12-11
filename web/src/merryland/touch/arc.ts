// 笑满天触屏：右拇指弧形快捷键 + 双指缩放（只影响触屏；桌面键鼠不变）。
// 桌面键 → 触屏：+/− 与滚轮 = 双指捏合；转视角 = 右半屏拖动；M = 点右上小地图（12-09 老板：弧上不再放「视角」「地图」键）；
// 空格 = 情境键（手牵气球够浮空 = 按住「浮空」；合影中 = 点「换姿势」；其余时候藏起，园区本无跳跃）。
// 三键排在互动键左上一段弧（165° / 120° / 75°），整组跟互动键一起挪，另可在「键位」里单独拖 / 调大小。
// 合成键盘事件会把主城 input-mode 切回桌面，故一律走宿主 handlers（h.key / h.zoom），不派 KeyboardEvent。
// 情境键（D 12-09，ctx.ts 登记处）：插件给的桌面专用键替身（放飞 / 拍照 / 定牌…），只在可用时出现——
// 步行时 1 枚落在「视角」左下（195°、1.5 倍半径），乘坐中借空出的弧位（竖屏 120° / 75°；横屏首格在乘坐视角板左侧、次格 120°）；挂在 .mld-tk-ctx（不进宿主让位测量）。
import { CTX_MAX_FLOW, CTX_MAX_WALK, touchCtxKeys, type TouchCtxIcon, type TouchCtxKey } from './ctx.ts'

export interface ArcHandlers {
  key(code: string, down: boolean): boolean
  zoom?(deltaY: number): number
  spaceAct?(): 'pose' | 'float' | null
}

export interface ArcOpts {
  readonly root: HTMLElement
  readonly park: HTMLElement
  readonly layer: HTMLElement
  readonly h: ArcHandlers
}

export interface TouchArc {
  readonly el: HTMLElement
  dispose(): void
}

/** 「视角」键三档臂长（米；MLD_PLAYER.followMin 3.2 / follow 6.5 / followMax 16 之间）。 */
export const VIEW_STEPS = [3.6, 6.5, 11] as const
const VIEW_NAME = ['近景', '中景', '远景'] as const
/** player.zoom：boom × exp(deltaY × 0.0015)，单次 |deltaY| ≤ 400。 */
const ZOOM_K = 0.0015
const ZOOM_MAX = 400

/** 当前臂长 → 下一档（比当前远一档；已最远则回最近）。 */
export function nextViewStep(boom: number): number {
  for (const v of VIEW_STEPS) if (v > boom * 1.06) return v
  return VIEW_STEPS[0]
}

/** 双指距离比 → 滚轮 deltaY（张开 = 拉近 = 负）。 */
export function pinchDelta(prev: number, cur: number): number {
  if (!(prev > 0) || !(cur > 0)) return 0
  return -Math.log(cur / prev) / ZOOM_K
}

const NS = 'http://www.w3.org/2000/svg'
const ICON = {
  view: 'M4 9V5.5A1.5 1.5 0 0 1 5.5 4H9M15 4h3.5A1.5 1.5 0 0 1 20 5.5V9M20 15v3.5a1.5 1.5 0 0 1-1.5 1.5H15M9 20H5.5A1.5 1.5 0 0 1 4 18.5V15M9.5 12a2.5 2.5 0 1 0 5 0a2.5 2.5 0 1 0-5 0',
  float: 'M12 3.5a5 5 0 0 1 5 5c0 3.4-2.9 6-5 6s-5-2.6-5-6a5 5 0 0 1 5-5zM11 16.5h2l-1-2zM12 16.5c-1.2 1.4 1.2 2.6 0 4',
  pose: 'M12 3.8a1.9 1.9 0 1 0 0 3.8a1.9 1.9 0 1 0 0-3.8M6 6.5l3 3.6h6l3-3.6M12 10.1v4.4M12 14.5l-3 5.7M12 14.5l3 5.7',
  map: 'M3.5 6.5 9 4.5l6 2 5.5-2v13l-5.5 2-6-2-5.5 2zM9 4.5v13M15 6.5v13',
} as const

/** 情境键小像：放飞 = 气球带上升箭头；拍照 = 相机；定牌 = 牌面打勾；缺省 = 星点。 */
const CTX_ICON: Record<TouchCtxIcon | 'any', string> = {
  wish: 'M12 2.8a4.6 4.6 0 0 1 4.6 4.6c0 3.1-2.7 5.5-4.6 5.5s-4.6-2.4-4.6-5.5A4.6 4.6 0 0 1 12 2.8zM12 12.9v8.3M9.2 18l2.8-2.8 2.8 2.8',
  photo: 'M4 8.5h3.3L9 6h6l1.7 2.5H20V19H4zM12 10.5a3 3 0 1 0 0 6a3 3 0 1 0 0-6',
  pick: 'M7 3.5h10v17H7zM9.6 12.3l1.8 1.9 3.1-3.7',
  any: 'M12 4v4M12 16v4M4 12h4M16 12h4M12 9.5a2.5 2.5 0 1 0 0 5a2.5 2.5 0 1 0 0-5',
}

export function icon(d: string): SVGSVGElement {
  const svg = document.createElementNS(NS, 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('class', 'mld-ic')
  svg.setAttribute('aria-hidden', 'true')
  svg.setAttribute('focusable', 'false')
  const p = document.createElementNS(NS, 'path')
  p.setAttribute('d', d)
  svg.append(p)
  return svg
}

function arcBtn(cls: string, label: string, d: string): { b: HTMLButtonElement; ico: SVGSVGElement; txt: HTMLSpanElement } {
  const b = document.createElement('button')
  b.type = 'button'
  b.className = `mld-tk-arc__b mld-tk-arc__b--${cls}`
  const ico = icon(d)
  const txt = document.createElement('span')
  txt.textContent = label
  b.append(ico, txt)
  return { b, ico, txt }
}

export function mountTouchArc(o: ArcOpts): TouchArc {
  const { park, layer, h } = o
  const el = document.createElement('div')
  el.className = 'mld-tk-arc'
  el.setAttribute('role', 'group')
  el.setAttribute('aria-label', '快捷键')
  el.dataset.tkId = 'arc'

  const space = arcBtn('space', '浮空', ICON.float)
  space.b.hidden = true
  el.append(space.b)
  const act = park.querySelector('.mld-touch--act')
  if (act) act.before(el)
  else park.append(el)

  // ── 空格情境键 ──
  let mode: 'pose' | 'float' | null = null
  let floatId: number | null = null
  const floatUp = () => {
    if (floatId === null) return
    floatId = null
    h.key('Space', false)
    delete space.b.dataset.held
  }
  space.b.addEventListener('pointerdown', e => {
    if (mode !== 'float' || floatId !== null) return
    floatId = e.pointerId
    try {
      space.b.setPointerCapture(e.pointerId)
    } catch {
      /* 指针已失效 */
    }
    space.b.dataset.held = '1'
    h.key('Space', true)
    e.preventDefault()
  })
  const onUp = (e: PointerEvent) => {
    if (e.pointerId === floatId) floatUp()
  }
  space.b.addEventListener('pointerup', onUp)
  space.b.addEventListener('pointercancel', onUp)
  space.b.addEventListener('lostpointercapture', onUp)
  space.b.addEventListener('click', () => {
    if (mode !== 'pose') return
    h.key('Space', true)
    h.key('Space', false)
  })
  function syncSpace(): void {
    const on = o.root.dataset.touch === '1' && !park.hidden
    const m = on ? h.spaceAct?.() ?? null : null
    if (m === mode) return
    if (mode === 'float') floatUp()
    mode = m
    space.b.hidden = m === null
    if (m) {
      const label = m === 'float' ? '浮空' : '换姿势'
      space.txt.textContent = label
      space.b.setAttribute('aria-label', m === 'float' ? '按住浮空' : '换合影姿势')
      space.ico.firstElementChild?.setAttribute('d', m === 'float' ? ICON.float : ICON.pose)
    }
  }
  // ── 情境键（ctx.ts）：步行 1 枚、乘坐中 2 枚；合影 / 键位编辑中不出 ──
  const ctxEl = document.createElement('div')
  ctxEl.className = 'mld-tk-ctx'
  ctxEl.setAttribute('role', 'group')
  ctxEl.setAttribute('aria-label', '情境键')
  el.after(ctxEl)
  const ctxBtns: { b: HTMLButtonElement; ico: SVGSVGElement; txt: HTMLSpanElement; key: TouchCtxKey | null }[] = []
  let ctxSig = ''
  function syncCtx(): void {
    const on = o.root.dataset.touch === '1' && !park.hidden && park.dataset.photo !== '1' && park.dataset.tkEditing !== '1'
    const keys = on ? touchCtxKeys().slice(0, park.dataset.flow ? CTX_MAX_FLOW : CTX_MAX_WALK) : []
    keys.forEach((k, i) => {
      let slot = ctxBtns[i]
      if (!slot) {
        const made = arcBtn('ctx', '', CTX_ICON.any)
        slot = { ...made, key: null }
        const me = slot
        made.b.addEventListener('click', () => {
          me.key?.run()
          syncCtx()
        })
        ctxBtns.push(slot)
        ctxEl.append(made.b)
      }
      slot.key = k
    })
    for (let i = keys.length; i < ctxBtns.length; i++) ctxBtns[i]!.key = null
    const sig = keys.map(k => `${k.id}|${k.label}|${k.icon ?? ''}`).join(',')
    if (sig === ctxSig) return
    ctxSig = sig
    ctxBtns.forEach((slot, i) => {
      const k = keys[i]
      slot.b.hidden = !k
      if (!k) return
      slot.txt.textContent = k.label
      slot.b.setAttribute('aria-label', k.label)
      slot.b.dataset.ctxId = k.id
      slot.ico.firstElementChild?.setAttribute('d', CTX_ICON[k.icon ?? 'any'])
    })
    ctxEl.dataset.n = String(keys.length)
  }
  const tick = () => {
    syncSpace()
    syncCtx()
  }
  tick()
  const spaceTimer = setInterval(tick, 250)

  // ── 双指捏合缩放（右半屏转视角那层）：两指都落在画面上才算；捏合开始后这两指不再转视角，抬完再说 ──
  const pts = new Map<number, { x: number; y: number }>()
  const pinchIds = new Set<number>()
  let pinchD = 0
  const dist = () => {
    const [a, b] = [...pts.values()]
    return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0
  }
  const onDown = (e: PointerEvent) => {
    if (e.pointerType !== 'touch' || o.root.dataset.touch !== '1') return
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY })
    if (pts.size === 2 && h.zoom) {
      for (const id of pts.keys()) pinchIds.add(id)
      pinchD = dist()
    }
  }
  const onMove = (e: PointerEvent) => {
    const p = pts.get(e.pointerId)
    if (!p) return
    p.x = e.clientX
    p.y = e.clientY
    if (!pinchIds.has(e.pointerId)) return
    // 捏合中的指头不再交给宿主转视角
    e.stopImmediatePropagation()
    if (pts.size < 2 || !h.zoom) return
    const d = dist()
    const dy = pinchDelta(pinchD, d)
    if (Math.abs(dy) >= 1) {
      h.zoom(Math.max(-ZOOM_MAX, Math.min(ZOOM_MAX, dy)))
      pinchD = d
    }
  }
  const onEnd = (e: PointerEvent) => {
    pts.delete(e.pointerId)
    pinchIds.delete(e.pointerId)
  }
  // 落指只认画面层；移动 / 抬指在 window 捕获段收（第二指没被画面层捕获，滑到按键上抬起也要清掉）
  layer.addEventListener('pointerdown', onDown, true)
  window.addEventListener('pointermove', onMove, true)
  window.addEventListener('pointerup', onEnd, true)
  window.addEventListener('pointercancel', onEnd, true)

  return {
    el,
    dispose() {
      floatUp()
      clearInterval(spaceTimer)
      layer.removeEventListener('pointerdown', onDown, true)
      window.removeEventListener('pointermove', onMove, true)
      window.removeEventListener('pointerup', onEnd, true)
      window.removeEventListener('pointercancel', onEnd, true)
      ctxEl.remove()
      el.remove()
    },
  }
}
