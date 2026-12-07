// 玩法商铺 POI（IDOK-972）：蜜雪冰城、田源米粉这类副玩法店铺不在 game/shops.ts 的
// 服装/电摩触发器注册表里，地图搜索此前搜不到。这里给出与玩法落位同源的搜索索引，
// 只做搜索与导航，不注册交互触发器。坐标分别取自 drinks/site 与 mifen/site。
import {resolveDrinksSite, shouldMountDrinksShop} from '../drinks/site'
import {TIANYUAN_SITE} from '../mifen/site'

export interface VenuePoi {
  id: string
  name: string
  sub: string
  keywords: string
  x: number
  z: number
}

export function venuePois(search = ''): VenuePoi[] {
  const pois: VenuePoi[] = [
    {
      id: TIANYUAN_SITE.shopId,
      name: '田源米粉',
      sub: '桂林米粉 · 三多路28号',
      keywords: '田源米粉三多路米粉店桂林米粉卤菜粉嗦粉早餐粉店煮粉',
      x: TIANYUAN_SITE.triggerPos[0],
      z: TIANYUAN_SITE.triggerPos[2],
    },
  ]
  if (shouldMountDrinksShop({search})) {
    const site = resolveDrinksSite(search)
    pois.push({
      id: `drinks_${site.id}`,
      name: '蜜雪冰城',
      sub: `奶茶冰淇淋 · ${site.label}`,
      keywords: '蜜雪冰城奶茶饮品冰淇淋雪王圣代柠檬水饮料甜品奶茶店王城商厦东西巷',
      x: site.worldX,
      z: site.worldZ,
    })
  }
  return pois
}
