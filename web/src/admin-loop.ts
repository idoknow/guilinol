/**
 * 管理后台「玩法循环」页（IDOK-938）：米粉外卖等任务线的第一单完成率、第二单接单率、每人送达单数、失败结构，
 * 按版本切分对比每次玩法改动前后。接口：GET admin/funnel?view=loop&from&to&line&group=all|device|build|os&cohort=new|all
 * （docs/telemetry.md「玩法循环」）。后台工具函数由 admin.ts 注入，和 admin-funnel.ts 同一套。
 */
import type {FunnelPageDeps} from './admin-funnel'

type Reasons = Record<string, number>
type LoopGroup = {
  label: string; sessions: number; takers: number; firstDone: number; secondOrder: number; spend30: number
  attempts: number; done: number; fail: number; abandon: number; unfinished: number; ended: number
  reasons: Reasons; medianSec: number | null; medianSoup: number | null
}
type LoopData = {line: string; group: string; cohort: string; total: LoopGroup; items: LoopGroup[]; missions: LoopGroup[]}

const LINES: [string, string][] = [['noodle', '米粉外卖'], ['errand', '跑腿'], ['taxi', '出租'], ['race', '夜赛']]
const GROUPS: [string, string][] = [['build', '版本'], ['device', '设备'], ['os', '系统'], ['all', '不切分']]
const COHORTS: [string, string][] = [['new', '首次访问'], ['all', '全部会话']]
const REASON_TEXT: Record<string, string> = {timeout: '超时', spill: '洒光', brake: '急刹洒光', crash: '摔车洒光', user: '主动放弃', other: '其他'}

/** 目标（IDOK-938 第 1 步，Rock 2026-12-06 认可）。ratio 为比例，perTaker 为单数。 */
const TARGETS = {firstDone: .6, secondOrder: .45, perTaker: 2, abandon: .2}

const ratio = (n: number, d: number) => d > 0 ? n / d : null
const pct = (r: number | null) => r === null ? '—' : `${(r * 100).toFixed(r < .1 ? 1 : 0)}%`
const int = (n: number) => Math.round(n).toLocaleString('zh-CN')
const clock = (s: number | null) => s === null ? '—' : `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`

function kpis(g: LoopGroup) {
  return {
    firstDone: ratio(g.firstDone, g.takers),
    secondOrder: ratio(g.secondOrder, g.firstDone),
    perTaker: g.takers ? g.done / g.takers : null,
    abandon: ratio(g.abandon, g.ended),
    spend30: ratio(g.spend30, g.firstDone),
  }
}

export function loopPage(d: FunnelPageDeps): void {
  const {h, card} = d
  const pick = (list: [string, string][], key: string, dflt: string) => list.some(([k]) => k === d.param(key)) ? d.param(key)! : dflt
  const line = pick(LINES, 'line', 'noodle'), group = pick(GROUPS, 'group', 'build'), cohort = pick(COHORTS, 'cohort', 'new')
  const lineName = LINES.find(([k]) => k === line)![1]
  const controls = h('div', {class: 'adm-toolbar'},
    h('label', null, h('span', null, '任务线'), d.segmented(line, LINES, value => d.go({line: value}), '任务线')),
    h('label', null, h('span', null, '人群'), d.segmented(cohort, COHORTS, value => d.go({cohort: value}), '人群')),
    h('label', null, h('span', null, '切分'), d.segmented(group, GROUPS, value => d.go({group: value}), '切分')))
  const totalSlot = h('div'), splitSlot = h('div'), missionSlot = h('div')
  d.main.append(card(`玩法循环 · ${lineName}`, [controls, totalSlot], {
    sub: `${d.rangeLabel} · ${cohort === 'new' ? '首次访问的会话' : '全部会话'}；「接单者」为这段时间接过${lineName}的会话。绿 = 达到目标，红 = 未达到`,
  }))
  if (group !== 'all') d.main.append(card(`按${GROUPS.find(([k]) => k === group)![1]}对比`, splitSlot, {
    sub: group === 'build' ? '每次玩法改动随版本发布，这里看改动前后同一指标的变化；样本少于 30 个接单者的行仅供参考' : '最多 8 组',
  }))
  d.main.append(card('每条路线', missionSlot, {sub: '难度调参用：完成率低、用时长或汤量低的路线先看'}))
  const load = () => d.api<LoopData>('admin/funnel?' + d.rangeQuery({view: 'loop', line, group, cohort}))

  d.async(totalSlot, load, data => {
    const t = data.total
    if (!t.takers) return d.emptyState(`这段时间还没有${lineName}的接单记录`, '玩法循环遥测随版本发布后才开始有数据')
    const k = kpis(t)
    const tile = (title: string, value: string, ok: boolean | null, foot: string, target: string) =>
      h('div', {class: `adm-retention-tile adm-loop-tile${ok === null ? '' : ok ? ' is-ok' : ' is-bad'}`},
        h('span', null, title), h('b', null, value), h('small', null, foot), h('small', {class: 'adm-loop-target'}, target))
    const failTotal = t.fail + t.abandon + t.unfinished
    const parts = [...Object.entries(t.reasons), ['unfinished', t.unfinished] as [string, number]].filter(([, n]) => n > 0)
      .sort((a, b) => b[1] - a[1])
    return [
      h('div', {class: 'adm-retention adm-loop-kpis'},
        tile('第一单完成率', pct(k.firstDone), k.firstDone === null ? null : k.firstDone >= TARGETS.firstDone,
          `${int(t.firstDone)} / ${int(t.takers)} 个接单者`, `目标 ≥ ${pct(TARGETS.firstDone)}`),
        tile('第二单接单率', pct(k.secondOrder), k.secondOrder === null ? null : k.secondOrder >= TARGETS.secondOrder,
          `送达第一单后 5 分钟内又接单 ${int(t.secondOrder)} / ${int(t.firstDone)}`, `目标 ≥ ${pct(TARGETS.secondOrder)}`),
        tile('每个接单者送达', k.perTaker === null ? '—' : `${k.perTaker.toFixed(2)} 单`, k.perTaker === null ? null : k.perTaker >= TARGETS.perTaker,
          `共送达 ${int(t.done)} 单`, `目标 ≥ ${TARGETS.perTaker.toFixed(1)} 单`),
        tile('主动放弃占比', pct(k.abandon), k.abandon === null ? null : k.abandon <= TARGETS.abandon,
          `${int(t.abandon)} / ${int(t.ended)} 单`, `护栏 ≤ ${pct(TARGETS.abandon)}`),
        tile('送达后 30 分钟内消费', pct(k.spend30), null, `${int(t.spend30)} / ${int(t.firstDone)}；看「下一个目标」有没有用`, '比基线提升')),
      h('div', {class: 'adm-loop-facts'},
        h('span', null, '打开页面 ', h('b', null, int(t.sessions))),
        h('span', null, '接单率 ', h('b', null, pct(ratio(t.takers, t.sessions)))),
        h('span', null, '送达中位用时 ', h('b', null, clock(t.medianSec))),
        h('span', null, '送达中位汤量 ', h('b', null, t.medianSoup === null ? '—' : `${Math.round(t.medianSoup)}%`))),
      failTotal ? h('div', {class: 'adm-loop-fails'},
        h('span', {class: 'adm-loop-fails-title'}, `没送到 ${int(failTotal)} 单`),
        h('div', {class: 'adm-loop-bar'}, parts.map(([r, n]) =>
          h('i', {class: `r-${r}`, style: `flex:${n}`, title: `${r === 'unfinished' ? '关页面 / 没结束' : REASON_TEXT[r] ?? r} ${n}`}))),
        h('div', {class: 'adm-loop-legend'}, parts.map(([r, n]) =>
          h('span', null, h('i', {class: `r-${r}`}), `${r === 'unfinished' ? '关页面 / 没结束' : REASON_TEXT[r] ?? r} ${pct(ratio(n, failTotal))}`)))) : null,
    ]
  }, d.skeleton(4))

  if (group !== 'all') d.async(splitSlot, load, data => {
    if (!data.items.length) return d.emptyState('这段时间没有数据')
    const cell = (r: number | null, ok: boolean | null, sub: string) =>
      h('td', {class: `num adm-loop-cell${ok === null ? '' : ok ? ' is-ok' : ' is-bad'}`}, h('b', null, r === null ? '—' : pct(r)), h('small', null, sub))
    return h('div', {class: 'adm-table-wrap'}, h('table', {class: 'adm-table'},
      h('thead', null, h('tr', null,
        h('th', null, GROUPS.find(([k]) => k === group)![1]), h('th', {class: 'num'}, '接单者'),
        h('th', {class: 'num'}, '第一单完成'), h('th', {class: 'num'}, '第二单接单'), h('th', {class: 'num'}, '人均送达'),
        h('th', {class: 'num'}, '主动放弃'), h('th', {class: 'num'}, '送达中位用时'))),
      h('tbody', null, data.items.map(g => {
        const k = kpis(g), few = g.takers < 30
        return h('tr', {class: few ? 'is-few' : ''},
          h('td', null, group === 'build' || g.label === 'unknown' ? g.label : d.label(group, g.label)),
          h('td', {class: 'num'}, int(g.takers), few ? h('small', null, ' 样本少') : null),
          cell(k.firstDone, k.firstDone === null || few ? null : k.firstDone >= TARGETS.firstDone, `${g.firstDone}/${g.takers}`),
          cell(k.secondOrder, k.secondOrder === null || few ? null : k.secondOrder >= TARGETS.secondOrder, `${g.secondOrder}/${g.firstDone}`),
          h('td', {class: 'num'}, k.perTaker === null ? '—' : k.perTaker.toFixed(2)),
          cell(k.abandon, k.abandon === null || few ? null : k.abandon <= TARGETS.abandon, `${g.abandon}/${g.ended}`),
          h('td', {class: 'num'}, clock(g.medianSec)))
      }))))
  }, d.skeleton(4))

  d.async(missionSlot, load, data => {
    if (!data.missions.length) return d.emptyState('这段时间没有接单记录')
    return h('div', {class: 'adm-table-wrap'}, h('table', {class: 'adm-table'},
      h('thead', null, h('tr', null, h('th', null, '路线'), h('th', {class: 'num'}, '接单'), h('th', {class: 'num'}, '送达率'),
        h('th', {class: 'num'}, '中位用时'), h('th', {class: 'num'}, '中位汤量'), h('th', null, '没送到的原因'))),
      h('tbody', null, data.missions.map(m => h('tr', null,
        h('td', null, m.label), h('td', {class: 'num'}, int(m.attempts)),
        h('td', {class: 'num'}, pct(ratio(m.done, m.attempts))),
        h('td', {class: 'num'}, clock(m.medianSec)),
        h('td', {class: 'num'}, m.medianSoup === null ? '—' : `${Math.round(m.medianSoup)}%`),
        h('td', null, [...Object.entries(m.reasons), ['unfinished', m.unfinished] as [string, number]].filter(([, n]) => n > 0)
          .map(([r, n]) => `${r === 'unfinished' ? '没结束' : REASON_TEXT[r] ?? r} ${n}`).join(' · ') || '—'))))))
  }, d.skeleton(3))
}
