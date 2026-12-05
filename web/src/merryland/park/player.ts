/**
 * 园区第三人称：主城同款 GLOL 带骨骼角色（无存档 / 加载失败 / node 环境回退 1.7 m 方块游客）+ 跟随吊臂相机。
 * WASD / 方向键按相机朝向行走，Shift 跑；鼠标拖拽 / 指针锁定 / 触屏拖屏绕角色转视角；
 * 滚轮（index.ts 在园区存续期挂在画布上）或 = / − 键把吊臂在 3.2–16 m 之间推拉。
 * DOM 键鼠事件仍由 ui.ts 收集后转进来，这里只管姿态、碰撞与相机避障。
 *
 * 朝向约定同宿主：camera.rotation = (pitch, yaw, 0, 'YXZ')，yaw 朝 (−sin, −cos) 看；pose().yaw / pitch 是相机朝向。
 * 吊臂：注视点 = 脚底 + 1.45 m，沿视线反向外伸；途中碰到障碍占地（墙 / 柱 / 建筑 / 树干）立即收短、放开后缓出；
 * 落点再抬到地面 / 桥面与水面（WATER_Y + 0.3）以上 —— 相机不入墙、不入水。
 */
import * as THREE from 'three'
import { MLD_PARK_Y, MLD_PLAYER, type MldObstacle } from '../contract.ts'
import { floorAt, insideObstacle, isWater, nearestWalkable, resolveMove, type MldOneWay } from '../collision.ts'
import { Bucket, Kit, solidMaterial } from '../kit.ts'
import { REFLECT_LAYER } from './build.ts'
import type { MldTier } from './core/types.ts'
import {
  GLOL_WARM_TIMEOUT_MS,
  loadGlolPlayer,
  waitWithTimeout,
  type GlolPlayerHandle,
  type GlolTrackFn,
} from './life/glol-people.ts'
import { PHOTO_BOOM, clampPhotoOrbit, type PhotoFrame, type PhotoOrbit } from './play/photo.ts'
import { WATER_Y } from './terrain.ts'

type Dir = 'f' | 'b' | 'l' | 'r'

const MOVE_KEYS: Readonly<Record<string, Dir>> = {
  KeyW: 'f', ArrowUp: 'f',
  KeyS: 'b', ArrowDown: 'b',
  KeyA: 'l', ArrowLeft: 'l',
  KeyD: 'r', ArrowRight: 'r',
}

/** 推拉键：+ 拉近、− 推远（每次按下等效滚轮一格）。 */
const ZOOM_KEYS: Readonly<Record<string, number>> = { Equal: -1, NumpadAdd: -1, Minus: 1, NumpadSubtract: 1 }

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a))
const TAU = Math.PI * 2

/** 注视点离脚底高度。 */
const LOOK_Y = 1.45
/** 第三人称仰视上限（再往上相机就钻地了）。 */
const PITCH_MAX = Math.min(MLD_PLAYER.pitchMax, 0.5)
const CAM_STEP = 0.35
/** 障碍是无高度的平面占地：吊臂采样点高出脚底这么多即视为已越过屋顶，不再据此收短。 */
const OVER_ROOF = 12
/** 固定验收机位允许的最长吊臂（林丘顶俯瞰 30 m）。 */
const SHOT_BOOM_MAX = 40

const C = {
  jacket: 0xf07a28,
  jacketDark: 0xc65a1a,
  tee: 0xf6f6f2,
  jeans: 0x3c5c8c,
  jeansDark: 0x2e4a74,
  shoe: 0x2a2a2e,
  sole: 0xe8e8e8,
  skin: 0xe6c2a0,
  hair: 0x221a14,
  pack: 0x7c8086,
  packDark: 0x5a5e64,
} as const

export interface ParkPose {
  x: number
  /** 脚底世界高度。 */
  y: number
  z: number
  yaw: number
  pitch: number
}

interface Avatar {
  readonly root: THREE.Group
  readonly body: THREE.Group
  readonly armL: THREE.Object3D
  readonly armR: THREE.Object3D
  readonly legL: THREE.Object3D
  readonly legR: THREE.Object3D
  readonly meshes: THREE.Mesh[]
  readonly blob: THREE.Mesh
}

function part(draw: (k: Kit) => void, mat: THREE.Material, name: string, out: THREE.Mesh[]): THREE.Mesh {
  const bucket = new Bucket()
  draw(new Kit(bucket))
  const mesh = new THREE.Mesh(bucket.build() ?? new THREE.BufferGeometry(), mat)
  mesh.name = name
  // 角色阴影走脚下软影片：太阳阴影图按 8 m / 1.5 s 节流刷新，动态角色入图会拖影。
  mesh.castShadow = false
  mesh.receiveShadow = true
  mesh.layers.enable(REFLECT_LAYER)
  out.push(mesh)
  return mesh
}

/** 低多边形游客（兜底）：局部 +z 为正面，原点在两脚之间的地面。 */
function buildAvatar(mat: THREE.Material): Avatar {
  const meshes: THREE.Mesh[] = []
  const root = new THREE.Group()
  root.name = 'mld-avatar'

  const body = new THREE.Group()
  body.position.y = 0.92
  root.add(body)
  body.add(
    part(
      k => {
        // 髋 0.92 m 为原点：肩 ≈ 1.42 m、头顶 ≈ 1.69 m（1.7 m 身高）
        // 腰胯（牛仔裤上沿）+ 白 T 恤下摆
        k.box(C.jeans, 0.33, 0.14, 0.2, 0, 0.03, 0)
        k.box(C.tee, 0.35, 0.08, 0.205, 0, 0.12, 0)
        // 橙色防风夹克：躯干 + 敞开前襟露白 T + 拉链边 + 下摆罗纹 + 立领 + 肩
        k.box(C.jacket, 0.42, 0.38, 0.23, 0, 0.32, 0)
        k.box(C.tee, 0.12, 0.32, 0.02, 0, 0.33, 0.112)
        for (const e of [-1, 1]) k.box(C.jacketDark, 0.025, 0.34, 0.02, e * 0.07, 0.33, 0.118)
        k.box(C.jacketDark, 0.44, 0.05, 0.24, 0, 0.15, 0)
        k.box(C.jacketDark, 0.26, 0.07, 0.2, 0, 0.52, -0.01)
        for (const e of [-1, 1]) k.box(C.jacket, 0.11, 0.1, 0.22, e * 0.24, 0.47, 0)
        // 颈 + 头 + 发
        k.cyl(C.skin, 0.05, 0.05, 0.08, 6, 0, 0.5, 0)
        k.ball(C.skin, 0.103, 0, 0.645, 0.01, 10, 7, 1.12)
        k.ball(C.hair, 0.108, 0, 0.675, -0.018, 10, 6, 0.92)
        // 灰双肩包 + 前袋 + 顶带 + 前胸肩带
        k.box(C.pack, 0.32, 0.36, 0.15, 0, 0.31, -0.19)
        k.box(C.packDark, 0.24, 0.13, 0.05, 0, 0.22, -0.28)
        k.box(C.packDark, 0.34, 0.05, 0.12, 0, 0.48, -0.17)
        for (const e of [-1, 1]) k.box(C.packDark, 0.045, 0.36, 0.025, e * 0.12, 0.32, 0.124)
      },
      mat,
      'mld-avatar-body',
      meshes,
    ),
  )

  const arm = (side: number): THREE.Object3D => {
    const pivot = new THREE.Group()
    pivot.position.set(side * 0.265, 0.47, 0)
    pivot.rotation.z = side * 0.07
    pivot.add(
      part(
        k => {
          k.box(C.jacket, 0.11, 0.5, 0.12, 0, -0.25, 0)
          k.box(C.jacketDark, 0.115, 0.05, 0.125, 0, -0.5, 0)
          k.ball(C.skin, 0.05, 0, -0.57, 0.005, 8, 5, 1.2)
        },
        mat,
        side < 0 ? 'mld-avatar-arm-l' : 'mld-avatar-arm-r',
        meshes,
      ),
    )
    body.add(pivot)
    return pivot
  }

  const leg = (side: number): THREE.Object3D => {
    const pivot = new THREE.Group()
    pivot.position.set(side * 0.095, 0.92, 0)
    pivot.add(
      part(
        k => {
          k.box(C.jeans, 0.15, 0.8, 0.17, 0, -0.43, 0)
          k.box(C.jeansDark, 0.155, 0.06, 0.175, 0, -0.81, 0)
          k.box(C.shoe, 0.14, 0.08, 0.27, 0, -0.875, 0.045)
          k.box(C.sole, 0.145, 0.03, 0.275, 0, -0.905, 0.045)
        },
        mat,
        side < 0 ? 'mld-avatar-leg-l' : 'mld-avatar-leg-r',
        meshes,
      ),
    )
    root.add(pivot)
    return pivot
  }

  const armL = arm(1)
  const armR = arm(-1)
  const legL = leg(1)
  const legR = leg(-1)

  const blob = new THREE.Mesh(
    new THREE.CircleGeometry(0.42, 18).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.3, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 }),
  )
  blob.name = 'mld-avatar-shadow'
  blob.position.y = 0.03
  blob.renderOrder = 1
  root.add(blob)
  return { root, body, armL, armR, legL, legR, meshes, blob }
}

export class ParkPlayer {
  readonly camera: THREE.PerspectiveCamera
  /** 角色模型（index.ts 挂进 scene，dispose() 释放）。 */
  readonly avatar: THREE.Group
  x = 0
  z = 0
  /** 相机朝向。 */
  yaw = 0
  pitch: number = MLD_PLAYER.pitchDefault
  /** 角色身体朝向（局部 +z 指向 (sin, cos)）。 */
  heading = 0
  /** 当前水平速度（m/s）。 */
  speed = 0

  private vx = 0
  private vz = 0
  private feetY = MLD_PARK_Y
  private boom: number = MLD_PLAYER.follow
  private camDist: number = MLD_PLAYER.follow
  /** 固定机位：直到玩家动 / 转视角之前不做障碍收短（机位是实测选点，长吊臂会擦过沿途占地）。 */
  private shotLock = false
  /** 开场镜头（R1b-5）：下车后先望天际线再缓转到正门；任何走动 / 转视角 / 推拉 / 传送即跳过。 */
  /** 排队自动走位（F 入队后接管移动输入，镜头仍可转）：目标点与到位后的身体朝向（heading 系）。 */
  private autoTo: { x: number; z: number; face: number } | null = null
  private intro: { t: number; hold: number; dur: number; y0: number; y1: number; p0: number; p1: number; b0: number; b1: number } | null = null
  /** 合影（R5）：不能走，相机只绕人受限环绕；before = 进入前的俯仰 / 吊臂（退出还原，yaw 保留当前）。 */
  private photo: PhotoFrame | null = null
  private photoBefore: { pitch: number; boom: number } | null = null
  private readonly photoWant: PhotoOrbit = { yaw: 0, pitch: 0, boom: 0 }
  private gait = 0
  private swing = 0
  private readonly keys = new Set<Dir>()
  private shift = false
  private stickX = 0
  private stickY = 0
  private runLatch = false
  /** 主城步态层输入：输入幅度、待转角（本帧）。 */
  private inputMag = 0
  private turn = 0
  private readonly glolMove = { facing: 0, input: 0, turn: 0 }
  private readonly calm: boolean
  private readonly mat: THREE.MeshStandardMaterial
  private readonly rig: Avatar
  /** 换场运镜期间藏起角色（人在车厢里）；park/transit.ts 控制。 */
  concealed = false
  /** IDOK-644 V1 单向出口闸（只许从站台往园路走）。 */
  oneWays: readonly MldOneWay[] = []
  /** IDOK-644 V1 乘坐流程：按键钩子（乘坐中 C 换视角 / R 回正）；返回 true = 认领。 */
  rideKeys: ((code: string, down: boolean) => boolean) | null = null
  /** IDOK-644 V1 乘坐流程：脚本位姿（排队 / 过闸 / 车上 / 出口通道），忽略移动输入与碰撞；face = 身体朝向（heading 系）。 */
  private puppetTo: { x: number; z: number; face: number } | null = null
  private glol: GlolPlayerHandle | null = null
  private glolLoad: Promise<boolean> | null = null
  private disposed = false

  constructor(camera: THREE.PerspectiveCamera, private readonly extra: readonly MldObstacle[]) {
    this.camera = camera
    camera.rotation.order = 'YXZ'
    this.calm = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
    this.mat = solidMaterial({ roughness: 0.78 })
    this.rig = buildAvatar(this.mat)
    this.avatar = this.rig.root
  }

  /** 异步加载主城同款 GLOL 玩家角色；失败、无存档或 node 环境静默保留方块小人。 */
  startGlol(onTrack?: GlolTrackFn, tier: MldTier = 'desktop'): void {
    if (this.disposed || this.glolLoad) return
    this.glolLoad = loadGlolPlayer(tier).then(handle => {
      if (!handle) return false
      if (this.disposed) {
        handle.dispose()
        return false
      }
      this.glol = handle
      this.rig.body.visible = false
      this.rig.legL.visible = false
      this.rig.legR.visible = false
      this.avatar.add(handle.root)
      handle.step(0, this.speed, this.running)
      onTrack?.(handle.root, 'player-glol')
      return true
    })
  }

  /** 等待 GLOL 玩家加载完成（默认 4 s 超时，超时保留方块兜底）。 */
  waitGlol(timeoutMs = GLOL_WARM_TIMEOUT_MS): Promise<boolean> {
    return waitWithTimeout(this.glolLoad, this.glol !== null, timeoutMs)
  }

  /** 传送：自动挪到最近的可走点，速度清零，脚底直接落位；角色面朝视线方向。 */
  place(x: number, z: number, yaw = this.yaw, pitch: number = MLD_PLAYER.pitchDefault): ParkPose {
    this.skipIntro()
    this.photo = null
    this.photoBefore = null
    const p = nearestWalkable(x, z, MLD_PLAYER.radius, this.extra)
    this.x = p.x
    this.z = p.z
    this.yaw = Number.isFinite(yaw) ? yaw : 0
    this.pitch = clamp(pitch, MLD_PLAYER.pitchMin, PITCH_MAX)
    this.heading = Math.atan2(-Math.sin(this.yaw), -Math.cos(this.yaw))
    this.vx = this.vz = this.speed = 0
    this.swing = 0
    this.shotLock = false
    this.boom = clamp(this.boom, MLD_PLAYER.followMin, MLD_PLAYER.followMax)
    this.feetY = MLD_PARK_Y + floorAt(p.x, p.z)
    this.camDist = this.boom
    this.glol?.snapIdle()
    this.apply(0)
    return this.pose()
  }

  /** 固定验收机位：吊臂长度 + 俯仰直接落位（下一次移动 / 转视角即解除）。 */
  setShot(boom: number, pitch: number): void {
    this.skipIntro()
    this.boom = clamp(boom, MLD_PLAYER.followMin, SHOT_BOOM_MAX)
    this.camDist = this.boom
    this.pitch = clamp(pitch, MLD_PLAYER.pitchMin, PITCH_MAX)
    this.shotLock = true
    this.apply(0)
  }

  /**
   * 开场镜头（R1b-5，SCALE-PLAN §3 t0–5）：从 fromYaw（天际线）缓转到 toYaw（正门），共 durS 秒（前 hold 秒定住）；
   * 起手低吊臂微仰（看高塔），结束回到当前跟拍吊臂 / 默认俯仰。角色始终面朝 toYaw。第三人称不变；
   * 任何输入即跳过（保留当前朝向，吊臂缓回）。系统「减少动态效果」时不播，直接落在 toYaw。
   */
  startIntro(fromYaw: number, toYaw: number, durS = 3, pitch = 0.12, boom = 4.5, hold = 0.5): void {
    this.heading = Math.atan2(-Math.sin(toYaw), -Math.cos(toYaw))
    if (this.calm || !Number.isFinite(fromYaw) || !Number.isFinite(toYaw)) {
      this.intro = null
      this.yaw = toYaw
      this.apply(0)
      return
    }
    const p0 = clamp(pitch, MLD_PLAYER.pitchMin, PITCH_MAX)
    const b0 = clamp(boom, MLD_PLAYER.followMin, MLD_PLAYER.followMax)
    this.intro = { t: 0, hold: Math.max(0, hold), dur: Math.max(0.1, durS), y0: fromYaw, y1: toYaw, p0, p1: this.pitch, b0, b1: this.boom }
    this.shotLock = false
    this.yaw = fromYaw
    this.pitch = p0
    this.boom = b0
    this.camDist = b0
    this.apply(0)
  }

  get introActive(): boolean {
    return this.intro !== null
  }

  /** 跳过开场镜头：保留当前 yaw / pitch，吊臂目标回到跟拍长度（apply 里缓出）。 */
  skipIntro(): void {
    const it = this.intro
    if (!it) return
    this.intro = null
    this.boom = it.b1
  }

  /** 吊臂推拉（滚轮 deltaY 像素口径：正值推远）。 */
  zoom(deltaY: number): void {
    if (!Number.isFinite(deltaY) || deltaY === 0) return
    this.skipIntro()
    const d = clamp(deltaY, -400, 400)
    const [lo, hi] = this.photo ? [PHOTO_BOOM.min, PHOTO_BOOM.max] : [MLD_PLAYER.followMin, MLD_PLAYER.followMax]
    this.boom = clamp(this.boom * Math.exp(d * 0.0015), lo, hi)
    this.shotLock = false
  }

  /** 合影：站定、转身面向镜头，相机落到 frame（play/photo.ts photoEntry）；之后只能受限环绕，一走动就退出。 */
  enterPhoto(frame: PhotoFrame): void {
    this.skipIntro()
    this.stopWalk()
    if (!this.photo) this.photoBefore = { pitch: this.pitch, boom: this.boom }
    this.photo = frame
    this.vx = this.vz = this.speed = 0
    this.heading = frame.heading
    this.yaw = frame.yaw
    this.pitch = frame.pitch
    this.boom = frame.boom
    this.shotLock = false
  }

  /** 退出合影：俯仰与吊臂回到进入前（吊臂在 apply 里缓出），朝向保留当前。 */
  exitPhoto(): void {
    if (!this.photo) return
    this.photo = null
    const b = this.photoBefore
    this.photoBefore = null
    if (b) {
      this.pitch = b.pitch
      this.boom = b.boom
    }
  }

  get photoActive(): boolean {
    return this.photo !== null
  }

  /** 键盘：返回是否认领了这个键（ui 据此 preventDefault）。 */
  key(code: string, down: boolean): boolean {
    if (this.rideKeys?.(code, down)) return true
    if (code === 'ShiftLeft' || code === 'ShiftRight') {
      this.shift = down
      return true
    }
    const z = ZOOM_KEYS[code]
    if (z) {
      if (down) this.zoom(z * 120)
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

  /** 鼠标 / 指针锁定 / 触屏拖屏的像素增量：绕角色转吊臂。 */
  look(dx: number, dy: number, touch = false): void {
    const r = touch ? MLD_PLAYER.touchLookRadPerPx : MLD_PLAYER.lookRadPerPx
    if (dx || dy) this.skipIntro()
    this.yaw = (this.yaw - dx * r) % TAU
    this.pitch = clamp(this.pitch - dy * r, MLD_PLAYER.pitchMin, PITCH_MAX)
    if (this.photo) {
      const w = this.photoWant
      w.yaw = this.yaw
      w.pitch = this.pitch
      w.boom = this.boom
      clampPhotoOrbit(this.photo, w, w)
      this.yaw = w.yaw
      this.pitch = w.pitch
    }
    if (dx || dy) this.shotLock = false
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

  /** 自动走到 (x, z)，到位后身体转向 face（heading 系：atan2(dx, dz)）；排队跟进用。 */
  walkTo(x: number, z: number, face: number): void {
    if (this.autoTo) {
      this.autoTo.x = x
      this.autoTo.z = z
      this.autoTo.face = face
    } else this.autoTo = { x, z, face }
  }

  /** 交还移动输入。 */
  stopWalk(): void {
    this.autoTo = null
  }

  /** 乘坐流程接管：下一帧角色站到 (x, z)，身体朝 face（heading 系）；流程状态机保证路线不穿栏。 */
  puppet(x: number, z: number, face: number): void {
    this.skipIntro()
    this.autoTo = null
    if (this.puppetTo) {
      this.puppetTo.x = x
      this.puppetTo.z = z
      this.puppetTo.face = face
    } else this.puppetTo = { x, z, face }
  }

  /** 交还控制（出口闸外 / 离队出牌坊）。 */
  unpuppet(): void {
    this.puppetTo = null
    this.vx = this.vz = this.speed = 0
  }

  get puppeted(): boolean {
    return this.puppetTo !== null
  }

  get autoWalking(): boolean {
    return this.autoTo !== null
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
    if (len > 0.01) this.shotLock = false
    // 合影中一走动就退出（触屏摇杆 / 方向键都算）。
    if (len > 0.01 && this.photo) this.exitPhoto()
    const it = this.intro
    if (it) {
      if (len > 0.01) this.skipIntro()
      else {
        it.t += dt
        const u = clamp((it.t - it.hold) / Math.max(0.1, it.dur - it.hold), 0, 1)
        const e = u * u * (3 - 2 * u)
        this.yaw = it.y0 + wrap(it.y1 - it.y0) * e
        this.pitch = it.p0 + (it.p1 - it.p0) * e
        this.boom = it.b0 + (it.b1 - it.b0) * e
        if (it.t >= it.dur) this.intro = null
      }
    }
    const max = this.running ? MLD_PLAYER.run : MLD_PLAYER.walk
    const s = Math.sin(this.yaw)
    const c = Math.cos(this.yaw)
    // 相机系：forward = (−s, −c)，right = (c, −s)
    let wx = (ix * c - iy * s) * max
    let wz = (-ix * s - iy * c) * max
    const auto = this.autoTo
    let steer = len
    if (auto) {
      // 排队跟进：忽略移动键，按步行速度朝队位走，近了减速停住
      const dx = auto.x - this.x
      const dz = auto.z - this.z
      const d = Math.hypot(dx, dz)
      const v = d > 0.12 ? MLD_PLAYER.walk * Math.min(1, d / 0.8) : 0
      wx = v > 0 ? (dx / d) * v : 0
      wz = v > 0 ? (dz / d) * v : 0
      steer = v > 0 ? 1 : 0
    }
    const pp = this.puppetTo
    if (pp) {
      // 乘坐流程：位姿由状态机给（限速走折线 / 座位过渡），速度只用来驱动步态；大于 3 m 的跳变（座位随设施转）不算走
      const dx = pp.x - this.x
      const dz = pp.z - this.z
      const near = dt > 0 && Math.hypot(dx, dz) < 3
      this.vx = near ? dx / dt : 0
      this.vz = near ? dz / dt : 0
      this.x = pp.x
      this.z = pp.z
      steer = 0
    } else {
      // 松手刹得比起步快一点，脚下更「稳」。
      const rate = steer > 0.01 ? MLD_PLAYER.accel : MLD_PLAYER.accel * 1.6
      const a = 1 - Math.exp(-rate * dt)
      this.vx += (wx - this.vx) * a
      this.vz += (wz - this.vz) * a
      if (steer < 0.01 && Math.hypot(this.vx, this.vz) < 0.05) this.vx = this.vz = 0
    }

    if (!pp && dt > 0 && (this.vx !== 0 || this.vz !== 0)) {
      const next = resolveMove({ x: this.x, z: this.z }, { x: this.x + this.vx * dt, z: this.z + this.vz * dt }, MLD_PLAYER.radius, this.extra, this.oneWays)
      // 贴墙滑行：速度改成实际位移，下一帧不会继续「顶」着墙攒速度。
      this.vx = (next.x - this.x) / dt
      this.vz = (next.z - this.z) / dt
      this.x = next.x
      this.z = next.z
    }
    this.speed = Math.hypot(this.vx, this.vz)

    // 身体转向移动方向（按输入方向，贴墙滑行时不乱转）。
    this.turn = 0
    if (steer > 0.01 || auto || pp) {
      const face = pp ? pp.face : steer > 0.01 ? Math.atan2(wx, wz) : auto!.face
      this.turn = wrap(face - this.heading)
      this.heading = wrap(this.heading + this.turn * (1 - Math.exp(-12 * dt)))
    }
    this.inputMag = steer

    // 脚底：桥面 / 栈桥坡道平滑跟随，大落差（传送）直接落位。
    const target = MLD_PARK_Y + floorAt(this.x, this.z)
    if (Math.abs(target - this.feetY) > 2.5) this.feetY = target
    else this.feetY += (target - this.feetY) * (1 - Math.exp(-14 * dt))

    // 步态：相位按走过的距离推进（约 1.45 m 一个复步），摆幅随速度。
    this.gait = (this.gait + dt * this.speed * (TAU / 1.45)) % TAU
    const want = clamp(this.speed / MLD_PLAYER.walk, 0, 1) * (this.running && this.speed > MLD_PLAYER.walk ? 1.3 : 1)
    this.swing += (want - this.swing) * (1 - Math.exp(-10 * dt))
    this.apply(dt)
  }

  pose(): ParkPose {
    return { x: this.x, y: this.feetY, z: this.z, yaw: this.yaw, pitch: this.pitch }
  }

  /** 当前实际相机臂长（障碍收短后，米）；近镜头让镜深度 = min(4.5, 臂长 − 0.6)。 */
  cameraDistance(): number {
    return this.camDist
  }

  /** 释放角色几何 / 材质 / 骨骼与动画混合器；返回释放的几何数与材质数。 */
  dispose(): { geometries: number; materials: number } {
    if (this.disposed) return { geometries: 0, materials: 0 }
    this.disposed = true
    let glolGeos = 0
    let glolMats = 0
    if (this.glol) {
      const c = this.glol.dispose()
      glolGeos = c.geometries
      glolMats = c.materials
      this.glol = null
    }
    this.avatar.removeFromParent()
    for (const m of this.rig.meshes) m.geometry.dispose()
    this.rig.blob.geometry.dispose()
    ;(this.rig.blob.material as THREE.Material).dispose()
    this.mat.dispose()
    return { geometries: this.rig.meshes.length + 1 + glolGeos, materials: 2 + glolMats }
  }

  private animate(dt: number): void {
    const r = this.rig
    r.root.position.set(this.x, this.feetY, this.z)
    r.root.rotation.y = this.heading
    if (this.glol) {
      this.glolMove.facing = this.heading
      this.glolMove.input = this.inputMag
      this.glolMove.turn = this.turn
      this.glol.step(dt, this.speed, this.running, this.glolMove)
      return
    }
    const sw = this.swing * (this.calm ? 0.55 : 1)
    const s = Math.sin(this.gait) * sw
    // Rx(+θ) 把下垂的肢体往后摆：左腿与右臂同相（对侧协调）。
    r.legL.rotation.x = -s * 0.62
    r.legR.rotation.x = s * 0.62
    r.armR.rotation.x = -s * 0.72
    r.armL.rotation.x = s * 0.72
    r.body.position.y = 0.92 + (this.calm ? 0 : Math.abs(Math.cos(this.gait)) * 0.028 * sw)
    r.body.rotation.x = (this.running ? 0.13 : 0.04) * Math.min(1, this.swing)
  }

  private apply(dt: number): void {
    this.animate(dt)
    const tx = this.x
    const ty = this.feetY + LOOK_Y
    const tz = this.z
    const cp = Math.cos(this.pitch)
    // 吊臂方向 = 视线反向
    const bx = Math.sin(this.yaw) * cp
    const by = -Math.sin(this.pitch)
    const bz = Math.cos(this.yaw) * cp
    let reach = this.boom
    if (!this.shotLock) {
      for (let d = CAM_STEP; d <= this.boom + 1e-6; d += CAM_STEP) {
        const px = tx + bx * d
        const pz = tz + bz * d
        if (ty + by * d - this.feetY < OVER_ROOF && insideObstacle(px, pz, MLD_PLAYER.camRadius, this.extra)) {
          reach = Math.max(0.45, d - CAM_STEP)
          break
        }
      }
    }
    // 收短立即生效，放开后缓出（不「弹」）。
    if (reach < this.camDist || dt <= 0) this.camDist = reach
    else this.camDist += (reach - this.camDist) * (1 - Math.exp(-4 * dt))

    const cx = tx + bx * this.camDist
    const cz = tz + bz * this.camDist
    let cy = ty + by * this.camDist
    const floor = MLD_PARK_Y + floorAt(cx, cz) + MLD_PLAYER.camRadius + 0.12
    const water = isWater(cx, cz) ? MLD_PARK_Y + WATER_Y + 0.3 : -Infinity
    const lifted = Math.max(floor, water)
    const cam = this.camera
    if (cy < lifted) {
      // 抬高后仍盯住注视点（仰视时贴地掠过草面 / 水面）。
      cy = lifted
      cam.position.set(cx, cy, cz)
      cam.lookAt(tx, ty, tz)
    } else {
      cam.position.set(cx, cy, cz)
      cam.rotation.set(this.pitch, this.yaw, 0, 'YXZ')
    }
    // 吊臂收到头部以内：藏起角色，免得镜头里只剩后脑勺。
    this.avatar.visible = !this.concealed && this.camDist > 0.9
  }
}
