import assert from 'node:assert/strict'
import test from 'node:test'
import { MLD_PARK, returnDoorPoint } from '../../contract.ts'
import { QUEUE_ROUNDS } from '../core/types.ts'
import { getPathQuery } from '../core/paths.ts'
import { legacyQueueId } from '../dress/queue-signs.ts'
import { pathEdgeDist, planQueueMazes, withMazeQueues } from '../dress/queue-maze.ts'
import { planEnclosures, riderGeoOf, withEnclosureQueues } from '../dress/enclosure.ts'
import { FLOW_BIG, rideDuration } from '../play/ride-flow.ts'
import { createCrowdSim } from './sim.ts'
import { playerBatch } from './ride-groups.ts'

// [项目, 玩家那班 NPC 至少占 (容量 - 1) 的比例]。大设施（秋千）瞬移后 13–19 s 就开窗，补人走不到，只断言撒座。
const RIDES = [
  ['mantuoluo.cruise', 0.6],
  ['china.shenma', 0.5],
  ['china.swing', 0],
]
// 单节座位布局（seatLayout 没登记节）的项目：玩家那班座位撒开，最长连续空座 ≤ ceil(C / T) + 1。
const SPREAD = new Set(['china.shenma', 'china.swing'])
const SEED = 20260644
const DT = 0.1
const MAX_STEPS = 4000
const FACE = [1, 0]

/** 搭建真园区全量目的地（与 demand.test.mjs 同口径）。 */
async function buildPark() {
  const lands = ['gate', 'china', 'west', 'dream', 'pirate', 'pacific', 'europe', 'mantuoluo']
  const mods = await Promise.all(lands.map(l => import(`../lands/${l}/spec.ts`)))
  const specs0 = mods.map(mod => Object.values(mod).find(v => v && typeof v === 'object' && Array.isArray(v.attractions)))
  const attractions = specs0.flatMap(s => s.attractions)
  const extra = specs0.flatMap(s => s.obstacles).filter(o => !legacyQueueId(o.label))
  const paths = getPathQuery()
  const mazes = planQueueMazes(attractions, paths, extra)
  const enc = planEnclosures({ edgeDist: pathEdgeDist(paths), extra, mazes, attractions, flows: new Map(attractions.map(a => [a.id, {}])) })
  const specs = withEnclosureQueues(withMazeQueues(specs0, mazes), enc)
  const dests = []
  for (const spec of specs) {
    const draw = spec.crowd.draw
    const land = spec.id
    for (const a of spec.attractions) {
      if (a.queue.length < 2 || a.capacity <= 0) continue
      const e = enc.get(a.id)
      const m = mazes.get(a.id)
      const flow = e && m ? { geo: riderGeoOf(e, m), big: a.site ? FLOW_BIG[a.site] : undefined, rideS: rideDuration(a.cycleS) } : undefined
      const w = 2.2 * draw * (a.kind === 'transport' ? 1.5 : 1) * (1 + 0.15 * a.thrill)
      dests.push({ id: a.id, at: a.entrance, weight: w, kind: 'attraction', queue: flow ? flow.geo.queue : a.queue, capacity: a.capacity, rounds: QUEUE_ROUNDS[a.kind], cycleS: a.cycleS, land, flow })
    }
    spec.crowd.linger.forEach((p, i) => dests.push({ id: `${land}.linger-${i}`, at: p, weight: 1.2 * draw, kind: 'linger', land }))
    for (const b of spec.beats) {
      const filler = /\.road-\d+$/.test(b.id)
      if (b.kind === 'photo') dests.push({ id: b.id, at: b.at, weight: 1.5 * draw, kind: 'photo', land })
      else if (b.kind === 'look' || b.kind === 'buy') dests.push({ id: b.id, at: b.at, weight: (filler ? 0.12 : 0.5) * draw, kind: 'linger', land })
      else if (b.kind === 'rest') dests.push({ id: b.id, at: b.at, weight: 0.6 * draw, kind: 'bench', land })
    }
  }
  const door = returnDoorPoint()
  dests.push({ id: 'exit-0', at: [door.x, door.z], weight: 0.4, kind: 'exit' })
  return { paths, dests }
}

const { paths, dests } = await buildPark()

function runEmptyCarCase(id, tier, frac, checkSpawns) {
  const d = dests.find(x => x.id === id)
  assert.ok(d, `未找到项目 ${id}`)

  const sim = createCrowdSim({
    paths,
    destinations: dests,
    tier,
    seed: SEED,
    spawn: [[MLD_PARK.arrival.x, MLD_PARK.arrival.z]],
  })

  const a0 = [MLD_PARK.arrival.x, MLD_PARK.arrival.z]
  const f = d.at
  for (let k = 0; k < 300; k++) sim.step(DT, a0, 0, FACE)
  for (let k = 0; k < 15; k++) sim.step(DT, f, 0, FACE)

  const old = playerBatch(id)
  sim.joinQueue(id)

  const n = sim.agents.length
  const prevX = checkSpawns ? new Float64Array(n) : null
  const prevZ = checkSpawns ? new Float64Array(n) : null
  const prevAct = checkSpawns ? new Array(n) : null
  const spawns = checkSpawns ? [] : null

  let pb = null
  for (let step = 0; step < MAX_STEPS; step++) {
    if (checkSpawns) {
      for (let i = 0; i < n; i++) {
        const a = sim.agents[i]
        prevX[i] = a.x
        prevZ[i] = a.z
        prevAct[i] = a.activity
      }
    }

    sim.step(DT, f, 0, FACE)

    if (checkSpawns) {
      for (let i = 0; i < n; i++) {
        const pa = prevAct[i]
        if (pa === 'ride' || pa === 'board' || pa === 'exit') continue
        const a = sim.agents[i]
        if (Math.hypot(a.x - prevX[i], a.z - prevZ[i]) > 5) {
          spawns.push({ i, x: a.x, z: a.z })
        }
      }
    }

    const b = playerBatch(id)
    if (b && b !== old) {
      pb = b
      break
    }
  }

  if (!pb) assert.fail(`${id}（${tier}）等待玩家那班超时（400 s）`)

  const cap = d.capacity
  const npc = pb.seats.filter(s => s.kind === 'npc').length
  assert.ok(npc >= Math.floor((cap - 1) * frac), `${id} 玩家那班 NPC ${npc}/${cap}`)
  if (SPREAD.has(id)) {
    const used = pb.seats.map(s => s.seat).sort((x, y) => x - y)
    let gap = used[0]
    for (let k = 1; k < used.length; k++) gap = Math.max(gap, used[k] - used[k - 1] - 1)
    gap = Math.max(gap, cap - 1 - used[used.length - 1])
    const lim = Math.ceil(cap / used.length) + 1
    assert.ok(gap <= lim, `${id} 玩家那班 ${used.length}/${cap} 座最长连续空座 ${gap} > ${lim}`)
  }

  if (checkSpawns) {
    const ex = f[0] - FACE[0] * 6
    const ez = f[1] - FACE[1] * 6
    for (const s of spawns) {
      const dx = s.x - ex
      const dz = s.z - ez
      const dist = Math.hypot(dx, dz)
      const cos = dist > 0 ? (dx * FACE[0] + dz * FACE[1]) / dist : 1
      assert.ok(
        dist >= 15 && cos <= 0.3,
        `${id} agent[${s.i}] 在 (${s.x.toFixed(2)}, ${s.z.toFixed(2)}) 凭空出现且可见（dist=${dist.toFixed(2)}m, cos=${cos.toFixed(3)}）`,
      )
    }
  }
}

for (const [id, frac] of RIDES) {
  test(`desktop · ${id}：玩家班有足够 NPC 且不眼前凭空刷人`, () => {
    runEmptyCarCase(id, 'desktop', frac, true)
  })
}

const [, CRUISE_FRAC] = RIDES.find(([id]) => id === 'mantuoluo.cruise')
test('mobile · mantuoluo.cruise：玩家班有足够 NPC', () => {
  runEmptyCarCase('mantuoluo.cruise', 'mobile', CRUISE_FRAC, false)
})
