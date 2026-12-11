/**
 * 街拍局界面：棚景按拍摄地调色，题板压在舞台左上，右侧候选按 上衣 → 下装 → 鞋 依次换；
 * 三件选完对焦 → 快门（白闪、微震、定格）→ 拍立得出片 + 评级；时钟走完出「杂志封面」结算，发酬劳、可一键再拍。
 * 状态机在 `game.ts`，这里只按事件播表现；帧由主循环经 `tick(dt)` 喂进来，不自己起循环。
 */
import {OUTFIT_ITEMS_BY_ID, type EquippedOutfit, type OutfitItemDef} from '../../game/catalog'
import {creditReward, equipOutfit, executePurchase, quotePurchasePrice} from '../../game/commerce'
import {getState} from '../../game/state'
import {STYLE_LABEL, fmtMoney} from '../../ui/shop/outfit-craft'
import {hashString, seeded} from '../../game/fashion/palette'
import type {BoutiqueCtx} from '../context'
import {sfx} from '../sfx'
import {el, esc} from '../dom'
import {CUT_OF, colorName} from '../stock'
import {itemFlat} from '../swatch'
import {createSnapGame, REVIEW_S, type ShotResult, type SnapEvent, type SnapGame, type SnapSummary} from './game'
import {
  CLOCK_CAP,
  ROUND_SECONDS,
  SLOT_NAME,
  SNAP_SLOTS,
  TONE_RULES,
  comboMult,
  perfect,
  type Brief,
  type Grade,
  type PickVerdict,
  type SnapSlot,
} from './rules'

export const SNAP_REF_ID = 'lishang_street_snap'
const BEST_KEY = 'glol.boutique.snap.best'
const RUNS_KEY = 'glol.boutique.snap.runs'
const PHOTO_W = 480
const PHOTO_H = 640

function readNum(key: string): number {
  try {
    const n = Number(localStorage.getItem(key))
    return Number.isFinite(n) ? n : 0
  } catch {
    return 0
  }
}
function writeNum(key: string, n: number): void {
  try {
    localStorage.setItem(key, String(n))
  } catch {
    // 隐私模式下存不了最高分，只影响「新纪录」提示
  }
}
export const snapBest = () => readNum(BEST_KEY)

export interface SnapView {
  start(): void
  leave(): void
  tick(dt: number): void
  key(event: KeyboardEvent): boolean
  running(): boolean
  /** 钱包或衣橱变了：结算页的「买下封面这身」跟着更新。 */
  refresh(): void
}

interface SnapEls {
  /** 舞台顶栏（题板 + 计时） */ readonly top: HTMLElement
  /** 右侧面板 */ readonly panel: HTMLElement
  /** 全屏表现层（对焦框、白闪、拍立得、封面） */ readonly layer: HTMLElement
}

function rulesHtml(brief: Brief): string {
  const tone = TONE_RULES[brief.rule]
  return `<span class="bq-rule">${STYLE_LABEL[brief.style]}</span><span class="bq-rule bq-rule--tone">${tone.dots
    .map(c => `<i style="--c:${c}"></i>`)
    .join(
      '',
    )}${tone.label}</span>${brief.twist ? `<span class="bq-rule bq-rule--twist">${brief.twist.label}</span>` : ''}`
}

const GRADE_WORD: Record<Grade, string> = {S: '封面级', A: '出片', B: '还行', C: '跑偏了'}

export function createSnapView(ctx: BoutiqueCtx, els: SnapEls): SnapView {
  els.top.insertAdjacentHTML(
    'beforeend',
    `<div class="bq-brief" data-snap-only>
      <p class="bq-b-spot"><b></b><span></span></p>
      <p class="bq-b-rules"></p>
    </div>
    <div class="bq-hud" data-snap-only>
      <div class="bq-clock"><svg viewBox="0 0 48 48" aria-hidden="true"><circle cx="24" cy="24" r="21"/><circle class="bq-clock-run" cx="24" cy="24" r="21" pathLength="1"/></svg><b>60</b><em></em></div>
      <div class="bq-score"><b>0</b><span class="bq-combo"></span></div>
    </div>`,
  )
  els.panel.innerHTML = `
    <div class="bq-s-head">
      <ol class="bq-steps">${SNAP_SLOTS.map(s => `<li data-slot="${s}"><span>${SLOT_NAME[s]}</span><i></i></li>`).join('')}</ol>
      <button type="button" class="bq-quit">退出</button>
    </div>
    <div class="bq-cands" role="list"></div>
    <div class="bq-strip" aria-label="已拍"></div>`
  els.layer.innerHTML = `
    <div class="bq-intro"><p class="bq-i-no"></p><p class="bq-i-spot"></p><p class="bq-i-rules"></p></div>
    <div class="bq-finder" aria-hidden="true"><i></i><i></i><i></i><i></i><b></b></div>
    <div class="bq-flash" aria-hidden="true"></div>
    <div class="bq-cover" role="dialog" aria-label="街拍结算"></div>`

  const spotEl = el<HTMLElement>(els.top, '.bq-b-spot b')
  const hourEl = el<HTMLElement>(els.top, '.bq-b-spot span')
  const rulesEl = el<HTMLElement>(els.top, '.bq-b-rules')
  const clockEl = el<HTMLElement>(els.top, '.bq-clock')
  const clockNum = el<HTMLElement>(clockEl, 'b')
  const clockBonus = el<HTMLElement>(clockEl, 'em')
  const clockRun = el<SVGCircleElement>(clockEl, '.bq-clock-run')
  const scoreNum = el<HTMLElement>(els.top, '.bq-score b')
  const comboEl = el<HTMLElement>(els.top, '.bq-combo')
  const steps = Array.from(els.panel.querySelectorAll<HTMLElement>('.bq-steps li'))
  const cands = el<HTMLElement>(els.panel, '.bq-cands')
  const strip = el<HTMLElement>(els.panel, '.bq-strip')
  const intro = el<HTMLElement>(els.layer, '.bq-intro')
  const finder = el<HTMLElement>(els.layer, '.bq-finder')
  const flash = el<HTMLElement>(els.layer, '.bq-flash')
  const cover = el<HTMLElement>(els.layer, '.bq-cover')

  let game: SnapGame | null = null
  let list: readonly OutfitItemDef[] = []
  let shownScore = 0
  let shownWhole = -1
  let summary: SnapSummary | null = null
  let coverT = 0
  let runId = ''
  let swapTimer = 0
  const photos = new Map<number, HTMLCanvasElement>()
  const timers = new Set<number>()

  const later = (ms: number, fn: () => void) => {
    const id = window.setTimeout(() => {
      timers.delete(id)
      fn()
    }, ms)
    timers.add(id)
  }
  const clearTimers = () => {
    for (const id of timers) window.clearTimeout(id)
    timers.clear()
  }

  function setAccent(color: string): void {
    ctx.root.style.setProperty('--bq-accent', color)
  }

  function renderCands(slot: SnapSlot, items: readonly OutfitItemDef[], ready: boolean): void {
    list = items
    cands.dataset.n = String(items.length)
    cands.classList.toggle('is-wait', !ready)
    cands.innerHTML = items
      .map((item, i) => {
        const cut = CUT_OF.get(item.id)
        return `<button type="button" role="listitem" class="bq-cand" data-i="${i}" style="--d:${i}">
          <span class="bq-tile">${itemFlat(item)}<kbd>${i + 1}</kbd></span>
          <span class="bq-name">${esc(cut?.name ?? item.name)}</span>
          <span class="bq-meta"><span>${cut?.style ? STYLE_LABEL[cut.style] : ''}</span><span>${esc(colorName(item))}</span></span>
        </button>`
      })
      .join('')
    for (const li of steps) {
      const idx = SNAP_SLOTS.indexOf(li.dataset.slot as SnapSlot)
      li.classList.toggle('is-now', li.dataset.slot === slot)
      if (idx > SNAP_SLOTS.indexOf(slot)) li.removeAttribute('data-v')
    }
  }

  function resetSteps(): void {
    for (const li of steps) {
      li.classList.remove('is-now')
      li.removeAttribute('data-v')
    }
  }

  function verdictClass(v: PickVerdict): 'ok' | 'near' | 'miss' {
    if (perfect(v)) return 'ok'
    return v.style !== 'off' || v.tone ? 'near' : 'miss'
  }

  function onPick(slot: SnapSlot, item: OutfitItemDef, v: PickVerdict, step: number, index: number): void {
    const kind = verdictClass(v)
    const li = steps.find(s => s.dataset.slot === slot)
    if (li) li.dataset.v = kind
    const card = cands.querySelector<HTMLElement>(`.bq-cand[data-i="${index}"]`)
    card?.classList.add('is-picked', `is-${kind}`)
    cands.classList.add('is-locked')
    if (kind === 'ok') sfx.pluck(step)
    else if (kind === 'near') sfx.half(step)
    else sfx.miss()
    sfx.swish(Math.min(4, step))
    void ctx.tryOn({...ctx.draft(), [slot]: item.id})
  }

  function warmSlot(slot: SnapSlot, items: readonly OutfitItemDef[]): void {
    const base = ctx.draft()
    for (const item of items) ctx.warm({...base, [slot]: item.id})
  }

  function cropPhoto(source: HTMLCanvasElement): {canvas: HTMLCanvasElement; rect: DOMRect} {
    const stage = ctx.stage.getBoundingClientRect()
    const view = source.getBoundingClientRect()
    const h = stage.height
    const w = Math.min(stage.width, h * (PHOTO_W / PHOTO_H))
    const rect = new DOMRect(stage.left + (stage.width - w) / 2, stage.top, w, h)
    const kx = source.width / Math.max(1, view.width)
    const ky = source.height / Math.max(1, view.height)
    const out = document.createElement('canvas')
    out.width = PHOTO_W
    out.height = PHOTO_H
    const g = out.getContext('2d')
    if (g) {
      g.fillStyle = '#d9d4ca'
      g.fillRect(0, 0, PHOTO_W, PHOTO_H)
      g.drawImage(
        source,
        (rect.left - view.left) * kx,
        (rect.top - view.top) * ky,
        rect.width * kx,
        rect.height * ky,
        0,
        0,
        PHOTO_W,
        PHOTO_H,
      )
    }
    return {canvas: out, rect}
  }

  function copyCanvas(src: HTMLCanvasElement, cls: string): HTMLCanvasElement {
    const c = document.createElement('canvas')
    c.width = src.width
    c.height = src.height
    c.className = cls
    c.getContext('2d')?.drawImage(src, 0, 0)
    return c
  }

  function confetti(host: HTMLElement, n: number): void {
    const burst = document.createElement('div')
    burst.className = 'bq-confetti'
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + Math.sin(i * 12.9898) * 0.5
      const r = 90 + (((Math.sin(i * 78.233) * 43758.5453) % 1) + 1) * 70
      const s = document.createElement('i')
      s.style.setProperty('--x', `${(Math.cos(a) * r).toFixed(0)}px`)
      s.style.setProperty('--y', `${(Math.sin(a) * r * 0.8 - 40).toFixed(0)}px`)
      s.style.setProperty('--r', `${((i * 137) % 360) - 180}deg`)
      s.style.setProperty('--c', ['#f4f1ea', 'var(--bq-accent)', '#e0483e', '#c49a4a'][i % 4])
      burst.append(s)
    }
    host.append(burst)
    later(1100, () => burst.remove())
  }

  function polaroidHtml(shot: ShotResult): string {
    const s = shot.score
    const spot = shot.round.brief.spot
    return `<div class="bq-pol-photo"></div>
      <div class="bq-pol-cap">
        <p class="bq-pol-spot">${spot.place}<span>${spot.hour}</span></p>
        <p class="bq-pol-break">风格 ${s.style} · 色调 ${s.tone} · 搭配 ${s.extra + s.harmony} · 速度 ${s.speed}</p>
      </div>
      <b class="bq-pol-grade" data-g="${s.grade}">${s.grade}</b>
      <p class="bq-pol-pts">+${shot.points}${shot.mult > 1 ? `<small>×${shot.mult}</small>` : ''}<span>${GRADE_WORD[s.grade]}</span></p>`
  }

  function onShutter(shot: ShotResult): void {
    sfx.shutter()
    ctx.hooks.onStageKick?.(shot.score.grade === 'S' ? 1 : 0.7)
    flash.classList.remove('is-on')
    void flash.offsetWidth
    flash.classList.add('is-on')
    finder.classList.remove('is-focus')
    finder.classList.add('is-shot')

    const pol = document.createElement('div')
    pol.className = 'bq-polaroid'
    pol.innerHTML = polaroidHtml(shot)
    const place = (photo: HTMLCanvasElement | null, rect: DOMRect | null) => {
      if (photo) {
        photos.set(shot.index, photo)
        el(pol, '.bq-pol-photo').append(copyCanvas(photo, ''))
        if (rect) {
          const freeze = copyCanvas(photo, 'bq-freeze')
          Object.assign(freeze.style, {
            left: `${rect.left}px`,
            top: `${rect.top}px`,
            width: `${rect.width}px`,
            height: `${rect.height}px`,
          })
          els.layer.append(freeze)
          later(120, () => freeze.classList.add('is-out'))
          later(520, () => freeze.remove())
        }
      }
      els.layer.append(pol)
      later(110, () => pol.classList.add('is-in'))
      later(380, () => {
        sfx.grade(shot.score.grade)
        if (shot.score.grade === 'S') confetti(pol, 22)
        else if (shot.score.grade === 'A') confetti(pol, 10)
      })
      later(Math.round((REVIEW_S + 0.3) * 1000), () => {
        pol.classList.add('is-out')
        addThumb(shot)
      })
      later(Math.round((REVIEW_S + 0.75) * 1000), () => pol.remove())
    }
    const ok = ctx.hooks.onStageCapture?.(canvas => {
      const {canvas: photo, rect} = cropPhoto(canvas)
      place(photo, rect)
    })
    if (!ok) place(null, null)

    if (shot.bonus !== 0) {
      clockBonus.textContent = shot.bonus > 0 ? `+${shot.bonus}s` : `${shot.bonus}s`
      clockBonus.classList.toggle('is-minus', shot.bonus < 0)
      clockBonus.classList.remove('is-on')
      void clockBonus.offsetWidth
      clockBonus.classList.add('is-on')
    }
    comboEl.textContent = shot.streak >= 2 ? `连拍 ${shot.streak} · ×${comboMult(shot.streak)}` : ''
    comboEl.classList.toggle('is-hot', shot.streak >= 3)
  }

  function addThumb(shot: ShotResult): void {
    const photo = photos.get(shot.index)
    const el = document.createElement('figure')
    el.className = 'bq-thumb'
    el.dataset.g = shot.score.grade
    if (photo) el.append(copyCanvas(photo, ''))
    el.insertAdjacentHTML('beforeend', `<figcaption>${shot.score.grade}</figcaption>`)
    strip.append(el)
    strip.scrollLeft = strip.scrollWidth
  }

  function showBrief(brief: Brief, index: number): void {
    ctx.hooks.onStageMood?.({tint: brief.spot.tint, wash: brief.spot.wash})
    setAccent(brief.spot.accent)
    spotEl.textContent = brief.spot.place
    hourEl.textContent = brief.spot.hour
    rulesEl.innerHTML = rulesHtml(brief)
    el(els.top, '.bq-brief').classList.remove('is-new')
    el(intro, '.bq-i-no').textContent = `第 ${index + 1} 张`
    el(intro, '.bq-i-spot').innerHTML = `${brief.spot.place}<span>${brief.spot.hour}</span>`
    el(intro, '.bq-i-rules').innerHTML = rulesHtml(brief)
    intro.classList.remove('is-on')
    void intro.offsetWidth
    intro.classList.add('is-on')
    finder.classList.remove('is-focus', 'is-shot')
    resetSteps()
    ctx.hooks.onStageTabChange?.('presets')
    sfx.page()
  }

  function handle(events: readonly SnapEvent[], pickIndex = -1): void {
    for (const ev of events) {
      switch (ev.type) {
        case 'brief':
          showBrief(ev.round.brief, ev.index)
          renderCands('top', ev.round.candidates.top, false)
          warmSlot('top', ev.round.candidates.top)
          break
        case 'slot': {
          const delay = pickIndex >= 0 ? 170 : 0
          window.clearTimeout(swapTimer)
          const apply = () => {
            if (game?.slot !== ev.slot) return
            cands.classList.remove('is-locked')
            renderCands(ev.slot, ev.candidates, true)
            el(els.top, '.bq-brief').classList.add('is-new')
          }
          if (delay) swapTimer = window.setTimeout(apply, delay)
          else apply()
          ctx.hooks.onStageTabChange?.(ev.slot)
          warmSlot(ev.slot, ev.candidates)
          break
        }
        case 'pick':
          onPick(ev.slot, ev.item, ev.verdict, ev.step, pickIndex)
          break
        case 'focus':
          for (const li of steps) li.classList.remove('is-now')
          ctx.hooks.onStageTabChange?.('presets')
          ctx.hooks.onViewPreset?.('reset')
          finder.classList.remove('is-shot')
          finder.classList.add('is-focus')
          later(120, () => sfx.focus())
          break
        case 'shutter':
          onShutter(ev.shot)
          break
        case 'tick':
          sfx.tick(ev.seconds <= 3)
          clockEl.classList.remove('is-beat')
          void clockEl.offsetWidth
          clockEl.classList.add('is-beat')
          break
        case 'over':
          showCover(ev.summary)
          break
      }
    }
  }

  function choose(index: number): void {
    if (game?.phase !== 'pick' || cands.classList.contains('is-locked')) return
    const item = list[index]
    if (!item) return
    handle(game.choose(item), index)
  }

  // ───────────────────────────── 结算：杂志封面 ─────────────────────────────

  function settle(sum: SnapSummary): {credited: number; note: string} {
    if (sum.pay <= 0) return {credited: 0, note: ''}
    const res = creditReward({
      source: 'mission_errand',
      refId: SNAP_REF_ID,
      amount: sum.pay,
      idempotencyKey: `${SNAP_REF_ID}:${runId}`,
    })
    if (res.ok) return {credited: res.credited, note: `酬劳 ${fmtMoney(res.credited)} 已到账`}
    return {credited: 0, note: '酬劳这次没结上'}
  }

  function coverLook(sum: SnapSummary): EquippedOutfit | null {
    if (!sum.best) return null
    const p = sum.best.picks
    return {...ctx.draft(), top: p.top.id, bottom: p.bottom.id, shoes: p.shoes.id}
  }

  function unownedOf(look: EquippedOutfit | null): OutfitItemDef[] {
    if (!look) return []
    return SNAP_SLOTS.map(s => OUTFIT_ITEMS_BY_ID[look[s]]).filter(
      (i): i is OutfitItemDef => Boolean(i) && i.price > 0 && !ctx.owns(i.id),
    )
  }

  function renderCoverActions(sum: SnapSummary): void {
    const look = coverLook(sum)
    const unowned = unownedOf(look)
    const total = unowned.reduce((n, i) => n + i.price, 0)
    const money = getState().money
    const buy = cover.querySelector<HTMLElement>('.bq-c-buy')
    if (!buy) return
    if (!look) buy.hidden = true
    else if (!unowned.length) {
      buy.hidden = false
      buy.textContent = '穿上封面这身'
      buy.removeAttribute('disabled')
    } else {
      buy.hidden = false
      buy.textContent = money < total ? `封面这身 ${fmtMoney(total)} · 钱不够` : `买下封面这身 ${fmtMoney(total)}`
      buy.toggleAttribute('disabled', money < total)
    }
  }

  function showCover(sum: SnapSummary): void {
    summary = sum
    coverT = 0
    shownScore = 0
    clearTimers()
    window.clearTimeout(swapTimer)
    finder.classList.remove('is-focus', 'is-shot')
    for (const el of Array.from(els.layer.querySelectorAll('.bq-polaroid,.bq-freeze'))) el.remove()
    const best = readNum(BEST_KEY)
    const record = sum.score > best
    if (record) writeNum(BEST_KEY, sum.score)
    const pay = settle(sum)
    const issue = readNum(RUNS_KEY)
    const d = new Date()
    const spot = sum.best?.round.brief.spot
    cover.innerHTML = `
      <figure class="bq-mag">
        <div class="bq-mag-photo"></div>
        <header class="bq-mag-mast"><b>漓尚</b><span>桂林街拍 · 第 ${issue} 期 · ${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, '0')}</span></header>
        <figcaption class="bq-mag-lines">
          ${spot ? `<p class="bq-mag-spot">${spot.place}<span>${spot.hour}</span></p>` : '<p class="bq-mag-spot">这期开天窗</p>'}
          <p class="bq-mag-grades">${sum.shots.map(s => `<i data-g="${s.score.grade}">${s.score.grade}</i>`).join('')}</p>
        </figcaption>
      </figure>
      <div class="bq-c-side">
        <p class="bq-c-label">本期得分${record ? '<em>新纪录</em>' : ''}</p>
        <p class="bq-c-score">0</p>
        <p class="bq-c-stats">${sum.shots.length} 张 · S ${sum.sCount} 张 · 最长连拍 ${sum.bestStreak}${record || !best ? '' : ` · 最高 ${best}`}</p>
        <p class="bq-c-pay">${pay.note}</p>
        <div class="bq-c-acts">
          <button type="button" class="bq-c-again">再拍一组<kbd>Enter</kbd></button>
          <button type="button" class="bq-c-buy" hidden></button>
          <button type="button" class="bq-c-back">回店里<kbd>Esc</kbd></button>
        </div>
      </div>`
    const photo = sum.best ? photos.get(sum.best.index) : null
    if (photo) el(cover, '.bq-mag-photo').append(copyCanvas(photo, ''))
    renderCoverActions(sum)
    const look = coverLook(sum)
    if (look) void ctx.tryOn(look)
    ctx.hooks.onStageTabChange?.('presets')
    cover.classList.add('is-on')
    els.panel.classList.add('is-over')
    later(260, () => sfx.till())
    later(520, () => {
      if (record) confetti(cover.querySelector('.bq-c-side') as HTMLElement, 26)
    })
    cover.querySelector<HTMLElement>('.bq-c-again')?.focus({preventScroll: true})
  }

  function buyCover(): void {
    if (!summary) return
    const look = coverLook(summary)
    if (!look) return
    const shopId = ctx.shopId()
    for (const item of unownedOf(look)) {
      const res = executePurchase({
        shopId,
        itemType: 'outfit_item',
        itemId: item.id,
        expectedPrice: quotePurchasePrice('outfit_item', item.id) ?? item.price,
        idempotencyKey: `${shopId}:outfit_item:${item.id}:snap-${runId}`,
      })
      if (!res.ok) {
        sfx.miss()
        renderCoverActions(summary)
        return
      }
    }
    if (equipOutfit(look)) sfx.till()
    renderCoverActions(summary)
  }

  cover.addEventListener('click', event => {
    const t = event.target as HTMLElement
    if (t.closest('.bq-c-again')) view.start()
    else if (t.closest('.bq-c-back')) view.leave()
    else if (t.closest('.bq-c-buy')) buyCover()
  })
  cands.addEventListener('click', event => {
    const card = (event.target as HTMLElement).closest<HTMLElement>('.bq-cand')
    if (card) choose(Number(card.dataset.i))
  })
  el(els.panel, '.bq-quit').addEventListener('click', () => view.leave())

  function renderClock(clock: number): void {
    const whole = Math.ceil(clock)
    if (whole !== shownWhole) {
      shownWhole = whole
      clockNum.textContent = String(whole)
      clockEl.classList.toggle('is-low', whole <= 5)
    }
    clockRun.style.strokeDashoffset = String(1 - Math.min(1, clock / ROUND_SECONDS))
  }

  const view: SnapView = {
    start() {
      clearTimers()
      window.clearTimeout(swapTimer)
      const runs = readNum(RUNS_KEY) + 1
      writeNum(RUNS_KEY, runs)
      runId = `${Date.now().toString(36)}-${runs}`
      game = createSnapGame(seeded(hashString(runId)))
      summary = null
      shownScore = 0
      shownWhole = -1
      photos.clear()
      strip.innerHTML = ''
      comboEl.textContent = ''
      scoreNum.textContent = '0'
      cover.classList.remove('is-on')
      cover.innerHTML = ''
      els.panel.classList.remove('is-over')
      for (const el of Array.from(els.layer.querySelectorAll('.bq-polaroid,.bq-freeze,.bq-confetti'))) el.remove()
      renderClock(ROUND_SECONDS)
      handle(game.start())
    },
    leave() {
      clearTimers()
      window.clearTimeout(swapTimer)
      game = null
      summary = null
      cover.classList.remove('is-on')
      intro.classList.remove('is-on')
      finder.classList.remove('is-focus', 'is-shot')
      for (const el of Array.from(els.layer.querySelectorAll('.bq-polaroid,.bq-freeze,.bq-confetti'))) el.remove()
      cands.innerHTML = ''
      ctx.hooks.onStageMood?.(null)
      ctx.root.style.removeProperty('--bq-accent')
      ctx.setMode('shop')
    },
    tick(dt) {
      if (!game) return
      if (summary) {
        coverT += dt
        const target = summary.score
        shownScore =
          coverT < 0.35 ? 0 : Math.min(target, shownScore + Math.max(1, (target - shownScore) * Math.min(1, dt * 7)))
        const el = cover.querySelector<HTMLElement>('.bq-c-score')
        if (el) el.textContent = Math.round(shownScore).toLocaleString('zh-CN')
        return
      }
      handle(game.update(dt))
      renderClock(Math.min(CLOCK_CAP, game.clock))
      if (Math.round(shownScore) !== game.score) {
        shownScore += (game.score - shownScore) * Math.min(1, dt * 9)
        if (Math.abs(game.score - shownScore) < 0.6) shownScore = game.score
        scoreNum.textContent = Math.round(shownScore).toLocaleString('zh-CN')
      }
    },
    key(event) {
      if (summary) {
        if (event.code === 'Enter' || event.code === 'NumpadEnter' || event.code === 'KeyR') {
          view.start()
          return true
        }
        return false
      }
      const m = /^(?:Digit|Numpad)([1-6])$/.exec(event.code)
      if (m) {
        choose(Number(m[1]) - 1)
        return true
      }
      return false
    },
    running: () => game !== null,
    refresh() {
      if (summary) renderCoverActions(summary)
    },
  }
  return view
}
