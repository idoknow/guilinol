// 乐满地 HUD 片区认领区单测（node --experimental-strip-types --test web/src/merryland/zone-claims.test.mjs）
import assert from 'node:assert/strict'
import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import test, { after } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { bindZoneClaims, claimZoneAt, planZoneAt, zoneAt, zoneClaims } from './collision.ts'
import { MLD_SITES } from './contract.ts'
import { getPathQuery } from './park/core/paths.ts'
import { enclosureObstacles, planEnclosures, withEnclosureExits } from './park/dress/enclosure.ts'
import { mazeObstacles, mazeSpecPool, pathEdgeDist, planQueueMazes } from './park/dress/queue-maze.ts'
import { PLAN } from './park/plan.ts'
import { ringBounds } from './park/survey.ts'

const HERE = fileURLToPath(new URL('.', import.meta.url))
const LANDS = ['gate', 'china', 'west', 'dream', 'pirate', 'pacific', 'europe', 'mantuoluo']

const ptXZ = p => (Array.isArray(p) ? [p[0], p[1]] : [p.x, p.z])

function queueMidPoint(queue) {
  if (queue.length === 1) return ptXZ(queue[0])
  const pts = queue.map(ptXZ)
  let total = 0
  for (let i = 1; i < pts.length; i++) {
    total += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1])
  }
  const half = total * 0.5
  let acc = 0
  for (let i = 1; i < pts.length; i++) {
    const ax = pts[i - 1][0]
    const az = pts[i - 1][1]
    const dx = pts[i][0] - ax
    const dz = pts[i][1] - az
    const len = Math.hypot(dx, dz)
    if (acc + len >= half && len > 1e-9) {
      const t = (half - acc) / len
      return [ax + dx * t, az + dz * t]
    }
    acc += len
  }
  return pts[Math.floor(pts.length / 2)]
}

function mulberry32(seed) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function makeSamplePoints(count, seed) {
  let minX = Infinity
  let maxX = -Infinity
  let minZ = Infinity
  let maxZ = -Infinity
  for (const ring of [PLAN.eastMainland, PLAN.westIsland, PLAN.parkingLot, PLAN.mantuoluoWalk]) {
    const b = ringBounds(ring)
    if (b.minX < minX) minX = b.minX
    if (b.maxX > maxX) maxX = b.maxX
    if (b.minZ < minZ) minZ = b.minZ
    if (b.maxZ > maxZ) maxZ = b.maxZ
  }
  const rng = mulberry32(seed)
  const pts = new Array(count)
  for (let i = 0; i < count; i++) {
    pts[i] = [minX + rng() * (maxX - minX), minZ + rng() * (maxZ - minZ)]
  }
  return pts
}

let fixturePromise = null

function loadFixture() {
  if (!fixturePromise) {
    fixturePromise = (async () => {
      const specs = []
      for (const l of LANDS) {
        const mod = await import(`./park/lands/${l}/spec.ts`)
        const spec = Object.values(mod).find(v => v && typeof v === 'object' && Array.isArray(v.attractions))
        if (spec) specs.push(spec)
      }
      const attractions = specs.flatMap(s => s.attractions)
      const flows = new Map()
      const ridesDir = join(HERE, 'park', 'rides')
      for (const id of readdirSync(ridesDir)) {
        const flowFile = join(ridesDir, id, 'flow.ts')
        if (existsSync(flowFile)) {
          flows.set(id, (await import(pathToFileURL(flowFile).href)).default)
        }
      }
      const extra = mazeSpecPool(specs)
      const paths = getPathQuery()
      const mazes0 = planQueueMazes(attractions, paths, extra)
      const enc = planEnclosures({ edgeDist: pathEdgeDist(paths), extra, mazes: mazes0, attractions, flows })
      const mazes = withEnclosureExits(mazes0, enc)
      const obs = [...[...mazes.values()].flatMap(mazeObstacles), ...[...enc.values()].flatMap(enclosureObstacles)]
      const claims = zoneClaims(obs)
      const samplePts = makeSamplePoints(2000, 0x5a0e2026)
      return { mazes, obs, claims, samplePts }
    })()
  }
  return fixturePromise
}

function benchPlan(pts, reps) {
  const t0 = performance.now()
  let sink = 0
  for (let r = 0; r < reps; r++) {
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i]
      if (planZoneAt(p[0], p[1]) === 'china') sink++
    }
  }
  return { ms: performance.now() - t0, sink }
}

function benchZone(pts, reps) {
  const t0 = performance.now()
  let sink = 0
  for (let r = 0; r < reps; r++) {
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i]
      if (zoneAt(p[0], p[1]) === 'china') sink++
    }
  }
  return { ms: performance.now() - t0, sink }
}

after(() => {
  bindZoneClaims(null)
})

test('f. afterBuild 绑定：同步构建期内仍走 planZoneAt，下一个微任务起认领区生效', async () => {
  const { mazes, obs } = await loadFixture()
  const [ax, az] = ptXZ(mazes.get('china.swing').arch)
  const live = []
  bindZoneClaims(live, { afterBuild: true })
  live.push(...obs)
  assert.equal(zoneAt(ax, az), planZoneAt(ax, az), '构建期不换口径')
  await Promise.resolve()
  assert.equal(zoneAt(ax, az), 'china', '建完生效')
  bindZoneClaims(null)
})

test('a. 疯狂秋千（china.swing）牌坊、排队首末点与场地圆心均判 china', async () => {
  const { mazes, obs } = await loadFixture()
  bindZoneClaims(obs)
  const swing = mazes.get('china.swing')
  assert.ok(swing, 'china.swing maze should exist')
  assert.ok(swing.queue.length >= 2, 'china.swing queue should have >= 2 points')

  const checks = [
    ['arch', ptXZ(swing.arch)],
    ['queue[0]', ptXZ(swing.queue[0])],
    ['queue[-1]', ptXZ(swing.queue[swing.queue.length - 1])],
    ['MLD_SITES.swing', ptXZ(MLD_SITES.swing)],
  ]
  for (const [tag, [x, z]] of checks) {
    assert.equal(zoneAt(x, z), 'china', `china.swing ${tag} (${x.toFixed(2)}, ${z.toFixed(2)})`)
  }
})

test('g. 认领区外扩 3 m：PLAN 圈的牌坊点 (145.9, 107.6) 判 china；离所有凸包 > 3 m 的点照旧走 planZoneAt', async () => {
  const { obs, claims, samplePts } = await loadFixture()
  bindZoneClaims(obs)
  // 旋转木马排队口外约 1.2 m 的草边（rides/china.swing/PLAN.md 遗留 3 里老板圈的点），Voronoi 落在南太平洋格子
  assert.equal(planZoneAt(145.9, 107.6), 'pacific', '前提：规划口径判南太平洋')
  assert.equal(zoneAt(145.9, 107.6), 'china', '牌坊一带')
  const segd = (x, z, a, b) => {
    const dx = b[0] - a[0]
    const dz = b[1] - a[1]
    const l2 = dx * dx + dz * dz
    const t = l2 > 0 ? Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / l2)) : 0
    return Math.hypot(x - a[0] - dx * t, z - a[1] - dz * t)
  }
  const inHull = (h, x, z) => h.every((a, i) => {
    const b = h[(i + 1) % h.length]
    return (b[0] - a[0]) * (z - a[1]) - (b[1] - a[1]) * (x - a[0]) >= -1e-9
  })
  const dist = (h, x, z) => (inHull(h, x, z) ? 0 : Math.min(...h.map((a, i) => segd(x, z, a, h[(i + 1) % h.length]))))
  let far = 0
  let pad = 0
  for (let i = 0; i < samplePts.length; i++) {
    const [x, z] = samplePts[i]
    let best = Infinity
    let zone = null
    for (const c of claims) {
      const d = dist(c.hull, x, z)
      if (d < best - 1e-9 || (Math.abs(d - best) <= 1e-9 && zone === null)) {
        best = d
        zone = c.zone
      }
    }
    if (best > 3 + 1e-6) {
      far++
      assert.equal(zoneAt(x, z), planZoneAt(x, z), `far #${i} (${x.toFixed(2)}, ${z.toFixed(2)})`)
    } else if (best > 0) {
      pad++
      assert.equal(zoneAt(x, z), zone, `pad #${i} (${x.toFixed(2)}, ${z.toFixed(2)}) d=${best.toFixed(2)}`)
    }
  }
  assert.ok(far > 1000 && pad > 0, `far ${far} pad ${pad}`)
})

test('b. 每个有迷宫的项目 arch 与 queue 中点均判为项目前缀片区', async () => {
  const { mazes, obs } = await loadFixture()
  bindZoneClaims(obs)
  let checked = 0
  for (const [id, m] of mazes) {
    const expected = id.split('.')[0]
    const [ax, az] = ptXZ(m.arch)
    assert.equal(zoneAt(ax, az), expected, `${id} arch (${ax.toFixed(2)}, ${az.toFixed(2)})`)
    checked++

    assert.ok(m.queue.length >= 1, `${id} queue should be non-empty`)
    const [mx, mz] = queueMidPoint(m.queue)
    assert.equal(zoneAt(mx, mz), expected, `${id} queue-mid (${mx.toFixed(2)}, ${mz.toFixed(2)})`)
    checked++
  }
  assert.ok(checked >= 10, `expected >= 10 maze points checked, got ${checked}`)
})

test('c. 认领区外 2,000 随机点与 planZoneAt 保持一致', async () => {
  const { obs, claims, samplePts } = await loadFixture()
  bindZoneClaims(obs)
  let outside = 0
  for (let i = 0; i < samplePts.length; i++) {
    const [x, z] = samplePts[i]
    if (claimZoneAt(x, z, claims) !== null) continue
    outside++
    assert.equal(zoneAt(x, z), planZoneAt(x, z), `outside claim #${i} (${x.toFixed(2)}, ${z.toFixed(2)})`)
  }
  assert.ok(outside > 1000, `expected > 1000 outside points, got ${outside}`)
})

// 纯墙钟比值，没有确定工作量可替代（认领区网格在 collision.ts 内部私有），整条只在 MLD_PERF=1 下跑（perf-plan.sh 守门）；
// 普通全量并行满载时比值会被调度 / GC 抬高，不再在这里判。
test('d. 性能（MLD_PERF=1 才跑）：2,000 点 × 30 遍（5 轮最小值）zoneAt / planZoneAt <= 1.2', { skip: process.env.MLD_PERF !== '1' && '墙钟比值只在 MLD_PERF=1 下查' }, async () => {
  const { obs, samplePts } = await loadFixture()
  bindZoneClaims(obs)

  // 预热 V8 与惰性索引，消除冷启动偏差。
  benchPlan(samplePts, 5)
  benchZone(samplePts, 5)

  const planTimes = []
  const zoneTimes = []
  let sink = 0
  for (let round = 0; round < 5; round++) {
    if (round % 2 === 0) {
      const p = benchPlan(samplePts, 30)
      const z = benchZone(samplePts, 30)
      planTimes.push(p.ms)
      zoneTimes.push(z.ms)
      sink += p.sink + z.sink
    } else {
      const z = benchZone(samplePts, 30)
      const p = benchPlan(samplePts, 30)
      zoneTimes.push(z.ms)
      planTimes.push(p.ms)
      sink += p.sink + z.sink
    }
  }
  assert.ok(sink >= 0)
  // 取 5 轮最小值（并行全量跑时机器负载抖动只会抬高，不会压低），比中位数稳
  const planMed = Math.min(...planTimes)
  const zoneMed = Math.min(...zoneTimes)
  const ratio = zoneMed / planMed
  assert.ok(
    ratio <= 1.2,
    `zoneAt/planZoneAt = ${ratio.toFixed(3)} > 1.2 (zone=${zoneMed.toFixed(2)}ms, plan=${planMed.toFixed(2)}ms)`,
  )
})

test('e. bindZoneClaims(null) 及清空活表后退回 planZoneAt 旧口径', async () => {
  const { mazes, obs, samplePts } = await loadFixture()
  const swing = mazes.get('china.swing')
  assert.ok(swing)
  const [ax, az] = ptXZ(swing.arch)

  // 模拟 dispose 清空 b.extra：索引自动重建为空并退回 Voronoi。
  const live = obs.slice()
  bindZoneClaims(live)
  assert.equal(zoneAt(ax, az), 'china')
  live.length = 0
  assert.equal(zoneAt(ax, az), planZoneAt(ax, az))

  // 解绑后全园 2,000 点与秋千点全部退回 planZoneAt。
  bindZoneClaims(null)
  assert.equal(zoneAt(ax, az), planZoneAt(ax, az))
  for (let i = 0; i < samplePts.length; i++) {
    const [x, z] = samplePts[i]
    assert.equal(zoneAt(x, z), planZoneAt(x, z), `unbound #${i} (${x.toFixed(2)}, ${z.toFixed(2)})`)
  }
})
