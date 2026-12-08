import assert from 'node:assert/strict'
import test from 'node:test'
import { CALLER_D, FREEZE, FREEZE_ROOM, atFreezeStart, bellAt, callerAt, createFreeze, freezeHome, laneAt, laneOf, nearFreeze } from './rules.ts'
import { FREEZE_SITE, gameClaims } from '../sites.ts'
import { insideObstacle, isWater, walkable, zoneAt } from '../../../../collision.ts'
import { groundHeight } from '../../../terrain.ts'
import { getPathQuery } from '../../../core/paths.ts'
import { MLD_SITES } from '../../../../contract.ts'

/** 跑到 pred 成立（或局终）；each 每帧在 step 前调。 */
const until = (g, pred, each = () => {}, dt = 0.05, cap = 80) => {
  const ev = []
  for (let t = 0; t < cap && !g.done && !pred(); t += dt) {
    each()
    ev.push(...g.step(dt))
  }
  return ev
}
const fx = (ev, kind) => ev.filter(e => e.type === 'fx' && e.fx.kind === kind).map(e => e.fx)

test('开局先盯着站好；念字 1→6 递增，念完转身、过 0.3 s 才开始盯', () => {
  const g = createFreeze({ seed: 1, ids: ['me'], bots: new Set() })
  assert.equal(g.phase, 'ready')
  assert.equal(g.facing(), 1)
  // ready 里乱动不算
  until(g, () => g.phase !== 'ready', () => g.input('me', { kind: 'pos', a: Math.random(), b: 0 }))
  assert.equal(g.phase, 'go')
  assert.equal(g.caught('me'), 0)
  let last = 0
  until(g, () => g.phase !== 'go', () => {
    const n = g.said()
    assert.ok(n >= last && n >= 1 && n <= 6)
    last = n
    assert.equal(g.facing(), 0)
  })
  assert.equal(last, 6)
  assert.equal(g.phase, 'turn')
  const ev = until(g, () => g.phase !== 'turn', () => g.input('me', { kind: 'pos', a: 2, b: 0 }))
  assert.equal(fx(ev, 'caught').length, 0, '转身里收脚不算')
  assert.equal(g.phase, 'look')
})

test('盯着时挪 > 0.18 m 被看见、退 6 m；站定不算；退到位才能再跑', () => {
  const g = createFreeze({ seed: 2, ids: ['me'], bots: new Set() })
  until(g, () => g.phase === 'go')
  g.input('me', { kind: 'pos', a: 9, b: 1 })
  until(g, () => g.phase === 'look')
  // 原地小晃不算
  let ev = until(g, () => g.phaseLeft() < 0.4, () => g.input('me', { kind: 'pos', a: 9.1, b: 1.05 }))
  assert.equal(fx(ev, 'caught').length, 0)
  ev = g.step(0.01)
  assert.equal(g.input('me', { kind: 'pos', a: 9.4, b: 1 }), true)
  assert.equal(g.mode('me'), 'back')
  assert.equal(g.caught('me'), 1)
  assert.equal(g.backTo('me'), 9.4 - FREEZE.backM)
  ev = g.step(0.01)
  // 没退到位：还是 back，按 F 也敲不了
  g.input('me', { kind: 'pos', a: 6, b: 1 })
  g.step(0.01)
  assert.equal(g.mode('me'), 'back')
  g.input('me', { kind: 'pos', a: 3.6, b: 1 })
  g.step(0.01)
  assert.equal(g.mode('me'), 'run')
  // 一轮盯人只抓一次
  assert.equal(g.caught('me'), 1)
})

test('铃前按 F 敲铃：先到先得，人人到了就收局', () => {
  const g = createFreeze({ seed: 3, ids: ['me', 'you'], bots: new Set() })
  until(g, () => g.phase === 'go')
  assert.equal(g.canRing('me'), false)
  assert.equal(g.input('me', { kind: 'ring' }), false, '离铃太远')
  g.input('me', { kind: 'pos', a: FREEZE.len - 0.5, b: 0.4 })
  g.input('you', { kind: 'pos', a: FREEZE.len - 0.2, b: -3 })
  assert.equal(g.canRing('me'), true)
  assert.equal(g.canRing('you'), false, '铃在中间，靠边够不着')
  let ev = [...g.step(0.05)]
  assert.equal(g.input('me', { kind: 'ring' }), true)
  assert.equal(g.input('me', { kind: 'ring' }), false, '敲过了')
  g.input('you', { kind: 'pos', a: FREEZE.len, b: 0.3 })
  assert.equal(g.input('you', { kind: 'ring' }), true)
  ev.push(...g.step(0.05))
  assert.equal(g.done, true)
  assert.deepEqual(fx(ev, 'ring').map(r => [r.id, r.order]), [['me', 0], ['you', 1]])
  const done = ev.find(e => e.type === 'done')
  assert.deepEqual(done.rows.map(r => [r.id, r.score, r.rank]), [['me', FREEZE.finish, 1], ['you', FREEZE.finish - 1, 2]])
})

test('到时没到的按走了多远排（最多 9，永远在到达者之后）', () => {
  const g = createFreeze({ seed: 4, ids: ['me', 'you', 'him'], bots: new Set() })
  const ev = until(g, () => g.done, () => {
    if (g.phase === 'go') {
      g.input('me', { kind: 'pos', a: 15, b: 0 })
      g.input('you', { kind: 'pos', a: 4.6, b: 1 })
    }
  }, 0.1, 60)
  assert.equal(g.done, true)
  assert.ok(g.timeLeft() === 0)
  const rows = ev.find(e => e.type === 'done').rows
  assert.deepEqual(rows.map(r => [r.id, r.score]), [['me', 8], ['you', 2], ['him', 0]])
})

test('NPC：同种子同结果；有人敲到铃、也有人被看见；不替 NPC 按', () => {
  const ids = ['me', 'npc:a', 'npc:b', 'npc:c', 'npc:d']
  const play = seed => {
    const g = createFreeze({ seed, ids, bots: new Set(ids.slice(1)) })
    const ev = until(g, () => g.done, () => g.input('me', { kind: 'pos', a: -1, b: 0 }), 0.05, 60)
    return { g, ev }
  }
  const a = play(7)
  assert.equal(a.g.done, true)
  assert.deepEqual(a.ev.find(e => e.type === 'done').rows, play(7).ev.find(e => e.type === 'done').rows)
  assert.equal(a.g.input('npc:a', { kind: 'ring' }), false)
  let rings = 0
  let caught = 0
  for (let s = 0; s < 20; s++) {
    const { ev } = play(200 + s)
    rings += fx(ev, 'ring').length
    caught += fx(ev, 'caught').length
  }
  assert.ok(rings >= 40, `敲铃 ${rings}`)
  assert.ok(caught >= 20, `被看见 ${caught}`)
  // NPC 快到铃时收到中间够得着铃
  const g = createFreeze({ seed: 9, ids, bots: new Set(ids.slice(1)) })
  until(g, () => g.order('npc:d') >= 0 || g.done, () => {}, 0.05, 60)
  const p = g.pos('npc:d')
  assert.ok(Math.hypot(p.a - (FREEZE.len + FREEZE.bellD), p.b) <= FREEZE.ringR + 0.5, JSON.stringify(p))
})

test('全员离场：直接收局', () => {
  const g = createFreeze({ seed: 5, ids: ['me'], bots: new Set() })
  g.step(0.1)
  g.drop('me')
  const ev = g.step(0.1)
  assert.equal(g.done, true)
  assert.ok(ev.some(e => e.type === 'done'))
  assert.equal(g.input('me', { kind: 'ring' }), false)
})

test('跑道几何：世界 ↔ 跑道系互逆；候场在起跑线后、铃和木头人在跑道尽头', () => {
  const s = FREEZE_SITE
  for (const [a, b] of [[0, 0], [5, 2], [-1, -3], [18, 0.5]]) {
    const p = laneAt(s, a, b)
    const q = laneOf(s, p.x, p.z)
    assert.ok(Math.abs(q.a - a) < 1e-9 && Math.abs(q.b - b) < 1e-9)
  }
  for (let i = 0; i < FREEZE_ROOM.max; i++) {
    const h = freezeHome(s, i)
    const q = laneOf(s, h.x, h.z)
    assert.ok(q.a < 0 && Math.abs(q.b) <= FREEZE.half)
    assert.ok(atFreezeStart(s, h.x, h.z) && nearFreeze(s, h.x, h.z))
  }
  const bl = laneOf(s, bellAt(s).x, bellAt(s).z)
  assert.ok(bl.a > FREEZE.len && Math.abs(bl.b) < 1e-9)
  assert.ok(Math.abs(laneOf(s, callerAt(s).x, callerAt(s).z).a - (FREEZE.len + CALLER_D)) < 1e-9)
  const mid = laneAt(s, 9, 0)
  assert.ok(!atFreezeStart(s, mid.x, mid.z), '跑道中间不能入座')
  assert.ok(nearFreeze(s, mid.x, mid.z))
  assert.ok(Math.abs(Math.hypot(...s.u) - 1) < 1e-9)
})

test('选址：美国西部平地、整条跑道可走不下水、不压园路 / 设施 / 别的场子，占位罩住跑道到木头人', () => {
  const s = FREEZE_SITE
  const q = getPathQuery()
  const g0 = groundHeight(s.c[0], s.c[1])
  const claims = gameClaims()
  const mine = claims.filter(c => c.label === 'claim-freeze')
  const others = claims.filter(c => c.label !== 'claim-freeze')
  assert.equal(mine.length, 1)
  for (let a = -2; a <= FREEZE.len + CALLER_D; a += 1) {
    for (let b = -FREEZE.half; b <= FREEZE.half; b += 0.875) {
      const p = laneAt(s, a, b)
      const at = `(${p.x.toFixed(1)}, ${p.z.toFixed(1)})`
      assert.equal(zoneAt(p.x, p.z), 'west', at)
      assert.ok(walkable(p.x, p.z, 0.35) && !isWater(p.x, p.z), `${at} 不可走`)
      assert.ok(Math.abs(groundHeight(p.x, p.z) - g0) < 0.3, `${at} 不平`)
      assert.ok(insideObstacle(p.x, p.z, 0, mine) !== null, `${at} 不在占位里`)
      assert.ok(insideObstacle(p.x, p.z, 0.5, others) === null, `${at} 压别的场子`)
      const h = q.nearest(p.x, p.z, 20)
      if (h) assert.ok(h.dist > (q.graph.edges[h.edge].widthM ?? 4.8) / 2 + 0.3, `${at} 压园路`)
      for (const [k, st] of Object.entries(MLD_SITES)) {
        if (/Plaza$/.test(k) || !st.r) continue
        assert.ok(Math.hypot(p.x - st.x, p.z - st.z) > st.r + 2, `${at} 压 ${k}`)
      }
    }
  }
  // 起跑线离园路不远（路过的人看得见、走两步就到）
  const h = q.nearest(s.c[0], s.c[1], 20)
  assert.ok(h && h.dist < 8, `${h?.dist}`)
  // 离湖滨路机位 13 / 14 南望视野 ≥ 40 m
  for (const [x, z] of [[100.5, 222.6], [101.9, 217.1]]) assert.ok(Math.hypot(s.c[0] - x, s.c[1] - z) > 40)
})
