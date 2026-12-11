/**
 * 人形贴片抬离（修魔术厅人物闪烁）：烘焙人形的眉眼 / 发片 / 礼帽箍等「贴片」离底层皮肤只有 0–1.6 mm，
 * 远看或低精度深度缓冲下两层抢深度（z-fighting）→ 脸上条纹闪。这里在上台前把每对「同肢、近共面、互相叠住、
 * 颜色不同」的三角形里在外的那片沿面法线外推到与底层至少 minGap（默认 DECAL_GAP = 1.2 mm）。
 *
 * - 同肢才处理：swingLimbs 按肢刚体旋转，抬离量随摆臂一起转，不会摆着摆着又贴回去。
 * - 谁在外：按原有面距符号；面距 < 0.05 mm（完全共面）时按绘制顺序——深度相等时后画的那片本来就赢（LessEqual），保留原设计意图。
 * - 贴片顶点按「位置 + 颜色」焊接取最大抬离量：一片眉毛 / 一圈发际整块平移，块内不开缝；与皮肤的接缝 ≤ minGap，远看不可见。
 * - 多层叠放（眼白上叠瞳孔）逐轮重算，最多 4 轮。
 */
import type { FigureRest } from '../../life/glol-bake.ts'

/** 默认层间距（m）：24 位深度下 6 m 内余量百倍、16 位深度下 3 m 内仍够；多层叠放累计不超几毫米，脸型 / 发型不发胖。 */
export const DECAL_GAP = 0.0012
const CELL = 0.04
const COPLANAR = 0.00005
const MIN_DOT = 0.97
/** Float32 舍入余量：抬到 minGap + SLACK，判定按 minGap - SLACK，免得一轮轮微抬。 */
const SLACK = 0.00005

export interface DecalLiftStats {
  /** 需要抬离的三角形对（累计各轮）。 */
  readonly pairs: number
  /** 实际移动的顶点数。 */
  readonly moved: number
  /** 收敛用了几轮（0 = 本来就干净）。 */
  readonly rounds: number
}

/** 原地改写 rest.pos（rest.nor 不动：外推是平移，法线不变）。纯函数式输入外不留状态，构建期调用一次。 */
export function liftDecals(rest: FigureRest, minGap = DECAL_GAP): DecalLiftStats {
  const { n, pos, col, limb } = rest
  const tris = (n / 3) | 0
  const cen = new Float32Array(tris * 3)
  const nrm = new Float32Array(tris * 3)
  const area = new Float32Array(tris)
  const ck = new Int32Array(tris)
  for (let t = 0; t < tris; t++) {
    const v = t * 9
    ck[t] = (Math.round(col[v] * 255) << 16) | (Math.round(col[v + 1] * 255) << 8) | Math.round(col[v + 2] * 255)
  }
  let pairs = 0
  let moved = 0
  let rounds = 0
  const need = new Float32Array(tris)
  for (let round = 0; round < 4; round++) {
    // 面心 / 单位法线 / 面积
    for (let t = 0; t < tris; t++) {
      const v = t * 9
      const ax = pos[v], ay = pos[v + 1], az = pos[v + 2]
      const ux = pos[v + 3] - ax, uy = pos[v + 4] - ay, uz = pos[v + 5] - az
      const wx = pos[v + 6] - ax, wy = pos[v + 7] - ay, wz = pos[v + 8] - az
      const cx = uy * wz - uz * wy, cy = uz * wx - ux * wz, cz = ux * wy - uy * wx
      const L = Math.hypot(cx, cy, cz)
      area[t] = L / 2
      const k = t * 3
      nrm[k] = L > 1e-12 ? cx / L : 0
      nrm[k + 1] = L > 1e-12 ? cy / L : 0
      nrm[k + 2] = L > 1e-12 ? cz / L : 0
      cen[k] = (ax + pos[v + 3] + pos[v + 6]) / 3
      cen[k + 1] = (ay + pos[v + 4] + pos[v + 7]) / 3
      cen[k + 2] = (az + pos[v + 5] + pos[v + 8]) / 3
    }
    const grid = new Map<string, number[]>()
    const cellKey = (x: number, y: number, z: number) => `${x},${y},${z}`
    for (let t = 0; t < tris; t++) {
      if (area[t] < 1e-10) continue
      const k = cellKey(Math.floor(cen[t * 3] / CELL), Math.floor(cen[t * 3 + 1] / CELL), Math.floor(cen[t * 3 + 2] / CELL))
      const list = grid.get(k)
      if (list) list.push(t)
      else grid.set(k, [t])
    }
    need.fill(0)
    let found = 0
    for (let i = 0; i < tris; i++) {
      if (area[i] < 1e-10) continue
      const i3 = i * 3
      const gx = Math.floor(cen[i3] / CELL), gy = Math.floor(cen[i3 + 1] / CELL), gz = Math.floor(cen[i3 + 2] / CELL)
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) {
        const list = grid.get(cellKey(gx + dx, gy + dy, gz + dz))
        if (!list) continue
        for (const j of list) {
          if (j <= i || ck[i] === ck[j] || limb[i * 3] !== limb[j * 3]) continue
          const j3 = j * 3
          const dot = nrm[i3] * nrm[j3] + nrm[i3 + 1] * nrm[j3 + 1] + nrm[i3 + 2] * nrm[j3 + 2]
          if (dot < MIN_DOT) continue
          const gap = (cen[j3] - cen[i3]) * nrm[i3] + (cen[j3 + 1] - cen[i3 + 1]) * nrm[i3 + 1] + (cen[j3 + 2] - cen[i3 + 2]) * nrm[i3 + 2]
          const g = Math.abs(gap)
          if (g >= minGap - SLACK) continue
          const small = area[i] <= area[j] ? i : j
          const big = small === i ? j : i
          if (!overlaps(pos, cen, nrm, small, big)) continue
          const outer = g < COPLANAR ? j : gap > 0 ? j : i
          const want = minGap + SLACK - g
          if (want > need[outer]) need[outer] = want
          found++
        }
      }
    }
    if (!found) break
    pairs += found
    rounds = round + 1
    // 按「位置 + 颜色」焊接：同一贴片块共用顶点取最大抬离量、法线取各片平均
    const weld = new Map<string, number[]>()
    const vKey = (v: number, c: number) => `${Math.round(pos[v * 3] * 1e4)},${Math.round(pos[v * 3 + 1] * 1e4)},${Math.round(pos[v * 3 + 2] * 1e4)},${c}`
    for (let t = 0; t < tris; t++) {
      if (need[t] <= 0) continue
      for (let c = 0; c < 3; c++) {
        const key = vKey(t * 3 + c, ck[t])
        const e = weld.get(key)
        if (e) {
          e[0] = Math.max(e[0], need[t])
          e[1] += nrm[t * 3]
          e[2] += nrm[t * 3 + 1]
          e[3] += nrm[t * 3 + 2]
        } else weld.set(key, [need[t], nrm[t * 3], nrm[t * 3 + 1], nrm[t * 3 + 2]])
      }
    }
    for (let v = 0; v < n; v++) {
      const e = weld.get(vKey(v, ck[(v / 3) | 0]))
      if (!e) continue
      const L = Math.hypot(e[1], e[2], e[3])
      if (L < 1e-9) continue
      const s = e[0] / L
      pos[v * 3] += e[1] * s
      pos[v * 3 + 1] += e[2] * s
      pos[v * 3 + 2] += e[3] * s
      moved++
    }
  }
  return { pairs, moved, rounds }
}

/** small 的面心投到 big 平面上落在 big 三角形里（含 12% 容差）。 */
function overlaps(pos: Float32Array, cen: Float32Array, nrm: Float32Array, small: number, big: number): boolean {
  const b = big * 9
  const s3 = small * 3, b3 = big * 3
  const ax = pos[b], ay = pos[b + 1], az = pos[b + 2]
  const d = (cen[s3] - ax) * nrm[b3] + (cen[s3 + 1] - ay) * nrm[b3 + 1] + (cen[s3 + 2] - az) * nrm[b3 + 2]
  const px = cen[s3] - d * nrm[b3] - ax, py = cen[s3 + 1] - d * nrm[b3 + 1] - ay, pz = cen[s3 + 2] - d * nrm[b3 + 2] - az
  const ux = pos[b + 3] - ax, uy = pos[b + 4] - ay, uz = pos[b + 5] - az
  const wx = pos[b + 6] - ax, wy = pos[b + 7] - ay, wz = pos[b + 8] - az
  const uu = ux * ux + uy * uy + uz * uz, uw = ux * wx + uy * wy + uz * wz, ww = wx * wx + wy * wy + wz * wz
  const pu = px * ux + py * uy + pz * uz, pw = px * wx + py * wy + pz * wz
  const den = uu * ww - uw * uw
  if (den < 1e-20) return false
  const s = (ww * pu - uw * pw) / den
  const t = (uu * pw - uw * pu) / den
  const tol = -0.12
  return s >= tol && t >= tol && s + t <= 1 - tol
}
