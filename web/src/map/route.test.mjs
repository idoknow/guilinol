// IDOK-828: car navigation must not route against one-way streets. Pure graph test, no world data needed.
// 运行：node --test web/src/map/route.test.mjs（Node ≥ 22.18 自带 TypeScript 类型剥离）
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildRouteGraph, findRoute } from './route.ts'

// A 2-way ring: main street y=0 (x 0→200), a parallel street y=40 (x 200→0, one-way westwards stored as
// 200→0), joined by 2-way connectors at x=0 and x=200. Going from (20,0) to (180,0)... compare with the
// one-way street being the only direct way east→west.
const road = (c, p, o) => ({ n: '', c, w: 8, p, ...(o ? { o: 1 } : {}) })
const roads = [
  road(1, [0, 0, 100, 0, 200, 0]),            // south bound street, two-way
  road(1, [200, 40, 100, 40, 0, 40], true),   // one-way, runs x 200 → 0
  road(1, [0, 0, 0, 40]), road(1, [200, 0, 200, 40]),
]

test('car does not drive against a one-way street', () => {
  const g = buildRouteGraph(roads)
  // (20,40) → (180,40): the direct way east is against the one-way, so the route must detour via y=0.
  const car = findRoute(g, 20, 40, 180, 40, 'car')
  assert.ok(car)
  assert.ok(car.length > 160 + 70, `car length ${car.length} should include the detour`)
  // and the opposite direction is the straight run
  const back = findRoute(g, 180, 40, 20, 40, 'car')
  assert.ok(back && Math.abs(back.length - 160) < 1, `back ${back?.length}`)
  // walking ignores one-way
  const walk = findRoute(g, 20, 40, 180, 40, 'walk')
  assert.ok(walk && Math.abs(walk.length - 160) < 1)
})

test('one-way start/target snaps respect direction on the same edge', () => {
  const g = buildRouteGraph(roads)
  const along = findRoute(g, 150, 40, 120, 40, 'car')
  assert.ok(along && Math.abs(along.length - 30) < 1)
  const against = findRoute(g, 120, 40, 150, 40, 'car')
  assert.ok(against && against.length > 100, `against ${against?.length}`)
})
