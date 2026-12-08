/**
 * 梦幻世界 · 地标立面（R4 B 组：从 legacy.ts 画法改走立面语法包 kits/fairy.ts）。
 *
 * - 梦幻城堡：四角圆塔改 `fairyTower`（塔身上收 ×0.85、粉紫腰带、桌面档托石圈）+ 鱼鳞尖顶 `scaleSpire`（aPat scales）；
 *   主塔同语法（双层鱼鳞尖顶 + 金星）；塔窗 / 主楼窗改卡通拱窗 `cartoonWindow`（粗框 ×1.4）；主楼檐下粉紫扇贝挂边；风车改 `windmill`（四叶格栅帆）。
 *   角塔高度不动（西侧角塔受惊声尖叫摆幅约束：顶 ≤ 16 m），参观循环路线 / 座位不动。
 * - PIXELS STATION：逐段叠圆柱改 `candyColumn` 红白双螺旋糖果柱（×1.3 柱径）+ 红檐下扇贝挂边 + 卡通拱窗。
 * - MAGIC FACTORY：两侧塔金球改洋葱金顶 `bulbDome`、中央圆顶加金色灯笼顶；粉红矮墙由 12 块方块改连续正弦 `wavyWall`；窗改卡通拱窗（金框）。
 * - 欢乐剧场：雨棚前沿扇贝挂边 + 卡通拱窗。
 *
 * 坐标、占地、朝向、招牌位置 / 宽度、碰撞（本文件四栋无 b.extra）、铺装扇形马赛克全部沿用 R1b-6a；
 * 颜色取 DREAM_SPEC.palette（C3 梦幻色板），色板缺的中性色记在 TODO-palette-atlas.md。
 *
 * M4 第二波精雕（桌面档，0 新增 DC）：全部尖塔加多层檐口花边 / 雕花老虎窗 / 鎏金螺旋球冠 / 三角彩旗；
 * 主立面哥特尖券大门（三层石拱券套 + 拱心盾徽）+ 玫瑰花窗（石雕花格 + 金窗棂 + 夜亮彩窗）；
 * 城垛下缘牛腿托拱 + 护墙角楼壁柱；塔窗拱券窗套小花台 + 主门 / 拱门铁艺壁灯（neon + glows）。
 *
 * M4 第三波 100× 精雕（桌面档 D = !mob，0 新增 DC，全部画进既有 k / p.neon / glows）：
 * 角塔 / 主塔腰部悬挑圆锥小角楼（bartizan：石牛腿 + 迷你拱窗 + 金顶尖帽）+ 尖塔基镂空石栏观景环廊；
 * 尖锥棱脊肋条 + 双层金饰带环；主门两侧皇家盾徽旗帜 + 鎏金火炬壁灯 + 门洞铁艺吊闸格栅 + 汉白玉弧形石阶扶手；
 * 玫瑰花窗深凹三层石套 + 外圈 16 瓣彩玻璃环（暖金 / 粉紫 / 天蓝渐变夜亮）；主楼 / 顶层转角 quoins 咬合角石 +
 * 屋脊铁艺冠饰 + 窗台垂挂常春藤。角塔饰件外缘 ≤ 尖塔半径 2.0 m（惊声尖叫摆幅净空不变）、顶高不动。
 */
import * as THREE from 'three'
import { MLD_SITES } from '../../../contract.ts'
import { rideHeightK, rideStatic } from '../../life/rides.ts'
import { registerSeat } from '../../life/seats.ts'
import { fenceLine, steps } from '../../kits/ride-parts-west-dream.ts'
import { FAIRY_EXAGGERATION, bulbDome, candyColumn, cartoonWindow, fairyTower, scallopTrim, scaleSpire, wavyWall, windmill } from '../../kits/fairy.ts'
import { GOLD, bm, faceRoad, frontToRoad, glow, place, shade, sign, triGeo, world, type Kit, type ParkBuild, type Place } from '../../kits/legacy.ts'
import { WINDOW_GLASS } from '../../style/night.ts'
import { nearestOnPaths } from '../placing.ts'
import type { XZ } from '../../survey.ts'
import { castleSeat } from '../../rides/dream.castle/seat.ts'
import { CASTLE_PLINTH, DREAM_SPEC } from './spec.ts'
import { flyingTower, screamSwing, waterWorld } from './rides.ts'
import { MLD_LAND_TONES } from '../../style/palette.ts'

const PAL = DREAM_SPEC.palette
const TONE = MLD_LAND_TONES.dream
/** C3 梦幻：鹅黄 / 粉紫 / 天蓝 / 水鸭蓝。 */
const YEL = PAL.primary[0]
const PINK = PAL.primary[1]
const TEAL = PAL.primary[3]
/** C3 鱼鳞蓝（尖顶）+ 深一档檐裙。 */
const SCALE = PAL.roof[0]
const SCALE_D = TONE.spireDeep
/** C3 糖果红 / 粉红 / 冰雪白。 */
const CANDY = PAL.accent[1]
const ROSE = PAL.accent[4]
const CREAM = TONE.cream

// ── M4 精雕部件（桌面档专用，全部画进既有 k / p.neon / glows，0 新增 DC） ────

/** 双面三角彩旗（旗顶边贴杆顶、旗尖朝局部 +x 旋 ry）：薄金杆 + 2△ 旗面。返回杆顶高。 */
function pennant(k: Kit, x: number, y: number, z: number, h: number, len: number, drop: number, color: number, ry: number): number {
  k.cyl(GOLD, 0.028, 0.018, h, 4, x, y, z)
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 0, -drop, 0, len, -drop * 0.5, 0, 0, 0, 0, len, -drop * 0.5, 0, 0, -drop, 0], 3))
  g.computeVertexNormals()
  k.geo(color, g, x, y + h - 0.02, z, ry)
  return y + h
}

/** 檐口花边圈：细石环 + 一圈朝外下垂半圆扇贝（尖塔檐口多层线脚）。 */
function laceRing(k: Kit, x: number, y: number, z: number, r: number, seg: number, n: number, dr: number): void {
  k.cyl(CREAM, r + 0.06, r + 0.06, 0.1, seg, x, y - 0.05, z, Math.PI / seg, 0, 0, true)
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2
    k.geo(CREAM, new THREE.CircleGeometry(dr, 4, Math.PI, Math.PI), x + Math.sin(a) * (r + 0.05), y - 0.05, z + Math.cos(a) * (r + 0.05), a)
  }
}

/** 鎏金螺旋塔尖球冠：尖针 + 三颗螺旋上升小金珠 + 冠球。返回冠顶高。 */
function spiralCrown(k: Kit, x: number, y: number, z: number, s: number): number {
  k.cyl(GOLD, 0.05 * s, 0.02 * s, 0.6 * s, 4, x, y, z)
  for (let j = 0; j < 3; j++) {
    const a = j * 2.1
    k.ball(GOLD, 0.055 * s, x + Math.sin(a) * 0.08 * s, y + (0.12 + j * 0.16) * s, z + Math.cos(a) * 0.08 * s, 4, 3)
  }
  k.ball(GOLD, 0.15 * s, x, y + 0.68 * s, z, 6, 4)
  return y + 0.83 * s
}

/** 雕花老虎窗（dormer）：奶白窗体 + 粉紫山花 + 金珠 + 暖光小窗芯（neon）。(x,y,z) = 锥面上的窗底中心，a = 朝外角。 */
function dormer(k: Kit, neon: Kit, x: number, y: number, z: number, a: number, s: number): void {
  const d = k.at(x, y, z, a)
  d.block(CREAM, 0.44 * s, 0.5 * s, 0.36 * s, 0, 0, 0)
  d.geo(PINK, triGeo(0.52 * s, 0.3 * s), 0, 0.5 * s, 0.19 * s)
  d.ball(GOLD, 0.045 * s, 0, 0.82 * s, 0.19 * s, 4, 3)
  neon.at(x + Math.sin(a) * 0.19 * s, y + 0.12 * s, z + Math.cos(a) * 0.19 * s, a).box(WINDOW_GLASS, 0.2 * s, 0.26 * s, 0.05, 0, 0.13 * s, 0)
}

/** 哥特尖券轮廓（底边在 y0、两心尖券收尖到 apex）。 */
function pointedArch(hw: number, spring: number, apex: number): THREE.Shape {
  const s = new THREE.Shape()
  s.moveTo(-hw, 0)
  s.lineTo(-hw, spring)
  s.quadraticCurveTo(-hw, apex - (apex - spring) * 0.25, 0, apex)
  s.quadraticCurveTo(hw, apex - (apex - spring) * 0.25, hw, spring)
  s.lineTo(hw, 0)
  s.closePath()
  return s
}

/** 塔窗立体窗套补件：窗台下小花台（三色花球）+ 拱顶拱心石。与 cartoonWindow 同位同朝向。 */
function windowBox(k: Kit, x: number, y: number, z: number, a: number, w: number, h: number): void {
  const f = k.at(x, y, z, a)
  f.box(PINK, w + 0.24, 0.15, 0.22, 0, -h / 2 - 0.42, 0.12)
  for (let i = 0; i < 3; i++) f.ball([ROSE, YEL, TEAL][i], 0.07, -0.22 + i * 0.22, -h / 2 - 0.3, 0.14, 4, 3)
  f.box(CREAM, 0.15, 0.2, 0.12, 0, h / 2 + w / 2 + 0.18, 0.05)
}

/** 复古童话铁艺壁灯：挑臂 + 四棱灯笼（暖光芯进 neon）+ 尖帽金珠 + 光晕。 */
function ironLamp(p: Place, x: number, y: number, z: number, a: number): void {
  const k = p.k.at(x, y, z, a)
  k.box(0x3a3630, 0.07, 0.07, 0.36, 0, 0.3, 0.16)
  k.box(0x3a3630, 0.05, 0.24, 0.05, 0, 0.16, 0.3)
  const l = k.at(0, 0, 0.3)
  l.box(0x3a3630, 0.28, 0.05, 0.28, 0, 0.22, 0)
  l.box(0x3a3630, 0.28, 0.05, 0.28, 0, -0.2, 0)
  for (const ex of [-1, 1]) for (const ez of [-1, 1]) l.box(0x3a3630, 0.04, 0.42, 0.04, ex * 0.12, 0.01, ez * 0.12)
  l.cone(0x3a3630, 0.22, 0.18, 4, 0, 0.24, 0)
  l.ball(GOLD, 0.05, 0, 0.46, 0, 4, 3)
  p.neon.at(x + Math.sin(a) * 0.3, y, z + Math.cos(a) * 0.3, a).box(0xffd890, 0.18, 0.34, 0.18, 0, 0.01, 0)
  glow(p, x + Math.sin(a) * 0.3, y, z + Math.cos(a) * 0.3, 0xffd890, 0.9)
}

/** 悬挑圆锥小角楼（bartizan）：三层石牛腿底座 + 收分小塔身 + 粉紫腰带 + 迷你拱窗（neon）+ 金顶小尖帽。
 * (x,y,z) = 牛腿底贴墙点，a = 朝外角，s = 尺度。外缘 ≈ 贴墙半径 + 0.54 s。 */
function bartizan(k: Kit, neon: Kit, x: number, y: number, z: number, a: number, s: number): void {
  const f = k.at(x, y, z, a)
  f.box(CREAM, 0.5 * s, 0.12 * s, 0.2 * s, 0, 0.06 * s, 0.06 * s)
  f.box(CREAM, 0.62 * s, 0.12 * s, 0.34 * s, 0, 0.18 * s, 0.1 * s)
  f.box(CREAM, 0.74 * s, 0.1 * s, 0.46 * s, 0, 0.29 * s, 0.14 * s)
  f.at(0, 0.02 * s, 0.14 * s, 0, Math.PI).cone(CREAM, 0.2 * s, 0.24 * s, 6)
  f.cyl(YEL, 0.3 * s, 0.27 * s, 0.72 * s, 6, 0, 0.34 * s, 0.16 * s, 0, 0, 0, true)
  f.cyl(PINK, 0.31 * s, 0.31 * s, 0.09 * s, 6, 0, 0.4 * s, 0.16 * s, 0, 0, 0, true)
  f.cyl(CREAM, 0.34 * s, 0.34 * s, 0.09 * s, 6, 0, 1.06 * s, 0.16 * s, 0, 0, 0, true)
  f.box(CREAM, 0.22 * s, 0.32 * s, 0.06 * s, 0, 0.78 * s, 0.44 * s)
  f.cone(GOLD, 0.38 * s, 0.55 * s, 6, 0, 1.15 * s, 0.16 * s)
  f.ball(GOLD, 0.05 * s, 0, 1.74 * s, 0.16 * s, 4, 3)
  const n = neon.at(x, y, z, a)
  n.box(WINDOW_GLASS, 0.13 * s, 0.22 * s, 0.05, 0, 0.76 * s, 0.47 * s)
  n.geo(WINDOW_GLASS, new THREE.CircleGeometry(0.065 * s, 4, 0, Math.PI), 0, 0.87 * s, 0.47 * s)
}

/** 镂空石栏观景环廊：牛腿托裙 + 环形石板 + 一圈望柱（每三根金珠柱头）+ 扶手环 + 廊底托齿。
 * y = 廊板面，r = 外缘半径，wallR = 贴墙内缘半径。 */
function galleryRing(k: Kit, x: number, y: number, z: number, r: number, wallR: number, seg: number, n: number): void {
  k.cyl(CREAM, wallR, r - 0.02, 0.22, seg, x, y - 0.22, z, Math.PI / seg, 0, 0, true)
  k.geo(CREAM, new THREE.RingGeometry(wallR, r, seg).rotateX(-Math.PI / 2), x, y, z)
  k.cyl(CREAM, r, r, 0.1, seg, x, y - 0.1, z, Math.PI / seg, 0, 0, true)
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2
    const bx = x + Math.sin(a) * (r - 0.09)
    const bz = z + Math.cos(a) * (r - 0.09)
    k.box(CREAM, 0.07, 0.38, 0.07, bx, y + 0.19, bz, a)
    k.box(CREAM, 0.16, 0.14, 0.16, x + Math.sin(a) * (r - 0.2), y - 0.29, z + Math.cos(a) * (r - 0.2), a)
    if (i % 3 === 0) k.ball(GOLD, 0.05, bx, y + 0.44, bz, 4, 3)
  }
  k.cyl(CREAM, r + 0.02, r + 0.02, 0.08, seg, x, y + 0.38, z, Math.PI / seg, 0, 0, true)
}

/** 尖锥棱脊肋条（贴鱼鳞皮外缘）+ 双层金色饰带环。y = 锥底檐口，r/h = 锥参数（皮半径 ×1.015 已计）。 */
function spireDress(k: Kit, x: number, y: number, z: number, r: number, h: number, seg: number, ribs: number): void {
  const R = r * 1.03
  for (let i = 0; i < ribs; i++) {
    const a = ((i + 0.5) / ribs) * Math.PI * 2
    bm(k, SCALE_D, x + Math.sin(a) * R, y + 0.03, z + Math.cos(a) * R, x + Math.sin(a) * r * 0.1, y + h * 0.9, z + Math.cos(a) * r * 0.1, 0.055)
  }
  for (const t of [0.28, 0.58]) {
    const rr = r * 1.015 * (1 - t) + 0.04
    k.cyl(GOLD, rr, rr, 0.075, seg, x, y + h * t, z, Math.PI / seg, 0, 0, true)
  }
}

/** 皇家盾徽旗帜：金横杆（两端金珠）+ 燕尾旗面 + 金盾奶油十字 + 盾尖。(x,y,z) = 横杆中心贴墙点。 */
function royalBanner(k: Kit, x: number, y: number, z: number, a: number, c: number): void {
  const f = k.at(x, y, z, a)
  f.box(GOLD, 0.56, 0.06, 0.06, 0, 0, 0.12)
  for (const e of [-1, 1]) f.ball(GOLD, 0.055, e * 0.3, 0, 0.12, 4, 3)
  const s = new THREE.Shape()
  s.moveTo(-0.22, 0)
  s.lineTo(0.22, 0)
  s.lineTo(0.22, -1.05)
  s.lineTo(0, -0.85)
  s.lineTo(-0.22, -1.05)
  s.closePath()
  f.geo(c, new THREE.ShapeGeometry(s), 0, -0.03, 0.12)
  f.box(GOLD, 0.3, 0.34, 0.06, 0, -0.42, 0.15)
  f.box(CREAM, 0.06, 0.26, 0.07, 0, -0.4, 0.155)
  f.box(CREAM, 0.2, 0.06, 0.07, 0, -0.38, 0.155)
  f.at(0, -0.62, 0.15, 0, Math.PI).cone(GOLD, 0.15, 0.16, 4)
}

/** 鎏金火炬壁灯：金挑臂 + 喇叭火炬杯 + 暖焰（neon 锥 + 焰心）+ 光晕。 */
function torchSconce(p: Place, x: number, y: number, z: number, a: number): void {
  const f = p.k.at(x, y, z, a)
  f.box(GOLD, 0.06, 0.06, 0.26, 0, 0, 0.13)
  f.cyl(GOLD, 0.05, 0.12, 0.2, 6, 0, 0.02, 0.26, 0, 0, 0, true)
  f.ball(GOLD, 0.05, 0, -0.06, 0.26, 4, 3)
  const n = p.neon.at(x, y, z, a)
  n.cone(0xffb040, 0.085, 0.28, 5, 0, 0.2, 0.26)
  n.ball(0xffe090, 0.055, 0, 0.26, 0.26, 4, 3)
  glow(p, x + Math.sin(a) * 0.26, y + 0.3, z + Math.cos(a) * 0.26, 0xffa850, 1.0)
}

/** 窗台垂挂常春藤：锯齿叶带（8△）+ 两朵小花。y = 垂挂起点（窗台花箱底）。 */
function ivy(k: Kit, x: number, y: number, z: number, a: number, len: number): void {
  const pos: number[] = []
  for (let i = 0; i < 4; i++) {
    const t0 = i / 4
    const t1 = (i + 1) / 4
    const x0 = Math.sin(i * 2.1) * 0.07
    const x1 = Math.sin((i + 1) * 2.1) * 0.07
    const w0 = 0.09 * (1 - t0 * 0.6)
    const w1 = 0.09 * (1 - t1 * 0.6)
    pos.push(x0 - w0, -t0 * len, 0, x0 + w0, -t0 * len, 0, x1 + w1, -t1 * len, 0, x0 - w0, -t0 * len, 0, x1 + w1, -t1 * len, 0, x1 - w1, -t1 * len, 0)
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.computeVertexNormals()
  const f = k.at(x, y, z, a)
  f.geo(0x4a8a4a, g)
  f.ball(ROSE, 0.05, 0.05, -len * 0.45, 0.03, 4, 3)
  f.ball(YEL, 0.045, -0.04, -len * 0.85, 0.03, 4, 3)
}

/** 屋脊雕花铁艺冠饰（cresting）：一排鸢尾花饰剪影（每朵 3△）+ 底条 + 隔朵金珠尖。法线朝 +z。 */
function crestRun(k: Kit, x0: number, x1: number, y: number, z: number, n: number): void {
  const pos: number[] = []
  const w = (x1 - x0) / n
  for (let i = 0; i < n; i++) {
    const cx = x0 + w * (i + 0.5)
    pos.push(cx - 0.05, 0, 0, cx + 0.05, 0, 0, cx, 0.3, 0)
    pos.push(cx - 0.17, 0, 0, cx - 0.03, 0, 0, cx - 0.14, 0.17, 0)
    pos.push(cx + 0.03, 0, 0, cx + 0.17, 0, 0, cx + 0.14, 0.17, 0)
    if (i % 2 === 0) k.ball(GOLD, 0.045, cx, y + 0.32, z, 4, 3)
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.computeVertexNormals()
  k.geo(0x3a3630, g, 0, y, z)
  k.box(0x3a3630, x1 - x0, 0.05, 0.05, (x0 + x1) / 2, y + 0.02, z)
}

/** 汉白玉弧形石阶（门前扇形台基两级）+ 两侧弧形扶手（望柱 + 雕花柱头）。门心 (0, dz)，朝 +z。 */
function grandStair(k: Kit, dz: number): void {
  for (const [r, h] of [[1.95, 0.1], [1.55, 0.2]] as const) {
    k.geo(CREAM, new THREE.CylinderGeometry(r, r, h, 10, 1, false, -0.8, 1.6).translate(0, h / 2, 0), 0, 0.02, dz)
  }
  for (const e of [-1, 1]) {
    // 弧形扶手：沿门心半径 2.15 的四段折线弧，从门侧高点降落到前望柱
    const pts: [number, number, number][] = []
    for (let i = 0; i <= 4; i++) {
      const a = e * (0.28 + (i / 4) * 0.85)
      pts.push([Math.sin(a) * 2.15, 1.02 - (i / 4) * 0.34, dz + Math.cos(a) * 2.15])
    }
    for (let i = 0; i < 4; i++) bm(k, CREAM, pts[i][0], pts[i][1], pts[i][2], pts[i + 1][0], pts[i + 1][1], pts[i + 1][2], 0.09)
    for (const i of [1, 2, 3]) k.box(CREAM, 0.07, pts[i][1] - 0.1, 0.07, pts[i][0], (pts[i][1] - 0.1) / 2 + 0.05, pts[i][2])
    // 两端雕花柱头望柱（柱础 + 柱身 + 枭混线脚 + 圆雕柱头）
    for (const [px, pz, ph] of [[pts[0][0], pts[0][2], 1.02], [pts[4][0], pts[4][2], 0.68]] as const) {
      k.block(CREAM, 0.26, 0.12, 0.26, px, 0, pz)
      k.block(CREAM, 0.18, ph, 0.18, px, 0.12, pz)
      k.box(CREAM, 0.28, 0.09, 0.28, px, ph + 0.16, pz)
      k.ball(CREAM, 0.11, px, ph + 0.3, pz, 5, 4)
      k.cone(CREAM, 0.06, 0.1, 4, px, ph + 0.4, pz)
    }
  }
}

// ── 梦幻城堡 ────────────────────────────────────────────────────────────

/**
 * 梦幻城堡（步行参观，报告第二章：黄墙主楼 + 粉色腰带 + 天蓝鱼鳞尖顶 + 前庭拱门 + 风车）：
 * 地标体量 = 主塔 21 m × k + 四角 16 m 圆塔（塔身 / 尖顶走常驻层，远看不消失）；西侧角塔受惊声尖叫摆幅约束（中心 x ≤ 7.6、顶 ≤ 16 m）。
 * 参观动线：拱门 → 庭院喷泉 → 左梯上二层阳台（俯看前庭）→ 右梯下 → 拱门出，第一视角沿这条循环步行。
 */
function dreamCastle(b: ParkBuild): void {
  const s = MLD_SITES.dreamCastle
  const p = place(b, 'dream', s.x, s.z, frontToRoad(s.x, s.z, s.rot, s.hd))
  const mob = b.toon.tier !== 'desktop'
  const k = p.k
  const R = p.k.on(rideStatic(b))
  const K = rideHeightK('dreamCastle')
  const DOOR = TONE.castleDoor
  const WALL_H = 5.0
  const BAL = 4.2
  const FZ = 5.8
  // V2-E 城堡西墙兼城堡台西挡墙（relief dream-castle 西缘 x = 220）：西角塔 / 院墙落在台边放坡上，石基垫到台下地面（同压顶条石色）
  const west = Math.cos(p.ry) >= 0 ? -1 : 1
  k.block(0xb3a994, CASTLE_PLINTH.w, CASTLE_PLINTH.h, CASTLE_PLINTH.d, west * CASTLE_PLINTH.x, -CASTLE_PLINTH.h, CASTLE_PLINTH.z)
  // 庭院地坪
  k.block(0xe8dcc4, 13.0, 0.08, 7.6, 0, 0, 2.2)
  // ── 主楼（后排）：鹅黄墙 3 层 + 粉紫顶层 + 城垛 + 檐下扇贝；正面一楼拱门（暗）+ 两排卡通拱窗
  k.block(YEL, 14.4, 9, 4.9, 0, 0, -4.05)
  k.block(PINK, 10, 3.8, 4.4, 0, 9, -4.3)
  k.box(CREAM, 14.6, 0.3, 5.1, 0, 9.0, -4.05)
  if (!mob) {
    for (let i = 0; i < 7; i++) k.block(PINK, 0.7, 0.7, 0.5, -6.6 + i * 2.2, 9.15, -1.85)
    scallopTrim(k, PINK, -7.2, 7.2, 8.85, -1.48, 0.42, false)
  }
  if (mob) {
    k.block(DOOR, 2.4, 3.0, 0.1, 0, 0, -1.55)
    k.geo(DOOR, new THREE.CircleGeometry(1.2, 6, 0, Math.PI), 0, 3.0, -1.54)
  } else {
    // 立体哥特尖券大门：尖券门洞 + 三层退进石拱券套 + 拱心盾徽（金盾粉心）
    k.geo(DOOR, new THREE.ShapeGeometry(pointedArch(1.2, 2.55, 3.7), 8), 0, 0, -1.5)
    const bandC = [CREAM, 0xe4d6ba, CREAM] as const
    for (let i = 0; i < 3; i++) {
      const outer = pointedArch(1.2 + 0.17 * (i + 1), 2.55, 3.7 + 0.12 * (i + 1))
      outer.holes.push(pointedArch(1.2 + 0.17 * i, 2.55, 3.7 + 0.12 * i))
      k.geo(bandC[i], new THREE.ShapeGeometry(outer, 8), 0, 0, -1.49 + i * 0.02)
    }
    k.box(GOLD, 0.36, 0.42, 0.1, 0, 3.62, -1.42)
    k.at(0, 3.41, -1.42, 0, Math.PI).cone(GOLD, 0.18, 0.22, 4)
    k.box(PINK, 0.22, 0.26, 0.12, 0, 3.62, -1.41)
    // 主门两侧复古铁艺壁灯（夜暖光）
    for (const e of [-1, 1]) ironLamp(p, e * 1.95, 2.7, -1.58, 0)
    // 门洞上方镂空铁艺吊闸格栅（悬于拱券内、尖刺朝下，不挡门洞通行）
    const IRON = 0x3a3630
    for (let i = 0; i < 7; i++) {
      const bx = -0.9 + i * 0.3
      const top = 2.55 + 1.15 * (1 - (bx / 1.2) ** 2) ** 0.85 - 0.1
      k.box(IRON, 0.055, top - 2.62, 0.05, bx, (top + 2.62) / 2, -1.47)
      k.at(bx, 2.62, -1.47, 0, Math.PI).cone(IRON, 0.045, 0.14, 4)
    }
    for (const [hy, hw] of [[2.78, 1.02], [3.12, 0.8]] as const) k.box(IRON, hw * 2, 0.055, 0.05, 0, hy, -1.47)
    // 对称皇家盾徽旗帜 + 鎏金火炬壁灯（neon + glows）
    royalBanner(k, -3.4, 4.9, -1.56, 0, TEAL)
    royalBanner(k, 3.4, 4.9, -1.56, 0, PINK)
    for (const e of [-1, 1]) torchSconce(p, e * 1.55, 4.15, -1.56, 0)
    // 门前宽阔汉白玉弧形石阶 + 弧形扶手雕花柱头
    grandStair(k, -1.5)
  }
  for (let i = 0; i < 5; i++) if (mob || i !== 2) cartoonWindow(p, k, -5.5 + i * 2.75, 6.5, -1.56, 0.8, 1.0, 0, CREAM, mob)
  if (!mob) {
    // 圆形玫瑰花窗：外环石雕花格 + 放射金窗棂 + 夜亮彩窗（深蓝底 + 八瓣彩玻璃 + 金心）
    const RY = 6.9
    const RZ = -1.52
    k.geo(CREAM, new THREE.RingGeometry(1.05, 1.3, 16), 0, RY, RZ)
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2
      k.geo(CREAM, new THREE.CircleGeometry(0.14, 5), Math.sin(a) * 1.32, RY + Math.cos(a) * 1.32, RZ + 0.01)
    }
    p.neon.geo(0x3a5ac8, new THREE.CircleGeometry(1.02, 16), 0, RY, RZ + 0.005)
    const petal = [PINK, TEAL, YEL, ROSE] as const
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2
      p.neon.geo(petal[i % 4], new THREE.CircleGeometry(0.26, 6), Math.sin(a) * 0.62, RY + Math.cos(a) * 0.62, RZ + 0.015)
      k.at(0, RY, RZ + 0.03, 0, 0, a).box(GOLD, 0.07, 0.98, 0.05, 0, 0.51, 0)
    }
    p.neon.geo(0xffd02a, new THREE.CircleGeometry(0.24, 8), 0, RY, RZ + 0.02)
    k.geo(GOLD, new THREE.RingGeometry(0.3, 0.36, 12), 0, RY, RZ + 0.035)
    glow(p, 0, RY, RZ + 0.6, 0xffd8f0, 1.3)
    // 深凹三层石雕花窗套（逐层退进）+ 层间放射小石柱
    const roseC = [CREAM, 0xe4d6ba, CREAM] as const
    for (let i = 0; i < 3; i++) k.geo(roseC[i], new THREE.RingGeometry(1.32 + i * 0.11, 1.43 + i * 0.11, 16), 0, RY, RZ + 0.02 - 0.02 * i)
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + Math.PI / 8
      k.at(0, RY, RZ + 0.01, 0, 0, a).box(CREAM, 0.1, 0.3, 0.09, 0, 1.48, 0)
    }
    // 外圈 16 瓣彩色花玻璃环：石瓣托 + 夜亮彩玻璃（暖金 → 粉 → 粉紫 → 天蓝循环渐变）
    const grad = [new THREE.Color(0xffd02a), new THREE.Color(0xff9ad0), new THREE.Color(0xb07ae8), new THREE.Color(0x6cc8e8)]
    for (let i = 0; i < 16; i++) {
      const a = ((i + 0.5) / 16) * Math.PI * 2
      const px = Math.sin(a) * 1.68
      const py = RY + Math.cos(a) * 1.68
      k.geo(CREAM, new THREE.CircleGeometry(0.12, 5), px, py, RZ - 0.025)
      const t = (i / 16) * 4
      const ci = Math.floor(t) % 4
      p.neon.geo(grad[ci].clone().lerp(grad[(ci + 1) % 4], t - Math.floor(t)).getHex(), new THREE.CircleGeometry(0.095, 5), px, py, RZ - 0.015)
    }
    glow(p, 0, RY, RZ + 0.7, 0xb08ae8, 1.1)
    // 主楼檐口下挑出石牛腿托拱（machicolation）
    for (let i = 0; i < 9; i++) k.box(CREAM, 0.26, 0.34, 0.24, -6.6 + i * 1.65, 8.68, -1.52)
  }
  for (let i = 0; i < 3; i++) cartoonWindow(p, k, -3 + i * 3, 10.8, -2.08, 0.7, 0.8, 0, CREAM, mob)
  if (!mob) {
    // 高低错落石块咬合角石（quoins）：主楼前两角 + 粉紫顶层前两角，宽窄交替、双色咬合
    for (const e of [-1, 1]) {
      for (let i = 0; i < 7; i++) {
        const wide = i % 2 === 0
        k.box(wide ? CREAM : 0xe4d6ba, wide ? 0.62 : 0.42, 0.5, 0.16, e * (7.2 - (wide ? 0.31 : 0.21)), 0.55 + i * 1.15, -1.63)
      }
      for (let i = 0; i < 4; i++) {
        const wide = i % 2 === 0
        k.box(wide ? CREAM : 0xe4d6ba, wide ? 0.5 : 0.34, 0.42, 0.14, e * (5 - (wide ? 0.25 : 0.17)), 9.5 + i * 0.85, -2.13)
      }
    }
    // 屋脊雕花铁艺冠饰（主楼檐口前沿 + 顶层前沿）
    crestRun(k, -7, 7, 9.15, -1.52, 13)
    crestRun(k, -3.4, 3.4, 12.8, -2.08, 7)
    // 窗台垂挂常春藤（主立面四窗 + 顶层三窗）
    for (const wx of [-5.5, -2.75, 2.75, 5.5]) ivy(k, wx, 5.5, -1.42, 0, 0.7)
    for (const wx of [-3, 0, 3]) ivy(k, wx, 9.95, -1.94, 0, 0.55)
  }
  // 二层阳台（y 4.2，z −1.6 … 0.8）+ 栏杆 + 托梁
  k.box(CREAM, 13.0, 0.3, 2.4, 0, BAL - 0.15, -0.4)
  for (const x of [-3.2, 0, 3.2]) k.block(CREAM, 0.4, BAL - 0.3, 0.4, x, 0, 0.6)
  if (!mob) fenceLine(k.at(0, BAL, 0), -4.95, 0.75, 4.95, 0.75, PINK, CREAM, 1.0, 1.0)
  else k.box(PINK, 9.8, 0.9, 0.12, 0, BAL + 0.45, 0.75)
  // 左右楼梯（x ±5.6，从 z 4.4 向后升到阳台）+ 扶手
  const STEP_N = 12
  const tread = (4.95 - 0.8) / STEP_N
  for (const e of [-1, 1]) {
    steps(k, e * 5.6, 4.95 - tread / 2, 0, 1.2, BAL, STEP_N, CREAM, tread)
    if (!mob) bm(k, PINK, e * 6.25, 1.0, 4.95, e * 6.25, BAL + 1.0, 0.8, 0.1)
  }
  // ── 庭院围墙：两侧墙 + 前墙两段 + 拱门门楣 + 粉紫壁柱 + 半圆冠饰；墙顶城垛
  for (const e of [-1, 1]) {
    k.block(YEL, 0.7, WALL_H, 7.6, e * 6.85, 0, 2.2)
    k.block(YEL, 4.6, WALL_H, 0.7, e * 4.2, 0, FZ)
    k.block(PINK, 0.55, WALL_H + 0.6, 0.9, e * 2.15, 0, FZ)
    k.box(CREAM, 0.7, 0.3, 0.95, e * 2.15, WALL_H + 0.75, FZ)
    if (!mob) {
      for (let i = 0; i < 3; i++) k.block(YEL, 0.7, 0.6, 0.7, e * (3.4 + i * 1.4), WALL_H, FZ)
      // 城垛下缘牛腿托拱：前墙正面 + 侧墙外缘
      for (let i = 0; i < 4; i++) k.box(CREAM, 0.22, 0.3, 0.22, e * (2.7 + i * 1.05), 4.78, FZ + 0.36)
      for (let i = 0; i < 5; i++) k.box(CREAM, 0.24, 0.3, 0.22, e * 7.22, 4.8, -1.0 + i * 1.4)
      // 护墙角楼壁柱（墙转角 + 侧墙中段）：半圆收分柱 + 粉紫锥帽
      for (const pz of [FZ, 2.2]) {
        k.cyl(CREAM, 0.32, 0.26, WALL_H + 0.35, 8, e * 6.85, 0, pz)
        k.cone(PINK, 0.3, 0.35, 8, e * 6.85, WALL_H + 0.35, pz)
      }
      // 前庭拱门两侧壁灯
      ironLamp(p, e * 2.15, 3.3, FZ + 0.45, 0)
    }
  }
  k.block(YEL, 3.8, WALL_H - 3.6, 0.7, 0, 3.6, FZ)
  k.box(CREAM, 4.2, 0.22, 0.85, 0, 3.55, FZ)
  k.geo(PINK, new THREE.CircleGeometry(1.25, mob ? 6 : 12, 0, Math.PI), 0, WALL_H, FZ + 0.36)
  k.geo(PINK, new THREE.CircleGeometry(1.25, mob ? 6 : 12, 0, Math.PI), 0, WALL_H, FZ - 0.36, Math.PI)
  if (!mob) {
    // 拱门半圆冠饰顶一圈铁艺尖饰
    for (let i = 0; i < 5; i++) {
      const a = -0.9 + i * 0.45
      k.at(Math.sin(a) * 1.28, WALL_H + Math.cos(a) * 1.28, FZ + 0.36, 0, 0, -a).cone(0x3a3630, 0.05, 0.24, 4)
    }
  }
  sign(p, 'dreamCastle', 3.2, 0, 4.3, FZ + 0.37)
  // ── 四角童话圆塔（常驻层）：塔身 10 m 上收 ×0.85 + 粉紫腰带 + 鱼鳞尖顶 6 m（顶 16 m 不动）
  const SEG = mob ? 6 : 10
  const TW: readonly [number, number][] = [[-7.6, 5.6], [7.6, 5.6], [-7.6, -5.8], [7.6, -5.8]]
  for (const [ti, [x, z]] of TW.entries()) {
    fairyTower(R, k, p, {
      r: 1.5, h: 10, taper: FAIRY_EXAGGERATION.taper, wall: YEL, belt: PINK, beltY: 7.7, corbel: CREAM, seg: SEG, mobile: mob,
      // 檐裙不外撇（半径保持 2.0，惊声尖叫摆幅净空不变）
      spire: { r: 2.0, h: 6, seg: SEG, color: SCALE, finial: 'none' },
    }, x, 0, z)
    if (!mob) {
      // 尖塔精雕：多层檐口花边 + 三只雕花老虎窗 + 鎏金螺旋球冠 + 三角彩旗（锥顶 16 m 不动，饰件同原金球级）
      laceRing(k, x, 10.0, z, 2.0, SEG, 8, 0.16)
      const az = z > 0 ? 0 : Math.PI
      const ax = (Math.sign(x) * Math.PI) / 2
      for (const a of [az, ax, Math.atan2(Math.sign(x), Math.sign(z))]) {
        dormer(k, p.neon, x + Math.sin(a) * 1.6, 11.0, z + Math.cos(a) * 1.6, a, 1)
      }
      spiralCrown(k, x, 15.95, z, 0.75)
      pennant(k, x, 16.5, z, 0.42, 0.38, 0.22, [PINK, TEAL, YEL, ROSE][ti % 4], ax)
      // 悬挑圆锥小角楼（朝外两面，牛腿从腰带挑出）+ 尖塔基镂空石栏观景环廊 + 棱脊肋条 / 双层金饰带
      const wr = 1.5 + (1.5 * FAIRY_EXAGGERATION.taper - 1.5) * 0.79 - 0.03
      bartizan(k, p.neon, x + Math.sin(az) * wr, 7.9, z + Math.cos(az) * wr, az, 0.85)
      bartizan(k, p.neon, x + Math.sin(ax) * wr, 7.9, z + Math.cos(ax) * wr, ax, 0.85)
      galleryRing(k, x, 9.5, z, 1.92, 1.3, SEG, 10)
      spireDress(k, x, 10.0, z, 2.0, 6, SEG, 10)
    }
    // 塔窗：朝外两面（与 R1b 同位，改卡通拱窗）+ 立体窗套花台
    const rr = 1.5 + (1.5 * FAIRY_EXAGGERATION.taper - 1.5) * 0.6 + 0.03
    cartoonWindow(p, k, x, 6.0, z + Math.sign(z) * rr, 0.5, 0.8, z > 0 ? 0 : Math.PI, CREAM, mob)
    cartoonWindow(p, k, x + Math.sign(x) * rr, 6.0, z, 0.5, 0.8, (Math.sign(x) * Math.PI) / 2, CREAM, mob)
    if (!mob) {
      windowBox(k, x, 6.0, z + Math.sign(z) * rr, z > 0 ? 0 : Math.PI, 0.5, 0.8)
      windowBox(k, x + Math.sign(x) * rr, 6.0, z, (Math.sign(x) * Math.PI) / 2, 0.5, 0.8)
      ivy(k, x, 5.05, z + Math.sign(z) * (rr + 0.14), z > 0 ? 0 : Math.PI, 0.6)
    }
  }
  // ── 主塔（常驻层）：粉紫圆塔上收 ×0.85 + 白托石圈 + 双层鱼鳞尖顶 + 金星
  const MH = 14 * K
  const MR = 2.6
  R.cyl(PINK, MR, MR * FAIRY_EXAGGERATION.taper, MH, SEG, 0, 0, -4.2, 0, 0, 0, true)
  R.cyl(CREAM, MR * FAIRY_EXAGGERATION.taper + 0.3, MR * FAIRY_EXAGGERATION.taper + 0.3, 0.4, SEG, 0, MH - 0.4, -4.2, 0, 0, 0, true)
  // 鱼鳞皮（aPat）画进片区簇 k；常驻层 R 只留素色剪影（乘坐静态桶不带纹样通道）
  const skin = mob ? undefined : k
  scaleSpire(R, { r: 3.4, h: 7 * K, seg: SEG, color: SCALE, skirt: mob ? 0 : SCALE_D, finial: 'none' }, 0, MH, -4.2, skin)
  const crown = scaleSpire(R, { r: 2.2, h: 7 * K * 0.62, seg: SEG, color: SCALE_D, finial: 'star' }, 0, MH + 7 * K * 0.38, -4.2, skin)
  if (!mob) {
    for (let i = 0; i < 4; i++) {
      const a = (i * Math.PI) / 2
      const y = MH * (0.55 + 0.12 * (i % 2))
      const rr = MR + (MR * FAIRY_EXAGGERATION.taper - MR) * (y / MH) + 0.03
      cartoonWindow(p, k, Math.sin(a) * rr, y, -4.2 + Math.cos(a) * rr, 0.6, 0.9, a, CREAM, false)
      windowBox(k, Math.sin(a) * rr, y, -4.2 + Math.cos(a) * rr, a, 0.6, 0.9)
    }
    // 主塔精雕：檐口花边 + 四只老虎窗 + 檐裙彩旗环 + 金星顶彩旗
    laceRing(k, 0, MH, -4.2, 3.4, SEG, 10, 0.2)
    const dr = 3.4 * (1 - 1.2 / (7 * K)) - 0.06
    for (let i = 0; i < 4; i++) {
      const a = Math.PI / 4 + (i * Math.PI) / 2
      dormer(k, p.neon, Math.sin(a) * dr, MH + 1.2, -4.2 + Math.cos(a) * dr, a, 1.2)
      const f = (i * Math.PI) / 2
      pennant(k, Math.sin(f) * 3.6, MH - 0.05, -4.2 + Math.cos(f) * 3.6, 0.85, 0.5, 0.28, [PINK, TEAL, YEL, ROSE][i], f + Math.PI / 2)
    }
    pennant(k, 0, crown - 0.05, -4.2, 0.6, 0.55, 0.3, CANDY, Math.PI / 2)
    // 主塔腰部四只悬挑圆锥小角楼（对角四面）+ 檐裙下观景环廊 + 双层尖锥棱脊肋条 / 金饰带
    const by = MH * 0.78
    const br = MR + (MR * FAIRY_EXAGGERATION.taper - MR) * 0.78 - 0.03
    for (let i = 0; i < 4; i++) {
      const a = Math.PI / 4 + (i * Math.PI) / 2
      bartizan(k, p.neon, Math.sin(a) * br, by, -4.2 + Math.cos(a) * br, a, 1.15)
    }
    const gy = MH - 1.15
    galleryRing(k, 0, gy, -4.2, 2.95, MR + (MR * FAIRY_EXAGGERATION.taper - MR) * (gy / MH), 12, 14)
    spireDress(k, 0, MH, -4.2, 3.4, 7 * K, SEG, 12)
    spireDress(k, 0, MH + 7 * K * 0.38, -4.2, 2.2, 7 * K * 0.62, SEG, 8)
  }
  // 主楼两角小塔楼（童话塔缩小版）
  for (const e of [-1, 1]) {
    fairyTower(k, k, p, {
      r: 0.9, h: 3.2, taper: FAIRY_EXAGGERATION.taper, wall: PINK, belt: CREAM, beltY: 2.4, corbel: CREAM, seg: mob ? 5 : 8, mobile: true,
      spire: { r: 1.25, h: 3.0, seg: mob ? 5 : 8, color: SCALE, finial: mob ? 'none' : 'ball' },
    }, e * 4.6, 12.8, -2.4)
    if (!mob) {
      laceRing(k, e * 4.6, 16.0, -2.4, 1.25, 8, 6, 0.12)
      dormer(k, p.neon, e * 4.6, 16.6, -2.4 + 0.95, 0, 0.7)
      pennant(k, e * 4.6, 19.65, -2.4, 0.45, 0.36, 0.22, e > 0 ? TEAL : PINK, (e * Math.PI) / 4)
      spireDress(k, e * 4.6, 16.0, -2.4, 1.25, 3.0, 8, 6)
    }
  }
  // ── 前庭喷泉
  k.cyl(CREAM, 1.4, 1.4, 0.5, mob ? 8 : 12, 0, 0, 2.2)
  k.cyl(0x6cc8e8, 1.2, 1.2, 0.04, mob ? 8 : 12, 0, 0.47, 2.2)
  k.cyl(CREAM, 0.18, 0.22, 1.5, 6, 0, 0.5, 2.2)
  k.cyl(CREAM, 0.65, 0.3, 0.22, 10, 0, 1.9, 2.2)
  // ── 风车（主楼右后）：上收白塔身 + 红帽 + 四叶格栅帆（帆面朝前庭）
  windmill(k, { r: 1.1, h: 8, body: TONE.windmill.tower, cap: TONE.windmill.cap, sail: TONE.windmill.sail, hub: 0x8a6a4a, blade: 3.0, face: 0 }, 8.6, 0, 1.5, mob)
  // ── 夜：门楣檐口灯带 + 阳台跑马灯 + 尖顶星光 + 门内暖光 + 喷泉蓝光（塔窗窗芯本身进 neon）
  p.neon.box(0xffe2a8, 13.4, 0.1, 0.08, 0, WALL_H + 0.05, FZ + 0.38)
  for (let i = 0; i < 6; i++) p.chase.box(0xffd070, 0.18, 0.18, 0.18, -5 + i * 2, BAL + 1.05, 0.8)
  glow(p, 0, 3.0, FZ + 1.0, 0xfff0d0, 1.6)
  glow(p, 0, crown - 0.4, -4.2, 0xfff0d0, 1.6)
  glow(p, 0, 1.8, 2.2, 0x9ad8ff, 1.2)
  shade(p, 20, 14)
  registerSeat(b, 'dream.castle', castleSeat(p.k.m))
}

// ── PIXELS STATION ──────────────────────────────────────────────────────

/** 红白螺旋糖果柱站房 PIXELS STATION：白站房 + 糖果红檐 + 四根双螺旋糖果柱（×1.3）+ 檐下扇贝 + 卡通拱窗。 */
function pixelsStation(b: ParkBuild): void {
  const s = MLD_SITES.pixelsStation
  const p = place(b, 'dream', s.x, s.z, frontToRoad(s.x, s.z, s.rot, s.hd))
  const mob = b.toon.tier !== 'desktop'
  const k = p.k
  k.block(TONE.stationWhite, s.hw * 2 - 1, 4, s.hd * 2 - 1, 0, 0, -0.3)
  k.box(CANDY, s.hw * 2 + 0.4, 0.35, s.hd * 2 + 1.0, 0, 4.6, 0.2)
  k.box(0xffffff, s.hw * 2 + 0.6, 0.15, s.hd * 2 + 1.2, 0, 4.85, 0.2)
  if (!mob) scallopTrim(k, CANDY, -s.hw - 0.1, s.hw + 0.1, 4.42, s.hd + 0.72, 0.32, false)
  for (const lx of [-5.6, -1.9, 1.9, 5.6]) {
    candyColumn(k, { r: 0.34 * FAIRY_EXAGGERATION.candy, h: 4.4, turns: 2.5, base: 0xffffff, stripe: CANDY, seg: mob ? 6 : 8, cap: CANDY }, lx, 0, s.hd + 0.2)
  }
  sign(p, 'pixels', 6.4, 0, 5.4, s.hd + 0.75)
  for (let i = 0; i < 3; i++) cartoonWindow(p, k, -3.5 + i * 3.5, 2.0, s.hd - 0.78, 1.4, 1.1, 0, CANDY, mob)
  glow(p, 0, 5.0, s.hd + 1.2, 0xfff0d0, 1.4)
}

// ── MAGIC FACTORY ───────────────────────────────────────────────────────

/** 水鸭蓝金顶 MAGIC FACTORY + 粉红正弦波浪矮墙 + 金 / 灰蓝 / 砖红同心扇形马赛克 + 彩虹木栅。 */
function magicFactory(b: ParkBuild): void {
  const s = MLD_SITES.magicFactory
  const p = place(b, 'dream', s.x, s.z, frontToRoad(s.x, s.z, s.rot, s.hd))
  const mob = b.toon.tier !== 'desktop'
  const k = p.k
  k.block(TEAL, s.hw * 2 - 2, 7, s.hd * 2 - 3, 0, 0, -1)
  k.box(GOLD, s.hw * 2 - 1.6, 0.4, s.hd * 2 - 2.6, 0, 7.1, -1)
  k.ball(TEAL, 4.4, 0, 7.2, -1, mob ? 10 : 12, 6, 0.7)
  // 中央圆顶：金色灯笼顶（洋葱）
  bulbDome(k, 0.7, 1.5, GOLD, mob ? 6 : 8, 0, 10.2, -1)
  // 两侧塔：水鸭蓝塔身 + 金腰带 + 洋葱金顶
  for (const e of [-1, 1]) {
    const tx = e * (s.hw - 1.6)
    const tz = s.hd - 4.3
    k.cyl(TEAL, 1.2, 1.2 * FAIRY_EXAGGERATION.taper, 9.5, mob ? 8 : 10, tx, 0, tz)
    if (!mob) k.cyl(GOLD, 1.18, 1.18, 0.35, 10, tx, 6.6, tz, 0, 0, 0, true)
    bulbDome(k, 1.15, 2.6, GOLD, mob ? 6 : 10, tx, 9.5, tz)
  }
  k.block(0x2a3a48, 3.2, 3.4, 0.1, 0, 0, s.hd - 2.48)
  sign(p, 'factory', 6.4, 0, 5.4, s.hd - 2.44)
  for (let i = 0; i < 4; i++) cartoonWindow(p, k, -5 + i * (10 / 3), 3.4, s.hd - 2.47, 0.9, 1.0, 0, GOLD, mob)
  // 同心扇形马赛克铺地（门前）
  const fan = [TONE.factoryMosaic[0], TONE.factoryMosaic[1], TONE.factoryMosaic[2], TONE.factoryMosaic[0]] as const
  for (let i = 0; i < 4; i++) {
    const g = new THREE.RingGeometry(1.2 + i * 1.6, 2.8 + i * 1.6, 16, 1, 0, Math.PI).rotateX(-Math.PI / 2)
    const w = world(p, 0, s.hd - 2.4)
    b.pave.geo(fan[i], g, w.x, p.y + 0.045 + i * 0.002, w.z, p.ry + Math.PI)
  }
  // 粉红正弦波浪矮墙（入口两侧各一段，高 0.7–1.4 m；与 R1b 方块墙同位同高）
  for (const [x0, x1] of [[-s.hw + 0.05, -3.2], [3.2, s.hw - 0.05]] as const) {
    wavyWall(k, ROSE, x0, x1, s.hd + 0.2, 0.7, 0.7, 1.5, 0.4, mob ? 8 : 16)
  }
  // 彩虹木栅
  const RB = [0xff3b3b, 0xff8a2a, 0xffd23a, 0x4ade6a, 0x3ad2e8, 0x3a7bff, 0xa05aff] as const
  for (let i = 0; i < 14; i++) k.block(RB[i % 7], 0.22, 1.1, 0.12, -s.hw + 0.6 + i * 0.5, 0, s.hd - 0.6)
  glow(p, 0, 5.0, s.hd - 1.6, 0xfff0d0, 1.4)
  for (const e of [-1, 1]) glow(p, e * (s.hw - 1.6), 12.4, s.hd - 4.3, 0xffd890, 0.9)
  shade(p, s.hw * 2, s.hd * 2)
}

// ── 欢乐剧场 ────────────────────────────────────────────────────────────

/** 曲面顶「欢乐剧场」：墙体 + 半筒拱顶（扁）+ 红雨棚（前沿扇贝挂边）+ 卡通拱窗。 */
function joyTheatre(b: ParkBuild): void {
  const s = MLD_SITES.joyTheatre
  // R1b-6 L2 地标竖向夸张 k（招牌字只抬位不拉伸）
  const p = place(b, 'dream', s.x, s.z, frontToRoad(s.x, s.z, s.rot, s.hd), undefined, rideHeightK('joyTheatre'))
  const mob = b.toon.tier !== 'desktop'
  const k = p.k
  const R = s.hd + 0.3
  k.block(TONE.theatre.wall, s.hw * 2, 6, s.hd * 2, 0, 0, 0)
  const roof = new THREE.CylinderGeometry(R, R, s.hw * 2 + 0.6, 18, 1, true, 0, Math.PI).rotateZ(Math.PI / 2).scale(1, 0.42, 1)
  k.geo(TONE.theatre.vault, roof, 0, 6, 0)
  for (const e of [-1, 1]) {
    const cap = new THREE.CircleGeometry(R, 12, 0, Math.PI).scale(1, 0.42, 1)
    k.geo(0xe6dccb, cap, e * (s.hw + 0.3), 6, 0, (e * Math.PI) / 2)
  }
  k.box(TONE.theatre.awning, 8, 0.3, 2.4, 0, 4.2, s.hd + 1.1)
  if (!mob) scallopTrim(k, CREAM, -4, 4, 4.05, s.hd + 2.31, 0.34, false)
  for (const e of [-1, 1]) k.block(TONE.theatre.awning, 0.3, 4.2, 0.3, e * 3.8, 0, s.hd + 2.1)
  k.block(0x3a2a3a, 5, 3.4, 0.1, 0, 0, s.hd + 0.02)
  sign(p, 'theatre', 3.6, 0, 4.85, s.hd + 2.32)
  for (let i = 0; i < 6; i++) cartoonWindow(p, k, -8 + i * 3.2, 4.4, s.hd + 0.03, 0.9, 0.7, 0, TONE.theatre.awning, mob)
  glow(p, 0, 4.0, s.hd + 2.5, 0xfff0d0, 1.4)
  shade(p, s.hw * 2 + 1, s.hd * 2 + 1)
}

/** R4：地标画法入口（片区入口在 dream/build.ts dreamLand）。 */
export function dreamLandmarks(b: ParkBuild): void {
  flyingTower(b)
  dreamCastle(b)
  screamSwing(b)
  pixelsStation(b)
  waterWorld(b)
  magicFactory(b)
  joyTheatre(b)
}

// ── 机位建议（测量批用；本轮不截图） ─────────────────────────────────────

export interface ShotHint {
  readonly name: string
  readonly landmark: string
  readonly x: number
  readonly z: number
  /** 与 MLD_SHOTS 同口径：相机在角色 (sin yaw, cos yaw) 方向 boom·cos(pitch) 处，看向角色。 */
  readonly yaw: number
  readonly pitch: number
  readonly boom: number
  readonly note: string
}

function hint(name: string, landmark: string, target: XZ, want: XZ, pitch: number, boom: number, note: string): ShotHint | null {
  const at = nearestOnPaths(want[0], want[1], () => true)
  if (!at) return null
  return { name, landmark, x: at[0], z: at[1], yaw: Math.atan2(at[0] - target[0], at[1] - target[1]), pitch, boom, note }
}

const ahead = (s: { readonly x: number; readonly z: number }, ry: number, d: number): XZ => [s.x + Math.sin(ry) * d, s.z + Math.cos(ry) * d]

/**
 * 每个地标一条机位建议（测量批 `cage-vite/shots.mjs @x,z,yaw,wait` 直接可用）：站位 = 地标正面外若干米吸附到最近园路，相机在站位背后看地标。
 * 已有验收机位：19（南路 → 高空飞翔 / 欢乐剧场）、20（#145 → 惊声尖叫 / 梦幻城堡）；下列为补充。夜景同机位复拍。
 */
export function dreamShotHints(): ShotHint[] {
  const S = MLD_SITES
  const site = (id: 'dreamCastle' | 'pixelsStation' | 'magicFactory' | 'joyTheatre') => S[id]
  const fr = (id: 'dreamCastle' | 'pixelsStation' | 'magicFactory' | 'joyTheatre', d: number): XZ => {
    const s = site(id)
    return ahead(s, frontToRoad(s.x, s.z, s.rot, s.hd), d)
  }
  const out = [
    hint('梦幻 · 城堡正面（鱼鳞尖顶 + 卡通窗）', 'dreamCastle', [S.dreamCastle.x, S.dreamCastle.z], fr('dreamCastle', 16), 0.22, 7, '仰拍主塔双层鱼鳞尖顶 + 金星、四角塔上收与托石圈、檐下扇贝、风车；夜看塔窗 / 门楣灯带'),
    hint('梦幻 · PIXELS STATION 糖果柱', 'pixelsStation', [S.pixelsStation.x, S.pixelsStation.z], fr('pixelsStation', 9), 0.06, 5, '平视四根红白双螺旋糖果柱与红檐扇贝'),
    hint('梦幻 · MAGIC FACTORY 金顶 + 波浪墙', 'magicFactory', [S.magicFactory.x, S.magicFactory.z], fr('magicFactory', 13), 0.12, 6, '水鸭蓝馆身 + 两座洋葱金顶 + 粉红波浪矮墙 + 门前扇形马赛克'),
    hint('梦幻 · 欢乐剧场雨棚', 'joyTheatre', [S.joyTheatre.x, S.joyTheatre.z], fr('joyTheatre', 13), 0.1, 6, '半筒拱顶、雨棚扇贝挂边、卡通拱窗一排'),
    hint('梦幻 · 高空飞翔（林丘顶）', 'flyingTower', [S.flyingTower.x, S.flyingTower.z], ahead(S.flyingTower, faceRoad(S.flyingTower.x, S.flyingTower.z, 12), 18), 0.36, 7.5, '仰拍 50 m 橘红桁架 + 太阳冠；夜看悬臂灯环'),
  ]
  return out.filter((h): h is ShotHint => h !== null)
}
