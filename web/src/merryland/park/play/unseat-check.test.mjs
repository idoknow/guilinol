// IDOK-644 V2 上下客框架：unseat-check.mjs 的 hitLabel 跳过语义与「跳过集严格变大必停」回归单测。
import assert from 'node:assert/strict'
import test from 'node:test'
import { MLD_OBSTACLES } from '../../contract.ts'
import { reliefAll } from '../../collision.ts'
import { hitLabel } from './unseat-check.mjs'

const FAR_X = 1e5
const FAR_Z = 1e5

test('hitLabel 跳过语义：单标签与 Set 均跳过命中，空 Set 或无关标签返回命中的障碍标签', () => {
  // 确认远端测试点不碰真实障碍表（MLD_OBSTACLES / reliefAll()）
  assert.equal(hitLabel(FAR_X, FAR_Z, 0.2, [], new Set()), null, '远端测试点不应命中真实障碍表')

  const circleObs = [{ kind: 'circle', x: FAR_X, z: FAR_Z, r: 1, label: 'test-far-circle' }]
  assert.equal(hitLabel(FAR_X, FAR_Z, 0.2, circleObs, 'test-far-circle'), null, 'skip 传该标签应返回 null')
  assert.equal(hitLabel(FAR_X, FAR_Z, 0.2, circleObs, new Set(['test-far-circle'])), null, 'skip 传含该标签的 Set 应返回 null')
  assert.equal(hitLabel(FAR_X, FAR_Z, 0.2, circleObs, new Set(['other', 'test-far-circle'])), null, 'skip 传含多个标签的 Set 应跳过该标签')
  assert.equal(hitLabel(FAR_X, FAR_Z, 0.2, circleObs, new Set()), 'test-far-circle', 'skip 传空 Set 应返回该标签')
  assert.equal(hitLabel(FAR_X, FAR_Z, 0.2, circleObs, 'other-label'), 'test-far-circle', 'skip 传不含它的单个标签应返回该标签')
  assert.equal(hitLabel(FAR_X, FAR_Z, 0.2, circleObs, new Set(['other-label'])), 'test-far-circle', 'skip 传不含它的 Set 应返回该标签')

  // 叠加 box 障碍（字段同 unseat-check.mjs hits() 读取的 kind/x/z/hw/hd/rot/label），验证逐个加进 Set 依次跳过
  const multiObs = [
    ...circleObs,
    { kind: 'box', x: FAR_X, z: FAR_Z, hw: 1, hd: 1, rot: 0, label: 'test-far-box' },
  ]
  assert.equal(hitLabel(FAR_X, FAR_Z, 0.2, multiObs, new Set()), 'test-far-circle')
  assert.equal(hitLabel(FAR_X, FAR_Z, 0.2, multiObs, new Set(['test-far-circle'])), 'test-far-box')
  assert.equal(hitLabel(FAR_X, FAR_Z, 0.2, multiObs, new Set(['test-far-circle', 'test-far-box'])), null)
})

test('hitLabel 真障碍表跳过必停：从 MLD_OBSTACLES 首条中心点逐个加进 Set，在表长 + 5 次内返回 null', () => {
  assert.ok(Array.isArray(MLD_OBSTACLES), 'MLD_OBSTACLES 应为数组')
  if (MLD_OBSTACLES.length === 0) return

  const first = MLD_OBSTACLES[0]
  const skipped = new Set()
  const maxSteps = MLD_OBSTACLES.length + 5

  let hit = hitLabel(first.x, first.z, 0.2, [], skipped)
  assert.notEqual(hit, null, '空 Set 在首个真障碍中心点应命中某标签')
  assert.notEqual(hitLabel(first.x, first.z, 0.2, [], hit), hit, '单标签 skip 也应跳过 MLD_OBSTACLES 中该标签')

  let steps = 0
  while (hit !== null && steps < maxSteps) {
    assert.equal(skipped.has(hit), false, `标签 ${hit} 已在跳过集中却重复命中（会触发死循环）`)
    skipped.add(hit)
    steps++
    hit = hitLabel(first.x, first.z, 0.2, [], skipped)
  }
  assert.equal(hit, null, `逐个加进跳过集超过 ${maxSteps} 次仍命中 ${hit}`)
  assert.ok(steps >= 1 && steps <= maxSteps, `跳过步数应有界：${steps} / ${maxSteps}`)

  // 若 reliefAll() 非空，同样锁定地形表首条中心点的跳过必停
  const relief = reliefAll()
  if (relief.length > 0) {
    const rf = relief[0]
    const rSkip = new Set()
    const rMax = MLD_OBSTACLES.length + relief.length + 5
    let rHit = hitLabel(rf.x, rf.z, 0.2, [], rSkip)
    assert.notEqual(rHit, null, '空 Set 在首个地形障碍中心点应命中某标签')
    let rSteps = 0
    while (rHit !== null && rSteps < rMax) {
      assert.equal(rSkip.has(rHit), false, `地形障碍标签 ${rHit} 已在跳过集中却重复命中`)
      rSkip.add(rHit)
      rSteps++
      rHit = hitLabel(rf.x, rf.z, 0.2, [], rSkip)
    }
    assert.equal(rHit, null, `地形障碍跳过超过 ${rMax} 次仍命中 ${rHit}`)
  }
})
