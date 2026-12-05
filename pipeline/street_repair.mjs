// Runs the street path repair (web/src/ground-repair.ts) for pipeline/street_repair.py.
// stdin: one JSON line per tile `{"tile": name, "origin": [x, z], "paths": [...]}`.
// stdout: one JSON line per tile `{"tile", "paths", "added", "flush", "skip"}`, where `skip` holds curb edges
// as `[x1, z1, x2, z2]` (chunk-local cm, already in curbEdgeKeyCm order).
// Needs Node >= 22.6 (imports the TypeScript module directly, no build step).
import {createInterface} from 'node:readline'
import {repairStreetPaths} from '../web/src/ground-repair.ts'

const lines = createInterface({input: process.stdin, crlfDelay: Infinity})
for await (const line of lines) {
  if (!line) continue
  const {tile, origin, paths} = JSON.parse(line)
  const repaired = repairStreetPaths(paths, origin)
  const added = repaired.paths.slice(paths.length)
  const skip = [...repaired.skipCurbEdges].map(key => key.split(/[|,]/).map(Number))
  process.stdout.write(JSON.stringify({tile, paths: repaired.paths.slice(0, paths.length), added, flush: repaired.flushPaths, skip}) + '\n')
}
