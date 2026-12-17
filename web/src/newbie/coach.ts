/**
 * 新手带玩的双端操作指引：按 ./coach-steps.ts 的表，电脑在任务卡下浮出键帽（按下会亮），手机圈出真实按钮并配一句小气泡。
 * 同一阶段 10 s 没碰相关的键 / 按钮，圈和键帽加重，阿漓再发一条怎么做（每步一次）。
 *
 * - 纯视图：只读 DOM 和脚下位置，不改玩法状态；不自起循环，`update` 由 tour.ts 的 tick 每帧调，内部 0.15 s 看一次。
 * - 圈和气泡 pointer-events: none，不挡下面的按钮，也不吃触屏手势。
 * - 端差异只认 input-mode.ts（touchUi / glol:input-mode）。文档：docs/newbie-tour.md「操作指引」。
 */
import './coach.css'
import {binding, keyLabel, type Action} from '../input/keymap'
import {touchUi} from '../ui/input-mode'
import {coachText, fillKeys, keyOf, STEP_COACH, WASD, type Cap, type CoachStage, type KeyRef} from './coach-steps'

const POLL = 0.15
/** 同一阶段这么久（s）没碰相关的键 / 按钮，就提醒 */
export const NUDGE_AFTER = 10
const PAD = 6
const GAP = 10
const EDGE = 8

export interface CoachStep {
  id: string
  at?: readonly [number, number]
  /** 步骤表的做法，提醒时最后的兜底 */
  hint?: string
}
export interface CoachHost {
  footPos(): {x: number; z: number} | null
  /** 任务卡里放键帽的一行（ui.ts） */
  keys: HTMLElement
  /** 卡住了：阿漓发一条 */
  remind(text: string): void
}

const esc = (s: string) => s.replace(/[&<>"]/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'})[c] ?? c)

/** 任务卡第二行按当前端的说法；这一步没写就返回 undefined（用步骤表的 hint）。 */
export const coachSub = (id: string, touch = touchUi()): string | undefined => coachText(id, touch)

const codesOf = (k: KeyRef): string[] =>
  k === 'wasd' ? WASD.flatMap(([a]) => binding(a)) : k.startsWith('code:') ? [k.slice(5)] : binding(k as Action)
const capText = (k: KeyRef) => (k.startsWith('code:') ? keyLabel(k.slice(5)) : keyOf(k as Action))

function capsHtml(caps: Cap[]): string {
  return caps
    .map(c => {
      const keys =
        c.keys === 'wasd'
          ? `<span class="tz-wasd">${WASD.map(([a, slot]) => `<kbd data-codes="${binding(a).join(' ')}" class="tz-k-${slot}">${esc(keyOf(a))}</kbd>`).join('')}</span>`
          : `<kbd data-codes="${codesOf(c.keys).join(' ')}">${esc(capText(c.keys))}</kbd>`
      return `<span class="tz-cap">${keys}<span class="tz-cap-l">${esc(fillKeys(c.label))}</span></span>`
    })
    .join('')
}

/** 看得见的元素给出它的框，看不见（hidden、透明、出屏、没尺寸）给 null。 */
function seen(el: Element): DOMRect | null {
  if ((el as HTMLElement).hidden) return null
  const check = (el as Element & {checkVisibility?: (o: object) => boolean}).checkVisibility
  if (
    check &&
    !check.call(el, {checkOpacity: true, checkVisibilityCSS: true, opacityProperty: true, visibilityProperty: true})
  )
    return null
  const r = el.getBoundingClientRect()
  if (r.width < 4 || r.height < 4 || r.right < 0 || r.bottom < 0 || r.left > innerWidth || r.top > innerHeight)
    return null
  return r
}

function findRing(stage: CoachStage): Element | null {
  if (!stage.ring) return null
  for (const el of Array.from(document.querySelectorAll(stage.ring))) {
    if (stage.has && !el.textContent?.includes(stage.has)) continue
    if (seen(el)) return el
  }
  return null
}

export function createCoach(host: CoachHost) {
  const ring = document.createElement('div')
  ring.className = 'nbc-ring'
  ring.hidden = true
  ring.setAttribute('aria-hidden', 'true')
  const tip = document.createElement('div')
  tip.className = 'nbc-tip'
  tip.hidden = true
  tip.setAttribute('role', 'status')
  document.body.append(ring, tip)

  let clock = POLL
  let idle = 0
  let stepId: string | null = null
  let stageKey = ''
  let target: Element | null = null
  let codes = new Set<string>()
  const reminded = new Set<string>()
  /** 正按着的提示键 / 正按在圈里的手指：按着就不算发呆（摇杆推着走、按住 W 走） */
  const held = new Set<string>()
  const pressing = new Set<number>()

  function pick(step: CoachStep, touch: boolean): {stage: CoachStage; index: number; el: Element | null} | null {
    const def = STEP_COACH[step.id]
    if (!def) return null
    const pos = host.footPos()
    const stages = touch ? def.touch : def.desk
    for (let index = 0; index < stages.length; index++) {
      const stage = stages[index]
      if (stage.when && !document.querySelector(stage.when)) continue
      if (stage.near && step.at && (!pos || Math.hypot(pos.x - step.at[0], pos.z - step.at[1]) > stage.near)) continue
      const el = findRing(stage)
      if (stage.ring && !el) continue
      return {stage, index, el}
    }
    return null
  }

  function hide() {
    ring.hidden = true
    tip.hidden = true
    host.keys.hidden = true
    host.keys.classList.remove('is-nudge')
    ring.classList.remove('is-nudge')
    target = null
    stageKey = ''
    codes = new Set()
  }

  /** 圈住目标、把气泡摆到朝屏幕中间的一侧（贴顶的放下面），不出屏。 */
  function place(el: Element, say: string | undefined) {
    const r = seen(el)
    if (!r) {
      ring.hidden = true
      tip.hidden = true
      return
    }
    const radius = getComputedStyle(el).borderRadius
    ring.style.borderRadius = !radius || radius === '0px' ? 'var(--ui-r-sm)' : radius
    ring.style.width = `${r.width + PAD * 2}px`
    ring.style.height = `${r.height + PAD * 2}px`
    ring.style.transform = `translate(${r.left - PAD}px, ${r.top - PAD}px)`
    ring.hidden = false
    if (!say) {
      tip.hidden = true
      return
    }
    tip.hidden = false
    const w = tip.offsetWidth,
      h = tip.offsetHeight
    const cx = r.left + r.width / 2,
      cy = r.top + r.height / 2
    let x: number, y: number
    if (r.top < h + GAP * 2 && r.bottom + GAP + h < innerHeight) {
      x = cx - w / 2
      y = r.bottom + PAD + GAP
    } else if (cx > innerWidth / 2) {
      x = r.left - PAD - GAP - w
      y = cy - h / 2
    } else {
      x = r.right + PAD + GAP
      y = cy - h / 2
    }
    x = Math.max(EDGE, Math.min(innerWidth - w - EDGE, x))
    y = Math.max(EDGE, Math.min(innerHeight - h - EDGE, y))
    tip.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`
  }

  function paint(step: CoachStep) {
    const touch = touchUi()
    const hit = pick(step, touch)
    if (!hit) {
      hide()
      return
    }
    const {stage, index, el} = hit
    const caps = !touch && stage.caps?.length ? stage.caps : null
    // 键位进 key：设置里改了键，下一次看就按新键重画键帽
    const key = `${step.id}|${touch ? 't' : 'd'}|${index}|${caps?.map(c => codesOf(c.keys).join('+')).join(',') ?? ''}`
    if (key !== stageKey) {
      stageKey = key
      idle = 0
      ring.classList.remove('is-nudge', 'nbc-go')
      host.keys.classList.remove('is-nudge')
      void ring.offsetWidth
      ring.classList.add('nbc-go')
      codes = new Set(caps?.flatMap(c => codesOf(c.keys)) ?? [])
      host.keys.innerHTML = caps ? capsHtml(caps) : ''
      host.keys.hidden = !caps
      if (caps) {
        host.keys.classList.remove('nbc-in')
        void host.keys.offsetWidth
        host.keys.classList.add('nbc-in')
      }
      const say = stage.say ? fillKeys(stage.say) : ''
      if (tip.textContent !== say) tip.textContent = say
      if (say) {
        tip.classList.remove('nbc-in')
        void tip.offsetWidth
        tip.classList.add('nbc-in')
      }
    }
    target = el
    if (el) place(el, stage.say)
    else {
      ring.hidden = true
      tip.hidden = true
    }
    if (idle >= NUDGE_AFTER) {
      ring.classList.add('is-nudge')
      host.keys.classList.add('is-nudge')
      if (!reminded.has(step.id)) {
        const capsSay = caps
          ?.map(c => `按 ${c.keys === 'wasd' ? fillKeys('{wasd}') : capText(c.keys)} ${fillKeys(c.label)}`)
          .join('，')
        const text = coachSub(step.id, touch) ?? (stage.say ? fillKeys(stage.say) : capsSay || step.hint)
        if (text) {
          reminded.add(step.id)
          host.remind(`别急：${text}`)
        }
      }
    }
  }

  /** 每帧调一次；step 为 null 或 on 为 false 时收起。 */
  function update(dt: number, step: CoachStep | null, on: boolean) {
    if (!on || !step) {
      if (stepId !== null || stageKey) hide()
      stepId = null
      clock = POLL
      return
    }
    if (step.id !== stepId) {
      stepId = step.id
      stageKey = ''
      clock = POLL
    }
    idle = held.size || pressing.size ? 0 : idle + dt
    clock += dt
    if (clock < POLL) return
    clock = 0
    paint(step)
  }

  // 按键：键帽按下亮起；按的是提示里的键就算在操作，不催
  const onKey = (e: KeyboardEvent) => {
    const down = e.type === 'keydown'
    if (!down) held.delete(e.code)
    if (host.keys.hidden || !codes.has(e.code)) return
    if (down) {
      idle = 0
      held.add(e.code)
    }
    for (const k of Array.from(host.keys.querySelectorAll<HTMLElement>('kbd[data-codes]')))
      if (k.dataset.codes?.split(' ').includes(e.code)) k.classList.toggle('is-down', down)
  }
  // 点到 / 按住圈着的控件（含周围一指宽）也算在操作
  const onPointer = (e: PointerEvent) => {
    if (!target || ring.hidden) return
    const r = target.getBoundingClientRect()
    const m = 24
    if (e.clientX >= r.left - m && e.clientX <= r.right + m && e.clientY >= r.top - m && e.clientY <= r.bottom + m) {
      idle = 0
      pressing.add(e.pointerId)
    }
  }
  const onLift = (e: PointerEvent) => {
    pressing.delete(e.pointerId)
  }
  const onBlur = () => {
    held.clear()
    pressing.clear()
    for (const k of Array.from(host.keys.querySelectorAll('kbd.is-down'))) k.classList.remove('is-down')
  }
  // 换端：下一次看就按新端重画
  const onMode = () => {
    stageKey = ''
    clock = POLL
  }
  window.addEventListener('keydown', onKey, true)
  window.addEventListener('keyup', onKey, true)
  window.addEventListener('pointerdown', onPointer, true)
  window.addEventListener('pointerup', onLift, true)
  window.addEventListener('pointercancel', onLift, true)
  window.addEventListener('blur', onBlur)
  window.addEventListener('glol:input-mode', onMode)

  return {
    update,
    /** 验收用：当前阶段与圈住的控件 */
    state: () => ({
      step: stepId,
      stage: stageKey,
      ring: ring.hidden ? null : (target?.className ?? null),
      tip: tip.hidden ? null : tip.textContent,
      caps: host.keys.hidden ? null : host.keys.textContent,
      nudge: ring.classList.contains('is-nudge') || host.keys.classList.contains('is-nudge'),
    }),
    dispose() {
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('keyup', onKey, true)
      window.removeEventListener('pointerdown', onPointer, true)
      window.removeEventListener('pointerup', onLift, true)
      window.removeEventListener('pointercancel', onLift, true)
      window.removeEventListener('blur', onBlur)
      window.removeEventListener('glol:input-mode', onMode)
      ring.remove()
      tip.remove()
    },
  }
}

export type Coach = ReturnType<typeof createCoach>
