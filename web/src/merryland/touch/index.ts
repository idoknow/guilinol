// 笑满天触屏工具层（只影响触屏；桌面键鼠不变）：
// 1. 触屏判定跟主城 input-mode（detect.ts）；2. 一个摇杆管走和跑（gait.ts，由 ui.ts 摇杆调用）；
// 3. 「键位」自定义：拖位置 / 调大小 / 透明度，竖横屏各存一套（layout.ts + editor.ts）；
// 4. 首入提示（hint.ts）；5. 园区期间竖屏不盖「请横过手机」（style.ts）；
// 6. 互动键左上弧形快捷键（视角 / 情境空格 / 地图）+ 双指捏合缩放（arc.ts）；
// 7. 顶栏瘦身：细栏 + 换区大字 + 小地图点放大 + 「攻略」位 + 全屏键（hud.ts）。
import { type ArcHandlers, mountTouchArc } from './arc.ts'
import { watchTouchMode } from './detect.ts'
import { openTouchEditor } from './editor.ts'
import { watchTouchHint } from './hint.ts'
import { mountTouchHud } from './hud.ts'
import { type TkId, type TkLayout, layoutVars, loadLayout, orientOf, saveLayout } from './layout.ts'
import { watchSay } from './say.ts'
import { TOUCH_KIT_CSS } from './style.ts'

export { stickGait } from './gait.ts'

export interface TouchKitOpts {
  readonly root: HTMLElement
  readonly park: HTMLElement
  readonly layer: HTMLElement
  readonly stick: HTMLElement
  /** 宿主 handlers（弧形快捷键 / 捏合缩放用）。 */
  readonly h: ArcHandlers
  /** 宿主重量触屏占位变量（ui.ts relayoutTouch）。 */
  readonly relayout: () => void
  /** 触屏 / 桌面切换（ui.ts markTouch）。 */
  readonly onTouch: (touch: boolean) => void
  /** 松开所有移动输入（编辑时用）。 */
  readonly release: () => void
}

export interface TouchKit {
  /** 摇杆当前尺寸倍率（键位设置），摇头行程按它放大。 */
  stickScale(): number
  dispose(): void
}

const STYLE_ID = 'mld-touch-kit-style'
let styleRefs = 0

function injectStyle(): () => void {
  if (typeof document === 'undefined') return () => {}
  styleRefs++
  if (!document.getElementById(STYLE_ID)) {
    const s = document.createElement('style')
    s.id = STYLE_ID
    s.textContent = TOUCH_KIT_CSS
    document.head.append(s)
  }
  return () => {
    if (--styleRefs <= 0) {
      styleRefs = 0
      document.getElementById(STYLE_ID)?.remove()
    }
  }
}

export function mountTouchKit(o: TouchKitOpts): TouchKit {
  const { park } = o
  const unStyle = injectStyle()
  const unTouch = watchTouchMode(o.onTouch)
  const unSay = watchSay(o.root)

  const act = park.querySelector<HTMLElement>('.mld-touch--act')
  const cam = park.querySelector<HTMLElement>('.mld-ridecam')
  const controls: Array<{ id: TkId; el: HTMLElement }> = [{ id: 'stick', el: o.stick }]
  if (cam) controls.push({ id: 'cam', el: cam })
  const arc = mountTouchArc({ root: o.root, park, layer: o.layer, h: o.h })
  controls.push({ id: 'arc', el: arc.el })
  if (act) controls.push({ id: 'act', el: act })
  for (const k of controls) k.el.dataset.tkId = k.id

  let lay: TkLayout = loadLayout()
  let applied = ''
  const orient = () => orientOf(park.clientWidth || innerWidth, park.clientHeight || innerHeight)
  function apply(l: TkLayout, force = false): void {
    const vars = layoutVars(l, orient())
    const key = JSON.stringify(vars)
    if (!force && key === applied) return
    applied = key
    for (const [k, v] of Object.entries(vars)) park.style.setProperty(k, v)
    o.relayout()
  }
  apply(lay)
  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(() => apply(lay)) : null
  ro?.observe(park)

  // 「键位」入口按钮：放在返程签之后（CSS 按返程签有无决定上下位）。
  const btn = document.createElement('button')
  btn.type = 'button'
  btn.className = 'mld-tk-btn'
  btn.textContent = '键位'
  btn.setAttribute('aria-label', '调整触屏键位')
  const back = park.querySelector('.mld-return')
  if (back) back.after(btn)
  else park.append(btn)

  let closeEd: (() => void) | null = null
  let okTimer: ReturnType<typeof setTimeout> | undefined
  btn.addEventListener('click', () => {
    if (closeEd) return
    o.release()
    closeEd = openTouchEditor({
      park,
      controls,
      get: () => lay,
      preview: l => apply(l),
      commit: l => {
        lay = l
        apply(lay, true)
        saveLayout(lay)
        closeEd = null
        const ok = document.createElement('div')
        ok.className = 'mld-tk-ok'
        ok.textContent = '键位已保存'
        ok.setAttribute('role', 'status')
        park.append(ok)
        clearTimeout(okTimer)
        okTimer = setTimeout(() => ok.remove(), 1700)
      },
    })
  })
  // 取消 / 保存按钮点完后 park 上的 data-tk-editing 被移除 → 允许再次打开。
  const edMo =
    typeof MutationObserver === 'function'
      ? new MutationObserver(() => {
          if (!park.dataset.tkEditing) closeEd = null
        })
      : null
  edMo?.observe(park, { attributes: true, attributeFilter: ['data-tk-editing'] })

  const unHint = watchTouchHint(o.root, park)
  const hud = mountTouchHud({ root: o.root, park, after: btn })

  return {
    stickScale: () => lay[orient()].stick.s,
    dispose() {
      closeEd?.()
      closeEd = null
      edMo?.disconnect()
      ro?.disconnect()
      clearTimeout(okTimer)
      unHint()
      hud.dispose()
      arc.dispose()
      unTouch()
      unSay()
      unStyle()
      btn.remove()
    },
  }
}
