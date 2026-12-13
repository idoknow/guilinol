/**
 * IDOK-934 客户端结算：把本地账本（存档 `economy.txHistoryRing`）里还没交给服务端的交易提交到
 * `POST /api/economy/settle`。本地照常先记账保证手感；服务端裁定后，下一次拉云存档时余额以服务端钱包为准，
 * 被拒绝的交易随之从余额里消失。规则见 lib/economy.ts、docs/economy.md。
 *
 * 只在登录后由 cloud-session 调用。没有游客账户，本地存档里的钱和物品不会入账（IDOK-1117 删除了游客合并）。
 */
import {SETTLE_BATCH_MAX, gapReadyCount, parseSettleBatch, rewardRuleFor, settleSafeId, type SettleEvidence, type SettleTx} from '../../../lib/economy'
import {SAVE_STORAGE_KEY} from './save'

const ACK_PREFIX = 'glol.economy.acked.'
const EVIDENCE_KEY = 'glol.economy.evidence'
/** IDOK-934 游客合并留下的本地键，IDOK-1117 起只用于清理旧数据。 */
export const LEGACY_GUEST_MERGE_KEY = 'glol.economy.guest'
const ACK_LIMIT = 512
const EVIDENCE_LIMIT = 64
/** 本机上次提交各 refId 奖励的时间（按最短间隔排队用，见 `gapReadyCount`）。 */
const sentAt = new Map<string, number>()

type RingTx = {idempotencyKey: string; kind: SettleTx['kind']; delta: number; refId: string; at: number}

const readJson = <T>(key: string, fallback: T): T => {
  try {
    const raw = localStorage.getItem(key)
    return raw === null ? fallback : (JSON.parse(raw) as T)
  } catch {
    return fallback
  }
}

/** 任务奖励的证据（开始、结束时间），在记账时登记，提交时一起带上。 */
export function noteSettleEvidence(key: string, evidence: SettleEvidence): void {
  if (typeof localStorage === 'undefined') return
  const map = readJson<Record<string, SettleEvidence>>(EVIDENCE_KEY, {})
  map[key] = evidence
  const keys = Object.keys(map)
  for (const old of keys.slice(0, Math.max(0, keys.length - EVIDENCE_LIMIT))) delete map[old]
  try { localStorage.setItem(EVIDENCE_KEY, JSON.stringify(map)) } catch {}
}

function ringOf(): RingTx[] {
  const save = readJson<{economy?: {txHistoryRing?: RingTx[]}} | null>(SAVE_STORAGE_KEY, null)
  const ring = save?.economy?.txHistoryRing
  return Array.isArray(ring) ? ring : []
}

/**
 * 单笔能否被服务端解析（格式不对的整批会被拒，所以本地先筛掉并直接标记为已处理）。
 * key / refId 先换成 settle 接受的字符：共享车扣款的 key 带车位坐标里的逗号，以前会被整笔丢掉、余额随后被服务端钱包盖回去。
 */
function toSettle(tx: RingTx, evidence: Record<string, SettleEvidence>): SettleTx | null {
  const ev = evidence[tx.idempotencyKey]
  const key = typeof tx.idempotencyKey === 'string' ? settleSafeId(tx.idempotencyKey, 160) : tx.idempotencyKey
  const refId = typeof tx.refId === 'string' ? settleSafeId(tx.refId, 120) : tx.refId
  const candidate = {key, kind: tx.kind, delta: tx.delta, refId, at: tx.at, ...(ev ? {evidence: ev} : {})}
  const parsed = parseSettleBatch({txs: [candidate]})
  if (!parsed.ok) console.warn('[economy] 本地交易格式不对，不提交', tx.idempotencyKey, parsed.reason)
  return parsed.ok ? parsed.txs[0] : null
}

export type SettleOutcome = 'disabled' | 'baseline' | 'settled' | 'idle' | 'failed' | 'transient'

/** 服务端拒绝的一笔（`glol:economy-rejected` 事件的 `detail.rejected`）。 */
export interface RejectedTx {
  key: string
  refId: string
  code: string
  evidence?: SettleEvidence
}
/** 服务端裁定后被拒绝的交易事件：成就引擎据此撤回「已领取」标记，让玩家可以重领（IDOK-1147）。 */
export const ECONOMY_REJECTED_EVENT = 'glol:economy-rejected'

type SettleResult = {key?: unknown; status?: unknown; code?: unknown}
const resultsOf = (body: unknown): SettleResult[] => {
  const results = (body as {results?: unknown} | null)?.results
  return Array.isArray(results) ? (results as SettleResult[]) : []
}

/**
 * 有最短间隔规则的奖励被判「太快」(TOO_SOON) 不算定局：不标已处理、不当拒绝上报，过了间隔下一轮再交
 * （离线攒了两次摆摊结算、一批交上去时第二笔会撞上；以前照样标已处理，这笔钱随后被服务端余额盖掉）。
 */
function tooSoonKeys(batch: SettleTx[], body: unknown): Set<string> {
  const byKey = new Map(batch.map(tx => [tx.key, tx]))
  const keys = new Set<string>()
  for (const r of resultsOf(body)) {
    const tx = typeof r?.key === 'string' ? byKey.get(r.key) : undefined
    if (tx && r.status === 'rejected' && r.code === 'TOO_SOON' && rewardRuleFor(tx.refId)?.minGapMs) keys.add(tx.key)
  }
  return keys
}

function reportRejected(batch: SettleTx[], body: unknown, later: Set<string>): void {
  if (typeof window === 'undefined') return
  const byKey = new Map(batch.map(tx => [tx.key, tx]))
  const rejected: RejectedTx[] = []
  for (const r of resultsOf(body)) {
    const tx = typeof r?.key === 'string' ? byKey.get(r.key) : undefined
    if (!tx || r.status !== 'rejected' || later.has(tx.key)) continue
    rejected.push({key: tx.key, refId: tx.refId, code: String(r.code ?? ''), ...(tx.evidence ? {evidence: tx.evidence} : {})})
  }
  if (rejected.length) window.dispatchEvent(new CustomEvent(ECONOMY_REJECTED_EVENT, {detail: {rejected}}))
}

/**
 * 提交未结算的交易。第一次在这台设备上为某账号运行时，只把现有账本记为基线：
 * 这些交易要么已体现在云存档余额里，要么是登录前的本地记录，都不再提交。
 */
export async function settleEconomy(owner: string, headers: Record<string, string>, signal: AbortSignal): Promise<SettleOutcome> {
  const ackKey = ACK_PREFIX + owner
  const stored = readJson<string[] | null>(ackKey, null)
  const ring = ringOf()
  const post = (path: string, body: unknown) => fetch(path, {method: 'POST', headers: {...headers, 'Content-Type': 'application/json'}, body: JSON.stringify(body), signal})
  if (!stored) {
    localStorage.setItem(ackKey, JSON.stringify(ring.map(tx => tx.idempotencyKey).slice(-ACK_LIMIT)))
    return 'baseline'
  }
  const acked = new Set(stored)
  const evidence = readJson<Record<string, SettleEvidence>>(EVIDENCE_KEY, {})
  const pending: SettleTx[] = []
  // 提交用的 key 可能被 settleSafeId 改过；已处理标记仍记本地账本里的原 key
  const ringKeyOf = new Map<string, string>()
  for (const tx of [...ring].sort((a, b) => a.at - b.at)) {
    if (acked.has(tx.idempotencyKey)) continue
    const settle = toSettle(tx, evidence)
    if (settle && !ringKeyOf.has(settle.key)) {
      pending.push(settle)
      ringKeyOf.set(settle.key, tx.idempotencyKey)
    } else acked.add(tx.idempotencyKey)
  }
  // 同一来源的奖励按最短间隔排队：没到间隔的那笔和它后面的留到下一轮（不提交、不标已处理）
  pending.length = gapReadyCount(pending, sentAt, Date.now())
  let outcome: SettleOutcome = pending.length ? 'settled' : 'idle'
  for (let i = 0; i < pending.length; i += SETTLE_BATCH_MAX) {
    const batch = pending.slice(i, i + SETTLE_BATCH_MAX)
    const res = await post('/api/economy/settle', {txs: batch})
    if (res.status === 503) { outcome = 'disabled'; break }
    // 瞬时失败（5xx/429）与服务端永久拒绝（其余 4xx）分开：前者跳过本轮对账稍后重试，后者照常对账、不永久阻塞同步。
    if (!res.ok) { outcome = res.status >= 500 || res.status === 429 ? 'transient' : 'failed'; break }
    const body = await res.json().catch(() => null)
    const later = tooSoonKeys(batch, body)
    for (const tx of batch) if (!later.has(tx.key)) acked.add(ringKeyOf.get(tx.key) ?? tx.key)
    reportRejected(batch, body, later)
  }
  localStorage.setItem(ackKey, JSON.stringify([...acked].slice(-ACK_LIMIT)))
  return outcome
}
