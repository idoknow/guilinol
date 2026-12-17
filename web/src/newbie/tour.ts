/**
 * 新手带玩「桂林第一天」控制器：开链、听玩法信号记完成、发奖励、写存档、排当前步、导航、给界面喂状态。
 *
 * - 只在联机模式（PlayMode 'solo'）跑；游览模式下任务卡收起、信号不记。
 * - 新角色走完机场引导（onboarding.guide = done）自动开链；老玩家从 L 互动菜单「新手任务」开（`newbie:open`）。
 * - 奖励经 creditReward('newbie_tour')，同一次写盘写进 save.newbieTour.done；服务端按 lib/newbie-tour.ts 核额。
 * - 不自起循环：`tick` 挂主循环 gameplay 段（main.ts）。
 * - 操作指引（./coach.ts）：任务卡第二行按端换说法，电脑浮键帽、手机圈真实按钮，卡住了提醒。
 * 文档：docs/newbie-tour.md。
 */
import {chapterRef, TOUR_CHAPTERS, TOUR_STEPS, type TourStepDef} from '../../../lib/newbie-tour'
import {isNight} from '../achievements/catalog'
import {creditReward} from '../game/commerce'
import {getPlayMode, onPlayMode} from '../game/play-mode'
import {cloneSave, getActiveSaveSnapshot, persistSaveSync} from '../game/save'
import {msUntilParkOpen} from '../merryland/park/style/park-clock.ts'
import {touchUi} from '../ui/input-mode'
import {chapterComplete, currentStep, progress, withDone, withState, type Gate} from './chain'
import {coachSub, createCoach} from './coach'
import {playFilm, filmPlaying, skipFilm, type FilmEngine} from './film'
import {FILM_NEAR, filmLines, markFilmSeen, seenFilms, STEP_FILMS} from './films'
import {newTourBlock, type TourSave} from './save-block'
import {createTourSignals, type SignalHost} from './signals'
import {createTourUi, type ChapterView, type CurrentView, type StepStatus, type TourView} from './ui'

export interface NewbieTourHost extends SignalHost {
  /** 游戏内钟点（0–24） */
  hour(): number
  /** 开 / 关小地图导航（source 'map'，走到 10 m 内自动结束） */
  setNav(target: {x: number; z: number; name: string} | null): void
  /** 当前导航目标（判断我们开的导航还在不在） */
  navTarget(): {x: number; z: number; name: string} | null
  /** 到场短片要的相机与地面（./film.ts）；场景没起来返回 null */
  film?(): FilmEngine | null
}

const OPEN: Gate = {open: true}
const EBIKE_PRICE = 1800
const TICK = 0.5
/** 章节奖励补发失败后隔多久再试（s）：写盘失败时别每 0.5 s 重试一次 */
const CHAPTER_RETRY = 10
/** 到场后站稳多久再放短片（s）：刚下车 / 刚出店的过渡先走完 */
const FILM_SETTLE = 1.2
/** 这些开着时不放短片：弹窗、图鉴、景点卡、拍照条、店铺 / 衣橱 / 改装、各玩法面板（同 entry.ts 判「有弹层」的清单） */
const FILM_BLOCKERS = [
  'dialog[open]',
  '.about-mask:not([hidden])',
  '.atlas:not([hidden])',
  '.book:not([hidden])',
  '.spot-card:not([hidden])',
  '.photo-bar:not([hidden])',
  '.render-pop:not([hidden])',
  '.shop-overlay.show',
  '.wardrobe-overlay.show',
  '.garage-overlay.show',
  '.drinks-order-panel:not([hidden])',
  '.mifen-cook-panel:not([hidden])',
  '.mifen-story-dialog:not([hidden])',
  '[data-story-dialog="1"]:not([hidden])',
].join(',')
/** 顶部卡位被这些占着时任务卡让位 */
const YIELD_SELECTORS = ['.gl-mission-hud:not([hidden])', '.nb-card:not([hidden])']

const yuan = (n: number) => `¥${n.toLocaleString('zh-CN')}`
const block = (): TourSave | undefined => getActiveSaveSnapshot().newbieTour

function writeTour(change: (t: TourSave) => TourSave, now = Date.now()): boolean {
  const save = getActiveSaveSnapshot()
  if (!save.newbieTour) return false
  const updated = change(save.newbieTour)
  if (updated === save.newbieTour) return true
  const next = cloneSave(save)
  next.newbieTour = updated
  next.updatedAt = Math.max(now, save.updatedAt + 1)
  return persistSaveSync(next)
}

function gateFor(host: NewbieTourHost, step: {id: string}): Gate {
  const h = host.hour()
  switch (step.id) {
    case 'drink':
    case 'mixue_shift':
      return h >= 7.5 && h < 23.5 ? OPEN : {open: false, why: '蜜雪 7:30 开门，先做别的'}
    case 'duty':
      return isNight(h) ? {open: false, why: '交警晚上下班了，天亮再来'} : OPEN
    case 'merryland': {
      if (import.meta.env.DEV) return OPEN
      const wait = msUntilParkOpen(Date.now())
      if (!wait) return OPEN
      const m = Math.ceil(wait / 60000)
      return {
        open: false,
        why: `笑满天北京时间 10:00 开园，还有 ${m >= 60 ? `${Math.floor(m / 60)} 小时 ${m % 60} 分` : `${m} 分钟`}`,
      }
    }
    case 'ebike_buy': {
      const money = getActiveSaveSnapshot().money
      return money >= EBIKE_PRICE ? OPEN : {open: false, why: `攒到 ${yuan(EBIKE_PRICE)} 再去（现有 ${yuan(money)}）`}
    }
    case 'mod':
    case 'street_show':
      return block()?.done.includes('ebike_buy') ? OPEN : {open: false, why: '先买下自己的电驴'}
    default:
      return OPEN
  }
}

export function mountNewbieTour(host: NewbieTourHost) {
  let lastCurrent: string | null = null
  let navFor: string | null = null
  let navAt: {x: number; z: number} | null = null
  let clock = 0
  let disposed = false
  let filmWait = 0
  let stepSince = 0
  let chapterWait = 0

  const ui = createTourUi({
    nav(on) {
      const cur = pick()
      if (!on || !cur) return setNav(null)
      setNav(cur.step)
    },
    setRunning(on) {
      const t = block()
      if (!t || t.state === 'done') return
      writeTour(x => withState(x, on ? 'active' : 'off', Date.now()))
      if (!on) setNav(null)
      refresh(true)
    },
  })

  const signals = createTourSignals(host, hit)
  const coach = createCoach({
    footPos: () => host.footPos(),
    keys: ui.keys,
    remind: text => ui.say(text),
  })

  /** 我们开的导航还在（玩家没换成自己的目标、也没走到） */
  const ownNav = () => {
    const t = host.navTarget()
    return !!navAt && !!t && Math.hypot(t.x - navAt.x, t.z - navAt.z) < 1
  }

  function setNav(step: TourStepDef | null) {
    if (!step?.at) {
      if (ownNav()) host.setNav(null)
      navFor = null
      navAt = null
      return
    }
    navAt = {x: step.at[0], z: step.at[1]}
    host.setNav({...navAt, name: step.place ?? step.title})
    navFor = step.id
  }

  const live = () => getPlayMode() === 'solo' && !disposed

  /** 当前步：先排开着门的；门全关就给第一个等门的。 */
  function pick() {
    const t = block()
    if (!t) return null
    return currentStep(TOUR_STEPS, t, s => gateFor(host, s))
  }

  /** 一个步骤的信号到了：强制顺序，只认当前步（门开着），记完成、发奖；集齐一章发章节奖励。 */
  function hit(id: string) {
    if (!live()) return
    const t = block()
    if (t?.state !== 'active' || t.done.includes(id)) return
    const cur = pick()
    if (!cur?.gate.open || cur.step.id !== id) return
    const step = TOUR_STEPS.find(s => s.id === id)
    if (!step) return
    if (!claim(id, step.reward)) return
    ui.say(step.reward ? `完成「${step.title}」 +${yuan(step.reward)}` : `完成「${step.title}」`, {sys: true})
    ui.flash()
    payChapters()
    if (navFor === id) setNav(null)
    refresh(true)
  }

  /**
   * 集齐的章节发章节奖励。步骤刚记完时发；之前没发成的（章节那笔写盘失败、云合并带来整章完成）由 `tick` 补发，
   * 幂等键不变，不会重复发。返回这次有没有发出去。
   */
  function payChapters(): boolean {
    const t = block()
    if (!t) return false
    let paid = false
    for (const ch of TOUR_CHAPTERS) {
      if (t.done.includes(chapterRef(ch.id)) || !chapterComplete(TOUR_STEPS, t, ch.id)) continue
      if (!claim(chapterRef(ch.id), ch.bonus)) {
        chapterWait = CHAPTER_RETRY
        break
      }
      ui.say(ch.bonus ? `「${ch.label}」集齐 +${yuan(ch.bonus)}` : `「${ch.label}」集齐`, {sys: true})
      paid = true
    }
    return paid
  }

  /** 记一条完成（步骤或章节），有钱就同一次写盘发钱。返回是否已记上。 */
  function claim(ref: string, amount: number): boolean {
    const now = Date.now()
    if (amount > 0) {
      const res = creditReward({
        source: 'newbie_tour',
        refId: ref,
        amount,
        idempotencyKey: `newbie_tour:${ref}`,
        patchSave: next => {
          if (next.newbieTour) next.newbieTour = withDone(next.newbieTour, ref, now, TOUR_STEPS)
        },
      })
      if (!res.ok) return false
      // 重放（钱早发过、完成标记没写上）：补写完成标记
      if (res.code === 'IDEMPOTENT_REPLAY') writeTour(t => withDone(t, ref, now, TOUR_STEPS), now)
      return !!block()?.done.includes(ref)
    }
    return writeTour(t => withDone(t, ref, now, TOUR_STEPS), now)
  }

  /** 开链：没有块就写一个新块；有块但关着就打开。 */
  function start(): boolean {
    const t = block()
    if (t) {
      // 重新打开：先按新状态刷一遍，任务册打开时显示的是「跳过教程」而不是旧的「继续教程」
      if (t.state === 'off' && writeTour(x => withState(x, 'active', Date.now()))) refresh(true)
      return true
    }
    const save = getActiveSaveSnapshot()
    const next = cloneSave(save)
    const now = Date.now()
    next.newbieTour = newTourBlock(now)
    next.updatedAt = Math.max(now, save.updatedAt + 1)
    if (!persistSaveSync(next)) return false
    lastCurrent = null
    refresh(true)
    return true
  }

  /** 新角色机场引导走完：自动开链（老存档没有 onboarding 块，不自动开）。 */
  function autoStart() {
    const save = getActiveSaveSnapshot()
    if (save.newbieTour || save.onboarding?.guide !== 'done') return
    if (document.querySelector('.nb-card:not([hidden])')) return
    if (start()) ui.say(TOUR_STEPS[0].msg)
  }

  function yielding() {
    if (filmPlaying()) return true
    const ds = document.body.dataset
    if (ds.intro || ds.photo === 'on' || ds.home !== undefined) return true
    return YIELD_SELECTORS.some(sel => document.querySelector(sel))
  }

  function view(): TourView {
    const t = block()
    const cur = t ? pick() : null
    const total = TOUR_STEPS.length
    const done = t ? progress(TOUR_STEPS, t).done : 0
    const earned = t
      ? TOUR_STEPS.filter(s => t.done.includes(s.id)).reduce((n, s) => n + s.reward, 0) +
        TOUR_CHAPTERS.filter(c => t.done.includes(chapterRef(c.id))).reduce((n, c) => n + c.bonus, 0)
      : 0
    const potential = TOUR_STEPS.reduce((n, s) => n + s.reward, 0) + TOUR_CHAPTERS.reduce((n, c) => n + c.bonus, 0)
    const chapters: ChapterView[] = TOUR_CHAPTERS.filter(c => c.steps.length).map(c => {
      const p = t ? progress(TOUR_STEPS, t, c.id) : {done: 0, total: c.steps.length}
      return {
        id: c.id,
        label: c.label,
        done: p.done,
        total: p.total,
        bonus: c.bonus,
        steps: c.steps.map(s => {
          const g = gateFor(host, s)
          const status: StepStatus = t?.done.includes(s.id)
            ? 'done'
            : cur?.step.id === s.id
              ? 'current'
              : g.open
                ? 'todo'
                : 'wait'
          return {
            id: s.id,
            title: s.title,
            hint: coachSub(s.id) ?? s.hint,
            reward: s.reward,
            status,
            wait: g.open ? undefined : g.why,
            canNav: !!s.at,
          }
        }),
      }
    })
    let current: CurrentView | null = null
    if (cur) {
      const s = cur.step
      current = {
        id: s.id,
        title: s.title,
        hint: coachSub(s.id) ?? s.hint,
        reward: s.reward,
        done,
        total,
        chapter: TOUR_CHAPTERS.find(c => c.id === s.chapter)?.label ?? '',
        wait: cur.gate.open ? undefined : cur.gate.why,
        canNav: !!s.at,
        nav: navFor === s.id,
      }
    }
    return {
      running: live() && t?.state === 'active',
      yield: yielding(),
      current,
      chapters,
      done,
      total,
      earned,
      potential,
      finished: t?.state === 'done',
    }
  }

  function refresh(force = false) {
    if (!force && ui.bookOpen) return
    const v = view()
    ui.render(v)
    // 当前步换了：阿漓发来这一步的消息
    const id = v.current?.id ?? null
    if (v.running && id && id !== lastCurrent) {
      const step = TOUR_STEPS.find(s => s.id === id)
      if (lastCurrent !== null && step) ui.say(step.msg, {quiet: v.yield})
      lastCurrent = id
      stepSince = 0
      // 强制带玩：换步自动导航到下一处（等门的不导）
      if (step && v.current && !v.current.wait) setNav(step)
    }
    if (v.finished && lastCurrent !== '#done') {
      if (lastCurrent !== null) ui.say('桂林第一天就到这儿。往后想去哪儿，地图上都有，玩得开心。')
      lastCurrent = '#done'
    }
    // 我们开的导航被玩家换掉 / 走到了：不再标记
    if (navFor && !ownNav()) {
      navFor = null
      navAt = null
    }
  }

  /** 操作指引跟当前步走：门开着、任务卡没让位（拍照时照样指快门）、任务册没开 */
  function coachStep() {
    if (block()?.state !== 'active' || ui.bookOpen || filmPlaying()) return null
    const ds = document.body.dataset
    if (ds.intro || ds.home !== undefined || YIELD_SELECTORS.some(sel => document.querySelector(sel))) return null
    const cur = pick()
    return cur?.gate.open ? cur.step : null
  }

  function tick(dt: number) {
    if (!live()) {
      coach.update(dt, null, false)
      return
    }
    signals.tick(dt)
    const cs = coachStep()
    coach.update(dt, cs, !!cs)
    stepSince += dt
    clock += dt
    if (clock < TICK) return
    const step = clock
    clock = 0
    autoStart()
    chapterWait = Math.max(0, chapterWait - step)
    const paid = !chapterWait && payChapters()
    refresh(paid)
    maybeFilm(step)
  }

  /** 到场短片：当前步有短片、没看过、玩家步行到了地点附近（就地短片：这一步亮起一会儿后）并站稳，就放。 */
  function maybeFilm(dt: number) {
    const engine = host.film?.()
    const t = block()
    const cur = t?.state === 'active' ? pick() : null
    const def = cur?.gate.open ? STEP_FILMS[cur.step.id] : undefined
    const pos = host.footPos()
    if (!engine || !cur || !def || !pos || filmPlaying() || yielding() || seenFilms().has(cur.step.id)) {
      filmWait = 0
      return
    }
    const ds = document.body.dataset
    if (ds.taxiRide || ds.carpool || ds.aboard !== undefined || document.querySelector(FILM_BLOCKERS)) {
      filmWait = 0
      return
    }
    const near = def.here
      ? stepSince > 2.5
      : !!cur.step.at && Math.hypot(pos.x - cur.step.at[0], pos.z - cur.step.at[1]) < FILM_NEAR
    filmWait = near ? filmWait + dt : 0
    if (filmWait < FILM_SETTLE) return
    filmWait = 0
    const at = def.at ?? (def.here ? null : cur.step.at)
    const played = playFilm(engine, {
      at: at ? {x: at[0], z: at[1]} : pos,
      title: def.title,
      lines: filmLines(def, touchUi()),
      height: def.height,
    })
    if (!played) return
    markFilmSeen(cur.step.id)
    ui.render(view())
    void played.then(() => refresh(true))
  }

  const onOpen = () => {
    if (!live()) return
    const fresh = !block()
    if (!start()) return
    if (fresh) ui.say(TOUR_STEPS[0].msg, {quiet: true})
    ui.openBook('list')
  }
  window.addEventListener('newbie:open', onOpen)
  const offMode = onPlayMode(() => {
    if (!live()) {
      setNav(null)
      coach.update(0, null, false)
    }
    refresh(true)
  })
  // 换端（键鼠 ↔ 触屏）：任务卡第二行马上换说法
  const onInputMode = () => refresh(true)
  window.addEventListener('glol:input-mode', onInputMode)
  // 存档读入时还没有当前步：首帧先记下，避免把第一步当成「换步」再发一遍消息
  lastCurrent = pick()?.step.id ?? null

  // 验收钩子（?verify / 开发服）：读状态、按信号记一步（同样只认当前步）、直接放某一步的短片
  if (import.meta.env.DEV || new URLSearchParams(location.search).has('verify'))
    (window as unknown as Record<string, unknown>).__glolNewbie = {
      state: () => ({
        current: pick()?.step.id ?? null,
        done: [...(block()?.done ?? [])],
        films: [...seenFilms()],
        earned: view().earned,
      }),
      hit,
      film(id: string) {
        const def = STEP_FILMS[id]
        const step = TOUR_STEPS.find(s => s.id === id)
        const engine = host.film?.()
        const pos = host.footPos()
        if (!def || !step || !engine || !pos) return false
        const at = def.at ?? (def.here ? null : step.at)
        return !!playFilm(engine, {
          at: at ? {x: at[0], z: at[1]} : pos,
          title: def.title,
          lines: filmLines(def, touchUi()),
          height: def.height,
        })
      },
      skipFilm,
      coach: () => coach.state(),
    }

  return {
    tick,
    /** L 菜单「新手任务」：没开过就开链，然后打开任务册 */
    open: onOpen,
    dispose() {
      disposed = true
      skipFilm()
      window.removeEventListener('newbie:open', onOpen)
      window.removeEventListener('glol:input-mode', onInputMode)
      offMode()
      coach.dispose()
      signals.dispose()
      ui.dispose()
    },
  }
}

export type NewbieTour = ReturnType<typeof mountNewbieTour>
