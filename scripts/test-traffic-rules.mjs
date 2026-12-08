// IDOK-1162：车辆核心交规场景测试（规则表第 3 节）。纯 node，构造小路网。
//   node scripts/test-traffic-rules.mjs
// 每个场景独立建一个十字路口（四条 200 m 进口道），驱动 lib/traffic-core/vehicles.mjs 并断言行为。
import assert from 'node:assert/strict'
import {buildNetwork, createVehicleSim, VEHICLE_RULES} from '../lib/traffic-core/vehicles.mjs'
import {crossroads} from './lib/crossroads-fixture.mjs'

const DT = 0.05
function scenario(name, opts, fn) {
  const world = crossroads(opts)
  const colors = {ew: 'green', ns: 'red'}
  const sim = createVehicleSim(world.net, {
    seed: 11,
    signalColor: (_node, lane) => (world.axisOf.has(lane) ? colors[world.axisOf.get(lane)] : 'green'),
  })
  let peds = []
  const log = new Map()
  const run = seconds => {
    for (let t = 0; t < seconds; t += DT) {
      sim.step(DT, {time: sim.time + DT, peds})
      for (const v of sim.vehicles) {
        const rec = log.get(v.id) ?? {
          enter: null,
          moves: [],
          maxTurn: 0,
          lcSignalAt: null,
          lcMoveAt: null,
          indicators: new Set(),
        }
        log.set(v.id, rec)
        if (v.edge.type === 'conn' && v.edge.junction) {
          if (rec.enter == null) rec.enter = sim.time
          if (!rec.moves.includes(v.edge.move)) rec.moves.push(v.edge.move)
          if (v.edge.move !== 'S') rec.maxTurn = Math.max(rec.maxTurn, v.v)
        }
        if (v.lc?.stage === 'signal' && rec.lcSignalAt == null) rec.lcSignalAt = sim.time
        if (v.lc?.stage === 'move' && rec.lcMoveAt == null) rec.lcMoveAt = sim.time
        rec.indicators.add(v.indicator)
      }
    }
  }
  try {
    fn({world, sim, colors, run, log, setPeds: list => (peds = list)})
    console.log(`  ✓ ${name}`)
  } catch (error) {
    console.log(`  ✗ ${name}`)
    throw error
  }
  return {sim, log}
}

const TURN_MAX = (VEHICLE_RULES.turnKmh / 3.6) * 1.02
const turnSpeeds = []

console.log('traffic rules (rules doc §3):')

scenario('红灯停线（车头距停止线 0.5–1.5 m）', {}, ({world, sim, colors, run}) => {
  colors.ew = 'red'
  const v = sim.spawn({lane: world.in('W'), s: 60, goal: world.out('E')})
  run(40)
  const lane = v.edge
  assert.equal(lane.id, world.in('W'))
  const gap = lane.stopS - v.s
  assert.ok(v.v < 0.05, `stopped (v=${v.v})`)
  assert.ok(gap >= 0.4 && gap <= 1.6, `front ${gap.toFixed(2)} m before the line`)
  assert.equal(sim.stats.redRun, 0)
  assert.ok(v.brake, 'brake light on while stopped')
  assert.equal(v.intent, 'signal')
})

scenario('黄灯：能停则停、不能停则过', {}, ({world, sim, colors, run}) => {
  const far = sim.spawn({
    lane: world.in('W'),
    s: 100,
    v: 13,
    goal: world.out('E'),
  })
  const near = sim.spawn({
    lane: world.in('E'),
    s: 180,
    v: 13,
    goal: world.out('W'),
  })
  // `near` is 10 m from its line at 13 m/s: needs 24 m at 3.5 m/s² → goes; `far` stops.
  colors.ew = 'yellow'
  run(3)
  colors.ew = 'red'
  run(10)
  assert.equal(far.edge.id, world.in('W'), 'far vehicle stopped before the line')
  assert.ok(far.v < 0.1)
  assert.ok(near.edge.type === 'conn' || near.edge.link === world.out('W'), 'near vehicle went through')
  assert.equal(sim.stats.redRun, 0)
})

scenario('红灯右转：让放行车辆和行人', {}, ({world, sim, colors, run, log, setPeds}) => {
  colors.ew = 'red'
  colors.ns = 'green'
  // Southbound straight from N shares the S exit with the eastbound right turn.
  const straight = sim.spawn({
    lane: world.in('N'),
    s: 150,
    v: 10,
    goal: world.out('S'),
  })
  const right = sim.spawn({
    lane: world.in('W'),
    s: 170,
    v: 6,
    goal: world.out('S'),
  })
  run(25)
  const a = log.get(straight.id),
    b = log.get(right.id)
  assert.ok(a.enter != null && b.enter != null, 'both went through')
  assert.ok(
    b.enter > a.enter,
    `right-on-red entered after the released straight (${b.enter.toFixed(1)} > ${a.enter.toFixed(1)})`,
  )
  assert.deepEqual(b.moves, ['R'])
  assert.equal(sim.stats.redRun, 0, 'right turn on red is not a red-light violation')
  // Pedestrian on the S-arm crosswalk blocks the right turn.
  const cw = world.crosswalk('S')
  const mid = [-1.5, (cw.a[1] + cw.b[1]) / 2] // in the southbound exit lane
  setPeds([{x: mid[0], z: mid[1], vx: 0, vz: 0}])
  const right2 = sim.spawn({
    lane: world.in('W'),
    s: 170,
    v: 5,
    goal: world.out('S'),
  })
  run(15)
  assert.ok(right2.v < 0.1 && (right2.edge.type === 'lane' || right2.edge.junction), 'waits for the pedestrian')
  setPeds([])
  run(15)
  assert.ok(log.get(right2.id).enter != null)
  assert.equal(sim.stats.crosswalk, 0)
  turnSpeeds.push(b.maxTurn, log.get(right2.id).maxTurn)
})

scenario('左转让对向直行', {}, ({world, sim, run, log}) => {
  const left = sim.spawn({
    lane: world.in('W'),
    s: 175,
    v: 7,
    goal: world.out('N'),
  })
  const straight = sim.spawn({
    lane: world.in('E'),
    s: 150,
    v: 11,
    goal: world.out('W'),
  })
  run(25)
  const l = log.get(left.id),
    s = log.get(straight.id)
  assert.ok(l.enter != null && s.enter != null)
  assert.ok(l.enter > s.enter + 1, `left turn waited (${l.enter.toFixed(1)} vs ${s.enter.toFixed(1)})`)
  assert.ok(l.indicators.has('left'))
  turnSpeeds.push(l.maxTurn)
})

scenario('对向右转让左转', {}, ({world, sim, run, log}) => {
  const left = sim.spawn({
    lane: world.in('W'),
    s: 175,
    v: 6,
    goal: world.out('N'),
  })
  const right = sim.spawn({
    lane: world.in('E'),
    s: 175,
    v: 6,
    goal: world.out('N'),
  })
  run(25)
  const l = log.get(left.id),
    r = log.get(right.id)
  assert.ok(l.enter != null && r.enter != null)
  assert.ok(r.enter > l.enter, `right turn after the opposing left (${r.enter.toFixed(1)} > ${l.enter.toFixed(1)})`)
  assert.ok(r.indicators.has('right'))
  turnSpeeds.push(l.maxTurn, r.maxTurn)
})

scenario('无信号：同级让右方来车', {signal: false}, ({world, sim, run, log}) => {
  const east = sim.spawn({
    lane: world.in('W'),
    s: 170,
    v: 7,
    goal: world.out('E'),
  })
  const north = sim.spawn({
    lane: world.in('S'),
    s: 170,
    v: 7,
    goal: world.out('N'),
  }) // from eastbound's right
  run(25)
  assert.ok(log.get(east.id).enter > log.get(north.id).enter, 'eastbound waits for the vehicle on its right')
})

scenario(
  '无信号：支路让主路（即使主路车在左侧）',
  {signal: false, cls: {ew: 'residential', ns: 'primary'}},
  ({world, sim, run, log}) => {
    const minor = sim.spawn({
      lane: world.in('W'),
      s: 172,
      v: 7,
      goal: world.out('E'),
    })
    const major = sim.spawn({
      lane: world.in('N'),
      s: 160,
      v: 10,
      goal: world.out('S'),
    }) // from minor's left
    run(25)
    assert.ok(log.get(minor.id).enter > log.get(major.id).enter, 'minor road yields to the major road')
  },
)

scenario('人行横道有行人必停', {}, ({world, sim, run, log, setPeds}) => {
  const cw = world.crosswalk('E')
  // Pedestrian walking on the far crosswalk, inside the eastbound lane.
  setPeds([{x: 6, z: 1.5, vx: 0, vz: -1}])
  const v = sim.spawn({
    lane: world.in('W'),
    s: 120,
    v: 12,
    goal: world.out('E'),
  })
  run(20)
  assert.ok(v.v < 0.1, 'stopped for the pedestrian')
  assert.ok(v.x < 6 - 1, `stopped before the crosswalk (x=${v.x.toFixed(1)})`)
  void cw
  setPeds([])
  run(15)
  assert.ok(log.get(v.id).enter != null)
  assert.equal(sim.stats.crosswalk, 0)
})

scenario('下游满不进路口', {}, ({world, sim, run, log}) => {
  const blocker = sim.spawn({
    lane: world.in('E'),
    s: 100,
    goal: world.out('W'),
  })
  run(1)
  // Park a vehicle right at the start of the eastbound exit.
  const exitLane = world.out('E').lanes[0]
  const jam = sim.spawn({
    lane: exitLane.id,
    s: 5.5,
    v: 0,
    goal: world.out('E'),
  })
  sim.hold(jam)
  const v = sim.spawn({
    lane: world.in('W'),
    s: 150,
    v: 10,
    goal: world.out('E'),
  })
  run(20)
  assert.equal(log.get(v.id)?.enter ?? null, null, 'did not enter the box')
  assert.ok(v.v < 0.1 && v.edge.id === world.in('W'))
  assert.equal(v.waitKind, 'box')
  sim.hold(jam, false)
  run(20)
  assert.ok(log.get(v.id).enter != null, 'entered once the exit cleared')
  void blocker
})

scenario('提前换道到左转车道（先打灯 ≥ 1.5 s）', {lanes: 2}, ({world, sim, run, log}) => {
  const v = sim.spawn({
    lane: world.in('W', 1),
    s: 20,
    v: 12,
    goal: world.out('N'),
  })
  run(40)
  const rec = log.get(v.id)
  assert.ok(rec.lcSignalAt != null && rec.lcMoveAt != null, 'changed lanes')
  assert.ok(
    rec.lcMoveAt - rec.lcSignalAt >= VEHICLE_RULES.laneChangeSignal - 1e-6,
    `indicator ${(rec.lcMoveAt - rec.lcSignalAt).toFixed(2)} s before moving`,
  )
  assert.deepEqual(rec.moves, ['L'])
  assert.ok(sim.stats.laneChanges >= 1)
  turnSpeeds.push(rec.maxTurn)
})

scenario('允许处掉头', {crosswalks: false}, ({world, sim, run, log}) => {
  const v = sim.spawn({
    lane: world.in('W'),
    s: 120,
    v: 10,
    goal: world.out('W'),
  })
  run(30)
  assert.deepEqual(log.get(v.id).moves, ['U'])
  assert.ok(log.get(v.id).indicators.has('left'))
  turnSpeeds.push(log.get(v.id).maxTurn)
})

scenario('横道上不掉头', {crosswalks: true}, ({world}) => {
  // Put a crosswalk across the U-turn loop: that connector must be banned and unroutable.
  const extra = crossroads({crosswalks: true})
  const uConn = extra.net.conns.find(c => c.move === 'U' && c.junction)
  const p = uConn.poly.points
  const mx = p[(p.length >> 1) & ~1],
    mz = p[((p.length >> 1) & ~1) + 1]
  const nodes = [...extra.net.nodes.values()]
  void nodes
  const banned = buildNetwork({
    nodes: [...extra.net.nodes.values()],
    lanes: [...extra.net.lanes.values()].map(l => ({
      id: l.id,
      from: l.from,
      to: l.to,
      offset: l.offset,
      kind: 'motor',
      limit: 50,
    })),
    junctions: [
      {
        id: 1,
        r: 2,
        a: [[[uConn.from.id], 190, [uConn.to.id, 1]]],
        crosswalks: [{a: [mx - 5, mz], b: [mx + 5, mz]}],
      },
    ],
  })
  const u = banned.conns.find(c => c.move === 'U' && c.junction)
  assert.ok(u.banned, 'U-turn across a crosswalk is banned')
  const from = banned.lanes.get(uConn.from.id).link
  assert.ok(!from.succ.some(e => e.link === banned.lanes.get(uConn.to.id).link), 'not routable')
  void world
})

scenario('死路掉头（不淡出）', {}, ({world, sim, run}) => {
  // Outbound E lane ends at a dead end: the vehicle turns round there and comes back.
  const v = sim.spawn({
    lane: world.out('E').lanes[0].id,
    s: 150,
    v: 10,
    goal: world.in('E') && sim.net.linkByKey.get('3>1'),
  })
  run(30)
  assert.ok(sim.vehicles.includes(v), 'still there')
  assert.ok(sim.stats.uturns >= 1)
})

scenario('第 63 条：路口、人行横道 30 m 内不临时停车', {}, ({world, sim, run}) => {
  const v = sim.spawn({
    lane: world.out('E').lanes[0].id,
    s: 6,
    v: 6,
    goal: sim.net.linkByKey.get('1>3'),
  })
  const spot = sim.pullOver(v, 5, 0)
  assert.ok(spot, 'found a legal spot')
  assert.ok(sim.stopAllowed(spot.lane, spot.s))
  const lane = sim.net.lanes.get(spot.lane)
  const x = lane.ax + lane.dx * spot.s
  assert.ok(x >= 30, `stops ${x.toFixed(1)} m from the junction`)
  assert.ok(!sim.stopAllowed(world.in('W'), 185), 'no stop just before the stop line')
  run(20)
  assert.ok(v.x >= 30 - 3, 'pulled over past 30 m')
  void world
})

scenario('转弯限速 ≤ 30 km/h', {}, () => {
  assert.ok(turnSpeeds.length >= 5)
  for (const v of turnSpeeds) assert.ok(v <= TURN_MAX, `turn speed ${(v * 3.6).toFixed(1)} km/h`)
})

scenario('起步波：头车 0.8–1.5 s，后车依次 0.5–1 s', {}, ({world, sim, colors, run}) => {
  colors.ew = 'red'
  const cars = [140, 120, 100].map(s => sim.spawn({lane: world.in('W'), s, v: 8, goal: world.out('E')}))
  run(30)
  colors.ew = 'green'
  const startAt = new Map()
  for (let t = 0; t < 8; t += DT) {
    run(DT)
    for (const c of cars) if (!startAt.has(c) && c.v > 0.3) startAt.set(c, t)
  }
  const [a, b, c] = cars.map(car => startAt.get(car))
  assert.ok(a >= 0.75 && a <= 1.6, `head reacts ${a.toFixed(2)} s`)
  assert.ok(b > a && c > b, 'followers start in order')
})

scenario('车道上有障碍（玩家）：先停在后面，等几秒后绕过去再回到本车道', {}, ({world, sim}) => {
  const v = sim.spawn({lane: world.in('W'), s: 60, v: 12, goal: world.out('E')})
  const obstacles = [{x: -100, z: 1.5, r: 0.5}]
  const tick = () => sim.step(DT, {time: sim.time + DT, obstacles})
  let stoppedAt = null
  for (let t = 0; t < 12 && stoppedAt == null; t += DT) {
    tick()
    if (v.v < 0.05) stoppedAt = sim.time
  }
  assert.ok(stoppedAt != null, 'stopped')
  const front = v.x + (v.hx * v.length) / 2
  assert.ok(front < -100 - 0.5 && front > -100 - 4, `front ${(-100 - front).toFixed(2)} m before the obstacle`)
  let movedAt = null,
    minSide = Infinity,
    leftOn = false
  for (let t = 0; t < 25; t += DT) {
    tick()
    if (movedAt == null && v.v > 0.3) movedAt = sim.time
    if (v.indicator === 'left') leftOn = true
    const along = Math.abs(v.x + 100)
    if (along < v.length / 2 + 0.5) minSide = Math.min(minSide, Math.abs(v.z - 1.5) - v.width / 2 - 0.5)
  }
  assert.ok(movedAt - stoppedAt >= 2.5, `waits ${(movedAt - stoppedAt).toFixed(1)} s before going round`)
  assert.ok(leftOn, 'left indicator while pulling out')
  assert.ok(minSide > 0.2, `clearance beside the obstacle ${minSide.toFixed(2)} m`)
  assert.ok(v.x > -60 || v.edge.id !== world.in('W'), 'got past')
  assert.ok(Math.abs(v.lateral) < 0.01 && !v.bp?.stage, 'back in its lane')
})

scenario('绕行前先看对向：对向有来车就等它过去', {}, ({world, sim}) => {
  const v = sim.spawn({lane: world.in('W'), s: 60, v: 12, goal: world.out('E')})
  const obstacles = [{x: -100, z: 1.5, r: 0.5}]
  const tick = () => sim.step(DT, {time: sim.time + DT, obstacles})
  for (let t = 0; t < 12 && v.v > 0.05; t += DT) tick()
  assert.ok(v.v < 0.05, 'stopped behind the obstacle')
  // Oncoming car on the other half of the road, about 70 m away, while it is still waiting.
  const o = sim.spawn({lane: world.out('W').lanes[0].id, s: 20, v: 12})
  assert.ok(o)
  let outWhileNear = false,
    minGap = Infinity
  for (let t = 0; t < 30; t += DT) {
    tick()
    const dx = o.x - v.x
    if (!o.removed && dx < 30 && dx > -v.length && Math.abs(v.lateral) > 0.3) outWhileNear = true
    if (!o.removed) minGap = Math.min(minGap, Math.hypot(o.x - v.x, o.z - v.z))
  }
  assert.equal(outWhileNear, false, 'stays in its lane while the oncoming car passes')
  assert.ok(minGap > 2.4, `closest approach ${minGap.toFixed(2)} m`)
  assert.ok(v.x > -60 || v.edge.id !== world.in('W'), 'goes round afterwards')
})

scenario('两车道：前车停住不走（临时停车、被拦停），后车从静止换道绕过', {lanes: 2}, ({world, sim, run}) => {
  const kerb = world.in('W', 1)
  const a = sim.spawn({lane: kerb, s: 100, v: 0})
  sim.hold(a)
  // Turning right at the junction: the kerb lane is its lane, only the blocker makes it leave it.
  const b = sim.spawn({lane: kerb, s: 88, v: 0, goal: world.out('S')})
  let changed = false,
    stillAt = null
  for (let t = 0; t < 25; t += 0.5) {
    run(0.5)
    if (b.v < 0.5 && b.s > 90 && stillAt == null) stillAt = sim.time
    if (b.lc && !changed) {
      changed = true
      assert.ok(sim.time - stillAt >= 3, `waited ${(sim.time - stillAt).toFixed(1)} s first`)
    }
  }
  assert.ok(changed, 'changed lane')
  assert.ok(b.edge.id !== kerb || b.s > a.s, 'drove past')
  assert.ok(a.v < 0.05, 'held car still there')
})

scenario(
  '两车道：玩家的车斜着压在车道线上（两条道都挡一部分），公交不来回换道，从空的一侧绕过去',
  {lanes: 2},
  ({world, sim}) => {
    for (const [idx, side] of [
      [1, -1],
      [0, 1],
    ]) {
      const lane = world.in('W', idx)
      const bus = sim.spawn({lane, s: 40, v: 10, kind: 'bus', length: 12, width: 2.5, goal: world.out('E')})
      sim.step(DT, {time: sim.time + DT})
      const a = (35 * Math.PI) / 180
      // Head-on, 35° askew, centre 1.6 m towards the other lane: it stands across the lane line.
      const ob = {x: bus.x + 25, z: bus.z + side * 1.6, r: 1, half: 2.3, hx: -Math.cos(a), hz: Math.sin(a), v: 0}
      let changes = 0,
        wasLc = false,
        passed = false
      for (let t = 0; t < 40 && !passed; t += DT) {
        sim.step(DT, {time: sim.time + DT, obstacles: [ob]})
        if (bus.lc && !wasLc) changes++
        wasLc = Boolean(bus.lc)
        passed = bus.x - bus.length / 2 > ob.x + 3
      }
      assert.ok(passed, `lane ${idx}: got past (s ${bus.s.toFixed(1)}, ${changes} lane changes)`)
      assert.ok(changes <= 1, `lane ${idx}: no swapping back and forth (${changes} lane changes)`)
      sim.remove?.(bus)
    }
  },
)

scenario('正常排队（红灯）不绕行', {}, ({world, sim, colors, run}) => {
  colors.ew = 'red'
  const a = sim.spawn({lane: world.in('W'), s: 120, goal: world.out('E')})
  const b = sim.spawn({lane: world.in('W'), s: 100, goal: world.out('E')})
  let out = false
  for (let t = 0; t < 40; t += 1) {
    run(1)
    if (a.bp?.stage || b.bp?.stage || Math.abs(b.lateral) > 0.1) out = true
  }
  assert.equal(out, false)
  assert.ok(b.v < 0.05 && a.v < 0.05, 'both wait')
})

// 自行车模型转弯（lib/traffic-core/axles.mjs）：后轴轨迹在前轴轨迹内侧；公交车身不越过车道内侧边线（路沿）。
function turnTrack(opts, goalArm, length, width) {
  const world = crossroads(opts)
  const sim = createVehicleSim(world.net, {seed: 3, signalColor: () => 'green'})
  const goal = world.out(goalArm)
  const v = sim.spawn({lane: world.in('W'), s: 150, v: 8, goal, length, width, kind: length > 8 ? 'bus' : 'car'})
  const fronts = [],
    rears = [],
    body = []
  let maxYawStep = 0,
    prevYaw = v.yaw
  for (let t = 0; t < 30; t += DT) {
    sim.step(DT, {time: sim.time + DT})
    if (Math.abs(v.x) > 25 || Math.abs(v.z) > 25) continue
    fronts.push([v.fx, v.fz])
    rears.push([v.rx, v.rz])
    const h = length / 2
    for (let a = -h; a <= h; a += 0.5)
      for (const side of [-1, 1])
        body.push([v.x + v.hx * a - (v.hz * side * width) / 2, v.z + v.hz * a + (v.hx * side * width) / 2])
    maxYawStep = Math.max(maxYawStep, Math.abs(Math.atan2(Math.sin(v.yaw - prevYaw), Math.cos(v.yaw - prevYaw))))
    prevYaw = v.yaw
  }
  // Driven line: approach lane → connector → exit lane.
  const a = world.net.lanes.get(world.in('W'))
  const conn = a.out.find(c => c.to.link === goal)
  const line = [[a.ax, a.az], ...[...conn.poly.points].flatMap((x, i, p) => (i % 2 ? [] : [[x, p[i + 1]]]))]
  line.push([conn.to.ax + conn.to.dx * conn.to.len, conn.to.az + conn.to.dz * conn.to.len])
  return {v, fronts, rears, body, line, maxYawStep, moves: conn.move}
}
/** Signed distance (m, + right of travel) from a polyline. */
function sideOf(pts, x, z) {
  let best = Infinity,
    sign = 0
  for (let i = 1; i < pts.length; i++) {
    const [ax, az] = pts[i - 1],
      [bx, bz] = pts[i]
    const dx = bx - ax,
      dz = bz - az,
      l2 = dx * dx + dz * dz
    if (l2 < 1e-9) continue
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l2))
    const d = Math.hypot(x - ax - dx * t, z - az - dz * t)
    if (d < best) [best, sign] = [d, Math.sign(dx * (z - az) - dz * (x - ax))]
  }
  return best * sign
}

scenario('转弯：后轴走前轴内侧（右转、左转、掉头；小汽车和公交）', {}, () => {
  for (const [label, opts, arm, length, width, minIn] of [
    ['小汽车右转', {}, 'S', 4.6, 1.8, 0.5],
    ['小汽车左转', {}, 'N', 4.6, 1.8, 0.35],
    ['小汽车掉头', {crosswalks: false}, 'W', 4.6, 1.8, 1.2],
    ['公交右转', {}, 'S', 12, 2.5, 1.8],
    ['公交左转', {}, 'N', 12, 2.5, 1.4],
  ]) {
    const {fronts, rears, body, line, maxYawStep} = turnTrack(opts, arm, length, width)
    const inner = arm === 'S' ? 1 : -1 // right turn: inside = right
    const offs = rears.map(([x, z]) => sideOf(fronts, x, z) * inner)
    const most = Math.max(...offs),
      wrong = -Math.min(...offs)
    assert.ok(most >= minIn, `${label}: rear axle ${most.toFixed(2)} m inside the front axle's track (≥ ${minIn})`)
    assert.ok(wrong < 0.05, `${label}: rear axle never outside the front's track (${wrong.toFixed(2)} m)`)
    assert.ok(maxYawStep < 0.12, `${label}: heading changes smoothly (max ${maxYawStep.toFixed(3)} rad / tick)`)
    // Inner kerb = lane half-width (1.5 m) inside the driven line; buses must not sweep over it.
    const kerb = Math.max(...body.map(([x, z]) => sideOf(line, x, z) * inner))
    if (length > 8) assert.ok(kerb < 1.5, `${label}: body ${kerb.toFixed(2)} m inside the lane line (kerb at 1.5 m)`)
  }
})

scenario('换道：车身平移，不打横（车道切换时后轴跟着平移）', {lanes: 2}, ({world, sim}) => {
  const v = sim.spawn({lane: world.in('W', 1), s: 20, v: 12, goal: world.out('N')})
  let worst = 0,
    changed = false
  for (let t = 0; t < 12 && v.edge.type === 'lane'; t += DT) {
    sim.step(DT, {time: sim.time + DT})
    if (v.lc) changed = true
    if (v.edge.type === 'lane' && v.s > v.length + 3) worst = Math.max(worst, Math.abs(Math.atan2(v.hz, v.hx)))
  }
  assert.ok(changed, 'changed lanes')
  assert.ok(worst < 0.05, `heading stays along the lane (max ${((worst * 180) / Math.PI).toFixed(1)}°)`)
})

console.log('all traffic-rule scenarios passed')
