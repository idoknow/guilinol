// 联机分区天气客户端：联机时每分钟拉一次 `GET /api/world/weather`（服务端按区县拉的桂林真实天气），
// 按玩家坐标判区，天空面板（ui/sky.ts）在联机时用所在区县的天气代替全服确定性天气。
//
// 单机、离线、接口失败：不动，天空照旧用 lib/world-time.ts 的全服天气。见 docs/world-time.md「联机分区天气」。

import regionsData from '../../lib/weather-regions.json'
import {
  regionAt,
  weatherOf,
  WORLD_WEATHER_POLL_MS,
  type RegionWeather,
  type WeatherRegion,
  type WeatherRegionsData,
  type WorldWeatherPayload,
} from '../../lib/weather-regions'
import type {MpStatus} from './ui/mp-pref'

export const WEATHER_REGIONS = regionsData as WeatherRegionsData
/** 拉取超时：比轮询间隔短得多，卡住的请求不能挡下一次。 */
const FETCH_TIMEOUT_MS = 8_000
/** 判区节流：区县很大，1 秒判一次足够，不必每帧跑点在多边形里。 */
const LOCATE_MS = 1_000

let payload: WorldWeatherPayload | null = null
let fetchedAt = -Infinity
let linked = false
let timer = 0
let inFlight = false
let region: WeatherRegion | null = null
let locatedAt = -Infinity

const monotonic = () => (typeof performance !== 'undefined' ? performance.now() : Date.now())

async function poll() {
  if (inFlight || !linked) return
  inFlight = true
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS)
  try {
    const response = await fetch('/api/world/weather', {
      cache: 'no-store',
      credentials: 'same-origin',
      signal: controller.signal,
    })
    if (!response.ok) return
    const body = (await response.json()) as WorldWeatherPayload
    if (!body || !Array.isArray(body.regions)) return
    payload = body
    fetchedAt = monotonic()
    window.dispatchEvent(new CustomEvent('glol:world-weather', {detail: body}))
  } catch {
    // 拉不到就沿用上一次；一直拉不到时 regionWeather() 过期返回 null，天空回到全服天气。
  } finally {
    clearTimeout(timeout)
    inFlight = false
  }
}

function setLinked(next: boolean) {
  if (next === linked) return
  linked = next
  clearInterval(timer)
  if (linked) {
    void poll()
    timer = window.setInterval(() => void poll(), WORLD_WEATHER_POLL_MS)
  } else {
    payload = null
  }
}

let started = false
/** 只在联机（online/connecting）时拉；天空时钟初始化时调用，重复调用无副作用。 */
export function startWorldWeather() {
  if (started) return
  started = true
  window.addEventListener('glol:mp-status', event => {
    const state = (event as CustomEvent<MpStatus>).detail?.state
    setLinked(state === 'online' || state === 'connecting')
  })
}

/** 按玩家坐标更新所在区县（节流）。 */
export function locateRegion(x: number, z: number): WeatherRegion | null {
  const now = monotonic()
  if (now - locatedAt < LOCATE_MS) return region
  locatedAt = now
  region = regionAt(WEATHER_REGIONS, x, z) ?? region
  return region
}

/** 当前所在区县（还没判过为 null）。 */
export const currentRegion = () => region

/**
 * 联机时所在区县的服务端天气；没联机、没拉到、或数据超过 3 个轮询周期没更新都返回 null（调用方用全服天气）。
 */
export function regionWeather(code = region?.code): RegionWeather | null {
  if (!linked || !payload || monotonic() - fetchedAt > 3 * WORLD_WEATHER_POLL_MS) return null
  return weatherOf(payload, code)
}

/** 最近一次拉到的全量（调试与 viewer 用）。 */
export const worldWeatherPayload = () => payload
