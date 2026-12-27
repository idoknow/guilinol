// IDOK-853：全线跑车测试。每条线、每辆车用真实线路数据和真实路口配时模拟几个小时，
// 检查没有一辆车卡死、每个站都停过、发车间隔没有挤成一团。
//   node --test scripts/test-bus-fleet.mjs            （默认模拟 3 小时）
//   BUS_FLEET_HOURS=12 node --test scripts/test-bus-fleet.mjs
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {test} from 'node:test'
import {BUS_FLEET, createBusFleet, decodeBus, encodeBus, fleetKey, loopSec} from '../lib/bus-fleet.mjs'

const dataset = JSON.parse(readFileSync(new URL('../web/src/bus/routes-data.json', import.meta.url)))
const signals = JSON.parse(readFileSync(new URL('../lib/signal-plans.json', import.meta.url)))
const HOURS = Number(process.env.BUS_FLEET_HOURS || 3)
const DT = BUS_FLEET.tickSec
const T0 = 1_764_800_000
// A bus queued behind another one at a red light waits up to one red period (IDOK-1161: cycles 60–120 s).
const LONGEST_RED = Math.max(...signals.plans.flatMap(plan => plan.phases.map(phase => plan.cycle - phase.green - phase.yellow)))
const STILL_LIMIT = Math.max(60, LONGEST_RED + 15)
// Lateness allowance grows by how much longer the longest red is than the old 46 s cycle's (timetables are retuned in IDOK-1165).
const LATE_LIMIT = 420 + Math.max(0, LONGEST_RED - 25)

/** 跑 seconds 秒，记录每辆车最长的「非红灯、非停站」静止时长、停过的站、晚点。 */
function run(fleet, seconds, ctxAt = () => ({})) {
  const report = new Map(fleet.buses.map(bus => [bus, {maxStill: 0, still: 0, lastS: bus.s, stops: new Set(), maxLate: 0, minLate: 0, dist: 0}]))
  for (let t = 0; t < seconds; t += DT) {
    const at = T0 + t
    fleet.step(DT, at, ctxAt(at))
    for (const bus of fleet.buses) {
      const r = report.get(bus)
      const moved = ((bus.s - r.lastS) % bus.line.total + bus.line.total) % bus.line.total
      r.dist += moved > bus.line.total / 2 ? 0 : moved
      r.lastS = bus.s
      if (bus.mode === 'dwell') r.stops.add(bus.stop)
      const waiting = bus.mode === 'run' && bus.v < 0.05 && bus.motion !== 3
      r.still = waiting ? r.still + DT : 0
      r.maxStill = Math.max(r.maxStill, r.still)
      if (t > 1800) { r.maxLate = Math.max(r.maxLate, bus.lateSec); r.minLate = Math.min(r.minLate, bus.lateSec) }
    }
  }
  return report
}

test('every bus approach has a signal plan with a green phase for its lane', () => {
  const plans = new Map(signals.plans.flatMap(plan => plan.nodes.map(node => [node, plan])))
  const served = (plan, lane) => plan?.free?.includes(lane) || plan?.phases.some(phase => phase.green > 0 && phase.lanes.includes(lane))
  const bad = dataset.routes.flatMap(route => route.signals
    .filter(sig => !served(plans.get(sig.node), sig.laneId))
    .map(sig => `${route.id}: node ${sig.node} lane ${sig.laneId}`))
  assert.deepEqual(bad, [], 'rerun scripts/export-signal-plans.mjs')
})

test('fleet sizes: every line runs 3× the old fleet, headway ≤ 7.5 min', () => {
  for (const route of dataset.routes) {
    assert.ok(route.busCount >= 9, `${route.code} ${route.busCount} buses`)
    assert.ok(route.headwaySec <= 450, `${route.code} headway ${route.headwaySec}s`)
  }
  assert.equal(signals.plans.flatMap(plan => plan.nodes).length > 80, true)
})

test(`all lines, ${HOURS} h: no bus stalls, every stop served, timetable holds`, () => {
  const fleet = createBusFleet(dataset, signals, T0)
  assert.equal(fleet.buses.length, dataset.routes.reduce((n, r) => n + r.busCount, 0))
  const report = run(fleet, HOURS * 3600)
  const problems = []
  for (const line of fleet.lines) {
    const buses = fleet.buses.filter(bus => bus.line === line)
    const served = new Set(buses.flatMap(bus => [...report.get(bus).stops]))
    if (served.size !== line.stops.length) problems.push(`${line.code}: served ${served.size}/${line.stops.length} stops`)
    for (const bus of buses) {
      const r = report.get(bus)
      if (r.maxStill > STILL_LIMIT) problems.push(`${bus.id}: stood still ${r.maxStill.toFixed(0)} s outside stops/lights`)
      if (r.maxLate > LATE_LIMIT || r.minLate < -LATE_LIMIT) problems.push(`${bus.id}: lateness ${r.minLate.toFixed(0)}..${r.maxLate.toFixed(0)} s`)
      const expected = (line.total / loopSec(line)) * HOURS * 3600
      if (r.dist < expected * 0.85) problems.push(`${bus.id}: drove ${(r.dist / 1000).toFixed(1)} km, timetable ${(expected / 1000).toFixed(1)} km`)
    }
  }
  console.log(`[bus-fleet] ${fleet.buses.length} buses × ${HOURS} h: ghosts ${fleet.stats.ghosts}, watchdog ${fleet.stats.watchdog}, resyncs ${fleet.stats.resyncs}`)
  assert.deepEqual(problems, [])
  assert.equal(fleet.stats.watchdog, 0, 'watchdog should never be needed without players')
  assert.equal(fleet.stats.resyncs, 0)
})

test('a player standing in front of a bus holds it a few seconds, never forever', () => {
  const fleet = createBusFleet(dataset, signals, T0)
  const bus = fleet.buses.find(b => b.mode === 'run' && b.line.id === '11')
  // 站在车头前路中间不走的玩家；车绕过去（穿过去）以后又跑到它前面站着（最坏情况）
  const players = [{x: 0, z: 0}]
  const standAhead = () => { players[0].x = bus.x + bus.ux * 25; players[0].z = bus.z + bus.uz * 25 }
  standAhead()
  let held = 0, maxHeld = 0, start = bus.s, travelled = 0, last = bus.s, ghosting = false
  for (let t = 0; t < 300; t += DT) {
    fleet.step(DT, T0 + t, {players})
    held = bus.motion === 5 && bus.v < 0.05 ? held + DT : 0
    maxHeld = Math.max(maxHeld, held)
    travelled += ((bus.s - last) % bus.line.total + bus.line.total) % bus.line.total; last = bus.s
    if (bus.ghostM > 0) ghosting = true
    else if (ghosting) { ghosting = false; standAhead() }
  }
  assert.ok(maxHeld > 3, `bus should stop for the player (held ${maxHeld.toFixed(1)} s)`)
  assert.ok(maxHeld <= BUS_FLEET.playerWaitSec + 1, `held ${maxHeld.toFixed(1)} s`)
  assert.ok(travelled > 300, `bus kept going (${travelled.toFixed(0)} m from ${start.toFixed(0)})`)
})

test('boarding hold keeps the doors open, capped', () => {
  const fleet = createBusFleet(dataset, signals, T0)
  let bus = null, open = 0, t = 0
  for (; t < 600 && !bus; t += DT) {
    fleet.step(DT, T0 + t)
    bus = fleet.buses.find(b => b.doorPhase === 'open') ?? null
  }
  assert.ok(bus)
  const t0 = T0 + t
  let left = false
  for (let t = 0; t < 60; t += DT) {
    fleet.step(DT, t0 + t, {hold: b => b === bus})
    if (bus.mode === 'dwell' && bus.door > 0.5) open += DT
    // 车可能在 60 s 内又到下一站再次停站：只要求它确实 capped 离开过，不看最后一帧的模式。
    if (bus.mode === 'run') left = true
  }
  assert.ok(open > BUS_FLEET.dwellMinSec + 5, `door open ${open.toFixed(1)} s`)
  assert.ok(left, 'hold is capped, bus left')
})

test('wire encoding round-trips', () => {
  const fleet = createBusFleet(dataset, signals, T0)
  fleet.step(DT, T0)
  for (const bus of fleet.buses.slice(0, 20)) {
    const d = decodeBus(JSON.parse(JSON.stringify(encodeBus(bus))))
    assert.equal(d.index, bus.index)
    assert.ok(Math.abs(d.s - bus.s) < 0.06)
    assert.equal(d.next, bus.next)
  }
  assert.equal(decodeBus(['x']), null)
  assert.equal(typeof fleetKey(dataset), 'string')
})

// 核心车队进站：广播的线路弧长 s 平滑前进（不按投影忽快忽慢），到站时不跳（车身中点停在站点上，
// 不再停在站前 6–12 m、到站一刻 s 往前跳，客户端画的车停了又往前蹭）。
test('core bus: broadcast s advances smoothly and does not jump when it docks', () => {
  const nodes = [
    {id: 1, x: -300, z: 0},
    {id: 2, x: 300, z: 0},
  ]
  const lanes = [
    {id: 10, from: 1, to: 2, offset: 1.5, width: 3.2, kind: 'motor', limit: 40},
    {id: 11, from: 2, to: 1, offset: 1.5, width: 3.2, kind: 'motor', limit: 40},
  ]
  const stop = {index: 0, stopId: 0, name: 'S', s: 400, x: 110, z: 1.5, poleX: 112, poleZ: 3.5, yaw: 0}
  const route = {
    id: 't',
    code: 'T',
    name: 'T',
    headwaySec: 600,
    busCount: 1,
    cruiseSpeedMs: 10,
    totalLength: 1166,
    signals: [],
    points: [-290, 0, 1.5, 290, 0, 1.5, 290, 0, -1.5, -290, 0, -1.5],
    stops: [stop],
  }
  const fleet = createBusFleet({routes: [route]}, [], T0, {network: {nodes, lanes}})
  const bus = fleet.buses[0]
  assert.ok(bus.vehicle, 'bus on the core')
  fleet.step(0.1, T0, {}) // first tick: s snaps from the timetable to where the core put the bus
  let prev = bus.s,
    worst = 0,
    back = 0,
    docked = null
  for (let t = 0.1; t < 120 && docked == null; t += 0.1) {
    fleet.step(0.1, T0 + t, {})
    let moved = (bus.s - prev + 1166) % 1166
    if (moved > 583) moved -= 1166
    back = Math.min(back, moved)
    if (bus.mode === 'dwell') docked = {s: bus.s, jump: moved}
    else worst = Math.max(worst, moved - bus.v * 0.1)
    prev = bus.s
  }
  assert.ok(docked, 'bus docked')
  assert.ok(docked.jump < 1.5, `s jumped ${docked.jump.toFixed(2)} m on arrival`)
  assert.ok(Math.abs(docked.s - stop.s) < 2, `bus centre ${(docked.s - stop.s).toFixed(1)} m from the stop`)
  assert.ok(worst < 1, `s ran ${worst.toFixed(2)} m ahead of the bus speed in one tick`)
  assert.ok(back > -0.05, `s went back ${back.toFixed(2)} m`)
})
