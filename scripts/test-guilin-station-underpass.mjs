import assert from 'node:assert/strict'
import {existsSync, readFileSync} from 'node:fs'
import test from 'node:test'
import {gunzipSync} from 'node:zlib'
import {streetGeometry} from '../web/src/street-worker.ts'

function makeEmptyStreets(stationCuts, shoulderPlanes = []) {
  const streets = Array.from({length: 17}, () => [])
  streets[5] = null
  streets[11] = null
  streets[12] = null
  streets[13] = null
  streets[15] = stationCuts
  streets[16] = shoulderPlanes
  return streets
}

/**
 * Clip a 3D triangle against the 4 vertical half-spaces of [xMin, xMax] × [zMin, zMax]
 * using Sutherland-Hodgman so large triangles whose centroid lies outside the box are
 * still caught whenever any edge or corner overlaps the clearance rectangle.
 */
function clipTriangleToRectXZ(tri, xMin, xMax, zMin, zMax) {
  const planes = [
    (p) => p[0] - xMin,
    (p) => xMax - p[0],
    (p) => p[2] - zMin,
    (p) => zMax - p[2],
  ]
  let poly = tri
  for (const dist of planes) {
    if (!poly.length) return []
    const next = []
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i]
      const b = poly[(i + 1) % poly.length]
      const da = dist(a)
      const db = dist(b)
      if (da >= -1e-7) next.push(a)
      if ((da < -1e-7 && db > 1e-7) || (da > 1e-7 && db < -1e-7)) {
        const t = da / (da - db)
        next.push([
          a[0] + (b[0] - a[0]) * t,
          a[1] + (b[1] - a[1]) * t,
          a[2] + (b[2] - a[2]) * t,
        ])
      }
    }
    poly = next
  }
  return poly.length >= 3 ? poly : []
}

function findIntrudingTriangles(positions, xMin, xMax, zMin, zMax, floorY, ceilY) {
  const bad = []
  for (let i = 0; i < positions.length; i += 9) {
    const ax = positions[i], ay = positions[i + 1], az = positions[i + 2]
    const bx = positions[i + 3], by = positions[i + 4], bz = positions[i + 5]
    const cx = positions[i + 6], cy = positions[i + 7], cz = positions[i + 8]
    if (
      Math.max(ax, bx, cx) < xMin || Math.min(ax, bx, cx) > xMax ||
      Math.max(az, bz, cz) < zMin || Math.min(az, bz, cz) > zMax
    ) continue
    const clipped = clipTriangleToRectXZ([[ax, ay, az], [bx, by, bz], [cx, cy, cz]], xMin, xMax, zMin, zMax)
    if (!clipped.length) continue
    let minY = Infinity, maxY = -Infinity, sumX = 0, sumY = 0, sumZ = 0
    for (const p of clipped) {
      sumX += p[0]; sumY += p[1]; sumZ += p[2]
      if (p[1] < minY) minY = p[1]
      if (p[1] > maxY) maxY = p[1]
    }
    const my = sumY / clipped.length
    if (minY < ceilY && maxY > floorY && (my > floorY || maxY - minY > 1.2)) {
      bad.push({
        mx: +(sumX / clipped.length).toFixed(2),
        my: +my.toFixed(2),
        mz: +(sumZ / clipped.length).toFixed(2),
        minY: +minY.toFixed(2),
        maxY: +maxY.toFixed(2),
      })
    }
  }
  return bad
}

test('IDOK-736: findIntrudingTriangles catches large triangles whose centroid lies outside the clearance box', () => {
  // Centroid is at (60, 151.6, 130) — well outside z <= 126.6 — but one vertex pokes to z = 122 inside the bore.
  const positions = new Float32Array([
    60, 151.6, 122,
    50, 151.6, 134,
    70, 151.6, 134,
  ])
  const hits = findIntrudingTriangles(positions, 42, 118, 113.4, 126.6, 150.2, 152.5)
  assert.equal(hits.length, 1, 'triangle intruding across rect edge must be detected even with exterior centroid')

  // Disjoint triangle outside z = 126.6 must not trigger.
  const outside = new Float32Array([
    60, 151.6, 127,
    50, 151.6, 134,
    70, 151.6, 134,
  ])
  assert.equal(findIntrudingTriangles(outside, 42, 118, 113.4, 126.6, 150.2, 152.5).length, 0)
})

test('IDOK-736: overhead RESERVED rails over covered underpass bores split cleanly at abutment lines, preserve unsplit endpoints, and isolate per-bore shoulderPlanes', () => {
  // Single E-W covered underpass bore at z = 120, half-width = 6 m (pad = 6, bridgePad/clipPad = 6.85 -> z in [113.15, 126.85]).
  const bore = [40, 120, 120, 120, 6.0, 148.5, 148.5, false]
  const streets = makeEmptyStreets([bore], [])
  // Long 12 m N-S railway segments (with fractional cm on outer endpoints) crossing BOTH abutment boundaries at z = 113.15 and z = 126.85.
  const rails = [
    [8000.25, 9600.25, 15380, 8000.25, 10800, 15380, 0, 32],
    [8000.25, 10800, 15380, 8000.25, 12000, 15380, 1200, 32],
    [8000.25, 12000, 15380, 8000.25, 13200, 15380, 2400, 32],
    [8000.25, 13200, 15380, 8000.25, 14400.75, 15380, 3600, 32],
  ]
  const ground = (_x, z) => (Math.abs(z - 120) <= 10 ? 148.5 : 151.0)
  const out = streetGeometry(streets, ground, rails, [], ground, undefined, new Set(), [-2304, 1792])

  // Zero embankment / ballast triangles overlapping the clear underpass bore below the bridge soffit.
  const intruding = findIntrudingTriangles(out.positions, 42, 118, 113.4, 126.6, 150.2, 152.5)
  assert.equal(intruding.length, 0, `expected 0 intruding triangles inside bore, found ${JSON.stringify(intruding.slice(0, 5))}`)

  // Bridge box-girder soffit (y = 152.60) must extend continuously all the way to both abutment lines [113.15, 126.85],
  // and unsplit endpoint x = 80.0025 m must be preserved without Math.round drift.
  let minSoffitZ = Infinity, maxSoffitZ = -Infinity
  let preservedCenterX = false
  for (let i = 0; i < out.positions.length; i += 9) {
    const ay = out.positions[i + 1], by = out.positions[i + 4], cy = out.positions[i + 7]
    if (Math.abs(ay - 152.6) < 0.05 && Math.abs(by - 152.6) < 0.05 && Math.abs(cy - 152.6) < 0.05) {
      for (const k of [2, 5, 8]) {
        minSoffitZ = Math.min(minSoffitZ, out.positions[i + k])
        maxSoffitZ = Math.max(maxSoffitZ, out.positions[i + k])
      }
      // Bridge soffit half-width is 2.05 m around x = 80.0025 -> edges at 77.9525 and 82.0525.
      for (const k of [0, 3, 6]) {
        if (Math.abs(out.positions[i + k] - 82.0525) < 1e-4) preservedCenterX = true
      }
    }
  }
  assert.ok(minSoffitZ <= 113.2 && maxSoffitZ >= 126.8, `bridge soffit must embed past both abutments, got z=[${minSoffitZ.toFixed(2)}, ${maxSoffitZ.toFixed(2)}]`)
  assert.ok(preservedCenterX, 'unsplit rail endpoints must preserve exact original float cm without rounding drift')

  // Outside the underpass abutment lines (z < 110 or z > 130), normal railway embankment slopes are still emitted.
  const northBank = findIntrudingTriangles(out.positions, 68, 92, 96, 110, 150.5, 153.6)
  const southBank = findIntrudingTriangles(out.positions, 68, 92, 130, 144, 150.5, 153.6)
  assert.ok(northBank.length > 0 && southBank.length > 0, 'embankments outside underpass abutments must remain intact')

  // An unrelated shoulderPlane elsewhere in the tile (z = 20) must NOT disable openRailBores for the bore at z = 120.
  const withUnrelatedShoulder = makeEmptyStreets([bore], [[40, 20, 120, 20, 6.0, 148.5, 148.5, 1]])
  const outUnrelated = streetGeometry(withUnrelatedShoulder, ground, rails, [], ground, undefined, new Set(), [-2304, 1792])
  const unrelatedInside = findIntrudingTriangles(outUnrelated.positions, 42, 118, 113.4, 126.6, 150.2, 152.5)
  assert.equal(unrelatedInside.length, 0, 'unrelated shoulderPlanes elsewhere in the tile must not disable bore clearance')

  // A shoulderPlane directly matching the bore at z = 120 IS excluded from openRailBores (delegated to stationShoulders).
  const withMatchingShoulder = makeEmptyStreets([bore], [[40, 120, 120, 120, 6.0, 148.5, 148.5, 1]])
  const outMatching = streetGeometry(withMatchingShoulder, ground, rails, [], ground, undefined, new Set(), [-2304, 1792])
  let matchedSoffitCount = 0
  for (let i = 0; i < outMatching.positions.length; i += 9) {
    const ay = outMatching.positions[i + 1], by = outMatching.positions[i + 4], cy = outMatching.positions[i + 7]
    if (Math.abs(ay - 152.6) < 0.05 && Math.abs(by - 152.6) < 0.05 && Math.abs(cy - 152.6) < 0.05) matchedSoffitCount++
  }
  assert.equal(matchedSoffitCount, 0, 'bore matched by shoulderPlanes must not be promoted by openRailBores')
})

test('IDOK-736: guilin_station landmark metadata ships baked underpass_clearance polygon', () => {
  const meta = JSON.parse(readFileSync('pipeline/data/landmarks/guilin_station.json', 'utf8'))
  assert.equal(typeof meta.underpass_clearance, 'string')
  assert.ok(meta.underpass_clearance.length >= 64, 'underpass_clearance WKB hex must be populated')
})

test('IDOK-736: real tile 96_46.glc keeps all 4 Guilin Station underpass lanes free of railway ballast intrusion', (t) => {
  const tilePath = 'public/world/96_46.glc'
  if (!existsSync(tilePath)) {
    t.skip('public/world/96_46.glc not downloaded in this checkout')
    return
  }
  const raw = gunzipSync(readFileSync(tilePath))
  const vCnt = raw.readUInt32LE(4)
  const iCnt = raw.readUInt32LE(8)
  const cLen = raw.readUInt32LE(12)
  const imgBytes = raw.readUInt32LE(16)
  const triCnt = raw.readUInt32LE(20)
  const start = 16924 + 9 * vCnt + 4 * iCnt
  const collision = JSON.parse(raw.subarray(start, start + cLen).toString('utf8'))
  const streets = collision[1]
  const rails = collision[4] ?? []
  const heights = new Int16Array(raw.buffer, raw.byteOffset + 24, 4225)
  const tail = start + cLen + imgBytes + triCnt * 18
  const underlay = raw.byteLength - tail === 8450
    ? new Int16Array(Uint8Array.from(raw.subarray(tail, tail + 8450)).buffer)
    : heights

  const sample = (field) => (x, z) => {
    const col = Math.min(63, Math.max(0, Math.floor(x / 4)))
    const row = Math.min(63, Math.max(0, Math.floor(z / 4)))
    const idx = row * 65 + col
    const u = x / 4 - col
    const v = z / 4 - row
    const a = field[idx], b = field[idx + 1], c = field[idx + 65], d = field[idx + 66]
    return (u + v <= 1 ? a + (b - a) * u + (c - a) * v : d + (c - d) * (1 - u) + (b - d) * (1 - v)) / 10
  }

  const origin = [-2304, 1792]
  const out = streetGeometry(streets, sample(heights), rails, [], sample(underlay), undefined, new Set(), origin)
  // Local coordinates for world x in [-2286, -2226], z in [1913.5, 1946.5] (all 4 bores + both sidewalks).
  const intruding = findIntrudingTriangles(
    out.positions,
    -2286 - origin[0],
    -2226 - origin[0],
    1913.5 - origin[1],
    1946.5 - origin[1],
    151.0,
    152.5,
  )
  assert.equal(intruding.length, 0, `96_46.glc underpass intrusion detected: ${JSON.stringify(intruding.slice(0, 5))}`)

  // Track 1 (x in [-2244, -2235]) bridge soffit (y = 152.60) must embed into both concrete abutment walls
  // (north front face z ~ 1912.96, south front face z ~ 1947.28) with zero floating gap.
  let minZ = Infinity, maxZ = -Infinity
  for (let i = 0; i < out.positions.length; i += 9) {
    const mx = origin[0] + (out.positions[i] + out.positions[i + 3] + out.positions[i + 6]) / 3
    if (mx < -2244 || mx > -2235) continue
    const ay = out.positions[i + 1], by = out.positions[i + 4], cy = out.positions[i + 7]
    if (Math.abs(ay - 152.6) < 0.05 && Math.abs(by - 152.6) < 0.05 && Math.abs(cy - 152.6) < 0.05) {
      for (const k of [2, 5, 8]) {
        const wz = origin[1] + out.positions[i + k]
        minZ = Math.min(minZ, wz)
        maxZ = Math.max(maxZ, wz)
      }
    }
  }
  assert.ok(minZ <= 1912.5 && maxZ >= 1947.8, `Track 1 bridge soffit must span past both abutments, got z=[${minZ.toFixed(2)}, ${maxZ.toFixed(2)}]`)
})
