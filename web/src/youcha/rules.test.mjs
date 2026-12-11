// 金龍寨打油茶纯逻辑单测：node --import tsx --test web/src/youcha/rules.test.mjs（随 npm run test:unit）
import assert from 'node:assert/strict'
import {test} from 'node:test'
import {REWARD_RULES} from '../../../lib/economy.ts'
import {
  BOIL_NEED,
  POUND_BEATS,
  POUND_INTERVAL,
  POUND_LEAD,
  PRICE_BABA,
  PRICE_BOWL,
  ROAST_WINDOW,
  addFuel,
  addTopping,
  arrivalsPerMinute,
  boilScore,
  makeOrder,
  missingToppings,
  newBoil,
  newPound,
  newRoast,
  newStrain,
  newTop,
  nextArrivalGap,
  payFor,
  poundScore,
  pressPound,
  quality,
  refillOdds,
  releasePound,
  releaseRoast,
  releaseStrain,
  roastScore,
  stepBoil,
  stepPound,
  stepRoast,
  stepStrain,
  stopWater,
  strainScore,
  topScore,
  waterTarget,
} from './rules.ts'
import {YOUCHA_REF_ID, YOUCHA_RULE, beijingDay, createTill} from './till.ts'

const seeded = seed => () => {
  seed = (seed * 1664525 + 1013904223) >>> 0
  return seed / 4294967296
}
const DT = 1 / 60

test('出单：1–3 碗、至少一样料、忌口不和要的料重叠', () => {
  const rng = seeded(7)
  for (let i = 0; i < 400; i++) {
    const o = makeOrder(i, rng)
    assert.ok(o.bowls >= 1 && o.bowls <= 3)
    assert.ok(o.want.length >= 1)
    if (o.avoid) assert.ok(!o.want.includes(o.avoid))
  }
})

test('炒：翻着炒进香区松手收锅，分高', () => {
  const s = newRoast()
  while (s.done < (ROAST_WINDOW[0] + ROAST_WINDOW[1]) / 2) stepRoast(s, DT, true, 0.8)
  assert.equal(releaseRoast(s), true)
  assert.ok(roastScore(s) > 0.9, `score ${roastScore(s)}`)
})

test('炒：光按不翻会糊；没到火候松手不收锅', () => {
  const early = newRoast()
  for (let i = 0; i < 60; i++) stepRoast(early, DT, true, 0.8)
  assert.equal(releaseRoast(early), false)
  const s = newRoast()
  for (let i = 0; i < 60 * 6 && !s.over; i++) stepRoast(s, DT, true, 0)
  assert.equal(s.burnt, true)
  assert.ok(roastScore(s) < 0.2)
})

test('捶：每拍点准满分，重锤要蓄力', () => {
  const s = newPound()
  for (let i = 0; i < POUND_BEATS; i++) {
    const beat = s.beats[i]
    if (beat.heavy) {
      while (s.t < beat.at - 0.3) stepPound(s, DT)
      assert.equal(pressPound(s).struck, false)
      while (s.t < beat.at) stepPound(s, DT)
      const r = releasePound(s)
      assert.equal(r.struck, true)
      assert.equal(r.heavy, true)
    } else {
      while (s.t < beat.at) stepPound(s, DT)
      assert.equal(pressPound(s).struck, true)
    }
  }
  for (let i = 0; i < 30; i++) stepPound(s, DT)
  assert.equal(s.over, true)
  assert.ok(poundScore(s) > 0.9, `score ${poundScore(s)}`)
  assert.equal(s.bestCombo, POUND_BEATS)
})

test('捶：一下不点全 miss，分为 0', () => {
  const s = newPound()
  for (let t = 0; t < POUND_LEAD + POUND_BEATS * POUND_INTERVAL + 1; t += DT) stepPound(s, DT)
  assert.equal(s.over, true)
  assert.equal(poundScore(s), 0)
})

test('煮：水倒到线、守火够时长，分高；狂加柴溢锅扣分', () => {
  const o = {id: 1, bowls: 2, strength: 'normal', want: ['mihua'], avoid: null, baba: false}
  const target = waterTarget(o)
  const s = newBoil()
  s.pouring = true
  while (s.water < target) stepBoil(s, DT, target)
  stopWater(s, target)
  assert.equal(s.waterDone, true)
  while (!s.over) {
    if (s.temp < 0.82 && s.fuel < 0.62) addFuel(s)
    stepBoil(s, DT, target)
  }
  assert.ok(s.held >= BOIL_NEED)
  assert.ok(boilScore(s, target) > 0.85, `score ${boilScore(s, target)}`)

  const hot = newBoil()
  hot.water = target
  hot.waterDone = true
  while (!hot.over) {
    addFuel(hot)
    stepBoil(hot, DT, target)
  }
  assert.ok(hot.overflow > 1)
  assert.ok(boilScore(hot, target) < boilScore(s, target))
})

test('煮：浓的少放水、淡的多放', () => {
  const base = {id: 1, bowls: 2, want: ['mihua'], avoid: null, baba: false}
  assert.ok(waterTarget({...base, strength: 'strong'}) < waterTarget({...base, strength: 'normal'}))
  assert.ok(waterTarget({...base, strength: 'light'}) > waterTarget({...base, strength: 'normal'}))
})

test('滤：倒到线松手换碗，倒过头算洒', () => {
  const s = newStrain(2, 4)
  while (s.fills[0] < 0.92) stepStrain(s, DT, 0.6)
  assert.equal(releaseStrain(s), true)
  assert.equal(s.current, 1)
  let spill = null
  while (!spill) spill = stepStrain(s, DT, 1)
  assert.equal(spill, 'spill')
  assert.equal(s.over, true)
  assert.ok(strainScore(s) > 0.5 && strainScore(s) < 0.7)
  assert.ok(s.pot < 4 - 1.9)
})

test('滤：锅里的茶不够，剩下的碗只能是空的', () => {
  const s = newStrain(3, 1.2)
  for (let i = 0; i < 600 && !s.over; i++) {
    stepStrain(s, DT, 0.6)
    if (s.fills[s.current] >= 0.9) releaseStrain(s)
  }
  assert.equal(s.over, true)
  assert.ok(strainScore(s) < 0.6)
})

test('配：按单加满分；放了忌口重扣', () => {
  const o = {id: 1, bowls: 1, strength: 'normal', want: ['mihua', 'peanut'], avoid: 'cilantro', baba: true}
  const s = newTop()
  assert.equal(addTopping(s, o, 'mihua'), 'ok')
  assert.equal(addTopping(s, o, 'mihua'), 'again')
  assert.deepEqual(missingToppings(s, o), ['peanut', 'baba'])
  addTopping(s, o, 'peanut')
  addTopping(s, o, 'baba')
  assert.equal(topScore(s, o), 1)
  assert.equal(addTopping(s, o, 'cilantro'), 'avoid')
  assert.ok(topScore(s, o) <= 0.4)
})

test('算钱：碗数 × 价 + 粑粑；做得好有打赏，做砸打折无赏', () => {
  const o = {id: 1, bowls: 3, strength: 'normal', want: ['mihua'], avoid: null, baba: true}
  const great = payFor(o, 1, 1)
  assert.equal(great.base, 3 * PRICE_BOWL + PRICE_BABA)
  assert.ok(great.tip > 0)
  const bad = payFor(o, 0.2, 1)
  assert.ok(bad.base < great.base)
  assert.equal(bad.tip, 0)
  assert.ok(payFor(o, 1, 0.1).tip < great.tip)
  assert.equal(quality({roast: 1, pound: 1, boil: 1, strain: 1, top: 1}), 1)
  assert.equal(refillOdds(3, 'great'), 0)
  assert.ok(refillOdds(0, 'great') > refillOdds(0, 'meh'))
})

test('一单最多能收多少，压在服务端单笔上限内', () => {
  const o = {id: 1, bowls: 3, strength: 'normal', want: ['mihua'], avoid: null, baba: true}
  const {base, tip} = payFor(o, 1, 1)
  assert.ok(base + tip <= YOUCHA_RULE.maxPerTx)
})

test('客流：傍晚比下午多，夜里少；间隔在 4–90 秒', () => {
  assert.ok(arrivalsPerMinute(19, 1.6, 1.2) > arrivalsPerMinute(15, 1.4, 1.2))
  assert.ok(arrivalsPerMinute(3, 0.2, 1.2) < arrivalsPerMinute(19, 1.6, 1.2))
  const rng = seeded(3)
  for (let i = 0; i < 200; i++) {
    const g = nextArrivalGap(arrivalsPerMinute(19, 1.6, 1.2), rng)
    assert.ok(g >= 4 && g <= 90)
  }
})

test('钱匣规则与 lib/economy.ts 登记一致', () => {
  const rule = REWARD_RULES[`mission_errand:${YOUCHA_REF_ID}`]
  assert.ok(rule, '没登记 REWARD_RULES')
  assert.equal(rule.maxPerTx, YOUCHA_RULE.maxPerTx)
  assert.equal(rule.maxPerDay, YOUCHA_RULE.maxPerDay)
  assert.equal(rule.minGapMs, YOUCHA_RULE.minGapMs)
})

test('钱匣：隔够间隔才入一笔、单笔封顶、日上限封顶', () => {
  let t = Date.UTC(2026, 11, 11, 10)
  const mem = new Map()
  const store = {getItem: k => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v)}
  const got = []
  const till = createTill({
    credit: (amount, key) => {
      got.push([amount, key])
      return {ok: true, credited: amount}
    },
    store,
    now: () => t,
  })
  till.add(40)
  assert.equal(till.flush(), 40)
  till.add(500)
  assert.equal(till.flush(), 0)
  assert.ok(till.waitMs() > 0)
  t += YOUCHA_RULE.minGapMs
  assert.equal(till.flush(), YOUCHA_RULE.maxPerTx)
  assert.equal(till.pending, 500 - YOUCHA_RULE.maxPerTx)
  assert.notEqual(got[0][1], got[1][1])
  // 打满今天
  for (let i = 0; i < 40; i++) {
    t += YOUCHA_RULE.minGapMs
    till.add(300)
    till.flush()
  }
  assert.equal(till.roomToday(), 0)
  const sum = got.reduce((a, [v]) => a + v, 0)
  assert.equal(sum, YOUCHA_RULE.maxPerDay)
  // 过了北京时间零点，额度回来
  const before = beijingDay(t)
  t += 24 * 3600_000
  assert.notEqual(beijingDay(t), before)
  assert.equal(till.roomToday(), YOUCHA_RULE.maxPerDay)
})
