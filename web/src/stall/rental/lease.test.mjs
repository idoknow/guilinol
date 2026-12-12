// 三轮租约纯逻辑单测（docs/tricycle-rental.md）：阶段、退押金窗口、倒计时文字、丢车计时。
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  canRefund,
  GRACE_MS,
  LEASE_MS,
  LOST_M,
  LOST_SECONDS,
  LOST_WARN_M,
  leaseClock,
  leaseId,
  leasePhase,
  lostStep,
  newLease,
  TRIKE_DEPOSIT,
  TRIKE_RENT,
} from './lease.ts'

const T0 = 1_800_000_000_000

test('新租约：租金押金按价目，30 分钟到期', () => {
  const l = newLease('abc', T0)
  assert.equal(l.rent, TRIKE_RENT)
  assert.equal(l.deposit, TRIKE_DEPOSIT)
  assert.equal(l.dueAt - l.startAt, LEASE_MS)
  assert.equal(l.state, 'active')
})

test('阶段：到点前 active，宽限内 overdue，过宽限 expired', () => {
  const l = newLease('a', T0)
  assert.equal(leasePhase(null, T0), 'none')
  assert.equal(leasePhase(l, T0 + LEASE_MS), 'active')
  assert.equal(leasePhase(l, T0 + LEASE_MS + 1), 'overdue')
  assert.equal(leasePhase(l, T0 + LEASE_MS + GRACE_MS), 'overdue')
  assert.equal(leasePhase(l, T0 + LEASE_MS + GRACE_MS + 1), 'expired')
  assert.equal(leasePhase({...l, state: 'returned'}, T0), 'none')
  assert.equal(leasePhase({...l, state: 'forfeited'}, T0), 'none')
})

test('退押金：宽限内都退，过宽限或已结束不退', () => {
  const l = newLease('a', T0)
  assert.ok(canRefund(l, T0 + 1000))
  assert.ok(canRefund(l, T0 + LEASE_MS + GRACE_MS))
  assert.ok(!canRefund(l, T0 + LEASE_MS + GRACE_MS + 1))
  assert.ok(!canRefund({...l, state: 'returned'}, T0 + 1000))
  assert.ok(!canRefund(null, T0))
})

test('倒计时文字：还剩 / 超时，分:秒', () => {
  const l = newLease('a', T0)
  assert.equal(leaseClock(null, T0), '')
  assert.match(leaseClock(l, T0), /^还剩 30:00$/)
  assert.match(leaseClock(l, T0 + LEASE_MS - 61_000), /^还剩 1:01$/)
  assert.match(leaseClock(l, T0 + LEASE_MS + 65_000), /^超时 1:05$/)
})

test('丢车：超过 LOST_M 连续 LOST_SECONDS 才算丢，走近清零', () => {
  let t = 0
  let r = lostStep(t, LOST_WARN_M + 1, 1)
  assert.ok(r.warn && !r.lost && r.timer === 0)
  for (let i = 0; i < LOST_SECONDS - 1; i++) {
    r = lostStep(t, LOST_M + 1, 1)
    t = r.timer
  }
  assert.ok(!r.lost)
  r = lostStep(t, LOST_M + 1, 1)
  assert.ok(r.lost)
  r = lostStep(r.timer, 10, 1)
  assert.equal(r.timer, 0)
  assert.ok(!r.warn && !r.lost)
})

test('租约 id：同一时刻不同随机数不撞', () => {
  assert.notEqual(leaseId(T0, 0.1), leaseId(T0, 0.9))
  assert.match(leaseId(T0, 0.5), /^[0-9a-z]+$/)
})
