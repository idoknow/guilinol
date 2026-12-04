/**
 * 海盗村 · R2b 过渡实现（LegacyLandAdapter）：函数体自原 prototype-zones.ts「海盗村」段原样搬出，坐标 / 招牌零改动。
 * 风化岩块 rockGeo 移到 kits/legacy.ts（南太平洋冲浪礁共用）。
 */
import * as THREE from 'three'
import { MLD_CHINA_SHOPS, MLD_PARK, MLD_SITES, MLD_WEST_STREET, localToWorld, type MldSite, type MldXZ } from '../../../contract.ts'
import { BED_Y, WATER_Y, groundHeight } from '../../terrain.ts'
import {
  ATLAS_RECT, DARK, GOLD, JADE, MARBLE, RUST, SIGN_BATTEN, SIGN_WOOD, VERMILION, WALL_GREY, WALL_GREY2, WARM, WHITE, WIN, WOOD, WOOD_D,
  atlasGeo, atlasRemap, bm, contactShadow, crenelWall, eave, faceRoad, faceWater, frontToRoad, gable, glow, hip, hipGeo, isWater, place,
  pool, roadDistance, rockGeo, roundTower, shade, sign, signBoard, signH, siteR, triGeo, win, winRow, world,
  type AtlasKey, type Kit, type ParkBuild, type Place, type RockOpts, type SolidGroup, type XZ,
} from '../../kits/legacy.ts'
import { pirateRides } from './rides.ts'
import { rideHeightK } from '../../life/ride-phase.ts'

/** R1b-6a：地标画法（片区入口在 pirate/build.ts pirateLand；本文件只剩被调用的地标函数）。 */
export function pirateLandmarks(b: ParkBuild): void {
  pirateVillage(b)
}

// ── 海盗村 ──────────────────────────────────────────────────────────────

/** 白墙绿松石尖顶城堡。 */
function pirateCastle(b: ParkBuild): void {
  const s = MLD_SITES.pirateCastle
  // R1b-6 L2 地标竖向夸张 k（招牌字只抬位不拉伸）
  const p = place(b, 'pirate', s.x, s.z, frontToRoad(s.x, s.z, s.rot, s.hd), undefined, rideHeightK('pirateCastle'))
  const k = p.k
  const TQ = 0x2ab0a8
  k.block(WHITE, s.hw * 2 - 2, 7, s.hd * 2 - 2, 0, 0, 0)
  for (let lx = -s.hw + 1.6; lx <= s.hw - 1.6; lx += 1.6) k.block(WHITE, 0.8, 0.8, 0.5, lx, 7, s.hd - 1.25)
  for (const [x, z] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) roundTower(k, WHITE, TQ, 1.8, 10, 5, x * (s.hw - 1.2), 0, z * (s.hd - 1.2))
  k.block(0xf2efe6, 6, 11, 5, 0, 0, -1)
  k.cone(TQ, 4.4, 4.6, 4, 0, 11, -1, Math.PI / 4)
  k.block(0x2a2a2a, 2.6, 3.4, 0.1, 0, 0, s.hd - 0.98)
  k.geo(0x2a2a2a, new THREE.CircleGeometry(1.3, 10, 0, Math.PI), 0, 3.4, s.hd - 0.98)
  winRow(p, 3, 7, 4.6, s.hd - 0.97, 0.8, 1.2)
  shade(p, s.hw * 2 + 2, s.hd * 2 + 2)
}


/** 灰褐风化层岩张口巨型骷髅头崖：分层棱面颅骨 + 骨白眉弓 / 颧骨 / 鼻腔 / 上下齿 + 眼窝 / 口腔微弱琥珀光。 */
function skullRock(b: ParkBuild): void {
  const s = MLD_SITES.skullRock
  // 正脸（局部 +z）朝彩虹桥与海盗湾，确保主航道与机位 5 正视骨白张口骷髅与眼窝琥珀微光。
  const p = place(b, 'pirate', s.x, s.z, Math.atan2(126 - s.x, -26 - s.z))
  const k = p.k
  const STRATA = [0x685e54, 0x7e7266, 0x685e54, 0x7e7266, 0x524942] as const
  const LEDGE = 0x524942
  const BONE = 0xc6beb0
  const HOLLOW = 0x17120e
  const AMBER = 0xe89238
  const rock = (detail: number, seed: number, sx: number, sy: number, sz: number, x: number, y: number, z: number, c = 0xffffff, ry = 0, rz = 0) =>
    k.geo(c, rockGeo(detail, seed, sx, sy, sz, c === 0xffffff ? { pal: STRATA, band: 0.72, y0: y } : { jit: 0.12 }), x, y, z, ry, 0, rz)
  // 颅骨 + 下颌（分层棱面）
  rock(1, 1, 5.4, 4.9, 5.0, 0, 6.8, -0.4)
  rock(1, 2, 4.4, 1.7, 4.0, 0, 1.6, 0.8)
  // 背侧 / 两侧外凸岩檐（压在颅骨后半，正脸不露）
  for (const [y, sx, sz, z, seed] of [[4.5, 6.0, 5.2, -1.7, 3], [7.4, 5.9, 5.0, -1.9, 4], [9.6, 4.9, 4.2, -1.6, 5]] as const) rock(1, seed, sx, 0.36, sz, 0, y, z, LEDGE)
  // 坡脚碎岩
  for (const [x, z, r, seed] of [[-5.2, 2, 2.4, 6], [5.4, 1.8, 2.6, 7], [-4.4, -3.6, 2.8, 8], [4.6, -3.8, 2.6, 9]] as const) rock(1, seed, r, r * 0.72, r * 0.9, x, 1.0, z)
  for (const [x, z, seed] of [[-6.6, -0.6, 10], [6.8, -0.8, 11]] as const) rock(1, seed, 1.6, 0.42, 1.3, x, 0.3, z, LEDGE)
  for (const e of [-1, 1]) {
    // 眉弓（外端略下垂）+ 颧骨
    rock(1, 12 + e, 1.75, 0.5, 0.85, e * 1.95, 8.2, 4.1, BONE, 0, -0.15 * e)
    rock(1, 14 + e, 1.25, 0.55, 0.8, e * 2.6, 5.5, 4.0, BONE, 0, 0.35 * e)
    // 眼窝：深色凹腔（比骨白眶缘后缩）+ 深处一点琥珀微光
    k.geo(HOLLOW, rockGeo(1, 16 + e, 1.3, 1.15, 0.45, { jit: 0.08 }), e * 1.95, 6.75, 4.1)
    p.neon.ball(AMBER, 0.42, e * 1.95, 6.6, 4.42, 8, 6, 0.85, 1, 0.35)
    glow(p, e * 1.95, 6.6, 5.3, AMBER, 0.8)
  }
  rock(1, 18, 0.55, 0.45, 0.5, 0, 7.95, 4.5, BONE)
  // 鼻腔：骨白三角框 + 深色三角孔（3 段圆锥转 π 让平面朝前）
  k.cone(BONE, 0.82, 1.45, 3, 0, 4.7, 4.38, Math.PI)
  k.cone(HOLLOW, 0.56, 1.12, 3, 0, 4.78, 4.58, Math.PI)
  // 张口：上颌骨白横梁 + 上下齿 + 深色口腔 + 口腔琥珀微光
  k.geo(HOLLOW, rockGeo(1, 19, 2.7, 1.0, 1.1, { jit: 0.06 }), 0, 3.05, 3.85)
  rock(1, 20, 2.4, 0.32, 0.62, 0, 4.2, 4.18, BONE)
  rock(1, 21, 2.2, 0.34, 0.6, 0, 1.92, 4.32, BONE)
  const front = (x: number, y: number) => 3.85 + 1.1 * Math.sqrt(Math.max(0, 1 - (x / 2.7) ** 2 - (y - 3.05) ** 2)) + 0.12
  for (let i = 0; i < 6; i++) {
    const x = -1.75 + i * 0.7
    k.box(BONE, 0.5, 0.62, 0.36, x, 3.72, front(x, 3.72), x * 0.28)
  }
  for (let i = 0; i < 5; i++) {
    const x = -1.4 + i * 0.7
    k.box(BONE, 0.48, 0.55, 0.36, x, 2.45, front(x, 2.45), x * 0.28)
  }
  p.neon.ball(AMBER, 1.3, 0, 3.04, 4.72, 8, 6, 0.24, 1, 0.23)
  glow(p, 0, 3.05, 5.6, AMBER, 1.1)
}

/** 港口餐厅：米白墙 + 陡坡深棕屋顶。 */
function harborRestaurant(b: ParkBuild): void {
  const s = MLD_SITES.harborRestaurant
  const p = place(b, 'pirate', s.x, s.z, frontToRoad(s.x, s.z, s.rot, s.hd))
  const k = p.k
  k.block(0xf2ece0, s.hw * 2, 4, s.hd * 2, 0, 0, 0)
  gable(k, 0x4a2e1e, s.hw * 2, s.hd * 2, 4.4, 0, 4, 0, 0, 0.5, 0xf2ece0, 0x2e1e14)
  k.block(0x5a3a24, 1.6, 2.4, 0.1, 0, 0, s.hd + 0.02)
  winRow(p, 4, 7.2, 2.0, s.hd + 0.03, 1.0, 1.2)
  sign(p, 'harbor', 2.4, 0, 3.45, s.hd + 0.06)
  k.block(0x8a6a48, s.hw * 2, 0.3, 2.6, 0, 0, s.hd + 1.3)
  glow(p, 0, 3.0, s.hd + 1.0, WARM, 1.2)
  shade(p, s.hw * 2 + 1.5, s.hd * 2 + 1.5)
}

function pirateVillage(b: ParkBuild): void {
  pirateRides(b)
  pirateCastle(b)
  skullRock(b)
  harborRestaurant(b)
}

