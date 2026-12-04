/**
 * 曼佗罗园 · R2b 过渡实现（LegacyLandAdapter）：函数体自原 prototype-zones.ts「曼佗罗园」段原样搬出，坐标 / 招牌零改动。
 */
import * as THREE from 'three'
import { MLD_CHINA_SHOPS, MLD_CRUISE_BOAT, MLD_CRUISE_DECK_Y, MLD_CRUISE_GANGWAY, MLD_PARK, MLD_SITES, MLD_WEST_STREET, deckById, localToWorld, type MldSite, type MldXZ } from '../../../contract.ts'
import { deckFloor } from '../../../collision.ts'
import { CRUISE_LINK } from './spec.ts'
import { buildYuelao } from './yuelao.ts'
import type { LegacyLandAdapter } from '../../core/types.ts'
import { BED_Y, WATER_Y, groundHeight } from '../../terrain.ts'
import { rideHeightK } from '../../life/ride-phase.ts'
import {
  ATLAS_RECT, DARK, GOLD, JADE, MARBLE, RUST, SIGN_BATTEN, SIGN_WOOD, VERMILION, WALL_GREY, WALL_GREY2, WARM, WHITE, WIN, WOOD, WOOD_D,
  atlasGeo, atlasRemap, bm, contactShadow, crenelWall, eave, faceRoad, faceWater, frontToRoad, gable, glow, hip, hipGeo, isWater, place,
  pool, roadDistance, rockGeo, roundTower, shade, sign, signBoard, signH, siteR, triGeo, win, winRow, world,
  type AtlasKey, type Kit, type ParkBuild, type Place, type RockOpts, type SolidGroup, type XZ,
} from '../../kits/legacy.ts'

export const mantuoluoLegacy: LegacyLandAdapter = { land: 'mantuoluo', build: (b: ParkBuild) => mantuoluo(b) }

/** R1b-6b：地标层（月老阁 / 福满云天 / 游湖码头 + 跳板），由 build.ts 调用。 */
export function mantuoluoLandmarks(b: ParkBuild): void {
  mantuoluo(b)
}

// ── 曼佗罗园 ────────────────────────────────────────────────────────────

function mantuoluo(b: ParkBuild): void {
  const S = MLD_SITES
  // 月老阁：湖心岛八角三重檐阁 + 殿内参观（yuelao.ts）
  const yl = S.yuelao
  buildYuelao(b)
  // 福满云天：山坡三层高阁（深灰黑瓦、炭黑圆柱、白墙、黑底金字匾、汉白玉阶）
  const fm = S.fumanyuntian
  // 方形占地：朝向只在 rot + kπ/2 中取最朝湖的一面（碰撞盒不变）
  const q = Math.PI / 2
  const fry = fm.rot + Math.round((faceWater(fm.x, fm.z) - fm.rot) / q) * q
  // R1b-6 L2 地标竖向夸张 k（月老阁可入内参观，层高 / 台阶不动，保持 1）
  const pf = place(b, 'mantuoluo', fm.x, fm.z, fry, undefined, rideHeightK('fumanyuntian'))
  const f = pf.k
  const TILE = 0x2e3236
  const COL = 0x2a2a2c
  f.block(MARBLE, fm.hw * 2 + 2.4, 4.6, fm.hd * 2 + 2.4, 0, -3.6, 0)
  for (let i = 0; i < 6; i++) f.block(MARBLE, 4.0, 2.0 - i * 0.17, 0.45, 0, -1.0, fm.hd + 1.425 + i * 0.45)
  const floors: readonly [number, number, number][] = [[10, 0, 4.2], [8, 5.2, 3.6], [6, 9.8, 3.2]]
  floors.forEach(([w, y, h], i) => {
    f.block(WHITE, w - 1.2, h, w - 1.2, 0, y + 1.0, 0)
    const n = 4
    for (let j = 0; j < n; j++) {
      const t = -w / 2 + 0.5 + (j * (w - 1)) / (n - 1)
      for (const [x, z] of [[t, w / 2 - 0.5], [t, -w / 2 + 0.5], [w / 2 - 0.5, t], [-w / 2 + 0.5, t]] as const) f.cyl(COL, 0.24, 0.24, h, 8, x, y + 1.0, z)
    }
    if (i < 2) eave(f, TILE, w + 2.2, w + 2.2, 1.0, 0.74, 0, y + 1.0 + h, 0)
    else hip(f, TILE, w + 2.6, w + 2.6, 3.4, 0, y + 1.0 + h, 0, 0, 0)
    winRow(pf, 3, w - 3.6, y + 1.0 + h * 0.5, (w - 1.2) / 2 + 0.03, 0.9, h * 0.45)
    if (i === 0) {
      // 黑底金字「福满云天」匾：挂在檐下柱列之前
      f.box(DARK, 3.8, 1.05, 0.06, 0, y + 1.0 + h - 0.55, w / 2 - 0.2)
      sign(pf, 'fuman', 3.6, 0, y + 1.0 + h - 0.55, w / 2 - 0.16)
    }
  })
  f.ball(GOLD, 0.3, 0, 17.7, 0, 6, 4)
  glow(pf, 0, 4.2, fm.hd + 0.4, WARM, 1.4)
  b.clear.push({ x: fm.x, z: fm.z, r: 9 }, { x: yl.x, z: yl.z, r: 7 })
  cruisePier(b)
}

// ── 游湖码头（R1b-6c：靠曼佗罗东岸；official_mandala_01：石砌驳岸栈台 + 卵石柱木栏 + 红灯笼，黄瓦画舫贴栏靠泊） ──

const PIER_STONE = 0xb4ab9c
const PIER_CURB = 0x8e877c
const PEBBLE = 0x8d8478
const PEBBLE_CAP = 0xa8a196
const RAIL_WOOD = 0x6e4526
const PLANK = 0x8a6a48
const PLANK_GAP = 0x6e5236
const PILE = 0x9a968e

/** 卵石柱 + 两道木横栏（沿局部 x，lz 处；skip(lx) 为真的段留空作登船 / 跳板口）。 */
function pebbleFence(k: Kit, x0: number, x1: number, lz: number, skip: (lx: number) => boolean): void {
  const n = Math.max(1, Math.round((x1 - x0) / 2.3))
  const step = (x1 - x0) / n
  for (let i = 0; i <= n; i++) {
    const lx = x0 + i * step
    if (skip(lx)) continue
    k.block(PEBBLE, 0.42, 0.92, 0.42, lx, 0, lz)
    k.block(PEBBLE_CAP, 0.52, 0.08, 0.52, lx, 0.92, lz)
    if (i === n) continue
    const mid = lx + step / 2
    if (skip(lx + step) || skip(mid)) continue
    for (const y of [0.42, 0.8]) k.box(RAIL_WOOD, step - 0.4, 0.09, 0.08, mid, y, lz)
  }
}

function cruisePier(b: ParkBuild): void {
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
  // 湖侧卵石柱木栏（画舫贴栏靠泊），船门对位处留 2.6 m 登船口
  const door = boat.pierLx
  pebbleFence(k, -cp.hw + 0.3, cp.hw - 0.3, cp.hd - 0.25, lx => Math.abs(lx - door) < 1.3)
  // 岸侧矮栏（跳板口留空）；南北两头不封，石板面直接看水
  pebbleFence(k, -cp.hw + 0.3, cp.hw - 0.3, -(cp.hd - 0.25), lx => Math.abs(lx) < gw.hw + 0.35)
  // 登船口两侧红灯笼柱（湖侧，夜里亮）+ 岸侧两头各一
  const lanterns: [number, number][] = [
    [door - 1.6, cp.hd - 0.25],
    [door + 1.6, cp.hd - 0.25],
    [cp.hw - 0.6, -(cp.hd - 0.25)],
    [-cp.hw + 0.6, -(cp.hd - 0.25)],
  ]
  for (const [lx, lz] of lanterns) {
    k.cyl(0x2a2a2c, 0.08, 0.08, 2.4, 6, lx, 0, lz)
    k.box(0x2a2a2c, 0.5, 0.05, 0.05, lx, 2.38, lz)
    pc.neon.box(0xff4a30, 0.42, 0.56, 0.42, lx, 2.5, lz)
    glow(pc, lx, 2.45, lz, 0xff6a40, 1.17)
  }
  // 系船石墩（登船口两侧，船缆搭上去）
  for (const e of [-1, 1]) {
    k.cyl(PIER_CURB, 0.16, 0.2, 0.45, 8, door + e * 3.4, 0, cp.hd - 0.55)
    k.cyl(0xd8c8a0, 0.05, 0.05, 1.2, 4, door + e * 3.4, 0.38, cp.hd - 0.05, 0, Math.PI / 2 - 0.15, 0)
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
  signBoard(pc, 'cruise', 2.8, 0, -(cp.hd - 0.3), 2.95, Math.PI)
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

