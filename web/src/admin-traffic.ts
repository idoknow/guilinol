/**
 * 管理后台「交通 › 信号」页（IDOK-1161）：全城信号路口的方案版本、周期、相位差、当前相位和下一次变灯时间，
 * 每 2 秒刷新。接口：GET admin/traffic/signals（server/traffic-admin.mjs，求值用 lib/traffic-core/signals.mjs）。
 * IDOK-1160：上方指标卡，左边路口地图（真实底图 + 路网，按当前灯色上色，点选路口），右边选中路口的状态卡（相位时间条、
 * 灯头和人行横道），下面全表（点一行同样选中）。部件在 admin-traffic-view.ts。
 */
import type {FunnelPageDeps} from './admin-funnel'
import {createTrafficMap} from './admin-traffic-map'
import {phaseBar, stagePill, trafficKpis, STAGE_TONE} from './admin-traffic-view'

export interface TrafficPageDeps {
  main: HTMLElement
  h: FunnelPageDeps['h']
  card: FunnelPageDeps['card']
  api: <T>(path: string) => Promise<T>
  emptyState: (text: string, hint?: string) => HTMLElement
  errorState: (error: unknown, retry: () => void) => HTMLElement
  skeleton: (rows?: number) => HTMLElement
  /** Calls `run` every `ms` while the page is visible (the admin shell clears it on navigation). */
  every: (run: () => void, ms: number) => void
}

type Junction = {
  group: number
  nodes: number[]
  streets: string[]
  x: number
  z: number
  cycle: number
  offset: number
  wave: {street: string; after: number; metres: number} | null
  nightFlash: boolean
  phases: {kind: string; green: number; yellow: number; allRed: number; ped: number}[]
  heads: Record<string, number>
  crosswalks: number
  inferredCrosswalks: number
  phase: number
  kind: string | null
  stage: string
  night: boolean
  remaining: number
  nextChangeAt: number
}
type Snapshot = {version: string | null; now: number; worldHour: number; junctions: Junction[]}

const KIND: Record<string, string> = {main: '直行', left: '左转箭头', ped: '行人专用'}
const STAGE: Record<string, string> = {
  green: '绿',
  flash: '绿闪',
  yellow: '黄',
  allRed: '全红',
  night: '夜间黄闪',
  off: '—',
}
const time = (ms: number) => new Date(ms).toLocaleTimeString('zh-CN', {hour12: false})
const hour = (h: number) =>
  `${String(Math.floor(h)).padStart(2, '0')}:${String(Math.floor((h % 1) * 60)).padStart(2, '0')}`

/** Seconds into the cycle at this snapshot, from the current phase, stage and seconds left (null at night). */
function cycleAt(j: Junction, flash = 3): number | null {
  if (j.stage === 'night' || j.stage === 'off') return null
  let start = 0
  for (let i = 0; i < j.phase; i++) start += j.phases[i].green + j.phases[i].yellow + j.phases[i].allRed
  const p = j.phases[j.phase]
  if (!p) return null
  const end =
    j.stage === 'green'
      ? p.green - Math.min(flash, p.green)
      : j.stage === 'flash'
        ? p.green
        : j.stage === 'yellow'
          ? p.green + p.yellow
          : p.green + p.yellow + p.allRed
  return start + end - j.remaining
}

export function trafficPage(d: TrafficPageDeps): void {
  const {h, card} = d
  const slot = h('div', {class: 'adm-stack'}, d.skeleton(8))
  d.main.append(slot)
  let selected: number | null = null
  let last: Snapshot | null = null
  // 地图只建一次：刷新时只换叠加点，缩放和平移保持
  const map = createTrafficMap({
    label: '信号路口地图（北在上）',
    onPick: key => {
      selected = Number(key)
      if (last) paint(last)
    },
    legend: [
      ['绿 / 绿闪', 'green'],
      ['黄 / 夜间黄闪', 'yellow'],
      ['全红', 'red'],
    ],
  })
  const detail = (j: Junction) =>
    h(
      'div',
      {class: 'adm-tr-detail'},
      h(
        'div',
        {class: 'adm-tr-detail-head'},
        h('b', null, j.streets.join(' / ') || `路口 #${j.group}`),
        stagePill(j.stage, `${STAGE[j.stage] ?? j.stage} · ${j.remaining.toFixed(0)} s`),
      ),
      h(
        'p',
        {class: 'adm-sub'},
        `#${j.group} · (${Math.round(j.x)}, ${Math.round(j.z)}) · 下次变灯 ${time(j.nextChangeAt)}`,
      ),
      phaseBar(
        j.phases.map(p => ({...p, label: KIND[p.kind] ?? p.kind})),
        cycleAt(j),
      ),
      h(
        'dl',
        {class: 'adm-tr-entity'},
        ...(
          [
            ['周期', `${j.cycle} s`],
            ['当前相位', `${j.phase + 1} · ${KIND[j.kind ?? ''] ?? '—'}`],
            ['相位差', `${j.offset} s`],
            ['绿波', j.wave ? `${j.wave.street} · ${j.wave.metres} m` : '—'],
            ['圆灯', j.heads.round ?? 0],
            ['左转箭头', j.heads.left ?? 0],
            ['行人灯', j.heads.ped ?? 0],
            ['人行横道', `${j.crosswalks}（推断 ${j.inferredCrosswalks}）`],
            ['夜间黄闪', j.nightFlash ? '是' : '否'],
          ] as [string, string | number][]
        ).map(([k, v]) => h('div', null, h('dt', null, k), h('dd', null, String(v)))),
      ),
    )
  const paint = (data: Snapshot) => {
    last = data
    if (!data.junctions.length)
      return slot.replaceChildren(
        d.emptyState('还没有信号方案', '需要 lib/signal-plans.json（scripts/export-signal-plans.mjs）'),
      )
    if (selected === null || !data.junctions.some(j => j.group === selected)) selected = data.junctions[0].group
    const pick = (group: number) => {
      selected = group
      if (last) paint(last)
    }
    const count = (tone: string) => data.junctions.filter(j => STAGE_TONE[j.stage] === tone).length
    const kpis = trafficKpis([
      {label: '信号路口', value: data.junctions.length},
      {label: '主相位放行中', value: count('green'), tone: 'good'},
      {label: '黄灯 / 全红', value: `${count('yellow')} / ${count('red')}`},
      {label: '夜间黄闪', value: data.junctions.filter(j => j.stage === 'night').length, sub: hour(data.worldHour)},
      {label: '左转箭头路口', value: data.junctions.filter(j => (j.heads.left ?? 0) > 0).length},
    ])
    map.update({
      points: data.junctions.map(j => ({
        key: j.group,
        x: j.x,
        z: j.z,
        r: 2.2,
        tone: (STAGE_TONE[j.stage] ?? 'off') as 'green',
        title: `${j.streets.join(' / ') || j.group} · ${STAGE[j.stage] ?? j.stage}`,
      })),
      selected,
    })
    const chosen = data.junctions.find(j => j.group === selected) ?? data.junctions[0]
    const rows = data.junctions.map(j => {
      const row = h(
        'tr',
        {class: j.group === selected ? 'is-selected adm-tr-row' : 'adm-tr-row', tabindex: 0},
        h(
          'td',
          {'data-label': '路口'},
          j.streets.join(' / ') || '—',
          h('div', {class: 'adm-sub'}, `#${j.group} · (${Math.round(j.x)}, ${Math.round(j.z)})`),
        ),
        h('td', {'data-label': '灯色'}, stagePill(j.stage, STAGE[j.stage] ?? j.stage)),
        h(
          'td',
          {'data-label': '下次变灯'},
          `${j.remaining.toFixed(1)} s`,
          h('div', {class: 'adm-sub'}, time(j.nextChangeAt)),
        ),
        h('td', {'data-label': '当前相位'}, `${j.phase + 1} · ${KIND[j.kind ?? ''] ?? '—'}`),
        h('td', {'data-label': '周期'}, `${j.cycle} s`),
        h(
          'td',
          {'data-label': '相位差'},
          `${j.offset} s`,
          j.wave ? h('div', {class: 'adm-sub'}, `绿波 ${j.wave.street} · ${j.wave.metres} m`) : null,
        ),
        h(
          'td',
          {'data-label': '方案（绿灯秒）'},
          j.phases.map(p => `${KIND[p.kind] ?? p.kind} ${p.green}`).join(' → '),
        ),
        h(
          'td',
          {'data-label': '灯头'},
          `圆 ${j.heads.round ?? 0} · 箭头 ${j.heads.left ?? 0} · 行人 ${j.heads.ped ?? 0}`,
        ),
      )
      row.addEventListener('click', () => pick(j.group))
      row.addEventListener('keydown', event => {
        if ((event as KeyboardEvent).key === 'Enter') pick(j.group)
      })
      return row
    })
    slot.replaceChildren(
      card('交通 › 信号', [kpis, h('div', {class: 'adm-tr-split'}, map.el, detail(chosen))], {
        sub: `方案版本 ${data.version ?? '—'} · 世界时间 ${hour(data.worldHour)} · 每 2 秒刷新 · ${time(data.now)}`,
      }),
      card(
        '全部路口',
        h(
          'div',
          {class: 'adm-table-wrap'},
          h(
            'table',
            {class: 'adm-table'},
            h(
              'thead',
              null,
              h(
                'tr',
                null,
                ...['路口', '灯色', '下次变灯', '当前相位', '周期', '相位差', '方案（绿灯秒）', '灯头'].map(text =>
                  h('th', null, text),
                ),
              ),
            ),
            h('tbody', null, ...rows),
          ),
        ),
        {className: 'adm-card--flush', sub: '点一行在上面查看'},
      ),
    )
  }
  let first = true
  const load = () =>
    d
      .api<Snapshot>('admin/traffic/signals')
      .then(data => {
        first = false
        paint(data)
      })
      .catch(error => {
        if (first) slot.replaceChildren(d.errorState(error, load))
      })
  load()
  d.every(load, 2000)
}
