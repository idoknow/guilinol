import assert from 'node:assert/strict'
import test from 'node:test'
import {
  DODGE,
  atDodge,
  courtAt,
  courtDir,
  courtOf,
  createDodge,
  dodgeSpot,
  inRing,
  nearDodge,
  sideline,
  throwSpot,
} from './rules.ts'
import {DODGE_SITE, gameClaims} from '../sites.ts'
import {insideObstacle, isWater, walkable, zoneAt} from '../../../../collision.ts'
import {groundHeight} from '../../../terrain.ts'
import {getPathQuery} from '../../../core/paths.ts'
import {MLD_SITES} from '../../../../contract.ts'

const run = (g, each = () => {}, dt = 1 / 60, cap = 60) => {
  const ev = []
  for (let t = 0; t < cap && !g.done; t += dt) {
    each(t)
    ev.push(...g.step(dt))
  }
  return ev
}
const fx = (ev, kind) => ev.filter(e => e.type === 'fx' && e.fx.kind === kind).map(e => e.fx)
const NPCS = ['n1', 'n2', 'n3', 'n4', 'n5']

test('真人站着不动：两只球轮着砸，挨光出局', () => {
  const g = createDodge({seed: 3, ids: ['me'], bots: new Set()})
  const ev = run(g, () => g.input('me', {kind: 'pos', a: 0, b: 0}))
  assert.ok(fx(ev, 'throw').length >= DODGE.lives)
  assert.equal(fx(ev, 'hit').filter(f => f.id === 'me').length, DODGE.lives)
  assert.deepEqual(
    fx(ev, 'out').map(f => f.id),
    ['me'],
  )
  assert.ok(g.out('me') && g.done)
  assert.equal(g.balls().length, 2)
})

test('躲的人只躲不接：按 F 不算，球照样砸', () => {
  const g = createDodge({seed: 5, ids: ['me'], bots: new Set()})
  g.step(DODGE.readyS + 0.01)
  let acted = 0
  const ev = run(
    g,
    () => {
      g.input('me', {kind: 'pos', a: 0, b: 0})
      if (g.input('me', {kind: 'act'})) acted++
    },
    1 / 60,
    15,
  )
  assert.equal(acted, 0)
  assert.equal(fx(ev, 'catch').length, 0)
  assert.ok(fx(ev, 'hit').length >= 1)
  assert.equal(g.role('me'), 'dodge')
})

test('NPC 躲得灵：单球几乎砸不中，砸中的多半是补球；同种子同结果，所有人留在圈里', () => {
  let single = 0
  let combo = 0
  let throws = 0
  for (let seed = 1; seed <= 12; seed++) {
    const g = createDodge({seed, ids: NPCS, bots: new Set(NPCS)})
    const ev = run(g)
    const hits = fx(ev, 'hit')
    combo += hits.filter(h => h.combo).length
    single += hits.filter(h => !h.combo).length
    throws += fx(ev, 'throw').length
    for (const id of NPCS) {
      const p = g.pos(id)
      if (!g.out(id)) assert.ok(inRing(p.a, p.b, 0.01), `${id} 跑出圈 ${p.a},${p.b}`)
    }
  }
  assert.ok(throws > 0)
  assert.ok(single / throws < 0.08, `单球命中 ${single}/${throws}`)
  assert.ok(combo > single, `补球 ${combo} 应多于单球 ${single}`)
  const once = () => {
    const g = createDodge({seed: 11, ids: NPCS, bots: new Set(NPCS)})
    run(g)
    return g.scores()
  }
  assert.deepEqual(once(), once())
})

test('真人当扔的人：圈里扔不了；退到圈外对准就扔，红圈补一球比单扔准得多', () => {
  const ids = ['me', ...NPCS]
  const solo = {throws: 0, hits: 0}
  const hot = {throws: 0, hits: 0}
  for (let seed = 1; seed <= 10; seed++) {
    for (const mode of ['solo', 'hot']) {
      const g = createDodge({seed, ids, bots: new Set(NPCS), throwers: ['me']})
      assert.equal(g.role('me'), 'throw')
      assert.equal(g.role('n1'), 'dodge')
      g.input('me', {kind: 'pos', a: 0, b: 0, fa: 1, fb: 0})
      g.step(DODGE.readyS + 0.01)
      assert.equal(g.canThrow('me'), false, '站圈里不该能扔')
      const k = g.thrower(0).human === 'me' ? 0 : 1
      const st = mode === 'solo' ? solo : hot
      const ev = run(g, () => {
        // 站在 NPC 搭档对面的圈外，朝圈心
        const o = g.thrower(1 - k)
        const th = Math.atan2(-o.b, -o.a)
        const a = Math.cos(th) * DODGE.throwR
        const b = Math.sin(th) * DODGE.throwR
        g.input('me', {kind: 'pos', a, b, fa: -a, fb: -b})
        const l = g.lock('me')
        if (!g.canThrow('me') || !l) return
        if ((mode === 'solo' || l.hot) && g.input('me', {kind: 'act'})) st.throws++
      })
      st.hits += fx(ev, 'hit').filter(h => h.by === k).length
    }
  }
  assert.ok(solo.throws > 20 && hot.throws > 5, `solo ${solo.throws} hot ${hot.throws}`)
  assert.ok(solo.hits / solo.throws < 0.15, `单扔命中 ${solo.hits}/${solo.throws}`)
  assert.ok(hot.hits / hot.throws > 0.5, `补球命中 ${hot.hits}/${hot.throws}`)
})

test('只有一个人想扔：至少留一个躲的人，否则不当扔的人', () => {
  const g = createDodge({seed: 2, ids: ['me'], bots: new Set(), throwers: ['me']})
  assert.equal(g.role('me'), 'dodge')
})

test('扔的人离座：NPC 小孩接手这个位子', () => {
  const ids = ['me', ...NPCS]
  const g = createDodge({seed: 4, ids, bots: new Set(NPCS), throwers: ['me']})
  const k = g.thrower(0).human === 'me' ? 0 : 1
  g.step(0.5)
  g.drop('me')
  assert.equal(g.thrower(k).human, null)
  const ev = run(g, undefined, 1 / 60, 8)
  assert.ok(fx(ev, 'throw').some(f => f.from === k))
})

test('全员离场：直接收局', () => {
  const g = createDodge({seed: 1, ids: ['me', 'n1'], bots: new Set(['n1'])})
  g.step(0.1)
  g.drop('me')
  g.drop('n1')
  g.step(0.1)
  assert.ok(g.done)
})

test('场地几何：世界 ↔ 场地系互逆；站位在圈里、出局位在圈外、入座与扔球位判定', () => {
  const s = DODGE_SITE
  for (const [a, b] of [
    [0, 0],
    [3, -2],
    [-6.2, 1],
  ]) {
    const p = courtAt(s, a, b)
    const q = courtOf(s, p.x, p.z)
    assert.ok(Math.abs(q.a - a) < 1e-3 && Math.abs(q.b - b) < 1e-3)
  }
  const d = courtDir(s, s.u[0], s.u[1])
  assert.ok(Math.abs(d.a - 1) < 1e-3 && Math.abs(d.b) < 1e-3)
  for (let i = 0; i < 8; i++) assert.ok(inRing(dodgeSpot(i).a, dodgeSpot(i).b, -0.3))
  const o = sideline(1, -0.2)
  assert.ok(!inRing(o.a, o.b, 1) && Math.abs(Math.hypot(o.a, o.b) - DODGE.sideR) < 1e-6)
  const mid = courtAt(s, 0, 0)
  const out = courtAt(s, 0, DODGE.throwR)
  const far = courtAt(s, 0, DODGE.r + DODGE.joinM + 0.3)
  assert.ok(atDodge(s, mid.x, mid.z) && !throwSpot(s, mid.x, mid.z))
  assert.ok(atDodge(s, out.x, out.z) && throwSpot(s, out.x, out.z))
  assert.ok(!atDodge(s, far.x, far.z) && nearDodge(s, far.x, far.z))
})

test('选址：中国城湖岸平地，圈 / 扔球位 / 场边都可走不下水，不压园路 / 设施 / 别的场子；离机位 13 / 14 ≥ 40 m', () => {
  const s = DODGE_SITE
  const q = getPathQuery()
  const g0 = groundHeight(s.c[0], s.c[1])
  const claims = gameClaims()
  const mine = claims.filter(c => c.label === 'claim-dodge')
  const others = claims.filter(c => c.label !== 'claim-dodge')
  assert.equal(mine.length, 1)
  const R = DODGE.sideR + 0.5
  for (let a = -R; a <= R; a += 0.5) {
    for (let b = -R; b <= R; b += 0.5) {
      if (Math.hypot(a, b) > R) continue
      const p = courtAt(s, a, b)
      const at = `(${p.x.toFixed(1)}, ${p.z.toFixed(1)})`
      assert.equal(zoneAt(p.x, p.z), 'china', at)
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
  assert.ok(h && h.dist < 12, `${h?.dist}`)
  for (const [x, z] of [
    [100.5, 222.6],
    [101.9, 217.1],
  ])
    assert.ok(Math.hypot(s.c[0] - x, s.c[1] - z) > 40)
})
