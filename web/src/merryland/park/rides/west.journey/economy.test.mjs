// 梦幻旅程商业化 + 留存档案：票档 / 每日体验金 / 购票扣币与通行证 / 淘金保底与碎片合成 / 结算藏品与成就 / 典藏冲印 / 坏 JSON 兜底。
import assert from 'node:assert/strict'
import test from 'node:test'
import {createLocalLink} from '../../play/glol-link.ts'
import {
  ACH_DRAGON,
  ACH_GOLD_RUSH,
  ACH_RELIC_ALL,
  createJourneyEconomy,
  DAILY_AMOUNT,
  DRAGON_PITY_MAX,
  FOIL_COST,
  JOURNEY_PROFILE_KEY,
  PAN_MODES,
  PERK_THRESHOLDS,
  RELICS,
  RIDE_TIERS,
} from './economy.ts'

const memStorage = () => {
  const m = new Map()
  return {
    getItem: k => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => void m.set(k, String(v)),
    removeItem: k => void m.delete(k),
  }
}
const TODAY = '2026-12-07'
const setup = (profile = null, tickets = 0) => {
  const storage = memStorage()
  if (profile) storage.setItem(JOURNEY_PROFILE_KEY, JSON.stringify(profile))
  const link = createLocalLink(storage)
  if (tickets > 0) link.grantTickets(tickets, 'test.grant')
  const eco = createJourneyEconomy(link, storage, () => TODAY)
  return {storage, link, eco}
}
const ALL_IDS = RELICS.map(r => r.id)

test('常量：三票档 / 三盘 / 12 藏品覆盖 6 幕、5 隐藏稀有度齐全、套装阈值', () => {
  assert.deepEqual(Object.keys(RIDE_TIERS), ['standard', 'gilded', 'royal'])
  assert.equal(RIDE_TIERS.standard.cost, 0)
  assert.equal(RIDE_TIERS.gilded.cost, 3)
  assert.equal(RIDE_TIERS.royal.cost, 10)
  assert.ok(RIDE_TIERS.gilded.beamWidth > RIDE_TIERS.standard.beamWidth)
  assert.ok(RIDE_TIERS.royal.unlocksDragonAct && RIDE_TIERS.royal.freeFoilCard)
  assert.deepEqual(Object.keys(PAN_MODES), ['free', 'silver', 'dragon'])
  assert.deepEqual([PAN_MODES.free.cost, PAN_MODES.silver.cost, PAN_MODES.dragon.cost], [0, 2, 5])
  assert.equal(RELICS.length, 12)
  assert.equal(new Set(RELICS.map(r => r.id)).size, 12)
  assert.deepEqual([...new Set(RELICS.map(r => r.actIndex))].sort(), [0, 1, 2, 3, 4, 5])
  assert.deepEqual([...new Set(RELICS.map(r => r.rarity))].sort(), ['R', 'SR', 'SSR', 'SSS'])
  for (const r of RELICS) {
    assert.ok(r.lore.length > 0 && r.lore.length <= 18, `${r.name} lore ≤ 18 字`)
    assert.ok(typeof r.iconKey === 'string' && r.iconKey.length > 0)
    assert.ok(Number.isInteger(r.color) && r.color >= 0 && r.color <= 0xffffff)
  }
  assert.deepEqual([...PERK_THRESHOLDS], [4, 8, 12])
})

test('每日体验金：+6 币、同日防刷、次日可再领', () => {
  let day = TODAY
  const storage = memStorage()
  const link = createLocalLink(storage)
  const eco = createJourneyEconomy(link, storage, () => day)
  assert.ok(eco.canClaimDaily())
  const a = eco.claimDaily()
  assert.deepEqual([a.ok, a.amount, a.balance], [true, DAILY_AMOUNT, DAILY_AMOUNT])
  assert.ok(!eco.canClaimDaily())
  const b = eco.claimDaily()
  assert.deepEqual([b.ok, b.amount, b.balance], [false, 0, DAILY_AMOUNT])
  day = '2026-12-08'
  assert.ok(eco.canClaimDaily())
  assert.equal(eco.claimDaily().balance, DAILY_AMOUNT * 2)
})

test('购票：standard 免费置 armed；余额不足拒绝；already_armed；consume 回落 standard', () => {
  const {eco, link} = setup()
  const poor = eco.buyTicket('gilded')
  assert.deepEqual([poor.ok, poor.reason, poor.balance], [false, 'insufficient', 0])
  assert.equal(eco.profile().armedTier, null)
  assert.ok(eco.buyTicket('standard').ok)
  assert.equal(eco.profile().armedTier, 'standard')
  const again = eco.buyTicket('gilded')
  assert.deepEqual([again.ok, again.reason], [false, 'already_armed'])
  assert.equal(eco.consumeArmedTier(), 'standard')
  assert.equal(eco.profile().armedTier, null)
  assert.equal(eco.consumeArmedTier(), 'standard', '没票回落 standard')
  link.grantTickets(10, 'test')
  const g = eco.buyTicket('gilded')
  assert.deepEqual([g.ok, g.usedPass, g.cost, g.balance], [true, false, 3, 7])
  assert.equal(eco.consumeArmedTier(), 'gilded')
  assert.equal(eco.profile().selectedTier, 'gilded')
})

test('皇家票：免费通行证优先抵扣；12 件集齐大亨 5 折', () => {
  const pass = setup({freeRoyalPasses: 1}, 20)
  const r = pass.eco.buyTicket('royal')
  assert.deepEqual([r.ok, r.usedPass, r.cost, r.balance], [true, true, 0, 20])
  assert.equal(pass.eco.profile().freeRoyalPasses, 0)
  pass.eco.consumeArmedTier()
  const r2 = pass.eco.buyTicket('royal')
  assert.deepEqual([r2.usedPass, r2.cost, r2.balance], [false, 10, 10])
  const tycoon = setup({relics: ALL_IDS}, 10)
  const t = tycoon.eco.buyTicket('royal')
  assert.deepEqual([t.ok, t.cost, t.balance], [true, 5, 5])
})

test('淘金：前 5 盘免费兼容（第 5 盘必出狗头金 +4 启动金）；免费盘不扣币', () => {
  const {eco} = setup()
  const legacy = eco.panOnce('dragon', 42, 5)
  assert.deepEqual(
    [legacy.ok, legacy.cost, legacy.rewardTier, legacy.rewardCoins, legacy.balance],
    [true, 0, 'nugget', 4, 4],
  )
  const free = eco.panOnce('free', 1, 0)
  assert.ok(free.ok && free.cost === 0)
  const poor = setup().eco.panOnce('silver', 1, 0)
  assert.deepEqual([poor.ok, poor.cost, poor.message], [false, 0, '奖券不足'])
})

test('淘金：秘银盘扣 2 币；龙脉盘保底 3 次必出稀有（藏品 / 通行证 / 高返币）', () => {
  const {eco, link} = setup(null, 30)
  const s = eco.panOnce('silver', 7, 0)
  assert.ok(s.ok && s.cost === 2)
  assert.equal(s.balance, link.balance())
  // 保底计数拉满：下一盘龙脉必出稀有
  const pity = setup({dragonPity: DRAGON_PITY_MAX}, 30)
  const d = pity.eco.panOnce('dragon', 99, 0)
  assert.ok(d.ok && d.cost === 5)
  assert.ok(d.relicId !== null || d.gainedPass || d.rewardCoins >= 12, `保底必出稀有：${JSON.stringify(d)}`)
  assert.equal(d.pityLeft, DRAGON_PITY_MAX, '保底后计数清零')
  // 连续 3 盘龙脉至少出一次稀有（保底兜底）
  const run = setup(null, 30)
  let rare = false
  for (let i = 0; i < 3; i++) {
    const r = run.eco.panOnce('dragon', 1000 + i * 17, 0)
    assert.ok(r.ok)
    if (r.relicId !== null || r.gainedPass || r.rewardCoins >= 12) rare = true
  }
  assert.ok(rare, '3 盘内保底必触发')
})

test('藏宝碎片：满 3 自动合成皇家通行证', () => {
  const {eco} = setup({mapShards: 2}, 2000)
  let composed = null
  for (let seed = 1; seed <= 400 && !composed; seed++) {
    const r = eco.panOnce('dragon', seed, 0)
    if (r.gainedShard) composed = r
  }
  assert.ok(composed, '400 个 seed 内必出碎片')
  assert.ok(composed.gainedPass, '第 3 片合成通行证')
  const p = eco.profile()
  assert.equal(p.mapShards, 0)
  assert.equal(p.freeRoyalPasses, 1)
})

test('结算：发币走 link、抽藏品记新、streak/rides/bestScore 推进、龙脉觉醒成就', () => {
  const {eco, link} = setup()
  const input = {
    tier: 'royal',
    score: 2600,
    maxCombo: 12,
    stampHits: 5,
    stampTotal: 5,
    targetsHit: 12,
    dragonAwakened: true,
    seed: 5,
  }
  const s = eco.settleRide(input)
  assert.ok(s.coins > 0)
  assert.equal(s.balance, link.balance())
  assert.ok(RELICS.some(r => r.id === s.relicId))
  assert.ok(s.isNewRelic)
  assert.deepEqual([s.streak, s.rides, s.bestScore], [1, 1, 2600])
  assert.ok(s.achievements.includes(ACH_DRAGON))
  assert.ok(s.foilFree)
  assert.equal(link.achievement(ACH_DRAGON), false, '成就只解锁一次')
  const s2 = eco.settleRide({...input, score: 100, dragonAwakened: false, seed: 6})
  assert.deepEqual([s2.streak, s2.rides, s2.bestScore], [2, 2, 2600])
  assert.ok(s2.coins >= 1)
  // 皇家票档保底 SSR 起步
  const relic = RELICS.find(r => r.id === s.relicId)
  assert.ok(['SSR', 'SSS'].includes(relic.rarity))
})

test('套装特权：4 件 +2 币、8 件充能 ×1.5、12 件龙气免费；集齐 12 件成就', () => {
  const four = setup({relics: ALL_IDS.slice(0, 4)})
  assert.deepEqual(four.eco.perks(), {
    bonusCoins: 2,
    chargeMult: 1,
    royalAuraFree: false,
    unlockedCount: 4,
    totalCount: 12,
  })
  const eight = setup({relics: ALL_IDS.slice(0, 8)})
  assert.equal(eight.eco.perks().chargeMult, 1.5)
  const eleven = setup({relics: ALL_IDS.filter(id => id !== 'r06')}, 0)
  assert.equal(eleven.eco.perks().royalAuraFree, false)
  const s = eleven.eco.settleRide({
    tier: 'royal',
    score: 3000,
    maxCombo: 10,
    stampHits: 5,
    stampTotal: 5,
    targetsHit: 15,
    dragonAwakened: true,
    seed: 3,
  })
  assert.equal(s.relicId, 'r06', '优先抽未拥有')
  assert.ok(s.isNewRelic)
  assert.ok(s.achievements.includes(ACH_RELIC_ALL))
  assert.equal(eleven.eco.perks().royalAuraFree, true)
})

test('典藏冲印：平时 2 币，皇家本趟免费一次；不足拒绝', () => {
  const {eco, link} = setup()
  assert.equal(eco.buyFoilPrint().ok, false)
  link.grantTickets(2, 'test')
  const f = eco.buyFoilPrint()
  assert.deepEqual([f.ok, f.cost, f.balance], [true, FOIL_COST, 0])
  assert.ok(eco.profile().foilUnlocked)
  eco.settleRide({
    tier: 'royal',
    score: 500,
    maxCombo: 3,
    stampHits: 2,
    stampTotal: 5,
    targetsHit: 4,
    dragonAwakened: false,
    seed: 9,
  })
  const free = eco.buyFoilPrint()
  assert.deepEqual([free.ok, free.cost], [true, 0])
  const after = eco.buyFoilPrint()
  assert.deepEqual([after.ok, after.cost], [true, FOIL_COST], '免费资格只用一次，之后照价')
})

test('档案持久化与坏 JSON 兜底：损坏回默认、字段夹取、未知藏品丢弃', () => {
  const storage = memStorage()
  storage.setItem(JOURNEY_PROFILE_KEY, '{broken json')
  const eco = createJourneyEconomy(createLocalLink(storage), storage, () => TODAY)
  assert.equal(eco.profile().rides, 0)
  assert.deepEqual(eco.profile().relics, [])
  storage.setItem(
    JOURNEY_PROFILE_KEY,
    JSON.stringify({
      rides: -3,
      streak: 99,
      dragonPity: 9,
      mapShards: 3,
      relics: ['r01', 'bogus', 'r01'],
      selectedTier: 'warp',
      dailyClaimDate: '昨天',
    }),
  )
  const eco2 = createJourneyEconomy(createLocalLink(storage), storage, () => TODAY)
  const p = eco2.profile()
  assert.equal(p.rides, 0)
  assert.equal(p.streak, 5)
  assert.equal(p.dragonPity, DRAGON_PITY_MAX)
  assert.equal(p.mapShards, 0)
  assert.equal(p.freeRoyalPasses, 1, '满 3 碎片落盘即合成')
  assert.deepEqual(p.relics, ['r01'])
  assert.equal(p.selectedTier, 'standard')
  assert.equal(p.dailyClaimDate, '')
  // 改动写盘：新实例读得到
  eco2.claimDaily()
  const eco3 = createJourneyEconomy(createLocalLink(storage), storage, () => TODAY)
  assert.ok(!eco3.canClaimDaily())
  // storage 为 null 只记内存不抛错
  const mem = createJourneyEconomy(createLocalLink(null), null, () => TODAY)
  assert.ok(mem.claimDaily().ok)
  assert.ok(mem.buyTicket('standard').ok)
})

test('狗头金成就：淘金出 nugget 解锁 ACH_GOLD_RUSH', () => {
  const {eco, link} = setup()
  eco.panOnce('free', 1, 5)
  assert.equal(link.achievement(ACH_GOLD_RUSH), false, '已解锁过')
})
