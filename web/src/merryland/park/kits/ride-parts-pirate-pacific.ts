// @frame plan
/**
 * IDOK-644 海盗区 + 南太平洋区设备公共部件。
 *
 * - partRig：一组刚体部件（座舱 / 船 / 车厢 / 摆臂，≤ 16 件）合成 1 个网格 1 DC，顶点属性 aPart 选 uniform mat4 uParts[i]。
 *   部件在各自局部系里画，pose(t, i, out) 写「部件 → 园区 root 局部系」矩阵。只在上一帧真画过且相机够近时才写矩阵。
 *   材质不带近镜头让镜（clear），第一视角坐进座舱时护杠 / 前排座椅照常可见。
 * - rigSeat：把部件局部系里的「眼睛点 + 视线」换成 registerSeat 用的 SeatFn（随部件运动）。
 * - 静态小件：围栏、闸门、台阶、操作亭、护杠座椅、坐姿乘客、夜光招牌（全部画进调用方给的 Kit / Place，零新增 DC）。
 */
import * as THREE from 'three'
import { Bucket, Kit } from '../../kit.ts'
import type { ParkBuild } from '../build.ts'
import type { SeatFn } from '../life/seats.ts'
import { createToonMaterial } from '../style/toon.ts'
import { glow, sign, signH, type AtlasKey, type Place } from './legacy.ts'

export const PART_MAX = 16

export interface PartRigOpts {
  /** 网格名后缀 + 材质程序键（每个 rig 独立键）。 */
  readonly name: string
  readonly parts: number
  /** 全部部件运动包络的包围球（root 局部系）。 */
  readonly center: readonly [number, number, number]
  readonly radius: number
  /** 相机离包围球面超过此距离就不再推进（m，默认 160）。 */
  readonly updateM?: number
  /** park.ts 180 m 外整组不画（小设施；大设施远景要可见的别开）。 */
  readonly hideFar?: boolean
  /** hideFar 的隐藏距离（m，缺省 park.ts RIDE_SHOW_M = 180；按组心水平距离）。 */
  readonly showM?: number
}

export interface PartRig {
  readonly mesh: THREE.Mesh | null
  readonly triangles: number
}

const PART_PARS = /* glsl */ `
attribute float aPart;
uniform mat4 uParts[ ${PART_MAX} ];
`
const PART_NORMAL = /* glsl */ `
vec3 objectNormal = mat3( uParts[ int( aPart + 0.5 ) ] ) * vec3( normal );
#ifdef USE_TANGENT
vec3 objectTangent = vec3( tangent.xyz );
#endif
`
const PART_BEGIN = /* glsl */ `
vec3 transformed = ( uParts[ int( aPart + 0.5 ) ] * vec4( position, 1.0 ) ).xyz;
`

/** 多件刚体 → 1 网格。draw(i, k) 在部件局部系画第 i 件；pose 写部件 → root 局部矩阵。 */
export function partRig(
  b: ParkBuild,
  o: PartRigOpts,
  draw: (i: number, k: Kit) => void,
  pose: (t: number, i: number, out: THREE.Matrix4) => void,
): PartRig {
  const n = Math.min(PART_MAX, o.parts)
  const geos: { g: THREE.BufferGeometry; i: number }[] = []
  for (let i = 0; i < n; i++) {
    const bucket = new Bucket()
    draw(i, new Kit(bucket))
    const g = bucket.build()
    if (g) geos.push({ g, i })
  }
  if (!geos.length) return { mesh: null, triangles: 0 }
  let count = 0
  for (const { g } of geos) count += g.attributes.position.count
  const pos = new Float32Array(count * 3)
  const nor = new Float32Array(count * 3)
  const col = new Float32Array(count * 3)
  const part = new Float32Array(count)
  let at = 0
  for (const { g, i } of geos) {
    const c = g.attributes.position.count
    pos.set(g.attributes.position.array as Float32Array, at * 3)
    nor.set(g.attributes.normal.array as Float32Array, at * 3)
    col.set(g.attributes.color.array as Float32Array, at * 3)
    part.fill(i, at, at + c)
    at += c
    g.dispose()
  }
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3))
  geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3))
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3))
  geo.setAttribute('aPart', new THREE.BufferAttribute(part, 1))
  const [cx, cy, cz] = o.center
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(cx, cy, cz), o.radius)

  const mats = Array.from({ length: PART_MAX }, () => new THREE.Matrix4())
  const mat = createToonMaterial(b.toon.tier, { key: `pp-rig-${o.name}`, ink: true, soffit: true, uniforms: { uParts: { value: mats } } }, b.toon.uniforms)
  const toonCompile = mat.onBeforeCompile
  mat.onBeforeCompile = (shader, renderer) => {
    toonCompile.call(mat, shader, renderer)
    let v = shader.vertexShader
    v = v.replace('#include <common>', () => `#include <common>\n${PART_PARS}`)
    v = v.replace('#include <beginnormal_vertex>', () => PART_NORMAL)
    v = v.replace('#include <begin_vertex>', () => PART_BEGIN)
    shader.vertexShader = v
  }
  const mesh = new THREE.Mesh(geo, mat)
  mesh.name = `mld-pp-${o.name}`
  mesh.castShadow = false
  mesh.receiveShadow = false
  mesh.matrixAutoUpdate = false
  mesh.updateMatrix()
  if (o.hideFar) {
    // park.ts 按组 position 与玩家的水平距离判远近 → 组放在包围球心，网格反向平移回 root 局部系
    const g = new THREE.Group()
    g.name = `mld-pp-${o.name}-rig`
    g.userData.mldRide = true
    if (o.showM !== undefined) g.userData.mldRideShowM = o.showM
    g.position.set(cx, 0, cz)
    mesh.position.set(-cx, 0, -cz)
    mesh.updateMatrix()
    g.add(mesh)
    b.root.add(g)
  } else b.root.add(mesh)

  const apply = (t: number) => {
    for (let i = 0; i < n; i++) pose(t, i, mats[i])
  }
  apply(0)
  // 上一帧画过才推进（视锥剔除 / mldRide 隐藏时 onBeforeRender 不触发）；相机到包围球面的距离同帧量。
  let seen = false
  let camD = Infinity
  const w = new THREE.Vector3()
  const cam = new THREE.Vector3()
  mesh.onBeforeRender = (_r, _s, camera) => {
    seen = true
    w.set(cx, cy, cz).applyMatrix4(mesh.matrixWorld)
    cam.setFromMatrixPosition(camera.matrixWorld)
    camD = cam.distanceTo(w) - o.radius
  }
  const near = o.updateM ?? 160
  b.animators.push(t => {
    if (!seen) return
    seen = false
    if (camD > near) return
    apply(t)
  })
  return { mesh, triangles: count / 3 }
}

/** 部件局部系的眼睛点 + 视线 → SeatFn（pose 与 partRig 同一个函数；gate 返回 false = 此刻不在座位上）。 */
export function rigSeat(
  pose: (t: number, i: number, out: THREE.Matrix4) => void,
  part: number,
  eye: readonly [number, number, number],
  look: readonly [number, number, number],
): SeatFn {
  const m = new THREE.Matrix4()
  return (t, seat, fwd) => {
    pose(t, part, m)
    seat.set(eye[0], eye[1], eye[2]).applyMatrix4(m)
    fwd.set(look[0], look[1], look[2]).transformDirection(m)
    return true
  }
}

// ── 静态小件（局部系：x 右、y 上、z 前） ─────────────────────────────────

export const FENCE = 0x2b2f36
export const FENCE_RAIL = 0xf2c21a
export const GATE_Y = 0xf5c400
export const BAR_Y = 0xeab308
export const STEEL = 0x8e959c
export const CONCRETE = 0xb9b4aa

/** 直线安全围栏：立柱每 ≈ 1.6 m，上下两道扶手（扶手黄、立柱深灰）。 */
export function fenceLine(k: Kit, ax: number, az: number, bx: number, bz: number, h = 1.1, y = 0, rail = FENCE_RAIL): void {
  const dx = bx - ax
  const dz = bz - az
  const len = Math.hypot(dx, dz)
  if (len < 0.05) return
  const ry = Math.atan2(dx, dz)
  const mx = (ax + bx) / 2
  const mz = (az + bz) / 2
  const n = Math.max(1, Math.round(len / 2.8))
  for (let i = 0; i <= n; i++) k.block(FENCE, 0.09, h, 0.09, ax + (dx * i) / n, y, az + (dz * i) / n)
  k.box(rail, 0.08, 0.08, len, mx, y + h, mz, ry)
  k.box(FENCE, 0.05, 0.05, len, mx, y + h * 0.5, mz, ry)
}

/** 折线围栏（closed = 首尾相接）。 */
export function fencePath(k: Kit, pts: readonly (readonly [number, number])[], h = 1.1, y = 0, closed = false): void {
  const m = closed ? pts.length : pts.length - 1
  for (let i = 0; i < m; i++) {
    const a = pts[i]
    const c = pts[(i + 1) % pts.length]
    fenceLine(k, a[0], a[1], c[0], c[1], h, y)
  }
}

/** 圆周围栏（a0 → a1 弧，seg 段；角度 0 = +z，顺 +x 方向增）。 */
export function fenceArc(k: Kit, r: number, a0: number, a1: number, seg: number, h = 1.1, y = 0): void {
  for (let i = 0; i < seg; i++) {
    const u0 = a0 + ((a1 - a0) * i) / seg
    const u1 = a0 + ((a1 - a0) * (i + 1)) / seg
    fenceLine(k, Math.sin(u0) * r, Math.cos(u0) * r, Math.sin(u1) * r, Math.cos(u1) * r, h, y)
  }
}

/** 黄色平开闸门（门框 + 竖栅；门洞朝局部 z）。 */
export function gate(k: Kit, x: number, z: number, ry: number, w = 1.1, y = 0): void {
  const g = k.at(x, y, z, ry)
  for (const e of [-1, 1]) g.block(FENCE, 0.12, 1.25, 0.12, (e * w) / 2, 0, 0)
  g.box(GATE_Y, w, 0.09, 0.07, 0, 1.0, 0)
  g.box(GATE_Y, w, 0.07, 0.07, 0, 0.4, 0)
}

/** 台阶：自 (x, y0, z) 起沿局部 ry 方向的 +z 上升到 h，宽 w；侧边扶手。 */
export function stairs(k: Kit, x: number, z: number, ry: number, w: number, h: number, c = CONCRETE, y0 = 0, rail = true): void {
  const n = Math.max(2, Math.round(h / 0.18))
  const run = 0.3
  const s = k.at(x, y0, z, ry)
  for (let i = 0; i < n; i++) s.block(c, w, (h * (i + 1)) / n, run, 0, 0, i * run + run / 2)
  if (!rail) return
  const L = n * run
  for (const e of [-1, 1]) {
    const sx = e * (w / 2 - 0.05)
    s.beam(FENCE_RAIL, new THREE.Vector3(sx, 0.95, 0), new THREE.Vector3(sx, h + 0.95, L), 0.07)
    s.block(FENCE, 0.07, 0.95, 0.07, sx, 0, 0.05)
    s.block(FENCE, 0.07, 0.95, 0.07, sx, h, L - 0.05)
  }
}

/** 操作亭：墙体 + 三面窗带（夜亮）+ 平顶挑檐 + 控制台；正面朝局部 +z。 */
export function booth(p: Place, x: number, z: number, ry: number, w: number, d: number, h: number, wall: number, roof: number, y = 0): void {
  const k = p.k.at(x, y, z, ry)
  const nk = p.neon.at(x, y, z, ry)
  k.block(wall, w, h, d, 0, 0, 0)
  k.block(roof, w + 0.5, 0.22, d + 0.5, 0, h, 0)
  k.block(0x2a2a2e, w * 0.9, 0.12, d * 0.9, 0, h + 0.22, 0)
  nk.box(0xbfe6ff, w * 0.8, h * 0.32, 0.06, 0, h * 0.62, d / 2 + 0.02)
  nk.box(0xbfe6ff, 0.06, h * 0.32, d * 0.6, w / 2 + 0.02, h * 0.62, 0)
  nk.box(0xbfe6ff, 0.06, h * 0.32, d * 0.6, -w / 2 - 0.02, h * 0.62, 0)
  k.box(0x3a3f47, w * 0.7, 0.12, 0.45, 0, h * 0.42, d / 2 + 0.2)
  for (let i = 0; i < 3; i++) nk.box([0xff3b30, 0x34c759, 0xffcc00][i], 0.1, 0.06, 0.1, -0.3 + i * 0.3, h * 0.42 + 0.09, d / 2 + 0.25)
  k.block(0x5a4a3a, 0.8, 2.0, 0.06, w / 2 - 0.6, 0, -d / 2 - 0.02)
}

/** 护杠座椅（乘客面朝局部 +z）：座垫 + 靠背 + U 形压肩 / 横杠。 */
export function barSeat(k: Kit, x: number, y: number, z: number, ry: number, c: number, bar = BAR_Y, shoulder = false, w = 0.6): void {
  const s = k.at(x, y, z, ry)
  s.box(c, w, 0.14, 0.55, 0, 0.07, 0)
  s.box(c, w, 0.75, 0.14, 0, 0.45, -0.25)
  if (shoulder) {
    // 压肩：靠背顶两侧过肩 → 胸前下垂 → 胸前横握杆（第一视角在画面左右下角可见，不挡眼）
    for (const e of [-1, 1]) {
      s.box(bar, 0.09, 0.12, 0.34, e * w * 0.36, 0.86, -0.12)
      s.box(bar, 0.08, 0.44, 0.08, e * w * 0.36, 0.62, 0.08, 0, -0.45)
    }
    s.box(bar, w * 0.78, 0.08, 0.08, 0, 0.42, 0.2)
  } else {
    s.box(bar, w * 0.9, 0.09, 0.09, 0, 0.5, 0.26)
    for (const e of [-1, 1]) s.box(bar, 0.07, 0.36, 0.07, (e * w * 0.45), 0.32, 0.26)
  }
}

const SHIRT = [0xe53935, 0x1e88e5, 0xfdd835, 0x43a047, 0x8e24aa, 0xfb8c00, 0xf5f5f5, 0x00acc1] as const
const SKIN = [0xf2d0b0, 0xe8b890, 0xc99a74] as const
const HAIR = [0x1c1712, 0x3b2a1e, 0x6d4c2f] as const

/** 坐姿乘客（面朝局部 +z；arms = 举手）。i 选配色。 */
export function rider(k: Kit, x: number, y: number, z: number, ry: number, i: number, arms = false): void {
  const r = k.at(x, y, z, ry)
  r.box(0x2a3a5a, 0.36, 0.14, 0.42, 0, 0.21, 0.08)
  r.box(SHIRT[i % SHIRT.length], 0.38, 0.5, 0.24, 0, 0.5, -0.12)
  r.ball(SKIN[i % SKIN.length], 0.14, 0, 0.92, -0.1, 6, 4)
  r.box(HAIR[(i >> 1) % HAIR.length], 0.26, 0.09, 0.26, 0, 1.03, -0.13)
  if (arms) for (const e of [-1, 1]) r.box(SKIN[i % SKIN.length], 0.09, 0.5, 0.09, e * 0.24, 0.95, -0.08, 0, 0, e * 0.25)
}

/** 夜光招牌：底板（深色）+ 图集原名招牌 + 霓虹边框（neon）+ 光晕。正面朝局部 ry 方向；牌心离 Place 原点高 ly。 */
export function litSign(p: Place, key: AtlasKey, w: number, lx: number, ly: number, lz: number, ry = 0, back = 0x1f2a36, edge = 0xffd08a): void {
  const h = signH(key, w)
  const k = p.k.at(lx, ly, lz, ry)
  const nk = p.neon.at(lx, ly, lz, ry)
  k.box(back, w + 0.5, h + 0.4, 0.16, 0, 0, -0.1)
  nk.box(edge, w + 0.56, 0.09, 0.08, 0, (h + 0.4) / 2, 0)
  nk.box(edge, w + 0.56, 0.09, 0.08, 0, -(h + 0.4) / 2, 0)
  for (const e of [-1, 1]) nk.box(edge, 0.09, h + 0.46, 0.08, (e * (w + 0.5)) / 2, 0, 0)
  sign(p, key, w, lx + Math.sin(ry) * 0.02, ly, lz + Math.cos(ry) * 0.02, ry)
  glow(p, lx + Math.sin(ry) * 0.6, ly + h / 2 + 0.3, lz + Math.cos(ry) * 0.6, 0xfff0d0, Math.min(2.2, 0.6 + w * 0.25))
}

/** 灯泡串（chase 桶跑马灯）：a → b 共 n 颗。 */
export function bulbs(k: Kit, ax: number, ay: number, az: number, bx: number, by: number, bz: number, n: number, c = 0xffe08a, s = 0.14): void {
  for (let i = 0; i < n; i++) {
    const u = n > 1 ? i / (n - 1) : 0
    k.phase = (i % 8) / 8
    k.box(c, s, s, s, ax + (bx - ax) * u, ay + (by - ay) * u, az + (bz - az) * u)
  }
  k.phase = 0
}
