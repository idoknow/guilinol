// IDOK-1165：服务车辆（公交、出租车）在车辆核心上的场景测试（规则表第 5 节）。纯 node，构造小路网。
//   node scripts/test-traffic-services.mjs
import assert from 'node:assert/strict'
import {createTaxiLayer} from '../lib/traffic-core/taxi.mjs'
import {createVehicleSim, rng, VEHICLE_RULES} from '../lib/traffic-core/vehicles.mjs'
import {crossroads} from './lib/crossroads-fixture.mjs'

const DT = 0.05
const R = VEHICLE_RULES

function setup(opts = {}) {
  const world = crossroads(opts)
  const colors = {ew: 'green', ns: 'red'}
  const sim = createVehicleSim(world.net, {
    seed: 5,
    signalColor: (_node, lane) => (world.axisOf.has(lane) ? colors[world.axisOf.get(lane)] : 'green'),
  })
  const lane = id => world.net.lanes.get(id)
  const loopWE = [lane(world.in('W')).link, world.out('E')]
  const bus = (laneId, s, v = 8) =>
    sim.spawn({
      lane: laneId,
      s,
      v,
      kind: 'bus',
      length: 12,
      width: 2.5,
      style: 1,
      loop: loopWE,
    })
  const run = (seconds, each) => {
    for (let t = 0; t < seconds; t += DT) {
      sim.step(DT, {time: sim.time + DT})
      each?.()
    }
  }
  return {world, sim, colors, lane, bus, run}
}

const results = []
function scenario(name, fn) {
  try {
    fn()
    results.push(['✓', name])
  } catch (error) {
    results.push(['✗', name])
    console.error(error)
    process.exitCode = 1
  }
}

scenario('公交等红灯：停在停止线前，绿灯再走', () => {
  const {world, sim, colors, lane, bus, run} = setup()
  colors.ew = 'red'
  const b = bus(world.in('W'), 60)
  run(40)
  const line = lane(world.in('W')).stopS
  assert.equal(b.edge.id, world.in('W'), '红灯时没有进入路口')
  assert.ok(b.v < 0.05, '停住')
  assert.ok(line - b.s >= 0.3 && line - b.s <= 2, `车头距停止线 ${(line - b.s).toFixed(2)} m`)
  assert.equal(b.intent, 'signal')
  colors.ew = 'green'
  run(20)
  assert.notEqual(b.edge.id, world.in('W'), '绿灯后通过路口')
  assert.equal(sim.stats.redRun, 0)
})

scenario('公交进站：换到最右车道、打右灯、靠边停在站点', () => {
  const {world, sim, lane, bus, run} = setup({lanes: 2})
  const inner = world.in('W', 0),
    kerb = world.in('W', 1)
  const b = bus(inner, 20)
  assert.ok(lane(kerb).idx === lane(kerb).siblings.length - 1, 'kerb 是最右车道')
  sim.dock(b, {lane: kerb, s: 120, curb: 0.9})
  let rightBeforeStop = 0
  run(40, () => {
    if (b.pullOver?.stage === 'approach' && b.indicator === 'right') rightBeforeStop += DT
  })
  assert.equal(b.pullOver?.stage, 'stopped', '已停站')
  assert.equal(b.edge.id, kerb, '停在最右车道')
  assert.ok(Math.abs(b.s - 120) < 0.8, `停在站点 s=${b.s.toFixed(2)}`)
  assert.ok(rightBeforeStop >= 1.5, `进站前打右灯 ${rightBeforeStop.toFixed(1)} s`)
  assert.ok(Math.abs(b.lateral - 0.9) < 0.05, `靠边 ${b.lateral}`)
  assert.equal(b.indicator, 'right')
})

scenario('公交出站：先打左灯 ≥ 1.5 s，后方有来车时让它先停住', () => {
  const {world, sim, bus, run} = setup()
  const id = world.in('W')
  const b = bus(id, 110, 0)
  sim.dock(b, {lane: id, s: 110, curb: 0.9})
  run(3)
  assert.equal(b.pullOver?.stage, 'stopped')
  const car = sim.spawn({lane: id, s: 75, v: 12, style: 1})
  assert.ok(car, 'spawned')
  sim.depart(b)
  let leftAt = null,
    movedAt = null,
    carVAtMove = null,
    closing = null
  run(15, () => {
    if (b.indicator === 'left' && leftAt == null) leftAt = sim.time
    if (b.v > 0.2 && movedAt == null) {
      movedAt = sim.time
      carVAtMove = car.v
      // 后车还在逼近、来不及舒适停住的话公交不该起步
      const gap = b.s - b.length - car.s
      closing = car.v > 2 && gap < 4 + (car.v * car.v) / (2 * R.comfortBrake)
    }
  })
  assert.ok(leftAt != null && movedAt != null, '打灯并出站')
  assert.ok(movedAt - leftAt >= R.laneChangeSignal - 1e-6, `打左灯 ${(movedAt - leftAt).toFixed(2)} s 后才起步`)
  assert.equal(closing, false, `起步时后车 ${carVAtMove.toFixed(2)} m/s，不在逼近`)
  assert.ok(b.s > 115 || b.edge.id !== id, '最终驶离')
})

scenario('社会车给离站公交让出空间：不超车、保持距离，公交先走', () => {
  const {world, sim, bus, run} = setup({lanes: 2})
  const kerb = world.in('W', 1)
  const b = bus(kerb, 110, 0)
  sim.dock(b, {lane: kerb, s: 110, curb: 0.9})
  run(3)
  // 停在公交后面的车
  const car = sim.spawn({lane: kerb, s: 110 - 12 - 7, v: 0, style: 1})
  assert.ok(car)
  run(0.5)
  sim.depart(b)
  let minGap = Infinity,
    overtook = false,
    busFirst = null
  run(12, () => {
    if (car.edge === b.edge) minGap = Math.min(minGap, b.s - b.length - car.s)
    if (car.edge.id !== kerb && car.edge.type === 'lane' && car.edge.link === b.edge.link) overtook = true
    if (busFirst == null && (b.v > 0.5 || car.v > 0.5)) busFirst = b.v > 0.5
  })
  assert.equal(overtook, false, '没有换道超车')
  assert.equal(busFirst, true, '公交先起步')
  assert.ok(minGap >= 2, `最小间距 ${minGap.toFixed(2)} m`)
})

scenario('单车道：公交停站时后车看清对向后从左侧绕过，不等它开走', () => {
  const {world, sim, bus, run} = setup()
  const id = world.in('W')
  const b = bus(id, 110, 0)
  sim.dock(b, {lane: id, s: 110, curb: 0.9})
  run(2)
  const car = sim.spawn({lane: id, s: 80, v: 6, style: 1})
  assert.ok(car)
  let passedAt = null,
    minSide = Infinity
  run(30, () => {
    if (passedAt == null && car.s - car.length > b.s && car.edge === b.edge) passedAt = sim.time
    const along = (car.x - b.x) * b.hx + (car.z - b.z) * b.hz
    if (Math.abs(along) < (b.length + car.length) / 2)
      minSide = Math.min(minSide, Math.abs((car.x - b.x) * b.hz - (car.z - b.z) * b.hx) - (b.width + car.width) / 2)
  })
  assert.ok(passedAt != null, '绕过了停站的公交')
  assert.equal(b.pullOver?.stage, 'stopped', '公交还在站里')
  assert.ok(minSide > 0.3, `并排时横向净距 ${minSide.toFixed(2)} m`)
  assert.ok(Math.abs(car.lateral) < 0.01, '回到本车道')
})

scenario('玩家站在站台前的路上：公交停在站点前一段也算进站，不一直等', () => {
  const {world, sim, bus} = setup()
  const id = world.in('W')
  const b = bus(id, 40)
  sim.dock(b, {lane: id, s: 120, curb: 0.9})
  sim.step(DT, {time: sim.time + DT})
  // Player on foot standing on the stop point, in the bus's way.
  const along = 120 - b.s
  const player = {x: b.x + b.hx * along, z: b.z + b.hz * along, r: 0.4}
  let stoppedAt = null
  for (let t = 0; t < 40 && stoppedAt == null; t += DT) {
    sim.step(DT, {time: sim.time + DT, obstacles: [player]})
    if (b.pullOver?.stage === 'stopped') stoppedAt = b.s
  }
  assert.ok(stoppedAt != null, '进站了（开门）')
  assert.ok(stoppedAt < 120 && stoppedAt > 120 - 18, `停在站点前 ${(120 - stoppedAt).toFixed(1)} m`)
})

scenario('后面的公交要进同一个站：排队等，不绕', () => {
  const {world, sim, bus, run} = setup()
  const id = world.in('W')
  const b = bus(id, 110, 0)
  sim.dock(b, {lane: id, s: 110, curb: 0.9})
  const b2 = bus(id, 80, 0)
  sim.dock(b2, {lane: id, s: 110, curb: 0.9})
  let out = false
  run(20, () => {
    if (b2.bp?.stage || b2.lc) out = true
  })
  assert.equal(out, false)
})

scenario('公交按固定线路跑完整圈（环线，不随机改道）', () => {
  const {world, sim, lane, run} = setup()
  const loop = [lane(world.in('W')).link, world.out('E'), lane(world.in('E')).link, world.out('W')]
  const b = sim.spawn({
    lane: world.in('W'),
    s: 20,
    v: 8,
    kind: 'bus',
    length: 12,
    width: 2.5,
    loop,
  })
  const seen = []
  run(240, () => {
    const link = b.edge.type === 'lane' ? b.edge.link : null
    if (link && seen[seen.length - 1] !== link) seen.push(link)
  })
  assert.ok(seen.length >= 5, `走过 ${seen.length} 段`)
  for (const link of seen) assert.ok(loop.includes(link), '只走线路上的路段')
})

scenario('出租车接客不在路口和人行横道 30 m 内停靠', () => {
  const {world, sim, lane, run} = setup()
  for (const start of [20, 120, 150]) {
    const taxi = sim.spawn({
      lane: world.in('S'),
      s: start,
      v: 8,
      kind: 'taxi',
      style: 1,
    })
    const spot = sim.pullOver(taxi, 15, 5)
    if (spot) {
      assert.ok(sim.stopAllowed(spot.lane, spot.s), '停靠点合法')
      const l = lane(spot.lane)
      if (l.stopS != null) assert.ok(l.stopS - spot.s >= R.noStopRadius, `距停止线 ${(l.stopS - spot.s).toFixed(1)} m`)
    }
    run(25)
    if (spot && taxi.edge.id === spot.lane && taxi.v < 0.1) assert.ok(Math.abs(taxi.s - spot.s) < 1, '停在选定的位置')
    sim.remove(taxi)
  }
})

scenario('NPC 出租车：空车巡游 → 路边合法处停车接客 → 载客 → 停车下客 → 空车', () => {
  const {world, sim, run} = setup()
  const layer = createTaxiLayer(sim, rng(9), {
    share: 1,
    cruiseSec: [0, 0],
    fareSec: [12, 12],
    boardSec: [5, 5],
    retrySec: 2,
  })
  const taxi = sim.spawn({lane: world.in('W'), s: 10, v: 8, style: 1})
  layer.make(taxi, 'empty')
  const seen = []
  const stops = []
  run(120, () => {
    layer.step()
    if (seen[seen.length - 1] !== taxi.taxi.state) seen.push(taxi.taxi.state)
    if (taxi.pullOver?.stage === 'stopped' && stops[stops.length - 1]?.edge !== taxi.edge)
      stops.push({edge: taxi.edge, s: taxi.s})
  })
  assert.equal(taxi.kind, 'taxi')
  assert.deepEqual(seen.slice(0, 4), ['pickup', 'occupied', 'dropoff', 'empty'], seen.join(' → '))
  assert.ok(layer.counts.fares >= 1, 'picked a fare up')
  for (const stop of stops) assert.ok(sim.stopAllowed(stop.edge, stop.s), '停靠点符合第 63 条')
})

for (const [mark, name] of results) console.log(`  ${mark} ${name}`)
if (process.exitCode) console.error('traffic-service scenarios FAILED')
else console.log('all traffic-service scenarios passed')
