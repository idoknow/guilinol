// Building seat tables (pipeline/building_seat.py): props move with their building only where the shard still has
// the height the table was computed from. npm run test:unit
import assert from 'node:assert/strict'
import {test} from 'node:test'
import {applySeat} from './seat.ts'

const shard = () => ({
  overrides: {'0,0:3': {h: 6.2, f: 2, u: 1, s: 0, r: 0, c: 0, g: [[1, 6, 999, 8]]}},
  fascias: [
    [1, 152.17, 2, 0, 4, 1, 0.1, 3],
    [5, 160.5, 2, 0, 4, 1, 0.1, 4],
  ],
  acUnits: [[1, 154.75, 2, 0]],
  eaves: [[0, 0, 4, 0, 153.2, 0, -1, 0]],
})

test('lifts the listed props and lowers the grounded bays', () => {
  const s = shard()
  const result = applySeat(s, {
    v: 1,
    lift: {fascias: [[0, 15217, 40]], acUnits: [[0, 15475, 40]], eaves: [[0, 15320, 40]]},
    g: [['0,0:3', [[1, 6, 999, 8]], [[1, 2, 999, 4]]]],
  })
  assert.deepEqual(result, {props: 3, bays: 1, dropped: 0})
  assert.equal(s.fascias[0][1], 152.57)
  assert.equal(s.fascias[1][1], 160.5)
  assert.equal(s.acUnits[0][1], 155.15)
  assert.equal(s.eaves[0][4], 153.6)
  assert.deepEqual(s.overrides['0,0:3'].g, [[1, 2, 999, 4]])
})

test('ignores a stale table: a rebuilt shard keeps its own heights', () => {
  const s = shard()
  s.fascias[0][1] = 151.0
  s.overrides['0,0:3'].g = [[1, 0, 999, 0]]
  const result = applySeat(s, {
    v: 1,
    lift: {
      fascias: [
        [0, 15217, 40],
        [9, 100, 40],
      ],
    },
    g: [
      ['0,0:3', [[1, 6, 999, 8]], [[1, 2, 999, 4]]],
      ['5,5:0', [[0, 1]], [[0, 0]]],
    ],
  })
  assert.deepEqual(result, {props: 0, bays: 0, dropped: 0})
  assert.equal(s.fascias[0][1], 151.0)
  assert.deepEqual(s.overrides['0,0:3'].g, [[1, 0, 999, 0]])
})

test('drops props by their loaded index and grounds an override that had no bays', () => {
  const s = shard()
  delete s.overrides['0,0:3'].g
  const result = applySeat(s, {
    v: 1,
    lift: {fascias: [[1, 16050, -30]]},
    drop: {
      fascias: [
        [0, 15217],
        [1, 99],
      ],
      eaves: [[0, 15320]],
    },
    g: [['0,0:3', null, [[1, 0, 999, 4]]]],
  })
  assert.deepEqual(result, {props: 1, bays: 1, dropped: 2})
  assert.deepEqual(
    s.fascias.map(item => item[1]),
    [160.2],
  )
  assert.equal(s.eaves.length, 0)
  assert.deepEqual(s.overrides['0,0:3'].g, [[1, 0, 999, 4]])
})

test('a listed seat table that fails to load rejects (the shard is retried), an unlisted one is null', async () => {
  const {setSeatSource, loadSeat} = await import('./seat.ts')
  setSeatSource({dir: 'seat', shards: ['1,2']}, async () => new Response('', {status: 503}))
  await assert.rejects(loadSeat('1,2'), /HTTP 503/)
  assert.equal(await loadSeat('3,4'), null)
  setSeatSource({dir: 'seat', shards: ['1,2']}, async () => new Response('{"v":1,"lift":{}}'))
  assert.deepEqual(await loadSeat('1,2'), {v: 1, lift: {}})
})
