#!/usr/bin/env node
// IDOK-1093 — turn the baked dev world graph into stable traffic fixtures.
//
// Reads `public/world/roads/graph.json.gz` (a gitignored, generated file) and writes:
//   pipeline/traffic/fixtures/intersection-<controllerId>.json   one local subgraph per signal group
//   pipeline/traffic/fixtures/movements.json                     per-approach movement classification
//   pipeline/traffic/fixtures/summary.json                       whole-graph + per-intersection counts
//
// It only READS the graph; it never touches pipeline/traffic.py, web/, or the runtime. Use it to
// give IDOK-1061's "18/18 real-graph" check a reproducible fixture instead of a synthetic one.
//
// Nothing here is random and every collection is sorted, so two runs over the same graph produce
// byte-identical files (same sha256). Only Node built-ins are used: zlib + fs + crypto.
//
// Usage:
//   node scripts/extract-traffic-fixtures.mjs [graphPath]
//   npm run fixtures:traffic
//
// graphPath defaults to public/world/roads/graph.json.gz. Override with the first argument or the
// TRAFFIC_GRAPH env var (e.g. a fixture copy that lives outside the working tree). If the file is
// missing the script errors out — it never invents data.

import {createHash} from 'node:crypto'
import {existsSync, mkdirSync, readFileSync, writeFileSync} from 'node:fs'
import {dirname, relative, resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {gunzipSync} from 'node:zlib'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const DEFAULT_GRAPH = resolve(ROOT, 'public/world/roads/graph.json.gz')
const OUT_DIR = resolve(ROOT, 'pipeline/traffic/fixtures')

// ---------------------------------------------------------------------------------------------
// Fixed classification thresholds (see《交通系统方案 V2.6》§9.1 第 2 步 / 附录 A 进口口径).
// Angle is measured from the approach's own travel heading (the from→to lane) to the exit lane's
// travel heading, signed in a horizontal east–north plane: positive = the exit is to the driver's
// LEFT (counter-clockwise), negative = to the right.
//   |deg| <  20°   → through   (straight on)
//   20° … 135°     → left / right  (per the sign above)
//   |deg| >  135°  → uturn
// 20° and 135° are inclusive on the non-through side; the boundaries are frozen here so every
// downstream consumer (1061/1062/1063) classifies a movement the same way.
// ---------------------------------------------------------------------------------------------
const THROUGH_MAX_DEG = 20
const UTURN_MIN_DEG = 135

const CARRIES_TRAFFIC = (lane) =>
  (lane.kind === 'motor' || lane.kind === 'bus') && !lane.gradeSeparated

function fail(message) {
  console.error(`extract-traffic-fixtures: ${message}`)
  process.exit(1)
}

function loadGraph(path) {
  if (!existsSync(path)) {
    fail(
      `graph not found at ${relative(process.cwd(), path) || path}.\n` +
        `  public/world/roads/graph.json.gz is generated and not tracked by git. Bake the dev world\n` +
        `  (npm run world:dev) or pass an existing copy: node scripts/extract-traffic-fixtures.mjs <graph.json.gz>`,
    )
  }
  const raw = gunzipSync(readFileSync(path))
  let graph
  try {
    graph = JSON.parse(raw.toString('utf8'))
  } catch (error) {
    fail(`could not parse ${path} as JSON: ${error.message}`)
  }
  for (const key of ['nodes', 'lanes', 'signals']) {
    if (!Array.isArray(graph[key])) fail(`${path} is missing a "${key}" array`)
  }
  return graph
}

// Deterministic JSON: object keys written in sorted order, arrays left as authored (we sort them
// ourselves per collection), 2-space indent so a human can diff a fixture. This is what makes the
// sha256 stable across runs.
function stableStringify(value) {
  const sortKeys = (node) => {
    if (Array.isArray(node)) return node.map(sortKeys)
    if (node && typeof node === 'object') {
      const out = {}
      for (const key of Object.keys(node).sort()) out[key] = sortKeys(node[key])
      return out
    }
    return node
  }
  return `${JSON.stringify(sortKeys(value), null, 2)}\n`
}

function headingEN(from, to) {
  const dx = to.x - from.x
  const dz = to.z - from.z
  const length = Math.hypot(dx, dz)
  if (!(length > 0)) return null
  // East–north plane: east = +x, north = −z.
  return {e: dx / length, n: -dz / length}
}

function classify(deg) {
  const abs = Math.abs(deg)
  if (abs < THROUGH_MAX_DEG) return 'through'
  if (abs > UTURN_MIN_DEG) return 'uturn'
  return deg > 0 ? 'left' : 'right'
}

function round1(value) {
  return Math.round(value * 10) / 10
}

// ---------------------------------------------------------------------------------------------
// Signal structure: group → member nodes; signal node → lanes it serves; node → group.
// Mirrors web/src/traffic/signal-approach.ts `signalApproaches()` so the fixture counts the same
// "import" as the runtime: a motor/bus lane whose `to` is a signal node, whose id is in that node's
// phase lanes, and whose `from` is not another node of the same group (internal junction links).
// ---------------------------------------------------------------------------------------------
function readSignals(graph) {
  const servedByNode = new Map()
  const membersByGroup = new Map()
  const groupByNode = new Map()
  for (const signal of graph.signals) {
    if (!servedByNode.has(signal.node)) {
      const lanes = new Set()
      for (const phase of signal.phases ?? []) for (const lane of phase.lanes ?? []) lanes.add(lane)
      servedByNode.set(signal.node, {group: signal.group, lanes})
    }
    let members = membersByGroup.get(signal.group)
    if (!members) membersByGroup.set(signal.group, (members = new Set()))
    members.add(signal.node)
    groupByNode.set(signal.node, signal.group)
  }
  return {servedByNode, membersByGroup, groupByNode}
}

function extractApproaches(graph, signals) {
  const nodes = new Map(graph.nodes.map((node) => [node.id, node]))
  const approaches = new Map()
  for (const lane of graph.lanes) {
    if (!CARRIES_TRAFFIC(lane)) continue
    const served = signals.servedByNode.get(lane.to)
    if (!served) continue
    if (!served.lanes.has(lane.id)) continue
    if (signals.membersByGroup.get(served.group).has(lane.from)) continue
    if (!nodes.has(lane.from) || !nodes.has(lane.to)) continue
    const key = `${lane.from}>${lane.to}`
    const known = approaches.get(key)
    if (known) known.laneIds.push(lane.id)
    else approaches.set(key, {key, from: lane.from, to: lane.to, group: served.group, laneIds: [lane.id]})
  }
  return {nodes, approaches}
}

// Neighbours a car can drive to inside one junction, using only carrying lanes whose BOTH ends are
// member nodes of the same group.
function internalAdjacency(graph, members) {
  const adjacency = new Map()
  for (const member of members) adjacency.set(member, [])
  for (const lane of graph.lanes) {
    if (!CARRIES_TRAFFIC(lane)) continue
    if (members.has(lane.from) && members.has(lane.to)) adjacency.get(lane.from).push(lane.to)
  }
  return adjacency
}

function reachableMembers(start, adjacency) {
  const seen = new Set([start])
  const queue = [start]
  while (queue.length) {
    const current = queue.shift()
    for (const next of adjacency.get(current) ?? []) {
      if (seen.has(next)) continue
      seen.add(next)
      queue.push(next)
    }
  }
  return seen
}

// Exit lanes leaving the junction: carrying lanes that start at a reachable member and end outside
// the group.
function exitLanes(graph, members, reachable) {
  const exits = []
  for (const lane of graph.lanes) {
    if (!CARRIES_TRAFFIC(lane)) continue
    if (!members.has(lane.from)) continue
    if (members.has(lane.to)) continue
    if (!reachable.has(lane.from)) continue
    exits.push(lane)
  }
  return exits
}

function buildMovements(graph, signals, nodes, approaches) {
  const {membersByGroup} = signals
  const adjacencyByGroup = new Map()
  const out = []
  const totals = {through: 0, left: 0, right: 0, uturn: 0}
  const approachesPerGroup = new Map()

  for (const approach of approaches.values()) {
    const members = membersByGroup.get(approach.group)
    let adjacency = adjacencyByGroup.get(approach.group)
    if (!adjacency) adjacencyByGroup.set(approach.group, (adjacency = internalAdjacency(graph, members)))
    const reachable = reachableMembers(approach.to, adjacency)

    const start = nodes.get(approach.from)
    const entry = nodes.get(approach.to)
    const hin = headingEN(start, entry)

    // One movement per distinct exit node (a wide exit may have several lanes to the same `to`).
    // Keep the straightest lane to that `to` as the representative so the angle is the lane's own.
    const byExit = new Map()
    for (const lane of exitLanes(graph, members, reachable)) {
      if (lane.to === approach.from) continue // exiting back down the approach road is not a turn
      const exitFrom = nodes.get(lane.from)
      const exitTo = nodes.get(lane.to)
      if (!exitFrom || !exitTo || !hin) continue
      const hout = headingEN(exitFrom, exitTo)
      if (!hout) continue
      const dot = hin.e * hout.e + hin.n * hout.n
      const cross = hin.e * hout.n - hin.n * hout.e
      const deg = (Math.atan2(cross, dot) * 180) / Math.PI
      const movement = {
        lane: lane.id,
        to: lane.to,
        street: lane.street ?? null,
        angleDeg: round1(deg),
        movement: classify(deg),
      }
      const existing = byExit.get(lane.to)
      if (!existing || Math.abs(movement.angleDeg) < Math.abs(existing.angleDeg)) byExit.set(lane.to, movement)
    }

    const movements = [...byExit.values()].sort(
      (a, b) => a.angleDeg - b.angleDeg || a.lane - b.lane,
    )
    let primary = null
    for (const movement of movements) {
      if (primary === null || Math.abs(movement.angleDeg) < Math.abs(primary.angleDeg)) primary = movement
    }
    if (primary) totals[primary.movement] += 1

    const entryLanes = [...approach.laneIds].sort((a, b) => a - b)
    out.push({
      key: approach.key,
      group: approach.group,
      from: approach.from,
      to: approach.to,
      // street of the road being approached: first non-placeholder name among the approach lanes
      street: pickStreet(graph, entryLanes),
      entryLanes,
      primary: primary ? primary.movement : 'none',
      movements,
    })

    let counts = approachesPerGroup.get(approach.group)
    if (!counts) approachesPerGroup.set(approach.group, (counts = {through: 0, left: 0, right: 0, uturn: 0, none: 0}))
    counts[primary ? primary.movement : 'none'] += 1
  }

  out.sort((a, b) => a.group - b.group || a.key.localeCompare(b.key))
  return {approaches: out, totals, perGroup: approachesPerGroup}
}

function pickStreet(graph, laneIds) {
  const byId = new Map(graph.lanes.map((lane) => [lane.id, lane]))
  for (const id of laneIds) {
    const street = byId.get(id)?.street
    if (street && !street.startsWith('@')) return street
  }
  for (const id of laneIds) {
    const street = byId.get(id)?.street
    if (street) return street
  }
  return null
}

// ---------------------------------------------------------------------------------------------
// One fixture per group: a self-contained local subgraph. Every lane touching a member node
// (internal junction links, approach lanes, exit lanes) is kept, along with every node those lanes
// reference and the signal entries for the member nodes. Sorted by id so the output is stable.
// ---------------------------------------------------------------------------------------------
function buildIntersectionFixture(graph, group, members) {
  const memberSet = members
  const laneIds = new Set()
  const nodeIds = new Set(members)
  for (const lane of graph.lanes) {
    if (memberSet.has(lane.from) || memberSet.has(lane.to)) {
      laneIds.add(lane.id)
      nodeIds.add(lane.from)
      nodeIds.add(lane.to)
    }
  }
  const nodes = graph.nodes.filter((node) => nodeIds.has(node.id)).sort((a, b) => a.id - b.id)
  const lanes = graph.lanes.filter((lane) => laneIds.has(lane.id)).sort((a, b) => a.id - b.id)
  const signals = graph.signals
    .filter((signal) => memberSet.has(signal.node))
    .sort((a, b) => a.node - b.node)
  return {
    controllerId: group,
    nodes,
    lanes,
    signals,
    // Convenience counts so a reviewer can eyeball one file without cross-referencing the summary.
    counts: {nodes: nodes.length, lanes: lanes.length, signals: signals.length},
  }
}

function writeJson(path, value) {
  writeFileSync(path, stableStringify(value))
}

function main() {
  const graphPath = resolve(process.argv[2] ?? process.env.TRAFFIC_GRAPH ?? DEFAULT_GRAPH)
  const started = process.hrtime.bigint()
  const graph = loadGraph(graphPath)

  const signals = readSignals(graph)
  const {nodes, approaches} = extractApproaches(graph, signals)
  const movementData = buildMovements(graph, signals, nodes, approaches)

  const groups = [...signals.membersByGroup.keys()].sort((a, b) => a - b)
  mkdirSync(OUT_DIR, {recursive: true})

  const files = []

  for (const group of groups) {
    const members = signals.membersByGroup.get(group)
    const fixture = buildIntersectionFixture(graph, group, members)
    const name = `intersection-${group}.json`
    writeJson(resolve(OUT_DIR, name), fixture)
    files.push({name, controllerId: group, ...fixture.counts})
  }

  // movements.json — per-approach classification + totals. Group entries so the file is readable.
  const movementsDoc = {
    thresholds: {throughMaxDeg: THROUGH_MAX_DEG, uturnMinDeg: UTURN_MIN_DEG},
    note:
      'Angle is from the approach travel heading to the exit travel heading, signed east-north ' +
      '(positive = left). |deg|<20 through; 20–135 left/right; >135 uturn. One entry per distinct ' +
      'exit node; `primary` is the smallest-|angle| movement.',
    approaches: movementData.approaches,
    totalsByApproach: movementData.totals,
    perGroup: [...movementData.perGroup.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([controllerId, counts]) => ({controllerId, ...counts})),
  }
  writeJson(resolve(OUT_DIR, 'movements.json'), movementsDoc)

  const summary = {
    source: relative(ROOT, graphPath) || graphPath,
    generatedBy: 'scripts/extract-traffic-fixtures.mjs',
    graph: {
      nodes: graph.nodes.length,
      lanes: graph.lanes.length,
      walks: (graph.walks ?? []).length,
      signals: graph.signals.length,
      quiet: (graph.quiet ?? []).length,
    },
    signalNodes: graph.signals.length,
    groups: groups.length,
    approaches: approaches.size,
    movementTotals: movementData.totals,
    intersections: files,
  }
  writeJson(resolve(OUT_DIR, 'summary.json'), summary)

  const elapsedMs = Number(process.hrtime.bigint() - started) / 1e6
  const digest = (name) => createHash('sha256').update(readFileSync(resolve(OUT_DIR, name))).digest('hex')
  console.log('traffic fixtures written to', relative(ROOT, OUT_DIR))
  console.log(
    `  graph: nodes=${summary.graph.nodes} lanes=${summary.graph.lanes} signals=${summary.graph.signals} ` +
      `walks=${summary.graph.walks} quiet=${summary.graph.quiet}`,
  )
  console.log(
    `  summary: signalNodes=${summary.signalNodes} groups=${summary.groups} approaches=${summary.approaches}`,
  )
  console.log(`  movements: ${JSON.stringify(summary.movementTotals)}`)
  console.log(`  files: ${files.length} intersection fixtures + movements.json + summary.json`)
  console.log(`  summary.json sha256: ${digest('summary.json')}`)
  console.log(`  elapsed: ${elapsedMs.toFixed(1)} ms`)
}

main()
