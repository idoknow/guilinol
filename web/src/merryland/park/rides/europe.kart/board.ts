/**
 * D式漂移 V2 大奖赛计时牌 + 车头蓄力条（一张网格 = 1 DC，只改顶点色 / 蓄力条顶点位置，不用 DOM）。
 *
 * - 计时牌：挂在控制塔 KART_TOWER 西立面（迎着北直道开过来的车），黑底琥珀点阵：
 *     顶排五盏起跑灯（红灯逐盏亮、灯灭转绿闪一下）
 *     一行「圈 n/N」、一行「第 n 名」（汉字点阵静态只建亮点；数字 5×7 全点阵，暗点当底纹）
 * - 蓄力条：一排 6 格，漂移时按蓄力逐格亮，蓄满白闪一下（不做粒子），冲刺时全亮。
 *   只画亮着的格（无底板、无暗格）：这个位置车身上什么都没有、第一人称也看不到车身，
 *   常驻的暗底板 + 暗格就是「车头前悬着一根棕木条」（12-05 修，见 PLAN.md「悬空木条」）。
 *   锚点（12-06，PLAN.md「亮格锚视线」）：玩家第一人称 = 本帧渲染相机的视线（相机局部系前 POD_FWD、下 POD_DOWN，
 *   沿相机右向量横排，屏上位置恒定，发夹弯不再出画）；环绕机位 / 没有相机 = 照旧挂车头仪表位（车局部 POD_Y / POD_Z）；
 *   两者在 POD_FP_M ± POD_BLEND_HALF 混合带内按 smoothstep 逐顶点插值，切镜头过渡不再跳帧。
 *   相机：牌网格 onBeforeRender 记下主画面那台（渲染目标为空 + 透视相机，倒影 / 阴影 pass 不算），
 *   插件 step 时读它此刻的 matrixWorld——宿主 park.step 里乘坐相机（ride.update）先于插件（mods.step）、两者都先于 render，
 *   所以读到的就是这一帧要画的相机位姿，不落后一帧。
 * 不在本项目乘坐时整张隐藏（插件 step 管）。三角数 ≈ 0.55k（两档同一份）。
 */
import * as THREE from 'three'
import { Bucket, Kit } from '../../../kit.ts'
import type { KartPose } from '../../lands/europe/kart.ts'
import { KART_TOWER } from '../../lands/europe/kart.ts'
import type { ModCtx } from '../../mods/host.ts'
import { groundHeight } from '../../terrain.ts'
import { KART_C } from './layout.ts'

/** 牌面在塔西立面前 0.1 m（kart 局部 x），朝 −x。 */
const FACE_X = KART_TOWER.x - KART_TOWER.hw - 0.12
const PITCH = 0.065
const DOT = 0.05
const AMBER = 0xffa526
const DIM = 0x2b1a0e
const PLATE = 0x111318
const LAMP_OFF = 0x2a1210
const RED = 0xff2a1c
const GREEN = 0x35e070
const POD_ON = 0xffa020
const POD_HOT = 0xff6a20
const POD_FULL = 0xfff3c4
/** 蓄力格数（只画亮着的格；不亮的格塌成零面积）。 */
export const POD_N = 6
/** 蓄力条在车身局部的高度 / 前后（车头仪表位；环绕机位 / 没有相机时用）。 */
const POD_Y = 0.62
const POD_Z = 0.95
/** 格距 / 格宽 / 格高（米，两种锚点同一口径：6 格共宽 0.24 m）。 */
export const POD_GAP = 0.041
export const POD_W = 0.032
export const POD_H = 0.03
/**
 * 第一人称锚点（相机局部系，米）：视线前方 POD_FWD、往下 POD_DOWN。
 * 取值 = 改前车头仪表位在直道上的相机系坐标（眼前 0.91 m、低 0.33 m，座位视线俯 0.06 rad → 前 0.93 / 下 0.275，
 * 屏上中线下方约 16.5°）：直道上与改前同屏位、同大小，只是弯里不再跟着车头甩出画。
 */
export const POD_FWD = 0.93
export const POD_DOWN = 0.275
/**
 * 相机离玩家车底盘点（车局部原点、地面 + 0.045 m）不到这么远 = 第一人称（眼位 ≈ 0.95 m 高）。
 * 环绕机位 orbitM = 6 m，但大角度仰视贴地抬高时水平距离只剩 6·cos(pitch)（pitch 1.2 ≈ 2.2 m），所以取 1.8 不取 3。
 */
export const POD_FP_M = 1.8
/**
 * 视线锚 ↔ 车头锚混合带半宽（米）：[1.45, 2.15]。
 * 下界距第一人称眼位（≈ 0.95 m）留 0.5 m 裕量，上界低于环绕极限仰视距离（6·cos1.2 ≈ 2.17 m），环绕机位恒走纯车头锚；0.7 m 带宽把过渡斜率压平滑。
 */
export const POD_BLEND_HALF = 0.35

/**
 * 蓄力条锚点混合权重：0 = 纯车头锚（dist ≥ POD_FP_M + POD_BLEND_HALF），1 = 纯视线锚（dist ≤ POD_FP_M − POD_BLEND_HALF）。
 * 带内走 smoothstep，消除第一人称 ↔ 环绕过渡跨过 1.8 m 时的一帧跳变。纯函数。
 */
export function podBlend(dist: number): number {
  const lo = POD_FP_M - POD_BLEND_HALF
  const hi = POD_FP_M + POD_BLEND_HALF
  if (dist <= lo) return 1
  if (!(dist < hi)) return 0
  const u = (hi - dist) / (hi - lo)
  return u * u * (3 - 2 * u)
}

/** 亮格两三角 6 个角相对中心的半宽 / 半高符号（quadAt 与 podViewQuad 共用，免得每帧分配）。 */
const QUAD_L = [[-1, 1], [-1, -1], [1, 1], [-1, -1], [1, -1], [1, 1]] as const
const _e = new THREE.Vector3()
const _r = new THREE.Vector3()
const _u = new THREE.Vector3()
const _f = new THREE.Vector3()

const G_QUAN = [
  '###########',
  '#..#...#..#',
  '#...#.#...#',
  '#.#######.#',
  '#....#....#',
  '#.#######.#',
  '#...#.#...#',
  '#..#####..#',
  '#.#..#..#.#',
  '#....##...#',
  '###########',
]
const G_DI = [
  '.#...#.....',
  '####.####..',
  '#.#..#.#...',
  '..#######..',
  '......#..#.',
  '.########..',
  '.#....#....',
  '.#########.',
  '......#...#',
  '.....##..#.',
  '...##.#....',
]
const G_MING = [
  '....#......',
  '...######..',
  '..#....#...',
  '.#.#..#....',
  '....##.....',
  '..##.......',
  '.#########.',
  '#.#.....#..',
  '..#.....#..',
  '..#.....#..',
  '..#######..',
]
const G_SLASH = ['....#', '...#.', '...#.', '..#..', '.#...', '.#...', '#....']
/** 5×7 数字（行优先，# = 亮）。 */
export const DIGITS: readonly string[][] = [
  ['.###.', '#...#', '#..##', '#.#.#', '##..#', '#...#', '.###.'],
  ['..#..', '.##..', '..#..', '..#..', '..#..', '..#..', '.###.'],
  ['.###.', '#...#', '....#', '...#.', '..#..', '.#...', '#####'],
  ['####.', '....#', '....#', '.###.', '....#', '....#', '####.'],
  ['...#.', '..##.', '.#.#.', '#..#.', '#####', '...#.', '...#.'],
  ['#####', '#....', '####.', '....#', '....#', '#...#', '.###.'],
  ['..##.', '.#...', '#....', '####.', '#...#', '#...#', '.###.'],
  ['#####', '....#', '...#.', '..#..', '.#...', '.#...', '.#...'],
  ['.###.', '#...#', '#...#', '.###.', '#...#', '#...#', '.###.'],
  ['.###.', '#...#', '#...#', '.####', '....#', '...#.', '.##..'],
]

export interface BoardShow {
  /** 起跑灯亮几盏（0–5）。 */
  readonly lit: number
  /** 灯灭后 1.5 s 内：五盏转绿。 */
  readonly green: boolean
  readonly lap: number
  readonly laps: number
  readonly rank: number
  /** 漂移蓄力 0–1。 */
  readonly charge: number
  readonly drift: boolean
  /** 刚蓄满的白闪窗口。 */
  readonly flash: boolean
  readonly boost: boolean
}

/** 本帧渲染相机，换算到牌网格局部系（= 园区根局部系，与 quadAt 写的坐标同系）：眼位 e，右 r / 上 u / 前 f 三个单位向量。 */
export interface PodView {
  ex: number
  ey: number
  ez: number
  rx: number
  ry: number
  rz: number
  ux: number
  uy: number
  uz: number
  fx: number
  fy: number
  fz: number
}

export const podView = (): PodView => ({ ex: 0, ey: 0, ez: 0, rx: 1, ry: 0, rz: 0, ux: 0, uy: 1, uz: 0, fx: 0, fy: 0, fz: -1 })

/** 蓄力条此刻挂在哪：off = 收起；car = 车头仪表位（环绕 / 没相机）；view = 第一人称视线。 */
export type PodMode = 'off' | 'car' | 'view'

/**
 * 相机世界矩阵 → 牌网格局部系：e = 相机世界位置 × inv；r / u / f = matrixWorld 第 0 / 1 / −2 列经 inv 转方向后归一。
 * inv = 牌网格 matrixWorld 的逆（null = 牌网格就在世界原点）。不分配（模块级暂存）。
 */
export function viewFromCamera(cam: THREE.Camera, inv: THREE.Matrix4 | null, out: PodView): PodView {
  const m = cam.matrixWorld
  _e.setFromMatrixPosition(m)
  _r.setFromMatrixColumn(m, 0)
  _u.setFromMatrixColumn(m, 1)
  _f.setFromMatrixColumn(m, 2).negate()
  if (inv) {
    _e.applyMatrix4(inv)
    _r.transformDirection(inv)
    _u.transformDirection(inv)
    _f.transformDirection(inv)
  } else {
    _r.normalize()
    _u.normalize()
    _f.normalize()
  }
  out.ex = _e.x
  out.ey = _e.y
  out.ez = _e.z
  out.rx = _r.x
  out.ry = _r.y
  out.rz = _r.z
  out.ux = _u.x
  out.uy = _u.y
  out.uz = _u.z
  out.fx = _f.x
  out.fy = _f.y
  out.fz = _f.z
  return out
}

/**
 * 第一人称第 i 格（0..POD_N−1）的 6 个顶点写进 P[v0·3 …]：
 * 中心 = e + f·POD_FWD − u·POD_DOWN + r·(i − (POD_N−1)/2)·POD_GAP；宽 POD_W 沿 r、高 POD_H 沿 u；角序同 quadAt（DoubleSide 不管绕序）。纯函数。
 */
export function podViewQuad(P: Float32Array, v0: number, i: number, v: PodView): void {
  const sx = (i - (POD_N - 1) / 2) * POD_GAP
  const cx = v.ex + v.fx * POD_FWD - v.ux * POD_DOWN + v.rx * sx
  const cy = v.ey + v.fy * POD_FWD - v.uy * POD_DOWN + v.ry * sx
  const cz = v.ez + v.fz * POD_FWD - v.uz * POD_DOWN + v.rz * sx
  const hw = POD_W / 2
  const hh = POD_H / 2
  for (let k = 0; k < 6; k++) {
    const dx = QUAD_L[k][0] * hw
    const dy = QUAD_L[k][1] * hh
    const o = (v0 + k) * 3
    P[o] = cx + v.rx * dx + v.ux * dy
    P[o + 1] = cy + v.ry * dx + v.uy * dy
    P[o + 2] = cz + v.rz * dx + v.uz * dy
  }
}

export interface Board {
  readonly mesh: THREE.Mesh | null
  readonly tri: number
  /** 上一次 update 后蓄力条挂在哪（截图探针 / 单测读）。 */
  readonly pod: PodMode
  /**
   * show = null：只留牌（灯灭、数字清空）；pose = 玩家车位姿（kart 局部），null = 蓄力条收起；
   * view = 本帧渲染相机（board.view() 给），null / 缺省 = 不用视线锚（照旧挂车头）。
   * 漂移亮格：按相机到车底盘距离算 podBlend 权重，带外纯视线 / 纯车头，带内逐顶点线性插值；权重 ≥ 0.5 记 'view'，否则 'car'。收起条件与改前一致。
   */
  update(show: BoardShow | null, pose: KartPose | null, t: number, view?: PodView | null): void
  /** 主画面相机此刻的位姿（牌网格局部系，复用同一个对象）；还没画过一帧主画面 = null。 */
  view(): PodView | null
  dispose(): void
}

const vcount = (b: Bucket): number => {
  let n = 0
  for (const p of b.parts) n += p.geo.index ? p.geo.index.count : p.geo.attributes.position.count
  return n
}

export function createBoard(ctx: Pick<ModCtx, 'toon'>): Board {
  const [cx, cz] = KART_C
  const wx = cx + FACE_X
  const tz = cz + KART_TOWER.z
  const gy = groundHeight(cx + KART_TOWER.x, tz)
  const bucket = new Bucket()
  // 牌面局部系：原点 = 牌面中心（塔西立面外），ry = −π/2 → 局部 +z 朝 −x（迎车），局部 +x = 世界 +z（字从左往右）
  const k = new Kit(bucket).at(wx, gy, tz, -Math.PI / 2)
  k.box(PLATE, 2.75, 2.2, 0.06, 0, 4.08, -0.05)
  k.box(0x8b9099, 2.85, 0.06, 0.1, 0, 5.2, -0.05)
  k.box(0x8b9099, 2.85, 0.06, 0.1, 0, 2.96, -0.05)

  const z0 = 0.0
  const lamps: { v0: number; v1: number }[] = []
  for (let i = 0; i < 5; i++) {
    const v0 = vcount(bucket)
    k.plane(LAMP_OFF, 0.24, 0.24, (i - 2) * 0.42, 4.88, z0)
    lamps.push({ v0, v1: vcount(bucket) })
  }
  /** 一格点阵：左上角 (x0, y0)，返回每个点的顶点段（亮点才建 = 静态字；all = 数字全点阵）。 */
  const glyph = (rows: readonly string[], x0: number, y0: number, all: boolean, base: number) => {
    const out: { v0: number; on: boolean[] } = { v0: vcount(bucket), on: [] }
    for (let r = 0; r < rows.length; r++) {
      for (let c = 0; c < rows[r].length; c++) {
        const on = rows[r][c] === '#'
        if (!on && !all) continue
        k.plane(all ? DIM : base, DOT, DOT, x0 + c * PITCH, y0 - r * PITCH, z0)
        out.on.push(on)
      }
    }
    return out
  }
  // 行一「圈 n/N」：11 + 2 + 5 + 1 + 5 + 1 + 5 = 30 列
  const w1 = 30 * PITCH
  let x = -w1 / 2 + DOT / 2
  const y1 = 4.58
  glyph(G_QUAN, x, y1, false, AMBER)
  x += 13 * PITCH
  const dLap = glyph(DIGITS[1], x, y1 - 2 * PITCH, true, AMBER)
  x += 6 * PITCH
  glyph(G_SLASH, x, y1 - 2 * PITCH, false, AMBER)
  x += 6 * PITCH
  const dLaps = glyph(DIGITS[1], x, y1 - 2 * PITCH, true, AMBER)
  // 行二「第 n 名」：11 + 2 + 5 + 2 + 11 = 31 列
  const w2 = 31 * PITCH
  x = -w2 / 2 + DOT / 2
  const y2 = 3.76
  glyph(G_DI, x, y2, false, AMBER)
  x += 13 * PITCH
  const dRank = glyph(DIGITS[1], x, y2 - 2 * PITCH, true, AMBER)
  x += 7 * PITCH
  glyph(G_MING, x, y2, false, AMBER)
  // 蓄力条：6 格（位置每帧按玩家车位姿重写；不亮 = 塌成零面积）
  const pod0 = vcount(bucket)
  for (let i = 0; i < POD_N; i++) k.plane(POD_ON, 0.01, 0.01, 0, 0, 0)
  const total = vcount(bucket)
  const tri = Math.round(total / 3)

  const g = bucket.build()
  if (!g) return { mesh: null, tri: 0, pod: 'off', update() {}, view: () => null, dispose() {} }
  // 包围球罩住整个场地（蓄力条跟着车满场跑）
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(cx, gy + 2, cz), 48)
  const pos = g.attributes.position as THREE.BufferAttribute
  const col = g.attributes.color as THREE.BufferAttribute
  pos.setUsage(THREE.DynamicDrawUsage)
  col.setUsage(THREE.DynamicDrawUsage)
  const mat = ctx.toon.make
    ? ctx.toon.make({ key: 'kart-race-board-glow', night: true, side: THREE.DoubleSide })
    : ctx.toon.slot('night', g)
  mat.emissiveIntensity = 0.9
  const mesh = new THREE.Mesh(g, mat)
  mesh.name = 'europe.kart-race-board'
  mesh.matrixAutoUpdate = false
  mesh.castShadow = false
  mesh.visible = false
  let pod: PodMode = 'off'
  let liveCam: THREE.Camera | null = null
  const inv = new THREE.Matrix4()
  const live = podView()
  /** 混合带内单格 6 顶点暂存（一次分配，每帧 0 分配）。 */
  const tmpV = new Float32Array(18)
  const tmpC = new Float32Array(18)
  mesh.onBeforeRender = (renderer, _scene, camera) => {
    if (renderer.getRenderTarget() === null && (camera as THREE.PerspectiveCamera).isPerspectiveCamera) liveCam = camera
  }

  const tmp = new THREE.Color()
  const P = pos.array as Float32Array
  const C = col.array as Float32Array
  let dirty0 = Infinity
  let dirty1 = -1
  const fill = (v0: number, v1: number, hex: number) => {
    tmp.setHex(hex)
    for (let v = v0; v < v1; v++) {
      if (C[v * 3] === tmp.r && C[v * 3 + 1] === tmp.g && C[v * 3 + 2] === tmp.b) continue
      C[v * 3] = tmp.r
      C[v * 3 + 1] = tmp.g
      C[v * 3 + 2] = tmp.b
      dirty0 = Math.min(dirty0, v)
      dirty1 = Math.max(dirty1, v + 1)
    }
  }
  const digit = (d: { v0: number; on: boolean[] }, n: number) => {
    const rows = n >= 0 && n <= 9 ? DIGITS[n] : null
    for (let i = 0; i < d.on.length; i++) {
      const r = Math.floor(i / 5)
      const c = i % 5
      fill(d.v0 + i * 6, d.v0 + i * 6 + 6, rows && rows[r][c] === '#' ? AMBER : DIM)
    }
  }
  // 蓄力条几何：车局部 (lx, ly, lz) → 世界写进 dst[v0·3 …]；面朝车手（DoubleSide 不管绕序）
  let podUp = false
  const quadAt = (dst: Float32Array, v0: number, p: KartPose, bx: number, by: number, bz: number, lx: number, ly: number, lz: number, w: number, h: number) => {
    const s = Math.sin(p.yaw)
    const c = Math.cos(p.yaw)
    const cr = Math.cos(p.roll)
    const sr = Math.sin(p.roll)
    // 车局部 +x（横）→ 世界 (c, 0, −s) = 车手左向，+z（前）→ (s, 0, c)；侧倾只转横向
    // 横向取反 = 沿车手右向排（与 podViewQuad 沿相机 r 同向）：两锚格序 / 角序一致，混合带逐顶点插值不对穿坍缩
    const hw = w / 2
    const hh = h / 2
    for (let i = 0; i < 6; i++) {
      const X = -(lx + QUAD_L[i][0] * hw)
      const Y = ly + QUAD_L[i][1] * hh
      const o = (v0 + i) * 3
      dst[o] = bx + X * cr * c + lz * s
      dst[o + 1] = by + Y + X * sr
      dst[o + 2] = bz - X * cr * s + lz * c
    }
  }
  const collapse = (v0 = pod0, v1 = total) => {
    for (let v = v0; v < v1; v++) {
      P[v * 3] = cx
      P[v * 3 + 1] = gy
      P[v * 3 + 2] = cz
    }
  }
  collapse()

  return {
    mesh,
    tri,
    get pod() {
      return pod
    },
    view() {
      if (!liveCam) return null
      inv.copy(mesh.matrixWorld).invert()
      return viewFromCamera(liveCam, inv, live)
    },
    update(show, pose, t, view = null) {
      dirty0 = Infinity
      dirty1 = -1
      const lit = show ? show.lit : 0
      for (let i = 0; i < lamps.length; i++) fill(lamps[i].v0, lamps[i].v1, show?.green ? GREEN : i < lit ? RED : LAMP_OFF)
      digit(dLap, show ? show.lap : -1)
      digit(dLaps, show ? show.laps : -1)
      digit(dRank, show ? show.rank : -1)
      if (show && pose && (show.drift || show.flash || show.boost)) {
        // 车头仪表位：眼前 0.9 m、低 0.33 m，6 格共宽 0.24 m（约 15° 视角），落在提示条上方不挡路；只画亮格
        const bx = cx + pose.x
        const bz = cz + pose.z
        const by = groundHeight(bx, bz) + 0.045
        const w = view !== null ? podBlend(Math.hypot(view.ex - bx, view.ey - by, view.ez - bz)) : 0
        const n = show.boost || show.flash ? POD_N : Math.floor(show.charge * POD_N + 1e-6)
        const blink = Math.floor(t / 0.08) % 2 === 0
        for (let i = 0; i < POD_N; i++) {
          const v0 = pod0 + i * 6
          if (i >= n) {
            collapse(v0, v0 + 6)
            continue
          }
          const lx = (i - (POD_N - 1) / 2) * POD_GAP
          if (w >= 1 && view) podViewQuad(P, v0, i, view)
          else if (w <= 0 || !view) quadAt(P, v0, pose, bx, by, bz, lx, POD_Y, POD_Z, POD_W, POD_H)
          else {
            podViewQuad(tmpV, 0, i, view)
            quadAt(tmpC, 0, pose, bx, by, bz, lx, POD_Y, POD_Z, POD_W, POD_H)
            const o = v0 * 3
            for (let j = 0; j < 18; j++) P[o + j] = tmpC[j] + (tmpV[j] - tmpC[j]) * w
          }
          fill(v0, v0 + 6, show.boost ? POD_FULL : show.flash ? (blink ? POD_FULL : POD_ON) : n >= POD_N ? POD_HOT : POD_ON)
        }
        pos.clearUpdateRanges()
        pos.addUpdateRange(pod0 * 3, (total - pod0) * 3)
        pos.needsUpdate = true
        podUp = true
        pod = w >= 0.5 ? 'view' : 'car'
      } else {
        if (podUp) {
          collapse()
          pos.clearUpdateRanges()
          pos.addUpdateRange(pod0 * 3, (total - pod0) * 3)
          pos.needsUpdate = true
          podUp = false
        }
        pod = 'off'
      }
      if (dirty1 > dirty0) {
        col.clearUpdateRanges()
        col.addUpdateRange(dirty0 * 3, (dirty1 - dirty0) * 3)
        col.needsUpdate = true
      }
    },
    dispose() {
      liveCam = null
      mesh.onBeforeRender = () => {}
      g.dispose()
    },
  }
}
