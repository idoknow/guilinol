// IDOK-644 旋转木马「御马图鉴」L0 单测：图鉴数据 / 祈愿扣券与硬保底 / 重复返券觉醒 / 盛典 / 结算倍率 / 持久化容错 / 成就去重。
import assert from 'node:assert/strict'
import test from 'node:test'
import { createLocalLink } from '../../play/glol-link.ts'
import {
  DUP_REFUND,
  PITY_SR,
  PITY_SSR,
  PRICES,
  STABLES_STORAGE_KEY,
  STEEDS,
  createCarouselStables,
  steedById,
} from './stables.ts'

const TODAY = Math.floor(Date.now() / 86400000)

function memStorage(seed = {}) {
  const m = new Map(Object.entries(seed))
  return {
    getItem: k => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => void m.set(k, String(v)),
    removeItem: k => void m.delete(k),
  }
}

const own = (extra = {}) => ({ rides: 0, bestScore: 0, gilded: false, obtainedAt: 0, ...extra })

function seedState(partial = {}) {
  return { [STABLES_STORAGE_KEY]: JSON.stringify(partial) }
}

function setup({ tickets = 100, rng = () => 0, seed = {}, storage } = {}) {
  const store = storage === undefined ? memStorage(seed) : storage
  const link = createLocalLink(store)
  if (tickets > 0) link.grantTickets(tickets, 'test:grant')
  const st = createCarouselStables(link, store, rng)
  return { st, link, store }
}

/** 定值序列 rng：超出序列后重复最后一个值（每抽恰好消耗 2 次：稀有度 + 选驹）。 */
function seq(...vals) {
  let i = 0
  return () => vals[Math.min(i++, vals.length - 1)]
}

test('图鉴：9 匹神驹、2R/3SR/2SSR/2UR、字段完整且克制', () => {
  assert.equal(STEEDS.length, 9)
  assert.equal(new Set(STEEDS.map(s => s.id)).size, 9)
  const byRarity = { R: 0, SR: 0, SSR: 0, UR: 0 }
  for (const s of STEEDS) {
    byRarity[s.rarity]++
    assert.equal(s.title.length, 4, `${s.id} 雅号非 4 字`)
    assert.ok(s.fortune.length <= 12, `${s.id} 签诗超 12 字`)
    assert.ok(Number.isInteger(s.bodyHex) && Number.isInteger(s.accentHex) && Number.isInteger(s.trailHex))
    assert.ok(s.bonusMult >= 1 && s.bonusMult <= 2)
    assert.equal(steedById(s.id), s)
  }
  assert.deepEqual(byRarity, { R: 2, SR: 3, SSR: 2, UR: 2 })
  assert.equal(STEEDS[0].id, 'snow-steed')
  assert.equal(steedById('gilded-pegasus').hasWings, true)
  assert.equal(steedById('peacock-deer').hasAntlers, true)
  assert.equal(steedById('nine-color-deer').hasHalo, true)
  assert.equal(steedById('guilin-dragon').hasWings, true)
  assert.equal(steedById('guilin-dragon').hasHalo, true)
  assert.equal(steedById('guilin-dragon').bonusMult, 1.7)
  assert.equal(steedById('不存在的驹'), null)
})

test('初始：雪影白驹免费在厩、默认上马、快照 1/9、默认明信片', () => {
  const { st } = setup()
  const s = st.getSnapshot()
  assert.equal(s.balance, 100)
  assert.equal(s.ownedCount, 1)
  assert.equal(s.totalSteeds, 9)
  assert.ok(s.owned['snow-steed'])
  assert.equal(s.equipped, 'snow-steed')
  assert.equal(s.trialSteed, null)
  assert.equal(s.totalPulls, 0)
  assert.equal(s.streak, 0)
  assert.equal(s.bestGrade, 'NONE')
  assert.ok(s.postcardsUnlocked.includes('classic') && s.postcardsUnlocked.includes('film2005'))
  const a = st.activeSteed()
  assert.equal(a.def.id, 'snow-steed')
  assert.equal(a.gilded, false)
  assert.equal(a.isTrial, false)
  // 快照是拷贝：改快照不回写状态
  s.owned['snow-steed'].rides = 99
  assert.equal(st.getSnapshot().owned['snow-steed'].rides, 0)
})

test('equip：仅限已拥有', () => {
  const { st } = setup()
  assert.equal(st.equip('jade-steed'), false)
  assert.equal(st.getSnapshot().equipped, 'snow-steed')
  const { st: st2 } = setup({ seed: seedState({ owned: { 'snow-steed': own(), 'jade-steed': own() } }) })
  assert.equal(st2.equip('jade-steed'), true)
  assert.equal(st2.getSnapshot().equipped, 'jade-steed')
  assert.equal(st2.activeSteed().def.id, 'jade-steed')
})

test('祈愿：单抽扣 5、三连扣 13、优先未拥有', () => {
  const { st, link } = setup()
  const r1 = st.wish(1)
  assert.equal(r1.ok, true)
  assert.equal(r1.spent, PRICES.WISH_SINGLE)
  assert.equal(r1.results.length, 1)
  // rng 恒 0 → R 池；雪影已拥有 → 优先未拥有的碧玉青骢
  assert.equal(r1.results[0].id, 'jade-steed')
  assert.equal(r1.results[0].isNew, true)
  assert.equal(r1.results[0].refund, 0)
  assert.equal(r1.balance, 95)
  assert.equal(link.balance(), 95)
  const s1 = st.getSnapshot()
  assert.equal(s1.totalPulls, 1)
  assert.equal(s1.pitySr, 1)
  assert.equal(s1.pitySsr, 1)
  assert.equal(s1.ownedCount, 2)

  const { st: st3 } = setup()
  const r3 = st3.wish(3)
  assert.equal(r3.ok, true)
  assert.equal(r3.spent, PRICES.WISH_TRIPLE)
  assert.equal(r3.results.length, 3)
  assert.equal(r3.balance, 100 - 13 + r3.results.reduce((a, r) => a + r.refund, 0))
  assert.equal(st3.getSnapshot().totalPulls, 3)
})

test('祈愿：余额不足不扣券、不推进保底', () => {
  const { st, link } = setup({ tickets: 4 })
  const r = st.wish(1)
  assert.deepEqual(r, { ok: false, reason: 'insufficient_tickets', need: 5, balance: 4 })
  assert.equal(link.balance(), 4)
  assert.equal(st.getSnapshot().totalPulls, 0)
  const { st: st3 } = setup({ tickets: 12 })
  const r3 = st3.wish(3)
  assert.equal(r3.ok, false)
  assert.equal(r3.need, 13)
  assert.equal(st3.getSnapshot().totalPulls, 0)
  assert.equal(st3.getSnapshot().balance, 12)
})

test('硬保底：第 5 抽必出 SR+（恒 R 运气下）', () => {
  const { st } = setup({ tickets: 100 })
  const rs = []
  for (let i = 0; i < PITY_SR; i++) {
    const r = st.wish(1)
    assert.equal(r.ok, true)
    rs.push(r.results[0])
  }
  for (let i = 0; i < 4; i++) assert.equal(rs[i].rarity, 'R')
  assert.equal(st.getSnapshot().pitySr, 0)
  assert.notEqual(rs[4].rarity, 'R')
  assert.equal(rs[4].viaPity, true)
  assert.equal(rs[4].rarity, 'SR') // rng 0 在 SR+ 保底池落在 SR 段
})

test('硬保底：第 10 抽必出 SSR/UR，UR 在保底池占 35%', () => {
  const { st } = setup({ tickets: 200 })
  const rs = []
  for (let i = 0; i < PITY_SSR; i++) rs.push(st.wish(1).results[0])
  assert.ok(rs[9].rarity === 'SSR' || rs[9].rarity === 'UR')
  assert.equal(rs[9].viaPity, true)
  assert.equal(st.getSnapshot().pitySsr, 0)
  // 边界：第 10 抽首个 roll（序列第 18 位）0.34 → UR、0.36 → SSR
  for (const [v, want] of [[0.34, 'UR'], [0.36, 'SSR']]) {
    const vals = [...Array(18).fill(0), v, 0]
    const { st: sx } = setup({ tickets: 200, rng: seq(...vals) })
    let last = null
    for (let i = 0; i < PITY_SSR; i++) last = sx.wish(1).results[0]
    assert.equal(last.rarity, want)
    assert.equal(last.viaPity, true)
  }
})

test('重复神驹：返券补偿 + 等效骑乘推进觉醒', () => {
  const seed = seedState({ owned: { 'snow-steed': own({ rides: 2 }), 'jade-steed': own() } })
  const { st, link } = setup({ seed })
  const r = st.wish(1) // rng 0 → R 池全拥有 → 雪影重复
  assert.equal(r.ok, true)
  assert.equal(r.results[0].id, 'snow-steed')
  assert.equal(r.results[0].isNew, false)
  assert.equal(r.results[0].refund, DUP_REFUND.R)
  assert.equal(r.balance, 100 - PRICES.WISH_SINGLE + DUP_REFUND.R)
  const e = st.getSnapshot().owned['snow-steed']
  assert.equal(e.rides, 3)
  assert.equal(e.gilded, true, '重复抽满 3 次等效骑乘应觉醒')
  assert.equal(link.achievement('merryland.carousel.gilded'), false, '成就已解锁应去重')
  assert.equal(link.balance(), r.balance)
})

test('钦点体验：15 券试骑未拥有 SSR/UR，骑完自动清零；已拥有免费上马', () => {
  const { st } = setup()
  const r = st.rentTrial('gilded-pegasus')
  assert.equal(r.ok, true)
  assert.equal(r.spent, PRICES.TRIAL_UR)
  assert.equal(r.trial, true)
  assert.equal(r.balance, 85)
  const s = st.getSnapshot()
  assert.equal(s.trialSteed, 'gilded-pegasus')
  assert.equal(s.active.id, 'gilded-pegasus')
  assert.equal(s.active.isTrial, true)
  assert.equal(s.active.gilded, false)
  assert.equal(s.ownedCount, 1, '试骑不入图鉴')
  const ride = st.recordRideResult(120, 6, 'B', 'none')
  assert.equal(ride.steedId, 'gilded-pegasus')
  assert.equal(ride.reward, Math.floor(2 * 1.35))
  assert.equal(ride.newlyGilded, false)
  const s2 = st.getSnapshot()
  assert.equal(s2.trialSteed, null)
  assert.equal(s2.ownedCount, 1)
  assert.equal(s2.active.id, 'snow-steed')
  assert.equal(s2.active.isTrial, false)

  const { st: st2 } = setup({ seed: seedState({ owned: { 'snow-steed': own(), 'jade-steed': own() } }) })
  const free = st2.rentTrial('jade-steed')
  assert.equal(free.ok, true)
  assert.equal(free.spent, 0)
  assert.equal(free.trial, false)
  assert.equal(st2.getSnapshot().equipped, 'jade-steed')

  assert.equal(st2.rentTrial('danxia-chitu').reason, 'invalid_steed') // 未拥有 SR 不可试骑
  const { st: poor } = setup({ tickets: 10 })
  const no = poor.rentTrial('guilin-dragon')
  assert.equal(no.ok, false)
  assert.equal(no.reason, 'insufficient_tickets')
  assert.equal(no.need, 15)
  assert.equal(poor.getSnapshot().trialSteed, null)
})

test('盛典：万灯 60s / 锦鲤 90s、到期倒计时、royal 赠鎏金版式与成就', () => {
  const { st, link } = setup({ tickets: 100 })
  const g = st.triggerGala('lantern', 1000)
  assert.equal(g.ok, true)
  assert.equal(g.spent, PRICES.GALA_LANTERN)
  assert.deepEqual(g.gala, { kind: 'lantern', remainS: 60, hostCount: 1 })
  assert.deepEqual(st.activeGala(1030), { kind: 'lantern', remainS: 30, hostCount: 1 })
  assert.deepEqual(st.activeGala(1060), { kind: 'none', remainS: 0, hostCount: 1 })
  assert.equal(st.getSnapshot().galaHosted, 1)

  const r = st.triggerGala('royal', 2000)
  assert.equal(r.ok, true)
  assert.equal(r.spent, PRICES.GALA_ROYAL)
  assert.deepEqual(r.gala, { kind: 'royal', remainS: 90, hostCount: 2 })
  assert.deepEqual(st.activeGala(2089), { kind: 'royal', remainS: 1, hostCount: 2 })
  assert.equal(st.activeGala(2090).kind, 'none')
  assert.ok(st.getSnapshot().postcardsUnlocked.includes('gilded'))
  assert.equal(link.achievement('merryland.carousel.gala'), false, '成就已解锁应去重')
  assert.equal(link.balance(), 100 - 10 - 28)

  const { st: poor } = setup({ tickets: 5 })
  const no = poor.triggerGala('lantern', 0)
  assert.equal(no.ok, false)
  assert.equal(no.need, 10)
  assert.equal(poor.activeGala(0).kind, 'none')
  assert.equal(poor.getSnapshot().galaHosted, 0)
})

test('明信片版式：3 券永久解锁、重复解锁不扣券', () => {
  const { st } = setup()
  const r = st.unlockPostcardStyle('deer')
  assert.equal(r.ok, true)
  assert.equal(r.spent, PRICES.POSTCARD_GOLD)
  assert.ok(st.getSnapshot().postcardsUnlocked.includes('deer'))
  const again = st.unlockPostcardStyle('deer')
  assert.equal(again.ok, true)
  assert.equal(again.spent, 0)
  assert.equal(again.balance, 97)
  const { st: poor } = setup({ tickets: 2 })
  const no = poor.unlockPostcardStyle('gilded')
  assert.equal(no.ok, false)
  assert.equal(no.need, 3)
  assert.ok(!poor.getSnapshot().postcardsUnlocked.includes('gilded'))
})

test('结算：基础 × 神驹倍率 × 星运 × 盛典倍率，向下取整', () => {
  // 新号首骑：streak 0、雪影 1.0、无盛典
  const { st } = setup()
  const r = st.recordRideResult(88, 7, 'S', 'none')
  assert.equal(r.reward, 5)
  assert.equal(r.balance, 105)
  assert.equal(r.streak, 1)
  assert.equal(r.newlyGilded, true, '单局 S 直接觉醒')
  assert.ok(r.achievements.includes('merryland.carousel.gilded'))
  const s = st.getSnapshot()
  assert.equal(s.totalRides, 1)
  assert.equal(s.owned['snow-steed'].rides, 1)
  assert.equal(s.owned['snow-steed'].bestScore, 88)
  assert.equal(s.bestCombo, 7)
  assert.equal(s.bestGrade, 'S')

  const cases = [
    ['lantern', 'B', 4], // 2 × 2
    ['royal', 'B', 5], // 2 × 2.5
    ['none', 'SSS', 10],
    ['none', 'NONE', 0],
  ]
  for (const [gala, grade, want] of cases) {
    const { st: sx } = setup()
    assert.equal(sx.recordRideResult(50, 3, grade, gala).reward, want, `${gala}/${grade}`)
  }
  // 星运 +10%/级：seed streak 2 → S 5 × 1.2 = 6
  const { st: s2 } = setup({ seed: seedState({ streak: 2, lastRideDay: TODAY }) })
  const r2 = s2.recordRideResult(60, 4, 'S', 'none')
  assert.equal(r2.reward, 6)
  assert.equal(r2.streak, 3)
  // 神驹倍率：玄龙 1.7 → S 8.5 向下取整 8；碧玉 1.05 → B 2.1 取整 2
  const { st: s3 } = setup({ seed: seedState({ owned: { 'snow-steed': own(), 'guilin-dragon': own() }, equipped: 'guilin-dragon' }) })
  assert.equal(s3.recordRideResult(70, 5, 'S', 'none').reward, 8)
  const { st: s4 } = setup({ seed: seedState({ owned: { 'snow-steed': own(), 'jade-steed': own() }, equipped: 'jade-steed' }) })
  assert.equal(s4.recordRideResult(30, 2, 'B', 'none').reward, 2)
})

test('星运：同日 / 连续日递增、上限 5、断签归 1', () => {
  const { st: cap } = setup({ seed: seedState({ streak: 5, lastRideDay: TODAY }) })
  assert.equal(cap.recordRideResult(10, 1, 'B', 'none').streak, 5)
  const { st: cont } = setup({ seed: seedState({ streak: 2, lastRideDay: TODAY - 1 }) })
  assert.equal(cont.recordRideResult(10, 1, 'B', 'none').streak, 3)
  const { st: gap } = setup({ seed: seedState({ streak: 4, lastRideDay: TODAY - 3 }) })
  assert.equal(gap.recordRideResult(10, 1, 'B', 'none').streak, 1)
  const { st: fresh } = setup()
  assert.equal(fresh.recordRideResult(10, 1, 'B', 'none').streak, 1)
  assert.equal(fresh.recordRideResult(10, 1, 'B', 'none').streak, 2)
})

test('觉醒：骑满 3 次自动镀金；bestGrade 只升不降', () => {
  const { st } = setup()
  assert.equal(st.recordRideResult(10, 1, 'B', 'none').newlyGilded, false)
  assert.equal(st.recordRideResult(10, 1, 'B', 'none').newlyGilded, false)
  const r3 = st.recordRideResult(10, 1, 'B', 'none')
  assert.equal(r3.newlyGilded, true)
  assert.equal(st.getSnapshot().owned['snow-steed'].gilded, true)
  assert.equal(st.activeSteed().gilded, true)
  assert.equal(st.recordRideResult(10, 1, 'B', 'none').newlyGilded, false)
  st.recordRideResult(99, 9, 'SS', 'none')
  st.recordRideResult(1, 0, 'B', 'none')
  const s = st.getSnapshot()
  assert.equal(s.bestGrade, 'SS')
  assert.equal(s.bestCombo, 9)
  assert.equal(s.owned['snow-steed'].bestScore, 99)
})

test('成就：SSS / 收集 3 / 收集 9 / 镀金，全部去重', () => {
  const { st, link } = setup()
  const r = st.recordRideResult(200, 12, 'SSS', 'none')
  assert.ok(r.achievements.includes('merryland.carousel.sss'))
  assert.ok(r.achievements.includes('merryland.carousel.gilded'))
  assert.equal(link.achievement('merryland.carousel.sss'), false)

  const all9 = Object.fromEntries(STEEDS.map(s => [s.id, own()]))
  const { st: c9, link: l9 } = setup({ seed: seedState({ owned: all9 }) })
  const r9 = c9.recordRideResult(50, 3, 'B', 'none')
  assert.ok(r9.achievements.includes('merryland.carousel.collector3'))
  assert.ok(r9.achievements.includes('merryland.carousel.collector9'))
  const r9b = c9.recordRideResult(50, 3, 'B', 'none')
  assert.deepEqual(r9b.achievements, [], '第二次不再重复解锁')
  assert.equal(l9.achievement('merryland.carousel.collector9'), false)

  const { st: c3 } = setup({ seed: seedState({ owned: { 'snow-steed': own(), 'jade-steed': own(), 'danxia-chitu': own() } }) })
  const r3 = c3.recordRideResult(50, 3, 'B', 'none')
  assert.ok(r3.achievements.includes('merryland.carousel.collector3'))
  assert.ok(!r3.achievements.includes('merryland.carousel.collector9'))
})

test('持久化：写盘读回、坏 JSON / null storage / 抛错存储全容错', () => {
  const { st, store } = setup()
  st.wish(1)
  st.equip('jade-steed')
  st.triggerGala('lantern', 1000)
  st.unlockPostcardStyle('deer')
  const st2 = createCarouselStables(createLocalLink(store), store, () => 0)
  const s = st2.getSnapshot()
  assert.equal(s.totalPulls, 1)
  assert.equal(s.ownedCount, 2)
  assert.equal(s.equipped, 'jade-steed')
  assert.equal(s.galaHosted, 1)
  assert.equal(s.galaKind, 'none', '盛典不跨刷新延续园区时钟')
  assert.equal(s.galaUntilS, 0)
  assert.ok(s.postcardsUnlocked.includes('deer'))
  assert.equal(s.balance, 100 - 5 - 10 - 3)

  const bad = createCarouselStables(createLocalLink(null), memStorage({ [STABLES_STORAGE_KEY]: '{oops' }), () => 0)
  assert.equal(bad.getSnapshot().ownedCount, 1)
  assert.equal(bad.getSnapshot().equipped, 'snow-steed')

  const nullLink = createLocalLink(null)
  nullLink.grantTickets(20, 'test:grant')
  const noStore = createCarouselStables(nullLink, null, () => 0)
  assert.equal(noStore.wish(1).ok, true)
  assert.equal(noStore.getSnapshot().totalPulls, 1)

  const throwing = {
    getItem: () => {
      throw new Error('privacy')
    },
    setItem: () => {
      throw new Error('quota')
    },
  }
  const throwLink = createLocalLink(null)
  throwLink.grantTickets(20, 'test:grant')
  const ts = createCarouselStables(throwLink, throwing, () => 0)
  assert.equal(ts.getSnapshot().ownedCount, 1)
  assert.equal(ts.wish(1).ok, true)
  assert.equal(ts.getSnapshot().totalPulls, 1)
})

test('持久化：敌意字段全部消毒回退', () => {
  const seed = seedState({
    owned: { 'snow-steed': { rides: -5, bestScore: 'x', gilded: 'yes' }, ghost: {} },
    equipped: 'ghost',
    trialSteed: 'jade-steed',
    pitySr: 99,
    pitySsr: 99,
    streak: 99,
    bestGrade: 'X',
    postcardsUnlocked: 'no',
    galaKind: 'hack',
    galaUntilS: -3,
  })
  const { st } = setup({ seed })
  const s = st.getSnapshot()
  assert.equal(s.owned['snow-steed'].rides, 0)
  assert.equal(s.owned['snow-steed'].gilded, false)
  assert.equal(s.owned.ghost, undefined)
  assert.equal(s.equipped, 'snow-steed')
  assert.equal(s.trialSteed, null)
  assert.equal(s.pitySr, PITY_SR - 1)
  assert.equal(s.pitySsr, PITY_SSR - 1)
  assert.equal(s.streak, 5)
  assert.equal(s.bestGrade, 'NONE')
  assert.deepEqual([...s.postcardsUnlocked], ['classic', 'film2005'])
  assert.equal(s.galaKind, 'none')
  assert.equal(s.galaUntilS, 0)
})

test('预览试充：明确 preview 命名、入共用钱包', () => {
  const { st, link } = setup({ tickets: 0 })
  assert.equal(st.grantPreviewBonus(7), 7)
  assert.equal(link.balance(), 7)
  assert.equal(st.getSnapshot().balance, 7)
  assert.equal(st.wish(1).ok, true)
})