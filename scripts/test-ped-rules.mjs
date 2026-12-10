// IDOK-1163：行人与非机动车核心场景测试（规则表第 4 节）。纯 node，构造小路网。
//   node scripts/test-ped-rules.mjs
// 十字路口夹具和车辆核心测试共用（scripts/lib/crossroads-fixture.mjs）：中心 (0,0)，x 东 z 南，四条 200 m 进口道，
// 每个进口道外侧 6 m 有一条人行横道。
import assert from 'node:assert/strict'
import {buildCrossings, kerbPoint, segment} from '../lib/traffic-core/ped-network.mjs'
import {createPedSim, PED_RULES} from '../lib/traffic-core/pedestrians.mjs'
import {createVehicleSim} from '../lib/traffic-core/vehicles.mjs'
import {crossroads} from './lib/crossroads-fixture.mjs'

const DT = 0.05
let failed = 0

/** Crosswalk arm order in the fixture. */
const ARM_INDEX = {W: 0, E: 1, N: 2, S: 3}

function setup(opts = {}) {
  const world = crossroads(opts)
  const crossings = buildCrossings([world.junction])
  const crossing = arm => crossings.find(c => c.halves.some(h => h.index === ARM_INDEX[arm]))
  const lights = {ped: {W: 'green', E: 'green', N: 'green', S: 'green'}, ew: 'green', ns: 'red'}
  const pedColor = cr => {
    const arm = Object.keys(ARM_INDEX).find(a => ARM_INDEX[a] === cr.halves[0].index)
    return lights.ped[arm]
  }
  const signalColor = (_node, lane) => (world.axisOf.has(lane) ? lights[world.axisOf.get(lane)] : 'green')
  const peds = createPedSim({net: world.net, pedColor, signalColor, seed: 5})
  const cars = createVehicleSim(world.net, {seed: 7, signalColor})
  const trace = []
  let minPair = Infinity
  let carHits = 0
  const run = (seconds, each) => {
    for (let t = 0; t < seconds; t += DT) {
      const time = peds.time + DT
      peds.step(DT, {time, vehicles: cars.vehicles})
      const input = peds.vehicleInputs()
      cars.step(DT, {time, peds: input.peds, obstacles: input.obstacles})
      // Like a host: arrived walkers and riders leave (they keep blocking until removed).
      for (const a of [...peds.peds, ...peds.bikes]) if (a.done) peds.remove(a)
      const agents = [...peds.peds, ...peds.bikes].filter(a => !a.done)
      for (let i = 0; i < agents.length; i++)
        for (let j = i + 1; j < agents.length; j++) {
          const a = agents[i],
            b = agents[j]
          minPair = Math.min(minPair, Math.hypot(a.x - b.x, a.z - b.z) - a.r - b.r)
        }
      for (const a of agents)
        for (const v of cars.vehicles) {
          const rx = a.x - v.x,
            rz = a.z - v.z
          if (Math.abs(rx * v.hx + rz * v.hz) < v.length / 2 && Math.abs(-rx * v.hz + rz * v.hx) < v.width / 2)
            carHits++
        }
      each?.(time)
    }
  }
  return {
    world,
    crossings,
    crossing,
    lights,
    peds,
    cars,
    run,
    trace,
    get minPair() {
      return minPair
    },
    get carHits() {
      return carHits
    },
  }
}

/** Sidewalk tail → crossing (from end `from`) → sidewalk tail. */
function crossRoute(cr, from = 0, tail = 6) {
  const [ax, az] = kerbPoint(cr, from)
  const [bx, bz] = kerbPoint(cr, 1 - from)
  const ux = (bx - ax) / Math.hypot(bx - ax, bz - az),
    uz = (bz - az) / Math.hypot(bx - ax, bz - az)
  return [
    segment(ax - ux * tail, az - uz * tail, ax, az, 'walk'),
    segment(ax, az, bx, bz, 'cross', 4, cr),
    segment(bx, bz, bx + ux * tail, bz + uz * tail, 'walk'),
  ]
}

/** Signed position along a crossing (0 = end a, len = end b). */
const along = (cr, p) => (p.x - cr.ax) * cr.dx + (p.z - cr.az) * cr.dz

function scenario(name, fn) {
  try {
    fn()
    console.log(`  ✓ ${name}`)
  } catch (error) {
    failed++
    console.log(`  ✗ ${name}`)
    console.log(`    ${error.message.split('\n').join('\n    ')}`)
  }
}

console.log('行人与非机动车场景（规则表第 4 节）')

scenario('横道拆成中央分隔两半时合成一条过街', () => {
  // Two halves of one crossing, 6 m gap over a median, plus a lone crossing elsewhere.
  const crossings = buildCrossings([
    {
      id: 9,
      r: 3,
      signal: 9,
      crosswalks: [
        {a: [0, -10], b: [0, -3], inferred: true},
        {a: [0, 3], b: [0, 10], inferred: true},
        {a: [20, -5], b: [27, -5]},
      ],
    },
  ])
  assert.equal(crossings.length, 2)
  const joined = crossings.find(c => c.halves.length === 2)
  assert.ok(joined && Math.abs(joined.len - 20) < 1e-6, `joined length 20 m (${joined?.len})`)
  assert.equal(joined.inferred, true)
})

scenario('红灯、红闪时不上横道，绿灯才走', () => {
  const S = setup()
  const cr = S.crossing('W')
  S.lights.ped.W = 'red'
  const p = S.peds.spawnPed({path: crossRoute(cr), s: 1})
  S.run(12)
  assert.equal(p.seg, 0, 'still on the sidewalk')
  assert.ok(p.state === 'wait' && p.v < 0.05, `waiting at the kerb (${p.state}, ${p.v.toFixed(2)})`)
  assert.ok(along(cr, p) < 0.1, `not on the crossing (${along(cr, p).toFixed(2)} m)`)
  S.lights.ped.W = 'redFlash'
  S.run(4)
  assert.equal(p.seg, 0, 'red flash: does not step out')
  S.lights.ped.W = 'green'
  S.run(20)
  assert.ok(p.done, 'crossed on green')
  assert.equal(S.peds.stats.redWalk, 0)
  assert.equal(S.peds.stats.crossings, 1)
})

scenario('红闪时已在横道上的人加快走完', () => {
  const S = setup()
  const cr = S.crossing('W')
  const p = S.peds.spawnPed({path: crossRoute(cr), s: 4, speed: 1.3})
  let flashAt = null,
    speedInFlash = 0
  S.run(20, () => {
    if (flashAt == null && p.seg === 1 && p.s > 2) {
      S.lights.ped.W = 'redFlash'
      flashAt = p.s
    }
    if (flashAt != null && p.seg === 1) speedInFlash = Math.max(speedInFlash, p.v)
    if (flashAt != null && p.seg === 2) S.lights.ped.W = 'red'
  })
  assert.ok(flashAt != null, 'was on the crossing when it flashed')
  assert.ok(p.done, 'finished the crossing')
  assert.ok(speedInFlash >= PED_RULES.hurry - 1e-6, `hurried to ${PED_RULES.hurry} m/s (${speedInFlash.toFixed(2)})`)
  assert.ok(S.peds.stats.hurried >= 1)
  assert.equal(S.peds.stats.redWalk, 0, 'entering on green is no violation')
})

scenario('转弯车让过街行人（车辆核心与行人核心统一判定）', () => {
  const S = setup()
  S.lights.ns = 'green'
  S.lights.ew = 'red'
  // Northbound car turning right (east) over the E crosswalk; pedestrian crossing E from north to south.
  const cr = S.crossing('E')
  const from = cr.az < cr.bz ? 0 : 1
  const p = S.peds.spawnPed({path: crossRoute(cr, from), s: 5.5, speed: 1.2})
  const car = S.cars.spawn({lane: S.world.in('S'), s: 150, v: 10, goal: S.world.out('E')})
  let carWaited = false
  S.run(30, () => {
    if (car.v < 0.3 && car.intent === 'crosswalk') carWaited = true
  })
  assert.ok(p.done, 'pedestrian crossed')
  assert.ok(carWaited, 'car stopped for the pedestrian on the crosswalk')
  assert.equal(S.carHits, 0, 'no body overlap')
  assert.equal(S.cars.stats.crosswalk, 0)
  // A car already too close to stop: the pedestrian waits at the kerb instead.
  const T = setup()
  T.lights.ns = 'green'
  T.lights.ew = 'red'
  const cr2 = T.crossing('E')
  const fast = T.cars.spawn({lane: T.world.in('S'), s: 188, v: 7, goal: T.world.out('E')})
  void fast
  const q = T.peds.spawnPed({path: crossRoute(cr2, cr2.az < cr2.bz ? 0 : 1, 1.5), s: 1.3, speed: 1.5})
  let waited = false
  T.run(15, () => {
    if (q.seg === 0 && q.state === 'wait') waited = true
  })
  assert.ok(waited, 'pedestrian waited for the committed car')
  assert.ok(q.done, 'and crossed afterwards')
  assert.equal(T.carHits, 0, 'no body overlap')
})

scenario('迎面行人互相避让，不穿模', () => {
  const S = setup()
  const a = segment(-60, 30, -20, 30, 'walk', 2.6)
  const b = segment(-20, 30, -60, 30, 'walk', 2.6)
  const walkers = []
  for (let i = 0; i < 6; i++) {
    walkers.push(S.peds.spawnPed({path: [a], s: i * 1.6, lat: 0}))
    walkers.push(S.peds.spawnPed({path: [b], s: i * 1.6, lat: 0}))
  }
  assert.ok(walkers.every(Boolean), 'spawned 12 walkers')
  S.run(60)
  assert.ok(
    walkers.every(w => w.done),
    `all arrived (${walkers.filter(w => !w.done).length} left)`,
  )
  assert.ok(S.minPair > -1e-6, `never overlapped (closest gap ${S.minPair.toFixed(3)} m)`)
})

scenario('窄处排队通过', () => {
  const S = setup()
  // Wide – narrow (1 m) – wide, walked from both ends.
  const east = [segment(-80, 40, -70, 40), segment(-70, 40, -62, 40, 'walk', 1), segment(-62, 40, -50, 40)]
  const west = [segment(-50, 40, -62, 40), segment(-62, 40, -70, 40, 'walk', 1), segment(-70, 40, -80, 40)]
  const p = S.peds.spawnPed({path: east, s: 5, lat: 0})
  const q = S.peds.spawnPed({path: west, s: 7, lat: 0})
  S.run(40)
  assert.ok(p.done && q.done, 'both got through')
  assert.ok(S.peds.stats.narrowWaits >= 1, 'one waited at the narrow part')
  assert.ok(S.minPair > -1e-6, `no overlap (${S.minPair.toFixed(3)})`)
})

scenario('电动车左转两次过街', () => {
  const S = setup()
  S.lights.ns = 'green'
  S.lights.ew = 'red'
  // Northbound rider wanting to go west.
  const b = S.peds.spawnBike({lane: S.world.in('S'), s: 160, contra: false, turn: 'L'})
  assert.ok(b, 'spawned')
  const moves = new Set()
  let pivotWait = 0,
    northOfJunction = false
  S.run(25, () => {
    if (b.edge.type === 'conn') moves.add(b.edge.move)
    if (b.edge.type === 'pivot' && b.v < 0.05) pivotWait += DT
    if (b.z < -5) northOfJunction = true
  })
  assert.ok(!moves.has('L'), 'never takes a direct left connector')
  assert.ok(moves.has('S'), 'first stage straight over')
  assert.ok(northOfJunction, 'reached the far side first')
  assert.ok(pivotWait > 5, `waits for the crossing road's green (${pivotWait.toFixed(1)} s)`)
  S.lights.ns = 'red'
  S.lights.ew = 'green'
  S.run(20)
  const west = S.world.out('W')
  assert.ok(b.edge.link === west || b.edge.to?.link === west, 'second stage onto the west exit')
  assert.equal(S.peds.stats.bikeTwoStage, 1)
  assert.equal(S.peds.stats.bikeRedRun, 0)
})

scenario('电动车遵守机动车信号：红灯停线、绿灯通过', () => {
  const S = setup()
  S.lights.ew = 'red'
  S.lights.ns = 'green'
  const b = S.peds.spawnBike({lane: S.world.in('W'), s: 150, contra: false, turn: 'S'})
  S.run(20)
  const lane = S.world.net.lanes.get(S.world.in('W'))
  assert.equal(b.edge, lane, 'still on the approach')
  assert.ok(b.v < 0.05 && b.s <= lane.stopS, `stopped at the line (s=${b.s.toFixed(1)}, stop ${lane.stopS})`)
  S.lights.ew = 'green'
  S.lights.ns = 'red'
  S.run(15)
  assert.notEqual(b.edge, lane, 'went on green')
  assert.equal(S.peds.stats.bikeRedRun, 0)
})

scenario('执勤命令：拦停平稳刹停并等候，放行后继续；喊停立即停；领罚单后慢行（IDOK-1165）', () => {
  const S = setup()
  const b = S.peds.spawnBike({lane: S.world.in('W'), s: 20, contra: false, turn: 'S'})
  S.run(4)
  assert.ok(b.v > 2, 'riding')
  S.peds.command(b, 'pull')
  let maxDecel = 0
  let prev = b.v
  S.run(8, () => {
    maxDecel = Math.max(maxDecel, (prev - b.v) / DT)
    prev = b.v
  })
  assert.ok(b.v < 0.05 && b.state === 'wait', `stood (v ${b.v.toFixed(2)}, ${b.state})`)
  assert.ok(maxDecel <= PED_RULES.bikeBrake * 1.6, `gentle braking ${maxDecel.toFixed(1)} m/s²`)
  const s0 = b.s
  S.run(10)
  assert.ok(Math.abs(b.s - s0) < 0.05, 'waits while pulled over')
  S.peds.command(b, null)
  S.run(4)
  assert.ok(b.v > 1, 'rides on after release')
  S.peds.command(b, 'hold')
  S.run(2)
  assert.ok(b.v < 0.05, 'hold stops it')
  S.peds.command(b, 'slow')
  S.run(6)
  assert.ok(b.v > 1 && b.v <= PED_RULES.bikeSlowMs + 1e-6, `rides off slowly (${b.v.toFixed(2)} m/s)`)
})

scenario('急性子只在支路无车时横穿', () => {
  const S = setup({cls: {ew: 'residential', ns: 'residential'}})
  // Mid-block on the W arm (x = -100), north kerb → south kerb.
  const path = [
    segment(-110, -5, -100, -5),
    segment(-100, -5, -100, 5, 'jay', 2.5, {jay: true, signal: null}),
    segment(-100, 5, -90, 5),
  ]
  const p = S.peds.spawnPed({path, s: 6, hasty: true})
  const car = S.cars.spawn({lane: S.world.in('W'), s: 40, v: 10, goal: S.world.out('E')})
  let crossedWhileNear = false
  S.run(40, () => {
    if (p.state === 'jay' && Math.hypot(car.x - p.x, car.z - p.z) < 20) crossedWhileNear = true
  })
  assert.ok(!crossedWhileNear, 'never crossing with a car close')
  assert.ok(p.done, 'crossed after the car passed')
  assert.equal(S.peds.stats.jaywalks, 1)
  // A normal walker never jaywalks.
  const q = S.peds.spawnPed({path, s: 6, hasty: false})
  S.run(20)
  assert.equal(q.seg, 0, 'non-hasty walker stays on the sidewalk')
  assert.equal(S.carHits, 0)
})

scenario('逆行只在非机动车道：骑在车道旁的非机动车道上，不过路口，到头掉头', () => {
  const S = setup()
  const lane = S.world.net.lanes.get(S.world.in('W'))
  // A cycle track 4 m to the kerb side of the lane (bike-lanes.mjs marks this on the real network).
  Object.assign(lane, {bikeLat: 4, bikeLane: true, bikeLatBack: 3.45})
  const b = S.peds.spawnBike({lane, s: 120, contra: true})
  assert.equal(b.contra, true)
  let minLat = Infinity,
    inJunction = false
  S.run(40, () => {
    if (b.edge === lane) {
      const lat = (b.x - lane.ax) * -lane.dz + (b.z - lane.az) * lane.dx
      minLat = Math.min(minLat, lat)
    }
    if (b.edge.type === 'conn') inJunction = inJunction || (b.contra && !!b.edge.junction)
  })
  assert.ok(minLat >= 3.4, `rode on the cycle track (lateral ${minLat.toFixed(2)} m from lane centre)`)
  assert.ok(!inJunction, 'no junction while riding against the flow')
  assert.equal(b.contra, false, 'turned round at the end of the lane')
})

scenario('没有非机动车道的路不逆行；禁行的路（快速路）不进', () => {
  const S = setup()
  const lane = S.world.net.lanes.get(S.world.in('W'))
  const b = S.peds.spawnBike({lane, s: 120, contra: true})
  assert.equal(b.contra, false, 'no cycle track: rides with the flow at the kerb')
  // The south arm becomes a motorway: nobody rides into it, nobody starts on it.
  const south = S.world.out('S')
  south.noBikes = true
  assert.equal(S.peds.spawnBike({lane: S.world.net.lanes.get(S.world.in('S')), s: 50}) != null, true)
  assert.equal(S.peds.spawnBike({lane: south.lanes[0], s: 50}), null)
  const riders = []
  for (const arm of ['W', 'E', 'N'])
    for (const turn of ['S', 'R', 'L']) {
      const r = S.peds.spawnBike({lane: S.world.in(arm), s: 140, contra: false, turn})
      if (r) riders.push(r)
    }
  let intoSouth = 0
  S.run(60, () => {
    for (const r of riders) if (r.edge.link === south) intoSouth++
  })
  assert.equal(intoSouth, 0, 'no rider entered the banned road')
})

if (failed) {
  console.log(`${failed} scenario(s) failed`)
  process.exit(1)
}
console.log('all pedestrian scenarios passed')
