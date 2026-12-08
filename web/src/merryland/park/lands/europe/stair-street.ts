// @frame plan
// 欧洲区「台阶街」两侧联排店铺立面纯数据定义（L0，与 stair-street-build / spec / 单测同源）。
// 设计要点：
// - 两排小店正立面贴东缘台阶 europe-stair 两侧边线（z = 27.75 / 36.25），把台边挡墙整段包入楼身；
// - 台下段随台阶逐级跌落，台上段延伸收头（n1 / s2）；
// - 挂牌全部采用无字铁艺造型（.research-idok644 资料里没有台阶街店名原文，红线禁编店名）。
// 坐标约定：世界坐标单位米，北 = -z，东 = +x，上坡（西）= -x；x0 < x1。

import { type MldObstacle } from '../../../contract.ts'

export type StairRow = 'n' | 's'
export type StairRoof = 'hip' | 'gable-end' | 'gable-side'
export type StairUpper = 'shutters2' | 'shutters1' | 'balcony' | 'flower'
export type StairSign = 'bread' | 'icecream' | 'gift'
export type StairTone = 'coral' | 'yellow' | 'stone' | 'cream'
export type StairRoofTone = 'slate' | 'brick' | 'teal'
export type StairAwning = 'brick' | 'teal' | 'blue'

export interface StairShop {
  readonly id: string
  readonly row: StairRow
  readonly x0: number
  readonly x1: number
  readonly depth: number
  readonly wall: StairTone
  readonly roof: StairRoof
  readonly roofTone: StairRoofTone
  readonly eave: number
  readonly upper: StairUpper
  readonly awning: StairAwning
  readonly sign?: StairSign
}

export const STAIR_TREAD = { x0: -32, x1: -25.6, z0: 27.8, z1: 36.2 } as const
export const STAIR_FRONT = { n: 27.75, s: 36.25 } as const
// 路由硬约束：所有 solid / cloth 部件中心距卡丁车簇中心 ≤ 49.5 m（0 新增 DC 前提）
export const STAIR_KART_REACH = { x: 1.7, z: 4.1, r: 49.5 } as const
export const STAIR_SHOP_LABEL = 'europe-stair-shop'

export const STAIR_SHOPS: readonly StairShop[] = [
  { id: 'n1', row: 'n', x0: -39.0, x1: -35.6, depth: 3.75, wall: 'cream', roof: 'hip', roofTone: 'slate', eave: 6.0, upper: 'shutters2', awning: 'brick' },
  { id: 'n2', row: 'n', x0: -35.6, x1: -31.9, depth: 3.75, wall: 'coral', roof: 'gable-end', roofTone: 'brick', eave: 5.2, upper: 'balcony', awning: 'teal', sign: 'gift' },
  { id: 'n3', row: 'n', x0: -31.9, x1: -28.75, depth: 3.75, wall: 'yellow', roof: 'gable-side', roofTone: 'teal', eave: 5.0, upper: 'flower', awning: 'brick' },
  { id: 'n4', row: 'n', x0: -28.75, x1: -25.6, depth: 3.75, wall: 'stone', roof: 'gable-end', roofTone: 'brick', eave: 5.6, upper: 'balcony', awning: 'blue' },
  { id: 'n5', row: 'n', x0: -25.6, x1: -22.4, depth: 3.75, wall: 'coral', roof: 'gable-side', roofTone: 'slate', eave: 5.6, upper: 'shutters2', awning: 'teal', sign: 'icecream' },
  { id: 's2', row: 's', x0: -34.6, x1: -31.9, depth: 3.0, wall: 'yellow', roof: 'hip', roofTone: 'slate', eave: 5.6, upper: 'shutters1', awning: 'blue' },
  { id: 's3', row: 's', x0: -31.9, x1: -28.75, depth: 3.5, wall: 'stone', roof: 'gable-end', roofTone: 'brick', eave: 5.2, upper: 'balcony', awning: 'brick' },
  { id: 's4', row: 's', x0: -28.75, x1: -25.6, depth: 3.5, wall: 'coral', roof: 'gable-side', roofTone: 'slate', eave: 5.4, upper: 'shutters2', awning: 'teal' },
  { id: 's5', row: 's', x0: -25.6, x1: -22.4, depth: 3.5, wall: 'yellow', roof: 'gable-end', roofTone: 'brick', eave: 5.4, upper: 'flower', awning: 'brick', sign: 'bread' },
]

export function stairShopRect(s: StairShop): {
  readonly x0: number
  readonly x1: number
  readonly z0: number
  readonly z1: number
  readonly cx: number
  readonly cz: number
} {
  const zf = STAIR_FRONT[s.row]
  const z0 = s.row === 'n' ? zf - s.depth : zf
  const z1 = s.row === 'n' ? zf : zf + s.depth
  return {
    x0: s.x0,
    x1: s.x1,
    z0,
    z1,
    cx: (s.x0 + s.x1) / 2,
    cz: (z0 + z1) / 2,
  }
}

/**
 * 店铺外缘子块（registry 的 kart 簇 `fringe`）：9 间占地外接矩形的外接圆 + 1.5 m（雨棚 / 挂牌伸出占地）。
 * 店铺件中心都在圈内（单测逐件卡）；卡丁车场自有件最近离圈心 17 m，不会被划进外缘。
 */
export const STAIR_SHOP_ZONE: { readonly center: readonly [number, number]; readonly radius: number } = (() => {
  let x0 = Infinity
  let x1 = -Infinity
  let z0 = Infinity
  let z1 = -Infinity
  for (const s of STAIR_SHOPS) {
    const r = stairShopRect(s)
    x0 = Math.min(x0, r.x0)
    x1 = Math.max(x1, r.x1)
    z0 = Math.min(z0, r.z0)
    z1 = Math.max(z1, r.z1)
  }
  return { center: [(x0 + x1) / 2, (z0 + z1) / 2] as const, radius: Math.hypot(x1 - x0, z1 - z0) / 2 + 1.5 }
})()

export function stairStreetObstacles(): MldObstacle[] {
  return STAIR_SHOPS.map((s) => {
    const r = stairShopRect(s)
    return {
      kind: 'box',
      x: r.cx,
      z: r.cz,
      hw: (r.x1 - r.x0) / 2,
      hd: (r.z1 - r.z0) / 2,
      rot: 0,
      label: STAIR_SHOP_LABEL,
    }
  })
}
