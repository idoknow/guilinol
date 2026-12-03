// 真实世界模块单测：桂林时区 / 中文天气文本映射 / 中国气象局响应解析 / 缓存与退避。
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  guilinHour, textToWeather, windLabel, parseCma, createGuilinWeather, CMA_NOW_URL, CMA_DAILY_URL,
} from '../web/src/look/real-world.ts'

test('桂林真实时间：UTC+8，跨日与分钟小数', () => {
  assert.equal(guilinHour(new Date('2024-01-01T00:30:00Z')), 8.5)
  assert.equal(guilinHour(new Date('2024-06-15T16:15:00Z')), 0.25)
  assert.equal(guilinHour(new Date('2024-06-15T04:45:00Z')), 12.75)
})

test('中文天气文本 → 三态', () => {
  assert.equal(textToWeather('晴'), 'clear')
  assert.equal(textToWeather('多云'), 'clear')
  assert.equal(textToWeather('阴'), 'clear')
  assert.equal(textToWeather('雾'), 'mist')
  assert.equal(textToWeather('霾'), 'mist')
  assert.equal(textToWeather('雾转阴'), 'mist')
  assert.equal(textToWeather('小雨'), 'rain')
  assert.equal(textToWeather('雷阵雨'), 'rain')
  assert.equal(textToWeather('小雪'), 'rain')
  assert.equal(textToWeather(null), 'clear')
  // 有降水量时一律 rain，哪怕预报文本写的是「阴」
  assert.equal(textToWeather('阴', 0.8), 'rain')
  assert.equal(textToWeather('晴', 0), 'clear')
})

test('风向角度 → 中文方位', () => {
  assert.equal(windLabel(0), '北风')
  assert.equal(windLabel(90), '东风')
  assert.equal(windLabel(343), '北风')
  assert.equal(windLabel(null), '')
})

const NOW = {msg: 'success', code: 0, data: {
  location: {id: '57957', name: '桂林', path: '中国, 广西, 桂林'},
  now: {precipitation: 0.0, temperature: 21.3, pressure: 1001.0, humidity: 86.0,
    windDirection: '西北风', windDirectionDegree: 343.0, windSpeed: 1.0, windScale: '微风', feelst: 23.8},
  alarm: [], lastUpdate: '2026/12/03 20:55'}}
const DAILY = {msg: 'success', code: 0, data: {location: {id: '57957', name: '桂林'}, daily: [
  {date: '2026/12/03', high: 24.0, low: 17.0, dayText: '小雨', dayCode: 7, nightText: '阴', nightCode: 2},
  {date: '2026/12/04', high: 25.0, low: 19.0, dayText: '阴', dayCode: 2, nightText: '阴', nightCode: 2},
]}}

test('中国气象局响应解析：实况 + 昼夜文本', () => {
  const day = parseCma(NOW, DAILY, 12)
  assert.equal(day.category, 'rain')       // 白天小雨
  assert.equal(day.text, '小雨')
  assert.equal(day.temp, 21.3)
  assert.equal(day.humidity, 86)
  assert.equal(day.wind, 4)                // 1 m/s → 3.6 → 4 km/h
  assert.equal(day.windDir, 343)
  assert.equal(day.precip, 0)
  assert.equal(day.observed, '2026/12/03 20:55')
  assert.equal(day.source, 'cma')

  const night = parseCma(NOW, DAILY, 22)
  assert.equal(night.text, '阴')
  assert.equal(night.category, 'clear')
})

test('中国气象局响应不完整时返回 null（交给缓存兜底）', () => {
  assert.equal(parseCma(null, DAILY, 12), null)
  assert.equal(parseCma({msg: 'success', code: 0, data: ''}, DAILY, 12), null)
  assert.equal(parseCma({msg: 'success', code: 0, data: {now: {}}}, null, 12), null)
})

test('只取国内官方源：地址是 weather.cma.cn 的桂林站号', () => {
  assert.equal(CMA_NOW_URL, 'https://weather.cma.cn/api/now/57957')
  assert.equal(CMA_DAILY_URL, 'https://weather.cma.cn/api/weather/57957')
})

test('缓存生效：10 分钟内不重复请求；源站接口缺失时退回直连中国气象局', async () => {
  let calls = []
  const fetchFn = async (url) => {
    calls.push(url)
    if (String(url).includes('/api/weather')) return {ok: false, status: 404, json: async () => ({})}
    if (String(url).includes('/api/now')) return {ok: true, json: async () => NOW}
    if (String(url).includes('/api/weather/')) return {ok: true, json: async () => DAILY}
    throw new Error('unexpected url ' + url)
  }
  const weather = createGuilinWeather(fetchFn)
  const first = await weather.get()
  assert.equal(first.temp, 21.3)
  assert.equal(first.source, 'cma')
  const second = await weather.get()
  assert.equal(second, first)               // 命中缓存，同一个对象
  assert.equal(calls.length, 3)             // /api/weather 404 + now + daily

  const badFetch = async () => { throw new Error('offline') }
  const w2 = createGuilinWeather(badFetch)
  assert.equal(await w2.get(), null)        // 首次就失败 → null
})

test('源站接口优先：/api/weather 有数据时不直连第三方', async () => {
  const calls = []
  const fetchFn = async (url) => {
    calls.push(String(url))
    return {ok: true, json: async () => ({source: 'xiaomi', category: 'mist', text: '雾', temp: 21,
      humidity: 87, wind: 9, windDir: 28, precip: null, observed: '2026-12-03T21:05:08+08:00', stale: false})}
  }
  const weather = createGuilinWeather(fetchFn)
  const got = await weather.get()
  assert.equal(got.source, 'xiaomi')
  assert.equal(got.text, '雾')
  assert.deepEqual(calls, ['/api/weather'])
})
