/**
 * 威尼斯商店店内陈设 + 门前面具展架（彩蛋）。全部画在商店局部系（原点 = 占地中心，+z 临街），同材质合并，由 index.ts 各并一个网格。
 * 内衬画在占地外墙内 0.2 m 的一圈（cutout 材质双面，墙内看得见）；门洞留在前内墙正中。
 */
import type { Kit } from '../../../kit.ts'
import {
  CEIL_Y, COUNTER, DOOR_HW, FLOOR_Y, type Frame, innerHD, innerHW, MASK_COLORS, PLINTH, SHELF_L, SHELF_R, SHOW_L, SHOW_R,
} from './layout.ts'

const CORAL = 0xe9a091
const CREAM = 0xf3e6c8
const WOOD = 0x8a5a38
const WOOD_D = 0x5b3a24
const TILE_A = 0xe8dcc0
const TILE_B = 0x6d7d8c
const BLUE = 0x3f6fb0
const RED = 0xc8452f
const GREEN = 0x3e8e5a
const GOLD = 0xf0c030
const GLASS = 0xbfdde6
const DARK = 0x2b2d30
const LAMP = 0xffe2a8
const PI = Math.PI

const ITEM_COLORS = [RED, BLUE, GOLD, GREEN, CREAM, 0xd98ab0]

/** 店内陈设。k = 商店局部系的 Kit。 */
export function drawInterior(k: Kit, f: Frame, mobile: boolean): void {
  const hw = innerHW(f)
  const hd = innerHD(f)
  const W = hw * 2
  const D = hd * 2
  // 地面：米白底 + 青灰十字拼花；顶棚；四面内衬
  k.plane(TILE_A, W, D, 0, FLOOR_Y, 0, 0, -PI / 2)
  const tiles = mobile ? 2 : 4
  for (let i = 0; i < tiles; i++) for (let j = 0; j < 3; j++) {
    k.box(TILE_B, 0.9, 0.01, 0.9, -hw + (W / tiles) * (i + 0.5), FLOOR_Y + 0.006, -hd + (D / 3) * (j + 0.5), PI / 4)
  }
  k.plane(CREAM, W, D, 0, CEIL_Y, 0, 0, PI / 2)
  k.plane(CORAL, W, CEIL_Y, 0, CEIL_Y / 2, -hd, 0)
  k.plane(CORAL, D, CEIL_Y, -hw, CEIL_Y / 2, 0, PI / 2)
  k.plane(CORAL, D, CEIL_Y, hw, CEIL_Y / 2, 0, -PI / 2)
  // 前内墙：门洞两侧各一片 + 门楣
  const sideW = hw - DOOR_HW
  for (const e of [-1, 1]) k.plane(CORAL, sideW, CEIL_Y, e * (DOOR_HW + sideW / 2), CEIL_Y / 2, hd, PI)
  k.plane(CORAL, DOOR_HW * 2, CEIL_Y - 3.3, 0, 3.3 + (CEIL_Y - 3.3) / 2, hd, PI)
  // 护墙板（奶油，高 1 m）+ 顶棚梁
  k.box(CREAM, W, 1.0, 0.05, 0, 0.62, -hd + 0.03)
  for (const e of [-1, 1]) k.box(CREAM, 0.05, 1.0, D, e * (hw - 0.03), 0.62, 0)
  for (const e of [-1, 1]) k.box(CREAM, sideW, 1.0, 0.05, e * (DOOR_HW + sideW / 2), 0.62, hd - 0.03)
  const beams = mobile ? 2 : 3
  for (let i = 0; i < beams; i++) k.box(WOOD_D, W, 0.14, 0.18, 0, CEIL_Y - 0.08, -hd + (D / (beams + 1)) * (i + 1))
  // 门框
  for (const e of [-1, 1]) k.box(CREAM, 0.2, 3.3, 0.24, e * DOOR_HW, FLOOR_Y + 1.65, hd - 0.02)

  // 橱窗（前内墙两侧，靠墙玻璃柜）：木座 + 玻璃罩 + 里面的小玩意（贡多拉 / 面具）
  for (const [i, s] of ([SHOW_L, SHOW_R] as const).entries()) {
    const [cx, cz, bw, bd] = s
    k.block(WOOD, bw * 2, 0.78, bd * 2, cx, FLOOR_Y, cz)
    k.box(GLASS, bw * 2 - 0.1, 0.6, bd * 2 - 0.1, cx, FLOOR_Y + 1.12, cz)
    k.box(CREAM, bw * 2, 0.06, bd * 2, cx, FLOOR_Y + 1.45, cz)
    if (i === 0) drawGondola(k, cx, FLOOR_Y + 0.82, cz, mobile)
    else drawMask(k, cx - 0.35, FLOOR_Y + 0.84, cz, GREEN, mobile)
    if (!mobile && i === 1) drawMask(k, cx + 0.38, FLOOR_Y + 0.84, cz, BLUE, mobile)
  }

  // 左墙货架：立柱 + 三层板 + 摆件；右墙矮架
  drawShelf(k, SHELF_L, 3, 2.0, mobile)
  drawShelf(k, SHELF_R, 2, 1.5, mobile)

  // 柜台 + 收银 + 背墙壶罐架
  {
    const [cx, cz, bw, bd] = COUNTER
    k.block(WOOD, bw * 2, 1.0, bd * 2, cx, FLOOR_Y, cz)
    k.box(CREAM, bw * 2 + 0.1, 0.07, bd * 2 + 0.1, cx, FLOOR_Y + 1.03, cz)
    k.box(DARK, 0.42, 0.28, 0.34, cx - 0.9, FLOOR_Y + 1.2, cz)
    k.box(GOLD, 0.34, 0.1, 0.02, cx - 0.9, FLOOR_Y + 1.25, cz + 0.18)
    drawMask(k, cx + 0.9, FLOOR_Y + 1.06, cz + 0.05, RED, mobile)
    const jars = mobile ? 3 : 6
    k.box(WOOD_D, 3.6, 0.07, 0.4, cx, FLOOR_Y + 1.9, -hd + 0.22)
    for (let i = 0; i < jars; i++) k.cyl(ITEM_COLORS[i % ITEM_COLORS.length], 0.13, 0.11, 0.3, 6, cx - 1.5 + (3.0 / Math.max(1, jars - 1)) * i, FLOOR_Y + 1.94, -hd + 0.22)
  }

  // 中央展台：蓝金贡多拉模型
  {
    const [cx, cz, bw] = PLINTH
    k.block(CREAM, bw * 2, 0.7, bw * 2, cx, FLOOR_Y, cz)
    drawGondola(k, cx, FLOOR_Y + 0.7, cz, mobile)
  }

  // 顶灯：三盏暖黄方灯箱
  const lamps = mobile ? 2 : 3
  for (let i = 0; i < lamps; i++) {
    const x = -hw / 2 + (hw / Math.max(1, lamps - 1)) * i
    k.box(LAMP, 0.6, 0.12, 0.6, x, CEIL_Y - 0.2, 0)
    k.box(DARK, 0.04, 0.35, 0.04, x, CEIL_Y - 0.1, 0)
  }
}

function drawShelf(k: Kit, s: readonly [number, number, number, number], tiers: number, h: number, mobile: boolean): void {
  const [cx, cz, bw, bd] = s
  k.block(WOOD_D, bw * 2, h, 0.06, cx, FLOOR_Y, cz - bd + 0.03)
  for (const e of [-1, 1]) k.block(WOOD, bw * 2, h, 0.08, cx, FLOOR_Y, cz + e * bd)
  const step = h / tiers
  for (let t = 0; t < tiers; t++) {
    const y = FLOOR_Y + 0.12 + t * step
    k.box(WOOD, bw * 2, 0.06, bd * 2, cx, y, cz)
    const n = mobile ? 3 : 6
    for (let i = 0; i < n; i++) {
      const z = cz - bd + 0.3 + ((bd * 2 - 0.6) / Math.max(1, n - 1)) * i
      const c = ITEM_COLORS[(i + t * 2) % ITEM_COLORS.length]
      if ((i + t) % 3 === 0) k.cyl(c, 0.1, 0.08, 0.26, 6, cx, y + 0.03, z)
      else if ((i + t) % 3 === 1) k.block(c, 0.34, 0.22, 0.26, cx, y + 0.03, z)
      else k.cone(c, 0.11, 0.3, 5, cx, y + 0.03, z)
    }
  }
}

/** 小贡多拉：黑船身 + 两头翘角 + 红座垫 + 金饰。朝 +x。 */
function drawGondola(k: Kit, x: number, y: number, z: number, mobile: boolean): void {
  k.box(DARK, 0.9, 0.1, 0.22, x, y + 0.08, z)
  for (const e of [-1, 1]) k.box(DARK, 0.1, 0.22, 0.16, x + e * 0.46, y + 0.17, z, 0, 0, e * 0.35)
  k.box(RED, 0.28, 0.06, 0.18, x, y + 0.16, z)
  if (!mobile) k.box(GOLD, 0.06, 0.1, 0.02, x + 0.5, y + 0.3, z)
}

/** 威尼斯面具（立面朝 +z）：椭球面罩 + 两只眼洞 + 金边 + 羽饰。head 部分用 drawMaskHead 单独记顶点范围。 */
export function drawMask(k: Kit, x: number, y: number, z: number, c: number, mobile: boolean): void {
  k.ball(c, 0.15, x, y + 0.2, z, mobile ? 6 : 8, mobile ? 4 : 6, 1.25, 1, 0.55)
  for (const e of [-1, 1]) k.box(DARK, 0.07, 0.04, 0.03, x + e * 0.06, y + 0.24, z + 0.08)
  if (!mobile) k.cone(GOLD, 0.05, 0.22, 4, x + 0.12, y + 0.36, z, 0, 1, 1)
}

/** 门前面具展架：台座 + 立杆 + 面具（彩蛋，head = 面罩球 → 顶点范围由 index.ts 记）。 */
export function drawStandBase(k: Kit, mobile: boolean): void {
  k.cyl(WOOD_D, 0.3, 0.3, 0.1, mobile ? 6 : 10, 0, 0, 0)
  k.cyl(WOOD, 0.05, 0.05, 1.3, 6, 0, 0.1, 0)
  k.box(WOOD, 0.9, 0.05, 0.05, 0, 1.2, 0)
  k.box(CREAM, 0.7, 0.28, 0.04, 0, 0.62, 0.04)
  if (!mobile) for (const e of [-1, 1]) k.box(GOLD, 0.07, 0.07, 0.03, e * 0.22, 0.62, 0.07)
}

export function drawStandHead(k: Kit, mobile: boolean): void {
  k.ball(MASK_COLORS[0], 0.2, 0, 1.55, 0.04, mobile ? 6 : 9, mobile ? 4 : 6, 1.2, 1, 0.55)
}

export function drawStandTrim(k: Kit, mobile: boolean): void {
  for (const e of [-1, 1]) k.box(DARK, 0.09, 0.05, 0.03, e * 0.08, 1.6, 0.13)
  k.cone(GOLD, 0.05, 0.3, 4, 0.16, 1.7, 0.04)
  if (!mobile) k.cone(BLUE, 0.04, 0.26, 4, -0.16, 1.7, 0.04)
}
