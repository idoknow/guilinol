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
