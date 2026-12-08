/**
 * 管理后台「交通」视图的公用部件（IDOK-1160）：指标卡、路口地图（SVG，北在上）、灯色标签、
 * 单个路口的相位时间条、单个实体的状态卡。信号页（admin-traffic.ts）和车流页（admin-traffic-flow.ts）共用。
 */
const SVG = 'http://www.w3.org/2000/svg'

type Attrs = Record<string, string | number>
function svg<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Attrs = {}, ...children: (Node | string)[]) {
  const node = document.createElementNS(SVG, tag)
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value))
  node.append(...children)
  return node
}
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
const STAGE_FILL: Record<string, string> = {green: '#2f9e6a', yellow: '#d49a1c', red: '#c4492f', off: '#9a9a92'}

export function stagePill(stage: string, text: string): HTMLElement {
  const tone = STAGE_TONE[stage] ?? 'off'
  return el(
    'span',
    `adm-tr-stage adm-tr-stage--${tone}${stage === 'flash' || stage === 'night' ? ' is-blink' : ''}`,
    text,
  )
}

export type MapPoint = {
  key: string | number
  x: number
  z: number
  /** 半径，地图像素（按视口缩放前） */
  r: number
  tone: 'green' | 'yellow' | 'red' | 'off' | 'queue' | 'deadlock' | 'violation'
  title: string
}
export type MapCell = {x: number; z: number; size: number; value: number}

/**
 * 路口地图：世界坐标 x 向东、z 向南，所以北在上、和游戏小地图同向。`cells` 画成热力方格（车辆数），
 * `points` 画成圆点；点击圆点调用 `onPick(key)`，`selected` 的点加一圈描边。
 */
export function trafficMap(opts: {
  points: MapPoint[]
  cells?: MapCell[]
  selected?: string | number | null
  onPick?: (key: string | number) => void
  legend?: [string, MapPoint['tone']][]
}): HTMLElement {
  const xs = [...opts.points.map(p => p.x), ...(opts.cells ?? []).flatMap(c => [c.x, c.x + c.size])]
  const zs = [...opts.points.map(p => p.z), ...(opts.cells ?? []).flatMap(c => [c.z, c.z + c.size])]
  const wrap = el('div', 'adm-tr-map')
  if (!xs.length) {
    wrap.append(el('p', 'adm-sub', '没有可显示的位置'))
    return wrap
  }
  const pad = 260
  const minX = Math.min(...xs) - pad,
    maxX = Math.max(...xs) + pad
  const minZ = Math.min(...zs) - pad,
    maxZ = Math.max(...zs) + pad
  const width = maxX - minX,
    height = maxZ - minZ
  // 圆点半径按地图大小换算：r=1 约为地图宽度的 0.45%
  const unit = Math.max(width, height) * 0.0045
  const root = svg('svg', {
    viewBox: `${minX} ${minZ} ${width} ${height}`,
    preserveAspectRatio: 'xMidYMid meet',
    role: 'img',
    'aria-label': '路口地图（北在上）',
  })
  const peak = Math.max(1, ...(opts.cells ?? []).map(c => c.value))
  for (const cell of opts.cells ?? []) {
    const rect = svg('rect', {
      x: cell.x,
      y: cell.z,
      width: cell.size,
      height: cell.size,
      class: 'adm-tr-cell',
      'fill-opacity': (0.12 + 0.68 * (cell.value / peak)).toFixed(3),
    })
    rect.append(svg('title', {}, `${cell.value} 辆`))
    root.append(rect)
  }
  // 1 km 比例尺，左下角
  const barY = maxZ - pad * 0.45
  root.append(
    svg('line', {x1: minX + pad * 0.4, y1: barY, x2: minX + pad * 0.4 + 1000, y2: barY, class: 'adm-tr-scale'}),
    svg(
      'text',
      {x: minX + pad * 0.4, y: barY - unit * 1.6, class: 'adm-tr-scale-text', 'font-size': unit * 3.2},
      '1 km',
    ),
    svg(
      'text',
      {x: maxX - pad * 0.95, y: minZ + pad * 0.85, class: 'adm-tr-scale-text', 'font-size': unit * 3.2},
      '北 ↑',
    ),
  )
  for (const point of [...opts.points].sort((a, b) => b.r - a.r)) {
    const r = point.r * unit
    const shape =
      point.tone === 'deadlock'
        ? svg('path', {
            d: `M${point.x - r} ${point.z - r}L${point.x + r} ${point.z + r}M${point.x + r} ${point.z - r}L${point.x - r} ${point.z + r}`,
            class: 'adm-tr-x',
            'stroke-width': unit * 0.9,
          })
        : svg('circle', {
            cx: point.x,
            cy: point.z,
            r,
            class: `adm-tr-dot adm-tr-dot--${point.tone}`,
            'stroke-width': unit * 0.5,
            fill: STAGE_FILL[point.tone] ?? '',
          })
    shape.append(svg('title', {}, point.title))
    if (point.key === opts.selected) {
      root.append(
        svg('circle', {cx: point.x, cy: point.z, r: r + unit * 1.4, class: 'adm-tr-ring', 'stroke-width': unit * 0.6}),
      )
    }
    if (opts.onPick) {
      shape.setAttribute('tabindex', '0')
      shape.classList.add('is-pickable')
      const pick = () => opts.onPick?.(point.key)
      shape.addEventListener('click', pick)
      shape.addEventListener('keydown', event => {
        if ((event as KeyboardEvent).key === 'Enter') pick()
      })
    }
    root.append(shape)
  }
  wrap.append(root)
  if (opts.legend?.length) {
    wrap.append(
      el(
        'div',
        'adm-tr-legend',
        ...opts.legend.map(([text, tone]) => el('span', `adm-tr-key adm-tr-key--${tone}`, text)),
      ),
    )
  }
  return wrap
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
