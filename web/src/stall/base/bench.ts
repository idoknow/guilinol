/**
 * 做单视图（docs/stall.md「做单」）：镜头推到台面、锁住走动、指针交给摊种工作台。
 * 用一个全屏透明的模态 `<dialog>` 承载：模态 dialog 自带挡走路键、挡 Esc 暂停菜单、挡触屏穿透（walk/input-guard.ts）。
 * 里面三层：指针捕获层（转成 `StallPointer`）、左上状态条（离开 / 收摊 / 钱箱 / 剩余 / 口碑）、底中 `panel`（摊种的按钮和提示）。
 */
import * as THREE from 'three'
import type {StallBenchView, StallPointer} from '../contract'
import {safeShowModal} from '../../lib/dom-guards'

/** 默认机位：摊主身后斜看台面（counter 局部坐标，顾客在 +z）。 */
/** 做单镜头按这个宽高比设计；更窄的屏幕把镜头往后拉。 */
const BENCH_ASPECT = 1.6
export const DEFAULT_BENCH_VIEW: StallBenchView = {eye: [0, 0.92, -0.95], at: [0, -0.04, 0.12], fov: 50}
const BLEND_S = 0.45

export interface BenchDeps {
  camera: THREE.PerspectiveCamera
  counter: THREE.Object3D
  view: StallBenchView
  accent: string
  onPointer(e: StallPointer): void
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
  const note = document.createElement('div')
  note.className = 'stall-bench-note'
  note.hidden = true
  dlg.append(catcher, top, note, panel)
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
    if (held.delete(e.code) || deps.onKey(e.code, false)) e.preventDefault()
  })

  const ray = new THREE.Raycaster()
  const ndc = {x: 0, y: 0}
  const pointer = (type: StallPointer['type'], e: PointerEvent) => {
    const r = catcher.getBoundingClientRect()
    ndc.x = ((e.clientX - r.left) / Math.max(1, r.width)) * 2 - 1
    ndc.y = -((e.clientY - r.top) / Math.max(1, r.height)) * 2 + 1
    ray.setFromCamera(new THREE.Vector2(ndc.x, ndc.y), deps.camera)
    deps.onPointer({type, id: e.pointerId, x: e.clientX, y: e.clientY, ndc: {x: ndc.x, y: ndc.y}, ray})
  }
  catcher.addEventListener('pointerdown', e => {
    catcher.setPointerCapture?.(e.pointerId)
    pointer('down', e)
    e.preventDefault()
  })
  catcher.addEventListener('pointermove', e => pointer('move', e))
  catcher.addEventListener('pointerup', e => pointer('up', e))
  catcher.addEventListener('pointercancel', e => pointer('cancel', e))
  catcher.addEventListener('contextmenu', e => e.preventDefault())

  // 机位
  let open = false
  let blend = 0
  const fromPos = new THREE.Vector3()
  const fromQuat = new THREE.Quaternion()
  let fromFov = 50
  const eye = new THREE.Vector3()
  const at = new THREE.Vector3()
  const goalQuat = new THREE.Quaternion()
  const m4 = new THREE.Matrix4()
  const up = new THREE.Vector3(0, 1, 0)
  let lastStats = ''
  let noteTimer = 0
  // 城市 HUD 让路：沿用进店的 `data-shop-open`（各 HUD 的 CSS 已认它），只还原自己设过的
  let prevShop: string | undefined

  return {
    panel,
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
      if (document.pointerLockElement) document.exitPointerLock?.()
      prevShop = document.body.dataset.shopOpen
      document.body.dataset.shopOpen = '1'
      safeShowModal(dlg)
      dlg.focus({preventScroll: true})
    },
    hide() {
      if (!open) return
      open = false
      held.clear()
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
      deps.counter.localToWorld(
        eye.set(
          v.at[0] + (v.eye[0] - v.at[0]) * pull,
          v.at[1] + (v.eye[1] - v.at[1]) * pull,
          v.at[2] + (v.eye[2] - v.at[2]) * pull,
        ),
      )
      deps.counter.localToWorld(at.set(v.at[0], v.at[1], v.at[2]))
      goalQuat.setFromRotationMatrix(m4.lookAt(eye, at, up))
      const k = ease(blend)
      const cam = deps.camera
      cam.position.lerpVectors(fromPos, eye, k)
      cam.quaternion.slerpQuaternions(fromQuat, goalQuat, k)
      const fov = fromFov + (v.fov - fromFov) * k
      if (Math.abs(cam.fov - fov) > 1e-3) {
        cam.fov = fov
        cam.updateProjectionMatrix()
      }
      cam.updateMatrixWorld()
    },
    dispose() {
      clearTimeout(noteTimer)
      if (open) this.hide()
      if (dlg.open) dlg.close()
      dlg.remove()
    },
  }
}

export type Bench = ReturnType<typeof createBench>
