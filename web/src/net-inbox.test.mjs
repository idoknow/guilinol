import assert from 'node:assert/strict'
import test from 'node:test'
import {orderedInbox} from './net-inbox.ts'

const flush = () => new Promise(resolve => setImmediate(resolve))
test('welcome barriers preserve order and original arrival times', async () => {
  const seen = []
  let release
  const inbox = orderedInbox(
    ({data}, at) => {
      seen.push([data, at])
      if (data === 'welcome')
        return new Promise(resolve => {
          release = resolve
        })
    },
    () => assert.fail(),
  )
  const frames = ['welcome', 'join', 'welcome', 'pos', 'leave']
  for (const [i, data] of frames.entries()) inbox.push({data}, i)
  assert.equal(seen.length, 1)
  release()
  await flush()
  assert.equal(seen.length, 3)
  release()
  await flush()
  assert.deepEqual(
    seen,
    frames.map((s, i) => [s, i]),
  )
})
for (const mode of ['count', 'bytes', 'close'])
  test(`discard backlog once: ${mode}`, async () => {
    let seen = 0,
      overflow = 0
    const inbox = orderedInbox(
      () => {
        seen++
        return Promise.resolve()
      },
      () => overflow++,
    )
    inbox.push({data: 'welcome'})
    if (mode === 'close') inbox.close()
    const data = mode === 'bytes' ? new ArrayBuffer(8192) : 'pos'
    for (let i = 0; i < 1500; i++) inbox.push({data})
    await flush()
    assert.equal(seen, 1)
    assert.equal(overflow, mode === 'close' ? 0 : 1)
  })
