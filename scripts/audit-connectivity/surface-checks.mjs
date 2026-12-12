// Connectivity audit checks added in IDOK-1214: ground no-data pits (A), landmark paving edges (L) and the chase
// camera on bridge decks (H). Called from tile.mjs analyzeTile with the tile's surface indices; see
// docs/audit-connectivity.md.
import {cluster, r2} from './runs.mjs'

const {deckRoof, ROOF_HEADROOM} = await import('../../web/src/walk/camera-roof.ts')
const SKIRT = 3

/** A ground-pit findings: cells whose terrain or underlay is below T.groundFloor m. */
export function groundPits(tile, data, T, world) {
  const out = []
  // ground cells still carrying a no-data height (int16 -32768 nudged by later steps): world.ts draws them as they are,
  // so the ground drops into a ~3 km pit there (IDOK-1214, 105_42). Reported once per cluster; B/C skip their samples.
  const pitCells = []
  for (let at = 0; at < 65 * 65; at++)
    if (data.underlay[at] / 10 < T.groundFloor || data.terrain[at] / 10 < T.groundFloor)
      pitCells.push({
        x: (at % 65) * 4,
        z: Math.floor(at / 65) * 4,
        depth: Math.min(data.underlay[at], data.terrain[at]) / 10,
      })
  for (const run of cluster(pitCells, 4.5)) {
    const w = run.reduce((a, b) => (b.depth < a.depth ? b : a))
    out.push({
      cat: 'A',
      sub: 'ground-pit',
      tile: tile.file.replace('.glc', ''),
      x: world(w.x, w.z)[0],
      z: world(w.x, w.z)[1],
      y: r2(w.depth),
      max: r2(-w.depth),
      length: run.length * 4,
      area: run.length * 16,
      cause: 'ground-nodata',
    })
  }
  return out
}

// L: landmark paving edges vs the world surface next to them.
// B/C/F skip everything a landmark covers, so a landmark plaza or bridge end that stops short of the world street, or
// sits above / below it, was never measured. On a 1 m grid: a landmark surface near the ground ("paving") whose
// neighbour 1 m away has no landmark surface at that level is a landmark edge; the world surface drawn there (street
// top, deck or ground) must meet it within lSeam.
//
// pavingEdges: every such edge sample, tile-local: the paving cell (x, z, py), the world point 1 m off it (ox, oz) and
// the world surface there (wy), `bare` when that surface is the ground with no street top or deck at the point, and
// `closed` when a vertical face (the landmark's own plinth or skirt, or a street kerb / skirt) stands over a step
// larger than lSeam. `--paving` exports them for zzz-x-landmark-edges (pipeline/landmark_edges.py).
export function pavingEdges({T, lm, top, deckIdx, walls, ground, inBuilding, inTunnel, waterAt}) {
  const out = []
  const scratch = []
  const worldTop = (x, z, ref) => {
    let best = ground(x, z)
    for (const h of top.at(x, z, scratch)) if (h.tag !== SKIRT && h.y <= ref + 1 && h.y > best) best = h.y
    for (const h of deckIdx.at(x, z, scratch)) if (h.y <= ref + 1 && h.y > best) best = h.y
    return best
  }
  const surfaced = (x, z, ref) =>
    top.at(x, z, scratch).some(h => h.tag !== SKIRT && h.y <= ref + 1) ||
    deckIdx.at(x, z, scratch).some(h => h.y <= ref + 1)
  // paving: the landmark surface closest to the world surface drawn at the same point, within lGround of it (a
  // plaza, bridge end or forecourt laid over the world; not a roof, floor slab or podium)
  const lmScratch = []
  const paving = (x, z) => {
    const gy = worldTop(x, z, Infinity)
    let best = null
    for (const h of lm.at(x, z, lmScratch))
      if (Math.abs(h.y - gy) <= T.lGround && (best === null || Math.abs(h.y - gy) < Math.abs(best - gy))) best = h.y
    return best
  }
  for (let z = 1.5; z < 255; z += 1)
    for (let x = 1.5; x < 255; x += 1) {
      const py = paving(x, z)
      if (py === null) continue
      for (const [dx, dz] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ]) {
        const ox = x + dx,
          oz = z + dz
        // the landmark continues (same level, or a kerb / step / wall of its own) → not its edge
        if (lm.within(ox, oz, py - 0.5, py + 2.5)) continue
        if (inBuilding(ox, oz) || inTunnel(ox, oz)) continue
        const wy = worldTop(ox, oz, py)
        const w = waterAt(ox, oz)
        if (w !== null && w > wy - 0.05) continue // a landmark edge at the water: D handles banks
        const d = py - wy
        const ex = x + dx * 0.5,
          ez = z + dz * 0.5,
          lo = Math.min(py, wy) + 0.05,
          hi = Math.max(py, wy) - 0.05
        // a face closes only a step over T.lSeam: under it the band lo..hi is a few cm, which the paving's own edge
        // triangles cover, so a small open step would read as closed and zzz-x-landmark-edges would leave it (dev
        // pack: L 88 → 99 on the tiles it touches when closure was tested at every step)
        const closed = Math.abs(d) > T.lSeam && (lm.covers(ex, ez, 0.6, lo, hi) || walls.covers(ex, ez, 0.6, lo, hi))
        out.push({x, z, py, ox, oz, wy, d, dx, dz, bare: !surfaced(ox, oz, py), closed})
      }
    }
  return out
}

export function landmarkSeams(env) {
  const {tile, T, world} = env
  const out = []
  const seams = []
  for (const e of pavingEdges(env)) {
    // a vertical face standing over the whole step closes it: that is a raised plaza or a kerb, not a gap
    if (Math.abs(e.d) <= T.lSeam || e.closed) continue
    seams.push({x: e.x + e.dx * 0.5, z: e.z + e.dz * 0.5, y: e.py, drop: Math.abs(e.d), d: e.d, nx: e.dx, nz: e.dz})
  }
  for (const run of cluster(seams, 1.6)) {
    if (run.length < 2) continue
    const w = run.reduce((a, b) => (b.drop > a.drop ? b : a))
    out.push({
      cat: 'L',
      sub: w.d > 0 ? 'landmark-edge-above' : 'landmark-edge-below',
      tile: tile.file.replace('.glc', ''),
      x: world(w.x, w.z)[0],
      z: world(w.x, w.z)[1],
      y: r2(w.y),
      max: r2(w.drop),
      length: run.length,
      dir: [w.nx, w.nz],
      cause: 'landmark-seam',
    })
  }
  return out
}

// H: chase camera on bridge decks.
// The drive/walk camera (walk/camera.ts) sits arm 11 m behind and pitch 0.3 above a focus 1.4 m over the feet, and is
// held under any deck "roof" sampled along that arm (walk/camera-roof.ts deckRoof). On every deck sample (2 m grid),
// for 8 headings, place the camera the same way; a drawn surface at the camera's x, z between the camera and the
// focus means the camera is under the ground or deck the player stands on (seen as the view diving into the ground).
export function chaseCamera({tile, T, lm, top, deckIdx, ground, inTunnel, world}) {
  const out = []
  const headroom = Number(process.env.AUDIT_ROOF_HEADROOM ?? ROOF_HEADROOM)
  const arm = 11,
    pitch = 0.3,
    focusUp = 1.4,
    radius = 0.22
  const reach = arm * Math.cos(pitch),
    rise = focusUp + arm * Math.sin(pitch)
  const sc = []
  const camLow = []
  for (let z = 1; z < 256; z += T.fStep)
    for (let x = 1; x < 256; x += T.fStep) {
      const foot = deckIdx.at(x, z, sc)[0]?.y
      if (foot === undefined || inTunnel(x, z)) continue
      let worst = null
      for (let k = 0; k < 8; k++) {
        const ux = Math.cos((k * Math.PI) / 4),
          uz = Math.sin((k * Math.PI) / 4)
        const gx = x + ux * reach,
          gz = z + uz * reach
        if (gx < 0 || gz < 0 || gx > 256 || gz > 256) continue
        let ceil = Infinity
        for (let i = 1; i <= 10; i++) {
          const sx = x + ux * reach * (i / 10),
            sz = z + uz * reach * (i / 10)
          // topmost deck within 18 m over the feet, as sim.surface('deck', footY + 18, 20)
          const hit = deckIdx.at(sx, sz, sc).find(h => h.y <= foot + 18)
          if (hit && hit.y >= foot - 2)
            ceil = Math.min(ceil, deckRoof({y: hit.y, thin: hit.tag === 1}, foot, headroom) - radius)
        }
        const camY = Math.min(foot + rise, ceil)
        // drawn surfaces at the camera's x, z between the camera and the focus
        let over = -Infinity
        for (const h of deckIdx.at(gx, gz, sc)) if (h.y <= foot + focusUp && h.y > over) over = h.y
        for (const h of top.at(gx, gz, sc)) if (h.tag !== SKIRT && h.y <= foot + focusUp && h.y > over) over = h.y
        for (const h of lm.at(gx, gz, sc)) if (h.y <= foot + focusUp && h.y > over) over = h.y
        const gy = ground(gx, gz)
        if (gy <= foot + focusUp) over = Math.max(over, gy)
        const depth = over - camY
        if (depth > T.hFloor && (!worst || depth > worst.drop))
          worst = {x, z, y: foot, drop: depth, camY, nx: ux, nz: uz}
      }
      if (worst) camLow.push(worst)
    }
  for (const run of cluster(camLow, 2.9)) {
    const w = run.reduce((a, b) => (b.drop > a.drop ? b : a))
    out.push({
      cat: 'H',
      sub: 'camera-under-surface',
      tile: tile.file.replace('.glc', ''),
      x: world(w.x, w.z)[0],
      z: world(w.x, w.z)[1],
      y: r2(w.y),
      max: r2(w.drop),
      camY: r2(w.camY),
      length: run.length * T.fStep,
      dir: [r2(w.nx), r2(w.nz)],
      cause: 'camera-below-drawn',
    })
  }
  return out
}
