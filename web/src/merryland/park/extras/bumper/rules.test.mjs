// 碰碰车一局规则：房间、确定性、圆碰撞与反弹、撞人计分（侧撞 / 重撞加分）、三连撞彩蛋、NPC 会撞人、回车位、局终名次。
import assert from 'node:assert/strict'
import test from 'node:test'
import { BUMP, BUMP_ROOM, createBumpGame } from './rules.ts'
import { BUMP_SITE, slotAt } from './site.ts'

const S = BUMP_SITE
const npcs = n => Array.from({ length: n }, (_, i) => `npc:${i}`)
const mk = (ids, bots = ids.filter(id => id.startsWith('npc:')), extra = {}) => createBumpGame({ seed: 7, ids, bots: new Set(bots), ...extra })
/** 全员上车并走完 ready，停在 play 开头。 */
const toPlay = g => {
  for (const id of g.ids) g.board(id)
  const evs = []
  for (let i = 0; i < 400 && g.phase !== 'play'; i++) evs.push(...g.step(1 / 60))
  assert.equal(g.phase, 'play')
  return evs
}
const run = (g, s, each) => {
  const evs = []
  for (let t = 0; t < s; t += 1 / 60) {
    each?.(g)
    evs.push(...g.step(1 / 60))
  }
  return evs
}
const place = (c, x, z, h, v = 0) => {
  c.x = x
  c.z = z
  c.h = h
  c.vx = Math.sin(h) * v
  c.vz = Math.cos(h) * v
  c.w = 0
}
const fxOf = (evs, kind) => evs.filter(e => e.type === 'fx' && e.fx.kind === kind).map(e => e.fx)

test('房间：2–8 人、NPC 补满 8 座、开局后不能插队；一局对撞 45–60 秒', () => {
  assert.equal(BUMP_ROOM.min, 2)
  assert.equal(BUMP_ROOM.max, 8)
  assert.equal(BUMP_ROOM.npcFill, BUMP_ROOM.max)
  assert.equal(BUMP_ROOM.lateJoin, false)
  assert.equal(S.slots, BUMP_ROOM.max)
  assert.ok(BUMP.durationS >= 45 && BUMP.durationS <= 60)
})

test('上车：全员坐上才倒数；没坐齐到点也开', () => {
  const g = mk(['me', 'npc:0'])
  g.step(0.1)
  assert.equal(g.phase, 'board')
  g.board('me')
  g.step(0.1)
  assert.equal(g.phase, 'board', '还有人没坐上')
  g.board('npc:0')
  const evs = g.step(0.1)
  assert.equal(g.phase, 'ready')
  assert.deepEqual(fxOf(evs, 'phase').map(f => f.phase), ['ready'])
  const h = mk(['me', 'npc:0'])
  h.board('me')
  run(h, BUMP.boardMaxS + 0.2)
  assert.notEqual(h.phase, 'board')
  assert.ok(h.cars.every(c => c.aboard))
})

test('同一 seed + 同样步进 → 同样的撞击与名次', () => {
  const once = () => {
    const ids = ['me', ...npcs(7)]
    const g = mk(ids)
    for (const id of ids) g.board(id)
    const fx = []
    let rows = null
    for (let i = 0; i < 6000 && !g.done; i++) {
      g.input('me', { throttle: i % 300 < 200 ? 1 : -0.5, steer: Math.sin(i / 40) })
      for (const e of g.step(1 / 30)) {
        if (e.type === 'fx' && e.fx.kind === 'bump') fx.push(`${e.fx.a}>${e.fx.b}:${e.fx.points}`)
        if (e.type === 'done') rows = e.rows
      }
    }
    return { fx: fx.join('|'), rows: JSON.stringify(rows) }
  }
  const a = once()
  const b = once()
  assert.ok(a.fx.length > 0)
  assert.equal(a.fx, b.fx)
  assert.equal(a.rows, b.rows)
})

test('车车圆碰撞：不重叠、等质量弹开；撞人者 +1，撞对方车尾 +1，重撞再 +1', () => {
  const g = mk(['me', 'you'], [])
  toPlay(g)
  const [me, you] = [g.carOf('me'), g.carOf('you')]
  // 正面顶对方车头（对方朝我开过来、但慢）：只 +1
  place(me, 0, 0, 0, 2.2)
  place(you, 0, 1.6, Math.PI, 0)
  let evs = run(g, 0.4, gg => {
    gg.input('me', { throttle: 0, steer: 0 })
    gg.input('you', { throttle: 0, steer: 0 })
  })
  const d = Math.hypot(me.x - you.x, me.z - you.z)
  assert.ok(d >= 2 * BUMP.R - 1e-6, `分开了 ${d}`)
  let bump = fxOf(evs, 'bump')
  assert.equal(bump.length, 1)
  assert.equal(bump[0].hitter, 'me')
  assert.equal(bump[0].victim, 'you')
  assert.equal(bump[0].points, 1)
  assert.ok(you.vz > 0.5, '对方被顶走')
  const score = evs.find(e => e.type === 'score')
  assert.deepEqual([score.id, score.delta, score.total], ['me', 1, 1])

  // 冲刺撞对方车尾（对方背对我）：1 + 车尾 1 + 重撞 1
  const h = mk(['me', 'you'], [])
  toPlay(h)
  const [a, b] = [h.carOf('me'), h.carOf('you')]
  place(a, -3, 0, Math.PI / 2, 4.6)
  place(b, -1.4, 0, Math.PI / 2, 0)
  a.boostT = 0.5
  evs = run(h, 0.3, gg => gg.input('me', { throttle: 1, steer: 0 }))
  bump = fxOf(evs, 'bump')
  assert.equal(bump.length, 1)
  assert.equal(bump[0].points, 3)
  assert.equal(h.scores().find(r => r.id === 'me').score, 3)
})

test('两车都慢（< 0.8 m/s）：只是蹭到，不计分；同一对 0.6 s 内不重复计分', () => {
  const g = mk(['me', 'you'], [])
  toPlay(g)
  const [me, you] = [g.carOf('me'), g.carOf('you')]
  place(me, 0, 0, 0, 0.7)
  place(you, 0, 1.52, Math.PI, 0.5)
  const evs = run(g, 0.3)
  assert.ok(fxOf(evs, 'bump').every(f => f.points === 0))
  assert.equal(evs.filter(e => e.type === 'score').length, 0)
})

test('撞墙：被挡在护栏内、反弹；空车位是不动的圆', () => {
  const g = mk(['me', 'npc:0'], [])
  toPlay(g)
  const me = g.carOf('me')
  place(me, S.hw - 2, 0, Math.PI / 2, 4)
  const evs = run(g, 1, gg => gg.input('me', { throttle: 1, steer: 0 }))
  assert.ok(me.x <= S.hw - BUMP.R + 1e-6)
  assert.ok(fxOf(evs, 'wall').length >= 1)
  assert.deepEqual([...g.parked], [2, 3, 4, 5, 6, 7])
  const p = slotAt(4)
  place(me, p.x, p.z + 2.4, Math.PI, 3)
  run(g, 1, gg => gg.input('me', { throttle: 1, steer: 0 }))
  assert.ok(Math.hypot(me.x - p.x, me.z - p.z) >= 2 * BUMP.R - 1e-6, '没压进停着的空车')
})

test('三连撞：5 秒内连得 3 次撞分 → 喇叭彩纸 +2', () => {
  const g = mk(['me', 'a', 'b', 'c'], [])
  toPlay(g)
  const me = g.carOf('me')
  let evs = []
  for (const [i, id] of ['a', 'b', 'c'].entries()) {
    const v = g.carOf(id)
    place(me, 0, -2, 0, 3)
    place(v, 0, -0.6, Math.PI / 2, 0)
    evs.push(...run(g, 0.25))
    assert.equal(g.streakOf('me'), i === 2 ? 0 : i + 1)
    for (const id2 of ['a', 'b', 'c']) place(g.carOf(id2), -5 + ['a', 'b', 'c'].indexOf(id2) * 1.7, 3.5, 0, 0)
  }
  const combo = fxOf(evs, 'combo')
  assert.equal(combo.length, 1)
  assert.equal(combo[0].id, 'me')
  const pts = fxOf(evs, 'bump').filter(f => f.hitter === 'me').reduce((s, f) => s + f.points, 0)
  assert.equal(g.scores().find(r => r.id === 'me').score, pts + BUMP.comboBonus)
})

test('冲刺：加速、冷却内再按无效', () => {
  const g = mk(['me', 'npc:0'])
  toPlay(g)
  assert.equal(g.input('me', { throttle: 1, steer: 0, boost: true }), true)
  const evs = g.step(1 / 60)
  assert.equal(fxOf(evs, 'boost').length, 1)
  assert.equal(g.input('me', { throttle: 1, steer: 0, boost: true }), false)
  assert.ok(Math.hypot(g.carOf('me').vx, g.carOf('me').vz) > BUMP.boostV * 0.8)
})

test('NPC 会追着撞：8 车一局有几十次计分撞击，常有人撞真人', () => {
  const ids = ['me', ...npcs(7)]
  const g = mk(ids)
  for (const id of ids) g.board(id)
  let scored = 0
  let onMe = 0
  for (let i = 0; i < 6000 && !g.done; i++) {
    g.input('me', { throttle: 0, steer: 0 })
    for (const e of g.step(1 / 30)) {
      if (e.type !== 'fx' || e.fx.kind !== 'bump' || !e.fx.points) continue
      scored++
      if (e.fx.victim === 'me') onMe++
    }
  }
  assert.ok(scored >= 25, `计分撞击 ${scored}`)
  assert.ok(onMe >= 3, `撞真人 ${onMe}`)
})

test('局终：车自己开回车位（不瞬移）、发 done 名次；真人离场车交 NPC', () => {
  const ids = ['me', ...npcs(3)]
  const g = mk(ids, npcs(3), { slots: [0, 7, 6, 5] })
  assert.equal(g.carOf('npc:0').slot, 7)
  assert.deepEqual([...g.parked], [1, 2, 3, 4])
  toPlay(g)
  run(g, 10)
  g.drop('me')
  assert.equal(g.carOf('me').bot, true)
  g.skipTo(0.05)
  let rows = null
  let maxJump = 0
  const last = new Map(g.cars.map(c => [c.id, [c.x, c.z]]))
  for (let i = 0; i < 1200 && !g.done; i++) {
    for (const e of g.step(1 / 60)) if (e.type === 'done') rows = e.rows
    if (g.phase === 'return') {
      for (const c of g.cars) {
        const [x, z] = last.get(c.id)
        maxJump = Math.max(maxJump, Math.hypot(c.x - x, c.z - z))
      }
    }
    for (const c of g.cars) last.set(c.id, [c.x, c.z])
  }
  assert.ok(g.done)
  assert.ok(maxJump < 0.2, `回位每帧最大位移 ${maxJump}`)
  for (const c of g.cars) {
    const s = slotAt(c.slot)
    assert.ok(Math.hypot(c.x - s.x, c.z - s.z) < 1e-6 && c.h === s.h, `${c.id} 回到车位 ${c.slot}`)
  }
  assert.equal(rows.length, 4)
  assert.equal(rows[0].rank, 1)
})
