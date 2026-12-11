/**
 * 园区第三人称：主城同款 GLOL 带骨骼角色（无存档 / 加载失败 / node 环境回退 1.7 m 方块游客）+ 跟随吊臂相机。
 * WASD / 方向键按相机朝向行走，Shift 跑；鼠标拖拽 / 指针锁定 / 触屏拖屏绕角色转视角；
 * 滚轮（index.ts 在园区存续期挂在画布上）或 = / − 键把吊臂在 3.2–16 m 之间推拉。
 * DOM 键鼠事件仍由 ui.ts 收集后转进来，这里只管姿态、碰撞与相机避障。
 *
 * 朝向约定同宿主：camera.rotation = (pitch, yaw, 0, 'YXZ')，yaw 朝 (−sin, −cos) 看；pose().yaw / pitch 是相机朝向。
 * 吊臂：注视点 = 脚底 + 1.45 m，沿视线反向外伸。跟拍时臂长由 park/cam-clear.ts 求：障碍占地（墙 / 柱 / 建筑 / 树干，
 * 细栏按矮栏）+ 体块三角（园区远圈总表 + 附近近圈簇网格：城门洞上方城墙、门楼、棚顶、挑檐等不进碰撞表的体块）
 * 挡住就沿臂往人收，地形（台边压顶矮墙、陡坎、台下仰看台上视线擦地）也收，平滑收放；合影 / 开场运镜沿用旧版占地收短。
 * 落点最后过 clampCamera 抬到 cameraFloorAt（地面 / 桥面 / 矮墙顶 + 0.5，水面 + 0.3）以上 —— 相机不入墙、不入地、不入水。
 * 脚底同帧跟台阶 / 坡道（不沉不浮），跑步上下台阶限速（life/gait-rules.ts）。
 */
import * as THREE from 'three'
import { MLD_OBSTACLES, MLD_PARK_Y, MLD_PLAYER, type MldObstacle } from '../contract.ts'
import { floorAt, insideObstacle, nearestWalkable, resolveMove, type MldOneWay } from '../collision.ts'
import { Bucket, Kit, solidMaterial } from '../kit.ts'
import { REFLECT_LAYER } from './build.ts'
import {
  BoomSmoother,
  CAM_GROUND_M,
  CAM_STEP,
  CamLead,
  FOOT_MIN_REACH,
  FootprintIndex,
  OVER_ROOF,
  TRI_CELL_M,
  TriGrid,
  TriSet,
  armMode,
  armReach,
  armSwingQuery,
  armSwingRelease,
  armSwingStep,
  crowdBoom,
  crowdPitchCap,
  newArmHit,
  newArmSwing,
  rigOccParts,
  type ArmHit,
  type ArmQuery,
  type RigOccBone,
} from './cam-clear.ts'
import { cameraFloorAt } from './cam-floor.ts'
import type { MldTier } from './core/types.ts'
import {
  GLOL_WARM_TIMEOUT_MS,
  loadGlolPlayer,
  waitWithTimeout,
  type GlolPlayerHandle,
  type GlolTrackFn,
} from './life/glol-people.ts'
import { PHOTO_BOOM, clampPhotoOrbit, type PhotoFrame, type PhotoOrbit } from './play/photo.ts'
import { followFeet, playerMaxSpeed } from './life/gait-rules.ts'
import { RIDE_MAX_BONES } from './life/rides.ts'
import { onStair } from './relief.ts'
import { createBoneLease } from './extras/treasure/arm-ik.ts'
import { stepFeel, turnStep } from './move-feel.ts'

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
const FEEL_OUT = { vx: 0, vz: 0 }
/** 固定验收机位允许的最长吊臂（林丘顶俯瞰 30 m）。 */
const SHOT_BOOM_MAX = 40
/** 镜头体块数据 ①：园区远圈总表（core/piece.ts buildFarBatch，常驻，每簇只收 ≥ 4 m 大件、限 900 三角）。 */
const FAR_MESH = 'mld-far'
/** 镜头体块数据 ②：玩家附近的近圈簇网格（core/piece.ts nearJob `${簇}:near:toon`，流式进出；城门 / 外墙 / 站台棚等全件在这）。 */
const NEAR_MESH = /:near:toon$/
/** 镜头体块数据 ③：大设施骨骼合成网格（life/rides.ts finishRideLayer 同名；单测按源码互锁）。 */
const RIG_MESH = 'mld-ride-rig'
/** 隔这么久（秒）扫一遍场景，收新进来的簇网格、丢掉已移走的。 */
const OCC_SCAN_S = 1
/** 场景扫描分帧：每帧最多遍历这么久（毫秒），一遍扫完再结算移走的网格。 */
const OCC_SCAN_MS = 0.25
/** 簇网格包围盒离玩家这么近（米，XZ）才建 / 用三角网格（最长臂 + 余量）。 */
const OCC_RANGE_M = MLD_PLAYER.followMax + 6
/** 离开范围 / 被藏起超过这么久（秒）就释放三角网格（省内存，回来再建）。 */
const OCC_IDLE_S = 8
/** 近圈簇网格：三条边都短于此（米）的三角不收（灯笼 / 垛口 / 招牌这类小件不挡镜头，CAM_CLEAR 会让镜）。 */
const OCC_MIN_EDGE_M = 1.2
/** 近圈簇网格的三角网格格子边长（米；件密，格子比远圈总表细）。 */
const OCC_NEAR_CELL_M = 4
/** 每帧建三角网格的时间预算（毫秒；分帧建，建好前已收的部分照样生效）。 */
const OCC_BUILD_MS = 0.6
/** 分帧建网格每块三角数（块小，超预算不多）。 */
const OCC_BUILD_CHUNK = 400

/** 跟拍镜头避障统计（?verify 探针读：window.__mldCamClip()）。 */
export interface CamClipStats {
  readonly tris: number
  /** 当前参与判定的网格数（远圈总表 + 附近簇）。 */
  readonly meshes: number
  /** 还没建完的网格数。 */
  readonly building: number
  readonly footprints: number
  readonly frames: number
  /** 每帧遮挡判定（armReach + 平滑）耗时：均值 / 峰值（毫秒）。 */
  readonly avgMs: number
  readonly maxMs: number
  /** 每帧网格登记（每秒一次场景扫描 + 分帧建网格）耗时：均值 / 峰值（毫秒）。 */
  readonly occAvgMs: number
  readonly occMaxMs: number
  /** 网格登记超 1 ms 的帧数。 */
  readonly occSlow: number
  readonly buildMs: number
  readonly reach: number
  readonly boom: number
  readonly by: number
  readonly tested: number
  /** 相机离地形口径（地面 / 桥面 / 压顶矮墙顶 + 0.5，水面 + 0.3）的余量 + 0.5（米）：≥ 0.5 即达标（任何模式都读当前相机）。 */
  readonly camAbove: number
  /** 园区相机世界坐标、玩家脚底（x, 脚高, z）：走动采样看相机每帧位移 / 上下台阶脚高是否跳。 */
  readonly cam: readonly [number, number, number]
  readonly feet: readonly [number, number, number]
}

/** 镜头体块网格登记（远圈总表 / 近圈簇网格）。grid 只在玩家附近时建（分帧），走远 / 藏起 OCC_IDLE_S 后释放。 */
interface OccEntry {
  readonly geo: THREE.BufferGeometry
  readonly pos: ArrayLike<number>
  readonly total: number
  readonly far: boolean
  /** 收三角的最短边下限（米；三条边都短于此的不收）：近圈 / 骨块 OCC_MIN_EDGE_M，远圈与 mldCamOcc 自报网格 0。 */
  readonly edge: number
  /** 世界包围盒。 */
  readonly box: THREE.Box3
  /** 局部 → 世界（列主序；簇网格静止，登记时取一次）。 */
  readonly m: ArrayLike<number>
  grid: TriGrid | null
  /** 已收到第几个三角。 */
  done: number
  idle: number
  /** 会动的骨：此刻是否停在登记位姿（null = 静态网格 / 静态骨，恒参与）。 */
  readonly live: (() => boolean) | null
}

/** 大设施骨骼网格的 occ 登记（几何或 tag 变了重登）。 */
interface OccRig {
  readonly mesh: THREE.Mesh
  readonly geo: THREE.BufferGeometry
  readonly tag: unknown
  readonly parts: OccEntry[]
}

/** o 到 scene 一路都可见（流式器藏起 / 摘下的簇网格不算）。 */
function shown(o: THREE.Object3D, scene: THREE.Object3D): boolean {
  for (let p: THREE.Object3D | null = o; p; p = p.parent) {
    if (!p.visible) return false
    if (p === scene) return true
  }
  return false
}

/** 世界包围盒在 XZ 上离 (x, z) 不超过 r。 */
function boxNear(b: THREE.Box3, x: number, z: number, r: number): boolean {
  const dx = Math.max(b.min.x - x, 0, x - b.max.x)
  const dz = Math.max(b.min.z - z, 0, z - b.max.z)
  return dx * dx + dz * dz <= r * r
}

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

/**
 * IDOK-644 V2 收尾二：一条可临时摆的手臂（`ParkPlayer.poseArms()` 借出）。
 * GLOL 人物 = 上臂 / 前臂 / 手三节骨（tip = 中指根，估掌心用）；方块小人只有肩枢轴一节（lower / hand / tip 为 null，
 * reach = 肩到手球心的局部长度）。
 */
export interface ArmChain {
  readonly upper: THREE.Object3D
  readonly lower: THREE.Object3D | null
  readonly hand: THREE.Object3D | null
  readonly tip: THREE.Object3D | null
  readonly reach: number
}

/** 左右两条手臂（以人物自己为准：右 = 人物右手）。 */
export interface ArmPair {
  readonly right: ArmChain
  readonly left: ArmChain
}

/** 一条腿（GLOL thigh / calf / foot；`ParkPlayer.poseTorso()` 借出，下蹲时屈膝保脚贴地）。 */
export interface LegChain {
  readonly upper: THREE.Object3D
  readonly lower: THREE.Object3D
  readonly foot: THREE.Object3D
}

/**
 * IDOK-644 V2-DIG 可临时摆的躯干（`ParkPlayer.poseTorso()` 借出）：root = 骨盆（GLOL pelvis）/ 方块身体（可下移 + 前倾），
 * spine = 胸椎（GLOL spine_02，分摊弯腰；方块 null），legs = 两腿（方块小人腿挂在 root 上、不跟身体，空数组 = 不下蹲）。
 */
export interface TorsoChain {
  readonly root: THREE.Object3D
  readonly spine: THREE.Object3D | null
  readonly legs: readonly LegChain[]
}

/** 方块小人肩枢轴 → 手球心（局部 m，见 makeAvatar 的 arm()）。 */
const BLOCK_ARM_REACH = 0.57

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
  /** 上一帧脚下地面高（世界）：脚底同帧跟台阶 / 坡道用。 */
  private groundY = MLD_PARK_Y
  private boom: number = MLD_PLAYER.follow
  private camDist: number = MLD_PLAYER.follow
  /** V2-CAMFIX 排队 / 上下客俯角封顶（缓动值；不在流程里 = PITCH_MAX = 不封顶）。只改镜头用的俯角，不改 this.pitch（离队后回到玩家自己的角度）。 */
  private crowdCap = PITCH_MAX
  /** V2-CAMFIX 第二段 A 上客让位转臂（cam-clear.ts armSwingStep）：乘坐流程接管未上座、臂被体块挡短时自动转到空处。 */
  private readonly swingSt = newArmSwing()
  private readonly swingQ: ArmQuery = { lx: 0, ly: 0, lz: 0, bx: 0, by: 0, bz: 0, boom: 0, feetY: 0, rx: 0, ry: 0, rz: 0, ux: 0, uy: 0, uz: 0 }
  private readonly swingHit = newArmHit()
  private swingPitch = 0
  /** 候选偏航臂长（构造时建一次，零分配）：同本帧主臂注视点 / 臂长 / 俯角，查体块三角 + 地形。 */
  private readonly swingProbe = (yaw: number): number =>
    armReach(armSwingQuery(this.arm, yaw, this.swingPitch, this.swingQ), null, this.occ, this.swingHit, cameraFloorAt).reach
  /** 固定机位：直到玩家动 / 转视角之前不做障碍收短（机位是实测选点，长吊臂会擦过沿途占地）。 */
  private shotLock = false
  /** 开场镜头（R1b-5）：下车后先望天际线再缓转到正门；任何走动 / 转视角 / 推拉 / 传送即跳过。 */
  /** 排队自动走位（F 入队后接管移动输入，镜头仍可转）：目标点与到位后的身体朝向（heading 系）。 */
  private autoTo: { x: number; z: number; face: number } | null = null
  private intro: { t: number; hold: number; dur: number; y0: number; y1: number; p0: number; p1: number; b0: number; b1: number } | null = null
  /** 合影（R5）：不能走，相机只绕人受限环绕；before = 进入前的俯仰 / 吊臂（退出还原，yaw 保留当前）。 */
  private photo: PhotoFrame | null = null
  private photoBefore: { pitch: number; boom: number } | null = null
  private face: 'neutral' | 'smile' | 'serious' = 'neutral'
  private readonly photoWant: PhotoOrbit = { yaw: 0, pitch: 0, boom: 0 }
  private gait = 0
  private swing = 0
  private readonly keys = new Set<Dir>()
  private shift = false
  /** 《飞屋》气球浮空：牵满 ≥5 颗气球时按住空格离地缓升滑翔，松手缓缓飘落。 */
  private balloonLift = 0
  private floatH = 0
  private floatKey = false
  private floatPhase = 0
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
  /** 单向出口闸被反向阻挡时的反馈钩子（触发三辊闸卡滞抖动与轻响）。 */
  onOneWayBlock: ((gate: MldOneWay) => void) | null = null
  /** NPC / 吉祥物实体推离钩子（零分配写 out，返回是否命中重叠）。 */
  solidPeople: ((x: number, z: number, r: number, out: { x: number; z: number }) => boolean) | null = null
  private readonly peopleOut = { x: 0, z: 0 }
  private readonly handTmpA = new THREE.Vector3()
  private readonly handTmpB = new THREE.Vector3()
  /** IDOK-644 V1 乘坐流程：按键钩子（乘坐中 C 换视角 / R 回正）；返回 true = 认领。 */
  rideKeys: ((code: string, down: boolean) => boolean) | null = null
  /** IDOK-644 V1 乘坐流程：脚本位姿（排队 / 过闸 / 车上 / 出口通道），忽略移动输入与碰撞；face = 身体朝向（heading 系）。 */
  private puppetTo: { x: number; z: number; face: number } | null = null
  private glol: GlolPlayerHandle | null = null
  /** 公交过场借走了 GLOL 角色（过场自己摆位、推片段；园区释放时照常 dispose）。 */
  private lent = false
  /** 借出时 GLOL 角色根的局部朝向（主城模型面朝 −z 时为绕 y 转 π），收回时原样还回。 */
  private readonly lentQ = new THREE.Quaternion()
  private glolLoad: Promise<boolean> | null = null
  private disposed = false
  /** poseArms / poseTorso 口子：借出的手臂 / 躯干链（按 GLOL 是否在场缓存）、借出前的骨骼姿态（position + quaternion）、本帧借过哪些。 */
  private arms: { glol: GlolPlayerHandle | null; pair: ArmPair | null } | null = null
  private torso: { glol: GlolPlayerHandle | null; chain: TorsoChain | null } | null = null
  private readonly poseRest = createBoneLease()
  private armsPosed = false
  private torsoPosed = false
  /** 跟拍臂长平滑（cam-clear.ts）。 */
  private readonly smooth = new BoomSmoother(MLD_PLAYER.follow)
  private readonly arm: ArmQuery = { lx: 0, ly: 0, lz: 0, bx: 0, by: 0, bz: 0, boom: 0, feetY: 0, rx: 0, ry: 0, rz: 0, ux: 0, uy: 0, uz: 0 }
  private readonly armHit = newArmHit()
  private readonly lead = new CamLead()
  private foot: FootprintIndex | null = null
  private footLen = -1
  private footFirst: MldObstacle | undefined = undefined
  private footLast: MldObstacle | undefined = undefined
  /** 体块三角：本帧参与判定的网格（远圈总表 + 附近簇 + 大设施骨骼分块）。 */
  private readonly occ = new TriSet()
  private readonly occMeshes = new Map<THREE.Mesh, OccEntry>()
  private readonly occRig = new Map<THREE.Mesh, OccRig>()
  /** occRig 的平铺副本（登记 / 扫完时同步）：每帧按下标遍历，不建 Map 迭代器。 */
  private readonly occRigList: OccRig[] = []
  private occScan = 0
  /** 分帧扫描：待访问节点栈与本遍见过的网格（栈空 = 本遍扫完）。 */
  private readonly scanStack: THREE.Object3D[] = []
  private readonly scanSeen = new Set<THREE.Mesh>()
  private scanning = false
  private readonly clip = { frames: 0, ms: 0, maxMs: 0, occMs: 0, occMaxMs: 0, occSlow: 0, buildMs: 0 }

  constructor(camera: THREE.PerspectiveCamera, private readonly extra: readonly MldObstacle[]) {
    this.camera = camera
    camera.rotation.order = 'YXZ'
    this.calm = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
    this.mat = solidMaterial({ roughness: 0.78 })
    this.rig = buildAvatar(this.mat)
    this.avatar = this.rig.root
    if (typeof location !== 'undefined' && /[?&]verify\b/.test(location.search)) {
      const g = globalThis as { __mldCamClip?: () => CamClipStats; __mldCamFoot?: () => ReturnType<ParkPlayer['footProbe']> }
      g.__mldCamClip = () => this.camClipStats()
      g.__mldCamFoot = () => this.footProbe()
      const v = globalThis as Record<string, unknown>
      v.__mldCamClipReset = () => {
        const c = this.clip
        c.frames = c.ms = c.maxMs = c.occMs = c.occMaxMs = c.occSlow = c.buildMs = 0
      }
      v.__mldCamProbe = (ex?: number, ey?: number, ez?: number) => this.camProbe(ex, ey, ez)
      v.__mldPark = () => ({ scene: this.avatar.parent, camera: this.camera })
    }
  }

  /**
   * 验收探针（?verify，截图时调，不进每帧路径）：从当前相机按 7 × 5 网格打射线（整场景可见网格，含人群实例），
   * 统计「被近物挡住」的比例：给了眼位 e = 离相机不到 (|e − cam| − 0.45) 就被挡；没给 = 1.2 m 内被挡。
   * 另报屏心射线前 4 个命中（网格名 / 距离 / 是否在镜头三角里）与相机 → 眼位线段上的命中。
   */
  camProbe(ex?: number, ey?: number, ez?: number): unknown {
    const scene = this.avatar.parent
    if (!scene) return null
    const cam = this.camera
    cam.updateMatrixWorld()
    const rc = new THREE.Raycaster()
    rc.camera = cam
    const hasEye = ex !== undefined && ey !== undefined && ez !== undefined && Number.isFinite(ex + ey + ez)
    const eyeD = hasEye ? Math.hypot(ex! - cam.position.x, ey! - cam.position.y, ez! - cam.position.z) : 0
    // 第一视角（眼位 ≈ 相机）按无眼位口径：近裁面已抬到 0.3，再用 0.3 当上限就恒报 0
    const lim = hasEye && eyeD > 0.75 ? eyeD - 0.45 : 1.2
    const name = (o: THREE.Object3D) => o.name || o.parent?.name || o.type
    const inOcc = (o: THREE.Object3D) => o instanceof THREE.Mesh && (this.occMeshes.has(o) || this.occRig.has(o))
    const first = (hits: THREE.Intersection[], minD = cam.near) => hits.filter(h => h.distance >= minD && shown(h.object, scene))
    let blocked = 0
    let total = 0
    const tally = new Map<string, number>()
    const ndc = new THREE.Vector2()
    for (let iy = 0; iy < 5; iy++) {
      for (let ix = 0; ix < 7; ix++) {
        ndc.set(-0.9 + ix * 0.3, -0.8 + iy * 0.4)
        rc.setFromCamera(ndc, cam)
        rc.far = lim + 0.01
        const h = first(rc.intersectObject(scene, true))[0]
        total++
        if (h && h.distance < lim) {
          blocked++
          const k = name(h.object)
          tally.set(k, (tally.get(k) ?? 0) + 1)
        }
      }
    }
    ndc.set(0, 0)
    rc.setFromCamera(ndc, cam)
    rc.far = 30
    const hitInfo = (h: THREE.Intersection) => ({ n: name(h.object), d: +h.distance.toFixed(2), occ: inOcc(h.object), i: h.instanceId ?? null })
    const center = first(rc.intersectObject(scene, true)).slice(0, 4).map(hitInfo)
    let seg: unknown = null
    if (hasEye && eyeD > 1e-3) {
      const d = new THREE.Vector3(ex! - cam.position.x, ey! - cam.position.y, ez! - cam.position.z).normalize()
      rc.set(cam.position, d)
      rc.near = 0
      rc.far = eyeD
      seg = first(rc.intersectObject(scene, true), 0).slice(0, 4).map(hitInfo)
    }
    return {
      cam: [+cam.position.x.toFixed(2), +cam.position.y.toFixed(2), +cam.position.z.toFixed(2)],
      near: cam.near,
      eyeD: +eyeD.toFixed(2),
      blockFrac: +(blocked / total).toFixed(3),
      by: [...tally.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4),
      center,
      seg,
    }
  }

  /** 跟拍镜头避障统计：体块三角数、占地数、每帧判定耗时（均值 / 峰值）、当前臂长与挡住来源（0 无 / 1 占地 / 2 体块）。 */
  camClipStats(): CamClipStats {
    const c = this.clip
    let building = 0
    for (const e of this.occMeshes.values()) if (e.grid && e.done < e.total) building++
    for (const r of this.occRig.values()) {
      for (const e of r.parts) if (e.grid && e.done < e.total) building++
    }
    return {
      tris: this.occ.count,
      meshes: this.occ.grids.length,
      building,
      footprints: this.foot?.size ?? 0,
      frames: c.frames,
      avgMs: c.frames ? c.ms / c.frames : 0,
      maxMs: c.maxMs,
      occAvgMs: c.frames ? c.occMs / c.frames : 0,
      occMaxMs: c.occMaxMs,
      occSlow: c.occSlow,
      buildMs: c.buildMs,
      reach: this.camDist,
      boom: this.boom,
      by: this.armHit.by,
      tested: this.armHit.tested,
      camAbove: this.camera.position.y - cameraFloorAt(this.camera.position.x, this.camera.position.z) + CAM_GROUND_M,
      cam: [this.camera.position.x, this.camera.position.y, this.camera.position.z],
      feet: [this.x, this.feetY, this.z],
    }
  }

  /** 验收对账（?verify 探针 window.__mldCamFoot()）：沿当前臂找第一个挡镜头的占地，索引与 collision.insideObstacle 各报一个 label。 */
  footProbe(): { footHit: string | null; footHitOld: string | null } {
    const cp = Math.cos(this.pitch)
    const bx = Math.sin(this.yaw) * cp
    const by = -Math.sin(this.pitch)
    const bz = Math.cos(this.yaw) * cp
    const ly = this.feetY + LOOK_Y
    let footHit: string | null = null
    let footHitOld: string | null = null
    for (let d = CAM_STEP; d <= this.boom + 1e-6 && !(footHit && footHitOld); d += CAM_STEP) {
      const x = this.x + bx * d
      const z = this.z + bz * d
      const h = ly + by * d - this.feetY
      if (!footHit) footHit = this.foot?.hitLabel(x, z, MLD_PLAYER.camRadius, h) ?? null
      if (!footHitOld && h < OVER_ROOF) footHitOld = insideObstacle(x, z, MLD_PLAYER.camRadius, this.extra)
    }
    return { footHit, footHitOld }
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

  /**
   * IDOK-644 V2 收尾二 手臂姿态覆盖口子（可选，默认不生效）：插件本帧要摆手（寻宝握铲）时调用，借出左右手臂链随便转；
   * 下一帧动画求值前宿主把借过的骨骼还原成借出那一刻的姿态，不借就什么都不发生。
   * 必须在本帧 update() 之后调（插件 step 里即可）；藏人（换场）/ 已释放 / 骨骼不全返回 null。
   */
  poseArms(): ArmPair | null {
    if (this.disposed || this.concealed) return null
    if (!this.arms || this.arms.glol !== this.glol) this.arms = { glol: this.glol, pair: this.armChains() }
    const pair = this.arms.pair
    if (!pair) return null
    if (!this.armsPosed) {
      this.armsPosed = true
      for (let k = 0; k < 2; k++) {
        const c = k === 0 ? pair.right : pair.left // 不建数组字面量：挖铲时每帧都走这里（V2-DIG 每帧 0 分配）
        this.poseRest.lend(c.upper)
        if (c.lower) this.poseRest.lend(c.lower)
        if (c.hand) this.poseRest.lend(c.hand)
      }
    }
    return pair
  }

  /**
   * IDOK-644 V2-DIG 躯干姿态覆盖口子（可选，默认不生效）：插件本帧要弯腰下蹲（寻宝挖铲）时调用，借出骨盆 / 胸椎 / 两腿随便摆
   * （position + quaternion 都可改）；下一帧动画求值前宿主和 poseArms 同一段还原，不借就什么都不发生。调用时机同 poseArms。
   */
  poseTorso(): TorsoChain | null {
    if (this.disposed || this.concealed) return null
    if (!this.torso || this.torso.glol !== this.glol) this.torso = { glol: this.glol, chain: this.torsoChain() }
    const chain = this.torso.chain
    if (!chain) return null
    if (!this.torsoPosed) {
      this.torsoPosed = true
      this.poseRest.lend(chain.root)
      if (chain.spine) this.poseRest.lend(chain.spine)
      for (const l of chain.legs) {
        this.poseRest.lend(l.upper)
        this.poseRest.lend(l.lower)
        this.poseRest.lend(l.foot)
      }
    }
    return chain
  }

  /** 躯干链：GLOL 按主城骨名取（pelvis / spine_02 / thigh·calf·foot），方块小人取身体组（腿不跟身体，不下蹲）。 */
  private torsoChain(): TorsoChain | null {
    if (!this.glol) return { root: this.rig.body, spine: null, legs: [] }
    const root = this.glol.root
    const pelvis = root.getObjectByName('pelvis')
    if (!pelvis) return null
    const leg = (s: 'l' | 'r'): LegChain | null => {
      const upper = root.getObjectByName(`thigh_${s}`)
      const lower = root.getObjectByName(`calf_${s}`)
      const foot = root.getObjectByName(`foot_${s}`)
      return upper && lower && foot ? { upper, lower, foot } : null
    }
    const r = leg('r')
    const l = leg('l')
    return { root: pelvis, spine: root.getObjectByName('spine_02') ?? null, legs: r && l ? [r, l] : [] }
  }

  /** 手臂链：GLOL 按主城骨名取（upperarm_r / lowerarm_r / hand_r / middle_01_r），方块小人取肩枢轴。 */
  private armChains(): ArmPair | null {
    if (!this.glol) return { right: { upper: this.rig.armR, lower: null, hand: null, tip: null, reach: BLOCK_ARM_REACH }, left: { upper: this.rig.armL, lower: null, hand: null, tip: null, reach: BLOCK_ARM_REACH } }
    const root = this.glol.root
    const side = (s: 'l' | 'r'): ArmChain | null => {
      const upper = root.getObjectByName(`upperarm_${s}`)
      const lower = root.getObjectByName(`lowerarm_${s}`)
      const hand = root.getObjectByName(`hand_${s}`)
      if (!upper || !lower || !hand) return null
      const tip = root.getObjectByName(`middle_01_${s}`) ?? root.getObjectByName(`index_01_${s}`) ?? null
      return { upper, lower, hand, tip, reach: 0 }
    }
    const right = side('r')
    const left = side('l')
    return right && left ? { right, left } : null
  }

  /**
   * 读取角色实时手腕/掌心位置（园区局部系：x/z 与 player.x/z 同系，y = 相对 MLD_PARK_Y 高度）。
   * 只读无副作用（不触发 poseArms 骨骼借出），供手持气球等挂件精确绑在手上并随摆臂实时联动。
   */
  handAnchor(side: 'r' | 'l', out: THREE.Vector3): boolean {
    if (this.disposed || this.concealed) return false
    const parent = this.avatar.parent
    const ox = parent ? parent.position.x : 0
    const oy = parent ? parent.position.y : 0
    const oz = parent ? parent.position.z : 0
    if (this.glol) {
      if (!this.arms || this.arms.glol !== this.glol) this.arms = { glol: this.glol, pair: this.armChains() }
      const chain = side === 'r' ? this.arms.pair?.right : this.arms.pair?.left
      if (chain?.hand) {
        chain.hand.updateWorldMatrix(true, false)
        chain.hand.getWorldPosition(this.handTmpA)
        if (chain.tip) {
          chain.tip.updateWorldMatrix(true, false)
          chain.tip.getWorldPosition(this.handTmpB)
          this.handTmpA.lerp(this.handTmpB, 0.62)
        }
        out.set(this.handTmpA.x - ox, this.handTmpA.y - oy - MLD_PARK_Y - 0.02, this.handTmpA.z - oz)
        return true
      }
    }
    const arm = side === 'r' ? this.rig.armR : this.rig.armL
    arm.updateWorldMatrix(true, false)
    this.handTmpA.set(0, -0.44, 0.04).applyMatrix4(arm.matrixWorld)
    out.set(this.handTmpA.x - ox, this.handTmpA.y - oy - MLD_PARK_Y, this.handTmpA.z - oz)
    return true
  }

  /** 公交上车过场借用 GLOL 角色（借出后本类不再摆位、不再推动画）；没加载出来返回 null，过场走旧的藏人兜底。 */
  lendFigure(): GlolPlayerHandle | null {
    if (this.glol) {
      this.lent = true
      this.lentQ.copy(this.glol.root.quaternion)
    }
    return this.glol
  }

  /** 收回借出的 GLOL 角色（过山车上下车摆完）：挂回 avatar、还原借出前的局部朝向、回站姿，之后照常摆位推动画；没借出过无事发生。 */
  reclaimFigure(): void {
    const g = this.glol
    if (!g || !this.lent) return
    this.lent = false
    if (g.root.parent !== this.avatar) this.avatar.add(g.root)
    g.root.position.set(0, 0, 0)
    g.root.quaternion.copy(this.lentQ)
    g.root.scale.set(1, 1, 1)
    g.root.visible = true
    g.snapIdle()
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
    if (this.solidPeople && this.solidPeople(this.x, this.z, 0.32, this.peopleOut)) {
      const safe = resolveMove({ x: this.x, z: this.z }, this.peopleOut, MLD_PLAYER.radius, this.extra, this.oneWays)
      this.x = safe.x
      this.z = safe.z
    }
    this.yaw = Number.isFinite(yaw) ? yaw : 0
    this.pitch = clamp(pitch, MLD_PLAYER.pitchMin, PITCH_MAX)
    this.heading = Math.atan2(-Math.sin(this.yaw), -Math.cos(this.yaw))
    this.vx = this.vz = this.speed = 0
    this.swing = 0
    this.floatH = 0
    this.floatKey = false
    this.shotLock = false
    this.boom = clamp(this.boom, MLD_PLAYER.followMin, MLD_PLAYER.followMax)
    this.feetY = MLD_PARK_Y + floorAt(p.x, p.z)
    this.groundY = this.feetY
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

  /** 小游戏表情（合影打卡按笑）：只换 GLOL 角色 rest-face 几何，不加网格；方块小人没有脸，忽略。 */
  setFace(expr: 'neutral' | 'smile' | 'serious'): void {
    if (expr === this.face) return
    this.face = expr
    const root = this.glol?.root
    if (root) void import('../../walk/creator-face.ts').then(m => this.glol?.root === root && this.face === expr && m.setCreatorExpression(root, expr))
  }

  /** 设置当前手持气球束浮空等级（0 = 未达 5 球，1 = 5–6 球标准浮空，1.25 = 7 球高阶浮空）。 */
  setBalloonLift(level: number): void {
    this.balloonLift = Number.isFinite(level) && level > 0 ? level : 0
    if (this.balloonLift <= 0) this.floatKey = false
  }

  /** 是否正处于《飞屋》气球浮空状态。 */
  get floating(): boolean {
    return this.floatH > 0.12
  }

  /** 触屏情境键：手牵气球够浮空（合影中空格归换姿势）。 */
  get canFloat(): boolean {
    return this.balloonLift > 0 && this.photo === null
  }

  /** 想要的吊臂长（米；触屏「视角」键按它切远近）。 */
  get boomWant(): number {
    return this.boom
  }

  /** 键盘：返回是否认领了这个键（ui 据此 preventDefault）。 */
  key(code: string, down: boolean): boolean {
    if (this.rideKeys?.(code, down)) return true
    if (code === 'Space' && this.balloonLift > 0 && !this.photo) {
      this.floatKey = down
      return true
    }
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
    this.floatKey = false
    this.stickX = this.stickY = 0
  }

  /** 鼠标 / 指针锁定 / 触屏拖屏的像素增量：绕角色转吊臂。 */
  look(dx: number, dy: number, touch = false): void {
    const r = touch ? MLD_PLAYER.touchLookRadPerPx : MLD_PLAYER.lookRadPerPx
    if (dx || dy) this.skipIntro()
    this.yaw = (this.yaw - dx * r) % TAU
    this.pitch = clamp(this.pitch - dy * r, MLD_PLAYER.pitchMin, PITCH_MAX)
    // 玩家自己转视角：让位转臂立刻交还
    if (dx || dy) armSwingRelease(this.swingSt)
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
    const max = playerMaxSpeed(MLD_PLAYER.walk, MLD_PLAYER.run, this.running, this.running && onStair(this.x, this.z))
    const x0 = this.x
    const z0 = this.z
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
      // 主城同款线性加减速 + 侧向抓地（move-feel.ts）：起步跟手、松手即停、反向先刹再走
      stepFeel(this.vx, this.vz, wx, wz, steer, dt, FEEL_OUT)
      this.vx = FEEL_OUT.vx
      this.vz = FEEL_OUT.vz
    }

    if (!pp && dt > 0 && (this.vx !== 0 || this.vz !== 0)) {
      const next = resolveMove(
        { x: this.x, z: this.z },
        { x: this.x + this.vx * dt, z: this.z + this.vz * dt },
        MLD_PLAYER.radius,
        this.extra,
        this.oneWays,
        this.onOneWayBlock ?? undefined,
      )
      // 贴墙滑行：速度改成实际位移，下一帧不会继续「顶」着墙攒速度。
      this.vx = (next.x - this.x) / dt
      this.vz = (next.z - this.z) / dt
      this.x = next.x
      this.z = next.z
    }
    // NPC / 皮索实体圆柱分离：避免与人群/吉祥物重影穿身，分离后再走 resolveMove 保证不挤进护栏/障碍/水里。
    if (!pp && !this.photo && dt > 0 && this.solidPeople) {
      if (this.solidPeople(this.x, this.z, 0.32, this.peopleOut)) {
        const safe = resolveMove({ x: this.x, z: this.z }, this.peopleOut, MLD_PLAYER.radius, this.extra, this.oneWays)
        this.x = safe.x
        this.z = safe.z
      }
    }
    this.speed = Math.hypot(this.vx, this.vz)

    // 身体转向移动方向（按输入方向，贴墙滑行时不乱转）。
    this.turn = 0
    if (steer > 0.01 || auto || pp) {
      const face = pp ? pp.face : steer > 0.01 ? Math.atan2(wx, wz) : auto!.face
      this.turn = wrap(face - this.heading)
      this.heading = wrap(this.heading + turnStep(this.turn, dt))
    }
    this.inputMag = steer

    // 脚底：台阶 / 坡道同帧跟上（不沉不浮），并叠加《飞屋》气球束微重力浮空滑翔高度
    const target = MLD_PARK_Y + floorAt(this.x, this.z)
    const baseFeet = followFeet(this.feetY - this.floatH, target, this.groundY, Math.hypot(this.x - x0, this.z - z0), dt)
    this.groundY = target
    if (this.balloonLift > 0 && this.floatKey && !this.photo && !pp && !this.concealed) {
      this.floatPhase += dt
      const maxH = 3.5 * this.balloonLift
      this.floatH = Math.min(maxH, this.floatH + dt * 2.55)
      const bob = this.floatH > 0.4 ? Math.sin(this.floatPhase * 2.7) * 0.14 : 0
      this.feetY = baseFeet + Math.max(0, this.floatH + bob)
    } else {
      this.floatH = Math.max(0, this.floatH - dt * 1.9)
      this.feetY = baseFeet + this.floatH
    }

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
    // poseArms / poseTorso 借过骨骼：先还原成借出前的姿态（position + quaternion），再让动画照常求值（插件不借就不进这里）
    if (this.armsPosed || this.torsoPosed) {
      this.armsPosed = false
      this.torsoPosed = false
      this.poseRest.restore()
    }
    r.root.position.set(this.x, this.feetY, this.z)
    r.root.rotation.y = this.heading
    if (this.glol) {
      if (this.lent) return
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

  /** 镜头占地（碰撞表 + b.extra，extra 变长就重建）与体块三角（远圈总表常驻 + 附近簇网格分帧建、走远释放）。 */
  private occluders(dt: number): void {
    // extra 运行时有增删（小游戏 / 彩蛋 push、splice）：同 collision.getExtraGrid 按长度 + 首尾判变
    const ex = this.extra
    if (ex.length !== this.footLen || ex[0] !== this.footFirst || ex[ex.length - 1] !== this.footLast) {
      this.footLen = ex.length
      this.footFirst = ex[0]
      this.footLast = ex[ex.length - 1]
      this.foot = new FootprintIndex([...MLD_OBSTACLES, ...ex])
    }
    const scene = this.avatar.parent
    if (!scene) return
    // 场景扫描：每 OCC_SCAN_S 起一遍，分帧遍历（每帧 ≤ OCC_SCAN_MS），一遍扫完再丢掉没见到的网格
    if (!this.scanning) {
      this.occScan -= dt
      if (this.occScan <= 0) {
        this.occScan = OCC_SCAN_S
        this.scanning = true
        this.scanSeen.clear()
        this.scanStack.length = 0
        this.scanStack.push(scene)
      }
    }
    if (this.scanning) {
      const until = performance.now() + OCC_SCAN_MS
      const stack = this.scanStack
      let k = 0
      while (stack.length) {
        if ((++k & 63) === 0 && performance.now() > until) break
        const o = stack.pop()!
        const ch = o.children
        for (let i = 0; i < ch.length; i++) stack.push(ch[i])
        if (o instanceof THREE.Mesh) this.occRegister(o)
      }
      if (!stack.length) {
        this.scanning = false
        for (const o of [...this.occMeshes.keys()]) if (!this.scanSeen.has(o)) this.occMeshes.delete(o)
        for (const o of this.occRig.keys()) if (!this.scanSeen.has(o)) this.occRig.delete(o)
        this.occRigSync()
      }
    }
    // 本帧参与判定的网格 + 分帧建
    const grids = this.occ.grids
    grids.length = 0
    const deadline = performance.now() + OCC_BUILD_MS
    for (const [o, e] of this.occMeshes) {
      const use = e.far || (shown(o, scene) && boxNear(e.box, this.x, this.z, OCC_RANGE_M))
      this.occUse(e, use, use, dt, deadline, grids)
    }
    const rigs = this.occRigList
    for (let k = 0; k < rigs.length; k++) {
      const r = rigs[k]
      const vis = shown(r.mesh, scene)
      const parts = r.parts
      for (let i = 0; i < parts.length; i++) {
        const e = parts[i]
        // 先判近圈再问 live：远处块不调回调；近圈里动骨开走只停用不释放，回站不重建
        const near = vis && boxNear(e.box, this.x, this.z, OCC_RANGE_M)
        this.occUse(e, near, near && (e.live === null || e.live()), dt, deadline, grids)
      }
    }
  }

  /** occRig → occRigList（登记 / 扫完时调，不在每帧路径上）。 */
  private occRigSync(): void {
    const list = this.occRigList
    list.length = 0
    for (const r of this.occRig.values()) list.push(r)
  }

  /** 单块体块网格的每帧门控：keep 为假计 idle 超时释放；keep 则保活并分帧建 TriGrid，use 才推入本帧 grids。 */
  private occUse(e: OccEntry, keep: boolean, use: boolean, dt: number, deadline: number, grids: TriGrid[]): void {
    if (!keep) {
      if (e.grid && (e.idle += dt) > OCC_IDLE_S) {
        e.grid = null
        e.done = 0
      }
      return
    }
    e.idle = 0
    if (!use && !e.grid) return
    if (!e.grid) e.grid = new TriGrid(e.total, e.far ? TRI_CELL_M : OCC_NEAR_CELL_M)
    while (e.done < e.total && performance.now() < deadline) {
      const to = Math.min(e.total, e.done + OCC_BUILD_CHUNK)
      const t0 = performance.now()
      e.grid.add(e.pos, e.done, to, e.m, e.edge)
      this.clip.buildMs += performance.now() - t0
      e.done = to
    }
    if (use) grids.push(e.grid)
  }

  /** 扫描到的网格：骨骼网格走 occRigRegister；远圈总表 / 近圈簇网格登记进 occMeshes（几何换了重登）。 */
  private occRegister(o: THREE.Mesh): void {
    if (o.name === RIG_MESH) {
      this.occRigRegister(o)
      return
    }
    const far = o.name === FAR_MESH
    // 项目插件自报的挡镜网格（userData.mldCamOcc = true，如熊猫城堡螺旋坡道）：件细（坡段 < 1 m）也全收，否则过不了近圈最短边筛
    const cam = o.userData.mldCamOcc === true
    if (!far && !cam && !NEAR_MESH.test(o.name)) return
    const e = this.occMeshes.get(o)
    if (e && e.geo === o.geometry) {
      this.scanSeen.add(o)
      return
    }
    const geo = o.geometry as THREE.BufferGeometry
    const pos = geo.getAttribute('position')
    // 两路都是非索引三角汤（远圈总表的索引只做显隐重排）：顶点按序 3 个一组
    if (!(pos instanceof THREE.BufferAttribute) || pos.itemSize !== 3 || pos.normalized || (geo.index && !far)) return
    if (!geo.boundingBox) geo.computeBoundingBox()
    o.updateWorldMatrix(true, false)
    const box = geo.boundingBox!.clone().applyMatrix4(o.matrixWorld)
    this.scanSeen.add(o)
    this.occMeshes.set(o, { geo, pos: pos.array, total: Math.floor(pos.count / 3), far, edge: far || cam ? 0 : OCC_MIN_EDGE_M, box, m: o.matrixWorld.elements.slice(), grid: null, done: 0, idle: 0, live: null })
  }

  /** 大设施骨骼网格登记：静态骨 + userData.mldRideOcc 停站骨按空间分块进 occRig（几何或 tag 变了重登）。 */
  private occRigRegister(o: THREE.Mesh): void {
    const prev = this.occRig.get(o)
    const rawTag: unknown = o.userData.mldRideOcc
    if (prev && prev.geo === o.geometry && prev.tag === rawTag) {
      this.scanSeen.add(o)
      return
    }
    const geo = o.geometry as THREE.BufferGeometry
    const pos = geo.getAttribute('position')
    const aBone = geo.getAttribute('aBone')
    if (
      geo.index ||
      !(pos instanceof THREE.BufferAttribute) || pos.itemSize !== 3 || pos.normalized ||
      !(aBone instanceof THREE.BufferAttribute) || aBone.itemSize !== 1
    ) return
    let tagged: RigOccBone[] | null = null
    if (Array.isArray(rawTag)) {
      tagged = []
      for (let i = 0; i < rawTag.length; i++) {
        const it = rawTag[i] as Record<string, unknown> | null | undefined
        if (!it || typeof it !== 'object') continue
        const bone = it.bone
        const m = it.m
        const live = it.live
        if (
          typeof bone !== 'number' || !Number.isInteger(bone) || bone < 0 || bone >= RIDE_MAX_BONES - 1 ||
          !m || typeof m !== 'object' || typeof (m as ArrayLike<number>).length !== 'number' || (m as ArrayLike<number>).length < 16 ||
          typeof live !== 'function'
        ) continue
        tagged.push({ bone, m: m as ArrayLike<number>, live: live as () => boolean })
      }
      if (!tagged.length) tagged = null
    }
    const rigParts = rigOccParts(pos.array, aBone.array, RIDE_MAX_BONES - 1, tagged)
    o.updateWorldMatrix(true, false)
    const m = o.matrixWorld.elements.slice()
    const parts: OccEntry[] = []
    for (let i = 0; i < rigParts.length; i++) {
      const part = rigParts[i]
      const box = new THREE.Box3(
        new THREE.Vector3(part.min[0], part.min[1], part.min[2]),
        new THREE.Vector3(part.max[0], part.max[1], part.max[2]),
      ).applyMatrix4(o.matrixWorld)
      parts.push({
        geo,
        pos: part.pos,
        total: part.total,
        far: false,
        edge: OCC_MIN_EDGE_M,
        box,
        m,
        grid: null,
        done: 0,
        idle: 0,
        live: part.live,
      })
    }
    this.scanSeen.add(o)
    this.occRig.set(o, { mesh: o, geo, tag: rawTag, parts })
    if (!prev) this.occRigSync()
    else {
      const at = this.occRigList.indexOf(prev)
      if (at >= 0) this.occRigList[at] = this.occRig.get(o)!
      else this.occRigSync()
    }
  }

  /** 地形口径的相机落点下限（世界高）：乘坐环绕镜头也按它抬。 */
  cameraFloor(x: number, z: number): number {
    return cameraFloorAt(x, z)
  }

  /**
   * 乘坐环绕镜头避壳（ride-camera）：同跟拍一套体块三角（站台棚 / 挑檐 / 立面 / 城门，近圈簇网格跟着 puppet 位置建），
   * 不查平面占地（座位 / 起身点本就在项目占地里，一查就收成贴脸）；walk = 离座走线上（人是行人）再加地形口径收臂。
   */
  rideArm(q: ArmQuery, out: ArmHit, walk: boolean): ArmHit {
    return armReach(q, null, this.occ, out, walk ? cameraFloorAt : null)
  }

  /**
   * 相机落点统一出口：抬到地形口径下限（cameraFloorAt：地面 / 桥面 / 压顶矮墙顶 + 0.5，水面 + 0.3）以上，返回是否抬过。
   * 跟拍模式臂长已按同一口径收过（armReach → terrainReach），这里只兜底；固定机位 / 合影 / 开场运镜只走这里。
   */
  private clampCamera(p: THREE.Vector3): boolean {
    const lifted = cameraFloorAt(p.x, p.z)
    if (p.y >= lifted) return false
    p.y = lifted
    return true
  }

  private apply(dt: number): void {
    this.animate(dt)
    const tx = this.x
    const ty = this.feetY + LOOK_Y
    const tz = this.z
    const mode = armMode({ shotLock: this.shotLock, photo: this.photo !== null, intro: this.intro !== null })
    // 乘坐流程接管中（排队 / 过闸 / 上下客走线）跟拍：俯角封顶，镜头抬到前后游客头顶以上（固定机位 / 合影 / 开场运镜不管）
    this.crowdCap = crowdPitchCap(this.crowdCap, this.puppetTo !== null && mode === 'clear', PITCH_MAX, dt)
    const pitch = mode === 'clear' ? Math.min(this.pitch, this.crowdCap) : this.pitch
    const boom = mode === 'clear' ? crowdBoom(this.boom, MLD_PLAYER.followMin, this.crowdCap, PITCH_MAX) : this.boom
    const cp = Math.cos(pitch)
    const sp = Math.sin(pitch)
    const sy = Math.sin(this.yaw)
    const cy0 = Math.cos(this.yaw)
    // 吊臂方向 = 视线反向
    const bx = sy * cp
    const by = -sp
    const bz = cy0 * cp
    if (mode === 'clear') {
      const t0 = performance.now()
      this.occluders(dt)
      const t1 = performance.now()
      const q = this.arm
      q.lx = tx
      q.ly = ty
      q.lz = tz
      q.bx = bx
      q.by = by
      q.bz = bz
      q.boom = boom
      q.feetY = this.feetY
      // 相机右 = (cos yaw, 0, −sin yaw)；上 = 臂 × 右（单位、与两者都垂直）
      q.rx = cy0
      q.ry = 0
      q.rz = -sy
      q.ux = sy * sp
      q.uy = cp
      q.uz = cy0 * sp
      this.lead.step(tx + bx * boom, ty + by * boom, tz + bz * boom, bx, by, bz, dt)
      q.ax = this.lead.x
      q.ay = this.lead.y
      q.az = this.lead.z
      // 乘坐流程接管中（排队 / 过闸 / 上客点，V2-CAMFIX）同 rideArm 不查平面占地：上客点就在项目占地里 / 贴边，
      // 占地口径第一步就把臂收到 FOOT_MIN_REACH 0.45 m（镜头贴脸、钻进同点候客的人堆）；体块三角照查
      const hit = armReach(q, this.puppetTo !== null ? null : this.foot, this.occ, this.armHit, cameraFloorAt)
      this.camDist = this.smooth.step(hit.reach, hit.zones, hit.nz, dt, hit.by !== 0)
      this.swingPitch = pitch
      this.yaw = armSwingStep(this.swingSt, this.yaw, hit.reach, dt, this.puppetTo !== null && !this.concealed, this.swingProbe)
      const ms = performance.now() - t1
      const occMs = t1 - t0
      const c = this.clip
      c.frames++
      c.ms += ms
      c.occMs += occMs
      if (ms > c.maxMs) c.maxMs = ms
      if (occMs > c.occMaxMs) c.occMaxMs = occMs
      if (occMs > 1) c.occSlow++
    } else {
      // 固定机位 / 合影 / 开场运镜：旧版平面占地收短，行为不变
      let reach = this.boom
      if (mode === 'legacy') {
        for (let d = CAM_STEP; d <= this.boom + 1e-6; d += CAM_STEP) {
          const px = tx + bx * d
          const pz = tz + bz * d
          if (ty + by * d - this.feetY < OVER_ROOF && insideObstacle(px, pz, MLD_PLAYER.camRadius, this.extra)) {
            reach = Math.max(FOOT_MIN_REACH, d - CAM_STEP)
            break
          }
        }
      }
      // 收短立即生效，放开后缓出（不「弹」）。
      if (reach < this.camDist || dt <= 0) this.camDist = reach
      else this.camDist += (reach - this.camDist) * (1 - Math.exp(-4 * dt))
      this.smooth.snap(this.camDist)
      this.lead.reset()
    }

    const cam = this.camera
    cam.position.set(tx + bx * this.camDist, ty + by * this.camDist, tz + bz * this.camDist)
    if (this.clampCamera(cam.position)) {
      // 抬高后仍盯住注视点（仰视时贴地掠过草面 / 水面）。
      cam.lookAt(tx, ty, tz)
    } else {
      cam.rotation.set(pitch, this.yaw, 0, 'YXZ')
    }
    // 吊臂收到头部以内：藏起角色，免得镜头里只剩后脑勺。
    this.avatar.visible = !this.concealed && this.camDist > 0.9
  }
}
