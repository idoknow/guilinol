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
 */
import * as THREE from 'three'
import { MLD_SITES } from '../../../contract.ts'
import { rideHeightK, rideStatic } from '../../life/rides.ts'
import { registerSeat } from '../../life/seats.ts'
import { fenceLine, localSeat, Route, steps } from '../../kits/ride-parts-west-dream.ts'
import { FAIRY_EXAGGERATION, bulbDome, candyColumn, cartoonWindow, fairyTower, scallopTrim, scaleSpire, wavyWall, windmill } from '../../kits/fairy.ts'
import { GOLD, bm, faceRoad, frontToRoad, glow, place, shade, sign, world, type ParkBuild } from '../../kits/legacy.ts'
import { nearestOnPaths } from '../placing.ts'
import type { XZ } from '../../survey.ts'
import { DREAM_SPEC } from './spec.ts'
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
  k.block(DOOR, 2.4, 3.0, 0.1, 0, 0, -1.55)
  k.geo(DOOR, new THREE.CircleGeometry(1.2, mob ? 6 : 10, 0, Math.PI), 0, 3.0, -1.54)
  for (let i = 0; i < 5; i++) cartoonWindow(p, k, -5.5 + i * 2.75, 6.5, -1.56, 0.8, 1.0, 0, CREAM, mob)
  for (let i = 0; i < 3; i++) cartoonWindow(p, k, -3 + i * 3, 10.8, -2.08, 0.7, 0.8, 0, CREAM, mob)
  // 二层阳台（y 4.2，z −1.6 … 0.8）+ 栏杆 + 托梁
  k.box(CREAM, 13.0, 0.3, 2.4, 0, BAL - 0.15, -0.4)
  for (const x of [-3.2, 0, 3.2]) k.block(CREAM, 0.4, BAL - 0.3, 0.4, x, 0, 0.6)
  if (!mob) fenceLine(k.at(0, BAL, 0), -4.95, 0.75, 4.95, 0.75, PINK, CREAM, 1.0, 1.0)
  else k.box(PINK, 9.8, 0.9, 0.12, 0, BAL + 0.45, 0.75)
  // 左右楼梯（x ±5.6，从 z 4.4 向后升到阳台）+ 扶手
  const STEP_N = mob ? 4 : 6
  for (const e of [-1, 1]) {
    steps(k, e * 5.6, 4.4, 0, 1.2, BAL, STEP_N, CREAM, 3.6 / STEP_N)
    if (!mob) bm(k, PINK, e * 6.25, 1.0, 4.4, e * 6.25, BAL + 1.0, 0.8, 0.1)
  }
  // ── 庭院围墙：两侧墙 + 前墙两段 + 拱门门楣 + 粉紫壁柱 + 半圆冠饰；墙顶城垛
  for (const e of [-1, 1]) {
    k.block(YEL, 0.7, WALL_H, 7.6, e * 6.85, 0, 2.2)
    k.block(YEL, 4.6, WALL_H, 0.7, e * 4.2, 0, FZ)
    k.block(PINK, 0.55, WALL_H + 0.6, 0.9, e * 2.15, 0, FZ)
    k.box(CREAM, 0.7, 0.3, 0.95, e * 2.15, WALL_H + 0.75, FZ)
    if (!mob) for (let i = 0; i < 3; i++) k.block(YEL, 0.7, 0.6, 0.7, e * (3.4 + i * 1.4), WALL_H, FZ)
  }
  k.block(YEL, 3.8, WALL_H - 3.6, 0.7, 0, 3.6, FZ)
  k.box(CREAM, 4.2, 0.22, 0.85, 0, 3.55, FZ)
  k.geo(PINK, new THREE.CircleGeometry(1.25, mob ? 6 : 12, 0, Math.PI), 0, WALL_H, FZ + 0.36)
  k.geo(PINK, new THREE.CircleGeometry(1.25, mob ? 6 : 12, 0, Math.PI), 0, WALL_H, FZ - 0.36, Math.PI)
  sign(p, 'dreamCastle', 3.2, 0, 4.3, FZ + 0.37)
  // ── 四角童话圆塔（常驻层）：塔身 10 m 上收 ×0.85 + 粉紫腰带 + 鱼鳞尖顶 6 m（顶 16 m 不动）
  const SEG = mob ? 6 : 10
  const TW: readonly [number, number][] = [[-7.6, 5.6], [7.6, 5.6], [-7.6, -5.8], [7.6, -5.8]]
  for (const [x, z] of TW) {
    fairyTower(R, k, p, {
      r: 1.5, h: 10, taper: FAIRY_EXAGGERATION.taper, wall: YEL, belt: PINK, beltY: 7.7, corbel: CREAM, seg: SEG, mobile: mob,
      // 檐裙不外撇（半径保持 2.0，惊声尖叫摆幅净空不变）
      spire: { r: 2.0, h: 6, seg: SEG, color: SCALE, finial: 'none' },
    }, x, 0, z)
    if (!mob) k.ball(GOLD, 0.22, x, 16.15, z, 5, 3)
    // 塔窗：朝外两面（与 R1b 同位，改卡通拱窗）
    const rr = 1.5 + (1.5 * FAIRY_EXAGGERATION.taper - 1.5) * 0.6 + 0.03
    cartoonWindow(p, k, x, 6.0, z + Math.sign(z) * rr, 0.5, 0.8, z > 0 ? 0 : Math.PI, CREAM, mob)
    cartoonWindow(p, k, x + Math.sign(x) * rr, 6.0, z, 0.5, 0.8, (Math.sign(x) * Math.PI) / 2, CREAM, mob)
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
    }
  }
  // 主楼两角小塔楼（童话塔缩小版）
  for (const e of [-1, 1]) {
    fairyTower(k, k, p, {
      r: 0.9, h: 3.2, taper: FAIRY_EXAGGERATION.taper, wall: PINK, belt: CREAM, beltY: 2.4, corbel: CREAM, seg: mob ? 5 : 8, mobile: true,
      spire: { r: 1.25, h: 3.0, seg: mob ? 5 : 8, color: SCALE, finial: mob ? 'none' : 'ball' },
    }, e * 4.6, 12.8, -2.4)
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
  // ── 第一视角：参观循环（眼高 1.6 m，步速 ≈ 1.1 m/s；阳台段停 4 s 俯看前庭与园路）
  const E = 1.6
  const UP = BAL + E
  const front = (d: THREE.Vector3) => d.set(d.x * 0.25, -0.18, 1)
  const route = new Route([
    { pts: [[0, E, 9.5], [0, E, FZ], [-3.0, E, 4.9], [-5.6, E, 4.9]], dur: 9 },
    { pts: [[-5.6, E, 4.9], [-5.6, UP, 0.8], [-5.6, UP, 0.1]], dur: 5, look: d => d.set(d.x, d.y * 0.35, d.z) },
    { pts: [[-5.6, UP, 0.1], [-1.2, UP, 0.1]], dur: 4.5, look: front },
    { pts: [[-1.2, UP, 0.1], [-1.2, UP, 0.1]], dur: 4, look: d => d.set(0, -0.22, 1) },
    { pts: [[-1.2, UP, 0.1], [5.6, UP, 0.1], [5.6, UP, 0.8]], dur: 6.5, look: front },
    { pts: [[5.6, UP, 0.8], [5.6, E, 4.9]], dur: 4.5, look: d => d.set(d.x, d.y * 0.35, d.z) },
    { pts: [[5.6, E, 4.9], [3.0, E, 4.9], [0, E, FZ], [0, E, 9.5]], dur: 9 },
  ])
  registerSeat(b, 'dream.castle', localSeat(p, (t, eye, dir) => route.at(t, eye, dir)))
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
