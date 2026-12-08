/**
 * 管理后台「交通」视图的公用部件（IDOK-1160）：指标卡、灯色标签、
 * 单个路口的相位时间条、单个实体的状态卡。信号页（admin-traffic.ts）和车流页（admin-traffic-flow.ts）共用；
 * 地图（真实底图 + 路网）在 admin-traffic-map.ts。
 */
function el<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, ...children: (Node | string | null)[]) {
  const node = document.createElement(tag)
  node.className = className
  for (const child of children) if (child !== null) node.append(child)
  return node
}

export type Tone = 'good' | 'bad' | 'warn' | undefined
export type Kpi = {label: string; value: string | number; sub?: string; tone?: Tone}

/** 一行指标卡（桌面自动换行，手机两列）。`tone` 给数值上色：good 绿、warn 黄、bad 红。 */
export function trafficKpis(items: Kpi[]): HTMLElement {
  return el(
    'div',
    'adm-kpis adm-kpis--small adm-tr-kpis',
    ...items.map(item => {
      const value = el('b', item.tone ? `is-${item.tone}` : '', String(item.value))
      return el(
        'div',
        'adm-kpi',
        el('span', 'adm-kpi-label', item.label),
        value,
        item.sub ? el('span', 'adm-delta', item.sub) : null,
      )
    }),
  )
}

/** 信号灯色 → 地图和标签用的颜色名（CSS 里 `.adm-tr-stage--<name>`）。 */
export const STAGE_TONE: Record<string, string> = {
  green: 'green',
  flash: 'green',
  yellow: 'yellow',
  allRed: 'red',
  night: 'yellow',
  off: 'off',
}

export function stagePill(stage: string, text: string): HTMLElement {
  const tone = STAGE_TONE[stage] ?? 'off'
  return el(
    'span',
    `adm-tr-stage adm-tr-stage--${tone}${stage === 'flash' || stage === 'night' ? ' is-blink' : ''}`,
    text,
  )
}

export type PhaseSpan = {kind: string; label: string; green: number; yellow: number; allRed: number}

/**
 * 一个周期的相位时间条：每个相位按 绿（含末尾绿闪 3 s）/ 黄 / 全红 分段，宽度按秒；
 * `at`（周期内秒数）处画一条竖线表示现在。夜间黄闪时 `at` 传 null。
 */
export function phaseBar(phases: PhaseSpan[], at: number | null, flash = 3): HTMLElement {
  const total = phases.reduce((sum, p) => sum + p.green + p.yellow + p.allRed, 0) || 1
  const pct = (sec: number) => `${((sec / total) * 100).toFixed(3)}%`
  const bar = el('div', 'adm-tr-phases')
  for (const phase of phases) {
    const solid = Math.max(0, phase.green - flash)
    const block = el('div', 'adm-tr-phase')
    block.style.width = pct(phase.green + phase.yellow + phase.allRed)
    const segments: [string, number][] = [
      ['green', solid],
      ['flash', phase.green - solid],
      ['yellow', phase.yellow],
      ['red', phase.allRed],
    ]
    const strip = el('div', 'adm-tr-phase-strip')
    for (const [tone, sec] of segments) {
      if (sec <= 0) continue
      const seg = el('span', `adm-tr-seg adm-tr-seg--${tone}`)
      seg.style.flexGrow = String(sec)
      strip.append(seg)
    }
    block.append(strip, el('span', 'adm-tr-phase-label', `${phase.label} ${phase.green}s`))
    bar.append(block)
  }
  if (at !== null) {
    const now = el('i', 'adm-tr-now')
    now.style.left = pct(Math.max(0, Math.min(total, at)))
    bar.append(now)
  }
  return bar
}

/** 单个实体的状态卡：标量字段按名-值网格排开，嵌套字段折叠成 JSON。 */
export function entityCard(entity: Record<string, unknown>, labels: Record<string, string> = {}): HTMLElement {
  const grid = el('dl', 'adm-tr-entity')
  const nested: [string, unknown][] = []
  for (const [key, value] of Object.entries(entity)) {
    if (value !== null && typeof value === 'object') {
      nested.push([key, value])
      continue
    }
    const shown =
      value === true
        ? '是'
        : value === false
          ? '否'
          : value == null
            ? '—'
            : typeof value === 'number'
              ? String(Math.round(value * 100) / 100)
              : String(value)
    grid.append(el('div', '', el('dt', '', labels[key] ?? key), el('dd', '', shown)))
  }
  const box = el('div', 'adm-tr-entity-box', grid)
  for (const [key, value] of nested) {
    const details = el('details', 'adm-tr-details', el('summary', '', labels[key] ?? key))
    details.append(el('pre', 'adm-pre', JSON.stringify(value, null, 2)))
    box.append(details)
  }
  return box
}
