/**
 * 管理后台「交通 › 信号」页（IDOK-1161）：全城信号路口的方案版本、周期、相位差、当前相位和下一次变灯时间，
 * 每 2 秒刷新。接口：GET admin/traffic/signals（server/traffic-admin.mjs，求值用 lib/traffic-core/signals.mjs）。
 * 样式沿用后台通用表格；灯色可视化由后续视觉设计补。
 */
import type {FunnelPageDeps} from './admin-funnel'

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

export function trafficPage(d: TrafficPageDeps): void {
  const {h, card} = d
  const slot = h('div', {class: 'adm-stack'}, d.skeleton(8))
  d.main.append(slot)
  const paint = (data: Snapshot) => {
    if (!data.junctions.length)
      return slot.replaceChildren(
        d.emptyState('还没有信号方案', '需要 lib/signal-plans.json（scripts/export-signal-plans.mjs）'),
      )
    const rows = data.junctions.map(j =>
      h(
        'tr',
        null,
        h(
          'td',
          null,
          j.streets.join(' / ') || '—',
          h('div', {class: 'adm-sub'}, `#${j.group} · (${Math.round(j.x)}, ${Math.round(j.z)})`),
        ),
        h('td', null, `${j.cycle} s`),
        h(
          'td',
          null,
          `${j.offset} s`,
          j.wave ? h('div', {class: 'adm-sub'}, `绿波 ${j.wave.street} · ${j.wave.metres} m`) : null,
        ),
        h('td', null, j.phases.map(p => `${KIND[p.kind] ?? p.kind} ${p.green}`).join(' → ')),
        h('td', null, `${j.phase + 1} · ${KIND[j.kind ?? ''] ?? '—'}`),
        h('td', {'data-stage': j.stage}, STAGE[j.stage] ?? j.stage),
        h('td', null, `${j.remaining.toFixed(1)} s`, h('div', {class: 'adm-sub'}, time(j.nextChangeAt))),
        h('td', null, `圆 ${j.heads.round ?? 0} · 箭头 ${j.heads.left ?? 0} · 行人 ${j.heads.ped ?? 0}`),
        h('td', null, `${j.crosswalks}（推断 ${j.inferredCrosswalks}）`),
        h('td', null, j.nightFlash ? '是' : '否'),
      ),
    )
    slot.replaceChildren(
      card(
        '交通 › 信号',
        h(
          'table',
          {class: 'adm-table'},
          h(
            'thead',
            null,
            h(
              'tr',
              null,
              ...[
                '路口',
                '周期',
                '相位差',
                '方案（绿灯秒）',
                '当前相位',
                '灯色',
                '下次变灯',
                '灯头',
                '人行横道',
                '夜间黄闪',
              ].map(text => h('th', null, text)),
            ),
          ),
          h('tbody', null, ...rows),
        ),
        {
          sub: `方案版本 ${data.version ?? '—'} · ${data.junctions.length} 个路口 · 世界时间 ${hour(data.worldHour)} · 每 2 秒刷新 · ${time(data.now)}`,
        },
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
