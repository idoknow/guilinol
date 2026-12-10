import './mission-ui.css'
import {safeShowModal} from '../lib/dom-guards'
import {spots} from '../play/spots'
import {listMissionsForUi, MISSION_SPILL_EVENT, type MissionRunnerEngine, type MissionSpillDetail} from './missions'
import {getMissionById} from '../missions'
import {missionPayoutBreakdown} from './commerce'
import {PERSONAL_EBIKE_MODELS} from './catalog'
import {touchUi} from '../ui/input-mode'
import {getActiveSaveSnapshot as getSaveSnapshot} from './save'
import {getState, onEvent, onState, type GameState} from './state'

/** 送达结算卡收起时派发；成就弹窗在卡片显示期间排队，收到后再放出（IDOK-938）。 */
export const MISSION_RESULT_CLOSED_EVENT = 'mission-result:closed'

function must<T>(el: T | null): T {
  if (!el) throw new Error('mission-ui: missing element')
  return el
}
import {MISSION_NAV_EVENT, MISSION_NAV_LINES, missionLine, missionNavEnabled} from '../play/mission-nav'

export interface MissionUiController {
  openBoard(): void
  closeBoard(): void
  readonly boardOpen: boolean
  dispose(): void
}

export function mountMissionUi(
  runner: MissionRunnerEngine,
  getPlayerPos: () => {x: number; z: number} | undefined,
): MissionUiController {
  const hud = document.createElement('div')
  hud.className = 'gl-mission-hud'
  hud.hidden = true
  hud.innerHTML = `
    <section class="st-mission">
      <header>
        <span class="st-line"></span>
        <span class="st-pips" aria-hidden="true"></span>
        <b class="st-step"></b>
        <time class="st-timer" hidden></time>
        <button type="button" class="mission-nav-btn" aria-pressed="true" title="任务导航" hidden>导航</button>
        <button type="button" class="gl-mission-abandon">放弃</button>
      </header>
      <div class="st-meter" hidden><span>汤</span><i><em></em></i><b class="st-pct"></b><span class="st-pay" hidden>预计 <b></b></span></div>
      <p class="st-sub" hidden></p>
    </section>
  `
  document.body.append(hud)

  const dialog = document.createElement('dialog')
  dialog.className = 'mission-board'
  dialog.setAttribute('aria-label', '桂林通接单大厅')
  dialog.innerHTML = `
    <div class="mb-head">
      <h2>桂林通 · 接单大厅</h2>
      <div class="mb-wallet"><span></span><button type="button" class="mb-close" aria-label="关闭">×</button></div>
    </div>
    <div class="mb-body"></div>
  `
  document.body.append(dialog)

  const lineEl = hud.querySelector<HTMLElement>('.st-line')!
  const stepEl = hud.querySelector<HTMLElement>('.st-step')!
  const timerEl = hud.querySelector<HTMLElement>('.st-timer')!
  const abandonBtn = hud.querySelector<HTMLButtonElement>('.gl-mission-abandon')!
  // IDOK-619: 任务导航开关（导航对象在 play/index.ts，经事件切换；开关存在 localStorage glol.missionNav）
  const navBtn = hud.querySelector<HTMLButtonElement>('.mission-nav-btn')!
  const syncNavBtn = () => {
    const on = missionNavEnabled()
    navBtn.setAttribute('aria-pressed', String(on))
    navBtn.title = on ? '任务导航已开 · 点按关闭' : '任务导航已关 · 点按开启'
  }
  navBtn.onclick = () => window.dispatchEvent(new CustomEvent('game:mission-nav-toggle'))
  window.addEventListener(MISSION_NAV_EVENT, syncNavBtn)
  syncNavBtn()
  const meterEl = hud.querySelector<HTMLElement>('.st-meter')!
  const meterLabelEl = meterEl.querySelector<HTMLElement>('span')!
  const meterFillEl = meterEl.querySelector<HTMLElement>('em')!
  const meterPctEl = must(meterEl.querySelector<HTMLElement>('.st-pct'))
  const payEl = must(meterEl.querySelector<HTMLElement>('.st-pay'))
  const payNumEl = must(payEl.querySelector<HTMLElement>('b'))
  const pipsEl = must(hud.querySelector<HTMLElement>('.st-pips'))
  const subEl = hud.querySelector<HTMLElement>('.st-sub')!
  const walletSpan = dialog.querySelector<HTMLElement>('.mb-wallet span')!
  const bodyEl = dialog.querySelector<HTMLElement>('.mb-body')!
  const closeBtn = dialog.querySelector<HTMLButtonElement>('.mb-close')!

  abandonBtn.onclick = () => {
    runner.abandon()
    renderBoard()
  }

  function renderBoard(): void {
    const s = getState()
    const save = getSaveSnapshot()
    walletSpan.textContent = `¥${s.money.toLocaleString('zh-CN')}`
    const items = listMissionsForUi()
    const claimedSpots = save.economy.claimedSpotBounties.length
    const quietHtml = s.zone.quiet
      ? `<div class="mb-quiet-banner">当前位于校园安静区（${s.zone.name ?? '学校周边'}）：禁止接单或召唤电摩，请走出校门后操作。</div>`
      : ''
    const spotTip = `<div class="mb-spots-tip">景册打卡赏金：已领 <b>${claimedSpots}</b> / ${spots.length} 处（每处首次打卡/拍照 +¥120）</div>`
    const cardsHtml = items
      .map(({def, firstClearDone, completions, firstClearReward, repeatReward, riderFirstClearReward, riderRepeatReward}) => {
        const isCurrent = s.mission?.id === def.id
        const tagClass = def.line === 'errand' ? 'errand' : 'noodle'
        const tagText = ({errand: '商圈跑腿', noodle: '米粉外卖', taxi: '出租', race: '环城夜赛'})[def.line]
        const rewardText = firstClearDone
          ? `日常 ¥${repeatReward}（已首通）`
          : `首通 ¥${firstClearReward} · 复刷 ¥${repeatReward}`
        const riderText = riderFirstClearReward !== undefined
          ? (firstClearDone ? ` · 骑手补贴 ¥${riderRepeatReward}` : ` · 骑手补贴 ¥${riderFirstClearReward}`)
          : ''
        const metaText = firstClearDone ? `已完成 ${completions} 次` : '未首通 · 全额赏金'
        const btnHtml = isCurrent
          ? `<button type="button" class="mb-btn abandon" data-abandon="1">放弃任务</button>`
          : `<button type="button" class="mb-btn" data-start="${def.id}" ${s.zone.quiet || s.mission ? 'disabled' : ''}>${firstClearDone ? '再接一单' : '立即接单'}</button>`
        return `
          <article class="mb-card">
            <div class="mb-card-top">
              <div class="mb-card-title"><span class="mb-tag ${tagClass}">${tagText}</span><span>${def.title}</span></div>
              <span class="mb-reward">${rewardText}${riderText}${def.line === 'taxi' ? ' + 计价器' : ''}</span>
            </div>
            <p class="mb-desc">${def.summary ?? ''}${def.line === 'noodle' ? '<br><small>骑电动车/步行送达有骑手补贴 ×1.3，开车送达没有。</small>' : ''}</p>
            <div class="mb-card-foot">
              <span class="mb-meta">${metaText} · ${def.steps.length} 步</span>
              ${btnHtml}
            </div>
          </article>
        `
      })
      .join('')
    bodyEl.innerHTML = `${quietHtml}${spotTip}${cardsHtml}`

    for (const btn of Array.from(bodyEl.querySelectorAll<HTMLButtonElement>('[data-start]'))) {
      btn.onclick = () => {
        const id = btn.dataset.start!
        const res = runner.start(id, getPlayerPos())
        if (res.ok) closeBoard()
        else renderBoard()
      }
    }
    const abortBtn = bodyEl.querySelector<HTMLButtonElement>('[data-abandon]')
    if (abortBtn) {
      abortBtn.onclick = () => {
        runner.abandon()
        renderBoard()
      }
    }
  }

  function renderHud(s: Readonly<GameState>): void {
    const m = s.mission
    hud.hidden = !m
    if (m) {
      lineEl.textContent = m.title
      navBtn.hidden = !m.target || !(MISSION_NAV_LINES as readonly string[]).includes(missionLine(m.id))
      stepEl.textContent = m.step
      if (m.timer !== undefined) {
        const mins = Math.floor(m.timer / 60)
        const secs = Math.floor(m.timer % 60)
        timerEl.hidden = false
        timerEl.textContent = m.frozen ? `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')} 暂停` : `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
        timerEl.classList.toggle('low', m.timer < 30 && !m.frozen)
        timerEl.classList.toggle('frozen', !!m.frozen)
      } else {
        timerEl.hidden = true
      }
      const count = m.stepCount ?? 0
      pipsEl.hidden = count < 2
      if (count >= 2 && pipsEl.childElementCount !== count) pipsEl.innerHTML = '<i></i>'.repeat(count)
      Array.from(pipsEl.children).forEach((el, i) => {
        el.className = i < (m.stepIndex ?? 0) ? 'done' : i === m.stepIndex ? 'now' : ''
      })
      if (m.meter) {
        const v = Math.max(0, Math.min(1, m.meter.value))
        meterEl.hidden = false
        meterLabelEl.textContent = m.meter.label
        meterFillEl.style.width = `${Math.round(v * 100)}%`
        meterPctEl.textContent = `${Math.round(v * 100)}%`
        // 满汤奖门槛 90%：够得着是绿，掉到扣钱区是黄，快洒光是红
        meterEl.dataset.level = v >= 0.9 ? 'full' : v >= 0.5 ? 'mid' : 'low'
        const preview = s.mode === 'car' ? m.rewardPreview : (m.riderRewardPreview ?? m.rewardPreview)
        payEl.hidden = preview === undefined
        if (preview !== undefined) payNumEl.textContent = `¥${preview.toLocaleString('zh-CN')}`
      } else {
        meterEl.hidden = true
      }
      if (m.line) {
        subEl.hidden = false
        subEl.innerHTML = `<b>${m.line.who}</b>${m.line.text}`
      } else {
        subEl.hidden = true
      }
    }
    if (dialog.open) renderBoard()
  }

  function openBoard(): void {
    renderBoard()
    safeShowModal(dialog)
  }

  function closeBoard(): void {
    if (dialog.open) dialog.close()
  }

  closeBtn.onclick = () => closeBoard()
  dialog.addEventListener('click', event => {
    if (event.target === dialog) closeBoard()
  })

  const off = onState(renderHud)
  renderHud(getState())

  // IDOK-938 洒汤反馈：汤条抖一下、闪朱砂，旁边飘出「急刹 −10%」；触屏短震
  let spillTimer = 0
  const onSpill = (event: Event) => {
    const d = (event as CustomEvent<MissionSpillDetail>).detail
    if (!d || hud.hidden) return
    meterEl.classList.remove('is-spill')
    void meterEl.offsetWidth
    meterEl.classList.add('is-spill')
    meterEl.querySelector('.st-spill')?.remove()
    const chip = document.createElement('span')
    chip.className = 'st-spill'
    chip.textContent = `${d.cause === 'crash' ? '摔车' : d.cause === 'brake' ? '急刹' : '洒汤'} −${Math.round(d.drop * 100)}%`
    meterEl.append(chip)
    clearTimeout(spillTimer)
    spillTimer = window.setTimeout(() => {
      meterEl.classList.remove('is-spill')
      chip.remove()
    }, 1100)
    if (touchUi()) navigator.vibrate?.(d.cause === 'crash' ? [60, 40, 60] : 35)
  }
  window.addEventListener(MISSION_SPILL_EVENT, onSpill)

  // IDOK-938 送达结算卡：米粉外卖结束（送达或失败）后在任务条原位显示，10 秒后自己收起
  const result = document.createElement('section')
  result.className = 'gl-mission-result'
  result.setAttribute('role', 'status')
  result.hidden = true
  document.body.append(result)
  let resultTimer = 0
  const hideResult = () => {
    clearTimeout(resultTimer)
    resultTimer = 0
    if (result.hidden) return
    result.hidden = true
    delete document.body.dataset.missionResult
    // 成就弹窗在卡片显示期间排队（achievements/ui.ts），收起后再放出来
    window.dispatchEvent(new CustomEvent(MISSION_RESULT_CLOSED_EVENT))
  }
  const fmtTime = (sec: number) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`
  const yuan = (n: number) => `¥${Math.round(n).toLocaleString('zh-CN')}`
  const FAIL_TEXT: Record<string, [string, string]> = {
    timeout: ['超时了', '开着导航跟青色光柱走，少绕路'],
    soup_spilled_brake: ['汤洒光了', '提前松油门滑行减速，比急刹少洒很多'],
    soup_spilled_crash: ['摔车洒光了', '过弯先减速，别贴着车流钻'],
  }
  /** 收入能换的下一个东西：先是自己的电驴，再是带外卖箱位的续航摩。 */
  function nextGoal(): {name: string; price: number; perk: string} | null {
    const owned = new Set(Object.values(getState().garage.vehicles).map(v => v.modelId))
    const light = PERSONAL_EBIKE_MODELS.lijiang_light
    const range = PERSONAL_EBIKE_MODELS.city_range
    if (!owned.size) return {name: light.name, price: light.price, perk: '自己的电驴，不用再扫共享车'}
    if (!owned.has('city_range')) return {name: range.name, price: range.price, perk: '外卖箱位，急刹洒汤少 25%'}
    return null
  }
  function showResult(): void {
    const out = runner.getSnapshot().lastOutcome
    if (out?.line !== 'noodle' || out.outcome === 'abandoned') return
    const def = getMissionById(out.missionId)
    if (!def) return
    const soup = out.soup ?? 0
    const done = out.outcome === 'completed'
    const stars = !done ? 0 : soup >= 0.9 && !out.crashes ? 3 : soup >= 0.6 ? 2 : 1
    const bowls = Array.from({length: 3}, (_, i) => `<i class="${i < stars ? 'on' : ''}"></i>`).join('')
    const title = def.title.replace(/^米粉外卖\s*·\s*/, '')
    const stats = `
      <dl class="mr-stats">
        <div><dt>用时</dt><dd>${fmtTime(out.activeSeconds ?? 0)}</dd></div>
        <div><dt>汤</dt><dd>${Math.round(soup * 100)}%</dd></div>
        <div><dt>急刹 / 摔车</dt><dd>${out.hardBrakes ?? 0} / ${out.crashes ?? 0}</dd></div>
      </dl>`
    let body: string
    if (done) {
      const b = missionPayoutBreakdown(def, soup, !!out.isFirstClear, !!out.riderBonus)
      const parts = [`${out.isFirstClear ? '首通' : '底价'} ${yuan(b.base)}`]
      if (b.fullBonus) parts.push(`满汤 +${yuan(b.fullBonus)}`)
      if (b.penalty && !b.floorApplied) parts.push(`洒汤 −${yuan(b.penalty)}`)
      if (b.floorApplied) parts.push('按保底')
      if (b.rider) parts.push(`骑手补贴 +${yuan(b.rider)}`)
      const goal = nextGoal()
      const money = getState().money
      let goalHtml = ''
      if (goal) {
        const pct = Math.min(100, Math.round((money / goal.price) * 100))
        const per = missionPayoutBreakdown(def, 1, false, true).total
        const left = Math.max(0, goal.price - money)
        goalHtml = `
          <div class="mr-goal">
            <span>下一个目标 <b>${goal.name}</b> ${yuan(goal.price)}</span>
            <i><em style="width:${pct}%"></em></i>
            <small>${left ? `还差 ${yuan(left)}，满汤再送约 ${Math.ceil(left / per)} 单` : '钱够了，去十字街车行看看'} · ${goal.perk}</small>
          </div>`
      }
      body = `
        <div class="mr-pay"><b>+${yuan(out.payout ?? b.total)}</b><small>${parts.join(' · ')}</small></div>
        ${stats}${goalHtml}`
    } else {
      const [why, tip] = FAIL_TEXT[out.reason ?? ''] ?? ['没送到', '再来一单试试']
      body = `<div class="mr-pay fail"><b>${why}</b><small>小提示：${tip}</small></div>${stats}`
    }
    result.dataset.outcome = done ? 'done' : 'fail'
    result.innerHTML = `
      <header>
        <span class="mr-seal">${done ? '送达' : '未达'}</span>
        <div class="mr-title"><b>${title}</b><span class="mr-bowls" aria-label="评价 ${stars} / 3">${bowls}</span></div>
        <button type="button" class="mr-close" aria-label="收起">×</button>
      </header>
      ${body}
      <div class="mr-actions">
        <button type="button" class="mr-again">${done ? '再接这单' : '重试这单'}</button>
        <button type="button" class="mr-board">接单大厅</button>
      </div>`
    must(result.querySelector<HTMLButtonElement>('.mr-close')).onclick = hideResult
    must(result.querySelector<HTMLButtonElement>('.mr-board')).onclick = () => { hideResult(); openBoard() }
    must(result.querySelector<HTMLButtonElement>('.mr-again')).onclick = () => {
      const res = runner.start(def.id, getPlayerPos())
      if (res.ok) hideResult()
      else { hideResult(); openBoard() }
    }
    result.hidden = false
    document.body.dataset.missionResult = '1'
    clearTimeout(resultTimer)
    resultTimer = window.setTimeout(hideResult, 10_000)
  }
  // 鼠标停在卡上 / 手指按住时不自动收起
  result.addEventListener('pointerenter', () => clearTimeout(resultTimer))
  result.addEventListener('pointerleave', () => {
    if (!result.hidden) resultTimer = window.setTimeout(hideResult, 4000)
  })
  const offResult = onEvent(ev => {
    if (ev.type === 'mission:done' || ev.type === 'mission:fail') queueMicrotask(showResult)
    else if (ev.type === 'mission:start') hideResult()
  })


  return {
    openBoard,
    closeBoard,
    get boardOpen() {
      return dialog.open
    },
    dispose() {
      off()
      offResult()
      window.removeEventListener(MISSION_SPILL_EVENT, onSpill)
      clearTimeout(spillTimer)
      hideResult()
      result.remove()
      window.removeEventListener(MISSION_NAV_EVENT, syncNavBtn)
      hud.remove()
      dialog.remove()
    },
  }
}
