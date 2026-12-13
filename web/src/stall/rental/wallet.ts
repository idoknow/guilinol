/**
 * 三轮车租赁的钱（docs/tricycle-rental.md）：租车扣「租金 + 押金」两笔 service、按时还车退押金（refund），
 * 超时 / 丢车没收（不动钱，只改租约状态）。扣款、退款和租约状态在同一次存档写盘里完成，写盘失败余额不动。
 * 流水 refId：租金 `trike_rent:<租约号>`、押金 `trike_deposit:<租约号>`；退款同押金 refId，服务端按同 refId 已扣未退核额度
 * （lib/economy.ts `CLIENT_REFUND_SOURCES`）。
 */
import {commitWalletBalance} from '../../game/commerce'
import {cloneSave, getActiveSaveSnapshot, type LedgerTxRecord, type LocalSaveV1, persistSaveSync} from '../../game/save'
import {emit} from '../../game/state'
import {readStall, type StallSave, type TrikeLease} from '../save-block'
import {canRefund, leaseId, newLease, TRIKE_DEPOSIT, TRIKE_RENT} from './lease'

const RING = 64
let seq = 0

function txId(at: number): string {
  seq = (seq + 1) % 100_000
  return `trike_tx_${at}_${String(seq).padStart(5, '0')}`
}

function push(save: LocalSaveV1, tx: LedgerTxRecord): void {
  save.economy.txHistoryRing = [...save.economy.txHistoryRing, tx].slice(-RING)
}

const hasKey = (save: Readonly<LocalSaveV1>, key: string) =>
  save.economy.txHistoryRing.some(tx => tx.idempotencyKey === key)

export function currentStall(): StallSave {
  return readStall(getActiveSaveSnapshot().stall)
}

export type RentCode = 'OK' | 'HAS_LEASE' | 'INSUFFICIENT_FUNDS' | 'PERSIST_FAILED'

/** 租车：余额够「租金 + 押金」才扣；已有进行中的租约不重复租。 */
export function rentTrike(now = Date.now(), rand = Math.random() /* rng:id */): {code: RentCode; lease?: TrikeLease} {
  const base = getActiveSaveSnapshot()
  const block = readStall(base.stall)
  if (block.lease?.state === 'active') return {code: 'HAS_LEASE', lease: block.lease}
  const total = TRIKE_RENT + TRIKE_DEPOSIT
  if (base.money < total) return {code: 'INSUFFICIENT_FUNDS'}
  const lease = newLease(leaseId(now, rand), now)
  const next = cloneSave(base)
  const afterRent = base.money - TRIKE_RENT
  const afterDeposit = afterRent - TRIKE_DEPOSIT
  push(next, {
    txId: txId(now),
    idempotencyKey: `trike:${lease.id}:rent`,
    kind: 'service',
    delta: -TRIKE_RENT,
    balanceAfter: afterRent,
    refId: `trike_rent:${lease.id}`,
    at: now,
  })
  push(next, {
    txId: txId(now),
    idempotencyKey: `trike:${lease.id}:deposit`,
    kind: 'service',
    delta: -TRIKE_DEPOSIT,
    balanceAfter: afterDeposit,
    refId: `trike_deposit:${lease.id}`,
    at: now,
  })
  next.money = afterDeposit
  next.stall = {...block, lease, leases: block.leases + 1}
  next.updatedAt = now
  if (!persistSaveSync(next)) return {code: 'PERSIST_FAILED'}
  commitWalletBalance(afterDeposit)
  emit({type: 'money:change', delta: -total, balance: afterDeposit, reason: 'trike_rent', txId: `trike:${lease.id}`})
  return {code: 'OK', lease}
}

export type ReturnCode = 'OK' | 'NO_LEASE' | 'LATE' | 'PERSIST_FAILED'

/** 还车：没过宽限退全额押金（refund），过了宽限按没收处理。 */
export function returnTrike(now = Date.now()): {code: ReturnCode; refunded: number} {
  const base = getActiveSaveSnapshot()
  const block = readStall(base.stall)
  const lease = block.lease
  if (lease?.state !== 'active') return {code: 'NO_LEASE', refunded: 0}
  if (!canRefund(lease, now))
    return forfeitTrike(now).code === 'OK' ? {code: 'LATE', refunded: 0} : {code: 'PERSIST_FAILED', refunded: 0}
  const key = `trike:${lease.id}:refund`
  const next = cloneSave(base)
  const refund = hasKey(base, key) ? 0 : lease.deposit
  const after = base.money + refund
  if (refund)
    push(next, {
      txId: txId(now),
      idempotencyKey: key,
      kind: 'refund',
      delta: refund,
      balanceAfter: after,
      refId: `trike_deposit:${lease.id}`,
      at: now,
    })
  next.money = after
  next.stall = {...block, lease: {...lease, state: 'returned', endAt: now}}
  next.updatedAt = now
  if (!persistSaveSync(next)) return {code: 'PERSIST_FAILED', refunded: 0}
  if (refund) {
    commitWalletBalance(after)
    emit({type: 'money:change', delta: refund, balance: after, reason: 'trike_deposit_refund', txId: key})
  }
  return {code: 'OK', refunded: refund}
}

/** 没收押金（超时没还 / 车丢了）：钱已在租车时扣走，这里只把租约标成没收。 */
export function forfeitTrike(now = Date.now()): {code: 'OK' | 'NO_LEASE' | 'PERSIST_FAILED'} {
  const base = getActiveSaveSnapshot()
  const block = readStall(base.stall)
  const lease = block.lease
  if (lease?.state !== 'active') return {code: 'NO_LEASE'}
  const next = cloneSave(base)
  next.stall = {...block, lease: {...lease, state: 'forfeited', endAt: now}, forfeits: block.forfeits + 1}
  next.updatedAt = now
  return {code: persistSaveSync(next) ? 'OK' : 'PERSIST_FAILED'}
}

/** 改存档里的摆摊块（口碑、钱箱、单数）：返回是否写盘成功。 */
export function patchStall(fn: (block: StallSave) => StallSave, now = Date.now()): boolean {
  const next = cloneSave(getActiveSaveSnapshot())
  next.stall = fn(readStall(next.stall))
  next.updatedAt = now
  return persistSaveSync(next)
}
