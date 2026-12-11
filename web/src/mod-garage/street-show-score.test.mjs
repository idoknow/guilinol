// 「炸街」计分与存档块单测：node --import tsx --test web/src/mod-garage/street-show-score.test.mjs（随 npm run test:unit）
import assert from 'node:assert/strict'
import {test} from 'node:test'
import {REWARD_RULES} from '../../../lib/economy.ts'
import {emptyStreetShow, mergeStreetShow, readStreetShow, recordShow, showDay, showPayable} from './save-block.ts'
import {
  COMBO_WINDOW,
  HORN_EXTEND,
  HOTSPOT_MULT,
  REPEAT_DECAY,
  SHOW_TIERS,
  comboMult,
  createShowScore,
  showTierIndex,
} from './street-show-score.ts'

const DT = 1 / 60
const base = {
  dt: DT,
  kmh: 30,
  maxKmh: 60,
  wheelie: 0,
  leanRatio: 0,
  burnoutLaunches: 0,
  hornSeq: 0,
  crashed: false,
  inHotspot: false,
}

/** 按固定步推进 seconds 秒，收集事件。 */
function run(score, seconds, patch = {}) {
  const out = []
  const n = Math.round(seconds / DT)
  for (let i = 0; i < n; i++) out.push(...score.step({...base, ...patch}))
  return out
}
const tricks = evs => evs.filter(e => e.type === 'trick')
const banks = evs => evs.filter(e => e.type === 'bank')

test('翘头按时长给分，连击窗口过了才按倍率入账', () => {
  const s = createShowScore(1.5)
  run(s, 0.2)
  const up = run(s, 1.5, {wheelie: 0.2})
  assert.equal(tricks(up).length, 0, '翘着的时候不出分')
  assert.ok(s.live && s.live.trick === 'wheelie')
  const down = run(s, DT)
  const [w] = tricks(down)
  assert.equal(w.trick, 'wheelie')
  assert.ok(Math.abs(w.points - (120 * 1.5 + 60 * 2.25)) < 6, `翘头 1.5 s 分值 ${w.points}`)
  assert.equal(s.score, 0, '没断连击之前不入账')
  const later = run(s, COMBO_WINDOW + 0.1)
  const [b] = banks(later)
  assert.equal(b.points, Math.round(w.points * 1.5))
  assert.equal(s.score, b.points)
  assert.equal(s.combo, 0)
})

test('连击倍率：两招 ×1.25，封顶 ×3；热点里每招 ×2', () => {
  assert.equal(comboMult(1), 1)
  assert.equal(comboMult(2), 1.25)
  assert.equal(comboMult(20), 3)
  const s = createShowScore(1)
  run(s, DT)
  const a = tricks(run(s, DT, {burnoutLaunches: 1, inHotspot: true}))
  assert.equal(a[0].points, 350 * HOTSPOT_MULT)
  assert.ok(a[0].hot && a[0].big)
  run(s, 0.3, {burnoutLaunches: 1})
  const b = tricks(run(s, DT, {burnoutLaunches: 2}))
  assert.equal(b[0].combo, 2)
  assert.equal(b[0].points, Math.round(350 * REPEAT_DECAY), '同一串里重复同一招递减')
  const [bank] = banks(run(s, COMBO_WINDOW + 0.1, {burnoutLaunches: 2}))
  assert.equal(bank.points, Math.round((700 + Math.round(350 * REPEAT_DECAY)) * 1.25))
})

test('连击中翻车：待入账作废，分数不动', () => {
  const s = createShowScore(1)
  run(s, DT)
  run(s, DT, {burnoutLaunches: 1})
  assert.ok(s.pending > 0)
  const evs = run(s, DT, {burnoutLaunches: 1, crashed: true})
  const bust = evs.find(e => e.type === 'bust')
  assert.ok(bust && bust.lost === 350)
  assert.equal(s.pending, 0)
  assert.equal(s.score, 0)
  assert.equal(s.stats.busts, 1)
  run(s, 2, {burnoutLaunches: 1, crashed: true})
  assert.equal(s.stats.busts, 1, '倒地期间只算一次')
})

test('鸣笛只在连击里续命，每招之后一次', () => {
  const s = createShowScore(1)
  assert.equal(tricks(run(s, DT, {hornSeq: 1})).length, 0, '没连击时鸣笛不算招')
  run(s, DT, {hornSeq: 1, burnoutLaunches: 1})
  run(s, 1, {hornSeq: 1, burnoutLaunches: 1})
  const before = s.window
  const h = tricks(run(s, DT, {hornSeq: 2, burnoutLaunches: 1}))
  assert.equal(h[0].trick, 'horn')
  assert.ok(Math.abs(s.window - (before + HORN_EXTEND - DT)) < 1e-6)
  assert.equal(tricks(run(s, DT, {hornSeq: 3, burnoutLaunches: 1})).length, 0, '第二声不再加')
  assert.equal(s.combo, 1, '鸣笛不涨连击数')
})

test('压弯要速度和贴边；拉满撑 1.2 s 给一次，掉速后才能再拿', () => {
  const s = createShowScore(1)
  assert.equal(
    tricks(run(s, 1, {leanRatio: 0.8, kmh: 10})).length + tricks(run(s, DT, {kmh: 10})).length,
    0,
    '慢速压弯不算',
  )
  run(s, 0.8, {leanRatio: 0.9})
  const [l] = tricks(run(s, DT))
  assert.equal(l.name, '贴地压弯')
  const t = createShowScore(1)
  const top = tricks(run(t, 3, {kmh: 58}))
  assert.equal(top.length, 1)
  assert.equal(top[0].trick, 'topspeed')
  run(t, 0.5, {kmh: 35})
  assert.equal(tricks(run(t, 1.3, {kmh: 58})).length, 1, '掉到七成速以下再上来能再拿')
})

test('收尾把没断的连击入账；档位和奖金不超服务端上限', () => {
  const s = createShowScore(1)
  assert.equal(tricks(run(s, DT, {burnoutLaunches: 4})).length, 0, '开场的遥测计数只当基线')
  run(s, DT, {burnoutLaunches: 5})
  const evs = s.flush()
  assert.equal(banks(evs)[0].points, 350)
  assert.equal(s.score, 350)
  s.bonus(1200)
  assert.equal(s.score, 1550)
  assert.equal(showTierIndex(0), -1)
  assert.equal(showTierIndex(SHOW_TIERS[0].min), 0)
  assert.equal(showTierIndex(SHOW_TIERS[3].min + 1), 3)
  const rule = REWARD_RULES['mission_errand:street_show']
  for (const t of SHOW_TIERS) assert.ok(t.reward <= rule.maxPerTx, `${t.name} 奖金超单笔上限`)
  assert.ok(rule.maxPerDay >= SHOW_TIERS[3].reward * 4)
})

test('存档块：坏字段清洗、合并只增不减、破纪录才记车型', () => {
  assert.deepEqual(readStreetShow(null), emptyStreetShow())
  const r = readStreetShow({best: -5, plays: 2.5, bestModel: '../x', lastAt: 'x'})
  assert.deepEqual(r, emptyStreetShow())
  const b = emptyStreetShow()
  assert.equal(recordShow(b, 5000, 'guihuo_street', 10), true)
  assert.equal(recordShow(b, 4000, 'lijiang_light', 20), false)
  assert.equal(b.best, 5000)
  assert.equal(b.bestModel, 'guihuo_street')
  assert.equal(b.plays, 2)
  const m = mergeStreetShow(b, {...emptyStreetShow(), best: 7000, bestModel: 'xiangshan_gt', plays: 1, lastAt: 5})
  assert.deepEqual(m, {...emptyStreetShow(), best: 7000, bestModel: 'xiangshan_gt', plays: 2, lastAt: 20})
})

test('领奖：存档块记当日已领，按服务端间隔与日上限核，不足整档按余量发', () => {
  const rule = REWARD_RULES['mission_errand:street_show']
  const gap = rule.minGapMs + 1500
  const t0 = Date.UTC(2026, 11, 11, 4) // 北京时间 12:00
  const b = emptyStreetShow()
  assert.deepEqual(showPayable(b, 1500, t0, rule), {pay: 1500, waitMs: 0, full: false})
  recordShow(b, 18000, 'guihuo_street', t0, 1500)
  assert.equal(showPayable(b, 1500, t0 + 20_000, rule).waitMs, gap - 20_000)
  assert.equal(showPayable(b, 1500, t0 + gap, rule).pay, 1500)
  // 领到只剩 ¥700：高档也只发 700；领满后先报领满，不让人白等冷却
  b.paidToday = rule.maxPerDay - 700
  assert.equal(showPayable(b, 1500, t0 + gap, rule).pay, 700)
  b.paidToday = rule.maxPerDay
  assert.deepEqual(showPayable(b, 1500, t0 + 1000, rule), {pay: 0, waitMs: 0, full: true})
  // 过了北京时间零点重新计
  const tomorrow = Date.UTC(2026, 11, 11, 16, 5)
  assert.equal(showDay(tomorrow), showDay(t0) + 1)
  assert.equal(showPayable(b, 1500, tomorrow, rule).pay, 1500)
  recordShow(b, 3000, 'guihuo_street', tomorrow, 200)
  assert.equal(b.paidToday, 200)
  // 调过系统时钟留下的未来 paidAt：不锁冷却；真实时间发一笔后被覆盖，冷却照常
  const skew = {...emptyStreetShow(), paidAt: t0 + 86_400_000 * 3}
  assert.equal(showPayable(skew, 1500, t0, rule).pay, 1500)
  recordShow(skew, 3000, 'guihuo_street', t0, 200)
  assert.equal(skew.paidAt, t0)
  assert.equal(showPayable(skew, 1500, t0 + 20_000, rule).waitMs, gap - 20_000)
  // 合并：同一天取大，跨天取新的一天
  const a = {...emptyStreetShow(), paidDay: 10, paidToday: 900, paidAt: 5}
  assert.deepEqual(
    [
      mergeStreetShow(a, {...a, paidToday: 1500}).paidToday,
      mergeStreetShow(a, {...a, paidDay: 11, paidToday: 200}).paidToday,
    ],
    [1500, 200],
  )
})
