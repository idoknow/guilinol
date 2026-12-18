/**
 * 富甲天下界面（五区）：左上钟点和四家名牌（胸像 + 名字 / 角色 + 现钱，点开看底细；样式在 seats.css），右上小地图（点开全图）和玩法 / 离桌，
 * 底中一句播报和唯一主动作；入座、地契、终局、玩法、某一家、全图几张弹层。
 */
import '../ui/input-mode'
import './seats.css'
import type {MapLive, MapShape, Weather} from './contract'
import {createCheer} from './cheer'
import {type MapArt, type TileMark, createMapArt, mapCanvas} from './minimap'
import type {PanelCtx} from './panels'
import {type DeedView, FJ_DISMISS, type SeatDetail, button, el, fillDeed, fillRules, fillSeat} from './sheets'

export type {DeedView, SeatDetail, TileMark}

export interface SeatView {
  name: string
  color: string
  cash: number
  out: boolean
  /** 手里的道具（短名） */
  items?: readonly string[]
  /** 角色名（竹筏艄公…）；还没选为空 */
  role?: string
  /** 绝技这一圈还能用 */
  ready?: boolean
  /** 困在芦笛岩还要停几回合 */
  stuck?: number
}
export interface RankView {
  name: string
  color: string
  worth: number
  face?: string
  /** 出局的不写身家，写这句 */
  note?: string
}
/** 钟点下面一行：旺季、下一季、涨价、打烊倒数 */
export interface ClockView {
  season: string
  next: string
  inflation: number
  left: number
}

const WEATHER: Record<Weather, string> = {clear: '晴', mist: '雾', rain: '雨'}
const num = (n: number) => Math.round(n).toLocaleString('zh-CN')
/** 小地图最多 20 帧/秒 */
const MAP_EVERY = 50

const ROLL_MS = 600
/** 滚到一半的数：先快后慢 */
function rolling(r: {from: number; to: number; t0: number}, now: number): number {
  const k = Math.min(1, (now - r.t0) / ROLL_MS)
  return r.from + (r.to - r.from) * (1 - (1 - k) ** 3)
}

function faceOf(url: string | undefined, cls = 'fj-face'): HTMLElement {
  const face = el('span', cls)
  if (url) {
    const img = el('img')
    img.src = url
    img.alt = ''
    face.append(img)
  }
  return face
}

/** 朱印落纸事件（冒泡），detail 是离落下还有几秒 */
export const FJ_STAMP = 'fj:stamp'

export function createHud(host: HTMLElement) {
  const root = el('div', 'fj fj-pre')
  const stage = el('div', 'fj-stage')

  // 左上：钟点 + 胸像栏
  const tl = el('div', 'fj-tl')
  const clock = el('div', 'fj-clock')
  const round = el('b')
  const hour = el('span')
  const trend = el('small')
  clock.append(round, hour, trend)
  const rail = el('ol', 'fj-rail')
  tl.append(clock, rail)

  // 右上：小地图 + 跟随 / 自由视角 + 玩法 / 离桌
  const tr = el('div', 'fj-tr')
  const mini = el('button', 'fj-mini')
  mini.type = 'button'
  mini.setAttribute('aria-label', '全图')
  const tools = el('div', 'fj-tools')
  const view = el('div', 'fj-view')
  view.setAttribute('role', 'group')
  view.setAttribute('aria-label', '视角')
  const followBtn = button('跟随'),
    freeBtn = button('自由')
  followBtn.title = '镜头跟着行动的人'
  freeBtn.title = '拖动平移、右键转向、滚轮缩放；键盘 WASD 走、Q E 转。轮到你时自动回到跟随'
  view.append(followBtn, freeBtn)
  const rulesBtn = button('玩法')
  const leave = button('离桌')
  tools.append(view, rulesBtn, leave)
  tr.append(mini, tools)

  const bottom = el('footer', 'fj-bottom')
  const say = el('p', 'fj-say')
  say.setAttribute('aria-live', 'polite')
  const act = el('div', 'fj-act')
  // 联机时本机这座被托管：挂一条「接回」
  const takeover = el('div', 'fj-takeover')
  takeover.hidden = true
  const backBtn = button('接回', true)
  takeover.append(el('span', undefined, 'AI 正替你打'), backBtn)
  let onBack: (() => void) | null = null
  backBtn.addEventListener('click', () => onBack?.())
  bottom.append(takeover, say, act)
  const deed = el('section', 'fj-deed')
  deed.hidden = true
  root.append(stage, tl, tr, deed, bottom)
  host.append(root)

  interface Row {
    li: HTMLLIElement
    b: HTMLButtonElement
    face: HTMLElement
    cash: HTMLElement
    role: HTMLElement
    stuck: HTMLElement
    items: HTMLElement
  }
  const rows: Row[] = []
  let canvas: HTMLCanvasElement | null = null
  let onLeave: () => void = () => {}
  let seatInfo: ((seat: number) => SeatDetail) | null = null
  let faces: string[] = []
  let colors: string[] = []
  let names: string[] = []
  // 画面上的大反应和前方预告签（钉在 3D 里，每帧 tick 对位）
  const cheer = createCheer(stage, {colors: () => colors, names: () => names})
  // 浏览器验收直接点特效（只在开发服）
  if (import.meta.env.DEV) Object.assign(window, {__fujiaCheer: cheer})
  let roles: string[] = []
  let turn = 0
  let marks: TileMark[] = []
  let art: MapArt | null = null
  let miniMap: ReturnType<typeof mapCanvas> | null = null
  let bigMap: ReturnType<typeof mapCanvas> | null = null
  let lastLive: MapLive | null = null
  let lastDraw = 0
  // 身家数字滚过去：status 给新值，tick 每帧推一点（0.6 s 滚完）
  const cashNow: (number | undefined)[] = []
  const rolls = new Map<number, {from: number; to: number; t0: number}>()
  leave.addEventListener('click', () => onLeave())
  let onView: (free: boolean) => void = () => {}
  const showView = (free: boolean) => {
    followBtn.setAttribute('aria-pressed', String(!free))
    freeBtn.setAttribute('aria-pressed', String(free))
  }
  showView(false)
  followBtn.addEventListener('click', () => onView(false))
  freeBtn.addEventListener('click', () => onView(true))

  function clearAct(): void {
    act.replaceChildren()
  }

  const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches
  /** 印砸到纸上那一刻（动画 60% 处）报一声，音效层在模块入口接 */
  const thud = (at: HTMLElement) =>
    at.dispatchEvent(new CustomEvent(FJ_STAMP, {bubbles: true, detail: still() ? 0 : 0.23}))

  function showDeed(v: DeedView): HTMLElement {
    fillDeed(deed, v)
    deed.hidden = false
    deed.classList.remove('fj-in')
    void deed.offsetWidth
    deed.classList.add('fj-in')
    return deed
  }

  /** 朱印砸下去：先大后小回弹，纸面跟着一沉，印泥晕开一圈 */
  async function stamp(card: HTMLElement, seat: number): Promise<void> {
    const seal = el('i', 'fj-stamp', [...(names[seat] ?? '契')][0])
    seal.style.setProperty('--c', colors[seat] ?? '')
    card.append(seal)
    thud(card)
    if (still()) return
    card.animate(
      [
        {transform: 'translateX(-50%)'},
        {transform: 'translateX(-50%) translateY(3px) scale(.985)'},
        {transform: 'translateX(-50%)'},
      ],
      {duration: 260, delay: 210, easing: 'cubic-bezier(.2,.8,.3,1)'},
    )
    await seal.animate(
      [
        {opacity: 0, transform: 'scale(2.6) rotate(-26deg)'},
        {opacity: 1, transform: 'scale(.9) rotate(-7deg)', offset: 0.6},
        {transform: 'scale(1.05) rotate(-9deg)', offset: 0.8},
        {opacity: 1, transform: 'scale(1) rotate(-8deg)'},
      ],
      {duration: 380, easing: 'cubic-bezier(.4,0,.6,1)', fill: 'backwards'},
    ).finished
  }

  /** 面板上砸一方印：glyph 默认这家名字头一个字 */
  async function seal(host: HTMLElement, seat: number, glyph?: string): Promise<void> {
    const mark = el('i', 'fj-stamp', glyph ?? [...(names[seat] ?? '契')][0])
    mark.style.setProperty('--c', colors[seat] ?? '')
    host.append(mark)
    thud(host)
    if (still()) return
    await mark.animate(
      [
        {opacity: 0, transform: 'scale(2.6) rotate(-26deg)'},
        {opacity: 1, transform: 'scale(.9) rotate(-7deg)', offset: 0.6},
        {transform: 'scale(1.05) rotate(-9deg)', offset: 0.8},
        {opacity: 1, transform: 'scale(1) rotate(-8deg)'},
      ],
      {duration: 380, easing: 'cubic-bezier(.4,0,.6,1)', fill: 'backwards'},
    ).finished
  }

  /** 盖好章的地契飞进这一家的胸像 */
  async function fileAway(card: HTMLElement, seat: number): Promise<void> {
    const face = rows[seat]?.face
    if (!face || still()) {
      card.hidden = true
      return
    }
    const a = card.getBoundingClientRect(),
      b = face.getBoundingClientRect()
    const ghost = card.cloneNode(true) as HTMLElement
    ghost.classList.remove('fj-in')
    ghost.classList.add('fj-ghost')
    Object.assign(ghost.style, {left: `${a.left}px`, top: `${a.top}px`, width: `${a.width}px`})
    root.append(ghost)
    card.hidden = true
    const dx = b.left + b.width / 2 - (a.left + a.width / 2),
      dy = b.top + b.height / 2 - (a.top + a.height / 2)
    await ghost.animate(
      [
        {transform: 'none', opacity: 1},
        {transform: `translate(${dx * 0.3}px, ${dy * 0.15 - 36}px) scale(.62) rotate(-4deg)`, opacity: 1, offset: 0.38},
        {
          transform: `translate(${dx}px, ${dy}px) scale(${(b.width / a.width).toFixed(3)}) rotate(-12deg)`,
          opacity: 0.2,
        },
      ],
      {duration: 640, easing: 'cubic-bezier(.5,0,.3,1)'},
    ).finished
    ghost.remove()
    face.classList.remove('fj-got')
    void face.offsetWidth
    face.classList.add('fj-got')
  }

  function overlay(cls: string): HTMLElement {
    const o = el('div', `fj-veil ${cls}`)
    const panel = el('div', 'fj-panel fj-in')
    o.append(panel)
    root.append(o)
    return panel
  }

  /** 可收起的弹层：点空白、收起或 Esc 关 */
  const sheets: (() => void)[] = []
  function sheet(cls: string, onClose?: () => void): HTMLElement {
    const panel = overlay(`fj-sheet ${cls}`)
    const veil = panel.parentElement as HTMLElement
    const close = () => {
      const i = sheets.indexOf(close)
      if (i < 0) return
      sheets.splice(i, 1)
      onClose?.()
      veil.classList.add('fj-out')
      setTimeout(() => veil.remove(), 320)
    }
    sheets.push(close)
    veil.addEventListener('click', e => {
      if (e.target === veil) close()
    })
    const shut = button('收起')
    shut.classList.add('fj-shut')
    shut.addEventListener('click', close)
    // 内容填完再挂收起键，保证它在最底下
    queueMicrotask(() => panel.append(shut))
    return panel
  }
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && sheets.length) {
      e.preventDefault()
      sheets[sheets.length - 1]()
    }
  }
  addEventListener('keydown', onKey)

  function openSeat(i: number): void {
    if (!seatInfo) return
    fillSeat(sheet('fj-seat-sheet'), {...seatInfo(i), face: faces[i]})
  }

  /** 一块名牌：胸像（角上压困几回合的朱印）+ 名字、现钱 / 角色 */
  function seatButton(i: number, name: string, cash: string, role = ''): Omit<Row, 'li' | 'items'> {
    const b = el('button', 'fj-seat')
    b.type = 'button'
    b.style.setProperty('--c', colors[i] ?? '#888')
    b.setAttribute('aria-label', `${name}的底细`)
    const pic = el('span', 'fj-pic')
    const face = faceOf(faces[i])
    const stuck = el('em', 'fj-stuck')
    pic.append(face, stuck)
    const meta = el('span', 'fj-meta')
    const c = el('b', 'fj-cash', cash)
    const r = el('span', 'fj-role', role)
    meta.append(el('span', 'fj-name', name), c, r)
    b.append(pic, meta)
    b.addEventListener('click', () => openSeat(i))
    return {b, face, cash: c, role: r, stuck}
  }

  /** 角色名、绝技可用、困芦笛岩：只在变了时动 DOM */
  function paintRole(row: Row, s: SeatView): void {
    const role = s.role ?? ''
    if (row.role.textContent !== role) {
      row.role.textContent = role
      row.b.setAttribute('aria-label', `${s.name}${role ? `，${role}` : ''}的底细`)
    }
    const ready = !!s.ready && !s.out && !!role
    row.li.classList.toggle('ready', ready)
    row.role.title = ready ? '绝技这一圈还能用' : ''
    const left = s.out ? 0 : Math.max(0, s.stuck ?? 0)
    const tag = left ? `困${left}` : ''
    if (row.stuck.textContent !== tag) {
      row.stuck.textContent = tag
      row.stuck.title = left ? `困在芦笛岩，还要停 ${left} 回合` : ''
    }
    row.li.classList.toggle('stuck', left > 0)
  }

  function openAtlas(): void {
    if (!art) return
    const panel = sheet('fj-atlas', () => {
      bigMap = null
    })
    const big = mapCanvas(art, 'fj-atlas-map', 18, true)
    panel.style.setProperty('--ar', String(art.aspect))
    const side = el('ol', 'fj-atlas-seats')
    colors.forEach((_, i) => {
      const d = seatInfo?.(i)
      const li = el('li')
      li.append(seatButton(i, d?.name ?? '', d ? (d.out ? '出局' : num(d.cash)) : '', roles[i]).b)
      side.append(li)
    })
    panel.append(big.el, side)
    bigMap = big
    // 面板已挂上，同步量尺寸画第一帧；之后跟着主循环的 tick 刷新
    big.draw(marks, lastLive, colors, turn, performance.now() / 1000)
  }

  rulesBtn.addEventListener('click', () => fillRules(sheet('fj-rules')))
  mini.addEventListener('click', openAtlas)

  return {
    root,
    /** 每局换一块新画布：旧渲染器 forceContextLoss 后那块画布不能再用 */
    newCanvas(): HTMLCanvasElement {
      canvas?.remove()
      canvas = el('canvas', 'fj-canvas')
      canvas.setAttribute('aria-label', '富甲天下沙盘')
      stage.append(canvas)
      return canvas
    },
    size(): {w: number; h: number} {
      return {w: stage.clientWidth, h: stage.clientHeight}
    },
    stage,
    cheer,
    onLeave(cb: () => void) {
      onLeave = cb
    },
    /** 点了跟随 / 自由视角 */
    onView(cb: (free: boolean) => void) {
      onView = cb
    },
    /** 当前视角（场景收回跟随时也走这里） */
    view: showView,
    onSeat(cb: (seat: number) => SeatDetail) {
      seatInfo = cb
    },

    seats(list: readonly SeatView[]): void {
      root.classList.remove('fj-pre')
      rail.replaceChildren()
      rows.length = 0
      colors = list.map(s => s.color)
      names = list.map(s => s.name)
      roles = list.map(s => s.role ?? '')
      list.forEach((s, i) => {
        const li = el('li')
        const parts = seatButton(i, s.name, num(s.cash), s.role)
        const items = el('small', 'fj-items')
        parts.b.append(items)
        li.append(parts.b)
        rail.append(li)
        const row = {li, items, ...parts}
        rows.push(row)
        paintRole(row, s)
      })
    },
    /** 胸像（场景 ready 后才拍好；换角色后重拍，图变了就换） */
    faces(list: readonly string[]): void {
      faces = [...list]
      rows.forEach((r, i) => {
        const url = faces[i]
        if (!url) return
        const img = r.face.querySelector('img')
        if (img) {
          if (img.getAttribute('src') !== url) img.src = url
          return
        }
        const next = el('img')
        next.src = url
        next.alt = ''
        r.face.append(next)
      })
    },
    status(r: number, h: number, w: Weather, list: readonly SeatView[], now: number, c?: ClockView): void {
      round.textContent = `第 ${r} 回`
      hour.textContent = `${String(Math.floor(h)).padStart(2, '0')}:00 · ${WEATHER[w]}`
      const bits = c ? [`旺季 ${c.season}`, `下季 ${c.next}`] : []
      if (c && c.inflation > 1) bits.push(`物价 ×${c.inflation}`)
      if (c && c.left <= 5) bits.push(`${c.left} 回后打烊`)
      trend.textContent = bits.join(' · ')
      turn = now
      list.forEach((s, i) => {
        const row = rows[i]
        if (!row) return
        const was = cashNow[i]
        cashNow[i] = s.out ? undefined : s.cash
        if (s.out || was === undefined || was === s.cash) {
          rolls.delete(i)
          row.cash.textContent = s.out ? '出局' : num(s.cash)
        } else {
          const r = rolls.get(i)
          const from = r ? rolling(r, performance.now()) : was
          rolls.set(i, {from, to: s.cash, t0: performance.now()})
        }
        const items = s.out ? [] : (s.items ?? [])
        const text = items.join(' · ')
        if (row.items.textContent !== text) {
          row.items.textContent = text
          row.items.classList.remove('fj-in')
          void row.items.offsetWidth
          if (text) row.items.classList.add('fj-in')
        }
        row.li.classList.toggle('on', i === now && !s.out)
        row.li.classList.toggle('out', s.out)
        roles[i] = s.role ?? ''
        paintRole(row, s)
      })
    },
    /** 身家变动：在那一家旁边浮一个 +45 / −45，数字跳一下 */
    bump(seat: number, delta: number): void {
      const row = rows[seat]
      if (!row || !delta) return
      const tag = el(
        'em',
        delta > 0 ? 'fj-bump gain' : 'fj-bump loss',
        `${delta > 0 ? '+' : '−'}${num(Math.abs(delta))}`,
      )
      row.li.append(tag)
      setTimeout(() => tag.remove(), 1400)
      row.cash.classList.remove('fj-cash-tick')
      // 胸像：掏钱的抖一下，进账的蹦一下
      row.li.classList.remove('fj-hurt', 'fj-glad')
      void row.cash.offsetWidth
      row.cash.classList.add('fj-cash-tick')
      row.li.classList.add(delta > 0 ? 'fj-glad' : 'fj-hurt')
    },

    /** 小地图底图：开局给一次 */
    map(shape: MapShape): void {
      art = createMapArt(shape)
      miniMap = mapCanvas(art, 'fj-mini-map', 5, false)
      mini.style.setProperty('--ar', String(art.aspect))
      mini.replaceChildren(miniMap.el)
    },
    /** 地主色、楼层、时段加成变了就给 */
    marks(list: readonly TileMark[]): void {
      marks = [...list]
      lastDraw = 0
    },
    /** 每帧调：到点才去取人和镜头的位置重画 */
    tick(live: () => MapLive): void {
      const now = performance.now()
      for (const [i, r] of rolls) {
        const row = rows[i]
        if (!row) {
          rolls.delete(i)
          continue
        }
        row.cash.textContent = num(Math.round(rolling(r, now)))
        if (now - r.t0 >= ROLL_MS) rolls.delete(i)
      }
      if (now - lastDraw < MAP_EVERY) return
      lastDraw = now
      lastLive = live()
      const t = now / 1000
      miniMap?.draw(marks, lastLive, colors, turn, t)
      bigMap?.draw(marks, lastLive, colors, turn, t)
    },

    say(text: string): void {
      say.textContent = text
      say.classList.remove('fj-in')
      void say.offsetWidth
      say.classList.add('fj-in')
    },
    wait(text: string): void {
      clearAct()
      act.append(el('span', 'fj-wait', text))
    },
    roll(): Promise<void> {
      clearAct()
      const b = button('掷骰', true)
      act.append(b)
      b.focus({preventScroll: true})
      return new Promise(done =>
        b.addEventListener(
          'click',
          () => {
            clearAct()
            done()
          },
          {once: true},
        ),
      )
    },

    deed(v: DeedView | null): void {
      if (!v) {
        deed.hidden = true
        return
      }
      const card = showDeed(v)
      const close = button('收起')
      close.classList.add('fj-deed-shut')
      close.addEventListener('click', () => {
        card.hidden = true
      })
      card.append(close)
    },
    /** 买地 / 加盖：地契卡上直接选；买下先盖章，章落定就回话，卡随后飞进自己的胸像 */
    offer(v: DeedView, cost: number, yes: string, seat: number): Promise<boolean> {
      clearAct()
      const card = showDeed(v)
      const pick = el('div', 'fj-deed-act')
      const n = button('不了'),
        y = button(`${yes} ${num(cost)}`, true)
      pick.append(n, y)
      card.append(pick)
      return new Promise(done => {
        n.addEventListener(
          'click',
          () => {
            card.hidden = true
            done(false)
          },
          {once: true},
        )
        y.addEventListener(
          'click',
          async () => {
            n.disabled = y.disabled = true
            pick.classList.add('fj-gone')
            await stamp(card, seat)
            done(true)
            await new Promise(r => setTimeout(r, still() ? 300 : 420))
            await fileAway(card, seat)
          },
          {once: true},
        )
      })
    },

    end(title: string, rank: readonly RankView[], fee: number): Promise<boolean> {
      clearAct()
      while (sheets.length) sheets[sheets.length - 1]()
      const panel = overlay('fj-end')
      const h = el('h1', undefined, title)
      const ol = el('ol', 'fj-rank')
      for (const r of rank) {
        const li = el('li')
        li.style.setProperty('--c', r.color)
        li.classList.toggle('out', !!r.note)
        li.append(faceOf(r.face), el('span', undefined, r.name), el('b', undefined, r.note ?? num(r.worth)))
        ol.append(li)
      }
      const no = button('离桌'),
        yes = button(`再来一局 · ¥${num(fee)}`, true)
      const row = el('div', 'fj-row')
      row.append(no, yes)
      panel.append(h, ol, row)
      const veil = panel.parentElement as HTMLElement
      return new Promise(done => {
        const pick = (v: boolean) => {
          veil.remove()
          done(v)
        }
        no.addEventListener('click', () => pick(false), {once: true})
        yes.addEventListener('click', () => pick(true), {once: true})
      })
    },

    /** 对局面板要用的外壳 */
    /** 本机这座被托管时底部挂一条「接回」 */
    takeover(on: boolean, back?: () => void): void {
      takeover.hidden = !on
      onBack = back ?? null
    },

    /** 本机这座被托管：收起正开着的面板（等着的那一步由 AI 接手） */
    dismiss(): void {
      for (const close of [...sheets].reverse()) close()
      // 收不起的弹层（凑钱、对方来谈）自己听这一声
      root.querySelectorAll('.fj-veil').forEach(v => {
        v.dispatchEvent(new Event(FJ_DISMISS))
      })
      if (deed.querySelector('.fj-deed-act')) deed.hidden = true
      clearAct()
    },

    panelCtx(me = 0): PanelCtx {
      return {
        root,
        act,
        me,
        sheet,
        overlay,
        face: (seat, cls) => faceOf(faces[seat], cls),
        color: seat => colors[seat] ?? '#888',
        name: seat => names[seat] ?? '',
        still,
        seal,
        closeTop() {
          sheets[sheets.length - 1]?.()
        },
      }
    },

    dispose(): void {
      removeEventListener('keydown', onKey)
      cheer.dispose()
      root.remove()
    },
  }
}

export type Hud = ReturnType<typeof createHud>
