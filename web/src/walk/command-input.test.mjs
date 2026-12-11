import test from 'node:test'
import assert from 'node:assert/strict'
import {decodeInput, encodeInput} from '../../../lib/input-v5.mjs'
import {INPUT_BUTTONS, VEHICLE_FLAGS, createCommandInput, createInputSequencer} from './command-input.mjs'

const closeTo = (actual, expected, epsilon = 1e-12) => {
  assert.ok(Math.abs(actual - expected) <= epsilon, `${actual} != ${expected}`)
}

test('WASD uses local intent axes and normalizes diagonals', () => {
  const input = createCommandInput({yaw: 0.75})
  input.keyDown('KeyW')
  input.keyDown('KeyD')
  const frame = input.sample()
  closeTo(frame.ax, Math.SQRT1_2)
  closeTo(frame.az, Math.SQRT1_2)
  closeTo(Math.hypot(frame.ax, frame.az), 1)
  assert.equal(frame.yaw, 0.75)
  assert.equal(frame.buttons, 0)
  assert.equal('vehicle' in frame, false)

  input.keyUp('KeyW')
  input.keyUp('KeyD')
  input.keyDown('KeyS')
  assert.deepEqual(input.sample(), {ax: 0, az: -1, yaw: 0.75, buttons: 0})
  input.keyDown('KeyW')
  assert.deepEqual(input.sample(), {ax: 0, az: 0, yaw: 0.75, buttons: 0})
  input.close()
})

test('walking buttons preserve run, crouch, jump edge, ascend and dive meanings', () => {
  const input = createCommandInput()
  input.keyDown('ShiftLeft')
  input.keyDown('KeyX')
  input.keyDown('Space')
  assert.equal(input.sample().buttons, 31)
  assert.equal(INPUT_BUTTONS.RUN, 1)
  assert.equal(INPUT_BUTTONS.CROUCH, 2)
  assert.equal(INPUT_BUTTONS.JUMP, 4)
  assert.equal(INPUT_BUTTONS.ASCEND, 8)
  assert.equal(INPUT_BUTTONS.DIVE, 16)

  const held = input.sample().buttons
  assert.equal(held & INPUT_BUTTONS.JUMP, 0)
  assert.equal(held & INPUT_BUTTONS.ASCEND, INPUT_BUTTONS.ASCEND)
  input.keyUp('Space')
  input.keyDown('Space')
  assert.equal(input.sample().buttons & INPUT_BUTTONS.JUMP, INPUT_BUTTONS.JUMP)
  input.close()
})

test('driving maps W/S/A/D to steer, throttle, brake and real ride flags', () => {
  const input = createCommandInput({yaw: -0.25})
  input.keyDown('KeyW')
  input.keyDown('KeyD')
  input.keyDown('Space')
  input.keyDown('KeyH')
  const forward = input.sample({driving: true, ride: 'car'})
  assert.equal(forward.ax, 0)
  assert.equal(forward.az, 0)
  assert.equal(forward.buttons, 0)
  assert.deepEqual(forward.vehicle, {
    steer: 1,
    throttle: 1,
    brake: 0,
    flags: VEHICLE_FLAGS.HANDBRAKE | VEHICLE_FLAGS.HORN,
  })
  assert.equal(encodeInput({seq: 7, ...forward}).byteLength, 19)

  input.keyUp('KeyW')
  input.keyDown('KeyS')
  const reverse = input.sample({driving: true, ride: 'car', vehicleFlags: 0x8000})
  assert.deepEqual(reverse.vehicle, {
    steer: 1,
    throttle: 0,
    brake: 1,
    flags: 0x8000 | VEHICLE_FLAGS.HANDBRAKE | VEHICLE_FLAGS.HORN,
  })
  input.close()
})

test('command input rejects forged world state and invalid camera yaw', () => {
  const input = createCommandInput()
  assert.throws(() => input.sample({x: 10}), /world-state field is not input: x/)
  assert.throws(() => input.sample({position: {x: 1, y: 2, z: 3}}), /position/)
  assert.throws(() => input.setCameraYaw(Number.NaN), /yaw/)
  assert.throws(() => input.setCameraYaw(Number.POSITIVE_INFINITY), /yaw/)
  input.close()
})

test('ordinary walking intent encodes to the real 12-byte v5 frame', () => {
  const input = createCommandInput({yaw: Math.PI})
  input.keyDown('KeyA')
  const bytes = encodeInput({seq: 0, ...input.sample()})
  assert.equal(bytes.byteLength, 12)
  const decoded = decodeInput(bytes)
  assert.equal(decoded.ax, -1)
  assert.equal(decoded.az, 0)
  closeTo(decoded.yaw, -Math.PI, 0.0001)
  input.close()
})

const neutralIntent = () => ({ax: 0, az: 0, yaw: 0, buttons: 0})

test('sequencer accumulates real elapsed deltas instead of inventing a 50 ms dt', () => {
  const emitted = []
  const sequencer = createInputSequencer({
    read: neutralIntent,
    emit: (bytes, meta) => emitted.push({bytes, meta}),
  })
  assert.deepEqual(sequencer.tick(0), [])
  assert.deepEqual(sequencer.tick(0.025), [])
  assert.equal(sequencer.stats.dt, 0.025)
  assert.equal(sequencer.tick(0.05).length, 1)
  assert.equal(sequencer.stats.dt, 0.025)
  assert.deepEqual(sequencer.tick(0.075), [])
  assert.equal(sequencer.tick(0.1).length, 1)
  assert.equal(emitted.length, 2)
  closeTo(emitted[0].meta.dt, 0.025)
  closeTo(emitted[1].meta.dt, 0.025)
  closeTo(emitted[1].meta.elapsed, 0.1)
  assert.equal('dt' in decodeInput(emitted[0].bytes), false)
  sequencer.close()
})

test('40 scheduler calls at 25 ms produce exactly 20 packets, not 40', () => {
  const sequencer = createInputSequencer({read: neutralIntent})
  sequencer.tick(0)
  let count = 0
  for (let index = 1; index <= 40; index++) count += sequencer.tick(index * 0.025).length
  assert.equal(count, 20)
  assert.equal(sequencer.stats.frames, 20)
  closeTo(sequencer.stats.dt, 0.025)
  sequencer.close()
})

test('irregular real elapsed time drives catch-up without entering dt on the wire', () => {
  const sequencer = createInputSequencer({read: neutralIntent})
  sequencer.tick(10)
  assert.equal(sequencer.tick(10.01).length, 0)
  assert.equal(sequencer.tick(10.049).length, 0)
  assert.equal(sequencer.tick(10.12).length, 2)
  closeTo(sequencer.stats.dt, 0.071)
  closeTo(sequencer.stats.pending, 0.02)
  const bytes = sequencer.tick(10.17)[0]
  assert.equal(bytes.byteLength, 12)
  assert.equal('timestamp' in decodeInput(bytes), false)
  assert.throws(() => sequencer.tick(10.1), /monotonic/)
  assert.throws(() => sequencer.tick(Number.NaN), /elapsed/)
  sequencer.close()
})

test('a held jump emits one rising edge and can edge again only after release', () => {
  let buttons = INPUT_BUTTONS.JUMP | INPUT_BUTTONS.ASCEND
  const sequencer = createInputSequencer({read: () => ({...neutralIntent(), buttons})})
  sequencer.tick(0)
  const first = decodeInput(sequencer.tick(0.05)[0])
  const held = decodeInput(sequencer.tick(0.1)[0])
  assert.equal(first.buttons & INPUT_BUTTONS.JUMP, INPUT_BUTTONS.JUMP)
  assert.equal(held.buttons & INPUT_BUTTONS.JUMP, 0)
  assert.equal(held.buttons & INPUT_BUTTONS.ASCEND, INPUT_BUTTONS.ASCEND)
  buttons = 0
  sequencer.tick(0.15)
  buttons = INPUT_BUTTONS.JUMP | INPUT_BUTTONS.ASCEND
  const second = decodeInput(sequencer.tick(0.2)[0])
  assert.equal(second.buttons & INPUT_BUTTONS.JUMP, INPUT_BUTTONS.JUMP)
  sequencer.close()
})

test('sequence wraps at 65535 and invalid or forged frames consume no sequence', () => {
  let intent = neutralIntent()
  const sequencer = createInputSequencer({initialSeq: 65535, read: () => intent})
  sequencer.tick(0)
  intent = {...neutralIntent(), position: {x: 9, y: 8, z: 7}}
  assert.throws(() => sequencer.tick(0.05), /world-state field is not input: position/)
  assert.equal(sequencer.seq, 65535)
  intent = neutralIntent()
  assert.equal(decodeInput(sequencer.tick(0.05)[0]).seq, 65535)
  assert.equal(sequencer.seq, 0)
  assert.equal(decodeInput(sequencer.tick(0.1)[0]).seq, 0)
  assert.equal(sequencer.seq, 1)

  intent = {
    ...neutralIntent(),
    vehicle: {steer: 0, throttle: 0, brake: 0, flags: 0, x: 100},
  }
  assert.throws(() => sequencer.tick(0.15), /world-state field is not input: x/)
  assert.equal(sequencer.seq, 1)
  sequencer.close()
})

test('idle time never silently resets a session; only explicit resync resets sequence', () => {
  const sequencer = createInputSequencer({initialSeq: 9, read: neutralIntent})
  sequencer.tick(0)
  assert.equal(decodeInput(sequencer.tick(0.05)[0]).seq, 9)
  const afterIdle = sequencer.tick(2.05)
  assert.equal(afterIdle.length, 40)
  assert.equal(decodeInput(afterIdle[0]).seq, 10)
  assert.equal(decodeInput(afterIdle.at(-1)).seq, 49)
  assert.equal(sequencer.seq, 50)
  assert.equal(sequencer.stats.resets, 0)

  assert.equal(sequencer.reset(65535), true)
  assert.equal(sequencer.seq, 65535)
  assert.equal(sequencer.stats.resets, 1)
  sequencer.tick(3)
  assert.equal(decodeInput(sequencer.tick(3.05)[0]).seq, 65535)
  sequencer.close()
})

test('vehicle packets use the actual 19-byte encoding', () => {
  const sequencer = createInputSequencer({
    read: () => ({
      ...neutralIntent(),
      vehicle: {steer: -1, throttle: 0.5, brake: 0, flags: 3},
    }),
  })
  sequencer.tick(0)
  const bytes = sequencer.tick(0.05)[0]
  assert.equal(bytes.byteLength, 19)
  const decoded = decodeInput(bytes)
  assert.equal(decoded.vehicle.steer, -1)
  closeTo(decoded.vehicle.throttle, 0.5, 1 / 255)
  assert.equal(decoded.vehicle.flags, 3)
  sequencer.close()
})

test('close and disconnect are idempotent and stop reads and packets', () => {
  let reads = 0
  const sequencer = createInputSequencer({
    read: () => {
      reads++
      return neutralIntent()
    },
  })
  sequencer.tick(0)
  assert.equal(sequencer.close(), true)
  assert.equal(sequencer.close(), false)
  assert.equal(sequencer.disconnect(), false)
  assert.deepEqual(sequencer.tick(0.05), [])
  assert.equal(reads, 0)
  assert.equal(sequencer.reset(), false)
  assert.equal(sequencer.closed, true)
})
