// 摆摊客流与结算纯逻辑单测（docs/stall.md）：傍晚加成、间隔上下限、耐心、星级小费、口碑、钱箱结算额度。
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  auraOdds,
  auraReach,
  BOX_EVERY_MS,
  beijingDay,
  EVENING,
  flowScore,
  GAP_MAX_S,
  GAP_MIN_S,
  hourlyAt,
  meanGap,
  NIGHT_MARKET,
  nextGap,
  passGap,
  PATIENCE_GRACE_S,
  patienceFor,
  repAfter,
  SETTLE,
  serveOutcome,
  settleAmount,
} from './flow.ts'

const base = {heat: 1, tide: 1, rain: false, rep: 0.5, zoneId: null}

test('傍晚晚上客多：同样地段 19 点比 10 点旺，17–22 点有 1.35 加成', () => {
  const day = flowScore({...base, hour: 10})
  const eve = flowScore({...base, hour: 19})
  assert.ok(eve > day * 2, `${eve} vs ${day}`)
  const before = flowScore({...base, hour: 16.99})
  const after = flowScore({...base, hour: 17})
  assert.ok(after / before > 1.3 && after / before < 1.4)
  assert.equal(EVENING.mul, 1.35)
})

test('人流热度、口碑、摊种偏好都按倍率进分', () => {
  const s = flowScore({...base, hour: 12})
  assert.ok(Math.abs(flowScore({...base, hour: 12, heat: 2}) / s - 2) < 1e-9)
  assert.ok(flowScore({...base, hour: 12, rep: 1}) > s)
  assert.ok(flowScore({...base, hour: 12, rep: 0}) < s)
  const zoned = flowScore({...base, hour: 12, zoneId: 'z1', demand: {zones: {z1: 1.5}}})
  assert.ok(Math.abs(zoned / s - 1.5) < 1e-9)
  const wet = flowScore({...base, hour: 12, rain: true, demand: {rain: 1.4}})
  assert.ok(Math.abs(wet / s - 1.4) < 1e-9)
  assert.ok(flowScore({...base, hour: 12, aura: {radius: 14, lure: 0.4, repel: 0}}) > s)
})

test('味浓度缩放招客倍率：没给浓度和浓度 1 一样，浓度 0 等于没味，越浓越旺', () => {
  const s = flowScore({...base, hour: 19})
  const aura = {radius: 14, lure: 0.35, repel: 0.3}
  const plain = flowScore({...base, hour: 19, aura})
  assert.equal(flowScore({...base, hour: 19, aura, auraLevel: 1}), plain)
  assert.ok(Math.abs(plain / s - (1 + 0.35 - 0.15)) < 1e-9)
  assert.equal(flowScore({...base, hour: 19, aura, auraLevel: 0}), s)
  const low = flowScore({...base, hour: 19, aura, auraLevel: 0.35})
  assert.ok(low > s && low < plain, `${s} < ${low} < ${plain}`)
  // 越界、NaN 不炸
  assert.equal(flowScore({...base, hour: 19, aura, auraLevel: 7}), plain)
  assert.equal(flowScore({...base, hour: 19, aura, auraLevel: Number.NaN}), plain)
  // 没 aura 的摊种（酸嘢）给不给浓度都不变
  assert.equal(flowScore({...base, hour: 19, auraLevel: 0.2}), s)
})

test('过路人闻味：越浓闻得越远、反应的人越多；螺蛳粉两头都有人，烧烤几乎没人嫌', () => {
  const lsf = {radius: 14, lure: 0.35, repel: 0.3}
  const bbq = {radius: 16, lure: 0.4, repel: 0.05}
  assert.ok(Math.abs(auraReach(lsf, 0) - 14 * 0.35) < 1e-9)
  assert.ok(Math.abs(auraReach(lsf, 1) - 14 * 0.7) < 1e-9)
  assert.ok(auraReach(lsf, 0.8) > auraReach(lsf, 0.35))
  assert.equal(auraReach(lsf, Number.NaN), auraReach(lsf, 0))
  const calm = auraOdds(lsf, 0.35)
  const stir = auraOdds(lsf, 1)
  assert.ok(stir.repel > calm.repel && stir.lure > calm.lure)
  assert.ok(calm.repel > 0.25 && calm.lure > 0.3 && calm.repel + calm.lure < 0.8, JSON.stringify(calm))
  for (const lv of [0, 0.5, 1, 9]) {
    const o = auraOdds(bbq, lv)
    assert.ok(o.lure <= 0.6 && o.repel <= 0.6 && o.repel < o.lure / 5, JSON.stringify(o))
  }
  assert.deepEqual(auraOdds({radius: 10, lure: 0, repel: 0}, 1), {repel: 0, lure: 0})
})

test('过路人间隔：分数 1 时 14 s，越旺越密，4–20 s', () => {
  assert.equal(passGap(1), 14)
  assert.ok(passGap(4) < passGap(1))
  assert.equal(passGap(100), 4)
  assert.equal(passGap(0), 20)
  assert.equal(passGap(Number.NaN), 14)
})

test('来客间隔有上下限，分数越高越密', () => {
  assert.equal(meanGap(0), GAP_MAX_S)
  assert.equal(meanGap(100), GAP_MIN_S)
  assert.ok(meanGap(2) < meanGap(1))
  for (const u of [0, 0.3, 0.7, 0.999, 1]) {
    const g = nextGap(1, u)
    assert.ok(g >= meanGap(1) * 0.35 - 1e-9 && g <= meanGap(1) * 2.5 + 1e-9)
  }
})

test('整点曲线插值', () => {
  assert.equal(hourlyAt(NIGHT_MARKET, 12), NIGHT_MARKET[12])
  const mid = hourlyAt(NIGHT_MARKET, 23.5)
  assert.ok(Math.abs(mid - (NIGHT_MARKET[23] + NIGHT_MARKET[0]) / 2) < 1e-9)
  assert.equal(hourlyAt([1, 2], 5), 1)
})

test('耐心 = 做单时长 × 4.4 + 24，乘摊种系数；见底后再催 10 s 才走', () => {
  assert.equal(patienceFor(10), 68)
  assert.equal(patienceFor(10, 0.5), 34)
  assert.equal(PATIENCE_GRACE_S, 10)
})

test('交付：做得好给小费，等太久扣一星，按实称收钱', () => {
  assert.deepEqual(serveOutcome(12, {quality: 1}, 0.2), {paid: 12, tip: 2, stars: 5})
  assert.deepEqual(serveOutcome(12, {quality: 0.5}, 0.2), {paid: 12, tip: 0, stars: 3})
  assert.deepEqual(serveOutcome(12, {quality: 1}, 0.9), {paid: 12, tip: 2, stars: 4})
  assert.equal(serveOutcome(12, {quality: 0, charge: 13}, 0).paid, 13)
  assert.equal(serveOutcome(12, {quality: 0}, 0).stars, 1)
})

test('口碑：好评涨、差评跌、走单跌得多，夹在 0.05–1', () => {
  assert.ok(repAfter(0.5, 5) > 0.5)
  assert.ok(repAfter(0.5, 1) < 0.5)
  assert.ok(0.5 - repAfter(0.5, 'walkout') > 0.5 - repAfter(0.5, 2))
  assert.equal(repAfter(1, 5), 1)
  assert.equal(repAfter(0.05, 'walkout'), 0.05)
})

test('钱箱结算：间隔 30 s、单笔 800、每天 6000', () => {
  const now = Date.UTC(2026, 11, 11, 12)
  const day = beijingDay(now)
  assert.deepEqual(settleAmount({pending: 0, paidAt: 0, paidDay: 0, paidToday: 0}, now), {amount: 0, capped: false})
  assert.equal(settleAmount({pending: 50, paidAt: now - 10_000, paidDay: day, paidToday: 0}, now).amount, 0)
  assert.equal(settleAmount({pending: 50, paidAt: now - SETTLE.minGapMs, paidDay: day, paidToday: 0}, now).amount, 50)
  assert.equal(settleAmount({pending: 2000, paidAt: 0, paidDay: day, paidToday: 0}, now).amount, 800)
  assert.deepEqual(settleAmount({pending: 300, paidAt: 0, paidDay: day, paidToday: 5900}, now), {
    amount: 100,
    capped: true,
  })
  // 跨天清零
  assert.equal(settleAmount({pending: 300, paidAt: 0, paidDay: day - 1, paidToday: 6000}, now).amount, 300)
  assert.equal(BOX_EVERY_MS, 180_000)
})
