import assert from 'node:assert/strict'
import test from 'node:test'
import { applyRoomMsg, createLoopback, createSessionRoom } from './session-room.ts'

const RULES = { min: 3, max: 4, spectators: 2, lobbyS: 5, countdownS: 3, resultS: 4, npcFill: 4, lateJoin: false }

/** 假人流：按需借 npc:1、npc:2…，limit 控制能借几个。 */
function pool(limit = 99) {
  let next = 0
  const lent = []
  return {
    lent,
    fill(n, taken) {
      const out = []
      while (out.length < n && lent.length < limit) {
        const id = `npc:${++next}`
        if (taken.has(id)) continue
        lent.push(id)
        out.push({ id, name: `游客${next}` })
      }
      return out
    },
  }
}

const types = evs => evs.map(e => e.type)
const run = (room, s, dt = 0.5) => {
  const all = []
  for (let t = 0; t < s; t += dt) all.push(...room.step(dt))
  return all
}

test('真人入座才开始计大厅时间，到点进倒数并补 NPC 到 npcFill', () => {
  const p = pool()
  const room = createSessionRoom({ rules: RULES, fill: p.fill, rng: () => 0.5 })
  run(room, 20)
  assert.equal(room.phase, 'open')
  assert.equal(room.remaining(), 0)
  assert.equal(room.join('me', 'local', '我'), 'ok')
  assert.equal(room.remaining(), 5)
  const evs = run(room, 5)
  assert.equal(room.phase, 'countdown')
  assert.equal(room.seats().length, 4)
  assert.deepEqual(room.seats().filter(s => s.kind === 'npc').map(s => s.id), ['npc:1', 'npc:2', 'npc:3'])
  assert.ok(types(evs).includes('phase'))
  assert.equal(evs.filter(e => e.type === 'joined' && e.kind === 'npc').length, 3)
})

test('全体真人准备好可提前开；倒数结束发 start（带 seed 与座位顺序）', () => {
  const room = createSessionRoom({ rules: RULES, fill: pool().fill, rng: () => 0.25 })
  room.join('me', 'local', '我')
  room.join('r1', 'remote', '远方')
  room.setReady('me', true)
  room.step(0.1)
  assert.equal(room.phase, 'open')
  room.setReady('r1', true)
  room.step(0.1)
  assert.equal(room.phase, 'countdown')
  const evs = run(room, 3)
  const start = evs.find(e => e.type === 'start')
  assert.ok(start)
  assert.equal(room.phase, 'playing')
  assert.equal(start.seed, Math.floor(0.25 * 0xffffffff) >>> 0)
  assert.deepEqual(start.ids.slice(0, 2), ['me', 'r1'])
  assert.equal(start.ids.length, 4)
})

test('满座时真人顶掉最后入座的 NPC，NPC 不能顶人', () => {
  const room = createSessionRoom({ rules: RULES, fill: pool().fill })
  room.join('me', 'local', '我')
  run(room, 5)
  assert.equal(room.seats().length, 4)
  assert.equal(room.join('npc:x', 'npc', 'x'), 'full')
  assert.equal(room.join('r1', 'remote', '远方'), 'ok')
  const evs = room.step(0)
  assert.deepEqual(evs.find(e => e.type === 'bumped'), { type: 'bumped', id: 'npc:3' })
  assert.deepEqual(evs.find(e => e.type === 'released').ids, ['npc:3'])
  assert.equal(room.join('me', 'local', '我'), 'dup')
})

test('开局后不收新人（lateJoin=false），只能观战，观众有上限', () => {
  const room = createSessionRoom({ rules: RULES, fill: pool().fill })
  room.join('me', 'local', '我')
  run(room, 8.5)
  assert.equal(room.phase, 'playing')
  assert.equal(room.join('late', 'remote', '迟到'), 'busy')
  assert.equal(room.watch('late'), true)
  assert.equal(room.watch('w2'), true)
  assert.equal(room.watch('w3'), false)
  assert.equal(room.watch('me'), true, '在座的人算在场，不占观众位')
  assert.deepEqual(room.spectators(), ['late', 'w2'])
  assert.equal(room.unwatch('late'), true)
})

test('结算后停 resultS 回到 open：清空座位、放回全部 NPC', () => {
  const room = createSessionRoom({ rules: RULES, fill: pool().fill })
  room.join('me', 'local', '我')
  run(room, 8.5)
  assert.equal(room.finish([{ id: 'me', score: 3, rank: 1 }]), true)
  assert.equal(room.finish([]), false)
  const evs = run(room, 4)
  assert.equal(room.phase, 'open')
  assert.equal(room.seats().length, 0)
  const end = evs.find(e => e.type === 'end')
  assert.equal(end.rows[0].id, 'me')
  assert.deepEqual(evs.find(e => e.type === 'released').ids, ['npc:1', 'npc:2', 'npc:3'])
})

test('真人走光就中止：倒数中或局中都放回 NPC 回到 open', () => {
  const room = createSessionRoom({ rules: RULES, fill: pool().fill })
  room.join('me', 'local', '我')
  run(room, 5)
  assert.equal(room.phase, 'countdown')
  room.leave('me')
  const evs = room.step(0)
  assert.ok(types(evs).includes('abort'))
  assert.deepEqual(evs.find(e => e.type === 'released').ids, ['npc:1', 'npc:2', 'npc:3'])
  assert.equal(room.phase, 'open')
  assert.equal(room.seats().length, 0)

  room.join('me', 'local', '我')
  room.join('x', 'remote', 'x')
  run(room, 8.5)
  assert.equal(room.phase, 'playing')
  room.leave('me')
  assert.equal(room.phase, 'playing', '还有真人在，局继续')
  room.leave('x')
  assert.equal(room.phase, 'open')
})

test('游客借不够 min：倒数到点退回大厅、放回已借的', () => {
  const room = createSessionRoom({ rules: RULES, fill: pool(1).fill })
  room.join('me', 'local', '我')
  run(room, 5)
  assert.equal(room.seats().length, 2)
  const evs = run(room, 3)
  assert.equal(room.phase, 'open')
  assert.deepEqual(evs.find(e => e.type === 'released').ids, ['npc:1'])
  assert.equal(room.seats().length, 1)
  assert.equal(room.remaining(), 5)
})

test('abort 立即清房并返回放回的 NPC', () => {
  const room = createSessionRoom({ rules: RULES, fill: pool().fill })
  room.join('me', 'local', '我')
  run(room, 5)
  assert.deepEqual(room.abort(), ['npc:1', 'npc:2', 'npc:3'])
  assert.equal(room.phase, 'open')
  assert.equal(room.seats().length, 0)
})

test('快照可 JSON 往返，restore 后状态一致', () => {
  const a = createSessionRoom({ rules: RULES, fill: pool().fill, host: 'srv' })
  a.join('me', 'local', '我')
  run(a, 5)
  a.watch('w')
  const snap = JSON.parse(JSON.stringify(a.snapshot()))
  const b = createSessionRoom({ rules: RULES })
  b.restore(snap)
  assert.equal(b.phase, 'countdown')
  assert.deepEqual(b.seats(), a.seats())
  assert.deepEqual(b.spectators(), ['w'])
  assert.equal(snap.host, 'srv')
  assert.throws(() => b.restore({ ...snap, v: 2 }))
})

test('回环传输：客户端 join/ready 经权威端落座，快照广播回客户端', () => {
  const [srv, cli] = createLoopback()
  const room = createSessionRoom({ rules: RULES, fill: pool().fill, host: 'srv' })
  const mirror = createSessionRoom({ rules: RULES })
  const inputs = []
  srv.listen(msg => {
    const r = applyRoomMsg(room, msg)
    if (msg.t === 'input') inputs.push(r)
    srv.send({ t: 'snap', room: 'xiuqiu', snap: room.snapshot() })
  })
  cli.listen(msg => {
    if (msg.t === 'snap') mirror.restore(msg.snap)
  })
  cli.send({ t: 'join', id: 'r1', name: '远方' })
  cli.send({ t: 'ready', id: 'r1', ready: true })
  assert.equal(room.seat('r1').kind, 'remote')
  assert.equal(mirror.seat('r1').ready, true)
  cli.send({ t: 'input', id: 'r1', data: { catch: true } })
  cli.send({ t: 'input', id: 'ghost', data: 1 })
  assert.deepEqual(inputs, [{ id: 'r1', data: { catch: true } }, false])
  room.step(0.1)
  cli.send({ t: 'leave', id: 'r1' })
  assert.equal(mirror.seats().length, 0)
})

test('规则非法直接抛', () => {
  assert.throws(() => createSessionRoom({ rules: { ...RULES, min: 0 } }))
  assert.throws(() => createSessionRoom({ rules: { ...RULES, min: 5, max: 4 } }))
})
