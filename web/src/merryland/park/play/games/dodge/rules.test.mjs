import assert from 'node:assert/strict'
import test from 'node:test'
import { DODGE, atDodge, courtAt, courtOf, createDodge, dodgeSpot, inCourt, nearDodge, sideline } from './rules.ts'
import { DODGE_SITE, gameClaims } from '../sites.ts'
import { insideObstacle, isWater, walkable, zoneAt } from '../../../../collision.ts'
import { groundHeight } from '../../../terrain.ts'
import { getPathQuery } from '../../../core/paths.ts'
import { MLD_SITES } from '../../../../contract.ts'

const run = (g, each = () => {}, dt = 0.05, cap = 60) => {
  const ev = []
  for (let t = 0; t < cap && !g.done; t += dt) {
    each()
    ev.push(...g.step(dt))
  }
  return ev
}
const fx = (ev, kind) => ev.filter(e => e.type === 'fx' && e.fx.kind === kind).map(e => e.fx)

test('站着不动的真人：被瞄、挨包掉命、挨光出局；没挨的那包 +1', () => {
  const g = createDodge({ seed: 3, ids: ['me'], bots: new Set() })
  const ev = run(g, () => g.input('me', { kind: 'pos', a: 0, b: 0 }))
  assert.ok(fx(ev, 'throw').length >= 2)
  assert.equal(fx(ev, 'hit').length, DODGE.lives)
  assert.deepEqual(fx(ev, 'out').map(f => f.id), ['me'])
  assert.ok(g.out('me') && g.done)
})

test('按 F 接：飞到 1.5 m 内按，+1 命 +3 分，沙包抛向对面；没飞来时按不算', () => {
  const g = createDodge({ seed: 5, ids: ['me'], bots: new Set() })
  assert.equal(g.input('me', { kind: 'catch' }), false)
  const ev = run(g, () => {
    g.input('me', { kind: 'pos', a: 0, b: 0 })
    if (g.canCatch('me')) g.input('me', { kind: 'catch' })
  }, 0.02, 12)
  const c = fx(ev, 'catch')
  assert.ok(c.length >= 1)
  assert.equal(c[0].lives, DODGE.lives + 1)
  assert.ok(g.lives('me') <= DODGE.maxLives)
  assert.equal(fx(ev, 'hit').length, 0)
  assert.ok(g.scores()[0].score >= DODGE.pts.catch)
})

test('NPC：同种子同结果；有躲开的也有挨中的；多人局剩一人提前收局 +5', () => {
  const ids = ['a', 'b', 'c', 'd', 'e', 'f']
  const once = () => {
    const g = createDodge({ seed: 11, ids, bots: new Set(ids) })
    const ev = run(g)
    return { ev, rows: g.scores(), g }
  }
  const x = once()
  const y = once()
  assert.deepEqual(x.rows, y.rows)
  assert.ok(fx(x.ev, 'hit').length >= 1)
  assert.ok(fx(x.ev, 'throw').length > fx(x.ev, 'hit').length)
  for (const id of ids) {
    const p = x.g.pos(id)
    assert.ok(inCourt(p.a, p.b, 0.01), `${id} 跑出场 ${p.a},${p.b}`)
  }
})

test('全员离场：直接收局', () => {
  const g = createDodge({ seed: 1, ids: ['me', 'n1'], bots: new Set(['n1']) })
  g.step(0.1)
  g.drop('me')
  g.drop('n1')
  g.step(0.1)
  assert.ok(g.done)
})

test('场地几何：世界 ↔ 场地系互逆；站位在场里、出局位在场外、入座判定', () => {
  const s = DODGE_SITE
  for (const [a, b] of [[0, 0], [3, -2], [-6.2, 1]]) {
    const p = courtAt(s, a, b)
    const q = courtOf(s, p.x, p.z)
    assert.ok(Math.abs(q.a - a) < 1e-3 && Math.abs(q.b - b) < 1e-3)
  }
  for (let i = 0; i < 8; i++) assert.ok(inCourt(dodgeSpot(i).a, dodgeSpot(i).b, -0.3))
  const o = sideline(1, -0.2)
  assert.ok(!inCourt(o.a, o.b) && Math.abs(o.b) < DODGE.halfB + 1.8)
  const c = courtAt(s, 0, DODGE.halfB + 1)
  assert.ok(atDodge(s, c.x, c.z) && nearDodge(s, c.x, c.z))
})

test('选址：曼陀罗平地，场子 / 两头扔的人 / 场边都可走不下水，不压园路 / 设施 / 别的场子；离机位 13 / 14 ≥ 40 m', () => {
  const s = DODGE_SITE
  const q = getPathQuery()
  const g0 = groundHeight(s.c[0], s.c[1])
  const claims = gameClaims()
  const mine = claims.filter(c => c.label === 'claim-dodge')
  const others = claims.filter(c => c.label !== 'claim-dodge')
  assert.equal(mine.length, 1)
  for (let a = -DODGE.throwA - 0.6; a <= DODGE.throwA + 0.6; a += 0.5) {
    for (let b = -DODGE.halfB - 1.6; b <= DODGE.halfB + 1.6; b += 0.6) {
      const p = courtAt(s, a, b)
      const at = `(${p.x.toFixed(1)}, ${p.z.toFixed(1)})`
      assert.equal(zoneAt(p.x, p.z), 'mantuoluo', at)
      assert.ok(walkable(p.x, p.z, 0.35) && !isWater(p.x, p.z), `${at} 不可走`)
      assert.ok(Math.abs(groundHeight(p.x, p.z) - g0) < 0.15, `${at} 不平`)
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
  const h = q.nearest(s.c[0], s.c[1], 20)
  assert.ok(h && h.dist < 9, `${h?.dist}`)
  for (const [x, z] of [[100.5, 222.6], [101.9, 217.1]]) assert.ok(Math.hypot(s.c[0] - x, s.c[1] - z) > 40)
})
