// IDOK-853 / IDOK-1165：客户端画出来的公交车只跟着权威车队插值（权威车队在车辆核心上已经跟车、等灯、让行），
// 不再给本机车流让路、也不会穿过去；车灯来自权威状态。
//   node --import tsx --test scripts/test-bus-follow.mjs
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {test} from 'node:test'
import {createBusFleet, BUS_MOTION} from '../lib/bus-fleet.mjs'
import {BusRoutePolyline} from '../web/src/bus/polyline.ts'
import {createRouteFleet} from '../web/src/bus/schedule.ts'
import {createFollowState, followAuthority} from '../web/src/bus/follow.ts'

const dataset = JSON.parse(readFileSync(new URL('../web/src/bus/routes-data.json', import.meta.url)))
const signals = JSON.parse(readFileSync(new URL('../lib/signal-plans.json', import.meta.url)))
const T0 = 1_764_800_000
const DT = 1 / 30

function setup(routeId) {
  const fleet = createBusFleet(dataset, signals, T0)
  const route = dataset.routes.find(r => r.id === routeId)
  const agents = createRouteFleet(new BusRoutePolyline(route), T0)
  const first = fleet.buses.findIndex(b => b.line.id === routeId)
  return {fleet, agents, first}
}

const view = bus => ({index: bus.index, s: bus.s, v: bus.v, motion: BUS_MOTION[bus.motion], doorPhase: bus.doorPhase, door: bus.door, stop: bus.stop, next: bus.next, lateSec: bus.lateSec, at: 0})

test('the drawn bus stays on the authority position (no local lag, no pass-through)', () => {
  const {fleet, agents, first} = setup('11')
  const agent = agents[0], bus = fleet.buses[first], state = createFollowState()
  agent.coasting = true
  let worst = 0
  for (let t = 0; t < 180; t += DT) {
    fleet.step(DT, T0 + t)
    followAuthority(agent, view(bus), DT, 0, state)
    if (t > 3) worst = Math.max(worst, Math.abs(agent.polyline.signedDist(agent.s, bus.s)))
  }
  assert.ok(worst < 3, `max distance to authority ${worst.toFixed(2)} m`)
})

test('indicator and brake light come from the authority (vehicle core)', () => {
  const {fleet, agents, first} = setup('2')
  const agent = agents[0], bus = fleet.buses[first], state = createFollowState()
  agent.coasting = true
  fleet.step(DT, T0)
  for (const [indicator, signal] of [['left', -1], ['right', 1], ['none', 0]]) {
    followAuthority(agent, {...view(bus), stop: -1, doorPhase: 'closed', indicator, brake: true}, DT, 0, state)
    if (indicator !== 'none') assert.equal(agent.turnSignal, signal, indicator)
    assert.equal(agent.brakeLight, true)
  }
})

test('doors open only once the drawn bus has reached the stop, and it stops exactly there', () => {
  const {fleet, agents, first} = setup('2')
  const agent = agents[0], bus = fleet.buses[first], state = createFollowState()
  agent.coasting = true
  let sawOpen = false
  for (let t = 0; t < 400 && !sawOpen; t += DT) {
    fleet.step(DT, T0 + t)
    followAuthority(agent, view(bus), DT, 0, state)
    if (agent.frontDoorOpen > 0) {
      sawOpen = true
      assert.equal(agent.atStopIndex, bus.stop)
      assert.ok(Math.abs(agent.polyline.signedDist(agent.s, agent.polyline.route.stops[bus.stop].s)) < 0.01)
      assert.equal(agent.speed, 0)
    }
  }
  assert.ok(sawOpen, 'bus reached a stop and opened its doors')
})

test('follower tracks a server feed with extrapolation and no jitter', () => {
  const {fleet, agents, first} = setup('1')
  const agent = agents[0], bus = fleet.buses[first], state = createFollowState()
  agent.coasting = true
  let feed = null, worst = 0, back = 0
  for (let t = 0; t < 120; t += DT) {
    fleet.step(DT, T0 + t)
    const nowMs = (T0 + t) * 1000
    // 服务端 0.5 s 推一次、带 150 ms 网络延迟
    if (!feed || Math.round(t / DT) % 15 === 0) feed = {...view(bus), at: nowMs - 150}
    const before = agent.s
    followAuthority(agent, feed, DT, nowMs, state)
    const moved = agent.polyline.signedDist(before, agent.s)
    if (t > 0.1 && moved < -1e-6) back++
    if (t > 5) worst = Math.max(worst, Math.abs(agent.polyline.signedDist(agent.s, bus.s)))
  }
  assert.equal(back, 0, 'never rolls backwards')
  assert.ok(worst < 12, `max distance to authority ${worst.toFixed(2)} m`)
})

test('at 2 FPS the drawn bus still reaches the stop while the doors are open', () => {
  const {fleet, agents, first} = setup('2')
  const agent = agents[0], bus = fleet.buses[first], state = createFollowState()
  agent.coasting = true
  let opened = 0, dwells = 0, was = false
  for (let t = 0; t < 900; t += 0.5) {
    fleet.step(0.25, T0 + t); fleet.step(0.25, T0 + t + 0.25)
    followAuthority(agent, {...view(bus), at: (T0 + t) * 1000}, 0.5, (T0 + t) * 1000, state)
    const dwelling = bus.mode === 'dwell' && bus.doorPhase === 'open'
    if (dwelling && !was) dwells++
    if (dwelling && agent.frontDoorOpen > 0.45) opened++
    was = dwelling
  }
  assert.ok(dwells >= 3 && opened >= dwells * 4, `${opened} open frames over ${dwells} stops`)
})
