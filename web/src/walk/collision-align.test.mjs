// IDOK-1169: walk colliders agree with the drawn streets (audit:connectivity F class).
import test from 'node:test'
import assert from 'node:assert/strict'
import {filterBridgeOverRoad, walkGroundHeights, streetFloorCells, GROUND_UNDER_STREET} from './collider-geometry.ts'
import {playerSupport} from './support.ts'

// a quad from two faces, 9 floats per face, at height y (or per-corner heights [y00, y10, y11, y01])
const quad = (x0, z0, x1, z1, y) => {
  const [a, b, c, d] = Array.isArray(y) ? y : [y, y, y, y]
  return [x0, a, z0, x1, b, z0, x1, c, z1, x0, a, z0, x1, c, z1, x0, d, z1]
}
const faces = arr => arr.length / 9

test('a long road face beside a low deck keeps its collider (56_57: bounding boxes overlapped, 1.27 m drop)', () => {
  // a 60 m road face whose box covers a deck 1.06 m lower that only clips one corner of the road
  const road = new Float32Array([0, 155.37, 0, 60, 155.37, 0, 0, 155.37, 8])
  const deck = new Float32Array(quad(50, 4, 70, 30, 154.31))
  assert.equal(faces(filterBridgeOverRoad(road, deck)), 1)
})

test('a road drawn a metre over a deck is the surface walked on and stays', () => {
  const road = new Float32Array(quad(10, 10, 14, 14, 155.37))
  const deck = new Float32Array(quad(0, 0, 30, 30, 154.31))
  assert.equal(faces(filterBridgeOverRoad(road, deck)), 2)
})

test('a road face lying wholly on a deck a few centimetres above it is dropped as a lip', () => {
  const road = new Float32Array(quad(10, 10, 14, 14, 154.45))
  const deck = new Float32Array(quad(0, 0, 30, 30, 154.31))
  assert.equal(faces(filterBridgeOverRoad(road, deck)), 0)
})

test('a sloped road face only partly over the deck is kept', () => {
  const road = new Float32Array(quad(25, 10, 40, 14, [154.4, 155.4, 155.4, 154.4]))
  const deck = new Float32Array(quad(0, 0, 30, 30, 154.31))
  assert.equal(faces(filterBridgeOverRoad(road, deck)), 2)
})

test('the walk height field is held under a street where the raw terrain stood above it (98_75: 155.1 over 154.8)', () => {
  const dry = new Int16Array(65 * 65).fill(-32768)
  const terrain = new Int16Array(65 * 65).fill(1551)
  const floor = streetFloorCells(new Float32Array(quad(64, 64, 80, 72, 154.8)))
  const h = walkGroundHeights(() => 154.75, dry, terrain, null, floor)
  // vertex (col 18, row 17) at (72, 68) lies under the street
  assert.ok(Math.abs(h[18 * 65 + 17] - (154.8 - GROUND_UNDER_STREET)) < 1e-4)
  // never below the drawn ground
  const low = walkGroundHeights(() => 154.79, dry, terrain, null, floor)
  assert.ok(Math.abs(low[18 * 65 + 17] - 154.79) < 1e-4)
  // away from streets the terrain level is kept
  assert.ok(Math.abs(h[40 * 65 + 40] - 155.1) < 1e-4)
  // water levels and railway cuts are as before
  const wet = new Int16Array(65 * 65).fill(1560)
  assert.ok(Math.abs(walkGroundHeights(() => 154.75, wet, terrain, null, floor)[18 * 65 + 17] - 156) < 1e-4)
  assert.ok(
    Math.abs(
      walkGroundHeights(
        () => 154.75,
        dry,
        terrain,
        () => true,
        floor,
      )[18 * 65 + 17] - 154.75,
    ) < 1e-4,
  )
})

// A column of surfaces by kind; a ray from `origin` down `reach` hits the highest one in range.
const column = layers =>
  playerSupport({
    surface: (_x, _z, kind, origin = 4000, reach = 6000) => {
      const ys = (layers[kind] ?? []).filter(y => y <= origin && y >= origin - reach)
      return ys.length ? {y: Math.max(...ys), slope: 0, thin: false, kind} : null
    },
  })

test('placement on a road takes the road, not the pavement skirt under its edge', () => {
  assert.equal(column({road: [155.43], sidewalk: [155.03], ground: [154.9]}).supportAt(0, 0, 155.43).y, 155.43)
})

test('placement on a road takes the road, not a deck buried a metre under it', () => {
  assert.equal(column({road: [155.37], deck: [154.66], ground: [154.1]}).supportAt(0, 0, 155.37).y, 155.37)
})

test('placement on a kerbed pavement above the road still takes the pavement', () => {
  assert.equal(column({road: [155.2], sidewalk: [155.35]}).supportAt(0, 0, 155.35).y, 155.35)
})

test('placement under an overpass with nothing else in the ray takes the terrain, not the overpass', () => {
  assert.equal(column({road: [162.2], ground: [159.5]}).supportAt(0, 0, 159.5).y, 159.5)
})

test('a shore step up to a road just above the ray is still taken (wading exit)', () => {
  assert.equal(column({road: [10.4], ground: [10]}).supportAt(0, 0, 10).y, 10.4)
})

test('tile-edge vertices are capped only by street vertices on the shared edge, alike on both tiles', () => {
  const dry = new Int16Array(65 * 65).fill(-32768)
  const terrain = new Int16Array(65 * 65).fill(110)
  // a road crossing the border: tile A has it up to its east edge, tile B from its west edge
  const a = walkGroundHeights(
    () => 10,
    dry,
    terrain,
    null,
    streetFloorCells(new Float32Array(quad(248, 100, 256, 112, 10.045))),
  )
  const b = walkGroundHeights(
    () => 10,
    dry,
    terrain,
    null,
    streetFloorCells(new Float32Array(quad(0, 100, 8, 112, 10.045))),
  )
  // vertex row 26 (z 104) on the shared edge: east column 64 of A, west column 0 of B
  assert.ok(Math.abs(a[64 * 65 + 26] - 10) < 1e-4)
  assert.ok(Math.abs(b[0 * 65 + 26] - 10) < 1e-4)
  // a road ending 4 m short of the edge leaves the edge vertex (which the neighbour cannot see) at the terrain level
  const c = walkGroundHeights(
    () => 10,
    dry,
    terrain,
    null,
    streetFloorCells(new Float32Array(quad(244, 100, 252, 112, 10.045))),
  )
  assert.ok(Math.abs(c[64 * 65 + 26] - 11) < 1e-4)
  assert.ok(Math.abs(c[63 * 65 + 26] - 10) < 1e-4)
})

test('a road meeting the edge over 24 m caps every edge vertex along it, not only those by its corners', () => {
  const dry = new Int16Array(65 * 65).fill(-32768)
  const terrain = new Int16Array(65 * 65).fill(110)
  const h = walkGroundHeights(
    () => 10,
    dry,
    terrain,
    null,
    streetFloorCells(new Float32Array(quad(248, 96, 256, 120, 10.1))),
  )
  assert.ok(Math.abs(h[64 * 65 + 27] - 10.05) < 1e-4)
  // a road ending 3 cm short of the edge leaves it alone
  const c = walkGroundHeights(
    () => 10,
    dry,
    terrain,
    null,
    streetFloorCells(new Float32Array(quad(248, 96, 255.97, 120, 10.1))),
  )
  assert.ok(Math.abs(c[64 * 65 + 27] - 11) < 1e-4)
})
