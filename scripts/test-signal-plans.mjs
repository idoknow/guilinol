// IDOK-1161：全城信号方案验收（规则表第 1、2 节）。
//   node --import tsx scripts/test-signal-plans.mjs <完整世界目录>      默认 public/world
// 检查：每个信号路口都有方案；同一相位里没有冲突的受保护放行（冲突矩阵按车道连接的几何判定）；
// 黄灯 3 s、全红 2 s、绿闪 3 s、最短绿 15 s、周期 60–120 s；行人绿灯不和穿过该横道的直行/受保护左转同时亮；
// 没有从不变绿的灯头；lib/signal-plans.json 与世界包版本一致；世界时钟常量与 lib/world-time.ts 一致。
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {gunzipSync} from 'node:zlib'
import {EPOCH_MS, GAME_HOUR_MS} from '../lib/world-time.ts'
import {SIGNAL_TIMING, WORLD_EPOCH_MS, WORLD_HOUR_MS, laneColor, signalState} from '../lib/traffic-core/signals.mjs'

const world = process.argv[2] ?? 'public/world'
const graph = JSON.parse(gunzipSync(fs.readFileSync(path.join(world, 'roads', 'graph.json.gz'))))
const problems = []
const fail = message => problems.push(message)
const MOVES = 'LUSR'

assert.equal(WORLD_EPOCH_MS, EPOCH_MS, 'traffic-core world epoch must match lib/world-time.ts')
assert.equal(WORLD_HOUR_MS, GAME_HOUR_MS, 'traffic-core world hour must match lib/world-time.ts')
assert.ok(graph.signalVersion, 'world has no signalVersion: run pipeline/traffic_rules.py')
const exported = JSON.parse(fs.readFileSync(new URL('../lib/signal-plans.json', import.meta.url)))
if (exported.version !== graph.signalVersion)
  fail(
    `lib/signal-plans.json version ${exported.version} != world ${graph.signalVersion} (rerun scripts/export-signal-plans.mjs)`,
  )

const nodes = new Map(graph.nodes.map(node => [node.id, node]))
const lanes = new Map(graph.lanes.map(lane => [lane.id, lane]))
const junctions = new Map(graph.junctions.filter(j => j.signal != null).map(j => [j.signal, j]))
const specs = new Map()
for (const spec of graph.signals) if (!specs.has(spec.group)) specs.set(spec.group, spec)

/** Point `s` metres along a lane, `lateral` metres to its right (x east, z south). */
function at(lane, s, lateral = lane.offset) {
  const a = nodes.get(lane.from)
  const b = nodes.get(lane.to)
  const length = Math.hypot(b.x - a.x, b.z - a.z) || 1
  const dx = (b.x - a.x) / length
  const dz = (b.z - a.z) / length
  return [a.x + dx * s - dz * lateral, a.z + dz * s + dx * lateral]
}

/** Polyline from the stop line through the junction's internal lanes to the exit lane (shortest by length). */
function route(junction, from, to, stopS) {
  const internal = (junction.i ?? []).map(id => lanes.get(id))
  const best = new Map([[from.to, {length: 0, via: []}]])
  const queue = [from.to]
  while (queue.length) {
    const node = queue.shift()
    for (const lane of internal) {
      if (lane.from !== node) continue
      const a = nodes.get(lane.from)
      const b = nodes.get(lane.to)
      const length = best.get(node).length + Math.hypot(b.x - a.x, b.z - a.z)
      if (length < (best.get(lane.to)?.length ?? Infinity)) {
        best.set(lane.to, {length, via: [...best.get(node).via, lane]})
        queue.push(lane.to)
      }
    }
  }
  const via = best.get(to.from)?.via ?? []
  const points = [at(from, stopS)]
  for (const lane of via) {
    const a = nodes.get(lane.from)
    const b = nodes.get(lane.to)
    points.push(at(lane, 0), at(lane, Math.hypot(b.x - a.x, b.z - a.z)))
  }
  points.push(at(to, 0.5))
  return points
}

const heading = lane =>
  Math.atan2(nodes.get(lane.to).z - nodes.get(lane.from).z, nodes.get(lane.to).x - nodes.get(lane.from).x)
const sameStream = (a, b) => Math.abs(Math.sin((heading(a) - heading(b)) / 2)) < Math.sin(Math.PI / 12) // within 30°

function crosses(path, other) {
  for (let i = 1; i < path.length; i++)
    for (let j = 1; j < other.length; j++) if (cross(path[i - 1], path[i], other[j - 1], other[j])) return true
  return false
}

/** Crosswalk segment without the 1 m waiting areas on the kerbs. */
function walkway(walk) {
  const dx = walk.b[0] - walk.a[0]
  const dz = walk.b[1] - walk.a[1]
  const length = Math.hypot(dx, dz) || 1
  const k = Math.min(0.45, 1 / length)
  return [
    [walk.a[0] + dx * k, walk.a[1] + dz * k],
    [walk.b[0] - dx * k, walk.b[1] - dz * k],
  ]
}

function cross(p, q, r, s) {
  const d = (q[0] - p[0]) * (s[1] - r[1]) - (q[1] - p[1]) * (s[0] - r[0])
  if (Math.abs(d) < 1e-9) return false
  const t = ((r[0] - p[0]) * (s[1] - r[1]) - (r[1] - p[1]) * (s[0] - r[0])) / d
  const u = ((r[0] - p[0]) * (q[1] - p[1]) - (r[1] - p[1]) * (q[0] - p[0])) / d
  return t > 0.02 && t < 0.98 && u > 0.02 && u < 0.98
}

let groupsChecked = 0
let headsChecked = 0
let movementsChecked = 0
for (const [group, spec] of specs) {
  groupsChecked++
  const junction = junctions.get(group)
  if (!junction) {
    fail(`${group}: signal group without junction record`)
    continue
  }
  if (!spec.phases?.length || !spec.heads?.length) fail(`${group}: no programme`)
  if (!(spec.cycle >= 60 && spec.cycle <= 120)) fail(`${group}: cycle ${spec.cycle}s outside 60–120`)
  const sum = spec.phases.reduce((t, p) => t + p.green + p.yellow + p.allRed, 0)
  if (sum !== spec.cycle) fail(`${group}: cycle ${spec.cycle} != phase sum ${sum}`)
  for (const [index, phase] of spec.phases.entries()) {
    const tag = `${group} phase ${index} (${phase.kind})`
    if (phase.allRed !== SIGNAL_TIMING.allRed) fail(`${tag}: all red ${phase.allRed}s`)
    if (phase.kind === 'ped') continue
    if (phase.yellow !== SIGNAL_TIMING.yellow) fail(`${tag}: yellow ${phase.yellow}s`)
    if (phase.flash !== SIGNAL_TIMING.greenFlash) fail(`${tag}: green flash ${phase.flash}s`)
    if (phase.green < SIGNAL_TIMING.minGreen) fail(`${tag}: green ${phase.green}s < ${SIGNAL_TIMING.minGreen}`)
    if (phase.ped?.length && !(phase.pedClear > 0 && phase.green - phase.pedClear >= 7))
      fail(`${tag}: pedestrian green too short`)
  }
  // Movements: approach lane -> exit lane, straight segment from the stop line to the exit lane start.
  const movements = []
  for (const [laneIds, stopS, conn] of junction.a) {
    for (let i = 0; i < conn.length; i += 2) {
      const code = conn[i + 1]
      const from = lanes.get(laneIds[code >> 2])
      const to = lanes.get(conn[i])
      movements.push({
        from: from.id,
        to: to.id,
        lane: from,
        move: MOVES[code & 3],
        path: route(junction, from, to, stopS),
        approach: `${from.from}>${from.to}`,
      })
    }
  }
  movementsChecked += movements.length
  const walks = spec.crosswalks ?? []
  for (const [index, phase] of spec.phases.entries()) {
    const served = new Set(phase.lanes)
    const active = movements.filter(m => served.has(m.from))
    // Permissive: left from a shared lane in a circular phase, U-turns, right turns (yield to the released stream and pedestrians).
    const permissive = m => m.move === 'U' || m.move === 'R' || (m.move === 'L' && phase.kind === 'main')
    for (let i = 0; i < active.length; i++) {
      for (let j = i + 1; j < active.length; j++) {
        const m = active[i]
        const n = active[j]
        // Parallel streams of one direction (frontage road beside the main road) merge, they do not cross.
        if (m.approach === n.approach || permissive(m) || permissive(n) || sameStream(m.lane, n.lane)) continue
        // Opposing protected lefts run together: each turns left of the centre point (regulation art. 51).
        if (
          m.move === 'L' &&
          n.move === 'L' &&
          Math.abs(Math.sin((heading(m.lane) - heading(n.lane)) / 2)) > Math.sin((Math.PI * 3) / 8)
        )
          continue
        if (m.to === n.to || crosses(m.path, n.path))
          fail(
            `${group} phase ${index}: protected ${m.move} ${m.from}->${m.to} conflicts with ${n.move} ${n.from}->${n.to}`,
          )
      }
    }
    for (const walk of phase.ped ?? []) {
      const c = walkway(walks[walk])
      for (const m of active) {
        if ((m.move === 'S' || (m.move === 'L' && phase.kind === 'left')) && crosses(m.path, c)) {
          fail(
            `${group} phase ${index}: pedestrian green on crosswalk ${walk} while ${m.move} ${m.from}->${m.to} crosses it`,
          )
        }
      }
    }
  }
  // Every head turns green within one cycle (daytime), and heads agree with laneColor.
  const day = Date.UTC(2026, 0, 1) + 12 * WORLD_HOUR_MS // world hour 12
  const seen = spec.heads.map(() => new Set())
  for (let t = 0; t < spec.cycle; t += 0.5) {
    const ms = day + t * 1000
    const state = signalState(spec, ms)
    state.heads.forEach((head, i) => {
      seen[i].add(head.color)
      const h = spec.heads[i]
      if (h.type !== 'ped') {
        const lane = laneColor(spec, h.lanes[0], ms / 1000)
        const expect = head.color === 'greenFlash' ? 'green' : head.color
        if (lane !== expect) fail(`${group} head ${i}: head ${head.color} vs lane ${lane} at t=${t}`)
      }
    })
  }
  seen.forEach((colors, i) => {
    headsChecked++
    if (!colors.has('green')) fail(`${group} head ${i} (${spec.heads[i].type}) never turns green`)
  })
  if (spec.nightFlash) {
    const night = signalState(spec, Date.UTC(2026, 0, 1) + 2 * WORLD_HOUR_MS)
    if (!night.night || night.heads.some(h => h.color !== (spec.heads[0] && h.type === 'ped' ? 'off' : 'yellowFlash')))
      fail(`${group}: night flash not applied at 02:00`)
  }
}
const allSignalNodes = new Set(graph.signals.map(spec => spec.node))
for (const spec of exported.plans)
  for (const node of spec.nodes) if (!allSignalNodes.has(node)) fail(`exported node ${node} not in world`)

console.log(
  `signal plans: ${groupsChecked} junctions, ${allSignalNodes.size} signal nodes, ${movementsChecked} movements, ${headsChecked} heads, version ${graph.signalVersion}`,
)
if (problems.length) {
  console.error(problems.slice(0, 40).join('\n'))
  console.error(`${problems.length} problem(s)`)
  process.exit(1)
}
console.log('ok')
