// IDOK-1165：叫来的出租车由车辆核心驾驶（web/src/taxi-ride/core-drive.ts）。
//   node --import tsx --test scripts/test-taxi-core.mjs
import assert from 'node:assert/strict'
import {test} from 'node:test'
import {createVehicleSim, VEHICLE_RULES} from '../lib/traffic-core/vehicles.mjs'
import {parkCoreTaxi, summonCoreTaxi} from '../web/src/taxi-ride/core-drive.ts'
import {crossroads} from './lib/crossroads-fixture.mjs'

const DT = 0.05
function setup() {
  const world = crossroads({lanes: 2})
  const sim = createVehicleSim(world.net, {seed: 3, signalColor: () => 'green'})
  const core = {sim, addGuest: o => sim.spawn({...o, style: 1}), removeGuest: v => sim.remove(v)}
  const run = (sec, each) => {
    for (let t = 0; t < sec; t += DT) {
      sim.step(DT, {time: sim.time + DT})
      each?.()
    }
  }
  return {world, sim, core, run}
}

test('pick-up asked for next to the junction moves to a legal kerb spot (art. 63) and the taxi docks there', () => {
  const {world, sim, core, run} = setup()
  const lane = world.net.lanes.get(world.in('W', 1))
  // Asked for 10 m before the stop line: illegal (< 30 m from the junction).
  const s = lane.stopS - 10
  const taxi = summonCoreTaxi(lane.ax + lane.dx * s, lane.az + lane.dz * s, lane.dx, lane.dz, 95, core)
  assert.ok(taxi, 'taxi on the core')
  const kerb = taxi.vehicle.pullOver.lane
  const at = taxi.vehicle.pullOver.s
  assert.ok(sim.stopAllowed(kerb, at), 'legal stop')
  assert.ok(kerb.stopS - at >= VEHICLE_RULES.noStopRadius, `stop ${(kerb.stopS - at).toFixed(1)} m before the line`)
  let rightLit = 0
  run(40, () => {
    if (taxi.vehicle.indicator === 'right') rightLit += DT
  })
  assert.ok(taxi.parked(), 'parked at the stop')
  assert.ok(Math.hypot(taxi.vehicle.x - taxi.stop.x, taxi.vehicle.z - taxi.stop.z) < 1.5, 'at the kerb point')
  assert.ok(rightLit >= 1.5, `right indicator ${rightLit.toFixed(1)} s`)
})

test('after drop-off the taxi signals left, pulls out and drives away', () => {
  const {world, core, run} = setup()
  const lane = world.net.lanes.get(world.in('W', 1))
  const taxi = parkCoreTaxi(lane.ax + lane.dx * 80, lane.az + lane.dz * 80, lane.dx, lane.dz, core)
  assert.ok(taxi)
  run(1)
  assert.ok(taxi.parked())
  taxi.depart()
  let left = 0
  run(25, () => {
    if (taxi.vehicle.indicator === 'left') left += DT
  })
  assert.ok(left >= 1.5, `left indicator ${left.toFixed(1)} s`)
  assert.ok(taxi.away() > 60, `drove ${taxi.away().toFixed(0)} m away`)
})
