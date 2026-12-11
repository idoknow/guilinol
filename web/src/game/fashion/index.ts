/**
 * 漓尚服饰程序化目录：上衣 / 下装 / 鞋履按目标件数生成，catalog.ts 合进 OUTFIT_ITEMS 等 SSOT 表。
 * 件数 = 店铺目标（上衣 2000 / 下装 500 / 鞋 100）− 手调成品款里已在售的件数，单测逐一断言。
 * 上衣分两条线：漓尚线 1000 件（含手调成品款）+ 市井线 1000 件（街坊日常款，路人搭配册主要从这里抽）。
 */
import {generateBottoms} from './bottoms'
import {generateShoes} from './shoes'
import {generateTops} from './tops'
import {STREET_TOP_LINE} from './tops-street'

export {
  FASHION_COLORS,
  FASHION_COLORS_BY_KEY,
  hexToHsl,
  lumaOfHex,
  type FashionColor,
  type ColorFamily,
} from './palette'
export type {FashionCutMeta} from './shared'
export {TOP_FAMILIES} from './tops'
export {BOTTOM_FAMILIES} from './bottoms'
export {SHOE_FAMILIES} from './shoes'

/** 漓尚服饰在售件数目标。 */
export const BOUTIQUE_TARGET = Object.freeze({top: 2000, bottom: 500, shoes: 100})
/** 市井线上衣件数（BOUTIQUE_TARGET.top 的一部分；其余归漓尚线）。 */
export const STREET_TOP_COUNT = 1000

export function generateFashion(existingOnSale: Readonly<{top: number; bottom: number; shoes: number}>) {
  return {
    tops: [
      ...generateTops(BOUTIQUE_TARGET.top - STREET_TOP_COUNT - existingOnSale.top),
      ...generateTops(STREET_TOP_COUNT, STREET_TOP_LINE),
    ],
    bottoms: generateBottoms(BOUTIQUE_TARGET.bottom - existingOnSale.bottom),
    shoes: generateShoes(BOUTIQUE_TARGET.shoes - existingOnSale.shoes),
  }
}
