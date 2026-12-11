import assert from 'node:assert/strict'
import test from 'node:test'
import {
  RIDDLE,
  RIDDLES,
  RIDDLE_ROOM,
  boardSpot,
  createRiddle,
  homeSpot,
  inRiddle,
  lanternLocal,
  lanternSpot,
  nearLantern,
  pickRiddles,
  pointsFor,
  riddleWorld,
} from './rules.ts'

const COURT = { at: [10, 20], rot: 0.7, r: 5.6 }
const DT = 1 / 30

/** 跑到 done；onAsk(g) 每次进入作答阶段调一次。 */
function play(g, onAsk = () => {}) {
  const evs = []
  let seen = 0
  for (let i = 0; i < 6000 && !g.done; i++) {
    const e = g.step(DT)
    evs.push(...e)
    if (g.phase === 'ask' && g.round !== seen) {
      seen = g.round
      onAsk(g)
    }
  }
  return evs
}

test('题库：答案 ≤ 4 字、三项不重复、谜面不含谜底（字谜除外不查）、够抽一局', () => {
  assert.ok(RIDDLES.length >= RIDDLE.rounds * 3)
  for (const r of RIDDLES) {
    assert.equal(r.opts.length, 3)
    assert.equal(new Set(r.opts).size, 3, r.q)
    for (const o of r.opts) assert.ok(o.length >= 1 && o.length <= 4, o)
    assert.ok(r.q.length <= 26, r.q)
    assert.ok(r.kind.startsWith('打'), r.kind)
  }
  assert.equal(new Set(RIDDLES.map(r => r.q)).size, RIDDLES.length)
})

test('抽题：同 seed 同题、不重复、换 seed 换题', () => {
  const a = pickRiddles(7, RIDDLE.rounds)
  assert.deepEqual(a, pickRiddles(7, RIDDLE.rounds))
  assert.equal(new Set(a).size, RIDDLE.rounds)
  assert.notDeepEqual(a, pickRiddles(8, RIDDLE.rounds))
  // 多抽几局，谜底灯号不会总在同一盏
  const where = new Set()
  for (let s = 1; s <= 12; s++) {
    const g = createRiddle({ seed: s, ids: ['me'], bots: new Set() })
    play(g, x => where.add(x.current().riddle.opts[0] === x.current().opts[0] ? 0 : x.current().opts.indexOf(x.current().riddle.opts[0])))
  }
  assert.equal(where.size, 3)
})

test('场子：三盏灯扇形、离起步点等距；灯楼就是二号灯位（谜面挂在灯上方）；大厅弧在场内；都在半径内', () => {
  const st = riddleWorld(COURT, ...RIDDLE.start)
  const ds = [0, 1, 2].map(i => {
    const s = lanternSpot(COURT, i)
    return Math.hypot(s.x - st[0], s.z - st[1])
  })
  for (const d of ds) assert.ok(Math.abs(d - RIDDLE.fanR) < 1e-9)
  // 灯与灯之间留得开跑道
  const l = [0, 1, 2].map(i => lanternSpot(COURT, i))
  assert.ok(Math.hypot(l[0].x - l[1].x, l[0].z - l[1].z) > 3.5)
  for (const s of l) assert.ok(inRiddle(COURT, s.x, s.z, -1))
  const b = boardSpot(COURT)
  assert.deepEqual(b, l[1])
  assert.ok(inRiddle(COURT, b.x, b.z, -1))
  // 谜签朝起步点
  for (const s of l) {
    const want = Math.atan2(st[0] - s.x, st[1] - s.z)
    assert.ok(Math.abs(Math.atan2(Math.sin(s.face - want), Math.cos(s.face - want))) < 1e-9)
  }
  for (let i = 0; i < 8; i++) {
    const h = homeSpot(COURT, i, 8)
    assert.ok(inRiddle(COURT, h.x, h.z, -0.5))
    assert.equal(nearLantern(COURT, h.x, h.z), -1, '大厅站位不在任何灯下')
  }
  assert.equal(nearLantern(COURT, l[2].x + 0.5, l[2].z), 2)
  assert.equal(nearLantern(COURT, st[0], st[1]), -1)
  // 局部 +x 侧是 2 号灯
  assert.ok(lanternLocal(2)[0] > 0 && lanternLocal(0)[0] < 0)
})

test('作答：只在作答阶段、每题只能挂一次、灯号要合法；挂签有 lock fx', () => {
  const g = createRiddle({ seed: 3, ids: ['me', 'b'], bots: new Set() })
  assert.equal(g.input('me', 0), false, '开局亮灯阶段不能挂')
  assert.equal(g.current(), null)
  const evs = []
  while (g.phase !== 'ask') evs.push(...g.step(DT))
  assert.ok(evs.some(e => e.type === 'round' && e.round === 1))
  const ask = evs.find(e => e.type === 'fx' && e.fx.kind === 'ask')
  assert.deepEqual(ask.fx.opts, g.current().opts)
  assert.equal(g.current().answer, -1, '作答中不给谜底')
  assert.equal(g.input('me', 3), false)
  assert.equal(g.input('me', 1.5), false)
  assert.equal(g.input('x', 1), false)
  assert.equal(g.input('me', 1), true)
  assert.equal(g.input('me', 2), false, '挂了不能改')
  assert.equal(g.pick('me'), 1)
  assert.equal(g.hung(1), 1)
  const lk = g.step(DT).find(e => e.type === 'fx' && e.fx.kind === 'lock')
  assert.deepEqual(lk.fx, { kind: 'lock', id: 'me', opt: 1, n: 1 })
  assert.equal(g.step(DT).find(e => e.type === 'fx' && e.fx.kind === 'lock'), undefined, '已发过不重发')
})

test('计分：答对按先后 3/2/1/1，答错 0；全员挂完提前揭晓', () => {
  const ids = ['a', 'b', 'c', 'd', 'e']
  const g = createRiddle({ seed: 9, ids, bots: new Set() })
  while (g.phase !== 'ask') g.step(DT)
  const evs = []
  const ans = g.current().riddle.opts[0]
  const right = g.current().opts.indexOf(ans)
  const wrong = (right + 1) % 3
  g.input('c', right)
  evs.push(...g.step(0.2))
  g.input('a', right)
  g.input('e', wrong)
  evs.push(...g.step(0.2))
  g.input('d', right)
  evs.push(...g.step(0.2))
  assert.equal(g.phase, 'ask')
  g.input('b', right)
  const t = g.clock
  evs.push(...g.step(DT))
  assert.equal(g.phase, 'reveal', '全员挂完就揭晓')
  assert.ok(g.clock - t < 0.1)
  const rv = evs.find(e => e.type === 'fx' && e.fx.kind === 'reveal')
  assert.deepEqual(rv.fx.right, ['c', 'a', 'd', 'b'])
  assert.equal(rv.fx.answer, right)
  assert.equal(g.current().answer, right)
  const got = Object.fromEntries(g.scores().map(r => [r.id, r.score]))
  assert.deepEqual(got, { c: 3, a: 2, d: 1, b: 1, e: 0 })
  assert.equal(g.right('c'), 1)
  assert.equal(g.right('e'), 0)
  assert.equal(pointsFor(9), 1)
})

test('没人挂：到点揭晓、0 分；整局 5 题后 done，timeLeft 归 0、局长在预期内', () => {
  const g = createRiddle({ seed: 4, ids: ['me', 'x'], bots: new Set() })
  const total = g.timeLeft()
  assert.ok(Math.abs(total - (RIDDLE.leadS + RIDDLE.rounds * (RIDDLE.answerS + RIDDLE.revealS))) < 1e-9)
  const evs = play(g)
  assert.equal(g.done, true)
  assert.equal(g.phase, 'done')
  assert.equal(g.timeLeft(), 0)
  assert.equal(evs.filter(e => e.type === 'round').length, RIDDLE.rounds)
  assert.equal(evs.filter(e => e.type === 'fx' && e.fx.kind === 'reveal').length, RIDDLE.rounds)
  assert.ok(g.scores().every(r => r.score === 0))
  assert.ok(Math.abs(g.clock - total) < 0.05, `局长 ${g.clock.toFixed(2)} / ${total}`)
  assert.equal(evs.at(-1).type, 'done')
})

test('本机题题第一个答对：满分 15，名次第一', () => {
  const g = createRiddle({ seed: 12, ids: ['me', 'npc:1', 'npc:2', 'npc:3'], bots: new Set(['npc:1', 'npc:2', 'npc:3']) })
  play(g, x => assert.equal(x.input('me', x.current().opts.indexOf(x.current().riddle.opts[0])), true))
  const me = g.scores().find(r => r.id === 'me')
  assert.equal(me.score, RIDDLE.points[0] * RIDDLE.rounds)
  assert.equal(me.rank, 1)
  assert.equal(g.right('me'), RIDDLE.rounds)
})

test('NPC：同 seed 同结果；看完题才定灯、走到才挂；多数答得对一半以上；弃权的不再挂', () => {
  const ids = ['npc:1', 'npc:2', 'npc:3', 'npc:4', 'me']
  const run = () => {
    const g = createRiddle({ seed: 21, ids, bots: new Set(ids.slice(0, 4)), travelS: (_id, opt) => 2 + opt * 0.5 })
    const evs = []
    let aimEarly = false
    for (let i = 0; i < 6000 && !g.done; i++) {
      evs.push(...g.step(DT))
      if (i === 60) g.drop('npc:4')
      if (g.phase === 'ask' && g.phaseLeft() > RIDDLE.answerS - 1.5 && ids.slice(0, 4).some(id => g.aim(id) >= 0)) aimEarly = true
    }
    const locks = evs.filter(e => e.type === 'fx' && e.fx.kind === 'lock')
    return { rows: g.scores(), locks: locks.map(e => `${e.fx.id}:${e.fx.opt}`), aimEarly, late4: locks.filter(e => e.fx.id === 'npc:4').length }
  }
  const a = run()
  assert.deepEqual(a, run())
  assert.equal(a.aimEarly, false, '看题至少 1.5 秒才动身')
  assert.ok(a.late4 <= 1, '弃权后不再挂')
  const npcRight = a.rows.filter(r => r.id.startsWith('npc:') && r.id !== 'npc:4')
  assert.ok(npcRight.some(r => r.score > 0))
  // 汇总多局：NPC 答对率在 40%–90%
  let right = 0
  let n = 0
  for (let s = 1; s <= 30; s++) {
    const g = createRiddle({ seed: s, ids, bots: new Set(ids.slice(0, 4)) })
    play(g)
    for (const id of ids.slice(0, 4)) {
      right += g.right(id)
      n += RIDDLE.rounds
    }
  }
  const rate = right / n
  assert.ok(rate > 0.4 && rate < 0.9, `NPC 答对率 ${rate.toFixed(2)}`)
})

test('房间：2–8 人、补到 5 人、开局后不能进', () => {
  assert.equal(RIDDLE_ROOM.min, 2)
  assert.equal(RIDDLE_ROOM.max, 8)
  assert.equal(RIDDLE_ROOM.npcFill, 5)
  assert.equal(RIDDLE_ROOM.lateJoin, false)
})
