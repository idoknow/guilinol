/**
 * 美国西部 · 乘坐设施（R4 B 组：自 legacy.ts 迁出，坐标 / 运转层骨 / 座位 / 碰撞零改动）。
 * - 轰天雷：塔本体搬到 rides/west.htl/tower.ts（V4 橙钢塔 + 彩绘图腾，这里只留一行调用）。
 * - 梦幻旅程：阶梯山花改走 `steppedGable`（每级加米黄压顶）；室内暗乘、矿车骨与第一视角不动。
 * 机位建议见 west/landmarks.ts `WEST_SHOT_HINTS`。
 */
import * as THREE from 'three'
import { MLD_SITES } from '../../../contract.ts'
import { rideBone } from '../../life/rides.ts'
import { registerSeat } from '../../life/seats.ts'
import { arcPts, innerBox } from '../../kits/ride-parts-west-dream.ts'
import { steppedGable } from '../../kits/western.ts'
import { GOLD, glow, place, shade, sign, win, type ParkBuild } from '../../kits/legacy.ts'
import { WEST_SPEC } from './spec.ts'
import { htlTower } from '../../rides/west.htl/tower.ts'
import { bindJourney, drawCart } from '../../rides/west.journey/seat.ts'

const PAL = WEST_SPEC.palette

/** 轰天雷：塔本体、座架、座表、站台与碰撞（V4）在 rides/west.htl/tower.ts。 */
export function hongtianlei(b: ParkBuild): void {
  htlTower(b)
}

/**
 * 梦幻旅程（室内暗乘矿车，报告第二章：黄墙红边城堡式馆 + 阶梯山花假立面 + 原名灯箱）：馆 25 × 9.6 m 退离支路，
 * 前右角让开支路弯（局部 x > 2 的前沿只到 z 3.8），左段假立面挑出雨棚 + 进 / 出两门、两侧小塔楼。
 * 室内 = 面朝内的暗色壳（外面看不见）+ 4 条往返车道：A 矿洞木框 → B 峡谷石笋 + 星穹 → C 迎面火车头 → D 金矿回程，东侧回站。
 * 矿车：6 节 2×2 四座编组（头车挂运转层骨，后 5 节插件画），玩家坐好才发车跑一整圈（rides/west.journey/seat.ts）。
 */
export const JOURNEY_TRACK_Y = 0.3
export function journeyTrack(): [number, number, number][] {
  const Y = JOURNEY_TRACK_Y
  const raw: [number, number, number][] = [
    [9.0, Y, 2.4],
    ...arcPts(-10, 1.2, 1.2, Y, 0, -Math.PI, 6),
    ...arcPts(8.2, -1.2, 1.2, Y, 0, Math.PI, 6),
    ...arcPts(-10, -3.5, 1.1, Y, 0, -Math.PI, 6),
    ...arcPts(10.4, -3.8, 0.8, Y, Math.PI, Math.PI / 2, 3),
    ...arcPts(10.4, 1.6, 0.8, Y, Math.PI / 2, 0, 3),
  ]
  return raw.filter((q, i) => i === 0 || Math.hypot(q[0] - raw[i - 1][0], q[2] - raw[i - 1][2]) > 1e-3)
}

export function magicalJourney(b: ParkBuild): void {
  const s = MLD_SITES.magicalJourney
  // 朝向 = 占地 rot（入口 / 支路在局部 +z；spec 的出口按同一朝向换算）
  const p = place(b, 'west', s.x, s.z, s.rot ?? 0)
  const mob = b.toon.tier !== 'desktop'
  const k = p.k
  const YEL = 0xf2c81e
  const RED = 0xc83a2a
  const DOOR = 0x6a1e18
  const HX = -0.3
  const HZ = -1
  const FZ = 3.8
  // ── 外壳：黄馆 + 红檐 + 阶梯山花（假立面，左段）+ 原名灯箱
  k.block(YEL, 25, 7, 9.6, HX, 0, HZ)
  k.block(RED, 25.3, 0.4, 9.9, HX, 7, HZ)
  const GX = -4.6
  // 阶梯山花（kit steppedGable）：4 级、每级收 1.5 m、米黄压顶
  steppedGable(k, YEL, PAL.primary[3], 12, 4, 1.2, 1.5, 0.6, GX, 7.4, FZ - 0.3)
  sign(p, 'journey', 7.6, GX, 9.0, FZ + 0.06)
  // 进 / 出两门（暗红门洞 + 半圆拱）+ 挑出雨棚（无落地柱）
  for (const x of [-1.0, -8.2]) {
    k.block(DOOR, 2.4, 2.9, 0.12, x, 0, FZ + 0.02)
    k.geo(DOOR, new THREE.CircleGeometry(1.2, mob ? 5 : 8, 0, Math.PI), x, 2.9, FZ + 0.03)
    glow(p, x, 3.2, FZ + 0.9, 0xfff0d0, 1.3)
  }
  k.box(RED, 10.8, 0.22, 1.6, GX, 3.75, FZ + 0.8)
  if (!mob) for (const x of [-10, GX, 0.8]) k.box(0x7a2418, 0.14, 0.14, 1.6, x, 3.25, FZ + 0.7, 0, -0.55)
  // 两侧小塔楼（立在假立面两端外侧，不压室内壳）
  for (const x of [-12.0, 1.9]) {
    k.cyl(YEL, 1.0, 1.0, 9.6, mob ? 6 : 8, x, 0, 4.7, 0, 0, 0, true)
    k.cone(RED, 1.4, 3.0, mob ? 6 : 8, x, 9.6, 4.7)
    glow(p, x, 8.6, 5.8, 0xfff0d0, 0.9)
  }
  // 右段（让支路那段）：三扇窗；桌面档屋顶两台空调箱
  for (const x of [4.5, 7.5, 10.5]) win(p, x, 5.2, FZ + 0.04, 1.0, 1.2)
  if (!mob) for (const [x, z] of [[6, -2], [-6, -3.2]] as const) k.block(0xb8b8c0, 1.6, 0.9, 1.2, x, 7.4, z)
  shade(p, 27, 12)
  // ── 室内：暗色内壳（x −12.6…12.0、z −5.6…3.6、高 5.6）+ 车道间低岩墙 + 站台。
  //    V2 五幕（rides/west.journey/acts.ts）：① 荧光矿洞 A 道 → ② 奇幻峡谷 B 道西半 → ③ 星河漩涡 B 道东半 → ④ 蒸汽火车 C 道 → ⑤ 黄金归途 D 道；
  //    这里只放常驻的暗乘基底（提亮过的岩 / 木 / 铁，看得清轮廓）；跟车渐亮的幕灯（光池 / 晶簇 / 星河 / 车头灯 / 金光）和宝箱在插件 west.journey
  k.geo(0x262b3e, innerBox(24.6, 5.6, 9.2), HX, 0, HZ)
  const ROCKW = 0x7a4c36
  const TIMBER = 0x84592f
  k.block(ROCKW, 17.2, 1.0, 0.3, -1.0, 0, 1.2)
  k.block(ROCKW, 17.2, 1.0, 0.3, -1.0, 0, -1.2)
  k.block(ROCKW, 19.0, 1.0, 0.3, -0.1, 0, -3.5)
  k.block(0x9a8a78, 6, 0.6, 0.5, 8, 0, 3.35)
  glow(p, 6, 2.8, 3.2, 0xffe0a0, 1.0)
  glow(p, 10, 2.8, 3.2, 0xffe0a0, 1.0)
  // ① 荧光矿洞（A 道）：木框（桌面 3 架、mobile 1 架）+ 常亮小矿灯；荧光晶簇在插件
  for (const x of mob ? [-4.5] : [-7, -4.5, -2]) {
    for (const z of [1.45, 3.35]) k.block(TIMBER, 0.24, 2.7, 0.24, x, 0, z)
    k.box(TIMBER, 0.3, 0.3, 2.2, x, 2.75, 2.4)
    glow(p, x, 2.4, 2.4, 0xffb050, 0.6)
  }
  // ② 奇幻峡谷（B 道西半）：左右交替的红石笋（顶上压一块宽石帽），背后的橙色逆光在插件
  for (const [x, z, r] of mob ? ([[-3, 1.2, 0.3]] as const) : ([[-6.8, -1.2, -0.35], [-3, 1.2, 0.3], [0, -1.2, -0.25]] as const)) {
    k.block(0xb4583a, 0.9, 2.6, 0.5, x, 0, z, r)
    k.block(0x9a4630, 1.15, 0.32, 0.72, x, 2.6, z, r + 0.2)
  }
  // ③ 星河漩涡（B 道东半）：星河 / 顶棚星点全在插件（旋转星河 + 散星）
  // ④ 蒸汽火车（C 道）：西墙迎面的火车头（烟箱 + 大灯罩 + 烟囱 + 排障器），大灯 / 光柱 / 炉火在插件
  k.cyl(0x34343c, 0.85, 0.85, 0.7, mob ? 6 : 8, -11.9, 1.3, -2.4, 0, 0, Math.PI / 2)
  k.box(0x2b2d30, 0.3, 0.36, 0.36, -11.75, 2.3, -2.4)
  if (!mob) {
    k.box(0xc83a2a, 0.5, 0.5, 1.6, -12.1, 0.35, -2.4, 0, 0, 0.5)
    k.cyl(0x2b2d30, 0.2, 0.26, 1.0, 6, -12.25, 2.05, -2.4)
  }
  // ⑤ 黄金归途（D 道）：岩墙顶金堆 + 宝箱石台（箱体 / 盖子 / 金光在插件，盖子会开）
  for (const x of mob ? [1] : [-1, 2, 5]) k.cone(GOLD, 0.5, 0.6, mob ? 5 : 8, x, 1.0, -3.5)
  k.block(0x6a4434, 1.3, 0.12, 1.0, 8, 1.0, -3.5)
  // 桌面档：车道下的暗轨条（第一视角脚下有轨道）
  if (!mob) {
    for (const [x0, x1, z] of [[-10, 9, 2.4], [-10, 8.2, 0], [-10, 8.2, -2.4], [-10, 10.4, -4.6]] as const) k.box(0x34343c, x1 - x0, 0.08, 0.6, (x0 + x1) / 2, 0.26, z)
    k.box(0x34343c, 0.6, 0.08, 5.4, 11.2, 0.26, -1.1)
  }
  // ── 矿车编组头车（运转层骨）：6 节 2×2 四座编组的第一节；后 5 节由插件 rides/west.journey 画，姿态 / 分座见其 seat.ts
  const train = bindJourney(p.k.m, journeyTrack())
  const ck = rideBone(b, 'magicalJourney', p.k.m, (t, m) => train.carLocal(0, t, m))
  drawCart(ck, mob)
  registerSeat(b, 'west.journey', train.seat)
}
