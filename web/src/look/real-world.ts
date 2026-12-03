// 真实世界（桂林）：本机真实时间 + 实时天气（中国气象局，免 key / HTTPS / CORS 开放）。
//
// 设计：
//  - 桂林真实时间只依赖 Asia/Shanghai 时区（UTC+8）与本机时钟，离线可用；「1 游戏小时 : 1 现实分钟」是
//    全服的确定性映射，真实时间模式则把时辰拨到桂林墙上钟点的小时（0..24），让晴雨与光照跟随现实。
//  - 天气源只用国内可达的官方接口：weather.cma.cn（中国气象局）站号 57957 = 桂林。
//    `/api/now/57957` 给实况（温度/湿度/风/降水/发布时间），`/api/weather/57957` 给逐日预报（昼夜天气文本）。
//    实测：HTTPS、`Access-Control-Allow-Origin: *`、免 key、源站 0.1s，浏览器可直连。
//    **不再使用境外源**：Open-Meteo 在国内 TLS 直接超时，wttr.in 属第三方且慢。
//  - 纯函数（guilinHour / textToWeather / parseCma）可直接单测，无副作用。

import type {Weather} from './time'

/** 桂林坐标 + 中国气象局站号（57957 桂林）。 */
export const GUILIN = {latitude: 25.27, longitude: 110.29, timezone: 'Asia/Shanghai', station: '57957'} as const

export const CMA_NOW_URL = `https://weather.cma.cn/api/now/${GUILIN.station}`
export const CMA_DAILY_URL = `https://weather.cma.cn/api/weather/${GUILIN.station}`

/** 缓存 10 分钟（实况本身 5–10 分钟一更）。 */
const CACHE_MS = 10 * 60_000
/** 请求超时，卡住就放弃，不阻塞渲染。 */
const FETCH_MS = 6_000
/** 失败后退避：30 秒内不再重试。 */
const FAIL_BACKOFF_MS = 30_000

export interface RealWeather {
  /** clear / mist / rain。 */
  category: Weather
  /** 中国气象局的天气代码（dayCode / nightCode），无则为 null。 */
  code: number | null
  /** 原始中文天气文本（如「多云」「雾转阴」），界面优先用这个。 */
  text: string | null
  temp: number | null
  humidity: number | null
  /** 风速，km/h（接口给 m/s，这里换算）。 */
  wind: number | null
  /** 风向：气象学「来向」角度（0=北，90=东，顺时针）。 */
  windDir: number | null
  /** 当前降水量，mm（无降水为 0）。 */
  precip: number | null
  /** 数据时间（中国气象局给的「2026/12/03 20:55」）。 */
  observed: string | null
  /** 数据来源，用于界面署名。 */
  source: 'cma' | 'xiaomi' | 'stale'
}

/**
 * 桂林墙上钟点 → 0..24 的小时（含分钟小数）。
 * 用 Intl 的 Asia/Shanghai 时区，避免浏览器系统时区不是+8时把本机 hour 当成桂林时间。
 * 无 Intl / 老浏览器的兜底：把 UTC 毫秒加 8 小时再取小时。
 */
export function guilinHour(date = new Date()): number {
  let h = 13.5, m = 0
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: GUILIN.timezone, hour: '2-digit', minute: '2-digit', hour12: false,
    }).formatToParts(date)
    for (const part of parts) {
      if (part.type === 'hour') h = Number(part.value)
      else if (part.type === 'minute') m = Number(part.value)
    }
  } catch {
    // 兜底：UTC+8，显式处理跨日。
    const shifted = new Date(date.getTime() + 8 * 3600_000)
    h = shifted.getUTCHours(); m = shifted.getUTCMinutes()
  }
  const hour = Number.isFinite(h) ? h : 13.5
  const minute = Number.isFinite(m) ? m : 0
  return (hour % 24) + minute / 60
}

/**
 * 中文天气文本 → 游戏三态。雨雪雷、阵性降水 → rain；雾霾沙尘 → mist；其余（晴/多云/阴）→ clear。
 * 有降水量时一律按 rain 处理，避免「小雨」被预报文本写成「阴」时漏判。
 */
export function textToWeather(text: string | null | undefined, precip: number | null = null): Weather {
  if (precip !== null && Number.isFinite(precip) && precip > 0) return 'rain'
  const value = (text ?? '').trim()
  if (!value) return 'clear'
  if (/雨|雪|雷|冰雹|冻雨|阵水/.test(value)) return 'rain'
  if (/雾|霾|沙|尘|烟|浮尘|扬沙|强浓/.test(value)) return 'mist'
  return 'clear'
}

/** 气象风向（来向角度）→ 中文方位，用于状态栏与场景说明。 */
export function windLabel(deg: number | null): string {
  if (deg === null || !Number.isFinite(deg)) return ''
  const dirs = ['北','东北','东','东南','南','西南','西','西北']
  return dirs[Math.round(((deg % 360) + 360) % 360 / 45) % 8] + '风'
}

interface CmaNow {
  data?: {
    location?: {id?: string; name?: string}
    now?: {
      precipitation?: number; temperature?: number; pressure?: number; humidity?: number
      windDirection?: string; windDirectionDegree?: number; windSpeed?: number; windScale?: string
      feelst?: number
    }
    alarm?: unknown[]
    lastUpdate?: string
  }
}
interface CmaDaily {
  data?: {
    daily?: Array<{date?: string; high?: number; low?: number; dayText?: string; dayCode?: number
      nightText?: string; nightCode?: number}>
  }
}

const num = (v: unknown): number | null => typeof v === 'number' && Number.isFinite(v) ? v : null
const str = (v: unknown): string | null => typeof v === 'string' && v.trim() ? v.trim() : null

/**
 * 组合中国气象局两份响应。`hour` 只用来决定取白昼还是夜间天气文本（6:00–18:00 算白天）。
 * 字段缺失时返回 null，交由调用方走缓存兜底。
 */
export function parseCma(nowPayload: unknown, dailyPayload: unknown, hour = 12): RealWeather | null {
  const now = (nowPayload as CmaNow)?.data
  const current = now?.now
  if (!current || typeof current !== 'object') return null
  const daily = (dailyPayload as CmaDaily)?.data?.daily?.[0]
  const day = hour >= 6 && hour < 18
  const text = str(day ? daily?.dayText : daily?.nightText) ?? str(daily?.dayText) ?? str(daily?.nightText)
  const code = num(day ? daily?.dayCode : daily?.nightCode) ?? num(daily?.dayCode)
  const precip = num(current.precipitation)
  const temp = num(current.temperature)
  if (temp === null && text === null) return null
  const speed = num(current.windSpeed)
  return {
    category: textToWeather(text, precip),
    code, text,
    temp,
    humidity: num(current.humidity),
    // 中国气象局的 windSpeed 是 m/s，界面统一按 km/h 展示。
    wind: speed === null ? null : Math.round(speed * 3.6),
    windDir: num(current.windDirectionDegree),
    precip,
    observed: str(now?.lastUpdate) ?? null,
    source: 'cma',
  }
}

/** 自家源站的天气接口：中国气象局优先、小米天气兜底，服务端 10 分钟缓存。 */
export const WEATHER_API_URL = '/api/weather'

/** 解析自家源站返回；字段不合规时返回 null，让调用方退回浏览器直连中国气象局。 */
export function parseWeatherApi(payload: unknown): RealWeather | null {
  if (!payload || typeof payload !== 'object') return null
  const src = payload as Partial<RealWeather> & {stale?: unknown}
  const temp = num(src.temp)
  const text = str(src.text)
  if (temp === null && text === null) return null
  const category = src.category === 'rain' || src.category === 'mist' || src.category === 'clear'
    ? src.category : textToWeather(text, num(src.precip))
  return {
    category,
    code: num(src.code),
    text,
    temp,
    humidity: num(src.humidity),
    wind: num(src.wind),
    windDir: num(src.windDir),
    precip: num(src.precip),
    observed: str(src.observed),
    source: src.stale ? 'stale' : src.source === 'xiaomi' ? 'xiaomi' : 'cma',
  }
}

/**
 * 取一次桂林实时天气：中国气象局（实况 + 逐日并行），失败返回上一次结果（标 source:'stale'）。
 * 带 10 分钟缓存 + 30 秒失败退避 —— 这个函数可以放心地每秒调用。
 */
export function createGuilinWeather(fetchFn: typeof fetch = fetch) {
  let cached: RealWeather | null = null
  let lastTry = -Infinity
  let inFlight: Promise<RealWeather | null> | null = null

  const get = async (url: string) => {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), FETCH_MS)
    try {
      const response = await fetchFn(url, {signal: controller.signal, cache: 'no-store'})
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      return await response.json()
    } finally { clearTimeout(timer) }
  }

  const refresh = async (): Promise<RealWeather | null> => {
    // 优先走自家源站：小米天气没有 CORS，只能服务端代取；两边都挂在源站侧兜底。
    try {
      const viaOrigin = parseWeatherApi(await get(WEATHER_API_URL))
      if (viaOrigin) { cached = viaOrigin; return viaOrigin }
    } catch { /* 老版本服务端没有这个接口时，退回浏览器直连中国气象局 */ }
    try {
      const [nowPayload, dailyPayload] = await Promise.all([
        get(CMA_NOW_URL),
        get(CMA_DAILY_URL).catch(() => null),
      ])
      const parsed = parseCma(nowPayload, dailyPayload, guilinHour())
      if (parsed) { cached = parsed; return parsed }
    } catch { /* 保留上次结果 */ }
    return cached ? {...cached, source: 'stale'} : null
  }

  return {
    /** 当前天气；到缓存期就返回缓存，否则触发一次刷新。 */
    async get(): Promise<RealWeather | null> {
      const now = Date.now()
      if (cached && now - lastTry < CACHE_MS) return cached
      if (!cached && inFlight) return inFlight
      if (now - lastTry < FAIL_BACKOFF_MS && cached) return cached
      if (inFlight) return inFlight
      lastTry = now
      inFlight = refresh().finally(() => { inFlight = null })
      return inFlight
    },
  }
}
