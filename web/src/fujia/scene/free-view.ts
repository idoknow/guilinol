import * as THREE from 'three'
import {OUTLINE, heightAt} from './layout'
import {clamp} from './util'

/**
 * 自由视角：镜头脱开跟拍，平移、转向、缩放随便看棋盘。只管自己这一套机位（看的点、远近、方位、仰角），
 * 镜头每帧按它缓过去；开关和「轮到你自动收回」由场景接口管。
 * 拖动 / 单指平移，右键拖或 Shift 拖转向，滚轮 / 双指缩放，双指拧转、上下推改仰角；键盘 WASD / 方向键平移、Q E 转。
 */
export interface FreeView {
  on: boolean
  target: THREE.Vector3
  dist: number
  az: number
  el: number
  /** 从当前机位接过来，不跳；far 是能拉多远（整盘全景） */
  enter(target: THREE.Vector3, dist: number, az: number, el: number, far: number): void
  /** 屏幕上拖了 dx、dy 像素：地面跟着手走 */
  pan(dx: number, dy: number, viewH: number, fov: number): void
  turn(dAz: number, dEl: number): void
  /** 远近乘 k */
  zoom(k: number): void
  /** 每帧：键盘平移、看的点贴着地面 */
  update(dt: number): void
  dispose(): void
}

const EL_LO = 0.16,
  EL_HI = 1.4,
  NEAR = 4

export function createFreeView(): FreeView {
  // 看的点不出棋盘的外轮廓框
  let x0 = Infinity,
    x1 = -Infinity,
    z0 = Infinity,
    z1 = -Infinity
  for (const [x, z] of OUTLINE) {
    x0 = Math.min(x0, x)
    x1 = Math.max(x1, x)
    z0 = Math.min(z0, z)
    z1 = Math.max(z1, z)
  }
  let far = 260
  const keys = new Set<string>()
  const MOVE: Record<string, [number, number]> = {
    KeyW: [0, 1],
    ArrowUp: [0, 1],
    KeyS: [0, -1],
    ArrowDown: [0, -1],
    KeyA: [-1, 0],
    ArrowLeft: [-1, 0],
    KeyD: [1, 0],
    ArrowRight: [1, 0],
  }
  const typing = (e: KeyboardEvent) => {
    const t = e.target as HTMLElement | null
    return Boolean(t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)))
  }
  const onKey = (e: KeyboardEvent) => {
    if (!v.on || e.ctrlKey || e.metaKey || e.altKey || typing(e)) return
    if (!(e.code in MOVE) && e.code !== 'KeyQ' && e.code !== 'KeyE') return
    e.preventDefault()
    keys.add(e.code)
  }
  const onKeyUp = (e: KeyboardEvent) => keys.delete(e.code)
  const onBlur = () => keys.clear()
  addEventListener('keydown', onKey)
  addEventListener('keyup', onKeyUp)
  addEventListener('blur', onBlur)

  /** 沿地面挪：right 往镜头右边，fwd 往镜头看的方向 */
  const shift = (right: number, fwd: number) => {
    const s = Math.sin(v.az),
      c = Math.cos(v.az)
    v.target.x = clamp(v.target.x + c * right - s * fwd, x0, x1)
    v.target.z = clamp(v.target.z - s * right - c * fwd, z0, z1)
  }

  const v: FreeView = {
    on: false,
    target: new THREE.Vector3(),
    dist: 40,
    az: 0,
    el: 0.7,
    enter(target, dist, az, el, f) {
      far = Math.max(NEAR * 2, f)
      v.target.copy(target)
      v.dist = clamp(dist, NEAR, far)
      v.az = az
      v.el = clamp(el, EL_LO, EL_HI)
      keys.clear()
    },
    pan(dx, dy, viewH, fov) {
      // 看的点那一圈一像素合多少米；竖着拖按仰角放大，压低看时手底下的地面也跟得上
      const per = (2 * v.dist * Math.tan(THREE.MathUtils.degToRad(fov) / 2)) / Math.max(1, viewH)
      shift(-dx * per, (dy * per) / Math.max(0.35, Math.sin(v.el)))
    },
    turn(dAz, dEl) {
      v.az += dAz
      v.el = clamp(v.el + dEl, EL_LO, EL_HI)
    },
    zoom(k) {
      v.dist = clamp(v.dist * k, NEAR, far)
    },
    update(dt) {
      if (!v.on) return
      let r = 0,
        f = 0
      for (const k of keys) {
        const m = MOVE[k]
        if (m) {
          r += m[0]
          f += m[1]
        }
      }
      if (r || f) {
        const sp = (v.dist * 0.9 + 6) * dt
        shift(r * sp, f * sp)
      }
      if (keys.has('KeyQ')) v.az += 1.4 * dt
      if (keys.has('KeyE')) v.az -= 1.4 * dt
      const y = heightAt(v.target.x, v.target.z) + 0.6
      v.target.y += (y - v.target.y) * (1 - Math.exp(-dt * 6))
    },
    dispose() {
      removeEventListener('keydown', onKey)
      removeEventListener('keyup', onKeyUp)
      removeEventListener('blur', onBlur)
      keys.clear()
    },
  }
  return v
}
