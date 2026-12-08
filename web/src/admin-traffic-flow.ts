/**
 * 管理后台「交通 › 车流」页（IDOK-1164）：服务端（rt）城市车流的实时运行数据，每 2 秒刷新。
 * 接口：GET admin/traffic/live（server/mp-admin.mjs 转发 rt 的 /admin/traffic），
 * 单车状态机快照：GET admin/traffic/live?id=<车辆 id>。
 * IDOK-1160：指标卡（超预算标红），车流地图（真实底图 + 路网，512 m 格热力 + 路口排队圈 + 死锁叉 + 违规点，点地图上的叉查车），
 * 下面各区域 / 路口排队 / 死锁三张表，单车状态卡按字段排开。部件在 admin-traffic-view.ts。
 */
import type {TrafficPageDeps} from './admin-traffic'
import {createTrafficMap, type MapPoint} from './admin-traffic-map'
import {entityCard, trafficKpis} from './admin-traffic-view'

/** rt 预算（IDOK-1164）：50 人时交通 tick p95 ≤ 15 ms，单人下行 ≤ 12 KB/s。 */
const TICK_BUDGET_MS = 15
const DOWNLINK_BUDGET_KB = 12
const CELL_M = 512
const ENTITY_LABELS: Record<string, string> = {
  id: '编号',
  kind: '类型',
  x: 'x',
  z: 'z',
  yaw: '朝向',
  v: '速度 m/s',
  a: '加速度',
  s: '车道内位置',
  lateral: '横向偏移',
  intent: '意图',
  waitKind: '在等',
  stoppedFor: '已停 s',
  indicator: '转向灯',
  brake: '刹车灯',
  committed: '已进路口',
  yellowGo: '黄灯通过',
  hold: '被拦停',
  waitFor: '等的车',
  pullOver: '靠边',
  edge: '所在车道 / 连接',
  laneChange: '换道',
  route: '路线',
}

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
  const tables = h('div', {class: 'adm-stack'})
  d.main.append(slot, lookup, tables)
  // 地图只建一次：刷新时只换叠加层，缩放和平移保持
  const map = createTrafficMap({
    label: '车流地图（北在上）',
    onPick: key => {
      if (typeof key === 'number') {
        input.value = String(key)
        query()
      }
    },
    legend: [
      ['车辆密度（512 m 格）', 'off'],
      ['路口排队', 'queue'],
      ['死锁', 'deadlock'],
      ['违规', 'violation'],
    ],
  })
  const table = (head: string[], rows: (string | number)[][]) =>
    h(
      'table',
      {class: 'adm-table'},
      h('thead', null, h('tr', null, ...head.map(text => h('th', null, text)))),
      h(
        'tbody',
        null,
        ...rows.map(row => h('tr', null, ...row.map((cell, i) => h('td', {'data-label': head[i]}, String(cell))))),
      ),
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
    const kb = (bytes: number) => bytes / 1024
    const violationTotal = violations.redRun + violations.stopLine + violations.crosswalk
    const kpis = trafficKpis([
      {label: '在线玩家', value: data.players ?? 0, sub: `观察 ${data.observers ?? 0}`},
      {label: '车辆', value: data.vehicles ?? 0, sub: `上限 ${data.liveCap ?? data.cap}`},
      {label: '行人', value: data.peds ?? 0},
      {
        label: 'tick p95',
        value: `${t.p95} ms`,
        sub: `p50 ${t.p50} ms · 预算 ${TICK_BUDGET_MS}`,
        tone: t.p95 > TICK_BUDGET_MS ? 'bad' : 'good',
      },
      {
        label: '单人下行',
        value: `${kb(data.rt?.downlink.avg ?? 0).toFixed(1)} KB/s`,
        sub: `最高 ${kb(data.rt?.downlink.max ?? 0).toFixed(1)} · 预算 ${DOWNLINK_BUDGET_KB}`,
        tone: kb(data.rt?.downlink.avg ?? 0) > DOWNLINK_BUDGET_KB ? 'bad' : 'good',
      },
      {
        label: '违规',
        value: violationTotal,
        sub: `闯红灯 ${violations.redRun} · 越线 ${violations.stopLine} · 横道 ${violations.crosswalk}`,
        tone: violationTotal > 0 ? 'bad' : 'good',
      },
      {
        label: '死锁 L2 / L3',
        value: `${deadlock.l2} / ${deadlock.l3}`,
        sub: `累计等待 ${deadlock.waitSec} s`,
        tone: deadlock.l3 > 0 ? 'warn' : undefined,
      },
    ])
    const cells = (data.regions ?? []).flatMap(r => {
      const [cx, cz] = r.cell.split('_').map(Number)
      return Number.isFinite(cx) && Number.isFinite(cz)
        ? [{x: cx * CELL_M, z: cz * CELL_M, size: CELL_M, value: r.vehicles}]
        : []
    })
    const points: MapPoint[] = [
      ...(data.junctions ?? []).map(j => ({
        key: `j${j.junction}`,
        x: j.x,
        z: j.z,
        r: 1.2 + Math.min(4, Math.sqrt(j.queued)),
        tone: 'queue' as const,
        title: `路口 ${j.junction}：排队 ${j.queued} 辆，最长 ${j.longest}`,
      })),
      ...(data.recentViolations ?? []).map((e, i) => ({
        key: `v${i}`,
        x: e.x,
        z: e.z,
        r: 1,
        tone: 'violation' as const,
        title: `${time(e.at)} ${e.kind ?? '违规'} · 车 ${e.vehicle}`,
      })),
      ...(data.deadlocks ?? []).map(e => ({
        key: e.vehicle,
        x: e.x,
        z: e.z,
        r: 1.6,
        tone: 'deadlock' as const,
        title: `${time(e.at)} 死锁 L${e.level ?? '?'} · 车 ${e.vehicle}（点击查看）`,
      })),
    ]
    map.update({cells, points})
    const regions = table(
      ['区域（512 m 格）', '车辆', '行驶', '停着', '行人'],
      (data.regions ?? []).slice(0, 20).map(r => [r.cell, r.vehicles, r.moving, r.waiting, r.peds]),
    )
    const junctions = table(
      ['路口', '信号', '位置', '排队车辆', '最长一条车道', '有排队的车道'],
      [...(data.junctions ?? [])]
        .sort((a, b) => b.queued - a.queued)
        .slice(0, 15)
        .map(j => [j.junction, j.signal, `(${j.x}, ${j.z})`, j.queued, j.longest, j.lanes]),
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
    const wrap = (node: HTMLElement) => h('div', {class: 'adm-table-wrap'}, node)
    slot.replaceChildren(
      card('交通 › 车流', [kpis, map.el], {
        sub: `${STATE[state]} · 路网 ${data.network} · 世界时间 ${data.worldHour} 时 · 每 2 秒刷新 · ${time(data.now ?? Date.now())}`,
      }),
    )
    tables.replaceChildren(
      h(
        'div',
        {class: 'adm-grid-2'},
        card('路口排队', wrap(junctions), {
          sub: '信号路口进口道上停着的车，排队最多的 15 个',
          className: 'adm-card--flush',
        }),
        card('死锁事件', wrap(deadlocks), {sub: '最近 30 条；L3 = 视野外移除', className: 'adm-card--flush'}),
      ),
      card('各区域', wrap(regions), {sub: '按 512 m 格统计，车辆最多的 20 格', className: 'adm-card--flush'}),
      card('运行计数', wrap(counts)),
      card('运行明细', wrap(summary)),
    )
  }
  // 单车状态机快照
  const input = h('input', {type: 'number', placeholder: '车辆 id', class: 'adm-input'}) as HTMLInputElement
  const out = h('div', {class: 'adm-tr-entity-out'}, h('p', {class: 'adm-sub'}, '输入车辆 id，或点地图上的死锁叉'))
  const query = () => {
    const id = Number(input.value)
    if (!Number.isInteger(id) || id <= 0) return
    d.api<{entity: unknown}>(`admin/traffic/live?id=${id}`)
      .then(data => {
        out.replaceChildren(
          data.entity && typeof data.entity === 'object'
            ? entityCard(data.entity as Record<string, unknown>, ENTITY_LABELS)
            : h('p', {class: 'adm-sub'}, `没有 #${id}（已回收或 id 不对）`),
        )
      })
      .catch(error => {
        out.replaceChildren(h('p', {class: 'adm-sub'}, String(error)))
      })
  }
  input.addEventListener('keydown', event => {
    if (event.key === 'Enter') query()
  })
  const button = h('button', {class: 'adm-btn'}, '查询')
  button.addEventListener('click', query)
  lookup.append(card('单车状态', [h('div', {class: 'adm-tr-query'}, input, button), out]))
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
