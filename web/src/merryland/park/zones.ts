/**
 * 四大主题片区：欢乐中国城（三间四柱琉璃牌楼、城墙 + 重檐城楼、灯笼串、香鼎）、海盗村（栈桥、三桅海盗船、
 * 红白灯塔 + 旋转光柱、酒馆与渔屋）、美国西部（红砂岩台地、假立面酒馆、木水塔、矿山车轨道 + 跑动列车、仙人掌）、
 * 南太平洋（茅草屋、图腾柱、提基火把、湖中高脚凉亭、独木舟）。
 *
 * 全部写进 ParkBuild 的合批桶；额外网格只有灯塔光柱（2）与矿山车（1 实例化）。
 */
import * as THREE from 'three'
import { MLD_LAKE, MLD_PARK, MLD_PIER, MLD_PIER_RAIL_FROM, PACIFIC_TOTEMS, lakeSignedDistance } from '../contract.ts'
import { floorAt, insideBoundary, insideObstacle } from '../collision.ts'
import { Bucket, Kit, solidMaterial, type LitMaterial } from '../kit.ts'
import { atlasGeo, atlasRemap } from './atlas.ts'
import { contactShadow, type ParkBuild } from './build.ts'
import { ZONE_PLAZAS, pavedAt } from './landscape.ts'

const TAU = Math.PI * 2
const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z)
const WARM = 0xffd08a
const GOLD = 0xd9a53f
const GOLD_L = 0xffc860
const LANTERN = 0xff4a3a
const STONE = 0xa39b8c
const IRON = 0x2a2622
const WY = MLD_LAKE.waterY
/** 立在片区广场铺装（顶面 0.058 / 0.07）上的接地阴影高度。 */
const ON_PLAZA = 0.078

/** 局部 (lx, lz) → 世界 XZ（rotation.y = yaw）。 */
function toWorld(ox: number, oz: number, yaw: number, lx: number, lz: number): { x: number; z: number } {
  const c = Math.cos(yaw)
  const s = Math.sin(yaw)
  return { x: ox + lx * c + lz * s, z: oz - lx * s + lz * c }
}

/** 由湖心指向片区广场的方向角（atan2(dz, dx)）。 */
function lakeBearing(px: number, pz: number): number {
  return Math.atan2(pz - MLD_LAKE.cz, px - MLD_LAKE.cx)
}

// ── 通用几何 ────────────────────────────────────────────────────────────

/** 把 XY 平面上的截面沿世界 x 挤出 w（截面 x → 世界 −z，截面左右对称所以无影响）。 */
function extrudeX(s: THREE.Shape, w: number, curveSegments: number): THREE.BufferGeometry {
  const g = new THREE.ExtrudeGeometry(s, { depth: w, bevelEnabled: false, curveSegments })
  g.rotateY(Math.PI / 2)
  g.translate(-w / 2, 0, 0)
  return g
}

/** 中式曲面屋顶壳（起翘檐口 + 凹曲屋面），沿 x 挤出 w，进深 d，举高 h，厚 t；原点在檐口中心。 */
function chineseRoof(w: number, d: number, h: number, t = 0.28): THREE.BufferGeometry {
  const D = d / 2
  const s = new THREE.Shape()
  s.moveTo(-D, 0.24)
  s.quadraticCurveTo(-D * 0.72, 0.0, -D * 0.45, h * 0.32)
  s.quadraticCurveTo(-D * 0.16, h * 0.78, 0, h)
  s.quadraticCurveTo(D * 0.16, h * 0.78, D * 0.45, h * 0.32)
  s.quadraticCurveTo(D * 0.72, 0.0, D, 0.24)
  s.lineTo(D - 0.05, 0.24 - t)
  s.quadraticCurveTo(D * 0.7, -t, D * 0.43, h * 0.32 - t)
  s.quadraticCurveTo(D * 0.15, h * 0.78 - t, 0, h - t)
  s.quadraticCurveTo(-D * 0.15, h * 0.78 - t, -D * 0.43, h * 0.32 - t)
  s.quadraticCurveTo(-D * 0.7, -t, -D + 0.05, 0.24 - t)
  s.closePath()
  return extrudeX(s, w, 5)
}

/** 中式屋顶下的山花填充（挡住屋壳下的空腔）。 */
function roofFill(w: number, d: number, h: number, t = 0.28): THREE.BufferGeometry {
  const D = d / 2
  const s = new THREE.Shape()
  s.moveTo(-D * 0.44, 0)
  s.lineTo(D * 0.44, 0)
  s.lineTo(D * 0.44, h * 0.32 - t)
  s.quadraticCurveTo(D * 0.15, h * 0.78 - t, 0, h - t - 0.02)
  s.quadraticCurveTo(-D * 0.15, h * 0.78 - t, -D * 0.44, h * 0.32 - t)
  s.closePath()
  return extrudeX(s, w, 4)
}

/** 两坡屋顶壳，沿 x 长 w，跨度 d，高 h；原点在檐口中心。 */
function gableRoof(w: number, d: number, h: number): THREE.BufferGeometry {
  const s = new THREE.Shape()
  s.moveTo(-d / 2, 0)
  s.lineTo(0, h)
  s.lineTo(d / 2, 0)
  s.lineTo(d / 2 - 0.25, -0.12)
  s.lineTo(0, h - 0.3)
  s.lineTo(-d / 2 + 0.25, -0.12)
  s.closePath()
  return extrudeX(s, w, 1)
}

/** 两坡屋顶下的三角山墙实体。 */
function gablePrism(w: number, d: number, h: number): THREE.BufferGeometry {
  const s = new THREE.Shape()
  s.moveTo(-d / 2, 0)
  s.lineTo(d / 2, 0)
  s.lineTo(0, h)
  s.closePath()
  return extrudeX(s, w, 1)
}

/** 鼓风的方帆（向局部 +z 鼓出）。 */
function sailGeo(w: number, h: number, belly: number): THREE.BufferGeometry {
  const g = new THREE.PlaneGeometry(w, h, 4, 3)
  const p = g.attributes.position
  for (let i = 0; i < p.count; i++) {
    const u = p.getX(i) / w + 0.5
    const t = p.getY(i) / h + 0.5
    p.setZ(i, belly * Math.sin(Math.PI * u) * (0.55 + 0.45 * Math.sin(Math.PI * t)))
  }
  g.computeVertexNormals()
  return g
}

/** 与 sailGeo 同一 4×3 网格的分段双线性曲面高度（贴帆徽记跟随实际三角面，而非解析曲面）。 */
function sailSurfaceZ(w: number, h: number, belly: number, x: number, y: number): number {
  const zAt = (iu: number, it: number) => belly * Math.sin(Math.PI * iu / 4) * (0.55 + 0.45 * Math.sin(Math.PI * it / 3))
  const fu = Math.min(3.999, Math.max(0, (x / w + 0.5) * 4))
  const ft = Math.min(2.999, Math.max(0, (y / h + 0.5) * 3))
  const iu = Math.floor(fu)
  const it = Math.floor(ft)
  const a = fu - iu
  const c = ft - it
  return (zAt(iu, it) * (1 - a) + zAt(iu + 1, it) * a) * (1 - c) + (zAt(iu, it + 1) * (1 - a) + zAt(iu + 1, it + 1) * a) * c
}

/** 帆面圆形徽记（图集 jolly）：face = 1 贴鼓出面、-1 贴背面（先绕 Y 翻面，背面看也不镜像）。 */
function sailEmblem(w: number, h: number, belly: number, r: number, face: 1 | -1): THREE.BufferGeometry {
  const g = atlasRemap(new THREE.RingGeometry(0, r, 20, 3), 'jolly')
  if (face < 0) g.rotateY(Math.PI)
  const p = g.attributes.position
  for (let i = 0; i < p.count; i++) p.setZ(i, sailSurfaceZ(w, h, belly, p.getX(i), p.getY(i)) + face * 0.05)
  g.computeVertexNormals()
  return g
}

/** 屋脊 + 两端鸱吻。 */
function ridge(k: Kit, c: number, w: number, y: number, z = 0): void {
  k.box(c, w, 0.34, 0.32, 0, y + 0.1, z)
  for (const s of [-1, 1]) k.box(c, 0.36, 0.9, 0.34, s * (w / 2 - 0.1), y + 0.5, z, 0, 0, s * 0.25)
}

/** 檐口金色灯带（前后两道）。 */
function eaveLights(n: Kit, w: number, d: number, y: number, phase = 0): void {
  n.phase = phase
  for (const f of [-1, 1]) n.box(GOLD_L, w, 0.05, 0.05, 0, y + 0.18, f * (d / 2 + 0.03))
}

/** 红灯笼（灯体 + 金色上下箍 + 流苏），世界坐标。 */
function lanternAt(b: ParkBuild, x: number, y: number, z: number, size = 1, phase = 0): void {
  b.neon.phase = phase
  b.neon.ball(LANTERN, 0.3 * size, x, y, z, 7, 5, 1.2)
  // 上下箍 6 → 5 段、流苏开口（全园约 40 盏，合省约 0.6k 三角）
  b.solid.china.cyl(GOLD, 0.16 * size, 0.16 * size, 0.08 * size, 5, x, y + 0.34 * size, z)
  b.solid.china.cyl(GOLD, 0.14 * size, 0.14 * size, 0.07 * size, 5, x, y - 0.41 * size, z)
  b.solid.china.cyl(0xe8b04a, 0.02, 0.02, 0.3 * size, 3, x, y - 0.75 * size, z, 0, 0, 0, true)
  b.glows.add(x, y, z, LANTERN, 1.05 * size, phase)
}

/** 提基火把（火苗走跑马灯桶，入夜闪烁）。 */
function torch(b: ParkBuild, x: number, z: number, k: Kit): void {
  k.cyl(0x8a6a3a, 0.07, 0.06, 2.3, 5, x, 0, z)
  // 铁艺底座：压地铁环 + 三脚撑 + 火盆下铁箍
  k.cyl(IRON, 0.24, 0.28, 0.1, 6, x, 0, z)
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2 + 0.4
    k.beam(IRON, v(x + Math.cos(a) * 0.36, 0.02, z + Math.sin(a) * 0.36), v(x, 0.78, z), 0.045)
  }
  k.cyl(IRON, 0.1, 0.1, 0.08, 6, x, 2.12, z)
  k.cyl(0x4a3424, 0.15, 0.1, 0.3, 6, x, 2.2, z)
  const ph = (((x * 0.37 + z * 0.11) % 1) + 1) % 1
  b.chase.phase = ph
  b.chase.cone(0xff8a2a, 0.15, 0.48, 6, x, 2.5, z)
  b.glows.add(x, 2.7, z, 0xff8a3a, 1.2, ph)
  b.pools.plane(0xff9a4a, 5, 5, x, 0.115, z, 0, -Math.PI / 2)
  b.extra.push({ kind: 'circle', x, z, r: 0.12, label: 'torch' })
}

/** 片区入口门牌（两柱 + 横匾，双面），骑在辐射步道上、朝向灵湖。 */
function zoneGate(b: ParkBuild, key: 'west' | 'pacific', post: number, board: number, k: Kit, style: 'log' | 'bamboo'): void {
  const P = ZONE_PLAZAS[key]
  if (!P) return
  const th = lakeBearing(P.x, P.z)
  const gx = P.x - Math.cos(th) * (P.r - 1.5)
  const gz = P.z - Math.sin(th) * (P.r - 1.5)
  const ry = Math.atan2(-Math.cos(th), -Math.sin(th))
  const g = k.at(gx, 0, gz, ry)
  for (const s of [-1, 1]) {
    if (style === 'log') {
      g.cyl(post, 0.26, 0.21, 5.4, 7, s * 3.3, 0, 0)
      g.cyl(0x4a3424, 0.3, 0.3, 0.16, 7, s * 3.3, 4.0, 0)
    } else {
      for (const dx of [-0.16, 0.16]) g.cyl(post, 0.1, 0.09, 5.6, 6, s * 3.3 + dx, 0, 0)
      for (const y of [1.2, 2.6, 4.0]) g.cyl(0x6a5030, 0.28, 0.28, 0.1, 6, s * 3.3, y, 0)
      g.cone(0xc9a463, 0.7, 1.0, 8, s * 3.3, 5.6, 0)
    }
    const p = toWorld(gx, gz, ry, s * 3.3, 0)
    b.extra.push({ kind: 'circle', x: p.x, z: p.z, r: 0.35, label: `${key}-gate-post` })
  }
  g.box(board, 7.6, 0.24, 0.3, 0, 5.35, 0)
  g.box(board, 6.8, 1.85, 0.16, 0, 4.25, 0)
  for (const f of [-1, 1]) b.sign.at(gx, 0, gz, ry).geo(0xffffff, atlasGeo(key, 6.4, 1.6), 0, 4.25, f * 0.09, f > 0 ? 0 : Math.PI)
  for (const s of [-1, 1]) {
    b.neon.at(gx, 0, gz, ry).ball(WARM, 0.16, s * 3.3, 3.4, 0.3, 8, 6)
    const p = toWorld(gx, gz, ry, s * 3.3, 0.3)
    b.glows.add(p.x, 3.4, p.z, WARM, 0.9, s * 0.25 + 0.5)
  }
}

// ── 欢乐中国城 ──────────────────────────────────────────────────────────

const RED = 0xb02a22
const RED_D = 0x7a2418
const YELLOW = 0xe0a82a
const YELLOW_D = 0xb8821c
const TEAL = 0x2f7a6a
const BLUE = 0x2a4f86
const BRICK = 0x8a857c
const BRONZE = 0x6e5532

function paifang(b: ParkBuild): void {
  const cg = MLD_PARK.chinaGate
  const k = b.solid.china.at(cg.x, 0, cg.z, cg.yaw)
  const n = b.neon.at(cg.x, 0, cg.z, cg.yaw)
  const sg = b.sign.at(cg.x, 0, cg.z, cg.yaw)
  // 柱 + 夹杆石 + 抱鼓石
  for (const s of [-1, 1]) {
    k.cyl(RED, 0.5, 0.46, 7.0, 10, s * 7.2, 0, 0)
    k.cyl(RED, 0.44, 0.4, 9.2, 10, s * 2.6, 0, 0)
    for (const x of [s * 7.2, s * 2.6]) {
      k.block(STONE, 1.0, 1.0, 1.5, x, 0, 0)
      for (const f of [-1, 1]) k.ball(STONE, 0.38, x, 1.22, f * 0.52, 8, 5)
    }
  }
  // 明间：额枋 + 匾 + 平板枋 + 斗拱 + 琉璃顶
  k.box(BLUE, 5.6, 0.52, 0.52, 0, 6.1, 0)
  k.box(RED_D, 4.4, 1.3, 0.24, 0, 7.15, 0)
  for (const f of [-1, 1]) sg.geo(0xffffff, atlasGeo('china', 4.0, 1.0), 0, 7.15, f * 0.13, f > 0 ? 0 : Math.PI)
  k.box(TEAL, 5.6, 0.45, 0.5, 0, 8.05, 0)
  k.box(BLUE, 6.4, 0.3, 1.1, 0, 8.45, 0)
  for (let i = 0; i < 7; i++) k.box(YELLOW_D, 0.36, 0.42, 1.4, -2.7 + i * 0.9, 8.79, 0)
  k.geo(BLUE, roofFill(6.6, 3.0, 1.55), 0, 9.0, 0)
  k.geo(YELLOW, chineseRoof(7.6, 3.0, 1.55), 0, 9.0, 0)
  ridge(k, YELLOW_D, 6.4, 9.0 + 1.5)
  eaveLights(n, 7.4, 3.0, 9.0, 0.1)
  // 次间
  for (const s of [-1, 1]) {
    const x = s * 4.9
    k.box(BLUE, 4.7, 0.44, 0.46, x, 4.8, 0)
    k.box(RED_D, 3.6, 0.9, 0.2, x, 5.6, 0)
    k.box(TEAL, 4.7, 0.4, 0.46, x, 6.3, 0)
    for (let i = 0; i < 5; i++) k.box(YELLOW_D, 0.32, 0.36, 1.2, x - 1.8 + i * 0.9, 6.68, 0)
    k.geo(BLUE, roofFill(4.8, 2.6, 1.2), x, 6.86, 0)
    k.geo(YELLOW, chineseRoof(5.6, 2.6, 1.2), x, 6.86, 0)
    ridge(k, YELLOW_D, 4.6, 6.86 + 1.15)
    eaveLights(n.at(x, 0, 0), 5.4, 2.6, 6.86, 0.3)
    // 次间书法匾（替代原发光白板）：正看左「锦绣中华」右「盛世欢歌」，背面左右互换保证仍按此顺序读。
    for (const f of [-1, 1]) sg.geo(0xffffff, atlasGeo(s * f < 0 ? 'chinaL' : 'chinaR', 3.2, 0.64), x, 5.6, f * 0.12, f > 0 ? 0 : Math.PI)
  }
  // 明间下挂一对宫灯
  for (const lx of [-1.3, 1.3]) {
    const p = toWorld(cg.x, cg.z, cg.yaw, lx, 0)
    b.solid.china.cyl(0x2a2a2a, 0.02, 0.02, 0.62, 4, p.x, 5.23, p.z)
    lanternAt(b, p.x, 4.85, p.z, 1.05, lx > 0 ? 0.5 : 0)
  }
  b.pools.at(cg.x, 0, cg.z, cg.yaw).plane(0xffb070, 16, 8, 0, 0.1, 0, 0, -Math.PI / 2)
  contactShadow(b.shadows, cg.x, cg.z, 17, 4, cg.yaw, 0.07)
}

function cityTower(b: ParkBuild): void {
  const T = MLD_PARK.chinaTower
  const k = b.solid.china.at(T.x, 0, T.z, T.yaw)
  const n = b.neon.at(T.x, 0, T.z, T.yaw)
  // 城墙 + 腰檐线 + 垛口
  k.block(STONE, 38.6, 0.8, 11.6, 0, 0, 0)
  k.block(BRICK, 38, 9, 11, 0, 0, 0)
  k.box(0x77736b, 38.3, 0.3, 11.3, 0, 8.6, 0)
  for (let x = -18.4; x <= 18.41; x += 1.6) {
    for (const f of [-1, 1]) k.block(0x7d7870, 0.9, 0.95, 0.6, x, 9, f * 5.2)
  }
  // 城门（拱形朱门 + 门钉 + 石券）
  const door = new THREE.Shape()
  door.moveTo(-2.2, 0)
  door.lineTo(2.2, 0)
  door.lineTo(2.2, 4.0)
  door.absarc(0, 4.0, 2.2, 0, Math.PI, false)
  door.closePath()
  k.geo(RED_D, new THREE.ShapeGeometry(door, 16), 0, 0, 5.52)
  k.geo(0xc0b8a8, new THREE.TorusGeometry(2.35, 0.22, 6, 20, Math.PI), 0, 4.0, 5.55)
  for (const s of [-1, 1]) k.box(0xc0b8a8, 0.44, 4.0, 0.3, s * 2.35, 2.0, 5.55)
  k.box(0x3a2a20, 0.08, 5.6, 0.04, 0, 2.8, 5.55)
  // 门钉 5×4 → 4×3 / 扇（间距放大，覆盖范围不变）
  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 3; c++) {
      for (const s of [-1, 1]) k.box(GOLD, 0.16, 0.16, 0.1, s * (0.45 + c * 0.72), 0.9 + r * 0.96, 5.56)
    }
  }
  // 城门洞上方石匾（拱券顶 6.57，匾底 6.8）
  k.box(0x5a5650, 4.6, 1.2, 0.2, 0, 7.4, 5.6)
  b.sign.at(T.x, 0, T.z, T.yaw).geo(0xffffff, atlasGeo('china', 4.2, 1.05), 0, 7.4, 5.71)
  // 城楼一层（台基 + 回廊柱 + 灯窗）
  k.block(STONE, 22, 0.5, 8.6, 0, 9, 0)
  k.block(RED_D, 18, 4.0, 5.4, 0, 9.5, 0)
  for (let i = 0; i <= 7; i++) {
    const x = -9.8 + i * 2.8
    // 柱脚贴台基顶面、柱头埋进额枋 → open，10 → 8 段
    for (const f of [-1, 1]) k.cyl(RED, 0.24, 0.22, 4.1, 8, x, 9.5, f * 3.6, 0, 0, 0, true)
  }
  for (let i = 0; i < 6; i++) {
    for (const f of [-1, 1]) n.box(WARM, 1.9, 2.3, 0.06, -7 + i * 2.8, 11.45, f * 2.73)
  }
  k.box(TEAL, 21, 0.5, 7.8, 0, 13.6, 0)
  k.geo(RED_D, roofFill(20.5, 10.2, 2.4, 0.32), 0, 13.85, 0)
  k.geo(YELLOW, chineseRoof(23.5, 10.2, 2.4, 0.32), 0, 13.85, 0)
  eaveLights(n, 23.2, 10.2, 13.85, 0.2)
  // 城楼二层（从一层屋面里升起：屋面在 z = ±2.2 处高约 14.6）
  k.block(RED_D, 12, 4.0, 4.4, 0, 14.2, 0)
  for (let i = 0; i < 4; i++) for (const f of [-1, 1]) n.box(WARM, 1.6, 1.6, 0.06, -4.2 + i * 2.8, 16.6, f * 2.23)
  k.box(TEAL, 13.2, 0.4, 5.6, 0, 18.1, 0)
  k.geo(RED_D, roofFill(12.6, 7.2, 2.3, 0.3), 0, 18.3, 0)
  k.geo(YELLOW, chineseRoof(14.6, 7.2, 2.3, 0.3), 0, 18.3, 0)
  ridge(k, YELLOW_D, 12.4, 18.3 + 2.25)
  eaveLights(n, 14.4, 7.2, 18.3, 0.6)
  // 檐下红灯笼（挂在一层檐口下）
  for (let i = 0; i < 6; i++) {
    const p = toWorld(T.x, T.z, T.yaw, -8.5 + i * 3.4, 4.6)
    b.solid.china.cyl(0x2a2a2a, 0.02, 0.02, 0.75, 4, p.x, 12.95, p.z)
    lanternAt(b, p.x, 12.6, p.z, 1.0, i / 6)
  }
  // 城头旗（只插在两翼，不挡城楼灯窗）
  const cl = b.cloth.at(T.x, 0, T.z, T.yaw)
  for (const [i, lx] of [-17.5, -14.5, -11.8, 11.8, 14.5, 17.5].entries()) {
    k.cyl(0x3a2a20, 0.05, 0.05, 4.9, 5, lx, 9.0, 4.7)
    cl.plane(i % 2 ? YELLOW : RED, 0.9, 2.2, lx + 0.48, 12.6, 4.7, 0)
  }
  // 墙面泛光
  b.pools.at(T.x, 0, T.z, T.yaw).plane(0xffb878, 30, 9, 0, 4.5, 5.75, 0, 0)
  contactShadow(b.shadows, T.x, T.z, 41, 14, T.yaw)
}

function chinaPlaza(b: ParkBuild): void {
  const P = ZONE_PLAZAS.china
  if (!P) return
  const toLake = lakeBearing(P.x, P.z) + Math.PI
  // 灯笼串：四根红杆（内圈 r − 6，与外圈路灯错开），两条对角 + 一条远侧悬链
  const poles: { x: number; z: number }[] = []
  for (let i = 0; i < 4; i++) {
    const a = toLake + Math.PI / 4 + (i * Math.PI) / 2
    poles.push({ x: P.x + Math.cos(a) * (P.r - 6), z: P.z + Math.sin(a) * (P.r - 6) })
  }
  const top = 6.2
  for (const p of poles) {
    b.solid.china.cyl(RED, 0.16, 0.13, top, 8, p.x, 0, p.z)
    b.solid.china.ball(GOLD, 0.24, p.x, top + 0.15, p.z, 8, 6)
    b.extra.push({ kind: 'circle', x: p.x, z: p.z, r: 0.3, label: 'lantern-pole' })
  }
  const a3 = new THREE.Vector3()
  const b3 = new THREE.Vector3()
  const chains = [[0, 2, 1.5], [1, 3, 1.5], [1, 2, 1.2]] as const
  for (const [ci, [i0, i1, sagDepth]] of chains.entries()) {
    const p0 = poles[i0]
    const p1 = poles[i1]
    // 每链 12 → 10 段（每段一盏灯笼，三链共省 6 盏；中心交叉点 t = 0.5 仍是站点）
    const N = 10
    const sag = (t: number) => top - sagDepth * 4 * t * (1 - t)
    for (let j = 0; j < N; j++) {
      const t0 = j / N
      const t1 = (j + 1) / N
      a3.set(p0.x + (p1.x - p0.x) * t0, sag(t0), p0.z + (p1.z - p0.z) * t0)
      b3.set(p0.x + (p1.x - p0.x) * t1, sag(t1), p0.z + (p1.z - p0.z) * t1)
      b.solid.china.beam(0x2a2420, a3, b3, 0.03, 0.03)
      // 两条对角链在广场中心交叉：第二条让出中心那一盏。
      if (j === 0 || (ci === 1 && Math.abs(t0 - 0.5) < 0.09)) continue
      b.solid.china.cyl(0x2a2420, 0.012, 0.012, 0.22, 3, a3.x, a3.y - 0.22, a3.z)
      lanternAt(b, a3.x, a3.y - 0.55, a3.z, 0.8, j / N)
    }
  }
  // 中心香鼎
  const k = b.solid.china.at(P.x, 0, P.z)
  k.cyl(STONE, 1.9, 1.9, 0.3, 16, 0, 0, 0)
  k.cyl(0x8a8378, 1.5, 1.4, 0.25, 16, 0, 0.3, 0)
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * TAU
    k.cyl(BRONZE, 0.14, 0.11, 0.6, 6, Math.sin(a) * 0.8, 0.55, Math.cos(a) * 0.8)
  }
  k.cyl(BRONZE, 0.95, 1.2, 1.0, 14, 0, 1.0, 0)
  k.geo(0x8a6a3a, new THREE.TorusGeometry(1.2, 0.07, 4, 24).rotateX(Math.PI / 2), 0, 2.0, 0)
  for (const s of [-1, 1]) k.geo(BRONZE, new THREE.TorusGeometry(0.32, 0.06, 4, 10, Math.PI), s * 0.9, 2.0, 0, Math.PI / 2)
  b.neon.phase = 0.4
  b.neon.geo(0xff7a2a, new THREE.CircleGeometry(1.05, 14).rotateX(-Math.PI / 2), P.x, 1.96, P.z)
  b.glows.add(P.x, 2.3, P.z, 0xff8a3a, 2.2, 0.4)
  b.extra.push({ kind: 'circle', x: P.x, z: P.z, r: 1.95, label: 'china-ding' })
  contactShadow(b.shadows, P.x, P.z, 4.6, 4.6, 0, ON_PLAZA)
  // 两座小摊亭（背对外圈，柜台朝广场中心）
  for (const off of [1.58, 3.15]) {
    const a = toLake + off
    const x = P.x + Math.cos(a) * (P.r - 3.5)
    const z = P.z + Math.sin(a) * (P.r - 3.5)
    const ry = Math.atan2(P.x - x, P.z - z)
    const sk = b.solid.china.at(x, 0, z, ry)
    const sn = b.neon.at(x, 0, z, ry)
    sk.block(RED_D, 3.2, 2.5, 2.4, 0, 0, 0)
    sk.box(0xc9a06a, 3.4, 0.1, 0.6, 0, 1.05, 1.35)
    sn.box(0xffe0b0, 2.6, 1.1, 0.05, 0, 1.75, 1.22)
    sk.geo(RED_D, roofFill(3.0, 3.4, 1.1), 0, 2.5, 0)
    sk.geo(YELLOW, chineseRoof(3.9, 3.4, 1.1), 0, 2.5, 0)
    ridge(sk, YELLOW_D, 3.2, 2.5 + 1.05)
    eaveLights(sn, 3.8, 3.4, 2.5, off * 0.3)
    b.extra.push({ kind: 'box', x, z, hw: 1.75, hd: 1.4, rot: ry, label: 'china-stall' })
    contactShadow(b.shadows, x, z, 4.4, 3.6, ry, ON_PLAZA)
  }
}

// ── 海盗村 ──────────────────────────────────────────────────────────────

const PLANK = 0x8a6a48
const PLANK_D = 0x6f5238
const HULL = 0x3c2a1e
const HULL_R = 0x7a2a1e
const SAIL = 0xe9dfc6

function pier(b: ParkBuild): void {
  const k = b.solid.pirate
  const P = MLD_PIER
  const zc = (P.minZ + P.maxZ) / 2
  const width = P.maxZ - P.minZ
  for (let x = P.minX; x < P.maxX - 0.01; x += 1) {
    const x1 = Math.min(P.maxX - 0.001, x + 1)
    const y0 = floorAt(x + 0.001, zc)
    const y1 = floorAt(x1, zc)
    const rz = Math.atan2(y1 - y0, x1 - x)
    k.box((x - P.minX) % 2 ? PLANK : PLANK_D, 1.03, 0.16, width, (x + x1) / 2, (y0 + y1) / 2 - 0.06, zc, 0, 0, rz)
  }
  const railZ = [P.minZ - 0.12, P.maxZ + 0.12]
  for (let x = MLD_PIER_RAIL_FROM; x <= P.maxX + 0.01; x += 3.4) {
    for (const z of railZ) k.cyl(PLANK_D, 0.17, 0.17, 4.3, 6, x, MLD_LAKE.bedY, z)
  }
  const deck = P.deckY + 0.02
  for (const z of railZ) {
    for (const y of [0.55, 1.0]) k.box(0x5a4028, P.maxX - MLD_PIER_RAIL_FROM, 0.07, 0.07, (MLD_PIER_RAIL_FROM + P.maxX) / 2, deck + y, z)
  }
  for (const y of [0.55, 1.0]) k.box(0x5a4028, 0.07, 0.07, width + 0.24, P.maxX + 0.12, deck + y, zc)
  // 桩顶风灯（坐在桩顶 1.7 上）+ 湖面倒影
  for (let x = MLD_PIER_RAIL_FROM + 3.4; x <= P.maxX + 0.01; x += 6.8) {
    for (const z of railZ) {
      const ph = ((((x + z) * 0.03) % 1) + 1) % 1
      b.neon.phase = ph
      b.neon.box(WARM, 0.26, 0.36, 0.26, x, 1.88, z)
      k.box(0x2a2420, 0.34, 0.06, 0.34, x, 2.09, z)
      b.glows.add(x, 1.88, z, WARM, 1.1, ph)
      b.streaks.plane(WARM, 1.1, 8, x, WY + 0.03, z + (z < zc ? -4.6 : 4.6), 0, -Math.PI / 2)
    }
  }
  // 栈桥入口门牌（立在海盗广场东沿，双面朝东西）
  const gx = P.minX + 0.6
  const yaw = -Math.PI / 2
  const g = k.at(gx, 0, zc, yaw)
  for (const s of [-1, 1]) {
    g.cyl(PLANK_D, 0.2, 0.18, 4.8, 7, s * 3.3, 0, 0)
    const p = toWorld(gx, zc, yaw, s * 3.3, 0)
    b.extra.push({ kind: 'circle', x: p.x, z: p.z, r: 0.3, label: 'pirate-gate-post' })
  }
  g.box(0x4a2f1e, 7.2, 0.3, 0.3, 0, 4.7, 0)
  g.box(0x4a2f1e, 4.6, 1.6, 0.14, 0, 3.8, 0)
  for (const f of [-1, 1]) b.sign.at(gx, 0, zc, yaw).geo(0xffffff, atlasGeo('pirate', 4.3), 0, 3.8, f * 0.08, f > 0 ? 0 : Math.PI)
  for (const s of [-1, 1]) {
    b.neon.at(gx, 0, zc, yaw).ball(0xffa040, 0.15, s * 3.3, 4.95, 0, 8, 6)
    const p = toWorld(gx, zc, yaw, s * 3.3, 0)
    b.glows.add(p.x, 4.95, p.z, 0xffa040, 1.0, s > 0 ? 0.6 : 0.1)
  }
}

// 船体型线（局部：+z 船首，y = 0 水线）。
const HULL_L = 13
function hullHalfW(z: number): number {
  const u = z / HULL_L
  return u >= 0 ? 3.2 * Math.sqrt(Math.max(0.0004, 1 - Math.pow(u, 2.4))) : 3.2 - 0.62 * u * u
}
function hullTop(z: number): number {
  const u = z / HULL_L
  return 2.0 + 0.75 * u * u + (u > 0.6 ? (u - 0.6) * 1.6 : 0)
}
function hullKeel(z: number): number {
  const u = z / HULL_L
  return -1.8 + (u > 0.55 ? ((u - 0.55) / 0.45) * 2.0 : 0) + (u < -0.85 ? ((-u - 0.85) / 0.15) * 0.8 : 0)
}
function hullStations(): number[] {
  const zs: number[] = []
  for (let z = -12.6; z < 10.9; z += 0.9) zs.push(z)
  zs.push(11.4, 11.9, 12.3, 12.6, 12.85, 13.0)
  return zs
}
function hullSection(z: number): [number, number][] {
  const w = hullHalfW(z)
  const t = hullTop(z)
  const k = hullKeel(z)
  return [[-w, t], [-w * 0.985, 0.55], [-w * 0.93, 0.0], [-w * 0.72, k * 0.55], [0, k], [w * 0.72, k * 0.55], [w * 0.93, 0.0], [w * 0.985, 0.55], [w, t]]
}

/**
 * 沿 z 放样一条截面折线：面法线 = 折线方向 (dx, dy) 顺时针转 90° → (dy, −dx)（z 递增朝船首）。
 * smooth = false 时每段单独成带（棱角处法线不互相平滑）。
 */
function loft(pos: number[], idx: number[], zs: number[], profile: (z: number) => [number, number][], smooth: boolean): void {
  const n = profile(zs[0]).length
  if (smooth) {
    const base = pos.length / 3
    for (const z of zs) for (const [x, y] of profile(z)) pos.push(x, y, z)
    for (let i = 0; i < zs.length - 1; i++) {
      for (let j = 0; j < n - 1; j++) {
        const a = base + i * n + j
        const c = a + n
        idx.push(a, a + 1, c, a + 1, c + 1, c)
      }
    }
    return
  }
  for (let j = 0; j < n - 1; j++) {
    const base = pos.length / 3
    for (const z of zs) {
      const pr = profile(z)
      pos.push(pr[j][0], pr[j][1], z, pr[j + 1][0], pr[j + 1][1], z)
    }
    for (let i = 0; i < zs.length - 1; i++) {
      const a = base + i * 2
      idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2)
    }
  }
}

function hullGeometry(part: 'lower' | 'upper' | 'deck' | 'wale'): THREE.BufferGeometry {
  const zs = hullStations()
  const pos: number[] = []
  const idx: number[] = []
  if (part === 'wale') {
    // 金色腰线：贴着船壳外侧 2 cm 的窄带（右舷法线 +x，左舷 −x）。
    const mid = zs.filter(z => z > -10.5 && z < 10.5)
    loft(pos, idx, mid, z => [[hullHalfW(z) + 0.02, 1.68], [hullHalfW(z) + 0.02, 1.82]], true)
    loft(pos, idx, mid, z => [[-hullHalfW(z) - 0.02, 1.82], [-hullHalfW(z) - 0.02, 1.68]], true)
  } else if (part === 'lower') {
    loft(pos, idx, zs, z => hullSection(z).slice(1, 8), true)
    // 船尾封板（法线 −z），独立顶点不和船壳平滑。
    const sec = hullSection(zs[0])
    const c = pos.length / 3
    pos.push(0, 0.3, zs[0])
    for (const [x, y] of sec) pos.push(x, y, zs[0])
    for (let j = 0; j < 8; j++) idx.push(c, c + 2 + j, c + 1 + j)
    idx.push(c, c + 1, c + 9)
  } else if (part === 'upper') {
    loft(pos, idx, zs, z => hullSection(z).slice(0, 2), true)
    loft(pos, idx, zs, z => hullSection(z).slice(7, 9), true)
  } else {
    // 右舷缘 → 右舷内壁 → 甲板 → 左舷内壁 → 左舷缘，逐段独立。
    loft(pos, idx, zs, z => {
      const w = hullHalfW(z)
      const t = hullTop(z)
      const wi = w * 0.94
      const dy = t - 0.85
      return [[w, t], [wi, t], [wi, dy], [-wi, dy], [-wi, t], [-w, t]]
    }, false)
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.setIndex(idx)
  g.computeVertexNormals()
  return g
}

function ship(b: ParkBuild): void {
  const S = MLD_PARK.ship
  const y0 = WY + 0.05
  const k = b.solid.pirate.at(S.x, y0, S.z, S.yaw)
  const cl = b.cloth.at(S.x, y0, S.z, S.yaw)
  const n = b.neon.at(S.x, y0, S.z, S.yaw)
  const W = (lx: number, lz: number) => toWorld(S.x, S.z, S.yaw, lx, lz)
  k.geo(HULL, hullGeometry('lower'))
  k.geo(HULL_R, hullGeometry('upper'))
  k.geo(PLANK, hullGeometry('deck'))
  // 炮门（木框 + 黑洞 + 上铰撑开的炮门盖）+ 炮管（炮口铁箍）+ 金色腰线
  const LID = 1.9
  for (const s of [-1, 1]) {
    for (let i = 0; i < 6; i++) {
      const z = -7 + i * 2.7
      const w = hullHalfW(z)
      k.box(0x8a6a40, 0.06, 0.66, 0.86, s * (w - 0.01), 1.25, z)
      k.box(0x1a1410, 0.1, 0.5, 0.7, s * (w + 0.02), 1.25, z)
      k.box(0x4a3424, 0.06, 0.62, 0.8, s * (w + 0.08 + 0.31 * Math.sin(LID)), 1.52 - 0.31 * Math.cos(LID), z, 0, 0, s * LID)
      // 炮管内端埋在船壳里、外端插进炮口箍（闭口）→ open
      k.cyl(0x1c1c1c, 0.11, 0.1, 0.9, 6, s * (w - 0.2), 1.25, z, 0, 0, -s * Math.PI / 2, true)
      k.cyl(0x2a2622, 0.14, 0.14, 0.1, 6, s * (w + 0.62), 1.25, z, 0, 0, -s * Math.PI / 2)
    }
  }
  k.geo(GOLD, hullGeometry('wale'))
  // 艉楼（坐在甲板上）+ 艉窗 + 艉灯
  k.block(0x5a3c28, 5.0, 3.0, 5.4, 0, 1.8, -9.9)
  k.box(0x3a2a1e, 5.4, 0.2, 5.8, 0, 4.9, -9.9)
  for (let i = 0; i < 4; i++) n.box(WARM, 0.62, 0.7, 0.06, -1.5 + i * 1.0, 3.7, -12.63)
  for (const s of [-1, 1]) {
    n.ball(0xffb050, 0.3, s * 2.0, 5.55, -12.4, 8, 6, 1.3)
    k.cyl(0x2a2420, 0.04, 0.04, 0.3, 4, s * 2.0, 5.0, -12.4)
    const p = W(s * 2.0, -12.4)
    b.glows.add(p.x, y0 + 5.55, p.z, 0xffb050, 1.4, s > 0 ? 0.3 : 0.8)
    b.streaks.plane(0xffb050, 1.4, 9, p.x, WY + 0.03, p.z, Math.PI / 2, -Math.PI / 2)
  }
  // 艏楼
  k.block(0x5a3c28, 4.0, 2.0, 3.6, 0, 1.6, 8.8)
  // 三桅 + 帆桁 + 鼓帆
  const MB = 1.1
  const masts = [
    { z: 7.0, h: 17, yards: [[7, 7.4], [11.5, 6.0], [15.2, 4.2]] },
    { z: 0.2, h: 22, yards: [[8, 9.2], [13.2, 7.6], [18, 5.6]] },
    { z: -6.6, h: 15, yards: [[7.5, 6.4], [11.6, 4.8]] },
  ] as const
  for (const m of masts) {
    k.cyl(0x6a4a30, 0.3, 0.18, m.h, 8, 0, MB, m.z)
    k.cyl(0x3a2a1e, 0.55, 0.55, 0.3, 8, 0, MB + m.h * 0.62, m.z)
    for (let i = 0; i < m.yards.length; i++) {
      const [y, w] = m.yards[i]
      k.box(0x5a3c28, w, 0.18, 0.18, 0, MB + y, m.z)
      // 最低一面帆下沿统一在 MB + 3.1，避开艏楼顶（3.6）与艉楼。
      if (i === 0) cl.geo(SAIL, sailGeo(w * 0.95, y - 3.2, 0.7), 0, MB + y - 0.1 - (y - 3.2) / 2, m.z + 0.4)
      if (i + 1 < m.yards.length) {
        const [y2, w2] = m.yards[i + 1]
        const sh = y2 - y - 0.3
        cl.geo(SAIL, sailGeo((w + w2) * 0.47, sh, 0.55), 0, MB + y + 0.15 + sh / 2, m.z + 0.4)
      }
    }
    // 桅顶灯
    n.ball(0xffd090, 0.16, 0, MB + m.h + 0.2, m.z, 6, 4)
    const p = W(0, m.z)
    b.glows.add(p.x, y0 + MB + m.h + 0.2, p.z, 0xffd090, 0.9, (m.z * 0.13 + 1) % 1)
  }
  // 主帆骷髅徽记（前后两面，逐顶点贴合鼓帆曲面）
  const sg = b.sign.at(S.x, y0, S.z, S.yaw)
  const [my, mw] = masts[1].yards[0]
  for (const f of [1, -1] as const) sg.geo(0xffffff, sailEmblem(mw * 0.95, my - 3.2, 0.7, 1.7, f), 0, MB + my - 0.1 - (my - 3.2) / 2, masts[1].z + 0.4)
  // 海盗旗（挂在主桅顶，向船尾飘；图集黑底骷髅，两面各一张）
  for (const f of [-1, 1]) sg.geo(0xffffff, atlasGeo('flag', 2.0, 1.33), f * 0.015, MB + 21.2, 0.2 - 1.05, f * Math.PI / 2)
  // 艏斜桅 + 索具
  k.cyl(0x6a4a30, 0.17, 0.1, 8.5, 6, 0, 3.2, 12.4, 0, 1.2)
  const rig = (a: THREE.Vector3, c: THREE.Vector3) => k.beam(0x2a2018, a, c, 0.04, 0.04)
  rig(v(0, MB + 17, 7.0), v(0, 3.2 + Math.cos(1.2) * 8.3, 12.4 + Math.sin(1.2) * 8.3))
  rig(v(0, MB + 22, 0.2), v(0, MB + 17 * 0.9, 7.0))
  rig(v(0, MB + 22, 0.2), v(0, MB + 15 * 0.9, -6.6))
  for (const s of [-1, 1]) {
    for (const m of masts) rig(v(0, MB + m.h * 0.62, m.z), v(s * (hullHalfW(m.z - 1.2) - 0.1), hullTop(m.z - 1.2), m.z - 1.2))
  }
  b.extra.push({ kind: 'box', x: S.x, z: S.z, hw: 13.5, hd: 3.4, rot: 0, label: 'pirate-ship' })
}

function lighthouse(b: ParkBuild): void {
  const L = MLD_PARK.lighthouse
  const k = b.solid.pirate.at(L.x, 0, L.z)
  const n = b.neon.at(L.x, 0, L.z)
  // 礁石基座（压扁的石球，顶面 ≤ 1.0）
  const rocks = [[0, 0, 4.6, 0.35], [2.8, 1.6, 2.6, 0.45], [-2.6, 2.2, 2.4, 0.42], [1.4, -3.0, 2.2, 0.4], [-3.2, -1.6, 2.0, 0.45]] as const
  for (const [x, z, r, sy] of rocks) k.ball(0x6e6a62, r, x, -0.6, z, 8, 5, sy)
  k.cyl(0xd8d2c4, 3.0, 3.1, 0.8, 16, 0, 0.3, 0)
  const bands = [0xc8323a, 0xf2efe6, 0xc8323a, 0xf2efe6]
  const H = 15
  const rAt = (y: number) => 2.45 - (0.7 * (y - 1.1)) / H
  // 塔身色带首尾相接（底落在基座顶、顶压在回廊平台下）→ 各段 open
  for (let i = 0; i < 4; i++) k.cyl(bands[i], rAt(1.1 + (i * H) / 4), rAt(1.1 + ((i + 1) * H) / 4), H / 4, 16, 0, 1.1 + (i * H) / 4, 0, 0, 0, 0, true)
  k.cyl(0x2a2e30, 2.4, 2.4, 0.25, 16, 0, 1.1 + H, 0)
  k.geo(0x2a2e30, new THREE.TorusGeometry(2.3, 0.04, 4, 32).rotateX(Math.PI / 2), 0, 1.1 + H + 1.0, 0)
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * TAU
    k.cyl(0x2a2e30, 0.03, 0.03, 1.0, 4, Math.sin(a) * 2.3, 1.35 + H, Math.cos(a) * 2.3)
  }
  const lampY = 1.35 + H
  n.cyl(0xfff0c0, 1.2, 1.2, 1.9, 12, 0, lampY, 0)
  k.cyl(0x2a2e30, 1.35, 1.35, 0.14, 12, 0, lampY + 1.9, 0)
  k.cone(0xc8323a, 1.55, 1.3, 12, 0, lampY + 2.0, 0)
  k.ball(0x2a2e30, 0.2, 0, lampY + 3.4, 0, 6, 4)
  n.box(WARM, 0.9, 1.6, 0.06, 0, 2.0, rAt(2.0) + 0.02)
  for (const y of [5, 9, 13]) n.box(WARM, 0.4, 0.7, 0.06, 0, y, rAt(y) + 0.02)
  b.glows.add(L.x, lampY + 0.95, L.z, 0xfff0c0, 4.5, 0)

  // 旋转光柱：两束反向、微下倾的加色锥，只在入夜可见
  const beamGeo = new THREE.ConeGeometry(4.2, 46, 16, 1, true).translate(0, -23, 0).rotateZ(Math.PI / 2)
  const beamMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    premultipliedAlpha: true,
    side: THREE.DoubleSide,
    uniforms: { uLit: { value: 0 }, uAlpha: { value: 1 } },
    vertexShader: /* glsl */ `
      varying float vT;
      varying float vRim;
      void main() {
        vT = clamp(position.x / 46.0, 0.0, 1.0);
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vec3 nrm = normalize(mat3(modelMatrix) * normal);
        vRim = abs(dot(nrm, normalize(cameraPosition - wp.xyz)));
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: /* glsl */ `
      uniform float uLit;
      uniform float uAlpha;
      varying float vT;
      varying float vRim;
      void main() {
        float a = pow(1.0 - vT, 1.8) * pow(vRim, 1.3) * 0.32 * smoothstep(0.35, 0.85, uLit) * uAlpha;
        gl_FragColor = vec4(vec3(1.0, 0.93, 0.74) * a, a);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  }) as LitMaterial
  b.lit.push(beamMat)
  const beam = new THREE.Group()
  beam.position.set(L.x, lampY + 0.95, L.z)
  beam.name = 'mld-lighthouse-beam'
  for (const ry of [0, Math.PI]) {
    const m = new THREE.Mesh(beamGeo, beamMat)
    m.rotation.set(0, ry, -0.05)
    m.renderOrder = 7
    m.frustumCulled = false
    beam.add(m)
  }
  b.root.add(beam)
  b.animators.push((t, _dt, night) => {
    beam.visible = night > 0.3
    beam.rotation.y = t * 0.55
  })
  contactShadow(b.shadows, L.x, L.z, 8, 8)
}

function pirateHouses(b: ParkBuild): void {
  // 碰撞盒与 contract 一致（盒子绕 π 对称，所以酒馆转 π 让门脸朝向海盗广场）。
  const houses = [
    { x: -156, z: -10, yaw: 0.2 + Math.PI, w: 10, d: 8, h: 4.2, roof: 3.0, sign: true },
    { x: -160, z: -46, yaw: -0.3, w: 8, d: 7, h: 3.2, roof: 2.4, sign: false },
  ]
  for (const hs of houses) {
    const k = b.solid.pirate.at(hs.x, 0, hs.z, hs.yaw)
    const n = b.neon.at(hs.x, 0, hs.z, hs.yaw)
    const top = 0.4 + hs.h
    k.block(STONE, hs.w + 0.4, 0.4, hs.d + 0.4, 0, 0, 0)
    k.block(0x7a5a3c, hs.w, hs.h, hs.d, 0, 0.4, 0)
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) k.block(0x4a3424, 0.3, hs.h, 0.3, sx * (hs.w / 2 - 0.1), 0.4, sz * (hs.d / 2 - 0.1))
    k.box(0x4a3424, hs.w + 0.1, 0.25, hs.d + 0.1, 0, top - 0.12, 0)
    k.geo(0x6a4c34, gablePrism(hs.w - 0.1, hs.d, hs.roof - 0.25), 0, top, 0)
    k.geo(0x4a3a2e, gableRoof(hs.w + 1.2, hs.d + 1.4, hs.roof), 0, top - 0.05, 0)
    k.box(0x2a1c14, 1.4, 2.4, 0.08, 0, 1.6, hs.d / 2 + 0.03)
    for (const x of [-hs.w / 2 + 1.8, hs.w / 2 - 1.8]) {
      n.box(WARM, 1.2, 1.0, 0.06, x, 2.4, hs.d / 2 + 0.03)
      k.box(0x4a3424, 1.4, 0.12, 0.2, x, 2.98, hs.d / 2 + 0.06)
    }
    const front = toWorld(hs.x, hs.z, hs.yaw, 0, hs.d / 2 + 0.8)
    b.glows.add(front.x, 3.0, front.z, WARM, 1.0, 0.35)
    // 门前木桶
    for (let i = 0; i < 3; i++) k.cyl(0x6a4a2a, 0.42, 0.42, 0.95, 10, hs.w / 2 - 0.8 - i * 0.95, 0, hs.d / 2 + 0.9)
    const bc = toWorld(hs.x, hs.z, hs.yaw, hs.w / 2 - 1.75, hs.d / 2 + 0.9)
    b.extra.push({ kind: 'box', x: bc.x, z: bc.z, hw: 1.45, hd: 0.45, rot: hs.yaw, label: 'barrels' })
    if (hs.sign) {
      // 挑出的铁臂 + 垂直于立面的双面吊牌
      const sx = -hs.w / 2 + 0.6
      k.box(0x3a2a1e, 0.1, 0.1, 1.8, sx, 3.6, hs.d / 2 + 0.9)
      for (const dz of [0.35, 1.65]) k.cyl(0x2a2420, 0.015, 0.015, 0.12, 3, sx, 3.43, hs.d / 2 + dz)
      for (const f of [-1, 1]) b.sign.at(hs.x, 0, hs.z, hs.yaw).geo(0xffffff, atlasGeo('pirate', 1.6), sx + f * 0.01, 3.16, hs.d / 2 + 1.0, f * Math.PI / 2)
    }
    contactShadow(b.shadows, hs.x, hs.z, hs.w + 2, hs.d + 2, hs.yaw)
  }
  // 海盗广场木甲板上的火把
  for (const [x, z] of [[-150, -18], [-150, -38], [-128, -18], [-128, -38], [-140, -17], [-140, -39]] as const) torch(b, x, z, b.solid.pirate)
}

// ── 美国西部 ────────────────────────────────────────────────────────────

const SAND = [0xb5573a, 0xc8714a, 0xa44a30, 0xd38a5a, 0xbd6240] as const

function mesas(b: ParkBuild): void {
  const k = b.solid.west
  for (const [mi, m] of MLD_PARK.mesas.entries()) {
    k.cyl(0xa86a48, m.r + 1.4, m.r * 0.92, 2.2, 14, m.x, 0, m.z)
    const layers = 5
    for (let i = 0; i < layers; i++) {
      const r0 = m.r * (1 - 0.045 * i) + Math.sin(mi * 3 + i * 1.7) * 0.5
      const r1 = r0 - 0.35 - (i === layers - 1 ? 0.6 : 0)
      k.cyl(SAND[(i + mi) % SAND.length], r0, r1, m.h / layers + 0.02, 11, m.x, (i * m.h) / layers, m.z, mi * 0.7 + i * 0.45)
    }
    k.cyl(0x9a5a3a, m.r * 0.74, m.r * 0.7, 0.4, 11, m.x, m.h, m.z, mi)
    for (let i = 0; i < 5; i++) {
      const a = mi * 1.3 + i * 1.25
      const r = 1.2 + (i % 3) * 0.5
      const x = m.x + Math.cos(a) * (m.r + 1.6)
      const z = m.z + Math.sin(a) * (m.r + 1.6)
      k.ball(0x9a5a3a, r, x, 0.3, z, 7, 5, 0.6)
      b.extra.push({ kind: 'circle', x, z, r: r * 0.85, label: 'boulder' })
    }
  }
}

function saloon(b: ParkBuild): void {
  const S = MLD_PARK.saloon
  const k = b.solid.west.at(S.x, 0, S.z, S.yaw)
  const n = b.neon.at(S.x, 0, S.z, S.yaw)
  k.block(0x9a6a44, 15, 6.2, 9.0, 0, 0, -1.0)
  k.geo(0x8a5c3c, gablePrism(14.9, 9.0, 2.15), 0, 6.2, -1.0)
  k.geo(0x5a3a2a, gableRoof(15.4, 9.6, 2.4), 0, 6.15, -1.0)
  k.block(0x7a5236, 16, 0.35, 2.2, 0, 0, 4.4)
  for (let i = 0; i < 6; i++) k.cyl(0xd8c098, 0.11, 0.11, 3.25, 6, -7.6 + i * 3.04, 0.35, 5.3)
  k.box(0x6a4a34, 16.4, 0.14, 2.7, 0, 3.66, 4.4, 0, 0.12)
  // 假立面
  k.block(0xc89a6a, 16, 9.2, 0.3, 0, 0, 3.55)
  k.block(0xc89a6a, 6.4, 1.4, 0.3, 0, 9.2, 3.55)
  k.box(0xe8d6b0, 16.4, 0.3, 0.5, 0, 9.1, 3.6)
  k.box(0xe8d6b0, 6.8, 0.3, 0.5, 0, 10.55, 3.6)
  for (const sx of [-1, 1]) k.box(0xe8d6b0, 0.3, 9.2, 0.42, sx * 7.9, 4.6, 3.6)
  b.sign.at(S.x, 0, S.z, S.yaw).geo(0xffffff, atlasGeo('saloon', 9.2), 0, 7.6, 3.72)
  // 一层：弹簧门 + 窗；二层阳台
  k.box(0x3a2418, 1.6, 2.2, 0.08, 0, 1.45, 3.72)
  for (const x of [-5.2, -2.6, 2.6, 5.2]) {
    n.box(WARM, 1.5, 1.4, 0.06, x, 1.9, 3.73)
    n.box(WARM, 1.2, 1.4, 0.06, x, 5.0, 3.73)
    k.box(0xe8d6b0, 1.7, 0.12, 0.2, x, 5.78, 3.75)
  }
  k.box(0x6a4a34, 15.6, 0.08, 0.08, 0, 4.75, 5.6)
  for (let i = 0; i < 26; i++) k.box(0x6a4a34, 0.05, 0.9, 0.05, -7.6 + i * 0.608, 4.3, 5.6)
  for (let i = 0; i < 12; i++) {
    const p = toWorld(S.x, S.z, S.yaw, -7.4 + i * 1.35, 5.7)
    b.glows.add(p.x, 3.55, p.z, 0xffd890, 0.55, i / 12)
  }
  b.pools.at(S.x, 0, S.z, S.yaw).plane(0xffc070, 18, 7, 0, 0.12, 6.5, 0, -Math.PI / 2)
  // 拴马桩（挪到门左侧窗下、贴门廊前沿，让出正门通道）+ 饮马槽 + 门廊木桶
  const HX = -5.2
  const HZ = 6.3
  k.box(0x6a4a34, 4.2, 0.12, 0.12, HX, 1.0, HZ)
  for (const x of [HX - 1.8, HX + 1.8]) k.cyl(0x6a4a34, 0.09, 0.09, 1.05, 5, x, 0, HZ)
  k.block(0x5a3c28, 1.8, 0.45, 0.5, HX, 0, HZ + 0.55)
  k.box(0x3c5a66, 1.6, 0.02, 0.34, HX, 0.46, HZ + 0.55)
  for (let i = 0; i < 3; i++) k.cyl(0x7a5230, 0.4, 0.4, 0.95, 10, 6.8 - i * 0.85, 0.35, 4.6)
  const hr = toWorld(S.x, S.z, S.yaw, HX, HZ + 0.35)
  b.extra.push({ kind: 'box', x: hr.x, z: hr.z, hw: 2.1, hd: 0.45, rot: S.yaw, label: 'hitching-rail' })
  contactShadow(b.shadows, S.x, S.z, 18, 13, S.yaw, ON_PLAZA)
}

function waterTower(b: ParkBuild): void {
  const W = MLD_PARK.waterTower
  const k = b.solid.west.at(W.x, 0, W.z)
  const legAt = (y: number) => 2.2 - (0.45 * y) / 7.7
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) k.beam(0x5a4030, v(sx * 2.2, 0, sz * 2.2), v(sx * 1.75, 7.7, sz * 1.75), 0.3, 0.3)
  for (const y of [2.5, 5.2]) {
    const r0 = legAt(y - 1.2)
    const r1 = legAt(y + 1.2)
    const braces = [
      [v(-r0, y - 1.2, r0), v(r1, y + 1.2, r1)],
      [v(-r0, y - 1.2, -r0), v(r1, y + 1.2, -r1)],
      [v(r0, y - 1.2, -r0), v(r1, y + 1.2, r1)],
      [v(-r0, y - 1.2, -r0), v(-r1, y + 1.2, r1)],
    ] as const
    for (const [a, c] of braces) k.beam(0x6a4a34, a, c, 0.12, 0.12)
  }
  k.cyl(0x5a4030, 3.1, 3.1, 0.3, 16, 0, 7.6, 0)
  k.cyl(0x8a5a3a, 2.9, 2.9, 3.8, 16, 0, 7.9, 0)
  // 箍圈 32 → 20 段：20 边形边心处外表面 ≈ 2.92·cos(π/20) + 0.05 ≈ 2.93，仍在 16 边形罐身（≤ 2.9）之外，不会陷进罐体。
  for (const y of [8.4, 9.7, 11.0]) k.geo(0x2a2420, new THREE.TorusGeometry(2.92, 0.05, 4, 20).rotateX(Math.PI / 2), 0, y, 0)
  k.cone(0x5a4030, 3.2, 1.6, 16, 0, 11.7, 0)
  k.beam(0x5a4030, v(2.8, 8.4, 0), v(4.2, 6.6, 0), 0.22, 0.22)
  contactShadow(b.shadows, W.x, W.z, 7, 7, 0, ON_PLAZA)
}

/** 矿山车轨道：闭合样条（红色脊梁管 + 双钢轨 + 枕木 + 立柱）+ 4 节跑动车厢。 */
function coaster(b: ParkBuild): void {
  const pts = [
    v(178, 6, 30), v(192, 14, 40), v(205, 22, 36), v(222, 18, 24), v(232, 10, 42),
    v(228, 17, 78), v(210, 25, 86), v(196, 12, 72), v(184, 8, 60), v(180, 4.5, 46),
  ]
  const curve = new THREE.CatmullRomCurve3(pts, true, 'centripetal')
  // 轨道放样 160 → 120 段（每段两米出头，R≈10 m 弯道弦高个位数厘米）；主梁截面 6 → 5，钢轨截面 4 → 3。
  const SEG = 120
  const k = b.solid.west
  k.geo(0xb8452a, new THREE.TubeGeometry(curve, SEG, 0.28, 5, true))
  const up = v(0, 1, 0)
  const p = new THREE.Vector3()
  const t = new THREE.Vector3()
  const lat = new THREE.Vector3()
  const railL: THREE.Vector3[] = []
  const railR: THREE.Vector3[] = []
  const len = curve.getLength()
  const ties = Math.floor(len / 1.6)
  for (let i = 0; i < ties; i++) {
    const u = i / ties
    curve.getPointAt(u, p)
    curve.getTangentAt(u, t)
    lat.crossVectors(t, up).normalize()
    railL.push(p.clone().addScaledVector(lat, 0.62).addScaledVector(up, 0.36))
    railR.push(p.clone().addScaledVector(lat, -0.62).addScaledVector(up, 0.36))
    const ry = Math.atan2(t.x, t.z)
    const rx = -Math.asin(Math.max(-1, Math.min(1, t.y)))
    k.box(0x5a3c28, 1.55, 0.1, 0.24, p.x, p.y + 0.3, p.z, ry, rx)
    // 立柱加密（每 3 根枕木一根）；高弯道（> 9 m）加 A 字斜撑 + 中段横系梁，不再“悬空”。
    if (i % 3 === 0 && p.y > 1.2) {
      const pr = 0.14 + Math.min(0.1, p.y * 0.004)
      // 柱顶埋进主梁、柱脚落地，端盖看不见 → open
      k.cyl(0x6a5a4a, pr, pr + 0.03, p.y - 0.1, 6, p.x, 0, p.z, 0, 0, 0, true)
      if (p.y > 9) {
        const top = p.y * 0.72
        for (const s of [-1, 1]) {
          const fx = p.x + lat.x * s * 2.2
          const fz = p.z + lat.z * s * 2.2
          k.beam(0x6a5a4a, v(fx, 0, fz), v(p.x, top, p.z), 0.12, 0.12)
          b.extra.push({ kind: 'circle', x: fx, z: fz, r: 0.2, label: 'coaster-brace' })
        }
        k.beam(0x6a5a4a, v(p.x + lat.x * 1.1, top / 2, p.z + lat.z * 1.1), v(p.x - lat.x * 1.1, top / 2, p.z - lat.z * 1.1), 0.1, 0.1)
      } else if (i % 6 === 0) {
        k.beam(0x6a5a4a, v(p.x + lat.x * 1.6, 0, p.z + lat.z * 1.6), v(p.x, p.y * 0.6, p.z), 0.1, 0.1)
      }
      b.extra.push({ kind: 'circle', x: p.x, z: p.z, r: 0.3, label: 'coaster-support' })
    }
  }
  for (const rail of [railL, railR]) {
    k.geo(0x9aa0a6, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(rail, true, 'centripetal'), SEG, 0.075, 3, true))
  }
  // 车厢（实例化 4 节）
  const cb = new Bucket()
  const ck = new Kit(cb)
  ck.box(0xc8452a, 1.3, 0.7, 2.0, 0, 0.75, 0)
  ck.box(0x2a2420, 1.1, 0.12, 1.7, 0, 1.12, 0)
  ck.box(0xe8c070, 1.36, 0.1, 2.06, 0, 0.42, 0)
  for (const sx of [-1, 1]) for (const sz of [-0.65, 0.65]) ck.cyl(0x1c1c1c, 0.18, 0.18, 0.12, 8, sx * 0.62, 0.45, sz, 0, 0, Math.PI / 2)
  const geo = cb.build()
  if (!geo) return
  const cars = new THREE.InstancedMesh(geo, solidMaterial({ roughness: 0.5, metalness: 0.2 }), 4)
  cars.name = 'mld-coaster-cars'
  cars.frustumCulled = false
  b.root.add(cars)
  const m = new THREE.Matrix4()
  const q = new THREE.Quaternion()
  const look = new THREE.Matrix4()
  const one = v(1, 1, 1)
  const ahead = new THREE.Vector3()
  const cp = new THREE.Vector3()
  b.animators.push(time => {
    const base = (time / 32) % 1
    for (let i = 0; i < 4; i++) {
      const u = (base - (i * 2.3) / len + 2) % 1
      curve.getPointAt(u, cp)
      curve.getPointAt((u + 0.002) % 1, ahead)
      look.lookAt(ahead, cp, up)
      q.setFromRotationMatrix(look)
      m.compose(cp, q, one)
      cars.setMatrixAt(i, m)
    }
    cars.instanceMatrix.needsUpdate = true
  })
}

function cacti(b: ParkBuild): void {
  const rng = b.rng
  const P = ZONE_PLAZAS.west
  if (!P) return
  let placed = 0
  for (let tries = 0; tries < 400 && placed < 14; tries++) {
    const a = rng() * TAU
    const r = P.r + 3 + rng() * 30
    const x = P.x + Math.cos(a) * r
    const z = P.z + Math.sin(a) * r
    if (!insideBoundary(x, z, 3)) continue
    if (insideObstacle(x, z, 2.5, b.extra)) continue
    if (pavedAt(x, z, 1.5)) continue
    if (lakeSignedDistance(x, z) < 16) continue
    if (Math.hypot(x - 204, z - 52) < 36) continue
    const h = 2.6 + rng() * 2
    const k = b.solid.west.at(x, 0, z, rng() * TAU)
    // 主干开口 + 半球顶（8 段圆柱与 8 段球的顶点方位角重合，半球下沿正好封住干口）；臂尖同理改半球，
    // 下沿压在臂柱的端盖上。整株约 206 → 139 三角，株数 16 → 14。
    k.cyl(0x4f7a3a, 0.32, 0.28, h, 8, 0, 0, 0, 0, 0, 0, true)
    k.geo(0x4f7a3a, new THREE.SphereGeometry(0.28, 8, 2, 0, TAU, 0, Math.PI / 2), 0, h, 0)
    for (const s of [-1, 1]) {
      if (rng() < 0.75) {
        const y = h * (0.35 + rng() * 0.25)
        k.cyl(0x4a7236, 0.2, 0.2, 0.7, 6, 0, y, 0, 0, 0, -s * Math.PI / 2)
        k.cyl(0x4a7236, 0.2, 0.18, h * 0.38, 6, s * 0.7, y - 0.1, 0)
        k.geo(0x4a7236, new THREE.SphereGeometry(0.18, 6, 2, 0, TAU, 0, Math.PI / 2), s * 0.7, y - 0.1 + h * 0.38, 0)
      }
    }
    b.extra.push({ kind: 'circle', x, z, r: 0.45, label: 'cactus' })
    placed++
  }
}

// ── 南太平洋 ────────────────────────────────────────────────────────────

const STRAW = 0xc9a463
const STRAW_D = 0x9a7a44
const BAMBOO = 0xb08a5a

function tikiHut(b: ParkBuild): void {
  const x = -152
  const z = 58
  const P = ZONE_PLAZAS.pacific
  const ry = P ? Math.atan2(P.x - x, P.z - z) : 0
  const k = b.solid.pacific.at(x, 0, z, ry)
  const n = b.neon.at(x, 0, z, ry)
  k.cyl(BAMBOO, 3.8, 3.8, 0.3, 14, 0, 0, 0)
  k.cyl(BAMBOO, 3.6, 3.5, 2.6, 14, 0, 0.3, 0)
  for (let i = 0; i < 14; i++) {
    const a = (i / 14) * TAU
    // 柱脚贴台面、柱头埋进草顶 → open
    k.cyl(0x8a6a3a, 0.1, 0.1, 2.7, 5, Math.sin(a) * 3.62, 0.3, Math.cos(a) * 3.62, 0, 0, 0, true)
  }
  k.cone(STRAW, 5.3, 4.6, 14, 0, 2.7, 0)
  k.cyl(0xa8844a, 5.35, 5.2, 0.55, 14, 0, 2.3, 0, 0, 0, 0, true)
  // 檐下吊顶（屋锥单面，从檐下仰视不穿帮）
  k.geo(STRAW_D, new THREE.RingGeometry(3.4, 5.3, 14, 1).rotateX(Math.PI / 2), 0, 2.69, 0)
  k.box(0x2a1c14, 1.3, 2.1, 0.1, 0, 1.35, 3.55)
  n.box(WARM, 0.9, 0.8, 0.06, -2.0, 1.8, 2.95, -0.55)
  n.box(WARM, 0.9, 0.8, 0.06, 2.0, 1.8, 2.95, 0.55)
  const f = toWorld(x, z, ry, 0, 4.2)
  b.glows.add(f.x, 2.0, f.z, WARM, 1.2, 0.3)
  contactShadow(b.shadows, x, z, 11, 11)
}

const TOTEM_COLS = [0x2a8a8a, 0xc8423a, 0xe8b84a, 0x4a3226] as const
const INK = 0x1a1410
const BONE = 0xf2efe6
/** 三根各不相同的图腾：雷鸟展翅（5 层）/ 提基宽面羽冠（3 层）/ 鲸尾（4 层）。 */
const TOTEM_KINDS = [
  { tiers: 5, w: 0.92, crest: 'bird' },
  { tiers: 3, w: 1.2, crest: 'fan' },
  { tiers: 4, w: 0.86, crest: 'tail' },
] as const

/** 图腾单层雕面（局部 +z 朝广场）：八字眉骨、眼白 + 瞳、凸鼻、嘴 + 齿。 */
function totemFace(k: Kit, w: number, y: number, h: number, accent: number, teeth: boolean): void {
  const fz = w / 2 + 0.02
  for (const e of [-1, 1]) {
    k.box(INK, w * 0.36, 0.09, 0.08, e * w * 0.22, y + h * 0.8, fz, 0, 0, -e * 0.18)
    k.box(BONE, w * 0.24, h * 0.16, 0.06, e * w * 0.22, y + h * 0.66, fz)
    k.box(INK, w * 0.1, h * 0.1, 0.06, e * w * 0.22, y + h * 0.66, fz + 0.03)
  }
  k.box(accent, w * 0.18, h * 0.3, 0.2, 0, y + h * 0.48, fz + 0.08)
  k.box(INK, w * 0.56, h * 0.13, 0.06, 0, y + h * 0.22, fz)
  if (teeth) k.box(BONE, w * 0.46, h * 0.05, 0.06, 0, y + h * 0.24, fz + 0.025)
}

function totems(b: ParkBuild): void {
  const P = ZONE_PLAZAS.pacific
  const poles: { x: number; z: number; top: number }[] = []
  for (const [ti, t] of PACIFIC_TOTEMS.entries()) {
    const kind = TOTEM_KINDS[ti % TOTEM_KINDS.length]
    const ry = P ? Math.atan2(P.x - t.x, P.z - t.z) : 0
    const k = b.solid.pacific.at(t.x, 0, t.z, ry)
    const c = (i: number) => TOTEM_COLS[(i + ti) % 4]
    // 熔岩石基
    k.cyl(0x5e5a52, 0.74, 0.8, 0.3, 8, 0, 0, 0)
    let y = 0.3
    for (let i = 0; i < kind.tiers; i++) {
      const w = kind.w - i * 0.04
      k.block(c(i), w, 1.08, w, 0, y, 0)
      // 层间黑箍（1.06–1.14，压住本层顶与上一层 / 冠饰底，不留缝）
      k.box(INK, w + 0.05, 0.08, w + 0.05, 0, y + 1.1, 0)
      totemFace(k, w, y, 1.08, c(i + 2), (i + ti) % 2 === 0)
      y += 1.12
    }
    const top = y
    const tw = kind.w - kind.tiers * 0.04
    if (kind.crest === 'bird') {
      // 雷鸟：鸟头 + 前伸钩喙 + 上扬双翼（三级羽）
      k.block(c(2), 0.7, 0.8, 0.7, 0, top, 0)
      for (const e of [-1, 1]) k.box(BONE, 0.14, 0.14, 0.06, e * 0.17, top + 0.55, 0.37)
      k.geo(0xe8b84a, new THREE.ConeGeometry(0.2, 0.9, 4).rotateX(Math.PI / 2), 0, top + 0.36, 0.8)
      k.geo(0xe8b84a, new THREE.ConeGeometry(0.08, 0.3, 4), 0, top + 0.22, 1.16, 0, 0, Math.PI)
      for (const s of [-1, 1]) {
        for (let f = 0; f < 3; f++) {
          const len = 1.9 - f * 0.45
          const a = 0.5 - f * 0.2
          const y0 = top - 0.2 - f * 0.34
          k.box(c(f + 1), len, 0.32, 0.14, s * (tw / 2 + (len / 2) * Math.cos(a)), y0 + (len / 2) * Math.sin(a), 0, 0, 0, s * a)
        }
      }
    } else if (kind.crest === 'fan') {
      // 提基羽冠：7 根扇形羽片 + 耳饰
      k.box(INK, tw + 0.1, 0.16, tw + 0.1, 0, top + 0.08, 0)
      for (let f = 0; f < 7; f++) {
        const phi = -0.9 + f * 0.3
        // 羽根交叠处逐片错开 1.2 cm 深度，避免共面闪烁。
        k.box(c(f), 0.24, 1.3, 0.08, -Math.sin(phi) * 0.6, top + 0.1 + Math.cos(phi) * 0.6, 0.1 - f * 0.012, 0, 0, phi)
      }
      const w2 = kind.w - (kind.tiers - 1) * 0.04
      for (const s of [-1, 1]) k.box(0xe8b84a, 0.16, 0.5, 0.3, s * (w2 / 2 + 0.07), top - 0.6, 0)
    } else {
      // 鲸尾：尾柄 + V 形双尾鳍（两鳍根部交叠，前后错开 1 cm）
      k.block(c(1), 0.36, 0.7, 0.3, 0, top, 0)
      for (const s of [-1, 1]) k.box(c(0), 1.3, 0.36, 0.14, s * 0.52, top + 0.92, s * 0.01, 0, 0, s * 0.5)
    }
    b.pools.plane(0xffa050, 4, 4, t.x, 0.11, t.z, 0, -Math.PI / 2)
    contactShadow(b.shadows, t.x, t.z, 2.4, 2.4, ry)
    // 后方竹旗杆 + 竖幡（退到图腾背后 2 m，彩旗串从图腾身后穿过、不穿雷鸟翼）
    const fx = 1.8
    const fz = -2.0
    const ph = 6.6 + ti * 0.5
    for (const dx of [-0.08, 0.08]) k.cyl(BAMBOO, 0.07, 0.06, ph, 6, fx + dx, 0, fz)
    for (const yy of [1.4, 3.2, 5.0]) k.cyl(0x6a5030, 0.18, 0.18, 0.08, 6, fx, yy, fz)
    k.cone(0xe8b84a, 0.16, 0.5, 6, fx, ph, fz)
    k.box(0x6a5030, 1.2, 0.06, 0.06, fx + 0.6, ph - 0.25, fz)
    b.cloth.at(t.x, 0, t.z, ry).plane(c(1), 0.9, 2.6, fx + 0.62, ph - 1.6, fz, 0)
    const pw = toWorld(t.x, t.z, ry, fx, fz)
    poles.push({ x: pw.x, z: pw.z, top: ph - 0.3 })
    b.extra.push({ kind: 'circle', x: pw.x, z: pw.z, r: 0.25, label: 'pacific-flagpole' })
    // 图腾后侧熔岩石簇（3 块，压低、错角）
    const rocks = [[-1.3, -1.2, 0.62], [-0.5, -1.9, 0.46], [1.0, -1.7, 0.4]] as const
    for (const [ri, [rx, rz, rr]] of rocks.entries()) {
      const g = new THREE.DodecahedronGeometry(rr, 0).scale(1, 0.62, 0.85)
      k.geo(ri % 2 ? 0x6e6a60 : 0x58544c, g, rx, rr * 0.3, rz, ti + ri * 1.7)
      const rp = toWorld(t.x, t.z, ry, rx, rz)
      b.extra.push({ kind: 'circle', x: rp.x, z: rp.z, r: rr * 0.9, label: 'pacific-rock' })
    }
  }
  // 旗杆之间的三角彩旗串（下垂悬链，彩旗平面与绳同向）
  const PENN = [0xc8423a, 0xe8b84a, 0x2a8a8a, BONE] as const
  poles.sort((p, q) => p.x - q.x)
  for (let i = 0; i + 1 < poles.length; i++) {
    const A = poles[i]
    const B = poles[i + 1]
    const dx = B.x - A.x
    const dz = B.z - A.z
    const L = Math.hypot(dx, dz)
    if (L < 2 || L > 30) continue
    const ry = Math.atan2(-dz, dx)
    const at = (u: number) => v(A.x + dx * u, A.top + (B.top - A.top) * u - 1.3 * 4 * u * (1 - u), A.z + dz * u)
    const N = 8
    for (let j = 0; j < N; j++) b.solid.pacific.beam(0x3a2a1e, at(j / N), at((j + 1) / N), 0.03)
    const n = Math.max(4, Math.floor(L / 1.1))
    for (let j = 1; j < n; j++) {
      const p = at(j / n)
      b.cloth.geo(PENN[j % PENN.length], new THREE.CircleGeometry(0.34, 3).rotateZ(-Math.PI / 2), p.x, p.y - 0.17, p.z, ry)
    }
  }
}

function pacificExtras(b: ParkBuild): void {
  const P = ZONE_PLAZAS.pacific
  if (!P) return
  const toLake = lakeBearing(P.x, P.z) + Math.PI
  // 广场外圈提基火把（避开辐射步道与已有构筑）
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * TAU + 0.2
    const x = P.x + Math.cos(a) * (P.r + 1.2)
    const z = P.z + Math.sin(a) * (P.r + 1.2)
    if (insideObstacle(x, z, 1.0, b.extra) || pavedAt(x, z, 0.4) || lakeSignedDistance(x, z) < 15) continue
    torch(b, x, z, b.solid.pacific)
  }
  // 湖中高脚凉亭（不可达，纯景观 + 倒影）
  for (const [x, z, ry] of [[-70, 4, 0.3], [-84, 0, -0.2]] as const) {
    const k = b.solid.pacific.at(x, 0, z, ry)
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) k.cyl(0x6a4a2a, 0.14, 0.14, 6.4, 6, sx * 2.0, MLD_LAKE.bedY, sz * 2.0)
    k.block(0x8a6a48, 5.0, 0.22, 5.0, 0, 0.75, 0)
    k.cone(STRAW, 3.9, 2.6, 4, 0, 3.7, 0, Math.PI / 4)
    k.cyl(0xa8844a, 3.95, 3.8, 0.4, 4, 0, 3.4, 0, Math.PI / 4, 0, 0, true)
    k.plane(STRAW_D, 5.5, 5.5, 0, 3.69, 0, 0, Math.PI / 2)
    for (const sx of [-1, 1]) k.box(0x6a4a2a, 4.6, 0.08, 0.08, 0, 1.6, sx * 2.0)
    b.neon.phase = 0.6
    b.neon.at(x, 0, z, ry).ball(WARM, 0.25, 0, 2.9, 0, 8, 6, 1.2)
    b.glows.add(x, 2.9, z, WARM, 1.6, 0.6)
    b.streaks.plane(WARM, 1.6, 12, x, WY + 0.03, z + 7, 0, -Math.PI / 2)
  }
  // 沙色广场临湖一侧的两条独木舟（沿切向摆放）
  for (const side of [-1, 1]) {
    const a = toLake + side * 0.42
    const x = P.x + Math.cos(a) * (P.r - 6)
    const z = P.z + Math.sin(a) * (P.r - 6)
    // 局部 +z（船长方向）沿切向 (−sin a, cos a)。
    const ry = -a
    const k = b.solid.pacific.at(x, 0, z, ry)
    k.ball(0x6a4a2a, 1.0, 0, 0.25, 0, 10, 6, 0.32, 0.38, 3.0)
    k.box(0x3a2a1e, 0.5, 0.06, 4.2, 0, 0.5, 0)
    k.beam(0x8a6a3a, v(0, 0.35, -0.6), v(1.4, 0.3, -0.6), 0.08, 0.08)
    k.beam(0x8a6a3a, v(0, 0.35, 0.6), v(1.4, 0.3, 0.6), 0.08, 0.08)
    k.ball(0x6a4a2a, 0.3, 1.45, 0.2, 0, 6, 4, 0.5, 0.6, 2.2)
    b.extra.push({ kind: 'box', x, z, hw: 1.0, hd: 3.0, rot: ry, label: 'canoe' })
    contactShadow(b.shadows, x, z, 2.2, 6.4, ry, ON_PLAZA)
  }
}

// ── 入口 ────────────────────────────────────────────────────────────────

export function buildZones(b: ParkBuild): void {
  paifang(b)
  cityTower(b)
  chinaPlaza(b)
  pier(b)
  ship(b)
  lighthouse(b)
  pirateHouses(b)
  mesas(b)
  saloon(b)
  waterTower(b)
  coaster(b)
  zoneGate(b, 'west', 0x6a4a34, 0x4a2f1e, b.solid.west, 'log')
  cacti(b)
  tikiHut(b)
  totems(b)
  zoneGate(b, 'pacific', BAMBOO, 0x14605e, b.solid.pacific, 'bamboo')
  pacificExtras(b)
}
