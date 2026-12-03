// 天气源单测：中国气象局优先、小米天气兜底、缓存与降级（服务端模块）。
import test from 'node:test'
import assert from 'node:assert/strict'
import {textToCategory, normalizeCma, normalizeXiaomi, createWeatherService} from '../server/weather.mjs'

test('中文天气文本 → 三态', () => {
  assert.equal(textToCategory('晴'), 'clear')
  assert.equal(textToCategory('多云'), 'clear')
  assert.equal(textToCategory('阴'), 'clear')
  assert.equal(textToCategory('雾'), 'mist')
  assert.equal(textToCategory('霾'), 'mist')
  assert.equal(textToCategory('小雨'), 'rain')
  assert.equal(textToCategory('雷阵雨'), 'rain')
  assert.equal(textToCategory(null), 'clear')
  assert.equal(textToCategory('阴', 0.6), 'rain')
})

const CMA_NOW = {data: {location: {id: '57957', name: '桂林'}, lastUpdate: '2026/12/03 20:55',
  now: {precipitation: 0, temperature: 21.3, humidity: 86, windSpeed: 1, windDirectionDegree: 343}}}
const CMA_DAILY = {data: {daily: [{date: '2026/12/03', dayText: '小雨', dayCode: 7, nightText: '阴', nightCode: 2}]}}
const XIAOMI = {current: {weather: '18', temperature: {value: '21'}, humidity: {value: '87'},
  wind: {speed: {value: '9.0'}, direction: {value: '28.0'}}, pubTime: '2026-12-03T21:05:08+08:00'},
  forecastDaily: {weather: {value: [{from: '7', to: '2'}]}}}

test('中国气象局解析：昼夜文本、风速 m/s→km/h', () => {
  const day = normalizeCma(CMA_NOW, CMA_DAILY, 12)
  assert.equal(day.source, 'cma')
  assert.equal(day.text, '小雨')
  assert.equal(day.category, 'rain')
  assert.equal(day.temp, 21.3)
  assert.equal(day.wind, 4)
  assert.equal(day.windDir, 343)
  assert.equal(day.observed, '2026/12/03 20:55')
  assert.equal(normalizeCma(CMA_NOW, CMA_DAILY, 22).text, '阴')
})

test('小米天气解析：代码 18 = 雾，夜间取 to', () => {
  const night = normalizeXiaomi(XIAOMI, 22)
  assert.equal(night.source, 'xiaomi')
  assert.equal(night.text, '雾')
  assert.equal(night.category, 'mist')
  assert.equal(night.temp, 21)
  assert.equal(night.wind, 9)
  // 实况优先于预报：current.weather=18 就是「雾」
  assert.equal(normalizeXiaomi(XIAOMI, 12).text, '雾')
  assert.equal(normalizeXiaomi(null, 12), null)
})

test('服务：中国气象局成功时不碰小米，并缓存 10 分钟', async () => {
  let calls = []
  const fetchFn = async (url) => {
    calls.push(url)
    if (url.includes('cma.cn/api/now')) return {ok: true, json: async () => CMA_NOW}
    if (url.includes('cma.cn/api/weather')) return {ok: true, json: async () => CMA_DAILY}
    throw new Error('should not be called')
  }
  let now = 1_800_000_000_000
  const service = createWeatherService(fetchFn, () => now)
  const first = await service.get()
  assert.equal(first.source, 'cma')
  assert.equal(first.stale, false)
  assert.equal(calls.filter((u) => u.includes('xiaomi')).length, 0)
  now += 60_000
  await service.get()
  assert.equal(calls.length, 2, '十分钟内不重复请求')
})

test('服务：中国气象局失败时用小米兜底', async () => {
  const fetchFn = async (url) => {
    if (url.includes('cma.cn')) throw new Error('cma down')
    return {ok: true, json: async () => XIAOMI}
  }
  const service = createWeatherService(fetchFn, () => 1_800_000_000_000)
  const got = await service.get()
  assert.equal(got.source, 'xiaomi')
  assert.equal(got.category, 'mist')
})

test('服务：两个源都挂时返回 stale 缓存而不是 null', async () => {
  let phase = 'ok'
  const fetchFn = async (url) => {
    if (phase === 'ok') {
      if (url.includes('/now')) return {ok: true, json: async () => CMA_NOW}
      if (url.includes('/weather')) return {ok: true, json: async () => CMA_DAILY}
    }
    throw new Error('down')
  }
  let now = 1_800_000_000_000
  const service = createWeatherService(fetchFn, () => now)
  assert.equal((await service.get()).stale, false)
  phase = 'down'
  now += 11 * 60_000
  const stale = await service.get()
  assert.equal(stale.stale, true)
  assert.equal(stale.temp, 21.3)
})
