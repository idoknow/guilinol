// @frame plan
// 欧洲区「台阶街」店铺立面几何生成。
// 画法：每间以正立面中点与门槛高为局部原点，勒脚落到占地最低地面下 5 cm，门在上坡端、橱窗与遮阳篷在下坡端。
// 预算与渲染：桌面档 2,912△（solid 2,112 + neon 400 + cloth×2 400） / 移动档 852△（solid 582 + neon 206 + cloth×2 64，darklift2 移动档 19 扇窗补十字窗格 +152△；cloth 双面计 ×2，单测卡 3k / 1k）；全部并入 europe / kart 簇不新增网格；夜间只用 neon 桶与 glow。

import * as THREE from 'three'
import { PATTERN_INDEX } from '../../core/types.ts'
import { WARM, gable, glow, hip, place, type Kit, type ParkBuild, type Place } from '../../kits/legacy.ts'
import { STAIR_WINDOW_GLASS } from '../../style/night.ts'
import { MLD_LAND_TONES } from '../../style/palette.ts'
import { groundHeight } from '../../terrain.ts'
import {
  STAIR_FRONT,
  STAIR_SHOPS,
  stairShopRect,
  type StairAwning,
  type StairRoofTone,
  type StairShop,
  type StairTone,
} from './stair-street.ts'

const TONE = MLD_LAND_TONES.europe
const CORAL = 0xf29a8c
const YELLOW = 0xf4d36a
const STONE = 0xefe6d2
const CREAM = TONE.trimWarm
const PLINTH = TONE.plinth
const TRIM = TONE.trimWarm
const DOOR = TONE.doorFill
const IRON = TONE.iron
const SLATE = 0x6b7c8c
const BRICK = 0xb5482e
const TEAL = 0x3fa08a
const BLUE = TONE.scaleBlue
const WIN = STAIR_WINDOW_GLASS
const LAMP = 0xffe2a8
const PANE_BAR = 0.06

const WALL_COLOR: Record<StairTone, number> = {
  coral: CORAL,
  yellow: YELLOW,
  stone: STONE,
  cream: CREAM,
}

const ROOF_COLOR: Record<StairRoofTone, number> = {
  slate: SLATE,
  brick: BRICK,
  teal: TEAL,
}

const ROOF_PAT: Record<StairRoofTone, number> = {
  slate: PATTERN_INDEX.scales,
  brick: PATTERN_INDEX['tile-rows'],
  teal: PATTERN_INDEX['tile-rows'],
}

const AWNING_COLOR: Record<StairAwning, number> = {
  brick: BRICK,
  teal: TEAL,
  blue: BLUE,
}

const DOOR_W = 1.05
/** 背立面补窗（店内局部 x）：s2 往东挪 0.65 m，窗心才留在卡丁车簇 49.5 m 路由线内。 */
const BACK_WIN_X = new Map<string, number>([
  ['n3', 0],
  ['n4', 0],
  ['n5', 0],
  ['s2', -0.65],
  ['s3', 0],
  ['s4', 0],
  ['s5', 0],
])
/** 街口两间（台阶脚下最先看到的东山墙）：山墙开窗 + 条纹篷，不让街口只剩两面光墙。 */
const MOUTH_IDS = new Set(['n5', 's5'])

export interface StairShopLevels {
  readonly sill: number
  readonly base: number
  readonly eave: number
  readonly cx: number
  readonly w: number
  readonly zFront: number
  readonly zBack: number
  readonly doorX: readonly [number, number]
}

export function stairShopLevels(s: StairShop): StairShopLevels {
  const r = stairShopRect(s)
  const zFront = STAIR_FRONT[s.row]
  const zBack = s.row === 'n' ? zFront - s.depth : zFront + s.depth
  const zSample = s.row === 'n' ? 28.25 : 35.75
  const doorA = s.x0 + 0.3
  const doorB = doorA + DOOR_W

  // 门区间 5 点采样取最高值，保证门槛不埋进台阶
  let sill = -Infinity
  for (let i = 0; i < 5; i++) {
    const x = doorA + ((doorB - doorA) * i) / 4
    const g = groundHeight(x, zSample)
    if (g > sill) sill = g
  }

  // 占地矩形含边界按 ≤ 0.25 m 网格采样最低点，下探 5 cm 避免悬空
  const nx = Math.max(1, Math.ceil((r.x1 - r.x0) / 0.25))
  const nz = Math.max(1, Math.ceil((r.z1 - r.z0) / 0.25))
  let minG = Infinity
  for (let ix = 0; ix <= nx; ix++) {
    const x = r.x0 + ((r.x1 - r.x0) * ix) / nx
    for (let iz = 0; iz <= nz; iz++) {
      const z = r.z0 + ((r.z1 - r.z0) * iz) / nz
      const g = groundHeight(x, z)
      if (g < minG) minG = g
    }
  }

  const base = minG - 0.05
  return {
    sill,
    base,
    eave: sill + s.eave,
    cx: r.cx,
    w: s.x1 - s.x0,
    zFront,
    zBack,
    doorX: [doorA, doorB],
  }
}

// 二层窗中心高：按檐高 45% 取，并夹到檐口横梁（e − 0.24）以下，拱窗套顶不碰横梁
function upperY(eave: number): number {
  return Math.min(3.0 + (eave - 3.0) * 0.45, eave - 1.32)
}

/** 贴墙拱窗（带窗格）：窗套板 + 半圆窗套（同 archWindowFlat，2 + 6△）；玻璃 = 竖棂分开的两扇矩形（2 × 2△）+ 横楣上方 4 段半圆（4△），
 *  棂 / 楣宽 PANE_BAR，露出后面的窗套色当窗格。玻璃 8△ 与 archWindowFlat 相同（0 新三角）。 */
function paneArch(k: Kit, neon: Kit, w: number, h: number, y: number, trim: number): void {
  k.plane(trim, w + 0.3, h + 0.2, 0, y, 0.012)
  k.geo(trim, new THREE.CircleGeometry(w / 2 + 0.15, 6, 0, Math.PI), 0, y + h / 2 + 0.1, 0.012)
  const pw = (w - PANE_BAR) / 2
  const ph = h - PANE_BAR
  const ox = (w + PANE_BAR) / 4
  for (const side of [-1, 1]) {
    neon.plane(WIN, pw, ph, side * ox, y - PANE_BAR / 2, 0.03)
  }
  neon.geo(WIN, new THREE.CircleGeometry(w / 2, 4, 0, Math.PI), 0, y + h / 2, 0.03)
}

/** 贴墙矩形橱窗（带十字窗格，10△）：窗套底板（2△，z = 0.012）+ 十字棂分开的 2 × 2 四扇玻璃（8△，z = 0.03），均收在 z < 0.05。 */
function paneRect(k: Kit, neon: Kit, w: number, h: number, x: number, y: number, trim: number): void {
  k.plane(trim, w, h, x, y, 0.012)
  const pw = (w - PANE_BAR) / 2
  const ph = (h - PANE_BAR) / 2
  const ox = (pw + PANE_BAR) / 2
  const oy = (ph + PANE_BAR) / 2
  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) {
      neon.plane(WIN, pw, ph, x + sx * ox, y + sy * oy, 0.03)
    }
  }
}

// 同一 x 平面内连接两点的细铁杆（3 棱无盖圆柱，6△）
function strut(k: Kit, x: number, ay: number, az: number, by: number, bz: number, r: number): void {
  const dy = by - ay
  const dz = bz - az
  const len = Math.hypot(dy, dz)
  const rx = Math.atan2(dz, dy)
  k.cyl(IRON, r, r, len, 3, x, ay, az, 0, rx, 0, true)
}

function drawRoof(k: Kit, s: StairShop, w: number, desktop: boolean): void {
  const rk = k.at()
  rk.pat = ROOF_PAT[s.roofTone]
  const roofC = ROOF_COLOR[s.roofTone]
  const wallC = WALL_COLOR[s.wall]

  if (s.roof === 'hip') {
    hip(rk, roofC, w + 0.5, s.depth + 0.5, 1.5, 0, s.eave, -s.depth / 2)
    return
  }
  if (s.roof === 'gable-side') {
    gable(rk, roofC, w, s.depth, 1.3, 0, s.eave, -s.depth / 2, 0, 0.3, wallC)
    return
  }

  // 山花朝街：脊沿局部 z，桌面档沿正面两斜边加压顶条
  const gh = 0.55 * w
  gable(rk, roofC, s.depth, w, gh, 0, s.eave, -s.depth / 2, Math.PI / 2, 0.3, wallC)
  if (!desktop) return
  // 白封檐板：贴屋面板前端（出檐 0.3 → z = 0.3）外侧，沿坡面中线全长，高 0.24 盖住 0.18 厚板端
  const half = w / 2 + 0.3
  const drop = (half * gh) / (w / 2)
  const trimLen = Math.hypot(half, drop)
  const slope = Math.atan2(gh, w / 2)
  for (const side of [-1, 1]) {
    k.box(TRIM, trimLen, 0.24, 0.06, (side * half) / 2, s.eave + gh - drop / 2 - 0.02, 0.33, 0, 0, -side * slope)
  }
}

function drawDoorAndLamp(p: Place, dx: number, desktop: boolean): void {
  const k = p.k
  k.plane(DOOR, DOOR_W, 2.1, dx, 1.05, 0.02)
  p.neon.geo(WIN, new THREE.CircleGeometry(DOOR_W / 2, 6, 0, Math.PI), dx, 2.1, 0.025)
  glow(p, dx, 2.93, 0.3, WARM, 1.0)
  if (!desktop) return

  k.geo(TRIM, new THREE.RingGeometry(DOOR_W / 2, DOOR_W / 2 + 0.16, 6, 1, 0, Math.PI), dx, 2.1, 0.03)
  // 门边立柱贴墙外沿保持在踏面边线（z = 0.05）之内
  for (const side of [-1, 1]) {
    k.block(TRIM, 0.16, 2.1, 0.08, dx + side * (DOOR_W / 2 + 0.08), 0, 0.005)
  }
  strut(k, dx, 2.93, 0, 2.93, 0.2, 0.022)
  p.neon.box(LAMP, 0.16, 0.2, 0.16, dx, 2.93, 0.22)
  k.cyl(IRON, 0.15, 0.01, 0.08, 4, dx, 3.03, 0.22, Math.PI / 4, 0, 0, true)
}

function drawWindowAndAwning(p: Place, s: StairShop, w: number, up: number, desktop: boolean): void {
  const avail = w - 2.1
  if (avail < 0.8) return

  const ww = Math.min(avail, 1.5)
  const wx = -up * (w / 2 - 0.45 - ww / 2)
  const aw = ww + 0.4
  const awnC = AWNING_COLOR[s.awning]
  const awnLen = Math.hypot(0.9, 0.45)
  const awnRx = -Math.atan2(0.9, 0.45)

  if (!desktop) {
    // 移动档同桌面十字窗格（窗套底板进 europe 实体桶、玻璃进 neon 桶，都并进已有合批：0 DC，+8△）
    paneRect(p.k, p.neon, ww, 1.3, wx, 1.4, TRIM)
    p.cloth.plane(awnC, aw, awnLen, wx, 2.725, 0.45, 0, awnRx)
    p.cloth.plane(awnC, aw, 0.22, wx, 2.39, 0.9)
    return
  }

  // 低处橱窗与窗台收在踏面边线前（z < 0.05），保证踏面全宽无低矮侵占
  // 雨棚：篷根 2.95（贴腰线下沿）→ 前沿 2.5、垂帘底 2.28；台上段地面东高西低约 0.1 m，仍留 2.1 m 净空
  paneRect(p.k, p.neon, ww, 1.3, wx, 1.4, TRIM)
  p.k.box(TRIM, ww + 0.2, 0.1, 0.14, wx, 0.7, -0.022)

  const stripeW = aw / 5
  for (let i = 0; i < 5; i++) {
    const c = i % 2 === 0 ? awnC : TRIM
    const xi = wx - aw / 2 + (i + 0.5) * stripeW
    p.cloth.plane(c, stripeW, awnLen, xi, 2.725, 0.45, 0, awnRx)
    p.cloth.plane(c, stripeW, 0.22, xi, 2.39, 0.9)
  }
  for (const side of [-1, 1]) {
    strut(p.k, wx + (side * aw) / 2, 2.3, 0.02, 2.5, 0.88, 0.024)
  }
}

function drawUpper(p: Place, s: StairShop, w: number, desktop: boolean): void {
  const yW = upperY(s.eave)
  if (!desktop) {
    paneRect(p.k, p.neon, 0.7, 1.0, 0, yW, TRIM)
    return
  }

  const k = p.k
  const shutterC = s.wall === 'coral' ? SLATE : TEAL
  if (s.upper === 'shutters2' || s.upper === 'shutters1') {
    const xs = s.upper === 'shutters2' ? [-Math.min(0.8, w / 4 + 0.1), Math.min(0.8, w / 4 + 0.1)] : [0]
    for (const x of xs) {
      paneArch(k.at(x, 0, 0), p.neon.at(x, 0, 0), 0.62, 1.0, yW, TRIM)
      for (const side of [-1, 1]) k.plane(shutterC, 0.3, 1.0, x + side * 0.5, yW, 0.015)
      k.box(TRIM, 0.9, 0.08, 0.16, x, yW - 0.58, 0.07)
    }
    return
  }

  if (s.upper === 'balcony') {
    paneArch(k, p.neon, 0.8, 1.5, 3.85, TRIM)
    k.block(TRIM, 1.6, 0.12, 0.6, 0, 3.08, 0.3)
    k.box(IRON, 1.6, 0.05, 0.05, 0, 3.95, 0.58)
    for (const x of [-0.6, -0.2, 0.2, 0.6]) {
      k.cyl(IRON, 0.022, 0.022, 0.75, 3, x, 3.2, 0.58, 0, 0, 0, true)
    }
    return
  }

  // flower
  paneArch(k, p.neon, 0.62, 1.0, yW, TRIM)
  k.block(0xb5643a, 0.9, 0.24, 0.26, 0, yW - 0.62, 0.13)
  k.box(TONE.hedge[1], 0.86, 0.1, 0.22, 0, yW - 0.33, 0.13)
}

function drawSign(k: Kit, s: StairShop, w: number, up: number, desktop: boolean): void {
  if (!s.sign) return
  if (!desktop && s.sign === 'gift') return

  const sx = -up * (w / 2 - 0.3)
  // 挂牌与下坡端雨棚同侧：铁臂抬到篷根（2.85）之上，挂件整体在篷面以上，斜撑不穿篷布
  const armY = s.sign === 'icecream' ? 3.5 : 3.45
  k.box(IRON, 0.05, 0.05, 0.85, sx, armY, 0.42)
  if (desktop) strut(k, sx, armY - 0.35, 0.02, armY - 0.02, 0.6, 0.02)

  if (s.sign === 'bread') {
    strut(k, sx, 3.2, 0.74, armY, 0.74, 0.015)
    const bw = desktop ? 7 : 5
    const bh = desktop ? 4 : 3
    k.ball(0xc98a4a, 0.3, sx, 3.05, 0.74, bw, bh, 0.55, 1.35, 0.8)
    for (const side of [-1, 1]) {
      k.box(0xe8c58a, 0.05, 0.04, 0.38, sx + side * 0.12, 3.2, 0.74, 0.35)
    }
    return
  }

  if (s.sign === 'icecream') {
    strut(k, sx, 3.41, 0.74, armY, 0.74, 0.015)
    k.at(sx, 3.15, 0.74, 0, Math.PI).cyl(0xd9a35a, 0.17, 0.005, 0.5, 6, 0, 0, 0, 0, 0, 0, true)
    const iw = desktop ? 7 : 5
    const ih = desktop ? 5 : 3
    k.ball(CORAL, 0.2, sx, 3.23, 0.74, iw, ih)
    return
  }

  // gift（仅桌面档）
  strut(k, sx, 3.2, 0.74, armY, 0.74, 0.015)
  k.box(TEAL, 0.42, 0.36, 0.42, sx, 3.02, 0.74)
  k.box(TRIM, 0.44, 0.37, 0.07, sx, 3.02, 0.74)
  k.box(TRIM, 0.07, 0.37, 0.44, sx, 3.02, 0.74)
  for (const side of [-1, 1]) k.ball(TRIM, 0.07, sx + side * 0.06, 3.26, 0.74, 5, 3)
}

// 街口东山墙：底层橱窗（夜里亮）+ 条纹篷，二层两扇拱窗；窗面朝东（下坡端）。
function drawMouth(p: Place, s: StairShop, w: number, up: number, desktop: boolean): void {
  const d = s.depth
  const ex = -up * (w / 2)
  const ry = -up * (Math.PI / 2)
  const nk = p.neon.at(ex, 0, -d / 2, ry)
  const k = p.k.at(ex, 0, -d / 2, ry)
  if (!desktop) {
    paneRect(k, nk, 1.3, 1.1, 0, 1.45, TRIM)
    return
  }
  const ck = p.cloth.at(ex, 0, -d / 2, ry)
  // 2 扇街口橱窗改 2 × 2 窗格（+16△），正好由 8 扇正立面橱窗从 12△ box 改 10△ 窗格（−16△）抵消，总三角持平 2,912△
  paneRect(k, nk, 1.4, 1.2, 0, 1.45, TRIM)
  k.box(TRIM, 1.6, 0.1, 0.12, 0, 0.8, -0.02)
  const awnC = AWNING_COLOR[s.awning]
  const aw = 1.8
  const awnLen = Math.hypot(0.8, 0.4)
  const awnRx = -Math.atan2(0.8, 0.4)
  for (let i = 0; i < 5; i++) {
    const c = i % 2 === 0 ? awnC : TRIM
    const xi = -aw / 2 + (i + 0.5) * (aw / 5)
    ck.plane(c, aw / 5, awnLen, xi, 2.6, 0.4, 0, awnRx)
    ck.plane(c, aw / 5, 0.2, xi, 2.3, 0.8)
  }
  const yW = upperY(s.eave)
  for (const x of [-0.85, 0.85]) paneArch(k.at(x, 0, 0), nk.at(x, 0, 0), 0.62, 1.0, yW, TRIM)
}

function drawShop(p: Place, s: StairShop, lv: StairShopLevels, desktop: boolean): void {
  const k = p.k
  const w = lv.w
  const d = s.depth
  const e = s.eave
  const up = s.row === 'n' ? -1 : 1
  const yb = lv.base - lv.sill
  const wallC = WALL_COLOR[s.wall]

  // 勒脚用子画笔设 ashlar 纹样，不污染 p.k.pat
  const pk = k.at()
  pk.pat = PATTERN_INDEX.ashlar
  pk.block(PLINTH, w, Math.max(0.05, 0.45 - yb), d, 0, yb, -d / 2)

  // 墙身
  k.block(wallC, w - 0.02, e - 0.45, d - 0.02, 0, 0.45, -d / 2)

  if (desktop) {
    k.box(TRIM, w + 0.06, 0.12, 0.14, 0, 3.0, 0.02)
    // 山花朝街：正立面没有水平檐，不压檐口横梁（阳台拱窗顶伸进山花墙面）
    if (s.roof !== 'gable-end') k.box(TRIM, w + 0.12, 0.24, 0.32, 0, e - 0.12, -0.1)
  }

  drawRoof(k, s, w, desktop)

  const dx = up * (w / 2 - 0.3 - DOOR_W / 2)
  drawDoorAndLamp(p, dx, desktop)
  drawWindowAndAwning(p, s, w, up, desktop)
  drawUpper(p, s, w, desktop)
  drawSign(k, s, w, up, desktop)
  if (MOUTH_IDS.has(s.id)) drawMouth(p, s, w, up, desktop)

  if (!desktop) return

  // 台上收头两间（n1 / s2）西侧端墙开窗：台上回看下街第一眼看到的就是这两面墙
  if (s.id === 'n1' || s.id === 's2') {
    const yW = upperY(e)
    // 窗心往街面挪 0.3 m：s2 端墙正中离卡丁车簇 49.51 m，出了路由线
    const wx = up * (w / 2)
    const wz = -d / 2 + 0.3
    const wry = up * (Math.PI / 2)
    paneArch(
      k.at(wx, 0, wz, wry),
      p.neon.at(wx, 0, wz, wry),
      0.62,
      1.0,
      yW,
      TRIM,
    )
  }

  // 台下段及衔接段背立面补窗
  const backX = BACK_WIN_X.get(s.id)
  if (backX !== undefined) {
    p.neon.plane(WIN, 0.7, 1.0, backX, 4.0, -d - 0.02, Math.PI)
  }
}

export function buildStairStreet(b: ParkBuild): void {
  const desktop = b.toon.tier === 'desktop'
  for (const s of STAIR_SHOPS) {
    const lv = stairShopLevels(s)
    const ry = s.row === 'n' ? 0 : Math.PI
    const p = place(b, 'europe', lv.cx, lv.zFront, ry, lv.sill)
    drawShop(p, s, lv, desktop)
  }
  // 街心不种树：原先踏面上段（约 x −30.5）长着一棵大树，正挡街轴、树干还占踏面；
  // 三个圆覆盖整段踏面 + 台上收头段街面（树只认圆形禁入区）。
  b.clear.push({ x: -27.5, z: 32, r: 4.6 }, { x: -31.5, z: 32, r: 4.6 }, { x: -35.5, z: 32, r: 4.2 })
}
