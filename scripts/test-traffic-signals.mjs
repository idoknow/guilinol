// IDOK-399 — unit tests for the single signal source (`web/src/traffic/signals.ts`).
// Run: npm run verify:signals
import assert from 'node:assert/strict'
import {existsSync, readFileSync} from 'node:fs'
import {test} from 'node:test'
import {gunzipSync} from 'node:zlib'
import {DEFAULT_ALL_RED_SEC, SIGNAL_DRIVER_RANK, SignalClock, SignalPlan} from '../web/src/traffic/signals.ts'
import {Traffic} from '../web/src/traffic/sim.ts'
import {laneColor, pedestrianColor, signalState, worldHour} from '../lib/traffic-core/signals.mjs'

// Reference cycle arithmetic including the 2s all-red clearance between conflicting phases.
function referencePhase(signal, lane, time) {
  const defaultAllRed = signal.phases.length > 1 ? DEFAULT_ALL_RED_SEC : 0
  const spans = signal.phases.map(p => {
    const ar = Math.max(0, p.allRed ?? defaultAllRed)
    return p.green + p.yellow + (p.green + p.yellow > 0 ? ar : 0)
  })
  const cycle = spans.reduce((sum, s) => sum + s, 0)
  let local = (time + signal.offset) % cycle
  if (local < 0) local += cycle
  for (let i = 0; i < signal.phases.length; i++) {
    const phase = signal.phases[i]
    const span = spans[i]
    if (local < span) {
      if (!phase.lanes.includes(lane)) return 'red'
      if (local < phase.green) return 'green'
      if (local < phase.green + phase.yellow) return 'yellow'
      return 'red'
    }
    local -= span
  }
  return 'red'
}

const synthetic = [
  {node: 1, group: 1, offset: 0, phases: [{lanes: [10, 11], green: 18, yellow: 3}, {lanes: [12], green: 18, yellow: 3}]},
  {node: 2, group: 2, offset: 22, phases: [{lanes: [20], green: 10, yellow: 2}, {lanes: [21], green: 14, yellow: 3}, {lanes: [22, 20], green: 6, yellow: 3}]},
  {node: 3, group: 3, offset: 7.5, phases: [{lanes: [30], green: 25, yellow: 4}]},
]
const worldGraph = 'public/world/roads/graph.json.gz'
const world = existsSync(worldGraph) ? JSON.parse(gunzipSync(readFileSync(worldGraph))).signals : []

test('SignalPlan.color matches the legacy sim arithmetic for every signal, lane and sampled second', () => {
  const signals = [...synthetic, ...world]
  const plan = new SignalPlan(signals)
  assert.equal(plan.size, signals.length)
  let checked = 0
  for (const signal of signals) {
    const lanes = new Set(signal.phases.flatMap(phase => phase.lanes))
    lanes.add(-1)
    // World hour 12 (IDOK-1161: minor junctions flash yellow 00:00–06:00 world time, epoch 0 is midnight).
    for (let time = 720; time < 980; time += 0.37) {
      for (const lane of lanes) {
        assert.equal(plan.color(signal.node, lane, time), referencePhase(signal, lane, time), `node ${signal.node} lane ${lane} t=${time}`)
        checked++
      }
    }
  }
  console.log({signals: signals.length, worldSignals: world.length, checked})
})

test('SignalPlan.state reports the serving phase, its colour (including 2s all-red clearance) and the time left', () => {
  const plan = new SignalPlan(synthetic)
  assert.deepEqual({...plan.state(1, 0)}, {phase: 0, color: 'green', remaining: 18, cycle: 46})
  assert.deepEqual({...plan.state(1, 19)}, {phase: 0, color: 'yellow', remaining: 2, cycle: 46})
  assert.deepEqual({...plan.state(1, 21.5)}, {phase: 0, color: 'red', remaining: 1.5, cycle: 46})
  assert.equal(plan.color(1, 10, 21.5), 'red', 'all-red clearance turns previous green phase red')
  assert.equal(plan.color(1, 12, 21.5), 'red', 'all-red clearance keeps next phase red until clearance completes')
  assert.deepEqual({...plan.state(1, 23)}, {phase: 1, color: 'green', remaining: 18, cycle: 46})
  assert.deepEqual({...plan.state(1, 46 * 5 + 42)}, {phase: 1, color: 'yellow', remaining: 2, cycle: 46})
  assert.deepEqual({...plan.state(1, -1)}, {phase: 1, color: 'red', remaining: 1, cycle: 46}, 'negative time wraps into trailing all-red')
  assert.equal(plan.state(99, 0), null)
  assert.equal(plan.color(99, 10, 0), null)
  const own = {phase: 0, color: 'green', remaining: 0, cycle: 0}
  assert.equal(plan.state(2, 0, own), own, 'caller-owned result object is filled and returned')
  assert.equal(plan.state(2, 0), plan.state(3, 0), 'default result is one shared scratch object: no allocation per lookup')
})

test('SignalPlan.add keeps the first programme of a node and ignores unusable ones', () => {
  const plan = new SignalPlan()
  assert.equal(plan.add(synthetic), 3)
  assert.equal(plan.add([{...synthetic[0], offset: 5}, {node: 7, group: 7, offset: 0, phases: []}, {node: 8, group: 8, offset: 0, phases: [{lanes: [1], green: 0, yellow: 0}]}]), 0)
  assert.equal(plan.spec(1).offset, 0)
  assert.deepEqual([...plan.nodeIds()], [1, 2, 3])
})

test('SignalClock takes time from the best-ranked driver that is ticking, never from two', () => {
  const clock = new SignalClock()
  const street = clock.driver(SIGNAL_DRIVER_RANK.street)
  const duty = clock.driver(SIGNAL_DRIVER_RANK.duty)
  const visual = clock.driver(SIGNAL_DRIVER_RANK.visual)
  const near = (expected, label) => assert.ok(Math.abs(clock.now - expected) < 1e-9, `${label}: clock ${clock.now} != ${expected}`)

  for (let frame = 0; frame < 60; frame++) { street.advance(1 / 60); duty.advance(1 / 60); visual.advance(1 / 60) }
  near(1, 'all three ticking → street only')

  for (let frame = 0; frame < 60; frame++) { duty.advance(1 / 60); visual.advance(1 / 60) }
  near(2, 'street gone → duty takes over on the very next frame')

  for (let frame = 0; frame < 60; frame++) visual.advance(1 / 60)
  near(3, 'no sim → visuals keep the clock alive')

  for (let frame = 0; frame < 60; frame++) { visual.advance(1 / 60); street.advance(1 / 60) }
  near(4 + 1 / 60, 'street back, called after the visual driver → at most one frame of overlap')

  assert.equal(street.advance(Number.NaN), true)
  assert.equal(street.advance(-1), true)
  near(4 + 1 / 60, 'bad dt never moves the clock')
})

test('Traffic reads lights at time + signalShift, so every sim can follow the one clock', () => {
  const nodes = [[0, 0], [40, 0], [130, 0], [40, 60]].map(([x, z], id) => ({id, x, y: 0, z}))
  const lanes = [[0, 1], [1, 2], [3, 1]].map(([from, to], id) => ({id, from, to, kind: 'motor', cls: 'primary', offset: 0, speedKmh: 36}))
  const signals = [{node: 1, group: 1, offset: 4, phases: [{lanes: [0], green: 18, yellow: 3}, {lanes: [2], green: 18, yellow: 3}]}]
  const plan = new SignalPlan(signals)
  const a = new Traffic({nodes, lanes, signals, walks: []}, () => .5, 0)
  const b = new Traffic({nodes, lanes, signals, walks: []}, () => .5, 0)
  const clock = new SignalClock()
  b.time = 85 // e.g. a duty sim that pre-rolled on its own
  for (let step = 0; step < 900; step++) {
    clock.now += .05
    a.time += .05; b.time += .05
    a.signalShift = clock.now - a.time
    b.signalShift = clock.now - b.time
    for (const lane of [0, 2]) {
      const expected = plan.color(1, lane, clock.now)
      assert.equal(a.getSignalPhase(lane, 1), expected)
      assert.equal(b.getSignalPhase(lane, 1), expected)
      assert.equal(a.phase({id: lane, to: 1}), expected)
      assert.equal(b.green({id: lane, to: 1}), expected === 'green')
    }
  }
  const bare = new Traffic({nodes, lanes, signals, walks: []}, () => .5, 0)
  bare.time = 30
  assert.equal(bare.signalShift, 0)
  assert.equal(bare.phase({id: 0, to: 1}), referencePhase(signals[0], 0, 30), 'a sim nobody syncs behaves exactly as before')
  assert.equal(bare.phase({id: 0, to: 1}, 0), 'green', 'explicit time is used as given')
  assert.equal(bare.phase({id: 1, to: 2}), 'green', 'no signal at the node → green')
  assert.equal(bare.getSignalPhase(1, 2), null)
})

// IDOK-1161 — rules doc §2: arrows, green flash, pedestrian three states, night flash, world clock.
const junction = {
  node: 9, group: 9, offset: 0, cycle: 90, nightFlash: true, v: 'test',
  free: [99],
  phases: [
    {kind: 'main', lanes: [1, 2], green: 40, yellow: 3, allRed: 2, flash: 3, ped: [0], pedClear: 8},
    {kind: 'left', lanes: [3], green: 15, yellow: 3, allRed: 2, flash: 3},
    {kind: 'main', lanes: [4], green: 20, yellow: 3, allRed: 2, flash: 3, ped: [1], pedClear: 6},
  ],
  heads: [{type: 'round', approach: 0, lanes: [1, 2]}, {type: 'left', approach: 0, lanes: [3]}, {type: 'round', approach: 1, lanes: [4]}, {type: 'ped', crosswalk: 0}, {type: 'ped', crosswalk: 1}],
  crosswalks: [{a: [0, 0], b: [0, 10]}, {a: [0, 0], b: [10, 0]}],
}
const NOON = Date.UTC(2026, 0, 1) + 12 * 60_000

test('signalState: green flash, yellow, all red, arrows and pedestrian red flash follow the programme', () => {
  const at = t => signalState(junction, NOON + t * 1000)
  assert.equal(worldHour(NOON / 1000), 12)
  assert.deepEqual(at(10).heads.map(h => h.color), ['green', 'red', 'red', 'green', 'red'])
  assert.equal(at(10).heads[0].remaining, 27) // green until the flash at 37 s
  assert.equal(at(33).heads[3].color, 'redFlash') // 40 - 8 = 32 s: pedestrians clear
  assert.equal(at(38).heads[0].color, 'greenFlash')
  assert.equal(at(38).stage, 'flash')
  assert.equal(at(41).heads[0].color, 'yellow')
  assert.equal(at(44).stage, 'allRed')
  assert.equal(at(44).heads[0].color, 'red')
  assert.deepEqual(at(50).heads.map(h => h.color), ['red', 'green', 'red', 'red', 'red']) // protected left: no pedestrians
  assert.equal(at(66).heads[2].color, 'green')
  assert.equal(at(66).heads[4].color, 'green')
  assert.equal(laneColor(junction, 1, NOON / 1000 + 38), 'green') // vehicles treat the flash as green
  assert.equal(laneColor(junction, 99, NOON / 1000 + 50), 'green') // inside the box: always free
  assert.equal(pedestrianColor(junction, 0, 1, NOON / 1000 + 10), 'green')
  assert.equal(pedestrianColor(junction, 0, -1, NOON / 1000 + 33), 'flash')
  assert.equal(pedestrianColor(junction, 1, 0, NOON / 1000 + 10), 'red')
  assert.equal(pedestrianColor(junction, 1, 1, NOON / 1000 + 10), null) // diagonal: no crosswalk that way
  // Remaining seconds count down to the next change and wrap across the cycle.
  assert.equal(at(85).heads[0].remaining, 5)
})

test('signalState: minor junctions flash yellow at night and vehicles fall back to give-way', () => {
  const night = signalState(junction, Date.UTC(2026, 0, 1) + 2 * 60_000)
  assert.equal(night.night, true)
  assert.deepEqual(night.heads.map(h => h.color), ['yellowFlash', 'yellowFlash', 'yellowFlash', 'off', 'off'])
  assert.equal(Math.round(night.remaining), 4 * 60) // until world 06:00 (1 world hour = 60 s)
  assert.equal(laneColor(junction, 4, (Date.UTC(2026, 0, 1) + 2 * 60_000) / 1000), 'green')
  const major = {...junction, nightFlash: undefined}
  assert.equal(signalState(major, Date.UTC(2026, 0, 1) + 2 * 60_000).night, false)
})

test('SignalClock with a world-time source reads it in every mode; drivers no longer move it', () => {
  const clock = new SignalClock()
  let world = 1_800_000_000
  clock.source = () => world
  const driver = clock.driver(SIGNAL_DRIVER_RANK.street)
  driver.advance(5)
  assert.equal(clock.now, 1_800_000_000)
  world += 12.5
  assert.equal(clock.now, 1_800_000_012.5)
  const plan = new SignalPlan([junction])
  assert.equal(plan.color(9, 1, clock.now), laneColor(junction, 1, world))
  assert.equal(plan.heads(9, clock.now)?.version, 'test')
})

test('admin snapshot and restarts: phases are a pure function of world time, so a restart never jumps a phase', async () => {
  const {trafficSignalsSnapshot} = await import('../server/traffic-admin.mjs')
  const data = JSON.parse(readFileSync(new URL('../lib/signal-plans.json', import.meta.url)))
  const now = Date.UTC(2026, 11, 7, 7, 30, 12, 345)
  const before = trafficSignalsSnapshot(data, now)
  // "Restart": a fresh parse of the same file, a fresh evaluator, the same instant.
  const after = trafficSignalsSnapshot(JSON.parse(JSON.stringify(data)), now)
  assert.deepEqual(after, before)
  assert.equal(before.junctions.length, data.plans.length)
  for (const junction of before.junctions) {
    assert.ok(junction.remaining > 0 && junction.remaining <= junction.cycle, `${junction.group} remaining ${junction.remaining}`)
    // Just before the next change the stage is the same; just after it differs (or the phase moved on).
    const pre = trafficSignalsSnapshot({...data, plans: [data.plans.find(plan => plan.group === junction.group)]}, junction.nextChangeAt - 60).junctions[0]
    const post = trafficSignalsSnapshot({...data, plans: [data.plans.find(plan => plan.group === junction.group)]}, junction.nextChangeAt + 60).junctions[0]
    assert.equal(pre.stage, junction.stage)
    assert.ok(post.stage !== junction.stage || post.phase !== junction.phase, `${junction.group}: changes at nextChangeAt`)
  }
})
