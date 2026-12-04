/**
 * 欧洲区（西半岛）· R2b 过渡实现（LegacyLandAdapter）：函数体自原 prototype-zones.ts「欧洲区」段原样搬出，坐标 / 招牌零改动。
 */
import * as THREE from 'three'
import { MLD_CHINA_SHOPS, MLD_PARK, MLD_SITES, MLD_WEST_STREET, localToWorld, type MldSite, type MldXZ } from '../../../contract.ts'
import type { LegacyLandAdapter } from '../../core/types.ts'
import { BED_Y, WATER_Y, groundHeight } from '../../terrain.ts'
import {
  ATLAS_RECT, DARK, GOLD, JADE, MARBLE, RUST, SIGN_BATTEN, SIGN_WOOD, VERMILION, WALL_GREY, WALL_GREY2, WARM, WHITE, WIN, WOOD, WOOD_D,
  atlasGeo, atlasRemap, bm, contactShadow, crenelWall, eave, faceRoad, faceWater, frontToRoad, glow, hip, hipGeo, isWater, place,
  pool, roadDistance, rockGeo, roundTower, shade, sign, signBoard, signH, siteR, triGeo, win, winRow, world,
  type AtlasKey, type Kit, type ParkBuild, type Place, type RockOpts, type SolidGroup, type XZ,
} from '../../kits/legacy.ts'
import { buildPandaCastle } from './castle.ts'
import { buildKartCircuit } from './kart-build.ts'

export const europeLegacy: LegacyLandAdapter = { land: 'europe', build: (b: ParkBuild) => europe(b) }

/** R1b-6b：地标层（鹅黄圆塔 / 威尼斯商店 / 熊猫城堡 / 马可波罗广场 / D式漂移），由 build.ts 调用。 */
export function europeLandmarks(b: ParkBuild): void {
  europe(b)
}

// ── 欧洲区（西半岛）──────────────────────────────────────────────────────

const CREAM = 0xefe2c0
const CORAL = 0xf29a8c
const SCALE_BLUE = 0x3f78b8
const NEEDLE = 0x2a2e36

/** 拱券框：两立柱 + 半圆环（法线朝局部 +z），内填深色（实心占地，只作立面）。 */
function archFrame(k: Kit, w: number, h: number, x: number, y: number, z: number, frame = CREAM, fill = 0x2a3328): void {
  const r = w / 2
  k.box(fill, w, h - r, 0.06, x, y + (h - r) / 2, z)
  k.geo(fill, new THREE.CircleGeometry(r, 12, 0, Math.PI), x, y + h - r, z + 0.005)
  for (const e of [-1, 1]) k.box(frame, 0.32, h - r, 0.22, x + e * (r + 0.1), y + (h - r) / 2, z + 0.05)
  k.geo(frame, new THREE.TorusGeometry(r + 0.1, 0.16, 4, 12, Math.PI), x, y + h - r, z + 0.05)
  k.box(frame, 0.34, 0.42, 0.26, x, y + h + 0.05, z + 0.06)
}

/** 拱窗（C3 窗套 ×1.25）：窗光 + 奶油色窗套 + 窗台。 */
function archWin(p: Place, lx: number, ly: number, lz: number, w: number, h: number): void {
  p.k.box(CREAM, w * 1.25 + 0.2, h * 1.25 + 0.2, 0.08, lx, ly, lz - 0.02)
  p.k.box(CREAM, w * 1.25 + 0.4, 0.12, 0.22, lx, ly - h * 0.62 - 0.12, lz + 0.06)
  p.k.geo(CREAM, new THREE.TorusGeometry(w * 0.62 + 0.08, 0.09, 3, 8, Math.PI), lx, ly + h * 0.5, lz + 0.03)
  win(p, lx, ly, lz + 0.03, w, h)
}

/** 蓝鳞瓦尖塔（C3 圆锥尖顶 ×1.35）：圆塔身 + 檐口 + 鳞瓦锥 + 黑尖针。 */
function scaleSpire(k: Kit, r: number, h: number, cone: number, x: number, y: number, z: number, wall = CREAM): void {
  k.cyl(wall, r, r, h, 10, x, y, z)
  k.cyl(CREAM, r + 0.18, r + 0.18, 0.28, 10, x, y + h - 0.28, z)
  k.cone(SCALE_BLUE, r + 0.5, cone * 0.42, 10, x, y + h, z)
  k.cone(SCALE_BLUE, r * 0.72, cone * 0.62, 10, x, y + h + cone * 0.36, z)
  k.cyl(NEEDLE, 0.06, 0.02, cone * 0.55, 4, x, y + h + cone * 0.95, z)
  k.ball(GOLD, 0.12, x, y + h + cone * 0.95, z, 6, 4)
}

function europe(b: ParkBuild): void {
  const S = MLD_SITES
  // 鹅黄圆塔青灰尖顶（R1b-6b：尖顶 ×1.35 · 7 → 9.45 m）
  const yt = S.yellowTower
  const pt = place(b, 'europe', yt.x, yt.z, faceRoad(yt.x, yt.z, yt.r + 4))
  roundTower(pt.k, 0xf2dc8a, 0x5a6a78, yt.r - 0.2, 13, 9.45, 0, 0, 0, 12)
  // 12 边圆塔的平面中心在 π/12 + kπ/6，窗贴平面
  const face = (yt.r - 0.2) * Math.cos(Math.PI / 12) + 0.03
  for (let i = 0; i < 4; i++) {
    const a = Math.PI / 12 + (i * Math.PI) / 2
    win(pt, Math.sin(a) * face, 9.5, Math.cos(a) * face, 0.7, 1.6, a)
    win(pt, Math.sin(a + Math.PI / 3) * face, 5.0, Math.cos(a + Math.PI / 3) * face, 0.7, 1.6, a + Math.PI / 3)
    // 窗套 ×1.25
    pt.k.box(CREAM, 0.7 * 1.25 + 0.2, 1.6 * 1.25 + 0.2, 0.06, Math.sin(a) * (face - 0.02), 9.5, Math.cos(a) * (face - 0.02), a)
  }
  // 威尼斯商店（mld_europe_1_08）：珊瑚粉楼身 + 奶油线脚 + 中央阶梯山墙（雉堞）+ 三拱门 + 挑出角楼 + 两侧蓝鳞瓦尖塔
  const ph = S.pinkHouse
  const pp = place(b, 'europe', ph.x, ph.z, frontToRoad(ph.x, ph.z, ph.rot, ph.hd))
  {
    const k = pp.k
    const W = ph.hw * 2
    const D = ph.hd * 2
    const fz = ph.hd + 0.03
    k.block(CORAL, W, 7.2, D, 0, 0, 0)
    k.box(CREAM, W + 0.3, 0.35, D + 0.3, 0, 3.9, 0)
    k.box(CREAM, W + 0.4, 0.4, D + 0.4, 0, 7.2, 0)
    hip(k, 0x5a6a78, W + 0.2, D + 0.2, 2.2, 0, 7.4, -0.3)
    // 中央阶梯山墙：四级，奶油压顶（首级挂「威尼斯商店」）
    const gw = Math.min(W * 0.46, 4.2)
    for (let s = 0; s < 4; s++) {
      const w = gw * (1 - s * 0.24)
      k.block(CORAL, w, 1.2, 0.9, 0, 7.2 + s * 1.2, ph.hd - 0.45)
      k.block(CREAM, w + 0.2, 0.22, 1.0, 0, 7.2 + (s + 1) * 1.2 - 0.1, ph.hd - 0.45)
    }
    sign(pp, 'venice', Math.min(2.6, gw - 0.5), 0, 7.85, fz + 0.04)
    for (const e of [-1, 1]) archWin(pp, e * 0.42, 9.6, fz, 0.36, 0.8)
    // 雉堞女儿墙（山墙段让开）
    for (let i = 0; i < Math.round(W / 0.9); i++) {
      const x = -W / 2 + 0.45 + i * 0.9
      if (Math.abs(x) < gw / 2 + 0.3) continue
      k.block(CREAM, 0.45, 0.6, 0.4, x, 7.4, ph.hd)
    }
    // 两只挑出角楼（倒锥托 + 平顶箍）
    for (const e of [-1, 1]) {
      const x = e * (gw / 2 + 0.25)
      k.cyl(CREAM, 0.55, 0.55, 1.6, 8, x, 6.0, ph.hd + 0.2)
      k.cyl(CREAM, 0.64, 0.64, 0.25, 8, x, 7.6, ph.hd + 0.2)
      k.at(x, 6.0, ph.hd + 0.2, 0, Math.PI).cone(CREAM, 0.5, 0.9, 8)
    }
    // 三拱门（中大侧小）+ 二层拱窗
    archFrame(k, Math.min(3.0, W * 0.32), 4.6, 0, 0, fz)
    for (const e of [-1, 1]) archFrame(k, Math.min(1.8, W * 0.18), 3.2, e * W * 0.34, 0, fz)
    for (const e of [-1, 1]) for (const x of [0.16, 0.42]) archWin(pp, e * W * x, 5.4, fz, 0.7, 1.2)
    // 两侧蓝鳞瓦尖塔
    for (const e of [-1, 1]) scaleSpire(k, 1.05, 9.2, 6.4, e * (W / 2 - 0.4), 0, ph.hd - 1.0, CORAL)
    glow(pp, 0, 3.6, fz + 0.6, WARM, 1.4)
  }
  // 熊猫城堡：主堡 + 四塔 + 钟楼尖顶 + 门洞 / 室内参观（castle.ts）
  const bc = S.blueCastle
  buildPandaCastle(b)
  // 马可波罗广场（铺装 + 双层喷泉 + 牌）
  const mp = S.marcoPlaza
  const my = groundHeight(mp.x, mp.z) + 0.035
  b.pave.geo(0xc8b89a, new THREE.CircleGeometry(mp.r, 36).rotateX(-Math.PI / 2), mp.x, my, mp.z)
  for (const r of [mp.r * 0.45, mp.r * 0.8]) b.pave.geo(0x9a8a72, new THREE.RingGeometry(r - 0.4, r, 36, 1).rotateX(-Math.PI / 2), mp.x, my + 0.004, mp.z)
  const pm = place(b, 'europe', mp.x, mp.z, faceRoad(mp.x, mp.z, mp.r))
  pool(pm.k, 0x5aa8c8, 3.2, 0, 0, 0.3)
  pm.k.cyl(MARBLE, 0.5, 0.36, 2.4, 10, 0, 0.3, 0)
  pm.k.cyl(MARBLE, 1.5, 0.8, 0.34, 12, 0, 2.6, 0)
  pm.k.cyl(0x5aa8c8, 1.35, 1.35, 0.06, 12, 0, 2.9, 0)
  pm.k.cyl(MARBLE, 0.22, 0.16, 1.2, 8, 0, 2.9, 0)
  pm.k.cyl(MARBLE, 0.7, 0.4, 0.22, 10, 0, 4.0, 0)
  pm.k.ball(GOLD, 0.2, 0, 4.4, 0, 8, 6)
  // 水柱 + 跌水帘（夜里微亮）
  pm.neon.cone(0xdff4ff, 0.14, 1.3, 6, 0, 4.2, 0)
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2
    pm.neon.box(0xdff4ff, 0.05, 1.9, 0.18, Math.sin(a) * 1.55, 1.15, Math.cos(a) * 1.55, a)
  }
  glow(pm, 0, 1.2, 0, 0xfff0d0, 1.8)
  signBoard(pm, 'marco', 3.6, 0, mp.r - 1.4, 1.5)
  b.clear.push({ x: mp.x, z: mp.z, r: mp.r })
  // D式漂移：赛道 / 维修区 / 龙门 / 雨棚 / 控制塔 / 轮胎墙 / 车（kart-build.ts）
  buildKartCircuit(b)
  for (const s of [yt, ph, bc]) b.clear.push({ x: s.x, z: s.z, r: siteR(s) + 2 })
}

