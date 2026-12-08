// 运营面板「世界 › 时间与天气」：全服时辰、各区县此刻的真实天气（联机玩家看到的就是它）、
// 以及时辰/天气核对拒绝入账的记录（拒绝码 WORLD_*，核对规则在私有仓库）。
// GET admin/world → {weather: WorldWeatherPayload, rejects: {day, recent: [...]}}

const send = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {'content-type': 'application/json', 'cache-control': 'no-store'},
  })

/** 最近的 WORLD_* 拒绝记录；表或 detail 列不存在时返回空（经济系统没启用、042 迁移没跑）。 */
export async function worldRejects(pool, {limit = 30} = {}) {
  const dayAgo = Date.now() - 86_400_000
  try {
    const hasDetail =
      (
        await pool.query(
          `SELECT 1 FROM information_schema.columns WHERE table_name='player_ledger_rejects' AND column_name='detail'`,
        )
      ).rows.length > 0
    const [{rows: count}, {rows}] = await Promise.all([
      pool.query(
        `SELECT count(*)::int AS n, count(DISTINCT user_id)::int AS users FROM player_ledger_rejects WHERE code LIKE 'WORLD\\_%' AND server_at >= $1`,
        [dayAgo],
      ),
      pool.query(
        `SELECT r.code, r.ref_id, r.delta, r.client_at, r.server_at, ${hasDetail ? 'r.detail' : 'NULL AS detail'}, u.uid, u.nickname
        FROM player_ledger_rejects r LEFT JOIN users u ON u.id = r.user_id
        WHERE r.code LIKE 'WORLD\\_%' ORDER BY r.server_at DESC, r.id DESC LIMIT $1`,
        [limit],
      ),
    ])
    return {
      day: count[0]?.n ?? 0,
      users: count[0]?.users ?? 0,
      recent: rows.map(row => ({
        code: row.code,
        refId: row.ref_id,
        delta: Number(row.delta),
        clientAt: row.client_at == null ? null : Number(row.client_at),
        serverAt: Number(row.server_at),
        detail: row.detail ?? null,
        uid: row.uid == null ? null : Number(row.uid),
        nickname: row.nickname ?? null,
      })),
    }
  } catch (error) {
    if (error?.code !== '42P01') console.warn('[world-admin] 拒绝记录查询失败', error?.message ?? error)
    return {day: 0, users: 0, recent: []}
  }
}

export function worldAdmin(pool, worldWeather) {
  return async request => {
    if (request.method !== 'GET') return send({error: 'method'}, 405)
    const [weather, rejects] = await Promise.all([worldWeather.snapshot(), worldRejects(pool)])
    return send({weather, rejects})
  }
}
