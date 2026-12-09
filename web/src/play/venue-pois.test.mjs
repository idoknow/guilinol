// IDOK-972：玩法商铺 POI 单点源——品牌词命中、大小写不敏感、站点联动、无重复条目。
import assert from 'node:assert/strict'
import test from 'node:test'
import {venuePois} from './venue-pois.ts'
import {mapVenues} from './map-pois.ts'
import {TIANYUAN_SITE} from '../mifen/site.ts'
import {DRINKS_SITE_CANDIDATES} from '../drinks/site.ts'
import {DRINKS_SHOP_BRAND} from '../drinks/shop/brand.ts'

// 与 map.ts 搜索一致的口径：label/badge/sub/keywords 大小写不敏感包含。
const matches = (poi, q) => {
  const lq = q.toLowerCase()
  return [poi.label, poi.badge, poi.sub, poi.keywords].some(f => f.toLowerCase().includes(lq))
}

test('默认索引含田源米粉与奶茶店，且无重复条目', () => {
  const pois = venuePois()
  assert.ok(pois.some(p => p.id === 'mifen'))
  assert.ok(pois.some(p => p.id === 'drinks'))
  assert.equal(new Set(pois.map(p => p.id)).size, pois.length, 'id 不得重复')
  assert.equal(new Set(pois.map(p => `${p.label}@${p.x},${p.z}`)).size, pois.length, '同店不得出现两条')
  const venues = mapVenues()
  assert.equal(new Set(venues.map(v => v.id)).size, venues.length, '合成后 id 不得重复')
  assert.ok(venues.some(v => v.id === 'helicopter'))
})

test('玩家反馈词与品牌词都能命中（含大小写不敏感）', () => {
  const pois = venuePois()
  for (const q of [
    '蜜雪林城',
    '蜜雪',
    '奶茶',
    '米粉店',
    '雪宝',
    '冰淇淋',
    '柠檬水',
    'LINCHENG',
    'lincheng',
    'Lincheng',
  ]) {
    assert.ok(
      pois.some(p => matches(p, q)),
      `「${q}」应至少命中一个商铺 POI`,
    )
  }
})

test('搜「奶茶」只命中一条，不与品牌词形成双份结果', () => {
  const hits = venuePois().filter(p => matches(p, '奶茶'))
  assert.equal(hits.length, 1)
  assert.equal(hits[0].id, 'drinks')
})

test('坐标与玩法落位同源', () => {
  const pois = venuePois()
  const mifen = pois.find(p => p.id === 'mifen')
  assert.equal(mifen.x, TIANYUAN_SITE.triggerPos[0])
  assert.equal(mifen.z, TIANYUAN_SITE.triggerPos[2])
  const drinks = pois.find(p => p.id === 'drinks')
  const site = DRINKS_SITE_CANDIDATES.wangcheng_mall
  assert.equal(drinks.x, site.worldX)
  assert.equal(drinks.z, site.worldZ)
})

test('地图签展示口径不变：田源米粉「粉」、奶茶店「茶」', () => {
  const pois = venuePois()
  const mifen = pois.find(p => p.id === 'mifen')
  assert.equal(mifen.label, '田源米粉')
  assert.equal(mifen.glyph, '粉')
  const drinks = pois.find(p => p.id === 'drinks')
  assert.equal(drinks.label, '奶茶店')
  assert.equal(drinks.glyph, '茶')
})

test('品牌词来自 DRINKS_SHOP_BRAND 单点源', () => {
  const drinks = venuePois().find(p => p.id === 'drinks')
  assert.ok(drinks.sub.includes(DRINKS_SHOP_BRAND.displayName))
  assert.ok(drinks.keywords.includes(DRINKS_SHOP_BRAND.displayName))
  assert.ok(drinks.keywords.includes(DRINKS_SHOP_BRAND.nameEn))
  assert.ok(drinks.keywords.includes(DRINKS_SHOP_BRAND.mascot.nameZh))
})

test('?drinksSite=zhengyang_208 时坐标与地点关键词跟随，不再误带王城商厦', () => {
  const pois = venuePois('?drinksSite=zhengyang_208')
  const drinks = pois.find(p => p.id === 'drinks')
  const site = DRINKS_SITE_CANDIDATES.zhengyang_208
  assert.equal(drinks.x, site.worldX)
  assert.equal(drinks.z, site.worldZ)
  assert.ok(drinks.keywords.includes('正阳路'))
  assert.ok(drinks.sub.includes(site.label))
  assert.ok(!drinks.keywords.includes('王城商厦'))
  assert.ok(!drinks.sub.includes('王城商厦'))
})

test('?drinks=0 关闭饮品店时同步下架，米粉店保留', () => {
  const pois = venuePois('?drinks=0')
  assert.ok(!pois.some(p => p.id === 'drinks'))
  assert.ok(pois.some(p => p.id === 'mifen'))
  assert.ok(!mapVenues('?drinks=0').some(v => v.id === 'drinks'))
})
