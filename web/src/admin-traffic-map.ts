/**
 * 管理后台「交通」页的地图（IDOK-1160）：真实底图 + 路网 + 叠加点，信号页和车流页共用。
 *   - 底图：世界包 overview.png（按 manifest.extent 铺开，和「在线玩家」「探索热力」同一张）；
 *   - 路网：roads/graph.json.gz 在 worker（admin-roads-worker.ts）里解析成路段，按道路等级画在 canvas 上，
 *     缩小时先隐去内部道路和支路；鼠标悬停路段显示路名、等级、车道数和限速；
 *   - 叠加层：SVG 画热力格、圆点、死锁叉，点击圆点调 `onPick(key)`；
 *   - 操作：滚轮 / 双指缩放、拖动平移、双击放大，按钮放大缩小、「适配」（框住当前数据）、「全城」。
 * 世界坐标 x 向东、z 向南，所以北在上，和游戏小地图同向。页面每次刷新调用 `update()`，视野保持不变。
 */
import './admin-traffic.css'

const SVG = 'http://www.w3.org/2000/svg'
type Attrs = Record<string, string | number>
function svg<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Attrs = {}, ...children: (Node | string)[]) {
  const node = document.createElementNS(SVG, tag)
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value))
  node.append(...children)
  return node
}
function el<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text = '') {
  const node = document.createElement(tag)
  node.className = className
  if (text) node.textContent = text
  return node
}

export type MapPoint = {
  key: string | number
  x: number
  z: number
  /** 半径，约 3.2 px 一个单位（不随缩放变化） */
  r: number
  tone: 'green' | 'yellow' | 'red' | 'off' | 'queue' | 'deadlock' | 'violation'
  title: string
}
export type MapCell = {x: number; z: number; size: number; value: number}
export type MapData = {points: MapPoint[]; cells?: MapCell[]; selected?: string | number | null}

/** admin-roads-worker.ts 交回的路网：路段按 tier 排好，offsets[t]..offsets[t+1] 是第 t 层。 */
type RoadNet = {
  count: number
  lanes: number
  bbox: [number, number, number, number]
  offsets: number[]
  coords: Float32Array
  tier: Uint8Array
  cls: Uint8Array
  limit: Uint8Array
  laneCount: Uint8Array
  oneway: Uint8Array
  street: Uint16Array
  names: string[]
  classes: string[]
}
type Manifest = {extent?: number[]; landmarks?: {name: string; position: number[]}[]}

const STAGE_FILL: Record<string, string> = {green: '#2f9e6a', yellow: '#d49a1c', red: '#c4492f', off: '#9a9a92'}
const CLASS_LABEL: Record<string, string> = {
  motorway: '高速公路',
  trunk: '快速路',
  primary: '主干道',
  secondary: '次干道',
  tertiary: '次干道（三级）',
  residential: '街巷',
  unclassified: '支路',
  living_street: '生活街道',
  service: '内部道路',
  cycleway: '非机动车道',
  motor: '机动车道',
  nonmotor: '非机动车道',
}
/** 每层：颜色、真实宽度（m）、最细像素、显示到每像素多少米为止 */
const TIER_STYLE = [
  {color: '#4a463f', width: 16, min: 1.7, upTo: Infinity},
  {color: '#6d675c', width: 11, min: 1.2, upTo: Infinity},
  {color: '#8f897d', width: 7, min: 0.8, upTo: 14},
  {color: '#ada79b', width: 5, min: 0.6, upTo: 5},
  {color: '#5f9a78', width: 3, min: 0.7, upTo: 5},
]
const PX_PER_UNIT = 3.2
const MIN_MPP = 0.12,
  MAX_MPP = 80
const GRID_M = 64
const NICE = [20, 50, 100, 200, 500, 1000, 2000, 5000, 10000]

let manifestPromise: Promise<Manifest | null> | null = null
function loadManifest() {
  manifestPromise ??= fetch('/world/manifest.json')
    .then(r => (r.ok ? (r.json() as Promise<Manifest>) : null))
    .catch(() => null)
  return manifestPromise
}
let roadsPromise: Promise<RoadNet> | null = null
function loadRoads() {
  roadsPromise ??= new Promise<RoadNet>((resolve, reject) => {
    const worker = new Worker(new URL('./admin-roads-worker.ts', import.meta.url), {type: 'module'})
    worker.onmessage = (event: MessageEvent<RoadNet | {error: string}>) => {
      worker.terminate()
      if ('error' in event.data) reject(Error(event.data.error))
      else resolve(event.data)
    }
    worker.onerror = event => {
      worker.terminate()
      reject(Error(event.message || '路网 worker 出错'))
    }
    worker.postMessage({url: '/world/roads/graph.json.gz'})
  }).catch(error => {
    roadsPromise = null // 下次进页面重试
    throw error
  })
  return roadsPromise
}
let overviewPromise: Promise<HTMLImageElement | null> | null = null
function loadOverview() {
  overviewPromise ??= new Promise(resolve => {
    const image = new Image()
    image.onload = () => resolve(image)
    image.onerror = () => resolve(null)
    image.src = '/world/overview.png'
  })
  return overviewPromise
}

/** 路段空间索引：64 m 格 → 路段下标，悬停查路名用。 */
function buildGrid(net: RoadNet) {
  const grid = new Map<number, number[]>()
  const key = (gx: number, gz: number) => (gx + 2048) * 4096 + (gz + 2048)
  for (let i = 0; i < net.count; i++) {
    const [x1, z1, x2, z2] = net.coords.subarray(i * 4, i * 4 + 4)
    const gx0 = Math.floor(Math.min(x1, x2) / GRID_M),
      gx1 = Math.floor(Math.max(x1, x2) / GRID_M)
    const gz0 = Math.floor(Math.min(z1, z2) / GRID_M),
      gz1 = Math.floor(Math.max(z1, z2) / GRID_M)
    for (let gx = gx0; gx <= gx1; gx++)
      for (let gz = gz0; gz <= gz1; gz++) {
        const k = key(gx, gz)
        const list = grid.get(k)
        if (list) list.push(i)
        else grid.set(k, [i])
      }
  }
  return {grid, key}
}

function distToSeg(px: number, pz: number, x1: number, z1: number, x2: number, z2: number) {
  const dx = x2 - x1,
    dz = z2 - z1
  const len = dx * dx + dz * dz
  const t = len ? Math.max(0, Math.min(1, ((px - x1) * dx + (pz - z1) * dz) / len)) : 0
  return Math.hypot(px - (x1 + t * dx), pz - (z1 + t * dz))
}

export interface TrafficMap {
  el: HTMLElement
  update(data: MapData): void
}

export function createTrafficMap(opts: {
  onPick?: (key: string | number) => void
  legend?: [string, MapPoint['tone']][]
  label?: string
}): TrafficMap {
  const wrap = el('div', 'adm-trm')
  const stage = el('div', 'adm-trm-stage')
  const canvas = document.createElement('canvas')
  canvas.className = 'adm-trm-canvas'
  const overlay = svg('svg', {class: 'adm-trm-overlay', role: 'img', 'aria-label': opts.label ?? '交通地图（北在上）'})
  overlay.setAttribute('preserveAspectRatio', 'none')
  const status = el('div', 'adm-trm-status', '路网加载中…')
  const tip = el('div', 'adm-tip adm-trm-tip')
  tip.hidden = true
  const scale = el('div', 'adm-trm-scale')
  const coord = el('div', 'adm-trm-coord')
  const north = el('div', 'adm-trm-north', '北 ↑')
  const tools = el('div', 'adm-trm-tools')
  const button = (text: string, title: string, run: () => void) => {
    const b = el('button', 'adm-trm-btn', text)
    b.type = 'button'
    b.title = title
    b.setAttribute('aria-label', title)
    b.addEventListener('click', event => {
      event.stopPropagation()
      run()
    })
    tools.append(b)
  }
  stage.append(canvas, overlay, status, tools, north, scale, coord, tip)
  wrap.append(stage)
  const legend = el('div', 'adm-tr-legend')
  for (const [text, tone] of opts.legend ?? []) legend.append(el('span', `adm-tr-key adm-tr-key--${tone}`, text))
  for (const [text, tier] of [
    ['主干道', 0],
    ['次干道', 1],
    ['支路 / 内部道路', 2],
  ] as const) {
    const key = el('span', 'adm-trm-road', text)
    key.style.setProperty('--road', TIER_STYLE[tier].color)
    legend.append(key)
  }
  legend.append(el('span', 'adm-trm-hint', '滚轮 / 双指缩放 · 拖动平移 · 悬停路段看路名'))
  wrap.append(legend)

  // 视野：中心 (cx, cz)，每像素米数 mpp
  let cx = 0,
    cz = 0,
    mpp = 10
  let width = 0,
    height = 0
  let fitted = false
  let data: MapData = {points: []}
  let net: RoadNet | null = null
  let index: ReturnType<typeof buildGrid> | null = null
  let manifest: Manifest | null = null
  let overview: HTMLImageElement | null = null

  const view = () => ({
    x0: cx - (width / 2) * mpp,
    z0: cz - (height / 2) * mpp,
    x1: cx + (width / 2) * mpp,
    z1: cz + (height / 2) * mpp,
  })
  const toWorld = (px: number, py: number) => ({x: cx + (px - width / 2) * mpp, z: cz + (py - height / 2) * mpp})

  function fitBox(x0: number, z0: number, x1: number, z1: number, pad = 0.08) {
    if (!width || !height || !Number.isFinite(x0)) return
    const w = Math.max(400, x1 - x0),
      h = Math.max(300, z1 - z0)
    cx = (x0 + x1) / 2
    cz = (z0 + z1) / 2
    mpp = clamp(Math.max(w / width, h / height) * (1 + pad * 2))
  }
  function dataBox() {
    const xs = [...data.points.map(p => p.x), ...(data.cells ?? []).flatMap(c => [c.x, c.x + c.size])]
    const zs = [...data.points.map(p => p.z), ...(data.cells ?? []).flatMap(c => [c.z, c.z + c.size])]
    return xs.length ? ([Math.min(...xs), Math.min(...zs), Math.max(...xs), Math.max(...zs)] as const) : null
  }
  function cityBox() {
    if (net) return net.bbox
    const e = manifest?.extent
    return e?.length === 4 ? ([e[0], e[1], e[0] + e[2], e[1] + e[3]] as const) : null
  }
  function fitData() {
    const box = dataBox() ?? cityBox()
    if (box) fitBox(...box)
    redraw()
  }
  function fitCity() {
    const box = cityBox()
    if (box) fitBox(...box, 0.02)
    redraw()
  }
  const clamp = (v: number) => Math.min(MAX_MPP, Math.max(MIN_MPP, v))
  function zoomAt(factor: number, px = width / 2, py = height / 2) {
    const before = toWorld(px, py)
    mpp = clamp(mpp / factor)
    const after = toWorld(px, py)
    cx += before.x - after.x
    cz += before.z - after.z
    redraw()
  }
  button('+', '放大', () => zoomAt(2))
  button('−', '缩小', () => zoomAt(0.5))
  button('适配', '框住当前数据', fitData)
  button('全城', '显示整个路网', fitCity)

  function drawBase() {
    const dpr = window.devicePixelRatio || 1
    const w = Math.round(width * dpr),
      h = Math.round(height * dpr)
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w
      canvas.height = h
    }
    const g = canvas.getContext('2d')
    if (!g) return
    g.setTransform(1, 0, 0, 1, 0, 0)
    g.clearRect(0, 0, w, h)
    const v = view()
    // 世界 → 像素：(x - x0) / mpp * dpr
    const k = dpr / mpp
    g.setTransform(k, 0, 0, k, -v.x0 * k, -v.z0 * k)
    const e = manifest?.extent
    if (overview && e?.length === 4) {
      g.globalAlpha = 0.5
      g.imageSmoothingEnabled = true
      g.drawImage(overview, e[0], e[1], e[2], e[3])
      g.globalAlpha = 1
    }
    if (!net) return
    g.lineCap = 'round'
    g.lineJoin = 'round'
    const margin = 20 * mpp
    const bx0 = v.x0 - margin,
      bx1 = v.x1 + margin,
      bz0 = v.z0 - margin,
      bz1 = v.z1 + margin
    for (let t = TIER_STYLE.length - 1; t >= 0; t--) {
      const style = TIER_STYLE[t]
      if (mpp > style.upTo) continue
      const from = net.offsets[t],
        to = net.offsets[t + 1]
      if (from >= to) continue
      const px = Math.max(style.min, style.width / mpp)
      // 主干道和次干道先描一圈浅色边，压在底图上更清楚
      const passes: [string, number][] =
        t <= 1
          ? [
              ['rgba(250,247,238,.85)', px + 1.6],
              [style.color, px],
            ]
          : [[style.color, px]]
      g.beginPath()
      const c = net.coords
      for (let i = from; i < to; i++) {
        const o = i * 4
        const x1 = c[o],
          z1 = c[o + 1],
          x2 = c[o + 2],
          z2 = c[o + 3]
        if ((x1 < bx0 && x2 < bx0) || (x1 > bx1 && x2 > bx1) || (z1 < bz0 && z2 < bz0) || (z1 > bz1 && z2 > bz1))
          continue
        g.moveTo(x1, z1)
        g.lineTo(x2, z2)
      }
      for (const [color, line] of passes) {
        g.strokeStyle = color
        g.lineWidth = line * mpp // 像素宽换成世界单位（当前变换会再乘回去）
        g.stroke()
      }
    }
  }

  function drawOverlay() {
    const v = view()
    overlay.setAttribute('viewBox', `${v.x0} ${v.z0} ${v.x1 - v.x0} ${v.z1 - v.z0}`)
    const unit = PX_PER_UNIT * mpp
    const nodes: SVGElement[] = []
    const peak = Math.max(1, ...(data.cells ?? []).map(c => c.value))
    for (const cell of data.cells ?? []) {
      const rect = svg('rect', {
        x: cell.x,
        y: cell.z,
        width: cell.size,
        height: cell.size,
        class: 'adm-tr-cell',
        'fill-opacity': (0.1 + 0.5 * (cell.value / peak)).toFixed(3),
      })
      rect.append(svg('title', {}, `${cell.value} 辆`))
      nodes.push(rect)
    }
    // 地标名：放大到每像素 ≤ 6 m 才写，互相挤的只写一个
    if (mpp <= 6) {
      const boxes: number[][] = []
      const font = 12 * mpp
      for (const mark of manifest?.landmarks ?? []) {
        const [x, , z] = mark.position
        if (x < v.x0 || x > v.x1 || z < v.z0 || z > v.z1 || !mark.name) continue
        const w = mark.name.length * font
        const box = [x - w / 2, z - font * 1.2, x + w / 2, z + font * 0.2]
        if (boxes.some(([a, b, c, d]) => box[0] < c && box[2] > a && box[1] < d && box[3] > b)) continue
        boxes.push(box)
        nodes.push(
          svg('text', {x, y: z, class: 'adm-trm-label', 'font-size': font, 'stroke-width': font * 0.3}, mark.name),
        )
      }
    }
    for (const point of [...data.points].sort((a, b) => b.r - a.r)) {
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
      if (point.key === data.selected)
        nodes.push(
          svg('circle', {
            cx: point.x,
            cy: point.z,
            r: r + unit * 1.4,
            class: 'adm-tr-ring',
            'stroke-width': unit * 0.6,
          }),
        )
      if (opts.onPick) {
        shape.setAttribute('tabindex', '0')
        shape.classList.add('is-pickable')
        const pick = () => opts.onPick?.(point.key)
        shape.addEventListener('click', () => {
          if (!dragged) pick()
        })
        shape.addEventListener('keydown', event => {
          if ((event as KeyboardEvent).key === 'Enter') pick()
        })
      }
      nodes.push(shape)
    }
    overlay.replaceChildren(...nodes)
  }

  function drawScale() {
    const metres = NICE.find(m => m / mpp >= 70) ?? NICE[NICE.length - 1]
    scale.style.setProperty('--w', `${Math.round(metres / mpp)}px`)
    scale.textContent = metres >= 1000 ? `${metres / 1000} km` : `${metres} m`
  }

  function redraw() {
    if (!width || !height) return
    drawBase()
    drawOverlay()
    drawScale()
  }

  function measure() {
    const box = stage.getBoundingClientRect()
    if (!box.width || !box.height) return
    const changed = Math.round(box.width) !== width || Math.round(box.height) !== height
    width = Math.round(box.width)
    height = Math.round(box.height)
    if (!fitted && (data.points.length || data.cells?.length)) {
      fitted = true
      fitData()
    } else if (changed) {
      const box = fitted ? null : cityBox()
      if (box) fitBox(...box, 0.02)
      redraw()
    }
  }
  new ResizeObserver(measure).observe(stage)

  // ── 拖动、缩放、悬停 ──
  const pointers = new Map<number, {x: number; y: number}>()
  let dragged = false
  let downAt: {x: number; y: number} | null = null
  let pinch: {dist: number} | null = null
  const local = (event: PointerEvent | WheelEvent | MouseEvent) => {
    const box = stage.getBoundingClientRect()
    return {x: event.clientX - box.left, y: event.clientY - box.top}
  }
  stage.addEventListener(
    'wheel',
    event => {
      event.preventDefault()
      const p = local(event)
      zoomAt(Math.exp(-event.deltaY * (event.deltaMode === 1 ? 0.05 : 0.0018)), p.x, p.y)
    },
    {passive: false},
  )
  stage.addEventListener('dblclick', event => {
    if ((event.target as Element).closest('.adm-trm-tools')) return
    const p = local(event)
    zoomAt(2, p.x, p.y)
  })
  stage.addEventListener('pointerdown', event => {
    if (event.button !== 0 || (event.target as Element).closest('.adm-trm-tools')) return
    const p = local(event)
    pointers.set(event.pointerId, p)
    downAt = p
    dragged = false
    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()]
      pinch = {dist: Math.hypot(a.x - b.x, a.y - b.y)}
    }
  })
  stage.addEventListener('pointermove', event => {
    const p = local(event)
    const prev = pointers.get(event.pointerId)
    if (prev) {
      if (!dragged && downAt && Math.hypot(p.x - downAt.x, p.y - downAt.y) > 4) {
        dragged = true
        stage.setPointerCapture(event.pointerId)
        stage.classList.add('is-dragging')
        tip.hidden = true
      }
      if (pointers.size >= 2 && pinch) {
        pointers.set(event.pointerId, p)
        const [a, b] = [...pointers.values()]
        const dist = Math.hypot(a.x - b.x, a.y - b.y)
        if (dist > 0 && pinch.dist > 0) zoomAt(dist / pinch.dist, (a.x + b.x) / 2, (a.y + b.y) / 2)
        pinch.dist = dist
        return
      }
      if (dragged) {
        cx -= (p.x - prev.x) * mpp
        cz -= (p.y - prev.y) * mpp
        pointers.set(event.pointerId, p)
        redraw()
        return
      }
    }
    hover(p, event.target as Element)
  })
  const release = (event: PointerEvent) => {
    pointers.delete(event.pointerId)
    if (pointers.size < 2) pinch = null
    if (!pointers.size) {
      stage.classList.remove('is-dragging')
      // click 在 pointerup 之后触发：拖过的这一下不算点选
      setTimeout(() => (dragged = false), 0)
    }
  }
  stage.addEventListener('pointerup', release)
  stage.addEventListener('pointercancel', release)
  stage.addEventListener('pointerleave', () => {
    tip.hidden = true
    coord.textContent = ''
  })

  function hover(p: {x: number; y: number}, target: Element) {
    const world = toWorld(p.x, p.y)
    coord.textContent = `x ${Math.round(world.x)} · z ${Math.round(world.z)}`
    if (target.closest('.adm-tr-dot, .adm-tr-x') || !net || !index) {
      tip.hidden = true
      return
    }
    const radius = 7 * mpp
    let best = -1,
      bestD = radius
    const gx0 = Math.floor((world.x - radius) / GRID_M),
      gx1 = Math.floor((world.x + radius) / GRID_M)
    const gz0 = Math.floor((world.z - radius) / GRID_M),
      gz1 = Math.floor((world.z + radius) / GRID_M)
    for (let gx = gx0; gx <= gx1; gx++)
      for (let gz = gz0; gz <= gz1; gz++)
        for (const i of index.grid.get(index.key(gx, gz)) ?? []) {
          if (mpp > TIER_STYLE[net.tier[i]].upTo) continue
          const o = i * 4
          const d = distToSeg(world.x, world.z, net.coords[o], net.coords[o + 1], net.coords[o + 2], net.coords[o + 3])
          if (d < bestD) {
            bestD = d
            best = i
          }
        }
    if (best < 0) {
      tip.hidden = true
      return
    }
    const cls = net.classes[net.cls[best]]
    const facts = [
      CLASS_LABEL[cls] ?? cls,
      `${net.laneCount[best]} 条车道${net.oneway[best] ? ' · 单行' : ''}`,
      net.limit[best] ? `限速 ${net.limit[best]} km/h` : '',
    ].filter(Boolean)
    const name = document.createElement('b')
    name.textContent = net.names[net.street[best]] || '无名道路'
    const sub = document.createElement('span')
    sub.textContent = facts.join(' · ')
    tip.replaceChildren(name, sub)
    tip.hidden = false
    tip.style.left = `${Math.min(Math.max(p.x, 90), width - 90)}px`
    tip.style.top = `${Math.min(p.y + 18, height - 50)}px`
  }

  // ── 异步资源：底图、地标、路网 ──
  void Promise.all([loadManifest(), loadOverview()]).then(([m, image]) => {
    manifest = m
    overview = image
    if (!fitted && !dataBox()) {
      const box = cityBox()
      if (box && width) fitBox(...box, 0.02)
    }
    redraw()
  })
  loadRoads()
    .then(roads => {
      net = roads
      index = buildGrid(roads)
      status.hidden = true
      redraw()
    })
    .catch(error => {
      status.textContent = `路网加载失败：${error instanceof Error ? error.message : error}（只显示底图）`
      status.classList.add('is-error')
    })

  return {
    el: wrap,
    update(next) {
      data = next
      if (!width) return measure()
      if (!fitted && (next.points.length || next.cells?.length)) {
        fitted = true
        return fitData()
      }
      drawOverlay()
    },
  }
}
