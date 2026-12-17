/**
 * 七彩溶洞的形状：一个标量场 f(x, y, z)，f < 0 是空气、f > 0 是岩石，|f| 约等于离洞壁的米数。
 * 网格化（mesh.ts）、走路碰撞、镜头防穿墙、光路撞墙都读这一个函数，所以看到的洞壁就是摸到的洞壁。
 * 地面单独是一张高度图 floorY，走路直接站在上面；洞壁与地面用平滑交并接成圆角墙脚。
 */
import {fbm3, vnoise2, vnoise3} from './noise'
import {AIR, ISLET, LAKE, TERRACE, WATER_Y, type AirPrim} from './layout'

const clamp01 = (t: number): number => Math.min(1, Math.max(0, t))
const smoothstep = (a: number, b: number, x: number): number => {
  const t = clamp01((x - a) / (b - a))
  return t * t * (3 - 2 * t)
}

function primDist(p: AirPrim, x: number, y: number, z: number): number {
  if (p.kind === 'capsule') {
    const [ax, ay, az] = p.a,
      [bx, by, bz] = p.b
    const px = x - ax,
      py = y - ay,
      pz = z - az
    const dx = bx - ax,
      dy = by - ay,
      dz = bz - az
    const h = clamp01((px * dx + py * dy + pz * dz) / (dx * dx + dy * dy + dz * dz))
    return Math.hypot(px - dx * h, py - dy * h, pz - dz * h) - p.r
  }
  const [cx, cy, cz] = p.c,
    [rx, ry, rz] = p.r
  const k = Math.hypot((x - cx) / rx, (y - cy) / ry, (z - cz) / rz)
  return (k - 1) * Math.min(rx, ry, rz)
}

/** 湖岸：不规则圆，< 0 在湖里 */
export function lakeDist(x: number, z: number): number {
  const n = vnoise2(x * 0.21 + 3.1, z * 0.21 - 7.7) * 1.3
  return Math.hypot(x - LAKE.c[0], (z - LAKE.c[1]) * 0.92) - LAKE.r + n
}

/** 边石坝坡的连续高度（未分级） */
function terraceRaw(x: number, z: number): number {
  // 坎线弯弯曲曲，像一圈圈花边：顺着 x 起伏 + 低频噪声
  const wav = Math.sin(x * 0.85 + z * 0.2) * 0.55 + vnoise2(x * 0.32 + 5.3, z * 0.32) * 1.5
  const t = smoothstep(12.5, 23, z + 0.25 * (x + 8) + wav)
  const mx = smoothstep(-18, -15, x) * smoothstep(1, -2, x)
  return TERRACE.top * t * mx
}

/** 边石坝第几级（0 = 大厅地面） */
export function terraceStep(x: number, z: number): number {
  return Math.floor(terraceRaw(x, z) / TERRACE.step + 1e-6)
}

/** 地面高度（米）。湖里低于水面；边石坝一级 0.32 m，坎沿上翘一点就是坝 */
export function floorY(x: number, z: number): number {
  // 入洞廊往里缓缓下行
  let y = 1.25 * smoothstep(-13, -50, z)
  y += vnoise2(x * 0.27, z * 0.27) * 0.12 + vnoise2(x * 1.1 + 9, z * 1.1) * 0.03
  // 边石坝：分级 + 坎沿
  const raw = terraceRaw(x, z)
  if (raw > 0.02) {
    const k = raw / TERRACE.step
    const f = k - Math.floor(k)
    const stepY = (Math.floor(k) + smoothstep(0.86, 1, f)) * TERRACE.step
    const lip = Math.exp(-(((f - 0.8) / 0.05) ** 2)) * 0.07
    y = Math.max(y, stepY + lip + 0.02)
  }
  // 湖：岸外平地，往里一路下到湖底
  const dl = lakeDist(x, z)
  if (dl < 1.2) y = y + (-2.1 - y) * smoothstep(1.2, -3.2, dl)
  // 湖中小石岛
  const di = Math.hypot(x - ISLET.c[0], z - ISLET.c[1]) - ISLET.r
  if (di < 2) y = Math.max(y, ISLET.top - smoothstep(0, 1.4, di) * 2.6)
  return y
}

/** 平滑并（空气体相连处圆过去）；同时混合噪声幅度 */
let blendAmp = 0
function smin(a: number, ampA: number, b: number, ampB: number, k: number): number {
  const h = clamp01(0.5 + (0.5 * (b - a)) / k)
  blendAmp = ampB + (ampA - ampB) * h
  return b + (a - b) * h - k * h * (1 - h)
}

/** 只算空气体 + 洞壁噪声，不含地面 */
export function wallField(x: number, y: number, z: number): number {
  let d = 1e9,
    amp = 0
  for (const p of AIR) {
    const pd = primDist(p, x, y, z)
    if (d === 1e9) {
      d = pd
      amp = p.amp
    } else {
      d = smin(d, amp, pd, p.amp, 2.6)
      amp = blendAmp
    }
  }
  // 远在岩石里或空气深处：噪声改变不了符号，省掉
  const band = amp * 1.7 + 1
  if (d > band || d < -band) return d
  // 大起伏 + 竖向流痕（y 方向拉长的噪声 = 石幔、流石一样的竖褶）
  const n =
    fbm3(x * 0.11, y * 0.14, z * 0.11, 3) * 1.15 +
    vnoise3(x * 0.55, y * 0.085, z * 0.55) * 0.42 +
    vnoise3(x * 1.6, y * 0.3, z * 1.6) * 0.12
  return d + n * amp
}

/** 整座洞：f < 0 空气，f > 0 岩石 */
export function caveField(x: number, y: number, z: number): number {
  return caveFieldAt(x, y, z, floorY(x, z))
}

/** 已知这一列地面高度时的 caveField（网格化按列预算地面，省掉重复的 floorY） */
export function caveFieldAt(x: number, y: number, z: number, floor: number): number {
  const g = floor - y
  // 地面以下 1.5 m：一定是岩石，不必算洞壁
  if (g > 1.5) return g
  const w = wallField(x, y, z)
  // 平滑交：墙脚圆角半径约 0.9 m
  const k = 0.9
  const h = clamp01(0.5 - (0.5 * (g - w)) / k)
  return g + (w - g) * h + k * h * (1 - h)
}

/** 场的梯度（中心差分），指向岩石一侧 */
export function fieldGrad(x: number, y: number, z: number, e = 0.12): [number, number, number] {
  const gx = caveField(x + e, y, z) - caveField(x - e, y, z)
  const gy = caveField(x, y + e, z) - caveField(x, y - e, z)
  const gz = caveField(x, y, z + e) - caveField(x, y, z - e)
  const l = Math.hypot(gx, gy, gz) || 1
  return [gx / l, gy / l, gz / l]
}

/** 从 (x, z) 的地面往上找洞顶，找不到（天窗、洞口）返回 null */
export function ceilingY(x: number, z: number, maxY = 30): number | null {
  const f0 = floorY(x, z)
  let y = f0 + 1.2
  if (wallField(x, y, z) > 0) return null
  const step = 0.5
  while (y < maxY) {
    const ny = y + step
    if (wallField(x, ny, z) > 0) {
      // 二分细化
      let lo = y,
        hi = ny
      for (let i = 0; i < 8; i++) {
        const m = (lo + hi) / 2
        if (wallField(x, m, z) > 0) hi = m
        else lo = m
      }
      return (lo + hi) / 2
    }
    y = ny
  }
  return null
}

/** 能不能站：胸口高度有空间、不在深水里 */
export function standable(x: number, z: number, radius = 0.35): boolean {
  const fy = floorY(x, z)
  if (fy < WATER_Y - 0.3) return false
  return wallField(x, fy + 1.0, z) < -radius && wallField(x, fy + 1.7, z) < -radius * 0.6
}
