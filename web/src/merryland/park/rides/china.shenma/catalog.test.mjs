// 神马影院 2.0 商业纯逻辑：每日赠券、选片扣券、至尊包场、盲盒保底 / 返券升星、结算评级、持久化与坏数据兜底。
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  CHARTER_COST, DAILY_BONUS, DUP_REFUND, GACHA_COST, GACHA_PITY, GRADE_REWARD, PROFILE_KEY, SHOWS, SKINS,
  computeShowOutcome, createShenmaStore, defaultProfile, parseProfile,
} from './catalog.ts'
import { createLocalLink } from '../../play/glol-link.ts'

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

const PERFECT = { showId: 'lijiang', house: 1, hits: 12, totalBeats: 12, rings: 8, totalRings: 8, maxCombo: 12, charter: false }

test('剧目 / 皮肤元数据与商业常量', () => {
  assert.deepEqual(SHOWS.map(s => s.id), ['lijiang', 'chiyan', 'yueye'])
  const [lj, cy, yy] = SHOWS
  assert.equal(lj.cost, 0)
  assert.equal(lj.rewardMult, 1)
  assert.equal(lj.seal, '江')
  assert.equal(cy.cost, 5)
  assert.equal(cy.rewardMult, 1.5)
  assert.equal(yy.tag, '夜映')
  assert.equal(cy.poem, '赤羽惊霄开玉宇，流金万点照仙途')
  assert.deepEqual(SKINS.map(s => s.id), ['jade', 'flame', 'verdant', 'astral', 'imperial'])
  assert.equal(SKINS[0].weight, 0, '默认皮肤不参与抽取')
  assert.equal(SKINS.reduce((s, k) => s + k.weight, 0), 100)
  assert.equal(SKINS.find(s => s.id === 'imperial').rarity, 'legend')
  assert.equal(SKINS.find(s => s.id === 'imperial').name, '九霄圣马', '短名防 UI 孤字换行')
  assert.equal(SKINS.find(s => s.id === 'imperial').tagline, '金满地传说 · 圣光满堂')
  assert.equal(GACHA_COST, 3)
  assert.equal(GACHA_PITY, 10)
  assert.equal(CHARTER_COST, 15)
  assert.equal(DAILY_BONUS, 3)
  assert.equal(DUP_REFUND, 1)
  assert.equal(PROFILE_KEY, 'mld.shenma.profile.v1')
})

test('每日赠券：首领 +3、同日防重复、跨日可再领', () => {
  let day = '2026-12-07'
  const link = fakeLink(0)
  const s = createShenmaStore(link, null, undefined, () => day)
  assert.equal(s.canClaimDaily(), true)
  const r1 = s.claimDaily()
  assert.deepEqual(r1, { ok: true, gained: 3, balance: 3 })
  assert.equal(s.canClaimDaily(), false)
  const r2 = s.claimDaily()
  assert.equal(r2.ok, false)
  assert.equal(r2.gained, 0)
  assert.equal(link.balance(), 3, '重复领不发放')
  day = '2026-12-08'
  assert.equal(s.canClaimDaily(), true)
  assert.equal(s.claimDaily().balance, 6)
})

test('选片：免费直切、余额不足不扣、扣券永久解锁、再选不重复扣、成就只记一次', () => {
  const link = fakeLink(2)
  const s = createShenmaStore(link, null)
  assert.deepEqual(s.selectOrBuyShow('lijiang'), { ok: true, bought: false, balance: 2 })
  const poor = s.selectOrBuyShow('chiyan')
  assert.equal(poor.ok, false)
  assert.equal(poor.bought, false)
  assert.equal(poor.need, 3, '还差 5-2=3 张')
  assert.equal(link.balance(), 2, '不足不扣')
  assert.deepEqual(s.profile().unlockedShows, ['lijiang'])
  link.grantTickets(10, 'test')
  const buy = s.selectOrBuyShow('chiyan')
  assert.equal(buy.ok, true)
  assert.equal(buy.bought, true)
  assert.equal(buy.balance, 7)
  assert.equal(s.profile().selectedShow, 'chiyan')
  assert.ok(link._ach.includes('merryland.shenma.show.chiyan'))
  const again = s.selectOrBuyShow('chiyan')
  assert.equal(again.bought, false)
  assert.equal(again.balance, 7, '已解锁不重复扣')
  s.selectOrBuyShow('lijiang')
  s.selectOrBuyShow('chiyan')
  assert.equal(link._ach.filter(a => a === 'merryland.shenma.show.chiyan').length, 1)
})

test('至尊包场：不足不扣、激活扣 15、防重复扣、开演消耗一次', () => {
  const link = fakeLink(14)
  const s = createShenmaStore(link, null)
  const poor = s.buyCharter()
  assert.equal(poor.ok, false)
  assert.equal(poor.need, 1)
  assert.equal(link.balance(), 14)
  assert.equal(s.consumeCharter(), false)
  link.grantTickets(20, 'test')
  const buy = s.buyCharter()
  assert.equal(buy.ok, true)
  assert.equal(buy.balance, 19)
  assert.equal(s.profile().charterActive, true)
  const dup = s.buyCharter()
  assert.equal(dup.ok, true)
  assert.equal(dup.already, true)
  assert.equal(dup.balance, 19, '已激活不重复扣')
  assert.equal(s.consumeCharter(), true)
  assert.equal(s.consumeCharter(), false)
  assert.equal(s.profile().charterActive, false)
})

test('盲盒：余额不足不扣不动保底；10 抽必出传说且保底清零', () => {
  const link = fakeLink(2)
  const s = createShenmaStore(link, null, () => 0)
  const poor = s.drawSkin()
  assert.equal(poor.ok, false)
  assert.equal(poor.need, 1)
  assert.equal(poor.pity, 0)
  assert.equal(s.profile().draws, 0)
  assert.equal(link.balance(), 2)

  const link2 = fakeLink(GACHA_COST * GACHA_PITY)
  const s2 = createShenmaStore(link2, null, () => 0) // r=0 恒中 flame，逼出保底
  for (let i = 1; i <= GACHA_PITY - 1; i++) {
    const r = s2.drawSkin()
    assert.equal(r.ok, true)
    assert.equal(r.skin.id, 'flame')
    assert.equal(r.pityTriggered, false)
    assert.equal(r.pity, i)
  }
  const last = s2.drawSkin()
  assert.equal(last.skin.id, 'imperial', '第 10 抽保底传说')
  assert.equal(last.pityTriggered, true)
  assert.equal(last.isNew, true)
  assert.equal(last.pity, 0)
  assert.equal(s2.profile().equippedSkin, 'imperial', '新皮肤自动装备')
  assert.ok(link2._ach.includes('merryland.shenma.skin.imperial'))
  assert.equal(link2.balance(), 8, '30 - 10抽×3 + 8次重复返1')
})

test('盲盒：自然出传说也清保底；重复返 1 券升星、不改装备', () => {
  const link = fakeLink(30)
  const s = createShenmaStore(link, null, () => 0.95) // 权重累计 0.90–1.00 → imperial
  const r1 = s.drawSkin()
  assert.equal(r1.skin.id, 'imperial')
  assert.equal(r1.isNew, true)
  assert.equal(r1.pity, 0)
  assert.equal(r1.star, 0)
  const r2 = s.drawSkin()
  assert.equal(r2.isNew, false)
  assert.equal(r2.duplicateRefund, DUP_REFUND)
  assert.equal(r2.star, 1)
  assert.equal(r2.balance, 30 - GACHA_COST * 2 + DUP_REFUND)
  assert.equal(s.profile().skinStars.imperial, 1)
  assert.equal(s.profile().equippedSkin, 'imperial')
  // 重复不改变装备：先抽到 flame 装备，再重复 imperial 不动装备
  const s3 = createShenmaStore(fakeLink(30), null, () => 0)
  s3.drawSkin() // flame 新
  assert.equal(s3.profile().equippedSkin, 'flame')
  assert.equal(s3.equipSkin('jade'), true)
  const before = s3.profile().equippedSkin
  s3.drawSkin() // flame 重复
  assert.equal(s3.profile().equippedSkin, before)
})

test('equipSkin：未拥有拒绝、已拥有可换', () => {
  const s = createShenmaStore(fakeLink(0), null)
  assert.equal(s.equipSkin('imperial'), false)
  assert.equal(s.profile().equippedSkin, 'jade')
  assert.equal(s.equipSkin('jade'), true)
})

test('computeShowOutcome：满分 SSR、评级边界、包场与剧目倍率、零分母不 NaN', () => {
  const perfect = computeShowOutcome(PERFECT)
  assert.equal(perfect.score, 100)
  assert.equal(perfect.grade, 'SSR')
  assert.equal(perfect.housePct, 100)
  assert.equal(perfect.reward, GRADE_REWARD.SSR)
  const charter = computeShowOutcome({ ...PERFECT, showId: 'chiyan', charter: true })
  assert.equal(charter.reward, Math.round(GRADE_REWARD.SSR * 1.5 * 2))
  const zero = computeShowOutcome({ showId: 'lijiang', house: 0, hits: 0, totalBeats: 0, rings: 0, totalRings: 0, maxCombo: 0, charter: false })
  assert.equal(zero.score, 0)
  assert.equal(zero.grade, 'B')
  assert.equal(zero.reward, 1, '至少 1 张')
  const dirty = computeShowOutcome({ showId: 'lijiang', house: NaN, hits: NaN, totalBeats: 12, rings: 0, totalRings: 0, maxCombo: NaN, charter: false })
  assert.ok(Number.isFinite(dirty.score) && Number.isFinite(dirty.reward))
  // 90 分但自己不到 90% 不给 SSR
  const notSsr = computeShowOutcome({ ...PERFECT, hits: 10, totalBeats: 12 })
  assert.ok(notSsr.score < 90 || notSsr.grade !== 'SSR')
})

test('recordShow：发券、票根、最佳纪录、history 封顶 6、SSR 成就', () => {
  const link = fakeLink(0)
  const s = createShenmaStore(link, null, undefined, () => '2026-12-07')
  const r = s.recordShow(PERFECT)
  assert.equal(r.reward, GRADE_REWARD.SSR)
  assert.equal(r.isNewBest, true)
  assert.equal(link.balance(), GRADE_REWARD.SSR)
  assert.equal(r.ticket.grade, 'SSR')
  assert.equal(r.ticket.skinId, 'jade')
  assert.equal(r.ticket.dateStr, '2026-12-07')
  assert.ok(r.ticket.code.startsWith('SM-20261207-'))
  assert.ok(r.ticket.motto.length > 0)
  assert.ok(link._ach.includes('merryland.shenma.ssr'))
  const p = s.profile()
  assert.equal(p.totalShows, 1)
  assert.equal(p.bestScore, 100)
  assert.equal(p.bestGrade, 'SSR')
  assert.equal(p.bestCombo, 12)
  assert.deepEqual(p.lastTicket, r.ticket)
  for (let i = 0; i < 8; i++) s.recordShow({ ...PERFECT, hits: 6, maxCombo: 3 })
  const p2 = s.profile()
  assert.equal(p2.totalShows, 9)
  assert.equal(p2.history.length, 6, 'history 只留最近 6 条')
  assert.equal(p2.bestScore, 100, '低分不覆盖最佳')
  assert.equal(p2.bestGrade, 'SSR')
  assert.equal(p2.bestCombo, 12)
  assert.equal(s.recordShow({ ...PERFECT, hits: 6 }).isNewBest, false)
})

test('持久化：写盘读回、null 存储只记内存、损坏与脏字段兜底', () => {
  const st = memStorage()
  const link = fakeLink(50)
  const s = createShenmaStore(link, st, () => 0, () => '2026-12-07')
  s.claimDaily()
  s.selectOrBuyShow('chiyan')
  s.buyCharter()
  s.drawSkin()
  s.recordShow(PERFECT)
  assert.ok(st.getItem(PROFILE_KEY), '有写盘')
  const s2 = createShenmaStore(link, st, () => 0, () => '2026-12-07')
  const p = s2.profile()
  assert.equal(p.selectedShow, 'chiyan')
  assert.equal(p.charterActive, true)
  assert.equal(p.dailyBonusDay, '2026-12-07')
  assert.equal(s2.canClaimDaily(), false, '跨实例防重复领')
  assert.equal(p.ownedSkins.includes('flame'), true)
  assert.equal(p.totalShows, 1)
  assert.equal(p.lastTicket.grade, 'SSR')

  // profile() 是不可变快照
  const snap = s2.profile()
  snap.ownedSkins.push('imperial')
  snap.skinStars.flame = 99
  assert.equal(s2.profile().ownedSkins.includes('imperial'), false)
  assert.equal(s2.profile().skinStars.flame, 0)

  // null 存储：只记内存不抛
  const sm = createShenmaStore(fakeLink(9), null)
  sm.claimDaily()
  assert.equal(sm.profile().dailyBonusDay !== null, true)

  // 损坏 JSON / 非对象 / 脏字段
  assert.deepEqual(parseProfile('不是 json{'), defaultProfile())
  assert.deepEqual(parseProfile('123'), defaultProfile())
  assert.deepEqual(parseProfile(null), defaultProfile())
  const dirty = parseProfile(JSON.stringify({
    selectedShow: 'yueye', // 未解锁 → 回 lijiang
    unlockedShows: ['bogus', 'chiyan', 'chiyan'],
    equippedSkin: 'imperial', // 未拥有 → 回 jade
    ownedSkins: ['flame', 'flame', 'nope'],
    skinStars: { flame: -3, jade: 'x', imperial: 2.9 },
    pity: 999,
    draws: -1,
    bestGrade: 'ZZZ',
    history: [{ code: 'x' }, null],
    lastTicket: { bad: true },
  }))
  assert.equal(dirty.selectedShow, 'lijiang')
  assert.deepEqual(dirty.unlockedShows, ['lijiang', 'chiyan'])
  assert.equal(dirty.equippedSkin, 'jade')
  assert.deepEqual(dirty.ownedSkins, ['jade', 'flame'])
  assert.equal(dirty.skinStars.flame, 0)
  assert.equal(dirty.skinStars.imperial, 2)
  assert.equal(dirty.pity, GACHA_PITY - 1)
  assert.equal(dirty.draws, 0)
  assert.equal(dirty.bestGrade, null)
  assert.deepEqual(dirty.history, [])
  assert.equal(dirty.lastTicket, null)

  // 存储读写抛错也只记内存
  const boom = { getItem() { throw new Error('x') }, setItem() { throw new Error('x') } }
  const sb = createShenmaStore(fakeLink(9), boom)
  assert.equal(sb.claimDaily().ok, true)
})

test('与 createLocalLink 真钱包集成：扣券契约一致', () => {
  const st = memStorage()
  const link = createLocalLink(st)
  const s = createShenmaStore(link, st, () => 0)
  assert.equal(s.balance(), 0)
  assert.equal(s.selectOrBuyShow('chiyan').ok, false)
  s.claimDaily() // +3
  assert.equal(s.balance(), DAILY_BONUS)
  assert.equal(s.drawSkin().ok, true) // -3
  assert.equal(s.balance(), 0)
  assert.equal(s.drawSkin().ok, false)
  s.recordShow({ ...PERFECT, hits: 6, maxCombo: 2 }) // 有回馈
  assert.ok(s.balance() > 0)
})