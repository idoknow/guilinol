/**
 * 打油茶店的模拟：客人进店落座出单、接单排队、灶台六步（炒 捶 煮 滤 配 端）、喝茶给钱、续碗。
 * 不碰 three、不碰 DOM；固定步长 step(dt) 推进，玩家操作走下面的命令，画面、界面、声音读 state 和 events。
 */
import {
  POT_MAX,
  addFuel,
  addTopping,
  arrivalsPerMinute,
  boilScore,
  makeOrder,
  missingToppings,
  moodOf,
  newBoil,
  newPound,
  newRoast,
  newStrain,
  newTop,
  nextArrivalGap,
  payFor,
  payForRefill,
  poundScore,
  pressPound,
  quality,
  refillOdds,
  releasePound,
  releaseRoast,
  releaseStrain,
  roastScore,
  stepBoil,
  stepPound,
  stepRoast,
  stepStrain,
  stopWater,
  strainScore,
  topScore,
  waterTarget,
  BOIL_ZONE,
  PATIENCE_ORDER,
  PATIENCE_REFILL,
  PATIENCE_SERVE,
  TOPPING_NAME,
  type BoilState,
  type Hit,
  type Mood,
  type Order,
  type PoundState,
  type RoastState,
  type Scores,
  type StrainState,
  type TopState,
  type TopVerdict,
  type Topping,
  must,
} from './rules'
import {GUEST_SPEED, TABLES, routeLength, routeTo, seatsOf, type Seat} from './scene/layout'

export type Step = 'idle' | 'roast' | 'pound' | 'boil' | 'strain' | 'top' | 'serve'
export const STEPS = ['roast', 'pound', 'boil', 'strain', 'top', 'serve'] as const
export const STEP_NAME: Readonly<Record<Exclude<Step, 'idle'>, string>> = {
  roast: '炒',
  pound: '捶',
  boil: '煮',
  strain: '滤',
  top: '配',
  serve: '端',
}

export type PartyPhase = 'enter' | 'order' | 'wait' | 'drink' | 'ask' | 'leave'

export interface Party {
  id: number
  table: number
  seats: Seat[]
  order: Order
  phase: PartyPhase
  /** 这个阶段过了多久 */
  t: number
  patience: number
  patienceMax: number
  /** 已经续过几回 */
  refills: number
  /** 桌上这轮是续的碗 */
  refillRound: boolean
  mood: Mood | null
  remark: string
  /** 这轮要给的钱（喝了一口才给） */
  due: {base: number; tip: number}
  paid: number
  enterTime: number
  leaveTime: number
  angry: boolean
  reacted: boolean
}

export interface Ticket {
  id: number
  party: number
  table: number
  refill: boolean
  bowls: number
  order: Order
}

export interface Brew {
  roast: number
  pound: number
  boil: number
  /** 加了多少水 / 该加多少 */
  water: number
  target: number
}

export interface Station {
  step: Step
  t: number
  ticket: Ticket | null
  roast: RoastState | null
  pound: PoundState | null
  boil: BoilState | null
  strain: StrainState | null
  top: TopState | null
  target: number
  /** 锅里现有的茶（碗），没煮好之前是 0 */
  pot: number
  brew: Brew | null
  scores: Scores
  holding: boolean
  stir: number
  tilt: number
  /** 步骤之间的小停顿 */
  next: Step | null
  wait: number
  lastTop: number
}

export type ShopEvent =
  | {type: 'arrive'; party: Party}
  | {type: 'order'; party: Party}
  | {type: 'accept'; party: Party; ticket: Ticket}
  | {type: 'step'; step: Step; ticket: Ticket | null}
  | {type: 'dump'}
  | {type: 'roastDone'; score: number; burnt: boolean}
  | {type: 'beat'; heavy: boolean}
  | {type: 'strike'; heavy: boolean; hit: Hit; combo: number}
  | {type: 'charge'}
  | {type: 'miss'}
  | {type: 'pourStart'}
  | {type: 'pourStop'; enough: boolean}
  | {type: 'waterLine'}
  | {type: 'fuel'}
  | {type: 'overflow'}
  | {type: 'boilDone'; score: number}
  | {type: 'bowlDone'; index: number; fill: number}
  | {type: 'spill'}
  | {type: 'topping'; topping: Topping; verdict: TopVerdict}
  | {type: 'ready'; ticket: Ticket}
  | {type: 'serve'; party: Party; ticket: Ticket}
  | {type: 'wrongTable'}
  | {type: 'react'; party: Party; amount: number}
  | {type: 'ask'; party: Party}
  | {type: 'leave'; party: Party}
  | {type: 'gone'; party: Party}
  | {type: 'abort'; ticket: Ticket}

/** 喝第一口给钱、亮反应；再过一会儿决定续不续 */
const SIP_AT = 1.6
const DRINK_TIME = 3.6
/** 步骤之间停一下，给镜头和反馈留时间 */
const STEP_PAUSE = 0.55
/** 配完最后一样，停一下自动进「端」 */
const TOP_SETTLE = 0.6
/** 续碗等上茶的耐心比头一回短 */
const PATIENCE_REFILL_SERVE = PATIENCE_SERVE * 0.5
/** 锅里够几成一碗才肯直接滤 */
const REFILL_MIN = 0.85

export interface ShopOptions {
  rng: () => number
  hour: number
  tide: number
  heat: number
  /** 第一桌多久后进门（秒） */
  firstArrival?: number
  /** 开门时已经坐好、马上要点单的桌数 */
  openSeated?: number
}

export function createShop(opts: ShopOptions) {
  const rng = opts.rng
  const rate = arrivalsPerMinute(opts.hour, opts.tide, opts.heat)
  const parties: Party[] = []
  const queue: Ticket[] = []
  const events: ShopEvent[] = []
  const emptyScores = (): Scores => ({roast: 0, pound: 0, boil: 0, strain: 0, top: 0})
  const st: Station = {
    step: 'idle',
    t: 0,
    ticket: null,
    roast: null,
    pound: null,
    boil: null,
    strain: null,
    top: null,
    target: 0,
    pot: 0,
    brew: null,
    scores: emptyScores(),
    holding: false,
    stir: 0,
    tilt: 0,
    next: null,
    wait: 0,
    lastTop: 0,
  }
  let nextArrival = opts.firstArrival ?? 2.5
  let partyId = 0
  let ticketId = 0
  let orderId = 0
  let time = 0
  let earned = 0
  let served = 0
  let waterLineHit = false
  let overflowing = false

  const emit = (e: ShopEvent) => events.push(e)
  const partyOf = (id: number) => parties.find(p => p.id === id) ?? null
  const freeTables = () => TABLES.map((_, i) => i).filter(i => !parties.some(p => p.table === i))

  function spawn(seated = false): boolean {
    const free = freeTables()
    if (!free.length) return false
    const table = free[Math.floor(rng() * free.length) % free.length]
    const order = makeOrder(++orderId, rng)
    const seats = seatsOf(table).slice(0, order.bowls)
    const walk = Math.max(...seats.map(s => routeLength(routeTo(s)))) / GUEST_SPEED
    const p: Party = {
      id: ++partyId,
      table,
      seats,
      order,
      phase: 'enter',
      t: 0,
      patience: 0,
      patienceMax: 1,
      refills: 0,
      refillRound: false,
      mood: null,
      remark: '',
      due: {base: 0, tip: 0},
      paid: 0,
      // 一桌人前后脚进门，最后一个坐下再出单
      enterTime: walk + 0.45 * (seats.length - 1) + 0.9,
      leaveTime: walk * 0.9 + 0.6,
      angry: false,
      reacted: false,
    }
    if (seated) p.t = p.enterTime
    parties.push(p)
    emit({type: 'arrive', party: p})
    return true
  }

  function setPhase(p: Party, phase: PartyPhase, patience = 0): void {
    p.phase = phase
    p.t = 0
    p.patience = patience
    p.patienceMax = Math.max(1, patience)
  }

  function leave(p: Party, angry: boolean): void {
    if (p.phase === 'leave') return
    p.angry = angry
    const tIdx = queue.findIndex(t => t.party === p.id)
    if (tIdx >= 0) queue.splice(tIdx, 1)
    if (st.ticket?.party === p.id) abortTicket()
    setPhase(p, 'leave')
    emit({type: 'leave', party: p})
  }

  function abortTicket(): void {
    const tk = st.ticket
    if (!tk) return
    // 茶已经煮好了就留在锅里给别桌续；没煮好的倒掉
    if (st.step === 'roast' || st.step === 'pound' || st.step === 'boil') {
      st.pot = 0
      st.brew = null
    }
    emit({type: 'abort', ticket: tk})
    goIdle()
  }

  function goIdle(): void {
    st.ticket = null
    st.step = 'idle'
    st.t = 0
    st.roast = st.pound = st.boil = st.strain = st.top = null
    st.next = null
    st.wait = 0
    st.holding = false
    st.tilt = 0
    emit({type: 'step', step: 'idle', ticket: null})
  }

  function enter(step: Step): void {
    st.step = step
    st.t = 0
    st.next = null
    st.wait = 0
    st.holding = false
    st.tilt = 0
    const tk = must(st.ticket)
    if (step === 'roast') st.roast = newRoast()
    if (step === 'pound') st.pound = newPound()
    if (step === 'boil') {
      st.boil = newBoil()
      waterLineHit = false
      overflowing = false
    }
    if (step === 'strain') st.strain = newStrain(tk.bowls, st.pot)
    if (step === 'top') {
      st.top = newTop()
      st.lastTop = 0
    }
    if (step === 'serve') emit({type: 'ready', ticket: tk})
    emit({type: 'step', step, ticket: tk})
  }

  function after(step: Step): void {
    st.next = step
    st.wait = STEP_PAUSE
    st.holding = false
  }

  function startTicket(): void {
    // 锅里有茶时先给续碗的桌滤，省一锅
    let i = queue.findIndex(t => t.refill && st.pot >= t.bowls * REFILL_MIN)
    if (i < 0) i = 0
    const tk = queue.splice(i, 1)[0]
    st.ticket = tk
    st.scores = emptyScores()
    if (tk.refill && st.brew && st.pot >= tk.bowls * REFILL_MIN) {
      st.scores.roast = st.brew.roast
      st.scores.pound = st.brew.pound
      st.scores.boil = st.brew.boil
      enter('strain')
      return
    }
    if (st.pot > 0.05) emit({type: 'dump'})
    st.pot = 0
    st.brew = null
    st.target = waterTarget(tk.order)
    enter('roast')
  }

  // ── 灶台各步的收尾 ──
  function finishRoast(): void {
    const r = must(st.roast)
    st.scores.roast = roastScore(r)
    emit({type: 'roastDone', score: st.scores.roast, burnt: r.burnt})
    after('pound')
  }
  function finishPound(): void {
    st.scores.pound = poundScore(must(st.pound))
    after('boil')
  }
  function finishBoil(): void {
    const b = must(st.boil)
    st.scores.boil = boilScore(b, st.target)
    st.pot = b.water
    st.brew = {roast: st.scores.roast, pound: st.scores.pound, boil: st.scores.boil, water: b.water, target: st.target}
    emit({type: 'boilDone', score: st.scores.boil})
    after('strain')
  }
  function finishStrain(): void {
    const s = must(st.strain)
    st.scores.strain = strainScore(s)
    st.pot = Math.max(0, s.pot)
    after('top')
  }
  function finishTop(): void {
    if (st.step !== 'top' || st.next) return
    st.scores.top = topScore(must(st.top), must(st.ticket).order)
    after('serve')
  }

  function remark(p: Party, sc: Scores, refill: boolean): string {
    const o = p.order
    const top = st.top
    const mood = p.mood
    if (sc.roast <= 0.16) return '糊了'
    if (top && o.avoid && top.added.has(o.avoid)) return `说了不要${TOPPING_NAME[o.avoid]}`
    if (top) {
      const miss = missingToppings(top, o)
      if (miss.length) return `少了${TOPPING_NAME[miss[0]]}`
    }
    if (mood === 'great') return refill ? '再来一碗也香' : '好茶'
    const brew = st.brew
    if (brew && brew.water - brew.target > 0.7) return '太淡了'
    if (brew && brew.target - brew.water > 0.7) return '太浓了'
    if (sc.pound < 0.5) return '没捶透'
    if (st.strain?.spilled) return '洒出来了'
    if (sc.strain < 0.6) return '碗没满'
    if (sc.roast < 0.5) return '火候差点'
    if (p.patience / p.patienceMax < 0.15) return '等好久'
    return mood === 'good' ? '不错' : '还行'
  }

  /** 接单 / 接续碗 */
  function accept(id: number): boolean {
    const p = partyOf(id)
    if (!p || (p.phase !== 'order' && p.phase !== 'ask')) return false
    const refill = p.phase === 'ask'
    if (refill) p.refillRound = true
    setPhase(p, 'wait', refill ? PATIENCE_REFILL_SERVE : PATIENCE_SERVE)
    const order: Order = refill ? {...p.order, baba: false} : p.order
    const tk: Ticket = {id: ++ticketId, party: p.id, table: p.table, refill, bowls: p.order.bowls, order}
    queue.push(tk)
    emit({type: 'accept', party: p, ticket: tk})
    return true
  }

  function fuel(): boolean {
    const b = st.boil
    if (st.step !== 'boil' || st.next || !b?.waterDone || b.over) return false
    addFuel(b)
    emit({type: 'fuel'})
    return true
  }

  /** 上茶：点客人或按钮。传了桌号就得是这桌 */
  function serve(partyId?: number): boolean {
    if (st.step !== 'serve' || st.next) return false
    const tk = must(st.ticket)
    if (partyId !== undefined && partyId !== tk.party) {
      emit({type: 'wrongTable'})
      return false
    }
    const p = partyOf(tk.party)
    if (!p) {
      goIdle()
      return false
    }
    const q = quality(st.scores)
    p.mood = moodOf(q)
    if (tk.refill) {
      const one = payForRefill(q)
      p.due = {base: one.base * tk.bowls, tip: one.tip * tk.bowls}
      p.refills++
    } else p.due = payFor(p.order, q, p.patience / p.patienceMax)
    p.remark = remark(p, st.scores, tk.refill)
    p.reacted = false
    setPhase(p, 'drink')
    served++
    emit({type: 'serve', party: p, ticket: tk})
    goIdle()
    return true
  }

  for (let i = 0; i < (opts.openSeated ?? 0); i++) spawn(true)

  return {
    parties,
    queue,
    station: st,
    events,
    get time() {
      return time
    },
    get earned() {
      return earned
    },
    get served() {
      return served
    },
    /** 锅里现在的液面（碗）：煮时看水，滤时看剩的 */
    potLevel(): number {
      if (st.step === 'boil' && st.boil) return st.boil.water
      if (st.step === 'strain' && st.strain) return st.strain.pot
      return st.pot
    },

    step(dt: number): void {
      time += dt
      // 来客
      nextArrival -= dt
      if (nextArrival <= 0) nextArrival = spawn() ? nextArrivalGap(rate, rng) : 5

      // 客人
      for (let i = parties.length - 1; i >= 0; i--) {
        const p = parties[i]
        p.t += dt
        if (p.phase === 'enter') {
          if (p.t >= p.enterTime) {
            setPhase(p, 'order', PATIENCE_ORDER)
            emit({type: 'order', party: p})
          }
        } else if (p.phase === 'order' || p.phase === 'wait' || p.phase === 'ask') {
          p.patience -= dt
          // 等着要续的过点就笑着走；没接单、等上茶等到头的是气走的
          if (p.patience <= 0) leave(p, p.phase !== 'ask')
        } else if (p.phase === 'drink') {
          if (!p.reacted && p.t >= SIP_AT) {
            p.reacted = true
            const amount = p.due.base + p.due.tip
            p.paid += amount
            earned += amount
            emit({type: 'react', party: p, amount})
          }
          if (p.t >= DRINK_TIME) {
            if (rng() < refillOdds(p.refills, p.mood ?? 'meh')) {
              setPhase(p, 'ask', PATIENCE_REFILL)
              emit({type: 'ask', party: p})
            } else leave(p, false)
          }
        } else if (p.phase === 'leave' && p.t >= p.leaveTime) {
          parties.splice(i, 1)
          emit({type: 'gone', party: p})
        }
      }

      // 灶台
      if (st.step === 'idle') {
        st.t += dt
        if (st.t > 0.35 && queue.length) startTicket()
        return
      }
      st.t += dt
      if (st.next) {
        st.wait -= dt
        if (st.wait <= 0) enter(st.next)
        return
      }
      switch (st.step) {
        case 'roast': {
          const r = must(st.roast)
          stepRoast(r, dt, st.holding, st.holding ? st.stir : 0)
          if (r.over) finishRoast()
          break
        }
        case 'pound': {
          const p = must(st.pound)
          const before = p.t
          const missed = stepPound(p, dt)
          for (const b of p.beats) if (before < b.at && p.t >= b.at) emit({type: 'beat', heavy: b.heavy})
          for (let k = 0; k < missed; k++) emit({type: 'miss'})
          if (p.over) finishPound()
          break
        }
        case 'boil': {
          const b = must(st.boil)
          const wasDone = b.waterDone
          stepBoil(b, dt, st.target)
          if (!waterLineHit && b.water >= st.target - 0.05) {
            waterLineHit = true
            emit({type: 'waterLine'})
          }
          if (!wasDone && b.waterDone) emit({type: 'pourStop', enough: true})
          const over = b.waterDone && b.temp > BOIL_ZONE[1]
          if (over && !overflowing) emit({type: 'overflow'})
          overflowing = over
          if (b.over) finishBoil()
          break
        }
        case 'strain': {
          const s = must(st.strain)
          const cur = s.current
          if (stepStrain(s, dt, st.holding ? st.tilt : 0) === 'spill') emit({type: 'spill'})
          if (s.current !== cur) emit({type: 'bowlDone', index: cur, fill: s.fills[cur]})
          if (s.over) finishStrain()
          break
        }
        case 'top': {
          const tk = must(st.ticket)
          if (st.lastTop > 0 || (!tk.order.want.length && !tk.order.baba)) {
            st.lastTop += dt
            if (!missingToppings(must(st.top), tk.order).length && st.lastTop >= TOP_SETTLE) finishTop()
          }
          break
        }
      }
    },

    /** 主操作按下：指针按在画面上，或按住空格 */
    press(): void {
      if (st.next || st.step === 'idle') return
      st.holding = true
      if (st.step === 'pound') {
        const r = pressPound(must(st.pound))
        if (r.struck) emit({type: 'strike', heavy: false, hit: r.hit, combo: must(st.pound).combo})
        else if (r.heavy) emit({type: 'charge'})
      } else if (st.step === 'boil') {
        const b = must(st.boil)
        if (!b.waterDone) {
          b.pouring = true
          emit({type: 'pourStart'})
        } else fuel()
      } else if (st.step === 'serve') serve()
    },

    release(): void {
      if (!st.holding) return
      st.holding = false
      if (st.next) return
      if (st.step === 'roast') {
        if (releaseRoast(must(st.roast))) finishRoast()
      } else if (st.step === 'pound') {
        const r = releasePound(must(st.pound))
        if (r.struck) emit({type: 'strike', heavy: r.heavy, hit: r.hit, combo: must(st.pound).combo})
      } else if (st.step === 'boil') {
        const b = must(st.boil)
        if (b.pouring) {
          stopWater(b, st.target)
          emit({type: 'pourStop', enough: b.waterDone})
        }
      } else if (st.step === 'strain') {
        const s = must(st.strain)
        const cur = s.current
        if (releaseStrain(s)) emit({type: 'bowlDone', index: cur, fill: s.fills[cur]})
        if (s.over) finishStrain()
      }
    },

    /** 翻炒快慢 0–1 */
    setStir(k: number): void {
      st.stir = Math.max(0, Math.min(1, k))
    },
    /** 倾锅角度 0–1 */
    setTilt(k: number): void {
      st.tilt = Math.max(0, Math.min(1, k))
    },

    topping(t: Topping): TopVerdict | null {
      if (st.step !== 'top' || st.next) return null
      const v = addTopping(must(st.top), must(st.ticket).order, t)
      if (v !== 'again') st.lastTop = 0.0001
      emit({type: 'topping', topping: t, verdict: v})
      return v
    },

    accept,
    fuel,
    serve,
    /** 不等了，按现在这样端 */
    finishTop,

    /** 回车：眼下最该干的那件事 */
    primary(): string | null {
      const asking = parties
        .filter(p => p.phase === 'order' || p.phase === 'ask')
        .sort((a, b) => a.patience - b.patience)[0]
      if (asking && st.step !== 'serve') return accept(asking.id) ? 'accept' : null
      if (st.step === 'top') {
        finishTop()
        return 'top'
      }
      if (st.step === 'serve') return serve() ? 'serve' : null
      if (asking) return accept(asking.id) ? 'accept' : null
      return null
    },

    /** 本局已入账但还没离店的客人都请走（离店时用） */
    closeUp(): void {
      for (const p of parties) if (p.phase !== 'leave') leave(p, false)
    },

    drain(): ShopEvent[] {
      return events.splice(0, events.length)
    },
    potMax: POT_MAX,
  }
}

export type Shop = ReturnType<typeof createShop>
