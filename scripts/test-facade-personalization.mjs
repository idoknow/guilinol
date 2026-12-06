import assert from 'node:assert/strict'
import { statSync } from 'node:fs'
import { test } from 'node:test'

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
  },
  acUnits: [],
  // 4 realistic 4.4m-wide fascias along b0 south edge (z=34, x in [20..38], outward normal (0,+1) -> yaw=0)
  fascias: [
    [22.25, 158.15, 34.1, 0, 4.3, 1.1, 0.1, 1],
    [26.75, 158.15, 34.1, 0, 4.3, 1.1, 0.1, 2],
    [31.25, 158.15, 34.1, 0, 4.3, 1.1, 0.1, 3],
    [35.75, 158.15, 34.1, 0, 4.3, 1.1, 0.1, 4],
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
