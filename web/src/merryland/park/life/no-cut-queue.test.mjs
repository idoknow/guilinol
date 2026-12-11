// IDOK-644 排队不穿人：外来游客不进任何项目的排队车道；入队只从牌坊进、按队序走，不从闸边斜穿迷宫。
// 老板实机（木马）：「行人乱串，外来行人插入队伍又出去」——根因是 NPC 园路接入点按上客闸找，到点后直线走去牌坊，斜穿整座迷宫。
import assert from 'node:assert/strict'
import test from 'node:test'
import {returnDoorPoint} from '../../contract.ts'
import {QUEUE_ROUNDS} from '../core/types.ts'
import {getPathQuery} from '../core/paths.ts'
import {legacyQueueId} from '../dress/queue-signs.ts'
import {pathEdgeDist, planQueueMazes, withMazeQueues} from '../dress/queue-maze.ts'
import {planEnclosures, riderGeoOf, withEnclosureQueues} from '../dress/enclosure.ts'
import {FLOW_BIG, rideDuration} from '../play/ride-flow.ts'
import {archOutOf, flowJoinRoad} from './join-road.ts'
import {createCrowdSim} from './sim.ts'

/** 真园区目的地（crowd.ts destinationsOf 同口径；迷宫 / 围合按当前规划实时算，不写死坐标）。 */
let parkOnce
const park = () => (parkOnce ??= buildPark())
async function buildPark() {
  const specs0 = []
  for (const l of ['gate', 'china', 'west', 'dream', 'pirate', 'pacific', 'europe', 'mantuoluo']) {
    const mod = await import(`../lands/${l}/spec.ts`)
    specs0.push(Object.values(mod).find(v => v && typeof v === 'object' && Array.isArray(v.attractions)))
  }
  const attractions = specs0.flatMap(s => s.attractions)
  const extra = specs0.flatMap(s => s.obstacles).filter(o => !legacyQueueId(o.label))
  const paths = getPathQuery()
  const mazes = planQueueMazes(attractions, paths, extra)
  const enc = planEnclosures({
    edgeDist: pathEdgeDist(paths),
    extra,
    mazes,
    attractions,
    flows: new Map(attractions.map(a => [a.id, {}])),
  })
  const specs = withEnclosureQueues(withMazeQueues(specs0, mazes), enc)
  const dests = []
  const geos = []
  for (const spec of specs) {
    const draw = spec.crowd.draw
    const land = spec.id
    for (const a of spec.attractions) {
      if (a.queue.length < 2 || a.capacity <= 0) continue
      const e = enc.get(a.id)
      const m = mazes.get(a.id)
      const flow =
        e && m
          ? {
              geo: riderGeoOf(e, m),
              big: a.site ? FLOW_BIG[a.site] : undefined,
              rideS: rideDuration(a.cycleS),
            }
          : undefined
      const w = 2.2 * draw * (a.kind === 'transport' ? 1.5 : 1) * (1 + 0.15 * a.thrill)
      dests.push({
        id: a.id,
        at: a.entrance,
        weight: w,
        kind: 'attraction',
        queue: flow ? flow.geo.queue : a.queue,
        capacity: a.capacity,
        rounds: QUEUE_ROUNDS[a.kind],
        cycleS: a.cycleS,
        land,
        flow,
      })
      if (flow) geos.push({id: a.id, geo: flow.geo})
    }
    spec.crowd.linger.forEach((p, i) =>
      dests.push({
        id: `${land}.linger-${i}`,
        at: p,
        weight: 1.2 * draw,
        kind: 'linger',
        land,
      }),
    )
    for (const b of spec.beats) {
      const filler = /\.road-\d+$/.test(b.id)
      if (b.kind === 'photo')
        dests.push({
          id: b.id,
          at: b.at,
          weight: 1.5 * draw,
          kind: 'photo',
          land,
        })
      else if (b.kind === 'look' || b.kind === 'buy')
        dests.push({
          id: b.id,
          at: b.at,
          weight: (filler ? 0.12 : 0.5) * draw,
          kind: 'linger',
          land,
        })
      else if (b.kind === 'rest')
        dests.push({
          id: b.id,
          at: b.at,
          weight: 0.6 * draw,
          kind: 'bench',
          land,
        })
    }
  }
  const door = returnDoorPoint()
  dests.push({id: 'exit-0', at: [door.x, door.z], weight: 0.4, kind: 'exit'})
  return {paths, dests, geos}
}

const inZone = (geo, x, z) =>
  (geo.queueZones ?? []).some(zn => {
    const dx = x - zn.x
    const dz = z - zn.z
    const c = Math.cos(zn.yaw)
    const s = Math.sin(zn.yaw)
    return Math.abs(dx * c - dz * s) < zn.hw && Math.abs(dx * s + dz * c) < zn.hd
  })
const side = (a, b, p) => (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])
const crosses = (p, q, a, b) => side(a, b, p) * side(a, b, q) < 0 && side(p, q, a) * side(p, q, b) < 0

test('排队不穿人：每个流程项目的园路接入点直线走到牌坊外点，不穿全园任何栏、不进任何排队区', async () => {
  const {paths, geos} = await park()
  assert.ok(geos.length >= 15, `流程项目数 ${geos.length}`)
  const walls = geos.flatMap(g => g.geo.walls ?? [])
  const bad = []
  for (const {id, geo} of geos) {
    const hit = flowJoinRoad(paths, geo)
    assert.ok(hit, `${id} 没有园路接入点`)
    const r = paths.pointAt(hit.edge, hit.s)
    const p = [r.x, r.z]
    const ao = archOutOf(geo)
    const nWall = walls.filter(w => crosses(p, ao, w.a, w.b)).length
    const n = Math.ceil(Math.hypot(ao[0] - p[0], ao[1] - p[1]) / 0.25)
    let nZone = 0
    for (let k = 0; k < n; k++) {
      const x = p[0] + ((ao[0] - p[0]) * k) / n
      const z = p[1] + ((ao[1] - p[1]) * k) / n
      if (geos.some(g => inZone(g.geo, x, z))) nZone++
    }
    if (nWall || nZone) bad.push(`${id} 穿栏 ${nWall} 进队区采样 ${nZone}`)
    assert.ok(hit.dist < 16, `${id} 接入点离牌坊外点 ${hit.dist.toFixed(1)} m`)
  }
  assert.deepEqual(bad, [])
})

test('排队不穿人：全园仿真 120 s，外来游客落进别家排队区 0 次，本队游客只从牌坊 / 队首闸进出排队区', async () => {
  const {paths, dests, geos} = await park()
  const sim = createCrowdSim({
    paths,
    destinations: dests,
    tier: 'mobile',
    seed: 20260644,
  })
  const N = sim.agents.length
  const zoneOf = (x, z) => geos.findIndex(g => inZone(g.geo, x, z))
  const near = (x, z, p, r) => Math.hypot(x - p[0], z - p[1]) < r
  const doorOk = (g, x, z) => near(x, z, [g.geo.arch.x, g.geo.arch.z], 2.2) || near(x, z, g.geo.queue[0], 2.5)
  const prevZone = new Int32Array(N)
  const prevX = new Float64Array(N)
  const prevZ = new Float64Array(N)
  for (let i = 0; i < N; i++) {
    prevZone[i] = zoneOf(sim.agents[i].x, sim.agents[i].z)
    prevX[i] = sim.agents[i].x
    prevZ[i] = sim.agents[i].z
  }
  const foreign = []
  const sideIn = []
  const sideOut = []
  const DT = 0.1
  // 焦点放木马牌坊跟前（老板截图处），近圈满频
  const focus = [167, 118]
  for (let k = 0; k < 1200; k++) {
    sim.step(DT, focus, 0, [0, -1])
    const t = (k + 1) * DT
    for (let i = 0; i < N; i++) {
      const a = sim.agents[i]
      const zi = zoneOf(a.x, a.z)
      const seat = sim.flowSeat(i)
      if (zi >= 0 && !(seat && seat.id === geos[zi].id) && foreign.length < 5)
        foreign.push(
          `t=${t.toFixed(1)} #${i} ${a.activity}→${a.target} 落在 ${geos[zi].id} 排队区 @${a.x.toFixed(1)},${a.z.toFixed(1)}`,
        )
      // 开局铺队（t < 0.5 s）与远处瞬移（≥ 30 m，显示层同口径直接换位）不算走进走出
      const tele = Math.hypot(a.x - prevX[i], a.z - prevZ[i]) >= 30
      if (zi !== prevZone[i] && !tele && t >= 0.5) {
        // NPC 只从牌坊进（不从队首闸插进来）；出只在牌坊 / 队首闸（放行过闸）
        // 例外：本项目已放行的人在队首闸边（上座点同点叠人第二排 stackOffset 向后 0.6 m，满座放行时常见），不算插进来
        const boardBack = zi >= 0 && seat && seat.id === geos[zi].id && near(a.x, a.z, geos[zi].geo.queue[0], 2.5)
        if (zi >= 0 && !boardBack && !near(a.x, a.z, [geos[zi].geo.arch.x, geos[zi].geo.arch.z], 2.2) && sideIn.length < 5)
          sideIn.push(`t=${t.toFixed(1)} #${i} 从 ${prevX[i].toFixed(1)},${prevZ[i].toFixed(1)} 横穿进 ${geos[zi].id}`)
        const pz = prevZone[i]
        if (pz >= 0 && !doorOk(geos[pz], prevX[i], prevZ[i]) && sideOut.length < 5)
          sideOut.push(`t=${t.toFixed(1)} #${i} 从 ${geos[pz].id} 中途横穿出去 → ${a.x.toFixed(1)},${a.z.toFixed(1)}`)
      }
      prevZone[i] = zi
      prevX[i] = a.x
      prevZ[i] = a.z
    }
  }
  assert.deepEqual(foreign, [], '外来游客落进排队区')
  assert.deepEqual(sideIn, [], '本队游客不从牌坊进排队区')
  assert.deepEqual(sideOut, [], '本队游客中途横穿出排队区')
})
