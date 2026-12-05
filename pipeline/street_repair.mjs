// Runs street-worker patches for pipeline/street_repair.py, with the client's own TypeScript (Node >= 22.6,
// no build step), so the baked data is exactly what the worker used to compute.
// argv[2]: stage. stdin: one JSON line per tile `{"tile", "origin": [x, z], "streets": [...]}` (the street lists).
// stdout: one JSON line per tile with the stage's result. Kerb edges are `[x1, z1, x2, z2]` chunk-local cm in
// curbEdgeKeyCm order.
import {createInterface} from 'node:readline'
import {curbEdgeKeyCm, repairStreetPaths} from '../web/src/ground-repair.ts'
import {findCornerPits} from '../web/src/corner-pits.ts'

const edge = key => key.split(/[|,]/).map(Number)

const STAGES = {
  // worker-1-ground-repair: input = section 0 as decoded.
  'ground-repair'({origin, streets: [paths]}) {
    const repaired = repairStreetPaths(paths, origin)
    return {paths: repaired.paths.slice(0, paths.length), added: repaired.paths.slice(paths.length),
      flush: repaired.flushPaths, skip: [...repaired.skipCurbEdges].map(edge)}
  },
  // worker-2-corner-pits: input = the repaired paths (sections 0 + 21), as the worker passes them.
  'corner-pits'({streets}) {
    const pits = findCornerPits([...streets[0], ...streets[21] ?? []], streets[11]?.[0])
    return {pits: pits.map(pit => [pit.asphalt, pit.sidewalk]),
      skip: pits.flatMap(pit => pit.seams.map(([a, b]) => edge(curbEdgeKeyCm(a[0], a[1], b[0], b[1]))))}
  },
}

const run = STAGES[process.argv[2]]
if (!run) throw new Error(`unknown stage ${process.argv[2]}`)
for await (const line of createInterface({input: process.stdin, crlfDelay: Infinity})) {
  if (!line) continue
  const input = JSON.parse(line)
  process.stdout.write(JSON.stringify({tile: input.tile, ...run(input)}) + '\n')
}
