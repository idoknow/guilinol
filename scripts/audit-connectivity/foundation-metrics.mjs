// Foundation metrics use the packed path outlines and the water mesh's clipped outer edges.
import {cluster} from './runs.mjs'

export {cluster}

// Keep partially closed runs connected, while measuring every high face separately from open gaps.
export function edgeRuns(samples) {
  return cluster(samples, 1.6).flatMap(run => {
    const open = run.filter(sample => !sample.closed)
    if (!open.length) return [{samples: run, closed: true, faceWall: false}]
    return [false, true].flatMap(faceWall => {
      const selected = open.filter(sample => !!sample.faceWall === faceWall)
      return selected.length ? [{samples: selected, closed: false, faceWall}] : []
    })
  })
}

function segmentDistance(x, z, a, b) {
  const dx = b[0] - a[0],
    dz = b[1] - a[1]
  const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz || 1)))
  return Math.hypot(x - a[0] - t * dx, z - a[1] - t * dz)
}

function insideRing(x, z, ring) {
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [ax, az] = ring[i],
      [bx, bz] = ring[j]
    if (az > z !== bz > z && x < ((bx - ax) * (z - az)) / (bz - az) + ax) inside = !inside
  }
  return inside
}

function nearPolygon(x, z, rings, reach) {
  if (insideRing(x, z, rings[0]) && !rings.slice(1).some(ring => insideRing(x, z, ring))) return true
  return rings.some(ring => ring.some((a, i) => segmentDistance(x, z, a, ring[(i + 1) % ring.length]) <= reach))
}

export function walkablePaths(streets) {
  const paths = []
  const collect = value => {
    if (!Array.isArray(value)) return
    if (typeof value[0] === 'number' && Array.isArray(value[1]?.[0])) {
      if ([0, 1, 4, 5, 6].includes(value[0])) paths.push(value)
    } else for (const child of value) collect(child)
  }
  for (const section of [0, 20, 21, 24, 25, 26]) collect(streets[section])
  return paths
}

export function platformFindings(tile, grade, surfaces, lifts, ground, thresholds, water = null) {
  if (!grade) return []
  if (grade.length !== 65 * 65) throw Error(`${tile.file}: invalid grade grid`)
  const paths = [],
    banks = []
  for (const surface of surfaces) {
    for (const path of walkablePaths(surface.streets)) {
      const rings = path.slice(1).map(ring => ring.map(([x, z]) => [x / 100 + surface.x, z / 100 + surface.z]))
      const shell = rings[0]
      if (shell.length < 3) continue
      paths.push({
        rings,
        box: [
          Math.min(...shell.map(p => p[0])),
          Math.min(...shell.map(p => p[1])),
          Math.max(...shell.map(p => p[0])),
          Math.max(...shell.map(p => p[1])),
        ],
      })
    }
    for (const [ax, az, bx, bz, , , , retired] of surface.streets[2] ?? []) {
      if (retired) continue // replaced by a quay, not drawn
      banks.push([
        [ax / 10 + surface.x, az / 10 + surface.z],
        [bx / 10 + surface.x, bz / 10 + surface.z],
      ])
    }
  }
  const reach = thresholds.platformDistance,
    points = []
  for (let row = 0; row <= 64; row++)
    for (let col = 0; col <= 64; col++) {
      const rise = grade[row * 65 + col] / 10
      if (rise < thresholds.platformLift) continue
      // a wet sample (segment 4) raised is a bank foot z-water-banks eased (steepen), not ground lifted beside a street
      if (water && water[row * 65 + col] !== -32768) continue
      const x = tile.x + col * 4,
        z = tile.z + row * 4
      if (
        paths.some(
          p =>
            x >= p.box[0] - reach &&
            x <= p.box[2] + reach &&
            z >= p.box[1] - reach &&
            z <= p.box[3] + reach &&
            nearPolygon(x, z, p.rings, reach),
        )
      )
        continue
      if (banks.some(([a, b]) => segmentDistance(x, z, a, b) <= thresholds.platformBankReach)) continue
      if (lifts.some(rings => nearPolygon(x, z, rings, 0))) continue
      points.push({x, z, rise, y: ground(col * 4, row * 4)})
    }
  return cluster(points, 4.01).map(run => {
    const peak = run.reduce((a, b) => (a.rise >= b.rise ? a : b))
    return {
      cat: 'T',
      sub: 'raised-platform',
      tile: tile.file.replace('.glc', ''),
      x: peak.x,
      z: peak.z,
      y: peak.y,
      max: peak.rise,
      cells: run.length,
      area: run.length * 16,
      length: 0,
      cause: 'grade-away-from-street',
    }
  })
}

export function shorelineMetrics(triangles, tile) {
  const key = p => `${Math.round(p[0] * 1000)},${Math.round(p[2] * 1000)}`
  const edges = new Map()
  for (let i = 0; i < triangles.length; i += 9) {
    const vertices = [triangles.slice(i, i + 3), triangles.slice(i + 3, i + 6), triangles.slice(i + 6, i + 9)]
    for (let k = 0; k < 3; k++) {
      const a = vertices[k],
        b = vertices[(k + 1) % 3],
        ka = key(a),
        kb = key(b)
      if (ka === kb) continue
      const id = ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`
      if (edges.has(id)) edges.get(id).count++
      else edges.set(id, {a, b, ka, kb, count: 1})
    }
  }
  const boundary = [...edges.values()].filter(
    e =>
      e.count === 1 &&
      ![0, 256].some(
        v =>
          (Math.abs(e.a[0] - v) < 0.001 && Math.abs(e.b[0] - v) < 0.001) ||
          (Math.abs(e.a[2] - v) < 0.001 && Math.abs(e.b[2] - v) < 0.001),
      ),
  )
  const joints = new Map()
  const onGrid = v => Math.abs(v / 4 - Math.round(v / 4)) < 0.00025
  boundary.forEach((edge, i) => {
    edge.length = Math.hypot(edge.a[0] - edge.b[0], edge.a[2] - edge.b[2])
    edge.axis = Math.abs(edge.a[0] - edge.b[0]) < 0.001 ? 0 : Math.abs(edge.a[2] - edge.b[2]) < 0.001 ? 1 : -1
    edge.grid = edge.axis >= 0 && edge.length <= 4.001 && [edge.a[0], edge.a[2], edge.b[0], edge.b[2]].every(onGrid)
    for (const vertex of [edge.ka, edge.kb]) {
      if (!joints.has(vertex)) joints.set(vertex, [])
      joints.get(vertex).push(i)
    }
  })
  const neighbours = boundary.map(() => [])
  for (const ids of joints.values()) {
    if (ids.length !== 2) continue
    const [a, b] = ids
    if (boundary[a].grid && boundary[b].grid && boundary[a].axis !== boundary[b].axis) {
      neighbours[a].push(b)
      neighbours[b].push(a)
    }
  }
  const staircase = new Set()
  const otherEnd = (edge, vertex) => (edge.ka === vertex ? edge.b : edge.a)
  const cross = (a, b, c) => (b[0] - a[0]) * (c[2] - b[2]) - (b[2] - a[2]) * (c[0] - b[0])
  boundary.forEach((edge, i) => {
    if (!edge.grid) return
    const before = neighbours[i].find(j => boundary[j].ka === edge.ka || boundary[j].kb === edge.ka)
    const after = neighbours[i].find(j => boundary[j].ka === edge.kb || boundary[j].kb === edge.kb)
    if (before === undefined || after === undefined) return
    const a = otherEnd(boundary[before], edge.ka),
      d = otherEnd(boundary[after], edge.kb)
    // Opposite turns form a stair. A small rectangular pond has four same-direction corners.
    if (cross(a, edge.a, edge.b) * cross(edge.a, edge.b, d) < 0) {
      staircase.add(before)
      staircase.add(i)
      staircase.add(after)
    }
  })
  const seen = new Set(),
    runs = []
  for (let i = 0; i < boundary.length; i++) {
    if (seen.has(i) || !staircase.has(i)) continue
    const run = [],
      stack = [i]
    seen.add(i)
    while (stack.length) {
      const current = stack.pop()
      run.push(boundary[current])
      for (const next of neighbours[current])
        if (staircase.has(next) && !seen.has(next)) {
          seen.add(next)
          stack.push(next)
        }
    }
    runs.push(run)
  }
  const length = boundary.reduce((n, e) => n + e.length, 0)
  const staircaseLength = runs.flat().reduce((n, e) => n + e.length, 0)
  const findings = runs.map(run => {
    const edge = run[0]
    return {
      cat: 'D',
      sub: 'bank-staircase',
      tile: tile.file.replace('.glc', ''),
      x: tile.x + (edge.a[0] + edge.b[0]) / 2,
      z: tile.z + (edge.a[2] + edge.b[2]) / 2,
      y: (edge.a[1] + edge.b[1]) / 2,
      max: 0,
      length: Math.round(run.reduce((n, e) => n + e.length, 0) * 100) / 100,
      ratio: length ? staircaseLength / length : 0,
      cause: 'water-grid-staircase',
    }
  })
  return {findings, length, staircaseLength}
}
