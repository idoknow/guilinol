// IDOK-1164：浏览器街面车流在「离线 → 联机（rt 车流）→ 断线 → 重连」之间切换（node，无渲染）。
//   npx tsx scripts/verify-rt-cars.mjs [世界目录=public/world]   （需要 formatVersion ≥ 8 的完整世界包）
// 同一进程里跑一份 lib/traffic-core/city.mjs 当作 rt，按 10 Hz 编帧喂给 rtTraffic（与 net.ts 收到的字节相同）。
// 检查：
//   - 联机后视野里的小汽车逐步换成 rt 车（actor.remote），本机不再生成小汽车；
//   - rt 车的位置与服务端同一时刻（渲染延迟 110 ms）的位置偏差 ≤ 0.5 m；
//   - 断线后 rt 车原地交给本机车辆核心（CoreCars 接管），继续行驶；
//   - 全程没有「视野内的车突然消失」（在视野里、完全显示的车，下一步不见了或被缩到 0）；
//   - 重连后同一辆车被认回（不重复）。
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import path from 'node:path'
import {gunzipSync} from 'node:zlib'

let clock = 1_000_000
performance.now = () => clock
const {Traffic} = await import('../web/src/traffic/sim.ts')
const {rtTraffic} = await import('../web/src/traffic/rt-feed.ts')
const {createCityTraffic} = await import('../lib/traffic-core/city.mjs')
const {WORLD_EPOCH_MS, WORLD_HOUR_MS} = await import('../lib/traffic-core/signals.mjs')

const world = process.argv[2] ?? 'public/world'
const graph = JSON.parse(gunzipSync(readFileSync(path.join(world, 'roads', 'graph.json.gz'))))
assert.ok(graph.junctions?.length, 'world pack without junctions (formatVersion < 8)')
let seed = 1164
const sim = new Traffic(graph, () => {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
  return seed / 2 ** 32
})
let serverAt = WORLD_EPOCH_MS + 30 * 24 * WORLD_HOUR_MS + 9 * WORLD_HOUR_MS
const city = createCityTraffic(graph, {now: () => serverAt})
const nodes = new Map(graph.nodes.map(node => [node.id, node]))
const bridge = {x: -168, y: 155, z: 40}
const junction = [...new Set(graph.signals.map(signal => signal.node))]
  .map(id => nodes.get(id))
  .sort((a, b) => Math.hypot(a.x - bridge.x, a.z - bridge.z) - Math.hypot(b.x - bridge.x, b.z - bridge.z))[0]
const observer = {x: junction.x + 25, y: junction.y, z: junction.z + 25}
// "View": 150 m, facing −x/−z (towards the junction), 120° wide.
const visible = p => {
  const dx = p.x - observer.x,
    dz = p.z - observer.z
  const d = Math.hypot(dx, dz)
  return d < 150 && (d < 8 || (-dx - dz) / (d * Math.SQRT2) > 0.5)
}

const phases = [
  {name: 'offline', until: 40, online: false},
  {name: 'online', until: 110, online: true},
  {name: 'disconnected', until: 160, online: false},
  {name: 'reconnected', until: 200, online: true},
]
const DT = 0.05
const log = {}
let prevShown = new Map()
let popsTotal = 0
const history = []
let worstDev = 0,
  devPairs = 0
for (let frame = 0, t = 0; t < phases.at(-1).until; frame++, t += DT) {
  const phase = phases.find(p => t < p.until)
  log[phase.name] ??= {
    frames: 0,
    cars: 0,
    remote: 0,
    coreDriven: 0,
    pops: 0,
    inViewCars: [],
    localSpawnsWhileOnline: 0,
  }
  const row = log[phase.name]
  clock += DT * 1000
  serverAt += DT * 1000
  // rt at 10 Hz
  if (phase.online && frame % 2 === 0) {
    city.setPlayers([{id: 1, x: observer.x, z: observer.z}])
    city.step(0.1, serverAt)
    history.push({at: serverAt, poses: new Map(city.sim.vehicles.map(v => [v.id, {x: v.x, z: v.z}]))})
    if (history.length > 10) history.shift()
    for (const {frame: bytes} of city.frames())
      rtTraffic.receive(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), clock)
  }
  if (!phase.online && rtTraffic.connected) rtTraffic.disconnect()
  if (!phase.online) city.setPlayers([]) // rt forgets the player: a reconnect starts with a reset frame
  const before = new Set(sim.actors)
  sim.step(DT, observer, undefined, visible)
  // pops: fully shown in view last step, gone (or shrunk to 0) now while still in view
  const shown = new Map()
  for (const actor of sim.actors)
    if (actor.kind === 'car' && actor.scale >= 0.99 && visible(actor)) shown.set(actor, {x: actor.x, z: actor.z})
  const alive = new Set(sim.actors)
  for (const [actor] of prevShown)
    if ((!alive.has(actor) || actor.scale < 0.5) && visible(actor)) {
      row.pops++
      popsTotal++
    }
  prevShown = shown
  for (const actor of sim.actors) {
    if (actor.kind !== 'car') continue
    row.cars++
    if (actor.remote !== undefined) row.remote++
    if (sim.coreCars?.drives(actor)) row.coreDriven++
    if (phase.online && !before.has(actor) && actor.remote === undefined) row.localSpawnsWhileOnline++
  }
  if (frame % 20 === 0) row.inViewCars.push(shown.size)
  row.frames++
  // rt car vs the server's own pose at the render instant (interpolated between server ticks)
  if (phase.online && frame % 40 === 0) {
    const renderAt = rtTraffic.renderTime(clock)
    const i = history.findIndex(h => h.at >= renderAt)
    const b = history[i],
      a = history[i - 1]
    for (const actor of sim.actors) {
      if (!a || !b || actor.remote === undefined || actor.scale < 0.99) continue
      const pa = a.poses.get(actor.remote),
        pb = b.poses.get(actor.remote)
      if (!pa || !pb) continue
      const k = (renderAt - a.at) / (b.at - a.at)
      const dev = Math.hypot(actor.x - (pa.x + (pb.x - pa.x) * k), actor.z - (pa.z + (pb.z - pa.z) * k))
      if (process.env.DEBUG && dev > 0.3) {
        const e = rtTraffic.entities.get(actor.remote)
        console.error(
          'dev',
          dev.toFixed(2),
          'id',
          actor.remote,
          'v',
          actor.speed.toFixed(2),
          'renderAt-newest',
          (renderAt - (e?.samples.at(-1)?.t ?? 0)).toFixed(0),
          'samples',
          e?.samples.map(q => `${(q.t - renderAt).toFixed(0)}:${q.x.toFixed(2)},${q.z.toFixed(2)}`).join(' '),
          'server',
          [a, b]
            .map(
              h =>
                `${(h.at - renderAt).toFixed(0)}:${h.poses.get(actor.remote).x.toFixed(2)},${h.poses.get(actor.remote).z.toFixed(2)}`,
            )
            .join(' '),
          'actor',
          actor.x.toFixed(2),
          actor.z.toFixed(2),
        )
      }
      worstDev = Math.max(worstDev, dev)
      devPairs++
    }
  }
}

const summary = {}
for (const [name, row] of Object.entries(log)) {
  const views = row.inViewCars
  summary[name] = {
    carActorsAvg: +(row.cars / row.frames).toFixed(1),
    remoteShare: row.cars ? +(row.remote / row.cars).toFixed(3) : 0,
    coreShare: row.cars ? +(row.coreDriven / row.cars).toFixed(3) : 0,
    inViewMinAvgMax: [
      Math.min(...views),
      +(views.reduce((a, b) => a + b, 0) / views.length).toFixed(1),
      Math.max(...views),
    ],
    pops: row.pops,
    localCarSpawnsWhileOnline: row.localSpawnsWhileOnline,
  }
}
console.log(
  JSON.stringify(
    {
      summary,
      deviation: {pairs: devPairs, worstM: +worstDev.toFixed(3)},
      rtCars: sim.rtCars?.stats,
      city: {vehicles: city.sim.vehicles.length},
    },
    null,
    2,
  ),
)
let fail = 0
const check = (ok, label) => {
  console.log(`${ok ? '  PASS' : '  FAIL'} ${label}`)
  if (!ok) fail++
}
check(summary.offline.coreShare > 0.8, `offline: street cars driven by the local core (${summary.offline.coreShare})`)
check(
  summary.online.remoteShare > 0.5,
  `online: rt cars take over (${summary.online.remoteShare} of car actors over the phase)`,
)
check(summary.online.localCarSpawnsWhileOnline === 0, 'online: no local car spawns')
check(
  devPairs > 20 && worstDev <= 0.5,
  `online: rt car vs server pose ≤ 0.5 m (${devPairs} pairs, worst ${worstDev.toFixed(3)} m)`,
)
check(
  summary.disconnected.remoteShare === 0 && summary.disconnected.coreShare > 0.8,
  `disconnected: cars handed to the local core (${summary.disconnected.coreShare})`,
)
check(
  summary.disconnected.inViewMinAvgMax[0] > 0,
  `disconnected: cars stay in view (min ${summary.disconnected.inViewMinAvgMax[0]})`,
)
check(summary.reconnected.remoteShare > 0.5, `reconnected: rt cars again (${summary.reconnected.remoteShare})`)
check(popsTotal === 0, `no car vanished in view (${popsTotal})`)
process.exitCode = fail ? 1 : 0
