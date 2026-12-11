import { Matrix4, Vector3 } from 'three'
import { MLD_CRUISE_BOAT as berth, MLD_CRUISE_DECK_Y } from '../../../contract.ts'
import { WATER_Y } from '../../terrain.ts'
import type { SeatFn } from '../../life/seats.ts'
import flow from './flow.ts'
import { seatLookYaw, seatXZ } from './crew.ts'

// 泊位切线上的两条直航段，由半径 26 m 的南、北回转弧连接。船体无侧倾。
const dock = new Vector3(berth.x, WATER_Y, berth.z)
const forward = new Vector3(Math.sin(berth.yaw), 0, Math.cos(berth.yaw))
const right = new Vector3(forward.z, 0, -forward.x)
const straight = 35
const radius = 26
const arc = Math.PI * radius
const circumference = 4 * straight + 2 * arc
const point = new Vector3()

export function boatMatrix(rideT: number, out: Matrix4): Matrix4 {
  const u = Math.min(1, Math.max(0, (rideT - 6) / 27))
  if (u === 0 || u === 1) return out.makeRotationY(berth.yaw).setPosition(dock)
  const ramp = 0.12
  const progress = u < ramp ? (u * u) / (2 * ramp) : u > 1 - ramp ? 1 - ramp - (1 - u) ** 2 / (2 * ramp) : u - ramp / 2
  const distance = (circumference * progress) / (1 - ramp)
  let across = 0
  let along = distance
  let turn = 0
  if (distance >= 3 * straight + 2 * arc) {
    along = distance - circumference
  } else if (distance >= 3 * straight + arc) {
    turn = Math.PI + (distance - 3 * straight - arc) / radius
    across = radius * (1 - Math.cos(turn))
    along = -straight + radius * Math.sin(turn)
  } else if (distance >= straight + arc) {
    turn = Math.PI
    across = 2 * radius
    along = straight - (distance - straight - arc)
  } else if (distance >= straight) {
    turn = (distance - straight) / radius
    across = radius * (1 - Math.cos(turn))
    along = straight + radius * Math.sin(turn)
  }
  point.copy(dock).addScaledVector(forward, along).addScaledVector(right, across)
  return out.makeRotationY(berth.yaw + turn).setPosition(point)
}

/** 航行归一化瞬时速度（0 = 停泊，1 = 巡航满速），供水波尾迹、垂幔风动与水声底噪同步。 */
export function boatSpeed01(rideT: number): number {
  const u = (rideT - 6) / 27
  if (u <= 0 || u >= 1) return 0
  const ramp = 0.12
  if (u < ramp) return u / ramp
  if (u > 1 - ramp) return (1 - u) / ramp
  return 1
}

/** 三幕航程节拍标签。 */
export function boatAct(rideT: number): { readonly id: 0 | 1 | 2 | 3; readonly label: string } {
  if (rideT < 6) return { id: 0, label: '登舟 · 入座启航' }
  if (rideT < 16.0) return { id: 1, label: '启航 · 荷灯迎宾' }
  if (rideT < 22.5) return { id: 2, label: '湖心 · 影落星河' }
  return { id: 3, label: '归舟 · 桂雨清辉' }
}

/** 座位眼位（船体局部）：x / z 见 crew.ts seatXZ（舱 × 8 + 凳 × 2 + 座）。 */
export function seatLocal(slot: number, out: Vector3): Vector3 {
  const [x, z] = seatXZ(slot)
  return out.set(x, 0.82 * berth.scale + 1.18, z)
}

const berthMatrix = boatMatrix(0, new Matrix4())
const pose = new Matrix4()
const onDeck = (p: readonly number[]) => new Vector3(p[0], MLD_CRUISE_DECK_Y + 1.6, p[1])
const load = onDeck(flow.load!)
const unload = onDeck(flow.unload!)
const gate = new Vector3(-berth.pierLz, MLD_CRUISE_DECK_Y + 1.6 - WATER_Y, 0).applyMatrix4(berthMatrix)
const door = new Vector3(-berth.hd, 2.65, 0).applyMatrix4(berthMatrix)
const aisle = new Vector3(0, 2.65, 0).applyMatrix4(berthMatrix)
const row = new Vector3()
const foot = new Vector3()
const end = new Vector3()

// 登船经过中舱侧门和纵向通道；返程逆向走回下客点。
function board(u: number, pier: Vector3, out: Vector3) {
  const points = [pier, gate, door, aisle, row, foot, end]
  let total = 0
  for (let i = 1; i < points.length; i++) total += points[i]!.distanceTo(points[i - 1]!)
  let d = total * Math.min(1, Math.max(0, u))
  for (let i = 1; i < points.length; i++) {
    const length = points[i]!.distanceTo(points[i - 1]!)
    if (d <= length && length > 0) return out.lerpVectors(points[i - 1]!, points[i]!, d / length)
    d -= length
  }
  return out.copy(end)
}

export function cruiseSession() {
  let start = -Infinity
  let clockSlot = -1
  return {
    elapsed: (t: number) => t - start,
    reset() {
      start = -Infinity
      clockSlot = -1
    },
    seat: ((t, out, fwd, ctx) => {
      const slot = ctx?.slot ?? 0
      if (ctx?.stage === 'ride') {
        if (clockSlot < 0 || t < start || t - start > 40.5) clockSlot = slot
        // 首位乘客校准班次时钟。同船其他座位异步读数时亦沿用此班船位。
        if (slot === clockSlot) start = t - ctx.rideT
      } else if (ctx?.stage === 'landed' && slot === clockSlot) {
        start = -Infinity
        clockSlot = -1
      }
      const rt = Math.min(40, Math.max(0, t - start))
      boatMatrix(rt, pose)
      // 靠窗座视线往船内偏（crew.seatLookYaw，V2-CAMFIX 第二段 A）：船头口径 +z 绕 y 转 lookYaw
      const look = seatLookYaw(ctx?.slot ?? 0)
      fwd.set(Math.sin(look), 0, Math.cos(look)).transformDirection(pose)
      seatLocal(ctx?.slot ?? 0, end)
      if (!ctx) out.copy(end).applyMatrix4(pose)
      else if (ctx.stage === 'landed') out.copy(unload)
      else if (ctx?.stage === 'seating') out.copy(load)
      else if (rt < 6 || rt > 33) {
        row.set(0, 2.65, end.z + 0.68).applyMatrix4(berthMatrix)
        foot.set(end.x, 2.65, end.z + 0.68).applyMatrix4(berthMatrix)
        end.applyMatrix4(berthMatrix)
        board(rt < 6 ? rt / 6 : (40 - rt) / 7, rt < 6 ? load : unload, out)
      } else out.copy(end).applyMatrix4(pose)
      return true
    }) satisfies SeatFn,
  }
}
