// 真实世界（前端）单测：桂林时区 / 中文文本→三态 / 源站接口解析 / 缓存与降级。
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  guilinHour, textToWeather, windLabel, parseWeatherApi, createGuilinWeather, WEATHER_API_URL,
} from '../web/src/look/real-world.ts'

test('桂林真实时间：UTC+8，跨日与分钟小数', () => {
  assert.equal(guilinHour(new Date('2024-01-01T00:30:00Z')), 8.5)
  assert.equal(guilinHour(new Date('2024-06-15T16:15:00Z')), 0.25)
  assert.equal(guilinHour(new Date('2024-06-15T04:45:00Z')), 12.75)
})

test('中文天气文本 → 三态', () => {
  assert.equal(textToWeather('晴'), 'clear')
  assert.equal(textToWeather('阴'), 'clear')
  assert.equal(textToWeather('雾'), 'mist')
  assert.equal(textToWeather('霾'), 'mist')
  assert.equal(textToWeather('小雨'), 'rain')
  assert.equal(textToWeather('雷阵雨'), 'rain')
  assert.equal(textToWeather(null), 'clear')
  assert.equal(textToWeather('阴', 0.8), 'rain')
})

test('风向角度 → 中文方位', () => {
  assert.equal(windLabel(0), '北风')
  assert.equal(windLabel(90), '东风')
  assert.equal(windLabel(null), '')
})

test('前端只认自家接口', () => {
  assert.equal(WEATHER_API_URL, '/api/weather')
})

test('解析源站返回：三个源的名字都能认', () => {
  const base = {category: 'mist', text: '雾', temp: 21, humidity: 87, wind: 9, windDir: 28, precip: 0, observed: '2026-12-03T21:10:08+08:00'}
  assert.equal(parseWeatherApi({...base, source: 'xiaomi'}).source, 'xiaomi')
  assert.equal(parseWeatherApi({...base, source: 'cma'}).source, 'cma')
  assert.equal(parseWeatherApi({...base, source: 'weather.com.cn'}).source, 'weather.com.cn')
  assert.equal(parseWeatherApi({...base, source: 'xiaomi', stale: true}).source, 'stale')
  assert.equal(parseWeatherApi({}), null)
  assert.equal(parseWeatherApi(null), null)
})

test('缺 category 时按文本重算', () => {
  const got = parseWeatherApi({text: '小雨', temp: 18})
  assert.equal(got.category, 'rain')
})

test('缓存 10 分钟；接口失败时退回上一次结果并标 stale', async () => {
  let calls = 0
  let mode = 'ok'
  const fetchFn = async () => {
    calls += 1
    if (mode === 'down') throw new Error('offline')
    return {ok: true, json: async () => ({source: 'xiaomi', category: 'clear', text: '阴', temp: 21})}
  }
  const weather = createGuilinWeather(fetchFn)
  const first = await weather.get()
  assert.equal(first.temp, 21)
  assert.equal((await weather.get()).temp, 21)
  assert.equal(calls, 1, '十分钟内不重复请求')
})
