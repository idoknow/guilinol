/**
 * 富甲天下的对局面板：掷骰前的行动栏、经营 / 交易 / 手牌 / 绝技抽屉、拍卖台、周转、对手来谈、选角色、出局。
 * 只管画和收答案；钱和地怎么变由 index.ts 调规则后把新视图回传。外壳（弹层、印章）在 hud.ts。
 */
import {icon} from './icons'
import {FJ_DISMISS, button, el, passiveList} from './sheets'

const num = (n: number) => Math.round(n).toLocaleString('zh-CN')

export interface PanelCtx {
  root: HTMLElement
  act: HTMLElement
  /** 可收起的弹层；drawer 不压暗画面，贴底弹出 */
  sheet(cls: string, onClose?: () => void): HTMLElement
  overlay(cls: string): HTMLElement
  /** 本机这个人坐哪一座：盖章、头像用这一座 */
  me: number
  face(seat: number, cls?: string): HTMLElement
  color(seat: number): string
  name(seat: number): string
  still(): boolean
  /** 在 host 上砸一方朱印 */
  seal(host: HTMLElement, seat: number, glyph?: string): Promise<void>
  /** 关掉最上面那层弹层 */
  closeTop(): void
}

// ───────── 视图 ─────────

export type MenuPick = 'roll' | 'manage' | 'trade' | 'hand' | 'skill'
export interface MenuView {
  main: string
  /** 这回合掷几颗（两颗骰道具 2，平时 1） */
  dice: number
  /** 定点骰定的点，没有 0 */
  fixed: number
  manage: boolean
  trade: boolean
  hand: number
  /** note：用不了的原因 */
  skill: {name: string; ready: boolean; note?: string} | null
}

export interface EstateRow {
  tile: number
  name: string
  band: string
  /** 片区名或「码头车站」「老字号」 */
  group: string
  /** 片区状态：收齐 / 还差几块 */
  groupNote: string
  level: number
  /** 这块现在最多能盖到几层（地块），其余 0 */
  max: number
  levelName: string
  rent: number
  mortgaged: boolean
  boosted: boolean
  build?: number
  sell?: number
  mortgage?: number
  redeem?: number
}
export type EstateAct = 'build' | 'sell' | 'mortgage' | 'redeem'
export interface EstateState {
  rows: EstateRow[]
  cash: number
}

export interface TradeTile {
  tile: number
  name: string
  band: string
  level: string
  mortgaged: boolean
}
export interface TradeSide {
  seat: number
  name: string
  cash: number
  tiles: TradeTile[]
}
export interface TradeAsk {
  to: number
  give: number[]
  take: number[]
  cash: number
}

export interface HandCard {
  item: string
  name: string
  tip: string
  can: boolean
  target?: 'pip' | 'rivalLand'
}
export interface RivalLand {
  tile: number
  name: string
  owner: number
  level: string
}

export interface PassiveView {
  name: string
  text: string
  good: boolean
}

export interface SkillView {
  role: string
  passives: readonly PassiveView[]
  skill: {name: string; text: string}
  ready: boolean
  /** 用不了的原因 */
  note?: string
  /** 不在掷骰前用的绝技：什么时候会问你 */
  later?: string
  /** 选一位对手（关洞门、抛绣球、放鸬鹚），arg = 座位 */
  seats?: number[]
  /** 选自己一块地（抬梁），arg = 格 */
  lands?: {tile: number; name: string; note: string}[]
  /** 穿洞去的洞（只给看，不用选） */
  cave?: {tile: number; name: string; note: string}
  /** 求签：两副牌顶各三张，arg = 第几副 × 3 + 第几张 */
  decks?: {name: string; cards: {title: string; text: string}[]}[]
}

export interface RoleCard {
  id: string
  name: string
  gear: string
  passives: readonly PassiveView[]
  skill: {name: string; text: string}
  /** 你戴上这套配饰的半身像 */
  face?: string
  /** 已被这一家选走 */
  taken?: number
  /** 联机大厅：已被这个人选走（只写名字） */
  takenBy?: string
}

export interface ProposalView {
  from: number
  /** 他要你的 */
  want: TradeTile[]
  /** 他给你的 */
  give: TradeTile[]
  /** 正数他另给你，负数要你另给 */
  cash: number
  note: string
}

// ───────── 小件 ─────────

function chip(t: TradeTile, on = false): HTMLButtonElement {
  const b = el('button', on ? 'fj-chip on' : 'fj-chip')
  b.type = 'button'
  b.style.setProperty('--band', t.band)
  b.append(el('span', undefined, t.name), el('small', undefined, t.mortgaged ? '抵押中' : t.level))
  b.setAttribute('aria-pressed', String(on))
  return b
}

function pips(level: number, max: number, top = 4): HTMLElement {
  const p = el('span', 'fj-pips')
  p.setAttribute('aria-label', `${level} 层`)
  for (let i = 1; i <= top; i++) p.append(el('i', i <= level ? 'on' : i > max ? 'cap' : undefined))
  return p
}

/** 骰面上的点：1–6 */
function dieFace(n: number): HTMLElement {
  const d = el('span', `fj-die d${n}`)
  for (let i = 0; i < n; i++) d.append(el('i'))
  return d
}

const wait = (ms: number) => new Promise<void>(r => setTimeout(r, ms))

export function createPanels(c: PanelCtx) {
  /** 行动栏里的一格：图标 + 两个字，右上角可挂个数 */
  function tool(pick: Exclude<MenuPick, 'roll'>, text: string, on: boolean, badge?: string): HTMLButtonElement {
    const b = el('button', `fj-tool fj-t-${pick}`)
    b.type = 'button'
    b.disabled = !on
    b.append(icon(pick), el('span', 'fj-tool-label', text))
    if (badge) b.append(el('em', undefined, badge))
    return b
  }

  /** 一列地产，经营和周转共用 */
  function estateList(
    host: HTMLElement,
    state: EstateState,
    acts: readonly EstateAct[],
    onAct: (tile: number, a: EstateAct) => Promise<EstateState>,
    onPick: (tile: number) => void,
    after: (s: EstateState) => void,
  ): void {
    let busy = false
    let picked = -1
    const list = el('div', 'fj-estates')
    const bar = el('div', 'fj-estate-bar')
    host.append(list, bar)
    const label: Record<EstateAct, string> = {build: '盖一层', sell: '卖一层', mortgage: '抵押', redeem: '赎回'}
    const draw = (s: EstateState) => {
      list.replaceChildren()
      let group = ''
      for (const r of s.rows) {
        if (r.group !== group) {
          group = r.group
          const h = el('p', 'fj-estate-group')
          h.style.setProperty('--band', r.band)
          h.append(el('b', undefined, r.group), el('span', undefined, r.groupNote))
          list.append(h)
        }
        const row = el('button', 'fj-estate')
        row.type = 'button'
        row.classList.toggle('on', r.tile === picked)
        row.classList.toggle('pawned', r.mortgaged)
        row.style.setProperty('--band', r.band)
        const name = el('span', 'fj-estate-name', r.name)
        const lv = r.max ? pips(r.level, r.max) : el('small', undefined, r.levelName)
        const rent = el(
          'b',
          r.boosted ? 'fj-estate-rent boost' : 'fj-estate-rent',
          r.mortgaged ? '抵押中' : num(r.rent),
        )
        row.append(name, lv, rent)
        row.addEventListener('click', () => {
          picked = r.tile
          onPick(r.tile)
          draw(s)
        })
        list.append(row)
      }
      // 选中那块能做什么
      bar.replaceChildren()
      const r = s.rows.find(x => x.tile === picked)
      if (!r) {
        bar.append(el('span', 'fj-wait', s.rows.length ? '点一块地看能做什么' : '名下还没有地'))
        return
      }
      for (const a of acts) {
        const v = r[a]
        if (v === undefined) continue
        const b = button(`${label[a]} ${a === 'build' || a === 'redeem' ? '−' : '+'}${num(v)}`, a === 'build')
        b.disabled = busy || ((a === 'build' || a === 'redeem') && s.cash < v)
        b.addEventListener('click', async () => {
          if (busy) return
          busy = true
          for (const x of Array.from(bar.querySelectorAll('button'))) x.disabled = true
          const next = await onAct(r.tile, a)
          busy = false
          draw(next)
          after(next)
        })
        bar.append(b)
      }
      if (!bar.childNodes.length)
        bar.append(
          el(
            'span',
            'fj-wait',
            r.max && r.level >= r.max && r.level < 4
              ? `${r.group}没收齐，最多盖到这一层`
              : r.level >= 4
                ? '已是地标'
                : '这块眼下没什么可做',
          ),
        )
    }
    draw(state)
  }

  return {
    /** 掷骰前：经营 交易 [掷骰] 手牌 绝技。桌面一条居中的坞，触屏收成右下角拇指区的一把扇 */
    menu(v: MenuView): Promise<MenuPick> {
      c.act.replaceChildren()
      const dock = el('div', 'fj-dock fj-in')
      const manage = tool('manage', '经营', v.manage)
      const trade = tool('trade', '交易', v.trade)
      const hand = tool('hand', '手牌', v.hand > 0, v.hand ? String(v.hand) : undefined)
      const skill = tool('skill', '绝技', !!v.skill?.ready)
      if (v.skill) skill.title = v.skill.ready ? v.skill.name : `${v.skill.name} · ${v.skill.note ?? '现在用不了'}`
      skill.classList.toggle('ready', !!v.skill?.ready)
      const roll = el('button', 'fj-roll')
      roll.type = 'button'
      const dice = el('span', v.dice > 1 ? 'fj-roll-dice two' : 'fj-roll-dice')
      dice.append(dieFace(v.fixed || 5))
      if (v.dice > 1) dice.append(dieFace(3))
      roll.append(dice, el('span', 'fj-roll-label', v.main), el('kbd', undefined, '空格'))
      dock.append(manage, trade, roll, hand, skill)
      c.act.append(dock)
      roll.focus({preventScroll: true})
      return new Promise(done => {
        let over = false
        const pick = (p: MenuPick) => () => {
          if (over) return
          over = true
          removeEventListener('keydown', onKey)
          c.act.replaceChildren()
          done(p)
        }
        // 空格掷骰：只在这排键亮着、上面没压弹层时
        const onKey = (e: KeyboardEvent) => {
          if (e.code !== 'Space' || e.repeat || !roll.isConnected) return
          if (c.root.querySelector('.fj-veil')) return
          e.preventDefault()
          pick('roll')()
        }
        addEventListener('keydown', onKey)
        roll.addEventListener('click', pick('roll'))
        manage.addEventListener('click', pick('manage'))
        trade.addEventListener('click', pick('trade'))
        hand.addEventListener('click', pick('hand'))
        skill.addEventListener('click', pick('skill'))
      })
    },

    /** 底下一排选项（出洞、撑篙、对山歌这种小决定） */
    choose<T>(opts: readonly {label: string; value: T; main?: boolean; hint?: string; off?: boolean}[]): Promise<T> {
      c.act.replaceChildren()
      const row = el('div', 'fj-choose fj-in')
      return new Promise(done => {
        for (const o of opts) {
          const b = button(o.label, o.main)
          if (o.hint) b.append(el('small', undefined, o.hint))
          b.disabled = !!o.off
          b.addEventListener('click', () => {
            c.act.replaceChildren()
            done(o.value)
          })
          row.append(b)
        }
        c.act.append(row)
        ;(row.querySelector('.fj-main') as HTMLElement | null)?.focus({preventScroll: true})
      })
    },

    /** 经营抽屉：盖楼、卖楼、抵押、赎回 */
    manage(
      title: string,
      state: EstateState,
      onAct: (tile: number, a: EstateAct) => Promise<EstateState>,
      onPick: (tile: number) => void,
    ): Promise<void> {
      return new Promise(done => {
        const panel = c.sheet('fj-drawer fj-manage', () => done())
        const head = el('header', 'fj-drawer-head')
        const cash = el('b', 'fj-num', num(state.cash))
        head.append(el('h2', undefined, title), el('span', undefined, '现钱'), cash)
        panel.append(head)
        estateList(panel, state, ['build', 'sell', 'mortgage', 'redeem'], onAct, onPick, s => {
          cash.textContent = num(s.cash)
        })
      })
    },

    /** 周转：付不起时自己挑卖哪层、押哪块，凑够了才能付 */
    debt(
      need: number,
      to: string,
      state: EstateState,
      onAct: (tile: number, a: EstateAct) => Promise<EstateState>,
      onPick: (tile: number) => void,
    ): Promise<void> {
      return new Promise(done => {
        const panel = c.overlay('fj-drawer fj-debt')
        const veil = panel.parentElement as HTMLElement
        const head = el('header', 'fj-drawer-head')
        const short = el('b', 'fj-num fj-short')
        head.append(el('h2', undefined, `欠${to} ${num(need)}`), el('span', undefined, '还差'), short)
        const pay = button('付清', true)
        const set = (s: EstateState) => {
          const gap = Math.max(0, need - s.cash)
          short.textContent = gap ? num(gap) : '够了'
          short.classList.toggle('ok', !gap)
          pay.disabled = gap > 0
        }
        panel.append(head)
        estateList(panel, state, ['sell', 'mortgage'], onAct, onPick, set)
        set(state)
        pay.classList.add('fj-wide')
        panel.append(pay)
        const shut = () => {
          veil.classList.add('fj-out')
          setTimeout(() => veil.remove(), 320)
          done()
        }
        pay.addEventListener('click', shut, {once: true})
        veil.addEventListener(FJ_DISMISS, shut, {once: true})
      })
    },

    /** 交易抽屉：挑一家 → 左边勾你出的地、右边勾你要的地 → 拖一下谁补钱 → 底下一句话看清这笔账，开价 */
    trade(
      me: TradeSide,
      rivals: readonly TradeSide[],
      ask: (a: TradeAsk) => Promise<{ok: boolean; msg: string}>,
      onPick: (tile: number) => void,
    ): Promise<void> {
      return new Promise(done => {
        const panel = c.sheet('fj-drawer fj-trade', () => done())
        const tabs = el('div', 'fj-rivals')
        tabs.setAttribute('role', 'tablist')
        const body = el('div', 'fj-deal')
        const money = el('div', 'fj-money')
        const foot = el('div', 'fj-deal-foot')
        const line = el('p', 'fj-deal-line')
        line.setAttribute('aria-live', 'polite')
        const go = button('开价', true)
        foot.append(line, go)
        panel.append(el('h2', 'fj-drawer-title', '交易'), tabs, body, money, foot)
        let who = rivals[0]
        const give = new Set<number>()
        let take = new Set<number>(),
          cash = 0
        let busy = false
        let reply: {text: string; ok: boolean} | null = null

        const names = (side: TradeSide, set: Set<number>) => side.tiles.filter(t => set.has(t.tile)).map(t => t.name)
        /** 底下那句：你出什么，换什么；对方回话时换成他的话 */
        const drawLine = () => {
          line.replaceChildren()
          line.classList.toggle('reply', !!reply)
          line.classList.toggle('ok', !!reply?.ok)
          if (reply) {
            line.append(c.face(who.seat, 'fj-face fj-deal-face'), el('span', undefined, reply.text))
            return
          }
          const out = names(me, give)
          const inn = names(who, take)
          if (cash > 0) out.push(`${num(cash)} 桂花币`)
          if (cash < 0) inn.push(`${num(-cash)} 桂花币`)
          if (!give.size && !take.size) {
            line.append(el('span', 'fj-wait', '勾上你出的地、你要的地'))
            return
          }
          line.append(
            el('small', undefined, '你出'),
            el('b', undefined, out.join('、') || '—'),
            el('small', undefined, '换'),
            el('b', undefined, inn.join('、') || '—'),
          )
        }
        const sync = () => {
          go.disabled = busy || (!give.size && !take.size)
          drawLine()
        }
        const touched = () => {
          reply = null
          sync()
        }

        // 补钱：一根以 0 为中点的滑杆，左边对方补你，右边你补对方；两头 ±10 微调
        const range = el('input', 'fj-range')
        range.type = 'range'
        range.step = '10'
        range.setAttribute('aria-label', '补钱')
        const val = el('b', 'fj-money-val fj-num')
        const lessBtn = el('button', 'fj-nudge', '−')
        const moreBtn = el('button', 'fj-nudge', '+')
        lessBtn.type = moreBtn.type = 'button'
        lessBtn.setAttribute('aria-label', '少 10')
        moreBtn.setAttribute('aria-label', '多 10')
        const leftCap = el('small', 'fj-money-cap')
        const rightCap = el('small', 'fj-money-cap')
        const track = el('div', 'fj-money-track')
        track.append(lessBtn, range, moreBtn)
        const caps = el('div', 'fj-money-caps')
        caps.append(leftCap, val, rightCap)
        money.append(caps, track)
        const setCash = (v: number) => {
          const lo = -who.cash,
            hi = me.cash
          cash = Math.max(lo, Math.min(hi, Math.round(v / 10) * 10))
          range.min = String(lo)
          range.max = String(hi)
          range.value = String(cash)
          const span = hi - lo || 1
          money.style.setProperty('--z', `${((0 - lo) / span) * 100}%`)
          money.style.setProperty('--p', `${((cash - lo) / span) * 100}%`)
          leftCap.textContent = `${who.name}补钱`
          rightCap.textContent = '你补钱'
          val.textContent = cash > 0 ? `你另付 ${num(cash)}` : cash < 0 ? `${who.name}另付 ${num(-cash)}` : '不找钱'
          val.classList.toggle('zero', !cash)
          lessBtn.disabled = cash <= lo
          moreBtn.disabled = cash >= hi
        }
        range.addEventListener('input', () => {
          setCash(Number(range.value))
          touched()
        })
        lessBtn.addEventListener('click', () => {
          setCash(cash - 10)
          touched()
        })
        moreBtn.addEventListener('click', () => {
          setCash(cash + 10)
          touched()
        })

        /** 一盘地：抬头 + 一行一块，勾上的亮起来 */
        const tray = (title: string, side: TradeSide, set: Set<number>) => {
          const box = el('section', 'fj-tray')
          const count = el('em', 'fj-num')
          const head = el('h3')
          head.append(el('span', undefined, title), count)
          const list = el('div', 'fj-lots')
          const recount = () => {
            count.textContent = set.size ? String(set.size) : ''
          }
          if (!side.tiles.length) list.append(el('span', 'fj-wait', '没有能换的地'))
          for (const t of side.tiles) {
            const b = el('button', set.has(t.tile) ? 'fj-lot on' : 'fj-lot')
            b.type = 'button'
            b.style.setProperty('--band', t.band)
            b.setAttribute('aria-pressed', String(set.has(t.tile)))
            b.append(
              el('span', 'fj-lot-name', t.name),
              el('small', undefined, t.mortgaged ? '抵押中' : t.level),
              el('i', 'fj-tick'),
            )
            b.addEventListener('click', () => {
              if (set.has(t.tile)) set.delete(t.tile)
              else set.add(t.tile)
              onPick(t.tile)
              b.classList.toggle('on', set.has(t.tile))
              b.setAttribute('aria-pressed', String(set.has(t.tile)))
              recount()
              touched()
            })
            list.append(b)
          }
          recount()
          box.append(head, list)
          return box
        }
        const drawBody = () => {
          body.replaceChildren(tray('你出', me, give), tray(`你要 · ${who.name}`, who, take))
          setCash(cash)
          touched()
        }
        const drawTabs = () => {
          tabs.replaceChildren()
          for (const r of rivals) {
            const b = el('button', r === who ? 'fj-rival on' : 'fj-rival')
            b.type = 'button'
            b.setAttribute('role', 'tab')
            b.setAttribute('aria-selected', String(r === who))
            b.style.setProperty('--c', c.color(r.seat))
            const meta = el('span', 'fj-rival-meta')
            meta.append(el('span', undefined, r.name), el('small', 'fj-num', num(r.cash)))
            b.append(c.face(r.seat), meta)
            b.addEventListener('click', () => {
              if (r === who) return
              who = r
              take = new Set()
              drawTabs()
              drawBody()
            })
            tabs.append(b)
          }
        }
        go.addEventListener('click', async () => {
          if (busy) return
          busy = true
          reply = {text: `${who.name}掂量中…`, ok: false}
          sync()
          const r = await ask({to: who.seat, give: [...give], take: [...take], cash})
          busy = false
          reply = {text: r.msg, ok: r.ok}
          sync()
          if (r.ok) {
            await c.seal(panel, c.me, '成')
            await wait(c.still() ? 200 : 520)
            c.closeTop()
          }
        })
        drawTabs()
        drawBody()
      })
    },

    /** 手牌抽屉：点一张，要目标的选目标，打出 */
    hand(
      cards: readonly HandCard[],
      lands: readonly RivalLand[],
      onPick: (tile: number) => void,
    ): Promise<{index: number; arg?: number} | null> {
      return new Promise(done => {
        let answered = false
        const finish = (v: {index: number; arg?: number} | null) => {
          if (answered) return
          answered = true
          done(v)
        }
        const panel = c.sheet('fj-drawer fj-hand', () => finish(null))
        const row = el('div', 'fj-cards')
        const pick = el('div', 'fj-target')
        const go = button('打出', true)
        go.classList.add('fj-wide')
        go.disabled = true
        panel.append(el('h2', 'fj-drawer-title', '手牌'), row, pick, go)
        let at = -1,
          arg: number | undefined
        const ready = () => {
          const card = cards[at]
          go.disabled = !card?.can || (!!card.target && arg === undefined)
        }
        const drawTarget = () => {
          pick.replaceChildren()
          arg = undefined
          const card = cards[at]
          if (!card) return
          if (!card.can) {
            pick.append(el('span', 'fj-wait', card.item === 'escape' ? '困在芦笛岩时才能打' : '眼下打不了'))
            return
          }
          if (card.target === 'pip') {
            const dice = el('div', 'fj-dice-pick')
            for (let n = 1; n <= 6; n++) {
              const b = el('button', 'fj-pip')
              b.type = 'button'
              b.setAttribute('aria-label', `定成 ${n} 点`)
              b.append(dieFace(n))
              b.addEventListener('click', () => {
                arg = n
                for (const x of Array.from(dice.children)) x.classList.toggle('on', x === b)
                ready()
              })
              dice.append(b)
            }
            pick.append(el('small', undefined, '另一颗照常掷'), dice)
          } else if (card.target === 'rivalLand') {
            const wrap = el('div', 'fj-chips-wrap')
            for (const l of lands) {
              const b = el('button', 'fj-chip')
              b.type = 'button'
              b.style.setProperty('--band', c.color(l.owner))
              b.append(el('span', undefined, l.name), el('small', undefined, `${c.name(l.owner)} · ${l.level}`))
              b.addEventListener('click', () => {
                arg = l.tile
                onPick(l.tile)
                for (const x of Array.from(wrap.children)) x.classList.toggle('on', x === b)
                ready()
              })
              wrap.append(b)
            }
            if (!lands.length) wrap.append(el('span', 'fj-wait', '对手还没有能降的楼'))
            pick.append(wrap)
          }
          ready()
        }
        cards.forEach((card, i) => {
          const b = el('button', card.can ? 'fj-card' : 'fj-card off')
          b.type = 'button'
          b.append(el('b', undefined, card.name), el('span', undefined, card.tip))
          b.addEventListener('click', () => {
            at = i
            for (const x of Array.from(row.children)) x.classList.toggle('on', x === b)
            drawTarget()
          })
          row.append(b)
        })
        go.addEventListener('click', () => {
          finish({index: at, arg})
          c.closeTop()
        })
      })
    },

    /** 绝技抽屉：看角色、选目标、施展 */
    skill(v: SkillView, onPick: (tile: number) => void): Promise<{arg?: number} | null> {
      return new Promise(done => {
        let answered = false
        const finish = (r: {arg?: number} | null) => {
          if (answered) return
          answered = true
          done(r)
        }
        const panel = c.sheet('fj-drawer fj-skill', () => finish(null))
        const card = el('div', 'fj-role-card wide')
        card.append(el('small', undefined, v.role), el('h2', undefined, v.skill.name), el('p', undefined, v.skill.text))
        if (v.passives.length) card.append(passiveList(v.passives))
        const open = v.ready && !v.later
        const go = button(v.later ?? (v.ready ? '施展' : (v.note ?? '现在用不了')), true)
        go.classList.add('fj-wide')
        let arg: number | undefined
        go.disabled = !open || !!(v.seats || v.lands || v.decks)
        panel.append(card)
        const pickOne = (wrap: HTMLElement, b: HTMLElement, value: number) => {
          arg = value
          for (const x of Array.from(wrap.querySelectorAll('button'))) x.classList.toggle('on', x === b)
          go.disabled = false
        }
        if (open && v.seats) {
          const wrap = el('div', 'fj-rivals')
          for (const s of v.seats) {
            const b = el('button', 'fj-rival')
            b.type = 'button'
            b.style.setProperty('--c', c.color(s))
            b.append(c.face(s), el('span', undefined, c.name(s)))
            b.addEventListener('click', () => pickOne(wrap, b, s))
            wrap.append(b)
          }
          panel.append(wrap)
        }
        const chips = (list: readonly {tile: number; name: string; note: string}[], pickable: boolean) => {
          const wrap = el('div', 'fj-chips-wrap fj-caves')
          for (const cv of list) {
            const b = el('button', 'fj-chip')
            b.type = 'button'
            b.style.setProperty('--band', '#6d6a5e')
            b.append(el('span', undefined, cv.name), el('small', undefined, cv.note))
            b.addEventListener('click', () => {
              onPick(cv.tile)
              if (pickable) pickOne(wrap, b, cv.tile)
            })
            wrap.append(b)
          }
          panel.append(wrap)
        }
        if (open && v.lands) chips(v.lands, true)
        if (open && v.cave) {
          chips([v.cave], false)
          onPick(v.cave.tile)
        }
        if (open && v.decks) {
          const wrap = el('div', 'fj-sticks')
          v.decks.forEach((d, di) => {
            const row = el('div', 'fj-stick-row')
            row.append(el('small', undefined, d.name))
            d.cards.forEach((x, k) => {
              const b = el('button', 'fj-stick')
              b.type = 'button'
              b.title = x.text
              b.append(el('b', undefined, x.title), el('span', undefined, x.text))
              b.addEventListener('click', () => pickOne(wrap, b, di * 3 + k))
              row.append(b)
            })
            wrap.append(row)
          })
          panel.append(wrap)
        }
        panel.append(go)
        go.addEventListener('click', () => {
          finish({arg})
          c.closeTop()
        })
      })
    },

    /** 拍卖台：贴底一条，画面照看；人出价有 8 秒倒计时 */
    auction(name: string, band: string, list: number, bidders: readonly number[]) {
      const box = el('section', 'fj-auction fj-in')
      box.style.setProperty('--band', band)
      const head = el('header')
      head.append(el('small', undefined, `拍卖 · 地价 ${num(list)}`), el('h2', undefined, name))
      const price = el('b', 'fj-auction-price fj-num', '—')
      const lead = el('p', 'fj-auction-lead', '等第一口价')
      const seats = el('ol', 'fj-auction-seats')
      const marks = new Map<number, HTMLElement>()
      for (const s of bidders) {
        const li = el('li')
        li.style.setProperty('--c', c.color(s))
        li.append(c.face(s))
        seats.append(li)
        marks.set(s, li)
      }
      const act = el('div', 'fj-auction-act')
      box.append(head, price, lead, seats, act)
      c.root.append(box)
      return {
        update(p: number, leader: number, open: readonly number[], turn: number): void {
          if (p) {
            if (price.textContent !== num(p)) {
              price.textContent = num(p)
              price.classList.remove('fj-tick')
              void price.offsetWidth
              price.classList.add('fj-tick')
            }
            lead.textContent = `${c.name(leader)}领先`
          }
          for (const [s, li] of marks) {
            li.classList.toggle('out', !open.includes(s))
            li.classList.toggle('lead', s === leader)
            li.classList.toggle('turn', s === turn)
          }
        },
        /** 人出价：返回出的价，null 不跟 */
        ask(min: number, step: number, cash: number, ms: number): Promise<number | null> {
          act.replaceChildren()
          const ring = el('i', 'fj-clockring')
          ring.style.setProperty('--ms', `${ms}ms`)
          const pass = button('不跟')
          const a = button(`出 ${num(min)}`, true)
          const b = button(`抬到 ${num(min + step * 2)}`)
          a.disabled = min > cash
          b.disabled = min + step * 2 > cash
          act.append(ring, pass, b, a)
          return new Promise(done => {
            let t = 0
            const end = (v: number | null) => {
              clearTimeout(t)
              act.replaceChildren()
              done(v)
            }
            t = window.setTimeout(() => end(null), ms)
            pass.addEventListener('click', () => end(null), {once: true})
            a.addEventListener('click', () => end(min), {once: true})
            b.addEventListener('click', () => end(min + step * 2), {once: true})
          })
        },
        async done(winner: number, p: number): Promise<void> {
          act.replaceChildren()
          if (winner >= 0) {
            lead.textContent = `${c.name(winner)} ${num(p)} 拍下`
            await c.seal(box, winner, '成')
          } else lead.textContent = '没人出价，流拍'
          await wait(c.still() ? 300 : 900)
          box.classList.add('fj-out')
          await wait(300)
          box.remove()
        },
      }
    },

    /** 对手上门谈交易 */
    proposal(v: ProposalView): Promise<boolean> {
      const panel = c.overlay('fj-propose')
      const veil = panel.parentElement as HTMLElement
      panel.style.setProperty('--c', c.color(v.from))
      const who = el('header', 'fj-who')
      const title = el('div')
      title.append(el('h1', undefined, `${c.name(v.from)}来谈`), el('p', 'fj-sub', v.note))
      who.append(c.face(v.from, 'fj-face fj-face-lg'), title)
      const cols = el('div', 'fj-trade-body')
      const col = (t: string, tiles: TradeTile[], extra?: string) => {
        const box = el('div', 'fj-trade-col')
        box.append(el('h3', undefined, t))
        const wrap = el('div', 'fj-chips-wrap')
        for (const x of tiles) {
          const b = chip(x, true)
          b.disabled = true
          wrap.append(b)
        }
        if (extra) wrap.append(el('b', 'fj-num fj-plus', extra))
        if (!wrap.childNodes.length) wrap.append(el('span', 'fj-wait', '—'))
        box.append(wrap)
        return box
      }
      cols.append(
        col('要你的', v.want, v.cash < 0 ? `+ ${num(-v.cash)}` : undefined),
        col('给你', v.give, v.cash > 0 ? `+ ${num(v.cash)}` : undefined),
      )
      const no = button('不换'),
        yes = button('成交', true)
      const row = el('div', 'fj-row')
      row.append(no, yes)
      panel.append(who, cols, row)
      return new Promise(done => {
        const shut = () => {
          veil.classList.add('fj-out')
          setTimeout(() => veil.remove(), 320)
          done(false)
        }
        no.addEventListener('click', shut, {once: true})
        veil.addEventListener(FJ_DISMISS, shut, {once: true})
        yes.addEventListener(
          'click',
          async () => {
            no.disabled = yes.disabled = true
            await c.seal(panel, c.me, '成')
            done(true)
            await wait(c.still() ? 200 : 480)
            veil.classList.add('fj-out')
            setTimeout(() => veil.remove(), 320)
          },
          {once: true},
        )
      })
    },

    /** 开局选角色：上面十个半身像，点一个下面亮出本事，再点「就选」 */
    pickRole(cards: readonly RoleCard[], cancel = false): Promise<string> {
      const panel = c.overlay('fj-roles')
      const veil = panel.parentElement as HTMLElement
      panel.append(el('h1', undefined, '选角色'))
      const body = el('div', 'fj-role-pick')
      const grid = el('div', 'fj-role-grid')
      const info = el('section', 'fj-role-card fj-role-info')
      body.append(grid, info)
      panel.append(body)
      return new Promise(done => {
        let chosen = false,
          cur: RoleCard | null = null
        const go = button('', true)
        // 大厅里可以不选先回去；开局时必须选
        let foot: HTMLElement = go
        if (cancel) {
          const back = button('返回')
          foot = el('div', 'fj-row')
          foot.append(back, go)
          back.addEventListener('click', () => {
            if (chosen) return
            chosen = true
            veil.classList.add('fj-out')
            setTimeout(() => veil.remove(), 320)
            done('')
          })
        } else go.classList.add('fj-wide')
        const show = (r: RoleCard) => {
          cur = r
          for (const x of Array.from(grid.children)) x.classList.toggle('on', (x as HTMLElement).dataset.id === r.id)
          const head = el('header')
          head.append(el('h2', undefined, r.name), el('small', undefined, r.gear))
          info.replaceChildren(
            head,
            el('p', 'fj-role-skill', r.skill.name),
            el('p', undefined, r.skill.text),
            passiveList(r.passives),
            foot,
          )
          go.textContent = `就选${r.name}`
        }
        for (const r of cards) {
          const off = r.taken !== undefined || !!r.takenBy
          const b = el('button', off ? 'fj-role-tile taken' : 'fj-role-tile')
          b.type = 'button'
          b.dataset.id = r.id
          b.disabled = off
          const face = el('span', 'fj-role-face')
          if (r.face) {
            const img = el('img')
            img.src = r.face
            img.alt = ''
            face.append(img)
          } else face.append(c.face(c.me))
          b.append(face, el('span', 'fj-role-name', r.name))
          if (r.takenBy) b.append(el('span', 'fj-role-by', r.takenBy))
          else if (r.taken !== undefined) {
            const who = c.face(r.taken, 'fj-face fj-role-who')
            who.style.setProperty('--c', c.color(r.taken))
            b.append(who)
          }
          b.addEventListener('click', () => show(r))
          b.addEventListener('dblclick', () => go.click())
          grid.append(b)
        }
        const first = cards.find(r => r.taken === undefined && !r.takenBy)
        if (first) show(first)
        go.addEventListener('click', async () => {
          if (chosen || !cur) return
          chosen = true
          await c.seal(info, c.me)
          await wait(c.still() ? 150 : 420)
          veil.classList.add('fj-out')
          setTimeout(() => veil.remove(), 320)
          done(cur.id)
        })
      })
    },

    /** 你破产了：离桌 / 快进看结局 / 接着看 */
    out(place: number, rounds: number, skip = true): Promise<'leave' | 'skip' | 'watch'> {
      c.act.replaceChildren()
      const panel = c.overlay('fj-out-panel')
      const veil = panel.parentElement as HTMLElement
      panel.append(el('h1', undefined, '你出局了'), el('p', 'fj-sub', `第 ${place} 名 · 撑了 ${rounds} 回`))
      const watch = button('接着看')
      watch.classList.add('fj-wide')
      const row = el('div', 'fj-row')
      const leave = button('离桌'),
        fast = button('快进看结局', true)
      // 联机时别人还在打，不能自己快进
      if (skip) row.append(leave, fast)
      else row.append(leave)
      panel.append(row, watch)
      return new Promise(done => {
        const pick = (v: 'leave' | 'skip' | 'watch') => () => {
          veil.classList.add('fj-out')
          setTimeout(() => veil.remove(), 320)
          done(v)
        }
        leave.addEventListener('click', pick('leave'), {once: true})
        fast.addEventListener('click', pick('skip'), {once: true})
        watch.addEventListener('click', pick('watch'), {once: true})
      })
    },
  }
}

export type Panels = ReturnType<typeof createPanels>
