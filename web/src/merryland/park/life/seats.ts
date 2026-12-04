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

/** 返回 false = 这一帧没有有效座位（相机退回解析路线）。 */
export type SeatFn = (t: number, seat: THREE.Vector3, fwd: THREE.Vector3) => boolean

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
