/**
 * 摆摊的钱（docs/stall.md「结算」）：开摊进货扣本钱（service，refId `stall_stock:<id>`）；收的钱先进钱箱（存档 stall.pending），
 * 收摊或每 3 分钟按 `mission_errand:stall_<id>` 结进主钱包（服务端按 lib/economy.ts REWARD_RULES 裁定）。
 * 钱箱、口碑、单数都在存档 stall 块里，刷新页面不丢。结算时入账和扣钱箱是同一次写盘；幂等键带钱箱累计出账数，
 * 写盘失败重试、另一台设备拿同一个旧钱箱再结，都只入一次账。
 */
import {commitWalletBalance, creditReward} from '../../game/commerce'
import {cloneSave, getActiveSaveSnapshot, persistSaveSync} from '../../game/save'
import {emit} from '../../game/state'
import type {StallKindMeta} from '../contract'
import {currentStall, patchStall} from '../rental/wallet'
import {readStall, type StallSave} from '../save-block'
import {beijingDay, REP_START, repAfter, SETTLE, settleAmount} from './flow'

let seq = 0

export type StockCode = 'OK' | 'FREE' | 'INSUFFICIENT_FUNDS' | 'PERSIST_FAILED'

/** 开摊进货：扣 `meta.stock.cost`。没登记进货的摊种直接放行。 */
export function buyStock(meta: StallKindMeta, now = Date.now()): {code: StockCode; balance: number} {
  const base = getActiveSaveSnapshot()
  const cost = meta.stock?.cost ?? 0
  if (cost <= 0) return {code: 'FREE', balance: base.money}
  if (base.money < cost) return {code: 'INSUFFICIENT_FUNDS', balance: base.money}
  seq = (seq + 1) % 100_000
  const key = `stall:${meta.id}:stock:${now}:${seq}`
  const after = base.money - cost
  const next = cloneSave(base)
  next.economy.txHistoryRing = [
    ...next.economy.txHistoryRing,
    {
      txId: `stall_tx_${now}_${String(seq).padStart(5, '0')}`,
      idempotencyKey: key,
      kind: 'service' as const,
      delta: -cost,
      balanceAfter: after,
      refId: `stall_stock:${meta.id}`,
      at: now,
    },
  ].slice(-64)
  next.money = after
  next.updatedAt = now
  if (!persistSaveSync(next)) return {code: 'PERSIST_FAILED', balance: base.money}
  commitWalletBalance(after)
  emit({type: 'money:change', delta: -cost, balance: after, reason: 'stall_stock', txId: key})
  return {code: 'OK', balance: after}
}

/** 摊种当前口碑 0–1。 */
export function repOf(kindId: string): number {
  const v = currentStall().rep[kindId]
  return v == null ? REP_START : v / 1000
}

/** 钱箱里的钱。 */
export function boxOf(): {pending: number; kind: string} {
  const s = currentStall()
  return {pending: s.pending, kind: s.pendingKind}
}

/**
 * 记一单：钱进钱箱、口碑按星级挪、单数 +1，一次写盘；返回是否写上（没写上调用方别算交付）。
 * 钱箱里压着别的摊种的钱（换摊没结完）时新收的钱一起放进去，按钱箱原来的摊种结（三摊结算规则相同），钱不丢。
 */
export function recordSale(kindId: string, cash: number, stars: number | 'walkout', now = Date.now()): boolean {
  return patchStall(s => {
    const rep = repAfter(s.rep[kindId] == null ? REP_START : s.rep[kindId] / 1000, stars)
    const add = stars === 'walkout' ? 0 : Math.max(0, Math.round(cash))
    return {
      ...s,
      rep: {...s.rep, [kindId]: Math.round(rep * 1000)},
      served: s.served + (stars === 'walkout' ? 0 : 1),
      pending: s.pending + add,
      pendingKind: s.pendingKind || (add > 0 ? kindId : ''),
      boxIn: s.boxIn + add,
      boxAt: add > 0 ? now : s.boxAt,
    }
  }, now)
}

export type SettleCode = 'OK' | 'EMPTY' | 'WAIT' | 'CAPPED' | 'FAILED'

/**
 * 结钱箱：能结多少结多少（间隔没到返回 WAIT，下一轮再结）。`capped`：今天到顶了，剩下的钱箱清空作废。
 * `settleRef` 不带来源前缀（`stall_<id>`）。
 */
export function settleBox(settleRef: (kindId: string) => string, now = Date.now()): {code: SettleCode; amount: number} {
  const s = currentStall()
  if (s.pending <= 0 || !s.pendingKind) return {code: 'EMPTY', amount: 0}
  const {amount, capped} = settleAmount(s, now)
  const day = beijingDay(now)
  if (amount <= 0) {
    if (capped || (s.paidDay === day && s.paidToday >= SETTLE.maxPerDay)) {
      patchStall(b => ({...b, pending: 0, pendingKind: '', boxOut: b.boxIn, boxAt: now}), now)
      return {code: 'CAPPED', amount: 0}
    }
    return {code: 'WAIT', amount: 0}
  }
  // 扣钱箱：结掉 amount；今天到顶时剩下的一并作废
  const drain = (b: StallSave): StallSave => {
    const out = capped ? b.pending : Math.min(b.pending, amount)
    const left = b.pending - out
    return {
      ...b,
      pending: left,
      pendingKind: left > 0 ? b.pendingKind : '',
      boxOut: b.boxOut + out,
      boxAt: now,
      paidAt: now,
      paidDay: day,
      paidToday: (b.paidDay === day ? b.paidToday : 0) + amount,
    }
  }
  const res = creditReward({
    source: 'mission_errand',
    refId: settleRef(s.pendingKind),
    amount,
    idempotencyKey: `stall:${s.pendingKind}:box:${s.boxOut}:${s.boxAt}:${amount}`,
    patchSave: next => {
      next.stall = drain(readStall(next.stall))
    },
  })
  if (res.code === 'IDEMPOTENT_REPLAY') {
    // 这笔早就入过账（旧版本入账和扣钱箱分两次写盘，中途断过）：只补扣钱箱
    if (!patchStall(drain, now)) return {code: 'FAILED', amount: 0}
  } else if (!res.ok) return {code: 'FAILED', amount: 0}
  return {code: capped ? 'CAPPED' : 'OK', amount: res.credited || amount}
}
