/**
 * 打油茶店的界面：左上离店、右上钱匣、左侧桌单、锅周环形表、客人头顶气泡、底部步骤条和提示、情境按钮。
 * 每帧读 shop / view 状态改 DOM，只在内容变了才重写。键鼠和触屏同一套按钮；键帽只在桌面显示。
 */
import * as THREE from 'three'
import './youcha.css'
import {BOWL, CHECK, COIN, LEAVE, LOG, TOPPING_ICON} from './icons'
import {
  BOIL_NEED,
  BOIL_ZONE,
  FILL_LINE,
  FILL_SPILL,
  POT_MAX,
  ROAST_BURN,
  ROAST_WINDOW,
  STRENGTH_NAME,
  TOPPINGS,
  TOPPING_NAME,
  poundCharge,
  type Hit,
  type Order,
  type Topping,
  must,
} from './rules'
import type {ShopScene} from './scene'
import {STEPS, STEP_NAME, type Party, type Shop, type ShopEvent} from './shop'
import type {View} from './view'

export interface HudHooks {
  leave(): void
  accept(partyId: number): void
  topping(t: Topping): void
  fuel(): void
  done(): void
  serve(): void
}

const HIT_WORD: Record<Hit, string> = {perfect: '正', good: '好', ok: '偏', light: '轻了', miss: '空'}
const NS = 'http://www.w3.org/2000/svg'
const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, html = ''): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag)
  e.className = cls
  if (html) e.innerHTML = html
  return e
}
const sv = (tag: string, attrs: Record<string, string | number>): SVGElement => {
  const e = document.createElementNS(NS, tag)
  for (const k in attrs) e.setAttribute(k, String(attrs[k]))
  return e
}
const money = (n: number) => `¥${Math.round(n)}`

/** 环形表：270° 开口朝下，从左下顺时针走到右下 */
const SWEEP = 75
function arc(c: SVGElement, a: number, b: number): void {
  const a0 = Math.max(0, Math.min(1, a)),
    b0 = Math.max(0, Math.min(1, b))
  const len = Math.max(0, b0 - a0) * SWEEP
  c.setAttribute('stroke-dasharray', `${len.toFixed(2)} 100`)
  c.setAttribute('stroke-dashoffset', (-a0 * SWEEP).toFixed(2))
  c.style.display = len > 0.05 ? '' : 'none'
}

function orderHtml(o: Order, added?: ReadonlySet<Topping>): string {
  const want = o.want
    .map(
      t => `<span class="yc-tp${added?.has(t) ? ' is-in' : ''}" title="${TOPPING_NAME[t]}">${TOPPING_ICON[t]}</span>`,
    )
    .join('')
  const avoid = o.avoid
    ? `<span class="yc-tp is-no${added?.has(o.avoid) ? ' is-bad' : ''}" title="不要${TOPPING_NAME[o.avoid]}">${TOPPING_ICON[o.avoid]}</span>`
    : ''
  const baba = o.baba
    ? `<span class="yc-tp${added?.has('baba') ? ' is-in' : ''}" title="粑粑">${TOPPING_ICON.baba}</span>`
    : ''
  return `<span class="yc-st">${STRENGTH_NAME[o.strength]}</span>${want}${baba}${avoid}`
}

export function createHud(root: HTMLElement, shop: Shop, view: View, ss: ShopScene, hooks: HudHooks) {
  const st = shop.station
  const hud = el('div', 'yc-hud')
  root.appendChild(hud)

  // ── 左上离店 ──
  const leave = el('button', 'yc-leave', `${LEAVE}<span>离店</span><kbd>Esc</kbd>`)
  leave.type = 'button'
  leave.addEventListener('click', () => hooks.leave())
  hud.appendChild(leave)

  // ── 右上钱匣 ──
  const till = el('div', 'yc-till', `${COIN}<b>¥0</b>`)
  const tillN = till.querySelector('b') as HTMLElement
  hud.appendChild(till)

  // ── 左侧桌单 ──
  const rail = el('div', 'yc-rail')
  hud.appendChild(rail)
  const cards = new Map<number, {el: HTMLButtonElement; bar: HTMLElement; sig: string}>()

  // ── 锅周环形表 ──
  const svgRoot = sv('svg', {class: 'yc-ring'}) as SVGSVGElement
  const g = sv('g', {}) as SVGGElement
  const ring = (cls: string) => {
    const c = sv('circle', {class: cls, r: 10, pathLength: 100, fill: 'none'})
    g.appendChild(c)
    return c
  }
  const track = ring('yc-r-track')
  const zone = ring('yc-r-zone')
  const danger = ring('yc-r-danger')
  const prog = ring('yc-r-prog')
  const inner = ring('yc-r-inner')
  const tick = sv('line', {class: 'yc-r-tick'})
  g.appendChild(tick)
  const target = sv('circle', {class: 'yc-r-target', r: 10, fill: 'none'})
  g.appendChild(target)
  const approach: SVGElement[] = []
  for (let i = 0; i < 4; i++) {
    const c = sv('circle', {class: 'yc-r-beat', r: 10, fill: 'none'})
    g.appendChild(c)
    approach.push(c)
  }
  svgRoot.appendChild(g)
  hud.appendChild(svgRoot)
  const pops = el('div', 'yc-pops')
  hud.appendChild(pops)

  // ── 头顶气泡 ──
  const bubbles = el('div', 'yc-bubbles')
  hud.appendChild(bubbles)
  const bubs = new Map<number, {el: HTMLButtonElement; sig: string; until: number}>()

  // ── 底部 ──
  const dock = el('div', 'yc-dock')
  const acts = el('div', 'yc-acts')
  const hint = el('div', 'yc-hint')
  const steps = el('ol', 'yc-steps', STEPS.map(s => `<li data-s="${s}">${STEP_NAME[s]}</li>`).join(''))
  dock.append(acts, hint, steps)
  hud.appendChild(dock)
  const stepEls = Array.from(steps.children) as HTMLElement[]

  const toastEl = el('div', 'yc-toast')
  hud.appendChild(toastEl)
  let toastT = 0

  // 情境按钮：一次建好，按步骤显隐
  const btn = (cls: string, html: string, on: () => void) => {
    const b = el('button', `yc-act ${cls}`, html)
    b.type = 'button'
    b.addEventListener('pointerdown', e => e.stopPropagation())
    b.addEventListener('click', e => {
      e.stopPropagation()
      on()
    })
    acts.appendChild(b)
    return b
  }
  const topBtns = TOPPINGS.map((t, i) =>
    btn('is-top', `${TOPPING_ICON[t]}<span>${TOPPING_NAME[t]}</span><kbd>${i + 1}</kbd>`, () => hooks.topping(t)),
  )
  const doneBtn = btn('is-go', `${CHECK}<span>好了</span><kbd>Enter</kbd>`, () => hooks.done())
  const fuelBtn = btn('is-go', `${LOG}<span>加柴</span><kbd>F</kbd>`, () => hooks.fuel())
  const serveBtn = btn('is-go', `${BOWL}<span>上茶</span><kbd>Enter</kbd>`, () => hooks.serve())
  let actsSig = ''

  // ── 小工具 ──
  const tmp = {x: 0, y: 0, on: false}
  const v = new THREE.Vector3()
  function pop(text: string, kind = '', x?: number, y?: number): void {
    const p = el('span', `yc-pop ${kind}`)
    p.textContent = text
    const pot = ss.potScreen()
    p.style.left = `${x ?? pot.x}px`
    p.style.top = `${y ?? pot.y - pot.r * 1.5 - 14}px`
    p.addEventListener('animationend', () => p.remove())
    pops.appendChild(p)
    while (pops.childElementCount > 6) pops.firstElementChild?.remove()
  }
  function gain(n: number): void {
    tillN.textContent = money(shop.earned)
    const p = el('span', 'yc-gain')
    p.textContent = `+${money(n)}`
    p.addEventListener('animationend', () => p.remove())
    till.appendChild(p)
    till.classList.remove('is-hit')
    void till.offsetWidth
    till.classList.add('is-hit')
  }
  function toast(text: string, sec = 2.4): void {
    toastEl.textContent = text
    toastEl.classList.add('is-on')
    toastT = sec
  }

  // ── 事件 → 反馈 ──
  function onEvent(ev: ShopEvent): void {
    switch (ev.type) {
      case 'strike':
        pop(
          ev.combo >= 3 && ev.hit !== 'miss' ? `${HIT_WORD[ev.hit]} ×${ev.combo}` : HIT_WORD[ev.hit],
          ev.hit === 'miss' || ev.hit === 'light' ? 'is-bad' : ev.hit === 'perfect' ? 'is-best' : '',
        )
        break
      case 'miss':
        pop('空', 'is-bad')
        break
      case 'roastDone':
        pop(ev.burnt ? '糊了' : ev.score >= 0.8 ? '香' : '还生', ev.burnt ? 'is-bad' : ev.score >= 0.8 ? 'is-best' : '')
        break
      case 'boilDone':
        pop(
          ev.score >= 0.8 ? '滚而不溢' : ev.score >= 0.5 ? '火候还行' : '火候欠',
          ev.score >= 0.8 ? 'is-best' : ev.score < 0.5 ? 'is-bad' : '',
        )
        break
      case 'overflow':
        pop('溢了', 'is-bad')
        break
      case 'waterLine':
        pop('到线', 'is-best')
        break
      case 'spill':
        pop('洒了', 'is-bad')
        break
      case 'bowlDone':
        if (ev.fill >= FILL_LINE[0] && ev.fill <= FILL_LINE[1]) pop('满', 'is-best')
        else if (ev.fill < FILL_LINE[0]) pop('浅了', '')
        break
      case 'topping':
        if (ev.verdict === 'avoid') pop(`说了不要${TOPPING_NAME[ev.topping]}`, 'is-bad')
        else if (ev.verdict === 'extra') pop(`没点${TOPPING_NAME[ev.topping]}`, '')
        break
      case 'wrongTable':
        toast('不是这桌的')
        break
      case 'react':
        if (ev.amount > 0) gain(ev.amount)
        break
      case 'abort':
        toast(`${ev.ticket.table + 1} 号桌不等了`)
        break
    }
  }

  // ── 桌单 ──
  function cardSig(p: Party): string {
    const now = st.ticket?.party === p.id
    const added = now && st.step === 'top' ? [...(st.top?.added ?? [])].join() : ''
    return `${p.phase}|${now}|${added}|${p.refillRound}`
  }
  function drawRail(): void {
    const show = shop.parties.filter(p => p.phase === 'order' || p.phase === 'ask' || p.phase === 'wait')
    const order = show.sort((a, b) => {
      const ra = st.ticket?.party === a.id ? -1 : a.phase === 'wait' ? 0 : 1
      const rb = st.ticket?.party === b.id ? -1 : b.phase === 'wait' ? 0 : 1
      return ra - rb || a.id - b.id
    })
    const keep = new Set(order.map(p => p.id))
    for (const [id, c] of cards)
      if (!keep.has(id)) {
        c.el.remove()
        cards.delete(id)
      }
    order.forEach((p, i) => {
      let c = cards.get(p.id)
      const sig = cardSig(p)
      if (!c) {
        const e = el('button', 'yc-card')
        e.type = 'button'
        e.addEventListener('pointerdown', ev => ev.stopPropagation())
        e.addEventListener('click', ev => {
          ev.stopPropagation()
          const party = shop.parties.find(x => x.id === p.id)
          if (party && (party.phase === 'order' || party.phase === 'ask')) hooks.accept(p.id)
        })
        c = {el: e, bar: e, sig: ''}
        cards.set(p.id, c)
      }
      if (c.sig !== sig) {
        c.sig = sig
        const now = st.ticket?.party === p.id
        const askNew = p.phase === 'order'
        const askMore = p.phase === 'ask'
        const o = p.order
        const head = `<span class="yc-tn"><b>${p.table + 1}</b>号桌</span><span class="yc-n">×${o.bowls}</span>`
        const body = askMore
          ? `<span class="yc-ask">再来一碗</span>`
          : orderHtml(p.refillRound ? {...o, baba: false} : o, now && st.step === 'top' ? st.top?.added : undefined)
        const tag = askNew
          ? '<span class="yc-take">接单</span>'
          : askMore
            ? '<span class="yc-take">续</span>'
            : now
              ? `<span class="yc-now">${st.step === 'idle' ? '' : STEP_NAME[st.step]}</span>`
              : ''
        c.el.innerHTML = `<span class="yc-card-h">${head}${tag}</span><span class="yc-card-b">${body}</span><i class="yc-bar"></i>`
        c.el.className = `yc-card${now ? ' is-now' : ''}${askNew || askMore ? ' is-take' : ''}`
        c.el.disabled = !(askNew || askMore)
        c.bar = c.el.querySelector('.yc-bar') as HTMLElement
      }
      if (rail.children[i] !== c.el) rail.insertBefore(c.el, rail.children[i] ?? null)
      const k = Math.max(0, p.patience / p.patienceMax)
      c.bar.style.transform = `scaleX(${k.toFixed(3)})`
      c.bar.dataset.k = k < 0.25 ? 'low' : k < 0.5 ? 'mid' : ''
    })
  }

  // ── 气泡 ──
  function drawBubbles(): void {
    const t = shop.time
    for (const p of shop.parties) {
      let text = ''
      let kind = ''
      let take = false
      if (p.phase === 'order') {
        text = `×${p.order.bowls} 点茶`
        take = true
      } else if (p.phase === 'ask') {
        text = '再来一碗'
        take = true
      } else if (p.phase === 'drink' && p.reacted) {
        const amt = p.due.base + p.due.tip
        text = `${p.remark}${amt > 0 ? ` <em>+${money(amt)}</em>` : ''}`
        kind = p.mood === 'bad' || p.mood === 'meh' ? 'is-meh' : 'is-good'
      } else if (p.phase === 'leave' && p.angry && p.t < 1.8) {
        text = '不等了'
        kind = 'is-bad'
      }
      let b = bubs.get(p.id)
      if (!text) {
        if (b) {
          b.el.remove()
          bubs.delete(p.id)
        }
        continue
      }
      const sig = `${kind}|${take}|${text}`
      if (!b) {
        const e = el('button', 'yc-bub')
        e.type = 'button'
        e.addEventListener('pointerdown', ev => ev.stopPropagation())
        e.addEventListener('click', ev => {
          ev.stopPropagation()
          const party = shop.parties.find(x => x.id === p.id)
          if (party && (party.phase === 'order' || party.phase === 'ask')) hooks.accept(p.id)
        })
        bubbles.appendChild(e)
        b = {el: e, sig: '', until: t}
        bubs.set(p.id, b)
      }
      if (b.sig !== sig) {
        b.sig = sig
        b.el.innerHTML = `<span>${text}</span>${take ? '<i class="yc-bar"></i>' : ''}`
        b.el.className = `yc-bub ${kind}${take ? ' is-take' : ''}`
        b.el.disabled = !take
      }
      const head = view.head(p.id, v)
      if (head) ss.project(head, tmp)
      const on = !!head && tmp.on && tmp.x > -40 && tmp.x < ss.size.w + 40
      b.el.style.visibility = on ? '' : 'hidden'
      if (on) b.el.style.transform = `translate(${tmp.x.toFixed(1)}px, ${tmp.y.toFixed(1)}px) translate(-50%, -100%)`
      if (take) {
        const bar = b.el.querySelector<HTMLElement>('.yc-bar')
        if (bar) bar.style.transform = `scaleX(${Math.max(0, p.patience / p.patienceMax).toFixed(3)})`
      }
    }
    for (const [id, b] of bubs)
      if (!shop.parties.some(p => p.id === id)) {
        b.el.remove()
        bubs.delete(id)
      }
  }

  // ── 环形表 ──
  function hideRing(): void {
    svgRoot.style.display = 'none'
  }
  function drawRing(): void {
    if (st.next || st.step === 'idle' || st.step === 'top' || st.step === 'serve') {
      hideRing()
      return
    }
    let cx: number, cy: number, R: number
    const pot = ss.potScreen()
    if (st.step === 'strain' && st.strain && !st.strain.over) {
      // 跟着当前这只碗
      const bowl = view.trayBowl(st.strain.current)
      if (bowl) {
        bowl.getWorldPosition(v)
        ss.project(v, tmp)
        cx = tmp.x
        cy = tmp.y
      } else {
        cx = pot.x
        cy = pot.y
      }
      R = Math.max(30, pot.r * 0.62)
    } else {
      cx = pot.x
      cy = pot.y
      R = Math.max(54, pot.r * 1.42)
    }
    svgRoot.style.display = ''
    const {w, h} = ss.size
    svgRoot.setAttribute('viewBox', `0 0 ${w} ${h}`)
    g.setAttribute('transform', `translate(${cx.toFixed(1)} ${cy.toFixed(1)}) rotate(135)`)
    for (const c of [track, zone, danger, prog, inner]) c.setAttribute('r', R.toFixed(1))
    inner.setAttribute('r', (R - 7).toFixed(1))
    arc(track, 0, 1)
    tick.style.display = 'none'
    target.style.display = 'none'
    for (const a of approach) a.style.display = 'none'
    prog.classList.remove('is-hot', 'is-bad')
    switch (st.step) {
      case 'roast': {
        const r = must(st.roast)
        arc(zone, ROAST_WINDOW[0] / ROAST_BURN, ROAST_WINDOW[1] / ROAST_BURN)
        arc(danger, ROAST_WINDOW[1] / ROAST_BURN, 1)
        arc(prog, 0, r.done / ROAST_BURN)
        if (r.scorch > 0.45) prog.classList.add('is-bad')
        arc(inner, 0, r.scorch)
        inner.classList.toggle('is-bad', true)
        break
      }
      case 'pound': {
        const p = must(st.pound)
        arc(zone, 0, 0)
        arc(danger, 0, 0)
        arc(prog, 0, p.beats.filter(b => b.hit && b.hit !== 'miss').length / p.beats.length)
        arc(inner, 0, poundCharge(p))
        inner.classList.toggle('is-bad', true)
        // 收缩的节拍圈：碰到靶圈那一下捶
        target.style.display = ''
        target.setAttribute('r', (R * 0.72).toFixed(1))
        let k = 0
        for (const b of p.beats) {
          if (b.hit || k >= approach.length) continue
          const d = b.at - p.t
          if (d > 0.9 || d < -0.2) continue
          const a = approach[k++]
          a.style.display = ''
          a.setAttribute('r', (R * 0.72 * (1 + Math.max(0, d) * 0.9)).toFixed(1))
          a.setAttribute('class', `yc-r-beat${b.heavy ? ' is-heavy' : ''}`)
          a.style.opacity = Math.min(1, (0.9 - d) * 2.6).toFixed(2)
        }
        break
      }
      case 'boil': {
        const b = must(st.boil)
        if (!b.waterDone) {
          // 水位：刻度是这单该到的线
          arc(zone, (st.target - 0.6) / POT_MAX, (st.target + 0.5) / POT_MAX)
          arc(danger, 0, 0)
          arc(prog, 0, b.water / POT_MAX)
          arc(inner, 0, 0)
          // 组已经转过 135°，组内 0° 就是表头
          const a = (st.target / POT_MAX) * 1.5 * Math.PI
          tick.style.display = ''
          tick.setAttribute('x1', ((R - 9) * Math.cos(a)).toFixed(1))
          tick.setAttribute('y1', ((R - 9) * Math.sin(a)).toFixed(1))
          tick.setAttribute('x2', ((R + 9) * Math.cos(a)).toFixed(1))
          tick.setAttribute('y2', ((R + 9) * Math.sin(a)).toFixed(1))
        } else {
          const top = 1.3
          arc(zone, BOIL_ZONE[0] / top, BOIL_ZONE[1] / top)
          arc(danger, BOIL_ZONE[1] / top, 1)
          arc(prog, 0, b.temp / top)
          if (b.temp > BOIL_ZONE[1]) prog.classList.add('is-bad')
          else if (b.temp >= BOIL_ZONE[0]) prog.classList.add('is-hot')
          arc(inner, 0, b.held / BOIL_NEED)
          inner.classList.toggle('is-bad', false)
        }
        break
      }
      case 'strain': {
        const s = must(st.strain)
        const f = s.fills[Math.min(s.current, s.fills.length - 1)] ?? 0
        arc(zone, FILL_LINE[0] / FILL_SPILL, FILL_LINE[1] / FILL_SPILL)
        arc(danger, FILL_LINE[1] / FILL_SPILL, 1)
        arc(prog, 0, f / FILL_SPILL)
        if (f > FILL_LINE[1]) prog.classList.add('is-bad')
        arc(inner, 0, 0)
        break
      }
    }
  }

  // ── 提示和按钮 ──
  function hintFor(): [string, string] {
    if (st.next) return ['', '']
    switch (st.step) {
      case 'idle': {
        const asking = shop.parties.some(p => p.phase === 'order' || p.phase === 'ask')
        if (asking) return ['Enter', '点客人接单']
        return ['', shop.parties.length ? '等客人点茶' : '等客人进门']
      }
      case 'roast': {
        const r = must(st.roast)
        if (!st.holding) return ['空格', r.done > 0.05 ? '按住接着炒' : '按住画圈翻炒']
        if (r.scorch > 0.5) return ['', '快糊了，翻快点']
        if (r.done >= ROAST_WINDOW[0]) return ['', '香了，松手']
        return ['', st.stir < 0.25 ? '画圈翻匀' : '炒出香']
      }
      case 'pound': {
        const p = must(st.pound)
        const next = p.beats.find(b => !b.hit)
        if (next?.heavy && next.at - p.t < 1) return ['空格', '红圈按住蓄力，碰圈松手']
        return ['空格', '圈碰到圈就捶']
      }
      case 'boil': {
        const b = must(st.boil)
        if (!b.waterDone) return ['空格', st.holding ? '到线松手' : '按住倒水']
        if (b.temp > BOIL_ZONE[1]) return ['', '要溢了，别加柴']
        if (b.temp < BOIL_ZONE[0]) return ['F', '火小，加柴']
        return ['', '滚而不溢，守住']
      }
      case 'strain':
        return ['空格', st.holding ? '满线松手' : '按住倾锅，往上拖倒快']
      case 'top':
        return ['1–5', '照单撒料']
      case 'serve':
        return ['Enter', `端给 ${(st.ticket?.table ?? 0) + 1} 号桌`]
    }
  }
  let hintSig = ''
  function drawDock(): void {
    const [key, text] = hintFor()
    const sig = `${key}|${text}`
    if (sig !== hintSig) {
      hintSig = sig
      hint.innerHTML = text ? `${key ? `<kbd>${key}</kbd>` : ''}<span>${text}</span>` : ''
      hint.classList.toggle('is-on', !!text)
    }
    const cur = st.next ?? st.step
    const refill = !!st.ticket?.refill
    const ci = STEPS.indexOf(cur as (typeof STEPS)[number])
    stepEls.forEach((e, i) => {
      const state = !st.ticket ? '' : refill && i < 3 ? 'skip' : i < ci ? 'done' : i === ci ? 'now' : ''
      if (e.dataset.k !== state) e.dataset.k = state
    })
    steps.classList.toggle('is-on', !!st.ticket)

    const sigA = `${st.step}|${!!st.next}|${st.boil?.waterDone ?? ''}`
    if (sigA !== actsSig) {
      actsSig = sigA
      const live = !st.next
      for (const b of topBtns) b.hidden = !(live && st.step === 'top')
      doneBtn.hidden = !(live && st.step === 'top')
      fuelBtn.hidden = !(live && st.step === 'boil' && !!st.boil?.waterDone)
      serveBtn.hidden = !(live && st.step === 'serve')
      acts.classList.toggle('is-top', st.step === 'top')
    }
    if (st.step === 'top' && st.top && st.ticket) {
      const o = st.ticket.order
      TOPPINGS.forEach((t, i) => {
        const b = topBtns[i]
        const state = must(st.top).added.has(t) ? 'in' : o.avoid === t ? 'no' : ''
        if (b.dataset.k !== state) b.dataset.k = state
      })
    }
  }

  return {
    toast,
    pop,
    update(dt: number): void {
      for (const ev of shop.events) onEvent(ev)
      tillN.textContent = money(shop.earned)
      drawRail()
      drawBubbles()
      drawRing()
      drawDock()
      if (toastT > 0) {
        toastT -= dt
        if (toastT <= 0) toastEl.classList.remove('is-on')
      }
    },
    dispose(): void {
      hud.remove()
    },
  }
}

export type Hud = ReturnType<typeof createHud>
