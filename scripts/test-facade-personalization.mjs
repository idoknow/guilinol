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
  },
  acUnits: [],
  fascias: [[30, 158.15, 20, 0, 18, 1.1]],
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
const { edgeFacadeSpan } = await import('../web/src/city-upgrade/storefront.ts')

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

test('buildTileFacadeDetails emits valid 3D modular window/shopfront relief aligned to walls within vertex budget', async () => {
  await ensureShardByKey('0,0')
  const makeBuilding = (ox, oz, w, d, base, top, seed) => {
    const ring = [[ox, oz], [ox, oz + d], [ox + w, oz + d], [ox + w, oz]]
    const positions = ring.flatMap(([x, z]) => [x, top, z])
    const normals = ring.flatMap(() => [0, 127, 0])
    for (let i = 0; i < 4; i++) {
      const [x, z] = ring[i]
      const [ex, ez] = ring[(i + 1) % 4]
      const len = Math.hypot(ex - x, ez - z)
      positions.push(x, base - 30, z, x, top, z, ex, top, ez, ex, base - 30, ez)
      const nx = Math.round(127 * (ez - z) / len)
      const nz = -Math.round(127 * (ex - x) / len)
      for (let k = 0; k < 4; k++) normals.push(nx, 0, nz)
    }
    return { positions, normals, part: [base, top, [ring], 0, 5, seed, [], [], 0] }
  }

  const b0 = makeBuilding(2000, 2000, 2000, 1400, 1550, 1712, 1041)
  const b1 = makeBuilding(5000, 2000, 1800, 1200, 1550, 1681, 2089)
  const positions = Int16Array.from([...b0.positions, ...b1.positions])
  const normals = Int8Array.from([...b0.normals, ...b1.normals])

  const geom = buildTileFacadeDetails(positions, normals, [b0.part, b1.part], 0, 0)
  assert.ok(geom, 'expected non-null modular facade detail geometry')
  const posAttr = geom.getAttribute('position')
  const matAttr = geom.getAttribute('aMatKind')
  assert.ok(posAttr.count > 200 && posAttr.count <= 26000, `unexpected vertex count ${posAttr.count}`)
  assert.equal(geom.userData.farIndexCount, 0, 'farIndexCount must be 0 so details cull cleanly at distance')

  const matKinds = new Set()
  for (let i = 0; i < posAttr.count; i++) {
    const x = posAttr.getX(i), y = posAttr.getY(i), z = posAttr.getZ(i)
    assert.ok(Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z))
    assert.ok(y >= 154 && y <= 176, `out-of-bounds y=${y}`)
    matKinds.add(matAttr.getX(i))
  }
  assert.ok(matKinds.size >= 3, `expected >=3 material classes (matte/metal/iron/fabric), got ${[...matKinds]}`)
})

test('edgeFacadeSpan avoids corner half-windows and slopingFront skips windowless transom band & clears fascias', async () => {
  assert.equal(edgeFacadeSpan(1.2, 0), 0.16)
  assert.equal(edgeFacadeSpan(14.0, 0), 15.0)
  assert.equal(edgeFacadeSpan(14.0, 4), 12.0)
  assert.equal(edgeFacadeSpan(14.0, 7), 12.0)

  await ensureShardByKey('0,0')
  // Build slopingFront building #2 (base=153.1m, h=16.2m, street=+0.7m -> shopTop=157.0m, blank transom 157.0..159.35m)
  const makeRect = (ox, oz, w, d, base, top, seed) => {
    const ring = [[ox, oz], [ox, oz + d], [ox + w, oz + d], [ox + w, oz]]
    const positions = ring.flatMap(([x, z]) => [x, top, z])
    const normals = ring.flatMap(() => [0, 127, 0])
    for (let i = 0; i < 4; i++) {
      const [x, z] = ring[i], [ex, ez] = ring[(i + 1) % 4]
      const len = Math.hypot(ex - x, ez - z)
      positions.push(x, base - 30, z, x, top, z, ex, top, ez, ex, base - 30, ez)
      const nx = Math.round(127 * (ez - z) / len), nz = -Math.round(127 * (ex - x) / len)
      for (let k = 0; k < 4; k++) normals.push(nx, 0, nz)
    }
    return { positions, normals, part: [base, top, [ring], 0, 5, seed, [], [], 0] }
  }
  const b0 = makeRect(2000, 2000, 1600, 1000, 1550, 1712, 1041)
  const b1 = makeRect(5000, 2000, 1600, 1000, 1550, 1681, 2089)
  const b2 = makeRect(8000, 2000, 1800, 1000, 1531, 1693, 3099)
  const geom = buildTileFacadeDetails(
    Int16Array.from([...b0.positions, ...b1.positions, ...b2.positions]),
    Int8Array.from([...b0.normals, ...b1.normals, ...b2.normals]),
    [b0.part, b1.part, b2.part],
    0, 0,
  )
  assert.ok(geom)
  const pos = geom.getAttribute('position')
  // Check edge 0 of b2 (x=80m, z in [20..30m]): NO vertices may lie inside windowless transom [157.2..159.4m]!
  let transomHits = 0
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i)
    if (x < 80.2 && x > 78.5 && z >= 20 && z <= 30 && y > 157.2 && y < 159.4) transomHits++
  }
  assert.equal(transomHits, 0, `found ${transomHits} vertices inside windowless slopingFront transom band!`)
})
