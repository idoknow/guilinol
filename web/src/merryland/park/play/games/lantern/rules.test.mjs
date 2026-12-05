import assert from 'node:assert/strict'
import test from 'node:test'
import { LANTERN, LANTERN_ROOM, WISHES, bankAt, createLantern, homeSpot, likeLen, pathAt, pathLen, stepsSpot } from './rules.ts'
import { LANTERN_SITE } from '../sites.ts'

const C = LANTERN_SITE.course

/** 跑一局：me 按脚本走位 / 按键，返回成绩与事件。 */
function play(seed, ids, me) {
  const g = createLantern({ seed, ids, bots: new Set(ids.filter(id => id.startsWith('npc:'))), course: C })
  const evs = []
  let rows = null
  for (let t = 0; t < 80 && !rows; t += 0.1) {
    me?.(g)
    for (const e of g.step(0.1)) {
      evs.push(e)
      if (e.type === 'done') rows = e.rows
    }
  }
  return { g, rows, evs }
}

/** 本机：先去石埠放灯，再追着能赞的灯走（站在灯对岸）。 */
const eager = g => {
  if (g.mine('me') < 0) {
    const s = stepsSpot(C, 1)
    g.input('me', s)
    return
  }
  for (let i = 0; i < g.lanterns().length; i++) {
    if (g.lanterns()[i].owner === 'me') continue
    const b = bankAt(C, g.sOf(i))
    g.input('me', b)
  }
}

test('房间：1 人可开，最多 8 人', () => {
  assert.equal(LANTERN_ROOM.min, 1)
  assert.equal(LANTERN_ROOM.max, 8)
  assert.ok(WISHES.every(w => w.length <= 4))
})

test('折线取点：两端夹住，岸线点与灯同步', () => {
  const L = pathLen(C.drift)
  assert.deepEqual([pathAt(C.drift, -1).x, pathAt(C.drift, -1).z], [...C.drift[0]])
  const end = pathAt(C.drift, L + 5)
  assert.ok(Math.hypot(end.x - C.drift.at(-1)[0], end.z - C.drift.at(-1)[1]) < 1e-9)
  // 贴岸段：岸上对应点离灯不超过点赞半径
  for (let s = 0; s <= likeLen(C); s += 0.5) {
    const p = pathAt(C.drift, s)
    const b = bankAt(C, s)
    assert.ok(Math.hypot(p.x - b.x, p.z - b.z) < LANTERN.likeR - 0.3, `s=${s}`)
  }
  const h = homeSpot(C, 0, 3)
  assert.ok(Math.hypot(h.x - C.steps[0], h.z - C.steps[1]) < 3)
})

test('单人：石埠放灯，漂过贴岸段就收局；离石埠远放不了，自己的灯赞不了', () => {
  const g = createLantern({ seed: 7, ids: ['me'], bots: new Set(), course: C })
  g.step(LANTERN.leadS + 0.1)
  assert.equal(g.phase, 'float')
  assert.equal(g.input('me', { x: C.steps[0] - 6, z: C.steps[1] }), false)
  assert.deepEqual(g.target('me', C.steps[0], C.steps[1]), { kind: 'float', wish: g.wish('me') })
  assert.equal(g.input('me', { x: C.steps[0], z: C.steps[1] }), true)
  assert.equal(g.mine('me'), 0)
  assert.equal(g.input('me', { x: C.steps[0], z: C.steps[1] }), false, '自己的灯不能赞、不能再放')
  let rows = null
  for (let t = 0; t < 80 && !rows; t += 0.2) for (const e of g.step(0.2)) if (e.type === 'done') rows = e.rows
  assert.ok(rows)
  assert.ok(g.sOf(0) >= likeLen(C))
  assert.ok(g.clock < LANTERN.maxS, `单人局按灯收：${g.clock.toFixed(1)} s`)
  assert.deepEqual(rows.map(r => [r.id, r.score]), [['me', 0]])
})

test('多人：NPC 都放灯、会互赞；本机赞到的灯 +1 给双方，每盏只赞一次', () => {
  const ids = ['me', 'npc:1', 'npc:2', 'npc:3', 'npc:4']
  const { g, rows, evs } = play(11, ids, eager)
  assert.ok(rows)
  assert.equal(g.lanterns().length, 5)
  const likes = evs.filter(e => e.type === 'fx' && e.fx.kind === 'like')
  assert.ok(likes.length >= 6, `赞 ${likes.length}`)
  const pairs = new Set(likes.map(e => `${e.fx.from}>${e.fx.idx}`))
  assert.equal(pairs.size, likes.length, '每人每盏只赞一次')
  assert.equal(g.given('me'), 4, '本机赞遍别人的灯')
  for (const id of ids) assert.equal(rows.find(r => r.id === id).score, g.given(id) + g.received(id))
  for (const e of likes) assert.notEqual(g.lanterns()[e.fx.idx].owner, e.fx.from)
})

test('同 seed + 同输入 → 同结果；弃权的 NPC 不再放灯', () => {
  const ids = ['me', 'npc:1', 'npc:2', 'npc:3']
  const a = play(3, ids, eager)
  const b = play(3, ids, eager)
  assert.deepEqual(a.rows, b.rows)
  const g = createLantern({ seed: 3, ids, bots: new Set(ids.slice(1)), course: C })
  g.drop('npc:2')
  for (let t = 0; t < 80 && !g.done; t += 0.2) g.step(0.2)
  assert.equal(g.mine('npc:2'), -1)
  assert.ok(g.done)
})
