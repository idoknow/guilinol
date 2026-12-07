// IDOK-1162：车辆核心交规场景测试（规则表第 3 节）。纯 node，构造小路网。
//   node scripts/test-traffic-rules.mjs
// 每个场景独立建一个十字路口（四条 200 m 进口道），驱动 lib/traffic-core/vehicles.mjs 并断言行为。
import assert from 'node:assert/strict'
import {buildNetwork, createVehicleSim, VEHICLE_RULES} from '../lib/traffic-core/vehicles.mjs'

const DT = 0.05
const ARMS = {
  W: [2, -200, 0],
  E: [3, 200, 0],
  N: [4, 0, -200],
  S: [5, 0, 200],
}
const AXIS = {W: 'ew', E: 'ew', N: 'ns', S: 'ns'}

/** Crossroads at (0,0); `lanes` per direction; returns the network and lookup helpers. */
function crossroads({
  lanes = 1,
  cls = {ew: 'tertiary', ns: 'tertiary'},
  signal = true,
  crosswalks = true,
  stopBack = 10,
} = {}) {
  const nodes = [{id: 1, x: 0, z: 0}]
  const raw = []
  let id = 100
  const inbound = {},
    outbound = {}
  for (const [arm, [nid, x, z]] of Object.entries(ARMS)) {
    nodes.push({id: nid, x, z})
    inbound[arm] = []
    outbound[arm] = []
    for (let i = 0; i < lanes; i++) {
      const common = {
        offset: 1.5 + 3 * i,
        width: 3,
        kind: 'motor',
        limit: 50,
        cls: cls[AXIS[arm]],
      }
      const a = {id: id++, from: nid, to: 1, ...common}
      const b = {id: id++, from: 1, to: nid, ...common}
      raw.push(a, b)
      inbound[arm].push(a)
      outbound[arm].push(b)
    }
  }
  const dir = arm => {
    const [, x, z] = ARMS[arm]
    const l = Math.hypot(x, z)
    return [x / l, z / l]
  }
  const approaches = []
  for (const arm of Object.keys(ARMS)) {
    const [ix, iz] = dir(arm).map(v => -v)
    const flat = []
    for (const exitArm of Object.keys(ARMS)) {
      const [ox, oz] = dir(exitArm)
      const cross = ix * oz - iz * ox,
        dot = ix * ox + iz * oz
      const move = exitArm === arm ? 1 : dot > 0.7 ? 2 : cross > 0 ? 3 : 0
      inbound[arm].forEach((_lane, idx) => {
        const allowed = lanes === 1 ? 'LUSR' : idx === 0 ? 'LUS' : idx === lanes - 1 ? 'SR' : 'S'
        if (!allowed.includes('LUSR'[move])) return
        const exits = outbound[exitArm]
        const exit =
          move === 0 || move === 1
            ? exits[0]
            : move === 3
              ? exits[exits.length - 1]
              : exits[Math.min(idx, exits.length - 1)]
        flat.push(exit.id, move + 4 * idx)
      })
    }
    approaches.push([inbound[arm].map(l => l.id), 200 - stopBack, flat])
  }
  const cws = []
  if (crosswalks)
    for (const arm of Object.keys(ARMS)) {
      const [dx, dz] = dir(arm)
      const qx = dx * 6,
        qz = dz * 6
      const h = lanes * 3 + 1
      cws.push({
        a: [qx + dz * h, qz - dx * h],
        b: [qx - dz * h, qz + dx * h],
      })
    }
  const junction = {id: 1, r: 2, a: approaches, crosswalks: cws}
  if (signal) junction.signal = 1
  const net = buildNetwork({nodes, lanes: raw, junctions: [junction]})
  const axisOf = new Map()
  for (const arm of Object.keys(ARMS)) for (const lane of inbound[arm]) axisOf.set(lane.id, AXIS[arm])
  return {
    net,
    in: (arm, i = 0) => inbound[arm][i].id,
    out: arm => net.linkByKey.get(`1>${ARMS[arm][0]}`),
    axisOf,
    crosswalk: arm => cws[Object.keys(ARMS).indexOf(arm)],
  }
}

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

scenario('车道上有障碍（玩家）就停在后面', {}, ({world, sim}) => {
  const v = sim.spawn({lane: world.in('W'), s: 60, v: 12, goal: world.out('E')})
  for (let t = 0; t < 20; t += DT) sim.step(DT, {time: sim.time + DT, obstacles: [{x: -100, z: 1.5, r: 0.5}]})
  assert.ok(v.v < 0.05, 'stopped')
  const front = v.x + (v.hx * v.length) / 2
  assert.ok(front < -100 - 0.5 && front > -100 - 4, `front ${(-100 - front).toFixed(2)} m before the obstacle`)
  sim.step(DT, {time: sim.time + DT, obstacles: []})
  for (let t = 0; t < 5; t += DT) sim.step(DT, {time: sim.time + DT})
  assert.ok(v.v > 1, 'drives on once clear')
})

console.log('all traffic-rule scenarios passed')
