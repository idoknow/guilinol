/**
 * IDOK-644 西部 / 梦幻两区设施公共部件：安全围栏、操作亭、台阶、过肩护杠座椅、骨 / 解析座位。
 * 只给 park/lands/west、park/lands/dream 用；画笔都在调用方的局部系里（Place.k.at(...) 派生）。
 */
import * as THREE from 'three'
import { Bucket, Kit } from '../../kit.ts'
import type { SeatFn } from '../life/seats.ts'
import type { Place } from './legacy.ts'

const TAU = Math.PI * 2

/** 两点间直段围栏：柱距 ≈ step，两道横栏。 */
export function fenceLine(k: Kit, ax: number, az: number, bx: number, bz: number, post: number, rail: number, h = 1.1, step = 2.2): void {
  const len = Math.hypot(bx - ax, bz - az)
  if (len < 0.05) return
  const n = Math.max(1, Math.round(len / step))
  const yaw = Math.atan2(bx - ax, bz - az)
  for (let i = 0; i <= n; i++) k.block(post, 0.12, h + 0.08, 0.12, ax + ((bx - ax) * i) / n, 0, az + ((bz - az) * i) / n)
  for (const y of [h * 0.5, h]) k.box(rail, 0.07, 0.08, len, (ax + bx) / 2, y, (az + bz) / 2, yaw)
}

/** 环形围栏（半径 r、n 段弦）；gap = [留口中心角（0 = 局部 +z，逆时针看 +x 为 π/2）, 半宽角]。 */
export function fenceRing(k: Kit, r: number, n: number, post: number, rail: number, h = 1.1, gap?: readonly [number, number]): void {
  for (let i = 0; i < n; i++) {
    const a0 = (i / n) * TAU
    const a1 = ((i + 1) / n) * TAU
    if (gap) {
      const d = Math.abs(((((a0 + a1) / 2 - gap[0]) % TAU) + TAU + Math.PI) % TAU - Math.PI)
      if (d < gap[1]) continue
    }
    const x0 = Math.sin(a0) * r
    const z0 = Math.cos(a0) * r
    const x1 = Math.sin(a1) * r
    const z1 = Math.cos(a1) * r
    k.block(post, 0.12, h + 0.08, 0.12, x0, 0, z0)
    k.block(post, 0.12, h + 0.08, 0.12, x1, 0, z1)
    const len = Math.hypot(x1 - x0, z1 - z0)
    const yaw = Math.atan2(x1 - x0, z1 - z0)
    for (const y of [h * 0.5, h]) k.box(rail, 0.07, 0.08, len, (x0 + x1) / 2, y, (z0 + z1) / 2, yaw)
  }
}

/** 操作亭（门 / 窗朝局部 +z）：底座 + 墙 + 大窗（夜亮）+ 四坡顶 + 控制台。 */
export function booth(p: Place, x: number, z: number, ry: number, wall: number, roof: number, trim: number, mobile = false, y = 0): void {
  const k = p.k.at(x, y, z, ry)
  k.block(0x8a8478, 2.0, 0.25, 1.8, 0, 0, 0)
  k.block(wall, 1.8, 2.3, 1.6, 0, 0.25, 0)
  k.cone(roof, 1.65, 0.9, 4, 0, 2.55, 0, Math.PI / 4)
  k.box(trim, 1.95, 0.14, 1.75, 0, 2.55, 0)
  p.neon.at(x, y, z, ry).box(0xfff0c8, 1.3, 0.7, 0.06, 0, 1.75, 0.81)
  if (mobile) return
  k.box(trim, 1.4, 0.08, 0.3, 0, 1.25, 0.9)
  k.box(0x3a3a44, 0.9, 0.08, 0.35, 0, 1.2, 0.55)
  k.box(0xd83a2a, 0.12, 0.06, 0.12, -0.2, 1.27, 0.55)
  k.box(0x3ac83a, 0.12, 0.06, 0.12, 0.15, 1.27, 0.55)
}

/** 台阶：n 级，从 (x, z) 向局部 -z 方向（朝站台）升到 h。 */
export function steps(k: Kit, x: number, z: number, ry: number, w: number, h: number, n: number, c: number, run = 0.32): void {
  const s = k.at(x, 0, z, ry)
  for (let i = 0; i < n; i++) s.block(c, w, (h * (i + 1)) / n, run, 0, 0, -i * run)
}

/**
 * 过肩护杠座椅（坐者朝局部 +z）：靠背 + 座面 + 黄色 U 形护杠；rider = 画一位乘客。原点 = 座面中心（座面顶 y = 0.06）。
 * 桌面档 5 件（+ 乘客躯干 / 斜伸的腿 / 头 3 件）；mobile 只画靠背块 + 护杠、不画乘客。
 */
export function harnessSeat(k: Kit, x: number, y: number, z: number, ry: number, seat: number, bar: number, rider: number | null, mobile = false, head = 0xf2d0b0): void {
  const s = k.at(x, y, z, ry)
  if (mobile) {
    s.block(seat, 0.56, 1.0, 0.5, 0, -0.06, -0.12)
    s.box(bar, 0.5, 0.16, 0.18, 0, 0.62, 0.26)
    return
  }
  // 桌面：座面 + 靠背 + 两根下压侧杆 + 前护杠（第一视角左右两侧 + 正前都看得见）；乘客 = 躯干 + 斜伸的腿 + 头
  s.box(seat, 0.56, 0.12, 0.5, 0, 0, 0)
  s.box(seat, 0.6, 1.05, 0.14, 0, 0.55, -0.27)
  for (const e of [-1, 1]) s.box(bar, 0.09, 0.62, 0.09, e * 0.24, 0.62, 0.02, 0, -0.35)
  s.box(bar, 0.52, 0.16, 0.18, 0, 0.42, 0.24)
  if (rider === null) return
  s.box(rider, 0.38, 0.55, 0.26, 0, 0.36, -0.06)
  s.box(0x2a3a5a, 0.32, 0.66, 0.16, 0, -0.14, 0.27, 0, -0.67)
  s.ball(head, 0.17, 0, 0.82, -0.02, 5, 3)
}

/**
 * 骨上的座位：rest = 骨原点世界矩阵，pose = 同一根骨的 pose；eye / dir 在骨局部系。
 * 返回 registerSeat 用的回调（座位 = rest·pose(t)·eye，朝向 = 同矩阵变换 dir）。
 */
export function boneSeat(rest: THREE.Matrix4, pose: (t: number, out: THREE.Matrix4) => void, eye: THREE.Vector3, dir: THREE.Vector3): SeatFn {
  const m = new THREE.Matrix4()
  const r = rest.clone()
  const e = eye.clone()
  const d = dir.clone()
  return (t, seat, fwd) => {
    m.identity()
    pose(t, m)
    m.premultiply(r)
    seat.copy(e).applyMatrix4(m)
    fwd.copy(d).transformDirection(m)
    return true
  }
}

/** 局部系折线路径（[x, y, z] 点列，闭合）按弧长取点：返回位置与切向（写入 out / dir）。 */
export class LoopPath {
  readonly pts: readonly THREE.Vector3[]
  readonly acc: number[] = [0]
  readonly length: number
  constructor(pts: readonly (readonly [number, number, number])[], closed = true) {
    const v = pts.map(q => new THREE.Vector3(q[0], q[1], q[2]))
    if (closed) v.push(v[0].clone())
    this.pts = v
    for (let i = 1; i < v.length; i++) this.acc.push(this.acc[i - 1] + v[i].distanceTo(v[i - 1]))
    this.length = this.acc[this.acc.length - 1]
  }
  at(s: number, out: THREE.Vector3, dir?: THREE.Vector3): void {
    const L = this.length
    const u = Math.min(L, Math.max(0, s))
    let i = 1
    while (i < this.acc.length - 1 && this.acc[i] < u) i++
    const a = this.pts[i - 1]
    const b = this.pts[i]
    const seg = this.acc[i] - this.acc[i - 1]
    const f = seg > 1e-6 ? (u - this.acc[i - 1]) / seg : 0
    out.lerpVectors(a, b, f)
    if (dir) {
      dir.subVectors(b, a)
      // 拐角前 0.8 m 起把朝向往下一段转（相机不在折点瞬间甩头）
      const left = this.acc[i] - u
      if (left < 0.8 && i + 1 < this.pts.length) {
        const n = new THREE.Vector3().subVectors(this.pts[i + 1], b)
        dir.normalize().lerp(n.normalize(), (0.8 - left) / 1.6)
      }
    }
  }
}

/** 解析座位：place 局部系里的位置 / 朝向函数 → 园区 root 局部系（Place 矩阵 = p.k.m）。 */
export function localSeat(p: Place, fn: (t: number, eye: THREE.Vector3, dir: THREE.Vector3) => boolean): SeatFn {
  const m = p.k.m.clone()
  const e = new THREE.Vector3()
  const d = new THREE.Vector3()
  return (t, seat, fwd) => {
    if (!fn(t, e, d)) return false
    seat.copy(e).applyMatrix4(m)
    fwd.copy(d).transformDirection(m)
    return true
  }
}

/** 一段尖头木栅（西部堡垒风）：沿弧 r、a0 → a1（0 = 局部 +z），高 h0 … h0 + dh 交错。 */
export function palisade(k: Kit, r: number, a0: number, a1: number, h0: number, dh: number, c: number, cTip: number, mobile = false): void {
  const len = Math.abs(a1 - a0) * r
  if (mobile) {
    const n = Math.max(2, Math.round(len / 2.4))
    for (let i = 0; i < n; i++) {
      const a = a0 + ((a1 - a0) * (i + 0.5)) / n
      const h = h0 + (i % 2) * dh * 0.6
      k.block(c, (len / n) * 1.02, h, 0.35, Math.sin(a) * r, 0, Math.cos(a) * r, a + Math.PI / 2)
    }
    return
  }
  // 桌面：1 m 一根方木桩（开口四棱，底 / 顶不画）+ 四棱尖 + 内侧一道横栏
  const n = Math.max(3, Math.round(len / 1.0))
  for (let i = 0; i <= n; i++) {
    const a = a0 + ((a1 - a0) * i) / n
    const h = h0 + ((i * 7) % 5) * (dh / 4)
    const x = Math.sin(a) * r
    const z = Math.cos(a) * r
    k.cyl(c, 0.32, 0.3, h, 4, x, 0, z, a + Math.PI / 4, 0, 0, true)
    k.cone(cTip, 0.32, 0.55, 4, x, h, z, a + Math.PI / 4)
  }
  const m = Math.max(2, Math.round(len / 3))
  for (let j = 0; j < m; j++) {
    const b0 = a0 + ((a1 - a0) * j) / m
    const b1 = a0 + ((a1 - a0) * (j + 1)) / m
    const x0 = Math.sin(b0) * (r - 0.3)
    const z0 = Math.cos(b0) * (r - 0.3)
    const x1 = Math.sin(b1) * (r - 0.3)
    const z1 = Math.cos(b1) * (r - 0.3)
    k.box(c, 0.16, 0.22, Math.hypot(x1 - x0, z1 - z0), (x0 + x1) / 2, h0 * 0.6, (z0 + z1) / 2, Math.atan2(x1 - x0, z1 - z0))
  }
}

/**
 * 滑道 / 水槽：沿折线扫一条 U 形槽（内外两层面 + 槽沿），每段 16 三角（rim = false 时 12）。
 * pts 为槽底中线（局部系），w = 内宽，wall = 内壁高，th = 壁厚。法线按面朝向逐面校正，单面材质也不漏面。
 */
export function trough(pts: readonly (readonly [number, number, number])[], w: number, wall: number, th: number, rim = true): THREE.BufferGeometry {
  const P = pts.map(q => new THREE.Vector3(q[0], q[1], q[2]))
  const up = new THREE.Vector3(0, 1, 0)
  const frames = P.map((q, i) => {
    const t = new THREE.Vector3().subVectors(P[Math.min(i + 1, P.length - 1)], P[Math.max(i - 1, 0)]).normalize()
    const sd = new THREE.Vector3().crossVectors(up, t)
    if (sd.lengthSq() < 1e-8) sd.set(1, 0, 0)
    sd.normalize()
    const u = new THREE.Vector3().crossVectors(t, sd).normalize()
    return { q, sd, u }
  })
  const hw = w / 2
  // 截面点（side, up）：内槽 0..3、外壳 4..7
  const prof: readonly [number, number][] = [[-hw, wall], [-hw, 0], [hw, 0], [hw, wall], [-hw - th, wall], [-hw - th, -th], [hw + th, -th], [hw + th, wall]]
  // 面带：[a, b, 期望法线（side, up）]
  const strips: [number, number, number, number][] = [[0, 1, 1, 0], [1, 2, 0, 1], [2, 3, -1, 0], [4, 5, -1, 0], [5, 6, 0, -1], [6, 7, 1, 0]]
  if (rim) strips.push([4, 0, 0, 1], [3, 7, 0, 1])
  const pos: number[] = []
  const V = (f: (typeof frames)[number], k: number) => f.q.clone().addScaledVector(f.sd, prof[k][0]).addScaledVector(f.u, prof[k][1])
  const tri = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, want: THREE.Vector3) => {
    const n = new THREE.Vector3().crossVectors(new THREE.Vector3().subVectors(b, a), new THREE.Vector3().subVectors(c, a))
    if (n.dot(want) < 0) [b, c] = [c, b]
    pos.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z)
  }
  for (let i = 0; i + 1 < frames.length; i++) {
    const f0 = frames[i]
    const f1 = frames[i + 1]
    for (const [a, b, ws, wu] of strips) {
      const want = f0.sd.clone().multiplyScalar(ws).addScaledVector(f0.u, wu)
      const a0 = V(f0, a), b0 = V(f0, b), a1 = V(f1, a), b1 = V(f1, b)
      tri(a0, b0, b1, want)
      tri(a0, b1, a1, want)
    }
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.computeVertexNormals()
  return g
}

/**
 * 室内壳（暗乘馆 / 小剧场）：底面在 y = 0 的长方体，面朝内——站在里面看得见六面，从外面看全被剔除。
 * 外壳照常用实心 block 画；室内壳必须整个落在外壳里面，否则外露的那块会被看到内壁。
 */
export function innerBox(w: number, h: number, d: number): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(w, h, d).translate(0, h / 2, 0).toNonIndexed()
  const a = g.attributes.position.array as Float32Array
  for (let i = 0; i < a.length; i += 9) {
    for (let j = 0; j < 3; j++) {
      const t = a[i + 3 + j]
      a[i + 3 + j] = a[i + 6 + j]
      a[i + 6 + j] = t
    }
  }
  g.deleteAttribute('normal')
  g.deleteAttribute('uv')
  g.computeVertexNormals()
  return g
}

/** 半圆掉头点列（平面 y 固定）：圆心 (cx, cz)、半径 r，从角 a0 扫到 a1（0 = +z，π/2 = +x），n 段。 */
export function arcPts(cx: number, cz: number, r: number, y: number, a0: number, a1: number, n: number): [number, number, number][] {
  return Array.from({ length: n + 1 }, (_, i) => {
    const a = a0 + ((a1 - a0) * i) / n
    return [cx + Math.sin(a) * r, y, cz + Math.cos(a) * r]
  })
}

/** 临时桶画一份几何（InstancedMesh / 动画件共用）。 */
export function geoOf(draw: (k: Kit) => void): THREE.BufferGeometry | null {
  const bucket = new Bucket()
  draw(new Kit(bucket))
  return bucket.build()
}

/** 一段行程：折线点（开放）+ 用时；ease = 起止缓动；look = 视线覆盖（拿到切向 dir，就地改）。 */
export interface Leg {
  readonly pts: readonly (readonly [number, number, number])[]
  readonly dur: number
  readonly ease?: boolean
  readonly look?: (dir: THREE.Vector3, u: number) => void
}

/** 循环行程（参观 / 滑梯 / 步行类第一视角）：各段首尾相接，总时长 = 一轮；按园区时钟取模，任意相位起坐都连续。 */
export class Route {
  readonly legs: readonly { path: LoopPath; leg: Leg }[]
  readonly cycle: number
  constructor(legs: readonly Leg[]) {
    this.legs = legs.map(leg => ({ path: new LoopPath(leg.pts, false), leg }))
    this.cycle = legs.reduce((a, l) => a + l.dur, 0)
  }
  at(t: number, eye: THREE.Vector3, dir: THREE.Vector3): boolean {
    let c = (((t % this.cycle) + this.cycle) % this.cycle)
    for (const { path, leg } of this.legs) {
      if (c > leg.dur) {
        c -= leg.dur
        continue
      }
      let u = c / leg.dur
      if (leg.ease) u = u * u * (3 - 2 * u)
      path.at(u * path.length, eye, dir)
      if (dir.lengthSq() < 1e-8) dir.set(0, 0, 1)
      dir.normalize()
      leg.look?.(dir, u)
      dir.normalize()
      return true
    }
    return false
  }
}
