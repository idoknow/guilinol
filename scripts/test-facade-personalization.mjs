import assert from 'node:assert/strict'
import { readFileSync, statSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { test } from 'node:test'

registerHooks({
  load(url, context, nextLoad) {
    if (url.endsWith('.css')) return { format: 'module', shortCircuit: true, source: '' }
    return nextLoad(url, context)
  },
})

// Minimal browser globals so city-upgrade/state.ts loads cleanly under Node tests.
Object.assign(globalThis, {
  addEventListener() {},
  matchMedia: () => ({ matches: false, addEventListener() {} }),
  document: {
    documentElement: { classList: { toggle() {}, add() {}, remove() {} }, dataset: {} },
    addEventListener() {},
    createElement: () => ({ getContext: () => null }),
  },
  location: { search: '' },
})

const mockShard = {
  overrides: {
    '0,0:0': { h: 16.2, f: 5, u: 0, s: 1, r: 0, c: 0xeef1f4 },
    '0,0:1': { h: 13.1, f: 4, u: 5, s: 2, r: 1, c: 0xedeae0 },
    '0,0:2': { h: 16.2, f: 5, u: 1, s: 3, r: 0, c: 0xd8dce0, g: [[0, 7, 7, 7, 7]] },
    // Note: part 3 intentionally has NO override (ov === undefined) to verify skip + 0 inverted tris!
    // Part 4: 10m x 10m square hip roof (ov.r === 2 -> ridge === 0)
    '0,0:4': { h: 12.4, f: 4, u: 5, s: -1, r: 2, c: 0xe6e4dc },
    // Part 5: single-storey 3.8m shopfront with matching fascia & hanging foundation
    '0,0:5': { h: 3.8, f: 1, u: 0, s: 1, r: 0, c: 0xeef1f4 },
  },
  acUnits: [],
  // 4 realistic 4.4m-wide fascias along b0 south edge (z=34, x in [20..38], outward normal (0,+1) -> yaw=0)
  // plus 1 fascia along part 5 south edge (z=90, x in [100..110], baseY=155 -> center y=158.15)
  fascias: [
    [22.25, 158.15, 34.1, 0, 4.3, 1.1, 0.1, 1],
    [26.75, 158.15, 34.1, 0, 4.3, 1.1, 0.1, 2],
    [31.25, 158.15, 34.1, 0, 4.3, 1.1, 0.1, 3],
    [35.75, 158.15, 34.1, 0, 4.3, 1.1, 0.1, 4],
    [105.0, 158.15, 90.1, 0, 4.3, 1.1, 0.1, 5],
  ],
  eaves: [],
}
globalThis.fetch = async url =>
  new Response(
    String(url).endsWith('index.json')
      ? JSON.stringify({ shardSize: 512, shards: { '0,0': {} } })
      : JSON.stringify(mockShard),
  )

const { ensureShardByKey, cityUpgradeUniforms } = await import('../web/src/city-upgrade/state.ts')
const { buildTileFacadeDetails } = await import('../web/src/city-upgrade/facade-details.ts')
const { edgeFacadeSpan, matchEdgeFascias, SHOP_CORNER_INSET } = await import('../web/src/city-upgrade/storefront.ts')
const { buildingGeometry } = await import('../web/src/buildings.ts')

function makeRectBuilding(ox, oz, w, d, base, top, seed, reverseRing = false) {
  const ring = reverseRing
    ? [[ox, oz], [ox + w, oz], [ox + w, oz + d], [ox, oz + d]]
    : [[ox, oz], [ox, oz + d], [ox + w, oz + d], [ox + w, oz]]
  const positions = ring.flatMap(([x, z]) => [x, top, z])
  const normals = ring.flatMap(() => [0, 127, 0])
  for (let i = 0; i < 4; i++) {
    const [x, z] = ring[i]
    const [ex, ez] = ring[(i + 1) % 4]
    const len = Math.hypot(ex - x, ez - z)
    positions.push(x, base - 30, z, x, top, z, ex, top, ez, ex, base - 30, ez)
    const sign = reverseRing ? -1 : 1
    const nx = Math.round(sign * 127 * (ez - z) / len)
    const nz = -Math.round(sign * 127 * (ex - x) / len)
    for (let k = 0; k < 4; k++) normals.push(nx, 0, nz)
  }
  return { positions, normals, part: [base, top, [ring], 0, 5, seed, [], [], 0] }
}

function countInvertedTris(geom) {
  const p = geom.getAttribute('position')
  const nm = geom.getAttribute('normal')
  const idx = geom.getIndex()
  let inverted = 0
  for (let t = 0; t < idx.count; t += 3) {
    const i0 = idx.getX(t), i1 = idx.getX(t + 1), i2 = idx.getX(t + 2)
    const ax = p.getX(i1) - p.getX(i0), ay = p.getY(i1) - p.getY(i0), az = p.getZ(i1) - p.getZ(i0)
    const bx = p.getX(i2) - p.getX(i0), by = p.getY(i2) - p.getY(i0), bz = p.getZ(i2) - p.getZ(i0)
    const cx = ay * bz - az * by, cy = az * bx - ax * bz, cz = ax * by - ay * bx
    const dot = cx * nm.getX(i0) + cy * nm.getY(i0) + cz * nm.getZ(i0)
    if (dot < -1e-7) inverted++
  }
  return inverted
}

test('city-upgrade facade & 8-layer wall micro-PBR strips exist and uniforms are wired', () => {
  const dir = new URL('../public/city-upgrade/', import.meta.url)
  for (const fn of ['facade-albedo.webp', 'facade-normh.png', 'facade-props.png', 'wall-micro-alb.webp', 'wall-micro-nrm.png']) {
    const st = statSync(new URL(fn, dir))
    assert.ok(st.size > 20_000, `${fn} unexpectedly small: ${st.size} bytes`)
  }
  assert.ok('uWallMicroReady' in cityUpgradeUniforms)
  assert.ok('uWallMicroAlb' in cityUpgradeUniforms)
  assert.ok('uWallMicroNrm' in cityUpgradeUniforms)
})

test('buildTileFacadeDetails emits 0 inverted triangles across CW/CCW rings, skips ov===undefined, and honors corner inset', async () => {
  await ensureShardByKey('0,0')
  const b0 = makeRectBuilding(2000, 2000, 1800, 1400, 1550, 1712, 1041, false)
  const b1 = makeRectBuilding(5000, 2000, 1800, 1200, 1550, 1681, 2089, true)
  const b2 = makeRectBuilding(8000, 2000, 1800, 1000, 1531, 1693, 3099, false)
  const b3NoOverride = makeRectBuilding(12000, 2000, 2000, 1400, 1550, 1712, 4099, false)
  const positions = Int16Array.from([...b0.positions, ...b1.positions, ...b2.positions, ...b3NoOverride.positions])
  const normals = Int8Array.from([...b0.normals, ...b1.normals, ...b2.normals, ...b3NoOverride.normals])

  const geom = buildTileFacadeDetails(positions, normals, [b0.part, b1.part, b2.part, b3NoOverride.part], 0, 0)
  assert.ok(geom, 'expected non-null modular facade detail geometry')
  const posAttr = geom.getAttribute('position')
  const matAttr = geom.getAttribute('aMatKind')
  assert.ok(posAttr.count > 200 && posAttr.count <= 96000, `unexpected vertex count ${posAttr.count}`)
  assert.equal(geom.userData.farIndexCount, 0, 'farIndexCount must be 0 so details cull cleanly at distance')
  assert.equal(countInvertedTris(geom), 0, 'all triangles must maintain FrontSide right-handed winding (invertedTris === 0)')

  const matKinds = new Set()
  let b3Verts = 0
  let b0SouthOverhang = 0
  for (let i = 0; i < posAttr.count; i++) {
    const x = posAttr.getX(i), y = posAttr.getY(i), z = posAttr.getZ(i)
    assert.ok(Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z))
    assert.ok(y >= 153 && y <= 176, `out-of-bounds y=${y}`)
    if (x >= 118 && x <= 142 && z >= 18 && z <= 36) b3Verts++
    // On b0 south shopfront (z > 34, y < 158.2), awnings/boxes must never overhang past corners x=20 or x=38!
    if (z > 34.02 && z < 36.0 && y < 158.2 && (x < 20.0 + SHOP_CORNER_INSET - 0.06 || x > 38.0 - SHOP_CORNER_INSET + 0.06)) {
      b0SouthOverhang++
    }
    matKinds.add(matAttr.getX(i))
  }
  assert.equal(b3Verts, 0, 'ov === undefined building must not receive misaligned 6.0m city-upgrade details')
  assert.equal(b0SouthOverhang, 0, 'ground-floor shopfront boxes/awnings must stay inset from wall corners')
  assert.ok(matKinds.size >= 3, `expected >=3 material classes (matte/metal/iron/fabric), got ${[...matKinds]}`)
})

test('matchEdgeFascias aligns 1:1 with 4.5m fascias, edgeFacadeSpan avoids corner half-windows, and slopingFront skips blank transom', async () => {
  assert.equal(edgeFacadeSpan(1.2, 0), 0.16)
  assert.equal(edgeFacadeSpan(14.0, 0), 15.0)
  assert.equal(edgeFacadeSpan(14.0, 4), 12.0)
  assert.equal(edgeFacadeSpan(14.0, 7), 12.0)

  // Verify 4 realistic 4.3m fascias along 18m wall map to exactly 4 non-overlapping bays inset safely at corners
  const matched = matchEdgeFascias(20, 34, 38, 34, 18, 0, 1, 0, 0, 155, 171.2, mockShard.fascias)
  assert.equal(matched.length, 4, `expected 4 fascia bays, got ${matched.length}`)
  for (let k = 0; k < matched.length; k++) {
    assert.ok(matched[k].safe0 >= SHOP_CORNER_INSET - 1e-6, `bay ${k} safe0 violated corner inset`)
    assert.ok(matched[k].safe1 <= 18 - SHOP_CORNER_INSET + 1e-6, `bay ${k} safe1 violated corner inset`)
    if (k > 0) assert.ok(matched[k].bay0 >= matched[k - 1].bay1 - 1e-6, 'adjacent fascia bays must not overlap')
  }

  await ensureShardByKey('0,0')
  const b0 = makeRectBuilding(2000, 2000, 1600, 1000, 1550, 1712, 1041)
  const b1 = makeRectBuilding(5000, 2000, 1600, 1000, 1550, 1681, 2089)
  const b2 = makeRectBuilding(8000, 2000, 1800, 1000, 1531, 1693, 3099)
  const geom = buildTileFacadeDetails(
    Int16Array.from([...b0.positions, ...b1.positions, ...b2.positions]),
    Int8Array.from([...b0.normals, ...b1.normals, ...b2.normals]),
    [b0.part, b1.part, b2.part],
    0, 0,
  )
  assert.ok(geom)
  assert.equal(countInvertedTris(geom), 0)
  const pos = geom.getAttribute('position')
  // Check edge 0 of b2 (x=80m, z in [20..30m]): NO vertices may lie inside windowless transom [157.2..159.4m]!
  let transomHits = 0
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i)
    if (x < 80.2 && x > 78.5 && z >= 20 && z <= 30 && y > 157.2 && y < 159.4) transomHits++
  }
  assert.equal(transomHits, 0, `found ${transomHits} vertices inside windowless slopingFront transom band!`)
})

test('hangingY preserves baseY for facadeDetails when called before buildingGeometry, single-storey shop keeps skirt, and square hip roof (ridge===0) has non-zero upward normals', async () => {
  await ensureShardByKey('0,0')
  const b0 = makeRectBuilding(2000, 2000, 1800, 1400, 1550, 1712, 1041, false)
  const b1 = makeRectBuilding(5000, 2000, 1800, 1200, 1550, 1681, 2089, true)
  const b2 = makeRectBuilding(8000, 2000, 1800, 1000, 1531, 1693, 3099, false)
  const b3 = makeRectBuilding(12000, 2000, 2000, 1400, 1550, 1712, 4099, false)
  // Part 4: exact 10m x 10m square building with ov.r === 2 (hip roof ridge === 0 -> st === en)
  const b4SquareHip = makeRectBuilding(6000, 8000, 1000, 1000, 1550, 1674, 5055, false)
  // Part 5: single-storey 3.8m shopfront with matching fascia on south edge (z=90, x in [100..110]) & hangingY=150.5
  const b5SingleShop = makeRectBuilding(10000, 8000, 1000, 1000, 1550, 1588, 6066, false)

  const buildings = [b0, b1, b2, b3, b4SquareHip, b5SingleShop]
  const positions = Int16Array.from(buildings.flatMap(b => b.positions))
  const normals = Int8Array.from(buildings.flatMap(b => b.normals))
  // Minimal valid roof + wall triangle indices for each 20-vertex rectangular building
  const indicesArr = []
  for (let bi = 0; bi < buildings.length; bi++) {
    const o = bi * 20
    indicesArr.push(o, o + 1, o + 2, o, o + 2, o + 3)
    for (let e = 0; e < 4; e++) {
      const w = o + 4 + e * 4
      indicesArr.push(w, w + 1, w + 2, w, w + 2, w + 3)
    }
  }
  const indices = Uint32Array.from(indicesArr)
  const parts = buildings.map(b => [...b.part])
  // Give part 0 (hanging hillside block) and part 5 (single-storey shop) a 4.5m lower hanging foundation
  const foundations = [150.5, undefined, undefined, undefined, undefined, 150.5]

  // Exact world.ts / stream.ts call order: facade details MUST run BEFORE buildingGeometry mutates part[0]!
  const details = buildTileFacadeDetails(positions, normals, parts, 0, 0, foundations)
  assert.ok(details, 'expected non-null facade detail geometry')
  assert.equal(parts[0][0], 1550, 'buildTileFacadeDetails must not mutate part[0]')
  // Verify b0 (x in [18..40], z in [18..36]) 3D details sit at original baseY=155m, NOT shifted down to 150.5m
  const dPos = details.getAttribute('position')
  let b0MinY = Infinity
  for (let i = 0; i < dPos.count; i++) {
    const x = dPos.getX(i), y = dPos.getY(i), z = dPos.getZ(i)
    if (x >= 18 && x <= 40 && z >= 18 && z <= 36) b0MinY = Math.min(b0MinY, y)
  }
  assert.ok(Number.isFinite(b0MinY) && b0MinY >= 154.9, `hangingY shifted b0 facade details downward: minY=${b0MinY}`)

  const walls = buildingGeometry(positions, normals, indices, parts, 0, 0, foundations)
  // buildingGeometry must still lower part[0] for collision rings
  assert.equal(parts[0][0], 1505, 'buildingGeometry must lower part[0] to Math.floor(hangingY*10) for collisions')

  const wPos = walls.getAttribute('position')
  const wNor = walls.getAttribute('normal')
  const wRoof = walls.getAttribute('aRoof')

  // Verify square hip roof (b4SquareHip: x in [58..72], z in [78..92], level=167.4m) has 4 triangular faces (12 verts) with finite non-zero upward normals
  const packedVerts = positions.length / 3
  let hipRoofVerts = 0
  for (let i = packedVerts; i < wPos.count; i++) {
    const x = wPos.getX(i), y = wPos.getY(i), z = wPos.getZ(i)
    if (x >= 58 && x <= 72 && z >= 78 && z <= 92 && wRoof.getX(i) > 0.5 && y >= 167.39) {
      hipRoofVerts++
      const nx = wNor.getX(i), ny = wNor.getY(i), nz = wNor.getZ(i)
      const len = Math.hypot(nx, ny, nz)
      assert.ok(Number.isFinite(len) && len > 0.99, `degenerate hip roof normal (${nx},${ny},${nz}) at ridge===0`)
      assert.ok(ny > 0.1, `hip roof normal must point upward (+Y), got ny=${ny}`)
    }
  }
  assert.equal(hipRoofVerts, 12, `expected 12 sloped hip roof vertices (4 triangles) for 10x10 square building, got ${hipRoofVerts}`)

  // Verify single-storey 3.8m shopfront (b5SingleShop: x in [99..111], z in [79..91]) still emitted hangingY=150.5m skirt!
  let b5MinY = Infinity
  for (let i = 0; i < wPos.count; i++) {
    const x = wPos.getX(i), y = wPos.getY(i), z = wPos.getZ(i)
    if (x >= 99.5 && x <= 110.5 && z >= 89.5 && z <= 90.5) b5MinY = Math.min(b5MinY, y)
  }
  assert.ok(b5MinY <= 150.55, `single-storey 3.8m shop lost hangingY skirt when levelFasciaShopFront skipped: minY=${b5MinY}`)
})

test('GLSL ES 3.00 safety: no decreasing smoothstep(hi, lo, x) or negative-base pow() in look/buildings.ts', () => {
  const src = readFileSync(new URL('../web/src/look/buildings.ts', import.meta.url), 'utf8')
  for (const m of src.matchAll(/smoothstep\(\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*,/g)) {
    const lo = Number(m[1]), hi = Number(m[2])
    assert.ok(lo < hi, `decreasing GLSL smoothstep(${m[1]}, ${m[2]}, ...) is undefined in WebGL2`)
  }
  for (const m of src.matchAll(/pow\(([^,\n]+),/g)) {
    const base = m[1].trim()
    assert.ok(
      base.includes('max(') || base === '1.0 - ndv',
      `potentially negative-base GLSL pow(${base}, ...) is undefined in WebGL2`,
    )
  }
})
