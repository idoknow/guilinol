import assert from 'node:assert/strict'
import test from 'node:test'
import {TOPPINGS} from './layout.ts'
import {
  COOK_IDEAL,
  cookState,
  emptyBowl,
  labelOf,
  makeOrder,
  noodleDoneness,
  priceOf,
  remarkOf,
  scoreBowl,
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

/** 照单做一碗：粉刚好、汤九分、料按单、辣油按辣度。 */
function perfect(spec) {
  const b = emptyBowl()
  b.noodles = 1
  b.soup = 0.92
  for (const t of TOPPINGS) b.toppings[t] = spec.want[t]
  b.chili = spec.spice
  return b
}

test('烫粉：6.5 s 刚好，太短夹生，太久烂', () => {
  assert.equal(cookState(noodleDoneness(COOK_IDEAL)), 'ok')
  assert.equal(cookState(noodleDoneness(3)), 'raw')
  assert.equal(cookState(noodleDoneness(16)), 'soft')
  assert.equal(cookState(noodleDoneness(7.5)), 'ok')
  assert.equal(cookState(noodleDoneness(13)), 'ok')
  assert.equal(cookState(noodleDoneness(7.9)), 'ok')
})

test('点单：同一个种子出同一单，价格和要求对得上，话不超过 16 字', () => {
  const a = makeOrder({rng: rng(7), hour: 21, rain: false, rep: 0.5})
  const b = makeOrder({rng: rng(7), hour: 21, rain: false, rep: 0.5})
  assert.deepEqual(a, b)
  for (let s = 1; s < 400; s++) {
    const o = makeOrder({rng: rng(s), hour: s % 24, rain: s % 5 === 0, rep: (s % 10) / 10})
    assert.ok(o.label.length <= 16, o.label)
    assert.equal(o.price, priceOf(o.spec))
    assert.ok(o.price >= 13 && o.price <= 20)
    assert.ok(o.makeSeconds >= 20)
    assert.equal(labelOf(o.spec, []).length > 0, true)
  }
})

test('打分：照单做满分，说了不要的放了扣得最狠', () => {
  for (let s = 1; s < 60; s++) {
    const o = makeOrder({rng: rng(s), hour: 20, rain: false, rep: 0.5})
    const sc = scoreBowl(o.spec, perfect(o.spec))
    assert.equal(sc.quality, 1)
    assert.deepEqual(sc.misses, [])
    assert.equal(remarkOf(sc), '就是这个味！')
  }
  const spec = {spice: 1, want: {suansun: 1, fuzhu: 1, huasheng: 1, muer: 1, qingcai: 1, cong: 0}}
  const b = perfect(spec)
  b.toppings.cong = 1
  b.noodles = 0.5
  const sc = scoreBowl(spec, b)
  assert.equal(sc.misses[0], 'no_cong')
  assert.ok(sc.quality < 0.85)
  assert.equal(remarkOf(sc), '说了不要葱花的')
})

test('打分：没粉零分，汤少、辣过头都扣', () => {
  const spec = {spice: 0, want: {suansun: 1, fuzhu: 1, huasheng: 1, muer: 1, qingcai: 1, cong: 1}}
  assert.equal(scoreBowl(spec, emptyBowl()).quality, 0)
  const b = perfect(spec)
  b.soup = 0.4
  b.chili = 3
  const sc = scoreBowl(spec, b)
  assert.ok(sc.misses.includes('thin'))
  assert.ok(sc.misses.includes('too_hot'))
  assert.ok(sc.quality < 0.8)
  assert.equal(remarkOf(sc), '辣死了！')
})
