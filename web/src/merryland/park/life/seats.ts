/**
 * IDOK-644 第一视角座位登记：片区建造时为项目登记「真实座位」，乘坐相机坐在模型上的那个位子里随它动。
 * 没登记的项目：大设施走 RideLayer.seatOf（骨骼最远点），其余走 ride-session 的解析路线（兜底）。
 *
 * 坐标：seat 写园区 root 局部系（= 世界坐标减去 (0, MLD_PARK_Y, 0)），取的是乘客眼睛的位置（座面 + 约 0.75 m）。
 * 读 Object3D 时用 `obj.updateWorldMatrix(true, false)` + `seat.setFromMatrixPosition(...)` 后 `seat.y -= MLD_PARK_Y`。
 * fwd 写视线方向（不必归一化）；写 (0,0,0) = 让相机按座位速度自己找方向。
 * t = 园区动画时钟（atmo.uTime，和 b.animators / 骨骼相位同一时基）。
 */
import type * as THREE from 'three'
import type { SeatCtx } from '../play/ride-flow.ts'

export type { SeatCtx }

/**
 * 返回 false = 这一帧没有有效座位（相机退回解析路线）。
 * ctx（V1 乘坐流程，可不读）：stage = seating / ride / landed，rideT = 本趟已乘秒数，slot = 本批第几个座（0..capacity-1）。
 * 上下客不在同一处的项目（蹦极：塔脚上座、码头下座）按 ctx.stage === 'landed' 返回下客处座位，免得被拉回上客处。
 * ctx.npc / ctx.pose：见 SeatPose（V2-A 真人乘客）。
 */
export type SeatFn = (t: number, seat: THREE.Vector3, fwd: THREE.Vector3, ctx?: SeatCtx & SeatPose) => boolean

/**
 * V2-A 真人乘客：人群渲染替流程 NPC 读座（只在 ride 阶段，和玩家同一时钟、不同 slot）时附带的读写，可不理会。
 * - npc（读）：true = 这次是替 NPC 读。只有一份共用走位 / 计时状态（不按 slot 分）的回调，见到 npc 就别改状态，直接给活座位。
 * - pose（写）：这一帧乘客的身姿，默认 'sit'；还在走位（进场 / 散场）写 'walk'，站着乘（转盘站位）写 'stand'——
 *   这两种 seat 给的是站姿眼位（脚底 + SEAT_STAND_EYE_M）。
 */
export interface SeatPose {
  npc?: boolean
  pose?: 'sit' | 'stand' | 'walk'
}

const reg = new WeakMap<object, Map<string, SeatFn>>()

/** 登记项目座位（attractionId = AttractionSpec.id，例如 'china.carousel'）。同一项目后登记的覆盖先登记的。 */
export function registerSeat(b: object, attractionId: string, fn: SeatFn): void {
  let m = reg.get(b)
  if (!m) {
    m = new Map()
    reg.set(b, m)
  }
  m.set(attractionId, fn)
}

/** 总装取走本次构建登记的全部座位。 */
export function takeSeats(b: object): ReadonlyMap<string, SeatFn> {
  const m = reg.get(b) ?? new Map<string, SeatFn>()
  reg.delete(b)
  return m
}

/**
 * V2-A 场景乘客：不走排队流程、跟着设施演示动画走的固定人物（卡丁车绕圈车手、蹦极表演跳客）。
 * 人群渲染按同一套桂林OL模板 / LOD 画（life/crowd.ts drawScene），设施几何里不再烤积木人。
 * pose 写园区 root 局部系矩阵（同 seat 口径），返回 false = 这一帧不画：
 * - sit：矩阵原点 = 眼位，+z 列 = 视线（只取偏航 + 俯仰），画坐姿；
 * - 否则站姿：原点 = 脚底，+y 列 = 身体上方，任意朝向照搬（可倒挂），不晃步态。
 */
export interface SceneRider {
  /** 人数（k = 0..n-1）。 */
  readonly n: number
  readonly sit: boolean
  /** 外观种子：第 k 人外观 = 人群外观表 [hash(seed, k)]，同一设施每次进园同一批人。 */
  readonly seed: number
  /** 离视点超过这么远不画（米）；缺省 = 人群中圈半径。设施本身远处藏起 / 停更时一并设小。 */
  readonly maxM?: number
  pose(t: number, k: number, out: THREE.Matrix4): boolean
}

const sceneReg = new WeakMap<object, SceneRider[]>()

/** 登记场景乘客（片区建造时调用）。 */
export function registerSceneRiders(b: object, r: SceneRider): void {
  let l = sceneReg.get(b)
  if (!l) {
    l = []
    sceneReg.set(b, l)
  }
  l.push(r)
}

/** 总装取走本次构建登记的全部场景乘客。 */
export function takeSceneRiders(b: object): readonly SceneRider[] {
  const l = sceneReg.get(b) ?? []
  sceneReg.delete(b)
  return l
}

/** 第 k 个场景乘客的外观号（0..255，人群外观表下标）。 */
export function sceneLook(seed: number, k: number): number {
  let h = Math.imul((seed | 0) + 0x2f + k * 0x61c8, 0x9e3779b1) >>> 0
  h ^= h >>> 16
  return h & 255
}
