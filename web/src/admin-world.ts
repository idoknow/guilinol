/**
 * 管理后台「世界 › 时间与天气」：全服时辰（服务端时钟）、联机时各区县的天气（服务端按区县拉的桂林真实天气，
 * 联机玩家看到的就是它），以及时辰/天气核对拒绝入账的记录。
 * 接口：GET admin/world（server/world-admin.mjs）。区县范围：lib/weather-regions.json。见 docs/world-time.md。
 */
import './admin-world.css'
import regionsData from '../../lib/weather-regions.json'
import type {RegionWeather, WeatherRegionsData, WorldWeatherPayload} from '../../lib/weather-regions'
import {clockText, weatherRemainingMs} from '../../lib/world-time'
import type {TrafficPageDeps} from './admin-traffic'

type Reject = {
  code: string
  refId: string
  delta: number
  clientAt: number | null
  serverAt: number
  detail: Record<string, unknown> | null
  uid: number | null
  nickname: string | null
}
type Snapshot = {weather: WorldWeatherPayload; rejects: {day: number; users: number; recent: Reject[]}}

const REGIONS = regionsData as WeatherRegionsData
const SVG = 'http://www.w3.org/2000/svg'
const WEATHER: Record<string, string> = {clear: '晴', mist: '雾', rain: '雨'}
const SOURCE: Record<string, string> = {xiaomi: '小米天气', wcn: '中国天气网', world: '全服兜底'}
const REJECT: Record<string, string> = {
  WORLD_HOUR: '时辰与服务端不符',
  WORLD_WEATHER: '天气与服务端不符',
  WORLD_SESSION: '见证不在联机会话内',
  WORLD_TIME: '见证时刻不合理',
}
const ACHIEVEMENT: Record<string, string> = {
  car_night: '夜游桂林',
  flight_night: '夜航',
  fish_night: '夜钓',
  explore_night: '夜游全城',
  photo_night: '夜景摄影',
  photo_rain: '雨景摄影',
  photo_sunrise: '追光者',
  night_owl: '夜猫子',
}
const time = (ms: number) => new Date(ms).toLocaleTimeString('zh-CN', {hour12: false})
const stamp = (ms: number) =>
  new Date(ms).toLocaleString('zh-CN', {
    hour12: false,
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  })
const ago = (ms: number) => {
  const s = Math.max(0, Math.round(ms / 1000))
  return s < 90 ? `${s} 秒` : s < 5400 ? `${Math.round(s / 60)} 分钟` : `${(s / 3600).toFixed(1)} 小时`
}

function svg(tag: string, attrs: Record<string, string | number>, text?: string) {
  const node = document.createElementNS(SVG, tag)
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v))
  if (text !== undefined) node.textContent = text
  return node
}

function regionMap(weather: WorldWeatherPayload, selected: string | null, pick: (code: string) => void): HTMLElement {
  const wrap = document.createElement('div')
  wrap.className = 'adm-tr-map adm-wx-map'
  const [minX, minZ, maxX, maxZ] = REGIONS.bounds
  const pad = 1400
  const width = maxX - minX + pad * 2
  const height = maxZ - minZ + pad * 2
  const unit = Math.max(width, height) * 0.0045
  const font = unit * 2.2
  const root = svg('svg', {
    viewBox: `${minX - pad} ${minZ - pad} ${width} ${height}`,
    preserveAspectRatio: 'xMidYMid meet',
    role: 'img',
    'aria-label': '各区县当前天气地图（北在上）',
  })
  const byCode = new Map(weather.regions.map(r => [r.code, r]))
  for (const region of REGIONS.regions) {
    const w = byCode.get(region.code)
    const group = svg('g', {
      class: `adm-wx-region adm-wx--${w?.category ?? 'none'}${region.code === selected ? ' is-selected' : ''}${w?.stale ? ' is-stale' : ''}`,
      tabindex: 0,
      role: 'button',
      'aria-label': `${region.name} ${w ? WEATHER[w.category] : '无数据'}`,
      'data-region': region.code,
    })
    for (const ring of region.rings) group.append(svg('polygon', {points: ring.map(([x, z]) => `${x},${z}`).join(' ')}))
    const [lx, lz] = region.label
    group.append(
      svg('text', {x: lx, y: lz - font * 0.6, class: 'adm-wx-name', 'font-size': font * 3.4}, region.name),
      svg(
        'text',
        {x: lx, y: lz + font * 2.6, class: 'adm-wx-value', 'font-size': font * 2.8},
        w ? `${w.text ?? WEATHER[w.category]}${w.temp == null ? '' : ` ${Math.round(w.temp)}°`}` : '—',
      ),
    )
    group.append(
      svg('title', {}, `${region.name} · ${w ? `${WEATHER[w.category]} · ${SOURCE[w.source] ?? w.source}` : '无数据'}`),
    )
    group.addEventListener('click', () => pick(region.code))
    group.addEventListener('keydown', event => {
      if ((event as KeyboardEvent).key === 'Enter') pick(region.code)
    })
    root.append(group)
  }
  const barY = maxZ + pad * 0.75
  root.append(
    svg('line', {x1: minX, y1: barY, x2: minX + 5000, y2: barY, class: 'adm-tr-scale'}),
    svg('text', {x: minX, y: barY - font * 0.9, class: 'adm-tr-scale-text', 'font-size': font * 2.6}, '5 km'),
    svg(
      'text',
      {x: maxX - font * 6, y: minZ - pad * 0.25, class: 'adm-tr-scale-text', 'font-size': font * 2.6},
      '北 ↑',
    ),
  )
  const legend = document.createElement('div')
  legend.className = 'adm-wx-legend'
  for (const [key, text] of Object.entries(WEATHER)) {
    const item = document.createElement('span')
    item.className = `adm-wx-chip adm-wx--${key}`
    item.textContent = text
    legend.append(item)
  }
  const note = document.createElement('span')
  note.className = 'adm-sub'
  note.textContent = '虚线描边 = 上游没取到、沿用上次实况；区县范围裁到世界范围内'
  legend.append(note)
  wrap.append(root, legend)
  return wrap
}

export function worldPage(d: TrafficPageDeps): void {
  const {h, card} = d
  const slot = h('div', {class: 'adm-stack'}, d.skeleton(8))
  d.main.append(slot)
  let selected: string | null = null
  let last: Snapshot | null = null
  let fetchedAt = 0
  let clockNode: HTMLElement | null = null
  let spellNode: HTMLElement | null = null
  // 服务端此刻 = 快照里的 now + 拉到之后本机过去的时间（不读本机钟点）。
  const serverNow = () => (last ? last.weather.now + (performance.now() - fetchedAt) : Date.now())

  const detail = (w: RegionWeather | undefined, name: string) =>
    h(
      'div',
      {class: 'adm-tr-detail'},
      h(
        'div',
        {class: 'adm-tr-detail-head'},
        h('b', null, name),
        w ? h('span', {class: `adm-wx-chip adm-wx--${w.category}`}, WEATHER[w.category]) : null,
      ),
      w
        ? h(
            'dl',
            {class: 'adm-tr-entity'},
            ...(
              [
                ['天气', w.text ?? '—'],
                ['温度', w.temp == null ? '—' : `${w.temp} °C`],
                ['湿度', w.humidity == null ? '—' : `${w.humidity}%`],
                ['风速', w.wind == null ? '—' : `${w.wind} km/h`],
                ['来源', `${SOURCE[w.source] ?? w.source}${w.stale ? '（沿用上次）' : ''}`],
                ['观测', w.observed ?? '—'],
                ['当前分类始于', w.source === 'world' ? '—' : `${stamp(w.since)}（${ago(serverNow() - w.since)}前）`],
                ['区县码', w.code],
              ] as [string, string][]
            ).map(([k, v]) => h('div', null, h('dt', null, k), h('dd', null, v))),
          )
        : d.emptyState('这个区县还没有天气'),
    )

  const rejectsCard = (data: Snapshot['rejects']) =>
    card(
      '时辰 / 天气核对拒绝',
      data.recent.length
        ? h(
            'div',
            {class: 'adm-table-wrap'},
            h(
              'table',
              {class: 'adm-table'},
              h('thead', null, h('tr', null, ...['时间', '玩家', '成就', '原因', '细节'].map(t => h('th', null, t)))),
              h(
                'tbody',
                null,
                data.recent.map(r => {
                  const id = (r.detail?.id as string | undefined) ?? r.refId.replace(/^achievement:/, '')
                  const extra = r.detail
                    ? [
                        r.detail.hour != null ? `全服 ${String(r.detail.hour)} 时` : null,
                        r.detail.server
                          ? `服务端 ${(r.detail.server as string[]).map(c => WEATHER[c] ?? c).join('/')}`
                          : null,
                        r.detail.client ? `客户端 ${WEATHER[r.detail.client as string] ?? r.detail.client}` : null,
                        typeof r.detail.ms === 'number' ? `见证 ${stamp(r.detail.ms)}` : null,
                      ]
                        .filter(Boolean)
                        .join(' · ')
                    : '—'
                  return h(
                    'tr',
                    null,
                    h('td', {'data-label': '时间'}, stamp(r.serverAt)),
                    h(
                      'td',
                      {'data-label': '玩家'},
                      r.nickname ?? '—',
                      h('div', {class: 'adm-sub'}, r.uid == null ? '' : `UID ${r.uid}`),
                    ),
                    h('td', {'data-label': '成就'}, ACHIEVEMENT[id] ?? id, h('div', {class: 'adm-sub'}, `¥${r.delta}`)),
                    h('td', {'data-label': '原因'}, REJECT[r.code] ?? r.code),
                    h('td', {'data-label': '细节'}, extra || '—'),
                  )
                }),
              ),
            ),
          )
        : d.emptyState('近期没有拒绝记录', '联机时达成的夜间/日出日落/凌晨/雨景成就，领奖时按服务端时钟和区县天气核对'),
      {sub: `近 24 小时 ${data.day} 笔 · ${data.users} 个账号 · 拒绝入账并留痕，不计分`},
    )

  const tickClock = () => {
    if (!last) return
    const now = serverNow()
    if (clockNode) clockNode.textContent = clockText(now)
    if (spellNode) spellNode.textContent = `${Math.ceil(weatherRemainingMs(now) / 1000)} s 后换段`
  }

  const paint = (data: Snapshot) => {
    last = data
    const w = data.weather
    if (!selected || !w.regions.some(r => r.code === selected)) selected = w.regions[0]?.code ?? null
    const pick = (code: string) => {
      selected = code
      if (last) paint(last)
    }
    const live = w.regions.filter(r => r.source !== 'world' && !r.stale).length
    const counts = (c: string) => w.regions.filter(r => r.category === c).length
    clockNode = h('b', null, clockText(serverNow()))
    spellNode = h('span', {class: 'adm-delta'}, '')
    const kpis = h(
      'div',
      {class: 'adm-kpis adm-kpis--small adm-tr-kpis'},
      h(
        'div',
        {class: 'adm-kpi'},
        h('span', {class: 'adm-kpi-label'}, '全服时辰'),
        clockNode,
        h('span', {class: 'adm-delta'}, '1 游戏小时 = 1 分钟'),
      ),
      h(
        'div',
        {class: 'adm-kpi'},
        h('span', {class: 'adm-kpi-label'}, '各区县 晴 / 雾 / 雨'),
        h('b', null, `${counts('clear')} / ${counts('mist')} / ${counts('rain')}`),
      ),
      h(
        'div',
        {class: 'adm-kpi'},
        h('span', {class: 'adm-kpi-label'}, '实况在线'),
        h('b', {class: live === w.regions.length ? 'is-good' : 'is-bad'}, `${live} / ${w.regions.length}`),
        h('span', {class: 'adm-delta'}, w.updatedAt ? `上游 ${time(w.updatedAt)} 刷新` : '上游还没成功过'),
      ),
      h(
        'div',
        {class: 'adm-kpi'},
        h('span', {class: 'adm-kpi-label'}, '单机全服天气'),
        h('b', null, WEATHER[w.world] ?? w.world),
        spellNode,
      ),
      h(
        'div',
        {class: 'adm-kpi'},
        h('span', {class: 'adm-kpi-label'}, '核对拒绝（24 h）'),
        h('b', {class: data.rejects.day ? 'is-bad' : ''}, String(data.rejects.day)),
        h('span', {class: 'adm-delta'}, `${data.rejects.users} 个账号`),
      ),
    )
    const chosen = w.regions.find(r => r.code === selected)
    const name = REGIONS.regions.find(r => r.code === selected)?.name ?? '—'
    const rows = w.regions.map(r => {
      const row = h(
        'tr',
        {class: r.code === selected ? 'is-selected adm-tr-row' : 'adm-tr-row', tabindex: 0},
        h('td', {'data-label': '区县'}, r.name),
        h(
          'td',
          {'data-label': '天气'},
          h('span', {class: `adm-wx-chip adm-wx--${r.category}`}, WEATHER[r.category]),
          ` ${r.text ?? ''}`,
        ),
        h('td', {'data-label': '温度'}, r.temp == null ? '—' : `${r.temp} °C`),
        h('td', {'data-label': '湿度 / 风'}, `${r.humidity ?? '—'}% · ${r.wind ?? '—'} km/h`),
        h('td', {'data-label': '来源'}, `${SOURCE[r.source] ?? r.source}${r.stale ? '（沿用上次）' : ''}`),
        h('td', {'data-label': '观测'}, r.observed ?? '—'),
      )
      row.addEventListener('click', () => pick(r.code))
      row.addEventListener('keydown', event => {
        if ((event as KeyboardEvent).key === 'Enter') pick(r.code)
      })
      return row
    })
    slot.replaceChildren(
      card(
        '世界 › 时间与天气',
        [kpis, h('div', {class: 'adm-tr-split'}, regionMap(w, selected, pick), detail(chosen, name))],
        {sub: `联机玩家按所在区县看到这里的天气；时辰是全服时钟 · 每 30 秒刷新 · 服务端 ${time(w.now)}`},
      ),
      card(
        '各区县',
        h(
          'div',
          {class: 'adm-table-wrap'},
          h(
            'table',
            {class: 'adm-table'},
            h(
              'thead',
              null,
              h('tr', null, ...['区县', '天气', '温度', '湿度 / 风', '来源', '观测'].map(t => h('th', null, t))),
            ),
            h('tbody', null, rows),
          ),
        ),
        {sub: `区县范围来自 OpenStreetMap（${REGIONS.regions.length} 个与世界范围相交的区县）`},
      ),
      rejectsCard(data.rejects),
    )
    tickClock()
  }

  let ticks = 0
  const load = () =>
    d
      .api<Snapshot>('admin/world')
      .then(data => {
        fetchedAt = performance.now()
        paint(data)
      })
      .catch(error => {
        if (!last) slot.replaceChildren(d.errorState(error, load))
      })
  void load()
  // 每秒走一次钟（只改两段文字），每 30 秒重新拉一次快照。
  const repeat = d.every
  repeat(() => {
    ticks++
    if (ticks % 30 === 0) void load()
    else tickClock()
  }, 1000)
}
