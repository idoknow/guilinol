// IDOK-1163：浏览器街面车流接入行人与非机动车核心后的回归（node，无渲染）。
//   npx tsx scripts/verify-core-peds.mjs [世界目录=public/world]
//   GLOL_PEDS=legacy npx tsx scripts/verify-core-peds.mjs   对照：不接入行人核心
// 与 verify-core-cars 同一场景：先在漓江桥头 100 s，再到最近的信号路口 200 s（每步 0.05 s）。
// 检查：信号路口有核心过街行人、有电动车由核心驱动；位姿全是有限数；行人核心统计里没有红灯/红闪上横道、
// 电动车闯红灯；核心行人之间、核心行人/电动车与车身在观察者 60 m 内没有重叠；打印每步耗时（p50/p95）和核心耗时。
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
const observer = {x: junction.x + 25, y: junction.y, z: junction.z + 25}
const legacy = process.env.GLOL_PEDS === 'legacy'
const stepMs = []
let walkerFrames = 0,
  riderFrames = 0,
  scooterFrames = 0,
  bad = 0,
  overlaps = 0,
  carContacts = 0,
  maxWalkers = 0
const seenPairs = new Set()
const inside = (car, x, z, pad) => {
  const hx = Math.sin(car.yaw),
    hz = Math.cos(car.yaw)
  const rx = x - car.x,
    rz = z - car.z
  return (
    Math.abs(rx * hx + rz * hz) < car.halfLength - 0.2 + pad && Math.abs(-rx * hz + rz * hx) < car.halfWidth - 0.1 + pad
  )
}
for (let frame = 0; frame < 6000; frame++) {
  const camera = frame < 2000 ? bridge : observer
  const start = performance.now()
  sim.step(0.05, camera)
  if (frame > 40) stepMs.push(performance.now() - start)
  const core = sim.corePeds
  const driven = sim.actors.filter(a => core?.drives(a) && !a.leaving)
  maxWalkers = Math.max(maxWalkers, driven.filter(a => a.kind === 'person').length)
  for (const actor of sim.actors) {
    if (actor.kind === 'scooter') {
      scooterFrames++
      if (core?.drives(actor)) riderFrames++
    }
    if (actor.kind === 'person' && core?.drives(actor)) walkerFrames++
    if (core?.drives(actor) && ![actor.x, actor.y, actor.z, actor.yaw].every(Number.isFinite)) bad++
  }
  if (frame % 4) continue
  const near = driven.filter(a => Math.hypot(a.x - camera.x, a.z - camera.z) < 60 && a.scale > 0.5)
  for (let i = 0; i < near.length; i++)
    for (let j = i + 1; j < near.length; j++) {
      const a = near[i],
        b = near[j]
      const min = (a.kind === 'person' ? 0.3 : 0.45) + (b.kind === 'person' ? 0.3 : 0.45)
      if (Math.hypot(a.x - b.x, a.z - b.z) >= min - 0.05) continue
      const key = `${a.id}:${b.id}`
      if (!seenPairs.has(key)) {
        overlaps++
        if (process.env.DEBUG)
          console.error(
            'overlap',
            frame,
            a.kind,
            b.kind,
            Math.hypot(a.x - b.x, a.z - b.z).toFixed(2),
            a.scale,
            b.scale,
            a.leaving,
            b.leaving,
          )
      }
      seenPairs.add(key)
    }
  for (const car of sim.actors) {
    if (car.kind !== 'car' || car.scale < 0.5) continue
    for (const a of near)
      if (inside(car, a.x, a.z, 0)) {
        const key = `${car.id}:${a.id}`
        if (!seenPairs.has(key)) carContacts++
        seenPairs.add(key)
      }
  }
}
const pct = (values, p) => values.sort((a, b) => a - b)[Math.floor(values.length * p)]
const stats = sim.corePeds?.sim.stats
const result = {
  mode: legacy ? 'legacy' : 'core',
  stepMs: {p50: +pct(stepMs, 0.5).toFixed(3), p95: +pct(stepMs, 0.95).toFixed(3)},
  corePedsStepMs: sim.corePeds ? +sim.corePeds.stepMs.toFixed(3) : null,
  walkersMax: maxWalkers,
  walkerFrames,
  riderShare: scooterFrames ? +(riderFrames / scooterFrames).toFixed(3) : 0,
  crossings: stats?.crossings ?? null,
  redWalk: stats?.redWalk ?? null,
  bikeRedRun: stats?.bikeRedRun ?? null,
  twoStageLefts: stats?.bikeTwoStage ?? null,
  spawnRejects: sim.corePeds?.rejects ?? null,
  overlapsNearObserver: overlaps,
  carContactsNearObserver: carContacts,
}
console.log(JSON.stringify(result, null, 2))
if (!legacy) {
  assert.equal(bad, 0, 'finite poses')
  assert.ok(maxWalkers > 0, 'core crossing walkers at the junction')
  assert.ok(stats.crossings > 0, 'walkers crossed')
  assert.equal(stats.redWalk, 0, 'no walker onto a crossing on red / red flash')
  assert.equal(stats.bikeRedRun, 0, 'no rider through a red')
  assert.equal(overlaps, 0, 'no walker / rider overlap near the observer')
  assert.equal(carContacts, 0, 'no walker / rider inside a car near the observer')
  console.log('verify-core-peds: ok')
}
