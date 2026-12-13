// 摆摊存档块单测（docs/stall.md「存档」）：钱箱按累计进出账云合并，另一台设备结过的钱不会被旧档拉回来再结一次。
import assert from 'node:assert/strict'
import test from 'node:test'
import {emptyStall, mergeStall, readStall} from './save-block.ts'

const box = o => ({...emptyStall(), ...o})
const NOW = 10_000

test('一端结过的钱，另一端的旧钱箱拉不回来；旧档之后新收的钱保留', () => {
  const settled = box({boxIn: 300, boxOut: 300, boxAt: 2000, paidAt: 2000})
  const stale = box({pending: 350, pendingKind: 'suanye', boxIn: 350, boxAt: 3000})
  for (const m of [mergeStall(settled, stale, NOW), mergeStall(stale, settled, NOW)]) {
    assert.deepEqual([m.pending, m.pendingKind, m.boxIn, m.boxOut], [50, 'suanye', 350, 300])
    assert.equal(m.boxAt, 3000)
    assert.equal(m.paidAt, 2000)
  }
})

test('旧档没有新进账：结过的一端赢，钱箱清空', () => {
  const settled = box({boxIn: 300, boxOut: 300, boxAt: 2000, paidAt: 2000})
  const stale = box({pending: 300, pendingKind: 'suanye', boxIn: 300, boxAt: 1000})
  const m = mergeStall(stale, settled, NOW)
  assert.deepEqual([m.pending, m.pendingKind], [0, ''])
})

test('两端各自新收：只留多的那份，不重复结', () => {
  const a = box({pending: 150, pendingKind: 'suanye', boxIn: 150, boxAt: 2000})
  const b = box({pending: 130, pendingKind: 'bbq', boxIn: 130, boxAt: 3000})
  const m = mergeStall(a, b, NOW)
  assert.deepEqual([m.pending, m.pendingKind], [150, 'suanye'])
})

test('读档：旧档没有计数以钱箱为准；计数对不上也以钱箱为准', () => {
  const legacy = readStall({pending: 120, pendingKind: 'bbq'})
  assert.deepEqual([legacy.pending, legacy.boxIn, legacy.boxOut], [120, 120, 0])
  const odd = readStall({pending: 10, pendingKind: 'bbq', boxIn: 500, boxOut: 300})
  assert.deepEqual([odd.pending, odd.boxIn, odd.boxOut], [10, 310, 300])
  const ok = readStall({pending: 200, pendingKind: 'bbq', boxIn: 500, boxOut: 300})
  assert.deepEqual([ok.boxIn, ok.boxOut], [500, 300])
  const empty = readStall({pending: 50, pendingKind: '', boxIn: 50})
  assert.deepEqual([empty.pending, empty.boxIn, empty.boxOut], [0, 0, 0])
})

test('比 now 还新的时间丢掉', () => {
  const m = mergeStall(box({boxAt: NOW + 5000, paidAt: NOW + 5000}), box({boxAt: 100, paidAt: 100}), NOW)
  assert.deepEqual([m.boxAt, m.paidAt], [100, 100])
})
