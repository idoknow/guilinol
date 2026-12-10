// IDOK-934 服务端权威经济：钱包、金额流水、结算、后台查流水与冲正。规则见 lib/economy.ts、docs/economy.md。
import {randomUUID} from 'node:crypto'
import {readdirSync, readFileSync} from 'node:fs'
import {
  ECONOMY_MAX_MONEY, MISSION_SOURCES, REWARD_RULES, isDebugRef, judgeTx, openingBalance, rewardRuleFor, shanghaiDay, splitRef,
} from '../lib/economy.ts'

/** 任务表：读 web/src/missions/*.json（镜像里要带上这个目录）。读不到返回空表。 */
export function loadMissions(dir = new URL('../web/src/missions/', import.meta.url)) {
  const missions = new Map()
  try {
    for (const name of readdirSync(dir)) if (name.endsWith('.json')) {
      const m = JSON.parse(readFileSync(new URL(name, dir), 'utf8'))
      if (typeof m?.id === 'string') missions.set(m.id, m)
    }
  } catch {}
  return missions
}

const sec = ms => Math.floor(ms / 1000)
const lockUser = (client, user) => client.query('SELECT pg_advisory_xact_lock(934, hashtext($1))', [user])

/**
 * 读钱包（行锁）。没有就按云存档余额（或起始资金）建一行并记一笔期初。须在事务里、已持有用户锁时调用。
 * `player_wallets.guest_merged` 列是 IDOK-934 游客合并留下的，IDOK-1117 起不再读写（见 docs/economy.md）。
 */
export async function ensureWallet(client, user, now) {
  const row = (await client.query('SELECT balance FROM player_wallets WHERE user_id=$1 FOR UPDATE', [user])).rows[0]
  if (row) return {balance: Number(row.balance)}
  const save = (await client.query('SELECT payload_json FROM player_saves WHERE user_id=$1', [user])).rows[0]
  let payload = null
  try { payload = save ? JSON.parse(save.payload_json) : null } catch {}
  const balance = openingBalance(payload)
  await client.query('INSERT INTO player_wallets(user_id, balance, updated_at) VALUES($1,$2,$3)', [user, balance, sec(now)])
  await client.query(`INSERT INTO player_ledger_txns(tx_id,user_id,idempotency_key,kind,delta,balance_after,ref_id,created_at,source,server_at,note)
    VALUES($1,$2,'opening','opening',$3,$3,$4,$5,'opening',$6,$7) ON CONFLICT DO NOTHING`,
  ['opening:' + user, user, balance, save ? 'opening:cloud_save' : 'opening:start', sec(now), now, save ? '由云存档余额导入' : '起始资金'])
  return {balance}
}

/** 记一笔流水并更新钱包。`delta` 已裁定。 */
async function post(client, user, {key, kind, delta, refId, clientAt = null, actor = null, reversalOf = null, note = ''}, balance, now) {
  const after = balance + delta
  const txId = 's:' + randomUUID()
  await client.query(`INSERT INTO player_ledger_txns(tx_id,user_id,idempotency_key,kind,delta,balance_after,ref_id,created_at,source,client_at,server_at,actor_id,reversal_of,note)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
  [txId, user, key, kind, delta, after, refId, sec(now), splitRef(refId).source, clientAt, now, actor, reversalOf, note])
  await client.query('UPDATE player_wallets SET balance=$2, updated_at=$3 WHERE user_id=$1', [user, after, sec(now)])
  return {txId, balance: after}
}

/**
 * 在调用方的事务里扣款（直升机票等服务端发起的扣费）。余额不够返回 null。
 * `key` 是幂等键；已经扣过直接返回当前余额。
 */
export async function walletCharge(client, user, cost, {key, kind = 'purchase', refId, now = Date.now()}) {
  await lockUser(client, user)
  const wallet = await ensureWallet(client, user, now)
  if ((await client.query('SELECT 1 FROM player_ledger_txns WHERE user_id=$1 AND idempotency_key=$2', [user, key])).rowCount) return wallet.balance
  if (wallet.balance < cost) return null
  return (await post(client, user, {key, kind, delta: -cost, refId}, wallet.balance, now)).balance
}

/** 成就奖励这一笔领的是哪些成就：客户端带的 `evidence.ids`，或单领时 refId 里的 id；旧版一键领取（`batch:<n>` 不带 id）返回 null。 */
function achievementIds(tx) {
  const {rest} = splitRef(tx.refId)
  const ids = tx.evidence?.ids
  if (rest.startsWith('batch:')) return ids ?? null
  if (ids && (ids.length !== 1 || ids[0] !== rest)) return []
  return [rest]
}

/**
 * 在调用方的事务里退还一笔服务端扣费（直升机票分配了座位但没登机等），按原扣费金额全额退回，记 `refund`。
 * `chargeKey` 是原扣费的幂等键，`key` 是退款的幂等键；原扣费不存在、金额为 0 或已经退过返回 null。
 */
export async function walletRefund(client, user, {key, chargeKey, now = Date.now(), note = ''}) {
  await lockUser(client, user)
  const charge = (await client.query('SELECT delta, ref_id FROM player_ledger_txns WHERE user_id=$1 AND idempotency_key=$2', [user, chargeKey])).rows[0]
  if (!charge || Number(charge.delta) >= 0) return null
  if ((await client.query('SELECT 1 FROM player_ledger_txns WHERE user_id=$1 AND idempotency_key=$2', [user, key])).rowCount) return null
  const wallet = await ensureWallet(client, user, now)
  const amount = Math.min(-Number(charge.delta), ECONOMY_MAX_MONEY - wallet.balance)
  return (await post(client, user, {key, kind: 'refund', delta: amount, refId: charge.ref_id, note}, wallet.balance, now)).balance
}

/**
 * `catalog`（server/economy-catalog.mjs `economyCatalog`）：商品目录价、成就奖励、观景点表，缺省时不做这些核对。
 */
/**
 * `guards`：额外的入账核对（私有仓库通过 server/economy-guards.mjs 提供，规则不进公开仓库）。
 * 每个 guard 收到 `{user, tx, now, client}`，返回 `null` 放行，或 `{code}` 拒绝这一笔（照常记进 player_ledger_rejects）。
 * guard 自己抛错按放行处理：核对出故障不能把正常玩家的钱卡住。
 */
export function economyStore(pool, {missions = loadMissions(), rules, clock = Date.now, allowDebug = false, catalog = null, guards = [], rejectDetail = false} = {}) {
  async function inTx(user, run) {
    const client = await pool.connect()
    try {
      await client.query('BEGIN')
      await lockUser(client, user)
      const result = await run(client)
      await client.query('COMMIT')
      return result
    } catch (error) { await client.query('ROLLBACK'); throw error } finally { client.release() }
  }
  const one = async (client, sql, args) => (await client.query(sql, args)).rows[0]

  async function context(client, user, tx, now, balance) {
    const {source, rest} = splitRef(tx.refId)
    const ctx = {now, balance, rules, allowDebug}
    if (tx.kind === 'refund') {
      const r = await one(client, `SELECT coalesce(sum(-delta) FILTER (WHERE kind IN ('purchase','service')),0) AS paid,
        coalesce(sum(delta) FILTER (WHERE kind='refund'),0) AS refunded FROM player_ledger_txns WHERE user_id=$1 AND ref_id=$2`, [user, tx.refId])
      ctx.refundable = Number(r.paid) - Number(r.refunded)
      return ctx
    }
    if (tx.kind === 'purchase' && catalog) {
      const price = catalog.priceOf(tx.refId)
      if (price !== undefined) ctx.listPrice = price
    }
    if (tx.kind !== 'reward') return ctx
    if (source === 'spot_bounty' && catalog) {
      const known = catalog.spotKnown(rest)
      if (known !== undefined) ctx.spotKnown = known
    }
    // 本地验收服务端（allowDebug）放行的造钱引用不按成就目录核对。
    if (source === 'achievement' && catalog?.hasAchievements && !(allowDebug && isDebugRef(tx.refId))) {
      const ids = achievementIds(tx)
      if (ids) {
        const rewards = ids.map(id => catalog.achievementReward(id))
        const valid = ids.length > 0 && new Set(ids).size === ids.length && rewards.every(r => Number.isSafeInteger(r))
        // 已领过的：单领的 refId 是 achievement:<id>，一键领取的 id 记在这笔流水的 note 里（ids:a,b,c）。被冲正的不算。
        const {rows} = await client.query(`SELECT ref_id, note FROM player_ledger_txns t WHERE user_id=$1 AND kind='reward' AND source='achievement'
          AND NOT EXISTS (SELECT 1 FROM player_ledger_txns r WHERE r.reversal_of=t.tx_id)`, [user])
        const claimed = new Set()
        for (const row of rows) {
          const one = splitRef(row.ref_id).rest
          if (!one.startsWith('batch:')) claimed.add(one)
          if (row.note?.startsWith('ids:')) for (const id of row.note.slice(4).split(',')) claimed.add(id)
        }
        ctx.achievement = {reward: valid ? rewards.reduce((a, b) => a + b, 0) : null, claimed: ids.some(id => claimed.has(id))}
      }
    }
    if (MISSION_SOURCES.includes(source) && missions.has(rest)) {
      ctx.mission = missions.get(rest)
      ctx.firstClearClaimed = !!(await one(client, `SELECT 1 FROM player_ledger_txns WHERE user_id=$1 AND ref_id=$2 AND reversal_of IS NULL
        AND tx_id NOT IN (SELECT reversal_of FROM player_ledger_txns WHERE user_id=$1 AND reversal_of IS NOT NULL) LIMIT 1`, [user, 'mission_first_clear:' + rest]))
      const last = await one(client, `SELECT max(server_at) AS at FROM player_ledger_txns WHERE user_id=$1 AND kind='reward' AND ref_id = ANY($2)`,
        [user, MISSION_SOURCES.map(s => s + ':' + rest)])
      ctx.lastAt = last.at == null ? null : Number(last.at)
      return ctx
    }
    const rule = rewardRuleFor(tx.refId, rules)
    if (!rule) return ctx
    // 每天上限按命中的规则键累计：命中 `来源:引用` 就只算这个引用，命中 `来源` 就算整个来源。
    const ruleKey = (rules ?? REWARD_RULES)[`${source}:${rest}`] ? `${source}:${rest}` : null
    const dayStart = shanghaiDay(now) * 86_400_000 - 8 * 3_600_000
    const day = await one(client, `SELECT coalesce(sum(delta),0) AS total FROM player_ledger_txns
      WHERE user_id=$1 AND kind='reward' AND server_at >= $2 AND ${ruleKey ? 'ref_id=$3' : 'source=$3'}`, [user, dayStart, ruleKey ?? source])
    ctx.dayTotal = Number(day.total)
    const last = await one(client, `SELECT max(server_at) AS at, count(*) AS n FROM player_ledger_txns WHERE user_id=$1 AND kind='reward' AND ref_id=$2`, [user, tx.refId])
    ctx.lastAt = last.at == null ? null : Number(last.at)
    ctx.claimedBefore = Number(last.n) > 0
    return ctx
  }

  /** 结算一批客户端交易。返回权威余额和逐笔结果：ok（已入账）、replay（同一幂等键早已处理）、rejected（附原因）。 */
  async function settle(user, txs) {
    return inTx(user, async client => {
      const now = clock()
      let {balance} = await ensureWallet(client, user, now)
      // 期初之前记的账已经算进期初余额（导入时的云存档余额），再交上来按已处理返回，不重复入账。
      // 典型情况：另一台设备上线前的账本随云存档拉到新设备，新设备把它当成未结算提交。
      const opened = Number((await one(client, "SELECT server_at FROM player_ledger_txns WHERE user_id=$1 AND kind='opening'", [user]))?.server_at ?? 0)
      const results = []
      for (const tx of txs) {
        if (tx.at < opened) { results.push({key: tx.key, status: 'replay', delta: 0}); continue }
        const done = await one(client, 'SELECT delta FROM player_ledger_txns WHERE user_id=$1 AND idempotency_key=$2', [user, tx.key])
        if (done) { results.push({key: tx.key, status: 'replay', delta: Number(done.delta)}); continue }
        let verdict = judgeTx(tx, await context(client, user, tx, now, balance))
        if (verdict.ok) {
          for (const guard of guards) {
            const hit = await Promise.resolve(guard({user, tx, now, client})).catch(error => {
              console.warn('[economy] guard 出错，按放行处理', error?.message ?? error)
              return null
            })
            if (hit?.code) { verdict = {ok: false, code: String(hit.code), detail: hit.detail ?? null}; break }
          }
        }
        if (!verdict.ok) {
          if (rejectDetail && verdict.detail)
            await client.query(`INSERT INTO player_ledger_rejects(user_id,idempotency_key,kind,delta,ref_id,code,client_at,server_at,detail) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
              [user, tx.key, tx.kind, tx.delta, tx.refId, verdict.code, tx.at, now, JSON.stringify(verdict.detail)])
          else
            await client.query(`INSERT INTO player_ledger_rejects(user_id,idempotency_key,kind,delta,ref_id,code,client_at,server_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,
              [user, tx.key, tx.kind, tx.delta, tx.refId, verdict.code, tx.at, now])
          results.push({key: tx.key, status: 'rejected', code: verdict.code, delta: 0})
          continue
        }
        // 实际入账为 0（罚款时余额已为 0、余额已到上限）也记一行，占住幂等键，同一笔不能再被裁定一次。
        const ids = tx.kind === 'reward' && splitRef(tx.refId).source === 'achievement' ? tx.evidence?.ids : null
        balance = (await post(client, user, {key: tx.key, kind: tx.kind, delta: verdict.delta, refId: tx.refId, clientAt: tx.at, note: ids ? `ids:${ids.join(',')}` : ''}, balance, now)).balance
        results.push({key: tx.key, status: 'ok', delta: verdict.delta})
      }
      return {balance, results}
    })
  }

  async function wallet(user) {
    return inTx(user, async client => ensureWallet(client, user, clock()))
  }

  /** 后台：按账号 id 或 uid 查钱包、流水（新到旧，`before` 传上一页最后一笔的 seq）和被拒绝的提交。 */
  async function ledger(query, {limit = 200, before = null} = {}) {
    const q = String(query ?? '').trim()
    if (!q) return null
    // 纯数字按 UID，其次按账号 id，最后按昵称（不分大小写，完全相同）；同名多个时返回候选让管理员按 UID 选（IDOK-1130）
    let target = (await pool.query(/^\d{1,12}$/.test(q) ? 'SELECT id, uid, nickname FROM users WHERE uid=$1' : 'SELECT id, uid, nickname FROM users WHERE id=$1', [q])).rows[0]
    if (!target) {
      const named = (await pool.query('SELECT id, uid, nickname FROM users WHERE lower(nickname)=lower($1) ORDER BY uid LIMIT 11', [q])).rows
      if (named.length > 1) return {ambiguous: named.map(r => ({id: r.id, uid: Number(r.uid), nickname: r.nickname}))}
      target = named[0]
    }
    if (!target) return null
    const n = Math.max(1, Math.min(500, Number(limit) || 200))
    const [w, rows, rejects] = await Promise.all([
      pool.query('SELECT balance, updated_at FROM player_wallets WHERE user_id=$1', [target.id]),
      pool.query(`SELECT seq, tx_id, idempotency_key, kind, source, delta, balance_after, ref_id, client_at, coalesce(server_at, created_at::bigint*1000) AS server_at, actor_id, reversal_of, note,
        EXISTS (SELECT 1 FROM player_ledger_txns r WHERE r.reversal_of=t.tx_id) AS reversed
        FROM player_ledger_txns t WHERE user_id=$1 AND ($2::bigint IS NULL OR seq < $2) ORDER BY seq DESC LIMIT $3`, [target.id, before, n]),
      pool.query('SELECT idempotency_key, kind, delta, ref_id, code, client_at, server_at FROM player_ledger_rejects WHERE user_id=$1 ORDER BY server_at DESC LIMIT 100', [target.id]),
    ])
    const wr = w.rows[0]
    return {
      user: {id: target.id, uid: Number(target.uid), nickname: target.nickname},
      wallet: wr ? {balance: Number(wr.balance), updatedAt: Number(wr.updated_at) * 1000} : null,
      txs: rows.rows.map(r => ({seq: Number(r.seq), txId: r.tx_id, key: r.idempotency_key, kind: r.kind, source: r.source, delta: Number(r.delta), balanceAfter: Number(r.balance_after), refId: r.ref_id,
        clientAt: r.client_at == null ? null : Number(r.client_at), serverAt: Number(r.server_at), actor: r.actor_id, reversalOf: r.reversal_of, reversed: r.reversed, note: r.note})),
      rejects: rejects.rows.map(r => ({key: r.idempotency_key, kind: r.kind, delta: Number(r.delta), refId: r.ref_id, code: r.code, clientAt: r.client_at == null ? null : Number(r.client_at), serverAt: Number(r.server_at)})),
    }
  }

  /** 后台冲正：反向记一笔，余额不够时扣到 0。每笔只能冲正一次，冲正记录本身不能再冲正。 */
  async function reverse(actor, txId, note) {
    const row = (await pool.query('SELECT user_id, delta, kind FROM player_ledger_txns WHERE tx_id=$1', [txId])).rows[0]
    if (!row) return {code: 'NOT_FOUND'}
    if (row.kind === 'reversal') return {code: 'IS_REVERSAL'}
    return inTx(row.user_id, async client => {
      const now = clock()
      if ((await client.query('SELECT 1 FROM player_ledger_txns WHERE reversal_of=$1', [txId])).rowCount) return {code: 'ALREADY_REVERSED'}
      const w = await ensureWallet(client, row.user_id, now)
      const delta = Math.max(-w.balance, Math.min(ECONOMY_MAX_MONEY - w.balance, -Number(row.delta)))
      const {txId: id, balance} = await post(client, row.user_id, {key: 'reversal:' + txId, kind: 'reversal', delta, refId: 'reversal:' + txId.replace(/[^\w.:-]/g, '_').slice(0, 100),
        actor, reversalOf: txId, note: String(note ?? '').slice(0, 200)}, w.balance, now)
      return {code: 'OK', txId: id, delta, balance}
    })
  }

  /** 后台调整：直接加减余额（补偿、纠错），必须写原因。 */
  async function adjust(actor, user, delta, note) {
    if (!Number.isSafeInteger(delta) || delta === 0 || Math.abs(delta) > ECONOMY_MAX_MONEY) return {code: 'INVALID_AMOUNT'}
    const reason = String(note ?? '').trim().slice(0, 200)
    if (!reason) return {code: 'NOTE_REQUIRED'}
    if (!(await pool.query('SELECT 1 FROM users WHERE id=$1', [user])).rowCount) return {code: 'NOT_FOUND'}
    return inTx(user, async client => {
      const now = clock()
      const w = await ensureWallet(client, user, now)
      const real = Math.max(-w.balance, Math.min(ECONOMY_MAX_MONEY - w.balance, delta))
      const {txId, balance} = await post(client, user, {key: 'adjust:' + randomUUID(), kind: 'adjust', delta: real, refId: 'adjust:admin', actor, note: reason}, w.balance, now)
      return {code: 'OK', txId, delta: real, balance}
    })
  }

  return {settle, wallet, ledger, reverse, adjust, missions}
}

/** 启动时检查表和任务表是否就绪；没就绪返回 null，服务按旧逻辑运行（云存档余额仍由客户端提交）。 */
export async function createEconomy(pool, options = {}) {
  const missions = options.missions ?? loadMissions()
  if (!missions.size) { console.error('economy disabled: web/src/missions not found'); return null }
  try {
    const {rows} = await pool.query("SELECT to_regclass('player_wallets') IS NOT NULL AND to_regclass('player_ledger_rejects') IS NOT NULL AS ok")
    if (!rows[0]?.ok) { console.error('economy disabled: run deploy/postgres/040-economy.sql'); return null }
  } catch (error) { console.error('economy disabled: database not reachable', error.code ?? error.message); return null }
  // 042 迁移加的 detail 列：没有就照常拒绝，只是不记细节。
  const rejectDetail = await pool.query(`SELECT 1 FROM information_schema.columns WHERE table_name='player_ledger_rejects' AND column_name='detail'`)
    .then(r => r.rows.length > 0).catch(() => false)
  return economyStore(pool, {...options, missions, rejectDetail})
}
