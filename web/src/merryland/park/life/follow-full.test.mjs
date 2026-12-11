// IDOK-644 人群跟随（12-06 tpfreeze）：环内候选全排满时，followPlayer 剔除被拒候选后收手，不死循环。
import assert from 'node:assert/strict'
import test from 'node:test'
import { MLD_PARK, returnDoorPoint } from '../../contract.ts'
import { QUEUE_ROUNDS } from '../core/types.ts'
import { getPathQuery } from '../core/paths.ts'
import { legacyQueueId } from '../dress/queue-signs.ts'
import { pathEdgeDist, planQueueMazes, withMazeQueues } from '../dress/queue-maze.ts'
import { planEnclosures, riderGeoOf, withEnclosureQueues } from '../dress/enclosure.ts'
import { FLOW_BIG, rideDuration } from '../play/ride-flow.ts'
import { createCrowdSim, CROWD_TIER, FOLLOW } from './sim.ts'

const SEED = 20260644

/** 构造单条笔直园路（x ∈ [0, lengthM], z = 0），让环内候选与远处可挪游客分布完全可控。 */
function makeLinePaths(lengthM) {
  const clampX = x => (x < 0 ? 0 : x > lengthM ? lengthM : x)
  const graph = {
    nodes: [
      { id: 0, x: 0, z: 0 },
      { id: 1, x: lengthM, z: 0 },
    ],
    edges: [
      {
        id: 0,
        a: 0,
        b: 1,
        kind: 'walk',
        lengthM,
        widthM: 4,
        points: [
          [0, 0],
          [lengthM, 0],
        ],
      },
    ],
    adjacency: [[0], [0]],
  }
  return {
    graph,
    nearest(x, z, maxDist = Infinity) {
      const s = clampX(x)
      const dist = Math.hypot(x - s, z)
      return dist <= maxDist ? { edge: 0, s, dist } : null
    },
    pointAt(_edge, s) {
      return { x: clampX(s), z: 0, dx: 1, dz: 0 }
    },
    route(from, to) {
      const s0 = clampX(from[0])
      const s1 = clampX(to[0])
      return { edges: [0], points: [[s0, 0], [s1, 0]], lengthM: Math.abs(s1 - s0) }
    },
  }
}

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

test('合成场景（瞬移）：环内只有短队项目，瞬移补人排满后直接收手且不超容量', () => {
  // 修前这里会死循环：瞬移补满环内短队项目后 need 仍大于 0，只 continue 不剔候选会卡死主线程
  const paths = makeLinePaths(2000)
  const dests = [
    // 目标点 [60, 0] 的 24–90 m 环内只放短队项目，覆盖 !canQueue 与 !(attractionGain > 0) 两种拒绝条件
    { id: 'test.short-a', at: [25, 0], weight: 2, kind: 'attraction', queue: [[25, 0], [26.5, 0]], capacity: 2, rounds: 1, cycleS: 600 },
    { id: 'test.short-b', at: [90, 0], weight: 2, kind: 'attraction', queue: [[90, 0], [90.8, 0]], capacity: 1, rounds: 1, cycleS: 600 },
    { id: 'china.shenma', at: [95, 0], weight: 2, kind: 'attraction', queue: [[95, 0], [98.6, 0]], capacity: 2, rounds: 1, cycleS: 600 },
    // 远处驻足点（> 140 m），保证 nextDonor 始终能找到可挪游客
    { id: 'far.linger-1', at: [1500, 0], weight: 10, kind: 'linger' },
    { id: 'far.linger-2', at: [1700, 0], weight: 10, kind: 'linger' },
    { id: 'far.linger-3', at: [1900, 0], weight: 10, kind: 'linger' },
  ]
  const sim = createCrowdSim({ paths, destinations: dests, tier: 'mobile', seed: SEED, spawn: [[1700, 0]] })

  // 先在远处推进 10 s，确立 lastFx 并把人流留在远处
  for (let k = 0; k < 20; k++) sim.step(0.5, [1700, 0], 0, [1, 0])

  // 瞬移到 [60, 0] 触发一次性补满（cap = 36，远超 3 个短队合计容量）
  sim.step(1 / 30, [60, 0], 0, [1, 0])

  // 队已满后再切回远处并二次瞬移，验证开局即全满也能直接收手
  sim.step(1 / 30, [1700, 0], 0, [1, 0])
  sim.step(1 / 30, [60, 0], 0, [1, 0])

  assert.equal(sim.agents.length, CROWD_TIER.mobile.simulated, '总人数不变')
  assert.equal(sim.queueLength('test.short-a'), 2, '短队 A 应排满且不超过容量 2')
  assert.equal(sim.queueLength('test.short-b'), 1, '短队 B 应排满且不超过容量 1')
  assert.ok(sim.queueLength('china.shenma') <= 5, '已登记项目不超过迷宫队位 5')

  for (const id of ['test.short-a', 'test.short-b', 'china.shenma']) {
    const queued = sim.agents.filter(a => a.activity === 'queue' && a.target === id).length
    assert.equal(queued, sim.queueLength(id), `${id} 排队游客计数与 queueLength 一致`)
  }
})

test('真实园区（移动档瞬移）：正门稳定后瞬移到 (-55, 32) 朝东，连续 3 帧正常返回', async () => {
  // 修前这里会死循环：移动档瞬移到 (-55, 32) 朝东时，90 m 内候选项目全排满后首帧卡死
  const { paths, dests } = await buildPark()
  const sim = createCrowdSim({
    paths,
    destinations: dests,
    tier: 'mobile',
    seed: SEED,
    spawn: [[MLD_PARK.arrival.x, MLD_PARK.arrival.z]],
  })

  // 先在正门附近以 30 Hz 步进 3 s 稳定
  const gate = [MLD_PARK.arrival.x, MLD_PARK.arrival.z]
  for (let k = 0; k < 90; k++) sim.step(1 / 30, gate, 0, [0, -1])

  // 瞬移到实机复现点 (-55, 32)、朝东，连跑 3 帧
  const target = [-55, 32]
  const facing = [1, 0]
  for (let k = 0; k < 3; k++) sim.step(1 / 30, target, 0, facing)

  assert.equal(sim.agents.length, CROWD_TIER.mobile.simulated, '总人数不变')
  for (const a of sim.agents) {
    assert.ok(Number.isFinite(a.x) && Number.isFinite(a.z), `游客 #${a.id} 坐标非法`)
  }
})

test('平时走路（非瞬移）：视野外候选全是排满项目，慢走 60 帧多次补人 tick 均正常返回', () => {
  // 修前这里会死循环：慢走脱开首帧兜底点后，视野外只剩排满的短队项目，平时 0.5 s 补人 tick 会卡死
  const paths = makeLinePaths(2000)
  const dests = [
    // 首帧兜底驻足点（距起点 89.9 m，往东走 > 1.2 m 后连同其落位游客一起掉出 90 m 半径）
    { id: 'west.edge', at: [0.5, 0], weight: 20, kind: 'linger' },
    // 视野外（相机在玩家西侧 6 m，两项目在西侧 35–48 m）全是容量为 1 的短队项目
    { id: 'walk.full-a', at: [45, 0], weight: 2, kind: 'attraction', queue: [[45, 0], [45.8, 0]], capacity: 1, rounds: 1, cycleS: 600 },
    { id: 'walk.full-b', at: [55, 0], weight: 2, kind: 'attraction', queue: [[55, 0], [55.8, 0]], capacity: 1, rounds: 1, cycleS: 600 },
    // 视野内（东侧约 40 m）放驻足点，平时走路按视野将其跳过、不参与补人兜底
    { id: 'east.inview', at: [130, 0], weight: 0.5, kind: 'linger' },
    // 远处驻足点，保证 > 140 m 外始终有可挪游客
    { id: 'far.linger-1', at: [1500, 0], weight: 10, kind: 'linger' },
    { id: 'far.linger-2', at: [1700, 0], weight: 10, kind: 'linger' },
    { id: 'far.linger-3', at: [1900, 0], weight: 10, kind: 'linger' },
  ]
  const sim = createCrowdSim({ paths, destinations: dests, tier: 'mobile', seed: SEED, spawn: [[1700, 0]] })

  const facing = [1, 0]
  // 首帧定位（瞬移有 west.edge 兜底，修前也可正常返回）
  sim.step(1 / 30, [90.4, 0], 0, facing)

  // 每帧往东只挪 0.04 m（非瞬移），连续 60 帧（2 s，覆盖多次 0.5 s 补人 tick）
  let pos = [90.4, 0]
  for (let k = 1; k <= 60; k++) {
    pos = [90.4 + k * 0.04, 0]
    sim.step(1 / 30, pos, 0, facing)
  }

  assert.equal(sim.agents.length, CROWD_TIER.mobile.simulated, '总人数不变')
  assert.equal(sim.queueLength('walk.full-a'), 1, '视野外项目 A 应排满且不超过容量 1')
  assert.equal(sim.queueLength('walk.full-b'), 1, '视野外项目 B 应排满且不超过容量 1')
  const local = sim.agents.filter(a => Math.hypot(a.x - pos[0], a.z - pos[1]) <= FOLLOW.mobile.r).length
  assert.ok(local < FOLLOW.mobile.want, `慢走后身边仍缺人（${local} < ${FOLLOW.mobile.want}），确已触发补人循环`)
})
