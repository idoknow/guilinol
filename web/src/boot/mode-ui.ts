// biome-ignore-all lint/style/noNonNullAssertion: moved verbatim from main.ts (IDOK-1128)
// 步行 / 飞行切换按钮、底部按键提示和 toast（启动遮罩期间先排队，揭开后依次播放）。IDOK-1128 从 main.ts 拆出。
import type {takeCrash} from '../crash-guard'
import {getPlayMode} from '../game/play-mode'
import {bindingLabel} from '../input/keymap'
import {touchUi} from '../ui/input-mode'
import {onPrefs} from '../ui/prefs'
import type {BootLive} from './live'
import {preloadQuietly} from './preload'
import type {ContextLossHooks} from './webgl-context'

type ToastTone = 'warn'

export function mountModeUi({
  live,
  hooks,
  prefetchWalk,
  toggle,
  crash,
  reducedRange,
  weakRange,
}: {
  live: BootLive
  hooks: ContextLossHooks
  prefetchWalk: () => Promise<unknown>
  toggle: () => Promise<void>
  crash: ReturnType<typeof takeCrash> | null
  reducedRange: boolean
  weakRange: boolean
}) {
  const touch = touchUi(),
    hint = document.querySelector<HTMLElement>('.hint')!,
    toast = document.querySelector<HTMLElement>('.toast')
  const modeButton = document.createElement('button')
  modeButton.className = 'btn-mode'
  modeButton.addEventListener('pointerenter', () => void preloadQuietly('prefetchWalk', prefetchWalk))
  modeButton.addEventListener('touchstart', () => void preloadQuietly('prefetchWalk', prefetchWalk), {passive: true})
  function showMode() {
    const walking = !!live.walker?.active
    if (!walking && getPlayMode() === 'solo') delete document.body.dataset.mode
    else document.body.dataset.mode = walking ? 'walk' : 'fly'
    modeButton.hidden = modeButton.disabled = getPlayMode() === 'solo'
    modeButton.textContent = walking ? '起飞' : '落地步行'
    modeButton.setAttribute('aria-label', walking ? '切换到飞行' : '切换到步行')
    const ride = document.body.dataset.ride
    const view = bindingLabel('view').split(' / ')[0]
    if (walking && document.body.hasAttribute('data-aboard') && ride === 'car') {
      hint.textContent = `WASD 驾驶 · Space 手刹漂移 · 1-3/Q·E 切模式 · L 车灯 · F 下车 · C 视距`
    } else if (walking && document.body.hasAttribute('data-aboard') && ride === 'bike') {
      hint.textContent =
        document.body.dataset.rideType === 'shared'
          ? `WASD 骑 · Space 扶车 · Shift 压弯 · K 撑 · L 灯 · Z/X/B 转向 · H 喇叭 · U 定速 · F 下车`
          : `WASD 骑 · 0/P 驻车 · 1-4/Q·E 挡 · Space 翘头/起 · Shift 压弯 · K 撑 · L 灯 · Z/X/B 转向 · H 喇叭 · U 定速 · G 改 · F 下车`
    } else if (walking && document.body.hasAttribute('data-aboard') && ride === 'bicycle') {
      hint.textContent = `WASD 骑行 · 1-3/Q·E 换挡 · Space 翘头/起身 · Shift 压弯 · K 边撑 · H 铃铛 · F 下车`
    } else if (walking && document.body.hasAttribute('data-aboard') && ride === 'boat') {
      hint.textContent = `WASD 划船 · L 船灯 · F 靠岸下船 · 拖动转视角 · 滚轮远近`
    } else if (walking && !document.body.hasAttribute('data-aboard') && document.body.dataset.tdDutyActive === '1') {
      hint.textContent = `WASD 走 · ${bindingLabel('dutyWhistle')} 吹哨 · ${bindingLabel('dutyFlag')} 短按挥旗拦停 / 长按放行 · ${bindingLabel('dutyTicket')} 开单与1.5m递交 · 空格 跳 · C 视距`
    } else {
      hint.textContent = walking
        ? `WASD 走 · Shift 跑 · X 蹲 · 空格 跳 · ${bindingLabel('emote')} 表情 · C 视距 · 滚轮远近 · ${view} 视角 · L 互动 · M 地图 · P 拍照`
        : 'WASD 飞 · Q/E 升降 · Shift 加速 · L 互动（落地） · M 地图 · J 景册 · P 拍照 · Esc 菜单'
    }
  }
  onPrefs(showMode)
  new MutationObserver(() => showMode()).observe(document.body, {
    attributes: true,
    attributeFilter: ['data-aboard', 'data-ride', 'data-ride-type', 'data-td-duty-active'],
  })
  let toastTimer = 0
  // IDOK-495: the boot landing runs under #boot (z-index above .toast); what it says is held and played in order after.
  const bootToasts: [string, number, ToastTone?][] = []
  const flushBootToasts = () => {
    let at = 0
    for (const [text, ms, tone] of bootToasts.splice(0)) {
      window.setTimeout(() => showToast(text, ms, tone), at)
      at += ms
    }
  }
  // tone 'warn'：拒绝操作的红字提示（如车没停稳不能下车，IDOK-1227）。
  const showToast = (text: string, ms = 3200, tone?: ToastTone) => {
    if (!live.bootClosed) {
      bootToasts.push([text, ms, tone])
      return
    }
    const el = toast ?? document.querySelector<HTMLElement>('.toast')
    if (!el) {
      console.info('[toast]', text)
      return
    }
    el.textContent = text
    if (tone) el.dataset.tone = tone
    else delete el.dataset.tone
    el.classList.add('show')
    clearTimeout(toastTimer)
    toastTimer = window.setTimeout(() => el.classList.remove('show'), ms)
  }
  window.addEventListener('walk:spawn-failed', () => showToast('这里没有可以落脚的地方，飞近岸边或街道再试'))
  window.addEventListener('walk:toast', event => {
    const detail = (event as CustomEvent<{text?: string; message?: string; ms?: number; tone?: ToastTone} | string>)
      .detail
    const text = typeof detail === 'string' ? detail : (detail?.text ?? detail?.message)
    if (text)
      showToast(
        text,
        typeof detail === 'object' && detail?.ms ? detail.ms : 2600,
        typeof detail === 'object' ? detail?.tone : undefined,
      )
  })
  modeButton.onclick = () => void toggle().then(showMode)
  document.body.append(modeButton)
  void touch
  hooks.notifyToast = showToast
  if (crash?.crashed && reducedRange && !weakRange)
    showToast('上次页面意外中断，已切到「极速」视野 · 菜单 → 设置 → 画质可调', 4200)
  showMode()
  return {showMode, showToast, flushBootToasts}
}
