import fishShores from '../fishing/shores.json'
import {listShops, type ShopTriggerDef} from '../game/shops'
import {SITE as DRINKS_SITE} from '../drinks/site'
import {helipad} from '../helicopter/site'
import {TIANYUAN_SITE} from '../mifen/site'
import {spots, waterDocks, type Spot, type WaterDock} from './spots'

export interface MapVenue {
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

/** 不走 game/shops 通用进店流程的常驻店铺与设施：米粉店、奶茶店、中心广场观光直升机。 */
export const MAP_VENUES: readonly MapVenue[] = [
  {
    id: 'mifen',
    label: '田源米粉',
    badge: '米粉',
    sub: '米粉店 · 三多路',
    glyph: '粉',
    fill: '#f08a3c',
    ink: '#101418',
    keywords: '米粉店田源米粉三多路吃粉送外卖',
    x: TIANYUAN_SITE.triggerPos[0],
    z: TIANYUAN_SITE.triggerPos[2],
  },
  {
    id: 'drinks',
    label: '奶茶店',
    badge: '奶茶',
    sub: '饮品店 · 王城商厦',
    glyph: '茶',
    fill: '#f2a7c3',
    ink: '#101418',
    keywords: '奶茶店饮品店王城商厦喝奶茶做茶',
    x: DRINKS_SITE.worldX,
    z: DRINKS_SITE.worldZ,
  },
  {
    id: 'helicopter',
    label: '观光直升机',
    badge: '直升机',
    sub: '中心广场停机坪 · 榕城路',
    glyph: '机',
    fill: '#5aa9e6',
    ink: '#101418',
    keywords: '观光直升机直升机停机坪中心广场榕城路空中观光',
    x: helipad.x,
    z: helipad.z,
  },
] as const

export type MapPoiGroup = 'venue' | 'dock' | 'fish' | 'spot'

export const MAP_POI_GROUP_LABELS: Record<MapPoiGroup, string> = {
  venue: '商铺与设施',
  dock: '水边码头',
  fish: '钓点',
  spot: '观景点',
}

export interface MapPoiItem {
  id: string
  group: MapPoiGroup
  name: string
  sub: string
  glyph: string
  fill: string
  ink: string
  shape: 'square' | 'circle' | 'seal'
  x: number
  z: number
  shop?: ShopTriggerDef
  dock?: WaterDock
  spot?: Spot
  done?: boolean
}

export function shopMarkerStyle(kind: ShopTriggerDef['kind']) {
  if (kind === 'ebike') return {glyph: '电', fill: '#20d6c1', ink: '#101418'}
  if (kind === 'smoke') return {glyph: '烟', fill: '#e0614a', ink: '#101418'}
  return {glyph: '衣', fill: '#ffc53d', ink: '#101418'}
}

export function collectMapPois(opts: {
  contains(x: number, z: number): boolean
  unlocked(x: number, z: number): boolean
  stamps: ReadonlySet<string>
  shops?: readonly ShopTriggerDef[]
}): MapPoiItem[] {
  const {contains, unlocked, stamps} = opts
  const shops = opts.shops ?? listShops()
  const out: MapPoiItem[] = []

  for (const shop of shops) {
    const x = shop.triggerPos[0]
    const z = shop.triggerPos[2]
    if (!contains(x, z)) continue
    const style = shopMarkerStyle(shop.kind)
    out.push({
      id: `shop:${shop.shopId}`,
      group: 'venue',
      name: shop.mapMarker.label,
      sub: shop.displayName,
      glyph: style.glyph,
      fill: style.fill,
      ink: style.ink,
      shape: 'square',
      x,
      z,
      shop,
    })
  }

  for (const v of MAP_VENUES) {
    if (!contains(v.x, v.z)) continue
    out.push({
      id: `venue:${v.id}`,
      group: 'venue',
      name: v.label,
      sub: v.sub,
      glyph: v.glyph,
      fill: v.fill,
      ink: v.ink,
      shape: 'square',
      x: v.x,
      z: v.z,
    })
  }

  for (const d of waterDocks) {
    if (!contains(d.x, d.z)) continue
    out.push({
      id: `dock:${d.id}`,
      group: 'dock',
      name: d.name,
      sub: d.sub,
      glyph: d.badge.includes('筏') ? '筏' : '船',
      fill: '#2f7d70',
      ink: '#f4efe2',
      shape: 'square',
      x: d.x,
      z: d.z,
      dock: d,
    })
  }

  for (const f of fishShores) {
    if (!contains(f.spot.x, f.spot.z)) continue
    out.push({
      id: `fish:${f.id}`,
      group: 'fish',
      name: `${f.name.replace('漓江·', '')} 钓点`,
      sub: '钓鱼 · 走近按 4 切鱼竿',
      glyph: '钓',
      fill: '#20d6c1',
      ink: '#0f2a27',
      shape: 'circle',
      x: f.spot.x,
      z: f.spot.z,
    })
  }

  for (const s of spots) {
    if (!contains(s.x, s.z) || !unlocked(s.x, s.z)) continue
    const done = stamps.has(s.id)
    out.push({
      id: `spot:${s.id}`,
      group: 'spot',
      name: s.name,
      sub: s.sub,
      glyph: s.seal,
      fill: done ? '#a9503c' : '#f4efe2',
      ink: done ? '#f4efe2' : '#a9503c',
      shape: 'seal',
      x: s.x,
      z: s.z,
      spot: s,
      done,
    })
  }

  return out
}

export function formatPoiDistance(meters: number): string {
  if (!Number.isFinite(meters) || meters < 0) return ''
  if (meters >= 1000) return `${(meters / 1000).toFixed(meters >= 10000 ? 0 : 1)} km`
  return `${Math.max(10, Math.round(meters / 10) * 10)} m`
}
