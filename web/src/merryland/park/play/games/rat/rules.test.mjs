import assert from 'node:assert/strict'
import test from 'node:test'
import { HOLES, RAT, RAT_ROOM, boardAt, createRat, holeAt, holeOf, holeRC, holeUnder, nearRatStall, popPlan, ratFront } from './rules.ts'
import { RAT_SITE } from '../sites.ts'

const run = (g, until, dt = 0.05, each = () => {}) => {
  const ev = []
  while (g.clock < until && !g.done) {
    ev.push(...g.step(dt))
    each()
  }
  return ev
}

test('冒头序列：种子定、同洞不叠、越往后越密', () => {
  const a = popPlan(7)
  assert.deepEqual(a, popPlan(7))
  assert.notDeepEqual(a, popPlan(8))
  for (let i = 0; i < a.length; i++) for (let j = 0; j < i; j++) if (a[j].hole === a[i].hole) assert.ok(a[j].t + a[j].up <= a[i].t + 1e-9, `${j}/${i} 同洞重叠`)
  assert.ok(a.every(p => p.hole >= 0 && p.hole < HOLES && p.t >= RAT.leadS && p.t + p.up <= RAT.leadS + RAT.playS + 1e-9))
  const half = RAT.leadS + RAT.playS / 2
  assert.ok(a.filter(p => p.t >= half).length > a.filter(p => p.t < half).length, '后半程更密')
  assert.ok(a.length > 50 && a.some(p => p.gold), JSON.stringify(a.length))
  assert.deepEqual(holeRC(holeOf(2, 1)), [2, 1])
  assert.equal(RAT_ROOM.max, 4)
})

test('挪锤 + 敲：对准露头的得分（金 3 普 1），敲空僵直；同一只只能敲一次', () => {
  const g = createRat({ seed: 3, ids: ['me'], bots: new Set() })
  assert.equal(g.input('me', { kind: 'hit' }), false, '开局前不能敲')
  run(g, RAT.leadS + 0.01)
  assert.equal(g.phase, 'play')
  assert.equal(g.cursor('me'), holeOf(1, 1))
  const plan = popPlan(3)
  let got = 0
  let total = 0
  let missed = false
  const each = () => {
    const up = g.ups('me').find(u => u.k > 0.5)
    if (!up) {
      if (!missed && g.ups('me').length === 0 && g.stun('me') === 0) {
        missed = true
        assert.equal(g.input('me', { kind: 'hit' }), true)
        assert.ok(g.stun('me') > 0, '敲空僵直')
        assert.equal(g.input('me', { kind: 'hit' }), false, '僵直中不能敲')
      }
      return
    }
    if (g.stun('me') > 0) return
    g.input('me', { kind: 'aim', hole: up.hole })
    assert.equal(g.cursor('me'), up.hole)
    assert.equal(g.input('me', { kind: 'hit' }), true)
    got++
    total += plan[up.pop].gold ? RAT.gold : 1
    assert.ok(!g.ups('me').some(u => u.pop === up.pop), '敲中就缩回')
  }
  const ev = run(g, 99, 0.05, each)
  assert.ok(g.done)
  assert.ok(missed)
  assert.equal(g.hits('me'), got)
  assert.equal(g.scores()[0].score, total)
  assert.ok(got > plan.length * 0.6, `${got}/${plan.length}`)
  assert.ok(ev.some(e => e.type === 'done'))
})

test('洞板各敲各的：别人敲掉不影响我这块；NPC 能打分、同种子同结果', () => {
  const mk = () => createRat({ seed: 11, ids: ['me', 'npc:1', 'npc:2', 'npc:3'], bots: new Set(['npc:1', 'npc:2', 'npc:3']) })
  const g = mk()
  assert.deepEqual([g.board('me'), g.board('npc:3')], [0, 3])
  assert.equal(g.input('npc:1', { kind: 'hit' }), false, 'NPC 不吃输入')
  run(g, RAT.leadS + 6)
  assert.ok(g.hits('npc:1') + g.hits('npc:2') + g.hits('npc:3') > 0)
  const popsUp = popPlan(11).filter(p => g.clock >= p.t && g.clock < p.t + p.up).length
  assert.equal(g.ups('me').length, popsUp, '我没敲，我这块该露的都露着')
  run(g, 99)
  const rows = g.scores()
  const h = mk()
  run(h, 99)
  assert.deepEqual(h.scores(), rows)
  assert.equal(rows.find(r => r.id === 'me').score, 0)
  assert.ok(rows.filter(r => r.id !== 'me').every(r => r.score > 5), JSON.stringify(rows))
})

test('全员离场提前收局', () => {
  const g = createRat({ seed: 5, ids: ['me', 'npc:1'], bots: new Set(['npc:1']) })
  run(g, RAT.leadS + 1)
  g.drop('me')
  g.drop('npc:1')
  const ev = g.step(0.05)
  assert.ok(g.done && ev.some(e => e.type === 'done'))
})

test('摊位几何：洞心反查回本洞、洞缝里不算；四块板不重叠；摊前站位在板外', () => {
  const s = RAT_SITE
  for (let k = 0; k < 4; k++)
    for (let h = 0; h < HOLES; h++) {
      const p = holeAt(s, k, h)
      assert.equal(holeUnder(s, k, p.x, p.z), h)
      assert.equal(holeUnder(s, (k + 1) % 4, p.x, p.z), -1, '别人板上的洞不算')
    }
  const a = holeAt(s, 0, 0)
  const b = holeAt(s, 0, 1)
  assert.equal(holeUnder(s, 0, (a.x + b.x) / 2, (a.z + b.z) / 2), -1)
  assert.ok(Math.hypot(boardAt(s, 0).x - boardAt(s, 1).x, boardAt(s, 0).z - boardAt(s, 1).z) >= s.hole * 3 + 0.4)
  for (let k = 0; k < 4; k++) {
    const f = ratFront(s, k)
    assert.equal(holeUnder(s, k, f.x, f.z), -1)
    assert.ok(nearRatStall(s, f.x, f.z))
  }
  assert.ok(!nearRatStall(s, s.c[0] - s.n[0] * 12, s.c[1] - s.n[1] * 12))
})
