// 摆摊钱箱记账与结算单测（docs/stall.md「结算」）：入账和扣钱箱同一次写盘、写盘失败两边都不动、重试只入一次账、
// 记账写不进返回 false、换摊没结完的钱不丢。纯 Node：内存 localStorage + 真实钱包命令。
import assert from 'node:assert/strict'
import {beforeEach, test} from 'node:test'

class MemoryStorage {
  map = new Map()
  get length() {
    return this.map.size
  }
  clear() {
    this.map.clear()
  }
  getItem(k) {
    return this.map.has(k) ? this.map.get(k) : null
  }
  key(i) {
    return [...this.map.keys()][i] ?? null
  }
  removeItem(k) {
    this.map.delete(k)
  }
  setItem(k, v) {
    this.map.set(k, String(v))
  }
}
const mem = new MemoryStorage()
Object.defineProperty(globalThis, 'localStorage', {value: mem, configurable: true})

const saveMod = await import('../../game/save.ts')
const commerce = await import('../../game/commerce.ts')
const {boxOf, recordSale, settleBox} = await import('./money.ts')
const {currentStall} = await import('../rental/wallet.ts')

const ref = kind => `stall_${kind}`
const T0 = Date.UTC(2026, 11, 13, 4, 0, 0)
const money = () => saveMod.getActiveSaveSnapshot().money
const settles = () =>
  saveMod.getActiveSaveSnapshot().economy.txHistoryRing.filter(t => t.refId.startsWith('mission_errand:stall_'))
/** 模拟存储写满：期间所有写盘都失败。 */
const failWrites = fn => {
  mem.setItem = () => {
    throw new Error('QuotaExceededError')
  }
  try {
    return fn()
  } finally {
    delete mem.setItem
  }
}

beforeEach(() => {
  mem.clear()
  saveMod.setSaveStorageForTest(mem)
  saveMod.resetSaveForTesting(1000)
})

test('结算：入账和扣钱箱一起写上，累计出账跟着走', () => {
  assert.equal(recordSale('suanye', 120, 5, T0), true)
  assert.equal(recordSale('suanye', 80, 4, T0 + 1000), true)
  assert.deepEqual(settleBox(ref, T0 + 60_000), {code: 'OK', amount: 200})
  assert.equal(money(), 1200)
  const s = currentStall()
  assert.deepEqual([s.pending, s.pendingKind, s.boxIn, s.boxOut], [0, '', 200, 200])
  assert.equal(settles().length, 1)
  assert.equal(settleBox(ref, T0 + 120_000).code, 'EMPTY')
})

test('结算写盘失败：钱包和钱箱都不动；之后再卖一单，重结只入一次账', () => {
  recordSale('suanye', 300, 5, T0)
  assert.equal(failWrites(() => settleBox(ref, T0 + 60_000)).code, 'FAILED')
  assert.equal(money(), 1000)
  assert.equal(currentStall().pending, 300)
  recordSale('suanye', 50, 5, T0 + 61_000)
  assert.deepEqual(settleBox(ref, T0 + 62_000), {code: 'OK', amount: 350})
  assert.equal(money(), 1350)
  assert.equal(currentStall().pending, 0)
  assert.equal(settles().length, 1)
})

test('旧版本入账后没扣上钱箱：同一幂等键只补扣钱箱，不再入账', () => {
  recordSale('suanye', 300, 5, T0)
  const r = commerce.creditReward({
    source: 'mission_errand',
    refId: 'stall_suanye',
    amount: 300,
    idempotencyKey: `stall:suanye:box:0:${T0}:300`,
  })
  assert.equal(r.code, 'OK')
  assert.equal(money(), 1300)
  assert.equal(settleBox(ref, T0 + 60_000).code, 'OK')
  assert.equal(money(), 1300)
  assert.equal(currentStall().pending, 0)
  assert.equal(currentStall().boxOut, 300)
})

test('记账写不进：返回 false，钱箱、单数都不动', () => {
  assert.equal(
    failWrites(() => recordSale('suanye', 90, 5, T0)),
    false,
  )
  const s = currentStall()
  assert.deepEqual([s.pending, s.served, s.boxIn], [0, 0, 0])
})

test('换摊没结完：新收的钱并进钱箱、按原摊种结，不丢', () => {
  recordSale('luosifen', 100, 5, T0)
  recordSale('suanye', 40, 5, T0 + 1000)
  assert.deepEqual(boxOf(), {pending: 140, kind: 'luosifen'})
  assert.deepEqual(settleBox(ref, T0 + 60_000), {code: 'OK', amount: 140})
  assert.equal(settles()[0].refId, 'mission_errand:stall_luosifen')
})

test('今天到顶：剩下的钱作废，也记进累计出账', () => {
  recordSale('suanye', 900, 5, T0)
  const s0 = saveMod.getActiveSaveSnapshot()
  const next = saveMod.cloneSave(s0)
  next.stall = {...currentStall(), paidDay: Math.floor((T0 + 8 * 3_600_000) / 86_400_000), paidToday: 5_800}
  saveMod.persistSaveSync(next)
  assert.deepEqual(settleBox(ref, T0 + 60_000), {code: 'CAPPED', amount: 200})
  const s = currentStall()
  assert.deepEqual([s.pending, s.boxIn, s.boxOut], [0, 900, 900])
})
