/**
 * IDOK-644 V1 乘坐自由视角（玩家）：第一视角坐在座位上 / 环绕看座位，两种可切。
 *
 * - 鼠标 / 触屏拖屏照旧走 ParkPlayer.look（改 player.yaw / pitch）：第一视角 = 在座位朝向上叠加偏转；环绕 = 直接当吊臂角度。
 * - C 切第一视角 / 环绕，R 回正（偏转清零 / 环绕转到座位后方）。
 * - 进出座位时相机从原机位缓过去（0.7 s），不跳。
 * - 竖屏 / 窄屏第一视角：竖直 FOV 放宽到水平 ≥ FIRST_MIN_HFOV（上限 FIRST_MAX_VFOV），免得近处的马头 / 立柱 / 护杆占半屏；离座缓回原 FOV。
 * - 座位朝向自带俯角（dir.y < 0）就不再额外下压，免得近处车体压满下半屏。
 * - 环绕机位不入地（V2-E §7-4）：低于 player.cameraFloor（地面 / 桥面 / 压顶矮墙顶 + 0.5，水面 + 0.3）就抬上去并盯住座位眼位；
 *   第一视角就是座位眼位（含隧道 / 下沉段），不抬。
 * - 环绕吊臂不穿壳（V2 上下客验收）：同跟拍一套体块三角（player.rideArm → cam-clear.armReach）求臂最多伸多长，
 *   BoomSmoother 平滑收放、相机进了挡区当帧退出 —— 站台棚 / 挑檐 / 立面挡在臂上就收到壳前，镜头到人的线段不穿壳。
 * - 环绕首选角 = ORBIT_TRAIL（V2-CAMFIX，步行参观类项目在 flow.camera.orbitYaw 里返回它）：吊臂缓跟到眼位行进方向后方（牵绳锚点，弯内侧），
 *   转弯跟着转、不吊在墙外 / 厅外；没走动过 = 座位后方。拖开 / 缓回规则同首选角。没配的项目照旧（世界系定向）。
 * - 第一视角近裁面抬到 FIRST_NEAR_M（V2-CAMFIX 近体剔除）：贴脸的邻座手臂 / 前排头发 / 椅背顶不再糊满屏；环绕 / 离座恢复原值。
 * - 离座走线上（frame 给 feet）：环绕镜头中心另不低于脚下台面 + CAM_GROUND_M（甲板 / 出口坡；第一视角 = 人眼，本就高于台面，不套下限）；
 *   环绕臂收到 ≤ WALK_ORBIT_M（跟拍最近档），吊在人身后看他沿台沿 / 走道走，不伸进船体 / 飞椅这类不进镜头三角的活动件。
 * - 环绕俯拍让位（V2-CAMFIX 第二段 A，只管 ORBIT_TRAIL）：首选方位上臂被挡到 < DIVE_BLOCK_K × orbitM、而俯角压到 DIVE_PITCH 时臂整段通畅
 *   且相机点外还有 DIVE_HEAD_M 净空（螺旋坡下一层坡底 / 廊顶就在头上时不俯冲，免得相机贴着上层扶手），
 *   未拖动时俯角缓压到 DIVE_PITCH（塔内横桥 / 廊内从头顶往下拍，不平视对面墙）；两档臂长每帧轮测一档（1 次额外查壳），不随当前俯角自激振荡。
 *   项目开关 orbitDive（显式开，缺省关 = 不测不压，俯角同第二段 A 之前）：只梦幻城堡开；熊猫城堡开过被退回（螺旋塔内手机环绕吊到塔壁 / 贴脸人群），
 *   水世界 / 月老阁 / 福满没逐项验过，不默认带上。
 * - 视线避墙（V2-CAMFIX 第二段 A，项目开关 viewClear 米）：第一视角 / 环绕首选方位在 VIEW_OFFS 几个偏航上轮测视线方向的空旷距离（每帧 1 个），
 *   取「空旷 − 转角代价」最高的偏航缓转过去：走到拐角正对整面墙时提前看向开阔处 / 同行游客。未配的项目不测、不转。
 * - 镜头区（V2-CAMFIX 第二段 C，项目 flow.camera.zones）：眼位进某片圆 / 矩形区（出区多给 ZONE_HYST_M 回差）就套这片的规则——
 *   first = 环绕在区内强制第一视角（臂伸不开的窄塔 / 窄厅，出区缓回环绕）；aim = 第一视角朝向向区内一点缓偏 aimK（偏差超 aimCone 渐退，离点 < AIM_NEAR1 渐退免绕轴甩头）；
 *   aimPitch = 俯仰也对准那点；pitch = 第一视角额外俯仰；clear = 区内第一视角单开视线避墙（环绕不受影响）。缓动 ZONE_K，不配 zones 的项目零开销、行为不变。
 */
import * as THREE from 'three'
import { MLD_PARK_Y, MLD_PLAYER } from '../contract.ts'
import { BoomSmoother, CAM_GROUND_M, newArmHit, type ArmHit, type ArmQuery } from './cam-clear.ts'

/** ride-camera 要的玩家接口（ParkPlayer 结构上满足；单测给桩）。 */
export interface RideCamPlayer {
  yaw: number
  pitch: number
  /** 地形口径的相机落点下限（世界高）。 */
  cameraFloor(x: number, z: number): number
  /** 环绕吊臂避壳（缺省 = 不查，臂长恒 orbitM）。walk = 离座走线上（加地形口径收臂）。 */
  rideArm?(q: ArmQuery, out: ArmHit, walk: boolean): ArmHit
}

export type RideCamMode = 'first' | 'orbit'

/**
 * 环绕首选角特值（V2-CAMFIX）：orbitYaw 返回它 = 「吊在眼位行进方向后方」（步行参观 / 廊内走线类项目用）。
 * 用 NaN 当特值：其余非有限值照旧当「无首选角」，旧项目不受影响。
 */
export const ORBIT_TRAIL = Number.NaN

export interface RideCameraOptions {
  readonly mode?: RideCamMode
  /** 第一视角眼高修正（米，叠在座位眼位上；默认 0）。 */
  readonly eyeY?: number
  /** 环绕半径（米，默认 6）。 */
  readonly orbitM?: number
  /** 环绕首选吊臂角（rad，同 player.yaw；null = 无偏好 = 座位后方）。 */
  readonly orbitYaw?: () => number | null
  /**
   * 视线避墙（米，V2-CAMFIX 第二段 A）：> 0 = 开（第一视角与环绕首选方位都按视线空旷距离偏转，上限看这么远）；缺省 / ≤ 0 = 关。
   * 项目 flow.camera 里写（mods/host 的 camera 类型未声明它：flow-session 原样透传 ...rest，项目用非字面量对象挂上）。
   */
  readonly viewClear?: number
  /**
   * 环绕俯拍让位（V2-CAMFIX 第二段 A，只对 ORBIT_TRAIL 起作用）：true = 开；缺省 / false = 关（不测两档臂长、不动俯角，同第二段 A 之前）。
   * 写法同 viewClear（flow.camera 非字面量对象挂上，flow-session 原样透传）。
   */
  readonly orbitDive?: boolean
  /**
   * 镜头区（V2-CAMFIX 第二段 C）：眼位进了哪片水平区域就按那片的规则改镜头；写法同 viewClear（flow.camera 非字面量对象挂上）。
   * 进区按区域本身判、出区多给 ZONE_HYST_M 回差（边界上不来回切）；多片重叠取先列的。
   */
  readonly zones?: readonly RideCamZone[]
}

/** 一片镜头区：圆（x, z, r）或轴对齐框 box [x0, z0, x1, z1]（世界系米，同座位眼位 x / z）。 */
export interface RideCamZone {
  readonly x?: number
  readonly z?: number
  readonly r?: number
  readonly box?: readonly [number, number, number, number]
  /** 区内环绕改第一视角（塔内 / 窄厅：臂任何方位都伸不出 1 m）；进出区都走 BLEND_S 过渡，拖拽照旧转视线，出区回到首选角；区内按 C 只记模式不过渡。 */
  readonly first?: boolean
  /** 区内第一视角视线偏向的点（x / z 世界系，y 同座位眼位 eye.y 口径；y 只在 aimPitch 时用）。 */
  readonly aim?: readonly [number, number, number]
  /** 偏向比例（0..1，默认 1）：1 = 正对 aim，0.5 = 座位视线与 aim 方向各半。 */
  readonly aimK?: number
  /** 座位视线与 aim 方向夹角 ≥ 它（rad）就不偏（边缘 AIM_EDGE 内淡出；缺省不限）：背向 aim 走（散场）时不回头。 */
  readonly aimCone?: number
  /** 俯仰也偏向 aim 点（默认只转偏航）。 */
  readonly aimPitch?: boolean
  /** 区内第一视角额外俯仰（rad，负 = 下看；默认 0）。 */
  readonly pitch?: number
  /** 区内第一视角视线避墙（米，同 viewClear 口径，只管第一视角；环绕仍按项目 viewClear）。 */
  readonly clear?: number
}

export interface RideCamera {
  readonly active: boolean
  readonly mode: RideCamMode
  /** 上座：记下当前机位做过渡起点，偏转清零。 */
  enter(o: RideCameraOptions): void
  /** 离座：交还跟拍相机（之后 post() 缓回）。 */
  exit(): void
  toggle(): void
  recenter(): void
  /**
   * 乘坐中每帧：eye = 座位眼位（root 局部系），dir = 座位朝向（不必归一化，(0,0,0) = 保持上一帧）。
   * feet = 离座走线上人的脚下台面高（root 局部系；缺省 = 坐着，不加台面下限）。
   */
  frame(dt: number, eye: Readonly<THREE.Vector3>, dir: Readonly<THREE.Vector3>, feet?: number): void
  /** 离座后每帧（跟拍相机已摆好之后）：从最后的乘坐机位缓回。 */
  post(dt: number): void
}

const BLEND_S = 0.7
const ORBIT_PITCH = -0.28
/** 环绕首选方位：自由看容差（rad）、停手后缓回等待（s）、未拖缓跟 / 超限缓回速率（1/s）与收拢阈值（rad）。 */
const ORBIT_FREE_RAD = 1.0
const ORBIT_RETURN_IDLE_S = 1.2
const ORBIT_FOLLOW_K = 3
const ORBIT_RETURN_K = 2
const ORBIT_DONE_RAD = 0.02
/**
 * ORBIT_TRAIL 走向取样（米）：锚点用 orbitM 长的「牵绳」拖在眼位后面（超长才拖、沿绳向收），走向 = 锚点 → 眼位；
 * 离锚点 ≥ STEP 才更新走向（停着保持）；超出绳长 JUMP 以上视为瞬移只换锚点。
 * 牵绳而非切线：转弯 / 螺旋坡上锚点落在走过的路线弦上（弯内侧），吊臂沿弦伸 orbitM 正好回到走过的路上，不从切线甩出弯外进墙。
 */
const TRAIL_STEP_M = 0.05
const TRAIL_JUMP_M = 3
/** 第一视角近裁面（米）：只抬不降（原值更大就用原值）。 */
const FIRST_NEAR_M = 0.3
/** 离座走线上环绕臂上限（米）= 跟拍最近档（梦幻旅程馆内 orbitM 同值）。 */
const WALK_ORBIT_M = MLD_PLAYER.followMin
/** 环绕俯拍让位（ORBIT_TRAIL）：让位俯角、判挡比例（臂 < 它 × orbitM 算被挡）、俯拍须多伸的臂长（米）。 */
const DIVE_PITCH = -0.75
const DIVE_BLOCK_K = 0.6
/** 俯拍臂整段通畅的判据：探 orbitM + DIVE_HEAD_M，臂长 ≥ orbitM + DIVE_HEAD_M − DIVE_SLACK_M 才算相机点外有净空。 */
const DIVE_HEAD_M = 1
const DIVE_SLACK_M = 0.1
/** 视线避墙：候选偏航（rad，相对首选视线，按转角从小到大）、每 rad 转角代价（米）、换目标须多赢（米）、缓转速率（1/s）。 */
const VIEW_OFFS = [0, -0.35, 0.35, -0.7, 0.7, -1.1, 1.1, -1.5, 1.5] as const
const VIEW_TURN_COST_M = 1.2
const VIEW_SWITCH_M = 0.3
const VIEW_K = 1.5
/**
 * 镜头区：出区回差（米）、区内视线偏转缓动速率（1/s）；
 * aim 点水平距离淡入（米：近于 AIM_NEAR0 不偏、远于 AIM_NEAR1 全偏 —— 眼位从 aim 点旁穿过（熊猫塔心横桥）时方位角急转，不跟着甩头）；aimCone 边缘淡出宽（rad）。
 */
const ZONE_HYST_M = 0.3
const ZONE_K = 2
const AIM_NEAR0 = 0.9
const AIM_NEAR1 = 1.4
const AIM_EDGE = 0.4

function clamp01(v: number): number {
  return !(v > 0) ? 0 : v > 1 ? 1 : v
}

/** 水平点 (x, z) 在不在区里（pad = 外扩米数，出区回差用）。 */
function inZone(zn: RideCamZone, x: number, z: number, pad: number): boolean {
  const b = zn.box
  if (b) {
    return (
      x >= Math.min(b[0], b[2]) - pad && x <= Math.max(b[0], b[2]) + pad &&
      z >= Math.min(b[1], b[3]) - pad && z <= Math.max(b[1], b[3]) + pad
    )
  }
  if (zn.x === undefined || zn.z === undefined || !(zn.r! > 0)) return false
  const dx = x - zn.x
  const dz = z - zn.z
  const r = zn.r! + pad
  return dx * dx + dz * dz <= r * r
}

function wrap(a: number): number {
  let x = (a + Math.PI) % (2 * Math.PI)
  if (x < 0) x += 2 * Math.PI
  return x - Math.PI
}
/** 座位没给俯角时第一视角略下看（rad）。 */
const FIRST_DIP = 0.08
/** 第一视角视线仰角 ≥ 此值按平视处理压 FIRST_DIP，低于它按下坡不再加压（中间平台见 frame） */
const FIRST_FLAT = -0.02
/** 第一视角水平视角下限（度）与竖直视角上限（度）。 */
const FIRST_MIN_HFOV = 74
const FIRST_MAX_VFOV = 96

const DEG = Math.PI / 180

/** 第一视角竖直 FOV：横屏保持原值，窄屏放宽到水平 ≥ FIRST_MIN_HFOV。 */
export function firstPersonFov(baseV: number, aspect: number): number {
  if (!(aspect > 0)) return baseV
  const need = (2 * Math.atan(Math.tan((FIRST_MIN_HFOV * DEG) / 2) / aspect)) / DEG
  return Math.min(FIRST_MAX_VFOV, Math.max(baseV, need))
}

export function createRideCamera(camera: THREE.PerspectiveCamera, player: RideCamPlayer): RideCamera {
  let active = false
  let mode: RideCamMode = 'first'
  let eyeY = 0
  let orbitM = 6
  let yaw0 = 0
  let pitch0 = 0
  let pref: (() => number | null) | null = null
  let touched = false
  let returning = false
  let idle = 0
  let lastYaw = 0
  let lastPitch = 0
  let hasLast = false
  /** 过渡：起点机位 + 进度（≥ 1 = 不过渡）。 */
  let u = 1
  let outU = 1
  /** 进座前的 FOV（离座缓回它）与过渡起点 FOV。 */
  let fov0 = camera.fov
  let fromFov = camera.fov
  /** 进座前的近裁面（离座 / 环绕恢复它）。 */
  let near0 = camera.near
  /** ORBIT_TRAIL：走向锚点（水平）与最近走向（同 player.yaw 口径的吊臂角 = 行进方向反向）。 */
  let anchorX = 0
  let anchorZ = 0
  let anchorOk = false
  let head = 0
  let headOk = false
  const fromP = new THREE.Vector3()
  const fromQ = new THREE.Quaternion()
  const dir = new THREE.Vector3(0, 0, -1)
  const euler = new THREE.Euler(0, 0, 0, 'YXZ')
  const toP = new THREE.Vector3()
  const toQ = new THREE.Quaternion()
  const look = new THREE.Matrix4()
  const target = new THREE.Vector3()
  /** 环绕吊臂：避壳查询 / 结果 / 平滑臂长（进座、切到环绕时落到 orbitM）。 */
  const arm: ArmQuery = { lx: 0, ly: 0, lz: 0, bx: 0, by: 0, bz: 0, boom: 0, feetY: 0, rx: 0, ry: 0, rz: 0, ux: 0, uy: 0, uz: 0 }
  const armHit = newArmHit()
  const boom = new BoomSmoother(6)
  /** 验收探针（?verify）：最近一帧的座位眼位（世界系）、臂长、模式（0 第一视角 / 1 环绕）、视线避墙偏航；截图脚本读 globalThis.__mldRideEye。 */
  const dbg = typeof location !== 'undefined' && /[?&]verify\b/.test(location.search) ? new Float64Array(6) : null
  if (dbg) (globalThis as Record<string, unknown>).__mldRideEye = dbg
  /** 进座 / 切到环绕后的第一帧：臂长直接落到查壳结果（不从 orbitM 慢收，免得头几帧在壳里）。 */
  let snapBoom = true
  /** 额外查壳用的查询 / 结果（俯拍让位轮测、视线避墙轮测；不碰主吊臂的 arm / armHit）。 */
  const probeQ: ArmQuery = { lx: 0, ly: 0, lz: 0, bx: 0, by: 0, bz: 0, boom: 0, feetY: 0, rx: 0, ry: 0, rz: 0, ux: 0, uy: 0, uz: 0 }
  const probeHit = newArmHit()
  /** 本帧首选角是不是 ORBIT_TRAIL（getPref 写）。 */
  let prefTrail = false
  /** 俯拍让位：两档俯角的臂长（NaN = 还没测）、下一帧测哪档。 */
  let diveBase = Number.NaN
  let diveLow = Number.NaN
  let diveTurn = 0
  /** 俯拍让位项目开关（enter 写）。 */
  let diveOn = false
  /** 视线避墙：开关距离、各候选空旷距离（NaN = 还没测）、下一个测谁、当前目标下标、缓动后的偏航。 */
  let viewM = 0
  const viewR = new Float64Array(VIEW_OFFS.length).fill(Number.NaN)
  let viewI = 0
  let viewGoal = 0
  let viewOff = 0
  /** 镜头区：项目配的区、当前所在区下标（−1 = 不在区里）、环绕被区改成第一视角、缓动后的区内偏航 / 俯仰偏转。 */
  let zones: readonly RideCamZone[] = []
  let zoneI = -1
  let forced = false
  let zYaw = 0
  let zPitch = 0
  const ease = (k: number) => k * k * (3 - 2 * k)

  const baseYaw = () => Math.atan2(-dir.x, -dir.z)
  const getPref = (): number | null => {
    const v = pref?.() ?? null
    prefTrail = v !== null && Number.isNaN(v)
    if (prefTrail) return headOk ? head : baseYaw()
    return v !== null && Number.isFinite(v) ? v : null
  }

  /** 从眼位沿 (dx, dy, dz)（单位向量）查壳，返回能伸多远（同 rideArm 口径，≤ len）。只写 probeQ / probeHit。 */
  function probeReach(ex: number, ey: number, ez: number, dx: number, dy: number, dz: number, len: number): number {
    const q = probeQ
    const h = Math.hypot(dx, dz)
    // 右 = 水平面内垂直于方向；上 = 方向 × 右（方向竖直时退回世界 x / z）
    const rx = h > 1e-6 ? dz / h : 1
    const rz = h > 1e-6 ? -dx / h : 0
    q.lx = ex
    q.ly = ey
    q.lz = ez
    q.bx = dx
    q.by = dy
    q.bz = dz
    q.boom = len
    q.feetY = ey
    q.rx = rx
    q.ry = 0
    q.rz = rz
    q.ux = dy * rz
    q.uy = dz * rx - dx * rz
    q.uz = -dy * rx
    return player.rideArm!(q, probeHit, false).reach
  }

  /** 吊臂方向（同 player.yaw / pitch 口径）上的查壳臂长。 */
  function boomReach(ex: number, ey: number, ez: number, yaw: number, pitch: number, len: number): number {
    const cp = Math.cos(pitch)
    return probeReach(ex, ey, ez, Math.sin(yaw) * cp, -Math.sin(pitch), Math.cos(yaw) * cp, len)
  }

  /**
   * 视线避墙一帧：轮测一个候选偏航（视线方位 look = 首选视线 yaw 口径：视线方向 (−sin, −cos)），更新目标并缓动 viewOff。
   * 每帧固定测 1 个、下标循环推进；目标只在候选测齐后、且新候选多赢 VIEW_SWITCH_M 才换。
   */
  function viewStep(dt: number, ex: number, ey: number, ez: number, look: number, m: number): number {
    if (!(m > 0) || !player.rideArm) {
      // 关着（含出了带 clear 的镜头区）：已有偏转缓回 0、轮测缓存作废（下次开从头测），不当帧跳回
      if (viewI !== 0 || viewGoal !== 0 || !Number.isNaN(viewR[0])) {
        viewR.fill(Number.NaN)
        viewI = 0
        viewGoal = 0
      }
      if (dt > 0) viewOff -= viewOff * (1 - Math.exp(-dt * VIEW_K))
      if (Math.abs(viewOff) < 1e-4) viewOff = 0
      return viewOff
    }
    // dt ≤ 0 帧（flow update(0)）不查壳、不推进轮测、不换目标
    if (!(dt > 0)) return viewOff
    const i = viewI
    const a = look + VIEW_OFFS[i]
    viewR[i] = probeReach(ex, ey, ez, -Math.sin(a), 0, -Math.cos(a), m)
    viewI = (i + 1) % VIEW_OFFS.length
    let best = -1
    let bestS = -Infinity
    for (let k = 0; k < VIEW_OFFS.length; k++) {
      const r = viewR[k]
      if (Number.isNaN(r)) return viewOff
      const sc = r - VIEW_TURN_COST_M * Math.abs(VIEW_OFFS[k])
      if (sc > bestS) {
        bestS = sc
        best = k
      }
    }
    const cur = viewR[viewGoal] - VIEW_TURN_COST_M * Math.abs(VIEW_OFFS[viewGoal])
    if (best >= 0 && bestS > cur + VIEW_SWITCH_M) viewGoal = best
    viewOff += (VIEW_OFFS[viewGoal] - viewOff) * (1 - Math.exp(-dt * VIEW_K))
    return viewOff
  }

  /** 眼位所在镜头区：还在上一片（含回差）就不换，否则按列出顺序取第一片；都不在 = −1。 */
  function zoneAt(x: number, z: number): number {
    if (zoneI >= 0 && zoneI < zones.length && inZone(zones[zoneI], x, z, ZONE_HYST_M)) return zoneI
    for (let k = 0; k < zones.length; k++) if (inZone(zones[k], x, z, 0)) return k
    return -1
  }

  function resetView(): void {
    viewR.fill(Number.NaN)
    viewI = 0
    viewGoal = 0
    viewOff = 0
    diveBase = Number.NaN
    diveLow = Number.NaN
    diveTurn = 0
  }

  function resetOrbit(): void {
    touched = false
    returning = false
    idle = 0
    lastYaw = player.yaw
    lastPitch = player.pitch
    hasLast = true
  }

  function snapshot(): void {
    fromP.copy(camera.position)
    fromQ.copy(camera.quaternion)
    fromFov = camera.fov
  }

  function setNear(v: number): void {
    if (Math.abs(camera.near - v) < 1e-4) return
    camera.near = v
    camera.updateProjectionMatrix()
  }

  function setFov(v: number): void {
    if (Math.abs(camera.fov - v) < 1e-3) return
    camera.fov = v
    camera.updateProjectionMatrix()
  }

  function recenter(): void {
    // 区内被改成第一视角的环绕：回正 = 第一视角回正（拖拽偏转清零），不把吊臂角当视线角跳过去
    if (mode === 'first' || forced) {
      player.yaw = yaw0
      player.pitch = pitch0
    } else {
      player.yaw = getPref() ?? baseYaw()
      player.pitch = ORBIT_PITCH
      resetOrbit()
      // 回正 = 方位角当帧换向：吊臂按新方向当帧查壳落位（同 toggle），不从旧臂长穿壳慢收
      snapBoom = true
    }
  }

  return {
    get active() {
      return active
    },
    get mode() {
      return mode
    },
    enter(o) {
      mode = o.mode ?? 'first'
      eyeY = o.eyeY ?? 0
      orbitM = o.orbitM ?? 6
      viewM = o.viewClear ?? 0
      diveOn = o.orbitDive === true
      zones = o.zones ?? []
      zoneI = -1
      forced = false
      zYaw = 0
      zPitch = 0
      resetView()
      snapBoom = true
      pref = o.orbitYaw ?? null
      if (!Number.isFinite(player.yaw)) player.yaw = 0
      yaw0 = player.yaw
      pitch0 = 0
      // 先清牵绳锚点再取偏好航向：在座重入时 getPref 不读上一段残留的 head
      anchorOk = false
      headOk = false
      if (mode === 'first') {
        player.pitch = 0
        touched = false
        returning = false
        idle = 0
        hasLast = false
      } else {
        const p = getPref()
        if (p !== null) player.yaw = p
        player.pitch = ORBIT_PITCH
        resetOrbit()
      }
      // 已在座上直接重入（换座 / 切阶段）：near 已被第一视角抬过，不当基准
      if (!active) near0 = camera.near
      active = true
      // 离座缓回途中又上座：沿用原 FOV，别把半途值当基准
      if (outU >= 1) fov0 = camera.fov
      snapshot()
      u = 0
      outU = 1
    },
    exit() {
      if (!active) return
      active = false
      pref = null
      touched = false
      returning = false
      idle = 0
      hasLast = false
      anchorOk = false
      headOk = false
      zones = []
      zoneI = -1
      forced = false
      setNear(near0)
      snapshot()
      outU = 0
    },
    toggle() {
      if (!active) return
      // first 区内：切前切后都是第一视角，只记用户选的模式（出区按它回环绕 / 留第一视角），镜头不过渡、拖拽偏转不清
      if (zoneI >= 0 && zones[zoneI].first === true) {
        mode = mode === 'first' ? 'orbit' : 'first'
        forced = mode === 'orbit'
        return
      }
      snapshot()
      u = 0
      resetView()
      // 区内被改成第一视角时按 C = 用户明确切第一视角（还在区里再切回环绕，下一帧照区规则改回第一视角）
      forced = false
      mode = mode === 'first' ? 'orbit' : 'first'
      if (mode === 'first') {
        if (!Number.isFinite(player.yaw)) player.yaw = baseYaw()
        yaw0 = player.yaw
        pitch0 = 0
        player.pitch = 0
      } else {
        player.yaw = getPref() ?? baseYaw()
        player.pitch = ORBIT_PITCH
        resetOrbit()
        snapBoom = true
      }
    },
    recenter() {
      if (active) recenter()
    },
    frame(dt, eye, d, feet) {
      // 非有限输入不推进（不把镜头写成 NaN）：dt / 眼位坏了跳过这帧，拖拽角坏了回到进座角 / 默认俯角
      if (!active || !(dt >= 0 && dt < Infinity)) return
      if (!(Number.isFinite(eye.x) && Number.isFinite(eye.y) && Number.isFinite(eye.z))) return
      if (!Number.isFinite(player.yaw)) player.yaw = yaw0
      if (!Number.isFinite(player.pitch)) player.pitch = mode === 'first' || forced ? 0 : ORBIT_PITCH
      if (Number.isFinite(d.x) && Number.isFinite(d.y) && Number.isFinite(d.z) && d.lengthSq() > 1e-8) {
        dir.lerp(toP.copy(d).normalize(), 1 - Math.exp(-dt * 4)).normalize()
      }
      const walking = feet !== undefined && Number.isFinite(feet)
      const ex = eye.x
      const ey = eye.y + eyeY + MLD_PARK_Y
      const ez = eye.z
      const hx = ex - anchorX
      const hz = ez - anchorZ
      const hd = Math.hypot(hx, hz)
      const leash = Math.max(TRAIL_STEP_M, orbitM)
      if (!anchorOk || !(hd <= leash + TRAIL_JUMP_M)) {
        anchorX = ex
        anchorZ = ez
        anchorOk = true
      } else if (hd >= TRAIL_STEP_M) {
        head = Math.atan2(-hx, -hz)
        headOk = true
        if (hd > leash) {
          anchorX = ex - (hx * leash) / hd
          anchorZ = ez - (hz * leash) / hd
        }
      }
      // 镜头区（第二段 C）：先判在哪片区；环绕进了 first 区就改第一视角（同 toggle 走 BLEND_S 过渡），出区回到首选角重新吊臂
      zoneI = zones.length ? zoneAt(ex, ez) : -1
      const zone = zoneI >= 0 ? zones[zoneI] : null
      const wantForced = mode === 'orbit' && zone?.first === true
      if (wantForced !== forced) {
        forced = wantForced
        snapshot()
        u = 0
        resetView()
        if (forced) {
          // 拖拽照旧：之后 player.yaw / pitch 相对切换时的值算第一视角偏转
          yaw0 = player.yaw
          // 同 toggle 切第一视角：俯仰归零当基准（环绕俯角 / 拖到限位的值不带进区，上下拖动两边余量对称）
          pitch0 = 0
          player.pitch = 0
        } else {
          player.yaw = getPref() ?? baseYaw()
          player.pitch = ORBIT_PITCH
          resetOrbit()
          snapBoom = true
        }
      }
      const eff: RideCamMode = forced ? 'first' : mode
      setNear(eff === 'first' ? Math.max(near0, FIRST_NEAR_M) : near0)
      // 区内第一视角偏转目标（不在区里 / 环绕 = 0）：缓动 ZONE_K，dt ≤ 0 帧不推进
      let zyT = 0
      let zpT = 0
      if (eff === 'first') {
        const horiz = Math.hypot(dir.x, dir.z)
        const tilt = Math.atan2(dir.y, horiz)
        // 平视 / 上坡压 FIRST_DIP，下坡不再加压；两段之间 FIRST_DIP 宽的平台连续衔接（原 −0.02 处硬切，坡度缓变时单帧跳 FIRST_DIP）
        const dip = tilt >= FIRST_FLAT ? tilt - FIRST_DIP : Math.min(tilt, FIRST_FLAT - FIRST_DIP)
        if (zone) {
          zpT = zone.pitch ?? 0
          const a = zone.aim
          if (a) {
            const ax = a[0] - ex
            const az = a[2] - ez
            const dh = Math.hypot(ax, az)
            const dy = wrap(Math.atan2(-ax, -az) - baseYaw())
            const cone = zone.aimCone ?? Infinity
            const k = clamp01(zone.aimK ?? 1) * clamp01((cone - Math.abs(dy)) / AIM_EDGE) * clamp01((dh - AIM_NEAR0) / (AIM_NEAR1 - AIM_NEAR0))
            zyT = dy * k
            if (zone.aimPitch) zpT += (Math.atan2(a[1] - (eye.y + eyeY), dh) - dip) * k
          }
        }
        if (dt > 0) {
          const kz = 1 - Math.exp(-dt * ZONE_K)
          zYaw += (zyT - zYaw) * kz
          zPitch += (zpT - zPitch) * kz
        }
        const pitch = Math.max(-1.2, Math.min(1.2, dip + zPitch + (player.pitch - pitch0)))
        const off = viewStep(dt, ex, ey, ez, baseYaw(), zone?.clear ?? viewM)
        euler.set(pitch, baseYaw() + off + zYaw + (player.yaw - yaw0), 0)
        toP.set(ex, ey, ez)
      } else {
        if (dt > 0) {
          const kz = 1 - Math.exp(-dt * ZONE_K)
          zYaw -= zYaw * kz
          zPitch -= zPitch * kz
        }
        let p = getPref()
        // 视线避墙：环绕视线方向 = 吊臂反向 = (−sin p, −cos p)，与 viewStep 的视线口径同一个角；偏航量同加到首选吊臂角上
        if (p !== null) p += viewStep(dt, ex, ey, ez, p, viewM)
        // 俯拍让位（只管 ORBIT_TRAIL）：轮测首选方位上常规俯角 / 让位俯角两档臂长，定目标俯角
        let divePitch = ORBIT_PITCH
        if (diveOn && p !== null && prefTrail && player.rideArm && !walking) {
          // dt ≤ 0 帧只读已测缓存，不查壳、不翻轮次
          if (dt > 0) {
            if (diveTurn === 0) diveBase = boomReach(ex, ey, ez, p, ORBIT_PITCH, orbitM)
            else diveLow = boomReach(ex, ey, ez, p, DIVE_PITCH, orbitM + DIVE_HEAD_M)
            diveTurn ^= 1
          }
          if (diveBase < DIVE_BLOCK_K * orbitM && diveLow >= orbitM + DIVE_HEAD_M - DIVE_SLACK_M) divePitch = DIVE_PITCH
        }
        if (p !== null) {
          if (hasLast && (Math.abs(wrap(player.yaw - lastYaw)) > 1e-5 || Math.abs(player.pitch - lastPitch) > 1e-5)) {
            touched = true
            returning = false
            idle = 0
          } else {
            idle += dt
          }
          const delta = wrap(p - player.yaw)
          if (!touched) {
            player.yaw += delta * (1 - Math.exp(-dt * ORBIT_FOLLOW_K))
            if (diveOn && prefTrail && !walking) player.pitch += (divePitch - player.pitch) * (1 - Math.exp(-dt * ORBIT_FOLLOW_K))
          } else {
            if (!returning && Math.abs(delta) > ORBIT_FREE_RAD && idle >= ORBIT_RETURN_IDLE_S - 1e-6) returning = true
            if (returning) {
              player.yaw += delta * (1 - Math.exp(-dt * ORBIT_RETURN_K))
              if (Math.abs(wrap(p - player.yaw)) < ORBIT_DONE_RAD) {
                touched = false
                returning = false
              }
            }
          }
          lastYaw = player.yaw
          lastPitch = player.pitch
          hasLast = true
        } else {
          // 没有首选角（项目没配 / 非离座段）：不跟、也不记拖拽；等首选角出现那帧从头判，不把旧角当成「刚拖过」
          touched = false
          returning = false
          idle = 0
          hasLast = false
        }
        const cp = Math.cos(player.pitch)
        const sp = Math.sin(player.pitch)
        const sy = Math.sin(player.yaw)
        const cy = Math.cos(player.yaw)
        // 吊臂方向 = 视线反向；撞壳就收到壳前（同跟拍 armReach + BoomSmoother）
        const bx = sy * cp
        const by = -sp
        const bz = cy * cp
        // 没注入 rideArm = 不查壳，臂长恒 orbitM（同改前）
        let reach = orbitM
        if (player.rideArm) {
          const want = walking ? Math.min(orbitM, WALK_ORBIT_M) : orbitM
          const q = arm
          q.lx = ex
          q.ly = ey
          q.lz = ez
          q.bx = bx
          q.by = by
          q.bz = bz
          // 查到现臂长为止：离座把臂从 orbitM 收到 3.2 m 的途中，3.2 m 外那段也要有挡区（相机在壳里就当帧退出）
          q.boom = snapBoom ? want : Math.max(want, boom.value)
          q.feetY = walking ? feet + MLD_PARK_Y : ey
          q.rx = cy
          q.ry = 0
          q.rz = -sy
          q.ux = sy * sp
          q.uy = cp
          q.uz = cy * sp
          const hit = player.rideArm(q, armHit, walking)
          const lim = Math.min(want, hit.reach)
          // dt = 0 帧（flow-session.update(0)）不推进平滑：BoomSmoother.step 遇 dt ≤ 0 会当帧 snap，收臂途中会一步到位
          reach = snapBoom ? boom.snap(lim) : dt > 0 ? boom.step(lim, hit.zones, hit.nz, dt, hit.by !== 0 && hit.reach < want + 1e-4) : boom.value
          snapBoom = false
        }
        toP.set(ex + bx * reach, ey + by * reach, ez + bz * reach)
        euler.set(player.pitch, player.yaw, 0)
        if (dbg) dbg[3] = reach
      }
      if (dbg) {
        dbg[0] = ex
        dbg[1] = ey
        dbg[2] = ez
        dbg[4] = eff === 'first' ? 0 : 1
        dbg[5] = viewOff
      }
      // 下限只管环绕（第一视角 = 人眼，站着 / 坐着都高于台面）：地形口径；离座走线上再加脚下台面 + 余量（甲板高于地形时地形下限管不到）
      let floor = -Infinity
      if (eff === 'orbit') {
        floor = player.cameraFloor(toP.x, toP.z)
        if (walking) floor = Math.max(floor, (feet as number) + MLD_PARK_Y + CAM_GROUND_M)
      }
      if (toP.y < floor) {
        // 抬高后仍盯住座位眼位（仰视时贴地掠过）
        toP.y = floor
        toQ.setFromRotationMatrix(look.lookAt(toP, target.set(ex, ey, ez), camera.up))
      } else toQ.setFromEuler(euler)
      const toFov = eff === 'first' ? firstPersonFov(fov0, camera.aspect) : fov0
      if (u < 1) {
        u = Math.min(1, u + dt / BLEND_S)
        const k = ease(u)
        camera.position.lerpVectors(fromP, toP, k)
        camera.quaternion.slerpQuaternions(fromQ, toQ, k)
        setFov(fromFov + (toFov - fromFov) * k)
      } else {
        camera.position.copy(toP)
        camera.quaternion.copy(toQ)
        setFov(toFov)
      }
      camera.updateMatrixWorld()
    },
    post(dt) {
      if (active || outU >= 1 || !(dt >= 0 && dt < Infinity)) return
      outU = Math.min(1, outU + dt / BLEND_S)
      const k = ease(outU)
      toP.copy(camera.position)
      toQ.copy(camera.quaternion)
      camera.position.lerpVectors(fromP, toP, k)
      camera.quaternion.slerpQuaternions(fromQ, toQ, k)
      setFov(fromFov + (fov0 - fromFov) * k)
      camera.updateMatrixWorld()
    },
  }
}
