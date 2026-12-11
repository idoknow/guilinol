/**
 * 美国西部 · 地标立面（R4 B 组：从 legacy.ts 画法改走立面语法包 kits/western.ts）。
 *
 * - 1849 木屋街：`falseFront` 假立面木屋（板条墙 aPat 木纹、假立面 ×1.3、四种顶部轮廓轮换、托架 + 角壁柱、框窗 / 百叶、门廊木栈道 + 单坡廊檐，
 *   银行那栋带二层阳台栏）；招牌 `STAGE COACH & BANK 1849` 位置 / 宽度与 R1b-6a 一致。
 * - 魔术城堡：瀑布岩壁由球团岩改成丹霞水平层理岩 `strataMass`（C3 红褐水平层理），岩壁中央开幽黑岩洞口，
 *   两块岩体之上架一段黑钢桁架桥 `steelTruss`（C3「瀑布岩洞魔术城堡 + 黑钢桁架桥」）；城堡体量、瀑布、跌水池、招牌、碰撞盒不变。
 * - 峡谷岩洞：环面拱改成层理岩拱 `strataArch` + 两侧 / 顶部层理岩块；拱内外半径与原环面一致。
 * - 漂流站：板条墙 + 木瓦双坡顶（`boardWall` / `boardGable`）。
 *
 * 坐标、占地、朝向、碰撞（b.extra）、清树圈（b.clear）全部沿用 R1b-6a；颜色取 WEST_SPEC.palette（C3 西部色板），
 * 色板缺的中性色（城堡灰紫、瀑布白）记在 TODO-palette-atlas.md。
 */
import { MLD_SITES, MLD_WEST_STREET, type MldSite } from '../../../contract.ts'
import { rideHeightK } from '../../life/rides.ts'
import { boardGable, boardWall, falseFront, strataArch, strataMass, steelTruss, type FalseFrontTop } from '../../kits/western.ts'
import {
  WARM, faceRoad, frontToRoad, glow, isWater, place, roundTower, sign, signBoard,
  type ParkBuild,
} from '../../kits/legacy.ts'
import { WATER_Y, groundHeight } from '../../terrain.ts'
import { nearestOnPaths } from '../placing.ts'
import type { XZ } from '../../survey.ts'
import { HTL_YAW, WEST_SPEC, magicCastleBox } from './spec.ts'
import { hongtianlei, magicalJourney } from './rides.ts'
import { MLD_LAND_TONES } from '../../style/palette.ts'

const PAL = WEST_SPEC.palette
const TONE = MLD_LAND_TONES.west
/** C3 丹霞三色（水平层理逐层轮换）。 */
const DANXIA = [PAL.primary[0], PAL.primary[1], PAL.primary[2]] as const
/** C3 仿木深棕（立柱 / 门廊 / 托架）。 */
const TIMBER = PAL.roof[0]
/** C3 米黄（檐口 / 窗框 / 线脚）。 */
const CREAM = PAL.primary[3]
/** C3 木屋两色。 */
const WOOD = PAL.roof[1]
const WOOD_D = PAL.roof[2]

// ── 漂流站 ──────────────────────────────────────────────────────────────

function raftStation(b: ParkBuild): void {
  const s = MLD_SITES.raftStation
  const p = place(b, 'west', s.x, s.z, frontToRoad(s.x, s.z, s.rot, s.hd))
  const k = p.k
  boardWall(k, WOOD_D, s.hw * 2, 0.6, s.hd * 2, 0, -0.1, 0)
  for (const lx of [-6.4, -3.2, 0, 3.2, 6.4]) for (const lz of [-3.9, 3.9]) k.block(TIMBER, 0.3, 3.6, 0.3, lx, 0.5, lz)
  boardWall(k, WOOD, s.hw * 2 - 2, 2.6, 2.4, 0, 0.5, -2.6)
  boardGable(k, { w: s.hw * 2, d: s.hd * 2, h: 2.0, over: 0.5, roof: PAL.primary[2], end: WOOD, ridge: TIMBER }, 0, 4.1, 0)
  // R1b-6a：「大峡谷急流泛舟」不在 C3 西部招牌白名单 → 不挂牌，檐下留暖灯
  glow(p, 0, 3.0, s.hd + 0.6, WARM, 1.3)
  // 圆形橡皮艇（附近水面）
  let n = 0
  for (let i = 0; i < 12 && n < 3; i++) {
    const a = (i / 12) * Math.PI * 2
    const x = s.x + Math.sin(a) * 13
    const z = s.z + Math.cos(a) * 13
    if (!isWater(x, z)) continue
    b.solid.west.cyl(0xf28a2a, 1.4, 1.4, 0.6, 10, x, WATER_Y - 0.15, z)
    b.solid.west.cyl(0x2a2a2a, 1.0, 1.0, 0.62, 10, x, WATER_Y - 0.14, z)
    n++
  }
}

// ── 峡谷岩洞 ────────────────────────────────────────────────────────────

/** 峡谷左侧岩洞口：横跨河道的丹霞层理岩拱 + 洞内暗面（朝河道方向）+ 两侧 / 拱顶层理岩块。 */
function canyonCave(b: ParkBuild): void {
  const s = MLD_SITES.canyonCave
  const wet = isWater(s.x, s.z)
  // 河道走向：各方向两侧 8 m 仍是水的方向
  let axis = 0
  let bestN = -1
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI
    let n = 0
    for (const r of [-12, -6, 6, 12]) if (isWater(s.x + Math.sin(a) * r, s.z + Math.cos(a) * r)) n++
    if (n > bestN) {
      bestN = n
      axis = a
    }
  }
  const y0 = wet ? WATER_Y : groundHeight(s.x, s.z)
  const p = place(b, 'west', s.x, s.z, axis, y0)
  const k = p.k
  const mob = b.toon.tier !== 'desktop'
  // 拱圈：内半径 = 原环面内沿（s.r − 2.3）、外半径 = 原外沿（s.r + 1.1），进深 3.4 = 原管径
  strataArch(k, { r: s.r - 2.3, ring: 3.4, depth: 3.4, blocks: 9, colors: DANXIA, cave: 0x120c0a, seed: 0x5ca7e1 }, mob)
  // 拱脚两侧与拱顶的层理岩块（替原 5 团球岩，落点 / 体量相当）
  strataMass(k, { w: 4.6, d: 4.2, h: 5.2, bands: mob ? 3 : 5, colors: DANXIA, taper: 0.72, seed: 11, seams: !mob }, -6.4, -0.6, 0)
  strataMass(k, { w: 4.8, d: 4.4, h: 5.8, bands: mob ? 3 : 5, colors: [DANXIA[1], DANXIA[2], DANXIA[0]], taper: 0.7, seed: 12, seams: !mob }, 6.6, -0.6, 0)
  strataMass(k, { w: 8.4, d: 3.8, h: 2.6, bands: mob ? 2 : 3, colors: [DANXIA[2], DANXIA[0], DANXIA[1]], taper: 0.75, seed: 13, seams: !mob }, 0, s.r + 0.9, 0)
}

// ── 魔术城堡 ────────────────────────────────────────────────────────────

/** 魔术城堡：后排城堡（灰紫墙 + 三座圆塔）+ 前排丹霞层理岩壁（中央岩洞口、两道瀑布、跌水池）+ 岩顶黑钢桁架桥 + 落地木牌。 */
function magicCastle(b: ParkBuild): void {
  const s = MLD_SITES.magicCastle
  // R1b-6 L2 地标竖向夸张 k（SCALE-PLAN §2；招牌字只抬位不拉伸）
  const p = place(b, 'west', s.x, s.z, faceRoad(s.x, s.z, s.r + 4), undefined, rideHeightK('magicCastle'))
  const mob = b.toon.tier !== 'desktop'
  const k = p.k
  const CASTLE = TONE.magicCastle.wall
  const CASTLE_ROOF = TONE.magicCastle.spire
  // 城堡（岩壁之后）
  k.block(CASTLE, 12, 8, 7, 0, 0, -4)
  // 三座圆塔贴城堡后墙（前沿 z ≤ −6.3）：让出 west.castle 演出大厅（局部 z −6.2…−1.3），塔底仍在盒碰撞内
  for (const [x, z, h] of [[-5.4, -7.7, 13], [5.4, -7.7, 12], [0, -7.8, 16]] as const) roundTower(k, CASTLE, CASTLE_ROOF, 1.35, h, 5, x, 0, z)
  // 瀑布岩壁：五块丹霞层理岩沿浅弧排开，前沿 z ≤ 2.4（R1b-6a 修 5 的盒碰撞内）、后沿 z ≥ −1.1（不进演出大厅）。
  // 两端岩体最高（桁架桥桥台）、中央最低（底部开岩洞口），剪影是「两座方山夹一道峡口」。
  const ARC = 5
  const TALL = [9.6, 7.2, 5.6, 7.2, 9.6] as const
  for (let i = 0; i < ARC; i++) {
    const a = -1.05 + (i / (ARC - 1)) * 2.1
    strataMass(k, {
      w: i === 2 ? 4.6 : 3.8, d: i === 2 ? 2.6 : 2.4, h: TALL[i], bands: mob ? 4 : 6, seams: !mob,
      colors: [DANXIA[i % 3], DANXIA[(i + 1) % 3], DANXIA[(i + 2) % 3]], taper: 0.66, jitter: 0.2, seed: 0x3a61c + i,
    }, Math.sin(a) * 6.2, 0, 0.55 + Math.cos(a) * 0.2, -a * 0.12)
  }
  // 中央岩洞口（幽黑方洞 + 半圆拱，凸出岩面 0.25 m，夹在两道瀑布之间）
  k.box(0x120c0a, 2.4, 2.6, 0.5, 0, 1.3, 2.05)
  k.cyl(0x120c0a, 1.2, 1.2, 0.5, mob ? 6 : 10, 0, 2.6, 2.05, 0, Math.PI / 2)
  // 两道瀑布 + 跌水池（原位）
  for (const x of [-2.2, 2.4]) {
    k.box(TONE.waterfall.curtain[0], 2.2, 8.5, 0.3, x, 4.6, 2.7)
    k.box(TONE.waterfall.curtain[1], 1.2, 8.5, 0.32, x + 0.2, 4.6, 2.75)
  }
  k.cyl(TONE.waterfall.pool, 4.2, 4.2, 0.25, 14, 0, 0, 4.2)
  k.cyl(0xe6e2d8, 4.5, 4.5, 0.2, 14, 0, 0, 4.2)
  // 黑钢桁架桥：两端搭进最高两块岩体（y 8.2），跨过峡口与瀑布顶；落在盒碰撞内，纯景观不可走
  steelTruss(k, [-5.2, 8.2, 0], [5.2, 8.2, 0], { h: 1.5, w: 1.8, panels: 5, chord: 0.22, web: 0.12, color: TONE.steel, deck: TONE.trussDeck }, mob)
  signBoard(p, 'magicCastle', 2.6, 0, s.r - 1.4, 1.3, 0, TIMBER)
  castleDoors(p, mob, CASTLE, CASTLE_ROOF)
  // 夜：岩洞口冷光 + 瀑布彩灯（C3 夜：瀑布岩洞彩灯）
  glow(p, 0, 1.6, 2.6, 0x5ad0ff, 1.4)
  glow(p, -2.2, 6.0, 3.1, 0x8fd8ff, 1.1)
  glow(p, 2.4, 6.4, 3.1, 0xd8a0ff, 1.1)
  // 占地本身不做碰撞（站点圆含跌水池前场），只给岩壁 + 城堡实体补一块盒碰撞
  // 局部 x ±10.6、z −8.8…2.4：含岩体外沿与后排圆塔（z −8.4）
  b.extra.push(magicCastleBox())
}

/**
 * 魔术城堡进出口（rides/west.castle/seat.ts 的 gate / exitDoor 同一组局部坐标）：
 * 左翼门楼（局部 x −9.9…−6.7）正中红幕门进场，门楣跑马灯招牌；最左岩体正面木框拱门散场。
 * p.k 竖向 ×ky（1.3），门洞按实高 ≈ 2.6 m 反算。
 */
function castleDoors(p: ReturnType<typeof place>, mob: boolean, wall: number, roof: number): void {
  const k = p.k
  const ky = p.ky ?? 1
  const gx = -8.3
  const STONE = 0xd9c9a8
  const DARK = 0x140a10
  const BRASS = 0xb5863d
  // 门楼：墙身 + 深色勒脚 + 压顶 + 前沿垛口 + 左前角小塔
  k.block(wall, 3.2, 3.4, 2.8, gx, 0, 0.4)
  k.block(0x4a3f52, 3.34, 0.32, 2.94, gx, 0, 0.4)
  k.block(roof, 3.4, 0.16, 3.0, gx, 3.4, 0.4)
  for (let i = 0; i < 5; i++) k.block(wall, 0.42, 0.4, 0.34, gx - 1.45 + i * 0.725, 3.56, 1.72)
  roundTower(k, wall, roof, 0.48, 4.3, 1.6, gx - 1.62, 0, 1.5, mob ? 6 : 10)
  // 红幕门：深色门洞 + 半圆拱 + 两片微开的酒红幕 + 铜色束带 + 石门框
  const doorH = 2.6 / ky
  k.box(DARK, 1.5, doorH, 0.12, gx, doorH / 2, 1.84)
  k.cyl(DARK, 0.75, 0.75, 0.12, mob ? 8 : 14, gx, doorH, 1.84, 0, Math.PI / 2)
  for (const e of [-1, 1]) {
    p.cloth.box(e < 0 ? 0x992638 : 0x7a1c2b, 0.72, doorH + 0.5, 0.06, gx + e * 0.39, (doorH + 0.5) / 2, 1.92)
    k.box(BRASS, 0.1, 0.1, 0.1, gx + e * 0.66, doorH * 0.45, 1.97)
    k.block(STONE, 0.24, doorH + 0.15, 0.26, gx + e * 0.88, 0, 1.86)
  }
  // 门楣招牌（字只抬位不拉伸）+ 上下两排跑马灯
  sign(p, 'magicCastle', 2.3, gx, 3.0, 1.95)
  const n = mob ? 6 : 10
  for (const ly of [2.72, 3.28]) for (let i = 0; i < n; i++) p.chase.box(0xffd166, 0.12, 0.12 / ky, 0.12, gx - 1.25 + (2.5 * i) / (n - 1), ly, 1.96)
  glow(p, gx, 2.0, 2.5, 0xffc46b, 1.3)
  // 出口：最左岩体正面木框矿洞门（方洞 + 原木门框），门柱上挂暖色马灯
  const ex = -5.4
  const exH = 2.5 / ky
  k.box(DARK, 1.3, exH, 0.3, ex, exH / 2, 1.98)
  for (const e of [-1, 1]) k.block(TIMBER, 0.2, exH + 0.18 / ky, 0.22, ex + e * 0.76, 0, 2.1)
  k.block(TIMBER, 1.9, 0.2 / ky, 0.26, ex, exH, 2.1)
  k.box(0x2a1a12, 0.16, 0.24 / ky, 0.16, ex + 0.76, exH * 0.78, 2.3)
  glow(p, ex + 0.76, exH * 0.78, 2.4, 0xffb35a, 0.9)
}

// ── 1849 木屋街 ─────────────────────────────────────────────────────────

/** 木屋墙身五色轮换（C3 木屋 #8A5A3A / #5A3A24 之间的暖棕阶）。 */
const HOUSE_TONE = TONE.house
/** 假立面顶部轮廓轮换：银行（0 号）山花 + 阳台，其余平顶 / 阶梯 / 拱顶交替，避免一排同一张脸。 */
const HOUSE_TOP: readonly FalseFrontTop[] = ['pediment', 'flat', 'stepped', 'arched', 'flat']

/** 1849 西部木屋街：假立面木屋 + 门廊（正面朝园路）。 */
function westHouse(b: ParkBuild, s: MldSite, i: number): void {
  const hw = s.hw ?? 3.5
  const hd = s.hd ?? 4
  const p = place(b, 'west', s.x, s.z, frontToRoad(s.x, s.z, s.rot ?? 0, hd))
  const mob = b.toon.tier !== 'desktop'
  // C3 夸张：假立面 ×1.3（6.4 → 8.3 m）、招牌 ×1.3
  const a = falseFront(p, {
    hw, hd, bodyH: 4.2, frontH: 6.4 * 1.3, roofH: 1.4,
    body: HOUSE_TONE[i % 5], front: HOUSE_TONE[(i + 2) % 5], trim: CREAM, timber: TIMBER, roof: TONE.houseRoof,
    top: HOUSE_TOP[i % HOUSE_TOP.length], porch: 2.0, balcony: i === 0 || i === 3, shutter: i % 2 ? PAL.primary[2] : TONE.shutter, mobile: mob,
  })
  if (i === 0) sign(p, 'bank1849', Math.min(hw * 2 - 0.3, (hw * 2 - 0.6) * 1.3), 0, 6.6, a.faceZ + 0.02)
}

/** R4：地标画法入口（片区入口在 west/build.ts westLand）。 */
export function westLandmarks(b: ParkBuild): void {
  raftStation(b)
  canyonCave(b)
  magicCastle(b)
  hongtianlei(b)
  magicalJourney(b)
  MLD_WEST_STREET.forEach((s, i) => westHouse(b, s, i))
}

// ── 机位建议（测量批用；本轮不截图） ─────────────────────────────────────

export interface ShotHint {
  readonly name: string
  readonly landmark: string
  /** 角色站位（已吸附到最近园路面）。 */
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

const front = (s: { readonly x: number; readonly z: number }, ry: number, d: number): XZ => [s.x + Math.sin(ry) * d, s.z + Math.cos(ry) * d]

/**
 * 每个地标一条机位建议（测量批 `cage-vite/shots.mjs @x,z,yaw,wait` 直接可用）：站位 = 地标正面外若干米吸附到最近园路，相机在站位背后看地标。
 * 已有验收机位：17（门楼内 → 木屋街 / 轰天雷）、18（#145 → 轰天雷 / 梦幻旅程）；下列为补充。夜景同机位加 `?mldNight=1` 复拍。
 */
export function westShotHints(): ShotHint[] {
  const S = MLD_SITES
  const st = MLD_WEST_STREET[0]
  const out = [
    hint('西部 · 1849 银行假立面（正面平视）', 'westStreet', [st.x, st.z], front(st, frontToRoad(st.x, st.z, st.rot ?? 0, st.hd ?? 4), 11), 0.08, 5.5, '看假立面四种顶部轮廓、门廊、阳台栏与 STAGE COACH & BANK 1849 招牌'),
    hint('西部 · 魔术城堡层理岩壁 + 瀑布', 'magicCastle', [S.magicCastle.x, S.magicCastle.z], front(S.magicCastle, faceRoad(S.magicCastle.x, S.magicCastle.z, S.magicCastle.r + 4), 20), 0.14, 6.5, '看水平层理、岩洞口、两道瀑布与岩顶黑钢桁架；夜看岩洞冷光 / 瀑布彩灯'),
    hint('西部 · 峡谷层理岩拱', 'canyonCave', [S.canyonCave.x, S.canyonCave.z], [S.canyonCave.x - 14, S.canyonCave.z + 4], 0.1, 6, '从岸边看拱圈色带与洞内暗面（漂流艇穿洞）'),
    hint('西部 · 轰天雷图腾 + 雨棚', 'hongtianlei', [S.hongtianlei.x, S.hongtianlei.z], front(S.hongtianlei, HTL_YAW, 16), 0.32, 7, '仰拍 45 m 塔：图腾四段、雷鸟塔冠、背后黑钢斜撑；夜看塔身跑马'),
    hint('西部 · 梦幻旅程阶梯山花', 'magicalJourney', [S.magicalJourney.x, S.magicalJourney.z], front(S.magicalJourney, S.magicalJourney.rot ?? 0, 16), 0.12, 6, '黄馆阶梯山花米黄压顶、两侧小塔楼、MAGICAL JOURNEY 灯箱'),
    hint('西部 · 漂流站木瓦顶', 'raftStation', [S.raftStation.x, S.raftStation.z], front(S.raftStation, frontToRoad(S.raftStation.x, S.raftStation.z, S.raftStation.rot, S.raftStation.hd), 12), 0.1, 5.5, '板条墙木纹 + 木瓦双坡顶 + 水面橡皮艇'),
  ]
  return out.filter((h): h is ShotHint => h !== null)
}
