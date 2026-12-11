import assert from 'node:assert/strict'
import test from 'node:test'
import {
  BOTTOM_CRAFT,
  DEFAULT_OWNED_OUTFIT_ITEM_IDS,
  FASHION_META,
  FEMALE_SKIRT,
  OUTFIT_ITEMS_BY_ID,
  SHOE_CRAFT,
  TOP_CRAFT,
} from '../web/src/game/catalog.ts'
import {FASHION_COLORS_BY_KEY} from '../web/src/game/fashion/index.ts'
import {
  STREET_AGES,
  STREET_AGE_SHARE,
  STREET_LOOKS_PER_SEASON,
  streetLook,
  streetLookbook,
  streetPairOk,
  streetSeason,
  streetShoeOk,
  streetTemplateIndex,
} from '../web/src/traffic/street-wardrobe.ts'

const SEASONS = ['short', 'long', 'outer']
const hexOf = id => FASHION_COLORS_BY_KEY[FASHION_META[id].color].hex
const looksOf = season => STREET_AGES.flatMap(age => streetLookbook(season)[age])

test('季节按北京时间月份：5–9 月短袖、12–2 月外套、其余长袖', () => {
  for (const [month, season] of [
    [1, 'outer'],
    [3, 'long'],
    [5, 'short'],
    [9, 'short'],
    [10, 'long'],
    [12, 'outer'],
  ])
    assert.equal(streetSeason(Date.UTC(2026, month - 1, 15)), season, `month ${month}`)
  // 9 月 30 日 20:00 UTC 已是北京 10 月 1 日
  assert.equal(streetSeason(Date.UTC(2026, 8, 30, 20)), 'long')
})

test('每季 1000 套，按年龄段分册', () => {
  assert.equal(
    Object.values(STREET_AGE_SHARE).reduce((a, b) => a + b, 0),
    STREET_LOOKS_PER_SEASON,
  )
  for (const season of SEASONS) {
    const book = streetLookbook(season)
    for (const age of STREET_AGES) {
      assert.equal(book[age].length, STREET_AGE_SHARE[age], `${season}/${age}`)
      assert.ok(book[age].every(look => look.age === age))
    }
    assert.equal(looksOf(season).length, STREET_LOOKS_PER_SEASON)
  }
})

test('路人不穿玩家默认拥有的任何单品（初始装、日常免费款、志愿者装、玩偶服），也不穿 NPC 制服', () => {
  const owned = new Set(DEFAULT_OWNED_OUTFIT_ITEM_IDS)
  for (const season of SEASONS)
    for (const {outfit} of looksOf(season)) {
      for (const [slot, id] of Object.entries(outfit)) {
        const item = OUTFIT_ITEMS_BY_ID[id]
        assert.equal(item?.slot, slot, id)
        assert.ok(!item.npcOnly && !item.costume, id)
        if (id !== 'hat_none' && id !== 'bag_none') assert.ok(!owned.has(id), `${season}: ${id}`)
      }
      for (const slot of ['top', 'bottom', 'shoes'])
        assert.ok(FASHION_META[outfit[slot]], `${slot} ${outfit[slot]} 不是程序化在售款`)
    }
})

test('季节规则：短袖只在夏天，短裤 / 及膝裤 / 凉鞋只在夏天，外套季不出裙子', () => {
  for (const season of SEASONS)
    for (const {outfit} of looksOf(season)) {
      const top = TOP_CRAFT[outfit.top]
      assert.equal(top.sleeve === 'short', season === 'short', `${season}: ${outfit.top}`)
      if (season === 'short') assert.notEqual(top.layer, 'vest', outfit.top)
      const length = BOTTOM_CRAFT[outfit.bottom]?.length
      if (length === 'short' || length === 'knee') assert.equal(season, 'short', outfit.bottom)
      if (length === 'crop') assert.notEqual(season, 'outer', outfit.bottom)
      if (FEMALE_SKIRT[outfit.bottom]) assert.notEqual(season, 'outer', outfit.bottom)
      if (SHOE_CRAFT[outfit.shoes].kind === 'sandal') assert.equal(season, 'short', outfit.shoes)
    }
})

test('配色：上下装明暗拉开、不双鲜色、色相相近或对比；双彩色时鞋素色', () => {
  for (const season of SEASONS)
    for (const {outfit} of looksOf(season)) {
      const [t, b, s] = [hexOf(outfit.top), hexOf(outfit.bottom), hexOf(outfit.shoes)]
      assert.ok(streetPairOk(t, b), `${outfit.top} + ${outfit.bottom}`)
      assert.ok(streetShoeOk(t, b, s), `${outfit.top} + ${outfit.bottom} + ${outfit.shoes}`)
    }
  assert.equal(streetPairOk('#efeee8', '#e8e1d0'), false, '雪白配米白明暗太近')
  assert.equal(streetPairOk('#d0703b', '#21998c'), false, '柿橙配漓江青双鲜色')
  assert.equal(streetPairOk('#27334d', '#c4ae88'), true, '藏青配沙岩')
})

test('同季不重样，款式铺得开', () => {
  for (const season of SEASONS) {
    const looks = looksOf(season)
    assert.equal(
      new Set(looks.map(({outfit}) => `${outfit.top}|${outfit.bottom}|${outfit.shoes}`)).size,
      looks.length,
      season,
    )
    const distinct = slot => new Set(looks.map(({outfit}) => outfit[slot])).size
    assert.ok(distinct('top') >= 400, `${season} tops ${distinct('top')}`)
    assert.ok(distinct('bottom') >= 250, `${season} bottoms ${distinct('bottom')}`)
    assert.ok(distinct('shoes') >= 60, `${season} shoes ${distinct('shoes')}`)
    assert.ok(looks.filter(({outfit}) => outfit.top.startsWith('top_sj')).length >= 400, `${season} 市井线太少`)
  }
})

test('取套按册长取模，槽位映射与出场顺序无关', () => {
  const n = STREET_AGE_SHARE.young
  assert.deepEqual(streetLook('young', 'long', 7), streetLook('young', 'long', 7 + n))
  assert.deepEqual(streetLook('young', 'long', -1), streetLook('young', 'long', n - 1))
  const sample = Array.from({length: 50}, (_, index) => `actor_${17 + index * 79}`)
  const slots = sample.map(id => streetTemplateIndex(id, 28))
  assert.deepEqual(
    sample
      .toReversed()
      .map(id => streetTemplateIndex(id, 28))
      .reverse(),
    slots,
  )
  assert.ok(slots.every(slot => slot >= 0 && slot < 28))
  assert.ok(new Set(slots).size >= 20)
})
