// @frame plan
/**
 * 曼佗罗园地标层（R4 B3：由 legacy.ts 改为 kits/garden.ts 园林语法 + kits/chinese.ts 屋面曲线；占地 / 朝向 / 碰撞 / 招牌位不动）。
 * - 月老阁：yuelao.ts（湖心岛八角三重檐阁 + 殿内参观，未改）。
 * - 福满云天（mld_boat_fuman_02）：garden.tieredHall 三层方阁（汉白玉台基 + 白墙 + 炭黑圆柱回廊 + 黑瓦凹曲腰檐裙 +
 *   顶层歇山 + 首层正中红门），黑底金字「福满云天」匾挂首层檐下；桌面档加台基汉白玉望柱栏、原木平座栏、匾额金边、花格窗棂。
 * - 游湖码头：石砌栈台 + garden.pebbleFence 卵石柱木栏 + garden.lanternMast 红灯笼杆 + 系船石墩 + 跳板 / 白石望柱栏 + 门架牌
 *   （official_mandala_01；几何自 legacy.ts 原样搬出，只换成 kit 调用）。
 * 色值：片区色板 MLD_LAND_PALETTE.mantuoluo 有的取色板，没有的暂作本文件常量，已记入 TODO-palette-atlas.md。
 */
import { MLD_CRUISE_BOAT, MLD_CRUISE_DECK_Y, MLD_CRUISE_GANGWAY, MLD_SITES, deckById, localToWorld } from '../../../contract.ts'
import { deckFloor } from '../../../collision.ts'
import { MLD_LAND_PALETTE, MLD_LAND_TONES } from '../../style/palette.ts'
import { BED_Y } from '../../terrain.ts'
import { rideHeightK } from '../../life/ride-phase.ts'
import { DARK, MARBLE, win, glow, place, shade, sign, signBoard, type ParkBuild } from '../../kits/legacy.ts'
import { balustrade, hipShape, paintRoof } from '../../kits/chinese.ts'
import { lanternMast, pebbleFence, plaqueFrame, tieredHall } from '../../kits/garden.ts'
import { takeMooredBoat } from '../../rides/mantuoluo.cruise/boat.ts'
import { CRUISE_LINK } from './spec.ts'
import { drawPlinth } from '../../rides/mantuoluo.fuman/plinth.ts'
import { floorY, HALL_YAW, STAIR } from '../../rides/mantuoluo.fuman/seat.ts'
import { buildYuelao } from './yuelao.ts'

const PAL = MLD_LAND_PALETTE.mantuoluo
const TONE = MLD_LAND_TONES.mantuoluo
const PI = Math.PI

/** 白墙 / 原木 / 炭黑柱（色板 primary）、黑瓦（roof[1]）、挂灯（accent[0]）。 */
const WHITE_WALL = PAL.primary[0]
const LOG = PAL.primary[2]
const CHARCOAL = PAL.primary[3]
const BLACK_TILE = PAL.roof[1]
const LANTERN = PAL.accent[0]
/** 色板外（TODO-palette-atlas.md）：檐底深木、窗棂、红门、码头石作。 */
const EAVE_UNDER = TONE.eaveUnder
const LATTICE = TONE.lattice
const DOOR_RED = TONE.doorRed
const PIER_STONE = TONE.stone[0]
const PIER_CURB = TONE.stone[1]
const PEBBLE = { pebble: TONE.stone[2], cap: TONE.stone[3], rail: TONE.wood[0] } as const
const PLANK = TONE.wood[1]
const PLANK_GAP = TONE.wood[2]
const PILE = TONE.stone[4]

export interface ShotHint {
  readonly landmark: string
  readonly at: readonly [number, number]
  readonly look: readonly [number, number, number]
  readonly note: string
}

/** 福满云天朝向：方形占地，只在 rot + kπ/2 中取最朝湖的一面（碰撞盒不变）。 */
function fumanYaw(): number {
  return HALL_YAW
}

/**
 * 地标机位建议（不截图，留给测量会话取景）：at = 站位（世界 xz，眼高 1.6 m），look = 瞄点（世界 xz + 高）。
 */
export function mantuoluoShotHints(): ShotHint[] {
  const S = MLD_SITES
  const fm = S.fumanyuntian
  const ry = fumanYaw()
  const w = localToWorld(fm.x, fm.z, ry, 3, fm.hd + 14)
  const cp = S.cruisePier
  const c = localToWorld(cp.x, cp.z, cp.rot, cp.hw * 0.4, -(cp.hd + 9))
  const yl = S.yuelao
  const r1 = (v: number): number => Math.round(v * 10) / 10
  return [
    { landmark: 'fumanyuntian', at: [r1(w.x), r1(w.z)], look: [fm.x, fm.z, 9], note: '阶前偏右 14 m 仰拍：三层黑瓦翼角 + 首层「福满云天」匾 + 汉白玉阶' },
    { landmark: 'cruisePier', at: [r1(c.x), r1(c.z)], look: [cp.x, cp.z, 2], note: '跳板陆端回看：门架「游湖码头」牌 + 红灯笼登船口 + 黄瓦画舫' },
    { landmark: 'yuelao', at: [yl.x, r1(yl.z + yl.hd + 16)], look: [yl.x, yl.z, 8], note: '月老堤尾正对：八角三重檐 + 汉白玉台基 + 堤栏红挂灯' },
  ]
}

/** 福满云天（山坡三层高阁：深灰黑瓦、炭黑圆柱、白墙、黑底金字匾、汉白玉阶）。 */
function fumanyuntian(b: ParkBuild, near: boolean): void {
  const fm = MLD_SITES.fumanyuntian
  // R1b-6 L2 地标竖向夸张 k（与旧画法同一系数）
  const pf = place(b, 'mantuoluo', fm.x, fm.z, fumanYaw(), undefined, rideHeightK('fumanyuntian'))
  const f = pf.k
  drawPlinth(f, MARBLE)
  // 下两层保留柱网与飞檐；墙分片，首层红门和西侧散客门留净空。
  const paint = { tile: BLACK_TILE, under: EAVE_UNDER, ridge: CHARCOAL }
  f.block(WHITE_WALL, 3.25, 6.55, 0.2, 2.78, -1.35, 4.3)
  f.block(WHITE_WALL, 0.83, 6.55, 0.2, -1.59, -1.35, 4.3)
  f.block(WHITE_WALL, 0.65, 6.55, 0.2, -4.05, -1.35, 4.3)
  f.block(WHITE_WALL, 1.8, 1.38, 0.2, -2.86, 3.82, 4.3)
  for (const side of [-1, 1]) {
    f.block(DOOR_RED, 0.85, 3.95, 0.11, side * 1.62, floorY(side * 1.62, 4.45), 4.45)
  }
  win(pf, 2.83, 3.02, 4.42, 1.55, 1.55)
  if (near) f.box(LATTICE, 0.08, 1.58, 0.06, 2.83, 3.02, 4.49)
  f.block(CHARCOAL, 2.4, 0.22, 0.23, 0, 3.77, 4.3)
  f.block(WHITE_WALL, 8.8, 5.2, 0.2, 0, 0, -4.3)
  // 背墙浅浮雕呼应窗外湖山，折返参观时可看，凸出墙面仅一掌。
  f.box(LOG, 3.2, 1.4, 0.08, 0, 3.43, -4.15)
  f.box(MARBLE, 2.98, 1.18, 0.07, 0, 3.43, -4.09)
  for (const [x, r] of [[-0.73, 0.4], [0, 0.53], [0.75, 0.34]]) {
    f.ball(LATTICE, r, x, 3.26, -4.04, 5, 3, 1.25, 1.03, 0.14)
  }
  f.block(WHITE_WALL, 0.2, 6.55, 8.5, 4.3, -1.35, 0)
  f.block(WHITE_WALL, 0.2, 6.55, 8.5, -4.3, -1.35, 0)
  for (const [w, bottom, top] of [[10, 1, 5.2], [8, 6.2, 9.8]]) {
    const c = w / 2 - 0.5
    for (const x of [-c, -c / 3, c / 3, c]) for (const z of [-c, c]) {
      const foot = w === 10 ? floorY(x, z) : bottom
      f.cyl(CHARCOAL, 0.19, 0.19, top - foot, 8, x, foot, w === 8 && z > 0 ? 3.93 : z)
    }
    paintRoof(f, { ...hipShape(w + 2.2, w + 2.2, 0), h: 2.4,
      curl: 0.47, flare: 0.28, thick: 0.26, tMax: w === 10 ? 0.27 : 0.55,
      rows: near ? 2 : 1, cols: near ? 4 : 3 }, paint, 0, top, 0)
  }
  // 上行与下行各一架通梯，梯口之间是朝湖的平座，二楼后壁收在梯井后。
  const stair = STAIR
  const tread = (stair.front - stair.back) / stair.steps
  for (const side of [-1, 1]) {
    const x = side * stair.x
    const foot = floorY(x, stair.back)
    const rise = stair.high - foot
    const run = stair.front - stair.back
    // 通长梯梁托住踏板，梁顶与踏板底齐。
    f.box(LOG, 0.22, 0.22, Math.hypot(run, rise), x, foot + rise / 2 - 0.19,
      stair.back + run / 2, 0, -Math.atan2(rise, run))
    const railX = x + side * 0.49
    f.box(LOG, 0.08, 0.09, Math.hypot(run, rise), railX, foot + rise / 2 + 0.72,
      stair.back + run / 2, 0, -Math.atan2(rise, run))
    for (const u of [0, 0.5, 1]) f.block(LOG, 0.09, 0.74, 0.09, railX, foot + rise * u, stair.back + run * u)
    for (let i = 0; i < stair.steps; i++) {
      const y = foot + rise * (i + 0.5) / stair.steps
      f.box(LOG, 1.12, 0.14, tread + 0.02, x, y - 0.07, stair.back + (i + 0.5) * tread)
    }
  }
  f.box(LOG, 5.25, 0.24, 5.85, 0, stair.high - 0.12, -0.42)
  f.block(WHITE_WALL, 5.25, 3.35, 0.16, 0, stair.high, 1.58)
  for (const x of [-1.65, 0, 1.65]) win(pf, x, 8.0, 1.69, 1.05, 1.35)
  f.box(LOG, 8.45, 0.24, 1.46, 0, stair.high - 0.12, stair.front + 0.73)
  f.block(LOG, 8.45, 0.12, 0.11, 0, stair.high + 0.63, 3.94)
  for (const x of [-3.4, 0, 3.4]) f.block(LOG, 0.12, 0.66, 0.12, x, stair.high, 3.94)
  f.block(WHITE_WALL, 6.6, 3.6, 0.18, 0, 6.2, -3.62)
  tieredHall(pf, { tiers: [{ w: 6, y: 9.8, h: 3.2 }], base: 1,
    wall: WHITE_WALL, column: CHARCOAL, paint, overhang: 1.1, curl: 0.55,
    topH: 3.4, top: 'xieshan', gable: EAVE_UNDER, near })
  // 台基汉白玉望柱栏（桌面档；mld_boat_fuman_02）：正面让出踏步口，两侧整段
  if (near) {
    const e = fm.hw + 1.0
    // 左前门通往园路，入口与散客门之间不横架白石栏。
    balustrade(f, MARBLE, 2.35, e - 0.1, floorY(4, e), e, 0.85, 1.8)
    for (const side of [-1, 1]) {
      const x = side * e
      for (let z = -5.5; z <= 2; z += 2.5) {
        const y = floorY(x, z)
        f.block(MARBLE, 0.24, 0.9, 0.24, x, y, z)
        f.box(MARBLE, 0.12, 0.12, 2.56, x, floorY(x, z + 1.25) + 0.65, z + 1.25, 0, 0.27)
      }
    }
  }
  // 黑底金字「福满云天」匾：首层檐下、柱列之前
  const py = 4.65
  const plaqueZ = 4.74
  f.box(DARK, 3.8, 1.05, 0.06, 0, py, plaqueZ + 0.06)
  if (near) plaqueFrame(f, 3.8, 1.05, 0, py, plaqueZ + 0.1)
  sign(pf, 'fuman', 3.6, 0, py, plaqueZ + 0.1)
  glow(pf, 0, 4.2, fm.hd + 0.4, 0xffd08a, 1.4)
}

/** 游湖码头（R1b-6c：靠曼佗罗东岸；石砌驳岸栈台 + 卵石柱木栏 + 红灯笼，黄瓦画舫贴栏靠泊）。 */
function cruisePier(b: ParkBuild): void {
  takeMooredBoat(b)
  const cp = MLD_SITES.cruisePier
  // 台面高 = contract 栈台 deckY（玩家落脚同一高度）；局部 +x 顺岸指北、+z 朝湖（画舫）、−z 朝岸（跳板）
  const cy = MLD_CRUISE_DECK_Y
  const pc = place(b, 'mantuoluo', cp.x, cp.z, cp.rot, cy)
  const k = pc.k
  const gw = MLD_CRUISE_GANGWAY
  const boat = MLD_CRUISE_BOAT
  // 石砌栈台：浅灰石板面 + 深色压边 + 石桩
  k.block(PIER_STONE, cp.hw * 2, 0.35, cp.hd * 2, 0, -0.35, 0)
  for (const e of [-1, 1]) k.box(PIER_CURB, cp.hw * 2 + 0.1, 0.12, 0.3, 0, 0.0, e * (cp.hd - 0.15))
  for (const e of [-1, 1]) k.box(PIER_CURB, 0.3, 0.12, cp.hd * 2, e * (cp.hw - 0.15), 0.0, 0)
  for (let i = 0; i <= 8; i++) {
    for (const e of [-1, 1]) k.block(PILE, 0.45, cy - BED_Y, 0.45, -cp.hw + 0.3 + (i * (cp.hw * 2 - 0.6)) / 8, BED_Y - cy, e * (cp.hd - 0.3))
  }
  // 湖侧卵石柱木栏（画舫贴栏靠泊），船门对位处留 2.6 m 登船口；岸侧矮栏（跳板口留空）；南北两头不封
  const door = boat.pierLx
  pebbleFence(k, PEBBLE, -cp.hw + 0.3, cp.hw - 0.3, cp.hd - 0.25, lx => Math.abs(lx - door) < 1.3)
  pebbleFence(k, PEBBLE, -cp.hw + 0.3, cp.hw - 0.3, -(cp.hd - 0.25), lx => Math.abs(lx) < gw.hw + 0.35)
  // 登船口两侧红灯笼杆（湖侧，夜里亮）+ 岸侧两头各一
  for (const [lx, lz] of [[door - 1.6, cp.hd - 0.25], [door + 1.6, cp.hd - 0.25], [cp.hw - 0.6, -(cp.hd - 0.25)], [-cp.hw + 0.6, -(cp.hd - 0.25)]] as const) {
    lanternMast(pc, lx, lz, 0, 0x2a2a2c, LANTERN)
  }
  // 系船石墩（登船口两侧，船缆搭上去）
  for (const e of [-1, 1]) {
    k.cyl(PIER_CURB, 0.16, 0.2, 0.45, 8, door + e * 3.4, 0, cp.hd - 0.55)
    k.cyl(0xd8c8a0, 0.05, 0.05, 1.2, 4, door + e * 3.4, 0.38, cp.hd - 0.05, 0, PI / 2 - 0.15, 0)
  }
  // 跳板：码头内沿 → 岸内陆端（contract 线形栈道同源；台面高走 collision.deckFloor，末段顺坡落地）
  const deck = deckById('cruise-gangway')
  if (deck && deck.kind === 'line') {
    const s0 = cp.hd
    const s1 = deck.length
    const n = Math.max(2, Math.ceil((s1 - s0) / 0.6))
    for (let i = 0; i < n; i++) {
      const sa = s0 + ((s1 - s0) * i) / n
      const sb = s0 + ((s1 - s0) * (i + 1)) / n
      const y = deckFloor(deck, (sa + sb) / 2) - cy
      k.box(PLANK, gw.hw * 2, 0.14, sb - sa + 0.02, 0, y - 0.07, -(sa + sb) / 2)
      k.box(PLANK_GAP, gw.hw * 2 - 0.1, 0.02, 0.05, 0, y + 0.005, -sb)
    }
    // 白石望柱栏：只护跨水段（陆端 1.2 m 前收口，人从陆端两侧都能下）
    const railEnd = s1 - 1.2
    for (const e of [-1, 1]) {
      const m = Math.max(2, Math.round((railEnd - s0) / 1.5))
      for (let i = 0; i <= m; i++) {
        const s = s0 + ((railEnd - s0) * i) / m
        const y = deckFloor(deck, s) - cy
        k.block(MARBLE, 0.16, 0.95, 0.16, e * (gw.hw - 0.08), y, -s)
        if (i % 2 === 0) k.block(PILE, 0.3, deckFloor(deck, s) - BED_Y, 0.3, e * (gw.hw - 0.08), BED_Y - cy, -s)
      }
      k.box(MARBLE, 0.12, 0.1, railEnd - s0, e * (gw.hw - 0.08), 0.92, -(s0 + railEnd) / 2)
    }
  }
  // 码头牌：跳板口门架（板底 2.95 m，不挡人；正面朝岸，来客迎面看到）
  signBoard(pc, 'cruise', 2.8, 0, -(cp.hd - 0.3), 2.95, PI)
  // 跳板陆端 + 园路连接线两侧不种树（landscape 只认 internalRoads 退线，连接线另给免树圆）
  b.clear.push({ x: gw.land[0], z: gw.land[1], r: 4 })
  const link = CRUISE_LINK
  if (link) {
    for (let i = 0; i + 1 < link.length; i++) {
      const [ax, az] = link[i]
      const [bx, bz] = link[i + 1]
      const L = Math.hypot(bx - ax, bz - az)
      for (let s = 0; s <= L; s += 2) b.clear.push({ x: ax + ((bx - ax) * s) / L, z: az + ((bz - az) * s) / L, r: 2.6 })
    }
  }
}

/** 曼佗罗园地标层（由 build.ts 调用）。 */
export function mantuoluoLandmarks(b: ParkBuild): void {
  const near = b.toon.tier === 'desktop'
  const S = MLD_SITES
  buildYuelao(b)
  fumanyuntian(b, near)
  b.clear.push({ x: S.fumanyuntian.x, z: S.fumanyuntian.z, r: 9 }, { x: S.yuelao.x, z: S.yuelao.z, r: 7 })
  cruisePier(b)
}
