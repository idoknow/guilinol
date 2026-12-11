import assert from 'node:assert/strict'
import test from 'node:test'
import {
  PARADE,
  PARADE_ROOM,
  chaikin,
  createParade,
  cruiseV,
  floatS,
  homeSpot,
  inFloat,
  makeRoute,
  paradeCourse,
  paradeS,
  paradeTeamBonus,
  shapeSlots,
  slotCount,
  slotWorld,
  travelS,
} from './rules.ts'

/** 直路：A (0,0) → B (60,0)，两头各 10 m 尾巴。 */
const RAW = [
  [-10, 0],
  [0, 0],
  [60, 0],
  [70, 0],
]
const A = [0, 0]
const B = [60, 0]
const C0 = paradeCourse(RAW, A, B, 0)
const DT = 1 / 30

function play(g, onStep = () => {}) {
  const evs = []
  for (let i = 0; i < 6000 && !g.done; i++) {
    const e = g.step(DT)
    evs.push(...e)
    onStep(g, e)
  }
  return evs
}

const fxs = (evs, kind) => evs.filter(e => e.type === 'fx' && e.fx.kind === kind).map(e => e.fx)

test('路线：倒角留端点、直路上弧长 = 距离、两头沿切线外推、投影回弧长', () => {
  const bent = chaikin(
    [
      [0, 0],
      [10, 0],
      [10, 10],
    ],
    3,
  )
  assert.deepEqual(bent[0], [0, 0])
  assert.deepEqual(bent.at(-1), [10, 10])
  assert.ok(bent.length > 3)
  const r = makeRoute(RAW)
  assert.ok(Math.abs(r.length - 80) < 1e-9)
  const p = r.at(35)
  assert.ok(Math.abs(p.x - 25) < 1e-9 && Math.abs(p.z) < 1e-9)
  assert.deepEqual([p.hx, p.hz], [1, 0])
  const e0 = r.at(-3)
  assert.ok(Math.abs(e0.x + 13) < 1e-9)
  const e1 = r.at(r.length + 4)
  assert.ok(Math.abs(e1.x - 74) < 1e-9)
  assert.ok(Math.abs(r.project(25, 3) - 35) < 1e-9)
  assert.equal(r.project(-50, 0), 0)
  // 拐角磨圆：相邻两段方向夹角都小于 30°
  const sm = makeRoute(
    [
      [0, 0],
      [20, 0],
      [20, 20],
    ],
    3,
  )
  for (let i = 1; i + 1 < sm.pts.length; i++) {
    const a = Math.atan2(sm.pts[i][1] - sm.pts[i - 1][1], sm.pts[i][0] - sm.pts[i - 1][0])
    const b = Math.atan2(sm.pts[i + 1][1] - sm.pts[i][1], sm.pts[i + 1][0] - sm.pts[i][0])
    assert.ok(Math.abs(Math.atan2(Math.sin(b - a), Math.cos(b - a))) < Math.PI / 6)
  }
})

test('两趟：正趟 A→B、反趟 B→A，起点都在出发站、from < to', () => {
  const c1 = paradeCourse(RAW, A, B, 1)
  for (const [c, s, e] of [
    [C0, A, B],
    [c1, B, A],
  ]) {
    assert.ok(c.from < c.to)
    const p = c.route.at(c.from)
    const q = c.route.at(c.to)
    assert.ok(Math.hypot(p.x - s[0], p.z - s[1]) < 1e-6)
    assert.ok(Math.hypot(q.x - e[0], q.z - e[1]) < 1e-6)
  }
  assert.ok(c1.route.at(c1.from).hx < 0, '反趟朝 −x 开')
})

test('车速：缓起缓停、单调、正好到站；匀速段车速 = D/(T−ease)', () => {
  const T = travelS()
  assert.equal(T, PARADE.leadS + PARADE.formations.length * (PARADE.runS + PARADE.holdS))
  assert.equal(paradeS(), T + PARADE.finS)
  assert.equal(floatS(C0, 0), C0.from)
  assert.ok(Math.abs(floatS(C0, T) - C0.to) < 1e-9)
  assert.ok(Math.abs(floatS(C0, T + 10) - C0.to) < 1e-9)
  let prev = -Infinity
  for (let t = 0; t <= T; t += 0.1) {
    const s = floatS(C0, t)
    assert.ok(s >= prev - 1e-12)
    prev = s
  }
  const v = cruiseV(C0)
  assert.ok(Math.abs(v - 60 / (T - PARADE.easeS)) < 1e-9)
  const mid = (floatS(C0, T / 2 + 0.5) - floatS(C0, T / 2 - 0.5)) / 1
  assert.ok(Math.abs(mid - v) < 1e-6)
  // 起步那一下不会窜：头 0.5 秒走不到 0.1 m
  assert.ok(floatS(C0, 0.5) - C0.from < 0.1)
})

test('队形：每阵 1–12 个圈都排得开（圈心距 ≥ 1.25 m）、不越园路半宽、都在车尾后面', () => {
  for (const shape of new Set(PARADE.formations)) {
    for (let m = 1; m <= PARADE.maxSlots; m++) {
      const s = shapeSlots(shape, m)
      assert.equal(s.length, m, `${shape} ${m}`)
      for (const l of s) {
        assert.ok(Math.abs(l.lat) <= 1.85, `${shape} lat ${l.lat}`)
        assert.ok(l.back >= 0, `${shape} back ${l.back}`)
        assert.ok(l.back <= 15, `${shape} back ${l.back}`)
      }
      for (let i = 0; i < m; i++)
        for (let j = i + 1; j < m; j++) {
          const d = Math.hypot(s[i].lat - s[j].lat, s[i].back - s[j].back)
          assert.ok(d >= 1.25, `${shape} m=${m} ${i}/${j} 只隔 ${d.toFixed(2)}`)
        }
    }
  }
  assert.deepEqual(shapeSlots('snake', 0), [])
  assert.equal(shapeSlots('block', 99).length, PARADE.maxSlots)
})

test('少圈阵：第 4、6 阵人数 ≥ 3 时少一个圈；2 人不少', () => {
  assert.equal(slotCount(0, 8), 8)
  assert.equal(slotCount(3, 8), 7)
  assert.equal(slotCount(5, 12), 11)
  assert.equal(slotCount(3, 2), 2)
  assert.equal(slotCount(0, 20), PARADE.maxSlots)
})

test('圈位：跟车走、不压车身；大厅站位 = 第一阵方阵、在车后', () => {
  for (const sf of [C0.from, (C0.from + C0.to) / 2, C0.to]) {
    for (const shape of new Set(PARADE.formations)) {
      for (const l of shapeSlots(shape, 12)) {
        const w = slotWorld(C0, sf, l)
        assert.equal(inFloat(C0, sf, w.x, w.z, PARADE.slotR + 0.4), false, `${shape} 圈压车身`)
        assert.ok(w.x < C0.route.at(sf).x, '在车后')
        assert.ok(Math.abs(w.face - Math.PI / 2) < 1e-9, '面朝车头方向')
      }
    }
  }
  const h0 = homeSpot(C0, 0)
  const s0 = slotWorld(C0, C0.from, shapeSlots('block', 1)[0])
  assert.deepEqual(h0, s0)
  assert.equal(inFloat(C0, C0.from, C0.route.at(C0.from).x, 0), true)
  assert.equal(inFloat(C0, C0.from, C0.route.at(C0.from).x + PARADE.floatHL + 0.2, 0), false)
})

test('流程：开局 → 6 阵（亮圈 / 哨响）→ 收队；时刻对、局长对、彩车到站', () => {
  const ids = ['a', 'b', 'c', 'd']
  const g = createParade({ seed: 1, ids, bots: new Set(), course: C0 })
  assert.equal(g.phase, 'lead')
  assert.equal(g.formation(), null)
  assert.equal(g.slot(0), null)
  assert.ok(Math.abs(g.timeLeft() - paradeS()) < 1e-9)
  const forms = []
  const whistles = []
  const evs = play(g, (x, e) => {
    for (const ev of e) {
      if (ev.type === 'fx' && ev.fx.kind === 'form') forms.push(x.clock)
      if (ev.type === 'fx' && ev.fx.kind === 'whistle') whistles.push(x.clock)
    }
  })
  assert.equal(g.done, true)
  assert.equal(forms.length, PARADE.formations.length)
  assert.equal(whistles.length, PARADE.formations.length)
  for (let k = 0; k < forms.length; k++) {
    const t0 = PARADE.leadS + k * (PARADE.runS + PARADE.holdS)
    assert.ok(Math.abs(forms[k] - t0) < DT + 1e-9, `第 ${k + 1} 阵 ${forms[k]}`)
    assert.ok(Math.abs(whistles[k] - t0 - PARADE.runS) < DT + 1e-9)
  }
  const f = fxs(evs, 'form')
  assert.deepEqual(
    f.map(x => x.shape),
    [...PARADE.formations],
  )
  assert.deepEqual(
    f.map(x => x.m),
    [4, 4, 4, 3, 4, 3],
  )
  assert.deepEqual(
    f.map(x => x.short),
    [false, false, false, true, false, true],
  )
  assert.equal(evs.filter(e => e.type === 'round').length, PARADE.formations.length)
  assert.equal(fxs(evs, 'finale').length, 1)
  assert.equal(evs.at(-1).type, 'done')
  assert.ok(Math.abs(g.clock - paradeS()) < 0.05)
  assert.ok(Math.abs(g.floatAt() - C0.to) < 1e-9)
  assert.equal(g.timeLeft(), 0)
})

test('入位：只在亮圈阶段、一阵一次、圈要空、NPC 不能代按；够得着才算近', () => {
  const g = createParade({ seed: 2, ids: ['me', 'you', 'npc:1'], bots: new Set(['npc:1']), course: C0 })
  assert.equal(g.input('me', 0), false, '开局还没亮圈')
  while (g.phase !== 'run') g.step(DT)
  assert.equal(g.formation().shape, 'block')
  assert.equal(g.input('npc:1', 1), false)
  assert.equal(g.input('x', 1), false)
  assert.equal(g.input('me', 5), false)
  assert.equal(g.input('me', 0.5), false)
  const s0 = g.slot(0)
  assert.equal(g.freeNear(s0.x + 0.5, s0.z), 0)
  assert.equal(g.freeNear(s0.x + PARADE.slotR + 0.3, s0.z + 0.6), -1)
  assert.equal(g.input('me', 0), true)
  assert.equal(g.holder(0), 'me')
  assert.equal(g.slotOf('me'), 0)
  assert.equal(g.freeNear(s0.x, s0.z), -1, '占了就不算空')
  assert.equal(g.input('me', 1), false, '一阵只能入一次')
  assert.equal(g.input('you', 0), false, '圈要空')
  assert.equal(g.input('you', 2), true)
  const cl = fxs(g.step(DT), 'claim')
  assert.deepEqual(cl, [
    { kind: 'claim', id: 'me', slot: 0 },
    { kind: 'claim', id: 'you', slot: 2 },
  ])
  // 圈跟车走
  const before = g.slot(0)
  for (let i = 0; i < 30; i++) g.step(DT)
  assert.ok(g.slot(0).x > before.x)
  while (g.phase === 'run') g.step(DT)
  assert.equal(g.phase, 'hold')
  assert.equal(g.input('you', 1), false, '哨响后不能入')
  // 换阵清空
  while (g.phase !== 'run') g.step(DT)
  assert.equal(g.slotOf('me'), -1)
  assert.equal(g.holder(0), null)
})

test('计分：哨响时在圈里 1 分、C 位 3 分；满员率进热度；热度够全员加奖', () => {
  const ids = ['a', 'b', 'c', 'd']
  const g = createParade({ seed: 5, ids, bots: new Set(), course: C0 })
  const evs = []
  let r = 0
  while (!g.done) {
    evs.push(...g.step(DT))
    if (g.phase === 'run' && g.round !== r) {
      r = g.round
      const m = g.formation().m
      // 第 1 阵 a 占 C 位、b 进圈；其余阵全员抢满
      if (r === 1) {
        g.input('a', 0)
        g.input('b', 1)
      } else ids.slice(0, m).forEach((id, i) => g.input(id, i))
    }
  }
  const w = fxs(evs, 'whistle')
  assert.equal(w.length, 6)
  assert.deepEqual(w[0].posed, ['a', 'b'])
  assert.equal(w[0].heat, 0.5)
  assert.ok(w.slice(1).every(x => x.heat === 1))
  const heat = (0.5 + 5) / 6
  assert.ok(Math.abs(g.heat() - heat) < 1e-9)
  assert.ok(Math.abs(fxs(evs, 'finale')[0].heat - heat) < 1e-9)
  const got = Object.fromEntries(g.scores().map(x => [x.id, x.score]))
  // a 每阵都是 C 位；少圈阵 d 没圈
  assert.equal(got.a, 6 * PARADE.points.c)
  assert.equal(got.b, 6 * PARADE.points.ring)
  assert.equal(got.c, 5 * PARADE.points.ring)
  assert.equal(got.d, 3 * PARADE.points.ring)
  assert.equal(g.centers('a'), 6)
  assert.equal(g.posed('d'), 3)
  assert.equal(paradeTeamBonus(heat), PARADE.teamBonus)
  assert.equal(paradeTeamBonus(0.79), 0)
  assert.equal(paradeTeamBonus(PARADE.teamHeat), PARADE.teamBonus)
})

test('掉线：圈腾出来、不再计分、下一阵圈数按在场人数算', () => {
  const g = createParade({ seed: 6, ids: ['a', 'b', 'c', 'd'], bots: new Set(), course: C0 })
  while (g.phase !== 'run') g.step(DT)
  g.input('b', 0)
  g.drop('b')
  assert.equal(g.holder(0), null)
  assert.equal(g.input('b', 1), false)
  const evs = play(g)
  assert.equal(fxs(evs, 'form')[0].m, 3, '第 2 阵 3 人 3 圈')
  assert.equal(g.scores().find(x => x.id === 'b').score, 0)
})

test('NPC：同 seed 同结果；看清阵形才动身；多数阵都能站满；撞圈会改道', () => {
  const ids = ['npc:1', 'npc:2', 'npc:3', 'npc:4', 'npc:5', 'npc:6', 'me']
  const bots = new Set(ids.slice(0, 6))
  const run = seed => {
    const g = createParade({ seed, ids, bots, course: C0, travelS: (id, slot) => 1.2 + ((Number(id.slice(4)) * 7 + slot * 3) % 10) * 0.12 })
    let early = false
    const evs = play(g, x => {
      if (x.phase === 'run' && PARADE.runS - x.phaseLeft() < PARADE.bot.readS[0] - 1e-9 && ids.some(id => x.aim(id) >= 0)) early = true
    })
    return { g, evs, early }
  }
  const a = run(31)
  const b = run(31)
  assert.deepEqual(a.g.scores(), b.g.scores())
  assert.deepEqual(
    fxs(a.evs, 'claim').map(x => `${x.id}:${x.slot}`),
    fxs(b.evs, 'claim').map(x => `${x.id}:${x.slot}`),
  )
  assert.equal(a.early, false, '看阵至少 readS[0] 秒')
  assert.equal(a.g.aim('me'), -1)
  // 多局统计：NPC 每阵入位率、C 位有人抢、偶尔有人撞圈
  let posed = 0
  let chances = 0
  let cTaken = 0
  let rounds = 0
  let full = 0
  let empty = 0
  for (let s = 1; s <= 40; s++) {
    const { g, evs } = run(s)
    for (const id of ids.slice(0, 6)) {
      posed += g.posed(id)
      chances += PARADE.formations.length
    }
    for (const w of fxs(evs, 'whistle')) {
      rounds++
      if (w.heat === 1) full++
    }
    cTaken += fxs(evs, 'claim').filter(x => x.slot === 0).length
    empty += fxs(evs, 'whistle').filter(w => w.heat < 0.7).length
  }
  const rate = posed / chances
  assert.ok(rate > 0.78 && rate < 0.99, `NPC 入位率 ${rate.toFixed(3)}`)
  assert.ok(cTaken / rounds > 0.8, `C 位有人 ${(cTaken / rounds).toFixed(2)}`)
  assert.ok(full > 0, '少圈阵 NPC 能站满')
  assert.ok(empty < rounds * 0.1, `冷场阵 ${empty}/${rounds}`)
})

test('NPC 撞圈：被人先占了就改去别的空圈，改道后多数还赶得上', () => {
  let changed = 0
  let saved = 0
  for (let s = 1; s <= 60; s++) {
    const ids = ['npc:1', 'npc:2', 'npc:3', 'npc:4']
    const g = createParade({ seed: s, ids, bots: new Set(ids), course: C0, travelS: (_id, slot) => 1 + slot * 0.4 })
    while (g.phase !== 'run') g.step(DT)
    const aims = new Map(ids.map(id => [id, []]))
    while (g.phase === 'run') {
      g.step(DT)
      for (const id of ids) {
        const a = g.aim(id)
        const l = aims.get(id)
        if (a >= 0 && l.at(-1) !== a) l.push(a)
      }
    }
    for (const [id, l] of aims)
      if (l.length > 1) {
        changed++
        if (g.slotOf(id) >= 0) saved++
      }
  }
  assert.ok(changed > 0, '60 局里有撞圈改道')
  assert.ok(saved / changed > 0.6, `改道后入位 ${saved}/${changed}`)
})

test('房间：3–12 人、补到 8 人、开局后不能进', () => {
  assert.equal(PARADE_ROOM.min, 3)
  assert.equal(PARADE_ROOM.max, 12)
  assert.equal(PARADE_ROOM.npcFill, 8)
  assert.equal(PARADE_ROOM.lateJoin, false)
})
