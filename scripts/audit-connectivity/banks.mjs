// D: river and lake banks beside streets (docs/audit-connectivity.md), split out of tile.mjs.
// A bank run whose drop a structure face covers all along (a quay wall from zzz-water-quays, collision element 11,
// or a zz-edge-structures wall, element 10) is reported closed (`closed-by-structure`) instead of open.
import {cluster, r2} from './runs.mjs'

const DRY = -32768
const WALK_KINDS = new Set([0, 1, 4, 5, 6])
const SKIRT = 3

export function bankFindings({g, paths, inTunnel, T, top, ground, lm, inBuilding, tile, world, structures}) {
  const findings = []
  // a wall face standing from 1.5 m seawards (a straightened quay cutting across the shore sample) to 8 m
  // landwards of the shore sample, from just above the water up
  // (or, where a street is drawn out over the water past the shore sample, at that street's own outer edge)
  const onStreet = (x, z) => top.at(x, z, []).some(h => WALK_KINDS.has(h.tag))
  const walled = (x, z, dc, dr, level) => {
    for (let d = -1.5; d <= 8; d += 0.5)
      if (structures.covers(x + dc * d, z + dr * d, 0.35, level + 0.3, level + 1.2)) return true
    let out = 0
    while (out < 12 && onStreet(x - dc * out, z - dr * out)) out += 0.5
    if (out > 0)
      for (let d = out - 1; d <= out + 1.5; d += 0.5)
        if (structures.covers(x - dc * d, z - dr * d, 0.35, level + 0.3, level + 1.2)) return true
    return false
  }
  const W = g.water
  const shore = []
  for (let row = 0; row <= 64; row++)
    for (let col = 0; col <= 64; col++) {
      const at = row * 65 + col
      if (W[at] === DRY) continue
      const dryNb = [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ].filter(([dc, dr]) => {
        const c = col + dc,
          r = row + dr
        return c >= 0 && r >= 0 && c <= 64 && r <= 64 && W[r * 65 + c] === DRY
      })
      if (!dryNb.length) continue
      shore.push({col, row, level: W[at] / 10, dirs: dryNb})
    }
  const highBank = [],
    wallBank = []
  const banksRec = (paths[2] ?? []).filter(s => !s[7]) // a retired wall (8th value 1) is not drawn
  const nearBank = (x, z, m) =>
    banksRec.some(([ax, az, bx, bz]) => {
      const px = ax / 10,
        pz = az / 10,
        qx = bx / 10,
        qz = bz / 10,
        dx = qx - px,
        dz = qz - pz,
        l2 = dx * dx + dz * dz || 1
      const t = Math.max(0, Math.min(1, ((x - px) * dx + (z - pz) * dz) / l2))
      return (x - px - t * dx) ** 2 + (z - pz - t * dz) ** 2 <= m * m
    })
  for (const s of shore) {
    const x = s.col * 4,
      z = s.row * 4
    if (inTunnel(x, z)) continue
    for (const [dc, dr] of s.dirs) {
      // the nearest drawn street within 12 m landwards
      let street = null
      for (let d = 1; d <= T.dReach; d += 1) {
        const px = x + dc * d,
          pz = z + dr * d
        if (px < 0 || pz < 0 || px > 256 || pz > 256) break
        const hit = top.at(px, pz, [])[0]
        if (hit && WALK_KINDS.has(hit.tag)) {
          // the visible top: ground poking through the street is what stands above the water there
          street = {y: Math.max(hit.y, ground(px, pz)), d, kind: hit.tag}
          break
        }
      }
      const registered = nearBank(x + dc * 2, z + dr * 2, 6)
      const closed = walled(x, z, dc, dr, s.level)
      if (street && street.y - s.level > T.dHigh)
        highBank.push({
          closed,
          x: x + dc * 2,
          z: z + dr * 2,
          sx: x,
          sz: z,
          y: street.y,
          drop: street.y - s.level,
          registered,
          dist: street.d,
          nx: dc,
          nz: dr,
        })
      // a vertical step in the bank section: the visible top (street or ground) jumps > 1 m within 0.5 m, 0–8 m landwards
      // (only the part above the water counts: a step in the river bed is under water)
      if (!registered) {
        const topAt = (px, pz) =>
          Math.max(
            ground(px, pz),
            ...top
              .at(px, pz, [])
              .filter(h => h.tag !== SKIRT)
              .map(h => h.y),
          )
        let prev = topAt(x, z)
        for (let d = 0.5; d <= 8; d += 0.5) {
          const px = x + dc * d,
            pz = z + dr * d
          if (px < 0 || pz < 0 || px > 256 || pz > 256) break
          const h = topAt(px, pz)
          if (
            h - Math.max(prev, s.level) > T.dWall &&
            prev - s.level < 1 &&
            !lm.within(px, pz, h - 1, h + 3) &&
            !inBuilding(px, pz)
          ) {
            wallBank.push({
              x: px,
              z: pz,
              sx: x,
              sz: z,
              y: h,
              drop: h - prev,
              above: h - s.level,
              nx: dc,
              nz: dr,
              closed,
            })
            break
          }
          prev = h
        }
      }
    }
  }
  const bankRuns = (sub, list, cause) => {
    for (const run of cluster(list, 4.5)) {
      const w = run.reduce((a, b) => (b.drop > a.drop ? b : a))
      // a run is closed when a wall face stands along all of it (zzz-water-quays or zz-edge-structures)
      const closed = run.every(p => p.closed)
      findings.push({
        cat: 'D',
        sub,
        tile: tile.file.replace('.glc', ''),
        x: world(w.x, w.z)[0],
        z: world(w.x, w.z)[1],
        y: r2(w.y),
        max: r2(w.drop),
        length: run.length * 4,
        dir: [w.nx, w.nz],
        cause: closed ? 'closed-by-structure' : typeof cause === 'function' ? cause(w) : cause,
        ...(closed ? {closed: true} : {}),
        // openAt: the shoreline samples themselves (x, z above are the finding's inland point, used for clustering)
        ...(closed ? {} : {openAt: run.filter(p => !p.closed).map(p => [...world(p.sx, p.sz), p.nx, p.nz])}),
      })
    }
  }
  bankRuns('high-bank', highBank, w => (w.registered ? 'registered-embankment' : 'water-level-vs-street'))
  bankRuns('vertical-wall', wallBank, 'street-edge-wall-at-water')
  return findings
}
