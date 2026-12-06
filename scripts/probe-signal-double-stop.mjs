import assert from 'node:assert/strict'
import {existsSync, readFileSync} from 'node:fs'
import {join} from 'node:path'
import {gunzipSync} from 'node:zlib'
import {Traffic} from '../web/src/traffic/sim.ts'

const roadsDir = process.argv[2] ?? 'public/world/roads'
const seconds = Number(process.env.SIGNAL_STOP_SECONDS ?? 600)
const dt = 1 / 60
assert.ok(Number.isFinite(seconds) && seconds >= 600, 'SIGNAL_STOP_SECONDS must be at least 600')
const coreCells = (process.env.SIGNAL_STOP_CELLS ?? '-3_-1,-2_-1,-1_0').split(',').map(key => key.trim()).filter(Boolean)
const manifestPath = join(roadsDir, 'cells.json')
if (!existsSync(manifestPath)) throw new Error(`Missing ${manifestPath}; install the public dev world with npm run world:dev`)
const available = new Set(JSON.parse(readFileSync(manifestPath, 'utf8')))
const cells = coreCells.filter(key => available.has(key) && existsSync(join(roadsDir, `${key}.json.gz`)))
if (!cells.length) throw new Error(`No old-town core road cells found in ${roadsDir}`)

const nodeRows = new Map(), laneRows = new Map(), signalRows = new Map(), walkRows = new Map()
for (const key of cells) {
  const graph = JSON.parse(gunzipSync(readFileSync(join(roadsDir, `${key}.json.gz`))))
  for (const row of graph.nodes ?? []) nodeRows.set(row.id, row)
  for (const row of graph.lanes ?? []) laneRows.set(row.id, row)
  for (const row of graph.signals ?? []) signalRows.set(row.node, row)
  for (const row of graph.walks ?? []) walkRows.set(JSON.stringify(row), row)
}
if (!signalRows.size) throw new Error(`Core cells ${cells.join(', ')} have no signal nodes`)
const graph = {nodes: [...nodeRows.values()], lanes: [...laneRows.values()], signals: [...signalRows.values()], walks: [...walkRows.values()]}

let seed = 0x1062
const random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32)
const sim = new Traffic(graph, random)
const groupsInGraph = new Set(graph.signals.map(signal => signal.group ?? signal.node))
const camera = {x: -768, y: 0, z: -256}
const steps = Math.ceil(seconds / dt)
const started = performance.now()
console.error(`Simulating ${steps} fixed steps (${seconds} s) across ${cells.join(', ')}`)
for (let step = 0; step < steps; step++) sim.step(dt, camera)
const groups = [...new Set([...groupsInGraph, ...sim.signalStopsByGroup.keys(), ...sim.signalDoubleStops.keys()])].sort((a, b) => a - b)
const byGroup = groups.map(junctionGroup => ({
  junctionGroup,
  totalStops: sim.signalStopsByGroup.get(junctionGroup) ?? 0,
  secondStops: sim.signalDoubleStops.get(junctionGroup) ?? 0,
}))
console.log(JSON.stringify({
  seed: '0x1062', dt, seconds, cells, graph: {nodes: graph.nodes.length, lanes: graph.lanes.length, signalNodes: graph.signals.length, junctionGroups: groupsInGraph.size},
  junctionGroupMapping: 'IDOK-1061 is not merged yet; junctionGroup is used as the temporary controller key.',
  totalStops: byGroup.reduce((sum, row) => sum + row.totalStops, 0),
  secondStops: byGroup.reduce((sum, row) => sum + row.secondStops, 0),
  byGroup,
  actorsRemaining: sim.actors.length,
  elapsedMs: Math.round(performance.now() - started),
}, null, 2))
