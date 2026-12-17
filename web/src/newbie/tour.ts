/**
 * 新手带玩「桂林第一天」控制器：开链、听玩法信号记完成、发奖励、写存档、排当前步、导航、给界面喂状态。
 *
 * - 只在联机模式（PlayMode 'solo'）跑；游览模式下任务卡收起、信号不记。
 * - 新角色走完机场引导（onboarding.guide = done）自动开链；老玩家从 L 互动菜单「新手任务」开（`newbie:open`）。
 * - 奖励经 creditReward('newbie_tour')，同一次写盘写进 save.newbieTour.done；服务端按 lib/newbie-tour.ts 核额。
 * - 不自起循环：`tick` 挂主循环 gameplay 段（main.ts）。
 * 文档：docs/newbie-tour.md。
 */
import {chapterRef, TOUR_CHAPTERS, TOUR_STEPS, type TourStepDef} from '../../../lib/newbie-tour'
import {isNight} from '../achievements/catalog'
import {creditReward} from '../game/commerce'
import {getPlayMode, onPlayMode} from '../game/play-mode'
import {cloneSave, getActiveSaveSnapshot, persistSaveSync} from '../game/save'
import {msUntilParkOpen} from '../merryland/park/style/park-clock.ts'
import {
  chapterComplete,
  currentStep,
  progress,
  withDone,
  withSkipped,
  withState,
  withUnskipped,
  type Gate,
} from './chain'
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
}

const OPEN: Gate = {open: true}
const EBIKE_PRICE = 1800
const TICK = 0.5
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

  const ui = createTourUi({
    nav(on) {
      const cur = pick()
      if (!on || !cur) return setNav(null)
      setNav(cur.step)
    },
    skip(id) {
      if (writeTour(t => withSkipped(t, id))) {
        if (navFor === id) setNav(null)
        refresh(true)
      }
    },
    resume(id) {
      if (writeTour(t => withUnskipped(t, id))) refresh(true)
    },
    go(id) {
      writeTour(t => withUnskipped(t, id))
      const step = TOUR_STEPS.find(s => s.id === id)
      if (step) setNav(step)
      refresh(true)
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

  /** 一个步骤的信号到了：没完成就记完成、发奖；集齐一章发章节奖励。 */
  function hit(id: string) {
    if (!live()) return
    const t = block()
    if (!t || t.done.includes(id)) return
    const step = TOUR_STEPS.find(s => s.id === id)
    if (!step) return
    if (!claim(id, step.reward)) return
    const quiet = t.state !== 'active'
    ui.say(step.reward ? `完成「${step.title}」 +${yuan(step.reward)}` : `完成「${step.title}」`, {sys: true, quiet})
    ui.flash()
    const after = block()
    const ch = TOUR_CHAPTERS.find(c => c.id === step.chapter)
    if (after && ch && chapterComplete(TOUR_STEPS, after, ch.id) && !after.done.includes(chapterRef(ch.id))) {
      if (claim(chapterRef(ch.id), ch.bonus))
        ui.say(ch.bonus ? `「${ch.label}」集齐 +${yuan(ch.bonus)}` : `「${ch.label}」集齐`, {sys: true, quiet})
    }
    if (navFor === id) setNav(null)
    refresh(true)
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
      if (t.state === 'off') writeTour(x => withState(x, 'active', Date.now()))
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
            : t?.skipped.includes(s.id)
              ? 'skipped'
              : cur?.step.id === s.id
                ? 'current'
                : g.open
                  ? 'todo'
                  : 'wait'
          return {
            id: s.id,
            title: s.title,
            hint: s.hint,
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
        hint: s.hint,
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

  function tick(dt: number) {
    if (!live()) return
    signals.tick(dt)
    clock += dt
    if (clock < TICK) return
    clock = 0
    autoStart()
    refresh()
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
    if (!live()) setNav(null)
    refresh(true)
  })
  // 存档读入时还没有当前步：首帧先记下，避免把第一步当成「换步」再发一遍消息
  lastCurrent = pick()?.step.id ?? null

  return {
    tick,
    /** L 菜单「新手任务」：没开过就开链，然后打开任务册 */
    open: onOpen,
    dispose() {
      disposed = true
      window.removeEventListener('newbie:open', onOpen)
      offMode()
      signals.dispose()
      ui.dispose()
    },
  }
}

export type NewbieTour = ReturnType<typeof mountNewbieTour>
