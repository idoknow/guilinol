import * as THREE from 'three'
import type { SeatFn } from '../../life/seats.ts'

type Point = readonly [number, number, number]
export const WATER_CAPACITY = 20
export const RIDE_SECONDS = 40

/** 槽面和乘客共用同一档折线，低模弦线内侧也不会悬空。 */
export function blueSlide(mobile: boolean): Point[] {
  const n = mobile ? 16 : 24
  const points: Point[] = Array.from({ length: n + 1 }, (_, i) => {
    const u = i / n
    const a = -Math.PI / 2 + 2.5 * Math.PI * u
    return [6.2 * Math.sin(a), 9.2 - 8.6 * u, -2 + 6.2 * Math.cos(a)]
  })
  points.push([2, 0.45, 4.2])
  return points
}

/** 明黄滑道折线：与 lands/dream/rides.ts 的 GOLD_PTS 完全同源（槽面几何用同一档弦线）。 */
export function goldSlide(mobile: boolean): Point[] {
  const r = 7.6
  const a0 = Math.PI * 5 / 4
  const a1 = Math.PI / 4
  const y0 = 6.2
  const y1 = 0.6
  const CZ = -2
  const n = mobile ? 9 : 14
  const points: Point[] = Array.from({ length: n + 1 }, (_, i) => {
    const u = i / n
    const a = a0 + (a1 - a0) * u
    return [Math.sin(a) * r, y0 + (y1 - y0) * u, CZ + Math.cos(a) * r]
  })
  points.push([3.6, 0.45, 5.1])
  return points
}

export interface WaterSurfHelm {
  /** 仅在玩家主动激活冲浪玩法时为 true；单测/NPC 默认 false，保证基准断言 100% 不变。 */
  active: boolean
  /** 玩家在宝蓝滑道内的横向压弯偏移（米，∈ [-0.46, 0.46]）。 */
  lat: number
  /** 当前视觉侧倾角（弧度）。 */
  roll: number
  /** 涡流喷射强度 0..1。 */
  boost: number
  /** 最近一帧玩家本体的实时读取反馈（供坐骑网格、粒子、音频同步使用）。 */
  readonly live: {
    inRide: boolean
    onSlide: boolean
    routeT: number
    slideU: number
    worldPos: THREE.Vector3
    worldFwd: THREE.Vector3
    worldRight: THREE.Vector3
  }
}

/** 滑道动态冲浪桥（参考 pacific.surf 的 surfHelm）：active 为假时座位输出与 V1 逐位一致。 */
export const waterSurfHelm: WaterSurfHelm = {
  active: false,
  lat: 0,
  roll: 0,
  boost: 0,
  live: {
    inRide: false,
    onSlide: false,
    routeT: 0,
    slideU: 0,
    worldPos: new THREE.Vector3(),
    worldFwd: new THREE.Vector3(0, 0, -1),
    worldRight: new THREE.Vector3(1, 0, 0),
  },
}

/** V2-RIDEPAX NPC 坐姿段（游览秒）：入槽前半步坐下，落水起身（leg 33）站起。 */
export const NPC_SIT_FROM = 23
export const NPC_SIT_TO = 33
/** NPC 站姿眼高（局部系，地面 = 0）。 */
const NPC_STAND_EYE = 1.6

/** 折线各腿按弧长分配时间；首尾沿西栏内侧排成两列，避开操作亭。 */
export function waterSeat(site: THREE.Matrix4, mobile: boolean): SeatFn {
  const points: THREE.Vector3[] = []
  const times: number[] = []
  function leg(end: number, path: readonly Point[]) {
    const start = times.at(-1) ?? 0
    const origin = points.length
    let length = 0
    for (const p of path) {
      const v = new THREE.Vector3(...p)
      if (points.length) length += v.distanceTo(points[points.length - 1])
      points.push(v)
      times.push(length)
    }
    for (let i = origin; i < times.length; i++) times[i] = start + (end - start) * times[i] / length
  }
  leg(7, [[-9.8, 1.6, 0], [-9.8, 1.6, -10.6]])
  leg(15, [[-9.6, 1.6, -10.6], [-0.6, 10.6, -10.6]])
  leg(22, [[0.5, 10.6, -10.2], [0.5, 10.6, -5.9], [-1.2, 10.6, -4.6], [-3.9, 10.6, -2], [-5.6, 10.6, -2]])
  const slide = blueSlide(mobile).map(([x, y, z]): Point => [x, y + 0.95, z])
  leg(23.5, [slide[0]])
  leg(31.5, slide.slice(1))
  leg(33, [[2.7, 0.9, 4.6]])
  leg(39, [[2.5, 1.45, 6.8], [-3.4, 1.6, 7.6], [-9.8, 1.6, 8.2]])
  leg(46, [[-9.8, 1.6, 0.8]])

  function at(t: number, out: THREE.Vector3) {
    if (t > 23.5 && t < 31.5) {
      const u = (t - 23.5) / 8
      t = 23.5 + 8 * u * (0.7 + 0.3 * u)
    }
    // 逐段找（不建闭包：NPC 每帧多读几次，零分配）
    let i = 0
    while (i < times.length && times[i] < t) i++
    if (i >= times.length) return out.copy(points[points.length - 1])
    if (i === 0) return out.copy(points[0])
    return out.lerpVectors(points[i - 1], points[i], (t - times[i - 1]) / (times[i] - times[i - 1]))
  }
  const behind = new THREE.Vector3()
  const right = new THREE.Vector3()
  const legacy = new WeakMap<THREE.Vector3, { start: number; last: number }>()
  return (clock, eye, fwd, ctx) => {
    let elapsed: number
    if (ctx) {
      elapsed = ctx.stage === 'landed' ? RIDE_SECONDS : ctx.rideT
    } else {
      // 老入口没有阶段信息；输出向量属于该乘客，停读或时钟回拨即重新上座。
      let trip = legacy.get(eye)
      if (!trip || clock < trip.last || clock - trip.last > 0.75) {
        trip = { start: clock, last: clock }
        legacy.set(eye, trip)
      }
      trip.last = clock
      elapsed = clock - trip.start
    }
    const slot = (ctx?.slot ?? 0) % WATER_CAPACITY
    const u = Math.max(0, Math.min(1, elapsed / RIDE_SECONDS))
    const t = 6 * slot / (WATER_CAPACITY - 1) + RIDE_SECONDS * u
    at(t, eye)
    // 岸边两列错身，进楼梯和滑槽前收为单列。
    const bank = Math.min(1, Math.max(0, 7 - t, t - 39))
    eye.x += (slot % 2 ? 0.24 : -0.24) * bank
    if (ctx?.npc) {
      // V2-RIDEPAX NPC：滑槽里到落水起身前坐着滑（眼位 = 槽面 + 0.95，坐姿臀底贴槽面）；其余步行，站姿脚底不低于池岸地面（落水后眼位 0.9 m 是镜头蹲水里的高度，人照站在岸面走出）
      if (t > NPC_SIT_FROM && t < NPC_SIT_TO) ctx.pose = 'sit'
      else eye.y = Math.max(eye.y, NPC_STAND_EYE)
    }
    at(t + 0.4, fwd).sub(at(t - 0.4, behind))
    fwd.y *= 0.45
    if (ctx && !ctx.npc) {
      const onSlide = t >= 23.5 && t <= 31.5
      const slideU = onSlide ? (t - 23.5) / 8 : t < 23.5 ? 0 : 1
      right.set(fwd.z, 0, -fwd.x)
      if (right.lengthSq() < 1e-12) right.set(1, 0, 0)
      else right.normalize()
      if (waterSurfHelm.active && onSlide) {
        const env = Math.min(1, (t - 23.5) / 0.45, (31.5 - t) / 0.45)
        const lat = waterSurfHelm.lat * env
        eye.addScaledVector(right, lat)
        // U 型槽：压上左右槽壁时真实抬升；涡流冲刺微伏。
        eye.y += 0.16 * (lat * lat) / (0.46 * 0.46)
        eye.y -= 0.05 * waterSurfHelm.boost * env
      }
      eye.applyMatrix4(site)
      fwd.transformDirection(site)
      right.transformDirection(site)
      const live = waterSurfHelm.live
      live.inRide = ctx.stage === 'ride'
      live.onSlide = onSlide
      live.routeT = t
      live.slideU = slideU
      live.worldPos.copy(eye)
      live.worldFwd.copy(fwd)
      live.worldRight.copy(right)
    } else {
      eye.applyMatrix4(site)
      fwd.transformDirection(site)
    }
    return true
  }
}
