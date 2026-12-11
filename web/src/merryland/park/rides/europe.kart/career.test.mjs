// 卡丁车生涯（career.ts，零 three / DOM）：目录精确值、性能基准、迎新防重、购买与余额不足、
// 投币模式、连胜倍率、每日任务、PB 幽灵、驾照段位、全园百分比、持久化与坏数据兜底、红线自检。
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { createLocalLink } from '../../play/glol-link.ts'
import {
  BENCHMARK_LAP_S, EGG_BONUS, GHOST_BONUS, KART_CAREER_STORAGE_KEY, LICENSES, LIVERIES, PB_BONUS,
  RACE_MODES, TRAIL_FX, UPGRADES, WELCOME_BONUS, computePerfMods, createKartCareer, dailyMissionsOf,
  generateBenchmarkGhost, licenseOf, liverySpec, modeSpec, percentileOf, sampleGhost, trailSpec, upgradeSpec,
} from './career.ts'

const memStorage = () => {
  const m = new Map()
  return {
    getItem: k => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => void m.set(k, String(v)),
    removeItem: k => void m.delete(k),
    raw: m,
  }
}

const setup = (date = '2026-12-07') => {
  const storage = memStorage()
  const link = createLocalLink(storage)
  let day = date
  const career = createKartCareer(link, storage, () => day)
  return { storage, link, career, setDay: d => { day = d }, fund: n => link.grantTickets(n, 'test-fund') }
}

const settleInput = (over = {}) => ({
  mode: 'standard', rank: 1, field: 6, finished: true, lapS: 0, topSpeedKmh: 36,
  driftScore: 0, apexHits: 0, rocketStart: false, beatGhost: false, ghostSamples: null, ...over,
})

const mkGhost = (n, dur, phase = 0) =>
  Array.from({ length: n }, (_, i) => {
    const t = (dur * i) / (n - 1)
    const a = phase + (2 * Math.PI * i) / (n - 1)
    return { t, x: 10 * Math.cos(a), z: 10 * Math.sin(a), yaw: a, roll: 0.05 * Math.sin(a) }
  })

const wrapPi = a => Math.atan2(Math.sin(a), Math.cos(a))

// ── 目录精确值 ───────────────────────────────────────────────────────────────

test('涂装目录：5 款精确色值 / 稀有度 / 价格 / 部件开关', () => {
  assert.deepEqual(LIVERIES.map(l => l.id), ['monza_red', 'lijiang_celadon', 'riviera_ivory', 'obsidian_gt', 'sovereign_gold'])
  const expect = {
    monza_red: { name: '兴安绯红', seal: '红', rarity: 'classic', cost: 0, primary: 0xc82829, stripe: 0xf7edd5, accent: 0x1c2b55, rim: 0xd9dfe6, caliper: 0xe8aa36, flame: 0xff7a22, hasGtWing: false, hasCrown: false },
    lijiang_celadon: { name: '漓江青釉', seal: '釉', rarity: 'rare', cost: 30, primary: 0x1e7a72, stripe: 0xe8cfa0, accent: 0x10282a, rim: 0xd8c28a, caliper: 0xcf3a2b, flame: 0x38e0c4, hasGtWing: false, hasCrown: false },
    riviera_ivory: { name: '摩纳哥象牙金', seal: '雅', rarity: 'rare', cost: 60, primary: 0xede5d2, stripe: 0x1c2b55, accent: 0xcfa14a, rim: 0xcfa14a, caliper: 0xcf3a2b, flame: 0xffd25a, hasGtWing: true, hasCrown: false },
    obsidian_gt: { name: '黑曜碳纤GT', seal: '曜', rarity: 'epic', cost: 120, primary: 0x1e222a, stripe: 0xd83028, accent: 0xc89d42, rim: 0xc89d42, caliper: 0xff3a28, flame: 0xff4824, hasGtWing: true, hasCrown: false },
    sovereign_gold: { name: '鎏金冠军版', seal: '冠', rarity: 'legend', cost: 280, primary: 0xc99838, stripe: 0x182444, accent: 0xf4e3b2, rim: 0xf4e3b2, caliper: 0xd8262a, flame: 0x58d8ff, hasGtWing: true, hasCrown: true },
  }
  for (const l of LIVERIES) assert.deepEqual({ ...l, id: undefined }, { ...expect[l.id], id: undefined }, l.id)
  assert.equal(liverySpec('monza_red').cost, 0)
})

test('特效 / 改装 / 模式目录', () => {
  assert.deepEqual(TRAIL_FX.map(t => [t.id, t.cost]), [['classic_spark', 0], ['azure_arc', 45], ['sakura_drift', 80], ['sovereign_rain', 180]])
  assert.equal(trailSpec('azure_arc').name, '极光星穹焰')
  assert.equal(trailSpec('sakura_drift').name, '欧陆绯樱烟')
  assert.equal(trailSpec('sovereign_rain').name, '鎏金星火雨')
  for (const t of TRAIL_FX) for (const k of ['sparkA', 'sparkB', 'smoke', 'flameCore', 'flameOuter']) assert.ok(Number.isInteger(t[k]) && t[k] >= 0 && t[k] <= 0xffffff)
  assert.deepEqual(UPGRADES.map(u => [u.key, u.name, u.maxLv, [...u.costs]]), [
    ['engine', '增压引擎', 3, [15, 35, 75]],
    ['tires', '热熔漂移胎', 3, [15, 35, 75]],
    ['nitro', '双缸氮气', 3, [20, 45, 90]],
    ['aero', '碳纤空力', 3, [15, 35, 75]],
  ])
  assert.deepEqual(RACE_MODES.map(m => [m.id, m.name, m.seal, m.entryFee, m.topReward, m.turboScale, m.driftMult, m.eliteAi, m.withGhost]), [
    ['standard', '标准排位赛', '排', 0, 15, 1.0, 1.0, false, false],
    ['gold_gp', '黄金涡轮大奖赛', '金', 20, 60, 1.14, 2.5, true, false],
    ['ghost_trial', '车神幽灵挑战', '影', 10, 45, 1.08, 1.5, false, true],
  ])
})

test('性能换算：无改装 + standard 全基准；升级 / 黄金赛阶梯平滑增强且单调', () => {
  const zero = { engine: 0, tires: 0, nitro: 0, aero: 0 }
  const base = computePerfMods(zero, modeSpec('standard'))
  assert.deepEqual(base, { speedMul: 1, chargeMul: 1, boostAddS: 0, gripMul: 1, draftMul: 1, launchMul: 1 })
  const gold = computePerfMods(zero, modeSpec('gold_gp'))
  assert.ok(Math.abs(gold.speedMul - 1.14) < 1e-9)
  assert.ok(gold.boostAddS > 0 && gold.launchMul > 1)
  const keys = ['speedMul', 'chargeMul', 'boostAddS', 'gripMul', 'draftMul', 'launchMul']
  for (const part of ['engine', 'tires', 'nitro', 'aero']) {
    let prev = base
    for (let lv = 1; lv <= 3; lv++) {
      const cur = computePerfMods({ ...zero, [part]: lv }, modeSpec('standard'))
      for (const k of keys) assert.ok(cur[k] >= prev[k] - 1e-12, `${part} lv${lv} ${k} 回落`)
      assert.ok(keys.some(k => cur[k] > prev[k] + 1e-9), `${part} lv${lv} 无增强`)
      prev = cur
    }
  }
  const full = computePerfMods({ engine: 3, tires: 3, nitro: 3, aero: 3 }, modeSpec('gold_gp'))
  for (const k of keys) assert.ok(full[k] > base[k], `满改黄金赛 ${k} 应超基准`)
})

// ── 迎新礼防重 ───────────────────────────────────────────────────────────────

test('迎新试驾礼 +25 只发一次：同存储重建实例不重复发', () => {
  const { storage, link, career } = setup()
  assert.equal(link.balance(), WELCOME_BONUS)
  assert.equal(career.snapshot().balance, WELCOME_BONUS)
  const career2 = createKartCareer(link, storage, () => '2026-12-07')
  assert.equal(link.balance(), WELCOME_BONUS)
  assert.equal(career2.snapshot().balance, WELCOME_BONUS)
  const link3 = createLocalLink(storage)
  createKartCareer(link3, storage, () => '2026-12-07')
  assert.equal(link3.balance(), WELCOME_BONUS)
})

// ── 涂装 / 特效购买与装备 ─────────────────────────────────────────────────────

test('涂装：余额不足拒绝并给 shortfall；购买即装备；已拥有再点只装备不扣钱', () => {
  const { link, career, fund } = setup()
  assert.deepEqual(career.snapshot().liveries, ['monza_red'])
  let r = career.buyOrEquipLivery('lijiang_celadon') // 30 > 25
  assert.deepEqual(r, { ok: false, bought: false, balance: 25, shortfall: 5 })
  assert.equal(career.snapshot().livery, 'monza_red')
  fund(10) // 35
  r = career.buyOrEquipLivery('lijiang_celadon')
  assert.deepEqual(r, { ok: true, bought: true, balance: 5, shortfall: 0 })
  assert.equal(career.snapshot().livery, 'lijiang_celadon')
  r = career.buyOrEquipLivery('lijiang_celadon')
  assert.deepEqual(r, { ok: true, bought: false, balance: 5, shortfall: 0 })
  r = career.buyOrEquipLivery('monza_red')
  assert.equal(r.ok, true)
  assert.equal(r.bought, false)
  assert.equal(career.snapshot().livery, 'monza_red')
  r = career.buyOrEquipLivery('sovereign_gold') // 280
  assert.equal(r.ok, false)
  assert.equal(r.shortfall, 275)
  assert.equal(link.balance(), 5)
})

test('特效：购买 / 装备 / 余额不足', () => {
  const { career, fund } = setup()
  let r = career.buyOrEquipTrail('azure_arc') // 45 > 25
  assert.equal(r.ok, false)
  assert.equal(r.shortfall, 20)
  fund(100) // 125
  r = career.buyOrEquipTrail('azure_arc')
  assert.deepEqual(r, { ok: true, bought: true, balance: 80, shortfall: 0 })
  assert.equal(career.snapshot().trail, 'azure_arc')
  r = career.buyOrEquipTrail('sakura_drift') // 80
  assert.equal(r.ok, true)
  assert.equal(r.balance, 0)
  r = career.buyOrEquipTrail('sovereign_rain') // 180 > 0
  assert.equal(r.ok, false)
  assert.equal(r.shortfall, 180)
  r = career.buyOrEquipTrail('classic_spark')
  assert.equal(r.ok, true)
  assert.equal(r.bought, false)
  assert.equal(career.snapshot().trail, 'classic_spark')
})

// ── 性能改装 ─────────────────────────────────────────────────────────────────

test('改装：逐级扣费到满级，满级拒绝，余额不足给 shortfall', () => {
  const { career, fund } = setup()
  fund(200) // 225
  assert.deepEqual(career.upgradePart('engine'), { ok: true, level: 1, balance: 210, shortfall: 0 })
  assert.deepEqual(career.upgradePart('engine'), { ok: true, level: 2, balance: 175, shortfall: 0 })
  assert.deepEqual(career.upgradePart('engine'), { ok: true, level: 3, balance: 100, shortfall: 0 })
  const maxed = career.upgradePart('engine')
  assert.equal(maxed.ok, false)
  assert.equal(maxed.level, 3)
  assert.equal(maxed.balance, 100)
  assert.deepEqual(career.snapshot().upgrades, { engine: 3, tires: 0, nitro: 0, aero: 0 })
  assert.equal(upgradeSpec('nitro').costs[0], 20)
  assert.equal(career.upgradePart('nitro').ok, true) // 100 − 20 = 80
  assert.equal(career.upgradePart('tires').ok, true) // 65
  assert.equal(career.upgradePart('aero').ok, true) // 50
})

test('改装：余额不足不升级', () => {
  const { career } = setup() // 25
  assert.equal(career.upgradePart('nitro').ok, true) // 20 → 5
  const r = career.upgradePart('engine') // 15 > 5
  assert.deepEqual(r, { ok: false, level: 0, balance: 5, shortfall: 10 })
  assert.equal(career.snapshot().upgrades.engine, 0)
})

// ── 投币模式 ─────────────────────────────────────────────────────────────────

test('投币模式：免费直接 ok；付费扣币记 paidMode；不足给 shortfall；consume 一次性', () => {
  const { link, career } = setup() // 25
  assert.equal(career.consumePaidMode(), 'standard') // 未付回退
  let r = career.payForEntry('standard')
  assert.deepEqual(r, { ok: true, balance: 25, shortfall: 0 })
  assert.equal(career.consumePaidMode(), 'standard')
  career.upgradePart('nitro') // 25 − 20 = 5
  r = career.payForEntry('gold_gp') // 20 > 5
  assert.deepEqual(r, { ok: false, balance: 5, shortfall: 15 })
  assert.equal(career.consumePaidMode(), 'standard') // 没付成功不记
  link.grantTickets(20, 'test-fund') // 25
  r = career.payForEntry('gold_gp')
  assert.deepEqual(r, { ok: true, balance: 5, shortfall: 0 })
  assert.equal(career.snapshot().paidMode, 'gold_gp')
  assert.equal(career.consumePaidMode(), 'gold_gp')
  assert.equal(career.consumePaidMode(), 'standard') // 已消耗
  r = career.payForEntry('ghost_trial') // 10 > 5
  assert.equal(r.ok, false)
  assert.equal(r.shortfall, 5)
  career.selectMode('ghost_trial')
  assert.equal(career.snapshot().mode, 'ghost_trial')
})

// ── 结算：名次奖券 / 连胜 / PB / 幽灵 ─────────────────────────────────────────

test('结算：名次奖券按模式发进钱包，连胜加成封顶 +15，断败清零', () => {
  const { link, career } = setup()
  let bal = WELCOME_BONUS
  const totals = []
  for (let i = 1; i <= 7; i++) {
    const rep = career.settleRace(settleInput())
    assert.equal(rep.placeReward, 15)
    assert.equal(rep.streak, i)
    assert.equal(rep.streakBonus, Math.min(i - 1, 5) * 3)
    assert.equal(rep.total, 15 + rep.streakBonus)
    bal += rep.total
    totals.push(rep.total)
    assert.equal(link.balance(), bal)
  }
  assert.deepEqual(totals, [15, 18, 21, 24, 27, 30, 30])
  const lose = career.settleRace(settleInput({ rank: 2 }))
  assert.equal(lose.streak, 0)
  assert.equal(lose.streakBonus, 0)
  assert.equal(lose.placeReward, 9) // round(15 × 0.6)
  assert.equal(career.settleRace(settleInput({ rank: 4 })).placeReward, 2) // round(15 × 0.15)
  assert.equal(career.settleRace(settleInput({ finished: false, rank: 6 })).placeReward, 0)
  const snap = career.snapshot()
  assert.equal(snap.races, 10)
  assert.equal(snap.wins, 7)
  assert.equal(snap.streak, 0)
})

test('结算：黄金赛头奖 60、幽灵挑战击败幽灵 +20、破 PB +15', () => {
  const { link, career, fund } = setup()
  fund(100)
  career.payForEntry('gold_gp')
  const before = link.balance()
  const rep = career.settleRace(settleInput({ mode: 'gold_gp', lapS: 14, ghostSamples: mkGhost(20, 14) }))
  assert.equal(rep.placeReward, 60)
  assert.equal(rep.pbBonus, PB_BONUS)
  assert.equal(rep.newBestLap, true)
  assert.equal(rep.total, 75)
  assert.equal(link.balance(), before + 75)
  const rep2 = career.settleRace(settleInput({ mode: 'ghost_trial', beatGhost: true, lapS: 15 }))
  assert.equal(rep2.placeReward, 45)
  assert.equal(rep2.ghostBonus, GHOST_BONUS)
  assert.equal(rep2.pbBonus, 0) // 15 > 14 不是 PB
  assert.equal(rep2.streakBonus, 3) // 两连胜
  assert.equal(rep2.total, 68)
  const rep3 = career.settleRace(settleInput({ beatGhost: true, finished: false }))
  assert.equal(rep3.ghostBonus, 0) // 未完赛不给
})

test('结算：XP / 纪录 / 驾照 / 百分比随场次推进', () => {
  const { career } = setup()
  const rep = career.settleRace(settleInput({ lapS: 13, driftScore: 600, topSpeedKmh: 40 }))
  assert.ok(rep.xpGain > 0)
  assert.equal(rep.license.code, licenseOf(rep.xpGain, 13).code)
  assert.ok(Math.abs(rep.percentile - percentileOf(13)) < 1e-9)
  const snap = career.snapshot()
  assert.equal(snap.bestLapS, 13)
  assert.equal(snap.bestSpeedKmh, 40)
  assert.equal(snap.bestDriftScore, 600)
  assert.equal(snap.xp, rep.xpGain)
})

// ── 每日任务 ─────────────────────────────────────────────────────────────────

test('每日任务：同日期确定性 3 条，不同日期会换组合', () => {
  const a = dailyMissionsOf('2026-12-07')
  const b = dailyMissionsOf('2026-12-07')
  assert.deepEqual(a, b)
  assert.equal(a.length, 3)
  assert.equal(new Set(a.map(m => m.kind)).size, 3)
  for (const m of a) {
    assert.equal(m.id, `2026-12-07-${m.kind}`)
    assert.ok(m.target > 0 && m.reward > 0)
    assert.equal(m.progress, 0)
    assert.equal(m.claimed, false)
  }
  const sets = new Set()
  for (let d = 1; d <= 10; d++) sets.add(dailyMissionsOf(`2026-12-${String(d).padStart(2, '0')}`).map(m => m.kind).join(','))
  assert.ok(sets.size > 1, '10 天任务组合应有变化')
})

test('每日任务：完赛自动推进各类任务，达标可领奖、重复领拒绝、跨天重置', () => {
  const { link, career, setDay } = setup()
  const kinds = career.snapshot().missions.map(m => m.kind)
  assert.equal(kinds.length, 3)
  for (let i = 0; i < 3; i++) {
    career.settleRace(settleInput({ lapS: 12, driftScore: 2000, apexHits: 20, rocketStart: true }))
  }
  const snap = career.snapshot()
  for (const m of snap.missions) assert.ok(m.progress >= m.target, `${m.kind} 未达标：${m.progress}/${m.target}`)
  let bal = link.balance()
  for (const m of snap.missions) {
    const r = career.claimMission(m.id)
    assert.equal(r.ok, true, m.id)
    assert.equal(r.reward, m.reward)
    bal += m.reward
    assert.equal(r.balance, bal)
    const again = career.claimMission(m.id)
    assert.deepEqual(again, { ok: false, reward: 0, balance: bal })
  }
  assert.equal(career.claimMission('不存在的任务').ok, false)
  setDay('2026-12-08')
  const next = career.snapshot().missions
  for (const m of next) {
    assert.ok(m.id.startsWith('2026-12-08-'))
    assert.equal(m.progress, 0)
    assert.equal(m.claimed, false)
  }
})

test('每日任务：未达标领不了', () => {
  const { career } = setup()
  const m = career.snapshot().missions[0]
  assert.deepEqual(career.claimMission(m.id), { ok: false, reward: 0, balance: WELCOME_BONUS })
})

// ── 反应彩蛋 ─────────────────────────────────────────────────────────────────

test('反应彩蛋：当日首破 ≤0.22s 赏 +10，一天一次，跨天重置', () => {
  const { link, career, setDay } = setup()
  assert.deepEqual(career.recordEggReaction(0.3), { bonus: 0, firstToday: false })
  assert.deepEqual(career.recordEggReaction(0), { bonus: 0, firstToday: false })
  assert.deepEqual(career.recordEggReaction(NaN), { bonus: 0, firstToday: false })
  const r = career.recordEggReaction(0.21)
  assert.deepEqual(r, { bonus: EGG_BONUS, firstToday: true })
  assert.equal(link.balance(), WELCOME_BONUS + EGG_BONUS)
  assert.equal(career.snapshot().eggClaimedToday, true)
  assert.deepEqual(career.recordEggReaction(0.1), { bonus: 0, firstToday: false })
  assert.equal(link.balance(), WELCOME_BONUS + EGG_BONUS)
  setDay('2026-12-08')
  assert.equal(career.snapshot().eggClaimedToday, false)
  assert.deepEqual(career.recordEggReaction(0.22), { bonus: EGG_BONUS, firstToday: true })
})

// ── 驾照段位 / 全园百分比 ─────────────────────────────────────────────────────

test('驾照：XP 与最快圈双门槛', () => {
  assert.equal(licenseOf(0, 0).code, 'D')
  assert.equal(licenseOf(9999, 0).code, 'D') // 无 PB 只拿 D
  assert.equal(licenseOf(100, 12).code, 'C') // XP 不够 B
  assert.equal(licenseOf(2000, 14).code, 'A') // 圈速不够 S
  assert.equal(licenseOf(900, 13.2).code, 'S')
  assert.equal(licenseOf(1800, 12.6).code, 'LEGEND')
  assert.equal(licenseOf(1799, 12.6).code, 'S')
  assert.equal(licenseOf(2000, 12.61).code, 'S')
  for (let i = 1; i < LICENSES.length; i++) {
    assert.ok(LICENSES[i].minXp > LICENSES[i - 1].minXp)
    assert.ok(LICENSES[i].maxLapS < LICENSES[i - 1].maxLapS)
  }
})

test('全园百分比：锚点命中、单调递减、夹 [5, 99.9]', () => {
  const anchors = [[11.2, 99.7], [12.6, 96.5], [13.8, 85], [15.2, 58], [18, 20]]
  for (const [lap, pct] of anchors) assert.ok(Math.abs(percentileOf(lap) - pct) < 0.05, `${lap}s → ${percentileOf(lap)} 应 ≈ ${pct}`)
  let prev = Infinity
  for (let lap = 9; lap <= 26; lap += 0.05) {
    const p = percentileOf(lap)
    assert.ok(p <= prev + 1e-9, `非单调：${lap}s`)
    assert.ok(p >= 5 && p <= 99.9)
    prev = p
  }
  assert.equal(percentileOf(0), 5)
  assert.equal(percentileOf(NaN), 5)
  assert.ok(percentileOf(8) > 99)
  assert.ok(percentileOf(60) < 5.01)
})

// ── 幽灵轨迹 ─────────────────────────────────────────────────────────────────

test('标杆幽灵：12.60s、采样密集、位置连续、越界夹端点', () => {
  const g = generateBenchmarkGhost()
  assert.ok(g.length >= 120)
  assert.equal(g[0].t, 0)
  assert.ok(Math.abs(g[g.length - 1].t - BENCHMARK_LAP_S) < 1e-9)
  assert.equal(generateBenchmarkGhost(), g) // 记忆化同一份
  const out = { x: 0, z: 0, yaw: 0, roll: 0 }
  const out2 = { x: 0, z: 0, yaw: 0, roll: 0 }
  for (let t = 0; t < 12.5; t += 0.05) {
    assert.equal(sampleGhost(g, t, out), true)
    assert.equal(sampleGhost(g, t + 0.002, out2), true)
    assert.ok(Math.hypot(out2.x - out.x, out2.z - out.z) < 0.06, `t=${t} 位置跳变`)
    assert.ok(Math.abs(wrapPi(out2.yaw - out.yaw)) < 0.06, `t=${t} 偏航跳变`)
    assert.ok(Math.abs(out.roll) <= 0.14 + 1e-9)
  }
  assert.equal(sampleGhost(g, -1, out), false)
  assert.equal(out.x, g[0].x)
  assert.equal(sampleGhost(g, 99, out), false)
  assert.equal(out.x, g[g.length - 1].x)
  assert.equal(sampleGhost([], 0, out), false)
})

test('幽灵采样：线性插值精确、偏航走最短弧跨 ±π', () => {
  const out = { x: 0, z: 0, yaw: 0, roll: 0 }
  const line = [{ t: 0, x: 0, z: 0, yaw: 3.0, roll: 0 }, { t: 1, x: 10, z: -4, yaw: -3.0, roll: 0.2 }]
  assert.equal(sampleGhost(line, 0.25, out), true)
  assert.ok(Math.abs(out.x - 2.5) < 1e-9)
  assert.ok(Math.abs(out.z + 1) < 1e-9)
  assert.ok(Math.abs(out.roll - 0.05) < 1e-9)
  assert.equal(sampleGhost(line, 0.5, out), true)
  assert.ok(Math.abs(wrapPi(out.yaw - Math.PI)) < 1e-6, `最短弧应过 π，实得 ${out.yaw}`)
  const one = [{ t: 2, x: 7, z: 8, yaw: 1, roll: 0.1 }]
  assert.equal(sampleGhost(one, 2, out), true)
  assert.deepEqual(out, { x: 7, z: 8, yaw: 1, roll: 0.1 })
})

test('PB 幽灵：破纪录才覆盖轨迹与目标秒数', () => {
  const { career } = setup()
  const gA = mkGhost(30, 14, 0)
  const gB = mkGhost(30, 13, 1)
  const gC = mkGhost(30, 15, 2)
  career.settleRace(settleInput({ lapS: 14, ghostSamples: gA }))
  let snap = career.snapshot()
  assert.deepEqual(snap.ghost, gA)
  assert.equal(snap.ghostTargetS, 14)
  career.settleRace(settleInput({ lapS: 13, ghostSamples: gB }))
  snap = career.snapshot()
  assert.deepEqual(snap.ghost, gB)
  assert.equal(snap.ghostTargetS, 13)
  const rep = career.settleRace(settleInput({ lapS: 15, ghostSamples: gC }))
  assert.equal(rep.newBestLap, false)
  snap = career.snapshot()
  assert.deepEqual(snap.ghost, gB)
  assert.equal(snap.ghostTargetS, 13)
})

test('无 PB 时活跃幽灵回退内置标杆 12.6s', () => {
  const { career } = setup()
  const snap = career.snapshot()
  assert.equal(snap.ghost, generateBenchmarkGhost())
  assert.equal(snap.ghostTargetS, BENCHMARK_LAP_S)
})

// ── 持久化 / 坏数据兜底 ───────────────────────────────────────────────────────

test('持久化：重建实例恢复涂装 / 改装 / 模式 / 纪录，迎新不重发', () => {
  const { storage, link, career, fund } = setup()
  fund(300)
  career.buyOrEquipLivery('riviera_ivory')
  career.buyOrEquipTrail('azure_arc')
  career.upgradePart('engine')
  career.upgradePart('engine')
  career.selectMode('gold_gp')
  career.payForEntry('gold_gp')
  career.settleRace(settleInput({ lapS: 13.5, driftScore: 900, ghostSamples: mkGhost(25, 13.5) }))
  const before = career.snapshot()
  const bal = link.balance()
  const career2 = createKartCareer(link, storage, () => '2026-12-07')
  const after = career2.snapshot()
  assert.equal(link.balance(), bal) // 迎新不重发
  assert.equal(after.livery, 'riviera_ivory')
  assert.deepEqual(after.liveries, before.liveries)
  assert.equal(after.trail, 'azure_arc')
  assert.deepEqual(after.upgrades, { engine: 2, tires: 0, nitro: 0, aero: 0 })
  assert.equal(after.mode, 'gold_gp')
  assert.equal(after.paidMode, 'gold_gp')
  assert.equal(after.bestLapS, 13.5)
  assert.equal(after.xp, before.xp)
  assert.deepEqual(after.ghost, before.ghost)
  assert.equal(career2.consumePaidMode(), 'gold_gp')
})

test('坏数据兜底：JSON 损坏回默认；字段越界逐项夹回', () => {
  const { storage, link } = setup()
  const bal = link.balance()
  storage.setItem(KART_CAREER_STORAGE_KEY, '{这不是 JSON')
  const career = createKartCareer(link, storage, () => '2026-12-07')
  const snap = career.snapshot()
  assert.equal(snap.livery, 'monza_red')
  assert.deepEqual(snap.upgrades, { engine: 0, tires: 0, nitro: 0, aero: 0 })
  assert.equal(snap.bestLapS, 0)
  assert.equal(link.balance(), bal + WELCOME_BONUS) // 标记丢了按新档兜底
  storage.setItem(KART_CAREER_STORAGE_KEY, JSON.stringify({
    welcomeGranted: true,
    liveries: ['monza_red', 'hacker_paint'],
    livery: 'hacker_paint',
    trails: 'not-an-array',
    trail: 'nope',
    upgrades: { engine: 99, tires: -2, nitro: 'x', aero: 1.9 },
    mode: ' turbo',
    paidMode: 'free_money',
    xp: -5,
    bestLapS: -3,
    ghost: { junk: true },
    missions: 'bad',
  }))
  const bal2 = link.balance()
  const career2 = createKartCareer(link, storage, () => '2026-12-07')
  const s2 = career2.snapshot()
  assert.equal(link.balance(), bal2) // welcomeGranted 在，不重发
  assert.deepEqual(s2.liveries, ['monza_red'])
  assert.equal(s2.livery, 'monza_red')
  assert.deepEqual(s2.trails, ['classic_spark'])
  assert.equal(s2.trail, 'classic_spark')
  assert.deepEqual(s2.upgrades, { engine: 3, tires: 0, nitro: 0, aero: 1 })
  assert.equal(s2.mode, 'standard')
  assert.equal(s2.paidMode, null)
  assert.equal(s2.xp, 0)
  assert.equal(s2.bestLapS, 0)
  assert.equal(s2.ghost, generateBenchmarkGhost())
  assert.equal(s2.missions.length, 3)
})

test('无存储（null）纯内存可用；存储读写抛错不崩', () => {
  const link = createLocalLink(null)
  const career = createKartCareer(link, null, () => '2026-12-07')
  assert.equal(career.snapshot().balance, WELCOME_BONUS)
  career.upgradePart('engine')
  assert.equal(career.snapshot().upgrades.engine, 1)
  const throwing = {
    getItem: () => { throw new Error('读不了') },
    setItem: () => { throw new Error('写不了') },
  }
  const career2 = createKartCareer(link, throwing, () => '2026-12-07')
  assert.equal(career2.snapshot().livery, 'monza_red')
  assert.equal(career2.upgradePart('tires').ok, true)
})

// ── 红线自检（no-blocky） ─────────────────────────────────────────────────────

test('红线：career.ts 无 skin 标识符 / 八面体 / 肤色 hex，涂装一律 livery', () => {
  const src = readFileSync(new URL('./career.ts', import.meta.url), 'utf8')
  assert.ok(!/skin/i.test(src), '出现 skin 字样')
  assert.ok(!/OctahedronGeometry/.test(src))
  const banned = ['e0b48f', 'e8b894', 'f3d7bf', 'e9c3a1', 'dcb08a', 'c99772', 'a97b58', 'e6c2a0', 'f3d2b4', 'e8b48a', 'f0c8a0']
  for (const h of banned) assert.ok(!new RegExp(`0x${h}\\b`, 'i').test(src), `肤色 hex 0x${h}`)
  assert.ok(/LiveryId/.test(src) && /liverySpec/.test(src))
})