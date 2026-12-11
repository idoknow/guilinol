// @frame plan
/**
 * 月老阁（mantuoluo.yuelao · 步行参观）：湖心岛八角三重檐阁，占地不动（岛宽 ≈ 13 m，四周只留 2 m 岸），体量往高里做。
 * - 汉白玉八角台基 + 三级踏步 + 望柱栏（正面留阶口）；
 * - 三层八角：白墙 + 深木柱 + 斗拱带 + 黛瓦檐（八条戗脊 + 翘角）；二层腰檐上平座栏；顶层攒尖 + 金葫芦宝顶 ≈ 19.5 m；
 * - 正门真开洞（参观从这里进）：门楣挂「月老阁」黑底金字匾；殿内红龛金身像 + 背光 + 供案香炉 + 红丝带；
 * - 台上两架红丝带许愿架、西侧值守亭、一层檐角八盏红灯笼（夜里亮）；
 * - 预算（全园告急后收紧）：戗脊 / 翘角用三棱锥台（6 △）、窗 / 灯 / 丝带用面片、圆体降段数；
 *   桌面 ≈ 2.2k △、移动 ≈ 1.4k △（原 0.9k）；夜光 ≈ 0.25k / 0.13k（原 0.23k）；
 * - 移动档：灯笼 / 丝带减半，去平座栏 / 望柱 / 二三层柱 / 顶层窗 / 檐口封板。
 */
import * as THREE from 'three'
import { MLD_SITES } from '../../../contract.ts'
import { GOLD, glow, place, shade, sign, type Kit, type ParkBuild, type Place } from '../../kits/legacy.ts'
import { registerTour, tourDuration } from '../../kits/ride-parts-europe-mantuoluo.ts'
import { PATTERN_INDEX } from '../../core/types.ts'
import { MLD_LAND_PALETTE } from '../../style/palette.ts'
import { WINDOW_GLASS } from '../../style/night.ts'

const PAL = MLD_LAND_PALETTE.mantuoluo
const WALL = PAL.primary[0]
const COLM = 0x4a2b1d
const TILE = PAL.roof[1]
const RIDGE = 0x464e56
const SOFFIT = 0x3b2216
const STONE = 0xe8e4dc
const STONE_D = 0xcfc9bd
const GILT = 0xe0b44a
const NICHE = 0x6e1f1a
const LANTERN = PAL.accent[0]
const SILK = 0xc92a2a
const PLAQUE = 0x1c1f22
const DOOR = 0xa8322a
const BRONZE = 0x7a5a2a
const LATTICE = WINDOW_GLASS

const PI8 = Math.PI / 8
/** 八角：边心距 → 外接圆半径。 */
const R8 = (a: number) => a / Math.cos(PI8)
/** 八角边长。 */
const SIDE = (a: number) => 2 * a * Math.tan(PI8)

/** 台基边心距 / 台面高。 */
const PA = 4.6
const PY = 0.75
/** 三层：边心距 / 墙底 / 墙高。 */
const A1 = 3.0
const A2 = 2.4
const A3 = 1.8
const Y1 = PY
const H1 = 4.4
const Y2 = 6.2
const H2 = 3.0
const Y3 = 10.2
const H3 = 2.5
/** 正门：半宽 / 高。 */
const DOOR_HW = 1.06
const DOOR_H = 2.9
/** 神龛深处 z（殿内后墙内皮前）。 */
const SHRINE_Z = -A1 + 0.75
const CYCLE_S = 45

/** 八角柱 / 台（不走 Kit.cyl：移动档会把 8 段降成 6 段，八角就对不上了）。 */
function oct(k: Kit, c: number, aBot: number, aTop: number, h: number, y: number, open = false): void {
  k.geo(c, new THREE.CylinderGeometry(R8(aTop), R8(aBot), h, 8, 1, open).translate(0, h / 2, 0), 0, y, 0, PI8)
}

const UP = new THREE.Vector3(0, 1, 0)

/** 两点间三棱锥台（开口，6 △）：戗脊 / 翘角 / 攒尖脊。ra / re = 起点 / 终点外接半径。 */
function horn(k: Kit, c: number, a: THREE.Vector3, e: THREE.Vector3, ra: number, re: number): void {
  const d = new THREE.Vector3().subVectors(e, a)
  const len = d.length()
  if (len < 1e-4) return
  const g = new THREE.CylinderGeometry(re, ra, len, 3, 1, true).translate(0, len / 2, 0)
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(UP, d.normalize())).translate(a.x, a.y, a.z)
  k.geo(c, g)
}

/** 八角平板（只一面：up = 朝上，否则朝下），8 △。 */
function disc(k: Kit, c: number, a: number, y: number, up: boolean): void {
  k.geo(c, new THREE.CircleGeometry(R8(a), 8, PI8).rotateX(up ? -Math.PI / 2 : Math.PI / 2), 0, y, 0)
}

/** 檐：八角斜裙（黛瓦）+ 檐底板 + 檐口封板（桌面）+ 八只翘角（ridge = 再加八条戗脊）。 */
function eave(k: Kit, kt: Kit, aOut: number, aIn: number, y: number, h: number, ridge: boolean): void {
  oct(kt, TILE, aOut, aIn, h, y, true)
  disc(k, SOFFIT, aOut + 0.06, y - 0.02, false)
  if (ridge) oct(k, RIDGE, aOut + 0.08, aOut + 0.08, 0.16, y - 0.02, true)
  const rOut = R8(aOut) + 0.1
  const rIn = R8(aIn)
  for (let i = 0; i < 8; i++) {
    const t = PI8 + (i * Math.PI) / 4
    const s = Math.sin(t)
    const c = Math.cos(t)
    const e = new THREE.Vector3(s * rOut, y + 0.16, c * rOut)
    if (ridge) horn(k, RIDGE, new THREE.Vector3(s * rIn, y + h + 0.05, c * rIn), e, 0.13, 0.12)
    // 翘角：往外、往上挑（移动档只留翘角）
    horn(k, RIDGE, e, new THREE.Vector3(s * (rOut + 0.55), y + 0.72, c * (rOut + 0.55)), 0.12, 0.05)
  }
}

/** 一层八面墙：第 i 面法线角 = i·π/4（0 = 正面 +z）；正面开门洞，door 面以外按 winAt 开格窗。 */
function walls(p: Place, a: number, y: number, h: number, door: boolean, winAt: readonly number[], winY: number, winW: number, winH: number, desk: boolean): void {
  const k = p.k
  const L = SIDE(a)
  const t = 0.3
  for (let i = 0; i < 8; i++) {
    const th = (i * Math.PI) / 4
    const f = k.at(Math.sin(th) * (a - t / 2), 0, Math.cos(th) * (a - t / 2), th)
    if ((i === 0 || i === 6) && door) {
      const jw = L / 2 - DOOR_HW
      for (const e of [-1, 1]) f.block(WALL, jw, h, t, e * (DOOR_HW + jw / 2), y, 0)
      f.block(WALL, DOOR_HW * 2, h - DOOR_H, t, 0, y + DOOR_H, 0)
      // 门框（朱红）+ 两扇向内开的门（铰在门框上）
      for (const e of [-1, 1]) f.block(DOOR, 0.14, DOOR_H, t + 0.06, e * (DOOR_HW - 0.07), y, 0)
      f.box(DOOR, DOOR_HW * 2, 0.16, t + 0.06, 0, y + DOOR_H - 0.08, 0)
      for (const e of [-1, 1]) f.at(e * (DOOR_HW - 0.1), y, -t / 2, e * 0.26).block(DOOR, 0.08, DOOR_H - 0.12, DOOR_HW - 0.12, 0, 0, -(DOOR_HW - 0.12) / 2)
      continue
    }
    f.block(WALL, L + 0.02, h, t, 0, y, 0)
    if (winAt.includes(i)) {
      // 格窗（贴墙面片）：木框（桌面档）+ 灯色窗芯（夜里亮）
      if (desk) f.plane(COLM, winW + 0.2, winH + 0.2, 0, winY, t / 2 + 0.01)
      p.neon.at(Math.sin(th) * (a - t / 2), 0, Math.cos(th) * (a - t / 2), th).plane(LATTICE, winW, winH, 0, winY, t / 2 + 0.03)
    }
  }
}

/** 上层墙：一圈八角白墙（开口筒，16 △）+ 指定面的格窗。 */
function band(p: Place, a: number, y: number, h: number, winAt: readonly number[], winY: number, winW: number, winH: number): void {
  oct(p.k, WALL, a, a, h, y, true)
  for (const i of winAt) {
    const th = (i * Math.PI) / 4
    p.k.at(Math.sin(th) * a, 0, Math.cos(th) * a, th).plane(COLM, winW + 0.2, winH + 0.2, 0, winY, 0.01)
    p.neon.at(Math.sin(th) * a, 0, Math.cos(th) * a, th).plane(LATTICE, winW, winH, 0, winY, 0.03)
  }
}

/** 八根檐柱（深木，round = 六棱否则四棱）+ 柱头斗拱带（gilt = 再加金线）。 */
function columns(k: Kit, a: number, y: number, h: number, r: number, round: boolean, gilt: boolean): void {
  const R = R8(a) + 0.02
  for (let i = 0; i < 8; i++) {
    const t = PI8 + (i * Math.PI) / 4
    k.cyl(COLM, r, r, h, round ? 6 : 4, Math.sin(t) * R, y, Math.cos(t) * R, round ? 0 : t, 0, 0, true)
  }
  oct(k, COLM, a + 0.12, a + 0.32, 0.42, y + h - 0.3, true)
  if (gilt) oct(k, GILT, a + 0.14, a + 0.14, 0.06, y + h - 0.36, true)
}

/** 红丝带许愿架：两柱一梁 + 挂满的红帘（两面都看得见）+ 前后错落的丝带条（面片，前后各朝一面）。 */
function wishRack(p: Place, x: number, z: number, ry: number, n: number): void {
  const k = p.k.at(x, PY, z, ry)
  for (const e of [-1, 1]) k.block(COLM, 0.12, 2.1, 0.12, e * 0.95, 0, 0)
  k.box(COLM, 2.1, 0.12, 0.14, 0, 2.05, 0)
  k.box(SILK, 1.7, 0.55, 0.03, 0, 1.7, 0)
  for (let i = 0; i < n; i++) {
    const x0 = -0.75 + (1.5 * i) / Math.max(1, n - 1)
    const len = 0.5 + (i % 3) * 0.14
    const e = i % 2 ? 1 : -1
    k.plane(SILK, 0.07, len, x0, 1.45 - len / 2, e * 0.03, e > 0 ? 0 : Math.PI)
  }
}

/** 红灯笼：细绳 + 灯身（neon）+ 金顶 / 金穗。 */
function lantern(p: Place, x: number, y: number, z: number, top: number): void {
  p.k.cyl(0x1f1f22, 0.015, 0.015, top - y, 3, x, y, z, 0, 0, 0, true)
  p.neon.ball(LANTERN, 0.34, x, y, z, 6, 3, 1.2)
  p.k.cyl(GILT, 0.17, 0.17, 0.08, 4, x, y + 0.34, z, 0, 0, 0, true)
  p.k.at(x, y - 0.4, z, 0, Math.PI).cone(GILT, 0.1, 0.3, 4)
  glow(p, x, y, z, 0xff4a30, 1.1)
}

export function buildYuelao(b: ParkBuild): void {
  const yl = MLD_SITES.yuelao
  const desk = b.toon.tier === 'desktop'
  const p = place(b, 'mantuoluo', yl.x, yl.z, yl.rot)
  const k = p.k
  const ka = k.at()
  ka.pat = PATTERN_INDEX.ashlar
  const kt = k.at()
  kt.pat = PATTERN_INDEX['tile-rows']

  // ── 台基：汉白玉八角台 + 压边 + 三级踏步 + 抱鼓石 ──
  oct(ka, STONE, PA, PA, PY + 0.6, -0.6)
  oct(k, STONE_D, PA + 0.06, PA + 0.06, 0.1, PY - 0.14, true)
  const west = ka.at(0, 0, 0, -Math.PI / 2)
  for (const [stairs, tread] of [[ka, .4], [west, .3]] as const) {
    for (let s = 1; s <= 3; s++) {
      const depth = (4 - s) * tread
      stairs.block(STONE, 3, s * .25, depth, 0, 0, PA + depth / 2 - .02)
    }
  }
  // 栏板：沿台边一圈，正面留 3 m 阶口；桌面八角 + 阶口加望柱（移动档不留正面两段）
  {
    const a = PA - 0.16
    const L = SIDE(a)
    for (let i = 0; i < 8; i++) {
      const th = (i * Math.PI) / 4
      const f = k.at(Math.sin(th) * a, PY, Math.cos(th) * a, th)
      if (desk) f.block(STONE_D, 0.2, 0.95, 0.2, -L / 2, 0, 0)
      const stair = i === 0 || i === 6
      if (!desk && stair) continue
      const seg: [number, number][] = stair ? [[-L / 2, -1.5], [1.5, L / 2]] : [[-L / 2, L / 2]]
      for (const [u0, u1] of seg) f.block(STONE, u1 - u0, 0.72, 0.14, (u0 + u1) / 2, 0, 0)
      if (desk && stair) for (const e of [-1, 1]) f.block(STONE_D, 0.2, 0.95, 0.2, e * 1.5, 0, 0)
    }
  }

  // ── 一层：白墙 + 檐柱 + 正门 + 匾 ──
  disc(k, 0x8a3a2a, A1 - 0.3, PY + 0.02, true)
  walls(p, A1, Y1, H1, true, [1, 2, 3, 5, 6, 7], Y1 + 2.0, 0.95, 1.5, desk)
  columns(k, A1, Y1, H1, 0.2, true, true)
  // 匾：金框黑底「月老阁」（门楣上、斗拱带下）
  k.box(GILT, 2.95, 1.0, 0.08, 0, Y1 + 3.55, A1 + 0.04)
  k.box(PLAQUE, 2.75, 0.82, 0.1, 0, Y1 + 3.55, A1 + 0.06)
  sign(p, 'yuelao', 2.6, 0, Y1 + 3.55, A1 + 0.13)
  // 一层腰檐 + 平座（二层外廊）
  eave(k, kt, A1 + 2.25, A2 + 0.75, Y1 + H1 - 0.15, 1.15, desk)
  oct(k, COLM, A2 + 0.8, A2 + 0.8, 0.22, Y2 - 0.2)
  if (desk) {
    // 平座栏：一圈朱红栏板 + 木扶手（只在外面看得见，开口筒）
    oct(k, DOOR, A2 + 0.7, A2 + 0.7, 0.62, Y2, true)
    oct(k, COLM, A2 + 0.76, A2 + 0.76, 0.08, Y2 + 0.62, true)
  }

  // ── 二层 ──
  band(p, A2, Y2, H2, [0, 2, 4, 6], Y2 + 1.5, 0.8, 1.2)
  if (desk) columns(k, A2, Y2, H2, 0.16, false, false)
  eave(k, kt, A2 + 2.0, A3 + 0.45, Y2 + H2 - 0.1, 1.0, desk)
  oct(k, COLM, A3 + 0.5, A3 + 0.5, 0.18, Y3 - 0.16)

  // ── 三层 + 攒尖顶 + 金葫芦 ──
  band(p, A3, Y3, H3, desk ? [0, 2, 4, 6] : [], Y3 + 1.25, 0.6, 0.95)
  const yr = Y3 + H3 - 0.1
  eave(k, kt, A3 + 1.9, A3 + 0.15, yr, 0.9, desk)
  oct(kt, TILE, A3 + 0.2, 0.06, 3.5, yr + 0.9, true)
  if (desk) {
    const r0 = R8(A3 + 0.2)
    for (let i = 0; i < 8; i++) {
      const t = PI8 + (i * Math.PI) / 4
      horn(k, RIDGE, new THREE.Vector3(Math.sin(t) * r0, yr + 0.95, Math.cos(t) * r0), new THREE.Vector3(0, yr + 4.35, 0), 0.11, 0.05)
    }
  }
  // 金葫芦宝顶（≈ 19.8 m）
  const yt = yr + 4.3
  const fh = desk ? 5 : 4
  k.cyl(GILT, 0.32, 0.22, 0.3, 6, 0, yt, 0, 0, 0, 0, true)
  k.ball(GILT, 0.55, 0, yt + 0.8, 0, 6, fh, 0.95)
  k.cyl(GILT, 0.14, 0.18, 0.3, 6, 0, yt + 1.28, 0, 0, 0, 0, true)
  k.ball(GILT, 0.38, 0, yt + 1.88, 0, 6, fh)
  k.cone(GILT, 0.12, 0.75, 4, 0, yt + 2.2, 0)

  // ── 殿内：红龛 + 背光 + 金身像 + 供案 + 香炉 + 红丝带 ──
  {
    const z = SHRINE_Z
    k.block(NICHE, 2.3, 3.4, 0.12, 0, Y1, -A1 + 0.32)
    k.block(NICHE, 1.9, 1.0, 1.1, 0, Y1, z)
    k.box(GILT, 1.98, 0.08, 1.18, 0, Y1 + 1.0, z)
    k.geo(GILT, new THREE.TorusGeometry(0.82, 0.07, 3, desk ? 12 : 10), 0, Y1 + 2.55, z - 0.3)
    // 金身：莲座 + 盘坐 + 身 + 头 + 髻 + 红绶
    const y0 = Y1 + 1.04
    const sg = desk ? 8 : 6
    k.cyl(GILT, 0.62, 0.5, 0.3, sg, 0, y0, z, 0, 0, 0, true)
    k.ball(GILT, 0.6, 0, y0 + 0.42, z + 0.05, sg, desk ? 4 : 3, 0.42)
    k.cyl(GILT, 0.38, 0.3, 0.78, sg, 0, y0 + 0.45, z, 0, 0, 0, true)
    k.ball(GILT, 0.25, 0, y0 + 1.45, z + 0.02, sg, desk ? 5 : 4)
    if (desk) k.ball(GILT, 0.11, 0, y0 + 1.72, z - 0.02, 5, 3)
    k.box(SILK, 0.12, 0.62, 0.05, 0.1, y0 + 0.85, z + 0.33, 0, 0.1, 0.5)
    if (desk) for (const e of [-1, 1]) k.box(GILT, 0.11, 0.42, 0.14, e * 0.36, y0 + 0.78, z + 0.18, 0, -0.5, e * 0.25)
    // 供案 + 红烛 + 香炉
    const zt = z + 1.05
    k.block(DOOR, 1.5, 0.82, 0.6, 0, Y1, zt)
    k.box(GILT, 1.58, 0.05, 0.66, 0, Y1 + 0.84, zt)
    for (const e of [-1, 1]) p.neon.box(0xff3a2a, 0.08, 0.32, 0.08, e * 0.55, Y1 + 1.08, zt)
    k.cyl(BRONZE, 0.22, 0.17, 0.24, 6, 0, Y1 + 0.86, zt)
    if (desk) k.box(0x8a5a30, 0.14, 0.34, 0.02, 0, Y1 + 1.27, zt)
    glow(p, 0, Y1 + 2.4, z + 0.4, 0xffc070, 1.6)
    glow(p, 0, Y1 + 1.2, zt, 0xff7040, 0.8)
    // 顶棚垂下的红丝带（面片朝殿心，殿里抬头看得见）
    const n = desk ? 10 : 6
    for (let i = 0; i < n; i++) {
      const t = ((i + 0.5) / n) * Math.PI * 2
      const r = A1 - 0.75
      const len = 1.3 + (i % 2) * 0.4
      k.plane(SILK, 0.08, len, Math.sin(t) * r, Y1 + H1 - 0.3 - len / 2, Math.cos(t) * r, t + Math.PI)
    }
    disc(k, SOFFIT, A1 - 0.3, Y1 + H1 - 0.3, false)
  }

  // ── 台上：两架许愿丝带、红灯笼、值守亭 ──
  const ribbons = desk ? 8 : 4
  wishRack(p, Math.sin(Math.PI / 4) * 3.85, Math.cos(Math.PI / 4) * 3.85, Math.PI / 4, ribbons)
  if (desk) wishRack(p, -Math.sin(Math.PI / 4) * 3.85, Math.cos(Math.PI / 4) * 3.85, -Math.PI / 4, ribbons)
  {
    const R = R8(A1 + 1.75)
    const top = Y1 + H1 - 0.15
    for (let i = 0; i < 8; i++) {
      if (!desk && i % 2) continue
      const t = PI8 + (i * Math.PI) / 4
      lantern(p, Math.sin(t) * R, top - 0.9, Math.cos(t) * R, top + 0.35)
    }
  }
  // 值守亭：西侧台面上，窗口朝南（阶口方向）
  {
    const f = k.at(-3.75, PY, 1.35, 0)
    f.block(COLM, 1.2, 2.1, 0.95, 0, 0, 0)
    f.block(WALL, 1.0, 0.85, 0.02, 0, 0.95, 0.48)
    f.box(TILE, 1.5, 0.12, 1.25, 0, 2.18, 0)
    f.cone(TILE, 0.98, 0.5, 4, 0, 2.24, 0, Math.PI / 4)
    p.neon.at(-3.75, PY, 1.35, 0).plane(LATTICE, 0.7, 0.5, 0, 1.4, 0.5)
    f.box(GILT, 0.05, 0.3, 0.05, 0.75, 1.9, 0.4)
  }
  glow(p, 0, Y1 + 2.2, A1 + 0.9, 0xff8050, 1.3)
  glow(p, 0, Y2 + 1.5, A2 + 0.4, 0xffc070, 1.0)
  shade(p, PA * 2.1, PA * 2.1)

  // ── 第一视角参观（27 s）：堤上看全阁 → 上阶看匾 → 进殿拜像 → 侧看金身 / 抬头看丝带 → 门洞中线出殿 → 下阶看湖 ──
  // 门扇向内开（铰在两侧门框），进出都走 x ≈ 0 的中线，离门扇 ≥ 0.5 m
  const IN = PY + 1.6
  const end = tourDuration(CYCLE_S)
  registerTour(b, 'mantuoluo.yuelao', { x: p.x, y: p.y, z: p.z, ry: p.ry }, [
    { t: 0, at: [3.2, 1.6, 8.2], look: [0, Y2 + 0.5, 0] },
    { t: 4, at: [1.0, 1.6, 6.2], look: [0, Y1 + 2.8, A1] },
    { t: 7, at: [0, IN, 4.2], look: [0, Y1 + 2.2, SHRINE_Z] },
    { t: 10, at: [0, IN, 2.2], look: [0, Y1 + 2.3, SHRINE_Z] },
    { t: 13, at: [0, IN, 0.6], look: [0, Y1 + 2.5, SHRINE_Z] },
    { t: 16, at: [1.2, IN, 0.0], look: [-0.4, Y1 + 2.2, SHRINE_Z] },
    { t: 19, at: [0.6, IN, 1.0], look: [-1.9, Y1 + 3.4, -0.4] },
    { t: 22, at: [0, IN, 1.4], look: [0, Y1 + 1.6, 9] },
    { t: end - 2.5, at: [0, IN, 3.8], look: [2.5, Y1 + 1.2, 9] },
    { t: end, at: [1.2, 1.6, 6.6], look: [4, 1.4, 14] },
  ])
}
