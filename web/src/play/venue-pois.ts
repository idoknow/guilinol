// 玩法商铺 POI 单点源（IDOK-972）：田源米粉与饮品店（蜜雪林城）。
// map-pois.ts 把它们与直升机等设施合成 mapVenues()，绘制、直达签、点选、搜索统一消费。
// 品牌字样只从 drinks/shop/brand.ts 读取；落位与地点关键词随 resolveDrinksSite(search) 联动，
// ?drinks=0 关闭饮品店时同步下架，保证搜索与地图图标、直达签坐标一致。
import {DRINKS_SHOP_BRAND} from '../drinks/shop/brand'
import {resolveDrinksSite, shouldMountDrinksShop} from '../drinks/site'
import {TIANYUAN_SITE} from '../mifen/site'

export interface VenuePoi {
  readonly id: string
  readonly label: string
  readonly badge: string
  readonly sub: string
  readonly glyph: string
  readonly fill: string
  readonly ink: string
  readonly keywords: string
  readonly x: number
  readonly z: number
}

export function venuePois(search = ''): VenuePoi[] {
  const pois: VenuePoi[] = [
    {
      id: 'mifen',
      label: '田源米粉',
      badge: '米粉',
      sub: '米粉店 · 三多路',
      glyph: '粉',
      fill: '#f08a3c',
      ink: '#101418',
      keywords: '米粉店田源米粉三多路吃粉送外卖桂林米粉卤菜粉嗦粉早餐',
      x: TIANYUAN_SITE.triggerPos[0],
      z: TIANYUAN_SITE.triggerPos[2],
    },
  ]
  if (shouldMountDrinksShop({search})) {
    const site = resolveDrinksSite(search)
    const brand = DRINKS_SHOP_BRAND
    pois.push({
      id: 'drinks',
      label: '奶茶店',
      badge: '奶茶',
      sub: `饮品店 · ${brand.displayName} · ${site.label}`,
      glyph: '茶',
      fill: '#f2a7c3',
      ink: '#101418',
      keywords: `奶茶店饮品店喝奶茶做茶${brand.displayName}${brand.nameEn}${brand.mascot.nameZh}冰淇淋柠檬水圣代甜筒${site.label}${site.address}`,
      x: site.worldX,
      z: site.worldZ,
    })
  }
  return pois
}
