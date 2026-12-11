import assert from 'node:assert/strict'
import {register} from 'node:module'
import test from 'node:test'

// 与 storm.test.mjs 相同的解析钩子：补 .ts 扩展名、把 JSON 包成 ES 模块（只影响本测试进程）。
register(
  'data:text/javascript,' +
    encodeURIComponent(`
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
export async function resolve(spec, ctx, next) {
  if ((spec.startsWith('./') || spec.startsWith('../')) && !/\\.[cm]?[jt]sx?$|\\.json$/.test(spec) && ctx.parentURL?.startsWith('file:')) {
    for (const ext of ['.ts', '/index.ts']) {
      const u = new URL(spec + ext, ctx.parentURL)
      if (existsSync(fileURLToPath(u))) return next(u.href, ctx)
    }
  }
  return next(spec, ctx)
}
export async function load(url, ctx, next) {
  if (url.startsWith('file:') && url.endsWith('.json')) return { format: 'module', source: 'export default ' + readFileSync(fileURLToPath(url), 'utf8'), shortCircuit: true }
  return next(url, ctx)
}`),
)

const {createStormEconomy, STORM_TIERS, STORM_RELICS, CAPTAIN_RANKS, PHOTO_UPGRADE_COST, STORM_STORAGE_KEY} =
  await import('./economy.ts')
const {createLocalLink} = await import('../../play/glol-link.ts')

const memStorage = () => {
  const m = new Map()
  return {
    getItem: k => m.get(k) ?? null,
    setItem: (k, v) => void m.set(k, String(v)),
  }
}

test('3 档出征费用与倍率、秘宝图鉴与军衔表、珍藏升级价', () => {
  assert.deepEqual(STORM_TIERS.free, {
    cost: 0,
    label: '水手航行',
    scoreMult: 1.0,
    rewardMult: 1.0,
    windowBonus: 0,
    relicDropBonus: 0,
    aura: 'sea',
  })
  assert.deepEqual(STORM_TIERS.gilded, {
    cost: 2,
    label: '金翼破浪',
    scoreMult: 1.35,
    rewardMult: 1.6,
    windowBonus: 0.14,
    relicDropBonus: 0.25,
    aura: 'gold',
  })
  assert.deepEqual(STORM_TIERS.poseidon, {
    cost: 5,
    label: '海神金潮',
    scoreMult: 1.75,
    rewardMult: 2.5,
    windowBonus: 0.22,
    relicDropBonus: 0.55,
    aura: 'storm',
  })
  assert.equal(PHOTO_UPGRADE_COST, 3)
  assert.equal(STORM_STORAGE_KEY, 'mld.pirate.storm.v1')
  assert.deepEqual(
    STORM_RELICS.map(r => [r.id, r.rarity]),
    [
      ['compass', 'R'],
      ['kraken_tooth', 'R'],
      ['amber_lantern', 'SR'],
      ['emerald_helm', 'SR'],
      ['thunder_trident', 'SSR'],
      ['crown_of_tides', 'SSR'],
    ],
  )
  assert.deepEqual(
    CAPTAIN_RANKS.map(r => r.label),
    ['见习水手', '破浪舵手', '狂涛大副', '黑潮船长', '怒海龙王'],
  )
})

test('首航金翼体验券自动免扣且只免一次；useTrial=false 走真扣', () => {
  const link = createLocalLink(null)
  const eco = createStormEconomy(link, null)
  assert.equal(eco.state().freeTrialLeft, 1)
  const r1 = eco.activateTier('gilded')
  assert.equal(r1.ok, true)
  assert.equal(r1.spent, 0)
  assert.equal(r1.usedTrial, true)
  assert.equal(r1.balance, 0)
  assert.equal(eco.state().freeTrialLeft, 0)
  const r2 = eco.activateTier('gilded')
  assert.equal(r2.ok, false)
  assert.equal(r2.shortfall, 2)
  assert.equal(link.balance(), 0)
  const eco2 = createStormEconomy(createLocalLink(null), null)
  const r3 = eco2.activateTier('gilded', false)
  assert.equal(r3.ok, false)
  assert.equal(eco2.state().freeTrialLeft, 1)
})

test('扣券不足返回 shortfall 与提示且不误扣；免费档永远可玩', () => {
  const link = createLocalLink(null)
  link.grantTickets(1, 'test')
  const eco = createStormEconomy(link, null)
  const r = eco.activateTier('poseidon')
  assert.equal(r.ok, false)
  assert.equal(r.shortfall, 4)
  assert.equal(r.balance, 1)
  assert.ok(r.hint.length > 0)
  assert.equal(link.balance(), 1)
  const free = eco.activateTier('free')
  assert.equal(free.ok, true)
  assert.equal(free.spent, 0)
})

test('真扣券与高倍返利进入同一 glol-link 钱包', () => {
  const storage = memStorage()
  const link = createLocalLink(storage)
  link.grantTickets(10, 'test')
  const eco = createStormEconomy(link, storage)
  const act = eco.activateTier('poseidon')
  assert.equal(act.ok, true)
  assert.equal(act.spent, 5)
  assert.equal(link.balance(), 5)
  const receipt = eco.settleRun({score: 12000, maxCombo: 14, grade: 'S', tier: 'poseidon', bossesCleared: 3})
  // S 基础 5 × 海神 2.5 × 连胜 1.06 = 13.25 → 13
  assert.equal(receipt.ticketsEarned, 13)
  assert.equal(receipt.balance, 5 + 13)
  assert.equal(link.balance(), receipt.balance)
  assert.ok(receipt.achievements.includes('merryland.storm.first_voyage'))
  assert.ok(receipt.achievements.includes('merryland.storm.boss_slayer'))
  assert.equal(receipt.streak, 1)
})

test('6 枚秘宝收集：连续 2 局未出必保底，集齐 +15 券与怒海龙王称号', () => {
  const link = createLocalLink(null)
  link.grantTickets(1000, 'test')
  const eco = createStormEconomy(link, null)
  let dry = 0
  let completed = null
  let runs = 0
  for (let i = 0; i < 30 && !completed; i++) {
    const before = eco.state().relics.length
    const receipt = eco.settleRun({score: 100 + i, maxCombo: 1, grade: 'C', tier: 'free'})
    runs++
    const after = eco.state().relics.length
    if (after === before) {
      dry++
      assert.ok(dry <= 2, `连续 ${dry} 局未出新秘宝，保底失效`)
    } else {
      dry = 0
      assert.ok(receipt.newRelic)
      assert.ok(STORM_RELICS.some(r => r.id === receipt.newRelic.id))
    }
    if (receipt.collectionCompleted) completed = receipt
  }
  assert.ok(completed, '30 局内必可以集齐（保底每 3 局至少 1 枚）')
  assert.ok(runs <= 18)
  assert.equal(completed.collectionBonus, 15)
  assert.ok(completed.achievements.includes('merryland.storm.relic_master'))
  assert.equal(eco.state().relics.length, 6)
  assert.equal(eco.state().rank.label, '怒海龙王')
})

test('荣耀榜：5 位 NPC 传奇船长分数逐级递进 + 玩家动态排位与超越提示', () => {
  const eco = createStormEconomy(createLocalLink(null), null)
  const board = eco.state().board
  assert.equal(board.length, 6)
  const npcs = board.filter(b => !b.isPlayer)
  const asc = npcs.slice().sort((a, b) => a.score - b.score)
  assert.deepEqual(
    asc.map(b => b.name),
    ['独眼阿彪', '红帆十三娘', '黑潮船长', '南海浪王', '桂江龙爷'],
  )
  for (let i = 1; i < asc.length; i++) assert.ok(asc[i].score > asc[i - 1].score)
  assert.equal(board.find(b => b.isPlayer).rank, 6)
  const receipt = eco.settleRun({score: 40000, maxCombo: 20, grade: 'SSS', tier: 'free'})
  assert.equal(receipt.rankInBoard, 1)
  assert.equal(receipt.beatRival, '桂江龙爷')
  assert.equal(receipt.newBest, true)
  assert.equal(eco.state().board[0].isPlayer, true)
})

test('损坏 localStorage / 抛错存储一律兜底，绝不抛异常', () => {
  const broken = {getItem: () => '{oops not json', setItem: () => {}}
  const eco = createStormEconomy(createLocalLink(null), broken)
  const s = eco.state()
  assert.equal(s.freeTrialLeft, 1)
  assert.deepEqual(s.relics, [])
  assert.equal(s.runs, 0)
  const throwing = {
    getItem: () => {
      throw new Error('denied')
    },
    setItem: () => {
      throw new Error('quota')
    },
  }
  const eco2 = createStormEconomy(createLocalLink(null), throwing)
  assert.equal(eco2.activateTier('gilded').ok, true)
  assert.ok(eco2.settleRun({score: 500, maxCombo: 2, grade: 'C', tier: 'free'}).ticketsEarned >= 1)
  const dirty = {
    getItem: () => JSON.stringify({relics: ['fake', 3, 'compass', 'compass'], runs: -5, freeTrialLeft: 99}),
    setItem: () => {},
  }
  const eco3 = createStormEconomy(createLocalLink(null), dirty)
  assert.deepEqual(eco3.state().relics, ['compass'])
  assert.equal(eco3.state().runs, 0)
  assert.equal(eco3.state().freeTrialLeft, 1)
})

test('鎏金相框：不足给差额；解锁扣 3 返 1 发成就；重复解锁不再扣', () => {
  const link = createLocalLink(null)
  link.grantTickets(2, 'test')
  const eco = createStormEconomy(link, null)
  const bad = eco.unlockGildedPhoto()
  assert.equal(bad.ok, false)
  assert.equal(bad.shortfall, 1)
  assert.equal(link.balance(), 2)
  link.grantTickets(3, 'test')
  const good = eco.unlockGildedPhoto()
  assert.equal(good.ok, true)
  assert.equal(good.spent, 3)
  assert.equal(good.rebate, 1)
  assert.equal(good.balance, 3)
  assert.equal(link.balance(), 3)
  assert.equal(eco.state().gildedPhoto, true)
  const again = eco.unlockGildedPhoto()
  assert.equal(again.ok, true)
  assert.equal(again.already, true)
  assert.equal(again.spent, 0)
  assert.equal(link.balance(), 3)
})

test('今日运势签：同 seed 决定性、SSR +15%、未消费重复摇返回同一签、结算后可再摇', () => {
  const eco = createStormEconomy(createLocalLink(null), null)
  const f1 = eco.rollFortune(123, '2026-12-07')
  const f2 = eco.rollFortune(999, '2026-12-07')
  assert.deepEqual(f1, f2)
  assert.ok(f1.text.length > 0)
  let ssr = null
  for (let seed = 0; seed < 500 && !ssr; seed++) {
    const f = eco.rollFortune(seed, `day-${seed}`)
    if (f.grade === 'SSR') ssr = {seed, day: `day-${seed}`, f}
  }
  assert.ok(ssr, '500 个 seed 内必有 SSR')
  assert.equal(ssr.f.bonus, 0.15)
  eco.settleRun({score: 100, maxCombo: 1, grade: 'C', tier: 'free'})
  assert.equal(eco.state().fortune, null)
  const again = eco.rollFortune(ssr.seed, ssr.day)
  assert.equal(again.grade, 'SSR')
  assert.equal(again.bonus, 0.15)
})
