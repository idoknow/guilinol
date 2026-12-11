// 梦幻城堡 L0 商业与玩法纯逻辑单测：三档礼遇扣券 / 主题门禁 / 立体书 / 四幕音游 / 徽章里程碑 / 持久化合并。
import { register } from 'node:module'
register('data:text/javascript,' + encodeURIComponent(`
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
}`))

import assert from 'node:assert/strict'
import test from 'node:test'
import { CASTLE_STORAGE_KEY, CUE_WINDOW, EMBLEM_MILESTONES, PASS_TIERS, STAR_CUES } from './contract.ts'
import { createLocalLink } from '../../play/glol-link.ts'
import {
  BOOK_COMPLETE_BONUS,
  DEFAULT_WISH,
  FIRST_CLEAR_BONUS,
  createCastleRules,
  defaultCastleProfile,
  parseCastleProfile,
} from './rules.ts'

function memStorage(seed = {}) {
  const m = new Map(Object.entries(seed))
  return {
    getItem: k => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => void m.set(k, String(v)),
    removeItem: k => void m.delete(k),
  }
}

/** 契约与 GlolPlayLink 一致的假钱包（不足 → null 不扣），附带成就与扣发流水。 */
function fakeLink(initial = 0) {
  let bal = initial
  const ach = []
  const log = []
  return {
    balance: () => bal,
    grantTickets(n, reason) {
      if (Number.isFinite(n) && n > 0) bal += Math.floor(n)
      log.push(['grant', Math.floor(n), reason])
      return bal
    },
    spendTickets(n, reason) {
      if (!Number.isSafeInteger(n) || n <= 0 || bal < n) return null
      bal -= n
      log.push(['spend', n, reason])
      return bal
    },
    achievement(id) {
      if (ach.includes(id)) return false
      ach.push(id)
      return true
    },
    friends: () => [],
    _ach: ach,
    _log: log,
  }
}

/** 全 perfect 跑完一局（逐节点 stepTour + triggerStarHit），返回结算。 */
function perfectRun(rules, night = 0) {
  rules.beginTour(night)
  for (const cue of STAR_CUES) {
    rules.stepTour(cue.timeS, 1 / 60, night)
    const r = rules.triggerStarHit(cue.timeS)
    assert.equal(r.hit, true)
    assert.equal(r.judgement, 'perfect')
  }
  rules.stepTour(39.9, 1 / 60, night)
  return rules.finishTour(night)
}

/** 前 n 个节点命中（其中末尾 good 个按 good 窗口踩），其余超时 miss。 */
function runWithHits(n, good = 0) {
  const link = fakeLink(0)
  const rules = createCastleRules(link, null)
  rules.beginTour(0)
  for (let i = 0; i < n; i++) {
    const t = STAR_CUES[i].timeS + (i >= n - good ? 0.6 : 0)
    rules.stepTour(t, 1 / 60, 0)
    assert.equal(rules.triggerStarHit(t).hit, true)
  }
  rules.stepTour(39.9, 1 / 60, 0)
  return { s: rules.finishTour(0), link, rules }
}

test('默认档案与脏数据逐字段兜底', () => {
  const d = defaultCastleProfile()
  assert.equal(d.visits, 0)
  assert.equal(d.bestGrade, null)
  assert.equal(d.activeTheme, 'champagne')
  assert.equal(d.sovereignUnlocked, false)
  assert.equal(d.customWish, DEFAULT_WISH)
  assert.deepEqual(d.emblems, [])
  assert.deepEqual(parseCastleProfile('不是 json{'), d)
  assert.deepEqual(parseCastleProfile('123'), d)
  assert.deepEqual(parseCastleProfile(null), d)
  const dirty = parseCastleProfile(JSON.stringify({
    visits: -3,
    bestScore: 2.9,
    bestGrade: 'ZZZ',
    emblems: ['first_star', 'first_star', 'bogus'],
    claimedMilestones: [3, 3, 5, 'x'],
    bookSeen: [0, 0, 9, 'x', 3],
    activeTheme: 'roseAurora',
    sovereignUnlocked: false,
    serialSeq: -1,
    customWish: '   ',
  }))
  assert.equal(dirty.visits, 0)
  assert.equal(dirty.bestScore, 2)
  assert.equal(dirty.bestGrade, null)
  assert.deepEqual(dirty.emblems, ['first_star'])
  assert.deepEqual(dirty.claimedMilestones, [3])
  assert.deepEqual(dirty.bookSeen, [0, 3])
  assert.equal(dirty.activeTheme, 'champagne', '未加冕的稀世主题兜底回香槟金')
  assert.equal(dirty.serialSeq, 0)
  assert.equal(dirty.customWish, DEFAULT_WISH)
  const crowned = parseCastleProfile(JSON.stringify({ activeTheme: 'guilinJade', sovereignUnlocked: true }))
  assert.equal(crowned.activeTheme, 'guilinJade')
})

test('三档礼遇：免费直切、不足拒绝且不扣不改档、实扣与防重复扣、reason 契约', () => {
  const link = fakeLink(4)
  const rules = createCastleRules(link, null)
  assert.deepEqual(rules.selectPass('standard'), { ok: true, balance: 4, tier: 'standard' })
  const poor = rules.selectPass('royal')
  assert.equal(poor.ok, false)
  assert.equal(poor.reason, 'insufficient')
  assert.equal(poor.tier, 'standard', '余额不足不改档位')
  assert.equal(link.balance(), 4, '不足不扣')
  assert.equal(rules.session().activePass, 'standard')
  assert.equal(rules.selectPass('bogus').reason, 'unknown')
  link.grantTickets(1, 'test')
  const royal = rules.selectPass('royal')
  assert.deepEqual(royal, { ok: true, balance: 0, tier: 'royal' })
  assert.ok(rules.profile().emblems.includes('royal_guest'))
  assert.ok(link._ach.includes('merryland.dreamCastle.emblem.royal_guest'))
  const again = rules.selectPass('royal')
  assert.equal(again.ok, true)
  assert.equal(again.balance, 0, '同档重选不重复扣')
  assert.equal(link._log.filter(l => l[0] === 'spend' && l[2] === 'dream.castle:royal').length, 1)
  assert.deepEqual(link._log.find(l => l[0] === 'spend'), ['spend', 5, 'dream.castle:royal'])
  assert.equal(rules.selectPass('sovereign').reason, 'insufficient')
  assert.equal(rules.session().activePass, 'royal')
})

test('城堡之主加冕：20 券实扣、sovereignUnlocked、全城 18 发烟花与 coin-upgrade 事件、demoVaultGrant', () => {
  const link = fakeLink(0)
  const rules = createCastleRules(link, null)
  assert.equal(rules.demoVaultGrant(20), 20)
  assert.deepEqual(link._log.at(-1), ['grant', 20, 'dream.castle:demo-vault'])
  const r = rules.selectPass('sovereign')
  assert.deepEqual(r, { ok: true, balance: 0, tier: 'sovereign' })
  assert.deepEqual(link._log.at(-1), ['spend', 20, 'dream.castle:sovereign'])
  const p = rules.profile()
  assert.equal(p.sovereignUnlocked, true)
  assert.ok(p.emblems.includes('castle_sovereign'))
  const events = rules.drainEvents()
  assert.ok(events.some(e => e.type === 'sovereign-burst' && e.count === 18))
  assert.ok(events.some(e => e.type === 'coin-upgrade' && e.tier === 'sovereign'))
  assert.deepEqual(rules.drainEvents(), [], 'drainEvents 消费即清空')
})

test('主题门禁：香槟金免费、稀世主题需加冕、完赛后主题权保留、theme-change 事件', () => {
  const link = fakeLink(20)
  const rules = createCastleRules(link, null)
  assert.equal(rules.selectTheme('roseAurora'), false)
  assert.equal(rules.selectTheme('guilinJade'), false)
  assert.equal(rules.selectTheme('nope'), false)
  assert.equal(rules.profile().activeTheme, 'champagne')
  assert.equal(rules.selectTheme('champagne'), true)
  assert.ok(rules.drainEvents().some(e => e.type === 'theme-change' && e.theme === 'champagne'))
  rules.selectPass('sovereign')
  assert.equal(rules.selectTheme('roseAurora'), true)
  assert.equal(rules.selectTheme('guilinJade'), true)
  assert.ok(rules.drainEvents().some(e => e.type === 'theme-change' && e.theme === 'guilinJade'))
  perfectRun(rules, 0)
  assert.equal(rules.session().activePass, 'standard', '完赛预选回免费档防误连扣')
  assert.equal(rules.selectTheme('roseAurora'), true, 'sovereignUnlocked 主题权保留')
  assert.equal(rules.profile().activeTheme, 'roseAurora')
})

test('立体书：四章循环、首通 3 券体验金只发一次、book_scholar 徽章', () => {
  const link = fakeLink(0)
  const rules = createCastleRules(link, null)
  const chapters = []
  let completed = null
  for (let i = 0; i < 4; i++) {
    const t = rules.turnBook()
    chapters.push(t.chapter)
    if (t.newlyCompleted) completed = t
  }
  assert.deepEqual(chapters, [1, 2, 3, 0])
  assert.ok(completed, '四章内必完成一次')
  assert.equal(completed.bonusTickets, BOOK_COMPLETE_BONUS)
  assert.equal(link.balance(), BOOK_COMPLETE_BONUS)
  assert.ok(rules.profile().emblems.includes('book_scholar'))
  assert.deepEqual(rules.profile().bookSeen, [0, 1, 2, 3])
  for (let i = 0; i < 4; i++) {
    const t = rules.turnBook()
    assert.equal(t.newlyCompleted, false)
    assert.equal(t.bonusTickets, 0)
  }
  assert.equal(link.balance(), BOOK_COMPLETE_BONUS, '体验金不重复发')
  assert.equal(link._log.filter(l => l[2] === 'dream.castle:book-bonus').length, 1)
})

test('四幕推进与 12 级踏步：ascent 升阶 0..11、finale 降阶 11..0、不重复发声', () => {
  const rules = createCastleRules(fakeLink(0), null)
  rules.beginTour(0)
  rules.stepTour(5, 1 / 60, 0)
  assert.equal(rules.session().act, 'courtyard')
  rules.stepTour(12, 1 / 60, 0)
  assert.equal(rules.session().act, 'ascent')
  rules.stepTour(20, 1 / 60, 0)
  assert.equal(rules.session().act, 'balcony')
  rules.stepTour(30, 1 / 60, 0)
  assert.equal(rules.session().act, 'finale')
  const sweep = createCastleRules(fakeLink(0), null)
  sweep.beginTour(0)
  const up = []
  for (let t = 10; t < 18; t += 0.05) {
    sweep.stepTour(t, 0.05, 0)
    up.push(...sweep.drainEvents().filter(e => e.type === 'step-chime'))
  }
  assert.deepEqual(up.map(e => e.step), Array.from({ length: 12 }, (_, i) => i))
  assert.ok(up.every(e => e.ascending))
  const down = []
  for (let t = 29; t < 35; t += 0.05) {
    sweep.stepTour(t, 0.05, 0)
    down.push(...sweep.drainEvents().filter(e => e.type === 'step-chime'))
  }
  assert.deepEqual(down.map(e => e.step), Array.from({ length: 12 }, (_, i) => 11 - i))
  assert.ok(down.every(e => !e.ascending))
  sweep.stepTour(31, 1 / 60, 0)
  assert.equal(sweep.drainEvents().filter(e => e.type === 'step-chime').length, 0, '同一步不重复')
})

test('星轨判定：perfect/good 窗口、连击倍率、超时 miss 断连击、空按许愿波纹不惩罚', () => {
  const link = fakeLink(0)
  const rules = createCastleRules(link, null)
  rules.beginTour(0)
  const r1 = rules.triggerStarHit(3.2)
  assert.deepEqual(r1, { hit: true, ripple: false, judgement: 'perfect', cueId: 0, gained: 150, combo: 1, score: 150 })
  const r2 = rules.triggerStarHit(6.4 + 0.6)
  assert.equal(r2.judgement, 'good')
  assert.equal(r2.gained, 90)
  assert.equal(r2.combo, 2)
  const r3 = rules.triggerStarHit(9.2)
  assert.equal(r3.judgement, 'perfect')
  assert.equal(r3.gained, 180, '150 × (1 + 2×0.1)')
  assert.equal(r3.score, 420)
  assert.ok(rules.profile().emblems.includes('fountain_wish'), '命中前 3 节点解锁许愿徽章')
  const ripple = rules.triggerStarHit(50)
  assert.deepEqual(ripple, { hit: false, ripple: true })
  assert.equal(rules.session().score, 420, '空按不扣分')
  assert.equal(rules.session().combo, 3, '空按不断连击')
  rules.stepTour(12.6 + CUE_WINDOW.goodS + 0.01, 1 / 60, 0)
  assert.equal(rules.session().cueStates[3], 'miss')
  assert.equal(rules.session().hits.miss, 1)
  assert.equal(rules.session().combo, 0, '超时断连击')
  // royal 2× 倍率 + 6 连击徽章 + climax 节点烟花
  link.grantTickets(5, 'test')
  rules.selectPass('royal')
  rules.beginTour(0)
  assert.ok(rules.drainEvents().some(e => e.type === 'firework-volley' && e.count === 8), 'royal 入局 8 发')
  assert.equal(rules.triggerStarHit(3.2).gained, 300)
  for (const cue of STAR_CUES.slice(1, 6)) {
    rules.stepTour(cue.timeS, 1 / 60, 0)
    rules.triggerStarHit(cue.timeS)
  }
  assert.equal(rules.session().combo, 6)
  assert.ok(rules.profile().emblems.includes('combo_maestro'))
  rules.drainEvents()
  rules.stepTour(22.8, 1 / 60, 0)
  rules.drainEvents()
  const hit = rules.triggerStarHit(22.8)
  assert.equal(hit.cueId, 6)
  assert.ok(rules.drainEvents().some(e => e.type === 'firework-volley' && e.count === 8), 'climax 节点命中发烟花')
})

test('高潮演出：22.8 s 保证触发一次、夜场 / 加冕 intense、不重复', () => {
  const rules = createCastleRules(fakeLink(20), null)
  rules.beginTour(0)
  rules.stepTour(22.79, 1 / 60, 0)
  assert.equal(rules.drainEvents().filter(e => e.type === 'climax').length, 0)
  rules.stepTour(22.8, 1 / 60, 0)
  const c1 = rules.drainEvents().filter(e => e.type === 'climax')
  assert.deepEqual(c1, [{ type: 'climax', intense: false }])
  rules.stepTour(30, 1 / 60, 0)
  assert.equal(rules.drainEvents().filter(e => e.type === 'climax').length, 0, '一局只触发一次')
  rules.beginTour(1)
  rules.stepTour(23, 1 / 60, 1)
  assert.deepEqual(rules.drainEvents().filter(e => e.type === 'climax'), [{ type: 'climax', intense: true }])
  rules.selectPass('sovereign')
  rules.drainEvents()
  rules.beginTour(0)
  rules.drainEvents()
  rules.stepTour(23, 1 / 60, 0)
  assert.deepEqual(rules.drainEvents().filter(e => e.type === 'climax'), [{ type: 'climax', intense: true }])
})

test('结算评级边界与奖券返还：SSS/SS/S/A/B、首通体验金、昼夜徽章、最佳纪录', () => {
  assert.equal(runWithHits(2).s.grade, 'B')
  assert.equal(runWithHits(3).s.grade, 'A')
  const s6 = runWithHits(6).s
  assert.equal(s6.grade, 'S')
  assert.equal(runWithHits(8).s.grade, 'SS')
  const tenSix = runWithHits(10, 4).s
  assert.equal(tenSix.grade, 'SS', '全中但 perfect < 7 不给 SSS')
  assert.equal(runWithHits(10, 3).s.grade, 'SSS', '恰好 7 perfect 达 SSS')
  const { s, link, rules } = runWithHits(10)
  assert.equal(s.grade, 'SSS')
  assert.equal(s.score, 2175, 'Σ round(150×(1+i×0.1))')
  assert.equal(s.maxCombo, 10)
  assert.deepEqual(s.hits, { perfect: 10, good: 0, miss: 0 })
  assert.equal(s.reward, PASS_TIERS[0].rewardSss)
  assert.equal(s.firstClearBonus, FIRST_CLEAR_BONUS)
  assert.deepEqual(s.milestones.map(m => m.count), [3, 6], '首局即达 3/6 枚里程碑')
  assert.equal(link.balance(), PASS_TIERS[0].rewardSss + FIRST_CLEAR_BONUS + EMBLEM_MILESTONES[0].reward + EMBLEM_MILESTONES[1].reward)
  assert.ok(s.newEmblems.includes('first_star'))
  assert.ok(s.newEmblems.includes('day_radiance'))
  assert.ok(s.newEmblems.includes('grade_s'))
  assert.ok(s.newEmblems.includes('grade_sss'))
  assert.ok(s.toasts.length > 0)
  assert.equal(rules.finishTour(0), null, '未入局不结算')
  // 夜场徽章 + 第二局无首通奖 + 最佳纪录不被低分覆盖
  const night = perfectRun(rules, 1)
  assert.ok(night.newEmblems.includes('night_aurora'))
  assert.equal(night.firstClearBonus, 0)
  assert.equal(night.visits, 2)
  perfectRun(rules, 0)
  const p = rules.profile()
  assert.equal(p.bestGrade, 'SSS')
  assert.equal(p.bestScore, 2175)
  assert.equal(p.visits, 3)
  assert.ok(p.emblems.includes('triple_return'), '三赴星约')
})

test('royal / sovereign SSS 爆返：9 券 / 15 券', () => {
  const lr = fakeLink(10)
  const rr = createCastleRules(lr, null)
  rr.selectPass('royal')
  const sr = perfectRun(rr, 0)
  assert.equal(sr.reward, PASS_TIERS[1].rewardSss)
  assert.equal(lr.balance(), 10 - 5 + 9 + FIRST_CLEAR_BONUS + EMBLEM_MILESTONES[0].reward + EMBLEM_MILESTONES[1].reward)
  const ls = fakeLink(30)
  const rs = createCastleRules(ls, null)
  rs.selectPass('sovereign')
  const ss = perfectRun(rs, 0)
  assert.equal(ss.reward, PASS_TIERS[2].rewardSss)
  assert.equal(ls.balance(), 30 - 20 + 15 + FIRST_CLEAR_BONUS + EMBLEM_MILESTONES[0].reward + EMBLEM_MILESTONES[1].reward)
})

test('12 枚徽章集齐与 3/6/12 里程碑奖券：只发一次、结算带 toast', () => {
  const link = fakeLink(100)
  const rules = createCastleRules(link, null)
  for (let i = 0; i < 3; i++) rules.turnBook() // book_scholar
  rules.selectPass('royal') // royal_guest
  const before = link.balance()
  const s1 = perfectRun(rules, 0) // first_star(3→+5) fountain_wish combo_maestro day_radiance(6→+12) grade_s grade_sss
  assert.equal(link.balance(), before + 9 + FIRST_CLEAR_BONUS + 5 + 12)
  assert.deepEqual(s1.milestones.map(m => m.count), [3, 6])
  assert.ok(s1.toasts.some(t => t.includes(EMBLEM_MILESTONES[0].title)))
  assert.ok(s1.toasts.some(t => t.includes(EMBLEM_MILESTONES[1].title)))
  perfectRun(rules, 1) // night_aurora
  perfectRun(rules, 0) // triple_return
  rules.selectPass('sovereign') // castle_sovereign
  const beforeLast = link.balance()
  const pc = rules.recordPostcard() // postcard_artist(12→+30)
  assert.equal(pc.unlocked, true)
  assert.equal(link.balance(), beforeLast + EMBLEM_MILESTONES[2].reward)
  const p = rules.profile()
  assert.equal(p.emblems.length, 12)
  assert.deepEqual(p.claimedMilestones, [3, 6, 12])
  const beforeAgain = link.balance()
  rules.selectPass('standard')
  const sAgain = perfectRun(rules, 0)
  assert.deepEqual(sAgain.milestones, [], '里程碑不重复发')
  assert.equal(link.balance(), beforeAgain + PASS_TIERS[0].rewardSss)
  assert.deepEqual(rules.profile().claimedMilestones, [3, 6, 12])
})

test('明信片：限定编号流水、postcard_artist 徽章、自定义祝福', () => {
  const rules = createCastleRules(fakeLink(0), null)
  assert.equal(rules.profile().customWish, DEFAULT_WISH)
  const a = rules.recordPostcard()
  assert.deepEqual(a, { serial: 'MLD-DC-0001', unlocked: true })
  const b = rules.recordPostcard('  星愿测试  ')
  assert.deepEqual(b, { serial: 'MLD-DC-0002', unlocked: false })
  assert.equal(rules.profile().customWish, '星愿测试')
  rules.recordPostcard('   ')
  assert.equal(rules.profile().customWish, '星愿测试', '空祝福不覆盖')
  assert.equal(rules.profile().serialSeq, 3)
})

test('持久化：写盘读回、多实例合并取大 / 并集、resetSession 只复位会话态', () => {
  const st = memStorage()
  const link = fakeLink(50)
  const a = createCastleRules(link, st)
  for (let i = 0; i < 3; i++) a.turnBook()
  a.selectPass('royal')
  perfectRun(a, 0)
  a.recordPostcard('愿望甲')
  assert.ok(st.getItem(CASTLE_STORAGE_KEY), '有写盘')
  const b = createCastleRules(link, st)
  assert.deepEqual(b.profile(), a.profile(), '跨实例读回一致')
  assert.equal(b.profile().visits, 1)
  assert.equal(b.profile().serialSeq, 1)
  assert.equal(b.profile().customWish, '愿望甲')
  // profile() 是不可变快照
  const snap = b.profile()
  snap.emblems.push('castle_sovereign')
  assert.equal(b.profile().emblems.includes('castle_sovereign'), false)
  // 多实例合并：c 先印两张明信片，d（旧内存）加冕后写盘取并集 / 取大
  const st3 = memStorage()
  const link3 = fakeLink(50)
  const c = createCastleRules(link3, st3)
  const d = createCastleRules(link3, st3)
  c.recordPostcard()
  c.recordPostcard()
  d.selectPass('sovereign')
  const dp = d.profile()
  assert.ok(dp.emblems.includes('postcard_artist'), '并集保住别页签的徽章')
  assert.ok(dp.emblems.includes('castle_sovereign'))
  assert.equal(dp.serialSeq, 2, '流水号取大')
  assert.equal(dp.sovereignUnlocked, true)
  const e = createCastleRules(link3, st3)
  assert.ok(e.profile().emblems.includes('postcard_artist'))
  assert.ok(e.profile().emblems.includes('castle_sovereign'))
  // 计数取大：预置 visits 5，完赛一局 → 6
  const st2 = memStorage({ [CASTLE_STORAGE_KEY]: JSON.stringify({ visits: 5 }) })
  const f = createCastleRules(fakeLink(0), st2)
  f.beginTour(0)
  assert.equal(f.finishTour(0).visits, 6)
  // resetSession：会话态清零，档案与钱包保留
  a.turnBook()
  a.beginTour(0)
  a.selectPass('royal')
  const visitsBefore = a.profile().visits
  const balBefore = link.balance()
  a.resetSession()
  const sess = a.session()
  assert.equal(sess.bookChapter, 0)
  assert.equal(sess.activePass, 'standard')
  assert.equal(sess.touring, false)
  assert.deepEqual(a.drainEvents(), [])
  assert.equal(a.profile().visits, visitsBefore)
  assert.equal(link.balance(), balBefore)
  assert.equal(a.finishTour(0), null)
})

test('存储容错：null / 读写抛错只记内存不抛', () => {
  const m = createCastleRules(fakeLink(9), null)
  assert.equal(m.turnBook().chapter, 1)
  const boom = { getItem() { throw new Error('x') }, setItem() { throw new Error('x') } }
  const r = createCastleRules(fakeLink(9), boom)
  assert.equal(r.turnBook().chapter, 1)
  assert.equal(r.recordPostcard().serial, 'MLD-DC-0001')
})

test('与 createLocalLink 真钱包集成：扣券契约一致、消费闭环', () => {
  const link = createLocalLink(null)
  const rules = createCastleRules(link, null)
  assert.equal(rules.balance(), 0)
  const poor = rules.selectPass('royal')
  assert.equal(poor.ok, false)
  assert.equal(poor.reason, 'insufficient')
  assert.equal(rules.balance(), 0)
  assert.equal(rules.demoVaultGrant(25), 25)
  assert.equal(rules.selectPass('sovereign').balance, 5)
  assert.equal(rules.selectTheme('guilinJade'), true)
  const s = perfectRun(rules, 0)
  assert.equal(s.reward, PASS_TIERS[2].rewardSss)
  assert.ok(rules.balance() > 5)
  assert.equal(rules.session().activePass, 'standard')
})