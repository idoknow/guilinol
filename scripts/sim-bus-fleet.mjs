// IDOK-1165：完整世界跑公交车队（node），对比车辆核心驱动和旧车队。
//   node scripts/sim-bus-fleet.mjs [世界目录=public/world] [--minutes 20] [--vehicles 800] [--legacy] [--json]
// 核心模式：公交和社会车辆在同一个车辆核心模拟里。输出：线路匹配覆盖率、准点率（|晚点| ≤ 60 s / 120 s 的占比）、
// 平均晚点、停站/漏站数、非等灯原因的最长停滞、公交与社会车辆重叠次数、违规计数。
import fs from 'node:fs'
import path from 'node:path'
import {gunzipSync} from 'node:zlib'
import {createBusFleet} from '../lib/bus-fleet.mjs'
import {createSignalPlan} from '../lib/traffic-core/signals.mjs'
import {buildNetwork, createVehicleSim, rng} from '../lib/traffic-core/vehicles.mjs'

const args = process.argv.slice(2)
const opt = (name, def) => {
  const i = args.indexOf(`--${name}`)
  return i >= 0 ? Number(args[i + 1]) : def
}
const MINUTES = opt('minutes', 20)
const COUNT = opt('vehicles', 800)
const LEGACY = args.includes('--legacy')
const JSON_OUT = args.includes('--json')
const world =
  args.find((a, i) => !a.startsWith('--') && !/^\d/.test(a) && !args[i - 1]?.startsWith('--')) ?? 'public/world'
const DT = 0.2

// --bus-net：用 build-bus-network.mjs 抽出的小路网（浏览器离线用的那份）
const graph = JSON.parse(
  gunzipSync(
    fs.readFileSync(path.join(world, 'roads', args.includes('--bus-net') ? 'bus-net.json.gz' : 'graph.json.gz')),
  ),
)
const routes = JSON.parse(fs.readFileSync(new URL('../web/src/bus/routes-data.json', import.meta.url)))
const signals = JSON.parse(fs.readFileSync(new URL('../lib/signal-plans.json', import.meta.url)))
const epoch0 = Date.UTC(2026, 0, 1, 1, 0, 0) / 1000 // 北京时间 09:00
const plans = createSignalPlan(signals.plans ?? signals)

let sim = null
let fleet
const t0 = performance.now()
if (LEGACY) fleet = createBusFleet(routes, signals, epoch0)
else {
  const net = buildNetwork({
    nodes: graph.nodes,
    lanes: graph.lanes,
    junctions: graph.junctions ?? [],
  })
  sim = createVehicleSim(net, {
    seed: 1165,
    signalColor: (node, lane, t) => plans.color(node, lane, t),
  })
  fleet = createBusFleet(routes, signals, epoch0, {sim})
  // 社会车辆：一半放在公交线路附近
  const random = rng(7)
  const lanes = [...net.lanes.values()].filter(l => !l.internal && l.link && l.len > 20 && l.link.succ.length)
  const onLines = new Set(fleet.lines.flatMap(l => l.loop ?? []))
  const near = lanes.filter(l => onLines.has(l.link))
  let spawned = 0
  for (let tries = 0; spawned < COUNT && tries < COUNT * 20; tries++) {
    const pool = tries % 2 ? lanes : near
    const lane = pool[Math.floor(random() * pool.length)]
    if (sim.spawn({lane: lane.id, s: 6 + random() * (lane.len - 6)})) spawned++
  }
}
const setupMs = performance.now() - t0

const late = [],
  stall = new Map()
let maxStall = 0,
  maxStallBus = null,
  overlaps = 0,
  stopsServed = 0
const prevStop = new Map()
const steps = Math.round((MINUTES * 60) / DT)
let stepMs = 0
for (let i = 0; i < steps; i++) {
  const epoch = epoch0 + i * DT
  const a = performance.now()
  fleet.step(DT, epoch, {})
  if (sim) sim.step(DT, {time: epoch})
  stepMs += performance.now() - a
  for (const bus of fleet.buses) {
    if (bus.stop >= 0 && prevStop.get(bus) !== bus.stop) stopsServed++
    prevStop.set(bus, bus.stop)
    // 停滞：不在站里、不在等灯，速度 < 0.3
    const stuck = bus.v < 0.3 && bus.mode !== 'dwell' && bus.motion !== 3
    const t = stuck ? (stall.get(bus) ?? 0) + DT : 0
    stall.set(bus, t)
    if (t > 60 && Math.abs(t - 60) < DT / 2 && process.env.DEBUG_STALL) {
      const v = bus.vehicle
      console.error(
        'stall',
        bus.id,
        Math.round(bus.x),
        Math.round(bus.z),
        bus.mode,
        v?.intent,
        v?.waitKind,
        v?.edge.type,
        v?.edge.id,
        v?.pullOver?.stage,
        v?.route?.length,
        v?.path?.length,
        'waitFor',
        v?.waitFor?.kind,
        v?.waitFor?.id,
      )
    }
    if (t > maxStall) {
      maxStall = t
      maxStallBus = {
        id: bus.id,
        x: Math.round(bus.x),
        z: Math.round(bus.z),
        why: bus.vehicle?.waitKind ?? bus.blocked,
      }
    }
  }
  if (process.env.DEBUG_MIX && i % 600 === 300) {
    const mix = {}
    let vs = 0
    for (const bus of fleet.buses) {
      const k = `${bus.mode}/${bus.vehicle?.intent}/${bus.vehicle?.waitKind}/${bus.vehicle?.pullOver?.stage ?? '-'}`
      mix[k] = (mix[k] ?? 0) + 1
      vs += bus.v
    }
    console.error(
      Math.round(i * DT),
      'mean v',
      (vs / fleet.buses.length).toFixed(2),
      JSON.stringify(
        Object.entries(mix)
          .sort((a, b) => b[1] - a[1])
          .slice(0, 12),
      ),
    )
  }
  if (i % 50 === 0) {
    for (const bus of fleet.buses) late.push(bus.lateSec)
    if (sim)
      for (const bus of fleet.buses) {
        const b = bus.vehicle
        if (!b) continue
        for (const o of sim.vehicles) {
          if (o === b || o.kind === 'bus') continue
          const dx = o.x - b.x,
            dz = o.z - b.z
          if (Math.abs(dx) > 9 || Math.abs(dz) > 9) continue
          if (b.y != null && o.y != null && Math.abs(b.y - o.y) > 2.5) continue
          const along = Math.abs(dx * b.hx + dz * b.hz),
            side = Math.abs(dx * b.hz - dz * b.hx)
          if (along < (b.length + o.length) / 2 - 0.5 && side < (b.width + o.width) / 2 - 0.4) overlaps++
        }
      }
  }
}

const share = lim => late.filter(v => Math.abs(v) <= lim).length / Math.max(1, late.length)
const out = {
  mode: LEGACY ? 'legacy' : 'core',
  minutes: MINUTES,
  buses: fleet.buses.length,
  cars: sim ? sim.vehicles.length - fleet.buses.filter(b => b.vehicle).length : 0,
  setupMs: Math.round(setupMs),
  stepMs: +(stepMs / steps).toFixed(2),
  lines: fleet.lines.map(l => ({
    code: l.code,
    ...(l.match ?? {}),
    core: Boolean(l.loop),
  })),
  punctual60: +share(60).toFixed(3),
  punctual120: +share(120).toFixed(3),
  meanAbsLateSec: Math.round(late.reduce((s, v) => s + Math.abs(v), 0) / Math.max(1, late.length)),
  stopsServed,
  missedStops: fleet.stats.missedStops ?? 0,
  maxStallSec: Math.round(maxStall),
  maxStallBus,
  busCarOverlaps: overlaps,
  ghosts: fleet.stats.ghosts,
  resyncs: fleet.stats.resyncs,
  violations: sim
    ? {
        redRun: sim.stats.redRun,
        stopLine: sim.stats.stopLine,
        crosswalk: sim.stats.crosswalk,
      }
    : null,
  deadlocks: sim ? {L2: sim.stats.deadlockL2, L3: sim.stats.deadlockL3} : null,
}
if (JSON_OUT) console.log(JSON.stringify(out))
else console.log(out)
