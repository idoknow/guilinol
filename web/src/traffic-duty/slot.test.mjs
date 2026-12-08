import assert from 'node:assert/strict'
import test from 'node:test'
import {createDutyConnection} from './slot.ts'

test('断线不自行下岗，只有服务端确认岗位丢失才触发回调', async () => {
  const sent = []
  const slot = createDutyConnection(
    packet => sent.push(packet),
    () => true,
  )
  let losses = 0
  const claim = slot.claim(() => losses++)
  const state = {now: 1000, until: 0, held: true, result: 'status'}
  slot.receive({...state, result: 'granted', seq: sent[0].seq})
  assert.equal(await claim, '')
  slot.interrupted()
  slot.receive(state)
  assert.equal(losses, 0)
  slot.interrupted()
  assert.equal(losses, 0)
  slot.receive({...state, held: false, until: 1801000})
  slot.receive({...state, held: false, until: 1801000})
  assert.equal(losses, 1)
  assert.equal(slot.remaining(), 1800)
})

test('断线中止未获回执的申请，重连时归还未使用的岗位', async () => {
  const sent = []
  const slot = createDutyConnection(
    packet => sent.push(packet),
    () => true,
  )
  const claim = slot.claim(() => assert.fail('尚未开始值班'))
  slot.interrupted()
  assert.equal(await claim, '联机已断开')
  slot.receive({now: 1000, until: 0, held: true, result: 'status'})
  assert.equal(sent.at(-1).op, 'leave')
})
