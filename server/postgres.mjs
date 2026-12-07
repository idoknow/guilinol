import pg from 'pg'

pg.types.setTypeParser(20, Number)

function compile(sql, changes) {
  let index = 0
  return sql.replaceAll('?', () => `$${++index}`)
    .replaceAll('changes()', String(changes))
    .replaceAll('instr(lower(', 'strpos(lower(')
    .replace('max(admin_read_id,', 'greatest(admin_read_id,')
}

export function measuredConnections(pool,metrics) {
  async function connect() {
    const before=performance.now()
    const client=await pool.connect()
    metrics.wait(performance.now()-before)
    return {
      async query(sql,args) {
        const start=performance.now()
        try{return await client.query(sql,args)}finally{metrics.query(performance.now()-start)}
      },
      release:error=>client.release(error)
    }
  }
  return {connect,async query(sql,args){
    const client=await connect()
    try{return await client.query(sql,args)}finally{client.release()}
  }}
}

// 只改一行、条件只看这一行本身的单条写（会话续期、限流计数、迷雾/落点的 CAS upsert）：
// PostgreSQL 的行锁加 READ COMMITTED 下的重检已经让它和 D1 串行批次结果一致，不必抢全局锁。
// 只放行这几张没有跨表不变量的表；带子查询、CTE 或 changes() 的语句一律仍走全局锁。
const ROW_LOCAL_TABLES = new Set(['sessions', 'rate_limits', 'walk_fog', 'walk_spot'])
export function isRowLocalWrite(sql) {
  const stripped = sql.trimStart().replace(/'(?:''|[^'])*'/g, "''")
  const match = /^(?:INSERT\s+INTO|UPDATE|DELETE\s+FROM)\s+([A-Za-z_]+)\b/i.exec(stripped)
  if (!match || !ROW_LOCAL_TABLES.has(match[1].toLowerCase())) return false
  return !/\b(?:SELECT|WITH)\b|changes\s*\(/i.test(stripped.slice(match[0].length))
}

/** 回滚失败（连接已断）时把连接交还连接池销毁，别把坏连接放回池里给下一个请求。 */
async function rollback(client, error) {
  try { await client.query('ROLLBACK') } catch { return error }
  return undefined
}

export function isReadOnlySql(sql) {
  const head = sql.trimStart()
  if (!/^(?:SELECT|WITH)\b/i.test(head)) return false
  // 去掉单引号字符串再检查是否含 DML/DDL、行锁或序列写，防止 WITH ... UPDATE/DELETE/INSERT 或 FOR UPDATE 被误判只读
  const stripped = head.replace(/'(?:''|[^'])*'/g, "''")
  if (/\b(?:INSERT|UPDATE|DELETE|ALTER|DROP|CREATE|TRUNCATE|MERGE)\b/i.test(stripped)) return false
  if (/\bFOR\s+(?:NO\s+KEY\s+UPDATE|UPDATE|KEY\s+SHARE|SHARE)\b/i.test(stripped)) return false
  if (/\b(?:nextval|setval)\s*\(/i.test(stripped)) return false
  return true
}

export function database(pool) {
  async function runSingle({sql, args}) {
    const result = await pool.query(compile(sql, 0), args)
    for (const row of result.rows) delete row.rowid
    return {results: result.rows, meta: {changes: result.rowCount}}
  }
  async function batch(statements) {
    // 纯只读语句绝不抢全局排他锁 907071，也不必额外发 BEGIN/COMMIT 往返；
    // 含任何写语句的批次继续走串行事务锁，保持与 D1 原子批次完全一致的语义。
    if (statements.length && statements.every(stmt => isReadOnlySql(stmt.sql))) {
      if (statements.length === 1) return [await runSingle(statements[0])]
      return Promise.all(statements.map(runSingle))
    }
    if (statements.length === 1 && isRowLocalWrite(statements[0].sql)) return [await runSingle(statements[0])]
    const client=await pool.connect()
    let broken
    try {
      await client.query('BEGIN')
      await client.query('SELECT pg_advisory_xact_lock(907071)')
      let changes = 0
      const results = []
      for (const {sql, args} of statements) {
        const result = await client.query(compile(sql, changes), args)
        if (result.command !== 'SELECT') changes = result.rowCount
        for (const row of result.rows) delete row.rowid
        results.push({results: result.rows, meta: {changes: result.rowCount}})
      }
      await client.query('COMMIT')
      return results
    } catch (error) {
      broken = await rollback(client, error)
      throw error
    } finally {client.release(broken)}
  }
  function prepare(sql, args = []) {
    return {sql, args, bind: (...values) => prepare(sql, values),
      async run() {return (await batch([this]))[0]},
      async all() {return this.run()},
      async first(column) {const row = (await this.run()).results[0]; return (column ? row?.[column] : row) ?? null}}
  }
  return {prepare, batch}
}
