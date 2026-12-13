import assert from 'node:assert/strict'
import test from 'node:test'
import {ITEM} from './layout.ts'
import {
  HEAT,
  cookSkewer,
  countOf,
  flip,
  freshSkewer,
  labelOf,
  makeOrder,
  priceOf,
  remarkOf,
  scorePlate,
  sideState,
  skewerScore,
  skewerState,
  slotHeat,
  stepHeat,
} from './sim.ts'

function rng(seed) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** 火力 1、槽正中，烤 sec 秒再翻面烤 sec 秒。 */
function grill(id, sec) {
  const s = freshSkewer(id)
  const mid = 5
  for (let t = 0; t < sec; t += 1 / 60) cookSkewer(s, 1, mid, 1 / 60)
  flip(s)
  for (let t = 0; t < sec; t += 1 / 60) cookSkewer(s, 1, mid, 1 / 60)
  return s
}

test('火候：一面一个 cookSeconds 左右刚好，久了焦，短了生', () => {
  for (const id of ['yangrou', 'jichi', 'jiucai']) {
    const c = ITEM[id].cookSeconds / slotHeat(5)
    assert.equal(skewerState(grill(id, c)), 'ok', id)
    assert.equal(skewerState(grill(id, c * 0.4)), 'raw', id)
    assert.equal(skewerState(grill(id, c * 1.9)), 'over', id)
    assert.equal(skewerState(grill(id, c * 2.6)), 'burnt', id)
  }
  assert.equal(sideState(1), 'ok')
  assert.ok(skewerScore(grill('yangrou', (ITEM.yangrou.cookSeconds * 1.2) / slotHeat(5))) > 0.95)
})

test('炭火：扇了升温、不扇回落，不越界；槽中间比两头旺', () => {
  let h = 1
  for (let i = 0; i < 120; i++) h = stepHeat(h, 1, 1 / 60)
  assert.ok(h > 1.5 - 0.7 && h <= HEAT.max)
  for (let i = 0; i < 60 * 60; i++) h = stepHeat(h, 0, 1 / 60)
  assert.ok(Math.abs(h - HEAT.rest) < 0.06, String(h))
  assert.ok(slotHeat(5) > slotHeat(0) && slotHeat(5) > slotHeat(10))
})

test('点单：同种子同单，2–3 样以内，价格对得上，话 ≤16 字', () => {
  assert.deepEqual(
    makeOrder({rng: rng(3), hour: 22, rain: false, rep: 0.4}),
    makeOrder({rng: rng(3), hour: 22, rain: false, rep: 0.4}),
  )
  for (let s = 1; s < 400; s++) {
    const o = makeOrder({rng: rng(s), hour: s % 24, rain: false, rep: (s % 10) / 10})
    assert.ok(o.label.length <= 16, o.label)
    assert.equal(o.price, priceOf(o.spec))
    assert.ok(o.spec.items.length >= 1 && o.spec.items.length <= 3)
    assert.ok(countOf(o.spec) >= 1 && countOf(o.spec) <= 9)
    assert.equal(new Set(o.spec.items.map(i => i.id)).size, o.spec.items.length)
  }
  assert.equal(
    labelOf({
      items: [
        {id: 'yangrou', n: 3},
        {id: 'jichi', n: 2},
      ],
      spice: 1,
      cumin: false,
    }),
    '3羊肉2鸡翅，微辣，不要孜然',
  )
})

test('打分：照单烤好满分；缺串、焦、撒了不要的孜然都扣', () => {
  const spec = {
    items: [
      {id: 'yangrou', n: 3},
      {id: 'jichi', n: 1},
    ],
    spice: 2,
    cumin: true,
  }
  const good = id => {
    const s = grill(id, ITEM[id].cookSeconds / slotHeat(5))
    s.chili = 2
    s.cumin = 1
    return s
  }
  const plate = [good('yangrou'), good('yangrou'), good('yangrou'), good('jichi'), good('jiucai')]
  const full = scorePlate(spec, plate)
  assert.ok(full.quality > 0.95)
  assert.equal(full.picked.length, 4)
  assert.ok(!full.picked.includes(4))
  assert.equal(remarkOf(full), '香！再来十串')

  const short = scorePlate(spec, plate.slice(1))
  assert.equal(short.misses[0], 'missing')
  assert.ok(short.quality < full.quality)

  const burnt = plate.slice()
  burnt[0] = grill('yangrou', 30)
  assert.ok(scorePlate(spec, burnt).misses.includes('burnt'))

  const noCumin = {...spec, cumin: false}
  const sc = scorePlate(noCumin, plate)
  assert.equal(sc.misses[0], 'cumin')
  assert.equal(remarkOf(sc), '说了不要孜然')
  assert.equal(scorePlate(spec, []).quality, 0)
})
