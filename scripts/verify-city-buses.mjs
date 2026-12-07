// IDOK-1165：rt 城市车流与公交车队共用一个车辆核心（lib/traffic-core/city.mjs + lib/bus-fleet.mjs {sim}）。
//   node --max-semi-space-size=32 scripts/verify-city-buses.mjs <含路口的世界目录> [--seconds 300] [--players 8]
// 检查：公交不被城市车流回收、不进街面车帧；NPC 出租车在跑；公交停站正常；输出每 tick 耗时（城市 + 车队）。
import fs from 'node:fs'
import path from 'node:path'
import {gunzipSync} from 'node:zlib'
import {createBusFleet} from '../lib/bus-fleet.mjs'
import {createCityTraffic} from '../lib/traffic-core/city.mjs'

const args = process.argv.slice(2)
const opt = (n, d) => (args.includes(`--${n}`) ? Number(args[args.indexOf(`--${n}`) + 1]) : d)
const world = args.find((a, i) => !a.startsWith('--') && !args[i - 1]?.startsWith('--')) ?? 'public/world'
const SECONDS = opt('seconds', 300)
const PLAYERS = opt('players', 8)
const graph = JSON.parse(gunzipSync(fs.readFileSync(path.join(world, 'roads', 'graph.json.gz'))))
const routes = JSON.parse(fs.readFileSync(new URL('../web/src/bus/routes-data.json', import.meta.url)))
const signals = JSON.parse(fs.readFileSync(new URL('../lib/signal-plans.json', import.meta.url)))
const t0 = Date.UTC(2026, 0, 1, 1, 0, 0) // 北京时间 09:00
let now = t0
const city = createCityTraffic(graph, {now: () => now})
const fleet = createBusFleet(routes, signals, now / 1000, {sim: city.sim})

// Players standing next to bus lines (every k-th stop of the first lines).
const spots = fleet.lines.flatMap(l => l.stops.filter((_, i) => i % 7 === 3).map(s => ({x: s.x, z: s.z})))
const players = spots
  .slice(0, PLAYERS)
  .map((p, i) => ({id: `p${i}`, x: p.x + 6, z: p.z + 6, fresh: false, wants: true, ground: true}))
city.setPlayers(players)

const DT = 0.1
let worst = 0,
  sum = 0,
  busInFrames = 0,
  maxTaxis = 0
const lost = new Set()
const stopsBefore = new Map(fleet.buses.map(b => [b, b.next]))
let served = 0
for (let i = 0; i < SECONDS / DT; i++) {
  now += DT * 1000
  const a = performance.now()
  fleet.step(DT, now / 1000, {players})
  city.step(DT, now)
  const frames = city.frames()
  const ms = performance.now() - a
  sum += ms
  worst = Math.max(worst, ms)
  if (i % 50 === 0) {
    for (const p of players) for (const e of city.around(p.x, p.z)) if (e.kind === 'bus') busInFrames++
    void frames
  }
  for (const b of fleet.buses) {
    if (b.line.loop && !b.vehicle) lost.add(b.id)
    if (b.next !== stopsBefore.get(b)) {
      served++
      stopsBefore.set(b, b.next)
    }
  }
  maxTaxis = Math.max(maxTaxis, city.taxis.taxis.size)
}
const admin = city.admin()
const out = {
  seconds: SECONDS,
  players: players.length,
  cars: admin.vehicles - fleet.buses.filter(b => b.vehicle).length,
  buses: fleet.buses.filter(b => b.vehicle).length,
  busesTotal: fleet.buses.length,
  busesLostOnce: lost.size,
  stopsServed: served,
  busInStreetFrames: busInFrames,
  taxis: maxTaxis,
  fares: city.taxis.counts.fares,
  tickMeanMs: +(sum / (SECONDS / DT)).toFixed(2),
  tickMaxMs: +worst.toFixed(1),
  violations: {redRun: city.sim.stats.redRun, stopLine: city.sim.stats.stopLine, crosswalk: city.sim.stats.crosswalk},
}
console.log(JSON.stringify(out))
const ok = out.busInStreetFrames === 0 && out.taxis > 0 && out.stopsServed > 0 && out.buses >= out.busesTotal * 0.9
if (!ok) {
  console.error('verify-city-buses FAILED')
  process.exitCode = 1
}
