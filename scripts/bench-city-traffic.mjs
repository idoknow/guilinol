// IDOK-1164 — load test for server-authoritative city traffic (lib/traffic-core/city.mjs).
//
//   node scripts/bench-city-traffic.mjs [world=public/world] [--players 50] [--seconds 180] [--hour 8] [--no-peds] [--no-bikes] [--json]
// `--no-peds`: without the server-hosted walkers and riders (the cars alone); `--no-bikes`: without the riders
// (city-bikes.mjs).
//
// Puts N simulated players across the city (half at signalised junctions, half at random junctions
// inside the signalised area), moves them like walkers / drivers, runs the city at 10 Hz and encodes
// every player's frame each tick, exactly as rt does. Prints traffic tick p50/p95 (simulation +
// encoding) and downlink bytes/s per player. Budget (IDOK-1164): tick p95 ≤ 15 ms, ≤ 12 KB/s.
import fs from 'node:fs'
import path from 'node:path'
import {gunzipSync} from 'node:zlib'
import {CITY_TRAFFIC, createCityTraffic} from '../lib/traffic-core/city.mjs'
import {WORLD_EPOCH_MS, WORLD_HOUR_MS} from '../lib/traffic-core/signals.mjs'
import {rng} from '../lib/traffic-core/vehicles.mjs'
import {decodeFrame} from '../lib/traffic-core/wire.mjs'

const args = process.argv.slice(2)
const flag = (name, fallback) => {
  const i = args.indexOf(`--${name}`)
  return i >= 0 ? Number(args[i + 1]) : fallback
}
const world = args.find((a, i) => !a.startsWith('--') && !args[i - 1]?.startsWith('--')) ?? 'public/world'
const PLAYERS = flag('players', 50)
const SECONDS = flag('seconds', 180)
const HOUR = flag('hour', 8)
const WARMUP = 30
const json = args.includes('--json')

const graph = JSON.parse(gunzipSync(fs.readFileSync(path.join(world, 'roads', 'graph.json.gz'))))
const t0 = performance.now()
// World time at HOUR o'clock (signals, density) on an arbitrary day.
let at = WORLD_EPOCH_MS + 30 * 24 * WORLD_HOUR_MS + HOUR * WORLD_HOUR_MS
const city = createCityTraffic(graph, {
  now: () => at,
  peds: !args.includes('--no-peds'),
  bikes: !args.includes('--no-bikes'),
})
const buildMs = performance.now() - t0
const random = rng(50)

const signalled = (graph.junctions ?? []).filter(j => j.signal != null)
const all = graph.junctions ?? []
const box = signalled.reduce(
  (b, j) => {
    const [x, z] = j.p ?? [0, 0]
    return [Math.min(b[0], x), Math.min(b[1], z), Math.max(b[2], x), Math.max(b[3], z)]
  },
  [Infinity, Infinity, -Infinity, -Infinity],
)
const urban = all.filter(j => j.p && j.p[0] >= box[0] && j.p[0] <= box[2] && j.p[1] >= box[1] && j.p[1] <= box[3])
const players = []
for (let i = 0; i < PLAYERS; i++) {
  const pool = i % 2 ? urban : signalled
  const j = pool[Math.floor(random() * pool.length)]
  const driving = random() < 0.4
  players.push({
    id: i + 1,
    x: j.p[0],
    z: j.p[1],
    heading: random() * Math.PI * 2,
    speed: driving ? 8 + random() * 6 : 1.4,
    driving,
  })
}

const dt = 1 / CITY_TRAFFIC.tickHz
const ticks = []
const cpuTicks = []
const sim = []
const encode = []
const bytes = new Map(players.map(p => [p.id, 0]))
const perSecond = []
let secondBytes = new Map()
let decoded = 0
let maxFrame = 0
const steps = Math.round((WARMUP + SECONDS) / dt)
for (let n = 0; n < steps; n++) {
  at += dt * 1000
  for (const p of players) {
    if (random() < 0.01) p.heading += (random() - 0.5) * 2
    p.x += Math.sin(p.heading) * p.speed * dt
    p.z += Math.cos(p.heading) * p.speed * dt
  }
  city.setPlayers(
    players.map(p => ({
      id: p.id,
      x: p.x,
      z: p.z,
      fresh: false,
      ...(p.driving ? {radius: 1, half: 2.3, hx: Math.sin(p.heading), hz: Math.cos(p.heading)} : {}),
    })),
  )
  const cpu0 = process.cpuUsage()
  const a = performance.now()
  city.step(dt, at)
  const b = performance.now()
  const frames = city.frames()
  const c = performance.now()
  const cpu = process.cpuUsage(cpu0)
  if (n * dt < WARMUP) continue
  ticks.push(c - a)
  cpuTicks.push((cpu.user + cpu.system) / 1000)
  sim.push(b - a)
  encode.push(c - b)
  for (const {id, frame} of frames) {
    bytes.set(id, bytes.get(id) + frame.byteLength)
    secondBytes.set(id, (secondBytes.get(id) ?? 0) + frame.byteLength + 6) // + WebSocket framing
    maxFrame = Math.max(maxFrame, frame.byteLength)
    if (n % 50 === 0 && decodeFrame(frame)) decoded++
  }
  if (n % CITY_TRAFFIC.tickHz === CITY_TRAFFIC.tickHz - 1) {
    for (const p of players) perSecond.push(secondBytes.get(p.id) ?? 0)
    secondBytes = new Map()
  }
}

const pct = (list, p) => {
  const s = Float64Array.from(list).sort()
  return s[Math.min(s.length - 1, Math.floor((s.length - 1) * p + 0.5))] ?? 0
}
const round = (v, d = 2) => Math.round(v * 10 ** d) / 10 ** d
const admin = city.admin()
const perPlayer = [...bytes.values()].map(b => b / SECONDS)
const result = {
  world,
  players: PLAYERS,
  seconds: SECONDS,
  hour: HOUR,
  buildMs: Math.round(buildMs),
  vehicles: admin.vehicles,
  peds: admin.peds,
  bikes: admin.bikes,
  pedCap: admin.pedestrians?.cap ?? null,
  scale: admin.scale,
  liveCap: admin.liveCap,
  tickMs: {p50: round(pct(ticks, 0.5)), p95: round(pct(ticks, 0.95)), max: round(pct(ticks, 1))},
  cpuMs: {p50: round(pct(cpuTicks, 0.5)), p95: round(pct(cpuTicks, 0.95))},
  simMs: {p50: round(pct(sim, 0.5)), p95: round(pct(sim, 0.95))},
  encodeMs: {p50: round(pct(encode, 0.5)), p95: round(pct(encode, 0.95))},
  downlinkBytesPerSec: {
    mean: Math.round(perPlayer.reduce((a, b) => a + b, 0) / perPlayer.length),
    p95Player: Math.round(pct(perPlayer, 0.95)),
    p95Second: Math.round(pct(perSecond, 0.95)),
    maxSecond: Math.round(pct(perSecond, 1)),
  },
  maxFrameBytes: maxFrame,
  decodedSamples: decoded,
  violations: admin.violations,
  deadlock: admin.deadlock,
  counters: admin.counters,
  rssMB: Math.round(process.memoryUsage().rss / 1e6),
}
const ok = result.tickMs.p95 <= 15 && result.downlinkBytesPerSec.p95Player <= 12 * 1024
if (json) console.log(JSON.stringify({...result, ok}))
else {
  console.log(JSON.stringify(result, null, 2))
  console.log(ok ? 'PASS budget (tick p95 ≤ 15 ms, ≤ 12 KB/s)' : 'FAIL budget')
}
process.exitCode = ok ? 0 : 1
