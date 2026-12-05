import assert from 'node:assert/strict'
import test from 'node:test'
import { createDragon, DRAGON, DRAGON_BARS, dragonRoute, dragonScore, gradeOf, lobbySpot, startS } from './rules.ts'

const COURT = { at: [10, 20], rot: 0.4, a: 5.6, b: 7, drum: [18, 20], joinR: 7 }
const route = dragonRoute(COURT)
const DT = 1 / 30

/** 跑完一局，按 press(g) 决定每帧要不要按。 */
function play(g, press = () => false) {
  const evs = []
  for (let i = 0; i < 4000 && !g.done; i++) {
    evs.push(...g.step(DT))
    if (press(g)) g.input('me', 'lift')
  }
  return evs
}

/** 本机每拍都踩在点上：直接步进到下一拍再按。 */
function playPerfect(g) {
  const evs = []
  for (let i = 0; i < 400 && !g.done; i++) {
    const up = g.upcoming('me', 99)[0]
    if (!up) {
      evs.push(...g.step(0.5))
      continue
    }
    evs.push(...g.step(up.dt))
    assert.equal(g.input('me', 'lift'), true)
  }
  return evs
}

test('8 字阵线：闭合、按弧长匀速、方向是单位向量、都在场心长短轴内', () => {
  assert.ok(route.length > 24 && route.length < 40, `长 ${route.length}`)
  const p0 = route.at(0)
  const pL = route.at(route.length)
  assert.ok(Math.hypot(p0.x - pL.x, p0.z - pL.z) < 1e-6)
  for (let s = 0; s < route.length; s += 0.37) {
    const a = route.at(s)
    const b = route.at(s + 0.5)
    const d = Math.hypot(b.x - a.x, b.z - a.z)
    assert.ok(d > 0.47 && d <= 0.5 + 1e-6, `s=${s.toFixed(2)} 步长 ${d}`)
    assert.ok(Math.abs(Math.hypot(a.hx, a.hz) - 1) < 1e-9)
    assert.ok(Math.hypot(a.x - COURT.at[0], a.z - COURT.at[1]) <= Math.hypot(COURT.a, COURT.b / 2))
  }
  // 负弧长取模
  const n = route.at(-1)
  const m = route.at(route.length - 1)
  assert.ok(Math.hypot(n.x - m.x, n.z - m.z) < 1e-9)
})

test('判定档：漂亮 / 稳 / 抢拍 / 空按', () => {
  assert.equal(gradeOf(0), 'perfect')
  assert.equal(gradeOf(-DRAGON.perfectS), 'perfect')
  assert.equal(gradeOf(DRAGON.perfectS + 0.01), 'good')
  assert.equal(gradeOf(-DRAGON.goodS), 'good')
  assert.equal(gradeOf(DRAGON.goodS + 0.01), 'miss')
  assert.equal(gradeOf(DRAGON.missS + 0.01), null)
})

test('鼓谱：同 seed 同谱、升序；首两小节是开场套路、末小节收势；拍间隔 ≥ 半拍', () => {
  const a = dragonScore(7)
  assert.deepEqual(a, dragonScore(7))
  assert.notDeepEqual(a.map(c => c.t), dragonScore(8).map(c => c.t))
  const beats = bar => a.filter(c => c.bar === bar).map(c => Math.round((c.t / DRAGON.beatS - DRAGON.leadBeats - bar * 4) * 2) / 2)
  assert.deepEqual(beats(0), [...DRAGON_BARS[1]])
  assert.deepEqual(beats(1), [...DRAGON_BARS[0]])
  assert.deepEqual(beats(DRAGON.bars - 1), [0, 1, 2])
  assert.equal(new Set(a.map(c => c.bar)).size, DRAGON.bars)
  for (let i = 1; i < a.length; i++) assert.ok(a[i].t - a[i - 1].t >= DRAGON.beatS / 2 - 1e-9)
  assert.ok(a.every(c => !c.big))
})

test('人浪：第 i 节拍点比龙头晚 i·waveS；开局站位 = 大厅站位，龙头按速度前进', () => {
  const ids = ['a', 'b', 'me']
  const g = createDragon({ seed: 3, ids, bots: new Set(), route })
  const first = dragonScore(3)[0].t
  assert.ok(Math.abs(g.upcoming('a', 99)[0].dt - first) < 1e-9)
  assert.ok(Math.abs(g.upcoming('me', 99)[0].dt - (first + 2 * DRAGON.waveS)) < 1e-9)
  assert.equal(g.seg('me'), 2)
  assert.equal(g.seg('x'), -1)
  for (let i = 0; i < 3; i++) assert.deepEqual(g.goal(i), lobbySpot(route, i))
  g.step(2)
  const s0 = route.at(startS(0) + DRAGON.speed * 2)
  assert.ok(Math.hypot(g.goal(0).x - s0.x, g.goal(0).z - s0.z) < 1e-9)
  // 相邻两节沿阵线隔 gapM
  assert.ok(Math.abs(startS(0) - startS(1) - DRAGON.gapM) < 1e-9)
})

test('拍拍踩准：全漂亮、分数 = 3 × 拍数（龙抬头小节翻倍）、气势攒满触发龙抬头、收势全员加奖', () => {
  const g = createDragon({ seed: 11, ids: ['me'], bots: new Set(), route })
  const evs = playPerfect(g)
  const hits = evs.filter(e => e.type === 'fx' && e.fx.kind === 'hit')
  assert.ok(hits.length > 20)
  assert.ok(hits.every(e => e.fx.grade === 'perfect'))
  const big = hits.filter(e => e.fx.big).length
  assert.ok(evs.some(e => e.type === 'fx' && e.fx.kind === 'rise'), '龙抬头')
  assert.ok(big > 0)
  assert.equal(g.scores()[0].score, DRAGON.points.perfect * (hits.length + big))
  assert.equal(g.team, true)
  const fin = evs.find(e => e.type === 'fx' && e.fx.kind === 'finale')
  assert.deepEqual(fin.fx, { kind: 'finale', team: true })
  assert.equal(evs.at(-1).type, 'done')
})

test('一下不按：拍拍失手、0 分、气势掉光、不加奖', () => {
  const g = createDragon({ seed: 11, ids: ['me'], bots: new Set(), route })
  const evs = play(g)
  const hits = evs.filter(e => e.type === 'fx' && e.fx.kind === 'hit')
  assert.equal(hits.length, dragonScore(11).length)
  assert.ok(hits.every(e => e.fx.grade === 'miss'))
  assert.equal(g.scores()[0].score, 0)
  assert.equal(g.qi, 0)
  assert.equal(g.team, false)
})

test('乱按（每帧都按）拿不到分：早按把这一拍按掉', () => {
  const g = createDragon({ seed: 5, ids: ['me'], bots: new Set(), route })
  play(g, () => true)
  assert.equal(g.scores()[0].score, 0)
  assert.equal(g.combo('me'), 0)
})

test('NPC 补位：同 seed 同结果，大多踩得上拍；离场的人不再出结果', () => {
  const ids = ['npc:1', 'npc:2', 'npc:3', 'me']
  const run = () => {
    const g = createDragon({ seed: 21, ids, bots: new Set(ids.slice(0, 3)), route })
    let dropped = 0
    const evs = []
    for (let i = 0; i < 4000 && !g.done; i++) {
      evs.push(...g.step(DT))
      if (i === 30) g.drop('npc:3')
      if (i > 30) dropped += evs.filter(e => e.type === 'fx' && e.fx.kind === 'hit' && e.fx.id === 'npc:3').length
      evs.length = i > 30 ? 0 : evs.length
    }
    return { rows: g.scores(), dropped, done: g.done }
  }
  const a = run()
  assert.deepEqual(a, run())
  assert.equal(a.done, true)
  assert.equal(a.dropped, 0)
  const npc = a.rows.filter(r => r.id !== 'me' && r.id !== 'npc:3')
  for (const r of npc) assert.ok(r.score >= 30, `${r.id} ${r.score}`)
  assert.equal(a.rows.length, ids.length)
})

test('局长：最后一拍 + 尾节人浪 + 收势内结束，timeLeft 走到 0', () => {
  const ids = ['me', 'b', 'c', 'd', 'e', 'f', 'g', 'h']
  const g = createDragon({ seed: 2, ids, bots: new Set(ids.slice(1)), route })
  const total = g.timeLeft()
  const last = dragonScore(2).at(-1).t
  assert.ok(Math.abs(total - (last + 7 * DRAGON.waveS + DRAGON.missS + DRAGON.endS)) < 1e-9)
  assert.ok(total > 25 && total < 40, `局长 ${total.toFixed(1)} 秒`)
  play(g)
  assert.equal(g.done, true)
  assert.equal(g.timeLeft(), 0)
  // 龙头一局走的路 ≤ 一圈多一点，龙不会追上自己的尾巴（8 字交叉点不撞）
  assert.ok(DRAGON.speed * (total - DRAGON.endS) < route.length * 1.3)
  assert.ok((DRAGON.segs - 1) * DRAGON.gapM < route.length / 2)
})
