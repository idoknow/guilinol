/**
 * 洞壁网格：在 GRID 上采样 caveField 一次，存成体素场（CaveGrid），再用 Surface Nets 抽出 f = 0 的面。
 * 走路碰撞、镜头防穿墙、光束撞墙都读同一张体素场（三线性插值），看到的墙就是撞到的墙。
 * 不引 three，输出平铺数组；单测和验收脚本能直接在 Node 里跑。
 */
import {caveField, caveFieldAt, floorY} from './field'
import {GRID} from './layout'

export interface CaveGrid {
  vals: Float32Array
  nx: number
  ny: number
  nz: number
  /** 三线性插值；出界按解析场算 */
  sample(x: number, y: number, z: number): number
  /** 梯度方向（指向岩石），单位长度 */
  grad(x: number, y: number, z: number, out?: Float32Array | number[]): Float32Array | number[]
  ms: number
}

export interface CaveMesh {
  positions: Float32Array
  normals: Float32Array
  /** 每顶点遮蔽：缝里小、敞处大（0.2–1） */
  ao: Float32Array
  indices: Uint32Array
  ms: number
}

export function buildCaveGrid(field: (x: number, y: number, z: number) => number = caveField): CaveGrid {
  const t0 = performance.now()
  const s = GRID.step
  const [x0, y0, z0] = GRID.min
  const nx = Math.round((GRID.max[0] - x0) / s) + 1
  const ny = Math.round((GRID.max[1] - y0) / s) + 1
  const nz = Math.round((GRID.max[2] - z0) / s) + 1
  const vals = new Float32Array(nx * ny * nz)
  const fast = field === caveField
  const floors = new Float32Array(nx * nz)
  if (fast)
    for (let k = 0; k < nz; k++) for (let i = 0; i < nx; i++) floors[i + nx * k] = floorY(x0 + i * s, z0 + k * s)
  const exact = (i: number, j: number, k: number): number => {
    const x = x0 + i * s,
      y = y0 + j * s,
      z = z0 + k * s
    return fast ? caveFieldAt(x, y, z, floors[i + nx * k]) : field(x, y, z)
  }
  // 先每 3 格采一个粗点；粗格八角都离墙 ≥ COARSE_SAFE 米且同号的，细点直接按粗格插值（实测零错号，省约 60%）
  const S = 3,
    COARSE_SAFE = 3.5
  const cx = Math.ceil((nx - 1) / S) + 1,
    cy = Math.ceil((ny - 1) / S) + 1,
    cz = Math.ceil((nz - 1) / S) + 1
  const coarse = new Float32Array(cx * cy * cz)
  for (let k = 0; k < cz; k++)
    for (let j = 0; j < cy; j++)
      for (let i = 0; i < cx; i++) coarse[i + cx * (j + cy * k)] = field(x0 + i * S * s, y0 + j * S * s, z0 + k * S * s)
  const cAt = (i: number, j: number, k: number): number => coarse[i + cx * (j + cy * k)]
  let o = 0
  for (let k = 0; k < nz; k++) {
    const ck = Math.min(cz - 2, Math.floor(k / S)),
      tz = k / S - ck
    for (let j = 0; j < ny; j++) {
      const cj = Math.min(cy - 2, Math.floor(j / S)),
        ty = j / S - cj
      for (let i = 0; i < nx; i++) {
        const ci = Math.min(cx - 2, Math.floor(i / S)),
          tx = i / S - ci
        const c000 = cAt(ci, cj, ck),
          c100 = cAt(ci + 1, cj, ck),
          c010 = cAt(ci, cj + 1, ck),
          c110 = cAt(ci + 1, cj + 1, ck)
        const c001 = cAt(ci, cj, ck + 1),
          c101 = cAt(ci + 1, cj, ck + 1),
          c011 = cAt(ci, cj + 1, ck + 1),
          c111 = cAt(ci + 1, cj + 1, ck + 1)
        const mn = Math.min(c000, c100, c010, c110, c001, c101, c011, c111)
        const mx = Math.max(c000, c100, c010, c110, c001, c101, c011, c111)
        if (mn < COARSE_SAFE && mx > -COARSE_SAFE) vals[o++] = exact(i, j, k)
        else {
          const a = c000 + (c100 - c000) * tx,
            b = c010 + (c110 - c010) * tx
          const c = c001 + (c101 - c001) * tx,
            d = c011 + (c111 - c011) * tx
          const e = a + (b - a) * ty,
            f = c + (d - c) * ty
          vals[o++] = e + (f - e) * tz
        }
      }
    }
  }
  const inv = 1 / s
  const sy = nx,
    sz = nx * ny
  const sample = (x: number, y: number, z: number): number => {
    const fx = (x - x0) * inv,
      fy = (y - y0) * inv,
      fz = (z - z0) * inv
    if (fx < 0 || fy < 0 || fz < 0 || fx >= nx - 1 || fy >= ny - 1 || fz >= nz - 1) return field(x, y, z)
    const i = fx | 0,
      j = fy | 0,
      k = fz | 0
    const tx = fx - i,
      ty = fy - j,
      tz = fz - k
    const b = i + nx * (j + ny * k)
    const c00 = vals[b] + (vals[b + 1] - vals[b]) * tx
    const c10 = vals[b + sy] + (vals[b + sy + 1] - vals[b + sy]) * tx
    const c01 = vals[b + sz] + (vals[b + sz + 1] - vals[b + sz]) * tx
    const c11 = vals[b + sy + sz] + (vals[b + sy + sz + 1] - vals[b + sy + sz]) * tx
    const c0 = c00 + (c10 - c00) * ty,
      c1 = c01 + (c11 - c01) * ty
    return c0 + (c1 - c0) * tz
  }
  const grad = (x: number, y: number, z: number, out: Float32Array | number[] = [0, 0, 0]) => {
    const e = s * 0.5
    const gx = sample(x + e, y, z) - sample(x - e, y, z)
    const gy = sample(x, y + e, z) - sample(x, y - e, z)
    const gz = sample(x, y, z + e) - sample(x, y, z - e)
    const l = Math.hypot(gx, gy, gz) || 1
    out[0] = gx / l
    out[1] = gy / l
    out[2] = gz / l
    return out
  }
  return {vals, nx, ny, nz, sample, grad, ms: performance.now() - t0}
}

const EDGES: readonly (readonly [number, number])[] = [
  [0, 1],
  [2, 3],
  [4, 5],
  [6, 7],
  [0, 2],
  [1, 3],
  [4, 6],
  [5, 7],
  [0, 4],
  [1, 5],
  [2, 6],
  [3, 7],
]

export function buildCaveMesh(grid: CaveGrid): CaveMesh {
  const t0 = performance.now()
  const {vals, nx, ny, nz} = grid
  const s = GRID.step
  const [x0, y0, z0] = GRID.min
  const at = (i: number, j: number, k: number): number => i + nx * (j + ny * k)
  const cx = nx - 1,
    cy = ny - 1,
    cz = nz - 1
  const cellVert = new Int32Array(cx * cy * cz).fill(-1)
  const cellAt = (i: number, j: number, k: number): number => i + cx * (j + cy * k)
  const pos: number[] = []
  const corner = new Float32Array(8)
  for (let k = 0; k < cz; k++)
    for (let j = 0; j < cy; j++)
      for (let i = 0; i < cx; i++) {
        let mask = 0
        for (let c = 0; c < 8; c++) {
          const v = vals[at(i + (c & 1), j + ((c >> 1) & 1), k + ((c >> 2) & 1))]
          corner[c] = v
          if (v > 0) mask |= 1 << c
        }
        if (mask === 0 || mask === 255) continue
        let sx = 0,
          sy = 0,
          sz = 0,
          n = 0
        for (const [a, b] of EDGES) {
          const va = corner[a],
            vb = corner[b]
          if (va > 0 === vb > 0) continue
          const t = va / (va - vb)
          sx += (a & 1) + ((b & 1) - (a & 1)) * t
          sy += ((a >> 1) & 1) + (((b >> 1) & 1) - ((a >> 1) & 1)) * t
          sz += ((a >> 2) & 1) + (((b >> 2) & 1) - ((a >> 2) & 1)) * t
          n++
        }
        cellVert[cellAt(i, j, k)] = pos.length / 3
        pos.push(x0 + (i + sx / n) * s, y0 + (j + sy / n) * s, z0 + (k + sz / n) * s)
      }

  // 每条变号的格边，连起共用它的四个格子的顶点。空气在低端时翻转绕序，正面朝空气。
  const idx: number[] = []
  const quad = (a: number, b: number, c: number, d: number, flip: boolean): void => {
    if (a < 0 || b < 0 || c < 0 || d < 0) return
    if (flip) idx.push(a, c, b, a, d, c)
    else idx.push(a, b, c, a, c, d)
  }
  for (let k = 0; k < nz; k++)
    for (let j = 0; j < ny; j++)
      for (let i = 0; i < nx; i++) {
        const air = vals[at(i, j, k)] <= 0
        if (i < cx && j > 0 && k > 0 && j < cy && k < cz && air !== vals[at(i + 1, j, k)] <= 0)
          quad(
            cellVert[cellAt(i, j - 1, k - 1)],
            cellVert[cellAt(i, j, k - 1)],
            cellVert[cellAt(i, j, k)],
            cellVert[cellAt(i, j - 1, k)],
            air,
          )
        if (j < cy && i > 0 && k > 0 && i < cx && k < cz && air !== vals[at(i, j + 1, k)] <= 0)
          quad(
            cellVert[cellAt(i - 1, j, k - 1)],
            cellVert[cellAt(i - 1, j, k)],
            cellVert[cellAt(i, j, k)],
            cellVert[cellAt(i, j, k - 1)],
            air,
          )
        if (k < cz && i > 0 && j > 0 && i < cx && j < cy && air !== vals[at(i, j, k + 1)] <= 0)
          quad(
            cellVert[cellAt(i - 1, j - 1, k)],
            cellVert[cellAt(i, j - 1, k)],
            cellVert[cellAt(i, j, k)],
            cellVert[cellAt(i - 1, j, k)],
            air,
          )
      }

  const positions = new Float32Array(pos)
  const count = positions.length / 3
  const normals = new Float32Array(count * 3)
  const ao = new Float32Array(count)
  const g = new Float32Array(3)
  for (let v = 0; v < count; v++) {
    const px = positions[v * 3],
      py = positions[v * 3 + 1],
      pz = positions[v * 3 + 2]
    grid.grad(px, py, pz, g)
    const gx = -g[0],
      gy = -g[1],
      gz = -g[2]
    normals[v * 3] = gx
    normals[v * 3 + 1] = gy
    normals[v * 3 + 2] = gz
    let open = 0
    for (const d of [0.6, 1.6, 3.2]) {
      const f = grid.sample(px + gx * d, py + gy * d, pz + gz * d)
      open += Math.min(1, Math.max(0, -f / d))
    }
    ao[v] = 0.2 + 0.8 * (open / 3)
  }
  return {positions, normals, ao, indices: new Uint32Array(idx), ms: performance.now() - t0}
}
