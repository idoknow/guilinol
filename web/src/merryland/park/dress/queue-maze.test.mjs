// IDOK-644 排队蛇形迷宫：每个非商店项目入口旁一座迷宫（≥ 3 道），不压园路 / 机位 / 别的占地 / 护栏，满额队位够、队首接上客闸、牌坊挂项目名。
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { MLD_SHOTS_ALL, MLD_SITES } from '../../contract.ts'
import { getPathQuery } from '../core/paths.ts'
import { QUEUE_ROUNDS } from '../core/types.ts'
import { planFence } from './fence-plan.ts'
import { QUEUE_SIGNS, legacyQueueId, mazeSign } from './queue-signs.ts'
import {
  ARCH_PATH_MAX_M, MAZE_MIN_LANES, MAZE_SLOT_M, hasMaze, inSite, inZone, mazeObstacles, pathEdgeDist, planQueueMazes,
  polyLength, segDist, segSegDist, withMazeQueues,
} from './queue-maze.ts'

const LANDS = ['gate', 'china', 'west', 'dream', 'pirate', 'pacific', 'europe', 'mantuoluo']

let cache = null
async function setup() {
  if (cache) return cache
  const specs = []
  for (const l of LANDS) {
    const mod = await import(`../lands/${l}/spec.ts`)
    specs.push(Object.values(mod).find(v => v && typeof v === 'object' && Array.isArray(v.attractions)))
  }
  const attractions = specs.flatMap(s => s.attractions)
  // 与 park.ts 同口径：旧装饰排队栏（正门售票处除外）让位给迷宫
  const extra = specs.flatMap(s => s.obstacles).filter(o => !legacyQueueId(o.label))
  const paths = getPathQuery()
  const plans = planQueueMazes(attractions, paths, extra)
  cache = { specs, attractions, extra, paths, plans }
  return cache
}

/** 栏段每 0.3 m 采样。 */
function samples(a, b, step = 0.3) {
  const L = Math.hypot(b[0] - a[0], b[1] - a[1])
  const n = Math.max(1, Math.ceil(L / step))
  const out = []
  for (let i = 0; i <= n; i++) out.push([a[0] + ((b[0] - a[0]) * i) / n, a[1] + ((b[1] - a[1]) * i) / n])
  return out
}

test('IDOK-644 迷宫：每个非商店项目都排上迷宫（≥ 3 道），队列满额队位够', async () => {
  const { attractions, plans } = await setup()
  const want = attractions.filter(hasMaze)
  assert.ok(want.length >= 20, `要排迷宫的项目只有 ${want.length} 个`)
  const missing = want.filter(a => !plans.has(a.id)).map(a => a.id)
  assert.deepEqual(missing, [], `放不下迷宫：${missing.join(' ')}`)
  for (const m of plans.values()) {
    assert.ok(m.lanes >= MAZE_MIN_LANES, `${m.id} 只有 ${m.lanes} 道`)
    assert.ok(m.activeLanes >= MAZE_MIN_LANES && m.activeLanes <= m.lanes, `${m.id} 用到 ${m.activeLanes} 道`)
    assert.ok(Math.abs(polyLength(m.queue) - m.length) < 1e-6)
    assert.ok(Math.floor(m.length / MAZE_SLOT_M) >= Math.floor(m.target / MAZE_SLOT_M), `${m.id} 队位 ${Math.floor(m.length / MAZE_SLOT_M)} < ${Math.floor(m.target / MAZE_SLOT_M)}`)
    // 与 life/sim 同口径：仿真最多排 QUEUE_ROUNDS[kind] × capacity 个游客，迷宫队位要放得下
    const a = want.find(x => x.id === m.id)
    const simMax = QUEUE_ROUNDS[a.kind] * a.capacity
    assert.ok(Math.floor(m.length / MAZE_SLOT_M + 1e-9) >= simMax, `${m.id} 队位 ${Math.floor(m.length / MAZE_SLOT_M)} < 仿真上限 ${simMax}`)
  }
})

test('IDOK-644 迷宫：队首 = 上客闸（≤ 1 m），队尾 = 入口牌坊，牌坊离园路 ≤ 3 m', async () => {
  const { attractions, plans, paths } = await setup()
  const edge = pathEdgeDist(paths)
  for (const a of attractions) {
    const m = plans.get(a.id)
    if (!m) continue
    const [hx, hz] = m.queue[0]
    assert.ok(Math.hypot(hx - a.entrance[0], hz - a.entrance[1]) <= 1, `${a.id} 队首离上客闸太远`)
    const t = m.queue[m.queue.length - 1]
    assert.ok(Math.hypot(t[0] - m.arch.x, t[1] - m.arch.z) < 0.05, `${a.id} 队尾不在牌坊`)
    const fx = m.arch.x + Math.sin(m.arch.yaw) * 0.6
    const fz = m.arch.z + Math.cos(m.arch.yaw) * 0.6
    assert.ok(edge(fx, fz) <= ARCH_PATH_MAX_M + 1e-6, `${a.id} 牌坊离园路 ${edge(fx, fz).toFixed(2)} m`)
  }
})

test('IDOK-644 迷宫：栏不压园路 / 验收机位 / 任何占地，迷宫之间不重叠', async () => {
  const { attractions, plans, paths } = await setup()
  const edge = pathEdgeDist(paths)
  const sites = new Map(attractions.filter(a => a.site && a.site in MLD_SITES).map(a => [a.site, MLD_SITES[a.site]]))
  const list = [...plans.values()]
  for (const m of list) {
    for (const r of m.rails) {
      for (const p of samples(r.a, r.b)) {
        assert.ok(edge(p[0], p[1]) > 0.3, `${m.id} 栏压园路 ${p.map(v => v.toFixed(1))}`)
        for (const sh of MLD_SHOTS_ALL) assert.ok(Math.hypot(sh.x - p[0], sh.z - p[1]) >= 2.5, `${m.id} 栏离机位 ${sh.name} 太近`)
        for (const [k, s] of sites) assert.ok(!inSite(s, p[0], p[1], 0), `${m.id} 栏压占地 ${k}`)
        for (const o of list) {
          if (o === m) continue
          for (const z of o.zones) assert.ok(!inZone(z, p[0], p[1], 0), `${m.id} 与 ${o.id} 迷宫重叠`)
        }
      }
    }
  }
})

test('IDOK-644 迷宫：通道净宽 ≥ 0.9 m（队列折线离任何栏 ≥ 0.45 m）', async () => {
  const { plans } = await setup()
  for (const m of plans.values()) {
    // 只量迷宫本体 / 进口窄道 / 牌坊内（引道在迷宫外，不算）；每 0.35 m 采样
    const own = m.zones.slice(0, 3)
    for (let i = 0; i + 1 < m.queue.length; i++) {
      for (const p of samples(m.queue[i], m.queue[i + 1], 0.35)) {
        if (!own.some(z => inZone(z, p[0], p[1], -0.05))) continue
        let d = Infinity
        for (const r of m.rails) d = Math.min(d, segDist(p, r.a, r.b))
        assert.ok(d >= 0.45 - 1e-6, `${m.id} 通道太窄：离栏 ${d.toFixed(2)} m`)
      }
    }
  }
})

test('IDOK-644 迷宫：护栏不与迷宫栏相交；迷宫碰撞含栏 / 牌坊柱', async () => {
  const { specs, plans, paths } = await setup()
  const list = [...plans.values()]
  for (const land of withMazeQueues(specs, plans)) {
    for (const a of land.attractions) {
      const fence = planFence(a, paths, list)
      if (!fence) continue
      for (const s of fence.segs) {
        for (const m of list) for (const r of m.rails) assert.ok(segSegDist(s.a, s.b, r.a, r.b) >= 0.3, `${a.id} 护栏压 ${m.id} 迷宫栏`)
      }
    }
  }
  for (const m of list) assert.ok(mazeObstacles(m).length >= m.rails.length + 3)
})

test('IDOK-644 迷宫：牌坊只挂项目名（图集字 = AttractionSpec.name），不写自编文案', async () => {
  const { attractions } = await setup()
  const atlas = readFileSync(new URL('../atlas.ts', import.meta.url), 'utf8')
  for (const a of attractions.filter(hasMaze)) {
    const s = QUEUE_SIGNS[a.id]
    assert.ok(s, `${a.id} 缺牌坊招牌`)
    assert.equal(s.text, a.name, `${a.id} 招牌字 ≠ 项目名`)
    assert.ok(mazeSign({ id: a.id, name: a.name }))
    const drawn = new RegExp(`put\\('${s.key}', '${s.text}'|R\\.${s.key}, '${s.text}'|\\[\\.\\.\\.'${s.text}'\\]`).test(atlas)
    assert.ok(drawn, `${a.id} 图集 ${s.key} 没画「${s.text}」`)
    if (s.key === 'qJourney' || s.key === 'qWater') assert.ok(!new RegExp(`put\\('${s.key}'[^\\n]*en:`).test(atlas), `${s.key} 不该带英文副标`)
  }
  for (const s of Object.values(QUEUE_SIGNS)) assert.ok(!/桂林|GLOL/.test(s.text))
})
