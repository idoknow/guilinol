// IDOK-644 V1 乘坐流程接人群：开了 flow 的项目，NPC 走「排队 → 上客闸 → 上座 → 下客 → 出口通道 → 出口闸 → 园路」，
// 不瞬移、按到队先后放行；玩家与 NPC 同一条队，轮到时带座位号。
import assert from 'node:assert/strict'
import test from 'node:test'
import { getPathQuery } from '../core/paths.ts'
import { legacyQueueId } from '../dress/queue-signs.ts'
import { pathEdgeDist, planQueueMazes } from '../dress/queue-maze.ts'
import { planEnclosures, riderGeoOf } from '../dress/enclosure.ts'
import { FLOW_BLEND_MPS, FLOW_WALK_MPS, rideDuration } from '../play/ride-flow.ts'
import { createCrowdSim } from './sim.ts'

const DT = 0.1
const WALKING = new Set(['queue', 'gate', 'exit', 'leaving'])

async function carousel() {
  const specs = []
  for (const l of ['gate', 'china', 'west', 'dream', 'pirate', 'pacific', 'europe', 'mantuoluo']) {
    const mod = await import(`../lands/${l}/spec.ts`)
    specs.push(Object.values(mod).find(v => v && typeof v === 'object' && Array.isArray(v.attractions)))
  }
  const attractions = specs.flatMap(s => s.attractions)
  const extra = specs.flatMap(s => s.obstacles).filter(o => !legacyQueueId(o.label))
  const paths = getPathQuery()
  const mazes = planQueueMazes(attractions, paths, extra)
  const flows = new Map([['china.carousel', {}]])
  const enc = planEnclosures({ edgeDist: pathEdgeDist(paths), extra, mazes, attractions, flows })
  const a = attractions.find(x => x.id === 'china.carousel')
  const e = enc.get(a.id)
  const geo = riderGeoOf(e, mazes.get(a.id))
  const dests = [
    { id: a.id, at: a.entrance, weight: 30, kind: 'attraction', queue: geo.queue, capacity: a.capacity, rounds: 2, cycleS: a.cycleS, land: 'china', flow: { geo, rideS: rideDuration(a.cycleS) } },
    { id: 'linger', at: [a.entrance[0] + 30, a.entrance[1]], weight: 1, kind: 'linger', land: 'china' },
  ]
  return { a, e, geo, paths, dests }
}

test('NPC 走流程：阶段顺序对、走路阶段不超速（无瞬移）、按到队先后过闸、出口闸外回园路', async () => {
  const { a, geo, paths, dests } = await carousel()
  const sim = createCrowdSim({ paths, destinations: dests, tier: 'mobile', seed: 644 })
  const focus = [geo.arch.x, geo.arch.z]
  const n = sim.agents.length
  const last = new Array(n).fill(null)
  const px = new Float64Array(n)
  const pz = new Float64Array(n)
  const seq = new Map()
  const joined = []
  /** 每趟：入队帧 / 过闸帧。 */
  const visits = []
  const visit = new Map()
  const gated = []
  const released = new Set()
  const fails = []
  for (let k = 0; k < 900 / DT; k++) {
    for (let i = 0; i < n; i++) {
      px[i] = sim.agents[i].x
      pz[i] = sim.agents[i].z
    }
    sim.step(DT, focus, 0)
    for (let i = 0; i < n; i++) {
      const st = sim.flowStage(i)
      const prev = last[i]
      if (st !== prev) {
        if (st) {
          const s = seq.get(i) ?? []
          s.push(st)
          seq.set(i, s)
          if (st === 'queue' && prev === null) {
            joined.push(i)
            const v = { i, join: k, gate: -1, group: sim.flowGroup(i) }
            visits.push(v)
            visit.set(i, v)
          }
          if (st === 'gate') {
            gated.push(i)
            visit.get(i).gate = k
          }
        } else if (prev === 'exit') released.add(i)
        last[i] = st
      }
      const d = Math.hypot(sim.agents[i].x - px[i], sim.agents[i].z - pz[i])
      // 走路阶段 ≤ 走速；上下座过渡 ≤ 过渡速（V1 车上隐去）；同帧换段多给 0.05 m
      if (st && prev && st === prev && WALKING.has(st) && d > FLOW_WALK_MPS * DT + 1e-6) fails.push(`${i} ${st} 位移 ${d.toFixed(3)}`)
      if (st && prev && st === prev && !WALKING.has(st) && d > FLOW_BLEND_MPS * 1.5 * DT + 0.05) fails.push(`${i} ${st} 位移 ${d.toFixed(3)}`)
    }
  }
  assert.deepEqual(fails.slice(0, 5), [])
  assert.ok(joined.length >= a.capacity * 2, `入队 ${joined.length} 人`)
  assert.ok(released.size >= a.capacity, `走完全程 ${released.size} 人`)
  // 先到先上（V2 按组）：组的到队 = 组里第一个人入队那帧（后到的组员插到组里）；早一批过闸的组到队不晚于晚一批的，
  // 唯一例外是单人补空（前面的组整组放不下等下一班时，后面的单人先补空座）。同帧入队 / 同批过闸的并列。
  const done = visits.filter(v => v.gate >= 0)
  const gj = new Map()
  for (const v of visits) if (v.group >= 0) gj.set(v.group, Math.min(gj.get(v.group) ?? Infinity, v.join))
  const arrive = v => (v.group >= 0 ? gj.get(v.group) : v.join)
  const bad = []
  for (const u of done) for (const v of done) if (u.gate < v.gate && arrive(u) > arrive(v) && u.group >= 0) bad.push(`${u.i}(组${u.group} 入${arrive(u)} 闸${u.gate}) 先于 ${v.i}(入${arrive(v)} 闸${v.gate})`)
  assert.deepEqual(bad, [], '过闸顺序不是到队顺序')
  // 单人补空只在前面有组等下一班时：插到前面的单人，被越过的都是组员
  for (const u of done) for (const v of done) if (u.gate < v.gate && arrive(u) > arrive(v) && u.group < 0) assert.ok(v.group >= 0, `单人 ${u.i} 越过了单人 ${v.i}`)
  assert.ok(visits.some(v => v.group >= 0), '队里没有成组的游客')
  for (const i of released) {
    const s = seq.get(i).join('>')
    assert.match(s, /^queue>gate>load>seating>ride>landed>unseating>exit/, `${i} 阶段 ${s}`)
  }
  // NPC 放行不再瞬移到设施中心
  for (const i of released) assert.notEqual(sim.agents[i].activity, 'ride')
})

test('玩家与 NPC 同一条队：joinQueue 排在 NPC 之后，轮到时 boarded 带座位号', async () => {
  const { a, geo, paths, dests } = await carousel()
  const sim = createCrowdSim({ paths, destinations: dests, tier: 'mobile', seed: 7 })
  const focus = [geo.arch.x, geo.arch.z]
  for (let k = 0; k < 120 / DT; k++) sim.step(DT, focus, 0)
  const before = sim.queueLength(a.id)
  const ahead = sim.joinQueue(a.id)
  assert.equal(ahead, before, '玩家没排在队尾')
  let boarded = null
  let lastAhead = ahead
  for (let k = 0; k < 900 / DT && !boarded; k++) {
    sim.step(DT, focus, 0)
    const q = sim.playerQueue()
    if (!q) continue
    if (q.boarded) boarded = q
    else {
      assert.ok(q.ahead <= lastAhead, '前面人数变多了')
      lastAhead = q.ahead
    }
  }
  assert.ok(boarded, '一直没轮到玩家')
  assert.ok(boarded.seat >= 0 && boarded.seat < a.capacity, `座位号 ${boarded.seat}`)
})
