// 联机分区天气：区县范围与按坐标判区（前后端共用的纯逻辑）。
//
// 数据是 `lib/weather-regions.json`，由 `pipeline/weather_regions.py` 从 OSM 区县边界烘焙（世界坐标，米）。
// 这里不 import JSON：浏览器端由 Vite 引入、服务端用 readFileSync 读，各自把对象传进来。
// 天气本身（每个区县此刻是晴/雾/雨）由服务端拉真实天气后统一下发，见 docs/world-time.md「联机分区天气」。

import type {WorldWeather} from './world-time'

export interface WeatherRegion {
  /** 中国天气网城市码（小米天气 locationKey 同码），也是区县的稳定 id。 */
  code: string
  name: string
  osm: string
  /** 拉天气用的区县中心经纬度。 */
  lat: number
  lon: number
  /** 地图标签位置（世界坐标 x, z）。 */
  label: [number, number]
  /** 世界坐标外环，可能有多块（裁切后的飞地）。 */
  rings: [number, number][][]
}

export interface WeatherRegionsData {
  source: string
  /** 世界范围 [minX, minZ, maxX, maxZ]。 */
  bounds: [number, number, number, number]
  regions: WeatherRegion[]
}

/** 服务端下发的一个区县的当前天气。 */
export interface RegionWeather {
  code: string
  name: string
  category: WorldWeather
  text: string | null
  temp: number | null
  humidity: number | null
  wind: number | null
  /** 观测时间（上游给的字符串，可能为 null）。 */
  observed: string | null
  /** xiaomi / wcn = 实况；world = 实况全挂时按全服确定性天气兜底。 */
  source: 'xiaomi' | 'wcn' | 'world'
  /** 本次是沿用了旧值（上游没取到）。 */
  stale: boolean
  /** 当前分类从什么时候开始（服务端 epoch ms）。 */
  since: number
}

/** `GET /api/world/weather` 的响应体。 */
export interface WorldWeatherPayload {
  /** 服务端此刻（epoch ms）。 */
  now: number
  /** 全服时辰（lib/world-time.ts 的 hourAt(now)）。 */
  hour: number
  /** 全服确定性天气（单机与兜底用）。 */
  world: WorldWeather
  /** 最近一次成功刷新上游的时间（epoch ms），从没成功过为 null。 */
  updatedAt: number | null
  regions: RegionWeather[]
}

/** 客户端拉取分区天气的间隔：服务端 10 分钟才刷新一次上游，1 分钟一拉足够及时。 */
export const WORLD_WEATHER_POLL_MS = 60_000

function inside(ring: readonly (readonly [number, number])[], x: number, z: number) {
  let hit = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, zi] = ring[i],
      [xj, zj] = ring[j]
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) hit = !hit
  }
  return hit
}

function edgeDistance(ring: readonly (readonly [number, number])[], x: number, z: number) {
  let best = Infinity
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [ax, az] = ring[j],
      [bx, bz] = ring[i]
    const dx = bx - ax,
      dz = bz - az
    const len = dx * dx + dz * dz
    const t = len ? Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / len)) : 0
    best = Math.min(best, Math.hypot(x - (ax + t * dx), z - (az + t * dz)))
  }
  return best
}

/**
 * 世界坐标落在哪个区县。在某个区县多边形里就是它；都不在（世界边缘、裁切缝隙）就取边界最近的区县。
 * 坐标无效或没有区县数据时返回 null（调用方用全服天气）。
 */
export function regionAt(data: WeatherRegionsData, x: number, z: number): WeatherRegion | null {
  if (!Number.isFinite(x) || !Number.isFinite(z) || !data.regions.length) return null
  for (const region of data.regions) {
    if (region.rings.some(ring => inside(ring, x, z))) return region
  }
  let best: WeatherRegion | null = null,
    bestDistance = Infinity
  for (const region of data.regions) {
    for (const ring of region.rings) {
      const d = edgeDistance(ring, x, z)
      if (d < bestDistance) {
        bestDistance = d
        best = region
      }
    }
  }
  return best
}

/** 按区县码查天气；没有就 null。 */
export function weatherOf(payload: WorldWeatherPayload | null, code: string | null | undefined): RegionWeather | null {
  if (!payload || !code) return null
  return payload.regions.find(region => region.code === code) ?? null
}
