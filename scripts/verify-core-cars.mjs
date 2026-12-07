// IDOK-1162：浏览器街面车流接入车辆核心后的回归（node，无渲染）。
//   npx tsx scripts/verify-core-cars.mjs [世界目录=public/world]
//   GLOL_VEHICLES=legacy npx tsx scripts/verify-core-cars.mjs   对照：旧驱动
// 与 verify-traffic 同一场景：先在漓江桥头 100 s，再到最近的信号路口 200 s（每步 0.05 s）。
// 检查：街面小汽车由核心驱动；位置/朝向全是有限数；核心统计里没有闯红灯、越停止线、横道未让行；
// 打印每步耗时（p50/p95）和核心自身耗时，供 PR 对比。
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import path from 'node:path'
import {gunzipSync} from 'node:zlib'

const {Traffic} = await import('../web/src/traffic/sim.ts')
const world = process.argv[2] ?? 'public/world'
const graph = JSON.parse(gunzipSync(readFileSync(path.join(world, 'roads', 'graph.json.gz'))))
let seed = 110
const sim = new Traffic(graph, () => {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
  return seed / 2 ** 32
})
const nodes = new Map(graph.nodes.map(node => [node.id, node]))
const bridge = {x: -168, y: 155, z: 40}
const junction = [...new Set(graph.signals.map(signal => signal.node))]
  .map(id => nodes.get(id))
  .sort((a, b) => Math.hypot(a.x - bridge.x, a.z - bridge.z) - Math.hypot(b.x - bridge.x, b.z - bridge.z))[0]
// The observer stands 25 m off the junction centre (a player in the middle of the junction blocks every car, rightly).
const observer = {x: junction.x + 25, y: junction.y, z: junction.z + 25}
const legacy = process.env.GLOL_VEHICLES === 'legacy'
const stepMs = []
let carFrames = 0,
  coreFrames = 0,
  bad = 0,
  moving = 0
for (let frame = 0; frame < 6000; frame++) {
  const start = performance.now()
  sim.step(0.05, frame < 2000 ? bridge : observer)
  if (frame > 40) stepMs.push(performance.now() - start)
  for (const actor of sim.actors) {
    if (actor.kind !== 'car') continue
    carFrames++
    if (sim.coreCars?.drives(actor)) coreFrames++
    if (![actor.x, actor.y, actor.z, actor.yaw].every(Number.isFinite)) bad++
    if (actor.speed > 0.5) moving++
  }
}
const pct = (values, p) => values.sort((a, b) => a - b)[Math.floor(values.length * p)]
const stats = sim.coreCars?.sim.stats
const result = {
  mode: legacy ? 'legacy' : 'core',
  stepMs: {p50: +pct(stepMs, 0.5).toFixed(3), p95: +pct(stepMs, 0.95).toFixed(3)},
  coreStepMs: sim.coreCars ? +sim.coreCars.stepMs.toFixed(3) : null,
  carFrames,
  coreShare: carFrames ? +(coreFrames / carFrames).toFixed(3) : 0,
  movingShare: carFrames ? +(moving / carFrames).toFixed(3) : 0,
  violations: stats ? {redRun: stats.redRun, stopLine: stats.stopLine, crosswalk: stats.crosswalk} : null,
  laneChanges: stats?.laneChanges ?? null,
  stuckOver30s: sim.coreCars ? sim.coreCars.sim.vehicles.filter(v => v.stoppedFor > 30).length : null,
  deadlockOutOfView: stats?.deadlockL3 ?? null,
}
if (process.env.DEBUG && sim.coreCars) {
  const by = {}
  for (const v of sim.coreCars.sim.vehicles) {
    const key = `${v.intent}/${v.waitKind}/${v.hold ? 'hold' : ''}`
    by[key] = (by[key] ?? 0) + 1
  }
  console.error(by)
  for (const v of sim.coreCars.sim.vehicles.filter(v => v.stoppedFor > 30)) {
    if (!v.waitFor) {
      const near = sim.coreCars.obstacles.filter(o => Math.hypot(o.x - v.x, o.z - v.z) < 70)
      console.error(
        '  obstacles near',
        JSON.stringify(near.map(o => ({x: +o.x.toFixed(1), z: +o.z.toFixed(1), r: o.r, hx: o.hx}))),
        'path',
        v.path.map(e => (e.type === 'lane' ? e.id : e.move)).join(' '),
        'out',
        v.edge.out?.map(c => c.move + (c.banned ? '!' : '')).join(','),
      )
    }
    if (v.waitKind === 'obstacle') {
      const hit = sim.coreCars.sim._debug.obstacleAhead(v, sim.coreCars.obstacles)
      for (const e of v.path)
        console.error(
          '   edge',
          e.type,
          e.type === 'lane' ? e.id : e.move,
          'len',
          e.len.toFixed(1),
          e.type === 'lane'
            ? [e.ax, e.az, e.bx, e.bz].map(n => n.toFixed(1)).join(',')
            : `${e.poly.points.length / 2}pts ${e.poly.points.slice(0, 2).map(n => n.toFixed(1))}..${e.poly.points.slice(-2).map(n => n.toFixed(1))}`,
        )
      console.error(
        '  hit',
        JSON.stringify(hit && {dist: hit.dist.toFixed(1), o: hit.obstacle}),
        'heading',
        v.hx.toFixed(2),
        v.hz.toFixed(2),
      )
    }
    console.error(
      'stuck',
      v.id,
      v.edge.type,
      v.edge.id ?? v.edge.move,
      v.s.toFixed(1),
      '/',
      v.edge.len.toFixed(1),
      'waitFor',
      v.waitFor?.id ?? null,
      'xz',
      v.x.toFixed(1),
      v.z.toFixed(1),
      v.waitKind,
    )
  }
  const others = sim.actors.filter(a => !sim.coreCars.drives(a))
  console.error(
    'non-core actors',
    others.length,
    others
      .filter(a => a.kind !== 'person')
      .map(a => `${a.kind}@${a.x.toFixed(0)},${a.z.toFixed(0)} v=${a.speed.toFixed(1)}`)
      .slice(0, 12)
      .join(' '),
  )
}
console.log(JSON.stringify(result))
assert.equal(bad, 0, 'non-finite car pose')
assert.ok(carFrames > 0, 'no cars')
assert.ok(result.movingShare > 0.6, `cars mostly standing (${result.movingShare})`)
if (!legacy) {
  assert.ok(result.coreShare > 0.8, `only ${result.coreShare} of car frames core-driven`)
  assert.deepEqual(result.violations, {redRun: 0, stopLine: 0, crosswalk: 0})
}
