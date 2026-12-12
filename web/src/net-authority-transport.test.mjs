import assert from 'node:assert/strict'
import test from 'node:test'

import {decodeInput} from '../../lib/input-v5.mjs'
import {encodeSnapshot} from '../../lib/snapshot-v5.mjs'
import {createAuthorityTransport} from './net-authority-transport.ts'
import {createPrediction} from './net-prediction.ts'

class TestWebSocket {
  static OPEN = 1
  static instances = []

  constructor(url) {
    this.url = url
    this.readyState = 0
    this.bufferedAmount = 0
    this.binaryType = 'blob'
    this.sent = []
    this.closeCalls = []
    this.onopen = null
    this.onmessage = null
    this.onclose = null
    this.onerror = null
    TestWebSocket.instances.push(this)
  }

  open() {
    this.readyState = 1
    this.onopen?.({type: 'open'})
  }

  message(data) {
    this.onmessage?.({data})
  }

  send(data) {
    this.sent.push(data)
  }

  close(code, reason) {
    this.closeCalls.push([code, reason])
    this.readyState = 3
  }
}

const intent = () => ({ax: 0.25, az: -0.5, yaw: 1, buttons: 1})

function connect(options = {}) {
  TestWebSocket.instances.length = 0
  let now = 0
  const transport = createAuthorityTransport({
    WebSocketImpl: TestWebSocket,
    url: 'wss://example.test/ws',
    ticket: 'ticket-a',
    readIntent: intent,
    now: () => now,
    ...options,
  })
  const socket = TestWebSocket.instances[0]
  return {
    transport,
    socket,
    setNow(value) {
      now = value
    },
  }
}

test('open sends only the negotiated v5 join and configures binary delivery first', () => {
  const {transport, socket} = connect()
  assert.equal(socket.binaryType, 'arraybuffer')
  assert.deepEqual(socket.sent, [])

  socket.open()

  assert.equal(socket.sent.length, 1)
  const join = JSON.parse(socket.sent[0])
  assert.deepEqual(join, {
    t: 'join',
    ticket: 'ticket-a',
    protocol: 5,
    caps: ['input5', 'snapshot5', 'input-v5', 'snapshot-v5', 'motion5'],
    input: 'foot',
  })
  for (const field of ['x', 'y', 'z', 'pos', 'position', 'vmode']) {
    assert.equal(Object.hasOwn(join, field), false)
  }
  assert.equal(transport.status().joins, 1)
})

test('an already-created open socket is joined once without requiring a constructor or url', () => {
  const socket = new TestWebSocket('already-created')
  socket.readyState = 1
  const transport = createAuthorityTransport({socket, ticket: 'ticket-a', readIntent: intent, now: () => 0})
  assert.equal(socket.binaryType, 'arraybuffer')
  assert.equal(socket.sent.length, 1)
  assert.deepEqual(JSON.parse(socket.sent[0]), {
    t: 'join',
    ticket: 'ticket-a',
    protocol: 5,
    caps: ['input5', 'snapshot5', 'input-v5', 'snapshot-v5', 'motion5'],
    input: 'foot',
  })
  socket.open()
  assert.equal(socket.sent.length, 1)
  assert.equal(transport.status().joins, 1)
})

const welcome = () => ({
  t: 'authority_welcome',
  v: 5,
  session: 'self',
  epoch: 7,
  id: 'self',
  worldId: 'guilin',
  spawn: {x: 0, y: 1, z: 0, yaw: 0},
  bounds: {minX: -100, maxX: 100, minY: -20, maxY: 200, minZ: -100, maxZ: 100},
})

const row = (id, x) => ({id, x, y: 1, z: -x, yaw: 0.5, v: 2, grounded: true, mode: 'foot'})
const snapshot = ({tick, base = tick, full = true, ackSeq = -1, players, removed = []}) =>
  encodeSnapshot({tick, base, full, ackSeq, players, removed})

test('welcome and real v5 snapshots drive one self, one peer, binary leaves and snapshot acks', () => {
  const welcomed = []
  const own = []
  const {transport, socket} = connect({
    onWelcome: value => welcomed.push(value),
    onSelf: value => own.push(value),
  })
  socket.open()
  socket.message(JSON.stringify(welcome()))

  assert.equal(welcomed.length, 1)
  assert.equal(welcomed[0].session, 'self')
  assert.equal(transport.status().selfId, 'self')

  socket.message(snapshot({tick: 10, players: [row('self', 0), row('peer', 1)]}))
  assert.deepEqual(
    transport.remotes.tick(0, 0).map(player => player.id),
    ['peer'],
  )
  assert.equal(own.length, 1)
  assert.equal(own[0].tick, 10)
  assert.deepEqual(JSON.parse(socket.sent[1]), {t: 'snap_ack', session: 'self', epoch: 7, base: 10})

  socket.message(snapshot({tick: 11, base: 10, full: false, ackSeq: 4, players: [row('self', 2), row('peer', 3)]}))
  const peers = transport.remotes.tick(0, 0)
  assert.equal(peers.length, 1, 'updating a peer must not add another avatar')
  assert.equal(peers[0].id, 'peer')
  const authoritativePeerX = peers[0].x
  assert.equal(
    peers.some(player => player.id === 'self'),
    false,
    'self must never become a remote avatar',
  )
  assert.equal(own[1].ackSeq, 4)

  socket.message(JSON.stringify({t: 'pos', id: 'peer', x: 999, y: 999, z: 999}))
  socket.message(JSON.stringify({t: 'players', players: [{id: 'rogue', x: 999}]}))
  socket.message(JSON.stringify({t: 'leave', id: 'peer'}))
  assert.equal(transport.remotes.tick(0, 0)[0].x, authoritativePeerX, 'legacy JSON frames cannot change authority')
  assert.equal(transport.remotes.tick(0, 0).length, 1, 'JSON leave is not the v5 removal path')

  socket.message(snapshot({tick: 12, base: 11, full: false, ackSeq: 4, players: [row('self', 2)], removed: ['peer']}))
  assert.deepEqual(transport.remotes.tick(0, 0), [])
  assert.deepEqual(JSON.parse(socket.sent.at(-1)), {t: 'snap_ack', session: 'self', epoch: 7, base: 12})
  assert.equal(own.at(-1).x, 2)
})

test('malformed, oversized, out-of-bounds and stale welcome messages stay outside the game state', () => {
  const invalidWelcomes = [
    {...welcome(), v: 4},
    {...welcome(), session: ''},
    {...welcome(), epoch: -1},
    {...welcome(), id: ''},
    {...welcome(), worldId: null},
    {...welcome(), spawn: {...welcome().spawn, x: null}},
    {...welcome(), bounds: {...welcome().bounds, minX: 100, maxX: -100}},
  ]
  for (const message of invalidWelcomes) {
    const warnings = []
    const welcomed = []
    const {transport, socket} = connect({
      onWelcome: value => welcomed.push(value),
      onWarning: value => warnings.push(value),
    })
    socket.open()
    socket.message(JSON.stringify(message))
    socket.message(snapshot({tick: 1, players: [row('self', 0)]}))
    assert.equal(welcomed.length, 0)
    assert.deepEqual(transport.remotes.tick(0, 0), [])
    assert.ok(warnings.some(warning => warning.code === 'invalid_welcome'))
  }

  const warnings = []
  const own = []
  const {transport, socket} = connect({onSelf: value => own.push(value), onWarning: value => warnings.push(value)})
  socket.open()
  socket.message('{broken')
  socket.message('x'.repeat(70_000))
  socket.message(JSON.stringify(welcome()))
  socket.message(snapshot({tick: 1, players: [row('self', 0), row('peer', 1)]}))
  const ackCount = socket.sent.length

  assert.doesNotThrow(() => socket.message(new Uint8Array([0x53, 5, 0])))
  const oversized = new Uint8Array(16_385)
  oversized[0] = 0x53
  socket.message(oversized)
  socket.message(snapshot({tick: 2, players: [row('self', 1_000)]}))
  socket.message(new Uint8Array([0x51, 5, 0]))
  socket.message(JSON.stringify({...welcome(), id: 'replacement'}))

  assert.equal(own.length, 1)
  assert.equal(own[0].x, 0)
  assert.deepEqual(
    transport.remotes.tick(0, 0).map(player => player.id),
    ['peer'],
  )
  assert.equal(transport.status().selfId, 'self')
  assert.equal(socket.sent.length, ackCount, 'rejected snapshots must not be acknowledged')
  for (const code of [
    'malformed_json',
    'oversized_json',
    'invalid_snapshot',
    'oversized_snapshot',
    'out_of_bounds',
    'duplicate_welcome',
  ]) {
    assert.ok(
      warnings.some(warning => warning.code === code),
      `missing warning ${code}`,
    )
  }
})

test('input packets use actual performance seconds, survive seq wrap and feed real prediction', () => {
  const predictionFrames = []
  const reconciliations = []
  const prediction = createPrediction({
    session: 'session-a',
    tick: 0,
    lastSeq: 65_534,
    state: {motion: 0},
    step: (state, input) => ({motion: state.motion + input.ax + input.az}),
  })
  const {transport, socket, setNow} = connect({
    initialSeq: 65_535,
    onInput: frame => {
      predictionFrames.push(frame)
      assert.equal(prediction.predict(frame).accepted, true)
    },
    onSelf: state => {
      reconciliations.push(
        prediction.reconcile({
          session: 'session-a',
          tick: state.tick,
          ackSeq: state.ackSeq,
          state: {motion: state.x},
        }),
      )
    },
  })
  socket.open()
  socket.message(JSON.stringify(welcome()))

  assert.deepEqual(transport.tick(), {sent: 0, dropped: 0, pending: 0, bufferedAmount: 0})
  setNow(49)
  assert.equal(transport.tick().sent, 0)
  setNow(50)
  assert.deepEqual(transport.tick(), {sent: 1, dropped: 0, pending: 0, bufferedAmount: 0})
  setNow(100)
  assert.equal(transport.tick().sent, 1)

  const wire = socket.sent.slice(1)
  assert.equal(wire.length, 2)
  assert.deepEqual(
    wire.map(packet => decodeInput(packet).seq),
    [65_535, 0],
  )
  assert.deepEqual(
    predictionFrames.map(frame => [frame.seq, frame.tick]),
    [
      [65_535, 1],
      [0, 2],
    ],
  )
  const quantizedMotion = 2 * (decodeInput(wire[0]).ax + decodeInput(wire[0]).az)
  assert.equal(prediction.getState().motion, quantizedMotion)
  assert.deepEqual(
    prediction.pending().map(frame => frame.seq),
    [65_535, 0],
  )
  assert.equal(transport.status().seq, 1)
  assert.equal(transport.status().resets, 0)
  for (const packet of wire) {
    const decoded = decodeInput(packet)
    for (const field of ['x', 'y', 'z', 'pos', 'position', 'timestamp'])
      assert.equal(Object.hasOwn(decoded, field), false)
  }

  socket.message(snapshot({tick: 1, ackSeq: 65_535, players: [row('self', 10)]}))
  assert.equal(reconciliations.length, 1)
  assert.equal(reconciliations[0].accepted, true)
  assert.equal(reconciliations[0].replayed, 1)
  const unreplayed = decodeInput(wire[1])
  assert.equal(prediction.getState().motion, 10 + unreplayed.ax + unreplayed.az)
  assert.deepEqual(
    prediction.pending().map(frame => frame.seq),
    [0],
  )
})

test('bounded pending output reports drops and sends only within bufferedAmount budget', () => {
  const inputs = []
  const {transport, socket, setNow} = connect({
    maxPending: 2,
    maxBufferedAmount: 64,
    onInput: frame => inputs.push(frame),
  })
  socket.open()
  socket.message(JSON.stringify(welcome()))
  transport.tick()
  socket.bufferedAmount = 65

  setNow(200)
  const blocked = transport.tick()
  assert.deepEqual(blocked, {sent: 0, dropped: 2, pending: 2, bufferedAmount: 65})
  assert.equal(socket.sent.length, 1)
  assert.equal(inputs.length, 0)
  assert.equal(transport.status().dropped, 2)

  socket.bufferedAmount = 0
  const flushed = transport.tick()
  assert.deepEqual(flushed, {sent: 2, dropped: 0, pending: 0, bufferedAmount: 0})
  assert.equal(inputs.length, 2)
  assert.deepEqual(
    socket.sent.slice(1).map(packet => decodeInput(packet).seq),
    [0, 1],
  )
})

test('idle catch-up never resets sequence unilaterally', () => {
  const {transport, socket, setNow} = connect({initialSeq: 8, maxPending: 3})
  socket.open()
  socket.message(JSON.stringify(welcome()))
  transport.tick()
  setNow(50)
  transport.tick()
  const beforeIdle = transport.status().seq

  setNow(5_000)
  const caughtUp = transport.tick()
  const afterIdle = transport.status().seq
  assert.ok(caughtUp.dropped > 0)
  assert.notEqual(afterIdle, beforeIdle)
  assert.equal(transport.status().resets, 0)

  setNow(5_050)
  transport.tick()
  assert.equal(decodeInput(socket.sent.at(-1)).seq, afterIdle)
  assert.equal(transport.status().resets, 0)
})

test('close and disconnect are idempotent and stale handlers cannot restart the session', () => {
  const own = []
  const {transport, socket, setNow} = connect({maxPending: 2, maxBufferedAmount: 64, onSelf: state => own.push(state)})
  socket.open()
  socket.message(JSON.stringify(welcome()))
  socket.message(snapshot({tick: 1, players: [row('self', 0), row('peer', 1)]}))
  transport.tick()
  socket.bufferedAmount = 100
  setNow(100)
  assert.equal(transport.tick().pending, 2)
  const sentBeforeClose = socket.sent.length
  const oldOpen = socket.onopen
  const oldMessage = socket.onmessage
  const oldClose = socket.onclose

  assert.equal(transport.disconnect(), true)
  assert.equal(transport.disconnect(), false)
  assert.equal(transport.close(), false)
  assert.equal(socket.closeCalls.length, 1)
  assert.equal(socket.onopen, null)
  assert.equal(socket.onmessage, null)
  assert.equal(socket.onclose, null)
  assert.deepEqual(transport.remotes.tick(0, 0), [])
  assert.equal(transport.self(), undefined)
  assert.deepEqual(transport.tick(), {sent: 0, dropped: 0, pending: 0, bufferedAmount: 100})
  assert.equal(transport.status().pending, 0)
  assert.equal(transport.status().closed, true)

  oldOpen({type: 'open'})
  oldMessage({data: JSON.stringify({...welcome(), id: 'replacement'})})
  oldMessage({data: snapshot({tick: 2, players: [row('replacement', 9)]})})
  oldMessage({data: JSON.stringify({t: 'pre'})})
  oldMessage({data: JSON.stringify({t: 'poke'})})
  oldClose?.({code: 1006})
  assert.equal(transport.status().joins, 1)
  assert.equal(transport.status().selfId, '')
  assert.equal(socket.sent.length, sentBeforeClose)
  assert.equal(own.length, 1)
  assert.deepEqual(transport.remotes.tick(0, 0), [])
})

test('client intent cannot smuggle authoritative world coordinates into the input path', () => {
  const warnings = []
  const inputs = []
  const {transport, socket, setNow} = connect({
    readIntent: () => ({...intent(), x: 900}),
    onInput: frame => inputs.push(frame),
    onWarning: warning => warnings.push(warning),
  })
  socket.open()
  socket.message(JSON.stringify(welcome()))
  transport.tick()
  setNow(50)

  assert.deepEqual(transport.tick(), {sent: 0, dropped: 0, pending: 0, bufferedAmount: 0})
  assert.equal(socket.sent.length, 1)
  assert.equal(inputs.length, 0)
  assert.equal(transport.status().seq, 0)
  assert.ok(warnings.some(warning => warning.code === 'type'))
})
