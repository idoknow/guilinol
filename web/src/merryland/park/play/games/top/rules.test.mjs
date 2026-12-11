import assert from 'node:assert/strict'
import test from 'node:test'
import { TOP, atTop, createTop, nearTop, ringAt, ringOf, topSpot } from './rules.ts'
import { TOP_SITE, gameClaims } from '../sites.ts'
import { insideObstacle, isWater, walkable, zoneAt } from '../../../../collision.ts'
import { groundHeight } from '../../../terrain.ts'
import { getPathQuery } from '../../../core/paths.ts'
import { MLD_SITES } from '../../../../contract.ts'

/** 跑到收局或 limit 秒，收集 fx。 */
function run(g, limit = 60, each = () => {}) {
  const fx = []
  let rows = null
  for (let t = 0; t < limit && !g.done; t += 1 / 60) {
    each(g)
    for (const e of g.step(1 / 60)) {
      if (e.type === 'fx') fx.push(e.fx)
      if (e.type === 'done') rows = e.rows
    }
  }
  return { fx, rows }
}

test('单人不抽：转速一路掉到 0 倒下，出局收局；倒了不加分', () => {
  const g = createTop({ seed: 1, ids: ['me'], bots: new Set() })
  const { fx, rows } = run(g)
  assert.ok(g.done)
  assert.equal(g.top('me').out, 'fall')
  assert.ok(fx.some(f => f.kind === 'out' && f.id === 'me' && f.why === 'fall'))
  assert.equal(rows[0].score, 0)
})

test('抽鞭：离陀螺 1.7 m 内才抽得到；转速回升、朝「人 → 陀螺」方向冲；冷却内再按无效', () => {
  const g = createTop({ seed: 2, ids: ['me'], bots: new Set() })
  run(g, TOP.readyS + 0.05)
  assert.equal(g.phase, 'play')
  const t0 = g.top('me')
  // 站远了抽不到
  g.input('me', { kind: 'pos', a: t0.a - 3, b: t0.b })
  assert.equal(g.canWhip('me'), false)
  assert.equal(g.input('me', { kind: 'whip' }), false)
  // 站到陀螺 −a 侧 1 m 处抽：陀螺往 +a 冲
  run(g, 1)
  const t1 = g.top('me')
  g.input('me', { kind: 'pos', a: t1.a - 1, b: t1.b })
  assert.equal(g.canWhip('me'), true)
  assert.equal(g.input('me', { kind: 'whip' }), true)
  assert.ok(g.top('me').spin > t1.spin + 0.2)
  assert.equal(g.input('me', { kind: 'whip' }), false)
  run(g, 0.3)
  assert.ok(g.top('me').a > t1.a + 0.15, `${g.top('me').a} vs ${t1.a}`)
  assert.equal(g.whips('me'), 1)
})

test('相撞：两只陀螺往中间抽会撞上，撞赢 +1；撞出圈记给撞它的人 +3', () => {
  const g = createTop({ seed: 3, ids: ['me', 'you'], bots: new Set() })
  run(g, TOP.readyS + 0.05)
  // 两人轮流把陀螺往中间抽，直到撞上
  const { fx } = run(g, 20, gg => {
    for (const id of ['me', 'you']) {
      const t = gg.top(id)
      if (t.out) continue
      const r = Math.hypot(t.a, t.b) || 1
      gg.input(id, { kind: 'pos', a: t.a + (t.a / r) * 0.9, b: t.b + (t.b / r) * 0.9 })
      if (gg.canWhip(id) && (t.spin < 0.7 || id === 'me')) gg.input(id, { kind: 'whip' })
    }
  })
  const bumps = fx.filter(f => f.kind === 'bump')
  assert.ok(bumps.length > 0)
  assert.equal(g.bumps('me') + g.bumps('you'), bumps.length)
  const outs = fx.filter(f => f.kind === 'out')
  for (const o of outs.filter(o => o.by)) assert.notEqual(o.by, o.id)
  // 撞赢各 +1，撞出圈 +3，活到最后 +2 / +5
  const total = g.scores().reduce((n, r) => n + r.score, 0)
  const knocks = outs.filter(o => o.by).length
  assert.ok(total >= bumps.length + knocks * 3, `${total} vs ${bumps.length} + ${knocks} × 3`)
})

test('NPC：同种子同结果；会抽鞭、会撞；多人局剩一只提前收局 +5', () => {
  const ids = ['me', 'n1', 'n2', 'n3', 'n4']
  const play = seed => {
    const g = createTop({ seed, ids, bots: new Set(ids.slice(1)) })
    const r = run(g)
    return { g, ...r }
  }
  const a = play(7)
  const b = play(7)
  assert.deepEqual(a.rows, b.rows)
  assert.ok(a.fx.some(f => f.kind === 'whip' && f.id !== 'me'))
  assert.ok(a.fx.some(f => f.kind === 'bump'))
  // 多跑几局：总有提前收局的，赢家拿到最后一只 +5
  let early = 0
  for (let s = 1; s <= 12; s++) {
    const { g, fx } = play(s)
    assert.ok(g.done)
    const alive = ids.filter(id => !g.out(id))
    if (alive.length === 1 && fx.filter(f => f.kind === 'out').length === ids.length - 1) early++
  }
  assert.ok(early > 0)
})

test('全员离场：直接收局；人走出活动圈被拉回圈边', () => {
  const g = createTop({ seed: 4, ids: ['me'], bots: new Set() })
  run(g, TOP.readyS + 0.05)
  g.input('me', { kind: 'pos', a: 20, b: 0 })
  assert.ok(Math.abs(Math.hypot(g.pos('me').a, g.pos('me').b) - TOP.roamR) < 1e-6)
  g.drop('me')
  run(g, 0.1)
  assert.ok(g.done)
})

test('场地几何：世界 ↔ 场地系互逆；开局站位在圈外、陀螺在圈里，入座判定', () => {
  const s = TOP_SITE
  for (const [a, b] of [[0, 0], [1.5, -2], [-3, 2.2]]) {
    const p = ringAt(s, a, b)
    const q = ringOf(s, p.x, p.z)
    assert.ok(Math.abs(q.a - a) < 1e-9 && Math.abs(q.b - b) < 1e-9)
  }
  for (let i = 0; i < 8; i++) {
    const h = topSpot(i, 8)
    assert.ok(Math.hypot(h.a, h.b) > TOP.ringR)
    assert.ok(Math.hypot(h.ta, h.tb) < TOP.ringR - TOP.topR)
  }
  const c = ringAt(s, 0, 0)
  assert.ok(atTop(s, c.x, c.z) && nearTop(s, c.x, c.z))
  const far = ringAt(s, 9, 0)
  assert.ok(!atTop(s, far.x, far.z) && !nearTop(s, far.x, far.z))
})

test('选址：曼陀罗湖岸平地，圈 + 人走的一圈都可走不下水，不压园路 / 设施 / 别的场子；离机位 13 / 14 ≥ 40 m', () => {
  const s = TOP_SITE
  const q = getPathQuery()
  const g0 = groundHeight(s.c[0], s.c[1])
  const claims = gameClaims()
  const mine = claims.filter(c => c.label === 'claim-top')
  const others = claims.filter(c => c.label !== 'claim-top')
  assert.equal(mine.length, 1)
  const R = TOP.roamR
  for (let a = -R; a <= R + 1e-6; a += 0.5) {
    for (let b = -R; b <= R + 1e-6; b += 0.5) {
      if (Math.hypot(a, b) > R - 0.05) continue
      const p = ringAt(s, a, b)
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
  // 曼陀罗游湖画舫航线（IDOK-1001）：圈外人走的一圈离水边 ≥ 2 m
  for (let a = -(R + 2); a <= R + 2 + 1e-6; a += 0.25) {
    for (let b = -(R + 2); b <= R + 2 + 1e-6; b += 0.25) {
      if (Math.hypot(a, b) > R + 2) continue
      const p = ringAt(s, a, b)
      assert.ok(!isWater(p.x, p.z), `(${p.x.toFixed(1)}, ${p.z.toFixed(1)}) 离水不足 2 m`)
    }
  }
  const h = q.nearest(s.c[0], s.c[1], 20)
  assert.ok(h && h.dist < 9, `${h?.dist}`)
  for (const [x, z] of [[100.5, 222.6], [101.9, 217.1]]) assert.ok(Math.hypot(s.c[0] - x, s.c[1] - z) > 40)
})
