/**
 * 灵湖地标：仿程阳风雨桥（石墩 + 叠木托架 + 长廊 + 五座重檐亭，白檐金灯）、北岸侗族鼓楼（十一重密檐）、
 * 湖心音乐喷泉（实例化水柱，夜间七彩循环）、湖名石。
 */
import * as THREE from 'three'
import { MLD_BRIDGE, MLD_LAKE, MLD_PARK } from '../contract.ts'
import { floorAt } from '../collision.ts'
import { atmo } from '../../look/time'
import type { Kit, LitMaterial } from '../kit.ts'
import { atlasGeo, type AtlasKey } from './atlas.ts'
import { contactShadow, type ParkBuild } from './build.ts'

const RED = 0x9a2b22
const RED_D = 0x6e2a20
const WOOD = 0x8a6446
const WOOD_D = 0x5a3c2a
/** 檐底望板 / 廊顶天花（浅杉木色）。 */
const WOOD_L = 0xb88a5c
const LANTERN_CAP = 0x1d1a18
const TILE = 0x3a3d40
const WHITE = 0xf2efe6
const STONE = 0x9c968a
const GOLD_L = 0xffc860
const LANTERN = 0xff4a3a

const BR = MLD_BRIDGE
const deckY = (z: number) => floorAt(BR.x, z) + 0.02

// ── 通用：重檐（n 边形，自下而上逐层收分） ───────────────────────────────

export interface TierOptions {
  /** 边数（4 = 方亭，6 / 8 = 六角 / 八角）。 */
  sides: number
  tiers: number
  /** 最下层檐口外接圆半径。 */
  radius: number
  /** 每层半径收分、层高。 */
  shrink: number
  step: number
  /** 首层檐口高度（相对 kit 原点）。 */
  y0: number
  /** 檐面高度与内收量。 */
  skirt?: number
  inset?: number
  tile?: number
  trim?: number
  /** 夜灯：每层檐口金色灯带；corners = 角灯光晕。 */
  lights?: boolean
  corners?: boolean
  /** 顶部攒尖高度。 */
  cap?: number
  /** 世界坐标原点（光晕用，kit 不能平移点精灵）。 */
  world: THREE.Vector3
  ry?: number
}

/** 在 kit 原点画 n 边重檐，返回顶尖高度。 */
export function tieredRoof(b: ParkBuild, k: Kit, neon: Kit, o: TierOptions): number {
  const n = o.sides
  const off = o.ry ?? (n === 4 ? Math.PI / 4 : Math.PI / n)
  const skirt = o.skirt ?? 0.7
  const inset = o.inset ?? 0.95
  const tile = o.tile ?? TILE
  const trim = o.trim ?? WHITE
  const va = new THREE.Vector3()
  const vb = new THREE.Vector3()
  let top = o.y0
  for (let i = 0; i < o.tiers; i++) {
    const R = o.radius - i * o.shrink
    const ey = o.y0 + i * o.step
    const rTop = Math.max(0.2, R - inset)
    // 檐面（截头棱台，上下口都被层身 / 望板封住，不要端盖）+ 檐底浅木望板（朝下的 n 边形圆片，原来是深色瓦面底盖，仰视一片死黑）
    k.cyl(tile, R, rTop, skirt, n, 0, ey, 0, off, 0, 0, true)
    // CircleGeometry 顶点角 θ 对应圆柱的 (sin, cos) 角 π/2 − θ：起始角取 π/2 − off，n 边形与檐面棱线对齐。
    k.geo(WOOD_L, new THREE.CircleGeometry(R, n, Math.PI / 2 - off).rotateX(Math.PI / 2), 0, ey - 0.006, 0)
    // 白色檐口线、上翘角、金色灯带
    for (let j = 0; j < n; j++) {
      const a0 = off + (j / n) * Math.PI * 2
      const a1 = off + ((j + 1) / n) * Math.PI * 2
      va.set(Math.sin(a0) * (R + 0.04), ey + 0.04, Math.cos(a0) * (R + 0.04))
      vb.set(Math.sin(a1) * (R + 0.04), ey + 0.04, Math.cos(a1) * (R + 0.04))
      k.beam(trim, va, vb, 0.16, 0.12)
      const tip = new THREE.Vector3(Math.sin(a0) * (R + 0.5), ey + 0.5, Math.cos(a0) * (R + 0.5))
      k.beam(trim, va.clone().setY(ey + 0.02), tip, 0.13, 0.13)
      if (o.lights !== false) {
        va.set(Math.sin(a0) * (R + 0.06), ey - 0.09, Math.cos(a0) * (R + 0.06))
        vb.set(Math.sin(a1) * (R + 0.06), ey - 0.09, Math.cos(a1) * (R + 0.06))
        neon.phase = (i * n + j) / (o.tiers * n)
        neon.beam(GOLD_L, va, vb, 0.05, 0.05)
      }
      if (o.corners && i % 2 === 0) {
        const w = o.world
        b.glows.add(w.x + Math.sin(a0) * (R + 0.45), w.y + ey + 0.42, w.z + Math.cos(a0) * (R + 0.45), GOLD_L, 0.6, j / n)
      }
    }
    // 层间身（深木；两端埋在上下两层檐面里，不要端盖）
    if (i < o.tiers - 1) {
      const rBody = Math.max(0.2, R - inset)
      k.cyl(WOOD_D, rBody, rBody, o.step - skirt + 0.02, n, 0, ey + skirt - 0.01, 0, off, 0, 0, true)
    }
    top = ey + skirt
  }
  // 攒尖 + 宝葫芦
  const rLast = Math.max(0.2, o.radius - (o.tiers - 1) * o.shrink - inset)
  const cap = o.cap ?? 1.5
  k.cone(tile, rLast + 0.12, cap, n, 0, top - 0.02, 0, off)
  k.ball(0xd9a53f, 0.28, 0, top + cap + 0.12, 0, 7, 5)
  k.ball(0xd9a53f, 0.2, 0, top + cap + 0.5, 0, 7, 5)
  k.cone(0xd9a53f, 0.08, 0.5, 6, 0, top + cap + 0.64, 0)
  return top + cap + 1.1
}

// ── 风雨桥 ──────────────────────────────────────────────────────────────

/**
 * 放样站点：两端引桥（smoothstep 曲坡）每 ≤0.5 m 一站，中段平桥面只留坡顶两站
 * （原来全长均匀 0.5 m，桥身 + 两条桥沿每条上百段 × 8 三角，平段全是共面冗余）。按 z0→z1 方向排序。
 */
function deckStations(z0: number, z1: number): number[] {
  const lo = Math.min(z0, z1)
  const hi = Math.max(z0, z1)
  const zs = new Set<number>([lo, hi])
  for (const [a, c] of [[BR.north, BR.north + BR.ramp], [BR.south - BR.ramp, BR.south]] as const) {
    const s = Math.max(lo, a)
    const e = Math.min(hi, c)
    if (s >= e) continue
    const N = Math.max(1, Math.ceil((e - s) / 0.5))
    for (let i = 0; i < N; i++) zs.add(s + ((e - s) * i) / N)
    zs.add(e)
  }
  const out = [...zs].sort((p, q) => p - q)
  return z0 > z1 ? out.reverse() : out
}

/** 沿桥长放样的箱形（顶面跟随桥面坡度），底面 = 顶面 − thick 或固定 bottomY。 */
function deckLoft(z0: number, z1: number, halfW: number, thick: number, topOffset = 0, bottomY: number | null = null): THREE.BufferGeometry {
  const zs = deckStations(z0, z1)
  const N = zs.length - 1
  const pos: number[] = []
  const idx: number[] = []
  const faces: number[][] = [[], [], [], []]
  for (let i = 0; i <= N; i++) {
    const z = zs[i]
    const yt = deckY(z) + topOffset
    const yb = bottomY ?? yt - thick
    const v = (x: number, y: number) => {
      pos.push(BR.x + x, y, z)
      return pos.length / 3 - 1
    }
    faces[0].push(v(-halfW, yt), v(halfW, yt))
    faces[1].push(v(-halfW, yt), v(-halfW, yb))
    faces[2].push(v(halfW, yt), v(halfW, yb))
    faces[3].push(v(-halfW, yb), v(halfW, yb))
  }
  // z0 > z1（自南向北），推导见 landscape 地形绕序：(+x) × (−z) = +y。
  for (let i = 0; i < N; i++) {
    const t = faces[0]
    idx.push(t[i * 2], t[i * 2 + 1], t[i * 2 + 2], t[i * 2 + 1], t[i * 2 + 3], t[i * 2 + 2])
    const l = faces[1]
    idx.push(l[i * 2], l[i * 2 + 2], l[i * 2 + 1], l[i * 2 + 2], l[i * 2 + 3], l[i * 2 + 1])
    const r = faces[2]
    idx.push(r[i * 2], r[i * 2 + 1], r[i * 2 + 2], r[i * 2 + 2], r[i * 2 + 1], r[i * 2 + 3])
    const bt = faces[3]
    idx.push(bt[i * 2], bt[i * 2 + 2], bt[i * 2 + 1], bt[i * 2 + 1], bt[i * 2 + 2], bt[i * 2 + 3])
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.setIndex(idx)
  g.computeVertexNormals()
  return g
}

const PAVILIONS: readonly { z: number; tiers: number; sides: number; sign?: AtlasKey }[] = [
  { z: BR.south - 9.6, tiers: 3, sides: 4, sign: 'bridge' },
  { z: -15.2, tiers: 3, sides: 4 },
  { z: (BR.southShore + BR.northShore) / 2, tiers: 5, sides: 6 },
  { z: -44.8, tiers: 3, sides: 4 },
  { z: BR.north + 9.6, tiers: 3, sides: 4, sign: 'bridge' },
]

function bridge(b: ParkBuild): void {
  const k = b.solid.lake
  const n = b.neon
  // 桥面（木）+ 两岸引桥石基
  k.geo(WOOD, deckLoft(BR.south, BR.north, 2.85, 0.45))
  k.geo(STONE, deckLoft(BR.south, BR.southShore - 1.2, 2.8, 0, -0.2, -0.35))
  k.geo(STONE, deckLoft(BR.northShore + 1.2, BR.north, 2.8, 0, -0.2, -0.35))
  // 红色桥边梁
  for (const s of [-1, 1]) {
    k.geo(RED_D, deckLoft(BR.south, BR.north, 0.07, 0.32, -0.06).translate(s * 2.9, 0, 0))
  }
  // 石墩 + 叠木托架
  const span = BR.southShore - BR.northShore
  const piers = 4
  for (let i = 1; i <= piers; i++) {
    const z = BR.southShore - (span * i) / (piers + 1)
    const pier = new THREE.CylinderGeometry(1, 1.12, 3.1, 6).rotateY(Math.PI / 2).scale(3.2, 1, 1.25)
    k.geo(STONE, pier, BR.x, MLD_LAKE.bedY + 1.55, z)
    k.box(0x847e72, 6.8, 0.18, 2.6, BR.x, 0.5, z)
    k.box(WOOD_D, 6.0, 0.28, 3.4, BR.x, 0.72, z)
    k.box(WOOD_D, 5.8, 0.28, 4.8, BR.x, 0.98, z)
  }
  // 长廊：每跨一组（柱、美人靠、廊顶、檐口金灯、红灯笼）
  const len = BR.south - BR.north
  const bays = 30
  const Lb = (len - 1) / bays
  const z0 = BR.south - 0.5
  const pillarZ: number[] = []
  for (let j = 0; j <= bays; j++) pillarZ.push(z0 - j * Lb)
  for (const z of pillarZ) {
    for (const s of [-1, 1]) {
      // 柱身两端分别埋在柱础 / 檐枋里，不需要端盖（open）；柱身 / 柱础都 6 段（Ø0.26 的细柱看不出棱）。
      k.cyl(RED, 0.13, 0.12, 3.0, 6, BR.x + s * 2.6, deckY(z), z, 0, 0, 0, true)
      k.cyl(STONE, 0.2, 0.2, 0.16, 6, BR.x + s * 2.6, deckY(z), z)
    }
  }
  // 亭子平面沿桥轴的半宽：方亭边心距 4.25；六角亭转 30° 让平边朝廊，边心距 5·cos30° ≈ 4.33。
  // 廊顶按占地精确裁到亭檐外沿（原来只按跨中心粗判，廊顶插穿亭檐、六角亭檐角的金灯 V 字正骑在脊上）。
  const paviHalf = (p: (typeof PAVILIONS)[number]) => (p.sides === 6 ? 5.0 * Math.cos(Math.PI / 6) : 4.25) + 0.06
  const outsidePavilions = (lo: number, hi: number): [number, number][] => {
    let parts: [number, number][] = [[lo, hi]]
    for (const p of PAVILIONS) {
      const a = p.z - paviHalf(p)
      const c = p.z + paviHalf(p)
      const next: [number, number][] = []
      for (const [u, v] of parts) {
        if (v <= a || u >= c) {
          next.push([u, v])
          continue
        }
        if (u < a) next.push([u, a])
        if (v > c) next.push([c, v])
      }
      parts = next
    }
    return parts.filter(([u, v]) => v - u > 0.2)
  }
  const phi = Math.atan(1.1 / 3.5)
  for (let j = 0; j < bays; j++) {
    const za = pillarZ[j]
    const zb = pillarZ[j + 1]
    const zc = (za + zb) / 2
    const yc = deckY(zc)
    const slope = (deckY(zb) - deckY(za)) / (za - zb)
    const rx = Math.atan(slope)
    const L = Math.hypot(za - zb, deckY(zb) - deckY(za)) + 0.08
    const bay = k.at(BR.x, yc, zc, 0, rx)
    const nb = n.at(BR.x, yc, zc, 0, rx)
    for (const s of [-1, 1]) {
      // 柱顶檐枋
      bay.box(RED_D, 0.16, 0.3, L, s * 2.6, 3.08, 0)
      // 美人靠：坐凳 + 外倾靠背 + 栏板
      bay.box(WOOD, 0.42, 0.07, L, s * 2.36, 0.46, 0)
      bay.box(RED_D, 0.05, 0.42, L, s * 2.6, 0.22, 0)
      bay.box(RED, 0.07, 0.07, L, s * 2.68, 0.98, 0)
      for (let q = 0; q < 2; q++) bay.box(RED, 0.04, 0.5, 0.04, s * 2.64, 0.73, -L / 2 + (q + 0.5) * (L / 2), 0, 0, -s * 0.22)
    }
    const parts = outsidePavilions(Math.min(za, zb) - 0.07, Math.max(za, zb) + 0.07)
    if (!parts.length) continue
    const cosr = Math.cos(rx)
    let underRoof = false
    for (const [u, v] of parts) {
      // 局部 +z 指向世界 +z（Rx 旋转），沿坡长 = 水平长 / cos。
      const lz = ((u + v) / 2 - zc) / cosr
      const ll = (v - u) / cosr
      if (Math.abs(lz) < 0.3) underRoof = true
      // 廊顶（双坡）+ 浅木天花 + 白檐 + 金灯带 + 屋脊
      for (const s of [-1, 1]) {
        bay.box(TILE, 3.78, 0.13, ll, s * 1.76, 3.58, lz, 0, 0, -s * phi)
        bay.box(WOOD_L, 3.56, 0.04, ll, s * 1.735, 3.5, lz, 0, 0, -s * phi)
        bay.box(WHITE, 0.1, 0.16, ll, s * 3.58, 3.02, lz)
        nb.phase = j / bays
        nb.box(GOLD_L, 0.05, 0.05, ll, s * 3.64, 2.9, lz)
      }
      bay.box(0x2c2e30, 0.32, 0.24, ll, 0, 4.15, lz)
    }
    // 跨中木桁：系梁 + 脊下瓜柱（仰视有结构层次，不是一片平板）
    if (underRoof) {
      bay.box(WOOD_D, 5.3, 0.14, 0.14, 0, 3.12, 0)
      bay.box(WOOD_D, 0.1, 0.92, 0.1, 0, 3.62, 0)
    }
    // 檐下红灯笼（隔跨一盏，黑木上下盖 + 金穗）+ 湖面倒影
    if (j % 2 === 0 && underRoof) {
      for (const s of [-1, 1]) {
        const lx = s * 3.25
        bay.cyl(LANTERN_CAP, 0.012, 0.012, 0.16, 3, lx, 2.84, 0, 0, 0, 0, true)
        bay.cyl(LANTERN_CAP, 0.13, 0.13, 0.07, 6, lx, 2.55 + 0.22, 0)
        nb.ball(LANTERN, 0.22, lx, 2.55, 0, 7, 5, 1.2)
        bay.cyl(LANTERN_CAP, 0.12, 0.12, 0.06, 6, lx, 2.55 - 0.31, 0)
        bay.cyl(0xd9a53f, 0.02, 0.012, 0.2, 3, lx, 2.55 - 0.51, 0, 0, 0, 0, true)
        b.glows.add(BR.x + lx, yc + 2.55, zc, 0xff8a50, 1.1, j / bays)
        if (zc < BR.southShore - 1 && zc > BR.northShore + 1) {
          b.streaks.plane(0xff7a50, 1.0, 9, BR.x + s * 7.6, MLD_LAKE.waterY + 0.03, zc, s * Math.PI / 2, -Math.PI / 2)
        }
      }
    }
  }
  // 五亭
  for (const p of PAVILIONS) {
    const y = deckY(p.z)
    const world = new THREE.Vector3(BR.x, y, p.z)
    const pk = k.at(BR.x, y, p.z)
    const pn = n.at(BR.x, y, p.z)
    const R = p.sides === 6 ? 5.0 : 4.25 * Math.SQRT2
    tieredRoof(b, pk, pn, {
      sides: p.sides,
      tiers: p.tiers,
      radius: R,
      shrink: p.sides === 6 ? 0.72 : 0.85,
      step: 1.18,
      y0: 3.15,
      skirt: 0.72,
      inset: p.sides === 6 ? 1.05 : 1.2,
      lights: true,
      corners: true,
      cap: p.tiers === 5 ? 2.0 : 1.5,
      world,
      // 方亭转 45°、六角亭转 30°：都是平边朝廊，檐角不再顶在廊脊上。
      ry: p.sides === 4 ? Math.PI / 4 : Math.PI / 6,
    })
    // 亭内藻井灯：吊在首层望板（y0 − 0.03 = 3.12）下方，不再穿出檐底。
    pk.cyl(LANTERN_CAP, 0.015, 0.015, 0.1, 3, 0, 3.03, 0, 0, 0, 0, true)
    pk.cyl(LANTERN_CAP, 0.16, 0.16, 0.05, 6, 0, 3.0, 0)
    pn.ball(0xffe0a8, 0.32, 0, 2.82, 0, 8, 6, 0.6)
    b.glows.add(BR.x, y + 2.8, p.z, 0xffe0a8, 2.0, 0.3)
    b.pools.plane(0xffd8a0, 7, 7, BR.x, y + 0.03, p.z, 0, -Math.PI / 2)
    for (const s of [-1, 1]) {
      b.streaks.plane(GOLD_L, 2.2, 15, BR.x + s * 10.5, MLD_LAKE.waterY + 0.035, p.z, s * Math.PI / 2, -Math.PI / 2)
    }
    if (p.sign) {
      const f = p.z > -30 ? 1 : -1
      b.sign.geo(0xffffff, atlasGeo(p.sign, 2.4), BR.x, y + 2.42, p.z + f * 3.0, f > 0 ? 0 : Math.PI)
      k.box(RED_D, 2.6, 1.05, 0.08, BR.x, y + 2.42, p.z + f * 2.95)
    }
  }
}

// ── 鼓楼 ────────────────────────────────────────────────────────────────

function drumTower(b: ParkBuild): void {
  const P = MLD_PARK.drumPlaza
  const k = b.solid.lake.at(P.x, 0, P.z)
  const n = b.neon.at(P.x, 0, P.z)
  const off = Math.PI / 8
  // 台基只比碰撞圆（r 4.2）略大：人站在台沿也不会「陷」进石头里。
  k.cyl(STONE, 4.55, 4.75, 0.25, 8, 0, 0, 0, off)
  k.cyl(0xb4ad9e, 4.3, 4.3, 0.1, 8, 0, 0.25, 0, off)
  // 底层敞厅：八根红柱 + 圈梁 + 鼓室
  for (let i = 0; i < 8; i++) {
    const a = off + (i / 8) * Math.PI * 2
    k.cyl(RED, 0.17, 0.15, 3.2, 8, Math.sin(a) * 3.55, 0.35, Math.cos(a) * 3.55)
  }
  k.cyl(RED_D, 3.8, 3.8, 0.28, 8, 0, 3.5, 0, off)
  k.cyl(WOOD_D, 2.4, 2.4, 3.2, 8, 0, 0.35, 0, off)
  k.cyl(RED_D, 2.46, 2.46, 0.5, 8, 0, 0.35, 0, off)
  b.sign.at(P.x, 0, P.z).geo(0xffffff, atlasGeo('drum', 2.3), 0, 2.55, 2.24)
  n.box(0xffd8a0, 1.2, 1.5, 0.06, 0, 1.35, 2.3)
  // 十一重密檐
  const top = tieredRoof(b, k, n, {
    sides: 8,
    tiers: 11,
    radius: 5.5,
    shrink: 0.34,
    step: 0.92,
    y0: 3.75,
    skirt: 0.55,
    inset: 0.85,
    lights: true,
    corners: true,
    cap: 2.2,
    world: new THREE.Vector3(P.x, 0, P.z),
    ry: off,
  })
  b.glows.add(P.x, top + 0.2, P.z, 0xff5040, 1.2, 0.6)
  b.pools.plane(0xffc890, 16, 16, P.x, 0.6, P.z, 0, -Math.PI / 2)
  contactShadow(b.shadows, P.x, P.z, 14, 14)
}

// ── 音乐喷泉 ────────────────────────────────────────────────────────────

interface Jet {
  x: number
  z: number
  r: number
  h: number
  tilt: number
  ang: number
  ring: number
  i: number
}

function fountain(b: ParkBuild): void {
  const F = MLD_PARK.fountain
  const wy = MLD_LAKE.waterY
  const k = b.solid.lake
  // 石砌莲台 + 外环
  // 分段收敛（下半截在不透明水面以下）：外环 5×36 → 4×32，莲台 16 → 12，莲瓣 8×5 → 7×4。
  k.geo(STONE, new THREE.TorusGeometry(F.r, 0.32, 4, 32).rotateX(Math.PI / 2).scale(1, 0.6, 1), F.x, wy + 0.08, F.z)
  k.cyl(STONE, 1.3, 1.6, 0.6, 12, F.x, wy - 0.3, F.z)
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2
    k.ball(0xd8cfc0, 0.7, F.x + Math.sin(a) * 1.55, wy + 0.25, F.z + Math.cos(a) * 1.55, 7, 4, 0.35, 0.9, 0.9)
  }
  // 水下彩灯光池
  const tints = [0xff5a8a, 0xffb84a, 0x5ad2ff, 0x9a6aff, 0x5aff9a, 0xff7a4a]
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2
    b.pools.plane(tints[i], 7, 7, F.x + Math.sin(a) * 5, wy + 0.04, F.z + Math.cos(a) * 5, 0, -Math.PI / 2)
  }
  b.pools.plane(0xe8f4ff, 10, 10, F.x, wy + 0.045, F.z, 0, -Math.PI / 2)

  const jets: Jet[] = [{ x: 0, z: 0, r: 0.42, h: 13, tilt: 0, ang: 0, ring: 0, i: 0 }]
  // tilt：Ry(ang)·Rx(tilt) 把柱顶推向径向外侧（> 0 外张，< 0 内收）。
  for (let i = 0; i < 12; i++) jets.push({ x: 0, z: 0, r: 0.22, h: 6.5, tilt: 0.16, ang: (i / 12) * Math.PI * 2, ring: 1, i })
  for (let i = 0; i < 24; i++) jets.push({ x: 0, z: 0, r: 0.13, h: 3.2, tilt: -0.42, ang: (i / 24) * Math.PI * 2, ring: 2, i })
  for (const j of jets) {
    const rr = j.ring === 0 ? 0 : j.ring === 1 ? 4.2 : 8.4
    j.x = F.x + Math.sin(j.ang) * rr
    j.z = F.z + Math.cos(j.ang) * rr
  }
  // 直筒锥台：纵向分段对着色无贡献（vH 取 uv.y 线性插值、vRim 只看法线），6 段 → 1 段，单柱 120 → 20 三角。
  const geo = new THREE.CylinderGeometry(1.3, 0.45, 1, 10, 1, true).translate(0, 0.5, 0)
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    premultipliedAlpha: true,
    side: THREE.DoubleSide,
    uniforms: { uTime: atmo.uTime, uLit: { value: 0 }, uAlpha: { value: 1 } },
    vertexShader: /* glsl */ `
      varying float vH;
      varying float vRim;
      varying vec3 vCol;
      void main() {
        mat4 im = modelMatrix * instanceMatrix;
        vec4 wp = im * vec4(position, 1.0);
        vec3 nrm = normalize(mat3(im) * normal);
        vRim = abs(dot(nrm, normalize(cameraPosition - wp.xyz)));
        vH = uv.y;
        #ifdef USE_INSTANCING_COLOR
          vCol = instanceColor;
        #else
          vCol = vec3(1.0);
        #endif
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: /* glsl */ `
      uniform float uTime, uLit, uAlpha;
      varying float vH;
      varying float vRim;
      varying vec3 vCol;
      void main() {
        float core = pow(vRim, 1.6);
        float a = core * smoothstep(0.0, 0.05, vH) * (0.25 + 0.75 * smoothstep(1.0, 0.45, vH));
        float streak = 0.72 + 0.28 * sin(vH * 46.0 - uTime * 10.0);
        vec3 day = vec3(0.8, 0.88, 0.94) * 0.6;
        vec3 night = vCol * 2.1;
        vec3 c = mix(day, night, uLit) * a * streak * uAlpha;
        gl_FragColor = vec4(c, a * uAlpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  }) as LitMaterial
  b.lit.push(mat)
  const mesh = new THREE.InstancedMesh(geo, mat, jets.length)
  mesh.name = 'mld-fountain'
  mesh.renderOrder = 5
  mesh.frustumCulled = false
  const color = new THREE.Color()
  for (let i = 0; i < jets.length; i++) mesh.setColorAt(i, color.setHex(0xffffff))
  b.root.add(mesh)
  const m = new THREE.Matrix4()
  const q = new THREE.Quaternion()
  const e = new THREE.Euler(0, 0, 0, 'YXZ')
  const p = new THREE.Vector3()
  const s = new THREE.Vector3()
  b.animators.push((t, _dt, night) => {
    for (let i = 0; i < jets.length; i++) {
      const j = jets[i]
      let h = j.h
      if (j.ring === 0) h *= 0.82 + 0.18 * Math.sin(t * 0.7)
      else if (j.ring === 1) h *= 0.7 + 0.3 * Math.sin(t * 1.5 + j.i * 0.5236)
      else h *= 0.72 + 0.28 * Math.sin(t * 2.1 - j.i * 0.2618)
      e.set(j.tilt, j.ang, 0)
      q.setFromEuler(e)
      p.set(j.x, wy, j.z)
      s.set(j.r, h, j.r)
      m.compose(p, q, s)
      mesh.setMatrixAt(i, m)
      if (night > 0.01) {
        const hue = (t * 0.045 + j.ring * 0.18 + (j.ring === 2 ? j.i / 24 : j.ring === 1 ? j.i / 12 : 0) * 0.5) % 1
        color.setHSL(hue, 0.85, 0.6)
        mesh.setColorAt(i, color)
      }
    }
    mesh.instanceMatrix.needsUpdate = true
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
    mat.uniforms.uLit.value = night
  })
}

/** 湖名石 + 立式木导览牌：迎宾大道北端西侧，朝向大道。 */
function lakeStone(b: ParkBuild): void {
  const x = -10.5
  const z = 21
  const ry = Math.PI / 2 - 0.35
  const k = b.solid.lake.at(x, 0, z, ry)
  k.ball(0x8e8a80, 1.9, 0, 0.7, 0, 10, 7, 0.75, 1.35, 0.55)
  k.ball(0x9a958a, 1.1, 1.6, 0.4, 0.2, 8, 6, 0.6, 1, 0.7)
  // 立式导览牌（原来斜靠在石头上的亮绿板）：石座 + 双木柱 + 深木牌面 + 小披檐，牌面竖直朝大道。
  const bz = 1.38
  k.box(STONE, 3.4, 0.22, 0.5, 0, 0.11, bz)
  for (const s of [-1, 1]) k.box(WOOD_D, 0.14, 2.1, 0.14, s * 1.6, 1.05, bz)
  k.box(WOOD_D, 3.06, 0.9, 0.1, 0, 1.32, bz)
  k.box(0x3a2a20, 3.6, 0.09, 0.5, 0, 2.15, bz)
  k.box(0x2c2e30, 3.7, 0.06, 0.14, 0, 2.22, bz)
  b.sign.at(x, 0, z, ry).geo(0xffffff, atlasGeo('lake', 2.8), 0, 1.32, bz + 0.06)
  b.extra.push({ kind: 'circle', x, z, r: 2.3, label: 'lake-stone' })
  contactShadow(b.shadows, x, z, 6, 3.4, ry)
}

export function buildLake(b: ParkBuild): void {
  bridge(b)
  drumTower(b)
  fountain(b)
  lakeStone(b)
}
