// 酸嘢摊纯逻辑单测（docs/stall.md「酸嘢摊」）：价格、订单字段、打分、少称按实称收钱。
import assert from 'node:assert/strict'
import test from 'node:test'
import {EXACT, FRUITS, makeOrder, pourRate, priceOf, SEASONS, scoreServe, seasonWords, WEIGHTS} from './sim.ts'

const seq = values => {
  let i = 0
  return () => values[i++ % values.length]
}

test('按斤卖：三两 ¥4、半斤 ¥6、一斤 ¥12', () => {
  assert.deepEqual(
    WEIGHTS.map(w => priceOf(w.grams)),
    [4, 6, 12],
  )
  assert.equal(priceOf(10), 1)
})

test('订单：1–2 样果、至少一种粉、三档斤两之一，标签不超 16 字', () => {
  let rng = 0.137
  const next = () => {
    rng = ((rng * 9301 + 49297) % 233280) / 233280
    return rng
  }
  for (let i = 0; i < 400; i++) {
    const o = makeOrder({rng: next, hour: 19, rain: false, rep: 0.5})
    assert.ok(o.spec.fruits.length >= 1 && o.spec.fruits.length <= 2)
    assert.equal(new Set(o.spec.fruits).size, o.spec.fruits.length)
    assert.ok(o.spec.fruits.every(f => FRUITS.some(x => x.id === f)))
    assert.ok(o.spec.season.length >= 1 && o.spec.season.every(s => SEASONS.some(x => x.id === s)))
    assert.ok(WEIGHTS.some(w => w.grams === o.spec.grams))
    assert.equal(o.price, priceOf(o.spec.grams))
    assert.ok(o.label.length <= 16, o.label)
    assert.ok(o.makeSeconds > 8 && o.makeSeconds < 30)
  }
})

test('同一串随机数出同一单（可回放）', () => {
  const a = makeOrder({rng: seq([0.1, 0.9, 0.4, 0.3]), hour: 20, rain: false, rep: 0.5})
  const b = makeOrder({rng: seq([0.1, 0.9, 0.4, 0.3]), hour: 20, rain: false, rep: 0.5})
  assert.deepEqual(a, b)
})

test('粉的说法', () => {
  assert.equal(seasonWords(['chili', 'salt']), '辣椒盐')
  assert.equal(seasonWords(['plum']), '酸梅粉')
  assert.equal(seasonWords(['salt']), '只放盐')
})

const spec = {fruits: ['qingmang'], season: ['chili', 'salt'], grams: 250}
const made = over => ({fruits: ['qingmang'], season: ['chili', 'salt'], shake: 1, grams: 250, ...over})

test('±5% 内算刚好：满分（底座据此给小费），照单价收', () => {
  for (const g of [250, 250 * (1 + EXACT), 250 * (1 - EXACT)]) {
    const s = scoreServe(spec, made({grams: g}))
    assert.equal(s.exact, true)
    assert.equal(s.quality, 1)
    assert.equal(s.charge, 6)
  }
})

test('少称了按实称收，多称了照单价收', () => {
  const under = scoreServe(spec, made({grams: 160}))
  assert.equal(under.exact, false)
  assert.equal(under.charge, 4)
  assert.ok(under.quality < 0.9)
  const over = scoreServe(spec, made({grams: 300}))
  assert.equal(over.charge, 6)
  assert.ok(over.quality < 0.9)
})

test('拿错果、粉不对、没摇匀都扣分', () => {
  const base = scoreServe(spec, made()).quality
  assert.ok(scoreServe(spec, made({fruits: ['boluo']})).quality <= base - 0.35)
  assert.ok(scoreServe(spec, made({season: ['chili']})).quality <= base - 0.2)
  assert.ok(scoreServe(spec, made({season: ['chili', 'salt', 'plum']})).quality < base)
  assert.ok(scoreServe(spec, made({shake: 0.5})).quality < 0.9)
  assert.equal(scoreServe(spec, made({fruits: ['boluo']})).remark, '我要的不是这个啊')
})

test('坏输入不出 NaN', () => {
  const s = scoreServe(spec, made({grams: Number.NaN, shake: Number.NaN}))
  assert.ok(Number.isFinite(s.quality) && Number.isFinite(s.charge))
})

test('倒秤：按得越久越快，离斤两越近越慢，到了只剩 24 克/秒', () => {
  assert.equal(pourRate(0), 25)
  assert.equal(pourRate(1.5), 150)
  assert.equal(pourRate(9), 150)
  assert.ok(pourRate(0.75) > 25 && pourRate(0.75) < 150)
  assert.equal(pourRate(1.5, 200), 150)
  assert.equal(pourRate(1.5, 10), 40)
  assert.equal(pourRate(1.5, 0), 24)
  assert.equal(pourRate(1.5, -30), 24)
  // 点一下（0.11 s）只下去几克
  assert.ok(pourRate(0.11, 5) * 0.11 < 4)
})
