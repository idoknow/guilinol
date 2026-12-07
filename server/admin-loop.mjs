import {firstVisit} from './day-summary.mjs'

// 玩法循环指标（IDOK-938，docs/telemetry.md「玩法循环」）。数据来自 kind='mission' 行：
// 同一单的 start / done / fail / abandon 带同一个 n（本页面会话里第几次接单），ms 为页面打开起的毫秒数。
export const LOOP_LINES = ['noodle', 'errand', 'taxi', 'race']
export const SECOND_ORDER_MS = 5 * 60 * 1000
export const SPEND_AFTER_MS = 30 * 60 * 1000
const loopGroups = {all: "'all'", device: 'device', build: 'left(build,7)', os: "context->>'os'"}

const blank = label => ({label, sessions: 0, takers: 0, firstDone: 0, secondOrder: 0, spend30: 0,
  attempts: 0, done: 0, fail: 0, abandon: 0, unfinished: 0, reasons: {}, doneSec: [], doneSoup: []})

/**
 * 纯计算，测试直接驱动。
 * events: [{session,label,n,outcome,line,mission,reason,soup,sec,ms}]；spends: Map(session → firstSpend 的 ms)；
 * sessions: Map(label → 区间内打开页面的会话数)。
 */
export function computeLoop({line, events, spends = new Map(), sessions = new Map()}) {
  const bySession = new Map()
  for (const e of events) {
    let s = bySession.get(e.session)
    if (!s) bySession.set(e.session, s = {label: e.label, attempts: new Map()})
    let a = s.attempts.get(e.n)
    if (!a) s.attempts.set(e.n, a = {n: e.n})
    if (e.outcome === 'start') Object.assign(a, {start: e})
    else a.end = e
  }
  const groups = new Map()
  const group = label => groups.get(label) ?? groups.set(label, blank(label)).get(label)
  for (const [label, count] of sessions) group(label).sessions += count
  const missions = new Map()
  for (const [session, s] of bySession) {
    const g = group(s.label)
    const list = [...s.attempts.values()].filter(a => a.start).sort((x, y) => x.n - y.n)
    const mine = list.filter(a => a.start.line === line)
    if (!mine.length) continue
    g.takers += 1
    for (const a of mine) {
      g.attempts += 1
      const m = missions.get(a.start.mission) ?? missions.set(a.start.mission, blank(a.start.mission)).get(a.start.mission)
      m.attempts += 1
      const o = a.end?.outcome ?? 'unfinished'
      for (const t of [g, m]) {
        t[o] += 1
        if (o === 'fail' || o === 'abandon') { const r = a.end.reason ?? 'other'; t.reasons[r] = (t.reasons[r] ?? 0) + 1 }
        if (o === 'done') {
          if (Number.isFinite(a.end.sec)) t.doneSec.push(a.end.sec)
          if (Number.isFinite(a.end.soup)) t.doneSoup.push(a.end.soup)
        }
      }
    }
    const first = mine[0]
    if (first.end?.outcome !== 'done') continue
    g.firstDone += 1
    const doneMs = first.end.ms
    if (list.some(a => a.n > first.n && a.start.ms >= doneMs && a.start.ms - doneMs <= SECOND_ORDER_MS)) g.secondOrder += 1
    const spendMs = spends.get(session)
    if (spendMs !== undefined && spendMs >= doneMs && spendMs - doneMs <= SPEND_AFTER_MS) g.spend30 += 1
  }
  const shape = g => {
    const ended = g.done + g.fail + g.abandon + g.unfinished
    const median = list => { if (!list.length) return null; const s = [...list].sort((a, b) => a - b); return s[Math.floor(s.length / 2)] }
    const {doneSec, doneSoup, ...rest} = g
    return {...rest, ended, medianSec: median(doneSec), medianSoup: median(doneSoup)}
  }
  const all = [...groups.values()]
  const total = blank('all')
  for (const g of all) for (const k of Object.keys(total)) {
    if (k === 'label') continue
    if (Array.isArray(total[k])) total[k].push(...g[k])
    else if (k === 'reasons') for (const [r, n] of Object.entries(g.reasons)) total.reasons[r] = (total.reasons[r] ?? 0) + n
    else total[k] += g[k]
  }
  const items = all.filter(g => g.takers || g.sessions).sort((a, b) => b.takers - a.takers || b.sessions - a.sessions).slice(0, 8)
  return {
    line,
    total: shape(total),
    items: items.map(shape),
    missions: [...missions.values()].sort((a, b) => a.label.localeCompare(b.label)).map(shape),
  }
}

/** GET admin/funnel?view=loop&line=noodle&group=all|device|build|os&cohort=new|all */
export async function loopMetrics(rows, params, start, end) {
  const line = params.get('line') ?? 'noodle', group = params.get('group') ?? 'build', cohort = params.get('cohort') ?? 'new'
  if (!LOOP_LINES.includes(line) || !Object.hasOwn(loopGroups, group) || !['new', 'all'].includes(cohort)) return null
  const label = `coalesce(${loopGroups[group]},'unknown')`, isNew = cohort === 'new' ? ` AND ${firstVisit}` : ''
  const range = [new Date(start), new Date(end)]
  // 分母：区间内打开页面的会话（同新手漏斗）。mission 行只看这些会话，晚到一天内的也算。只扫 navigation / mission / funnel 三类行。
  const base = `SELECT DISTINCT ON (session) session,${label} AS label FROM perf_event
      WHERE received>=$1 AND received<$2 AND kind='navigation'${isNew} ORDER BY session,received`
  const [opened, events, spendRows] = await Promise.all([
    rows(`WITH base AS (${base}) SELECT label,count(*)::int AS sessions FROM base GROUP BY 1`, range),
    rows(`WITH base AS (${base}) SELECT p.session,b.label,(fields->>'n')::int AS n,fields->>'outcome' AS outcome,fields->>'line' AS line,
        fields->>'mission' AS mission,fields->>'reason' AS reason,(fields->>'soup')::float AS soup,(fields->>'sec')::float AS sec,(fields->>'ms')::float AS ms
      FROM perf_event p JOIN base b USING(session)
      WHERE p.received>=$1 AND p.received<$2::timestamptz+interval '1 day' AND p.kind='mission' LIMIT 200000`, range),
    rows(`WITH base AS (${base}) SELECT p.session,min((fields->>'ms')::float) AS ms FROM perf_event p JOIN base b USING(session)
      WHERE p.received>=$1 AND p.received<$2::timestamptz+interval '1 day' AND p.kind='funnel' AND fields->>'step'='firstSpend' GROUP BY 1`, range),
  ])
  const data = computeLoop({
    line,
    events: events.map(r => ({...r, n: Number(r.n), soup: r.soup ?? undefined, sec: r.sec ?? undefined, ms: Number(r.ms)})),
    spends: new Map(spendRows.map(r => [r.session, Number(r.ms)])),
    sessions: new Map(opened.map(r => [r.label, Number(r.sessions)])),
  })
  return {group, cohort, ...data, items: group === 'all' ? [] : data.items}
}
