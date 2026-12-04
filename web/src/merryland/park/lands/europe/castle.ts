// @frame plan
/**
 * 熊猫城堡（europe.panda · 步行参观）：占地不动（7.6 × 7.6 m，西贴威尼斯商店、东临湖、南接支路），体量往高里做。
 * - 主堡：深蓝紫墙 9.6 m + 奶油腰线 / 檐口 + 雉堞；正面拱门洞（真开洞，参观从这里进）+ 熊猫王冠徽 + 「熊猫城堡」牌；
 * - 四塔：前双塔砖红锥顶 ≈ 17 m、西北鹅黄塔灰锥、东北细塔珊瑚锥；中央钟楼 15 m（钟面停在 4 点 = 16:00 专线）+ 砖红方尖顶 20.7 m + 旗；
 * - 室内（参观看得见）：竹林廊、魔镜墙、水晶球（夜里发光）、红毯；门口一对熊猫卫兵、左塔售票窗；
 * - 移动档：去雉堞 / 卫兵 / 尖顶小塔 / 侧面钟面，竹子减半，圆体降段数。
 */
import * as THREE from 'three'
import { MLD_SITES } from '../../../contract.ts'
import { GOLD, WIN, frontToRoad, glow, place, shade, sign, type Kit, type ParkBuild, type Place } from '../../kits/legacy.ts'
import { registerTour, tourDuration } from '../../kits/ride-parts-europe-mantuoluo.ts'
import { PATTERN_INDEX } from '../../core/types.ts'
import { rideHeightK } from '../../life/ride-phase.ts'

const WALL = 0x3a467a
const TOWER = 0x343d70
const DEEP = 0x2e3866
const STONE = 0x5c6f7b
const BRICK = 0xb84a39
const CREAM = 0xf4ebd9
const YELLOW = 0xf2c94c
const CORAL = 0xe88d82
const BLACK = 0x1c1c22
const WHITE = 0xfafafa
const BAMBOO = 0x6aa84f
const MIRROR = 0xbcd4ff
const CRYSTAL = 0xb48cff

/** 主堡外廓（局部，前 = +z）。 */
const KX = 3.4
const KZ0 = -3.6
const KZ1 = 2.4
/** 室内地坪 / 顶棚 / 墙顶。 */
const FLOOR = 0.45
const CEIL = 4.6
const TOP = 9.6
/** 门洞：半宽、起拱高、拱半径。 */
const GATE_HW = 1.0
const GATE_SPRING = 2.9
/** 前塔中心 x / z / 半径；钟楼中心 z。 */
const FT_X = 2.65
const FT_Z = 2.45
const FT_R = 1.15
const CLOCK_Z = -0.9
/** 水晶球（室内中心）。 */
const BALL = { x: 0, y: 1.75, z: -0.9 } as const
/** 魔镜 x。 */
const MIRROR_X = [-0.95, 0, 0.95] as const

/** europe.panda 的 cycleS（spec.ts）。 */
const PANDA_CYCLE_S = 60

/** 拱窗（贴墙面片）：奶油窗套 + 半圆拱头 + 窗光（neon）；k / neon 已转到墙面局部（+z 朝外）。每扇 8 + 8 △。 */
function archWindow(k: Kit, neon: Kit, w: number, h: number, y: number): void {
  k.plane(CREAM, w + 0.3, h + 0.2, 0, y, 0.012)
  k.geo(CREAM, new THREE.CircleGeometry(w / 2 + 0.15, 6, 0, Math.PI), 0, y + h / 2 + 0.1, 0.012)
  neon.plane(WIN, w, h, 0, y, 0.03)
  neon.geo(WIN, new THREE.CircleGeometry(w / 2, 6, 0, Math.PI), 0, y + h / 2, 0.03)
}

/** 圆塔：塔身 + 挑檐托 + 女墙箍 + 锥顶 + 金顶珠；返回锥顶尖高。圆体都不封盖（上下盖被锥顶 / 地面挡住）。 */
function tower(k: Kit, kw: Kit, kr: Kit, x: number, z: number, r: number, h: number, wall: number, roof: number, coneH: number, seg: number): number {
  kw.cyl(wall, r, r, h, seg, x, 0, z, 0, 0, 0, true)
  k.cyl(CREAM, r, r + 0.28, 0.45, seg, x, h - 0.9, z, 0, 0, 0, true)
  kw.cyl(wall, r + 0.28, r + 0.28, 0.55, seg, x, h - 0.45, z, 0, 0, 0, true)
  k.cyl(CREAM, r + 0.34, r + 0.34, 0.12, seg, x, h + 0.08, z, 0, 0, 0, true)
  kr.cone(roof, r + 0.5, coneH, seg, x, h + 0.1, z)
  const tip = h + 0.1 + coneH
  k.ball(GOLD, 0.14, x, tip, z, 5, 3)
  return tip
}

/** 塔身窄窗（朝角度 a 的塔面，a = 0 朝局部 +z）。 */
function slit(p: Place, x: number, z: number, r: number, a: number, y: number): void {
  const sx = Math.sin(a)
  const cz = Math.cos(a)
  p.neon.plane(WIN, 0.34, 0.85, x + sx * (r + 0.01), y, z + cz * (r + 0.01), a)
  p.k.box(CREAM, 0.6, 0.1, 0.18, x + sx * (r + 0.04), y - 0.48, z + cz * (r + 0.04), a)
}

/** 熊猫王冠徽（法线 +z，中心在原点）：奶油盾 + 白脸 + 黑耳黑眼圈 + 金冠。 */
function crest(k: Kit, seg: number): void {
  k.geo(GOLD, new THREE.CircleGeometry(0.95, seg), 0, 0, 0.04)
  k.geo(CREAM, new THREE.CircleGeometry(0.86, seg), 0, 0, 0.06)
  k.ball(WHITE, 0.58, 0, -0.05, 0.14, 7, 4, 0.9, 1, 0.35)
  for (const e of [-1, 1]) {
    k.ball(BLACK, 0.2, e * 0.46, 0.42, 0.12, 5, 3, 1, 1, 0.5)
    k.ball(BLACK, 0.14, e * 0.2, 0.02, 0.32, 5, 3, 1.3, 1, 0.4)
  }
  k.box(BLACK, 0.12, 0.08, 0.06, 0, -0.2, 0.34)
  k.box(GOLD, 0.7, 0.14, 0.08, 0, 0.62, 0.16)
  for (const x of [-0.27, 0, 0.27]) k.cone(GOLD, 0.09, x === 0 ? 0.34 : 0.24, 4, x, 0.68, 0.16)
}

/** 钟面（法线 +z，中心在原点）：金框 + 发光表盘（neon）+ 指针停 4 点 + 熊猫耳。 */
function clockFace(k: Kit, neon: Kit, seg: number): void {
  k.geo(GOLD, new THREE.CircleGeometry(1.05, seg), 0, 0, 0.04)
  neon.geo(0xfff4dc, new THREE.CircleGeometry(0.9, seg), 0, 0, 0.06)
  // 时针指 4 点（从 12 点顺时针 120°），分针指 12
  k.box(BLACK, 0.09, 0.5, 0.04, Math.sin((2 * Math.PI) / 3) * 0.25, Math.cos((2 * Math.PI) / 3) * 0.25, 0.09, 0, 0, -(2 * Math.PI) / 3)
  k.box(BLACK, 0.07, 0.72, 0.04, 0, 0.36, 0.1)
  for (const e of [-1, 1]) k.ball(BLACK, 0.26, e * 0.78, 0.82, 0.02, 5, 3, 1, 1, 0.5)
}

/** 熊猫卫兵（立在矮台上，面朝 +z）：白身黑四肢 + 黑耳眼圈 + 金肩带。 */
function pandaGuard(k: Kit): void {
  k.ball(WHITE, 0.3, 0, 0.32, 0, 6, 4, 1.05)
  k.ball(WHITE, 0.24, 0, 0.82, 0.02, 6, 4)
  for (const e of [-1, 1]) {
    k.ball(BLACK, 0.09, e * 0.18, 1.02, 0, 4, 2)
    k.ball(BLACK, 0.07, e * 0.09, 0.85, 0.2, 4, 2, 1.3, 1, 0.5)
    k.ball(BLACK, 0.11, e * 0.27, 0.42, 0.06, 4, 3, 1.6)
  }
  k.box(GOLD, 0.62, 0.08, 0.06, 0, 0.5, 0.27, 0, 0, 0.5)
}

export function buildPandaCastle(b: ParkBuild): void {
  const bc = MLD_SITES.blueCastle
  const desk = b.toon.tier === 'desktop'
  const seg = desk ? 10 : 8
  const ry = frontToRoad(bc.x, bc.z, bc.rot, bc.hd)
  // R1b-6 L2 地标竖向夸张：城堡联排（town 簇，SCALE-PLAN §2 marcoPlaza k）；招牌字只抬位不拉伸
  const p = place(b, 'europe', bc.x, bc.z, ry, undefined, rideHeightK('marcoPlaza'))
  const k = p.k
  // 纹样在 shader 里（aPat），不加三角：墙 / 塔身 ashlar 石块、锥顶 scales 鳞瓦、钟楼方尖顶 tile-rows
  const ka = k.at()
  ka.pat = PATTERN_INDEX.ashlar
  const kr = k.at()
  kr.pat = PATTERN_INDEX.scales
  const kt = k.at()
  kt.pat = PATTERN_INDEX['tile-rows']
  const W = KX * 2

  // ── 基座 + 台阶（台阶在占地内，门外 2 m 起留给排队） ──
  ka.block(STONE, W + 0.3, FLOOR, KZ1 - KZ0 + 0.3, 0, 0, (KZ0 + KZ1) / 2)
  for (let s = 0; s < 3; s++) ka.block(STONE, 2.5, FLOOR - s * 0.15, 0.36, 0, 0, KZ1 + 0.15 + s * 0.36)
  for (const e of [-1, 1]) k.block(STONE, 0.3, FLOOR + 0.1, 1.15, e * 1.4, 0, KZ1 + 0.55)

  // ── 底层厅：侧墙 / 后墙 + 开洞前墙（拉伸挤出）；上层实体 ──
  for (const e of [-1, 1]) ka.block(WALL, 0.5, CEIL - FLOOR, KZ1 - KZ0, e * (KX - 0.25), FLOOR, (KZ0 + KZ1) / 2)
  ka.block(WALL, W - 1, CEIL - FLOOR, 0.5, 0, FLOOR, KZ0 + 0.25)
  {
    const s = new THREE.Shape()
    const fw = 1.65
    s.moveTo(-fw, FLOOR)
    s.lineTo(-GATE_HW, FLOOR)
    s.lineTo(-GATE_HW, GATE_SPRING)
    s.absarc(0, GATE_SPRING, GATE_HW, Math.PI, 0, true)
    s.lineTo(GATE_HW, FLOOR)
    s.lineTo(fw, FLOOR)
    s.lineTo(fw, CEIL)
    s.lineTo(-fw, CEIL)
    s.closePath()
    ka.geo(WALL, new THREE.ExtrudeGeometry(s, { depth: 0.4, bevelEnabled: false, curveSegments: desk ? 8 : 5 }), 0, 0, KZ1 - 0.4)
  }
  ka.block(WALL, W, TOP - CEIL, KZ1 - KZ0, 0, CEIL, (KZ0 + KZ1) / 2)
  // 腰线 / 檐口 / 墙脚线
  k.box(CREAM, W + 0.3, 0.3, KZ1 - KZ0 + 0.3, 0, CEIL + 0.05, (KZ0 + KZ1) / 2)
  k.box(CREAM, W + 0.5, 0.4, KZ1 - KZ0 + 0.5, 0, TOP - 0.1, (KZ0 + KZ1) / 2)
  // 门拱框：奶油半环 + 壁柱 + 拱心石；吊起的闸门栅
  k.geo(CREAM, new THREE.TorusGeometry(GATE_HW + 0.12, 0.15, 4, desk ? 10 : 6, Math.PI), 0, GATE_SPRING, KZ1 + 0.04)
  for (const e of [-1, 1]) k.block(CREAM, 0.3, GATE_SPRING - FLOOR, 0.16, e * (GATE_HW + 0.12), FLOOR, KZ1 + 0.06)
  k.box(CREAM, 0.36, 0.46, 0.24, 0, GATE_SPRING + GATE_HW + 0.24, KZ1 + 0.08)
  if (desk) {
    for (let i = -2; i <= 2; i++) k.box(BLACK, 0.06, 0.5, 0.06, i * 0.36, GATE_SPRING + 0.7 - Math.abs(i) * 0.12, KZ1 - 0.2)
    k.box(BLACK, 1.6, 0.06, 0.06, 0, GATE_SPRING + 0.48, KZ1 - 0.2)
  }

  // ── 正面：招牌 + 王冠徽 + 顶层拱窗 ──
  k.box(DEEP, 2.7, 0.78, 0.1, 0, 5.3, KZ1 + 0.05)
  k.box(GOLD, 2.86, 0.08, 0.12, 0, 5.72, KZ1 + 0.06)
  sign(p, 'panda', 2.4, 0, 5.3, KZ1 + 0.12)
  crest(k.at(0, 6.95, KZ1 + 0.02), desk ? 12 : 10)
  archWindow(k.at(0, 0, KZ1 + 0.03), p.neon.at(0, 0, KZ1 + 0.03), 0.6, 0.9, 8.5)

  // ── 侧面 / 背面拱窗（东面朝湖、北面朝湖心，远看也是城堡） ──
  for (const e of [-1, 1]) {
    const sk = k.at(e * (KX + 0.03), 0, 0, (e * Math.PI) / 2)
    const sn = p.neon.at(e * (KX + 0.03), 0, 0, (e * Math.PI) / 2)
    // 侧面局部 x 轴 = 沿墙方向；e = +1 时局部 x → 世界 −z
    for (const z of [-1.3, 0.5]) archWindow(sk.at(-e * z, 0, 0), sn.at(-e * z, 0, 0), 0.6, 1.0, 6.2)
    if (desk) archWindow(sk.at(-e * -0.4, 0, 0), sn.at(-e * -0.4, 0, 0), 0.55, 1.1, 2.4)
  }
  archWindow(k.at(0, 0, KZ0 - 0.03, Math.PI), p.neon.at(0, 0, KZ0 - 0.03, Math.PI), 0.6, 1.0, 6.4)

  // ── 雉堞（移动档：整条女墙） ──
  const crenel = (x0: number, z0: number, x1: number, z1: number) => {
    const len = Math.hypot(x1 - x0, z1 - z0)
    const a = Math.atan2(x1 - x0, z1 - z0)
    if (!desk) {
      k.block(WALL, 0.3, 0.55, len, (x0 + x1) / 2, TOP + 0.1, (z0 + z1) / 2, a)
      return
    }
    const n = Math.max(1, Math.round(len / 0.8))
    for (let i = 0; i < n; i++) {
      const f = (i + 0.5) / n
      k.block(WALL, 0.34, 0.6, 0.42, x0 + (x1 - x0) * f, TOP + 0.1, z0 + (z1 - z0) * f, a)
    }
  }
  crenel(-1.45, KZ1 + 0.1, 1.45, KZ1 + 0.1)
  for (const e of [-1, 1]) crenel(e * (KX + 0.1), KZ0 + 1.3, e * (KX + 0.1), FT_Z - FT_R - 0.2)
  crenel(-1.6, KZ0 - 0.1, 1.6, KZ0 - 0.1)

  // ── 四塔 ──
  for (const e of [-1, 1]) {
    const x = e * FT_X
    tower(k, ka, kr, x, FT_Z, FT_R, 11.4, TOWER, BRICK, 5.4, seg)
    for (const [a, y] of [[0, 3.2], [0, 6.3], [e * Math.PI / 2, 6.3]] as const) slit(p, x, FT_Z, FT_R, a, y)
    // 尖顶小旗
    p.cloth.plane(e < 0 ? YELLOW : BRICK, 0.7, 0.42, x + 0.38, 17.25, FT_Z)
    k.cyl(BLACK, 0.035, 0.035, 0.9, 4, x, 16.85, FT_Z)
  }
  tower(k, ka, kr, -2.7, KZ0 + 0.75, 1.0, 10.4, YELLOW, STONE, 3.4, seg)
  slit(p, -2.7, KZ0 + 0.75, 1.0, -Math.PI / 2, 7.2)
  tower(k, ka, kr, 2.75, KZ0 + 0.7, 0.85, 12.0, TOWER, CORAL, 4.0, seg)
  slit(p, 2.75, KZ0 + 0.7, 0.85, Math.PI / 2, 10.6)

  // ── 中央钟楼 + 砖红方尖顶 + 旗 ──
  {
    const CW = 3.0
    const CH = 15.0
    ka.block(DEEP, CW, CH - TOP, CW, 0, TOP, CLOCK_Z)
    for (const ex of [-1, 1]) for (const ez of [-1, 1]) k.block(CREAM, 0.26, CH - TOP, 0.26, ex * (CW / 2 - 0.08), TOP, CLOCK_Z + ez * (CW / 2 - 0.08))
    k.box(CREAM, CW + 0.5, 0.36, CW + 0.5, 0, CH + 0.1, CLOCK_Z)
    kt.cone(BRICK, (CW + 0.4) * Math.SQRT1_2, 5.4, 4, 0, CH + 0.28, CLOCK_Z, Math.PI / 4)
    const tip = CH + 0.28 + 5.4
    k.ball(GOLD, 0.2, 0, tip, CLOCK_Z, 6, 4)
    k.cyl(BLACK, 0.04, 0.04, 1.9, 4, 0, tip, CLOCK_Z)
    p.cloth.plane(YELLOW, 1.25, 0.75, 0.66, tip + 1.45, CLOCK_Z)
    const faces = desk ? [0, Math.PI / 2, -Math.PI / 2, Math.PI] : [0, Math.PI]
    for (const a of faces) {
      const fx = Math.sin(a) * (CW / 2 + 0.02)
      const fz = CLOCK_Z + Math.cos(a) * (CW / 2 + 0.02)
      clockFace(k.at(fx, 12.4, fz, a), p.neon.at(fx, 12.4, fz, a), desk ? 12 : 10)
      // 钟面下：一扇小拱窗（夜里一圈亮）
      archWindow(k.at(fx, 0, fz, a), p.neon.at(fx, 0, fz, a), 0.4, 0.75, 10.4)
    }
    if (desk) for (const ex of [-1, 1]) for (const ez of [-1, 1]) {
      k.cone(BRICK, 0.24, 1.2, 4, ex * (CW / 2 + 0.18), CH + 0.28, CLOCK_Z + ez * (CW / 2 + 0.18), Math.PI / 4)
    }
  }

  // ── 门口：熊猫卫兵（桌面）+ 左塔售票窗 + 门灯 ──
  if (desk) for (const e of [-1, 1]) pandaGuard(k.at(e * 1.4, FLOOR + 0.1, KZ1 + 0.85, -e * 0.35))
  {
    const tx = -FT_X
    const tz = FT_Z + FT_R - 0.05
    k.box(CREAM, 1.0, 1.25, 0.22, tx, 1.55, tz)
    p.neon.box(0xffe7b0, 0.72, 0.62, 0.06, tx, 1.65, tz + 0.12)
    k.box(STONE, 1.05, 0.08, 0.3, tx, 1.24, tz + 0.16)
    k.box(BRICK, 1.2, 0.08, 0.5, tx, 2.32, tz + 0.22, 0, 0.35)
    glow(p, tx, 1.7, tz + 0.5, 0xffe2a8, 0.9)
  }
  for (const e of [-1, 1]) {
    k.box(BLACK, 0.08, 0.36, 0.1, e * 1.38, 2.75, KZ1 + 0.08)
    p.neon.box(0xffd890, 0.2, 0.3, 0.2, e * 1.38, 2.45, KZ1 + 0.16)
    glow(p, e * 1.38, 2.45, KZ1 + 0.4, WIN, 0.9)
  }

  // ── 室内：红毯 → 水晶球 → 魔镜墙；两侧竹林廊 ──
  k.box(BRICK, 1.3, 0.02, KZ1 - 0.4 - BALL.z - 0.7, 0, FLOOR + 0.01, (KZ1 - 0.4 + BALL.z + 0.7) / 2)
  k.geo(GOLD, new THREE.CircleGeometry(0.95, seg).rotateX(-Math.PI / 2), BALL.x, FLOOR + 0.025, BALL.z)
  k.cyl(STONE, 0.36, 0.22, 0.85, 8, BALL.x, FLOOR, BALL.z, 0, 0, 0, true)
  k.cyl(GOLD, 0.34, 0.3, 0.12, 6, BALL.x, FLOOR + 0.85, BALL.z)
  p.neon.ball(CRYSTAL, 0.46, BALL.x, BALL.y, BALL.z, desk ? 8 : 6, desk ? 6 : 4)
  glow(p, BALL.x, BALL.y, BALL.z, CRYSTAL, 1.6)
  // 魔镜墙：后墙在两座后塔之间（x ≈ −1.7..1.9）
  for (const x of MIRROR_X) {
    const z = KZ0 + 0.52
    p.neon.plane(MIRROR, 0.8, 2.0, x, FLOOR + 1.35, z + 0.03)
    p.neon.geo(MIRROR, new THREE.CircleGeometry(0.4, 6, 0, Math.PI), x, FLOOR + 2.35, z + 0.03)
    // 金镜框：镜后一块略大的金板（镜面贴在它前面）
    if (desk) k.box(GOLD, 0.96, 2.6, 0.04, x, FLOOR + 1.6, z)
  }
  // 竹林廊：两侧墙根，避开四座塔伸进厅里的塔脚
  const bamboo = desk ? [-1.5, -0.7, 0.1, 0.9] : [-1.1, 0.6]
  for (const e of [-1, 1]) for (const [i, z] of bamboo.entries()) {
    const x = e * (KX - 0.65 - (i % 2) * 0.18)
    k.cyl(BAMBOO, 0.07, 0.06, CEIL - FLOOR - 0.15, 4, x, FLOOR, z, 0, 0, 0, true)
    k.ball(0x4f8f3a, 0.34, x - e * 0.15, FLOOR + 2.6 + (i % 3) * 0.35, z, 5, 2, 0.6)
  }
  glow(p, 0, CEIL - 0.5, 0.6, 0xffe2a8, 1.0)
  glow(p, 0, 2.6, KZ1 + 0.6, 0xffe2a8, 1.3)
  glow(p, 0, 12.4, CLOCK_Z + 1.9, 0xfff4dc, 1.4)
  shade(p, W + 1, KZ1 - KZ0 + 1.5)

  // ── 第一视角：门前仰望 → 上台阶穿门洞 → 绕水晶球 → 看魔镜 / 竹林 → 原路出门看广场 ──
  const dur = tourDuration(PANDA_CYCLE_S)
  const e = (u: number) => (u / 36) * dur
  // 支路入口（世界）→ 城堡局部
  const ex = MLD_SITES.blueCastle.x - 1.5 - bc.x
  const ez = MLD_SITES.blueCastle.z + 6 - bc.z
  const c = Math.cos(ry)
  const s = Math.sin(ry)
  const inX = ex * c - ez * s
  const inZ = ex * s + ez * c
  const eye = 1.6
  const inside = FLOOR + eye
  registerTour(b, 'europe.panda', p, [
    { t: e(0), at: [inX, eye, inZ], look: [0, 12, 0] },
    { t: e(4.5), at: [inX * 0.4, eye, KZ1 + 2.0], look: [0, 6.9, KZ1] },
    { t: e(8), at: [0, eye + 0.25, KZ1 + 0.7], look: [0, 2.2, KZ0] },
    { t: e(11), at: [0, inside, KZ1 - 0.9], look: [BALL.x, BALL.y, BALL.z] },
    { t: e(14.5), at: [1.5, inside, 0.4], look: [BALL.x, BALL.y, BALL.z] },
    // 斜看魔镜墙（离镜 ≥ 3 m，水晶球入画）
    { t: e(18), at: [1.6, inside, -0.5], look: [-0.4, FLOOR + 1.6, KZ0] },
    { t: e(21), at: [0, inside, 0.9], look: [0, FLOOR + 1.7, KZ0] },
    { t: e(24), at: [-1.6, inside, -0.4], look: [0.4, FLOOR + 1.6, KZ0] },
    // 回身看对面竹林廊，再朝门洞
    { t: e(27), at: [-1.3, inside, 0.9], look: [KX - 0.7, 2.6, -0.6] },
    { t: e(30), at: [-0.2, inside, 1.6], look: [0, 1.9, KZ1 + 6] },
    { t: e(32.5), at: [0, eye + 0.3, KZ1 + 0.6], look: [inX, 1.8, KZ1 + 9] },
    { t: e(36), at: [inX, eye, inZ], look: [inX - 1, 1.6, inZ + 12] },
  ])
}
