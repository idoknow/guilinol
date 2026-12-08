/**
 * 南太平洋 · R4 地标（立面语法 `kits/polynesian.ts`，替代 R2b 过渡的 lands/pacific/legacy.ts）。
 *
 * 认得出（实拍 06_south_pacific/pacific_bungee_baidu_07 / _09、pacific_zone_baidu_05）：
 * - 南洋礼堂（白墙薄荷绿顶）：浅灰台基 + 正面台阶、白墙 + 薄荷百叶长窗 + 双开深木门与扇形亮窗、六柱白回廊（中间开间不设栏 = 入口）、
 *   额枋上 tapa 橙黑三角纹饰带、薄荷瓦四坡（tile-rows）、正面山花门廊（圆窗）、两只老虎窗、屋脊八角小亭（窗入夜亮）、檐口姜饼花边。
 * 蹦极跳 / 飞艇冲浪 / 破浪过山车 / 镭射战船是乘坐件，仍由 rides.ts / coaster.ts / boats.ts 画（R4 不动乘坐、轨道与碰撞）。
 *
 * 占地、朝向、竖向夸张 k 与 legacy 完全相同（place + frontToRoad + rideHeightK），碰撞体不变；全部进 place(b, 'pacific') 现有簇，零新增 DC。
 *
 * 机位建议（人眼高 1.6 m，世界坐标，见 PACIFIC_SHOT_HINTS）。
 */
import * as THREE from 'three'
import { MLD_SITES, type MldXZ } from '../../../contract.ts'
import { MLD_LAND_PALETTE, MLD_LAND_TONES } from '../../style/palette.ts'
import { rideHeightK } from '../../life/ride-phase.ts'
import { WARM, WHITE, WIN, frontToRoad, glow, place, shade, type ParkBuild } from '../../kits/legacy.ts'
import { colonnade, cupola, dormer, louverWindow, mintHip, pediment, scallop, tapaBand } from '../../kits/polynesian.ts'
import { pacificRides } from './rides.ts'
import { WINDOW_GLASS } from '../../style/night.ts'

const PAL = MLD_LAND_PALETTE.pacific
const PI = Math.PI

/** C3 薄荷 / 图腾黑 / 图腾橙（style/palette.ts）。 */
const MINT = PAL.primary[2]
const TOTEM_BLACK = PAL.accent[0]
const TOTEM_ORANGE = PAL.accent[1]
const TEAK = PAL.trim
// 以下暂为本文件常量，待收尾会话并入 style/palette.ts（见 TODO-palette-atlas.md）
const TONE = MLD_LAND_TONES.pacific
const MINT_D = TONE.mintDark
const PLINTH = TONE.hallPlinth
const GOLD = TONE.finial

export interface ShotHint {
  readonly landmark: string
  readonly eye: MldXZ
  readonly eyeY: number
  readonly target: MldXZ
  readonly targetY: number
  readonly note: string
}

/** 每个地标的机位建议（不进 MLD_SHOTS，供测量批 / Opus 终审取景；站位均在可走园路或入口小广场上）。 */
export const PACIFIC_SHOT_HINTS: readonly ShotHint[] = [
  { landmark: 'islandHall', eye: { x: 92.5, z: 82.5 }, eyeY: 1.6, target: { x: 78.3, z: 76.6 }, targetY: 6, note: '主路东侧 3/4 斜看：山花门廊 + 白柱回廊 + 薄荷四坡 + 屋脊小亭' },
  { landmark: 'bungee', eye: { x: 95.5, z: 49 }, eyeY: 1.6, target: { x: 79.6, z: 44.2 }, targetY: 28, note: '主路东侧仰拍：60° 前倾图腾塔身 + 背索' },
  { landmark: 'surfStation', eye: { x: 123, z: 11 }, eyeY: 1.6, target: { x: 114, z: 14.5 }, targetY: 5, note: '主路：茅草三叠檐 + 红燕尾叉旗' },
  { landmark: 'surfRock', eye: { x: 117.5, z: -11 }, eyeY: 1.6, target: { x: 111, z: -4.5 }, targetY: 8, note: '主路冲浪池边：火山礁滑道 + 冲浪船入水' },
  { landmark: 'coasterStation', eye: { x: 160, z: 73 }, eyeY: 1.6, target: { x: 157, z: 86 }, targetY: 6, note: '外圈主路：红黑蒸汽机车出站 + 铁锈棕双轨' },
  { landmark: 'laserPool', eye: { x: 96, z: 86.9 }, eyeY: 1.6, target: { x: 112.5, z: 84.3 }, targetY: 1, note: '入口（B34）：墨绿石池黄船' },
]

/** R4：地标入口（片区入口在 pacific/build.ts pacificLand）。 */
export function pacificLandmarks(b: ParkBuild): void {
  pacificRides(b)
  islandHall(b)
}

// ── 南洋礼堂 ────────────────────────────────────────────────────────────

/** 白墙薄荷绿顶南洋礼堂：占地 16 × 12（hw 8 / hd 6），正面 = 局部 +z（frontToRoad），竖向 k = rideHeightK('islandHall')。 */
function islandHall(b: ParkBuild): void {
  const s = MLD_SITES.islandHall
  const p = place(b, 'pacific', s.x, s.z, frontToRoad(s.x, s.z, s.rot, s.hd), undefined, rideHeightK('islandHall'))
  const k = p.k
  const hw = s.hw ?? 8
  const hd = s.hd ?? 6
  const floor = 0.5
  const eaveY = 5.1
  // 台基 + 正面中间一级台阶
  k.block(PLINTH, hw * 2 + 0.6, 0.6, hd * 2 + 0.6, 0, -0.1, 0)
  k.block(PLINTH, 3.6, 0.32, 0.5, 0, -0.1, hd + 0.55)
  // 墙身（白）
  const bodyZ = -0.4
  const bodyD = hd * 2 - 2.4
  const fz = bodyZ + bodyD / 2 + 0.02
  k.block(WHITE, hw * 2 - 2, 5, bodyD, 0, floor, bodyZ)
  // 正面：四扇薄荷百叶长窗 + 双开深木门（白框 + 扇形亮窗）
  for (const x of [-5.5, -2.75, 2.75, 5.5]) louverWindow(p, x, floor + 2.2, fz, 1.0, 2.0, WHITE, MINT)
  k.box(WHITE, 2.5, 3.9, 0.1, 0, floor + 1.95, fz + 0.02)
  k.box(TEAK, 1.9, 2.8, 0.08, 0, floor + 1.4, fz + 0.08)
  k.box(TOTEM_BLACK, 0.04, 2.8, 0.04, 0, floor + 1.4, fz + 0.13)
  p.neon.geo(WINDOW_GLASS, new THREE.CircleGeometry(0.85, 8, 0, PI), 0, floor + 2.85, fz + 0.09)
  // 六柱白回廊（中间开间是入口，不设栏）+ 额枋 tapa 橙黑三角纹饰带
  const colZ = hd - 0.5
  colonnade(k, WHITE, -hw + 1.4, hw - 1.4, 6, 4.6, 0.28, floor, colZ, [2])
  tapaBand(k, [TOTEM_ORANGE, TOTEM_BLACK], hw * 2 - 2.4, 0.26, 0, floor + 4.6 + 0.16, colZ + 0.3)
  // 薄荷四坡 + 封檐 + 檐口姜饼花边
  const roofW = hw * 2 + 1.2
  const roofD = hd * 2 + 1.0
  const roofH = 4.4
  mintHip(k, MINT, MINT_D, roofW, roofD, roofH, 0, eaveY, 0, 6)
  scallop(k, WHITE, roofW - 0.4, 0.17, 0, eaveY - 0.16, roofD / 2 + 0.07)
  // 正面山花门廊（圆窗），盖在入口开间上
  pediment(p, MINT, WHITE, MINT_D, 4.6, 4.0, 2.4, 0, eaveY, roofD / 2)
  // 前坡两只老虎窗
  const slope = roofH / (roofD / 2)
  for (const e of [-1, 1]) {
    const dz = hd * 0.35
    const dy = eaveY + (roofD / 2 - dz - 0.6) * slope - 0.15
    dormer(p, MINT, WHITE, 1.6, 1.3, 1.2, e * hw * 0.6, dy, dz)
  }
  // 屋脊八角小亭
  cupola(p, WHITE, MINT, GOLD, 0.85, 1.2, 0, eaveY + roofH, 0, WINDOW_GLASS, b.toon.tier !== 'desktop')
  glow(p, 0, 4.2, hd + 0.2, WARM, 1.2)
  shade(p, hw * 2 + 2, hd * 2 + 2)
}
