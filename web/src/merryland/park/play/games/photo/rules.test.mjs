import assert from 'node:assert/strict'
import test from 'node:test'
import {
  PHOTO,
  PHOTO_ROOM,
  SMILE_U,
  SPOT_R,
  camAt,
  createPhoto,
  nearPhoto,
  onSpot,
  photoHome,
  photoT,
  spotAt,
  spotOf,
} from './rules.ts'
import {PHOTO_SITE, gameClaims} from '../sites.ts'
import {insideObstacle, isWater, walkable, zoneAt} from '../../../../collision.ts'
import {groundHeight} from '../../../terrain.ts'
import {getPathQuery} from '../../../core/paths.ts'

/** 跑到 pred 成立（或局终）；each 每帧在 step 前调。 */
const until = (g, pred, each = () => {}, dt = 0.05, cap = 60) => {
  const ev = []
  for (let t = 0; t < cap && !g.done && !pred(); t += dt) {
    each()
    ev.push(...g.step(dt))
  }
  return ev
}
const sum = (ev, id) => ev.filter(e => e.type === 'score' && e.id === id).reduce((a, e) => a + e.delta, 0)
const shutters = ev => ev.filter(e => e.type === 'fx' && e.fx.kind === 'shutter').map(e => e.fx)

test('站位：每张两两不同、都在 0..5；人多时第二张人人挪位', () => {
  for (let n = 1; n <= PHOTO.spots; n++) {
    for (let k = 0; k < PHOTO.shots; k++) {
      const s = Array.from({length: n}, (_, i) => spotOf(i, k, n))
      assert.equal(new Set(s).size, n, `n=${n} 第 ${k} 张撞位 ${s}`)
      assert.ok(s.every(j => j >= 0 && j < PHOTO.spots))
    }
    for (let i = 0; i < n; i++) assert.notEqual(spotOf(i, 1, n), spotOf(i, 0, n), `n=${n} 第 ${i} 位第二张没挪`)
  }
  assert.equal(spotOf(0, 0, 1), 2, '单人站正中偏左那位')
  assert.equal(PHOTO_ROOM.max, 6)
})

test('笑得正好 2 分、笑早了 1 分、没笑 0 分；只认倒数里的第一次笑', () => {
  const g = createPhoto({seed: 1, ids: ['me'], bots: new Set()})
  const ev = []
  // 第一张：到位，倒数最后 0.3 s 笑
  assert.equal(g.input('me', {kind: 'smile'}), false, '倒数前不认笑')
  ev.push(
    ...until(
      g,
      () => g.phase === 'count',
      () => g.input('me', {kind: 'at', ok: true}),
    ),
  )
  assert.equal(g.shot, 0)
  ev.push(...until(g, () => g.phaseLeft() <= 0.3))
  assert.equal(g.input('me', {kind: 'smile'}), true)
  assert.equal(g.smiling('me'), true)
  assert.equal(g.input('me', {kind: 'smile'}), false, '连按不认')
  ev.push(...until(g, () => g.phase === 'flash'))
  assert.equal(g.grade('me'), 'good')
  assert.equal(sum(ev, 'me'), PHOTO.good)
  // 第二张：倒数一开始就笑 → 笑僵
  ev.push(
    ...until(
      g,
      () => g.phase === 'count',
      () => g.input('me', {kind: 'at', ok: true}),
    ),
  )
  assert.equal(g.shot, 1)
  assert.equal(g.count(), 3)
  g.input('me', {kind: 'smile'})
  ev.push(...until(g, () => g.phase === 'flash'))
  assert.equal(g.grade('me'), 'stiff')
  // 第三张：不笑
  ev.push(
    ...until(
      g,
      () => g.done,
      () => g.input('me', {kind: 'at', ok: true}),
    ),
  )
  assert.equal(g.grade('me'), 'blank')
  assert.equal(sum(ev, 'me'), PHOTO.good + PHOTO.stiff)
  assert.equal(g.goods('me'), 1)
  assert.equal(shutters(ev).length, 3)
  const done = ev.find(e => e.type === 'done')
  assert.deepEqual(done.rows, [{id: 'me', score: 3, rank: 1}])
  assert.equal(ev.filter(e => e.type === 'round').length, 3)
})

test('出框：快门时不在自己的位上 0 分（笑了也不算）', () => {
  const g = createPhoto({seed: 2, ids: ['me'], bots: new Set()})
  until(g, () => g.phase === 'count')
  g.input('me', {kind: 'at', ok: false})
  const ev = until(
    g,
    () => g.phase === 'flash',
    () => g.phaseLeft() < 0.3 && g.input('me', {kind: 'smile'}),
  )
  assert.equal(g.grade('me'), 'out')
  assert.equal(sum(ev, 'me'), 0)
})

test('集合：全员到位最少等 gatherS[0] 就倒数，不到位等满 gatherS[1]', () => {
  const a = createPhoto({seed: 3, ids: ['me', 'you'], bots: new Set()})
  let t = 0
  until(
    a,
    () => a.phase === 'count',
    () => {
      t += 0.05
      a.input('me', {kind: 'at', ok: true})
      a.input('you', {kind: 'at', ok: true})
    },
  )
  assert.ok(Math.abs(t - PHOTO.gatherS[0]) < 0.11, `${t}`)
  const b = createPhoto({seed: 3, ids: ['me', 'you'], bots: new Set()})
  t = 0
  until(
    b,
    () => b.phase === 'count',
    () => {
      t += 0.05
      b.input('me', {kind: 'at', ok: true})
    },
  )
  assert.ok(Math.abs(t - PHOTO.gatherS[1]) < 0.11, `${t}`)
})

test('齐：两人都笑得正好每人再 +1；有人笑僵就没有', () => {
  const g = createPhoto({seed: 4, ids: ['me', 'you'], bots: new Set()})
  const at = () => {
    g.input('me', {kind: 'at', ok: true})
    g.input('you', {kind: 'at', ok: true})
  }
  let ev = until(g, () => g.phase === 'count', at)
  ev.push(...until(g, () => g.phaseLeft() <= 0.25, at))
  g.input('me', {kind: 'smile'})
  g.input('you', {kind: 'smile'})
  ev.push(...until(g, () => g.phase === 'flash', at))
  assert.equal(shutters(ev)[0].all, true)
  assert.equal(sum(ev, 'me'), PHOTO.good + PHOTO.all)
  ev = until(g, () => g.phase === 'count', at)
  g.input('you', {kind: 'smile'})
  ev.push(...until(g, () => g.phaseLeft() <= 0.25, at))
  g.input('me', {kind: 'smile'})
  ev.push(...until(g, () => g.phase === 'flash', at))
  const f = shutters(ev)[0]
  assert.equal(f.all, false)
  assert.equal(f.grades.get('you'), 'stiff')
  assert.equal(sum(ev, 'me'), PHOTO.good)
})

test('NPC：同种子同结果；不靠输入也能拍完三张，分数在 0..9', () => {
  const ids = ['me', 'npc:a', 'npc:b', 'npc:c', 'npc:d']
  const play = seed => {
    const g = createPhoto({seed, ids, bots: new Set(ids.slice(1))})
    const ev = until(
      g,
      () => g.done,
      () => g.input('me', {kind: 'at', ok: true}),
    )
    return {g, ev}
  }
  const a = play(9)
  assert.equal(a.g.done, true)
  assert.deepEqual(a.ev.find(e => e.type === 'done').rows, play(9).ev.find(e => e.type === 'done').rows)
  const rows = a.g.scores()
  assert.equal(rows.length, 5)
  assert.ok(rows.every(r => r.score >= 0 && r.score <= PHOTO.shots * (PHOTO.good + PHOTO.all)))
  assert.equal(a.g.input('npc:a', {kind: 'smile'}), false, '不替 NPC 按')
  // 多局统计：NPC 有笑准也有笑僵 / 走神
  const grades = new Set()
  for (let s = 0; s < 20; s++) {
    const {ev} = play(100 + s)
    for (const f of shutters(ev)) for (const [id, gr] of f.grades) if (id !== 'me') grades.add(gr)
  }
  assert.ok(grades.has('good') && grades.has('stiff') && grades.has('blank'), [...grades].join())
})

test('NPC 没到位就等（最多等满）；到位后提前倒数；没人报的 NPC 当已到位', () => {
  const ids = ['me', 'npc:a']
  const a = createPhoto({seed: 7, ids, bots: new Set(['npc:a'])})
  a.place('npc:a', false)
  let t = 0
  until(
    a,
    () => a.phase === 'count',
    () => {
      t += 0.05
      a.input('me', {kind: 'at', ok: true})
      if (t >= 4) a.place('npc:a', true)
    },
  )
  assert.ok(Math.abs(t - 4) < 0.11, `NPC 4 s 到位就开拍：${t}`)
  const b = createPhoto({seed: 7, ids, bots: new Set(['npc:a'])})
  b.place('npc:a', false)
  assert.equal(b.waiting(), 2)
  b.input('me', {kind: 'at', ok: true})
  assert.equal(b.waiting(), 1)
  t = 0
  until(
    b,
    () => b.phase === 'count',
    () => {
      t += 0.05
      b.input('me', {kind: 'at', ok: true})
    },
  )
  assert.ok(Math.abs(t - PHOTO.gatherS[1]) < 0.11, `等满：${t}`)
  assert.equal(b.place('me', false), undefined)
  const c = createPhoto({seed: 7, ids, bots: new Set(['npc:a'])})
  t = 0
  until(
    c,
    () => c.phase === 'count',
    () => {
      t += 0.05
      c.input('me', {kind: 'at', ok: true})
    },
  )
  assert.ok(Math.abs(t - PHOTO.gatherS[0]) < 0.11, `${t}`)
})

test('快门签：countU 走 0→1、读秒 3/2/1 一拍 1 秒；pressU 记按笑那刻，金格里按 = 笑得正好', () => {
  const g = createPhoto({seed: 8, ids: ['me'], bots: new Set()})
  const at = () => g.input('me', {kind: 'at', ok: true})
  until(g, () => g.phase === 'count', at)
  assert.equal(g.countU(), 0)
  assert.equal(g.pressU('me'), null)
  assert.equal(g.count(), 3)
  until(g, () => g.countU() >= 1 / 3 + 0.01, at)
  assert.equal(g.count(), 2)
  until(g, () => g.countU() >= SMILE_U + 0.02, at)
  assert.equal(g.count(), 1)
  const u = g.countU()
  g.input('me', {kind: 'smile'})
  assert.ok(Math.abs(g.pressU('me') - u) < 1e-9)
  until(g, () => g.phase === 'flash', at)
  assert.equal(g.countU(), 1)
  assert.ok(Math.abs(g.pressU('me') - u) < 0.02, '快门后还能读')
  assert.equal(g.grade('me'), 'good')
  until(g, () => g.phase === 'move', at)
  assert.equal(g.pressU('me'), null, '下一张清掉')
  assert.ok(SMILE_U > 0.6 && SMILE_U < 0.9)
})

test('全员离场：直接收局', () => {
  const g = createPhoto({seed: 5, ids: ['me'], bots: new Set()})
  g.step(0.1)
  g.drop('me')
  const ev = g.step(0.1)
  assert.equal(g.done, true)
  assert.ok(ev.some(e => e.type === 'done'))
  assert.equal(g.input('me', {kind: 'smile'}), false)
})

test('站位几何：一排弧形面朝相机，间距够、到位判定、候场在排后', () => {
  const s = PHOTO_SITE
  const cam = camAt(s)
  const [tx, tz] = photoT(s)
  const ps = Array.from({length: PHOTO.spots}, (_, j) => spotAt(s, j))
  for (let j = 1; j < ps.length; j++) {
    assert.ok(Math.hypot(ps[j].x - ps[j - 1].x, ps[j].z - ps[j - 1].z) >= s.gap * 0.95)
    // 沿 t 单调
    assert.ok((ps[j].x - ps[j - 1].x) * tx + (ps[j].z - ps[j - 1].z) * tz > 0)
  }
  for (const [j, p] of ps.entries()) {
    const d = Math.hypot(cam.x - p.x, cam.z - p.z)
    assert.ok(d >= s.camD - 0.6 && d <= s.camD + 0.3, `${j}: ${d}`)
    // 朝相机
    assert.ok(Math.sin(p.face) * (cam.x - p.x) + Math.cos(p.face) * (cam.z - p.z) > d * 0.99)
    assert.ok(onSpot(s, j, p.x + SPOT_R * 0.9, p.z))
    assert.ok(!onSpot(s, j, p.x + SPOT_R * 1.1, p.z))
    assert.ok(nearPhoto(s, p.x, p.z))
    const h = photoHome(s, j)
    assert.ok(nearPhoto(s, h.x, h.z), `候场 ${j} 在场内`)
  }
  assert.ok(!nearPhoto(s, cam.x, cam.z), '相机脚下不算场内')
  assert.ok(!nearPhoto(s, s.c[0] - s.n[0] * 4, s.c[1] - s.n[1] * 4), '园路上不算')
  assert.ok(Math.abs(Math.hypot(...s.n) - 1) < 0.01)
})

test('选址：中国城可走平地、不压园路、占位罩住站位到相机、离猜灯谜场 ≥ 12 m', () => {
  const s = PHOTO_SITE
  assert.equal(zoneAt(s.c[0], s.c[1]), 'china')
  const q = getPathQuery()
  const g0 = groundHeight(s.c[0], s.c[1])
  const claims = gameClaims()
  const mine = claims.filter(c => c.label === 'claim-photo')
  const others = claims.filter(c => c.label !== 'claim-photo')
  const inMine = (x, z) => insideObstacle(x, z, 0, mine) !== null
  const cam = camAt(s)
  const pts = [
    ...Array.from({length: PHOTO.spots}, (_, j) => spotAt(s, j)),
    ...Array.from({length: PHOTO.spots}, (_, j) => photoHome(s, j)),
    cam,
  ]
  for (const p of pts) {
    assert.ok(walkable(p.x, p.z, 0.35) && !isWater(p.x, p.z), `${p.x.toFixed(1)},${p.z.toFixed(1)} 不可走`)
    assert.ok(Math.abs(groundHeight(p.x, p.z) - g0) < 0.15, '平地')
    assert.ok(inMine(p.x, p.z), `${p.x.toFixed(1)},${p.z.toFixed(1)} 不在占位里`)
    assert.ok(insideObstacle(p.x, p.z, 0.3, others) === null, '压别的场子')
    const h = q.nearest(p.x, p.z, 20)
    if (h)
      assert.ok(h.dist > (q.graph.edges[h.edge].widthM ?? 4.8) / 2 + 0.3, `${p.x.toFixed(1)},${p.z.toFixed(1)} 压园路`)
  }
  // 相机背后留 1.5 m 能走（摄影师 / 绕行）
  assert.ok(walkable(s.c[0] + s.n[0] * (s.camD + 1.5), s.c[1] + s.n[1] * (s.camD + 1.5), 0.3))
  const rd = claims.find(c => c.label === 'claim-riddle')
  assert.ok(Math.hypot(s.c[0] - rd.x, s.c[1] - rd.z) >= 12)
})

test('快门签文案：成绩章、全员齐、等人', async () => {
  const {shutterStamp, shutterWaitText} = await import('./cue.ts')
  assert.equal(shutterStamp('good', 2, false), '笑得正好 +2')
  assert.equal(shutterStamp('good', 3, true), '全员齐 · 笑得正好 +3')
  assert.equal(shutterStamp('stiff', 1, false), '笑僵了 +1')
  assert.equal(shutterStamp('blank', 0, false), '走神了')
  assert.equal(shutterStamp('out', 0, false), '出框了')
  assert.equal(shutterWaitText(2), '等大家站好 · 还差 2 人')
  assert.equal(shutterWaitText(0), '都站好了')
})
