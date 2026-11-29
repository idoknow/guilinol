/**
 * 园区第一人称：WASD / 方向键行走，Shift 跑，鼠标拖拽或指针锁定转头，触屏摇杆 + 拖屏转头。
 * 这里只管姿态、加速度平滑、碰撞与视高，DOM 事件由 ui.ts 收集后转进来（零 addEventListener）。
 *
 * 朝向约定同宿主：camera.rotation = (pitch, yaw, 0, 'YXZ')，yaw 朝 (−sin, −cos) 看。
 */
import * as THREE from 'three'
import { MLD_PARK_Y, MLD_PLAYER, type MldObstacle } from '../contract.ts'
import { floorAt, nearestWalkable, resolveMove } from '../collision.ts'

type Dir = 'f' | 'b' | 'l' | 'r'

const MOVE_KEYS: Readonly<Record<string, Dir>> = {
  KeyW: 'f', ArrowUp: 'f',
  KeyS: 'b', ArrowDown: 'b',
  KeyA: 'l', ArrowLeft: 'l',
  KeyD: 'r', ArrowRight: 'r',
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
const TAU = Math.PI * 2

export interface ParkPose {
  x: number
  /** 脚底世界高度。 */
  y: number
  z: number
  yaw: number
  pitch: number
}

export class ParkPlayer {
  readonly camera: THREE.PerspectiveCamera
  x = 0
  z = 0
  yaw = 0
  pitch = -0.04
  /** 当前水平速度（m/s）。 */
  speed = 0

  private vx = 0
  private vz = 0
  private eyeY = MLD_PARK_Y + MLD_PLAYER.eye
  private bob = 0
  private bobAmp = 0
  private readonly keys = new Set<Dir>()
  private shift = false
  private stickX = 0
  private stickY = 0
  private runLatch = false
  private readonly calm: boolean

  constructor(camera: THREE.PerspectiveCamera, private readonly extra: readonly MldObstacle[]) {
    this.camera = camera
    camera.rotation.order = 'YXZ'
    this.calm = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
  }

  /** 传送：自动挪到最近的可走点，速度清零，视高直接落位。 */
  place(x: number, z: number, yaw = this.yaw, pitch = -0.04): ParkPose {
    const p = nearestWalkable(x, z, MLD_PLAYER.radius, this.extra)
    this.x = p.x
    this.z = p.z
    this.yaw = Number.isFinite(yaw) ? yaw : 0
    this.pitch = clamp(pitch, MLD_PLAYER.pitchMin, MLD_PLAYER.pitchMax)
    this.vx = this.vz = this.speed = 0
    this.bobAmp = 0
    this.eyeY = MLD_PARK_Y + floorAt(p.x, p.z) + MLD_PLAYER.eye
    this.apply()
    return this.pose()
  }

  /** 键盘：返回是否认领了这个键（ui 据此 preventDefault）。 */
  key(code: string, down: boolean): boolean {
    if (code === 'ShiftLeft' || code === 'ShiftRight') {
      this.shift = down
      return true
    }
    const dir = MOVE_KEYS[code]
    if (!dir) return false
    if (down) this.keys.add(dir)
    else this.keys.delete(dir)
    return true
  }

  /** 失焦 / 弹窗 / 换场时松开所有输入，防止「粘键」一路走进湖里。 */
  release(): void {
    this.keys.clear()
    this.shift = false
    this.stickX = this.stickY = 0
  }

  /** 鼠标 / 指针锁定 / 触屏拖屏的像素增量。 */
  look(dx: number, dy: number, touch = false): void {
    const r = touch ? MLD_PLAYER.touchLookRadPerPx : MLD_PLAYER.lookRadPerPx
    this.yaw = (this.yaw - dx * r) % TAU
    this.pitch = clamp(this.pitch - dy * r, MLD_PLAYER.pitchMin, MLD_PLAYER.pitchMax)
  }

  /** 触屏摇杆：x 右、y 前，模长 ≤ 1。 */
  stick(x: number, y: number): void {
    const len = Math.hypot(x, y)
    const k = len > 1 ? 1 / len : 1
    this.stickX = x * k
    this.stickY = y * k
  }

  /** 触屏「跑」键：常亮开关。 */
  setRun(on: boolean): void {
    this.runLatch = on
  }

  get running(): boolean {
    return this.shift || this.runLatch
  }

  get moving(): boolean {
    return this.speed > 0.15
  }

  update(dtIn: number): void {
    const dt = Math.min(0.1, Math.max(0, dtIn))
    let ix = this.stickX
    let iy = this.stickY
    if (this.keys.has('r')) ix += 1
    if (this.keys.has('l')) ix -= 1
    if (this.keys.has('f')) iy += 1
    if (this.keys.has('b')) iy -= 1
    const len = Math.hypot(ix, iy)
    if (len > 1) {
      ix /= len
      iy /= len
    }
    const max = this.running ? MLD_PLAYER.run : MLD_PLAYER.walk
    const s = Math.sin(this.yaw)
    const c = Math.cos(this.yaw)
    // forward = (−s, −c)，right = (c, −s)
    const wx = (ix * c - iy * s) * max
    const wz = (-ix * s - iy * c) * max
    // 松手刹得比起步快一点，脚下更「稳」。
    const rate = len > 0.01 ? MLD_PLAYER.accel : MLD_PLAYER.accel * 1.6
    const a = 1 - Math.exp(-rate * dt)
    this.vx += (wx - this.vx) * a
    this.vz += (wz - this.vz) * a
    if (len < 0.01 && Math.hypot(this.vx, this.vz) < 0.05) this.vx = this.vz = 0

    if (dt > 0 && (this.vx !== 0 || this.vz !== 0)) {
      const next = resolveMove({ x: this.x, z: this.z }, { x: this.x + this.vx * dt, z: this.z + this.vz * dt }, MLD_PLAYER.radius, this.extra)
      // 贴墙滑行：速度改成实际位移，下一帧不会继续「顶」着墙攒速度。
      this.vx = (next.x - this.x) / dt
      this.vz = (next.z - this.z) / dt
      this.x = next.x
      this.z = next.z
    }
    this.speed = Math.hypot(this.vx, this.vz)

    // 视高：桥面 / 栈桥坡道平滑跟随，大落差（传送）直接落位。
    const target = MLD_PARK_Y + floorAt(this.x, this.z) + MLD_PLAYER.eye
    if (Math.abs(target - this.eyeY) > 2.5) this.eyeY = target
    else this.eyeY += (target - this.eyeY) * (1 - Math.exp(-14 * dt))

    // 步伐起伏：幅度随速度，静止时缓缓归零。
    const stride = this.speed / MLD_PLAYER.walk
    this.bob = (this.bob + dt * this.speed * 1.85) % (TAU * 64)
    this.bobAmp += ((this.calm ? 0 : Math.min(1.4, stride)) - this.bobAmp) * (1 - Math.exp(-8 * dt))
    this.apply()
  }

  pose(): ParkPose {
    return { x: this.x, y: this.eyeY - MLD_PLAYER.eye, z: this.z, yaw: this.yaw, pitch: this.pitch }
  }

  private apply(): void {
    const amp = this.bobAmp
    const lift = Math.sin(this.bob * 2) * 0.028 * amp
    const sway = Math.sin(this.bob) * 0.016 * amp
    const c = Math.cos(this.yaw)
    const s = Math.sin(this.yaw)
    this.camera.position.set(this.x + c * sway, this.eyeY + lift, this.z - s * sway)
    this.camera.rotation.set(this.pitch, this.yaw, 0, 'YXZ')
  }
}
