// IDOK-936: seeded streams and the input tape (docs/replay.md). Run: npm run test:replay
import assert from 'node:assert/strict'
import test from 'node:test'
import {seededRandom, simRandom, streamState} from './random.ts'
import {advanceSimClock, onWorldClockPinned, pinWorldClock, pinnedWorldMs, simNowMs} from './clock.ts'
import {inputTape, validReplay} from './replay.ts'

test('streams are independent and rewind on reseed / restore', () => {
  simRandom.reseed(42)
  const traffic = simRandom.stream('traffic'), crowd = simRandom.stream('crowd')
  const a = [traffic(), traffic(), traffic()]
  crowd(); crowd()
  simRandom.reseed(42)
  crowd() // drawing from another stream does not shift this one
  assert.deepEqual([traffic(), traffic(), traffic()], a)
  const snap = simRandom.snapshot()
  const next = [traffic(), crowd()]
  simRandom.restore(snap)
  assert.deepEqual([traffic(), crowd()], next)
  assert.equal(simRandom.draws().traffic, 1)
  for (const value of a) assert.ok(value >= 0 && value < 1)
  assert.notEqual(streamState(1, 'traffic'), streamState(2, 'traffic'))
  assert.deepEqual(Array.from({length: 4}, seededRandom(7, 'x')), Array.from({length: 4}, seededRandom(7, 'x')))
})

test('sim clock advances per fixed step; pinned world clock follows it', () => {
  advanceSimClock(1 / 60)
  const t0 = simNowMs()
  let heard
  const off = onWorldClockPinned(ms => { heard = ms })
  pinWorldClock(1_000_000)
  assert.equal(heard, 1_000_000)
  for (let i = 0; i < 60; i++) advanceSimClock(1 / 60)
  assert.ok(Math.abs(pinnedWorldMs() - 1_001_000) < 1e-6)
  assert.ok(Math.abs(simNowMs() - t0 - 1000) < 1e-6)
  off()
})

test('tape records frames after an anchor and replays the same inputs', () => {
  let alpha = .25
  inputTape.configure(() => ({x: 1, y: 2, z: 3, yaw: .5, pitch: .3, vehicle: 'foot', hour: 10, weather: 'clear', worldMs: 5, signals: 7}), () => alpha)
  const moves = [], rides = []
  // Frame 0: no read yet → no anchor. Frame 1: player reads → anchor taken on frame 2.
  inputTape.recordFrame(16.6666)
  inputTape.recordFrame(16.6666); inputTape.move({right: 0, forward: 0, run: false, crouch: false, jump: false})
  for (let i = 0; i < 5; i++) {
    const dt = inputTape.recordFrame(16.6666 + i)
    assert.equal(dt, Number((16.6666 + i).toFixed(2)) / 1000) // replay divides the same stored number
    inputTape.rotate(() => {})(i, -i)
    moves.push(inputTape.move({right: i / 3, forward: 1, run: i % 2 === 0, crouch: false, jump: i === 3, ascend: false, dive: i === 1}))
    rides.push(inputTape.ride({gearDelta: i === 2 ? 1 : 0, horn: i === 4, wheelie: false}))
  }
  const file = inputTape.export({build: 'b', world: 'w'})
  validReplay(file)
  assert.equal(file.start.alpha, .25)
  assert.equal(file.frames.length, 5)
  assert.ok(JSON.stringify(file).length < 2000)

  const rotations = []
  inputTape.load(JSON.parse(JSON.stringify(file)))
  inputTape.bindCamera({rotate: (dx, dy) => rotations.push([dx, dy])})
  for (let i = 0; i < 5; i++) {
    inputTape.replayFrame()
    const live = {right: 9, forward: 9, run: false, crouch: true, jump: false, ascend: true, dive: false}
    assert.deepEqual(inputTape.move(live), moves[i])
    const ride = inputTape.ride({gearDelta: 0, horn: false, wheelie: true})
    assert.equal(ride.gearDelta, rides[i].gearDelta)
    assert.equal(ride.horn, rides[i].horn)
    assert.equal(ride.wheelie, false)
  }
  assert.equal(inputTape.replayFrame(), undefined)
  assert.equal(inputTape.divergence, undefined)
  // A camera drag lands on the next frame (it happened between frames); the last one is still pending.
  assert.equal(rotations.length, 4)
  assert.deepEqual(rotations.slice(1), [[1, -1], [2, -2], [3, -3]])
})
