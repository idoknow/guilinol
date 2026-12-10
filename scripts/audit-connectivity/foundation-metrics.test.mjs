import assert from 'node:assert/strict'
import test from 'node:test'
import {edgeRuns, platformFindings, shorelineMetrics, walkablePaths} from './foundation-metrics.mjs'

const tile = {file: '0_0.glc', x: 0, z: 0}
const thresholds = {platformLift: 0.3, platformDistance: 6, platformBankReach: 6}
const rectangle = (x, z, size = 2) => [
  [x, z],
  [x + size, z],
  [x + size, z + size],
  [x, z + size],
]
const raised = (col, row) => {
  const grade = new Uint8Array(65 * 65)
  grade[row * 65 + col] = 3
  return grade
}

test('mixed edge runs retain both open gaps and high faces', () => {
  const samples = [
    {x: 0, z: 0, drop: 1, faceWall: true},
    {x: 0.5, z: 0, drop: 0.5, closed: true},
    {x: 1, z: 0, drop: 2},
  ]
  const runs = edgeRuns(samples)
  assert.deepEqual(
    runs.map(r => [r.closed, r.faceWall, r.samples.length]),
    [
      [false, false, 1],
      [false, true, 1],
    ],
  )
  assert.deepEqual(
    edgeRuns(samples.map(s => ({...s, closed: true}))).map(r => r.closed),
    [true],
  )
})

test('walkable outlines include nested corner repairs and exclude lane paint', () => {
  const road = [0, rectangle(0, 0)]
  const sidewalk = [1, rectangle(3, 0)]
  const streets = []
  streets[24] = [[road, sidewalk]]
  streets[0] = [[2, rectangle(9, 9)]]
  assert.deepEqual(walkablePaths(streets), [road, sidewalk])
})

test('platforms use actual path distance across tile borders and exact block lift footprints', () => {
  const grade = raised(64, 32)
  const streets = []
  streets[0] = [[6, rectangle(500, 12700, 200)]]
  const surfaces = [{x: 256, z: 0, streets}]
  const measure = (nearby, lifts = []) => platformFindings(tile, grade, nearby, lifts, () => 150, thresholds)
  assert.equal(measure(surfaces).length, 0)
  assert.equal(measure([{x: 258, z: 0, streets}]).length, 1)
  assert.equal(measure([], [[rectangle(255, 127)]]).length, 0)
  assert.equal(measure([], [[rectangle(257, 127)]]).length, 1)
  assert.equal(measure([])[0].cells, 1)
})

test('platforms preserve holes in walkable polygons and use the registered bank corridor', () => {
  const grade = raised(32, 32)
  const streets = []
  streets[0] = [[1, rectangle(10000, 10000, 5600), rectangle(11000, 11000, 3600)]]
  const measure = () => platformFindings(tile, grade, [{...tile, streets}], [], () => 150, thresholds)
  assert.equal(measure().length, 1)
  streets[2] = [[1280, 1200, 1280, 1400]]
  assert.equal(measure().length, 0)
})

test('a raised wet sample is an eased bank foot, not a platform', () => {
  const grade = raised(32, 32)
  const water = new Int16Array(65 * 65).fill(-32768)
  const measure = () => platformFindings(tile, grade, [], [], () => 150, thresholds, water)
  assert.equal(measure().length, 1)
  water[32 * 65 + 32] = 1480
  assert.equal(measure().length, 0)
})

function waterCells(cells) {
  return cells.flatMap(([col, row]) => {
    const x = col * 4,
      z = row * 4
    return [x, 150, z, x, 150, z + 4, x + 4, 150, z, x + 4, 150, z, x, 150, z + 4, x + 4, 150, z + 4]
  })
}

test('shoreline stairs require alternating bends and ignore artificial tile cut edges', () => {
  const square = shorelineMetrics(waterCells([[2, 2]]), tile)
  assert.equal(square.length, 16)
  assert.equal(square.staircaseLength, 0)
  const cells = [
    [2, 2],
    [2, 3],
    [3, 3],
    [2, 4],
    [3, 4],
    [4, 4],
  ]
  const stair = shorelineMetrics(waterCells(cells), tile)
  assert.ok(stair.staircaseLength > 0)
  assert.ok(stair.staircaseLength <= stair.length)
  assert.equal(stair.findings[0].sub, 'bank-staircase')
  assert.equal(shorelineMetrics(waterCells([[0, 0]]), tile).length, 8)
  const diagonal = [8, 150, 8, 12, 150, 8, 8, 150, 12]
  assert.equal(shorelineMetrics(diagonal, tile).staircaseLength, 0)
})
