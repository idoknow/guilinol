import assert from 'node:assert/strict'
import test from 'node:test'
import {
  GACHA_COST,
  GACHA_PITY,
  SURF_ACH,
  SURF_CHARMS,
  SURF_CRAFTS,
  SURF_RANKS,
  SURF_RELICS,
  createSurfEconomy,
  gradeOfScore,
  nextRankInfo,
  percentileOfScore,
} from './economy.ts'
import {createLocalLink} from '../../play/glol-link.ts'

const mkStorage = (init = {}) => {
  const m = new Map(Object.entries(init))
  return {m, getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v))}
}
const setup = (tickets = 0, init = {}) => {
  const st = mkStorage(init)
  const link = createLocalLink(st)
  if (tickets > 0) link.grantTickets(tickets, 'test.fund')
  return {st, link, econ: createSurfEconomy(link, st)}
}
const run = (over = {}) => ({
  score: 2600,
  totalPearls: 12,
  minePearls: 8,
  totalTarget: 11,
  haulAchieved: true,
  perfectDrop: false,
  maxCombo: 4,
  ringsPassed: 2,
  fullClear: false,
  isNight: false,
  charms: [],
  craftId: 'reef',
  ...over,
})

test('目录：四艇价格 / 加成、三加持短说明、六秘宝', () => {
  assert.deepEqual(
    SURF_CRAFTS.map(c => [c.id, c.tier, c.rentCost, c.buyCost, c.scoreMult]),
    [
      ['reef', 'free', 0, 0, 1.0],
      ['jade', 'rare', 5, 25, 1.12],
      ['lava', 'epic', 10, 60, 1.25],
      ['crown', 'legend', 20, 120, 1.4],
    ],
  )
  for (const c of SURF_CRAFTS) assert.ok(c.tag.length <= 4, c.tag)
  assert.deepEqual(
    SURF_CHARMS.map(c => [c.id, c.cost]),
    [
      ['magnet', 2],
      ['double', 3],
      ['turbo', 2],
    ],
  )
  for (const c of SURF_CHARMS) assert.ok(c.brief.length <= 14, c.brief)
  assert.equal(SURF_RELICS.length, 6)
  assert.equal(SURF_RELICS.filter(r => r.kind === 'trail').length, 3)
  assert.equal(SURF_RELICS.filter(r => r.kind === 'crest').length, 3)
  assert.equal(GACHA_COST, 3)
  assert.equal(GACHA_PITY, 8)
})

test('每日打卡：首日 +6、同日防重领、跨日可领、跨实例防重领', () => {
  const {st, econ} = setup()
  const a = econ.claimDailyBonus('2026-12-07')
  assert.deepEqual(a, {ok: true, granted: 6, balance: 6})
  assert.deepEqual(econ.claimDailyBonus('2026-12-07'), {ok: false, granted: 0, balance: 6})
  const econ2 = createSurfEconomy(createLocalLink(st), st)
  assert.equal(econ2.claimDailyBonus('2026-12-07').ok, false, '换实例同日也不重领')
  assert.equal(econ2.claimDailyBonus('2026-12-08').ok, true)
  assert.equal(econ2.state().balance, 12)
})

test('租用：扣券、供下一班、消费后恢复；余额不足绝不扣', () => {
  const {st, link, econ} = setup(10)
  const r = econ.rentCraft('jade')
  assert.deepEqual(r, {ok: true, spent: 5, balance: 5})
  assert.equal(econ.state().rentedCraft, 'jade')
  assert.equal(econ.activeCraft().id, 'jade')
  const no = econ.rentCraft('crown')
  assert.deepEqual(no, {ok: false, need: 20, balance: 5})
  assert.equal(link.balance(), 5, '不足不扣')
  const load = econ.consumeLoadout()
  assert.equal(load.craft.id, 'jade')
  assert.equal(load.spent, 0)
  assert.equal(econ.state().rentedCraft, null)
  assert.equal(econ.activeCraft().id, 'reef', '租用只生效一班')
  assert.equal(JSON.parse(st.m.get('mld.tickets.v1')).spent, 5)
  assert.equal(econ.selectCraft('lava').ok, false, '未拥有不能直接装备')
})

test('买断：扣券、拥有并自动装备、collector 成就顺手发放', () => {
  const {link, econ} = setup(100)
  const b = econ.buyCraft('jade')
  assert.equal(b.ok, true)
  assert.equal(b.spent, 25)
  assert.deepEqual(b.newAchievements, [SURF_ACH.collector.id])
  assert.equal(b.achEarned, 5)
  assert.equal(econ.state().equippedCraft, 'jade')
  assert.deepEqual(econ.state().ownedCrafts, ['reef', 'jade'])
  assert.equal(link.balance(), 100 - 25 + 5)
  const again = econ.buyCraft('jade')
  assert.equal(again.ok, true)
  assert.equal(again.spent, 0, '已拥有不重复扣')
  assert.equal(again.achEarned, 0)
  const poor = setup(1)
  const no = poor.econ.buyCraft('lava')
  assert.deepEqual(no, {ok: false, need: 60, balance: 1})
  assert.equal(poor.link.balance(), 1)
})

test('S 连胜 ≥3：皇冠租 14 / 买 84 七折', () => {
  const {econ} = setup(300)
  for (let k = 0; k < 3; k++) econ.settleRun(run({score: 3600}))
  assert.equal(econ.state().sStreak, 3)
  const r = econ.rentCraft('crown')
  assert.equal(r.ok, true)
  assert.equal(r.spent, 14)
  econ.consumeLoadout()
  const b = econ.buyCraft('crown')
  assert.equal(b.ok, true)
  assert.equal(b.spent, 84)
  // 连胜断了恢复原价
  econ.settleRun(run({score: 100, haulAchieved: false, totalPearls: 3, maxCombo: 0}))
  assert.equal(econ.state().sStreak, 0)
  const poor = setup(19)
  assert.deepEqual(poor.econ.rentCraft('crown'), {ok: false, need: 20, balance: 19})
})

test('加持：勾选不扣钱、标价合计、发船原子扣款、不足降级不阻断', () => {
  const {st, link, econ} = setup(7)
  assert.equal(econ.toggleCharm('magnet'), true)
  assert.equal(econ.toggleCharm('double'), true)
  assert.equal(econ.toggleCharm('turbo'), true)
  assert.equal(link.balance(), 7, '勾选阶段分文不扣')
  assert.equal(econ.previewLoadoutCost(), 7)
  assert.equal(econ.toggleCharm('turbo'), false)
  assert.equal(econ.previewLoadoutCost(), 5)
  econ.toggleCharm('turbo')
  const load = econ.consumeLoadout()
  assert.deepEqual(load.charms, ['magnet', 'double', 'turbo'])
  assert.equal(load.spent, 7)
  assert.deepEqual(load.insufficientCharms, [])
  assert.equal(econ.previewLoadoutCost(), 0, '发船后清空勾选')
  assert.equal(JSON.parse(st.m.get('mld.tickets.v1')).spent, 7)
  // 余额只够 magnet：其余降级跳过，照常发船
  const poor = setup(2)
  poor.econ.toggleCharm('double')
  poor.econ.toggleCharm('magnet')
  poor.econ.toggleCharm('turbo')
  const l2 = poor.econ.consumeLoadout()
  assert.deepEqual(l2.charms, ['magnet'])
  assert.deepEqual(l2.insufficientCharms, ['double', 'turbo'])
  assert.equal(l2.spent, 2)
  assert.equal(l2.craft.id, 'reef')
  assert.equal(poor.link.balance(), 0)
})

test('盲盒：余额不足不扣；同 seed 同结果；新秘宝自动装备', () => {
  const poor = setup(2)
  assert.deepEqual(poor.econ.drawGacha(1), {ok: false, need: 3, balance: 2})
  assert.equal(poor.st.m.get('mld.tickets.v1') !== undefined, true)
  assert.equal(JSON.parse(poor.st.m.get('mld.tickets.v1')).spent, 0)
  const a = setup(3).econ.drawGacha(777)
  const b = setup(3).econ.drawGacha(777)
  assert.deepEqual(a, b, '确定性')
  let relicSeed = null
  for (let s = 1; s < 500 && relicSeed === null; s++) {
    const r = setup(3).econ.drawGacha(s)
    if (r.ok && r.kind === 'relic' && !r.dup) relicSeed = s
  }
  assert.ok(relicSeed !== null, '500 个 seed 内必出新秘宝')
  const {econ} = setup(3)
  const r = econ.drawGacha(relicSeed)
  assert.equal(r.kind, 'relic')
  assert.equal(r.dup, false)
  assert.equal(econ.state().ownedRelics.includes(r.relic.id), true)
  const equipped = r.relic.kind === 'trail' ? econ.state().equippedTrail : econ.state().equippedCrest
  assert.equal(equipped, r.relic.id, '新秘宝自动装备')
  assert.equal(econ.equipRelic(r.relic.id, r.relic.kind === 'trail' ? 'crest' : 'trail'), false, '类别不符')
  assert.equal(econ.equipRelic(null, r.relic.kind), true)
})

test('盲盒：8 抽硬保底必出秘宝并清零保底计数', () => {
  const ticketSeeds = []
  for (let s = 1; s < 2000 && ticketSeeds.length < GACHA_PITY - 1; s++) {
    const r = setup(GACHA_COST).econ.drawGacha(s)
    if (r.ok && r.kind === 'tickets') ticketSeeds.push(s)
  }
  assert.equal(ticketSeeds.length, GACHA_PITY - 1)
  const {econ} = setup(GACHA_COST * GACHA_PITY)
  for (const s of ticketSeeds) {
    const r = econ.drawGacha(s)
    assert.equal(r.kind, 'tickets')
    assert.ok(r.granted >= 1 && r.granted <= 5, '潮汐返券 1~5')
  }
  assert.equal(econ.state().pityCount, GACHA_PITY - 1)
  const pity = econ.drawGacha(424242)
  assert.equal(pity.ok, true)
  assert.equal(pity.kind, 'relic', '第 8 抽硬保底')
  assert.equal(pity.relic.rarity, 'SSR')
  assert.equal(pity.pityCount, 0)
  assert.equal(econ.state().pityCount, 0)
})

test('盲盒：重复秘宝折算返券（SR 4 / SSR 8）', () => {
  const all = SURF_RELICS.map(r => r.id)
  const proFull = {ownedRelics: all, pityCount: GACHA_PITY - 1}
  const ssr = setup(GACHA_COST, {'mld.surf.pro.v1': JSON.stringify(proFull)})
  const r = ssr.econ.drawGacha(99)
  assert.equal(r.kind, 'relic')
  assert.equal(r.relic.rarity, 'SSR')
  assert.equal(r.dup, true)
  assert.equal(r.refund, 8)
  assert.equal(ssr.link.balance(), 8, '扣 3 返 8')
  let srSeed = null
  for (let s = 1; s < 2000 && srSeed === null; s++) {
    const x = setup(GACHA_COST).econ.drawGacha(s)
    if (x.ok && x.kind === 'relic' && x.relic.rarity === 'SR') srSeed = s
  }
  assert.ok(srSeed !== null)
  const sr = setup(GACHA_COST, {'mld.surf.pro.v1': JSON.stringify({ownedRelics: all})})
  const r2 = sr.econ.drawGacha(srSeed)
  assert.equal(r2.kind, 'relic')
  assert.equal(r2.relic.rarity, 'SR')
  assert.equal(r2.dup, true)
  assert.equal(r2.refund, 4)
  assert.equal(sr.link.balance(), 4)
})

test('七大成就：一局全触发、赠券合计、二次防重发', () => {
  const {st, econ} = setup(200)
  econ.buyCraft('jade') // collector 先解锁
  const s1 = econ.settleRun(
    run({
      score: 7000,
      totalPearls: 18,
      minePearls: 15,
      perfectDrop: true,
      maxCombo: 12,
      fullClear: true,
      isNight: true,
    }),
  )
  assert.equal(s1.grade, 'SSS')
  assert.deepEqual(
    [...s1.newAchievements].sort(),
    [
      SURF_ACH.comboKing.id,
      SURF_ACH.fullClear.id,
      SURF_ACH.haul.id,
      SURF_ACH.nightRider.id,
      SURF_ACH.perfectDrop.id,
      SURF_ACH.sss.id,
    ].sort(),
  )
  assert.equal(s1.achEarned, 4 + 2 + 4 + 6 + 8 + 4)
  const s2 = econ.settleRun(
    run({
      score: 7000,
      totalPearls: 18,
      minePearls: 15,
      perfectDrop: true,
      maxCombo: 12,
      fullClear: true,
      isNight: true,
    }),
  )
  assert.deepEqual(s2.newAchievements, [])
  assert.equal(s2.achEarned, 0)
  const ach = JSON.parse(st.m.get('mld.tickets.v1')).ach
  for (const a of Object.values(SURF_ACH)) assert.ok(ach.includes(a.id), a.id)
})

test('评级门槛与称号、百分位分段单调、段位晋升', () => {
  assert.equal(gradeOfScore(6800), 'SSS')
  assert.equal(gradeOfScore(6799), 'SS')
  assert.equal(gradeOfScore(5000), 'SS')
  assert.equal(gradeOfScore(4999), 'S')
  assert.equal(gradeOfScore(3600), 'S')
  assert.equal(gradeOfScore(3599), 'A')
  assert.equal(gradeOfScore(2200), 'A')
  assert.equal(gradeOfScore(2199), 'B')
  assert.equal(gradeOfScore(0), 'B')
  const bands = [
    [0, 2199, 42, 65],
    [2200, 3599, 66, 81],
    [3600, 4999, 82, 92],
    [5000, 6799, 93, 97.5],
    [6800, 20000, 98.2, 99.9],
  ]
  let prev = -1
  for (const [lo, hi, pLo, pHi] of bands) {
    for (const s of [lo, Math.floor((lo + hi) / 2), hi]) {
      const p = percentileOfScore(s)
      assert.ok(p >= pLo - 1e-9 && p <= pHi + 1e-9, `${s} → ${p}`)
      assert.ok(p >= prev, '单调不减')
      assert.equal(Math.round(p * 10) / 10, p, '保留 1 位小数')
      prev = p
    }
  }
  assert.deepEqual(nextRankInfo(0), {rank: SURF_RANKS[0].name, next: SURF_RANKS[1].name, gap: 4000, pct: 0})
  assert.equal(nextRankInfo(9000).pct, 0.5)
  assert.equal(nextRankInfo(4000).rank, SURF_RANKS[1].name)
  assert.deepEqual(nextRankInfo(32000), {rank: SURF_RANKS[3].name, next: null, gap: 0, pct: 1})
  assert.equal(nextRankInfo(99999).pct, 1)
})

test('零打舵低分空局：绝不写 mld.tickets.v1、不发券不给成就', () => {
  const {st, econ} = setup()
  const idle = run({score: 0, totalPearls: 3, minePearls: 3, haulAchieved: false, maxCombo: 0})
  const s = econ.settleRun(idle)
  assert.equal(s.ticketsEarned, 0)
  assert.equal(s.achEarned, 0)
  assert.deepEqual(s.newAchievements, [])
  assert.equal(st.m.get('mld.tickets.v1') ?? null, null, '钱包键保持 null')
  const s2 = econ.settleRun(run({score: 499, totalPearls: 4, haulAchieved: false, maxCombo: 1}))
  assert.equal(s2.ticketsEarned, 0)
  assert.equal(st.m.get('mld.tickets.v1') ?? null, null)
  assert.equal(econ.state().ridesCount, 2, '空局也计班次')
  // 真正玩过（分数 ≥500 / 完美起航 / 连击 ≥2 / 达标）才发新手保底
  const real = setup()
  const s3 = real.econ.settleRun(run({score: 600, totalPearls: 3, haulAchieved: false, maxCombo: 0}))
  assert.equal(s3.ticketsEarned, 2, '首局保底')
  assert.ok(real.st.m.get('mld.tickets.v1'))
  const fresh = setup()
  const s4 = fresh.econ.settleRun(run({score: 0, totalPearls: 3, haulAchieved: false, maxCombo: 0, perfectDrop: true}))
  assert.ok(s4.ticketsEarned >= 2, '完美起航算真玩过')
})

test('结算数学：涂装 / 涡轮加成、双倍 ×2 与满贯暴击、连胜热度向上取整', () => {
  const mult = setup()
  const s = mult.econ.settleRun(
    run({score: 1000, craftId: 'lava', charms: ['turbo'], haulAchieved: false, totalPearls: 3, maxCombo: 0}),
  )
  assert.equal(s.score, 1500, '1000 × 1.25 × 1.2')
  assert.equal(s.grade, 'B')
  const dbl = setup()
  const d = dbl.econ.settleRun(run({score: 2300, charms: ['double'], totalPearls: 18, minePearls: 15}))
  assert.equal(d.ticketsEarned, 10, '(达标 2 ×2) + 暴击 6')
  const noCrit = setup()
  const d2 = noCrit.econ.settleRun(run({score: 2300, charms: ['double'], totalPearls: 18, minePearls: 14}))
  assert.equal(d2.ticketsEarned, 4, '自己不满 15 不暴击')
  const streak = setup()
  const earned = []
  const pcts = []
  for (let k = 0; k < 3; k++) {
    const x = streak.econ.settleRun(run({score: 2300}))
    earned.push(x.ticketsEarned)
    pcts.push(x.streakPct)
  }
  assert.deepEqual(earned, [2, 3, 3], 'ceil(2×1.2)=3、ceil(2×1.5)=3')
  assert.deepEqual(pcts, [0, 0.2, 0.5])
  assert.equal(streak.econ.state().streak, 3)
  const broken = streak.econ.settleRun(run({score: 2300, haulAchieved: false, totalPearls: 3}))
  assert.equal(broken.streak, 0)
  assert.equal(broken.streakPct, 0)
})

test('结算纪录：bestScore / bestCombo / careerScore / 段位 / 百分位回传', () => {
  const {econ} = setup()
  const s1 = econ.settleRun(run({score: 3000, maxCombo: 7}))
  assert.equal(s1.prevBest, 0)
  assert.equal(s1.isNewRecord, true)
  assert.equal(s1.grade, 'A')
  assert.equal(s1.gradeTitle, '逐浪好手')
  const s2 = econ.settleRun(run({score: 2500, maxCombo: 9}))
  assert.equal(s2.prevBest, 3000)
  assert.equal(s2.isNewRecord, false)
  const st = econ.state()
  assert.equal(st.bestScore, 3000)
  assert.equal(st.bestCombo, 9)
  assert.equal(st.careerScore, 5500)
  assert.equal(st.ridesCount, 2)
  assert.equal(s2.rank, '破浪船长')
  assert.equal(s2.nextRank, '火山驯潮者')
  assert.ok(s2.percentile >= 66 && s2.percentile <= 81)
})

test('结算：alreadyCraftScaled 不二次叠乘涂装，rankPct/rankGap 按真实生涯分', () => {
  const scaled = setup()
  const s = scaled.econ.settleRun(
    run({score: 1000, craftId: 'lava', alreadyCraftScaled: true, haulAchieved: false, totalPearls: 3, maxCombo: 0}),
  )
  assert.equal(s.score, 1000, '局内已乘 1.25，结算不再叠乘')
  assert.equal(s.rankPct, 25, '生涯 1000 / 4000 → 25%')
  assert.equal(s.rankGap, 3000)
  const legacy = setup()
  const l = legacy.econ.settleRun(run({score: 1000, craftId: 'lava', haulAchieved: false, totalPearls: 3, maxCombo: 0}))
  assert.equal(l.score, 1250, '默认 false 保持旧语义 1000 × 1.25')
  const turbo = setup()
  const t = turbo.econ.settleRun(
    run({score: 1000, craftId: 'crown', charms: ['turbo'], alreadyCraftScaled: true, haulAchieved: false, totalPearls: 3, maxCombo: 0}),
  )
  assert.equal(t.score, 1200, '已乘涂装时只再叠涡轮 1.2，不乘 1.4')
  const mid = setup(0, {'mld.surf.pro.v1': JSON.stringify({careerScore: 8000})})
  const m = mid.econ.settleRun(run({score: 1000, alreadyCraftScaled: true}))
  assert.equal(m.rank, '破浪船长')
  assert.equal(m.rankPct, 50, '生涯 9000 在 4000..14000 区间正中间')
  assert.equal(m.rankGap, 5000)
  const maxed = setup(0, {'mld.surf.pro.v1': JSON.stringify({careerScore: 32000})})
  const x = maxed.econ.settleRun(run({score: 0, totalPearls: 3, haulAchieved: false, maxCombo: 0}))
  assert.equal(x.rankPct, 100, '满级进度 100')
  assert.equal(x.rankGap, 0, '满级差距 0')
})

test('租艇后换装 / 买断立即生效，不被旧 rented 遮蔽', () => {
  const a = setup(100)
  assert.equal(a.econ.rentCraft('lava').ok, true)
  assert.equal(a.econ.activeCraft().id, 'lava')
  const sel = a.econ.selectCraft('reef')
  assert.equal(sel.ok, true)
  assert.equal(a.econ.state().rentedCraft, null, '换装清空租用')
  assert.equal(a.econ.activeCraft().id, 'reef', '换装立即生效')
  const b = setup(100)
  assert.equal(b.econ.rentCraft('lava').ok, true)
  const buy = b.econ.buyCraft('jade')
  assert.equal(buy.ok, true)
  assert.equal(b.econ.state().rentedCraft, null, '买断清空租用')
  assert.equal(b.econ.activeCraft().id, 'jade', '买断自动装备立即生效')
  assert.equal(b.econ.state().equippedCraft, 'jade')
})

test('持久化：跨实例恢复进度；坏 JSON / 抛错存储安全兜底', () => {
  const {st, econ} = setup(100)
  econ.buyCraft('jade')
  econ.settleRun(run({score: 3000, maxCombo: 6}))
  econ.claimDailyBonus('2026-12-07')
  const econ2 = createSurfEconomy(createLocalLink(st), st)
  const s = econ2.state()
  assert.deepEqual(s.ownedCrafts, ['reef', 'jade'])
  assert.equal(s.equippedCraft, 'jade')
  assert.equal(s.bestScore, 3000)
  assert.equal(s.bestCombo, 6)
  assert.equal(s.careerScore, 3000)
  assert.equal(s.ridesCount, 1)
  assert.equal(econ2.claimDailyBonus('2026-12-07').ok, false)
  const bad = setup(0, {'mld.surf.pro.v1': '{oops', 'mld.tickets.v1': 'garbage'})
  assert.equal(bad.econ.state().equippedCraft, 'reef')
  assert.equal(bad.econ.state().bestScore, 0)
  assert.doesNotThrow(() => bad.econ.settleRun(run()))
  assert.doesNotThrow(() => bad.econ.drawGacha(1))
  const weird = setup(0, {
    'mld.surf.pro.v1': JSON.stringify({
      ownedCrafts: ['reef', 'hacker'],
      equippedCraft: 'hacker',
      ownedRelics: ['trail-coral', 'fake'],
      equippedTrail: 'crest-sun',
      equippedCrest: 'trail-coral',
      pityCount: -5,
      bestScore: 'NaN',
      careerScore: -1,
    }),
  })
  const ws = weird.econ.state()
  assert.deepEqual(ws.ownedCrafts, ['reef'])
  assert.equal(ws.equippedCraft, 'reef')
  assert.deepEqual(ws.ownedRelics, ['trail-coral'])
  assert.equal(ws.equippedTrail, null, '类别不符的装备清掉')
  assert.equal(ws.equippedCrest, null)
  assert.equal(ws.pityCount, 0)
  assert.equal(ws.bestScore, 0)
  const throwing = {
    getItem: () => {
      throw new Error('quota')
    },
    setItem: () => {
      throw new Error('quota')
    },
  }
  const link3 = createLocalLink(throwing)
  const econ3 = createSurfEconomy(link3, throwing)
  assert.doesNotThrow(() => econ3.claimDailyBonus('d'))
  assert.doesNotThrow(() => econ3.settleRun(run()))
  assert.doesNotThrow(() => econ3.buyCraft('jade'))
  const mem = createSurfEconomy(createLocalLink(null), null)
  assert.doesNotThrow(() => mem.settleRun(run()))
  assert.equal(mem.state().ridesCount, 1)
})
