// 管理后台「经济与流水」全服统计（IDOK-1130）：存量（此刻的钱包）、区间流动（创造 / 销毁）、按来源拆分、
// 余额分布、最近被拒绝的提交，以及全服实时流水。只读，账本表很小（每天千笔级），按需直接聚合。
//
// 口径（docs/economy.md「全服统计」）：
// - 创造：delta > 0 且不是期初导入（kind='opening'）。后台发放（adjust / admin_grant / 冲正加回）单列 admin，也计入创造。
// - 销毁：delta < 0 的绝对值（购买、服务、罚款、后台扣减、冲正扣回）。
// - 期初：040 迁移时按云存档导入的余额，单列 opening，不算创造。
// - 分类：source 为空的旧行（如直升机扣费）用 ref_id 冒号前的部分。

const TIME = 'coalesce(t.server_at, t.created_at::bigint*1000)'
const CAT = "coalesce(nullif(t.source,''), nullif(split_part(t.ref_id,':',1),''), t.kind)"
const ADMIN_KINDS = "('adjust','admin_grant','reversal')"
/** 余额分档（元）。上界不含。 */
export const BALANCE_BUCKETS = [[0, 1], [1, 100], [100, 500], [500, 2000], [2000, 10000], [10000, 100000], [100000, 1000000], [1000000, null]]

const num = v => v == null ? 0 : Number(v)

export function economyStats(pool) {
  /**
   * @param {{from:number,to:number,bucket:number,tz:number}} q 毫秒时间窗；bucket 为分桶毫秒；tz 为客户端时区偏移（分钟，东八区=480），按天分桶时对齐本地零点。
   */
  async function overview({from, to, bucket, tz = 0}) {
    const off = tz * 60000
    const range = [from, to]
    const cases = BALANCE_BUCKETS.map(([lo, hi], i) => `WHEN balance >= ${lo}${hi == null ? '' : ` AND balance < ${hi}`} THEN ${i}`).join(' ')
    const [stock, top, dist, flow, series, sources, rejects, recentRejects] = await Promise.all([
      pool.query(`SELECT count(*) AS wallets, count(*) FILTER (WHERE balance > 0) AS holders, coalesce(sum(balance),0) AS total, coalesce(max(balance),0) AS max,
        percentile_cont(array[0.5,0.9,0.99]) WITHIN GROUP (ORDER BY balance) AS p
        FROM player_wallets`),
      pool.query(`SELECT w.user_id, w.balance, w.updated_at, u.uid, u.nickname FROM player_wallets w JOIN users u ON u.id=w.user_id ORDER BY w.balance DESC, w.user_id LIMIT 10`),
      pool.query(`SELECT CASE ${cases} END AS b, count(*) AS n, sum(balance) AS sum FROM player_wallets GROUP BY 1 ORDER BY 1`),
      pool.query(`SELECT
          coalesce(sum(delta) FILTER (WHERE delta > 0 AND kind <> 'opening'),0) AS created,
          coalesce(sum(delta) FILTER (WHERE delta > 0 AND kind IN ${ADMIN_KINDS}),0) AS admin_created,
          coalesce(-sum(delta) FILTER (WHERE delta < 0),0) AS destroyed,
          coalesce(-sum(delta) FILTER (WHERE delta < 0 AND kind IN ${ADMIN_KINDS}),0) AS admin_destroyed,
          coalesce(sum(delta) FILTER (WHERE kind = 'opening'),0) AS opening,
          count(*) FILTER (WHERE kind <> 'opening') AS txs,
          count(DISTINCT user_id) FILTER (WHERE kind <> 'opening') AS users,
          count(DISTINCT user_id) FILTER (WHERE delta > 0 AND kind <> 'opening') AS earners,
          count(DISTINCT user_id) FILTER (WHERE delta < 0) AS spenders
        FROM player_ledger_txns t WHERE ${TIME} >= $1 AND ${TIME} < $2`, range),
      pool.query(`SELECT floor((${TIME} + $3) / $4::float8)::bigint * $4 - $3 AS t,
          coalesce(sum(delta) FILTER (WHERE delta > 0 AND kind <> 'opening'),0) AS created,
          coalesce(-sum(delta) FILTER (WHERE delta < 0),0) AS destroyed,
          coalesce(sum(delta) FILTER (WHERE kind = 'opening'),0) AS opening,
          count(*) FILTER (WHERE kind <> 'opening') AS n,
          count(DISTINCT user_id) FILTER (WHERE kind <> 'opening') AS users
        FROM player_ledger_txns t WHERE ${TIME} >= $1 AND ${TIME} < $2 GROUP BY 1 ORDER BY 1`, [...range, off, bucket]),
      pool.query(`SELECT ${CAT} AS cat, kind, sign(delta)::int AS dir, count(*) AS n, count(DISTINCT user_id) AS users, sum(delta) AS sum
        FROM player_ledger_txns t WHERE ${TIME} >= $1 AND ${TIME} < $2 AND kind <> 'opening' AND delta <> 0 GROUP BY 1,2,3`, range),
      pool.query(`SELECT code, count(*) AS n, count(DISTINCT user_id) AS users, coalesce(sum(delta),0) AS sum FROM player_ledger_rejects
        WHERE server_at >= $1 AND server_at < $2 GROUP BY 1 ORDER BY 2 DESC`, range),
      pool.query(`SELECT r.kind, r.delta, r.ref_id, r.code, r.server_at, u.id, u.uid, u.nickname FROM player_ledger_rejects r JOIN users u ON u.id=r.user_id
        ORDER BY r.server_at DESC LIMIT 20`),
    ])
    const s = stock.rows[0], p = s.p ?? [0, 0, 0]
    const wallets = num(s.wallets), total = num(s.total)
    // 最富 1% 持有占比（至少 1 人）
    const k = Math.max(1, Math.ceil(wallets * 0.01))
    const topShare = wallets ? num((await pool.query('SELECT coalesce(sum(balance),0) AS s FROM (SELECT balance FROM player_wallets ORDER BY balance DESC LIMIT $1) x', [k])).rows[0].s) : 0
    const f = flow.rows[0]
    const byBucket = new Map(dist.rows.map(r => [Number(r.b), r]))
    // 期初导入集中在迁移那一刻，归到「期初」而不是创造；按来源合并（同一来源可能有多个 kind）
    const merge = dir => {
      const m = new Map()
      for (const r of sources.rows.filter(r => r.dir === dir)) {
        const admin = ['adjust', 'admin_grant', 'reversal'].includes(r.kind)
        const key = admin ? r.kind : r.cat
        const cur = m.get(key) ?? {cat: key, kinds: [], n: 0, users: 0, amount: 0, admin}
        cur.kinds.push(r.kind); cur.n += num(r.n); cur.users = Math.max(cur.users, num(r.users)); cur.amount += Math.abs(num(r.sum))
        m.set(key, cur)
      }
      return [...m.values()].sort((a, b) => b.amount - a.amount)
    }
    return {
      at: Date.now(),
      stock: {wallets, holders: num(s.holders), total, max: num(s.max), median: num(p[0]), p90: num(p[1]), p99: num(p[2]),
        top1pct: {players: k, amount: topShare}},
      top: top.rows.map(r => ({id: r.user_id, uid: Number(r.uid), nickname: r.nickname, balance: num(r.balance), updatedAt: num(r.updated_at) * 1000})),
      distribution: BALANCE_BUCKETS.map(([lo, hi], i) => ({lo, hi, players: num(byBucket.get(i)?.n), amount: num(byBucket.get(i)?.sum)})),
      flow: {created: num(f.created), adminCreated: num(f.admin_created), destroyed: num(f.destroyed), adminDestroyed: num(f.admin_destroyed),
        opening: num(f.opening), txs: num(f.txs), users: num(f.users), earners: num(f.earners), spenders: num(f.spenders)},
      series: series.rows.map(r => ({t: num(r.t), created: num(r.created), destroyed: num(r.destroyed), opening: num(r.opening), n: num(r.n), users: num(r.users)})),
      sources: {created: merge(1), destroyed: merge(-1)},
      rejects: rejects.rows.map(r => ({code: r.code, n: num(r.n), users: num(r.users), amount: num(r.sum)})),
      recentRejects: recentRejects.rows.map(r => ({kind: r.kind, delta: num(r.delta), refId: r.ref_id, code: r.code, at: num(r.server_at),
        user: {id: r.id, uid: Number(r.uid), nickname: r.nickname}})),
    }
  }

  /** 全服实时流水：新到旧。after 传上次拿到的最大 seq，只返回之后的新流水（轮询用）；不传时返回最近 limit 笔。 */
  async function feed({after = null, limit = 60} = {}) {
    const n = Math.max(1, Math.min(200, Number(limit) || 60))
    const {rows} = await pool.query(`SELECT t.seq, t.tx_id, t.kind, t.source, t.delta, t.balance_after, t.ref_id, ${TIME} AS at, t.actor_id, t.reversal_of, t.note,
        u.id, u.uid, u.nickname
      FROM player_ledger_txns t JOIN users u ON u.id=t.user_id
      WHERE t.kind <> 'opening' AND ($1::bigint IS NULL OR t.seq > $1) ORDER BY t.seq DESC LIMIT $2`, [after, n])
    return {
      at: Date.now(),
      txs: rows.map(r => ({seq: num(r.seq), txId: r.tx_id, kind: r.kind, source: r.source, delta: num(r.delta), balanceAfter: num(r.balance_after), refId: r.ref_id,
        at: num(r.at), actor: r.actor_id, reversalOf: r.reversal_of, note: r.note, user: {id: r.id, uid: Number(r.uid), nickname: r.nickname}})),
    }
  }

  return {overview, feed}
}
