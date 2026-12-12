import assert from 'node:assert/strict'
import test from 'node:test'
import {decodeSnapshot, encodeSnapshot} from '../../lib/snapshot-v5.mjs'
import {createAuthoritySnapshotBuffer} from './net-authority.ts'

const row = (id, x, yaw = 0) => ({id, x, y: 1, z: -x, yaw, v: 2, grounded: true, mode: 'foot'})
const snapshot = ({tick, base = tick, full = true, ackSeq = -1, players = [], removed = []}) =>
  encodeSnapshot({tick, base, full, ackSeq, players, removed})

test('authoritative snapshots apply full state, deltas and removals from actual binary frames', () => {
  const buffer = createAuthoritySnapshotBuffer({selfId: 'self'})
  assert.equal(buffer.receive(snapshot({tick: 100, players: [row('self', 0), row('peer', 0)]}), 1000).accepted, true)
  const delta = snapshot({tick: 104, base: 100, full: false, ackSeq: 3, players: [row('self', 0), row('peer', 4)]})
  assert.equal(buffer.receive(delta, 1050).accepted, true)
  assert.deepEqual(buffer.self(), {...row('self', 0), ackSeq: 3, tick: 104})
  const peers = buffer.sample(1050, 0)
  assert.equal(peers.length, 1)
  assert.equal(peers[0].x, 4)
  assert.equal(peers[0].foot, true)
  assert.equal(peers[0].gr, 1)
  assert.equal(peers[0].bike, '')
  assert.equal(buffer.receive(snapshot({tick: 108, base: 104, full: false, ackSeq: 3, players: [row('self', 0)], removed: ['peer']}), 1100).accepted, true)
  assert.deepEqual(buffer.sample(1100, 0), [])
})

test('stale snapshots cannot overwrite newer confirmed state', () => {
  const buffer = createAuthoritySnapshotBuffer({selfId: 'self'})
  buffer.receive(snapshot({tick: 100, players: [row('self', 1)]}), 1000)
  assert.deepEqual(buffer.receive(snapshot({tick: 99, players: [row('self', 999)]}), 1100), {accepted: false, reason: 'stale_tick'})
  assert.equal(buffer.self().x, 1)
})

test('a missing delta baseline requires a full resync and never fabricates players', () => {
  const buffer = createAuthoritySnapshotBuffer({selfId: 'self'})
  buffer.receive(snapshot({tick: 100, players: [row('self', 1)]}), 1000)
  assert.deepEqual(buffer.receive(snapshot({tick: 102, base: 99, full: false, players: [row('peer', 20)]}), 1050), {accepted: false, reason: 'baseline_mismatch'})
  assert.equal(buffer.needsResync(), true)
  assert.equal(buffer.sample(1050, 0).length, 0)
  assert.deepEqual(buffer.receive(snapshot({tick: 104, base: 100, full: false, players: [row('peer', 20)]}), 1100), {accepted: false, reason: 'resync_required'})
  assert.equal(buffer.receive(snapshot({tick: 108, players: [row('self', 2), row('peer', 20)]}), 1150).accepted, true)
  assert.equal(buffer.needsResync(), false)
  assert.equal(buffer.sample(1150, 0)[0].id, 'peer')
})

test('remote interpolation uses server-timed history and shortest yaw, not local input', () => {
  const buffer = createAuthoritySnapshotBuffer({selfId: 'self', snapDistance: 8})
  buffer.receive(snapshot({tick: 100, players: [row('self', 0), row('peer', 0, Math.PI - 0.1)]}), 1000)
  buffer.receive(snapshot({tick: 104, base: 100, full: false, players: [row('self', 0), row('peer', 4, -Math.PI + 0.1)]}), 1050)
  const [interpolated] = buffer.sample(1050, 100)
  assert.equal(interpolated.x, 2)
  assert.ok(Math.abs(Math.abs(interpolated.yaw) - Math.PI) < 0.001)
  const [tail] = buffer.sample(1150, 100)
  assert.equal(tail.x, 4)
})

test('replayed self input is reconciled only from the authoritative own row', () => {
  const own = []
  const buffer = createAuthoritySnapshotBuffer({selfId: 'self', onSelf: value => own.push(value)})
  const bytes = snapshot({tick: 1, ackSeq: 65535, players: [row('self', 1)]})
  buffer.receive(bytes, 100)
  assert.deepEqual(own, [{...row('self', 1), ackSeq: 65535, tick: 1}])
  assert.deepEqual(decodeSnapshot(bytes).ackSeq, 65535)
})

test('each remote avatar retains at most sixteen timed samples', () => {
  const buffer = createAuthoritySnapshotBuffer({selfId: 'self'})
  buffer.receive(snapshot({tick: 0, players: [row('self', 0), row('peer', 0)]}), 0)
  for (let tick = 1; tick <= 20; tick++) {
    buffer.receive(snapshot({tick, base: tick - 1, full: false, players: [row('peer', tick)]}), tick * 50)
  }
  const actor = buffer.stats().actors.find(value => value.id === 'peer')
  assert.equal(buffer.stats().historyLimit, 16)
  assert.equal(actor.samples, 16)
  assert.equal(actor.firstTick, 5)
  assert.equal(actor.latestTick, 20)
})

test('server roster modes and tiers select independent delays and playheads', () => {
  const buffer = createAuthoritySnapshotBuffer({
    selfId: 'self',
    snapDistance: 8,
    roster: {
      near: {mode: 'foot', tier: 'near'},
      vehicle: {mode: 'vehicle', tier: 'near'},
      far: {mode: 'foot', tier: 'far'},
    },
  })
  const players = [row('self', 0), row('near', 0), row('vehicle', 0), row('far', 0)]
  buffer.receive(snapshot({tick: 100, players}), 1000)
  buffer.receive(snapshot({
    tick: 104,
    base: 100,
    full: false,
    players: players.map(player => ({...player, x: 4, z: -4})),
  }), 1050)

  const before = buffer.stats().actors
  assert.equal(before.find(actor => actor.id === 'near').delayTicks, 3)
  assert.equal(before.find(actor => actor.id === 'vehicle').delayTicks, 5)
  assert.equal(before.find(actor => actor.id === 'far').delayTicks, 11)
  assert.equal(before.find(actor => actor.id === 'near').playhead, undefined)

  const poses = buffer.sample(1150)
  const after = buffer.stats().actors
  assert.equal(after.find(actor => actor.id === 'near').playhead, 103)
  assert.equal(after.find(actor => actor.id === 'vehicle').playhead, 101)
  assert.equal(after.find(actor => actor.id === 'far').playhead, 95)
  assert.equal(poses.find(pose => pose.id === 'near').x, 3)
  assert.equal(poses.find(pose => pose.id === 'vehicle').x, 1)
  assert.equal(poses.find(pose => pose.id === 'far').x, 0)
  assert.equal(poses.find(pose => pose.id === 'vehicle').foot, false)
})

test('actual per-row cadence classifies an 8fps remote without deepening near players', () => {
  const buffer = createAuthoritySnapshotBuffer({selfId: 'self'})
  buffer.receive(snapshot({tick: 0, players: [row('self', 0), row('near', 0), row('far', 0)]}), 0)
  for (let tick = 1; tick <= 12; tick++) {
    const players = [row('near', tick)]
    if (tick % 3 === 0) players.push(row('far', tick))
    buffer.receive(snapshot({tick, base: tick - 1, full: false, players}), tick * 50)
  }
  const actors = buffer.stats().actors
  const near = actors.find(actor => actor.id === 'near')
  const far = actors.find(actor => actor.id === 'far')
  assert.equal(near.tier, 'near')
  assert.equal(near.delayTicks, 3)
  assert.equal(far.tier, 'far')
  assert.equal(far.delayTicks, 11)
  assert.ok(far.delayTicks > near.delayTicks)
})

test('arrival jitter is measured per avatar against server-tick deltas and capped at two ticks', () => {
  const buffer = createAuthoritySnapshotBuffer({
    selfId: 'self',
    roster: {calm: {tier: 'near'}, noisy: {tier: 'near'}},
  })
  buffer.receive(snapshot({tick: 0, players: [row('self', 0), row('calm', 0), row('noisy', 0)]}), 0)
  for (let block = 0; block < 8; block++) {
    const baseTick = block * 4
    const baseAt = block * 200
    for (const [offset, arrival] of [[1, 100], [2, 110], [3, 200], [4, 200]]) {
      const tick = baseTick + offset
      const players = [row('noisy', tick)]
      if (offset === 4) players.push(row('calm', tick))
      buffer.receive(snapshot({tick, base: tick - 1, full: false, players}), baseAt + arrival)
    }
  }
  const actors = buffer.stats().actors
  const calm = actors.find(actor => actor.id === 'calm')
  const noisy = actors.find(actor => actor.id === 'noisy')
  assert.equal(calm.jitterMs, 0)
  assert.equal(calm.delayTicks, 3)
  assert.ok(noisy.jitterMs > 30, `noisy jitter should use its own arrivals: ${noisy.jitterMs}`)
  assert.ok(noisy.delayTicks > calm.delayTicks)
  assert.ok(noisy.delayTicks - calm.delayTicks <= 2)

  const capped = createAuthoritySnapshotBuffer({selfId: 'self', roster: {peer: {tier: 'near'}}})
  capped.receive(snapshot({tick: 0, players: [row('self', 0), row('peer', 0)]}), 0)
  for (let index = 1; index <= 32; index++) {
    const tick = index * 3
    const arrival = tick * 50 + (index % 2 ? 130 : 0)
    capped.receive(snapshot({tick, base: tick - 3, full: false, players: [row('peer', index)]}), arrival)
  }
  assert.equal(capped.stats().actors[0].jitterMs > 115, true)
  assert.equal(capped.stats().actors[0].delayTicks, 5)
})

test('roster updates can arrive with a decoded snapshot without changing the wire protocol', () => {
  let decodeCalls = 0
  const buffer = createAuthoritySnapshotBuffer({
    selfId: 'self',
    protocol: {decode(bytes) { decodeCalls++; return decodeSnapshot(bytes) }},
  })
  buffer.receive(snapshot({tick: 0, players: [row('self', 0), row('peer', 0)]}), 0)
  buffer.receive(
    snapshot({tick: 1, base: 0, full: false, players: [row('peer', 1)]}),
    50,
    new Map([['peer', {mode: 'vehicle', tier: 'near'}]]),
  )
  assert.equal(decodeCalls, 2)
  assert.equal(buffer.stats().actors[0].mode, 'vehicle')
  assert.equal(buffer.stats().actors[0].delayTicks, 5)
  assert.equal(buffer.sample(50, 0)[0].foot, false)
})

test('buffer exhaustion holds after bounded 120ms extrapolation and repeated idle draws are stable', () => {
  const buffer = createAuthoritySnapshotBuffer({selfId: 'self'})
  buffer.receive(snapshot({tick: 0, players: [row('self', 0), row('peer', 0)]}), 0)
  buffer.receive(snapshot({tick: 4, base: 0, full: false, players: [row('peer', 1)]}), 200)
  assert.equal(buffer.sample(200, 0)[0].x, 1)
  const bounded = buffer.sample(1000, 0)[0]
  assert.ok(Math.abs(bounded.x - 1.6) < 1e-9, `120ms of a 200ms segment: ${bounded.x}`)
  assert.ok(Math.abs(bounded.v - 0.8) < 1e-9)
  const head = buffer.stats().actors[0].playhead
  assert.deepEqual(buffer.sample(1000, 0)[0], bounded)
  assert.equal(buffer.stats().actors[0].playhead, head)
  assert.equal(buffer.sample(5000, 0)[0].x, bounded.x)
})

test('a long observation gap starts a fresh per-avatar history and stale frames do not rewind it', () => {
  const buffer = createAuthoritySnapshotBuffer({selfId: 'self'})
  buffer.receive(snapshot({tick: 0, players: [row('self', 0), row('peer', 0)]}), 0)
  buffer.receive(snapshot({tick: 4, base: 0, full: false, players: [row('peer', 1)]}), 200)
  buffer.sample(200, 0)
  buffer.receive(snapshot({tick: 30, base: 4, full: false, players: [row('peer', 100)]}), 1000)
  assert.equal(buffer.stats().actors[0].samples, 1)
  assert.equal(buffer.stats().actors[0].firstTick, 30)
  assert.equal(buffer.sample(1000, 0)[0].x, 100)
  const before = buffer.stats()
  assert.deepEqual(buffer.receive(snapshot({tick: 4, players: [row('self', 0), row('peer', -999)]}), 1100), {
    accepted: false,
    reason: 'stale_tick',
  })
  assert.equal(buffer.sample(1000, 0)[0].x, 100)
  assert.equal(buffer.stats().lastReceivedAt, before.lastReceivedAt)
})

test('local authoritative reconciliation cannot create or move a remote avatar', () => {
  const buffer = createAuthoritySnapshotBuffer({selfId: 'self'})
  buffer.receive(snapshot({tick: 0, players: [row('self', 0), row('peer', 4)]}), 0)
  const before = buffer.sample(0, 0)
  buffer.receive(snapshot({tick: 1, base: 0, full: false, players: [row('self', 500)]}), 50)
  assert.equal(buffer.self().x, 500)
  assert.deepEqual(buffer.sample(50, 0), before)
  assert.equal(buffer.sample(50, 0).some(pose => pose.id === 'self'), false)
})

test('snapshot codec rejects duplicate avatar IDs in player/player and player/removed pairs', () => {
  assert.throws(() => snapshot({tick: 0, players: [row('peer', 0), row('peer', 1)]}), /duplicate player id/)
  assert.throws(() => snapshot({tick: 0, players: [row('peer', 0)], removed: ['peer']}), /duplicate player id/)
})

test('normal playheads catch up and wait at no more than plus or minus ten percent', () => {
  function seeded(tier) {
    const buffer = createAuthoritySnapshotBuffer({selfId: 'self', roster: {peer: {tier}}})
    buffer.receive(snapshot({tick: 0, players: [row('self', 0), row('peer', 0)]}), 0)
    for (let tick = 1; tick <= 30; tick++) {
      buffer.receive(snapshot({tick, base: tick - 1, full: false, players: [row('peer', tick)]}), tick * 50)
    }
    return buffer
  }

  const catching = seeded('far')
  catching.sample(1500)
  assert.equal(catching.stats().actors[0].playhead, 19)
  catching.receive(
    snapshot({tick: 31, base: 30, full: false, players: [row('peer', 31)]}),
    1550,
    {peer: {tier: 'near'}},
  )
  catching.sample(1550)
  assert.ok(Math.abs(catching.stats().actors[0].playhead - 20.1) < 1e-9)

  const waiting = seeded('near')
  waiting.sample(1500)
  assert.equal(waiting.stats().actors[0].playhead, 27)
  waiting.receive(
    snapshot({tick: 31, base: 30, full: false, players: [row('peer', 31)]}),
    1550,
    {peer: {tier: 'far'}},
  )
  waiting.sample(1550)
  assert.ok(Math.abs(waiting.stats().actors[0].playhead - 27.9) < 1e-9)
})
