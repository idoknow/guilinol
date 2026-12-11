/**
 * D式漂移 · 胎痕（12-10 重做，取代 vfx.ts 的发光粒子 / 尾焰 / 礼炮 / 幽灵车）。
 * 漂移中的车（玩家 + 同场 AI）两只后轮在路面留下炭黑胎印：一张环形缓冲网格（1 DC，空闲 0 DC），
 * 每段写入一次，30 s 内慢慢淡掉——跑第二、三圈时看得到上一圈自己在发夹弯里留下的弧线。
 * 不发光、不加色混合；顶点色带 alpha（itemSize 4），每帧只改 alpha。Node 可导入（不触 WebGL / DOM）。
 */
import * as THREE from 'three'

export const SKID_TTL_S = 30
const ALPHA = 0.5
/** 两只后轮：车局部（右 ±0.5、后 0.62），印宽 0.14 m。 */
const AXLE_BACK = 0.62
const WHEEL_X = 0.5
const HW = 0.07
/** 两次落点间距在这个范围内才连段（太近不写、太远视为断开）。 */
const SEG_MIN = 0.1
const SEG_MAX = 2.5
const LIFT_Y = 0.065
const IDS = 16

export interface KartSkid {
  readonly mesh: THREE.Mesh
  /** 满缓冲三角数。 */
  readonly tri: number
  /** 第 id 辆车此刻在漂：车心世界坐标 + 偏航（karts 同口径：+z 车头，yaw = atan2(fx, fz)）。 */
  mark(id: number, wx: number, wz: number, yaw: number): void
  /** 这辆车不漂了：下一次 mark 从新起点开始，不连成一条长线。 */
  lift(id: number): void
  update(dt: number): void
  /** 活着的段数（探针）。 */
  alive(): number
  reset(): void
  dispose(): void
}

export function createKartSkid(mobile: boolean, groundY: (x: number, z: number) => number): KartSkid {
  const QUADS = mobile ? 96 : 192
  const V = QUADS * 6
  const pos = new Float32Array(V * 3)
  const col = new Float32Array(V * 4)
  const birth = new Float32Array(QUADS).fill(-1e9)
  const ink = new THREE.Color(0x1b1b1e)
  for (let i = 0; i < V; i++) {
    col[i * 4] = ink.r
    col[i * 4 + 1] = ink.g
    col[i * 4 + 2] = ink.b
    pos[i * 3 + 1] = -100
  }
  const geo = new THREE.BufferGeometry()
  const pA = new THREE.BufferAttribute(pos, 3)
  const cA = new THREE.BufferAttribute(col, 4)
  pA.setUsage(THREE.DynamicDrawUsage)
  cA.setUsage(THREE.DynamicDrawUsage)
  geo.setAttribute('position', pA)
  geo.setAttribute('color', cA)
  const mat = new THREE.MeshBasicMaterial({
    vertexColors: true,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  })
  const mesh = new THREE.Mesh(geo, mat)
  mesh.name = 'europe.kart-skid'
  mesh.frustumCulled = false
  mesh.matrixAutoUpdate = false
  mesh.renderOrder = 2
  mesh.visible = false

  let cursor = 0
  let clock = 0
  let live = 0
  let dirtyPos = false
  const last = new Float32Array(IDS * 4)
  const ok = new Uint8Array(IDS)

  const gy = (x: number, z: number) => {
    const y = groundY(x, z)
    return (Number.isFinite(y) ? y : 0) + LIFT_Y
  }
  const quad = (ax: number, az: number, bx: number, bz: number) => {
    const dx = bx - ax
    const dz = bz - az
    const d = Math.hypot(dx, dz)
    // 法向（印宽方向）
    const nx = (-dz / d) * HW
    const nz = (dx / d) * HW
    const ya = gy(ax, az)
    const yb = gy(bx, bz)
    const q = cursor
    cursor = (cursor + 1) % QUADS
    birth[q] = clock
    const v = q * 18
    const P = pos
    P[v] = ax - nx; P[v + 1] = ya; P[v + 2] = az - nz
    P[v + 3] = bx - nx; P[v + 4] = yb; P[v + 5] = bz - nz
    P[v + 6] = bx + nx; P[v + 7] = yb; P[v + 8] = bz + nz
    P[v + 9] = ax - nx; P[v + 10] = ya; P[v + 11] = az - nz
    P[v + 12] = bx + nx; P[v + 13] = yb; P[v + 14] = bz + nz
    P[v + 15] = ax + nx; P[v + 16] = ya; P[v + 17] = az + nz
    dirtyPos = true
  }

  return {
    mesh,
    tri: QUADS * 2,
    mark(id, wx, wz, yaw) {
      if (id < 0 || id >= IDS || !Number.isFinite(wx) || !Number.isFinite(wz)) return
      const fx = Math.sin(yaw)
      const fz = Math.cos(yaw)
      const rx = Math.cos(yaw)
      const rz = -Math.sin(yaw)
      const cx = wx - fx * AXLE_BACK
      const cz = wz - fz * AXLE_BACK
      const o = id * 4
      const lx = cx - rx * WHEEL_X
      const lz = cz - rz * WHEEL_X
      const qx = cx + rx * WHEEL_X
      const qz = cz + rz * WHEEL_X
      if (ok[id]) {
        const d = Math.hypot(lx - last[o], lz - last[o + 1])
        if (d < SEG_MIN) return
        if (d <= SEG_MAX) {
          quad(last[o], last[o + 1], lx, lz)
          quad(last[o + 2], last[o + 3], qx, qz)
        }
      }
      last[o] = lx
      last[o + 1] = lz
      last[o + 2] = qx
      last[o + 3] = qz
      ok[id] = 1
    },
    lift(id) {
      if (id >= 0 && id < IDS) ok[id] = 0
    },
    update(dt) {
      if (!(dt > 0)) return
      clock += dt
      let n = 0
      for (let q = 0; q < QUADS; q++) {
        const age = clock - birth[q]
        const a = age >= 0 && age < SKID_TTL_S ? ALPHA * Math.min(1, 1.6 * (1 - age / SKID_TTL_S)) : 0
        if (a > 0) n++
        const v = q * 24
        if (col[v + 3] === a) continue
        for (let j = 0; j < 6; j++) col[v + j * 4 + 3] = a
        cA.needsUpdate = true
      }
      live = n
      if (dirtyPos) {
        pA.needsUpdate = true
        dirtyPos = false
      }
      mesh.visible = n > 0
    },
    alive: () => live,
    reset() {
      birth.fill(-1e9)
      ok.fill(0)
      for (let i = 0; i < V; i++) col[i * 4 + 3] = 0
      cA.needsUpdate = true
      live = 0
      mesh.visible = false
    },
    dispose() {
      geo.dispose()
      mat.dispose()
    },
  }
}
