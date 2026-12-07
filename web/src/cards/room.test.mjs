// IDOK-1148 #16/#17：牌局联机房间的状态机回归。
// 跑法：node --import tsx --test web/src/cards/room.test.mjs（也在 npm run test:unit 里）
import assert from 'node:assert/strict'
import test from 'node:test'

// room.ts 只用到 window 的事件和定时器
const timers = new Map()
let nextTimer = 1
globalThis.window = Object.assign(new EventTarget(), {
  setInterval: (fn, ms) => {
    const id = nextTimer++
    timers.set(id, {fn, ms})
    return id
  },
  clearInterval: id => {
    timers.delete(id)
  },
})

const room = await import('./room.ts')
const {doudizhu} = await import('./rules/doudizhu.ts')
const {makeRng} = await import('./deck.ts')

let me = {uid: 2, id: 'p2', name: '客人'}
let sent = []
let toasts = []
let state = null
let stepped = []
room.configureRoom({
  send: p => sent.push(p),
  self: () => me,
  peers: () => [],
  toast: t => toasts.push(t),
  onRoom: () => {},
  onInvite: () => {},
  getState: () => state,
  setState: s => {
    state = s
  },
  newGame: () => state,
  applyAction: () => {},
  stepAI: actor => {
    stepped.push(actor)
    if (state) state.phase = 'over'
  },
  render: () => {},
  settle: () => {},
})
const deliver = p =>
  window.dispatchEvent(new CustomEvent('glol:cards-net', {detail: {t: 'cards', name: `玩家${p.from}`, ...p}}))
const seats = list => list.map(([uid, name]) => ({uid, name, human: uid > 0, ready: true}))
function reset() {
  room.leaveRoom()
  sent = []
  toasts = []
  state = null
  stepped = []
  me = {uid: 2, id: 'p2', name: '客人'}
}

test('房号带出房主玩家号', () => {
  assert.equal(room.hostUidOf(room.roomIdFor(1234)), 1234)
  assert.equal(room.hostUidOf('bad-room'), 0)
})

test('客人不会把别的客人的入座请求当成房主座位表', () => {
  reset()
  const id = room.roomIdFor(1)
  room.joinRoom(id, 'doudizhu', 50)
  deliver({
    k: 'join',
    roomId: id,
    from: 1,
    seats: seats([
      [1, '房主'],
      [2, '客人'],
      [0, '阿婆'],
    ]),
  })
  assert.equal(room.currentRoom().hostUid, 1)
  assert.equal(room.currentRoom().mySeat, 1)
  // 第三个人来入座（不带座位表）、或者伪造一张座位表
  deliver({k: 'join', roomId: id, from: 3})
  deliver({
    k: 'join',
    roomId: id,
    from: 3,
    seats: seats([
      [3, '劫持'],
      [2, '客人'],
      [0, '阿婆'],
    ]),
  })
  assert.equal(room.currentRoom().hostUid, 1, '房主不能被改')
  assert.equal(room.currentRoom().seats[0].uid, 1)
})

test('别的客人离席：客人不改座位表也不广播', () => {
  reset()
  const id = room.roomIdFor(1)
  room.joinRoom(id, 'doudizhu', 50)
  deliver({
    k: 'join',
    roomId: id,
    from: 1,
    seats: seats([
      [1, '房主'],
      [2, '客人'],
      [3, '第三人'],
    ]),
  })
  sent = []
  deliver({k: 'leave', roomId: id, from: 3})
  assert.deepEqual(sent, [], '客人不该替房主广播座位表')
  assert.equal(room.currentRoom().seats[2].uid, 3)
  assert.equal(room.currentRoom().hostUid, 1)
  // 房主离席：解散
  deliver({k: 'leave', roomId: id, from: 1})
  assert.equal(room.currentRoom(), null)
})

test('房主：中途离席的座位交给电脑接管', () => {
  reset()
  me = {uid: 1, id: 'p1', name: '房主'}
  const r = room.createRoom('doudizhu', 50)
  deliver({k: 'join', roomId: r.id, from: 2})
  deliver({k: 'ready', roomId: r.id, from: 2, ok: true})
  state = doudizhu.newGame(50, makeRng(5), 'unit-ddz-leave', {
    seatNames: ['房主', '玩家2', '老表'],
    humans: [true, true, false],
  })
  state.phase = 'play'
  state.turn = 1
  room.startRoom()
  sent = []
  deliver({k: 'leave', roomId: r.id, from: 2})
  assert.equal(state.seats[1].human, false, '规则里的座位也要改成电脑')
  assert.equal(room.currentRoom().seats[1].human, false)
  assert.deepEqual(stepped, [1], '轮到离席座位时由电脑出牌')
  assert.ok(
    sent.some(p => p.k === 'join'),
    '房主广播新座位表',
  )
})

test('接受邀请：回复发给邀请人，不是自己', () => {
  reset()
  const id = room.roomIdFor(7)
  deliver({k: 'invite', roomId: id, from: 7, to: 2, req: 'r1', game: 'zipai', stake: 50})
  assert.equal(room.roomInvites()[0].from, 7)
  room.answerInvite('r1', true)
  const res = sent.find(p => p.k === 'invite_res')
  assert.equal(res.to, 7)
  assert.equal(res.ok, true)
})

test('看门狗只在坐进别人牌桌时运行，离桌即停', () => {
  reset()
  assert.equal(timers.size, 0)
  room.joinRoom(room.roomIdFor(1), 'doudizhu', 50)
  assert.equal(timers.size, 1)
  room.joinRoom(room.roomIdFor(1), 'doudizhu', 50)
  assert.equal(timers.size, 1, '重复加入不叠定时器')
  room.leaveRoom()
  assert.equal(timers.size, 0)
  // 已经没有房间时定时器自己停
  room.startWatchdog()
  for (const {fn} of [...timers.values()]) fn()
  assert.equal(timers.size, 0)
})

test('#17 斗地主联机结算按收快照的座位写', () => {
  const s = doudizhu.newGame(50, makeRng(3), 'unit-ddz', {
    seatNames: ['房主', '客人', '老表'],
    humans: [true, true, false],
  })
  s.phase = 'over'
  s.turn = 0
  s.result = {title: '你先出完了！', detail: '', delta: 100, win: true, deltas: [100, -50, -50]}
  const guest = room.viewerResult(s, 1)
  assert.equal(guest.title, '房主先出完')
  assert.equal(guest.delta, -50)
  assert.equal(guest.win, false)
  const host = room.viewerResult(s, 0)
  assert.equal(host.title, '你先出完了！')
  assert.equal(host.delta, 100)
  s.turn = 1
  assert.equal(room.viewerResult(s, 1).title, '你先出完了！')
})
