// 友商调研页面（IDOK-988）：独立模块，避免继续向超长 admin.ts 追加页面代码。
// 监测南宁 Online（https://nanningol.com/v1/population）实时在线人数与历史曲线。

type Child = Node | string | number | null | undefined | false | Child[]
type Attrs = Record<string, string | number | boolean | EventListener | undefined | null>
type Fmt = (value: number | null) => string
type Series = { name: string; points: { t: Date; v: number }[] }

export type CompetitorRange = '1h' | '6h' | '24h' | '7d' | '30d' | '90d'
export type CompetitorSeriesMode = 'all' | 'total' | 'online' | 'solo'

export interface CompetitorLive {
  ok: boolean
  online: number | null
  solo: number | null
  total: number | null
  maxPlayers: number | null
  latencyMs: number | null
  statusCode: number | null
  fetchedAt: string | null
  error: string | null
}

export interface CompetitorPoint {
  ts: string
  online: number
  solo: number
  total: number
  peakTotal?: number | null
  peakOnline?: number | null
  peakSolo?: number | null
  peakAt?: string | null
  maxPlayers?: number | null
  latencyMs?: number | null
  samples?: number
}

export interface CompetitorDaily {
  day: string
  avgTotal: number | null
  avgOnline: number | null
  avgSolo: number | null
  peakTotal: number | null
  peakOnline: number | null
  peakAt: string | null
  samples: number
}

export interface CompetitorPayload {
  competitor: {
    id: string
    name: string
    siteUrl: string
    endpoint: string
    pollIntervalSec: number
  }
  range: CompetitorRange
  grain: 'minute' | 'hour'
  live: CompetitorLive | null
  lastGood: CompetitorLive | null
  guilinLive: { online: number | null; mp: number | null } | null
  summary: {
    samples: number
    peakTotal: number | null
    peakTotalAt: string | null
    peakOnline: number | null
    peakOnlineAt: string | null
    peakSolo: number | null
    avgTotal: number | null
    avgOnline: number | null
    avgSolo: number | null
    minTotal: number | null
  }
  series: CompetitorPoint[]
  daily: CompetitorDaily[]
  recent: CompetitorPoint[]
  guilinSeries: { ts: string; online: number }[]
}

export interface CompetitorDeps {
  main: HTMLElement
  params: URLSearchParams
  h: <K extends keyof HTMLElementTagNameMap>(tag: K, attrs?: Attrs | null, ...children: Child[]) => HTMLElementTagNameMap[K]
  api: <T = any>(path: string, data?: unknown, method?: string) => Promise<T>
  card: (title: Child, body: Child | Child[], opts?: { actions?: Child | Child[]; className?: string; sub?: string }) => HTMLElement
  lineChart: (series: Series[], format: Fmt, opts?: { height?: number; bucket: string; compact?: boolean; gap?: number }) => HTMLElement
  segmented: (value: string, options: [string, string][], onpick: (value: string) => void, aria: string) => HTMLElement
  emptyState: (text: string, hint?: string) => HTMLElement
  errorState: (error: unknown, retry?: () => void) => HTMLElement
  skeleton: (rows?: number, className?: string) => HTMLElement
  toast: (text: string, kind?: 'ok' | 'error') => void
  act: (button: HTMLButtonElement, run: () => Promise<void>) => Promise<void>
  fmt: { int: Fmt; num: Fmt; pct: Fmt; ms: Fmt }
  when: (date: Date | null, withYear?: boolean) => string
  whenSec: (date: Date | null) => string
  ago: (date: Date | null) => string
  iso: (stamp: unknown) => Date | null
  num: (value: unknown) => number | null
  labelTables: (root: ParentNode) => void
  go: (next: Record<string, string | null>, keep?: boolean, replace?: boolean) => void
  paintTop: (extra?: Child | Child[]) => void
  setRefreshTimer: (timer: number) => void
  isCurrent: () => boolean
  onAuthError: (error: unknown) => boolean
}

const COMP_RANGES: [CompetitorRange, string][] = [
  ['1h', '1 小时'],
  ['6h', '6 小时'],
  ['24h', '24 小时'],
  ['7d', '7 天'],
  ['30d', '30 天'],
  ['90d', '90 天'],
]

const SERIES_MODES: [CompetitorSeriesMode, string][] = [
  ['all', '全部曲线'],
  ['total', '总在线'],
  ['online', '联机'],
  ['solo', '单人'],
]

const rangeLabel = (range: CompetitorRange) => COMP_RANGES.find(([k]) => k === range)?.[1] ?? '24 小时'

function shortTime(date: Date | null) {
  if (!date || Number.isNaN(+date)) return '—'
  return date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })
}

export function renderCompetitorPage(deps: CompetitorDeps) {
  const {
    main, params, h, api, card, lineChart, segmented, emptyState, errorState,
    skeleton, toast, act, fmt, when, whenSec, ago, iso, num, labelTables,
    go, paintTop, setRefreshTimer, isCurrent, onAuthError,
  } = deps

  const rawRange = params.get('compRange') ?? '24h'
  const range: CompetitorRange = COMP_RANGES.some(([k]) => k === rawRange) ? (rawRange as CompetitorRange) : '24h'
  const rawMode = params.get('compSeries') ?? 'all'
  const seriesMode: CompetitorSeriesMode = SERIES_MODES.some(([k]) => k === rawMode) ? (rawMode as CompetitorSeriesMode) : 'all'
  const compareGuilin = params.get('compCompare') === '1'

  const stamp = h('span', { class: 'adm-sub adm-live-stamp adm-comp-stamp' }, '正在读取友商数据…')
  const pollBtn = h('button', {
    type: 'button',
    class: 'adm-btn adm-btn--jade adm-btn--sm',
    'data-comp-action': 'poll',
  }, '立即检测') as HTMLButtonElement

  paintTop([
    h('span', { class: 'adm-comp-live-meta' },
      h('span', { class: 'adm-live-dot', 'aria-hidden': 'true' }),
      stamp),
    pollBtn,
  ])

  const rootSlot = h('div', { class: 'adm-stack', 'data-comp-page': 'nanningol' })
  main.append(rootSlot)

  const triggerPoll = async (button: HTMLButtonElement) => {
    await act(button, async () => {
      const res = await api<{ ok: boolean; live: CompetitorLive }>('admin/competitor/poll', {})
      if (res.ok && res.live) {
        toast(`已检测南宁 Online：当前 ${fmt.int(res.live.total)} 人在线（联机 ${fmt.int(res.live.online)} · 单人 ${fmt.int(res.live.solo)}）`)
      } else {
        toast(res.live?.error || '友商接口暂时不可用', 'error')
      }
      await load(false)
    })
  }

  pollBtn.onclick = () => void triggerPoll(pollBtn)

  const buildChartSeries = (data: CompetitorPayload): Series[] => {
    const pts = data.series ?? []
    const mapPoints = (pick: (row: CompetitorPoint) => number) =>
      pts.map((row) => ({ t: new Date(row.ts), v: pick(row) }))
    const out: Series[] = []
    if (seriesMode === 'all') {
      out.push(
        { name: '总在线', points: mapPoints((r) => num(r.total) ?? 0) },
        { name: '联机', points: mapPoints((r) => num(r.online) ?? 0) },
        { name: '单人', points: mapPoints((r) => num(r.solo) ?? 0) },
      )
    } else if (seriesMode === 'total') {
      out.push({ name: '总在线', points: mapPoints((r) => num(r.total) ?? 0) })
    } else if (seriesMode === 'online') {
      out.push({ name: '联机', points: mapPoints((r) => num(r.online) ?? 0) })
    } else {
      out.push({ name: '单人', points: mapPoints((r) => num(r.solo) ?? 0) })
    }
    if (compareGuilin && (data.guilinSeries?.length ?? 0) > 0) {
      out.push({
        name: '网上桂林联机',
        points: data.guilinSeries.map((r) => ({ t: new Date(r.ts), v: num(r.online) ?? 0 })),
      })
    }
    return out
  }

  const paintLiveHero = (data: CompetitorPayload) => {
    const live = data.live
    const fallback = data.lastGood
    const display = live?.ok ? live : fallback
    const ok = live ? live.ok : Boolean(fallback?.ok)
    const statusPill = live
      ? h('span', { class: `adm-pill ${live.ok ? 'is-good' : 'is-bad'}`, 'data-comp-status': live.ok ? 'ok' : 'error' },
        live.ok ? '接口正常' : '检测异常')
      : h('span', { class: 'adm-pill adm-muted', 'data-comp-status': 'idle' }, '等待采样')

    const total = num(display?.total)
    const online = num(display?.online)
    const solo = num(display?.solo)
    const maxPlayers = num(display?.maxPlayers)
    const onlineShare = total && online != null ? online / total : null
    const capacityRate = maxPlayers && online != null ? online / maxPlayers : null

    const endpointPath = (() => {
      try {
        return new URL(data.competitor.endpoint).pathname
      } catch {
        return data.competitor.endpoint
      }
    })()

    const body: Child[] = [
      h('div', { class: 'adm-now-big adm-now-big--xl', 'data-comp-total': total != null ? String(total) : '' },
        h('b', null, fmt.int(total)),
        h('span', null, '人在线')),
      h('p', { class: 'adm-now-modes' },
        h('span', { 'data-comp-online': online != null ? String(online) : '' }, `联机 ${fmt.int(online)}`),
        h('span', { 'data-comp-solo': solo != null ? String(solo) : '' }, `单人 ${fmt.int(solo)}`),
        maxPlayers != null ? h('span', null, `联机上限 ${fmt.int(maxPlayers)}`) : null,
        onlineShare != null ? h('span', null, `联机占比 ${fmt.pct(onlineShare)}`) : null,
        capacityRate != null ? h('span', null, `容量负载 ${fmt.pct(capacityRate)}`) : null),
      h('p', { class: 'adm-sub adm-comp-meta' },
        h('code', null, `GET ${endpointPath}`),
        display?.latencyMs != null ? ` · 响应 ${fmt.ms(display.latencyMs)}` : '',
        display?.fetchedAt ? ` · ${ago(iso(display.fetchedAt))}（${whenSec(iso(display.fetchedAt))}）` : ' · 尚未获取到采样'),
    ]

    if (live && !live.ok) {
      body.push(h('div', { class: 'adm-error', role: 'alert' },
        h('b', null, '最近一次检测失败'),
        h('span', null, `${live.error || '上游接口无响应'}${fallback?.fetchedAt ? `（上方保留 ${whenSec(iso(fallback.fetchedAt))} 的最近成功数据）` : ''}`)))
    }

    return card(`${data.competitor.name} · 实时在线`, body, {
      className: 'adm-now adm-comp-hero',
      sub: `每 ${data.competitor.pollIntervalSec} 秒自动监测一次`,
      actions: h('div', { class: 'adm-comp-head-actions' },
        statusPill,
        h('a', {
          href: data.competitor.siteUrl,
          target: '_blank',
          rel: 'noopener noreferrer',
          class: 'adm-link',
        }, '访问官网 ↗')),
    })
  }

  const paintSummaryCard = (data: CompetitorPayload) => {
    const s = data.summary
    const tile = (title: string, value: string, sub?: string) =>
      h('div', { class: 'adm-comp-stat' },
        h('span', { class: 'adm-comp-stat-label' }, title),
        h('b', null, value),
        sub ? h('small', null, sub) : null)

    const gl = data.guilinLive
    const compareBar = gl && (gl.online != null || gl.mp != null)
      ? h('div', { class: 'adm-comp-compare' },
          h('span', { class: 'adm-comp-compare-tag' }, '本服对照'),
          h('span', null, '网上桂林此刻：',
            gl.online != null ? ['全站 ', h('b', null, fmt.int(gl.online)), ' 人'] : null,
            gl.online != null && gl.mp != null ? ' · ' : null,
            gl.mp != null ? ['联机 ', h('b', null, fmt.int(gl.mp)), ' 人'] : null))
      : null

    return card(`区间统计 · ${rangeLabel(data.range)}`, [
      h('div', { class: 'adm-comp-stats' },
        tile('最高总在线', fmt.int(s.peakTotal), s.peakTotalAt ? when(iso(s.peakTotalAt)) : undefined),
        tile('最高联机', fmt.int(s.peakOnline), s.peakOnlineAt ? when(iso(s.peakOnlineAt)) : undefined),
        tile('最高单人', fmt.int(s.peakSolo)),
        tile('平均总在线', fmt.num(s.avgTotal), `联机 ${fmt.num(s.avgOnline)} · 单人 ${fmt.num(s.avgSolo)}`),
        tile('最低总在线', fmt.int(s.minTotal)),
        tile('有效采样', fmt.int(s.samples), data.grain === 'minute' ? '分钟级点位' : '小时均值汇总')),
      compareBar,
    ], {
      className: 'adm-comp-summary',
      sub: data.grain === 'minute' ? '统计口径：所选区间分钟采样' : '统计口径：所选区间小时汇总（峰值取原始分钟最高值）',
    })
  }

  const paintChartCard = (data: CompetitorPayload) => {
    const compareCheckbox = h('input', {
      type: 'checkbox',
      checked: compareGuilin,
      'aria-label': '叠加网上桂林联机曲线',
    }) as HTMLInputElement
    compareCheckbox.onchange = () => {
      go({ compCompare: compareCheckbox.checked ? '1' : null }, true, true)
    }

    const toolbar = h('div', { class: 'adm-toolbar adm-toolbar--split adm-comp-toolbar' },
      segmented(
        seriesMode,
        SERIES_MODES,
        (value) => go({ compSeries: value === 'all' ? null : value }, true, true),
        '曲线维度',
      ),
      h('label', { class: 'adm-comp-check' },
        compareCheckbox,
        h('span', null, '叠加网上桂林联机'),
        compareGuilin && !(data.guilinSeries?.length)
          ? h('small', { class: 'adm-sub' }, '（区间暂无本服联机采样）')
          : null))

    const chartSeries = buildChartSeries(data)
    const hasPoints = chartSeries.some((one) => one.points.length > 0)

    let chartBody: Child
    if (hasPoints) {
      const gap = data.grain === 'minute' ? 180_000 : 7_200_000
      chartBody = lineChart(chartSeries, fmt.int, {
        bucket: data.grain === 'minute' ? '5m' : '1h',
        height: 300,
        gap,
      })
    } else {
      const quickBtn = h('button', {
        type: 'button',
        class: 'adm-btn adm-btn--jade adm-btn--sm',
      }, '立即采集一次') as HTMLButtonElement
      quickBtn.onclick = () => void triggerPoll(quickBtn)
      chartBody = h('div', { class: 'adm-comp-empty' },
        emptyState('这段时间还没有采样数据', '服务端每分钟自动拉取一次南宁 Online 人数接口，也可手动立即采集'),
        quickBtn)
    }

    return card('实时在线人数曲线', [toolbar, chartBody], {
      className: 'adm-comp-chart-card',
      sub: `${rangeLabel(data.range)} · ${data.grain === 'minute' ? '按分钟采样点展示' : '按小时均值展示'} · 悬停或点按曲线查看精确时刻`,
      actions: segmented(
        range,
        COMP_RANGES,
        (value) => go({ compRange: value === '24h' ? null : value }, true, true),
        '曲线时间范围',
      ),
    })
  }

  const paintDailyCard = (data: CompetitorPayload) => {
    const rows = data.daily ?? []
    const content = rows.length
      ? h('div', { class: 'adm-table-wrap' },
          h('table', { class: 'adm-table' },
            h('thead', null,
              h('tr', null,
                h('th', null, '日期'),
                h('th', { class: 'num' }, '最高总在线'),
                h('th', { class: 'num' }, '最高联机'),
                h('th', { class: 'num' }, '平均总在线'),
                h('th', { class: 'num' }, '平均联机'),
                h('th', { class: 'num' }, '平均单人'),
                h('th', { class: 'num' }, '采样数'))),
            h('tbody', null,
              rows.map((row) =>
                h('tr', null,
                  h('td', { class: 'adm-nowrap' }, row.day),
                  h('td', { class: 'num' }, row.peakTotal != null ? `${fmt.int(row.peakTotal)}（${shortTime(iso(row.peakAt))}）` : '—'),
                  h('td', { class: 'num' }, fmt.int(row.peakOnline)),
                  h('td', { class: 'num' }, fmt.num(row.avgTotal)),
                  h('td', { class: 'num' }, fmt.num(row.avgOnline)),
                  h('td', { class: 'num' }, fmt.num(row.avgSolo)),
                  h('td', { class: 'num' }, fmt.int(row.samples)))))))
      : emptyState('暂无分日汇总数据', '随着定时采集运行，这里会按北京时间汇总每天的在线峰值与均值')
    return card('每日在线统计', content, { sub: '按北京时间（Asia/Shanghai）分日统计' })
  }

  const paintRecentCard = (data: CompetitorPayload) => {
    const recent = data.recent ?? []
    if (!recent.length) return null
    const table = h('div', { class: 'adm-table-wrap' },
      h('table', { class: 'adm-table adm-table--dense' },
        h('thead', null,
          h('tr', null,
            h('th', null, '采样时间'),
            h('th', { class: 'num' }, '总在线'),
            h('th', { class: 'num' }, '联机'),
            h('th', { class: 'num' }, '单人'),
            h('th', { class: 'num' }, '上限'),
            h('th', { class: 'num' }, '接口耗时'))),
        h('tbody', null,
          recent.map((row) =>
            h('tr', null,
              h('td', { class: 'adm-nowrap' }, when(iso(row.ts))),
              h('td', { class: 'num' }, fmt.int(num(row.total))),
              h('td', { class: 'num' }, fmt.int(num(row.online))),
              h('td', { class: 'num' }, fmt.int(num(row.solo))),
              h('td', { class: 'num' }, fmt.int(num(row.maxPlayers))),
              h('td', { class: 'num' }, fmt.ms(num(row.latencyMs))))))))
    const details = h('details', { class: 'adm-comp-recent' },
      h('summary', null, `查看最近 ${recent.length} 条原始分钟采样`),
      table)
    return card('原始采样记录', details, { sub: '来自 GET https://nanningol.com/v1/population 的分钟落库记录' })
  }

  let lastJson = ''
  const load = async (first: boolean) => {
    if (first) rootSlot.replaceChildren(skeleton(6))
    try {
      const data = await api<CompetitorPayload>(`admin/competitor?range=${encodeURIComponent(range)}`)
      if (!isCurrent()) return
      stamp.textContent = `30s 自动刷新 · ${shortTime(new Date())}`
      const serialized = JSON.stringify(data)
      if (!first && serialized === lastJson) return
      lastJson = serialized
      rootSlot.replaceChildren(
        h('div', { class: 'adm-overview-top' }, paintLiveHero(data), paintSummaryCard(data)),
        paintChartCard(data),
        paintDailyCard(data),
        ...[paintRecentCard(data)].filter((node): node is HTMLElement => node != null),
      )
      labelTables(rootSlot)
    } catch (error) {
      if (!isCurrent()) return
      if (onAuthError(error)) return
      if (first) {
        rootSlot.replaceChildren(errorState(error, () => void load(true)))
      } else {
        stamp.textContent = `自动刷新失败：${error instanceof Error ? error.message : '请求失败'}`
      }
    }
  }

  void load(true)
  const timer = window.setInterval(() => {
    if (document.visibilityState === 'visible' && !document.querySelector('dialog.adm-dialog')) {
      void load(false)
    }
  }, 30_000)
  setRefreshTimer(timer)
}
