// 联机分区天气：区县判定（lib/weather-regions.ts）与服务端权威天气服务（server/world-weather.mjs）。npm run test:world-weather
import assert from 'node:assert/strict'
import {test} from 'node:test'
import {readFileSync} from 'node:fs'
import {regionAt, weatherOf} from '../lib/weather-regions.ts'
import {weatherAt} from '../lib/world-time.ts'
import {createWorldWeather} from '../server/world-weather.mjs'

const data = JSON.parse(readFileSync(new URL('../lib/weather-regions.json', import.meta.url), 'utf8'))

test('region file covers the city districts that intersect the world', () => {
  const names = data.regions.map(r => r.name)
  for (const name of ['秀峰区', '叠彩区', '象山区', '七星区', '临桂区']) assert.ok(names.includes(name), name)
  for (const region of data.regions) {
    assert.match(region.code, /^\d{9}$/)
    assert.ok(region.rings.length > 0 && region.rings.every(ring => ring.length >= 3), region.name)
    // 标签点落在自己的区县里
    assert.equal(regionAt(data, ...region.label)?.code, region.code, region.name)
  }
})

test('regionAt: landmarks land in their real district, edge points fall back to the nearest district', () => {
  assert.equal(regionAt(data, -513, -679)?.name, '秀峰区') // 独秀峰
  assert.equal(regionAt(data, -111, -1463)?.name, '叠彩区') // 叠彩山
  assert.equal(regionAt(data, -1969, 2331)?.name, '象山区') // 南溪山小学
  const [minX, minZ] = data.bounds
  assert.ok(regionAt(data, minX - 5000, minZ - 5000), 'outside the world still resolves to a district')
  assert.equal(regionAt(data, NaN, 0), null)
  assert.equal(regionAt({...data, regions: []}, 0, 0), null)
})

const xiaomiBody = (code, temp = 18) => ({
  current: {
    temperature: {value: String(temp)},
    weather: String(code),
    humidity: {value: '70'},
    wind: {speed: {value: '9'}},
    pubTime: '2026-12-08T10:00:00+08:00',
  },
})
const response = body => ({ok: true, json: async () => body, text: async () => JSON.stringify(body)})

function service({codeFor, clock, zones = null}) {
  const fetchFn = async url => {
    const code = /locationKey=weathercn%3A(\d+)/.exec(url)[1]
    const weather = codeFor(code)
    if (weather === null) throw new Error('down')
    return response(xiaomiBody(weather))
  }
  return createWorldWeather({regions: data, fetchFn, clock, zones})
}

test('every district gets its own real weather; history answers what it was at a past moment', async () => {
  let now = 1_800_000_000_000
  let rainIn = '101300517' // 七星区下雨（小米代码 7 = 小雨）
  const ww = service({codeFor: code => (code === rainIn ? 7 : 0), clock: () => now})
  const first = await ww.snapshot()
  assert.equal(first.regions.length, data.regions.length)
  assert.equal(weatherOf(first, '101300517').category, 'rain')
  assert.equal(weatherOf(first, '101300502').category, 'clear')
  assert.equal(weatherOf(first, '101300502').source, 'xiaomi')
  const rainStart = now
  // 10 分钟后七星区雨停、秀峰区下雨
  now += 10 * 60_000
  rainIn = '101300502'
  const second = await ww.snapshot()
  assert.equal(weatherOf(second, '101300517').category, 'clear')
  assert.equal(weatherOf(second, '101300502').category, 'rain')
  assert.equal(weatherOf(second, '101300502').since, now)
  assert.equal(ww.categoryAt('101300517', rainStart + 60_000), 'rain')
  assert.equal(ww.categoryAt('101300517', now + 1), 'clear')
  assert.equal(ww.categoryAt('101300517', rainStart - 1), null, 'before history starts the server does not know')
  assert.deepEqual([...ww.categoriesNear('101300517', now - 30_000, 60_000)].sort(), ['clear', 'rain'])
  assert.deepEqual([...ww.categoriesNear('101300517', now + 5 * 60_000, 60_000)], ['clear'])
})

test('fallbacks: xiaomi down → weather.com.cn district reading → last value (stale) → deterministic world weather', async () => {
  let now = 1_800_000_000_000
  let up = true
  const zones = {
    get: async () => ({zones: [{code: '101300517', category: 'mist', text: '雾', temp: 12, stale: false}]}),
  }
  const ww = service({codeFor: () => (up ? 0 : null), clock: () => now, zones})
  await ww.snapshot()
  up = false
  now += 10 * 60_000
  const snap = await ww.snapshot()
  const qixing = weatherOf(snap, '101300517')
  assert.equal(qixing.source, 'wcn')
  assert.equal(qixing.category, 'mist')
  const xiufeng = weatherOf(snap, '101300502')
  assert.equal(xiufeng.source, 'xiaomi')
  assert.equal(xiufeng.stale, true)

  const cold = service({codeFor: () => null, clock: () => now})
  const empty = await cold.snapshot()
  assert.equal(empty.updatedAt, null)
  for (const region of empty.regions) {
    assert.equal(region.source, 'world')
    assert.equal(region.category, weatherAt(now))
  }
  assert.equal(cold.categoryAt('101300502', now), null)
})

test('upstream is fetched at most once per 10 minutes and concurrent snapshots share one refresh', async () => {
  let now = 1_800_000_000_000
  let calls = 0
  const ww = createWorldWeather({
    regions: data,
    clock: () => now,
    fetchFn: async () => {
      calls++
      return response(xiaomiBody(0))
    },
  })
  await Promise.all([ww.snapshot(), ww.snapshot(), ww.snapshot()])
  assert.equal(calls, data.regions.length)
  now += 9 * 60_000
  await ww.snapshot()
  assert.equal(calls, data.regions.length)
  now += 2 * 60_000
  await ww.snapshot()
  assert.equal(calls, 2 * data.regions.length)
})
