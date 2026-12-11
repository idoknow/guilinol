import test from 'node:test'
import assert from 'node:assert/strict'
import { performance } from 'node:perf_hooks'
import { MLD_PARK, MLD_SITES } from '../../contract.ts'
import { getPathQuery } from '../core/paths.ts'
import { QUEUE_ROUNDS } from '../core/types.ts'
import { CROWD_TIER, createCrowdSim } from './sim.ts'

const paths = getPathQuery()

/** 基于真实 MLD_SITES 与正门构建的 5 个测试目的地（含 1 条贴路排队折线）。 */
const DESTINATIONS = [
  {
    id: 'carousel',
    at: [MLD_SITES.carousel.x, MLD_SITES.carousel.z + 9.7],
    weight: 8,
    kind: 'attraction',
    // 沿旋转木马入口至广场主路 [211.1, 100.2] 的真实园路折线
    queue: [
      [MLD_SITES.carousel.x, MLD_SITES.carousel.z + 9.7],
      [211.1, 100.2],
    ],
    capacity: 3,
    cycleS: 5,
    land: 'china',
  },
  {
    id: 'marcoPlaza',
    at: [MLD_SITES.marcoPlaza.x, MLD_SITES.marcoPlaza.z],
    weight: 3,
    kind: 'linger',
    land: 'europe',
  },
  {
    id: 'pirateShip',
    at: [MLD_SITES.pirateShip.x, MLD_SITES.pirateShip.z],
    weight: 3,
    kind: 'photo',
    land: 'pirate',
  },
  {
    id: 'swingBench',
    // 建筑中心距园路 7.5 m，验证会自动锚定到入口园路而不越界
    at: [MLD_SITES.swing.x, MLD_SITES.swing.z],
    weight: 2,
    kind: 'bench',
    land: 'china',
  },
  {
    id: 'mainGateExit',
    at: [MLD_PARK.gate.x, MLD_PARK.gate.z],
    weight: 1,
    kind: 'exit',
    land: 'gate',
  },
]

const CAROUSEL_FOCUS = [MLD_SITES.carousel.x, MLD_SITES.carousel.z + 9.7]

test('CROWD_TIER 档位参数与总数恒定（含夜间）', () => {
  assert.deepEqual(CROWD_TIER.desktop, {
    simulated: 480,
    nearDraw: 120,
    midDraw: 300,
    nearHz: 30,
    farHz: 2,
  })
  assert.deepEqual(CROWD_TIER.mobile, {
    simulated: 240,
    nearDraw: 50,
    midDraw: 120,
    nearHz: 30,
    farHz: 2,
  })

  for (const tier of ['desktop', 'mobile']) {
    const sim = createCrowdSim({ paths, destinations: DESTINATIONS, tier, seed: 101 })
    const expected = CROWD_TIER[tier].simulated
    assert.equal(sim.agents.length, expected)

    let childCount = 0
    for (const a of sim.agents) {
      assert.equal(Number.isInteger(a.look), true)
      assert.ok(a.look >= 0 && a.look <= 255)
      assert.ok(a.speed >= 0.7 && a.speed <= 1.5)
      if (a.speed < 0.9) childCount++
    }
    assert.ok(childCount > 0 && childCount < expected * 0.3)

    // 推进至夜间状态，验证总数与活动计数和恒定
    for (let i = 0; i < 300; i++) sim.step(1 / 30, CAROUSEL_FOCUS, 0.85)
    assert.equal(sim.agents.length, expected)
    const counts = sim.activityCounts()
    const sum = Object.values(counts).reduce((acc, v) => acc + v, 0)
    assert.equal(sum, expected)
  }
})

test('确定性：同种子两次 600 步逐位一致，不同种子不一致', () => {
  const simA = createCrowdSim({ paths, destinations: DESTINATIONS, tier: 'desktop', seed: 2026 })
  const simB = createCrowdSim({ paths, destinations: DESTINATIONS, tier: 'desktop', seed: 2026 })
  const simC = createCrowdSim({ paths, destinations: DESTINATIONS, tier: 'desktop', seed: 9999 })

  for (let i = 0; i < 600; i++) {
    simA.step(1 / 30, CAROUSEL_FOCUS, 0.2)
    simB.step(1 / 30, CAROUSEL_FOCUS, 0.2)
    simC.step(1 / 30, CAROUSEL_FOCUS, 0.2)
  }

  let diffFromC = 0
  for (let i = 0; i < simA.agents.length; i++) {
    const a = simA.agents[i]
    const b = simB.agents[i]
    const c = simC.agents[i]
    assert.strictEqual(a.x, b.x)
    assert.strictEqual(a.z, b.z)
    assert.strictEqual(a.yaw, b.yaw)
    assert.strictEqual(a.edge, b.edge)
    assert.strictEqual(a.s, b.s)
    assert.strictEqual(a.activity, b.activity)
    assert.strictEqual(a.look, b.look)
    if (a.x !== c.x || a.z !== c.z) diffFromC++
  }
  assert.ok(diffFromC > simA.agents.length * 0.8)
})

test('600 步后全部游客保持在园路图上', () => {
  const sim = createCrowdSim({ paths, destinations: DESTINATIONS, tier: 'desktop', seed: 777 })
  for (let i = 0; i < 600; i++) {
    sim.step(1 / 30, CAROUSEL_FOCUS, 0.3)
  }

  assert.equal(sim.agents.length, CROWD_TIER.desktop.simulated)
  for (const a of sim.agents) {
    assert.ok(Number.isFinite(a.x) && Number.isFinite(a.z) && Number.isFinite(a.yaw))
    const maxDist = a.activity === 'walk' || a.activity === 'leave' ? 3 : 4
    const hit = paths.nearest(a.x, a.z, maxDist)
    assert.notEqual(
      hit,
      null,
      `agent#${a.id} (${a.activity}) at (${a.x.toFixed(2)}, ${a.z.toFixed(2)}) 偏离园路超过 ${maxDist} m`,
    )
  }
})

test('设施排队（queueLength > 0）、放行游玩（ride）后离开完整闭环', () => {
  const sim = createCrowdSim({ paths, destinations: DESTINATIONS, tier: 'desktop', seed: 42 })
  let maxQueue = 0
  const everQueued = new Set()
  const everRode = new Set()
  const leftRide = new Set()

  for (let step = 0; step < 900; step++) {
    sim.step(1 / 30, CAROUSEL_FOCUS, 0.1)
    const qLen = sim.queueLength('carousel')
    if (qLen > maxQueue) maxQueue = qLen
    // 只有一个 attraction，queueLength 必须与全局 queue 计数一致
    assert.equal(qLen, sim.activityCounts().queue)

    for (const a of sim.agents) {
      if (a.activity === 'queue') everQueued.add(a.id)
      if (a.activity === 'ride') {
        everRode.add(a.id)
      } else if (everRode.has(a.id)) {
        leftRide.add(a.id)
      }
    }
  }

  assert.ok(maxQueue > 0, '应有游客进入 carousel 排队队列')
  assert.ok(everQueued.size > 0, '应观测到 queue 状态')
  assert.ok(everRode.size > 0, '应有排队游客被放行进入 ride 状态')
  assert.ok(leftRide.size > 0, '应有游客结束 ride 后离开设施')
  assert.equal(sim.queueLength('not-exist'), 0)
})

test('nearAgents 返回数 <= max、按距离升序且支持复用 out 数组', () => {
  const sim = createCrowdSim({ paths, destinations: DESTINATIONS, tier: 'desktop', seed: 314 })
  for (let i = 0; i < 120; i++) sim.step(1 / 30, CAROUSEL_FOCUS, 0)

  const radius = 140
  const max = 25
  const near = sim.nearAgents(CAROUSEL_FOCUS, radius, max)
  assert.ok(near.length > 0 && near.length <= max)

  let prevDist = -1
  for (const a of near) {
    const d = Math.hypot(a.x - CAROUSEL_FOCUS[0], a.z - CAROUSEL_FOCUS[1])
    assert.ok(d <= radius + 1e-9)
    assert.ok(d >= prevDist - 1e-9, 'nearAgents 结果必须按距离升序')
    prevDist = d
  }

  const reused = []
  const ret = sim.nearAgents(CAROUSEL_FOCUS, radius, 8, reused)
  assert.strictEqual(ret, reused)
  assert.ok(ret.length <= 8)
  assert.deepEqual(
    ret.map(a => a.id),
    near.slice(0, ret.length).map(a => a.id),
  )
  assert.equal(sim.nearAgents(CAROUSEL_FOCUS, radius, 0).length, 0)
})

test('性能：desktop 400 人 1000 步 step(1/30) 跑完人数不变（MLD_PERF=1 再查用时 < 2000 ms）', () => {
  const sim = createCrowdSim({ paths, destinations: DESTINATIONS, tier: 'desktop', seed: 20260644 })
  const focus = [CAROUSEL_FOCUS[0], CAROUSEL_FOCUS[1]]
  const t0 = performance.now()
  for (let i = 0; i < 1000; i++) {
    focus[0] = CAROUSEL_FOCUS[0] + Math.sin(i * 0.02) * 30
    focus[1] = CAROUSEL_FOCUS[1] + Math.cos(i * 0.02) * 30
    sim.step(1 / 30, focus, 0.25)
  }
  const elapsedMs = performance.now() - t0
  assert.equal(sim.agents.length, CROWD_TIER.desktop.simulated)
  // 墙钟耗时没有确定工作量可替代（sim.step 内部无计数），只在 MLD_PERF=1 下守（perf-plan.sh）；死循环类回归由 node --test 超时兜底。
  console.log(`[life-j4.test] 400 人 1000 步：${elapsedMs.toFixed(1)} ms`)
  if (process.env.MLD_PERF === '1') {
    assert.ok(elapsedMs < 2000, `1000 步耗时 ${elapsedMs.toFixed(1)} ms 超过 2000 ms 上限`)
  }
})

test('IDOK-644 排队：游客至多 2 批；玩家 F 入队前面 ≤ 2 批、0–2 轮内放行上车，离队后队伍补位', () => {
  const sim = createCrowdSim({ paths, destinations: DESTINATIONS, tier: 'desktop', seed: 42 })
  const cap = DESTINATIONS[0].capacity
  for (let step = 0; step < 900; step++) {
    sim.step(1 / 30, CAROUSEL_FOCUS, 0.1)
    assert.ok(sim.queueLength('carousel') <= 2 * cap, `队长 ${sim.queueLength('carousel')} > ${2 * cap}`)
  }
  assert.equal(sim.joinQueue('marcoPlaza'), -1)
  const ahead = sim.joinQueue('carousel')
  assert.ok(ahead >= 0 && ahead <= 2 * cap)
  const q0 = sim.playerQueue()
  assert.equal(q0.boarded, false)
  assert.equal(q0.ahead, ahead)
  assert.ok(q0.round >= 1 && q0.round <= 3)
  assert.ok(Number.isFinite(q0.x) && Number.isFinite(q0.z))
  // 玩家不计入 queueLength
  assert.equal(sim.queueLength('carousel'), sim.activityCounts().queue)
  sim.leaveQueue()
  assert.equal(sim.playerQueue(), null)
  sim.joinQueue('carousel')
  let boardedAt = -1
  const t0 = 0
  for (let step = 0; step < 30 * 120 && boardedAt < 0; step++) {
    sim.step(1 / 30, CAROUSEL_FOCUS, 0.1)
    const s = sim.playerQueue()
    if (s?.boarded) { assert.equal(s.id, 'carousel'); boardedAt = step / 30 }
  }
  assert.ok(boardedAt >= t0 && boardedAt <= 8 + 2 * 20 + 1, `玩家 ${boardedAt}s 才上车`)
  assert.equal(sim.playerQueue(), null)
})

test('IDOK-644 排队：演出类 rounds = 1 时游客至多 1 批（与迷宫满额同口径）', () => {
  const dests = DESTINATIONS.map(d => (d.id === 'carousel' ? { ...d, rounds: QUEUE_ROUNDS.show } : d))
  const sim = createCrowdSim({ paths, destinations: dests, tier: 'desktop', seed: 42 })
  const cap = dests[0].capacity
  let peak = 0
  for (let step = 0; step < 900; step++) {
    sim.step(1 / 30, CAROUSEL_FOCUS, 0.1)
    peak = Math.max(peak, sim.queueLength('carousel'))
    assert.ok(sim.queueLength('carousel') <= QUEUE_ROUNDS.show * cap, `队长 ${sim.queueLength('carousel')} > ${QUEUE_ROUNDS.show * cap}`)
  }
  assert.equal(peak, QUEUE_ROUNDS.show * cap, `队长峰值 ${peak}，没排到 1 批`)
})
