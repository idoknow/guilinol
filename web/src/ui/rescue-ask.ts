import './rescue-ask.css'
import { safeShowModal } from '../lib/dom-guards'

/** 与服务端 rescue-service.mjs 的 limits 保持一致。 */
export const RESCUE_MIN_MINUTES = 1
export const RESCUE_MAX_MINUTES = 30

export interface RescueAskOptions {
  /** 玩家点了「申请」：分钟数交给调用方上传。 */
  onSubmit: (minutes: number) => Promise<{ ok: boolean; message: string }>
  /** 首次打开时输入框里的默认值。 */
  defaultMinutes?: number
}

let dialog: HTMLDialogElement | undefined

/**
 * 卡住时的自助申请卡（捞人）。
 *
 * 只在玩家**主动**反复按复位、或者一直按着复位不放时才会被调用 ——
 * 这是「复位没救回来」的求救信号，不是系统自动判定卡住。
 *
 * 视觉与 gl-lost 同源：同一套 ui 变量、同样的墨青纸卡片、同样 44px 的按钮高度。
 */
export function showRescueAsk(options: RescueAskOptions): boolean {
  if (dialog?.open) return true

  const card = document.createElement('dialog')
  card.className = 'rescue-ask'
  card.setAttribute('role', 'dialog')
  card.setAttribute('aria-labelledby', 'rescue-ask-title')
  card.setAttribute('aria-describedby', 'rescue-ask-text')

  const initial = clampMinutes(options.defaultMinutes ?? 5)
  // 只用固定字符串搭骨架，变量一律走属性赋值 —— 这样即使日后有人把
  // 外部值拼进文案，也不会变成 XSS 入口（审计工具也会一直盯着 innerHTML）。
  card.innerHTML = `
    <h2 id="rescue-ask-title">申请复原位置</h2>
    <p id="rescue-ask-text">复位没能让你脱困？<br>可以回到几分钟前的位置。</p>
    <div class="rescue-field">
      <span>回退</span>
      <input type="number" inputmode="numeric" step="1" aria-label="回退分钟数" autofocus>
      <span>分钟</span>
    </div>
    <p class="rescue-hint"></p>
    <div class="rescue-actions">
      <button type="button" class="ghost" data-role="cancel">取消</button>
      <button type="button" class="primary" data-role="submit">申请</button>
    </div>`

  const input = card.querySelector('input')!
  const hint = card.querySelector<HTMLElement>('.rescue-hint')!
  const submit = card.querySelector<HTMLButtonElement>('[data-role="submit"]')!
  const cancel = card.querySelector<HTMLButtonElement>('[data-role="cancel"]')!

  // 数字与范围用属性写，不拼进标记。
  input.min = String(RESCUE_MIN_MINUTES)
  input.max = String(RESCUE_MAX_MINUTES)
  input.value = String(initial)
  hint.textContent = `${RESCUE_MIN_MINUTES}-${RESCUE_MAX_MINUTES} 分钟，需要管理员在群里确认`
  const defaultHint = hint.textContent

  const close = () => {
    if (card.open) card.close()
    card.remove()
    if (dialog === card) dialog = undefined
  }

  const busy = (on: boolean) => {
    submit.disabled = on
    cancel.disabled = on
    submit.textContent = on ? '提交中…' : '申请'
  }

  cancel.addEventListener('click', close)
  card.addEventListener('cancel', event => {
    event.preventDefault()
    // 提交中点遮罩/按 Esc 不关卡片，避免出现「已经发出去了但界面没了」。
    if (submit.disabled) return
    close()
  })

  // 输入框实时夹到 1-30，别等提交时才悄悄改掉玩家写的数字。
  input.addEventListener('change', () => {
    input.value = String(clampMinutes(Number(input.value)))
  })

  submit.addEventListener('click', () => {
    const minutes = clampMinutes(Number(input.value))
    input.value = String(minutes)
    busy(true)
    hint.textContent = defaultHint
    void options.onSubmit(minutes).then(
      result => {
        if (result.ok) {
          // 成功就关卡片，让玩家回到画面里等管理员确认。
          close()
          return
        }
        // 失败留在卡片上让玩家改分钟数重试，不要把人丢回去干瞪眼。
        busy(false)
        hint.textContent = result.message
      },
      () => {
        busy(false)
        hint.textContent = '提交失败，请稍后再试'
      },
    )
  })

  document.body.append(card)
  document.exitPointerLock?.()
  // safeShowModal 会在「已有别的 modal 打开」时返回 false；此时卡片没进顶层，
  // 若不清理就会留下一个看不见但挡住点击的节点。
  if (!safeShowModal(card)) {
    card.remove()
    return false
  }
  dialog = card
  return true
}

/** 把任意输入夹到 1-30 的整数；非法输入回落到 5 分钟。 */
export function clampMinutes(value: number): number {
  if (!Number.isFinite(value)) return 5
  const n = Math.round(value)
  if (n < RESCUE_MIN_MINUTES) return RESCUE_MIN_MINUTES
  if (n > RESCUE_MAX_MINUTES) return RESCUE_MAX_MINUTES
  return n
}

/** 关掉卡片（切场景、退出联机时调用）。 */
export function hideRescueAsk(): void {
  if (dialog?.open) dialog.close()
  dialog?.remove()
  dialog = undefined
}

/** 卡片是否开着（联机断开时不必重复关）。 */
export function isRescueAskOpen(): boolean {
  return Boolean(dialog?.open)
}
