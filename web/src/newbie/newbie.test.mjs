// 新手带玩「桂林第一天」单测（docs/newbie-tour.md「验收」）：步骤表、信号覆盖、存档块合并、任务链排序、服务端核额。
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  chapterRef,
  NEWBIE_TOUR_MAX_TX,
  NEWBIE_TOUR_TOTAL,
  newbieTourReward,
  TOUR_CHAPTERS,
  TOUR_STEPS,
} from '../../../lib/newbie-tour.ts'
import {judgeTx, rewardRuleFor} from '../../../lib/economy.ts'
import {currentStep, progress, withDone, withSkipped, withUnskipped} from './chain.ts'
import {mergeTour, newTourBlock, readTour, TOUR_LIST_MAX} from './save-block.ts'
import {STEP_SIGNALS, stepFromEvent, stepsFromBody} from './signals.ts'

const NOW = 1_800_000_000_000
const ID_RE = /^[a-z0-9_.:-]{1,48}$/

test('步骤表：id 唯一、合法，金额为正整数，每章至少一步', () => {
  const ids = TOUR_STEPS.map(s => s.id)
  assert.equal(new Set(ids).size, ids.length, '步骤 id 重复')
  for (const s of TOUR_STEPS) {
    assert.match(s.id, ID_RE)
    assert.ok(Number.isSafeInteger(s.reward) && s.reward > 0, `${s.id} 金额`)
    assert.ok(s.title && s.hint && s.msg, `${s.id} 文案`)
    if (s.at) assert.ok(s.place, `${s.id} 有坐标但没写地名`)
  }
  for (const c of TOUR_CHAPTERS) {
    assert.ok(c.steps.length > 0, `${c.id} 空章`)
    assert.match(chapterRef(c.id), ID_RE)
  }
  assert.ok(TOUR_STEPS.length + TOUR_CHAPTERS.length < TOUR_LIST_MAX, '存档列表上限要容得下全部步骤 + 章节')
  // 约定总额 ¥3–4k
  assert.ok(NEWBIE_TOUR_TOTAL >= 3000 && NEWBIE_TOUR_TOTAL <= 4000, `总额 ${NEWBIE_TOUR_TOTAL}`)
})

test('每个步骤都有完成信号，信号表里没有多余的步骤', () => {
  const ids = new Set(TOUR_STEPS.map(s => s.id))
  for (const id of ids) assert.ok(STEP_SIGNALS[id], `${id} 没有信号`)
  for (const id of Object.keys(STEP_SIGNALS)) assert.ok(ids.has(id), `信号表多出 ${id}`)
})

test('事件和 body 标记翻译成步骤 id', () => {
  assert.equal(
    stepFromEvent({type: 'shop:buy', shopId: 's', itemType: 'drink_item', itemId: 'x', price: 8, txId: 't'}),
    'drink',
  )
  assert.equal(
    stepFromEvent({type: 'shop:buy', shopId: 's', itemType: 'outfit_top', itemId: 'x', price: 80, txId: 't'}),
    'outfit',
  )
  assert.equal(
    stepFromEvent({type: 'shop:buy', shopId: 's', itemType: 'ebike_model', itemId: 'x', price: 1800, txId: 't'}),
    'ebike_buy',
  )
  assert.equal(stepFromEvent({type: 'mission:done', id: 'errand-002', reward: 30}), 'job_errand')
  assert.equal(stepFromEvent({type: 'mission:done', id: 'race-001', reward: 30}), 'job_race')
  assert.equal(
    stepFromEvent({
      type: 'money:change',
      delta: 12,
      balance: 1,
      reason: 'mission_errand:youcha_jinlongzhai',
      txId: 't',
    }),
    'youcha',
  )
  assert.equal(stepFromEvent({type: 'money:change', delta: -120, balance: 1, reason: 'trike_rent', txId: 't'}), 'trike')
  // 新手奖励本身入账不能再触发步骤
  assert.equal(
    stepFromEvent({type: 'money:change', delta: 20, balance: 1, reason: 'newbie_tour:walk', txId: 't'}),
    null,
  )
  assert.equal(stepFromEvent({type: 'shop:open', shopId: 'shop_lequn_modgarage', kind: 'ebike'}), 'garage_peek')
  assert.deepEqual(stepsFromBody({ride: 'bike', vehicleOwnership: 'shared'}), ['share_ebike'])
  assert.deepEqual(stepsFromBody({ride: 'bike', vehicleOwnership: 'personal'}), ['ebike_buy'])
  assert.deepEqual(stepsFromBody({helicopter: 'board'}), [])
  assert.deepEqual(stepsFromBody({helicopter: 'cruise', bus: 'seated'}), ['bus', 'heli'])
  assert.deepEqual(stepsFromBody({bus: 'boarding'}), [])
})

test('存档块：读入清洗、合并只往前走', () => {
  assert.equal(readTour(null), undefined)
  const bad = readTour({state: 'weird', done: ['ok', 'BAD ID', 'ok', 3], skipped: ['ok', 'x'], stateAt: -1})
  assert.deepEqual(bad, {version: 1, state: 'active', stateAt: 0, done: ['ok'], skipped: ['x'], since: 0})
  const a = {...newTourBlock(NOW), done: ['walk', 'map'], skipped: ['emote']}
  const b = {...newTourBlock(NOW + 5), done: ['emote'], state: 'off', stateAt: NOW + 10}
  const m = mergeTour(a, b)
  assert.deepEqual(m.done.sort(), ['emote', 'map', 'walk'])
  assert.deepEqual(m.skipped, [], '另一端做完的不再算跳过')
  assert.equal(m.state, 'off', '都没走完时取后改的状态')
  assert.equal(mergeTour({...a, state: 'done', stateAt: NOW}, b).state, 'done', '走完优先')
  assert.deepEqual(mergeTour(undefined, a), readTour(a))
})

test('任务链：按表排当前步，门没开的先绕过，全在等门时给第一个等门的', () => {
  const steps = [
    {id: 'a', chapter: 'x', reward: 1},
    {id: 'b', chapter: 'x', reward: 1},
    {id: 'c', chapter: 'y', reward: 1},
  ]
  let t = newTourBlock(NOW)
  assert.equal(currentStep(steps, t).step.id, 'a')
  const shut = s => (s.id === 'a' ? {open: false, why: '等'} : {open: true})
  assert.equal(currentStep(steps, t, shut).step.id, 'b')
  t = withSkipped(t, 'b')
  assert.equal(currentStep(steps, t, shut).step.id, 'c')
  t = withDone(t, 'c', NOW, steps)
  const waiting = currentStep(steps, t, shut)
  assert.equal(waiting.step.id, 'a')
  assert.equal(waiting.gate.open, false)
  t = withUnskipped(t, 'b')
  assert.equal(currentStep(steps, t, shut).step.id, 'b')
  t = withDone(withDone(t, 'a', NOW, steps), 'b', NOW + 1, steps)
  assert.equal(t.state, 'done')
  assert.equal(currentStep(steps, t), null)
  assert.deepEqual(progress(steps, t, 'x'), {done: 2, total: 2})
})

test('服务端核额：表里的步骤 / 章节按表定额，表外拒收，每个 id 只入一次', () => {
  assert.equal(rewardRuleFor('newbie_tour:walk')?.once, true)
  assert.equal(rewardRuleFor('newbie_tour:walk')?.maxPerTx, NEWBIE_TOUR_MAX_TX)
  const tx = (refId, delta) => ({key: 'k', kind: 'reward', delta, refId, at: NOW})
  const walk = TOUR_STEPS.find(s => s.id === 'walk')
  assert.deepEqual(judgeTx(tx('newbie_tour:walk', walk.reward), {now: NOW, balance: 0}), {ok: true, delta: walk.reward})
  assert.deepEqual(judgeTx(tx('newbie_tour:walk', walk.reward + 1), {now: NOW, balance: 0}), {
    ok: false,
    code: 'OVER_TX_CAP',
  })
  assert.deepEqual(judgeTx(tx('newbie_tour:nope', 10), {now: NOW, balance: 0}), {ok: false, code: 'UNKNOWN_SOURCE'})
  assert.deepEqual(judgeTx(tx('newbie_tour:walk', walk.reward), {now: NOW, balance: 0, claimedBefore: true}), {
    ok: false,
    code: 'ALREADY_CLAIMED',
  })
  const ch = TOUR_CHAPTERS.find(c => c.bonus > 0)
  assert.equal(newbieTourReward(chapterRef(ch.id)), ch.bonus)
  assert.deepEqual(judgeTx(tx(`newbie_tour:${chapterRef(ch.id)}`, ch.bonus), {now: NOW, balance: 0}), {
    ok: true,
    delta: ch.bonus,
  })
  const zero = TOUR_CHAPTERS.find(c => c.bonus === 0)
  if (zero) assert.equal(newbieTourReward(chapterRef(zero.id)), null, '没有章节奖励的章不能领')
  // 一天之内全部领完不撞每日上限
  assert.equal(rewardRuleFor('newbie_tour:walk')?.maxPerDay, NEWBIE_TOUR_TOTAL)
})
