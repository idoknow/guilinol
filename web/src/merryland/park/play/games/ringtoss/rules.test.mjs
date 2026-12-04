import assert from 'node:assert/strict'
import test from 'node:test'
import { createRingToss, judge, meterAt, RINGTOSS } from './rules.ts'

const DT = 1 / 30
const stepFor = (g, s) => {
  const all = []
  for (let t = 0; t < s - 1e-9; t += DT) all.push(...g.step(DT))
  return all
}

test('judge：三段签柱、段边擦边、两柱之间 short、冲顶 over', () => {
  assert.deepEqual(judge(0.26), { post: 0, edge: false, miss: null })
  assert.deepEqual(judge(0.57), { post: 1, edge: false, miss: null })
  assert.deepEqual(judge(0.91), { post: 2, edge: false, miss: null })
  assert.equal(judge(0.165).edge, true)
  assert.equal(judge(0.965).edge, true)
  assert.deepEqual(judge(0.42), { post: null, edge: false, miss: 'short' })
  assert.deepEqual(judge(0.05), { post: null, edge: false, miss: 'short' })
  assert.deepEqual(judge(0.99), { post: null, edge: false, miss: 'over' })
})

test('力度签往复：0 起、半周期到 1、整周期回 0', () => {
  assert.ok(Math.abs(meterAt(0)) < 1e-9)
  assert.ok(Math.abs(meterAt(RINGTOSS.periodS / 2) - 1) < 1e-9)
  assert.ok(Math.abs(meterAt(RINGTOSS.periodS)) < 1e-9)
})

test('掐准中签得 2 分，出手后拿圈期间不能扔、力度签归零', () => {
  const g = createRingToss({ seed: 1, ids: ['me'], bots: new Set() })
  // 找第一次 meter 落在中签中段的时刻
  for (let i = 0; i < 200 && !(g.meter('me') > 0.54 && g.meter('me') < 0.6); i++) g.step(1 / 240)
  assert.equal(g.input('me', 'throw'), true)
  const evs = g.step(0)
  assert.deepEqual(evs.find(e => e.type === 'score'), { type: 'score', id: 'me', delta: 2, total: 2 })
  const fx = evs.find(e => e.type === 'fx').fx
  assert.equal(fx.post, 1)
  assert.equal(g.left('me'), 4)
  assert.equal(g.armed('me'), false)
  assert.equal(g.meter('me'), 0)
  assert.equal(g.input('me', 'throw'), false)
  stepFor(g, RINGTOSS.reloadS + 0.05)
  assert.equal(g.armed('me'), true)
})

test('5 个圈扔完提前结束；NPC 也会扔，分数与 fx 对得上', () => {
  const g = createRingToss({ seed: 8, ids: ['me', 'n1', 'n2'], bots: new Set(['n1', 'n2']) })
  const evs = []
  for (let i = 0; i < 30 * 40 && !g.done; i++) {
    if (g.armed('me')) g.input('me', 'throw')
    evs.push(...g.step(DT))
  }
  assert.equal(g.done, true)
  const throws = evs.filter(e => e.type === 'fx')
  assert.equal(throws.length, 15)
  for (const id of ['me', 'n1', 'n2']) {
    const sum = throws.filter(t => t.fx.id === id).reduce((s, t) => s + t.fx.points, 0)
    assert.equal(g.scores().find(r => r.id === id).score, sum)
  }
  const botPts = throws.filter(t => t.fx.id !== 'me').reduce((s, t) => s + t.fx.points, 0)
  assert.ok(botPts > 0, 'NPC 至少套中几个')
  assert.ok(evs.find(e => e.type === 'done'))
})

test('限时到就结束，没扔的圈作废', () => {
  const g = createRingToss({ seed: 2, ids: ['me'], bots: new Set() })
  stepFor(g, RINGTOSS.limitS + 0.1)
  assert.equal(g.done, true)
  assert.equal(g.left('me'), 5)
  assert.equal(g.input('me', 'throw'), false)
})

test('NPC 不吃人的输入；弃权后不收；同 seed 同结果', () => {
  const g = createRingToss({ seed: 4, ids: ['me', 'n1'], bots: new Set(['n1']) })
  stepFor(g, 0.3)
  assert.equal(g.input('n1', 'throw'), false)
  g.drop('me')
  assert.equal(g.input('me', 'throw'), false)
  const run = () => {
    const h = createRingToss({ seed: 99, ids: ['me', 'a', 'b', 'c'], bots: new Set(['a', 'b', 'c']) })
    const log = []
    for (let i = 0; i < 1000; i++) {
      if (i % 41 === 0) h.input('me', 'throw')
      for (const e of h.step(DT)) log.push(JSON.stringify(e))
    }
    return log
  }
  assert.deepEqual(run(), run())
})
