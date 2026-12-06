/**
 * 管理后台「新手漏斗」页（IDOK-939）：打开页面 → 可操作 → 第一次移动 / 上车 / 接单 / 完成任务 / 消费，以及次日、7 日回访。
 * 接口：GET admin/funnel?view=play&from&to&group=all|device|referrer|build|os|browser&cohort=new|all（docs/telemetry.md「新手漏斗」）。
 * 后台的 h/card/async 等工具函数由 admin.ts 注入，避免继续加长 admin.ts。
 */
type Child = Node | string | number | null | undefined | false | Child[]
type Attrs = Record<string, string | number | boolean | EventListener | undefined | null>

type Step = {step: string; sessions: number}
type Retention = {visitors: number; d1: number; d1Eligible: number; d7: number; d7Eligible: number}
type Group = {label: string; steps: Step[]; retention: Retention}
type PlayFunnel = {group: string; cohort: string; steps: string[]; total: Group; items: Group[]}

export interface FunnelPageDeps {
  main: HTMLElement
  h: <K extends keyof HTMLElementTagNameMap>(tag: K, attrs?: Attrs | null, ...children: Child[]) => HTMLElementTagNameMap[K]
  card: (title: Child, body: Child | Child[], opts?: {actions?: Child | Child[]; className?: string; sub?: string}) => HTMLElement
  api: <T = any>(path: string) => Promise<T>
  async: <T>(slot: HTMLElement, load: () => Promise<T>, paint: (data: T) => Child | Child[], skel?: Node) => void
  segmented: (value: string, options: [string, string][], onpick: (value: string) => void, aria: string) => HTMLElement
  emptyState: (text: string, hint?: string) => HTMLElement
  skeleton: (rows?: number) => HTMLElement
  /** 维度取值的中文名（device=mobile → 手机）。 */
  label: (dim: string, value: unknown) => string
  param: (name: string) => string | null
  go: (next: Record<string, string | null>) => void
  rangeQuery: (extra: Record<string, string>) => URLSearchParams
  rangeLabel: string
}

export const STEP_TEXT: Record<string, string> = {
  open: '打开页面', playable: '可以操作', firstMove: '第一次移动', firstBoard: '第一次上车',
  firstJob: '第一次接单', firstMissionDone: '第一次完成任务', firstSpend: '第一次消费',
}
const GROUPS: [string, string][] = [['all', '不切分'], ['device', '设备'], ['referrer', '来源'], ['build', '版本'], ['os', '系统']]
const COHORTS: [string, string][] = [['new', '首次访问'], ['all', '全部会话']]
const pct = (n: number, d: number) => d > 0 ? `${(n / d * 100).toFixed(n / d < .1 ? 1 : 0)}%` : '—'
const int = (n: number) => Math.round(n).toLocaleString('zh-CN')

export function funnelPage(d: FunnelPageDeps): void {
  const {h, card} = d
  const group = GROUPS.some(([k]) => k === d.param('group')) ? d.param('group')! : 'device'
  const cohort = COHORTS.some(([k]) => k === d.param('cohort')) ? d.param('cohort')! : 'new'
  const controls = h('div', {class: 'adm-toolbar'},
    h('label', null, h('span', null, '人群'), d.segmented(cohort, COHORTS, value => d.go({cohort: value}), '人群')),
    h('label', null, h('span', null, '切分'), d.segmented(group, GROUPS, value => d.go({group: value}), '切分')))
  const totalSlot = h('div'), splitSlot = h('div')
  d.main.append(card('新手漏斗', [controls, totalSlot], {
    sub: `${d.rangeLabel} · ${cohort === 'new' ? '首次访问的会话' : '全部会话'}，按会话去重；百分比为占「打开页面」的比例，箭头为上一步到这一步的转化`,
  }))
  if (group !== 'all') d.main.append(card(`按${GROUPS.find(([k]) => k === group)![1]}切分`, splitSlot, {
    sub: '每格为占该组「打开页面」的比例，小字为会话数；最多 6 组，其余并入 other',
  }))
  const load = () => d.api<PlayFunnel>('admin/funnel?' + d.rangeQuery({view: 'play', group, cohort}))
  d.async(totalSlot, load, data => {
    const steps = data.total.steps
    const open = steps[0]?.sessions ?? 0
    if (!open) return d.emptyState('这段时间还没有打开页面的会话', '新步骤随版本发布后才开始有数据')
    // 找出转化最差的一步，标红提醒先看这里。
    let worst = -1, worstRate = 2
    steps.forEach((s, i) => {
      if (i === 0) return
      const prev = steps[i - 1].sessions
      const rate = prev > 0 ? s.sessions / prev : 1
      if (rate < worstRate) { worstRate = rate; worst = i }
    })
    const r = data.total.retention
    return [
      h('ol', {class: 'adm-funnel adm-funnel--play'}, steps.map((s, i) =>
        h('li', {class: i === worst ? 'is-worst' : ''},
          h('div', {class: 'adm-funnel-bar', style: `width:${Math.min(100, s.sessions > 0 ? Math.max(2, s.sessions / open * 100) : 0).toFixed(1)}%`}),
          h('span', {class: 'adm-funnel-label'}, STEP_TEXT[s.step] ?? s.step),
          h('span', {class: 'adm-funnel-num'}, int(s.sessions),
            i > 0 ? h('small', {title: '占打开页面的比例'}, ` ${pct(s.sessions, open)}`) : null,
            i > 0 ? h('small', {class: 'adm-funnel-step', title: '上一步到这一步的转化'}, ` ↘ ${pct(s.sessions, steps[i - 1].sessions)}`) : null)))),
      h('div', {class: 'adm-retention'},
        retentionTile(h, '次日回访', r.d1, r.d1Eligible, '首次访问后的下一个 UTC 日再次打开页面的访客'),
        retentionTile(h, '7 日回访', r.d7, r.d7Eligible, '首次访问后 1–7 个 UTC 日内再次打开页面的访客；首访满 8 天才计入，近 7 天范围内通常为空'),
        h('div', {class: 'adm-retention-note'}, `区间内首次访问 ${int(r.visitors)} 人；回访只统计观察窗口已结束的访客`)),
    ]
  }, d.skeleton(7))
  if (group === 'all') return
  d.async(splitSlot, load, data => {
    if (!data.items.length) return d.emptyState('这段时间没有数据')
    const head = data.steps.slice(1)
    return h('div', {class: 'adm-table-wrap'}, h('table', {class: 'adm-table adm-funnel-split'},
      h('thead', null, h('tr', null,
        h('th', null, GROUPS.find(([k]) => k === group)![1]),
        h('th', {class: 'num'}, '打开页面'),
        head.map(step => h('th', {class: 'num'}, STEP_TEXT[step] ?? step)),
        h('th', {class: 'num'}, '次日回访'), h('th', {class: 'num'}, '7 日回访'))),
      h('tbody', null, data.items.map(g => {
        const open = g.steps[0]?.sessions ?? 0
        return h('tr', null,
          h('td', null, group === 'build' || g.label === 'other' || g.label === 'unknown' ? g.label : d.label(group, g.label)),
          h('td', {class: 'num'}, int(open)),
          g.steps.slice(1).map(s => heatCell(h, s.sessions, open)),
          heatCell(h, g.retention.d1, g.retention.d1Eligible),
          heatCell(h, g.retention.d7, g.retention.d7Eligible))
      }))))
  }, d.skeleton(6))
}

function heatCell(h: FunnelPageDeps['h'], n: number, base: number) {
  const share = base > 0 ? n / base : 0
  return h('td', {class: 'num adm-fcell', style: `--heat:${share.toFixed(3)}`}, h('b', null, pct(n, base)), h('small', null, int(n)))
}

function retentionTile(h: FunnelPageDeps['h'], title: string, n: number, base: number, hint: string) {
  return h('div', {class: 'adm-retention-tile', title: hint},
    h('span', null, title), h('b', null, pct(n, base)), h('small', null, base ? `${int(n)} / ${int(base)} 人` : '观察窗口未结束，选更长时间范围'))
}
