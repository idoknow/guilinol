// 服务端行人单测（人行道网、自由游走、兴趣下发的航位推算、city.mjs 接入）。纯 node，不要世界包。
//   npm run test:city-peds
// 十字路口夹具（scripts/lib/crossroads-fixture.mjs）：中心 (0,0)，x 东 z 南，四条 200 m 进口道，每个进口道外侧 6 m
// 有一条人行横道。这里给每条路两侧加上烘焙人行道中线（离路中心 5 m，从路口 8 m 到 190 m）。
import assert from 'node:assert/strict'
import {test} from 'node:test'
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
  const graph = {
    nodes: world.nodes,
    lanes,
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
