/**
 * 飞艇冲浪 V2 拾珠航线：沿真实水道位姿（seat.ts surfLive.pose，0 号船、不含偏航）从落水点采样到回港，
 * 逐点算出船心左右可偏上限与珍珠可放上限，交给 haul.ts 纯逻辑。
 *
 * 口径（与片区 boats.ts surfRide 对齐，单测 route.test.mjs 用真实水道核对）：
 * - 相位 U_SPLASH = T4（30.4 s）时船在白槽尾 K9，航程弧长从这里记 0。白槽到 K9 + 1 m，再让半个船长才许偏。
 * - 击水池里按水域给：船舷离岸留 0.3 m，内弯不超过 0.6 × 转弯半径，最多 LAT_MAX。
 * - 导流槽 K12 → K17 + 2 两侧有木栏（±1.35 m，桌面画、两档同规则）：船心只许 ±0.25 m，珠子贴栏放。
 * - 木栏尾前 4 m 收拢到 0，进码头不偏。上限沿弧长按 0.4 m/m 限斜率，不会突然把船推回。
 */
import * as THREE from 'three'
import { isWater } from '../../../collision.ts'
import { WATER_Y } from '../../terrain.ts'
import { HULL_HL, HULL_HW, PEARL_R, type Route } from './haul.ts'

export const U_SPLASH = 30.4
export const U_END = 60
export const TROUGH_S = 1.0 + HULL_HL + 0.3
/** 导流槽木栏的弧长段（K12 − K9、K17 + 2 − K9）。 */
export const RAIL_S: readonly [number, number] = [14.3, 45.7]
export const RAIL_IN = 1.27
export const LAT_MAX = 2.2
/** 水门离木栏尾。 */
export const ARCH_BACK = 7
const ROOM_MAX = 4.5
const SLOPE = 0.4

export function buildRoute(pose: (u: number, out: THREE.Matrix4) => void, du = 0.05): Route {
  const M = new THREE.Matrix4()
  const s: number[] = []
  const u: number[] = []
  const x: number[] = []
  const y: number[] = []
  const z: number[] = []
  const rx: number[] = []
  const rz: number[] = []
  const roomL: number[] = []
  const roomR: number[] = []
  const yaw: number[] = []
  let acc = 0
  const room = (px: number, pz: number, dx: number, dz: number) => {
    let d = 0
    while (d + 0.1 <= ROOM_MAX && isWater(px + dx * (d + 0.1), pz + dz * (d + 0.1))) d += 0.1
    return d
  }
  const steps = Math.round((U_END - U_SPLASH) / du)
  for (let i = 0; i <= steps; i++) {
    const uu = U_SPLASH + i * du
    pose(uu, M)
    const e = M.elements
    const px = e[12]
    const pz = e[14]
    let fx = e[8]
    let fz = e[10]
    const fl = Math.hypot(fx, fz) || 1
    fx /= fl
    fz /= fl
    if (i) acc += Math.hypot(px - x[i - 1], pz - z[i - 1])
    s.push(acc)
    u.push(uu)
    x.push(px)
    y.push(e[13])
    z.push(pz)
    rx.push(-fz)
    rz.push(fx)
    yaw.push(Math.atan2(fx, fz))
    roomR.push(room(px, pz, -fz, fx))
    roomL.push(room(px, pz, fz, -fx))
  }
  const n = s.length
  const capL = new Array<number>(n).fill(0)
  const capR = new Array<number>(n).fill(0)
  const edgeL = new Array<number>(n).fill(0)
  const edgeR = new Array<number>(n).fill(0)
  for (let i = 0; i < n; i++) {
    const si = s[i]
    let cl = Math.min(LAT_MAX, Math.max(0, roomL[i] - HULL_HW - 0.3))
    let cr = Math.min(LAT_MAX, Math.max(0, roomR[i] - HULL_HW - 0.3))
    let el = Math.max(0, roomL[i] - PEARL_R - 0.25)
    let er = Math.max(0, roomR[i] - PEARL_R - 0.25)
    // 内弯：偏量不超过转弯半径的 0.6（右弯 = 航向角减小）
    const a = Math.max(0, i - 6)
    const b = Math.min(n - 1, i + 6)
    const ds = s[b] - s[a]
    if (ds > 0.5) {
      const turn = Math.atan2(Math.sin(yaw[b] - yaw[a]), Math.cos(yaw[b] - yaw[a])) / ds
      if (Math.abs(turn) > 1e-3) {
        const lim = 0.6 / Math.abs(turn)
        // 航向角 atan2(fx, fz) 增大 = 向左转（俯视 +x 东、+z 南时为逆时针），内侧是左舷
        if (turn > 0) cl = Math.min(cl, lim)
        else cr = Math.min(cr, lim)
      }
    }
    if (si >= RAIL_S[0] - 1) {
      const c = RAIL_IN - HULL_HW - 0.02
      const ed = RAIL_IN - PEARL_R - 0.01
      cl = Math.min(cl, c)
      cr = Math.min(cr, c)
      el = Math.min(el, ed)
      er = Math.min(er, ed)
    }
    const k = si < TROUGH_S ? 0 : Math.min(1, Math.max(0, (RAIL_S[1] - si) / 4))
    capL[i] = cl * k
    capR[i] = cr * k
    edgeL[i] = el
    edgeR[i] = er
  }
  // 限斜率：上限沿弧长每米最多变 SLOPE（前后各扫一遍取小）
  for (const c of [capL, capR]) {
    for (let i = 1; i < n; i++) c[i] = Math.min(c[i], c[i - 1] + SLOPE * (s[i] - s[i - 1]))
    for (let i = n - 2; i >= 0; i--) c[i] = Math.min(c[i], c[i + 1] + SLOPE * (s[i + 1] - s[i]))
  }
  return { s, u, capL, capR, edgeL, edgeR, x, y, z, rx, rz, arch: RAIL_S[1] - ARCH_BACK }
}

/** 水面高（珍珠浮在这上面）。 */
export const PEARL_Y = WATER_Y + 0.06
