// 联机分区天气的权威来源：服务端按区县拉桂林真实天气，统一下发给联机客户端（`GET /api/world/weather`）。
//
// - 区县范围：lib/weather-regions.json（pipeline/weather_regions.py 从 OSM 烘焙）。
// - 每个区县：小米天气（按区县中心经纬度 + 区县码）为主；拿不到就用中国天气网区县实况（server/weather.mjs 的
//   区县服务）；都没有就沿用上一次（标 stale）；从没拿到过就用全服确定性天气（lib/world-time.ts）兜底。
// - 10 分钟刷新一次上游，并发请求合并，整体失败退避 30 秒。
// - 记下每个区县天气分类的变化历史（保留 24 小时），服务端裁定「某一时刻某区县是什么天气」时用
//   `categoryAt(code, ms)`，不信客户端报的天气。
// 时辰仍是 lib/world-time.ts 的全服时钟（1 游戏小时 = 1 现实分钟），这里只管天气。

import {readFileSync} from 'node:fs'
import {hourAt, weatherAt} from '../lib/world-time.ts'
import {mapLimit, normalizeXiaomi, xiaomiUrlFor} from './weather.mjs'

const CACHE_MS = 10 * 60_000
const FETCH_MS = 5_000
const FAIL_BACKOFF_MS = 30_000
const CONCURRENCY = 4
export const HISTORY_MS = 24 * 3_600_000

export function loadWeatherRegions(url = new URL('../lib/weather-regions.json', import.meta.url)) {
  return JSON.parse(readFileSync(url, 'utf8'))
}

/** 桂林（UTC+8）现实小时：只用来让上游的昼/夜文本取对（夜里的「晴」不要报成白天的「多云」）。 */
const realHour = ms => (new Date(ms).getUTCHours() + 8) % 24

/**
 * @param {{regions: {regions: {code:string,name:string,lat:number,lon:number}[]},
 *   zones?: {get(): Promise<{zones: any[]} | null>}, fetchFn?: typeof fetch, clock?: () => number}} opts
 */
export function createWorldWeather({regions, zones = null, fetchFn = fetch, clock = () => Date.now()}) {
  const list = regions.regions
  /** code → 最近一次的天气读数（含 source/stale）。 */
  const current = new Map()
  /** code → [{at, category}]，按时间升序；只记分类变化点。 */
  const history = new Map(list.map(region => [region.code, []]))
  let refreshedAt = 0
  let updatedAt = null
  let backoffUntil = 0
  let inFlight = null

  const fetchJson = async url => {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), FETCH_MS)
    try {
      const response = await fetchFn(url, {
        signal: controller.signal,
        headers: {'user-agent': 'Mozilla/5.0 glol-weather'},
      })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      return await response.json()
    } finally {
      clearTimeout(timer)
    }
  }

  function record(code, category, at) {
    const points = history.get(code)
    if (!points) return
    const last = points.at(-1)
    if (!last || last.category !== category) points.push({at, category})
    // 只裁掉「下一个变化点也已经过期」的点：最早那段天气的起点必须留着，否则查不到它覆盖的时刻。
    while (points.length > 1 && points[1].at < at - HISTORY_MS) points.shift()
  }

  async function refresh() {
    const now = clock()
    const hour = realHour(now)
    const xiaomi = await mapLimit(list, CONCURRENCY, region =>
      fetchJson(xiaomiUrlFor(region, Math.floor(now / 1000)))
        .then(payload => normalizeXiaomi(payload, hour))
        .catch(() => null),
    )
    // 小米有区县没拿到时，才去取中国天气网的区县实况补（它一次要打 17 个区县）。
    let zoneOf = new Map()
    if (zones && xiaomi.some(reading => !reading)) {
      const zoneList = (await zones.get().catch(() => null))?.zones ?? []
      zoneOf = new Map(zoneList.filter(z => z && !z.stale && Number.isFinite(z.temp)).map(z => [z.code, z]))
    }
    let fresh = 0
    list.forEach((region, index) => {
      const primary = xiaomi[index]
        ? {...xiaomi[index], source: 'xiaomi'}
        : zoneOf.has(region.code)
          ? {...zoneOf.get(region.code), source: 'wcn'}
          : null
      if (primary?.category) {
        fresh++
        current.set(region.code, {
          source: primary.source,
          category: primary.category,
          text: primary.text ?? null,
          temp: primary.temp ?? null,
          humidity: primary.humidity ?? null,
          wind: primary.wind ?? null,
          observed: primary.observed ?? null,
          stale: false,
        })
        record(region.code, primary.category, now)
      } else if (current.has(region.code)) {
        current.set(region.code, {...current.get(region.code), stale: true})
      }
    })
    refreshedAt = now
    if (fresh) {
      updatedAt = now
      backoffUntil = 0
    } else backoffUntil = now + FAIL_BACKOFF_MS
  }

  async function ensureFresh() {
    const now = clock()
    if (now - refreshedAt < CACHE_MS || now < backoffUntil) return
    if (!inFlight)
      inFlight = refresh()
        .catch(error => {
          console.warn('[world-weather] 刷新失败', error?.message ?? error)
        })
        .finally(() => {
          inFlight = null
        })
    await inFlight
  }

  /** 某区县当前的分类；没有实况时按全服确定性天气。 */
  function categoryNow(code, now) {
    return current.get(code)?.category ?? weatherAt(now)
  }

  return {
    regions: list,
    /** `GET /api/world/weather` 的响应体。 */
    async snapshot() {
      await ensureFresh()
      const now = clock()
      return {
        now,
        hour: hourAt(now),
        world: weatherAt(now),
        updatedAt,
        regions: list.map(region => {
          const reading = current.get(region.code)
          const points = history.get(region.code)
          if (!reading) {
            return {
              code: region.code,
              name: region.name,
              category: weatherAt(now),
              text: null,
              temp: null,
              humidity: null,
              wind: null,
              observed: null,
              source: 'world',
              stale: false,
              since: now,
            }
          }
          return {
            code: region.code,
            name: region.name,
            category: reading.category,
            text: reading.text ?? null,
            temp: reading.temp ?? null,
            humidity: reading.humidity ?? null,
            wind: reading.wind ?? null,
            observed: reading.observed ?? null,
            source: reading.source,
            stale: reading.stale,
            since: points.at(-1)?.at ?? now,
          }
        }),
      }
    },
    /**
     * 服务端裁定：某区县在 `ms` 时刻的天气分类。
     * 有实况历史覆盖这一刻就按历史；历史还没开始（服务刚启动、上游从没成功）就返回 null，调用方不据此判作弊。
     */
    categoryAt(code, ms) {
      const points = history.get(code)
      if (!points || !Number.isFinite(ms)) return null
      if (!points.length || ms < points[0].at) return null
      let hit = null
      for (const point of points) {
        if (point.at <= ms) hit = point.category
        else break
      }
      return hit
    },
    /**
     * `[ms - slackMs, ms + slackMs]` 这段时间里出现过的分类（客户端每分钟拉一次，换天气的边界上两种都算对）。
     * 历史没覆盖到时返回 null。
     */
    categoriesNear(code, ms, slackMs) {
      const points = history.get(code)
      if (!points?.length || !Number.isFinite(ms) || ms + slackMs < points[0].at) return null
      const seen = new Set()
      for (let i = 0; i < points.length; i++) {
        const end = points[i + 1]?.at ?? Infinity
        if (points[i].at <= ms + slackMs && end >= ms - slackMs) seen.add(points[i].category)
      }
      return seen
    },
    categoryNow,
    /** 后台定时刷新：没人拉接口时历史也不断档。返回停止函数。 */
    start() {
      void ensureFresh()
      const timer = setInterval(() => {
        void ensureFresh()
      }, CACHE_MS)
      timer.unref?.()
      return () => clearInterval(timer)
    },
    /** 测试用：手动刷新一次。 */
    refresh,
  }
}
