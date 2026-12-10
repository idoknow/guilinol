// 服务端行人单测（人行道网、自由游走、兴趣下发的航位推算、city.mjs 接入）。纯 node，不要世界包。
//   npm run test:city-peds
// 十字路口夹具（scripts/lib/crossroads-fixture.mjs）：中心 (0,0)，x 东 z 南，四条 200 m 进口道，每个进口道外侧 6 m
// 有一条人行横道。这里给每条路两侧加上烘焙人行道中线（离路中心 5 m，从路口 8 m 到 190 m），西进口道南侧再加一条
// 独立的双向非机动车道（中线 z = 9，x 从 −190 到 −10；向东一侧 z = 10.5，向西一侧 z = 7.5）。
import assert from 'node:assert/strict'
import {test} from 'node:test'
import {markBikeLanes} from '../lib/traffic-core/bike-lanes.mjs'
import {createCityPeds} from '../lib/traffic-core/city-peds.mjs'
import {createCityTraffic} from '../lib/traffic-core/city.mjs'
import {roadTester} from '../lib/traffic-core/ped-network.mjs'
import {buildSidewalks, noSurfaceCrossing} from '../lib/traffic-core/sidewalks.mjs'
import {decodeFrame, encodeFrame, createViewState, PED_DRIFT_M} from '../lib/traffic-core/wire.mjs'
import {crossroads} from './lib/crossroads-fixture.mjs'

function fixture() {
  const world = crossroads()
  const walks = []
  for (const [dx, dz] of [
    [-1, 0],
    [1, 0],
    [0, -1],
    [0, 1],
  ])
    for (const side of [-5, 5]) {
      // Along the arm, `side` metres to one side of the centre line.
      const nx = -dz * side,
        nz = dx * side
      walks.push([dx * 8 + nx, dz * 8 + nz, dx * 190 + nx, dz * 190 + nz])
    }
  const lanes = world.raw.map((lane, i) => (i < walks.length ? {...lane, npcWalks: [walks[i]]} : lane))
  const cycle = {cls: 'cycleway', kind: 'nonmotor', offset: 1.5, width: 3, speedKmh: 20, oneway: false}
  const graph = {
    nodes: [...world.nodes, {id: 50, x: -190, z: 9}, {id: 51, x: -10, z: 9}],
    lanes: [...lanes, {id: 900, from: 50, to: 51, ...cycle}, {id: 901, from: 51, to: 50, ...cycle}],
    junctions: [world.junction],
    signals: [],
  }
  return {world, graph, onRoad: roadTester(world.net)}
}

function components(network) {
  const seen = new Set()
  let count = 0
  for (const n of network.nodes) {
    if (seen.has(n.id)) continue
    count++
    const stack = [n.id]
    seen.add(n.id)
    while (stack.length) {
      for (const e of network.nodes[stack.pop()].edges)
        for (const j of [network.edges[e].a, network.edges[e].b])
          if (!seen.has(j)) {
            seen.add(j)
            stack.push(j)
          }
    }
  }
  return count
}

test('sidewalk network: pieces, rounded corners and the four crosswalks make one walkable graph off the road', () => {
  const {graph, onRoad} = fixture()
  const net = buildSidewalks(graph, {onRoad})
  assert.equal(net.crossings, 4, 'every crosswalk links the kerbs on both sides')
  assert.equal(components(net), 1, 'corners and crossings join the eight sidewalks into one network')
  assert.ok(net.length > 8 * 175, `sidewalk length ${net.length}`)
  for (const e of net.edges) {
    if (e.kind !== 'walk') continue
    const a = net.nodes[e.a],
      b = net.nodes[e.b]
    for (let t = 0; t <= 1; t += 0.05)
      assert.ok(!onRoad(a.x + (b.x - a.x) * t, a.z + (b.z - a.z) * t), 'sidewalk edges stay off the carriageway')
  }
})

test('no surface crossings at Shizijie (underground passage)', () => {
  assert.ok(noSurfaceCrossing(-879.75, -169.63))
  assert.ok(!noSurfaceCrossing(-1414, -299))
})

test('walkers wander freely: own routes, stops, turn-backs, crossings, no overlap, never on the road', () => {
  const {world, graph, onRoad} = fixture()
  const peds = createCityPeds(graph, {
    net: world.net,
    seed: 3,
    tuning: {minNetwork: 50},
  })
  const player = {x: 0, z: 0, fresh: true, wants: true}
  const routes = new Map()
  let time = 0,
    minPair = Infinity,
    onRoadSteps = 0
  for (let tick = 0; tick < 3000; tick++) {
    time += 0.1
    peds.manage({
      players: [player],
      nearestPlayer2: () => 0,
      hidden: () => true,
      hour: 17,
      tick,
    })
    peds.step(0.1, {time})
    for (const p of peds.peds) {
      const edge = p.path[p.seg].edge
      const list = routes.get(p.id) ?? []
      if (list.at(-1) !== edge) list.push(edge)
      routes.set(p.id, list)
      if (p.path[p.seg].kind === 'walk' && onRoad(p.x, p.z)) onRoadSteps++
    }
    const list = peds.peds
    for (let i = 0; i < list.length; i++)
      for (let j = i + 1; j < list.length; j++)
        minPair = Math.min(minPair, Math.hypot(list[i].x - list[j].x, list[i].z - list[j].z))
  }
  assert.ok(peds.peds.length >= 20, `walkers: ${peds.peds.length}`)
  assert.equal(peds.peds.filter(p => p.done).length, 0, 'nobody runs out of path')
  // Walkers that came a way (≥ 4 edges) do not all take one route (the fixture has only 8 sidewalks and 4
  // crossings, so some repeat).
  const long = [...routes.values()].filter(r => r.length >= 4)
  const distinct = new Set(long.map(r => r.join(',')))
  assert.ok(long.length >= 10 && distinct.size >= 8, `own routes: ${distinct.size} of ${long.length}`)
  const c = peds.counters
  assert.ok(c.stops > 5, `stops ${c.stops}`)
  assert.ok(c.turnBacks > 3, `turn-backs ${c.turnBacks}`)
  assert.ok(c.crossings > 3, `crossings ${c.crossings}`)
  assert.ok(minPair > 0.45, `closest pair ${minPair.toFixed(2)} m`)
  assert.equal(onRoadSteps, 0, 'walkers on a sidewalk never stand on the carriageway')
  const paces = peds.peds.map(p => p.pace)
  assert.ok(Math.max(...paces) - Math.min(...paces) > 0.4, 'paces differ')
  // The player leaves: everyone is recycled where nobody sees them.
  for (let tick = 3000; tick < 3010; tick++)
    peds.manage({
      players: [],
      nearestPlayer2: () => 1e9,
      hidden: () => true,
      hour: 17,
      tick,
    })
  assert.equal(peds.peds.length, 0)
})

test('wire: walkers are dead-reckoned, re-sent when off by 12 cm or turning, flagged as server-hosted', () => {
  const view = createViewState()
  const sent = []
  let x = 100,
    yaw = 0
  for (let tick = 0; tick < 40; tick++) {
    if (tick === 25) yaw = Math.PI / 2 // turns a corner
    x += yaw === 0 ? 0.13 : 0
    const z = 100 + (yaw === 0 ? 0 : (tick - 25) * 0.13)
    const frame = encodeFrame(
      view,
      [
        {
          id: 7,
          x,
          z,
          yaw,
          v: 1.3,
          indicator: 'none',
          brake: false,
          conn: false,
          lane: 0,
          kind: 'person',
          ped: true,
        },
      ],
      {time: tick * 100, originX: 0, originZ: 0, peds: true},
    )
    if (!frame) continue
    const decoded = decodeFrame(frame)
    assert.ok(decoded.peds, 'frame says the server hosts the walkers')
    for (const r of decoded.records) sent.push({tick, ...r})
  }
  assert.ok(sent.length <= 4, `records sent: ${sent.length}`)
  assert.ok(
    sent.some(r => r.tick === 25),
    'a turn is sent at once',
  )
  // Between records the client's guess (last record + speed × time along its heading) stays within the drift.
  const first = sent[0]
  const guess = first.x + Math.cos(first.yaw) * first.v * 2.4
  assert.ok(Math.abs(guess - (100 + 0.13 * 25)) < PED_DRIFT_M + 0.2)
})

test('city: walkers go out in the same frames as cars; a jumping player is fresh again', () => {
  const {graph} = fixture()
  let now = 0
  const city = createCityTraffic(graph, {
    now: () => now,
    pedTuning: {minNetwork: 50},
  })
  let persons = 0
  for (let tick = 0; tick < 60; tick++) {
    now += 100
    city.setPlayers([{id: 'a', x: 0, z: 0}])
    city.step(0.1, now)
    for (const {frame} of city.frames()) {
      const decoded = decodeFrame(frame)
      assert.ok(decoded.peds)
      persons += decoded.records.filter(r => r.kind === 'person').length
    }
  }
  assert.ok(persons > 5, `walkers sent: ${persons}`)
  assert.ok(city.admin().peds > 5)
  now += 10_000
  city.setPlayers([{id: 'a', x: 0, z: 0}])
  assert.equal(city.players.get('a').fresh, false)
  city.setPlayers([{id: 'a', x: 150, z: 0}])
  assert.equal(city.players.get('a').fresh, true, 'teleported: nothing drawn there yet')
  assert.equal(createCityTraffic(graph, {peds: false}).peds, null, 'peds: false keeps the walkers in the browser')
})

test('cycle tracks: the road beside one is ridden on it (against the flow only there); motorways are banned', () => {
  const {world, graph} = fixture()
  const net = world.net
  for (const lane of world.out('S').lanes) lane.cls = 'motorway'
  const marked = markBikeLanes(graph, net)
  assert.equal(marked.roads, 1)
  const west = net.lanes.get(world.in('W'))
  assert.equal(west.bikeLane, true)
  // Motor lane centre z = 1.5; the eastbound half of the track z = 10.5, the westbound half z = 7.5.
  assert.ok(Math.abs(west.bikeLat - 9) < 0.05, `on the track: ${west.bikeLat}`)
  assert.ok(Math.abs(west.bikeLatBack - 6) < 0.05, `against the flow on its other half: ${west.bikeLatBack}`)
  for (const arm of ['E', 'N', 'S']) assert.ok(!net.lanes.get(world.in(arm)).bikeLane, `${arm}: no cycle track`)
  assert.equal(world.out('S').noBikes, true)
  assert.ok(!world.out('N').noBikes)
})

test('city: riders ride around the player, keep moving, never against the flow in a motor lane', () => {
  const {graph} = fixture()
  let now = 0
  const city = createCityTraffic(graph, {now: () => now, pedTuning: {minNetwork: 50}, bikeTuning: {perKm: 40}})
  const ridden = new Map()
  let scooters = 0,
    flagged = 0
  for (let tick = 0; tick < 900; tick++) {
    now += 100
    city.setPlayers([{id: 'a', x: 0, z: 0}])
    city.step(0.1, now)
    for (const b of city.bikes.bikes) {
      ridden.set(b, (ridden.get(b) ?? 0) + b.v * 0.1)
      if (b.contra) {
        assert.equal(b.edge.type, 'lane', 'no junction against the flow')
        assert.ok(b.edge.link.lanes.at(-1).bikeLane, 'against the flow only beside a cycle track')
      }
    }
    for (const {frame} of city.frames()) {
      const decoded = decodeFrame(frame)
      if (decoded.bikes) flagged++
      scooters += decoded.records.filter(r => r.kind === 'scooter').length
    }
  }
  assert.ok(city.bikes.bikes.length >= 4, `riders: ${city.bikes.bikes.length}`)
  assert.ok(flagged > 800 && scooters > 10, `frames say riders are hosted (${flagged}), riders sent (${scooters})`)
  const moving = [...ridden].filter(([b, m]) => m > 20 && city.bikes.bikes.includes(b)).length
  assert.ok(moving >= city.bikes.bikes.length * 0.6, `riders that rode on: ${moving} of ${city.bikes.bikes.length}`)
  assert.ok(city.bikes.counters.onTrack > 0, 'some start on the cycle track')
  assert.equal(city.admin().riders.cycleTrackRoads, 1)
  assert.equal(createCityTraffic(graph, {bikes: false}).bikes, null, 'bikes: false keeps the riders in the browser')
})
