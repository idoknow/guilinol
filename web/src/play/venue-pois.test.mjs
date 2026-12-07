// IDOK-972：玩法商铺（蜜雪冰城 / 田源米粉）必须能被地图搜索命中，坐标与玩法落位同源。
import assert from 'node:assert/strict'
import test from 'node:test'
import {venuePois} from './venue-pois.ts'
import {TIANYUAN_SITE} from '../mifen/site.ts'
import {DRINKS_SITE_CANDIDATES} from '../drinks/site.ts'

const matches = (poi, q) => poi.name.includes(q) || poi.sub.includes(q) || poi.keywords.includes(q)

test('默认搜索索引包含蜜雪冰城与田源米粉', () => {
  const pois = venuePois()
  assert.ok(pois.some(p => p.name === '蜜雪冰城'))
  assert.ok(pois.some(p => p.name === '田源米粉'))
})

test('玩家反馈里的查询词都能命中', () => {
  const pois = venuePois()
  for (const q of ['蜜雪冰城', '奶茶', '米粉店', '米粉', '冰淇淋', '三多路']) {
    assert.ok(
      pois.some(p => matches(p, q)),
      `「${q}」应至少命中一个商铺 POI`,
    )
  }
})

test('坐标与玩法落位同源', () => {
  const pois = venuePois()
  const mifen = pois.find(p => p.id === TIANYUAN_SITE.shopId)
  assert.equal(mifen.x, TIANYUAN_SITE.triggerPos[0])
  assert.equal(mifen.z, TIANYUAN_SITE.triggerPos[2])
  const drinks = pois.find(p => p.id === 'drinks_wangcheng_mall')
  const site = DRINKS_SITE_CANDIDATES.wangcheng_mall
  assert.equal(drinks.x, site.worldX)
  assert.equal(drinks.z, site.worldZ)
  for (const p of pois) {
    assert.ok(Number.isFinite(p.x) && Number.isFinite(p.z))
  }
})

test('?drinksSite 切换落位时搜索坐标跟随', () => {
  const pois = venuePois('?drinksSite=zhengyang_208')
  const drinks = pois.find(p => p.id === 'drinks_zhengyang_208')
  const site = DRINKS_SITE_CANDIDATES.zhengyang_208
  assert.equal(drinks.x, site.worldX)
  assert.equal(drinks.z, site.worldZ)
})

test('?drinks=0 关闭饮品店时不再出现在搜索索引', () => {
  const pois = venuePois('?drinks=0')
  assert.ok(!pois.some(p => p.name === '蜜雪冰城'))
  assert.ok(pois.some(p => p.name === '田源米粉'))
})
