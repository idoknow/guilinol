// 桂林实时天气：中国气象局（官方、免 key、CORS 开放）优先，小米天气兜底，服务端缓存 10 分钟。
//
// 为什么要有这个接口：
//  - 小米天气（weatherapi.market.xiaomi.com）**不发 Access-Control-Allow-Origin**，浏览器不能直连；
//    它也没有正式开放文档，靠固定 appKey/sign，随时可能变，所以只能放在服务端当备份。
//  - 中国气象局 weather.cma.cn 可以浏览器直连，但我们仍然从这里出一份，保证两种兜底都在服务端可控。
//
// 站点：桂林站号 57957（weather.cma.cn/api/now/57957）。

const STATION = '57957'
const CMA_NOW = `https://weather.cma.cn/api/now/${STATION}`
const CMA_DAILY = `https://weather.cma.cn/api/weather/${STATION}`
/** 小米天气：locationKey 用中国天气网的城市码（weathercn:101300501 = 桂林）。 */
const XIAOMI_URL = (ts) => 'https://weatherapi.market.xiaomi.com/wtr-v3/weather/all'
  + '?latitude=25.27&longitude=110.29&locationKey=weathercn%3A101300501&days=2'
  + '&appKey=weather20151024&sign=zUFJoAR2ZVrDy1vF3D07&isGlobal=false&locale=zh_cn'
  + `&ts=${ts}`

const CACHE_MS = 10 * 60_000
const FETCH_MS = 5_000

/** 小米天气的天气代码 → 中文（沿用中国天气网的代码表）。 */
const CODE_TEXT = {
  0: '晴', 1: '多云', 2: '阴', 3: '阵雨', 4: '雷阵雨', 5: '雷阵雨伴有冰雹', 6: '雨夹雪',
  7: '小雨', 8: '中雨', 9: '大雨', 10: '暴雨', 11: '大暴雨', 12: '特大暴雨',
  13: '阵雪', 14: '小雪', 15: '中雪', 16: '大雪', 17: '暴雪', 18: '雾', 19: '冻雨',
  20: '沙尘暴', 21: '小到中雨', 22: '中到大雨', 23: '大到暴雨', 24: '暴雨到大暴雨',
  25: '大暴雨到特大暴雨', 26: '小到中雪', 27: '中到大雪', 28: '大到暴雪',
  29: '浮尘', 30: '扬沙', 31: '强沙尘暴', 53: '霾', 99: '无',
}

/** 中文天气文本 → 游戏三态：雨雪雷→rain，雾霾沙尘→mist，其余 clear。 */
export function textToCategory(text, precip = null) {
  if (typeof precip === 'number' && Number.isFinite(precip) && precip > 0) return 'rain'
  const value = typeof text === 'string' ? text.trim() : ''
  if (!value) return 'clear'
  if (/雨|雪|雷|冰雹|冻雨/.test(value)) return 'rain'
  if (/雾|霾|沙|尘|浮尘|扬沙/.test(value)) return 'mist'
  return 'clear'
}

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const str = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null)

/** 中国气象局：实况 + 逐日 → 统一结构（`hour` 决定取白昼还是夜间文本）。 */
export function normalizeCma(nowPayload, dailyPayload, hour = 12) {
  const data = nowPayload && typeof nowPayload === 'object' ? nowPayload.data : null
  const current = data && typeof data === 'object' ? data.now : null
  if (!current || typeof current !== 'object') return null
  const daily = dailyPayload && typeof dailyPayload === 'object' && dailyPayload.data
    ? (dailyPayload.data.daily || [])[0] : null
  const day = hour >= 6 && hour < 18
  const text = str(day ? daily?.dayText : daily?.nightText) ?? str(daily?.dayText) ?? str(daily?.nightText)
  const precip = num(current.precipitation)
  const temp = num(current.temperature)
  if (temp === null && text === null) return null
  const speed = num(current.windSpeed)
  return {
    source: 'cma',
    category: textToCategory(text, precip),
    text,
    code: num(day ? daily?.dayCode : daily?.nightCode),
    temp,
    humidity: num(current.humidity),
    wind: speed === null ? null : Math.round(speed * 3.6),
    windDir: num(current.windDirectionDegree),
    precip,
    observed: str(data.lastUpdate) || null,
  }
}

/** 小米天气：current + forecastDaily[0] → 统一结构。缺字段时返回 null。 */
export function normalizeXiaomi(payload, hour = 12) {
  const current = payload && typeof payload === 'object' ? payload.current : null
  if (!current || typeof current !== 'object') return null
  const code = Number(current.weather)
  const temp = Number(current.temperature?.value)
  if (!Number.isFinite(temp)) return null
  const daily = payload.forecastDaily && payload.forecastDaily.weather
    ? payload.forecastDaily.weather.value?.[0] : null
  const day = hour >= 6 && hour < 18
  const dailyCode = Number(day ? daily?.from : daily?.to)
  const text = CODE_TEXT[Number.isFinite(code) ? code : NaN] || CODE_TEXT[dailyCode] || null
  const windSpeed = Number(current.wind?.speed?.value)
  const windDir = Number(current.wind?.direction?.value)
  return {
    source: 'xiaomi',
    category: textToCategory(text),
    text,
    code: Number.isFinite(code) ? code : null,
    temp: Number.isFinite(temp) ? temp : null,
    humidity: Number.isFinite(Number(current.humidity?.value)) ? Number(current.humidity.value) : null,
    wind: Number.isFinite(windSpeed) ? Math.round(windSpeed) : null,
    windDir: Number.isFinite(windDir) ? windDir : null,
    precip: null,
    observed: str(current.pubTime) || null,
  }
}

/**
 * 天气服务：中国气象局 → 小米天气 → 上一次结果（source 标 stale）。
 * 缓存 10 分钟；并发请求合并；两个源都挂时继续返回旧数据，不把接口打成 500。
 */
export function createWeatherService(fetchFn = fetch, clock = () => Date.now()) {
  let cached = null
  let cachedAt = 0
  let inFlight = null

  const get = async (url) => {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), FETCH_MS)
    try {
      const response = await fetchFn(url, { signal: controller.signal, headers: { 'user-agent': 'Mozilla/5.0 glol-weather' } })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      return await response.json()
    } finally { clearTimeout(timer) }
  }

  const refresh = async () => {
    const hour = new Date(clock()).getUTCHours() + 8
    try {
      const [nowPayload, dailyPayload] = await Promise.all([
        get(CMA_NOW),
        get(CMA_DAILY).catch(() => null),
      ])
      const cma = normalizeCma(nowPayload, dailyPayload, hour % 24)
      if (cma) return cma
    } catch { /* 走小米 */ }
    try {
      const xiaomi = normalizeXiaomi(await get(XIAOMI_URL(Math.floor(clock() / 1000))), hour % 24)
      if (xiaomi) return xiaomi
    } catch { /* 用缓存 */ }
    return null
  }

  return {
    /** 返回 { ...weather, stale } —— stale 表示这次没取到新数据。 */
    async get() {
      const now = clock()
      if (cached && now - cachedAt < CACHE_MS) return { ...cached, stale: false }
      if (!inFlight) {
        inFlight = refresh().finally(() => { inFlight = null })
      }
      const fresh = await inFlight
      if (fresh) {
        cached = fresh
        cachedAt = now
        return { ...fresh, stale: false }
      }
      if (cached) return { ...cached, stale: true }
      return null
    },
  }
}
