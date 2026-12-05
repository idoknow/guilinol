import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  createCompetitorResearch,
  fetchNanningPopulation,
  parsePopulationPayload,
  recordCompetitorSample,
  summarizeSeries,
} from '../server/competitor-research.mjs'
import { route as monitorRoute } from '../server/perf-monitor.mjs'
import { onRequest } from '../functions/api/[[path]].ts'

function createMockPgPool({ locked = true, minuteRows = [], hourRows = [], dailyRows = [], guilinRows = [] } = {}) {
  const queries = []
  const runQuery = async (sql, params = []) => {
    const normalized = String(sql).replace(/\s+/g, ' ').trim()
    queries.push({ sql: normalized, params })
    if (/pg_try_advisory_xact_lock/.test(normalized)) return { rows: [{ locked }] }
    if (/FROM competitor_population_minute[\s\S]*LIMIT 1$/i.test(normalized)) {
      return { rows: minuteRows.length ? [minuteRows[minuteRows.length - 1]] : [] }
    }
    if (/FROM competitor_population_minute[\s\S]*LIMIT 30$/i.test(normalized)) {
      return { rows: [...minuteRows].reverse() }
    }
    if (/GROUP BY 1\s+ORDER BY 1 DESC/i.test(normalized)) {
      return { rows: dailyRows }
    }
    if (/FROM competitor_population_minute[\s\S]*ORDER BY ts ASC$/i.test(normalized)) {
      return { rows: minuteRows }
    }
    if (/FROM competitor_population_hour[\s\S]*ORDER BY ts ASC$/i.test(normalized)) {
      return { rows: hourRows }
    }
    if (/FROM mp_online_/i.test(normalized)) {
      return { rows: guilinRows }
    }
    return { rows: [] }
  }
  return {
    queries,
    query: runQuery,
    async connect() {
      return {
        query: runQuery,
        release() {},
      }
    },
  }
}

test('parsePopulationPayload handles valid and invalid responses', () => {
  assert.deepEqual(parsePopulationPayload({ maxPlayers: 3000, online: 73, solo: 95 }), {
    online: 73,
    solo: 95,
    total: 168,
    maxPlayers: 3000,
  })
  assert.deepEqual(parsePopulationPayload({ online: 12 }), {
    online: 12,
    solo: 0,
    total: 12,
    maxPlayers: null,
  })
  assert.equal(parsePopulationPayload(null), null)
  assert.equal(parsePopulationPayload([]), null)
  assert.equal(parsePopulationPayload({ online: -1, solo: 5 }), null)
  assert.equal(parsePopulationPayload({ online: '73', solo: 95 }), null)
  assert.equal(parsePopulationPayload({ online: 10, solo: -2 }), null)
})

test('summarizeSeries computes peaks, averages, and sample count', () => {
  const summary = summarizeSeries([
    { ts: '2026-12-05T06:00:00Z', online: 60, solo: 80, total: 140, peakTotal: 140, peakOnline: 60, peakSolo: 80, peakAt: '2026-12-05T06:00:00Z', samples: 1 },
    { ts: '2026-12-05T06:01:00Z', online: 80, solo: 100, total: 180, peakTotal: 180, peakOnline: 80, peakSolo: 100, peakAt: '2026-12-05T06:01:00Z', samples: 1 },
  ])
  assert.equal(summary.samples, 2)
  assert.equal(summary.peakTotal, 180)
  assert.equal(summary.peakTotalAt, '2026-12-05T06:01:00Z')
  assert.equal(summary.peakOnline, 80)
  assert.equal(summary.peakSolo, 100)
  assert.equal(summary.avgTotal, 160)
  assert.equal(summary.avgOnline, 70)
  assert.equal(summary.avgSolo, 90)
  assert.equal(summary.minTotal, 140)
})

test('fetchNanningPopulation handles 200 JSON, non-200, invalid JSON, and timeout', async (t) => {
  let mode = 'ok'
  const server = createServer((req, res) => {
    assert.equal(req.method, 'GET')
    if (mode === 'ok') {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ maxPlayers: 3000, online: 73, solo: 95 }))
    } else if (mode === 'http500') {
      res.writeHead(500, { 'content-type': 'text/plain' })
      res.end('boom')
    } else if (mode === 'badjson') {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end('{"bad":true}')
    } else if (mode === 'timeout') {
      setTimeout(() => {
        if (!res.writableEnded) {
          res.writeHead(200)
          res.end('{}')
        }
      }, 400)
    }
  }).listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => { server.closeAllConnections?.(); server.close() })
  const endpoint = `http://127.0.0.1:${server.address().port}/v1/population`

  const ok = await fetchNanningPopulation({ endpoint })
  assert.equal(ok.ok, true)
  assert.equal(ok.online, 73)
  assert.equal(ok.solo, 95)
  assert.equal(ok.total, 168)
  assert.equal(ok.maxPlayers, 3000)
  assert.equal(ok.statusCode, 200)

  mode = 'http500'
  const failed = await fetchNanningPopulation({ endpoint })
  assert.equal(failed.ok, false)
  assert.equal(failed.statusCode, 500)
  assert.match(failed.error, /500/)

  mode = 'badjson'
  const invalid = await fetchNanningPopulation({ endpoint })
  assert.equal(invalid.ok, false)
  assert.match(invalid.error, /格式无效/)

  mode = 'timeout'
  const timedOut = await fetchNanningPopulation({ endpoint, timeoutMs: 80 })
  assert.equal(timedOut.ok, false)
  assert.match(timedOut.error, /超时/)
})

test('recordCompetitorSample respects advisory lock and upsert mode', async () => {
  const lockedPool = createMockPgPool({ locked: false })
  const skipped = await recordCompetitorSample(lockedPool, { ok: true, online: 10, solo: 5, total: 15, maxPlayers: 3000, latencyMs: 50 })
  assert.deepEqual(skipped, { stored: false, skipped: 'locked' })
  assert.ok(lockedPool.queries.some((q) => q.sql === 'ROLLBACK'))

  const pool = createMockPgPool({ locked: true })
  const stored = await recordCompetitorSample(pool, { ok: true, online: 73, solo: 95, total: 168, maxPlayers: 3000, latencyMs: 120 }, new Date('2026-12-05T06:42:11Z'), { upsert: true })
  assert.deepEqual(stored, { stored: true })
  assert.ok(pool.queries.some((q) => q.sql.includes('INSERT INTO competitor_population_minute') && q.sql.includes('DO UPDATE')))
  assert.ok(pool.queries.some((q) => q.sql.includes('INSERT INTO competitor_population_hour')))
  assert.ok(pool.queries.some((q) => q.sql.includes("DELETE FROM competitor_population_minute") && q.sql.includes("14 days")))
  assert.ok(pool.queries.some((q) => q.sql.includes('COMMIT')))
})

test('createCompetitorResearch routes GET history, POST poll, and preserves lastGood on failure', async (t) => {
  let payload = { maxPlayers: 3000, online: 73, solo: 95 }
  let failNext = false
  const server = createServer((_req, res) => {
    if (failNext) {
      res.writeHead(503)
      res.end('unavailable')
      return
    }
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify(payload))
  }).listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => { server.closeAllConnections?.(); server.close() })
  const endpoint = `http://127.0.0.1:${server.address().port}/v1/population`

  const minuteRows = [
    { ts: '2026-12-05T06:40:00.000Z', online: 70, solo: 90, total: 160, peakTotal: 160, peakOnline: 70, peakSolo: 90, peakAt: '2026-12-05T06:40:00.000Z', maxPlayers: 3000, latencyMs: 110, samples: 1 },
    { ts: '2026-12-05T06:41:00.000Z', online: 73, solo: 95, total: 168, peakTotal: 168, peakOnline: 73, peakSolo: 95, peakAt: '2026-12-05T06:41:00.000Z', maxPlayers: 3000, latencyMs: 105, samples: 1 },
  ]
  const dailyRows = [
    { day: '2026-12-05', avgTotal: 164, avgOnline: 71.5, avgSolo: 92.5, peakTotal: 168, peakOnline: 73, peakAt: '2026-12-05T06:41:00.000Z', samples: 2 },
  ]
  const pool = createMockPgPool({ minuteRows, dailyRows, guilinRows: [{ ts: '2026-12-05T06:41:00.000Z', online: 18 }] })
  const service = createCompetitorResearch(pool, {
    COMPETITOR_NANNING_URL: endpoint,
    COMPETITOR_POLL_MS: '60000',
  }, {
    getGuilinLive: async () => ({ online: 42, mp: 18 }),
  })

  const badRange = await service.route('admin/competitor', new Request('http://localhost/api/admin/competitor?range=999d'))
  assert.equal(badRange.status, 400)

  const badMethod = await service.route('admin/competitor', new Request('http://localhost/api/admin/competitor', { method: 'POST' }))
  assert.equal(badMethod.status, 405)

  const res = await service.route('admin/competitor', new Request('http://localhost/api/admin/competitor?range=24h'))
  assert.equal(res.status, 200)
  const body = await res.json()
  assert.equal(body.competitor.name, '南宁 Online')
  assert.equal(body.live.ok, true)
  assert.equal(body.live.total, 168)
  assert.equal(body.guilinLive.online, 42)
  assert.equal(body.series.length, 2)
  assert.equal(body.daily.length, 1)
  assert.equal(body.guilinSeries.length, 1)

  // Manual poll with upstream failure still returns structured error & preserves lastGood
  failNext = true
  // bypass 2s cooldown by creating fresh service after one good fetch
  const service2 = createCompetitorResearch(pool, { COMPETITOR_NANNING_URL: endpoint })
  failNext = false
  const firstPoll = await service2.sampleNow({ upsert: true, force: true })
  assert.equal(firstPoll.ok, true)
  failNext = true
  await new Promise((r) => setTimeout(r, 2050))
  const secondPollRes = await service2.route('admin/competitor/poll', new Request('http://localhost/api/admin/competitor/poll', { method: 'POST' }))
  assert.equal(secondPollRes.status, 200)
  const secondPoll = await secondPollRes.json()
  assert.equal(secondPoll.ok, false)
  assert.match(secondPoll.live.error, /503/)

  const afterFail = await (await service2.route('admin/competitor', new Request('http://localhost/api/admin/competitor?range=24h'))).json()
  assert.equal(afterFail.live.ok, false)
  assert.equal(afterFail.lastGood.total, 168)
})

test('onRequest enforces admin auth and same-origin Origin on /api/admin/competitor*', async () => {
  const adminToken = 'a'.repeat(64)
  const userToken = 'b'.repeat(64)
  const digestOf = (token) => createHash('sha256').update(token).digest('hex')
  const accounts = new Map([
    [digestOf(adminToken), { id: 'adm-1', uid: 100001, email: 'admin@example.test', nickname: 'Admin', verified: 1, role: 'admin', notify_email: 1, email_placeholder: 0, banned_at: 0, ban_reason: '' }],
    [digestOf(userToken), { id: 'usr-1', uid: 100002, email: 'user@example.test', nickname: 'User', verified: 1, role: 'user', notify_email: 1, email_placeholder: 0, banned_at: 0, ban_reason: '' }],
  ])
  const mockDb = {
    prepare(sql) {
      let args = []
      return {
        bind(...values) { args = values; return this },
        async first() {
          if (sql.includes('FROM sessions JOIN users') && sql.includes('banned_at=0')) {
            return accounts.get(args[0]) ?? null
          }
          return null
        },
        async all() { return { results: [] } },
        async run() { return { meta: { changes: 0 } } },
      }
    },
    async batch() { return [] },
  }
  const env = {
    DB: mockDb,
    FEEDBACK: {},
    competitorAdmin: async (path, request) => Response.json({ path, method: request.method }),
  }

  // Unauthenticated -> 401
  const r401 = await onRequest({ env, request: new Request('https://glol.rcpd.cc/api/admin/competitor') })
  assert.equal(r401.status, 401)

  // Non-admin user -> 403
  const r403 = await onRequest({
    env,
    request: new Request('https://glol.rcpd.cc/api/admin/competitor', { headers: { Cookie: `glol_session=${userToken}` } }),
  })
  assert.equal(r403.status, 403)

  // Admin GET -> 200
  const r200 = await onRequest({
    env,
    request: new Request('https://glol.rcpd.cc/api/admin/competitor?range=24h', { headers: { Cookie: `glol_session=${adminToken}` } }),
  })
  assert.equal(r200.status, 200)
  assert.deepEqual(await r200.json(), { path: 'admin/competitor', method: 'GET' })

  // Cross-origin POST -> 403
  const rOrigin = await onRequest({
    env,
    request: new Request('https://glol.rcpd.cc/api/admin/competitor/poll', {
      method: 'POST',
      headers: { Cookie: `glol_session=${adminToken}`, Origin: 'https://evil.example' },
    }),
  })
  assert.equal(rOrigin.status, 403)

  // Same-origin Admin POST -> 200
  const rPoll = await onRequest({
    env,
    request: new Request('https://glol.rcpd.cc/api/admin/competitor/poll', {
      method: 'POST',
      headers: { Cookie: `glol_session=${adminToken}`, Origin: 'https://glol.rcpd.cc' },
    }),
  })
  assert.equal(rPoll.status, 200)
  assert.deepEqual(await rPoll.json(), { path: 'admin/competitor/poll', method: 'POST' })
})

test('perf-monitor route allowlist and docs registration are in sync', () => {
  assert.equal(monitorRoute('/api/admin/competitor'), '/api/admin/competitor')
  assert.equal(monitorRoute('/api/admin/competitor/poll'), '/api/admin/competitor/poll')
  const readme = readFileSync(join(process.cwd(), 'docs/README.md'), 'utf8')
  assert.ok(readme.includes('(competitor-research.md)'))
  const doc = readFileSync(join(process.cwd(), 'docs/competitor-research.md'), 'utf8')
  assert.match(doc, /^> 状态：现行$/m)
  assert.match(doc, /^> 负责范围：/m)
  assert.match(doc, /^> 代码入口：/m)
  assert.match(doc, /^> 最后核对：2026-12-05$/m)
  assert.ok(existsSync(join(process.cwd(), 'deploy/postgres/039-competitor-research.sql')))
  assert.ok(existsSync(join(process.cwd(), 'server/competitor-research.mjs')))
  assert.ok(existsSync(join(process.cwd(), 'web/src/admin-competitor.ts')))
})
