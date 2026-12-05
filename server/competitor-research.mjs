// 友商调研服务（IDOK-988）：定时拉取南宁 Online 实时人数接口（GET /v1/population），
// 持久化分钟级采样与小时汇总，并为管理后台提供实时状态、历史曲线与手动检测接口。

export const DEFAULT_COMPETITOR = Object.freeze({
  id: 'nanningol',
  name: '南宁 Online',
  siteUrl: 'https://nanningol.com/',
  endpoint: 'https://nanningol.com/v1/population',
})

export const VALID_RANGES = Object.freeze({
  '1h': { span: '1 hour', grain: 'minute', bucketMs: 60_000 },
  '6h': { span: '6 hours', grain: 'minute', bucketMs: 60_000 },
  '24h': { span: '24 hours', grain: 'minute', bucketMs: 60_000 },
  '7d': { span: '7 days', grain: 'hour', bucketMs: 3_600_000 },
  '30d': { span: '30 days', grain: 'hour', bucketMs: 3_600_000 },
  '90d': { span: '90 days', grain: 'hour', bucketMs: 3_600_000 },
})

const ADVISORY_LOCK_KEY = 2239880
const schemaReady = new WeakMap()

const json = (value, status = 200) =>
  Response.json(value, { status, headers: { 'cache-control': 'no-store' } })

function nonNegInt(value) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return null
  return Math.round(value)
}

/**
 * 解析南宁 Online /v1/population 响应：
 * 典型载荷：{"maxPlayers":3000,"online":73,"solo":95}
 */
export function parsePopulationPayload(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null
  const online = nonNegInt(payload.online)
  if (online === null) return null
  const rawSolo = payload.solo === undefined || payload.solo === null ? 0 : nonNegInt(payload.solo)
  if (rawSolo === null) return null
  const maxPlayers = payload.maxPlayers === undefined || payload.maxPlayers === null
    ? null
    : nonNegInt(payload.maxPlayers)
  return {
    online,
    solo: rawSolo,
    total: online + rawSolo,
    maxPlayers,
  }
}

export async function fetchNanningPopulation({
  endpoint = DEFAULT_COMPETITOR.endpoint,
  fetchImpl = globalThis.fetch,
  timeoutMs = 5000,
} = {}) {
  const started = performance.now()
  const fetchedAt = new Date().toISOString()
  let statusCode = null
  try {
    const response = await fetchImpl(endpoint, {
      method: 'GET',
      cache: 'no-store',
      headers: {
        accept: 'application/json',
        'user-agent': 'guilinol-competitor-monitor/1.0',
      },
      signal: AbortSignal.timeout(timeoutMs),
    })
    statusCode = response.status
    const latencyMs = Math.max(0, Math.round(performance.now() - started))
    if (!response.ok) {
      return {
        ok: false,
        online: null,
        solo: null,
        total: null,
        maxPlayers: null,
        latencyMs,
        statusCode,
        fetchedAt,
        error: `上游接口返回 HTTP ${response.status}`,
      }
    }
    const raw = await response.json().catch(() => null)
    const parsed = parsePopulationPayload(raw)
    if (!parsed) {
      return {
        ok: false,
        online: null,
        solo: null,
        total: null,
        maxPlayers: null,
        latencyMs,
        statusCode,
        fetchedAt,
        error: '上游接口返回格式无效',
      }
    }
    return {
      ok: true,
      ...parsed,
      latencyMs,
      statusCode,
      fetchedAt,
      error: null,
    }
  } catch (error) {
    const latencyMs = Math.max(0, Math.round(performance.now() - started))
    const timeout = error?.name === 'TimeoutError' || error?.name === 'AbortError'
    return {
      ok: false,
      online: null,
      solo: null,
      total: null,
      maxPlayers: null,
      latencyMs,
      statusCode,
      fetchedAt,
      error: timeout ? '请求友商接口超时' : `请求友商接口失败：${error?.code ?? error?.message ?? '网络错误'}`,
    }
  }
}

export async function ensureCompetitorSchema(db) {
  if (!db || typeof db !== 'object') return
  let job = schemaReady.get(db)
  if (!job) {
    job = (async () => {
      const statements = [
        `CREATE TABLE IF NOT EXISTS competitor_population_minute (
          competitor text NOT NULL,
          ts timestamptz NOT NULL,
          online integer NOT NULL,
          solo integer NOT NULL DEFAULT 0,
          total integer NOT NULL,
          max_players integer,
          latency_ms integer,
          PRIMARY KEY (competitor, ts)
        )`,
        'CREATE INDEX IF NOT EXISTS competitor_population_minute_ts ON competitor_population_minute (competitor, ts DESC)',
        `CREATE TABLE IF NOT EXISTS competitor_population_hour (
          competitor text NOT NULL,
          ts timestamptz NOT NULL,
          online real NOT NULL,
          solo real NOT NULL DEFAULT 0,
          total real NOT NULL,
          peak_total integer NOT NULL,
          peak_online integer NOT NULL,
          peak_solo integer NOT NULL DEFAULT 0,
          peak_at timestamptz NOT NULL,
          samples integer NOT NULL DEFAULT 1,
          PRIMARY KEY (competitor, ts)
        )`,
        'CREATE INDEX IF NOT EXISTS competitor_population_hour_ts ON competitor_population_hour (competitor, ts DESC)',
      ]
      for (const sql of statements) await db.query(sql)
    })().catch((error) => {
      schemaReady.delete(db)
      throw error
    })
    schemaReady.set(db, job)
  }
  await job
}

export async function recordCompetitorSample(
  pool,
  sample,
  at = new Date(),
  { competitorId = DEFAULT_COMPETITOR.id, upsert = false } = {},
) {
  if (!sample?.ok || !Number.isFinite(sample.online)) return { stored: false }
  await ensureCompetitorSchema(pool)
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const { rows: [lock] } = await client.query('SELECT pg_try_advisory_xact_lock($1) AS locked', [ADVISORY_LOCK_KEY])
    if (!lock?.locked) {
      await client.query('ROLLBACK')
      return { stored: false, skipped: 'locked' }
    }
    const conflictClause = upsert
      ? `ON CONFLICT (competitor, ts) DO UPDATE SET
          online = EXCLUDED.online,
          solo = EXCLUDED.solo,
          total = EXCLUDED.total,
          max_players = EXCLUDED.max_players,
          latency_ms = EXCLUDED.latency_ms`
      : 'ON CONFLICT (competitor, ts) DO NOTHING'
    await client.query(
      `INSERT INTO competitor_population_minute(competitor, ts, online, solo, total, max_players, latency_ms)
       VALUES ($1, date_trunc('minute', $2::timestamptz), $3, $4, $5, $6, $7)
       ${conflictClause}`,
      [
        competitorId,
        at,
        sample.online,
        sample.solo ?? 0,
        sample.total ?? (sample.online + (sample.solo ?? 0)),
        sample.maxPlayers ?? null,
        sample.latencyMs ?? null,
      ],
    )
    await client.query(
      `INSERT INTO competitor_population_hour(
         competitor, ts, online, solo, total, peak_total, peak_online, peak_solo, peak_at, samples
       )
       SELECT
         competitor,
         date_trunc('hour', ts) AS hour_ts,
         avg(online)::real,
         avg(solo)::real,
         avg(total)::real,
         max(total)::integer,
         max(online)::integer,
         max(solo)::integer,
         (array_agg(ts ORDER BY total DESC, online DESC, ts ASC))[1],
         count(*)::integer
       FROM competitor_population_minute
       WHERE competitor = $1 AND ts >= date_trunc('hour', $2::timestamptz)
       GROUP BY competitor, date_trunc('hour', ts)
       ON CONFLICT (competitor, ts) DO UPDATE SET
         online = EXCLUDED.online,
         solo = EXCLUDED.solo,
         total = EXCLUDED.total,
         peak_total = EXCLUDED.peak_total,
         peak_online = EXCLUDED.peak_online,
         peak_solo = EXCLUDED.peak_solo,
         peak_at = EXCLUDED.peak_at,
         samples = EXCLUDED.samples`,
      [competitorId, at],
    )
    await client.query(
      `DELETE FROM competitor_population_minute WHERE competitor = $1 AND ts < $2::timestamptz - interval '14 days'`,
      [competitorId, at],
    )
    await client.query(
      `DELETE FROM competitor_population_hour WHERE competitor = $1 AND ts < $2::timestamptz - interval '180 days'`,
      [competitorId, at],
    )
    await client.query('COMMIT')
    return { stored: true }
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {})
    throw error
  } finally {
    client.release()
  }
}

export function summarizeSeries(series) {
  if (!series.length) {
    return {
      samples: 0,
      peakTotal: null,
      peakTotalAt: null,
      peakOnline: null,
      peakOnlineAt: null,
      peakSolo: null,
      avgTotal: null,
      avgOnline: null,
      avgSolo: null,
      minTotal: null,
    }
  }
  let peakTotal = -1
  let peakTotalAt = null
  let peakOnline = -1
  let peakOnlineAt = null
  let peakSolo = -1
  let minTotal = Infinity
  let sumTotal = 0
  let sumOnline = 0
  let sumSolo = 0
  let samples = 0
  for (const row of series) {
    const total = Number(row.total) || 0
    const online = Number(row.online) || 0
    const solo = Number(row.solo) || 0
    const rowPeakTotal = row.peakTotal != null ? Number(row.peakTotal) : total
    const rowPeakOnline = row.peakOnline != null ? Number(row.peakOnline) : online
    const rowPeakSolo = row.peakSolo != null ? Number(row.peakSolo) : solo
    const rowPeakAt = row.peakAt ?? row.ts
    if (rowPeakTotal > peakTotal) {
      peakTotal = rowPeakTotal
      peakTotalAt = rowPeakAt
    }
    if (rowPeakOnline > peakOnline) {
      peakOnline = rowPeakOnline
      peakOnlineAt = rowPeakAt
    }
    if (rowPeakSolo > peakSolo) peakSolo = rowPeakSolo
    if (total < minTotal) minTotal = total
    sumTotal += total
    sumOnline += online
    sumSolo += solo
    samples += Number(row.samples ?? 1)
  }
  const n = series.length
  const round1 = (v) => Math.round(v * 10) / 10
  return {
    samples,
    peakTotal,
    peakTotalAt,
    peakOnline,
    peakOnlineAt,
    peakSolo,
    avgTotal: round1(sumTotal / n),
    avgOnline: round1(sumOnline / n),
    avgSolo: round1(sumSolo / n),
    minTotal: Number.isFinite(minTotal) ? Math.round(minTotal) : null,
  }
}

export async function queryCompetitorHistory(
  db,
  range = '24h',
  { competitorId = DEFAULT_COMPETITOR.id, includeGuilin = true } = {},
) {
  const cfg = VALID_RANGES[range]
  if (!cfg) throw Object.assign(new Error('bad range'), { status: 400 })
  await ensureCompetitorSchema(db)
  const isMinute = cfg.grain === 'minute'
  const seriesSql = isMinute
    ? `SELECT ts, online::float8 AS online, solo::float8 AS solo, total::float8 AS total,
         total::int AS "peakTotal", online::int AS "peakOnline", solo::int AS "peakSolo",
         ts AS "peakAt", max_players::int AS "maxPlayers", latency_ms::int AS "latencyMs", 1 AS samples
       FROM competitor_population_minute
       WHERE competitor = $1 AND ts >= now() - $2::interval
       ORDER BY ts ASC`
    : `SELECT ts, online::float8 AS online, solo::float8 AS solo, total::float8 AS total,
         peak_total::int AS "peakTotal", peak_online::int AS "peakOnline", peak_solo::int AS "peakSolo",
         peak_at AS "peakAt", NULL::int AS "maxPlayers", NULL::int AS "latencyMs", samples::int AS samples
       FROM competitor_population_hour
       WHERE competitor = $1 AND ts >= now() - $2::interval
       ORDER BY ts ASC`
  const dailySql = isMinute
    ? `SELECT (timezone('Asia/Shanghai', ts))::date::text AS day,
         round(avg(total)::numeric, 1)::float8 AS "avgTotal",
         round(avg(online)::numeric, 1)::float8 AS "avgOnline",
         round(avg(solo)::numeric, 1)::float8 AS "avgSolo",
         max(total)::int AS "peakTotal",
         max(online)::int AS "peakOnline",
         (array_agg(ts ORDER BY total DESC, online DESC, ts ASC))[1] AS "peakAt",
         count(*)::int AS samples
       FROM competitor_population_minute
       WHERE competitor = $1 AND ts >= now() - $2::interval
       GROUP BY 1
       ORDER BY 1 DESC`
    : `SELECT (timezone('Asia/Shanghai', ts))::date::text AS day,
         round(avg(total)::numeric, 1)::float8 AS "avgTotal",
         round(avg(online)::numeric, 1)::float8 AS "avgOnline",
         round(avg(solo)::numeric, 1)::float8 AS "avgSolo",
         max(peak_total)::int AS "peakTotal",
         max(peak_online)::int AS "peakOnline",
         (array_agg(peak_at ORDER BY peak_total DESC, peak_online DESC, peak_at ASC))[1] AS "peakAt",
         sum(samples)::int AS samples
       FROM competitor_population_hour
       WHERE competitor = $1 AND ts >= now() - $2::interval
       GROUP BY 1
       ORDER BY 1 DESC`
  const latestSql = `SELECT ts, online::int AS online, solo::int AS solo, total::int AS total,
      max_players::int AS "maxPlayers", latency_ms::int AS "latencyMs"
    FROM competitor_population_minute
    WHERE competitor = $1
    ORDER BY ts DESC
    LIMIT 1`
  const recentSql = `SELECT ts, online::int AS online, solo::int AS solo, total::int AS total,
      max_players::int AS "maxPlayers", latency_ms::int AS "latencyMs"
    FROM competitor_population_minute
    WHERE competitor = $1
    ORDER BY ts DESC
    LIMIT 30`
  const guilinSql = isMinute
    ? `SELECT ts, online::float8 AS online FROM mp_online_minute WHERE ts >= now() - $1::interval ORDER BY ts ASC`
    : `SELECT ts, online::float8 AS online FROM mp_online_hour WHERE ts >= now() - $1::interval ORDER BY ts ASC`

  const [{ rows: series }, { rows: daily }, { rows: [latestRow] }, { rows: recent }, guilinSeries] = await Promise.all([
    db.query(seriesSql, [competitorId, cfg.span]),
    db.query(dailySql, [competitorId, cfg.span]),
    db.query(latestSql, [competitorId]),
    db.query(recentSql, [competitorId]),
    includeGuilin
      ? db.query(guilinSql, [cfg.span]).then((res) => res.rows).catch(() => [])
      : Promise.resolve([]),
  ])

  return {
    range,
    grain: cfg.grain,
    summary: summarizeSeries(series),
    series,
    daily,
    recent,
    latestRow: latestRow ?? null,
    guilinSeries,
  }
}

export function createCompetitorResearch(
  pool,
  env = process.env,
  { fetchImpl = globalThis.fetch, getGuilinLive = null } = {},
) {
  const endpoint = (env.COMPETITOR_NANNING_URL || DEFAULT_COMPETITOR.endpoint).trim()
  const enabled = env.COMPETITOR_POLL_ENABLED !== '0'
  const rawInterval = Number(env.COMPETITOR_POLL_MS || 60_000)
  const pollMs = Number.isFinite(rawInterval) ? Math.min(Math.max(Math.round(rawInterval), 10_000), 3_600_000) : 60_000
  const meta = {
    ...DEFAULT_COMPETITOR,
    endpoint,
    pollIntervalSec: Math.round(pollMs / 1000),
  }

  let lastSample = null
  let lastGoodSample = null
  let lastFetchMs = 0
  let inflight = null

  async function sampleNow({ upsert = false, force = false } = {}) {
    if (inflight) return inflight
    const nowMs = Date.now()
    if (!force && lastSample && nowMs - lastFetchMs < 3_000) return lastSample
    if (force && lastSample && nowMs - lastFetchMs < 2_000) return lastSample
    inflight = (async () => {
      const sample = await fetchNanningPopulation({ endpoint, fetchImpl })
      lastSample = sample
      lastFetchMs = Date.now()
      if (sample.ok) {
        lastGoodSample = sample
        try {
          await recordCompetitorSample(pool, sample, new Date(sample.fetchedAt), {
            competitorId: meta.id,
            upsert,
          })
        } catch (error) {
          console.warn('competitor sample persist failed', error?.code ?? error?.message ?? String(error))
        }
      } else {
        console.warn('competitor sample fetch failed', sample.error)
      }
      return sample
    })().finally(() => {
      inflight = null
    })
    return inflight
  }

  async function route(path, request) {
    if (path === 'admin/competitor') {
      if (request.method !== 'GET') return json({ error: { code: 'method', message: '只支持 GET' } }, 405)
      const params = new URL(request.url).searchParams
      const range = params.get('range') || '24h'
      if (!Object.hasOwn(VALID_RANGES, range)) {
        return json({ error: { code: 'invalid_range', message: '不支持的时间范围' } }, 400)
      }
      if (!lastSample && enabled) {
        await sampleNow({ upsert: false })
      }
      const [history, guilinLive] = await Promise.all([
        queryCompetitorHistory(pool, range, { competitorId: meta.id, includeGuilin: true }),
        getGuilinLive ? getGuilinLive().catch(() => null) : Promise.resolve(null),
      ])
      const fallbackLive = history.latestRow
        ? {
            ok: true,
            online: history.latestRow.online,
            solo: history.latestRow.solo,
            total: history.latestRow.total,
            maxPlayers: history.latestRow.maxPlayers,
            latencyMs: history.latestRow.latencyMs,
            statusCode: 200,
            fetchedAt: new Date(history.latestRow.ts).toISOString(),
            error: null,
          }
        : null
      const live = lastSample ?? fallbackLive
      return json({
        competitor: meta,
        range: history.range,
        grain: history.grain,
        live,
        lastGood: lastGoodSample ?? fallbackLive,
        guilinLive,
        summary: history.summary,
        series: history.series,
        daily: history.daily,
        recent: history.recent,
        guilinSeries: history.guilinSeries,
      })
    }

    if (path === 'admin/competitor/poll') {
      if (request.method !== 'POST') return json({ error: { code: 'method', message: '只支持 POST' } }, 405)
      const live = await sampleNow({ upsert: true, force: true })
      return json({ ok: live.ok, live })
    }

    return json({ error: { code: 'not_found', message: '接口不存在' } }, 404)
  }

  function start() {
    if (!enabled) return () => {}
    void sampleNow({ upsert: false })
    const timer = setInterval(() => {
      void sampleNow({ upsert: false })
    }, pollMs)
    timer.unref()
    return () => clearInterval(timer)
  }

  return {
    meta,
    route,
    sampleNow,
    start,
  }
}
