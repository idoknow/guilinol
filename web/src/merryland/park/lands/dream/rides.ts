/**
 * 梦幻世界 · 乘坐设施（R4 B 组：自 legacy.ts 迁出，坐标 / 运转层骨 / 座位 / 碰撞 / 第一视角路线零改动）。
 * 高空飞翔、惊声尖叫、梦幻水世界本体是乘坐机构（R5 乘坐手感另有会话），本轮只换出处，几何与 R1b-6a 逐件一致；
 * 童话立面语法（鱼鳞尖顶 / 卡通拱窗 / 糖果柱 / 波浪墙）落在 dream/landmarks.ts 的建筑上。
 * 机位建议见 dream/landmarks.ts `dreamShotHints`。
 */
import * as THREE from 'three'
import { MLD_SITES } from '../../../contract.ts'
import { rideBone, rideHeightK, rideStatic, waterBucketTip } from '../../life/rides.ts'
import { registerSeat } from '../../life/seats.ts'
import { booth, fenceLine, trough } from '../../kits/ride-parts-west-dream.ts'
import { bm, frontToRoad, glow, place, shade, signBoard, win, type ParkBuild } from '../../kits/legacy.ts'
import { flyingTowerBuild } from '../../rides/dream.flying/tower.ts'
import { blueSlide, waterSeat } from '../../rides/dream.water/seat.ts'
import { screamSwingBuild } from '../../rides/dream.scream/body.ts'

/** 林丘顶「高空飞翔」塔式飞椅：塔本体、转盘、吊椅、站台都在 rides/dream.flying/tower.ts（项目目录自管）。 */
export function flyingTower(b: ParkBuild): void {
  flyingTowerBuild(b)
}

/**
 * 惊声尖叫（Giant Frisbee 式大摆锤）：本体、座位、碰撞、夜灯都在 rides/dream.scream/body.ts（项目目录自管，12-10 照实拍重做）。
 */
export function screamSwing(b: ParkBuild): void {
  screamSwingBuild(b)
}

/**
 * 梦幻水世界（树屋水寨，报告第二章：多层树屋 + 粉色倾倒大水桶 + 宝蓝 / 明黄两条螺旋滑梯 + 冰雪假山 + 戏水池）：
 * 树干 / 水桶门架走常驻层；水桶挂运转层骨（30 s：24 s 蓄水微倾 → 1.2 s 翻 115° 倾倒 → 回正）。
 * 第一视角：入口 → 沿西栏走到后楼梯 → 爬 9 m 上顶层 → 过桥 → 宝蓝螺旋滑梯冲进戏水池 → 蹚水出来回入口（循环）。
 */
export function waterWorld(b: ParkBuild): void {
  const s = MLD_SITES.waterWorld
  const p = place(b, 'dream', s.x, s.z, frontToRoad(s.x, s.z, s.rot, s.hd))
  const mob = b.toon.tier !== 'desktop'
  const k = p.k
  const R = p.k.on(rideStatic(b))
  const K = rideHeightK('waterWorld')
  const WOOD = 0x9a6a3a
  const BARK = 0x6a4a2e
  const LEAF = 0x3a8a3a
  const BLUE = 0x1f4fd0
  const GOLDY = 0xf2c81e
  const WATER = 0x4ab8e8
  const TILE = 0xf4f1ea
  const CZ = -2
  // 戏水地坪 + 主戏水池（两条滑梯都冲进这里）
  b.pave.geo(0x6cc8e8, new THREE.CircleGeometry(9.8, mob ? 16 : 28).rotateX(-Math.PI / 2), s.x, p.y + 0.04, s.z)
  k.cyl(TILE, 4.8, 4.8, 0.45, mob ? 14 : 24, 1.5, 0, 6)
  k.cyl(WATER, 4.5, 4.5, 0.03, mob ? 14 : 24, 1.5, 0.45, 6)
  // ── 树干（常驻层）+ 板根 + 三层树屋平台（y 3 / 6 / 9）
  R.cyl(BARK, 1.7, 1.2, 14.5, mob ? 7 : 9, 0, 0, CZ)
  if (!mob) for (let i = 0; i < 4; i++) k.box(BARK, 0.5, 1.6, 2.4, Math.sin((i * Math.PI) / 2 + 0.4) * 1.6, 0.6, CZ + Math.cos((i * Math.PI) / 2 + 0.4) * 1.6, (i * Math.PI) / 2 + 0.4, 0, 0)
  const PL: readonly [number, number][] = [[3, 3.4], [6, 3.8], [9, 4.2]]
  for (const [y, r] of PL) {
    k.cyl(WOOD, r, r, 0.4, 8, 0, y - 0.4, CZ, Math.PI / 8)
    for (let i = 0; i < 4; i++) {
      const a = Math.PI / 8 + (i * Math.PI) / 2 + Math.PI / 4
      k.cyl(BARK, 0.16, 0.16, y - 0.4, 5, Math.sin(a) * (r - 0.4), 0, CZ + Math.cos(a) * (r - 0.4), 0, 0, 0, true)
    }
    if (y < 9) {
      k.cyl(BARK, r + 0.05, r + 0.05, 0.9, 8, 0, y, CZ, Math.PI / 8, 0, 0, true)
      k.cone(LEAF, r * 0.75, 1.4, 8, r * 0.4, y + 2.0, CZ - r * 0.3)
      win(p, 0, y + 1.2, CZ + r * Math.cos(Math.PI / 8) + 0.1, 1.2, 0.8)
    }
  }
  // 顶层平台栏杆（八边形，后桥 / 西桥两段留口）+ 四柱草顶
  {
    const top = k.at(0, 9, CZ)
    const vr = 4.15
    for (let i = 0; i < 8; i++) {
      if (i === 3 || i === 5) continue
      const a0 = Math.PI / 8 + (i * Math.PI) / 4
      const a1 = a0 + Math.PI / 4
      fenceLine(top, Math.sin(a0) * vr, Math.cos(a0) * vr, Math.sin(a1) * vr, Math.cos(a1) * vr, BARK, WOOD, 1.0, mob ? 4 : 2.4)
    }
    for (let i = 0; i < 4; i++) {
      const a = (i * Math.PI) / 2 + Math.PI / 4
      top.cyl(BARK, 0.18, 0.18, 3.0, 5, Math.sin(a) * 3.5, 0, Math.cos(a) * 3.5)
    }
    R.cone(LEAF, 4.9, 2.6, mob ? 8 : 12, 0, 12, CZ)
    if (!mob) R.cone(0x58a848, 3.2, 1.6, 10, 0, 13.4, CZ, Math.PI / 10)
  }
  // ── 大水桶：门架（常驻层）+ 桶（运转层骨：makeRotationX 倾倒，开口翻向前方戏水池）
  const AX = 17 * (K / 1.3)
  const BZ = 1.2
  for (const e of [-1, 1]) {
    bm(R, 0xe86a9a, e * 2.25, 9, BZ, e * 2.25, AX + 0.4, BZ, 0.4)
    if (!mob) bm(k, 0xe86a9a, e * 2.25, 9, BZ - 1.6, e * 2.25, AX - 3.5, BZ, 0.2)
    R.box(GOLDY, 0.5, 0.5, 0.5, e * 2.12, AX, BZ)
  }
  const pose = (t: number, m: THREE.Matrix4) => {
    m.makeRotationX(waterBucketTip(t))
  }
  const bk = rideBone(b, 'waterWorld', R.at(0, AX, BZ).m, pose)
  bk.cyl(0xf06aa0, 1.35, 1.85, 1.9, mob ? 10 : 14, 0, -1.5, 0)
  bk.cyl(GOLDY, 1.92, 1.92, 0.18, mob ? 10 : 14, 0, 0.32, 0, 0, 0, 0, true)
  bk.cyl(WATER, 1.75, 1.75, 0.05, mob ? 10 : 14, 0, 0.18, 0)
  if (!mob) for (const y of [-1.2, -0.45]) bk.cyl(0xf8c0d8, 1.45 + (y + 1.5) * 0.26, 1.45 + (y + 1.5) * 0.26, 0.14, 14, 0, y, 0, 0, 0, 0, true)
  for (const e of [-1, 1]) bk.box(GOLDY, 0.3, 0.3, 0.3, e * 1.9, 0, 0)
  // ── 螺旋滑梯：U 形槽（底板 + 两侧挡板）+ 白支柱；宝蓝从顶层西口 1.25 圈下到池，明黄从二层后口半圈下到池
  const chute = (pts: readonly (readonly [number, number, number])[], c: number, post: number) => {
    // 一条连续扫掠的 U 形槽（内外壁 + 槽沿，桌面 16 △ / 段；mobile 不画槽沿 12 △ / 段）+ 白支柱（开口五棱）
    k.geo(c, trough(pts, 1.2, 0.42, 0.1, !mob), 0, 0.08, 0)
    for (let i = 0; i + 1 < pts.length; i += post) {
      const [x0, y0, z0] = pts[i]
      if (y0 > 1.2) k.cyl(0xe8e8e8, 0.14, 0.14, y0 - 0.1, 5, x0, 0, z0, 0, 0, 0, true)
    }
  }
  const spiral = (r: number, a0: number, a1: number, y0: number, y1: number, n: number) =>
    Array.from({ length: n + 1 }, (_, i) => {
      const u = i / n
      const a = a0 + (a1 - a0) * u
      return [Math.sin(a) * r, y0 + (y1 - y0) * u, CZ + Math.cos(a) * r] as const
    })
  const BLUE_PTS = blueSlide(mob)
  const GOLD_PTS = [...spiral(7.6, (Math.PI * 5) / 4, Math.PI / 4, 6.2, 0.6, mob ? 9 : 14), [3.6, 0.45, 5.1] as const]
  chute(BLUE_PTS, BLUE, 3)
  chute(GOLD_PTS, GOLDY, 3)
  // 滑梯接台：顶层西口 → 宝蓝起点；二层后左口 → 明黄起点
  k.box(WOOD, 2.2, 0.3, 1.5, -5.2, 8.85, CZ)
  {
    const a = (Math.PI * 5) / 4
    const r0 = 3.6
    const r1 = 7.6
    bm(k, WOOD, Math.sin(a) * r0, 5.85, CZ + Math.cos(a) * r0, Math.sin(a) * r1, 6.05, CZ + Math.cos(a) * r1, 0.3)
  }
  // ── 后楼梯（z −10.6，x −9.6 → −0.6 升到 9 m）+ 顶台 + 后桥（顶台 → 顶层平台）
  const SZ = -10.6
  {
    const len = Math.hypot(9, 9)
    const g = k.at(-5.1, 4.5, SZ, Math.PI / 2, -Math.PI / 4)
    g.box(WOOD, 1.4, 0.2, len, 0, -0.1, 0)
    for (const e of [-1, 1]) g.box(BARK, 0.14, 0.4, len, e * 0.75, 0.05, 0)
    const n = mob ? 6 : 24 // 桌面踏板隔级画（12 级，0.75 m 一级）
    if (!mob) for (let i = 0; i < n; i += 2) k.box(0xc89a5a, 1.3, 0.1, 0.32, -9.6 + (i + 0.5) * (9 / n), (i + 1) * (9 / n), SZ, Math.PI / 2)
    for (const e of [-1, 1]) bm(k, BARK, -9.6, 1.0, SZ + e * 0.72, -0.6, 10.0, SZ + e * 0.72, 0.08)
    for (const x of [-6.6, -3.6]) k.cyl(BARK, 0.16, 0.16, x + 9.6 - 0.2, 5, x, 0, SZ - 0.72)
  }
  k.box(WOOD, 2.2, 0.3, 1.8, 0.5, 8.85, -10.5)
  for (const x of [-0.5, 1.5]) k.cyl(BARK, 0.18, 0.18, 8.7, 5, x, 0, -11.25)
  k.box(WOOD, 1.4, 0.3, 3.9, 0.5, 8.85, -7.6)
  if (!mob) for (const e of [-1, 1]) fenceLine(k.at(0, 9, 0), 0.5 + e * 0.7, -9.5, 0.5 + e * 0.7, -5.8, BARK, WOOD, 1.0, 1.3)
  // ── 冰雪假山（右后 / 右前）
  const ICE = [0xdbe8f4, 0xb8d4ea, 0xeef4fa] as const
  const ICEB: readonly [number, number, number][] = [[8.6, -8.6, 2.4], [9.0, -4.0, 1.8], [8.4, 7.6, 2.0], [6.2, 10.2, 1.6]]
  ICEB.forEach(([x, z, r], i) => k.ball(ICE[i % 3], r, x, r * 0.5, z, mob ? 5 : 7, mob ? 3 : 4, 1.15))
  // ── 西侧（入口一侧）安全栏 + 3.6 m 入口；另外三面由 dress/fences 沿占地外 1.2 m 圈（西面压园路那段它跳过）
  const FC = 0x0096c7
  const FR = 0xffd166
  const fs = mob ? 6 : 3
  fenceLine(k, -10.5, -12, -10.5, -1.8, FC, FR, 1.1, fs)
  fenceLine(k, -10.5, 1.8, -10.5, 12, FC, FR, 1.1, fs)
  booth(p, -7.8, 4.2, Math.PI / 2, 0xf4f1ea, BLUE, GOLDY, mob)
  signBoard(p, 'waterWorld', 5.0, -9.0, -4.2, 2.2, -Math.PI / 2)
  // ── 夜：树屋窗 + 滑梯沿灯 + 水桶紫光 + 池底蓝光
  if (!mob) for (let i = 0; i < BLUE_PTS.length; i += 4) p.chase.box(0x9ad8ff, 0.16, 0.16, 0.16, BLUE_PTS[i][0], BLUE_PTS[i][1] + 0.55, BLUE_PTS[i][2])
  glow(p, 0, AX + 0.8, BZ, 0xff8ac8, 2.2)
  glow(p, 1.5, 0.8, 6, 0x6ad8ff, 2.6)
  glow(p, 0, 9.8, CZ, 0xfff0d0, 1.6)
  shade(p, 21, 24)
  b.clear.push({ x: s.x, z: s.z, r: 13 })
  // ── 第一视角：步行 → 爬梯 → 顶层 → 宝蓝滑梯（眼高 = 槽面 + 0.9）→ 戏水池 → 蹚水回入口
  registerSeat(b, 'dream.water', waterSeat(p.k.m, mob))
}
