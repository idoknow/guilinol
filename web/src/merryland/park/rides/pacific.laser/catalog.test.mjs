// 镭射战船商业化纯逻辑：每日赠券、涂装直购、盲盒 8 抽保底 / 返券升星、战备勾选扣费、赏金倍投与连胜、军衔勋章、持久化与坏数据兜底。
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  CHEST_COST, CHEST_PITY, DAILY_BONUS, DUP_REFUND, LEGEND_DUP_REFUND, LOADOUTS, MEDALS, PROFILE_KEY, RANKS, SKINS,
  createLaserStore, defaultProfile, nextRankOfScore, parseProfile, rankOfScore, skinById,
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

/** 契约与 GlolPlayLink 一致的假钱包（不足 → null 不扣），附带发放理由与成就记录。 */
function fakeLink(initial = 0) {
  let bal = initial
  const ach = []
  const grants = []
  return {
    balance: () => bal,
    grantTickets(n, reason) {
      if (Number.isFinite(n) && n > 0) bal += Math.floor(n)
      grants.push({ n, reason })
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
    _grants: grants,
  }
}

/** 一场默认夺冠的对局结算入参。 */
const run = (over = {}) => ({
  hits: 6, score: 500, rank: 1, captain: true, grade: 'S', maxCombo: 3,
  overdriveHits: 0, volcanoKills: 0, bounties: 0, beatPct: 80, bountyBet: false, ...over,
})

test('涂装 / 战备 / 军衔 / 勋章元数据与商业常量', () => {
  assert.deepEqual(SKINS.map(s => s.id), ['totem', 'jade', 'abyss', 'magma', 'sovereign'])
  assert.deepEqual(SKINS.map(s => s.cost), [0, 6, 8, 16, 36])
  assert.deepEqual(SKINS.map(s => s.weight), [0, 34, 34, 22, 10])
  assert.equal(SKINS.reduce((s, k) => s + k.weight, 0), 100)
  assert.equal(SKINS[0].weight, 0, '出厂涂装不参与抽取')
  assert.equal(SKINS[0].rarity, 'classic')
  assert.equal(SKINS[4].rarity, 'legend')
  assert.equal(SKINS[4].name, '皇家海王鎏金号')
  assert.equal(SKINS[1].tagline, '翠玉琉璃装甲 · 碧青离子束')
  for (const s of SKINS) {
    assert.deepEqual(Object.keys(s.palette).sort(), ['beam', 'deck', 'glow', 'hull', 'trail', 'trim'])
    for (const v of Object.values(s.palette)) assert.ok(Number.isInteger(v) && v >= 0 && v <= 0xffffff, `${s.id} 色值合法`)
  }
  assert.deepEqual(LOADOUTS.map(l => l.key), ['bountyBet', 'startOverdrive', 'startTriple'])
  assert.deepEqual(LOADOUTS.map(l => l.cost), [3, 2, 2])
  assert.equal(LOADOUTS[0].brief, '进前三 +7 券 · 拿第一 +12 券')
  assert.deepEqual(RANKS.map(r => r.minScore), [0, 600, 1800, 3800, 7000, 12000, 20000, 32000])
  assert.deepEqual(RANKS.map(r => r.level), [1, 2, 3, 4, 5, 6, 7, 8])
  assert.equal(RANKS[7].name, '传奇海王')
  assert.deepEqual(MEDALS.map(m => m.achId), [
    'merryland.laser.captain', 'merryland.laser.combo5', 'merryland.laser.volcano',
    'merryland.laser.overdrive', 'merryland.laser.sovereign',
  ])
  assert.equal(CHEST_COST, 3)
  assert.equal(CHEST_PITY, 8)
  assert.equal(DUP_REFUND, 1)
  assert.equal(LEGEND_DUP_REFUND, 2)
  assert.equal(DAILY_BONUS, 3)
  assert.equal(PROFILE_KEY, 'mld.laser.profile.v1')
})

test('辅助纯函数：skinById 兜底、军衔按分数取阶、下一阶', () => {
  assert.equal(skinById('magma').name, '火山赤炎号')
  assert.equal(skinById('ghost').id, 'totem', '非法 id 兜底出厂涂装')
  const cases = [[0, '实习水手'], [599, '实习水手'], [600, '破浪炮手'], [1799, '破浪炮手'], [1800, '甲板大副'],
    [3800, '铁甲舰长'], [7000, '巡洋统领'], [12000, '火山猎手'], [20000, '南洋提督'], [32000, '传奇海王'], [999999, '传奇海王']]
  for (const [score, name] of cases) assert.equal(rankOfScore(score).name, name, `${score} 分`)
  assert.equal(rankOfScore(-100).level, 1, '负分兜底最低阶')
  assert.equal(nextRankOfScore(0).minScore, 600)
  assert.equal(nextRankOfScore(600).name, '甲板大副')
  assert.equal(nextRankOfScore(32000), null, '满阶无下一阶')
})

test('每日赠券：首领 +3、同日防重、跨日可再领', () => {
  let day = '2026-12-07'
  const link = fakeLink(0)
  const s = createLaserStore(link, null, undefined, () => day)
  assert.equal(s.canClaimDaily(), true)
  assert.deepEqual(s.claimDaily(), { ok: true, gained: 3, balance: 3 })
  assert.equal(s.canClaimDaily(), false)
  const again = s.claimDaily()
  assert.equal(again.ok, false)
  assert.equal(again.gained, 0)
  assert.equal(link.balance(), 3, '重复领不发放')
  day = '2026-12-08'
  assert.equal(s.canClaimDaily(), true)
  assert.equal(s.claimDaily().balance, 6)
})

test('涂装直购：出厂免费切换、余额不足不扣、扣券永久解锁、再装备不重复扣', () => {
  const link = fakeLink(5)
  const s = createLaserStore(link, null)
  assert.deepEqual(s.equipOrBuySkin('totem'), { ok: true, bought: false, balance: 5 })
  const poor = s.equipOrBuySkin('jade')
  assert.equal(poor.ok, false)
  assert.equal(poor.bought, false)
  assert.equal(poor.need, 1, '6 券涂装差 1 券')
  assert.equal(link.balance(), 5, '不足不扣')
  assert.deepEqual(s.profile().ownedSkins, ['totem'])
  link.grantTickets(10, 'test')
  const bought = s.equipOrBuySkin('jade')
  assert.deepEqual(bought, { ok: true, bought: true, balance: 9 })
  assert.equal(s.profile().equippedSkin, 'jade')
  assert.deepEqual(s.profile().ownedSkins, ['totem', 'jade'])
  assert.deepEqual(s.equipOrBuySkin('totem'), { ok: true, bought: false, balance: 9 })
  assert.deepEqual(s.equipOrBuySkin('jade'), { ok: true, bought: false, balance: 9 }, '已拥有只装备')
  assert.equal(link.balance(), 9)
  assert.equal(s.equipOrBuySkin('ghost').ok, false, '非法 id 拒绝')
})

test('直购传说涂装自动发海王旗舰勋章与成就', () => {
  const link = fakeLink(36)
  const s = createLaserStore(link, null)
  const r = s.equipOrBuySkin('sovereign')
  assert.deepEqual(r, { ok: true, bought: true, balance: 0 })
  assert.deepEqual(s.profile().medals, ['sovereign'])
  assert.deepEqual(link._ach, ['merryland.laser.sovereign'])
  s.equipOrBuySkin('totem')
  s.equipOrBuySkin('sovereign')
  assert.equal(link._ach.length, 1, '成就只解锁一次')
  assert.deepEqual(s.profile().medals, ['sovereign'])
})

test('盲盒：余额不足不扣、8 抽保底传说、pity 归零', () => {
  const link = fakeLink(2)
  const s = createLaserStore(link, null, () => 0)
  const poor = s.drawChest()
  assert.equal(poor.ok, false)
  assert.equal(poor.need, 1)
  assert.equal(poor.pity, 0)
  assert.equal(link.balance(), 2, '不足不扣')
  link.grantTickets(28, 'test')
  for (let i = 1; i <= 7; i++) {
    const r = s.drawChest()
    assert.equal(r.ok, true)
    assert.equal(r.skin.id, 'jade', 'rng 0 恒中权重首位')
    assert.equal(r.isNew, i === 1)
    assert.equal(r.pityTriggered, false)
    assert.equal(r.pity, i)
    assert.equal(r.duplicateRefund, i === 1 ? 0 : DUP_REFUND)
    assert.equal(r.star, i - 1)
  }
  assert.equal(link.balance(), 30 - 21 + 6, '7 抽扣 21 返 6')
  assert.equal(s.profile().equippedSkin, 'jade', '新涂装自动装备')
  const hit = s.drawChest()
  assert.equal(hit.ok, true)
  assert.equal(hit.pityTriggered, true)
  assert.equal(hit.skin.id, 'sovereign', '第 8 抽保底传说')
  assert.equal(hit.isNew, true)
  assert.equal(hit.pity, 0)
  assert.equal(hit.balance, 12)
  assert.equal(s.profile().draws, 8)
  assert.equal(s.profile().pity, 0)
  assert.ok(s.profile().medals.includes('sovereign'))
  assert.ok(link._ach.includes('merryland.laser.sovereign'))
})

test('盲盒：已有传说时保底标记仍触发但按权重抽、传说重复返 2 券升星', () => {
  const storage = memStorage()
  storage.setItem(PROFILE_KEY, JSON.stringify({
    ...defaultProfile(), ownedSkins: ['totem', 'jade', 'sovereign'], pity: CHEST_PITY - 1,
  }))
  const link = fakeLink(9)
  let roll = 0
  const s = createLaserStore(link, storage, () => roll)
  const r = s.drawChest()
  assert.equal(r.pityTriggered, true)
  assert.equal(r.skin.id, 'jade', '已拥有传说不再强送')
  assert.equal(r.isNew, false)
  assert.equal(r.duplicateRefund, DUP_REFUND)
  assert.equal(r.star, 1)
  assert.equal(r.pity, CHEST_PITY - 1, '未出传说 pity 封顶保持')
  assert.equal(r.balance, 7)
  roll = 0.95
  const legend = s.drawChest()
  assert.equal(legend.skin.id, 'sovereign')
  assert.equal(legend.isNew, false)
  assert.equal(legend.duplicateRefund, LEGEND_DUP_REFUND)
  assert.equal(legend.star, 1)
  assert.equal(legend.pity, 0, '抽出传说即归零')
  assert.equal(legend.balance, 6, '扣 3 返 2')
  assert.equal(s.profile().skinStars.sovereign, 1)
})

test('战备勾选：切换计费、开战按序扣费、余额不足部分跳过、扣后清空', () => {
  const link = fakeLink(20)
  const s = createLaserStore(link, null)
  assert.equal(s.armedCost(), 0)
  assert.deepEqual(s.toggleArm('bountyBet'), { armed: true, totalCost: 3 })
  assert.deepEqual(s.toggleArm('startOverdrive'), { armed: true, totalCost: 5 })
  assert.deepEqual(s.toggleArm('startTriple'), { armed: true, totalCost: 7 })
  assert.equal(link.balance(), 20, '勾选暂不扣费')
  assert.deepEqual(s.toggleArm('startTriple'), { armed: false, totalCost: 5 })
  s.toggleArm('startTriple')
  const out = s.consumeLoadoutForBattle()
  assert.deepEqual(out, { startOverdrive: true, startTriple: true, bountyBet: true, spent: 7, skipped: [] })
  assert.equal(link.balance(), 13)
  assert.equal(s.armedCost(), 0, '消耗后清空勾选')
  assert.deepEqual(s.profile().armed, { bountyBet: false, startOverdrive: false, startTriple: false })
  assert.deepEqual(s.consumeLoadoutForBattle(), { startOverdrive: false, startTriple: false, bountyBet: false, spent: 0, skipped: [] })
  assert.equal(link.balance(), 13, '空勾选不扣费')
})

test('战备扣费：余额只够第一项，其余跳过且勾选一律清空', () => {
  const link = fakeLink(4)
  const s = createLaserStore(link, null)
  s.toggleArm('bountyBet')
  s.toggleArm('startOverdrive')
  s.toggleArm('startTriple')
  const out = s.consumeLoadoutForBattle()
  assert.deepEqual(out, { startOverdrive: false, startTriple: false, bountyBet: true, spent: 3, skipped: ['startOverdrive', 'startTriple'] })
  assert.equal(link.balance(), 1)
  assert.equal(s.armedCost(), 0, '未够钱的勾选也取消，防下局误扣')
  assert.deepEqual(s.consumeLoadoutForBattle().skipped, [])
  assert.equal(link.balance(), 1)
})

test('赏金倍投：第 1 名 +12、第 3 名 +7、第 4 名 +0，捡箱赏金照发', () => {
  const cases = [[1, 12, 16], [2, 7, 9], [3, 7, 9], [4, 0, 1], [8, 0, 1]]
  for (const [rank, payout, total] of cases) {
    const link = fakeLink(0)
    const s = createLaserStore(link, null)
    const m = s.settleBattle(run({ rank, captain: rank === 1, bountyBet: true }))
    assert.equal(m.bountyWon, payout, `第 ${rank} 名倍投`)
    assert.equal(m.reward, total)
    assert.equal(link.balance(), total)
    assert.deepEqual(link._grants, [{ n: total, reason: 'merryland:pacific.laser' }])
  }
  const link = fakeLink(0)
  const s = createLaserStore(link, null)
  const m = s.settleBattle(run({ rank: 1, bounties: 2.7, bountyBet: false }))
  assert.equal(m.bountyWon, 2, '捡箱向下取整')
  assert.equal(m.reward, 6, '基础 4 + 捡箱 2')
  assert.equal(s.settleBattle(run({ rank: 5, captain: false, bounties: -3 })).reward, 1, '负数赏金兜底 0')
})

test('连胜加奖：两连胜起 +1，败场清零，最佳连胜留存', () => {
  const link = fakeLink(0)
  const s = createLaserStore(link, null)
  const w1 = s.settleBattle(run({ rank: 1 }))
  assert.equal(w1.winStreak, 1)
  assert.equal(w1.reward, 4)
  const w2 = s.settleBattle(run({ rank: 1 }))
  assert.equal(w2.winStreak, 2)
  assert.equal(w2.reward, 5, '两连胜 +1')
  const w3 = s.settleBattle(run({ rank: 1, bountyBet: true }))
  assert.equal(w3.reward, 17, '4 + 12 + 1')
  const p = s.profile()
  assert.equal(p.wins, 3)
  assert.equal(p.winStreak, 3)
  assert.equal(p.bestWinStreak, 3)
  const lose = s.settleBattle(run({ rank: 2, captain: false }))
  assert.equal(lose.winStreak, 0)
  assert.equal(lose.reward, 2)
  assert.equal(s.profile().bestWinStreak, 3, '最佳连胜不清零')
  assert.equal(s.profile().winStreak, 0)
})

test('军衔晋升：战报按累计战功取阶，最佳纪录与生涯累计只增', () => {
  const link = fakeLink(0)
  const s = createLaserStore(link, null)
  const m1 = s.settleBattle(run({ score: 700, hits: 9, maxCombo: 4, volcanoKills: 2 }))
  assert.equal(m1.rankName, '破浪炮手')
  const m2 = s.settleBattle(run({ rank: 3, captain: false, score: 1200, hits: 5, maxCombo: 2, volcanoKills: 1 }))
  assert.equal(m2.rankName, '甲板大副', '累计 1900 分晋阶')
  const p = s.profile()
  assert.equal(p.careerScore, 1900)
  assert.equal(p.totalBattles, 2)
  assert.equal(p.bestScore, 1200)
  assert.equal(p.bestHits, 9)
  assert.equal(p.bestCombo, 4)
  assert.equal(p.totalVolcanoKills, 3)
  assert.equal(rankOfScore(p.careerScore).name, '甲板大副')
  assert.equal(nextRankOfScore(p.careerScore).name, '铁甲舰长')
})

test('五枚勋章：条件达成同步成就，重复结算不再发', () => {
  const link = fakeLink(40)
  const s = createLaserStore(link, null)
  const m = s.settleBattle(run({ captain: true, maxCombo: 5, volcanoKills: 3, overdriveHits: 5 }))
  assert.deepEqual(m.newMedals, ['captain', 'combo5', 'volcano', 'overdrive'])
  assert.deepEqual(link._ach, [
    'merryland.laser.captain', 'merryland.laser.combo5', 'merryland.laser.volcano', 'merryland.laser.overdrive',
  ])
  s.equipOrBuySkin('sovereign')
  assert.deepEqual(link._ach[4], 'merryland.laser.sovereign')
  const again = s.settleBattle(run({ captain: true, maxCombo: 9, volcanoKills: 4, overdriveHits: 6 }))
  assert.deepEqual(again.newMedals, [], '已解锁勋章不重复发')
  assert.equal(link._ach.length, 5)
  assert.deepEqual(s.profile().medals, ['captain', 'combo5', 'volcano', 'overdrive', 'sovereign'])
  const miss = s.settleBattle(run({ rank: 4, captain: false, maxCombo: 4, volcanoKills: 2, overdriveHits: 4 }))
  assert.deepEqual(miss.newMedals, [])
})

test('战报：唯一短码、判词、历史最多 8 条、快照不可变', () => {
  const link = fakeLink(0)
  const s = createLaserStore(link, null, undefined, () => '2026-12-07')
  const codes = new Set()
  for (let i = 0; i < 11; i++) {
    const m = s.settleBattle(run({ grade: i === 0 ? 'S+' : 'B' }))
    assert.match(m.code, /^MLD-LX-[0-9A-Z]{4}$/)
    assert.equal(codes.has(m.code), false, '短码不重复')
    codes.add(m.code)
    assert.equal(m.dateStr, '2026-12-07')
    assert.equal(m.skinId, 'totem')
    assert.equal(m.skinName, '图腾黄金号')
    assert.equal(m.motto, i === 0 ? '一炮定南洋，海王亦让旗' : '初下南洋，磨炮再战')
  }
  const p = s.profile()
  assert.equal(p.history.length, 8)
  assert.equal(p.lastMemento.code, p.history[0].code, '最新战报在首位')
  assert.equal(p.totalBattles, 11)
  p.ownedSkins.push('jade')
  p.skinStars.jade = 9
  p.history.length = 0
  assert.deepEqual(s.profile().ownedSkins, ['totem'], '快照是深拷贝，外部改动不回写')
  assert.equal(s.profile().skinStars.jade, 0)
  assert.equal(s.profile().history.length, 8)
})

test('持久化：与本地钱包共用存储，跨实例读回档案与余额', () => {
  const storage = memStorage()
  const link = createLocalLink(storage)
  link.grantTickets(40, 'test')
  const s = createLaserStore(link, storage, () => 0, () => '2026-12-07')
  s.claimDaily()
  s.equipOrBuySkin('sovereign')
  s.toggleArm('bountyBet')
  s.settleBattle(run({ bountyBet: true, score: 900 }))
  const link2 = createLocalLink(storage)
  const s2 = createLaserStore(link2, storage, () => 0, () => '2026-12-07')
  const p = s2.profile()
  assert.equal(p.equippedSkin, 'sovereign')
  assert.deepEqual(p.ownedSkins, ['totem', 'sovereign'])
  assert.deepEqual(p.medals, ['sovereign', 'captain'])
  assert.equal(p.careerScore, 900)
  assert.equal(p.totalBattles, 1)
  assert.equal(p.history.length, 1)
  assert.equal(p.dailyBonusDay, '2026-12-07')
  assert.equal(s2.canClaimDaily(), false, '跨实例每日防重')
  assert.deepEqual(p.armed, { bountyBet: true, startOverdrive: false, startTriple: false }, '未开战的勾选留存')
  assert.equal(s2.balance(), link.balance())
  assert.equal(s2.balance(), 40 + 3 - 36 + 16)
})

test('坏数据兜底：损坏 JSON、非法皮肤 id、负数与脏字段一律安全', () => {
  assert.deepEqual(parseProfile('这不是 JSON'), defaultProfile())
  assert.deepEqual(parseProfile(null), defaultProfile())
  assert.deepEqual(parseProfile('[]'), defaultProfile())
  const dirty = parseProfile(JSON.stringify({
    equippedSkin: 'ghost',
    ownedSkins: ['totem', 'ghost', 'jade', 'jade'],
    skinStars: { jade: -3, abyss: 'x', magma: 2.9 },
    armed: { bountyBet: 'yes', startTriple: true },
    pity: 99, draws: -2, totalBattles: -1, wins: -5, careerScore: -50, bestScore: 10.7,
    medals: ['captain', 'bogus', 'captain'],
    dailyBonusDay: 42,
    history: [null, { code: 'x' }, 'junk'],
    lastMemento: { code: 'MLD-LX-AAAA', skinId: 'jade', grade: 'S', rank: -2, score: -9, beatPct: 400 },
  }))
  assert.equal(dirty.equippedSkin, 'totem', '非法装备回出厂')
  assert.deepEqual(dirty.ownedSkins, ['totem', 'jade'])
  assert.equal(dirty.skinStars.jade, 0)
  assert.equal(dirty.skinStars.abyss, 0)
  assert.equal(dirty.skinStars.magma, 2)
  assert.deepEqual(dirty.armed, { bountyBet: false, startOverdrive: false, startTriple: true })
  assert.equal(dirty.pity, CHEST_PITY - 1)
  assert.equal(dirty.draws, 0)
  assert.equal(dirty.totalBattles, 0)
  assert.equal(dirty.careerScore, 0)
  assert.equal(dirty.bestScore, 10)
  assert.deepEqual(dirty.medals, ['captain'])
  assert.equal(dirty.dailyBonusDay, null)
  assert.deepEqual(dirty.history, [])
  assert.equal(dirty.lastMemento.rank, 1)
  assert.equal(dirty.lastMemento.score, 0)
  assert.equal(dirty.lastMemento.beatPct, 100)

  const storage = memStorage()
  storage.setItem(PROFILE_KEY, '{ broken')
  const link = fakeLink(3)
  const s = createLaserStore(link, storage, () => 0, () => '2026-12-07')
  assert.deepEqual(s.profile(), defaultProfile())
  assert.equal(s.claimDaily().ok, true, '损坏档案不影响开局')
  assert.equal(s.drawChest().ok, true)
  assert.equal(s.settleBattle(run()).reward, 4)
})

test('存储抛错 / 无存储：只记内存不抛错，未拥有涂装装备回落', () => {
  const hostile = {
    getItem() { throw new Error('quota') },
    setItem() { throw new Error('quota') },
  }
  const link = fakeLink(3)
  const s = createLaserStore(link, hostile, () => 0, () => '2026-12-07')
  assert.deepEqual(s.profile(), defaultProfile())
  assert.equal(s.claimDaily().balance, 6)
  assert.equal(s.drawChest().ok, true)
  assert.equal(s.settleBattle(run()).reward, 4)
  assert.equal(s.profile().totalBattles, 1)

  const storage = memStorage()
  storage.setItem(PROFILE_KEY, JSON.stringify({ ...defaultProfile(), equippedSkin: 'magma', ownedSkins: ['totem'] }))
  const s2 = createLaserStore(fakeLink(0), storage)
  assert.equal(s2.profile().equippedSkin, 'totem', '装备必须已拥有')
})
