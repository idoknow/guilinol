// IDOK-1149：walker.hold 按来源加锁（web/src/walk/hold-locks.ts）。
import assert from 'node:assert/strict'
import test from 'node:test'
import {createHoldLocks} from '../web/src/walk/hold-locks.ts'

test('closing the camera bag does not release the photo-mode lock', () => {
  const holds = createHoldLocks()
  holds.set('photo', true)
  holds.set('rack', true)
  holds.set('rack', false)
  assert.equal(holds.on, true)
  holds.set('photo', false)
  assert.equal(holds.on, false)
})

test('leaving walk mode clears UI locks so the player is not frozen on return', () => {
  const holds = createHoldLocks()
  holds.set('cards', true)
  holds.set('shop', true)
  holds.set('repair', true)
  holds.set('indoor', true)
  holds.clearTransient()
  assert.equal(holds.has('cards') || holds.has('shop') || holds.has('repair'), false)
  assert.equal(holds.on, true, 'the indoor scene still owns its lock')
  holds.set('indoor', false)
  assert.equal(holds.on, false)
})

test('releasing twice or releasing an unknown source is harmless', () => {
  const holds = createHoldLocks()
  holds.set('drone', false)
  holds.set('drone', true)
  holds.set('drone', true)
  holds.set('drone', false)
  assert.equal(holds.on, false)
})
