// 灵湖御舟 · 百灯画舫商业纯逻辑：三档扣券 / 余额不足零扣款、每日翻桨、加燃礼花、
// 昼夜权重与 4 趟保底、图鉴首解锁发券 / 集满赠通行证、5 级官印爵位、脏 JSON 容错持久化。
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  ACH_CELESTIAL, ACH_CODEX, ACH_LANTERN, ACH_ROYAL, CAPTAIN_RANKS, CRUISE_PROFILE_KEY, CRUISE_TIERS,
  DAILY_PADDLE_REWARD, ENCOUNTERS, FIREWORK_SALVO_COST, PITY_THRESHOLD,
  createCruiseProfile, rankForScore, rollEncounter,
} from './economy.ts'

function memStorage() {
  const m = new Map()
  return {
    getItem: k => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => void m.set(k, String(v)),
    removeItem: k => void m.delete(k),
    _m: m,
  }
}

/** 契约与 GlolPlayLink 一致的假钱包（不足 → null 不扣），附带成就记录。 */
function fakeLink(initial = 0) {
  let bal = initial
  const ach = []
  return {
    balance: () => bal,
    grantTickets(n) {
      if (Number.isFinite(n) && n > 0) bal += Math.floor(n)
      return bal
    },
    spendTickets(n) {
      if (!Number.isSafeInteger(n) || n <= 0 || bal < n) return null
      bal -= n
      return bal
    },
    achievement(id) {
      if (ach.includes(id)) return false
      ach.push(id)
      return true
    },
    friends: () => [],
    _ach: ach,
  }
}

const isRare = r => r === 'SSR' || r === 'UR'
const baseOpts = { tier: 'standard', night: 0, lanterns: 0, salvos: 0, paddleLucky: false, pity: 0 }

/** 搜索一个满足谓词的种子（确定性抽选下必可复现）。 */
function findSeed(opts, pred, limit = 2000) {
  for (let s = 0; s < limit; s++) {
    if (pred(rollEncounter({ ...opts, seed: s }))) return s
  }
  throw new Error('limit 内未找到满足条件的种子')
}

test('常量契约：三档价格 / 六奇遇奖励 / 保底阈值', () => {
  assert.equal(CRUISE_TIERS.standard.cost, 0)
  assert.equal(CRUISE_TIERS.royal.cost, 3)
  assert.equal(CRUISE_TIERS.celestial.cost, 8)
  assert.equal(FIREWORK_SALVO_COST, 2)
  assert.equal(DAILY_PADDLE_REWARD, 2)
  assert.equal(PITY_THRESHOLD, 4)
  assert.equal(ENCOUNTERS.length, 6)
  const reward = Object.fromEntries(ENCOUNTERS.map(e => [e.id, e.rewardTickets]))
  assert.deepEqual(reward, { breeze: 1, lotus: 2, osmanthus: 2, koi_leap: 5, hundred_lamps: 5, dragon_gala: 10 })
  assert.equal(CAPTAIN_RANKS.length, 5)
  assert.deepEqual(CAPTAIN_RANKS.map(r => r.name), ['初登画舫', '灵湖雅客', '百灯舟主', '鎏金御史', '山水画圣'])
})

test('三档扣币：免费档零扣、鎏金 3 券、星河 8 券、不足零扣款', () => {
  const link = fakeLink(0)
  const p = createCruiseProfile(memStorage(), link)
  const free = p.bookTier('standard')
  assert.equal(free.ok, true)
  assert.equal(free.spent, 0)
  assert.equal(free.balance, 0)

  const poor = p.bookTier('royal')
  assert.equal(poor.ok, false)
  assert.equal(poor.reason, 'insufficient')
  assert.equal(poor.spent, 0)
  assert.equal(link.balance(), 0)

  link.grantTickets(3, 'test')
  const royal = p.bookTier('royal')
  assert.equal(royal.ok, true)
  assert.equal(royal.spent, 3)
  assert.equal(royal.usedFreePass, false)
  assert.equal(royal.balance, 0)
  assert.ok(p.state().unlockedTiers.includes('royal'))
  assert.ok(link._ach.includes(ACH_ROYAL))
  assert.equal(p.bookTier('royal').ok, false)
  assert.equal(link.balance(), 0)

  link.grantTickets(8, 'test')
  const celestial = p.bookTier('celestial')
  assert.equal(celestial.ok, true)
  assert.equal(celestial.spent, 8)
  assert.equal(celestial.balance, 0)
  assert.ok(link._ach.includes(ACH_CELESTIAL))
  assert.equal(p.bookTier('celestial').ok, false)
})

test('鎏金通行证优先抵扣：不扣券、用掉后回到扣券路径', () => {
  const s = memStorage()
  s.setItem(CRUISE_PROFILE_KEY, JSON.stringify({ freeRoyalPasses: 1 }))
  const link = fakeLink(0)
  const p = createCruiseProfile(s, link)
  const r = p.bookTier('royal')
  assert.equal(r.ok, true)
  assert.equal(r.usedFreePass, true)
  assert.equal(r.spent, 0)
  assert.equal(p.state().freeRoyalPasses, 0)
  assert.equal(link.balance(), 0)
  assert.equal(p.bookTier('royal').ok, false)
})

test('每日翻桨：同日不重复、跨天可再领、运势文案非空', () => {
  let day = '2026-12-07'
  const link = fakeLink(0)
  const p = createCruiseProfile(memStorage(), link, () => day)
  const a = p.claimDailyPaddle()
  assert.equal(a.claimed, true)
  assert.equal(a.reward, DAILY_PADDLE_REWARD)
  assert.equal(a.balance, 2)
  assert.ok(a.fortune.length > 0)
  assert.equal(p.state().lastPaddleDay, day)

  const b = p.claimDailyPaddle()
  assert.equal(b.claimed, false)
  assert.equal(b.reward, 0)
  assert.equal(link.balance(), 2)

  day = '2026-12-08'
  const c = p.claimDailyPaddle()
  assert.equal(c.claimed, true)
  assert.equal(c.balance, 4)
})

test('加燃湖心礼花：扣 2 券、不足拦截零扣款', () => {
  const link = fakeLink(2)
  const p = createCruiseProfile(memStorage(), link)
  const a = p.buyFireworkSalvo()
  assert.equal(a.ok, true)
  assert.equal(a.spent, 2)
  assert.equal(a.balance, 0)
  const b = p.buyFireworkSalvo()
  assert.equal(b.ok, false)
  assert.equal(b.spent, 0)
  assert.equal(link.balance(), 0)
  assert.equal(createCruiseProfile(null, fakeLink(1)).buyFireworkSalvo().ok, false)
})

test('抽选确定性：同种子同结果；昼夜权重夜场稀有更多', () => {
  const opts = { ...baseOpts, tier: 'celestial' }
  const a = rollEncounter({ ...opts, seed: 123 })
  const b = rollEncounter({ ...opts, seed: 123 })
  assert.equal(a.id, b.id)

  let dayRare = 0
  let nightRare = 0
  for (let s = 0; s < 400; s++) {
    if (isRare(rollEncounter({ ...opts, night: 0, seed: s }).rarity)) dayRare++
    if (isRare(rollEncounter({ ...opts, night: 0.8, seed: s }).rarity)) nightRare++
  }
  assert.ok(nightRare > dayRare, `夜场稀有 ${nightRare} 应多于白昼 ${dayRare}`)
})

test('保底机制：pity 达 3 后任意种子必出 SSR/UR，第 4 趟结算后计数归零', () => {
  for (let s = 0; s < 100; s++) {
    assert.ok(isRare(rollEncounter({ ...baseOpts, pity: PITY_THRESHOLD - 1, seed: s }).rarity))
  }

  const link = fakeLink(0)
  const p = createCruiseProfile(memStorage(), link)
  // 前 3 趟各找一个必出非稀有的种子，模拟连续 3 趟未出稀有
  for (let pity = 0; pity < 3; pity++) {
    const seed = findSeed({ ...baseOpts, pity }, e => !isRare(e.rarity))
    const r = p.settleVoyage({ tier: 'standard', night: 0, lanterns: 0, salvos: 0, shot: false, crewCount: 0, seed })
    assert.ok(!isRare(r.encounter.rarity))
    assert.equal(p.state().pity, pity + 1)
  }
  const fourth = p.settleVoyage({ tier: 'standard', night: 0, lanterns: 0, salvos: 0, shot: false, crewCount: 0, seed: 999 })
  assert.ok(isRare(fourth.encounter.rarity))
  assert.equal(fourth.pity, 0)
  assert.equal(p.state().pity, 0)
})

test('图鉴首解锁发券、重复不发；诗句随奇遇返回', () => {
  const link = fakeLink(0)
  const p = createCruiseProfile(memStorage(), link)
  const input = { tier: 'standard', night: 0, lanterns: 0, salvos: 0, shot: false, crewCount: 0, seed: 42 }
  const first = p.settleVoyage(input)
  assert.equal(first.isNewDiscovery, true)
  assert.equal(first.bonusTickets, first.encounter.rewardTickets)
  assert.equal(first.poem, first.encounter.poem)
  assert.equal(link.balance(), first.encounter.rewardTickets)

  const again = p.settleVoyage(input)
  assert.equal(again.encounter.id, first.encounter.id)
  assert.equal(again.isNewDiscovery, false)
  assert.equal(again.bonusTickets, 0)
  assert.equal(link.balance(), first.encounter.rewardTickets)
})

test('集满 6 图鉴：赠 1 张御舟通行证 + ACH_CODEX，且只赠一次', () => {
  const s = memStorage()
  const five = ENCOUNTERS.filter(e => e.id !== 'dragon_gala').map(e => e.id)
  s.setItem(CRUISE_PROFILE_KEY, JSON.stringify({ codex: five, pity: PITY_THRESHOLD - 1 }))
  const link = fakeLink(0)
  const p = createCruiseProfile(s, link)
  const opts = { ...baseOpts, night: 1, pity: PITY_THRESHOLD - 1 }
  const seed = findSeed(opts, e => e.id === 'dragon_gala')
  const r = p.settleVoyage({ tier: 'standard', night: 1, lanterns: 0, salvos: 0, shot: false, crewCount: 0, seed })
  assert.equal(r.encounter.id, 'dragon_gala')
  assert.equal(r.isNewDiscovery, true)
  assert.equal(r.bonusTickets, 10)
  assert.ok(r.newlyUnlockedAwards.includes(ACH_CODEX))
  assert.equal(p.state().freeRoyalPasses, 1)
  assert.equal(p.state().codex.length, 6)
  assert.ok(link._ach.includes(ACH_CODEX))

  // 图鉴已满后再航行不再赠通行证
  const more = p.settleVoyage({ tier: 'standard', night: 1, lanterns: 0, salvos: 0, shot: false, crewCount: 0, seed: 7 })
  assert.equal(more.isNewDiscovery, false)
  assert.equal(p.state().freeRoyalPasses, 1)
})

test('官印爵位：rankForScore 阈值与进度、结算晋升与放灯成就', () => {
  assert.equal(rankForScore(0).rank.level, 1)
  assert.equal(rankForScore(0).progress, 0)
  assert.equal(rankForScore(39).rank.level, 1)
  assert.equal(rankForScore(40).rank.level, 2)
  assert.equal(rankForScore(80).rank.level, 2)
  assert.equal(rankForScore(80).progress, 0.5)
  assert.equal(rankForScore(120).rank.level, 3)
  assert.equal(rankForScore(260).rank.level, 4)
  assert.equal(rankForScore(480).rank.level, 5)
  assert.equal(rankForScore(480).nextRank, null)
  assert.equal(rankForScore(480).progress, 1)
  assert.equal(rankForScore(99999).rank.level, 5)
  assert.equal(rankForScore(-3).rank.level, 1)
  assert.equal(rankForScore(Number.NaN).rank.level, 1)

  const link = fakeLink(0)
  const p = createCruiseProfile(memStorage(), link)
  assert.equal(p.state().rank.level, 1)
  // 1 趟 + 实放 11 灯（10 + 赠 1）+ 首图鉴 1 格 = 10 + 22 + 25 = 57 → 灵湖雅客
  const r = p.settleVoyage({ tier: 'standard', night: 0, lanterns: 10, salvos: 0, shot: true, crewCount: 2, seed: 5 })
  assert.equal(r.rank.level, 2)
  assert.equal(r.rankUp, true)
  assert.equal(r.totalBlessing, 11 + 1 + 2)
  assert.ok(r.newlyUnlockedAwards.includes(ACH_LANTERN))
  assert.equal(p.state().totalLanterns, 11)
  assert.equal(p.state().nextRank.level, 3)
})

test('脏 JSON 容错：整体坏归零、单字段坏逐项兜底、持久化可续读', () => {
  const s = memStorage()
  s.setItem(CRUISE_PROFILE_KEY, '{这不是 JSON')
  const link = fakeLink(0)
  const p = createCruiseProfile(s, link)
  assert.equal(p.state().voyages, 0)
  assert.deepEqual(p.state().codex, [])
  assert.deepEqual(p.state().unlockedTiers, ['standard'])
  p.settleVoyage({ tier: 'standard', night: 0, lanterns: 1, salvos: 0, shot: false, crewCount: 0, seed: 1 })
  const reborn = createCruiseProfile(s, link)
  assert.equal(reborn.state().voyages, 1)
  assert.equal(reborn.state().codex.length, 1)
  assert.equal(reborn.state().totalLanterns, 2)

  s.setItem(CRUISE_PROFILE_KEY, JSON.stringify({
    voyages: -5, totalLanterns: 'x', codex: ['breeze', 'bogus', 'breeze'], pity: 99,
    unlockedTiers: ['royal', 'hacker'], freeRoyalPasses: -2, lastPaddleDay: 42,
  }))
  const q = createCruiseProfile(s, fakeLink(0))
  const st = q.state()
  assert.equal(st.voyages, 0)
  assert.equal(st.totalLanterns, 0)
  assert.deepEqual(st.codex, ['breeze'])
  assert.equal(st.pity, PITY_THRESHOLD - 1)
  assert.deepEqual(st.unlockedTiers, ['standard', 'royal'])
  assert.equal(st.freeRoyalPasses, 0)
  assert.equal(st.lastPaddleDay, null)
})

test('无存储 / 默认种子：内存档案可用，连抽航次递增', () => {
  const link = fakeLink(5)
  const p = createCruiseProfile(null, link)
  const a = p.settleVoyage({ tier: 'royal', night: 0.6, lanterns: 2, salvos: 1, shot: true, crewCount: 3 })
  const b = p.settleVoyage({ tier: 'royal', night: 0.6, lanterns: 2, salvos: 1, shot: true, crewCount: 3 })
  assert.ok(ENCOUNTERS.some(e => e.id === a.encounter.id))
  assert.ok(ENCOUNTERS.some(e => e.id === b.encounter.id))
  assert.equal(p.state().voyages, 2)
  assert.equal(p.state().totalFireworks, 4) // 每趟 1 加燃 + 1 档位自带
  assert.equal(p.state().balance, link.balance())
})