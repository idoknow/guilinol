import assert from 'node:assert/strict'
import test from 'node:test'
import {createMissionTelemetry, failReason} from './mission-telemetry.ts'
import {computeLoop, SECOND_ORDER_MS} from '../../server/admin-loop.mjs'

const lines = {'noodle-01': 'noodle', 'taxi-01': 'taxi'}
const setup = () => {
  const rows = []
  let t = 1000
  const m = createMissionTelemetry((kind, fields) => rows.push({kind, ...fields}), () => t, id => lines[id])
  return {rows, m, wait: s => { t += s * 1000 }}
}

test('start / done / fail rows share n, carry soup and seconds', () => {
  const {rows, m, wait} = setup()
  m.event({type: 'mission:start', id: 'noodle-01', title: 'x'})
  m.soup(1); wait(30); m.soup(0.84)
  m.soup(undefined) // 结束前任务条清空，不覆盖上一次汤量
  m.event({type: 'mission:done', id: 'noodle-01', reward: 500})
  m.event({type: 'mission:start', id: 'taxi-01', title: 'y'})
  wait(5)
  m.event({type: 'mission:fail', id: 'taxi-01', reason: 'timeout'})
  m.event({type: 'mission:start', id: 'noodle-01', title: 'x'})
  m.soup(0.4)
  m.event({type: 'mission:fail', id: 'noodle-01', reason: 'soup_spilled_brake'})
  m.event({type: 'mission:start', id: 'unknown', title: 'z'})
  assert.deepEqual(rows.map(r => [r.outcome, r.line, r.n, r.reason, r.soup, r.sec]), [
    ['start', 'noodle', 1, undefined, undefined, undefined],
    ['done', 'noodle', 1, undefined, 84, 30],
    ['start', 'taxi', 2, undefined, undefined, undefined],
    ['fail', 'taxi', 2, 'timeout', undefined, 5],
    ['start', 'noodle', 3, undefined, undefined, undefined],
    ['fail', 'noodle', 3, 'brake', 0, 0],
  ])
  assert.ok(rows.every(r => r.kind === 'mission' && Number.isInteger(r.ms)))
})

test('fail reasons collapse to the admin categories', () => {
  assert.deepEqual(['timeout', 'soup_spilled_crash', 'soup_spilled_brake', 'spill', 'x'].map(failReason), ['timeout', 'crash', 'brake', 'spill', 'other'])
})

test('loop metrics: first-order completion, second order within 5 min, spend within 30 min', () => {
  const ev = (session, n, outcome, extra = {}) => ({session, label: 'abc1234', n, outcome, line: 'noodle', mission: 'noodle-01', ms: 0, ...extra})
  const events = [
    // s1：第一单送达，2 分钟后接第二单（出租也算），也送达
    ev('s1', 1, 'start', {ms: 0}), ev('s1', 1, 'done', {ms: 100_000, sec: 100, soup: 92}),
    ev('s1', 2, 'start', {ms: 220_000, line: 'taxi', mission: 'taxi-01'}),
    ev('s1', 3, 'start', {ms: 300_000}), ev('s1', 3, 'done', {ms: 400_000, sec: 100, soup: 70}),
    // s2：第一单送达，10 分钟后才接下一单 → 不算第二单
    ev('s2', 1, 'start', {ms: 0}), ev('s2', 1, 'done', {ms: 50_000, sec: 50, soup: 100}),
    ev('s2', 2, 'start', {ms: 50_000 + SECOND_ORDER_MS + 1}),
    // s3：第一单超时，第二单放弃
    ev('s3', 1, 'start'), ev('s3', 1, 'fail', {reason: 'timeout'}), ev('s3', 2, 'start'), ev('s3', 2, 'abandon', {reason: 'user'}),
    // s4：只接了出租 → 不是米粉接单者
    ev('s4', 1, 'start', {line: 'taxi', mission: 'taxi-01'}),
  ]
  const data = computeLoop({line: 'noodle', events, spends: new Map([['s1', 200_000], ['s2', 10_000]]), sessions: new Map([['abc1234', 10]])})
  const t = data.total
  assert.equal(t.sessions, 10)
  assert.equal(t.takers, 3)
  assert.equal(t.firstDone, 2)
  assert.equal(t.secondOrder, 1)
  assert.equal(t.spend30, 1) // s2 的消费在送达之前
  assert.deepEqual([t.attempts, t.done, t.fail, t.abandon, t.unfinished], [6, 3, 1, 1, 1])
  assert.deepEqual(t.reasons, {timeout: 1, user: 1})
  assert.equal(t.medianSec, 100)
  assert.equal(t.medianSoup, 92)
  assert.equal(data.missions.length, 1)
  assert.equal(data.items[0].label, 'abc1234')
})
