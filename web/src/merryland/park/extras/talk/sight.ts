/**
 * 视线遮挡（纯逻辑、零分配）：镜头到说话人之间隔着房子 / 城墙 / 项目建筑，就别让它开口，
 * 免得气泡浮在墙上像凭空冒字。只看静态障碍里高的那些（矮围栏、轮胎、台地挡墙不挡视线）。
 */

import type {MldObstacle} from '../../../contract.ts'

/** 矮的、看得过去的障碍（按 label 前缀）。 */
const LOW = ['relief-wall', 'kart-tyres', 'park-fence', 'gate-turnstiles', 'return-shelter-bench', 'return-pylon']

/** 只留会挡视线的障碍。 */
export function tallObstacles(list: readonly MldObstacle[]): MldObstacle[] {
  return list.filter(o => !LOW.some(p => String(o.label).startsWith(p)))
}

/** 点在障碍里（不含边距）。 */
function inside(o: MldObstacle, x: number, z: number): boolean {
  const dx = x - o.x
  const dz = z - o.z
  if (o.kind === 'circle') return dx * dx + dz * dz < o.r * o.r
  const c = Math.cos(o.rot)
  const s = Math.sin(o.rot)
  return Math.abs(dx * c - dz * s) < o.hw && Math.abs(dx * s + dz * c) < o.hd
}

/** 线段 a→b 穿过障碍（slab 法，盒子先转到局部坐标；与 collision.ts 的 rot 约定一致）。 */
function crosses(o: MldObstacle, ax: number, az: number, bx: number, bz: number): boolean {
  const ux = bx - ax
  const uz = bz - az
  if (o.kind === 'circle') {
    const len2 = ux * ux + uz * uz
    let t = len2 > 1e-9 ? ((o.x - ax) * ux + (o.z - az) * uz) / len2 : 0
    t = Math.max(0, Math.min(1, t))
    const qx = ax + ux * t - o.x
    const qz = az + uz * t - o.z
    return qx * qx + qz * qz < o.r * o.r
  }
  const c = Math.cos(o.rot)
  const s = Math.sin(o.rot)
  const dx = ax - o.x
  const dz = az - o.z
  const p0 = dx * c - dz * s
  const q0 = dx * s + dz * c
  const pu = ux * c - uz * s
  const qu = ux * s + uz * c
  let t0 = 0
  let t1 = 1
  // x 向 slab
  if (Math.abs(pu) < 1e-9) {
    if (p0 <= -o.hw || p0 >= o.hw) return false
  } else {
    let ta = (-o.hw - p0) / pu
    let tb = (o.hw - p0) / pu
    if (ta > tb) {
      const k = ta
      ta = tb
      tb = k
    }
    if (ta > t0) t0 = ta
    if (tb < t1) t1 = tb
    if (t0 >= t1) return false
  }
  // z 向 slab
  if (Math.abs(qu) < 1e-9) return q0 > -o.hd && q0 < o.hd
  let ta = (-o.hd - q0) / qu
  let tb = (o.hd - q0) / qu
  if (ta > tb) {
    const k = ta
    ta = tb
    tb = k
  }
  if (ta > t0) t0 = ta
  if (tb < t1) t1 = tb
  return t0 < t1
}

/**
 * 镜头 (cx, cz) 看得见 (nx, nz) 这个人吗。人站的那块障碍不算（排队区、站台里的人照样能说），
 * 终点往回收 0.6 m（人贴着墙站不算被挡）。
 */
export function visibleFrom(tall: readonly MldObstacle[], cx: number, cz: number, nx: number, nz: number): boolean {
  const dx = nx - cx
  const dz = nz - cz
  const d = Math.sqrt(dx * dx + dz * dz)
  if (d < 0.8) return true
  const k = (d - 0.6) / d
  const ex = cx + dx * k
  const ez = cz + dz * k
  for (let i = 0; i < tall.length; i++) {
    const o = tall[i]
    if (inside(o, nx, nz) || inside(o, cx, cz)) continue
    if (crosses(o, cx, cz, ex, ez)) return false
  }
  return true
}
