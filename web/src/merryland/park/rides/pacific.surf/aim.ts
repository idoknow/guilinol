/**
 * 飞艇冲浪拾珠机位的视线修正（12-05 回港急弯看水）。
 *
 * 原视线（seat.ts）取船往后 1.2–5.2 s 所在点的平均方向。落水后左钩弯和回港急弯里，这个方向会越过弯心对着岸：
 * 视线中心前方 10 m 落在岸上。本模块按水道离线排一张「偏航修正表」D(u)（相位 u → 弧度），座位函数在原方向上
 * 再转 D(u)。表外与 D = 0 处走原代码，直道和池里 S 弯手感逐位不变。
 *
 * 排表（纯数学，同一水道每次结果一样）：
 * 1. 按 runtime 同样的取法算原视线，再照座位 0.13 s 低通 + ride-camera 第一视角 1 − e^(−4dt) 缓动，得到原相机偏航 b(u)。
 * 2. 从火山顶（FROM）到回港，在偏航网格上做动态规划，求相机偏航 c(u)：
 *    - 每步最多转一格，网格 = RATE × 每步乘坐秒，相机偏航角速度不超过 RATE（85°/s，对外上限 90°/s）。
 *    - 代价 = 偏离原相机的平方 + 视线中心前方 REACH 米落岸的重罚 + 左右 MARGIN 以内贴岸的轻罚（留余量给缓动）。
 *    起点 c = b。得到的是不超速、尽量少看岸、其余尽量贴原相机的一条。
 * 3. 零相位滑动平均磨掉网格台阶（不增加角速度）。Δ = c − b 提前 LEAD（两级缓动的总滞后）写进表，
 *    缓动后的相机正好落在 c 上。
 *
 * 做不到的一小段：回港急弯是贴东岸的右回头弯（顶点离东岸约 6 m），视线从北转到南必须扫过东面约 95° 的岸。
 * 按角速度上限扫过去约 1.3 s，这段视线中心前方 10 m 在岸上；落水后其余全程在水里。
 * 俯冲那半秒俯角约 −57°，同样的偏航在画面里只扫 cos(俯角) ≈ 0.55 倍，所以上限按「偏航角速度 × cos 俯角」算。
 */
import * as THREE from 'three'
import { isWater } from '../../../collision.ts'

type PoseFn = (u: number, out: THREE.Matrix4) => void

const D2R = Math.PI / 180

/** 修正表参数：相位口径与 boats.ts SURF_CYCLE 一致（u 单位为水道秒）。 */
export const AIM = {
  /** 从火山顶俯冲起点开始规划（此前在链条坡上，视线前方本来就是火山 / 码头）。 */
  from: 28,
  /** 表步长（相位秒）。 */
  du: 0.05,
  /** 视线中心前方取点距离（米）。 */
  reach: 10,
  /** 排表用的相机偏航角速度（弧度 / 乘坐秒）：85°/s，给缓动误差留 5°/s，对外上限 AIM_RATE_CAP。 */
  rate: 85 * D2R,
  /** 偏离原相机的代价尺度（弧度）：偏 DEV 记 1 分。 */
  dev: 15 * D2R,
  /** 视线中心落岸一步记分。 */
  land: 50,
  /** 视线左右 MARGIN 以内有岸：轻罚（land × MARGIN_W）。 */
  margin: 8 * D2R,
  marginW: 0.3,
  /** 网格最多偏离原相机。 */
  span: 135 * D2R,
  /** 平滑半窗（步）。 */
  smooth: 6,
  /** 座位低通 0.13 s + ride-camera 第一视角 1/4 s。 */
  seatTau: 0.13,
  camK: 4,
  /** 原相机缓动预热起点（相位秒）。 */
  warm: 20,
  /** 水域取样栅格（米）。 */
  cell: 0.5,
} as const

/** 对外承诺的相机水平转速上限（弧度 / 乘坐秒）：偏航角速度 × cos(俯角)，即画面里水平横扫的快慢。 */
export const AIM_RATE_CAP = 90 * D2R

export interface AimTable {
  /** 表首相位（= FROM − 提前量）与步长。 */
  readonly u0: number
  readonly du: number
  /** 偏航修正（弧度，atan2(x, z) 增大为正）。 */
  readonly d: Float32Array
  /** 规划出的相机偏航 c 与原相机 b（未卷绕，弧度），从 FROM 起，供测试和探针。 */
  readonly cam: Float32Array
  readonly base: Float32Array
  readonly from: number
}

/**
 * 原视线水平方向（与 seat.ts 逐位同法，船心线、无偏航）：眼 → 往后几个时刻船所在点的单位向量之和；都太近就用船向。
 */
export function nominalYaw(pose: PoseFn, eyeLocal: THREE.Vector3, ahead: readonly number[], phasePerSec: number, end: number, u: number, M: THREE.Matrix4, A: THREE.Matrix4, eye: THREE.Vector3): number {
  pose(u, M)
  eye.copy(eyeLocal).applyMatrix4(M)
  let hx = 0
  let hz = 0
  for (const L of ahead) {
    pose(Math.min(u + L * phasePerSec, end), A)
    const dx = A.elements[12] - eye.x
    const dz = A.elements[14] - eye.z
    const l = Math.hypot(dx, dz)
    if (l > 1) {
      hx += dx / l
      hz += dz / l
    }
  }
  if (hx * hx + hz * hz < 1e-4) {
    hx = M.elements[8]
    hz = M.elements[10]
  }
  return Math.atan2(hx, hz)
}

/**
 * 排修正表。pose = 0 号船水道位姿（相位 → 矩阵，不含偏航）；eyeLocal = 拾珠机位（船局部）；ahead = 原取向的超前时刻（乘坐秒）；
 * secPerPhase = 乘坐秒 / 相位秒；cycle = 一圈相位（回港终点）。wet 可换（测试用）。
 */
export function planAim(pose: PoseFn, eyeLocal: THREE.Vector3, ahead: readonly number[], secPerPhase: number, cycle: number, wet: (x: number, z: number) => boolean = isWater): AimTable {
  const du = AIM.du
  const end = cycle - 0.002
  const M = new THREE.Matrix4()
  const A = new THREE.Matrix4()
  const eye = new THREE.Vector3()
  // 1. 原视线与原相机：从 warm 起按乘坐秒模拟两级缓动（每表步分 2 子步）
  const iw = Math.round(AIM.warm / du)
  const n = Math.round(cycle / du) + 1
  const ex = new Float64Array(n)
  const ez = new Float64Array(n)
  const b = new Float64Array(n)
  const dt = (du * secPerPhase) / 2
  const aSeat = 1 - Math.exp(-dt / AIM.seatTau)
  const aCam = 1 - Math.exp(-dt * AIM.camK)
  let sx = 0
  let sz = 1
  let cx = 0
  let cz = 1
  let prev = 0
  for (let i = iw; i < n; i++) {
    const u = Math.min(i * du, end)
    const y = nominalYaw(pose, eyeLocal, ahead, 1 / secPerPhase, end, u, M, A, eye)
    ex[i] = eye.x
    ez[i] = eye.z
    const tx = Math.sin(y)
    const tz = Math.cos(y)
    for (let k = 0; k < 2; k++) {
      if (i === iw && k === 0) {
        sx = cx = tx
        sz = cz = tz
        continue
      }
      sx += (tx - sx) * aSeat
      sz += (tz - sz) * aSeat
      let l = Math.hypot(sx, sz) || 1
      sx /= l
      sz /= l
      cx += (sx - cx) * aCam
      cz += (sz - cz) * aCam
      l = Math.hypot(cx, cz) || 1
      cx /= l
      cz /= l
    }
    const yc = Math.atan2(cx, cz)
    b[i] = i === iw ? yc : prev + Math.atan2(Math.sin(yc - prev), Math.cos(yc - prev))
    prev = b[i]
  }
  // 水域：0.5 m 栅格按需取样（同一格只问一次 isWater）
  const memo = new Map<number, boolean>()
  const water = (x: number, z: number) => {
    const gx = Math.round(x / AIM.cell)
    const gz = Math.round(z / AIM.cell)
    const key = (gx + 4096) * 8192 + (gz + 4096)
    let w = memo.get(key)
    if (w === undefined) {
      w = wet(gx * AIM.cell, gz * AIM.cell)
      memo.set(key, w)
    }
    return w
  }
  const seeWater = (i: number, y: number) => water(ex[i] + Math.sin(y) * AIM.reach, ez[i] + Math.cos(y) * AIM.reach)
  // 2. 动态规划：绝对偏航网格 g = RATE × 每步乘坐秒，每步最多走一格（相机偏航角速度 ≤ RATE）；起点 = 原相机
  const i0 = Math.round(AIM.from / du)
  const steps = n - i0
  const g = AIM.rate * du * secPerPhase
  let lo = Infinity
  let hi = -Infinity
  for (let i = i0; i < n; i++) {
    lo = Math.min(lo, b[i])
    hi = Math.max(hi, b[i])
  }
  const kLo = Math.ceil((b[i0] - lo + AIM.span) / g)
  const y0 = b[i0] - kLo * g
  const K = kLo + Math.ceil((hi + AIM.span - b[i0]) / g) + 1
  let cost = new Float64Array(K).fill(Infinity)
  let next = new Float64Array(K)
  const from = new Int16Array(steps * K)
  cost[kLo] = 0
  for (let s = 1; s < steps; s++) {
    const i = i0 + s
    next.fill(Infinity)
    for (let k = 0; k < K; k++) {
      const y = y0 + k * g
      const off = y - b[i]
      if (Math.abs(off) > AIM.span) continue
      let best = Infinity
      let bk = -1
      for (let kk = Math.max(0, k - 1); kk <= Math.min(K - 1, k + 1); kk++) {
        if (cost[kk] < best) {
          best = cost[kk]
          bk = kk
        }
      }
      if (bk < 0) continue
      const q = off / AIM.dev
      let c = best + q * q
      if (!seeWater(i, y)) c += AIM.land
      else if (AIM.marginW > 0 && (!seeWater(i, y - AIM.margin) || !seeWater(i, y + AIM.margin))) c += AIM.land * AIM.marginW
      next[k] = c
      from[s * K + k] = bk
    }
    const t = cost
    cost = next
    next = t
  }
  let kb = 0
  for (let k = 1; k < K; k++) if (cost[k] < cost[kb]) kb = k
  const c = new Float64Array(steps)
  for (let s = steps - 1; s >= 0; s--) {
    c[s] = y0 + kb * g
    if (s) kb = from[s * K + kb]
  }
  // 3. 零相位滑动平均磨掉网格台阶（窗内平均不增加角速度）；修正量 Δ = c − b
  const delta = new Float64Array(steps)
  const cs = new Float32Array(steps)
  const bs = new Float32Array(steps)
  for (let s = 0; s < steps; s++) {
    let acc = 0
    for (let j = -AIM.smooth; j <= AIM.smooth; j++) acc += c[Math.min(steps - 1, Math.max(0, s + j))]
    cs[s] = acc / (2 * AIM.smooth + 1)
    bs[s] = b[i0 + s]
    delta[s] = cs[s] - b[i0 + s]
  }
  const lead = (AIM.seatTau + 1 / AIM.camK) / secPerPhase
  const u0 = AIM.from - lead
  const m = Math.round((cycle - u0) / du) + 1
  const d = new Float32Array(m)
  for (let j = 0; j < m; j++) {
    const f = (u0 + j * du + lead - AIM.from) / du
    const s = Math.min(steps - 1, Math.max(0, Math.floor(f)))
    const k = Math.min(1, Math.max(0, f - s))
    d[j] = delta[s] * (1 - k) + delta[Math.min(steps - 1, s + 1)] * k
  }
  return { u0, du, d, cam: cs, base: bs, from: AIM.from }
}

/** 查表（线性插值）；表外 0。 */
export function aimAt(tab: AimTable, u: number): number {
  const f = (u - tab.u0) / tab.du
  if (!(f >= 0)) return 0
  const n = tab.d.length
  if (f >= n - 1) return tab.d[n - 1]
  const i = Math.floor(f)
  const k = f - i
  return tab.d[i] * (1 - k) + tab.d[i + 1] * k
}
