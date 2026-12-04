import assert from 'node:assert/strict'
import test from 'node:test'
import { isWater } from '../../collision.ts'
import { MLD_BUDGET, MLD_DECKS, MLD_PARK, MLD_SITES } from '../../contract.ts'
import { SURVEY_BRIDGES } from '../survey.ts'
import {
  PRESSURE_OVER_FRAMES,
  PRESSURE_RECOVER_FRAMES,
  createFramePressureState,
  planBudget,
  planBudgetWithPressure,
  scaledLimits,
  stepFramePressure,
  sumBudgetLayers,
} from './budget.ts'
import {
  buildPathGraph,
  findPathNodeByRef,
  getPathQuery,
  reachableNodeIds,
} from './paths.ts'
import {
  BEHIND_DEMOTE_S,
  classifyRing,
  createRingTracker,
} from './rings.ts'
import { MLD_RING_RADII, MLD_TIER_BUDGET } from './types.ts'

// ── 1. 园路图：可达性 · 不落水 · 桥连续边链 · 查询 ──────────────────────────

test('paths: A 票口附近节点可达 5 座桥与全部 MLD_SITES 设施入口', () => {
  const graph = buildPathGraph()
  assert.equal(buildPathGraph(), graph, 'buildPathGraph 必须模块内 memo 返回同一实例')
  assert.ok(graph.nodes.length > 40, '园路图节点数量过少')
  assert.ok(graph.edges.length > 40, '园路图边数量过少')

  const gateNode = findPathNodeByRef('gate', graph)
  assert.ok(gateNode, '缺少正门 A 票口节点')
  assert.ok(
    Math.hypot(gateNode.x - MLD_PARK.gate.x, gateNode.z - MLD_PARK.gate.z) <= 2.5,
    'gate 节点偏离实测 A 票口超过吸附半径',
  )

  const reachedAll = reachableNodeIds(gateNode.id, undefined, graph)
  const reachedNoFerry = reachableNodeIds(gateNode.id, ['ferry'], graph)

  // 5 座实测桥均从 A 票口无渡船直达
  for (const b of SURVEY_BRIDGES) {
    const bridgeEdges = graph.edges.filter(e => e.bridge === b.id)
    assert.ok(bridgeEdges.length >= 1, `缺少桥边: ${b.id}`)
    for (const e of bridgeEdges) {
      assert.ok(reachedNoFerry.has(e.a) && reachedNoFerry.has(e.b), `A 票口无法步行到达桥 ${b.id}`)
    }
  }

  // 全部 MLD_SITES 设施入口均可从 A 票口到达
  for (const siteKey of Object.keys(MLD_SITES)) {
    const node = findPathNodeByRef(siteKey, graph)
    assert.ok(node, `缺少设施入口节点: ${siteKey}`)
    assert.ok(reachedAll.has(node.id), `A 票口无法到达设施: ${siteKey}`)
    if (siteKey !== 'cruisePier') {
      assert.ok(reachedNoFerry.has(node.id), `非渡船设施 ${siteKey} 应可不坐渡船到达`)
    }
  }

  // 落客港湾也可达正门
  const arrivalNode = findPathNodeByRef('arrival', graph)
  assert.ok(arrivalNode && reachedNoFerry.has(arrivalNode.id), 'A 票口应可达落客港湾')
})

test('paths: 除 bridge/boardwalk/ferry 外无边中点落水', () => {
  const graph = buildPathGraph()
  const query = getPathQuery()
  const waterAllowed = new Set(['bridge', 'boardwalk', 'ferry'])

  for (const edge of graph.edges) {
    assert.ok(edge.lengthM > 0, `边 ${edge.id} 长度必须大于 0`)
    assert.notEqual(edge.a, edge.b, `边 ${edge.id} 不能是自环`)
    if (waterAllowed.has(edge.kind)) continue

    const mid = query.pointAt(edge.id, edge.lengthM * 0.5)
    assert.equal(
      isWater(mid.x, mid.z),
      false,
      `陆地边 #${edge.id} (kind=${edge.kind}, land=${edge.land}) 中点 (${mid.x.toFixed(2)}, ${mid.z.toFixed(2)}) 落水`,
    )
  }
})

test('paths: 每座桥恰有一条连续边链且宽度等于 halfWidth × 2', () => {
  const graph = buildPathGraph()

  for (const b of SURVEY_BRIDGES) {
    const deck = MLD_DECKS.find(d => d.kind === 'line' && d.survey === b.id)
    assert.ok(deck && deck.kind === 'line', `contract 缺少桥定义: ${b.id}`)

    const bridgeEdges = graph.edges.filter(e => e.bridge === b.id)
    assert.ok(bridgeEdges.length >= 1, `桥 ${b.id} 没有边`)

    const deg = new Map()
    const localAdj = new Map()
    let totalLen = 0
    for (const e of bridgeEdges) {
      assert.equal(e.kind, 'bridge', `桥 ${b.id} 边 kind 必须为 bridge`)
      assert.equal(e.land, 'bridge', `桥 ${b.id} 边 land 必须为 bridge`)
      assert.equal(e.widthM, deck.halfWidth * 2, `桥 ${b.id} 宽应为 halfWidth × 2`)
      totalLen += e.lengthM
      deg.set(e.a, (deg.get(e.a) ?? 0) + 1)
      deg.set(e.b, (deg.get(e.b) ?? 0) + 1)
      if (!localAdj.has(e.a)) localAdj.set(e.a, [])
      if (!localAdj.has(e.b)) localAdj.set(e.b, [])
      localAdj.get(e.a).push(e.b)
      localAdj.get(e.b).push(e.a)
    }

    // 简单连续链判定：连通且恰有 2 个度为 1 的端点、其余节点度为 2
    const endpoints = [...deg.entries()].filter(([, d]) => d === 1)
    assert.equal(endpoints.length, 2, `桥 ${b.id} 应恰有 2 个端点，实际 ${endpoints.length}`)
    for (const [, d] of deg) {
      assert.ok(d === 1 || d === 2, `桥 ${b.id} 边链存在分叉（度数=${d}）`)
    }

    const seen = new Set([endpoints[0][0]])
    const stack = [endpoints[0][0]]
    while (stack.length > 0) {
      const u = stack.pop()
      for (const v of localAdj.get(u) ?? []) {
        if (!seen.has(v)) {
          seen.add(v)
          stack.push(v)
        }
      }
    }
    assert.equal(seen.size, deg.size, `桥 ${b.id} 边链不连通`)
    assert.ok(
      Math.abs(totalLen - deck.length) <= 4.0,
      `桥 ${b.id} 链长 ${totalLen.toFixed(1)} m 偏离实测 ${deck.length.toFixed(1)} m`,
    )
  }
})

test('paths: nearest / pointAt / A* route 与 avoid 过滤正确工作', () => {
  const q = getPathQuery()
  const hit = q.nearest(MLD_PARK.gate.x, MLD_PARK.gate.z, 5)
  assert.ok(hit && hit.dist <= 1.0, '应能命中正门附近园路边')

  const pt = q.pointAt(hit.edge, hit.s)
  assert.ok(Math.abs(Math.hypot(pt.dx, pt.dz) - 1) < 1e-6, 'pointAt 切向须为单位向量')

  const from = [MLD_PARK.gate.x, MLD_PARK.gate.z]
  const dream = [MLD_SITES.dreamCastle.x, MLD_SITES.dreamCastle.z + 8]
  const pier = [MLD_SITES.cruisePier.x, MLD_SITES.cruisePier.z]

  // 游湖码头在水上：不坐船也能经栈桥走到（route 按最近可走边吸附终点）
  const toPier = q.route(from, pier)
  assert.ok(toPier && toPier.edges.length > 0 && toPier.lengthM > 100)
  assert.ok(q.route(from, pier, ['ferry']), '游湖码头是栈桥码头：不坐船也能沿栈桥走到')

  // 东陆地内避开所有桥仍可达梦幻城堡
  const toDreamNoBridge = q.route(from, dream, ['bridge'])
  assert.ok(toDreamNoBridge && toDreamNoBridge.edges.length > 0)
  for (const eid of toDreamNoBridge.edges) {
    assert.notEqual(q.graph.edges[eid].kind, 'bridge')
  }
})

// ── 2. 三圈判定：滞回防抖 · 视线背后降级 · 预取半径 ─────────────────────────

test('rings: 进出近圈与中圈滞回区间内往复移动零抖动', () => {
  const radii = MLD_RING_RADII.desktop
  const nearIn = radii.near - radii.hysteresis
  const nearOut = radii.near + radii.hysteresis
  const prefetchOut = radii.near + radii.prefetch
  const target = { center: [0, 0], radius: 20 }
  const makeView = dist => ({ x: 0, z: target.radius + dist, camX: 0, camZ: target.radius + dist, yaw: 0, speed: 4 })

  // 首次在 near − 10 m 处进入 near
  let s = classifyRing(target, makeView(radii.near - 10), null, 0.016, 'desktop')
  assert.equal(s.ring, 'near')

  // 在 [near − 5, near + hysteresis) 之间反复踱步应始终保持 near
  for (const d of [
    radii.near,
    radii.near + radii.hysteresis * 0.5,
    nearOut - 0.5,
    radii.near + 2,
    nearOut - 0.1,
    radii.near - 5,
    nearOut - 2,
  ]) {
    s = classifyRing(target, makeView(d), s, 0.1, 'desktop')
    assert.equal(s.ring, 'near', `d=${d} 不应离开 near`)
  }

  // 跨过 near + hysteresis 后退出至 mid，再退回 (near − hysteresis, near + hysteresis) 滞回带内不应抖回 near
  s = classifyRing(target, makeView(nearOut + 0.5), s, 0.1, 'desktop')
  assert.equal(s.ring, 'mid')
  for (const d of [nearOut - 4, radii.near, nearIn + 4, nearIn + 0.5, radii.near + 5, nearIn + 1]) {
    s = classifyRing(target, makeView(d), s, 0.1, 'desktop')
    assert.equal(s.ring, 'mid', `d=${d} 不应抖回 near`)
  }

  // 深入到 < near − hysteresis 后切回 near
  s = classifyRing(target, makeView(nearIn - 0.5), s, 0.1, 'desktop')
  assert.equal(s.ring, 'near')

  // 验证中圈边界（mid ± hysteresis）与预取带（near + prefetch）
  s = classifyRing(target, makeView(prefetchOut - 5), 'mid', 0.1, 'desktop')
  assert.equal(s.ring, 'mid')
  assert.equal(s.prefetchNear, true, `${prefetchOut - 5} m 应处于近圈预取带 (≤${prefetchOut} m)`)

  s = classifyRing(target, makeView(prefetchOut + 5), s, 0.1, 'desktop')
  assert.equal(s.prefetchNear, false, `${prefetchOut + 5} m 应超出近圈预取带`)

  s = classifyRing(target, makeView(radii.mid + radii.hysteresis + 1), s, 0.1, 'desktop')
  assert.equal(s.ring, 'far')
  s = classifyRing(target, makeView(radii.mid - radii.hysteresis + 1), s, 0.1, 'desktop')
  assert.equal(s.ring, 'far', '中圈回程滞回带内不应抖回 mid')
  s = classifyRing(target, makeView(radii.mid - radii.hysteresis - 1), s, 0.1, 'desktop')
  assert.equal(s.ring, 'mid')
})

test('rings: 中圈在视线背后超 3 s 降为远圈、转回即恢复，近圈永不因转头降级', () => {
  const tracker = createRingTracker('desktop')
  const midTarget = { key: 'mid-cluster', center: [0, 150], radius: 10 } // 距玩家 (0,0) = 140 m
  const nearTarget = { key: 'near-cluster', center: [0, 50], radius: 10 } // 距玩家 (0,0) = 40 m

  // yaw = 0 表示相机朝北 (0, -1)，而两簇位于正南 (0, +z)，夹角 180° > 110°
  const lookAway = { x: 0, z: 0, camX: 0, camZ: 0, yaw: 0, speed: 0 }
  const lookToward = { x: 0, z: 0, camX: 0, camZ: 0, yaw: Math.PI, speed: 0 }

  let map = new Map()
  map = tracker.step(map, [midTarget, nearTarget], lookAway, 1.5)
  assert.equal(map.get('mid-cluster').ring, 'mid')
  assert.equal(map.get('near-cluster').ring, 'near')

  map = tracker.step(map, [midTarget, nearTarget], lookAway, BEHIND_DEMOTE_S - 1.6) // 累计 2.9 s
  assert.equal(map.get('mid-cluster').ring, 'mid', '未满 3 s 不应降级')

  map = tracker.step(map, [midTarget, nearTarget], lookAway, 0.2) // 累计 3.1 s
  assert.equal(map.get('mid-cluster').ring, 'far', '中圈背对超过 3 s 应降为 far')
  assert.equal(map.get('mid-cluster').demotedBehind, true)
  assert.equal(map.get('near-cluster').ring, 'near', '近圈背对绝不应降级')

  // 转头面向簇，中圈立刻恢复为 mid
  map = tracker.step(map, [midTarget, nearTarget], lookToward, 0.016)
  assert.equal(map.get('mid-cluster').ring, 'mid')
  assert.equal(map.get('mid-cluster').behindS, 0)
  assert.equal(map.get('mid-cluster').demotedBehind, false)
})

// ── 3. 预算对账 · 超额降档 · 实测帧压力收缩 ─────────────────────────────────

test('budget: MLD_TIER_BUDGET 各层之和等于对应总额，且桌面档等于 MLD_BUDGET', () => {
  for (const tier of ['desktop', 'mobile']) {
    const tb = MLD_TIER_BUDGET[tier]
    const sum = sumBudgetLayers(tb.layers)
    assert.equal(sum.drawCalls, tb.total.drawCalls, `${tier} 各层 drawCalls 之和必须等于 total`)
    assert.equal(sum.triangles, tb.total.triangles, `${tier} 各层 triangles 之和必须等于 total`)

    const texSum = Object.values(tb.textures).reduce((a, b) => a + b, 0)
    assert.ok(
      texSum <= tb.total.textureBytes + 1024,
      `${tier} 贴图池之和 ${texSum} 超出总额 ${tb.total.textureBytes}`,
    )
  }

  // contract.MLD_BUDGET 仅定义桌面档总额，在此逐项对齐校验
  assert.equal(MLD_TIER_BUDGET.desktop.total.drawCalls, MLD_BUDGET.drawCalls)
  assert.equal(MLD_TIER_BUDGET.desktop.total.triangles, MLD_BUDGET.triangles)
  assert.equal(MLD_TIER_BUDGET.desktop.total.textureBytes, MLD_BUDGET.textureBytes)
})

test('budget: 超额时按优先级近→中、中→远降档，且结果严格不超过各层及总额', () => {
  const table = MLD_TIER_BUDGET.desktop

  // 1) 轻度超 near：15 簇每簇 near=(3 DC, 10k tris)，桌面 near 限 (36 DC, 110k tris)
  const nearOver = Array.from({ length: 15 }, (_, i) => ({
    key: `c-${String(i + 1).padStart(2, '0')}`,
    want: 'near',
    layer: 'near',
    priority: i + 1,
    cost: {
      near: { drawCalls: 3, triangles: 10_000 },
      mid: { drawCalls: 1, triangles: 2_500 },
      far: { drawCalls: 0, triangles: 0 },
    },
  }))

  const plan1 = planBudget(nearOver, table)
  assert.equal(plan1.demoted.length, 4, '应恰将优先级最低的 4 个簇从 near 降至 mid')
  assert.deepEqual(plan1.demoted, ['c-01', 'c-02', 'c-03', 'c-04'])
  for (const k of ['c-01', 'c-02', 'c-03', 'c-04']) assert.equal(plan1.grant.get(k), 'mid')
  for (let i = 5; i <= 15; i++) assert.equal(plan1.grant.get(`c-${String(i).padStart(2, '0')}`), 'near')
  assert.ok(plan1.cost.near.drawCalls <= table.layers.near.drawCalls)
  assert.ok(plan1.cost.near.triangles <= table.layers.near.triangles)
  assert.ok(plan1.pressure >= 1, '超额时 pressure 应 >= 1')

  // 2) 重度连锁超额：near 降到 mid 后再撑爆 mid，应继续把低优先级 mid 降到 far
  const heavy = Array.from({ length: 35 }, (_, i) => ({
    key: `h-${String(i + 1).padStart(2, '0')}`,
    want: 'near',
    layer: 'near',
    priority: i + 1,
    cost: {
      near: { drawCalls: 3, triangles: 10_000 },
      mid: { drawCalls: 2, triangles: 4_000 },
      far: { drawCalls: 0, triangles: 200 },
    },
  }))

  const plan2 = planBudget(heavy, table)
  const grantedVals = [...plan2.grant.values()]
  assert.ok(grantedVals.includes('mid'), '应存在降到 mid 的簇')
  assert.ok(grantedVals.includes('far'), 'mid 超额后应继续降到 far')
  assert.equal(plan2.grant.get('h-35'), 'near', '最高优先级簇应保留在 near')
  assert.equal(plan2.grant.get('h-01'), 'far', '最低优先级簇应被降到 far')

  for (const [layer, cell] of Object.entries(plan2.cost)) {
    assert.ok(cell.drawCalls <= table.layers[layer].drawCalls, `${layer} drawCalls 超预算`)
    assert.ok(cell.triangles <= table.layers[layer].triangles, `${layer} triangles 超预算`)
  }
  const sum2 = sumBudgetLayers(plan2.cost)
  assert.ok(sum2.drawCalls <= table.total.drawCalls, '总 drawCalls 不得超过总额')
  assert.ok(sum2.triangles <= table.total.triangles, '总 triangles 不得超过总额')
})

test('budget: 外部实测连续 30 帧超总额抬升压力并收缩植被近圈与人群上限', () => {
  const table = MLD_TIER_BUDGET.desktop
  let st = createFramePressureState()

  // 连续 29 帧超额不抬压力（抗单帧抖动）
  for (let i = 0; i < PRESSURE_OVER_FRAMES - 1; i++) {
    st = stepFramePressure(st, { drawCalls: 110, triangles: 300_000 }, table)
  }
  assert.equal(st.pressure, 0)

  // 第 30 帧触发压力抬升
  st = stepFramePressure(st, { drawCalls: 110, triangles: 300_000 }, table)
  assert.ok(st.pressure >= 1, '连续 30 帧超总额应将 pressure 抬升到 >= 1')

  const relaxedLimits = scaledLimits('desktop', 0)
  const stressedLimits = scaledLimits('desktop', st.pressure)
  assert.equal(relaxedLimits.floraNearRadiusM, MLD_RING_RADII.desktop.near)
  assert.ok(
    stressedLimits.floraNearRadiusM < relaxedLimits.floraNearRadiusM && stressedLimits.floraNearRadiusM > 0,
    `高压下植被近圈应收缩 (${stressedLimits.floraNearRadiusM} vs ${relaxedLimits.floraNearRadiusM})`,
  )
  assert.ok(stressedLimits.crowdNearCap < relaxedLimits.crowdNearCap)

  // 压力反哺给规划器时，在接近预算的负载下会提前触发降档
  const borderline = Array.from({ length: 11 }, (_, i) => ({
    key: `b-${i}`,
    want: 'near',
    layer: 'near',
    priority: i + 1,
    cost: {
      near: { drawCalls: 3, triangles: 10_000 },
      mid: { drawCalls: 1, triangles: 2_500 },
    },
  }))
  assert.equal(planBudget(borderline, table).demoted.length, 0, '无压力时 11 簇刚好贴线不降档')
  const underPressure = planBudgetWithPressure(borderline, table, st.pressure)
  assert.ok(underPressure.demoted.length > 0, '外部高压下应主动收紧额度触发降档')

  // 连续低于 85% 安全水位后压力逐步回落
  const beforeRecover = st.pressure
  for (let i = 0; i < PRESSURE_RECOVER_FRAMES; i++) {
    st = stepFramePressure(st, { drawCalls: 60, triangles: 160_000 }, table)
  }
  assert.ok(st.pressure < beforeRecover, '负载回落后压力系数应逐步释放')
})
