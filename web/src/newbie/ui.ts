/**
 * 新手带玩界面：一张任务卡（下沿挂向导「阿漓」发来的手机消息）、任务册弹窗（清单 / 消息两页）。
 * 纯视图：tour.ts 把状态整理成 TourView 交给 render，按钮回调回 tour.ts。界面动画全用 CSS，不自起循环。
 */
import './ui.css'
import {safeShowModal} from '../lib/dom-guards'
import {touchUi} from '../ui/input-mode'

export const GUIDE_NAME = '阿漓'

export type StepStatus = 'done' | 'current' | 'skipped' | 'todo' | 'wait'
export interface StepView {
  id: string
  title: string
  hint: string
  reward: number
  status: StepStatus
  /** status 'wait' / 当前步在等门时的原因 */
  wait?: string
  canNav: boolean
}
export interface ChapterView {
  id: string
  label: string
  done: number
  total: number
  bonus: number
  steps: StepView[]
}
export interface CurrentView {
  id: string
  title: string
  hint: string
  reward: number
  /** 已完成的步骤数（卡片显示 已完成/总数） */
  done: number
  total: number
  chapter: string
  wait?: string
  canNav: boolean
  nav: boolean
}
export interface TourView {
  /** 任务链在进行（state active）；off / done 时任务卡不显示，任务册仍可打开 */
  running: boolean
  /** 别的东西占着顶部卡位（接单任务、新手机场引导、拍照、入场影片） */
  yield: boolean
  current: CurrentView | null
  chapters: ChapterView[]
  done: number
  total: number
  earned: number
  potential: number
  finished: boolean
}
export interface Message {
  text: string
  at: number
  /** 系统行（奖励到账、章节完成）：不算阿漓说的话 */
  sys?: boolean
}

export interface TourUiActions {
  nav(on: boolean): void
  skip(id: string): void
  resume(id: string): void
  /** 任务册里点「导航」：跳回这一步并开导航 */
  go(id: string): void
  setRunning(on: boolean): void
}

const AVATAR = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2.5 16.5 6.2 8.4l2.4 4.1 3.1-7.6 3.6 8.2 1.9-3.2 4.3 6.6" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round"/><path d="M3 19.6c2.2-1.1 4-1.1 6 0s4 1.1 6 0 4-1.1 6 0" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>`
/** 取模板里必有的节点（模板写死，找不到是代码错） */
function q<T extends Element>(root: ParentNode, sel: string): T {
  const el = root.querySelector<T>(sel)
  if (!el) throw new Error(`newbie ui: ${sel}`)
  return el
}
const yuan = (n: number) => `¥${n.toLocaleString('zh-CN')}`
const esc = (s: string) => s.replace(/[&<>"]/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'})[c] ?? c)
const hm = (t: number) => {
  const d = new Date(t)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}
const STATUS_LABEL: Record<StepStatus, string> = {
  done: '已完成',
  current: '进行中',
  skipped: '已跳过',
  todo: '',
  wait: '稍后',
}

/** 消息在左下停留时长：按字数给，最短 6 s、最长 14 s。 */
export const messageHoldMs = (text: string) => Math.max(6000, Math.min(14000, 2600 + text.length * 170))

export function createTourUi(actions: TourUiActions) {
  // --- 顶部任务卡 ---------------------------------------------------------------------------
  const card = document.createElement('section')
  card.className = 'tz-card'
  card.hidden = true
  card.setAttribute('aria-label', '新手任务')
  card.innerHTML = `<div class="tz-bar"><button type="button" class="tz-open" aria-label="打开任务册"><i class="tz-count ui-num"></i><span class="tz-main"><b class="tz-what"></b><span class="tz-sub"></span></span><em class="tz-pay ui-num"></em></button>
    <button type="button" class="tz-nav" aria-pressed="false" title="导航到这一步">导航</button></div>`
  const what = q<HTMLElement>(card, '.tz-what'),
    sub = q<HTMLElement>(card, '.tz-sub'),
    count = q<HTMLElement>(card, '.tz-count'),
    pay = q<HTMLElement>(card, '.tz-pay'),
    navBtn = q<HTMLButtonElement>(card, '.tz-nav')
  q<HTMLButtonElement>(card, '.tz-open').onclick = () => openBook('list')
  navBtn.onclick = () => actions.nav(navBtn.getAttribute('aria-pressed') !== 'true')

  // --- 手机消息：挂在任务卡下沿的一条通知（向导「阿漓」发来的短信），点开是消息页 ---------------
  const note = document.createElement('button')
  note.type = 'button'
  note.className = 'tz-note'
  note.hidden = true
  note.innerHTML = `<span class="tz-ava">${AVATAR}</span><span class="tz-note-text"></span>`
  const noteText = q<HTMLElement>(note, '.tz-note-text')
  note.onclick = () => openBook('chat')
  card.append(note)
  let noteTimer = 0
  let unread = 0

  // --- 任务册 -----------------------------------------------------------------------------------
  const book = document.createElement('dialog')
  book.className = 'tz-book'
  book.setAttribute('aria-label', '新手任务册')
  book.innerHTML = `<div class="tz-book-in">
    <header class="tz-head"><span class="tz-ava">${AVATAR}</span><div class="tz-head-t"><b>桂林第一天</b><span class="tz-head-sub ui-num"></span></div>
      <button type="button" class="tz-x" aria-label="关闭">×</button></header>
    <nav class="tz-tabs" role="tablist"><button type="button" role="tab" data-tab="list">清单</button><button type="button" role="tab" data-tab="chat">消息</button></nav>
    <div class="tz-pane tz-list" data-pane="list"></div>
    <div class="tz-pane tz-chat" data-pane="chat" hidden><ol></ol></div>
    <div class="tz-foot"><button type="button" class="tz-toggle"></button></div></div>`
  const head = q<HTMLElement>(book, '.tz-head-sub'),
    list = q<HTMLElement>(book, '.tz-list'),
    chat = q<HTMLOListElement>(book, '.tz-chat ol'),
    toggle = q<HTMLButtonElement>(book, '.tz-toggle')
  q<HTMLButtonElement>(book, '.tz-x').onclick = () => book.close()
  book.addEventListener('click', e => {
    if (e.target === book) book.close()
  })
  for (const tab of Array.from(book.querySelectorAll<HTMLButtonElement>('.tz-tabs button')))
    tab.onclick = () => showTab(tab.dataset.tab as 'list' | 'chat')
  toggle.onclick = () => actions.setRunning(!last?.running)
  list.addEventListener('click', e => {
    const btn = (e.target as Element).closest<HTMLButtonElement>('button[data-act]')
    if (!btn) return
    const id = btn.dataset.id ?? ''
    if (btn.dataset.act === 'skip') actions.skip(id)
    else if (btn.dataset.act === 'resume') actions.resume(id)
    else if (btn.dataset.act === 'go') {
      actions.go(id)
      book.close()
    }
  })

  document.body.append(card, book)

  const messages: Message[] = []
  let last: TourView | null = null

  function showTab(tab: 'list' | 'chat') {
    for (const b of Array.from(book.querySelectorAll<HTMLButtonElement>('.tz-tabs button')))
      b.setAttribute('aria-selected', String(b.dataset.tab === tab))
    for (const p of Array.from(book.querySelectorAll<HTMLElement>('.tz-pane'))) p.hidden = p.dataset.pane !== tab
    if (tab === 'chat') queueMicrotask(() => chat.lastElementChild?.scrollIntoView({block: 'end'}))
    else queueMicrotask(() => list.querySelector('.is-current')?.scrollIntoView({block: 'center'}))
  }

  function openBook(tab: 'list' | 'chat' = 'list') {
    if (last) paintBook(last)
    paintChat()
    if (!safeShowModal(book)) return
    if (document.pointerLockElement) document.exitPointerLock?.()
    showTab(tab)
    // showModal 默认把焦点给第一个按钮（关闭键），焦点环一打开就挂在 × 上；改给当前分页
    book.querySelector<HTMLButtonElement>(`.tz-tabs [data-tab="${tab}"]`)?.focus({preventScroll: true})
    hideNote()
  }

  function hideNote() {
    clearTimeout(noteTimer)
    note.hidden = true
    unread = 0
    card.removeAttribute('data-unread')
  }

  function paintChat() {
    chat.innerHTML = messages
      .map(
        m => `<li class="${m.sys ? 'tz-sys' : ''}"><p>${esc(m.text)}</p><time class="ui-num">${hm(m.at)}</time></li>`,
      )
      .join('')
  }

  function paintBook(v: TourView) {
    head.textContent = `${v.done}/${v.total} · 已领 ${yuan(v.earned)}`
    toggle.textContent = v.finished ? '全部完成' : v.running ? '暂停引导' : '继续引导'
    toggle.disabled = v.finished
    list.innerHTML = v.chapters
      .map(c => {
        const rows = c.steps
          .map(s => {
            const tag = STATUS_LABEL[s.status]
            const act =
              s.status === 'skipped'
                ? `<button type="button" data-act="resume" data-id="${s.id}">回来做</button>`
                : s.status === 'current' || s.status === 'todo' || s.status === 'wait'
                  ? `${s.canNav ? `<button type="button" data-act="go" data-id="${s.id}">导航</button>` : ''}<button type="button" data-act="skip" data-id="${s.id}" class="tz-quiet">跳过</button>`
                  : ''
            return `<li class="is-${s.status}"><i class="tz-dot" aria-hidden="true"></i><div class="tz-row"><b>${esc(s.title)}</b><span>${esc(s.status === 'wait' && s.wait ? s.wait : s.hint)}</span></div>
              <span class="tz-row-r">${tag ? `<small>${tag}</small>` : ''}${s.reward ? `<em class="ui-num">${yuan(s.reward)}</em>` : ''}${act}</span></li>`
          })
          .join('')
        return `<section class="tz-ch${c.done === c.total ? ' is-full' : ''}"><h3><span>${esc(c.label)}</span><small class="ui-num">${c.done}/${c.total}${c.bonus ? ` · 集齐 ${yuan(c.bonus)}` : ''}</small></h3><ol>${rows}</ol></section>`
      })
      .join('')
  }

  function render(v: TourView) {
    last = v
    const c = v.current
    const show = v.running && !v.yield && !!c
    card.hidden = !show
    if (show && c) {
      count.textContent = `${c.done}/${c.total}`
      what.textContent = c.title
      sub.textContent = c.wait ?? c.hint
      card.classList.toggle('is-wait', !!c.wait)
      pay.textContent = c.reward ? `+${yuan(c.reward)}` : ''
      pay.hidden = !c.reward
      navBtn.hidden = !c.canNav
      navBtn.setAttribute('aria-pressed', String(c.nav))
    }
    if (book.open) paintBook(v)
  }

  /** 新消息：进消息记录，并在任务卡下沿弹一条（任务册开着就直接刷新消息页；任务卡让位时只记未读）。 */
  function say(text: string, opts: {sys?: boolean; quiet?: boolean} = {}) {
    messages.push({text, at: Date.now(), sys: opts.sys})
    if (messages.length > 80) messages.splice(0, messages.length - 80)
    if (book.open) {
      paintChat()
      return
    }
    if (opts.quiet) return
    if (!opts.sys) {
      unread++
      card.dataset.unread = String(unread)
    }
    noteText.textContent = opts.sys ? text : `${GUIDE_NAME}：${text}`
    note.classList.toggle('is-sys', !!opts.sys)
    note.hidden = false
    note.classList.remove('tz-pop')
    void note.offsetWidth
    note.classList.add('tz-pop')
    clearTimeout(noteTimer)
    noteTimer = window.setTimeout(() => {
      note.hidden = true
    }, messageHoldMs(text))
  }

  /** 一枚步骤完成的小反馈：任务卡闪一下底色。 */
  function flash() {
    card.classList.remove('tz-flash')
    void card.offsetWidth
    card.classList.add('tz-flash')
  }

  return {
    render,
    say,
    flash,
    openBook,
    get bookOpen() {
      return book.open
    },
    get touch() {
      return touchUi()
    },
    dispose() {
      clearTimeout(noteTimer)
      if (book.open) book.close()
      card.remove()
      book.remove()
    },
  }
}

export type TourUi = ReturnType<typeof createTourUi>
