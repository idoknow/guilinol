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

function findIntrudingTriangles(positions, xMin, xMax, zMin, zMax, floorY, ceilY) {
  const bad = []
  for (let i = 0; i < positions.length; i += 9) {
    const ax = positions[i], ay = positions[i + 1], az = positions[i + 2]
    const bx = positions[i + 3], by = positions[i + 4], bz = positions[i + 5]
    const cx = positions[i + 6], cy = positions[i + 7], cz = positions[i + 8]
    const mx = (ax + bx + cx) / 3
    const my = (ay + by + cy) / 3
    const mz = (az + bz + cz) / 3
    const minY = Math.min(ay, by, cy)
    const maxY = Math.max(ay, by, cy)
    if (mx < xMin || mx > xMax || mz < zMin || mz > zMax) continue
    if (minY < ceilY && maxY > floorY && (my > floorY || maxY - minY > 1.2)) {
      bad.push({mx: +mx.toFixed(2), my: +my.toFixed(2), mz: +mz.toFixed(2), minY: +minY.toFixed(2), maxY: +maxY.toFixed(2)})
    }
  }
  return bad
}

test('IDOK-736: overhead RESERVED rails over covered underpass bores split cleanly at abutment lines and clip embankments behind abutments', () => {
  // Single E-W covered underpass bore at z = 120, half-width = 6 m (pad = 6, bridgePad/clipPad = 6.85 -> z in [113.15, 126.85]).
  const bore = [40, 120, 120, 120, 6.0, 148.5, 148.5, false]
  const streets = makeEmptyStreets([bore], [])
  // Long 12 m N-S railway segments crossing BOTH abutment boundaries at z = 113.15 and z = 126.85 (midpoint outside pad!).
  const rails = [
    [8000, 9600, 15380, 8000, 10800, 15380, 0, 32],
    [8000, 10800, 15380, 8000, 12000, 15380, 1200, 32],
    [8000, 12000, 15380, 8000, 13200, 15380, 2400, 32],
    [8000, 13200, 15380, 8000, 14400, 15380, 3600, 32],
  ]
  const ground = (_x, z) => (Math.abs(z - 120) <= 10 ? 148.5 : 151.0)
  const out = streetGeometry(streets, ground, rails, [], ground, undefined, new Set(), [-2304, 1792])

  // Zero embankment / ballast triangles inside the clear underpass bore below the bridge soffit.
  const intruding = findIntrudingTriangles(out.positions, 42, 118, 113.4, 126.6, 150.2, 152.5)
  assert.equal(intruding.length, 0, `expected 0 intruding triangles inside bore, found ${JSON.stringify(intruding.slice(0, 5))}`)

  // Bridge box-girder soffit (y = 152.60) must extend continuously all the way to both abutment lines [113.15, 126.85].
  let minSoffitZ = Infinity, maxSoffitZ = -Infinity
  for (let i = 0; i < out.positions.length; i += 9) {
    const ay = out.positions[i + 1], by = out.positions[i + 4], cy = out.positions[i + 7]
    if (Math.abs(ay - 152.6) < 0.05 && Math.abs(by - 152.6) < 0.05 && Math.abs(cy - 152.6) < 0.05) {
      for (const k of [2, 5, 8]) {
        minSoffitZ = Math.min(minSoffitZ, out.positions[i + k])
        maxSoffitZ = Math.max(maxSoffitZ, out.positions[i + k])
      }
    }
  }
  assert.ok(minSoffitZ <= 113.2 && maxSoffitZ >= 126.8, `bridge soffit must embed past both abutments, got z=[${minSoffitZ.toFixed(2)}, ${maxSoffitZ.toFixed(2)}]`)

  // Outside the underpass abutment lines (z < 110 or z > 130), normal railway embankment slopes are still emitted.
  const northBank = findIntrudingTriangles(out.positions, 68, 92, 96, 110, 150.5, 153.6)
  const southBank = findIntrudingTriangles(out.positions, 68, 92, 130, 144, 150.5, 153.6)
  assert.ok(northBank.length > 0 && southBank.length > 0, 'embankments outside underpass abutments must remain intact')

  // Tiles with shoulderPlanes (even elsewhere in the tile) must stay untouched by openRailBores.
  const withShoulder = makeEmptyStreets([bore], [[40, 20, 120, 20, 6.0, 148.5, 148.5, 1]])
  const outShoulder = streetGeometry(withShoulder, ground, rails, [], ground, undefined, new Set(), [-2304, 1792])
  const shoulderInside = findIntrudingTriangles(outShoulder.positions, 42, 118, 113.4, 126.6, 150.2, 152.5)
  assert.ok(shoulderInside.length > 0, 'tiles with shoulderPlanes should preserve legacy embankment behavior')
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
