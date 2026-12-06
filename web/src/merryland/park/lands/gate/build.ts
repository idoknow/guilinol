/**
 * 正门 A 票口（实测 +104.4, +254.7，门楼朝东面向停车场）+ 皮索假山台 + 园区围墙 / 中国城南仿古城墙
 * + 停车场南侧返程大巴落客港湾。所有尺寸与 contract.MLD_OBSTACLES 的碰撞体一一对应。
 * R3：片区卡 spec.ts（纯数据）+ 本文件（画）。门楼 / 围墙 / 城墙 / 排队栏 / 广场道具走 gateLand 进簇流式，
 * 返程港湾 + 常驻大巴走 buildReturnStop（base 常驻：上车点任何时刻都在）。R4 新区照抄本文件 + spec.ts 结构。
 *
 * 原型（PROTOTYPE-VISUAL-BIBLE 红线 1）：6 根大红圆柱 + 红橙（赭红）琉璃瓦平檐中式长廊门楼（R3b 按实拍定：片区卡旧写
 * 「翠绿瓦」有误），左右对称 2 层白墙八角重檐红橙瓦阁楼，白女儿墙深蓝立体繁体 `桂林 樂滿地 主題樂園` / `GUILIN MERRYLAND THEME PARK` + 云朵笑脸太阳徽标；
 * 门前红褐假山台 `5A级旅游景区` 红牌 + 三只皮索家族吉祥物托举 `AAAAA` 蓝云牌；黄黑腰高检票闸机。
 */
import * as THREE from 'three'
import { MLD_PARK, MLD_RETURN_PYLON_DX, localToWorld, returnDoorPoint, type MldXZ } from '../../../contract.ts'
import { PATTERN_INDEX, type LegacyLandAdapter } from '../../core/types.ts'
import { octRoof, paintRoof, polyShape, type RoofPaint } from '../../kits/chinese.ts'
import { WALL_ASHLAR, atlasGeo, contactShadow, createBus, crenelWall, place, type BusModel, type Kit, type ParkBuild, type Place, type XZ } from '../../kits/legacy.ts'
import { PROP_COLORS, balloonStall, bench, flagPole, flowerbed, kiosk, lampPost, mapBoard, parasol, queueLanes, signpost } from '../../kits/props.ts'
import { FENCE_TREE_RING_R, GATE_LAYOUT, GATE_QUEUE, GATE_QUEUE_YAW, GATE_SPEC, MASCOT_ROCK_K, fenceTreeSpots, gateRoadPoint } from './spec.ts'
import { mazeYield } from '../../dress/queue-maze.ts'
import { PROMENADE_CLEAR, PROMENADE_LAYOUT, PROMENADE_OBSTACLES } from './promenade.ts'
import { WINDOW_GLASS } from '../../style/night.ts'

const VERMILION = 0xb3231e
const BEAM_RED = 0x9e2a22
/** 柱廊平檐 / 售票亭瓦面：红橙琉璃瓦（实拍），封檐板赭红（与八角阁 TOWER_ROOF 同色系）。 */
const EAVE_TILE = 0xc8552e
const EAVE_FASCIA = 0x9e2a22
const WHITE_WALL = 0xf2efe6
const SOFFIT = 0xe4ddd0
const PLINTH = 0xe0dacb
const GOLD = 0xd9a53f
const WARM = 0xffd08a
const IRON = 0x2b3a33
const ROCK = 0x8a4a32
const ROCK2 = 0x9c5a3c
const TURN_YELLOW = 0xf2c21a
const TURN_BLACK = 0x1c1c1c

/** R1b-5 门楼竖向夸张（片区卡 exaggeration.height）：柱廊 / 八角阁整体拉高，闸机 / 栏杆 / 假山台保持人尺度。 */
const GATE_H = GATE_SPEC.exaggeration.height
const STRETCH = new THREE.Matrix4().makeScale(1, GATE_H, 1)
/** 同桶子画笔，局部 y × GATE_H（水平不变：柱距 / 碰撞体与 contract 一致）。 */
function tall(k: Kit): Kit {
  const t = k.at()
  t.m.multiply(STRETCH)
  return t
}

// ── 门楼长廊 ────────────────────────────────────────────────────────────

/** 门楼局部 → 世界（局部 +z = 东 / 停车场，+x = 北）。 */
function gw(lx: number, lz: number): MldXZ {
  const g = MLD_PARK.gate
  return localToWorld(g.x, g.z, g.yaw, lx, lz)
}

function colonnade(b: ParkBuild, k: Kit): void {
  const P = MLD_PARK
  const rowZ = P.gateColumnRowZ
  // 6 根朱红大柱 × 前后两排（白石柱础、金色斗栱头）；R3：柱径 ×1.15（片区卡 trim），柱头下暖光箍带（夜）
  const nb = tall(b.neon.at(...gateAt()))
  for (const lx of P.gateColumnsX) {
    for (const lz of [-rowZ, rowZ]) {
      k.cyl(PLINTH, 0.82, 0.76, 0.45, 8, lx, 0, lz, Math.PI / 8)
      k.cyl(VERMILION, 0.575, 0.55, 5.9, 10, lx, 0.45, lz)
      k.block(GOLD, 1.3, 0.35, 1.3, lx, 6.0, lz)
      k.cyl(GOLD, 0.62, 0.62, 0.12, 10, lx, 5.6, lz)
      nb.cyl(WARM, 0.6, 0.6, 0.1, 10, lx, 5.78, lz, 0, 0, 0, true)
    }
    k.box(BEAM_RED, 0.6, 0.6, rowZ * 2 + 0.8, lx, 6.62, 0)
  }
  // 额枋（前后）+ 平顶 + 红橙琉璃瓦平檐（R3：出檐 ×1.3、瓦垄纹 + 赭红封檐板，前后外挑、外沿下压）
  const tile = k.at()
  tile.pat = PATTERN_INDEX['tile-rows']
  for (const side of [-1, 1]) {
    k.box(BEAM_RED, 33.2, 0.72, 0.72, 0, 6.66, side * rowZ)
    k.box(GOLD, 33.2, 0.08, 0.76, 0, 6.28, side * rowZ)
    tile.box(EAVE_TILE, 35.0, 0.2, 2.45, 0, 7.4, side * 5.7, 0, side * 0.3)
    k.box(EAVE_FASCIA, 35.1, 0.24, 0.28, 0, 7.02, side * 6.86)
    k.box(BEAM_RED, 35.1, 0.12, 0.1, 0, 6.86, side * 6.98)
  }
  k.box(SOFFIT, 34.6, 0.42, 9.4, 0, 7.3, 0)
  // 白女儿墙（前）+ 深蓝立体繁体大标；后侧矮女儿墙
  k.block(WHITE_WALL, 34, 4.2, 0.6, 0, 7.5, 4.3)
  k.box(0xd9d2c2, 34.4, 0.2, 0.8, 0, 11.8, 4.3)
  k.block(WHITE_WALL, 34, 1.0, 0.4, 0, 7.5, -4.5)
  // 大标不拉伸（字形等比）：随女儿墙抬高、宽 ×1.15（4:1 → 高 4.83 < 女儿墙 4.2 × GATE_H）
  b.sign.at(...gateAt()).geo(0xffffff, atlasGeo('gate', 16.8 * 1.15), 0, 9.6 * GATE_H, 4.62)
  // 夜景：大标暖白泛光（3 片 wash 叠成长条）+ 女儿墙上下沿暖光灯带（neon，进倒影层）
  const wash = tall(b.pools.at(...gateAt()))
  for (const lx of [-6, 0, 6]) wash.plane(0xfff0d0, 9.5, 6.2, lx, 9.6, 4.68)
  const nk = tall(b.neon.at(...gateAt()))
  nk.box(WARM, 33.6, 0.1, 0.1, 0, 7.56, 4.66)
  nk.box(WARM, 33.8, 0.08, 0.08, 0, 11.68, 4.66)
  for (const lx of [-16.9, 16.9]) nk.box(WARM, 0.08, 4.1, 0.08, lx, 9.6, 4.66)
  // 檐下暖灯（逐开间）+ 夜间招牌泛光
  for (let i = 0; i + 1 < P.gateColumnsX.length; i++) {
    const lx = (P.gateColumnsX[i] + P.gateColumnsX[i + 1]) / 2
    for (const lz of [-rowZ, rowZ]) {
      const w = gw(lx, lz)
      b.neon.box(WARM, 0.5, 0.12, 0.5, w.x, 6.24 * GATE_H, w.z)
      b.glows.add(w.x, 6.1 * GATE_H, w.z, 0xffd08a, 1.2, i * 0.13)
    }
  }
  for (const lx of [-6, 0, 6]) {
    const w = gw(lx, 6.4)
    b.glows.add(w.x, 7.0 * GATE_H, w.z, 0xfff0d0, 1.6, lx * 0.05)
  }
}

function gateAt(): [number, number, number, number] {
  const g = MLD_PARK.gate
  return [g.x, 0, g.z, g.yaw]
}

/** 八角阁瓦色（实拍 vr720_03 / gate_full_baidu_01：赭红陶瓦 + 深褐脊，檐底朱红）。 */
const TOWER_ROOF: RoofPaint = { tile: 0xb5532e, under: 0x9e2a22, ridge: 0x5a2a1e }
/** 阁楼正面竖幅（纯色块 + 图形，不写字）：北阁宝蓝、南阁朱橙。 */
const TOWER_BANNER = [[0x2f6fc0, 0xf2c21a, 0xf4f1ea], [0xd8452f, 0xf2c21a, 0xf4f1ea]] as const

/** 2 层白墙八角重檐阁楼（R3：赭红陶瓦凹曲檐 + 翼角起翘、二层腰檐裙、正面竖幅、夜间金色轮廓跑灯）。 */
function octTower(b: ParkBuild, k: Kit, lx: number): void {
  const q = Math.PI / 8
  k.cyl(PLINTH, 5.6, 5.5, 0.5, 8, lx, 0, 0, q)
  k.cyl(WHITE_WALL, 5.1, 5.1, 4.6, 8, lx, 0.5, 0, q)
  k.cyl(VERMILION, 5.15, 5.15, 0.5, 8, lx, 4.6, 0, q)
  // 下檐（陶瓦腰檐裙，出檐 ×1.3）
  paintRoof(k, { ...polyShape(6.9, 8), h: 2.2, curl: 0.4, flare: 0.25, thick: 0.22, tMax: 0.55, rows: 2, cols: 4 }, TOWER_ROOF, lx, 4.98, 0)
  // 二层（墙脚下探到腰檐裙内，不留缝）
  k.cyl(WHITE_WALL, 4.2, 4.2, 3.9, 8, lx, 5.5, 0, q)
  k.cyl(VERMILION, 4.25, 4.25, 0.4, 8, lx, 9.1, 0, q)
  // 上檐攒尖顶 + 金宝顶
  octRoof(k, 5.9, 3.4, 0.5, TOWER_ROOF, lx, 9.45, 0, 8, GOLD)
  // 暖光窗贴八角各面中心（面心半径 = 外接半径 · cos π/8）：二层 8 面、一层朝停车场两斜面（正面挂竖幅）
  const g = MLD_PARK.gate
  const ci = Math.cos(q)
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2
    const sx = Math.sin(a)
    const sz = Math.cos(a)
    const r2 = 4.2 * ci + 0.04
    const w2 = localToWorld(g.x, g.z, g.yaw, lx + sx * r2, sz * r2)
    b.neon.box(WINDOW_GLASS, 0.9, 1.5 * GATE_H, 0.12, w2.x, 7.0 * GATE_H, w2.z, g.yaw + a)
    if (sz > 0.3 && i !== 0) {
      const r1 = 5.1 * ci + 0.04
      const w1 = localToWorld(g.x, g.z, g.yaw, lx + sx * r1, sz * r1)
      b.neon.box(WINDOW_GLASS, 1.0, 1.9 * GATE_H, 0.12, w1.x, 1.6 * GATE_H, w1.z, g.yaw + a)
    }
  }
  // 正面竖幅：底色 + 白圆日 + 黄波带 + 上下横杆（不拉伸画笔：日轮保持正圆，只按 GATE_H 抬位 / 加长底幅）
  const [bg, band, sun] = TOWER_BANNER[lx < 0 ? 1 : 0]
  const fz = 5.1 * ci + 0.06
  const kb = b.solid.gate.at(...gateAt())
  const H = GATE_H
  kb.box(bg, 2.2, 3.6 * H, 0.04, lx, 2.65 * H, fz)
  kb.cyl(sun, 0.62, 0.62, 0.03, 12, lx, 3.55 * H, fz + 0.03, 0, Math.PI / 2)
  kb.box(band, 2.2, 0.32, 0.03, lx, 2.25 * H, fz + 0.03, 0, 0, 0.12)
  kb.box(band, 2.2, 0.18, 0.03, lx, 1.7 * H, fz + 0.03, 0, 0, -0.1)
  for (const y of [0.82, 4.48]) kb.box(BEAM_RED, 2.5, 0.08, 0.08, lx, y * H, fz + 0.04)
  // 夜间金色轮廓：上下两圈檐口角 + 边中跑灯（chase，aPhase 逐盏递增）
  const ck = b.chase.at(...gateAt())
  const ph = ck.phase
  // [檐口外接半径, 檐口高, 起翘, 翼角外伸]（与上面 octRoof / paintRoof 参数一致：octRoof flare = curl · 0.55）
  for (const [r, y, curl, flare] of [[5.9, 9.45, 0.5, 0.275], [6.9, 4.98, 0.4, 0.25]] as const) {
    for (let i = 0; i < 16; i++) {
      const corner = i % 2 === 0
      const j = Math.floor(i / 2)
      const a = ((j + (corner ? 0.5 : 0)) / 8) * Math.PI * 2
      const rr = corner ? r + flare : r * ci
      ck.phase = i / 16
      ck.ball(0xffd27a, 0.14, lx + Math.sin(a) * rr, (y + (corner ? curl : 0.02)) * GATE_H + 0.12, Math.cos(a) * rr, 6, 4)
    }
  }
  ck.phase = ph
  const c = gw(lx, 0)
  contactShadow(b.shadows, c.x, c.z, 14, 14)
}

/** 黄黑腰高检票闸机（中央 |lx| < gateLaneHalf 无障碍通道留空）。 */
function turnstiles(b: ParkBuild, k: Kit): void {
  const lane = MLD_PARK.gateLaneHalf
  for (const side of [-1, 1]) {
    for (let i = 0; i < 6; i++) {
      const lx = side * (lane + 0.2 + i * 1.2)
      k.block(TURN_YELLOW, 0.32, 0.98, 0.7, lx, 0, 0)
      k.block(TURN_BLACK, 0.34, 0.12, 0.74, lx, 0.98, 0)
      k.block(TURN_BLACK, 0.34, 0.16, 0.72, lx, 0.32, 0)
      if (i < 5) k.box(0xb8bcc0, 0.82, 0.05, 0.05, lx + side * 0.6, 0.88, 0.1, 0, 0, side * 0.5)
    }
    // 售票亭（门廊两端，白墙红橙瓦檐、正面售票窗 + 售票处牌）
    const ox = side * 12
    k.block(WHITE_WALL, 6, 3.0, 6.4, ox, 0, 0)
    k.box(EAVE_TILE, 6.6, 0.22, 7.0, ox, 3.1, 0)
    k.block(0xbdb5a5, 6.1, 0.35, 6.5, ox, 0, 0)
    for (const lz of [-3.22, 3.22]) {
      const wz = lz > 0 ? 1 : -1
      for (const wx of [-1.6, 0, 1.6]) {
        const w = gw(ox + wx, lz)
        b.neon.box(WINDOW_GLASS, 1.2, 1.1, 0.06, w.x, 1.75, w.z, MLD_PARK.gate.yaw)
      }
      b.sign.at(...gateAt()).geo(0xffffff, atlasGeo('tickets', 1.8), ox, 2.65, lz + wz * 0.02, wz > 0 ? 0 : Math.PI)
    }
  }
}

/** 吉祥物身高（R3 实际 ≈ 0.93；R1b-5 × MASCOT_ROCK_K = 1.21，托举高 / 云牌随之抬高加宽）。 */
const MASCOT_S = 0.93 * MASCOT_ROCK_K

/** 门前红褐假山台 + 5A 红牌 + 三只皮索家族吉祥物托举 AAAAA 蓝云牌（朝东迎客）。 */
function mascotRock(b: ParkBuild): void {
  const R = MLD_PARK.mascotRock
  const k = b.solid.gate.at(R.x, 0, R.z, MLD_PARK.gate.yaw)
  // R1b-5 雕塑组底座：白石八角台 + 金边（半径 4.0 < 碰撞圆 4.2，占地不变）
  k.cyl(PLINTH, 4.0, 3.92, 0.3, 8, 0, 0, 0, Math.PI / 8)
  k.cyl(GOLD, 3.94, 3.94, 0.06, 8, 0, 0.3, 0, Math.PI / 8)
  // 假山：5 块压扁低模岩团
  // 主岩团压低到 ≈ +1.99：R1b-5 吉祥物 ×1.3 + 云牌加宽后顶高 ≈ 6.5，仍低于门楼女儿墙下沿 7.5 × GATE_H = 9.75。
  const lumps: readonly [number, number, number, number, number][] = [
    [0, 0.7, 0, 3.4, 0.38], [-1.6, 0.9, -1.4, 2.0, 0.7], [1.7, 0.8, -1.2, 2.1, 0.62], [-1.9, 0.6, 1.4, 1.6, 0.6], [1.8, 0.7, 1.5, 1.7, 0.66],
  ]
  lumps.forEach(([x, y, z, r, sy], i) => k.ball(i % 2 ? ROCK2 : ROCK, r, x, y, z, 7, 5, sy, 1.05, 0.92))
  const sk = b.sign.at(R.x, 0, R.z, MLD_PARK.gate.yaw)
  // 吉祥物（天蓝波点背带裤 + 红底白 P 徽 / 粉色紫粉裙橙发），双臂上举托云牌
  // R1b-5：身高 0.93 → MASCOT_S（×1.3，入园 10 秒一眼认出）；托举高 = 站位 1.69 + 0.28 + 2.08·s，云牌 5.6 → 6.6 m
  const PLAQUE_W = 6.6
  const handY = 1.69 + 0.28 + 2.08 * MASCOT_S
  const PLAQUE_Y = handY - 0.05 + (PLAQUE_W / 3.2) / 2
  // 站位：主岩团椭球 (3.57, 1.29, 3.13) 顶面 + 0.02
  const standY = (x: number, z: number) => 0.7 + 1.29 * Math.sqrt(Math.max(0, 1 - (x / 3.57) ** 2 - (z / 3.13) ** 2)) - 0.04
  // R1b-5b 照实拍（vr720_03 / gate_mascot_baidu_02）：只留蓝 + 粉两只（原创卡通造型、实拍配色），去掉薄荷绿恐龙；
  // 蓝仔居左偏前（主角）、粉妞居右，两人四手托住云牌
  const figs: readonly [number, number, 1 | 2][] = [[-1.3, 1.45, 1], [1.4, 1.15, 2]]
  for (const [x, z, kind] of figs) {
    const y = standY(x, z)
    const s = Math.min(MASCOT_S, (handY - 0.28 - y) / 2.08)
    mascot(k, sk, kind, x, y, z, s, handY)
  }
  sk.geo(0xffffff, atlasGeo('aaaaa', PLAQUE_W), 0, PLAQUE_Y, 1.5)
  // 5A 级旅游景区红牌：假山台正面立牌（岩团前沿 ≈ 3.13 之外），加宽到 4.2 m
  k.block(0x6a2a1c, 4.4, 1.3, 0.22, 0, 0.12, 3.6)
  k.block(0xd9a53f, 4.5, 0.08, 0.26, 0, 1.42, 3.6)
  sk.geo(0xffffff, atlasGeo('fiveA', 4.2), 0, 0.78, 3.73)
  contactShadow(b.shadows, R.x, R.z, R.r * 2.4, R.r * 2.4)
  b.glows.add(R.x + 4.6, 0.4, R.z - 2, 0xfff0d0, 1.4, 0.3)
  b.glows.add(R.x + 4.6, 0.4, R.z + 2, 0xfff0d0, 1.4, 0.6)
}

const FACE_DARK = 0x2a1208
const MOUTH = 0x8a1a1a
const TONGUE = 0xf07a8a
const CHEEK = 0xff8a9a

/**
 * 笑脸（局部 +z 朝游客）。眼 / 腮红贴在头球 (hx, hy, hz, hr) 的真实球面上（低模球面片在真球面内侧，贴片必露出）；
 * 嘴为张口 D 形下半盘 + 上排白牙 + 舌头，贴在 (hx, my, mz)。
 */
function smileFace(k: Kit, hx: number, hy: number, hz: number, hr: number, s: number, eyeGap: number, eyeUp: number, my: number, mz: number): void {
  const surf = (dx: number, dy: number) => hz + Math.sqrt(Math.max(0, hr * hr - dx * dx - dy * dy))
  for (const e of [-1, 1]) {
    const ex = e * eyeGap * s
    const ey = eyeUp * s
    const ez = surf(ex, ey)
    k.ball(0xffffff, 0.12 * s, hx + ex, hy + ey, ez - 0.01 * s, 8, 5, 1.15, 1, 0.5)
    k.ball(FACE_DARK, 0.075 * s, hx + ex, hy + ey - 0.01 * s, ez + 0.035 * s, 6, 4, 1.1, 1, 0.5)
    k.ball(0xffffff, 0.026 * s, hx + ex - 0.025 * s, hy + ey + 0.03 * s, ez + 0.075 * s, 4, 3)
    const cx = e * (eyeGap + 0.12) * s
    const cy = ey - 0.19 * s
    k.ball(CHEEK, 0.075 * s, hx + cx, hy + cy, surf(cx, cy) - 0.005 * s, 6, 4, 0.7, 1, 0.4)
  }
  // 下半圆张口笑（CircleGeometry θ ∈ [π, 2π] = 下半盘）+ 上排白牙 + 舌头
  k.geo(MOUTH, new THREE.CircleGeometry(0.17 * s, 10, Math.PI, Math.PI), hx, my, mz)
  k.box(0xffffff, 0.26 * s, 0.04 * s, 0.012 * s, hx, my - 0.02 * s, mz + 0.008 * s)
  k.geo(TONGUE, new THREE.CircleGeometry(0.08 * s, 8, Math.PI, Math.PI), hx, my - 0.08 * s, mz + 0.01 * s)
}

/**
 * 单只吉祥物（脚底 (x, y, z)，尺度 s，局部 +z 朝游客）：0 薄荷绿恐龙、1 天蓝熊仔（波点背带裤 + P 徽）、2 粉色女孩（紫粉裙 + 橙发）。
 * 双臂由肩部直伸到 handY 托住云牌底沿。
 */
function mascot(k: Kit, sk: Kit, kind: 0 | 1 | 2, x: number, y: number, z: number, s: number, handY: number): void {
  // R1b-5b：蓝仔取实拍天蓝（偏亮）、粉妞取实拍糖果粉
  const C = [0x55c490, 0x4aa6ec, 0xf27fb0][kind]
  const DARK = [0x2f9a66, 0x2a74c4, 0xcc5a8a][kind]
  // 脚 + 腿
  for (const e of [-1, 1]) {
    k.ball(DARK, 0.2 * s, x + e * 0.22 * s, y + 0.08 * s, z + 0.08 * s, 7, 4, 0.55, 1, 1.25)
    k.cyl(kind === 1 ? 0x1d4f9a : C, 0.15 * s, 0.14 * s, 0.42 * s, 7, x + e * 0.2 * s, y + 0.06 * s, z)
  }
  const bodyY = y + 0.85 * s
  const headY = y + 1.6 * s
  if (kind === 0) {
    // 恐龙：圆身 + 奶黄肚 + 背棘 + 尾巴；大头 + 前凸吻部（脸在吻部）
    k.ball(C, 0.52 * s, x, bodyY, z, 9, 6, 1.12)
    k.ball(0xf6ecb6, 0.36 * s, x, bodyY - 0.05 * s, z + 0.3 * s, 8, 5, 1.2, 1, 0.5)
    k.ball(C, 0.46 * s, x, headY, z, 9, 6, 1.0)
    k.ball(C, 0.33 * s, x, headY - 0.1 * s, z + 0.3 * s, 8, 5, 0.78, 1.05, 1.0)
    for (const [dy, dz, r] of [[0.48, -0.08, 0.13], [0.3, -0.36, 0.15], [-0.25, -0.5, 0.16], [-0.62, -0.5, 0.14]] as const) {
      k.at(x, headY + dy * s, z + dz * s, 0, -0.75).cone(0xf2c81e, r * s, 0.3 * s, 5)
    }
    k.at(x, y + 0.45 * s, z - 0.45 * s, 0, -1.25).cone(C, 0.24 * s, 0.85 * s, 7)
    // 眼在大头球面上，张口笑在吻部前沿
    smileFace(k, x, headY, z, 0.46 * s, s, 0.2, 0.12, headY - 0.14 * s, z + 0.64 * s)
  } else if (kind === 1) {
    // 天蓝熊仔：蓝头蓝臂 + 圆耳；深蓝背带裤（白波点、白背带扣）+ 胸前红底白 P 圆徽
    k.ball(0x1d4f9a, 0.54 * s, x, bodyY, z, 9, 6, 1.1)
    k.ball(C, 0.4 * s, x, bodyY + 0.42 * s, z - 0.02 * s, 8, 5, 0.8)
    const DOTS: readonly [number, number][] = [[-0.3, -0.25], [0.28, -0.3], [0, -0.42], [-0.26, 0.08], [0.3, 0.05], [-0.42, -0.05], [0.12, -0.16]]
    for (const [dx, dy] of DOTS) {
      const zz = Math.sqrt(Math.max(0, 1 - (dx / 0.54) ** 2 - (dy / 0.6) ** 2)) * 0.54
      k.ball(0xffffff, 0.06 * s, x + dx * s, bodyY + dy * s, z + zz * s + 0.01 * s, 5, 3, 1, 1, 0.45)
    }
    for (const e of [-1, 1]) {
      k.box(0x1d4f9a, 0.1 * s, 0.5 * s, 0.06 * s, x + e * 0.22 * s, bodyY + 0.42 * s, z + 0.33 * s)
      k.ball(0xffffff, 0.045 * s, x + e * 0.22 * s, bodyY + 0.28 * s, z + 0.4 * s, 5, 3)
    }
    sk.geo(0xffffff, atlasGeo('pBadge', 0.34 * s), x, bodyY + 0.12 * s, z + 0.56 * s)
    k.ball(C, 0.48 * s, x, headY + 0.05 * s, z, 9, 6, 0.96)
    for (const e of [-1, 1]) {
      k.ball(C, 0.15 * s, x + e * 0.36 * s, headY + 0.38 * s, z - 0.05 * s, 6, 4, 1, 1, 0.6)
      k.ball(0xf6c0d0, 0.08 * s, x + e * 0.36 * s, headY + 0.38 * s, z + 0.02 * s, 5, 3, 1, 1, 0.5)
    }
    k.ball(0xf6e6c8, 0.24 * s, x, headY - 0.08 * s, z + 0.38 * s, 8, 5, 0.8, 1.15, 0.45)
    smileFace(k, x, headY + 0.05 * s, z, 0.47 * s, s, 0.18, 0.06, headY - 0.15 * s, z + 0.495 * s)
    k.ball(FACE_DARK, 0.06 * s, x, headY - 0.02 * s, z + 0.49 * s, 5, 3, 0.8)
  } else {
    // 粉色女孩：粉身 + 紫粉蓬裙；粉脸 + 橙发（发帽偏后 + 刘海 + 双马尾）
    k.ball(C, 0.42 * s, x, bodyY + 0.12 * s, z, 8, 5, 1.1)
    k.cyl(0xb04a96, 0.62 * s, 0.34 * s, 0.55 * s, 10, x, y + 0.42 * s, z)
    k.cyl(0xd87ab8, 0.64 * s, 0.62 * s, 0.07 * s, 10, x, y + 0.4 * s, z)
    k.ball(0xfbe0d0, 0.46 * s, x, headY + 0.02 * s, z + 0.02 * s, 9, 6, 0.98)
    k.ball(0xf08a28, 0.5 * s, x, headY + 0.1 * s, z - 0.1 * s, 9, 6, 0.98)
    k.ball(0xf08a28, 0.3 * s, x, headY + 0.36 * s, z + 0.22 * s, 7, 4, 0.42, 1.25, 0.8)
    for (const e of [-1, 1]) {
      k.ball(0xf08a28, 0.2 * s, x + e * 0.5 * s, headY + 0.05 * s, z - 0.05 * s, 6, 4, 1.25)
      k.ball(0xe0262a, 0.08 * s, x + e * 0.4 * s, headY + 0.22 * s, z - 0.02 * s, 5, 3)
    }
    smileFace(k, x, headY + 0.02 * s, z + 0.02 * s, 0.46 * s, s, 0.17, 0.02, headY - 0.16 * s, z + 0.456 * s)
  }
  // 双臂：肩 → 托牌（与身同色），手掌（熊仔白手套）
  for (const e of [-1, 1]) {
    const sh = new THREE.Vector3(x + e * 0.4 * s, y + 1.12 * s, z + 0.02 * s)
    const hd = new THREE.Vector3(x + e * 0.68 * s, handY - 0.06, z + 0.06 * s)
    k.beam(C, sh, hd, 0.17 * s)
    k.ball(kind === 1 ? 0xffffff : DARK, 0.14 * s, hd.x, hd.y, hd.z, 6, 4)
  }
}

// ── 围墙 / 城墙 ─────────────────────────────────────────────────────────

/** 园区围墙：白墙灰瓦压顶（与 park-fence 碰撞墙同线，厚 0.6）。 */
function parkFence(b: ParkBuild, a: XZ, c: XZ): void {
  const k = b.solid.gate
  const dx = c[0] - a[0]
  const dz = c[1] - a[1]
  const len = Math.hypot(dx, dz)
  const ry = Math.atan2(dx, dz)
  const mx = (a[0] + c[0]) / 2
  const mz = (a[1] + c[1]) / 2
  k.block(0xbdb5a5, 0.7, 0.5, len, mx, 0, mz, ry)
  k.block(WHITE_WALL, 0.5, 2.0, len, mx, 0.5, mz, ry)
  k.box(0x4e5a5e, 0.9, 0.18, len + 0.2, mx, 2.58, mz, ry)
  const n = Math.max(1, Math.round(len / 4))
  for (let i = 0; i <= n; i++) {
    const t = i / n
    k.block(0xd8d2c4, 0.66, 2.55, 0.5, a[0] + dx * t, 0, a[1] + dz * t, ry)
  }
}

const BED_FLOWERS = [0xe05a78, 0xf2c81e, 0xf08aa0, 0xffffff, 0xe8562a, 0xc8304a] as const
const BED_GREEN = [0x4f8a3a, 0x5a9444, 0x46803a] as const

/**
 * 白围墙前（side = 墙左法向 (−dz, dx) 的符号，指向广场一侧）：条石镶边低花坛（四季花灌丛）+ 墙根绿篱 + 一排行道树。
 * 直接写入 b.trees（不受 plantTrees 的门前清空圆限制），行道树进 extra 碰撞。
 */
function fencePlanting(b: ParkBuild, a: XZ, c: XZ, side: number): void {
  const k = b.solid.gate
  const dx = c[0] - a[0]
  const dz = c[1] - a[1]
  const len = Math.hypot(dx, dz)
  const tx = dx / len
  const tz = dz / len
  const nx = (-tz) * side
  const nz = tx * side
  const ry = Math.atan2(dx, dz)
  // 起点让开八角阁楼（门楼两端），终点让开环路
  const t0 = 5
  const t1 = len - 3
  const at = (t: number, o: number): [number, number] => [a[0] + tx * t + nx * o, a[1] + tz * t + nz * o]
  // 花坛：条石镶边 + 深色种植土（离墙 1.9 m，宽 1.5 m，高 0.34 m）
  const [mx, mz] = at((t0 + t1) / 2, 1.9)
  k.block(0xc9c1b0, 1.7, 0.3, t1 - t0 + 0.2, mx, 0, mz, ry)
  k.block(0x5a4232, 1.4, 0.34, t1 - t0, mx, 0, mz, ry)
  let n = 0
  for (let t = t0 + 0.5; t < t1 - 0.3; t += 1.05) {
    for (const o of [1.55, 2.25]) {
      const [x, z] = at(t + (o > 2 ? 0.5 : 0), o)
      b.trees.bush.push({ x, z, s: 0.42 + ((n * 37) % 10) * 0.012, rot: n * 1.7, tint: 1, color: BED_FLOWERS[n % BED_FLOWERS.length], y: 0.34 })
      n++
    }
  }
  // 墙根绿篱
  for (let t = t0; t < t1; t += 1.6) {
    const [x, z] = at(t, 0.75)
    b.trees.bush.push({ x, z, s: 0.62, rot: t * 0.9, tint: 1, color: BED_GREEN[Math.floor(t) % 3] })
  }
  // 行道树（离墙 4.3 m，间距 6 m；树位纯数据，树池压到排队迷宫就不种）
  for (const { x, z, s, rot } of fenceTreeSpots(a, c, side)) {
    if (mazeYield(x, z, FENCE_TREE_RING_R)) continue
    b.trees.round.push({ x, z, s, rot, tint: 0.95 })
    b.extra.push({ kind: 'circle', x, z, r: 0.28 * s, label: 'tree' })
    k.cyl(0xb8b0a0, FENCE_TREE_RING_R, FENCE_TREE_RING_R, 0.14, 8, x, 0, z)
  }
}

/** 中国城南侧仿古城墙（外侧 = 停车场一侧垛口，内侧矮女儿墙）。R1b-5b：同中国城白灰毛石（照实拍，非青灰 / 米黄）。 */
function cityWall(b: ParkBuild): void {
  const W = MLD_PARK.cityWall
  const k = b.solid.china.at()
  k.pat = PATTERN_INDEX.ashlar
  for (let i = 1; i < W.length; i++) crenelWall(k, W[i - 1], W[i], 5.5, 1.6, 0xdcdbd5, 0, WALL_ASHLAR)
}

// ── 返程落客港湾 ────────────────────────────────────────────────────────

function returnStop(b: ParkBuild): BusModel {
  const P = MLD_PARK
  const sh = P.returnShelter
  const k = b.solid.gate
  const n = b.neon
  // 候车亭：后墙（北面挂返程牌）、悬挑屋面、前柱、长椅、顶棚灯带
  const backZ = sh.z - 1.35
  k.block(IRON, 9.4, 0.25, 0.44, sh.x, 0, backZ)
  k.block(0x9fbcc0, 9.0, 2.35, 0.08, sh.x, 0.25, backZ)
  k.box(IRON, 9.4, 0.12, 0.46, sh.x, 2.66, backZ)
  for (const x of [-4.6, -1.5, 1.5, 4.6]) k.block(IRON, 0.12, 2.75, 0.44, sh.x + x, 0, backZ)
  k.box(0x1f5e50, 3.9, 2.05, 0.08, sh.x, 1.48, backZ - 0.27)
  b.sign.geo(0xffffff, atlasGeo('returnSign', 3.7), sh.x, 1.48, backZ - 0.32, Math.PI)
  k.box(0x2f6a5a, 10.2, 0.22, 3.9, sh.x, 2.96, sh.z + 0.4)
  k.box(GOLD, 10.3, 0.08, 4.0, sh.x, 2.82, sh.z + 0.4)
  n.box(WARM, 9.9, 0.07, 0.05, sh.x, 2.8, sh.z + 2.38)
  n.box(0xfff0d0, 8.6, 0.04, 0.18, sh.x, 2.76, sh.z + 0.5)
  for (const x of [-4.7, 4.7]) {
    k.cyl(IRON, 0.08, 0.08, 2.85, 8, sh.x + x, 0, sh.z + 1.4)
    b.extra.push({ kind: 'circle', x: sh.x + x, z: sh.z + 1.4, r: 0.12, label: 'return-shelter-post' })
  }
  k.box(0x8a6a48, 6.2, 0.1, 0.6, sh.x, 0.48, sh.z - 0.75)
  k.box(0x8a6a48, 6.2, 0.5, 0.08, sh.x, 0.78, sh.z - 1.02)
  for (const x of [-2.8, 0, 2.8]) k.block(IRON, 0.08, 0.43, 0.5, sh.x + x, 0, sh.z - 0.75)
  for (let i = 0; i < 5; i++) b.glows.add(sh.x - 4 + i * 2, 2.72, sh.z + 0.5, 0xfff0d0, 0.8, i / 5)
  b.pools.plane(0xfff0d0, 11, 5, sh.x, 0.1, sh.z + 0.5, 0, -Math.PI / 2)
  contactShadow(b.shadows, sh.x, sh.z + 0.3, 11, 4.6)
  // 站牌柱（双面返程牌）：候车亭东侧、车尾之外，不挡大巴侧身字样。
  const px = sh.x + MLD_RETURN_PYLON_DX
  const pz = sh.z + 1.0
  k.block(0x1f5e50, 0.7, 3.7, 0.5, px, 0, pz)
  k.box(GOLD, 0.78, 0.1, 0.58, px, 3.72, pz)
  for (const f of [-1, 1]) {
    b.sign.geo(0xffffff, atlasGeo('returnSign', 1.5, 0.75), px, 2.95, pz + f * 0.26, f > 0 ? 0 : Math.PI)
    n.box(WARM, 0.05, 3.2, 0.05, px + f * 0.37, 1.85, pz + 0.26)
  }
  b.glows.add(px, 3.85, pz, 0xffc070, 0.9, 0.1)
  // 上车光圈：车门前地面金色呼吸环
  const door = returnDoorPoint()
  b.chase.phase = 0.25
  b.chase.geo(0xffc96a, new THREE.RingGeometry(0.82, 1.0, 40).rotateX(-Math.PI / 2), door.x, 0.11, door.z)
  b.chase.geo(0xffc96a, new THREE.RingGeometry(0.36, 0.44, 28).rotateX(-Math.PI / 2), door.x, 0.11, door.z)
  b.pools.plane(0xffc96a, 3.2, 3.2, door.x, 0.1, door.z, 0, -Math.PI / 2)

  // 常驻返程大巴：车门常开，车灯随昼夜。
  const bus = createBus()
  bus.group.position.set(P.returnBus.x, 0, P.returnBus.z)
  bus.group.rotation.y = P.returnBus.yaw
  bus.group.name = 'mld-return-bus'
  bus.group.traverse(o => {
    o.castShadow = true
  })
  bus.setDoor(1)
  bus.setFade(1)
  bus.setWheelSpin(0)
  b.root.add(bus.group)
  let lastNight = -1
  b.animators.push((_t, _dt, night) => {
    if (Math.abs(night - lastNight) < 0.004) return
    lastNight = night
    bus.setLights(night, false)
  })
  return bus
}

// ── 入口 ────────────────────────────────────────────────────────────────

export interface EntranceHandle {
  bus: BusModel
}

// ── R3 广场版式（坐标 / 碰撞全在 spec.ts GATE_LAYOUT） ────────────────────────────

/** 闸机外南北两组主题排队栏（朱红立柱 + 金帽 + 翠绿扶手，S 形 2 道），沿 #148 走向。 */
function queueGroups(b: ParkBuild): void {
  const [ox, oz] = gateRoadPoint(0, 0)
  const p = place(b, 'gate', ox, oz, GATE_QUEUE_YAW)
  const { s0, s1, rails } = GATE_QUEUE
  const pitch = rails[1] - rails[0]
  queueLanes(p, 'gate', rails[0], 1, 2, pitch, s0, s1)
  queueLanes(p, 'gate', -rails[0], -1, 2, pitch, s0, s1)
}

const KIOSK_TONES: readonly (readonly [number, number, readonly [number, number]])[] = [
  [0xf2efe6, 0x2f8a56, [0xd8452f, 0xf4eee4]],
  [0xf4e2b8, 0xd8452f, [0x2f7fc0, 0xf4eee4]],
  [0xf2efe6, 0xf0b23a, [0x3a9a5e, 0xf4eee4]],
]
const TALL_BANNERS = [0x2f6fc0, 0xd8452f, 0xf2b23a] as const

/** 7.5 m 高旗杆 + 竖幅（纯色 + 白边 + 金顶球），布面进 cloth 随风。 */
function tallBanner(p: Place, color: number, phase: number): void {
  const k = p.k
  k.cyl(0xe8e6e0, 0.09, 0.07, 7.5, 6, 0, 0, 0)
  k.cyl(0xc9c1b0, 0.3, 0.3, 0.3, 8, 0, 0, 0)
  k.ball(GOLD, 0.14, 0, 7.6, 0, 6, 4)
  for (const y of [7.1, 3.7]) k.box(0x5a5e60, 0.05, 0.05, 1.1, 0, y, 0.52)
  p.cloth.phase = phase
  p.cloth.plane(color, 1.0, 3.3, 0, 5.4, 0.56, Math.PI / 2)
  p.cloth.plane(0xf4eee4, 1.02, 0.14, 0, 3.8, 0.56, Math.PI / 2)
}

function plazaProps(b: ParkBuild): void {
  let seed = 0x6a7e0644
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0
    return seed / 4294967296
  }
  let flagI = 0
  for (const it of GATE_LAYOUT.props) {
    const p = place(b, 'gate', it.at[0], it.at[1], it.yaw)
    const tone = it.tone ?? 0
    switch (it.kind) {
      case 'kiosk': {
        const [body, roof, awning] = KIOSK_TONES[tone % KIOSK_TONES.length]
        kiosk(p, body, roof, awning)
        break
      }
      case 'map-board':
        mapBoard(p)
        break
      case 'flowerbed':
        flowerbed(p, 'round', rnd)
        break
      case 'parasol':
        parasol(p, 0, 0, PROP_COLORS.parasols[tone % PROP_COLORS.parasols.length])
        break
      case 'signpost':
        signpost(p)
        break
      case 'flag-tall':
        tallBanner(p, TALL_BANNERS[tone % TALL_BANNERS.length], (flagI++ * 0.37) % 1)
        break
    }
  }
  // 假山周边高棕榈（手种：不受门前清空圆限制），树干进碰撞
  GATE_LAYOUT.palms.forEach(([x, z], i) => {
    const s = 1.0 + (i % 3) * 0.09
    b.trees.palm.push({ x, z, s, rot: i * 1.31, tint: 1 })
    b.extra.push({ kind: 'circle', x, z, r: 0.34 * s, label: 'gate-palm' })
  })
}

/**
 * R1b-6a 修 2：正门 → 中国城湖滨步道摆件（版式见 promenade.ts，落点已过 freeSpot / 视廊 / 机位）。
 * place(b, 'gate') → 部件按几何就近进柱廊簇（[112, 254.7] r 40 + 20 m 边距），不新增 DC。
 */
function promenadeProps(b: ParkBuild): void {
  let seed = 0x9e3c0644
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0
    return seed / 4294967296
  }
  for (const it of PROMENADE_LAYOUT.props) {
    const p = place(b, 'gate', it.at[0], it.at[1], it.yaw)
    switch (it.kind) {
      case 'kiosk': {
        const [body, roof, awning] = KIOSK_TONES[(it.tone + 1) % KIOSK_TONES.length]
        kiosk(p, body, roof, awning)
        break
      }
      case 'balloon':
        balloonStall(p, rnd)
        break
      case 'flowerbed':
        flowerbed(p, it.tone % 2 ? 'planter' : 'round', rnd)
        break
      case 'signpost':
        signpost(p)
        break
      case 'pennant':
        flagPole(p, 'pennant', PROP_COLORS.flags[it.tone % PROP_COLORS.flags.length], (it.tone * 0.29) % 1)
        break
      case 'bench':
        bench(p, 'wood')
        break
      case 'lamp':
        lampPost(p, 'candy', it.tone % 2 ? TALL_BANNERS[it.tone % TALL_BANNERS.length] : undefined)
        break
    }
  }
  b.extra.push(...PROMENADE_OBSTACLES)
  b.clear.push(...PROMENADE_CLEAR)
}

/** 门楼长廊 + 八角阁 + 闸机 + 假山台 + 围墙绿篱 + 中国城南城墙 + R3 排队栏 / 广场道具 / 棕榈（部件进簇流式）。 */
function gateA(b: ParkBuild): void {
  const k = b.solid.gate.at(...gateAt())
  const kt = tall(k)
  colonnade(b, kt)
  for (const side of [-1, 1]) octTower(b, kt, side * MLD_PARK.gateTowerX)
  turnstiles(b, k)
  mascotRock(b)
  queueGroups(b)
  plazaProps(b)
  promenadeProps(b)
  b.extra.push(...GATE_SPEC.obstacles)
  parkFence(b, MLD_PARK.fenceNorth[0], MLD_PARK.fenceNorth[1])
  parkFence(b, MLD_PARK.fenceSouth[0], MLD_PARK.fenceSouth[1])
  // 北墙（104.4,228.6 → 138.7,221.5）左法向朝南 = 广场侧；南墙（104.4,280.8 → 106.8,320.6）左法向朝西 = 园内 → 取反朝东
  fencePlanting(b, MLD_PARK.fenceNorth[0], MLD_PARK.fenceNorth[1], 1)
  fencePlanting(b, MLD_PARK.fenceSouth[0], MLD_PARK.fenceSouth[1], -1)
  cityWall(b)
  // 门楼前后不种树（门道 + 假山台视线）
  const g = MLD_PARK.gate
  b.clear.push({ x: g.x, z: g.z, r: 30 })
}

/** 正门片区（R3）：spec 纯数据 + ParkBuild 构建（R4 前仍走 LegacyLandAdapter 入口，簇路由不变）。 */
export const gateLand: LegacyLandAdapter & { readonly spec: typeof GATE_SPEC } = {
  land: 'gate',
  spec: GATE_SPEC,
  build: (b: ParkBuild) => gateA(b),
}

/** 返程落客港湾 + 常驻大巴（base 常驻：上车点任何时刻都在；大巴资源由调用方 dispose）。须紧随 gateLand 调用（与旧 buildEntrance 顺序一致）。 */
export function buildReturnStop(b: ParkBuild): EntranceHandle {
  return { bus: returnStop(b) }
}
