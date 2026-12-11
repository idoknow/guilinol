/**
 * 「炸街」界面（docs/emoto-mod.md、docs/ui.md）：
 *  - 区 2 右上（余额正下方）：剩余时间、得分、三个热点进度、当前热点的方向距离和热度条；
 *  - 区 4 底中：取车提示、招式弹字、连击倍率与连击窗口条、战报卡；
 *  - 开场倒数在画面上部，不挡中央和道路。
 * 只有战报卡可点（进 TOUCH_UI_SELECTOR）；其余 pointer-events:none。
 */
import './street-show.css'
import {COMBO_WINDOW, SHOW_TIERS, type ShowEvent} from './street-show-score'

export interface HudFrame {
  time: number
  score: number
  spots: readonly boolean[]
  spot: number
  spotName: string
  heat: number
  inside: boolean
  dist: number
  /** 热点相对镜头朝向的方位角（rad，0 = 正前，正 = 右）。 */
  bearing: number
  combo: number
  mult: number
  pending: number
  window: number
  live: string
}

export interface ResultView {
  score: number
  tier: number
  best: number
  newBest: boolean
  reward: number
  rows: readonly [string, string][]
  next: string
}

export interface ShowHud {
  phase(p: 'mount' | 'count' | 'run' | 'result'): void
  tip(text: string | null, key?: string): void
  count(n: number): void
  frame(f: HudFrame, dt: number): void
  event(ev: ShowEvent): void
  banner(text: string): void
  result(v: ResultView, onAgain: () => void, onQuit: () => void): void
  update(dt: number): void
  dispose(): void
}

const fmt = (n: number) => Math.round(n).toLocaleString('en-US')
const clock = (s: number) => {
  const t = Math.max(0, Math.ceil(s))
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, parent?: HTMLElement, text?: string) {
  const e = document.createElement(tag)
  e.className = cls
  if (text !== undefined) e.textContent = text
  parent?.appendChild(e)
  return e
}

/** 重新播放一次 CSS 动画。 */
function replay(e: HTMLElement, cls: string) {
  e.classList.remove(cls)
  void e.offsetWidth
  e.classList.add(cls)
}

const ARROW =
  '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 1.5 13.5 13 8 10.2 2.5 13Z" fill="currentColor"/></svg>'

/** 底中会被这些常驻条占住：连击读数和提示条要让到它们上面。 */
const RIDE_BARS = ['.ride-hud', '.vehicle-action']

export function createShowHud(): ShowHud {
  const root = el('div', 'ss-hud')
  root.dataset.phase = 'mount'

  // 区 2：时间 / 分数 / 热点
  const card = el('div', 'ss-card', root)
  const time = el('div', 'ss-time', card, '1:30')
  const score = el('div', 'ss-score', card, '0')
  const spotRow = el('div', 'ss-spot', card)
  const dots = el('span', 'ss-dots', spotRow)
  const dotEls = [0, 1, 2].map(() => el('i', '', dots))
  const spotName = el('span', 'ss-spot-name', spotRow)
  const spotWhere = el('span', 'ss-where', spotRow)
  const arrow = el('span', 'ss-arrow', spotWhere)
  arrow.innerHTML = ARROW
  const dist = el('span', 'ss-dist', spotWhere)
  const heat = el('div', 'ss-heat', card)
  const heatFill = el('b', '', heat)

  // 区 4：弹字 + 连击
  const combo = el('div', 'ss-combo', root)
  const feed = el('div', 'ss-feed', combo)
  const live = el('div', 'ss-live', combo)
  const mult = el('div', 'ss-mult', combo)
  const pend = el('div', 'ss-pend', combo)
  const win = el('div', 'ss-window', combo)
  const winFill = el('b', '', win)

  const tip = el('div', 'ss-tip', root)
  const countEl = el('div', 'ss-count', root)
  const bannerEl = el('div', 'ss-banner', root)

  const res = el('section', 'ss-result', root)
  res.setAttribute('role', 'dialog')
  res.setAttribute('aria-label', '炸街战报')
  res.hidden = true

  document.body.appendChild(root)
  document.body.dataset.streetShow = '1'

  let shownScore = 0
  let targetScore = 0
  let lastCombo = 0
  let lastTime = -1
  let roll: {el: HTMLElement; from: number; to: number; t: number} | null = null
  let keyHandler: ((e: KeyboardEvent) => void) | null = null
  let placeT = 0

  function clearKeys() {
    if (keyHandler) window.removeEventListener('keydown', keyHandler, true)
    keyHandler = null
  }

  return {
    phase(p) {
      root.dataset.phase = p
      if (p !== 'result') {
        res.hidden = true
        clearKeys()
      }
      if (p === 'count' || p === 'mount') {
        shownScore = targetScore = 0
        score.textContent = '0'
        feed.textContent = ''
        lastCombo = 0
        root.dataset.combo = '0'
      }
    },
    tip(text, key) {
      tip.hidden = !text
      if (!text) return
      tip.textContent = text
      if (key) {
        const k = el('kbd', 'hud-key', tip, key)
        k.setAttribute('aria-hidden', 'true')
      }
    },
    count(n) {
      countEl.textContent = n > 0 ? String(n) : '炸！'
      countEl.dataset.go = n > 0 ? '' : '1'
      replay(countEl, 'pop')
    },
    frame(f) {
      targetScore = f.score
      const secs = Math.ceil(f.time)
      if (secs !== lastTime) {
        lastTime = secs
        time.textContent = clock(f.time)
        time.dataset.low = f.time <= 10 ? '1' : ''
        if (f.time <= 10 && f.time > 0) replay(time, 'tick')
      }
      for (let i = 0; i < 3; i++) dotEls[i].dataset.on = f.spots[i] ? '1' : i === f.spot ? 'now' : ''
      spotName.textContent = f.spotName
      card.dataset.inside = f.inside ? '1' : ''
      if (f.inside) {
        arrow.hidden = true
        dist.textContent = '围观 ×2'
      } else {
        arrow.hidden = false
        arrow.style.transform = `rotate(${f.bearing}rad)`
        dist.textContent = `${Math.round(f.dist)} m`
      }
      heatFill.style.transform = `scaleX(${Math.min(1, f.heat).toFixed(3)})`
      root.dataset.combo = f.combo > 0 ? '1' : '0'
      if (f.combo > 0) {
        mult.textContent = `×${f.mult.toFixed(2).replace(/\.?0+$/, '')}`
        mult.dataset.hot = f.mult >= 2 ? '1' : ''
        pend.textContent = `+${fmt(f.pending)}`
        winFill.style.transform = `scaleX(${Math.min(1, f.window / COMBO_WINDOW).toFixed(3)})`
        win.dataset.low = f.window < 0.7 ? '1' : ''
        if (f.combo !== lastCombo) replay(mult, 'bump')
      }
      lastCombo = f.combo
      live.textContent = f.live
    },
    event(ev) {
      const pop = el('div', 'ss-pop', feed)
      if (ev.type === 'trick') {
        pop.dataset.kind = ev.big ? 'big' : ev.hot ? 'hot' : ''
        el('span', 'ss-pop-name', pop, ev.name)
        el('span', 'ss-pop-pts', pop, `+${fmt(ev.points)}`)
      } else if (ev.type === 'bank') {
        pop.dataset.kind = 'bank'
        el('span', 'ss-pop-pts', pop, `+${fmt(ev.points)}`)
        el('span', 'ss-pop-name', pop, ev.combo > 1 ? `${ev.combo} 连入账` : '入账')
        replay(score, 'bump')
      } else {
        pop.dataset.kind = 'bust'
        el('span', 'ss-pop-name', pop, '翻车')
        el('span', 'ss-pop-pts', pop, ev.lost > 0 ? `−${fmt(ev.lost)}` : '断了')
        replay(combo, 'shake')
      }
      pop.addEventListener('animationend', () => pop.remove(), {once: true})
      while (feed.childElementCount > 4) feed.firstElementChild?.remove()
    },
    banner(text) {
      bannerEl.textContent = text
      replay(bannerEl, 'pop')
    },
    result(v, onAgain, onQuit) {
      res.textContent = ''
      const tierName = v.tier >= 0 ? SHOW_TIERS[v.tier].name : '没炸起来'
      const head = el('p', 'ss-r-tier', res, tierName)
      head.dataset.none = v.tier < 0 ? '1' : ''
      const sc = el('p', 'ss-r-score', res)
      const num = el('b', '', sc, '0')
      el('span', 'ss-r-best', sc, v.newBest ? '新纪录' : v.best > 0 ? `最高 ${fmt(v.best)}` : '')
      if (v.newBest) sc.dataset.best = '1'
      // 档位刻度：四档位置按分数比例排，填充到本趟分数
      const top = SHOW_TIERS[SHOW_TIERS.length - 1].min * 1.12
      const ladder = el('div', 'ss-r-ladder', res)
      const fill = el('b', 'ss-r-fill', ladder)
      fill.style.transform = `scaleX(${Math.min(1, v.score / top).toFixed(3)})`
      for (const [i, t] of SHOW_TIERS.entries()) {
        const tick = el('i', '', ladder)
        tick.style.left = `${((t.min / top) * 100).toFixed(2)}%`
        tick.dataset.on = i <= v.tier ? '1' : ''
        el('span', '', tick, `${t.min / 1000}k`)
      }
      const dl = el('dl', 'ss-r-stats', res)
      for (const [k, val] of v.rows) {
        const row = el('div', '', dl)
        el('dt', '', row, k)
        el('dd', '', row, val)
      }
      const foot = el('p', 'ss-r-reward', res)
      if (v.reward > 0) {
        el('span', '', foot, '奖金')
        el('b', '', foot, `¥${fmt(v.reward)}`)
      } else foot.textContent = v.next
      if (v.reward > 0 && v.next) el('p', 'ss-r-next', res, v.next)
      const acts = el('div', 'ss-r-actions', res)
      const again = el('button', 'ss-btn ss-btn--primary', acts, '再来一趟')
      el('kbd', 'hud-key', again, 'Enter').setAttribute('aria-hidden', 'true')
      const quit = el('button', 'ss-btn', acts, '收工')
      el('kbd', 'hud-key', quit, 'Esc').setAttribute('aria-hidden', 'true')
      again.type = quit.type = 'button'
      again.addEventListener('click', onAgain)
      quit.addEventListener('click', onQuit)
      res.hidden = false
      replay(res, 'in')
      roll = {el: num, from: 0, to: v.score, t: 0}
      clearKeys()
      keyHandler = e => {
        if (e.repeat) return
        if (e.key === 'Enter' || e.key === 'Escape') {
          e.preventDefault()
          e.stopImmediatePropagation()
          ;(e.key === 'Enter' ? onAgain : onQuit)()
        }
      }
      window.addEventListener('keydown', keyHandler, true)
    },
    update(dt) {
      if (shownScore !== targetScore) {
        shownScore += (targetScore - shownScore) * (1 - Math.exp(-dt * 9))
        if (Math.abs(targetScore - shownScore) < 1) shownScore = targetScore
        score.textContent = fmt(shownScore)
      }
      if (roll) {
        roll.t = Math.min(1, roll.t + dt / 1.1)
        const k = 1 - (1 - roll.t) ** 3
        roll.el.textContent = fmt(roll.from + (roll.to - roll.from) * k)
        if (roll.t >= 1) roll = null
      }
      // 区 2 跟着余额走（余额在触屏布局会下移到小地图下面）；每 0.5 s 量一次，不每帧强制排版
      placeT -= dt
      if (placeT <= 0) {
        placeT = 0.5
        const touch = document.documentElement.dataset.inputMode === 'touch'
        const r = document.querySelector<HTMLElement>('.gl-money-hud')?.getBoundingClientRect()
        let top = r && r.height > 0 ? `${Math.round(r.top + 58)}px` : ''
        let right = ''
        // 触屏右上是小地图 dock、余额挪到它下面：读数改贴 dock 左边（炸街时任务入口已收起，那块空着）
        const d = touch ? document.querySelector('.dock')?.getBoundingClientRect() : undefined
        if (d && d.height > 0 && d.top < innerHeight * 0.4 && d.right > innerWidth * 0.6) {
          top = `${Math.round(d.top)}px`
          right = `${Math.round(innerWidth - d.left + 12)}px`
        }
        card.style.top = top
        card.style.right = right
        // 区 4 压在骑行仪表条上面（仪表条高度随键鼠 / 触屏变）；触屏连击读数在顶部，见 CSS
        let floor = innerHeight
        for (const sel of RIDE_BARS) {
          const b = document.querySelector<HTMLElement>(sel)?.getBoundingClientRect()
          if (b && b.height > 0 && b.top > innerHeight * 0.5) floor = Math.min(floor, b.top)
        }
        const lift = floor < innerHeight ? `${Math.round(innerHeight - floor + 14)}px` : ''
        combo.style.bottom = touch ? '' : lift
        tip.style.bottom = lift
      }
    },
    dispose() {
      clearKeys()
      root.remove()
      delete document.body.dataset.streetShow
    },
  }
}
