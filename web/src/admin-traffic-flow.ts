/**
 * 管理后台「交通 › 车流」页（IDOK-1164）：服务端（rt）城市车流的实时运行数据，每 2 秒刷新。
 * 接口：GET admin/traffic/live（server/mp-admin.mjs 转发 rt 的 /admin/traffic），
 * 单车状态机快照：GET admin/traffic/live?id=<车辆 id>。最简表格，样式由后续视觉设计补。
 */
import type {TrafficPageDeps} from './admin-traffic'

type Live = {
  enabled: boolean
  ready: boolean
  lastError: string | null
  status?: {state: string; error?: string | null}
  network: number
  now?: number
  worldHour?: number
  players?: number
  observers?: number
  vehicles?: number
  peds?: number
  scale?: number
  demand?: number
  cap?: number
  liveCap?: number
  tick?: {lastMs: number; p50: number; p95: number; encodeP50: number; encodeP95: number; samples: number}
  counters?: {spawned: number; despawned: number; deadlockRemoved: number; trimmed: number; ticks: number}
  violations?: {redRun: number; stopLine: number; crosswalk: number}
  deadlock?: {l2: number; l3: number; waitSec: number}
  deadlocks?: {level?: number; vehicle: number; x: number; z: number; wait?: number; at: number}[]
  recentViolations?: {kind?: string; vehicle: number; x: number; z: number; at: number}[]
  regions?: {cell: string; vehicles: number; moving: number; waiting: number; peds: number}[]
  junctions?: {junction: number; signal: number; x: number; z: number; queued: number; longest: number; lanes: number}[]
  rt?: {
    ticks: number
    overruns: number
    frames: number
    dropped: number
    downlink: {avg: number; max: number; players: number}
  }
}

const time = (ms: number) => new Date(ms).toLocaleTimeString('zh-CN', {hour12: false})
const STATE: Record<string, string> = {
  loading: '加载路网中',
  retrying: '路网加载失败，重试中',
  ready: '运行中',
  down: '已停止',
  disabled: '未启用',
  timeout: '无响应',
}

export function trafficFlowPage(d: TrafficPageDeps): void {
  const {h, card} = d
  const slot = h('div', {class: 'adm-stack'}, d.skeleton(8))
  const lookup = h('div', {class: 'adm-stack'})
  d.main.append(slot, lookup)
  const table = (head: string[], rows: (string | number)[][]) =>
    h(
      'table',
      {class: 'adm-table'},
      h('thead', null, h('tr', null, ...head.map(text => h('th', null, text)))),
      h('tbody', null, ...rows.map(row => h('tr', null, ...row.map(cell => h('td', null, String(cell)))))),
    )
  const paint = (data: Live) => {
    const state = data.status?.state ?? (data.ready ? 'ready' : 'down')
    const {tick: t, counters, violations, deadlock} = data
    if (!data.ready || !t || !counters || !violations || !deadlock)
      return slot.replaceChildren(
        d.emptyState(
          `服务端车流：${STATE[state] ?? state}`,
          data.lastError ?? data.status?.error ?? '玩家此时都在跑本机车流（离线核心）',
        ),
      )
    const summary = table(
      [
        '在线玩家',
        '车辆',
        '行人',
        '密度系数',
        'tick p50 / p95',
        '编码 p50 / p95',
        '下行 平均 / 最高',
        '丢帧',
        '超时 tick',
      ],
      [
        [
          `${data.players}（观察 ${data.observers}）`,
          `${data.vehicles} / 上限 ${data.liveCap ?? data.cap}（最高 ${data.cap}）`,
          data.peds ?? 0,
          `${data.scale}（需求 ${data.demand}）`,
          `${t.p50} / ${t.p95} ms`,
          `${t.encodeP50} / ${t.encodeP95} ms`,
          `${((data.rt?.downlink.avg ?? 0) / 1024).toFixed(2)} / ${((data.rt?.downlink.max ?? 0) / 1024).toFixed(2)} KB/s`,
          data.rt?.dropped ?? 0,
          data.rt?.overruns ?? 0,
        ],
      ],
    )
    const counts = table(
      ['生成', '回收', '死锁移除', '闯红灯', '越停止线', '横道未让行', '死锁 L2 / L3', '死锁累计等待'],
      [
        [
          counters.spawned,
          counters.despawned,
          counters.deadlockRemoved,
          violations.redRun,
          violations.stopLine,
          violations.crosswalk,
          `${deadlock.l2} / ${deadlock.l3}`,
          `${deadlock.waitSec} s`,
        ],
      ],
    )
    const regions = table(
      ['区域（512 m 格）', '车辆', '行驶', '停着', '行人'],
      (data.regions ?? []).map(r => [r.cell, r.vehicles, r.moving, r.waiting, r.peds]),
    )
    const junctions = table(
      ['路口', '信号', '位置', '排队车辆', '最长一条车道', '有排队的车道'],
      (data.junctions ?? []).map(j => [j.junction, j.signal, `(${j.x}, ${j.z})`, j.queued, j.longest, j.lanes]),
    )
    const deadlocks = table(
      ['时间', '级别', '车辆', '位置', '等待'],
      (data.deadlocks ?? []).map(e => [
        time(e.at),
        e.level ?? '—',
        e.vehicle,
        `(${e.x}, ${e.z})`,
        e.wait == null ? '—' : `${e.wait} s`,
      ]),
    )
    slot.replaceChildren(
      card('交通 › 车流', [summary, counts], {
        sub: `${STATE[state]} · 路网 ${data.network} · 世界时间 ${data.worldHour} 时 · 每 2 秒刷新 · ${time(data.now ?? Date.now())}`,
      }),
      card('各区域', regions, {sub: '按 512 m 格统计，车辆最多的 60 格'}),
      card('路口排队', junctions, {sub: '信号路口进口道上停着的车'}),
      card('死锁事件', deadlocks, {sub: '最近 30 条；L3 = 视野外移除'}),
    )
  }
  // 单车状态机快照
  const input = h('input', {type: 'number', placeholder: '车辆 id', class: 'adm-input'}) as HTMLInputElement
  const out = h('pre', {class: 'adm-pre'}, '输入车辆 id（死锁事件里的「车辆」列）')
  const query = () => {
    const id = Number(input.value)
    if (!Number.isInteger(id) || id <= 0) return
    d.api<{entity: unknown}>(`admin/traffic/live?id=${id}`)
      .then(data => {
        out.textContent = data.entity ? JSON.stringify(data.entity, null, 2) : `没有 #${id}（已回收或 id 不对）`
      })
      .catch(error => {
        out.textContent = String(error)
      })
  }
  input.addEventListener('keydown', event => {
    if (event.key === 'Enter') query()
  })
  const button = h('button', {class: 'adm-btn'}, '查询')
  button.addEventListener('click', query)
  lookup.append(card('单车状态', [h('div', null, input, button), out]))
  let first = true
  const load = () =>
    d
      .api<Live>('admin/traffic/live')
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
