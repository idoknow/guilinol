/**
 * 海盗村 · R4 地标（立面语法 `kits/pirate.ts`，替代 R2b 过渡的 lands/pirate/legacy.ts）。
 *
 * 认得出（实拍 05_pirate_village/official_pirate_02、baidu_verified_pirate_01 / _02）：
 * - 海盗村石堡：白抹灰毛石墙 + 高低不齐方齿垛口 + 四座托檐圆塔（前低后高，绿松石鱼鳞尖顶）+ 中央方主楼（三券窗 + 四角锥尖顶 + 黑旗）
 *   + 正面券门（木门铁箍）+ 门两侧红黑长幡 + 门灯。
 * - 港口餐厅：毛石台基 + 浅米白抹灰墙 + 深棕露明木构 + 深棕陡坡顶（木瓦）+ 老虎窗 + 石烟囱 + 绿松石百叶窗 + 船灯 + 侧山墙舵轮 +
 *   门前木栈台与垂绳。招牌 `港口餐厅`（图集 harbor，原文不变）。
 * - 骷髅崖：张口骷髅头几何原样迁入 `skullCrag`（层岩 / 骨白 / 眼窝琥珀光不变）。
 * 海盗船 / 惊涛骇浪是乘坐件，仍由 rides.ts 画（R4 不动乘坐与碰撞）。
 *
 * 占地、朝向、竖向夸张 k 与 legacy 完全相同（place + frontToRoad + rideHeightK），碰撞体不变；全部进 place(b, 'pirate') 现有簇，零新增 DC。
 *
 * 机位建议（人眼高 1.6 m，世界坐标，见 PIRATE_SHOT_HINTS）：
 * - 石堡：站入口小广场偏东南 3/4 斜看，券门 + 两座前塔 + 主楼尖顶同框；
 * - 港口餐厅：站村道对侧，正面陡坡顶 + 老虎窗 + 招牌 + 栈台；
 * - 骷髅崖：站骷髅入口小广场正对张口，傍晚看眼窝琥珀光。
 */
import { MLD_SITES, type MldXZ } from '../../../contract.ts'
import { PATTERN_INDEX } from '../../core/types.ts'
import { MLD_LAND_PALETTE, MLD_LAND_TONES } from '../../style/palette.ts'
import { rideHeightK } from '../../life/ride-phase.ts'
import { WIN, frontToRoad, glow, place, shade, sign, type ParkBuild } from '../../kits/legacy.ts'
import {
  archGate, archWindow, fortTower, halfTimber, keepBlock, ropeSwag, shipLantern, shipWheel, shutterWindow, skullCrag, steepGable,
  type SkullPaint,
} from '../../kits/pirate.ts'
import { pirateRides } from './rides.ts'
import { WINDOW_GLASS } from '../../style/night.ts'

const PAL = MLD_LAND_PALETTE.pirate
const TONE = MLD_LAND_TONES.pirate
const PI = Math.PI

/** C3 白石 / 黑岩 / 绿松石 / 船体深棕 / 红字（style/palette.ts）。 */
const STONE = PAL.primary[0]
const BLACK = PAL.primary[1]
const TURQ = PAL.roof[0]
const TIMBER = PAL.trim
const RED = PAL.accent[1]
const GOLD = PAL.accent[0]
const ROPE = PAL.accent[3]
const FIRE = PAL.nightWarm
// 以下暂为本文件常量，待收尾会话并入 style/palette.ts（见 TODO-palette-atlas.md）
const STONE_CAP = TONE.stoneCap
const STONE_PLINTH = TONE.stonePlinth
const DOOR = TONE.door
const HARBOR_WALL = TONE.harborWall
const HARBOR_RIDGE = TONE.harborRidge
const COBBLE = PAL.ground[0]
const DECK = PAL.ground[2]
const SKULL: SkullPaint = TONE.skull

export interface ShotHint {
  readonly landmark: string
  readonly eye: MldXZ
  readonly eyeY: number
  readonly target: MldXZ
  readonly targetY: number
  readonly note: string
}

/** 每个地标的机位建议（不进 MLD_SHOTS，供测量批 / Opus 终审取景；站位均在可走园路或入口小广场上）。 */
export const PIRATE_SHOT_HINTS: readonly ShotHint[] = [
  { landmark: 'pirateCastle', eye: { x: 44.5, z: -21.5 }, eyeY: 1.6, target: { x: 37.7, z: -7.9 }, targetY: 7.5, note: '入口广场东南 3/4 斜看：券门 + 前双塔 + 主楼尖顶' },
  { landmark: 'harborRestaurant', eye: { x: 26.5, z: -24.5 }, eyeY: 1.6, target: { x: 23.7, z: -13.9 }, targetY: 4.5, note: '村道对侧：陡坡顶 + 老虎窗 + 港口餐厅招牌 + 栈台' },
  { landmark: 'skullRock', eye: { x: 60.5, z: -1.0 }, eyeY: 1.6, target: { x: 51.7, z: 2.1 }, targetY: 5.5, note: '东侧主路正对张口（脸朝彩虹桥 / 海盗湾）；傍晚看眼窝琥珀光' },
  { landmark: 'pirateShip', eye: { x: 56.7, z: -21.3 }, eyeY: 1.6, target: { x: 82, z: -28 }, targetY: 9, note: '栈道口（B24）：A 字架 + 圆盾 + 6 孔白拱平台' },
  { landmark: 'stormWaves', eye: { x: 47.5, z: -22.5 }, eyeY: 1.6, target: { x: 43.7, z: -30.9 }, targetY: 5, note: '入口闸外：钴蓝浪花 + 倾斜黄沉船' },
]

/** R4：地标入口（片区入口在 pirate/build.ts pirateLand）。 */
export function pirateLandmarks(b: ParkBuild): void {
  pirateRides(b)
  pirateCastle(b)
  skullRock(b)
  harborRestaurant(b)
}

// ── 海盗村石堡 ──────────────────────────────────────────────────────────

/** 白石堡：占地 14 × 12（hw 7 / hd 6），正面 = 局部 +z（frontToRoad），竖向 k = rideHeightK('pirateCastle')。 */
function pirateCastle(b: ParkBuild): void {
  const s = MLD_SITES.pirateCastle
  const p = place(b, 'pirate', s.x, s.z, frontToRoad(s.x, s.z, s.rot, s.hd), undefined, rideHeightK('pirateCastle'))
  const k = p.k
  // 移动档（MLD_RING_RADII.mobile）：去掉会进远圈代理的台基 / 压顶 / 塔脚 / 托檐，neon 灯罩降面（见 kits/pirate lite）
  const lite = b.toon.tier !== 'desktop'
  const hw = s.hw ?? 7
  const hd = s.hd ?? 6
  // 城墙围合（四边垛口）
  const wallW = hw * 2 - 2.4
  const wallD = hd * 2 - 2.4
  const wallH = 6.4
  keepBlock(k, { w: wallW, d: wallD, h: wallH, wall: STONE, cap: STONE_CAP, plinth: STONE_PLINTH, lite }, 0, 0, 0)
  // 四角圆塔：前低后高，全部绿松石鱼鳞尖顶（剪影：四尖一高）
  for (const [ex, ez] of [[-1, 1], [1, 1], [-1, -1], [1, -1]] as const) {
    const front = ez > 0
    fortTower(k, {
      r: 1.9, h: front ? 8.4 : 9.8, wall: STONE, cap: STONE_CAP, dark: BLACK, spire: TURQ, spireH: front ? 4.0 : 4.6, finial: GOLD, lite,
    }, ex * (hw - 1.4), 0, ez * (hd - 1.4))
  }
  // 中央方主楼（后半）：四边垛口 + 三券窗 + 四角锥鱼鳞尖顶 + 黑旗
  const keepZ = -1.2
  const keepH = 10.6
  keepBlock(k, { w: 6, d: 5, h: keepH, wall: STONE, cap: STONE_CAP, plinth: STONE_PLINTH, lite }, 0, 0, keepZ)
  for (const x of [-1.5, 0, 1.5]) archWindow(p, x, keepH - 2.6, keepZ + 2.5, 0.72, 1.0, STONE_CAP)
  const sp = k.at(0, keepH + 0.3, keepZ)
  sp.pat = PATTERN_INDEX.scales
  sp.cone(TURQ, 3.25, 5.0, 4, 0, 0, 0, PI / 4)
  sp.pat = 0
  sp.ball(GOLD, 0.22, 0, 5.15, 0, 6, 4)
  k.cyl(BLACK, 0.06, 0.05, 2.6, 5, 0, keepH + 5.2, keepZ)
  p.cloth.box(BLACK, 1.3, 0.8, 0.03, 0.68, keepH + 7.25, keepZ)
  p.cloth.box(STONE, 0.3, 0.3, 0.035, 0.68, keepH + 7.25, keepZ)
  // 正面券门 + 门灯 + 红黑长幡
  const fz = wallD / 2 + 0.01
  archGate(k, { w: 2.6, spring: 2.5, frame: STONE_CAP, door: DOOR, dark: BLACK, iron: BLACK, key: GOLD }, 0, 0, fz)
  for (const e of [-1, 1]) {
    shipLantern(p, e * 2.1, 2.9, fz + 0.5, 1.1, BLACK, FIRE, 0.45, lite)
    const bx = e * 3.0
    p.cloth.box(RED, 1.0, 2.4, 0.03, bx, wallH - 1.3, fz + 0.06)
    p.cloth.box(BLACK, 1.0, 0.36, 0.035, bx, wallH - 2.3, fz + 0.07)
    k.box(TIMBER, 1.3, 0.1, 0.1, bx, wallH - 0.05, fz + 0.08)
  }
  // 两侧墙面券窗（夜里窗芯暖亮）
  for (const e of [-1, 1]) archWindow(p, e * (wallW / 2 + 0.01), 3.2, 0, 0.62, 0.9, STONE_CAP, WINDOW_GLASS, e * PI / 2)
  if (!lite) glow(p, 0, 3.2, fz + 1.0, FIRE, 1.2)
  shade(p, hw * 2 + 2, hd * 2 + 2)
}

// ── 骷髅崖 ──────────────────────────────────────────────────────────────

function skullRock(b: ParkBuild): void {
  const s = MLD_SITES.skullRock
  // 正脸（局部 +z）朝彩虹桥与海盗湾，确保主航道与机位 5 正视骨白张口骷髅与眼窝琥珀微光。
  const p = place(b, 'pirate', s.x, s.z, Math.atan2(126 - s.x, -26 - s.z))
  skullCrag(p, SKULL, b.toon.tier !== 'desktop')
}

// ── 港口餐厅 ────────────────────────────────────────────────────────────

/** 港口餐厅：占地 10 × 8（hw 5 / hd 4），正面 = 局部 +z（frontToRoad）。 */
function harborRestaurant(b: ParkBuild): void {
  const s = MLD_SITES.harborRestaurant
  const p = place(b, 'pirate', s.x, s.z, frontToRoad(s.x, s.z, s.rot, s.hd))
  const k = p.k
  const lite = b.toon.tier !== 'desktop'
  const hw = s.hw ?? 5
  const hd = s.hd ?? 4
  const W = hw * 2
  const D = hd * 2
  const base = 0.4
  const wallH = 4.0
  // 毛石台基 + 浅米白抹灰墙
  const pl = k.at()
  pl.pat = PATTERN_INDEX.ashlar
  // 台基是 ≥ 4 m 体量件（进远圈代理），移动档不出
  if (!lite) pl.block(COBBLE, W + 0.4, 0.5, D + 0.4, 0, -0.1, 0)
  pl.pat = 0
  k.block(HARBOR_WALL, W, wallH, D, 0, base, 0)
  // 露明木构：正面 3 开间（中间是门 / 招牌，不加斜撑）、两侧山墙各 3 开间
  const fz = hd + 0.02
  halfTimber(k, TIMBER, W, wallH, 2.9, base, fz, 3, [1])
  for (const e of [-1, 1]) halfTimber(k.at(e * (hw + 0.02), 0, 0, e * PI / 2), TIMBER, D, wallH, 2.9, base, 0, 3)
  // 正面：券顶木门 + 两侧开间各两扇绿松石百叶窗 + 门两侧船灯 + 招牌（原文：港口餐厅）
  archGate(k, { w: 1.5, spring: 1.9, frame: TIMBER, door: DOOR, dark: BLACK, iron: BLACK }, 0, base, fz + 0.02)
  for (const x of [-4.15, -2.55, 2.55, 4.15]) shutterWindow(p, x, base + 1.65, fz + 0.03, 0.6, 1.1, TIMBER, TURQ)
  for (const e of [-1, 1]) shipLantern(p, e * 1.15, base + 2.55, fz + 0.45, 1.0, BLACK, FIRE, 0.45, lite)
  sign(p, 'harbor', 2.4, 0, base + 3.42, fz + 0.12)
  // 深棕陡坡顶（木瓦）+ 山墙封米白 + 搏风 + 脊檩
  const roofH = 4.8
  const eaveY = base + wallH
  steepGable(k, { w: W, d: D, h: roofH, over: 0.6, thick: 0.22, roof: TIMBER, ridge: HARBOR_RIDGE, barge: HARBOR_RIDGE, end: HARBOR_WALL, lite }, 0, eaveY, 0)
  // 山墙露明：中柱 + 一道横枋（两端）
  for (const e of [-1, 1]) {
    const g = k.at(e * (hw + 0.03), eaveY, 0, e * PI / 2)
    g.box(TIMBER, 0.2, roofH * 0.82, 0.1, 0, roofH * 0.41, 0)
    g.box(TIMBER, D * 0.5, 0.16, 0.1, 0, roofH * 0.5, 0)
  }
  // 正坡老虎窗（米白窗身 + 窗芯 neon + 小陡坡顶，脊沿进深）
  const dz = hd * 0.35
  const dy = eaveY + roofH * (1 - (dz + 0.8) / hd)
  k.block(HARBOR_WALL, 1.6, 1.3, 1.6, 0, dy, dz)
  p.neon.box(WINDOW_GLASS, 0.8, 0.75, 0.06, 0, dy + 0.62, dz + 0.83)
  k.box(TIMBER, 1.0, 0.95, 0.04, 0, dy + 0.62, dz + 0.81)
  steepGable(k, { w: 1.7, d: 1.6, h: 0.95, over: 0.15, thick: 0.12, roof: TIMBER, ridge: HARBOR_RIDGE, barge: HARBOR_RIDGE, end: HARBOR_WALL, lite }, 0, dy + 1.3, dz, PI / 2)
  // 石烟囱（后坡偏右）
  const cx = hw * 0.55
  const cz = -hd * 0.4
  const ct = k.at()
  ct.pat = PATTERN_INDEX.ashlar
  ct.block(COBBLE, 0.8, eaveY + roofH * (1 - Math.abs(cz) / hd) - 3.2 + 1.3, 0.8, cx, 3.2, cz)
  ct.pat = 0
  k.block(BLACK, 0.95, 0.16, 0.95, cx, eaveY + roofH * (1 - Math.abs(cz) / hd) + 1.3, cz)
  // 侧墙舵轮（朝 +x 侧，挂在两柱之间腰枋下）
  shipWheel(k.at(hw + 0.08, 0, 0, PI / 2), TIMBER, 0.75, 0, base + 1.9, 0)
  // 门前木栈台：木板面 + 两端系缆桩 + 垂绳（C3 绳索 ×1.2）
  const deckZ = hd + 1.3
  const dk = k.at()
  dk.pat = PATTERN_INDEX.wood
  dk.block(DECK, W, 0.3, 2.6, 0, 0, deckZ)
  dk.pat = 0
  for (const e of [-1, 1]) {
    for (const z of [deckZ - 1.1, deckZ + 1.1]) k.cyl(TIMBER, 0.13, 0.13, 1.1, 6, e * (hw - 0.2), 0.3, z)
    ropeSwag(k, ROPE, [e * (hw - 0.2), 1.3, deckZ - 1.1], [e * (hw - 0.2), 1.3, deckZ + 1.1], 0.3, 5, 0.072)
  }
  glow(p, 0, 3.0, hd + 1.0, 0xffd08a, 1.2)
  shade(p, W + 1.5, D + 1.5)
}
