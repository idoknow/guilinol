// 近景细模名额：按画面大小分配，跟前的少数树种不被远处成排的多数树种挤掉；滞回防抖。
import test from 'node:test'
import assert from 'node:assert/strict'
import {nearWeight, pickNearSpecies, STICKY} from './tree-near-slots.ts'

const pick = (weights, held = weights.map(() => false), max = 4) => pickNearSpecies(weights, held, max, [])
const heldKinds = held => held.flatMap((h, k) => (h ? [k] : []))

test('跟前的一棵树种压过 60 m 外成排的树种', () => {
  // 0..3：各 8 棵 60 m 外；4：一棵 8 m 外
  const far = 8 * nearWeight(1, 60 * 60)
  const weights = [far, far * 1.1, far * 1.2, far * 1.3, nearWeight(1, 8 * 8)]
  const held = heldKinds(pick(weights))
  assert.ok(held.includes(4), `近处的树种 4 应拿到名额，实际 ${held}`)
  assert.equal(held.length, 4)
  assert.ok(!held.includes(0), '画面上最小的树种 0 让出名额')
})

test('近景里没有的树种不占名额', () => {
  assert.deepEqual(heldKinds(pick([0, 1, 0, 2, 0, 0])), [1, 3])
})

test('名额上限按 max 截断（手机 3 个）', () => {
  assert.equal(heldKinds(pick([5, 4, 3, 2, 1], undefined, 3)).length, 3)
  assert.deepEqual(heldKinds(pick([5, 4, 3, 2, 1], undefined, 3)), [0, 1, 2])
})

test('权重相近时已有名额的树种保留，超过滞回才换', () => {
  const held = [true, true, true, true, false]
  // 树种 4 只比 3 大一点：不换
  pick([10, 10, 10, 5, 5 * 1.2], held)
  assert.deepEqual(heldKinds(held), [0, 1, 2, 3])
  // 树种 4 超过 3 的 STICKY 倍：换
  pick([10, 10, 10, 5, 5 * STICKY * 1.05], held)
  assert.deepEqual(heldKinds(held), [0, 1, 2, 4])
})

test('贴脸的树权重有上限，scale 越大权重越大', () => {
  assert.equal(nearWeight(1, 0), nearWeight(1, 4))
  assert.ok(nearWeight(1.4, 100) > nearWeight(1, 100))
})
