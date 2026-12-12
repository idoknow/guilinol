/**
 * 做单视图（docs/stall.md「做单」）：镜头推到摊主站的位置、锁住走动、指针交给摊种工作台。
 * 用一个全屏透明的模态 `<dialog>` 承载：模态 dialog 自带挡走路键、挡 Esc 暂停菜单、挡触屏穿透（walk/input-guard.ts）。
 * 里面几层：指针捕获层（转成 `StallPointer`）、物件标注层、准星、左上状态条（离开 / 收摊 / 钱箱 / 剩余 / 口碑）、
 * 左列（新手引导卡 + 订单）、底中 `panel`（摊种的步骤条）和主料按键、右侧调料按键、左下拇指位主操作键。
 * 镜头：摊种给的默认机位 + `aim`（这一步看哪儿，慢慢偏过去）+ 玩家的环顾角。
 * 桌面：跟街上一样锁鼠标，鼠标一动就是转头，屏幕中间的准星对准什么、点一下就是点它；Alt 放出光标点界面。
 * 触屏：点物件；在空白处拖动环顾。能点的东西脚下都有光圈（halos.ts），这一步要点的会跳。
 */
import * as THREE from 'three'
import type {StallBenchView, StallClick, StallGuide, StallMark, StallPads, StallPointer} from '../contract'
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
/** 锁鼠标时一像素转多少弧度（跟街上差不多）。 */
const LOCK_PER_PX = 0.0028
/** 玩家多久没转头，换一步时镜头才自己回正（毫秒）。 */
const LOOK_IDLE_MS = 700
/** `aim` 时视线往目标挪多少、机位跟过去多少、视场收多少。 */
const AIM_AT = 0.85
const AIM_EYE = 0.3
const AIM_FOV = 0.88

export interface BenchDeps {
  camera: THREE.PerspectiveCamera
  counter: THREE.Object3D
  view: StallBenchView
  accent: string
  /** `down` 返回 false：没点到东西，底座拿这次拖动环顾。 */
  onPointer(e: StallPointer): boolean | undefined
  /** 返回 true 表示工作台处理了。 */
  onKey(code: string, down: boolean): boolean
  /** Esc / F / 离开按钮。 */
  onLeave(): void
  /** 收摊按钮。 */
  onClose(): void
}

const ease = (t: number) => 1 - (1 - t) ** 3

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
  const pads = createPads((code, down) => {
    deps.onKey(code, down)
  })
  // 底中：摊种的面板（步骤条）在上，主料按键在下
  const bottom = document.createElement('div')
  bottom.className = 'stall-bench-bottom'
  bottom.append(panel, pads.mid)
  // 准星：锁鼠标时在屏幕正中；对上能点的东西时变成圈并显示名字
  const aimDot = document.createElement('div')
  aimDot.className = 'stall-aim'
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
  dlg.append(catcher, markLayer, aimDot, aimTag, top, sideCol, note, bottom, pads.right, pads.thumb)
  document.body.append(dlg)

  leave.addEventListener('click', () => deps.onLeave())
  close.addEventListener('click', () => deps.onClose())
  dlg.addEventListener('cancel', e => {
    e.preventDefault()
    deps.onLeave()
  })
  const held = new Set<string>()
  let openedAt = 0
  dlg.addEventListener('keydown', e => {
    if (e.code === 'Escape') return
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
  /** `x` `y` 不给就用事件的光标位置（锁鼠标时给屏幕正中 / 拖动时累加出来的虚拟位置）。 */
  const pointer = (type: StallPointer['type'], e: PointerEvent, x = e.clientX, y = e.clientY) => {
    const r = catcher.getBoundingClientRect()
    ndc.x = ((x - r.left) / Math.max(1, r.width)) * 2 - 1
    ndc.y = -((y - r.top) / Math.max(1, r.height)) * 2 + 1
    ray.setFromCamera(v2.set(ndc.x, ndc.y), deps.camera)
    return deps.onPointer({type, id: e.pointerId, x, y, ndc: {x: ndc.x, y: ndc.y}, ray})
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
      pointer('cancel', dragBy.e, dragBy.x, dragBy.y)
      dragBy = null
    }
  }
  document.addEventListener('pointerlockchange', onLockChange)

  // 环顾：工作台说没点到东西的那根手指 / 鼠标，拖动转头；锁鼠标时直接跟鼠标走
  const lim = deps.view.look ?? LOOK
  let lookBy: {id: number; x: number; y: number} | null = null
  /** 锁鼠标时按住了某件东西（摇盒子之类）：鼠标横移交给工作台，用虚拟光标累加。 */
  let dragBy: {e: PointerEvent; x: number; y: number} | null = null
  let yawGoal = 0
  let pitchGoal = 0
  let yaw = 0
  let pitch = 0
  let lookedAt = 0
  /** 换一步回正时慢一点，不扯镜头。 */
  let slowUntil = 0
  /** 桌面光标在捕获层上的位置（没锁时准星用它）；离开了为 null。 */
  let mouseAt: {x: number; y: number} | null = null
  const turn = (dx: number, dy: number, per: number) => {
    yawGoal = THREE.MathUtils.clamp(yawGoal - dx * per, -lim.yaw, lim.yaw)
    pitchGoal = THREE.MathUtils.clamp(pitchGoal - dy * per, -lim.pitch * 0.6, lim.pitch)
    lookedAt = performance.now()
    slowUntil = 0
  }
  catcher.addEventListener('pointerdown', e => {
    if (locked()) {
      if (e.button !== 0 || dragBy) return
      const cx = innerWidth / 2
      const cy = innerHeight / 2
      if (pointer('down', e, cx, cy) !== false) dragBy = {e, x: cx, y: cy}
      e.preventDefault()
      return
    }
    catcher.setPointerCapture?.(e.pointerId)
    const hit = pointer('down', e)
    if (hit === false && !lookBy) {
      lookBy = {id: e.pointerId, x: e.clientX, y: e.clientY}
      // 桌面点空白处：锁鼠标进入转头（锁不上就照旧拖动环顾）
      if (e.pointerType === 'mouse' && e.button === 0) tryLock()
    }
    e.preventDefault()
  })
  catcher.addEventListener('pointermove', e => {
    if (locked()) {
      if (dragBy) {
        dragBy.x += e.movementX
        dragBy.y += e.movementY
        pointer('move', e, dragBy.x, dragBy.y)
      } else turn(e.movementX, e.movementY, LOCK_PER_PX)
      return
    }
    if (e.pointerType === 'mouse') mouseAt = {x: e.clientX, y: e.clientY}
    if (lookBy?.id === e.pointerId) {
      turn(e.clientX - lookBy.x, e.clientY - lookBy.y, LOOK_PER_PX)
      lookBy.x = e.clientX
      lookBy.y = e.clientY
      return
    }
    pointer('move', e)
  })
  catcher.addEventListener('pointerleave', () => {
    mouseAt = null
  })
  const release = (type: 'up' | 'cancel') => (e: PointerEvent) => {
    if (dragBy) {
      pointer(type, e, dragBy.x, dragBy.y)
      dragBy = null
      return
    }
    if (locked()) return
    if (lookBy?.id === e.pointerId) {
      lookBy = null
      return
    }
    pointer(type, e)
  }
  catcher.addEventListener('pointerup', release('up'))
  catcher.addEventListener('pointercancel', release('cancel'))
  catcher.addEventListener('contextmenu', e => e.preventDefault())

  // 能点的东西：脚下光圈 + 准星对上时的名字
  let clickList: readonly StallClick[] = []
  let clickObjs: THREE.Object3D[] = []
  const hotIds = new Set<string>()
  const halos = createHalos(deps.counter, deps.accent)
  let over: string | null = null
  let overSig = ''
  const pickRay = new THREE.Raycaster()
  function hover(): string | null {
    if (!clickObjs.length) return null
    let x: number
    let y: number
    if (locked()) {
      x = 0
      y = 0
    } else if (mouseAt && !touchUi()) {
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
    const sig = c ? `${c.id}|${c.text}|${c.key ?? ''}|${locked() ? 1 : 0}` : ''
    if (sig !== overSig) {
      overSig = sig
      aimTag.hidden = !c
      dlg.classList.toggle('is-over', !!c)
      if (c) {
        aimTagT.textContent = c.text
        aimTagK.textContent = c.key ?? ''
        aimTagK.hidden = !c.key
      }
    }
    if (!c) return
    // 锁着：名字挂在准星右边；没锁：跟着光标
    const at = locked() ? {x: innerWidth / 2, y: innerHeight / 2} : mouseAt
    if (at) aimTag.style.transform = `translate(${at.x + 18}px, ${at.y - 10}px)`
  }

  // 标注：每帧把物件的世界位置投到屏幕上
  interface MarkEl {
    mark: StallMark
    el: HTMLElement
    shown: boolean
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
      markEls.set(m.id, {mark: m, el, shown: false})
    }
  }
  function placeMarks() {
    // 标注层铺满视口（position: absolute; inset: 0），直接用视口尺寸，不每帧读布局
    const w = innerWidth
    const h = innerHeight
    for (const m of markEls.values()) {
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
  let aimAt: THREE.Vector3 | null = null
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
      // 桌面直接锁鼠标：街上已经锁着就是换个元素接着锁；没锁就借按 F 的那次按键（拒了就等玩家点一下）
      tryLock()
    },
    hide() {
      if (!open) return
      open = false
      held.clear()
      pads.releaseAll()
      dragBy = null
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
      const sig = g ? `${g.step}|${g.of}|${g.title}|${g.text}|${g.key ?? ''}` : ''
      if (sig === guideSig) return
      guideSig = sig
      guideCard.hidden = !g
      if (!g) return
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
    },
    /** 这一步看哪儿（台面局部坐标）；换目标时环顾角回正。 */
    aim(p: readonly [number, number, number] | null) {
      const same = p ? !!aimAt && aimAt.x === p[0] && aimAt.y === p[1] && aimAt.z === p[2] : !aimAt
      if (same) return
      aimAt = p ? new THREE.Vector3(p[0], p[1], p[2]) : null
      // 玩家正在转头就不抢；停了一会儿才慢慢回正，看向这一步要用的东西
      if (!lookBy && !dragBy && performance.now() - lookedAt > LOOK_IDLE_MS) {
        yawGoal = pitchGoal = 0
        slowUntil = performance.now() + 900
      }
    },
    /** 台面上能点的东西（光圈 + 准星名字）。 */
    clicks(list: readonly StallClick[]) {
      clickList = list
      clickObjs = list.map(c => c.hit ?? c.at)
      if (over && !list.some(c => c.id === over)) showOver(null)
    },
    /** 屏幕按键：主料、调料、拇指位主操作。 */
    pads(p: StallPads) {
      pads.set(p)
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
      baseAt.set(v.at[0], v.at[1], v.at[2])
      baseEye.set(v.eye[0], v.eye[1], v.eye[2]).sub(baseAt).multiplyScalar(pull).add(baseAt)
      goalAt.copy(baseAt)
      goalEye.copy(baseEye)
      let goalFov = v.fov
      if (aimAt) {
        goalAt.lerp(aimAt, AIM_AT)
        goalEye.addScaledVector(dir.subVectors(aimAt, baseAt), AIM_EYE)
        goalFov *= AIM_FOV
      }
      if (!settled) {
        settled = true
        curEye.copy(goalEye)
        curAt.copy(goalAt)
        curFov = goalFov
      }
      const s = 1 - Math.exp(-dt * 4.5)
      curEye.lerp(goalEye, s)
      curAt.lerp(goalAt, s)
      curFov += (goalFov - curFov) * s
      const l = 1 - Math.exp(-dt * (performance.now() < slowUntil ? 3.2 : 12))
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
      showOver(hover())
      halos.update(dt, clickList, hotIds, hotId, over)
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
