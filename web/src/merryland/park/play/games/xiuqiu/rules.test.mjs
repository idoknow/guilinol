import assert from 'node:assert/strict'
import test from 'node:test'
import { arc, createXiuqiu, homeSpot, inCourt, XIUQIU } from './rules.ts'

const COURT = { at: [204, 108], r: 6.5, rack: [210, 108] }
const DT = 1 / 30

/** 跑到出球，返回本抛的 toss fx。 */
function untilToss(g) {
  for (let i = 0; i < 400; i++) {
    for (const e of g.step(DT)) if (e.type === 'fx' && e.fx.kind === 'toss') return e.fx
  }
  throw new Error('no toss')
}
function stepFor(g, s) {
  const all = []
  for (let t = 0; t < s - 1e-9; t += DT) all.push(...g.step(DT))
  return all
}

test('抛物线闭式解：起点 launchH、顶点 H、T 时落地', () => {
  const { g, vy } = arc(3.6, 7, 2.8)
  const y = t => 3.6 + vy * t - 0.5 * g * t * t
  assert.ok(Math.abs(y(2.8)) < 1e-9)
  assert.ok(Math.abs(y(vy / g) - 7) < 1e-9)
})

test('候场位都在场子里，离彩楼那侧远', () => {
  for (let i = 0; i < 8; i++) {
    const [x, z] = homeSpot(COURT, i, 8)
    assert.ok(inCourt(COURT, x, z, 0))
    assert.ok(Math.hypot(x - COURT.rack[0], z - COURT.rack[1]) > 3)
  }
  assert.equal(inCourt(COURT, 204, 118), false)
})

test('站到落点、窗口内按 F 接住得 1 分；早按扑空并冷却', () => {
  const g = createXiuqiu({ seed: 11, ids: ['me', 'n1'], bots: new Set(), court: COURT })
  const fx = untilToss(g)
  g.setPos('me', fx.land[0] + 0.5, fx.land[1])
  assert.equal(g.canCatch('me'), false)
  assert.equal(g.input('me', 'grab'), true)
  assert.ok(g.cooldown('me') > 0.5)
  assert.equal(g.input('me', 'grab'), false, '冷却中不收')
  stepFor(g, fx.flight - XIUQIU.window[0] + 0.05)
  assert.equal(g.mark().hot, true)
  assert.equal(g.canCatch('me'), true)
  assert.equal(g.input('me', 'grab'), true)
  const evs = g.step(DT)
  assert.deepEqual(evs.find(e => e.type === 'score'), { type: 'score', id: 'me', delta: 1, total: 1 })
  assert.equal(g.phase, 'gap')
  assert.equal(g.ball(), null)
})

test('离落点太远按 F = 扑空，不得分；球落地 drop', () => {
  const g = createXiuqiu({ seed: 3, ids: ['me'], bots: new Set(), court: COURT })
  const fx = untilToss(g)
  g.setPos('me', fx.land[0] + 3, fx.land[1])
  stepFor(g, fx.flight - 0.2)
  g.input('me', 'grab')
  const evs = stepFor(g, 0.4)
  assert.ok(evs.some(e => e.type === 'fx' && e.fx.kind === 'whiff'))
  assert.ok(evs.some(e => e.type === 'fx' && e.fx.kind === 'drop'))
  assert.equal(g.scores()[0].score, 0)
})

test('球的高度：出手 launchH，落地前接近 0，中途过顶点', () => {
  const g = createXiuqiu({ seed: 5, ids: ['me'], bots: new Set(), court: COURT })
  const fx = untilToss(g)
  let maxY = 0
  for (let t = 0; t < fx.flight - 0.05; t += DT) {
    g.step(DT)
    const b = g.ball()
    if (b) maxY = Math.max(maxY, b.y)
  }
  assert.ok(maxY > 6.5 && maxY <= XIUQIU.apex[0] + 0.01)
  assert.ok(g.ball().y < 0.6)
})

test('全 NPC 局能自己打完 6 抛、出 done 与名次；末抛 2 分', () => {
  const ids = ['n1', 'n2', 'n3', 'n4', 'n5']
  const g = createXiuqiu({ seed: 2024, ids, bots: new Set(ids), court: COURT })
  const evs = stepFor(g, 40)
  assert.equal(g.done, true)
  const rounds = evs.filter(e => e.type === 'round').map(e => e.round)
  assert.deepEqual(rounds, [1, 2, 3, 4, 5, 6])
  const catches = evs.filter(e => e.type === 'fx' && e.fx.kind === 'catch')
  assert.ok(catches.length >= 3, `NPC 应能接住大部分（实际 ${catches.length}）`)
  const last = catches.find(c => c.fx.round === 6)
  if (last) assert.equal(last.fx.points, 2)
  const done = evs.find(e => e.type === 'done')
  assert.equal(done.rows.length, 5)
  assert.equal(done.rows.reduce((s, r) => s + r.score, 0), catches.reduce((s, c) => s + c.fx.points, 0))
})

test('NPC 只在场子附近活动，移动守 crowd 追位式', () => {
  const ids = ['n1', 'n2', 'n3']
  const g = createXiuqiu({ seed: 9, ids, bots: new Set(ids), court: COURT })
  const last = new Map(ids.map(id => [id, { ...g.pos(id) }]))
  for (let i = 0; i < 900; i++) {
    g.step(DT)
    for (const id of ids) {
      const p = g.pos(id)
      const q = last.get(id)
      // crowd 追位：远处 ≤ 5 m/s 带步态，1.2 m 内指数贴近
      assert.ok(Math.hypot(p.x - q.x, p.z - q.z) <= Math.max(5 * DT, 1.2 * (1 - Math.exp(-12 * DT))) + 1e-6)
      assert.ok(inCourt(COURT, p.x, p.z, 1.5))
      last.set(id, { ...p })
    }
  }
})

test('同 seed 同输入 → 同结果', () => {
  const run = () => {
    const ids = ['me', 'n1', 'n2', 'n3']
    const g = createXiuqiu({ seed: 77, ids, bots: new Set(['n1', 'n2', 'n3']), court: COURT })
    const log = []
    for (let i = 0; i < 1200; i++) {
      if (i % 37 === 0) g.input('me', 'grab')
      for (const e of g.step(DT)) log.push(JSON.stringify(e))
    }
    return log
  }
  assert.deepEqual(run(), run())
})

test('弃权后不再收输入；真人位置喂不到 NPC 身上', () => {
  const g = createXiuqiu({ seed: 1, ids: ['me', 'n1'], bots: new Set(['n1']), court: COURT })
  const p0 = { ...g.pos('n1') }
  g.setPos('n1', 0, 0)
  assert.deepEqual(g.pos('n1'), p0)
  g.drop('me')
  assert.equal(g.input('me', 'grab'), false)
  assert.equal(g.input('ghost', 'grab'), false)
})
