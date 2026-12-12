#!/usr/bin/env node
// City-wide terrain / street / water / bridge connectivity audit (IDOK-1155). See docs/audit-connectivity.md.
//
//   npm run audit:connectivity -- <world dir> [--out dir] [--baseline report.json] [--tiles 105_27,101_42]
//                                 [--box x0,z0,x1,z1] [--jobs N] [--build <40-hex sha>] [--landmarks public/landmarks]
//                                 [--edges file.json [--edges-min 2.5]] [--ends file.json] [--paving file.json]
//
// Writes <out>/report.json (every finding, deterministic: same pack → same bytes) and <out>/report.md.
// With --baseline it exits 1 when any category or cause has more findings than the baseline report.
// With --edges it only writes the street edge samples that drop at least --edges-min m (default the `elevated`
// threshold) to the ground, per tile: [ring, along, x, z, nx, nz, top, ground, kind, x0, z0, x1, z1, open] (tile-local
// metres, the sample's slice of its polygon edge, open = 1 where no vertical face closes the drop).
// pipeline/edge_structures.py builds structures on them.
// With --ends it only writes every bridge deck end sample category E measures, per tile:
// [ax, ay, az, bx, by, bz, f, nx, nz, water, landings, side] (end edge in tile-local cm, the sample at fraction f along
// it, outward normal, water level beyond or null, every walkable height 0.3 m beyond in m, the ground last; side = 1 for
// a side edge category E skips). pipeline/deck_end_refit.py lands the ends, and sides lying just above a street, on them.
// With --paving it only writes the landmark paving edge samples category L measures whose outside is bare ground (no
// street, deck) and no vertical face closes, per tile: [x, z, paving, ox, oz, world] (paving cell, its height, the
// point 1 m outside, the world surface there; tile-local m). pipeline/landmark_edges.py grades the ground to them.
import {readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync} from 'node:fs'
import {Worker} from 'node:worker_threads'
import {availableParallelism} from 'node:os'
import {execSync} from 'node:child_process'
import {landmarkTriangles, tileLandmarkTris} from './audit-connectivity/landmarks.mjs'

const args = process.argv.slice(2)
const opt = (name, fallback) => {
  const i = args.indexOf(name)
  return i >= 0 ? args[i + 1] : fallback
}
const positional = args.filter((a, i) => !a.startsWith('--') && !args[i - 1]?.startsWith('--'))
const worldDir = (positional[0] ?? 'public/world').replace(/\/$/, '')
const outDir = opt('--out', 'audit-connectivity')
const jobs = Number(opt('--jobs', Math.max(1, Math.min(8, availableParallelism() - 2))))
const landmarkDir = opt('--landmarks', 'public/landmarks')
const edgesFile = opt('--edges'),
  edgesMin = opt('--edges-min') === undefined ? undefined : Number(opt('--edges-min')),
  endsFile = opt('--ends'),
  pavingFile = opt('--paving')
let build = opt('--build')
if (!build)
  try {
    build = execSync('git rev-parse HEAD', {encoding: 'utf8'}).trim()
  } catch {
    build = '0'.repeat(40)
  }

export const THRESHOLDS = {
  edgeStep: 0.5, // m between edge samples (B, C)
  edgeCover: 0.45, // a street surface this far below the edge still counts as the continuation
  elevated: 3, // B/C: a drop this tall is an elevated way drawn as a street ribbon
  bDrop: 0.4, // B: street top above the terrain 0.5–1 m outside
  closedFaceMax: 0.6, // B: taller ordinary street faces remain face-wall findings
  cGap: 0.15, // C: open gap under an unskirted minor path edge
  reverse: 0.1, // C: terrain above the drawn street
  reverseMinCells: 2, // C: at least this many 1 m cells
  dHigh: 3, // D: street top above the water surface within dReach
  dReach: 12,
  dWall: 1, // D: vertical step (within 0.5 m) in the bank section
  eStep: 0.1, // E: deck end vs landing height
  eGap: 0.2, // E: plan gap to the next surface at deck level
  eHang: 0.3, // E: deck end above whatever is under it
  fStep: 2, // F: sample spacing
  fTol: Number(process.env.AUDIT_FTOL ?? 0.25), // F: support vs drawn surface
  fHeadroom: Number(process.env.AUDIT_FHEADROOM ?? 1.7), // F: a layer with another drawn surface less than this above it is not standable (walk config height)
  aSeam: 0.05, // A: ground crack across a tile border
  aStreetSeam: 0.1, // A: street step across a tile border
  groundFloor: 50, // A: ground below this height (m) is a no-data cell drawn as a pit
  lSeam: 0.3, // L: landmark paving edge vs the world surface next to it
  lGround: 0.6, // L: a landmark surface within this height of the world surface under it is paving laid over the world
  hFloor: 0.05, // H: chase camera this far below the drawn surface over it
  platformLift: 0.3, // T: grade rise in metres
  platformDistance: 6, // T: distance to any walkable path polygon, including neighbouring tiles
  platformBankReach: 6, // same registered-bank corridor as D
}

const manifest = JSON.parse(readFileSync(`${worldDir}/manifest.json`, 'utf8'))
const blockLifts = []
if (!edgesFile && !endsFile && !pavingFile) {
  const fixesDir = new URL('../pipeline/fixes/', import.meta.url)
  for (const file of readdirSync(fixesDir)
    .filter(name => name.endsWith('.json'))
    .sort()) {
    const fix = JSON.parse(readFileSync(new URL(file, fixesDir), 'utf8'))
    if (fix.step !== 'block_lifts' || !manifest.bakedFixes?.includes(fix.fix)) continue
    for (const place of fix.places ?? []) {
      const geometry = place.geometry
      const polygons =
        geometry?.type === 'Polygon'
          ? [geometry.coordinates]
          : geometry?.type === 'MultiPolygon'
            ? geometry.coordinates
            : []
      for (const polygon of polygons)
        blockLifts.push(
          polygon.map(ring =>
            ring.map(([x, z]) =>
              fix.crs === 'world'
                ? [x, z]
                : [(x - 110.3) * 111320 * Math.cos((25.28 * Math.PI) / 180), (25.28 - z) * 110574],
            ),
          ),
        )
    }
  }
}
const chunkKey = c => `${c.x},${c.z}`
const byOrigin = new Map(manifest.chunks.map(c => [chunkKey(c), c]))
let chunks = manifest.chunks
const tilesArg = opt('--tiles'),
  boxArg = opt('--box')
if (tilesArg) {
  const want = new Set(tilesArg.split(',').map(t => `${t.replace(/\.glc$/, '')}.glc`))
  chunks = chunks.filter(c => want.has(c.file))
}
if (boxArg) {
  const [x0, z0, x1, z1] = boxArg.split(',').map(Number)
  chunks = chunks.filter(c => c.x + 256 > x0 && c.x < x1 && c.z + 256 > z0 && c.z < z1)
}
chunks = [...chunks].sort((a, b) => a.file.localeCompare(b.file))

// frozen downtown core (pipeline/legacy_core.py: tiles whose centre is ≥ 1.5 chunks inside EXTENT)
const [west, north, width, height] = [-2304, -2560, 3584, 5888]
const frozen = c =>
  Math.min(c.x + 128 - west, west + width - c.x - 128, c.z + 128 - north, north + height - c.z - 128) >= 384

// tunnel corridors (portals extended by the approach), world metres
// tunnel mouths: the cut approaches and portals, where tunnels.ts replaces the ground and the streets (world metres)
const tunnels = (manifest.tunnels ?? []).flatMap(t => {
  if (!t.portals?.length || t.portals.length < 2) return []
  const [[ax, , az], [bx, , bz]] = t.portals,
    len = Math.hypot(bx - ax, bz - az) || 1,
    ex = (bx - ax) / len,
    ez = (bz - az) / len,
    ap = (t.approach ?? 30) + 4,
    half = (t.halfWidth ?? 6) + 3
  return [
    [ax - ex * ap, az - ez * ap, ax + ex * 6, az + ez * 6, half],
    [bx - ex * 6, bz - ez * 6, bx + ex * ap, bz + ez * ap, half],
  ]
})
const tileTunnels = c =>
  tunnels.filter(
    ([ax, az, bx, bz, h]) =>
      Math.max(ax, bx) + h >= c.x &&
      Math.min(ax, bx) - h <= c.x + 256 &&
      Math.max(az, bz) + h >= c.z &&
      Math.min(az, bz) - h <= c.z + 256,
  )

// --probe x,z: print every drawn surface and collider at that world point (for checking a finding by hand)
const probeAt = opt('--probe')?.split(',').map(Number)
const t0 = performance.now()
const landmarks = existsSync(landmarkDir) ? await landmarkTriangles(manifest, landmarkDir) : []
if (!landmarks.length) console.warn(`[audit] no landmark models in ${landmarkDir}: landmark surfaces are not excluded`)
console.error(`[audit] ${chunks.length} tiles, ${landmarks.length} landmarks, ${jobs} workers`)

// ---- worker pool
const results = new Map()
await new Promise((resolve, reject) => {
  let next = 0,
    done = 0,
    failed = 0
  const workers = []
  const send = w => {
    if (next >= chunks.length) {
      w.terminate()
      return
    }
    const c = chunks[next++]
    w.postMessage({
      tile: c,
      landmarkTris: tileLandmarkTris(landmarks, c.x, c.z),
      tunnels: tileTunnels(c),
      frozen: frozen(c),
    })
  }
  for (let i = 0; i < Math.min(jobs, chunks.length); i++) {
    const w = new Worker(new URL('./audit-connectivity/worker.mjs', import.meta.url), {
      workerData: {
        worldDir,
        bakedFixes: manifest.bakedFixes ?? [],
        thresholds: THRESHOLDS,
        probe: probeAt,
        edgesOnly: !!edgesFile,
        edgesMin,
        endsOnly: !!endsFile,
        pavingOnly: !!pavingFile,
        blockLifts,
      },
      resourceLimits: {maxOldGenerationSizeMb: 640},
    })
    workers.push(w)
    w.on('message', msg => {
      if (msg.ready) {
        send(w)
        return
      }
      if (msg.error) {
        failed++
        console.error(`[audit] ${msg.file}: ${msg.error.split('\n').slice(0, 3).join(' | ')}`)
      }
      results.set(msg.file, msg)
      if (++done % 200 === 0)
        console.error(`[audit] ${done}/${chunks.length} ${((performance.now() - t0) / 1000).toFixed(0)} s`)
      if (done === chunks.length) resolve(failed)
      else send(w)
    })
    w.on('error', reject)
  }
  if (!chunks.length) resolve(0)
})

if (endsFile) {
  const out = {}
  let failed = 0
  for (const c of chunks) {
    const r = results.get(c.file)
    if (r?.error) failed++
    if (r?.deckEnds?.length) out[c.file.replace('.glc', '')] = r.deckEnds
  }
  writeFileSync(endsFile, JSON.stringify(out))
  console.error(`[audit] deck ends of ${Object.keys(out).length} tiles → ${endsFile}, ${failed} failed`)
  process.exit(failed ? 1 : 0)
}
if (pavingFile) {
  const out = {}
  let failed = 0
  for (const c of chunks) {
    const r = results.get(c.file)
    if (r?.error) failed++
    if (r?.paving?.length) out[c.file.replace('.glc', '')] = r.paving
  }
  writeFileSync(pavingFile, JSON.stringify(out))
  console.error(`[audit] landmark paving edges of ${Object.keys(out).length} tiles → ${pavingFile}, ${failed} failed`)
  process.exit(failed ? 1 : 0)
}
if (edgesFile) {
  const out = {}
  let failed = 0
  for (const c of chunks) {
    const r = results.get(c.file)
    if (r?.error) failed++
    if (r?.highEdges?.length) out[c.file.replace('.glc', '')] = r.highEdges
  }
  writeFileSync(edgesFile, JSON.stringify(out))
  console.error(`[audit] high edges of ${Object.keys(out).length} tiles → ${edgesFile}, ${failed} failed`)
  process.exit(failed ? 1 : 0)
}
for (const r of results.values()) if (r.probe) console.log(JSON.stringify(r.probe))
// ---- A: tile seams and missing tiles (needs neighbours)
const findings = []
for (const r of results.values()) if (r.findings) findings.push(...r.findings)
const seam = (c, d, side, otherSide, alongX) => {
  const a = results.get(c.file)?.edges,
    b = results.get(d.file)?.edges
  if (!a || !b) return
  const runs = {g: [], s: []}
  for (let i = 0; i <= 256; i++) {
    const dg = Math.abs(a[side].g[i] - b[otherSide].g[i])
    const x = alongX ? c.x + i : c.x + (side === 'e' ? 256 : 0),
      z = alongX ? c.z + (side === 's' ? 256 : 0) : c.z + i
    if (dg > THRESHOLDS.aSeam) runs.g.push({i, x, z, d: dg})
    const sa = a[side].s[i],
      sb = b[otherSide].s[i]
    // same surface kind on both sides (a kerb crossing the border obliquely is not a step)
    if (sa && sb && sa[1] === sb[1] && Math.abs(sa[0] - sb[0]) > THRESHOLDS.aStreetSeam && Math.abs(sa[0] - sb[0]) < 3)
      runs.s.push({i, x, z, d: Math.abs(sa[0] - sb[0]), y: Math.max(sa[0], sb[0])})
  }
  for (const [sub, list] of [
    ['ground-crack', runs.g],
    ['street-step', runs.s],
  ]) {
    let run = []
    const flush = () => {
      if (run.length < 2) {
        run = []
        return
      }
      const w = run.reduce((p, q) => (q.d > p.d ? q : p))
      const wet = a.wet[{w: 0, e: 1, n: 2, s: 3}[side]] !== b.wet[{w: 0, e: 1, n: 2, s: 3}[otherSide]]
      findings.push({
        cat: 'A',
        sub,
        tile: c.file.replace('.glc', ''),
        x: Math.round(w.x * 100) / 100,
        z: Math.round(w.z * 100) / 100,
        y: sub === 'ground-crack' ? a[side].g[w.i] : w.y,
        max: Math.round(w.d * 100) / 100,
        length: run.length,
        area: Math.round(run.reduce((s, p) => s + p.d, 0) * 100) / 100,
        neighbour: d.file.replace('.glc', ''),
        cause: sub === 'ground-crack' ? (wet ? 'tile-seam-wet-edge-no-lerp' : 'tile-seam') : 'tile-seam-street',
        frozen: frozen(c) || frozen(d),
      })
      run = []
    }
    for (const p of list) {
      if (run.length && p.i !== run[run.length - 1].i + 1) flush()
      run.push(p)
    }
    flush()
  }
}
for (const c of chunks) {
  const east = byOrigin.get(`${c.x + 256},${c.z}`),
    south = byOrigin.get(`${c.x},${c.z + 256}`)
  if (east && results.has(east.file)) seam(c, east, 'e', 'w', false)
  if (south && results.has(south.file)) seam(c, south, 's', 'n', true)
}
// missing tiles inside the playable region
const region = manifest.region?.local
if (region && !tilesArg && !boxArg) {
  const inRegion = (x, z) => {
    let hit = false
    for (let i = 0, j = region.length - 1; i < region.length; j = i++) {
      const [ax, az] = region[i],
        [bx, bz] = region[j]
      if (az > z !== bz > z && x < ((bx - ax) * (z - az)) / (bz - az) + ax) hit = !hit
    }
    return hit
  }
  const [ex, ez, ew, eh] = manifest.extent
  for (let z = ez; z < ez + eh; z += 256)
    for (let x = ex; x < ex + ew; x += 256) {
      if (byOrigin.has(`${x},${z}`) || !inRegion(x + 128, z + 128)) continue
      findings.push({
        cat: 'A',
        sub: 'missing-tile',
        tile: `${(x + 26880) / 256}_${(z + 9984) / 256}`,
        x: x + 128,
        z: z + 128,
        y: 0,
        max: 0,
        length: 256,
        area: 65536,
        cause: 'tile-not-in-pack',
        frozen: false,
      })
    }
}

// ---- severity, view links, deterministic order
const ll = (x, z) => ({lat: 25.28 - z / 110574, lon: 110.3 + x / (111320 * Math.cos((25.28 * Math.PI) / 180))})
function viewLink(f) {
  // a player-height camera 8 m back along -z / +x, looking at the spot (yaw 0 = north = -z)
  const tx = f.x,
    tz = f.z,
    ty = Number.isFinite(f.y) ? f.y : 0
  const cx = tx + 4,
    cz = tz + 7,
    cy = ty + 1.7
  const yaw = (Math.atan2(-(tx - cx), -(tz - cz)) * 180) / Math.PI
  const pitch = (Math.atan2(ty - cy, Math.hypot(tx - cx, tz - cz)) * 180) / Math.PI
  const r6 = v => Math.round(v * 1e6) / 1e6
  const view = {
    mode: 'fly',
    x: r6(cx),
    y: r6(cy),
    z: r6(cz),
    ...Object.fromEntries(Object.entries(ll(cx, cz)).map(([k, v]) => [k, Math.round(v * 1e9) / 1e9])),
    yaw: Math.round(yaw * 10) / 10,
    pitch: Math.round(pitch * 10) / 10,
    fov: 60,
    alt: r6(cy),
    heading: Math.round((((-yaw % 360) + 360) % 360) * 10) / 10,
    target: null,
    landmark_id: null,
    build,
  }
  return `https://glol.rcpd.cc/?view=${Buffer.from(JSON.stringify(view)).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')}`
}
for (const f of findings) {
  const m = f.max === 99 ? 3 : f.max
  const score =
    f.sub === 'bank-staircase'
      ? f.length
      : f.cat === 'T'
        ? m * Math.sqrt(f.area)
        : f.cat === 'A'
          ? (f.area ?? 0)
          : m * Math.sqrt(Math.max(1, f.length))
  f.severity = Math.round(score * 100) / 100
  f.view = viewLink(f)
}
const CATS = ['A', 'B', 'C', 'D', 'E', 'F', 'H', 'L', 'T']
// closed edges (a lit vertical face stands from the ground to the street edge) are listed apart and not counted
const closed = []
for (let i = findings.length - 1; i >= 0; i--) if (findings[i].closed) closed.push(...findings.splice(i, 1))
closed.sort((a, b) => b.severity - a.severity || a.tile.localeCompare(b.tile) || a.x - b.x || a.z - b.z)
closed.forEach((f, i) => {
  f.id = `K${String(i + 1).padStart(5, '0')}`
})
findings.sort(
  (a, b) =>
    a.cat.localeCompare(b.cat) || b.severity - a.severity || a.tile.localeCompare(b.tile) || a.x - b.x || a.z - b.z,
)
findings.forEach((f, i) => {
  f.id = `${f.cat}${String(i + 1).padStart(5, '0')}`
})
const excluded = {tunnel: 0, landmark: 0, covered: 0}
const errors = []
for (const r of [...results.values()].sort((a, b) => a.file.localeCompare(b.file))) {
  if (r.error) errors.push(r.file)
  for (const k in r.excluded ?? {}) excluded[k] += r.excluded[k]
}
const counts = Object.fromEntries(CATS.map(c => [c, findings.filter(f => f.cat === c).length]))
const shoreline = {length: 0, staircaseLength: 0}
for (const c of chunks) {
  const measured = results.get(c.file)?.shoreline
  if (!measured) continue
  shoreline.length += measured.length
  shoreline.staircaseLength += measured.staircaseLength
}
shoreline.ratio = shoreline.length ? shoreline.staircaseLength / shoreline.length : 0
shoreline.length = Math.round(shoreline.length * 100) / 100
shoreline.staircaseLength = Math.round(shoreline.staircaseLength * 100) / 100
const report = {
  auditVersion: 4,
  world: worldDir.split('/').slice(-2).join('/'),
  bakedFixes: manifest.bakedFixes ?? [],
  tiles: chunks.length,
  landmarks: landmarks.length,
  thresholds: THRESHOLDS,
  counts,
  shoreline,
  closedCount: closed.length,
  excluded,
  errors,
  findings,
  closed,
}
mkdirSync(outDir, {recursive: true})
writeFileSync(`${outDir}/report.json`, `${JSON.stringify(report, null, 1)}\n`)
writeFileSync(`${outDir}/report.md`, (await import('./audit-connectivity/report-md.mjs')).renderMarkdown(report))
console.error(
  `[audit] ${findings.length} findings ${JSON.stringify(counts)} in ${((performance.now() - t0) / 1000).toFixed(0)} s → ${outDir}/report.json, report.md`,
)

const baselinePath = opt('--baseline')
let exit = errors.length ? 2 : 0
if (baselinePath) {
  const baseline = JSON.parse(readFileSync(baselinePath, 'utf8'))
  if (
    baseline.auditVersion !== report.auditVersion ||
    JSON.stringify(baseline.thresholds) !== JSON.stringify(THRESHOLDS)
  ) {
    console.error('[baseline] audit version or thresholds differ; re-audit the baseline pack with these rules')
    process.exit(2)
  }
  const base = baseline.counts
  const worse = CATS.filter(c => counts[c] > (base[c] ?? 0))
  for (const c of CATS)
    console.error(`[baseline] ${c}: ${base[c] ?? 0} → ${counts[c]}${worse.includes(c) ? '  ✗ more than baseline' : ''}`)
  if (worse.length) exit = Math.max(exit, 1)
  // per cause as well: a fix that moves findings between causes must not grow any of them
  const byCause = list => list.reduce((m, f) => ((m[f.cause] = (m[f.cause] ?? 0) + 1), m), {})
  const baseFindings = baseline.findings ?? []
  const was = byCause(baseFindings.filter(f => !f.closed)),
    now = byCause(findings)
  for (const k of [...new Set([...Object.keys(was), ...Object.keys(now)])].sort())
    if ((now[k] ?? 0) > (was[k] ?? 0)) {
      console.error(`[baseline] cause ${k}: ${was[k] ?? 0} → ${now[k]}  ✗ more than baseline`)
      exit = Math.max(exit, 1)
    }
  const bySub = list =>
    list.reduce((counts, finding) => {
      const sub = `${finding.cat}/${finding.sub}`
      counts[sub] = (counts[sub] ?? 0) + 1
      return counts
    }, {})
  const oldSubs = bySub(baseFindings),
    newSubs = bySub(findings)
  for (const [sub, count] of Object.entries(newSubs))
    if (count > (oldSubs[sub] ?? 0)) {
      console.error(`[baseline] sub ${sub}: ${oldSubs[sub] ?? 0} → ${count}  ✗ more than baseline`)
      exit = Math.max(exit, 1)
    }
  // the gate is the staircase length itself; the ratio moves whenever the shoreline denominator does (a bank fix that
  // shortens the shoreline by a few metres raises it without adding any staircase), so it is printed, not gated
  const stairs = shoreline.staircaseLength > baseline.shoreline.staircaseLength + 0.005
  console.error(
    `[baseline] shoreline staircase: ${baseline.shoreline.staircaseLength} m → ${shoreline.staircaseLength} m` +
      ` (ratio ${baseline.shoreline.ratio} → ${shoreline.ratio})${stairs ? '  ✗ more than baseline' : ''}`,
  )
  if (stairs) exit = Math.max(exit, 1)
  console.error(`[baseline] closed: ${baseline.closedCount ?? 0} → ${closed.length}`)
}
process.exit(exit)
