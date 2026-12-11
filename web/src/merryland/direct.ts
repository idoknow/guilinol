/**
 * IDOK-644 · 笑满天直达模式（`?merryland=direct`，开关见 direct-gate.ts；给 lmd 测服手机慢网直测园区用）。
 *
 * 不启动桂林主城引擎 main.ts：世界清单、地形瓦片、建筑、交通、NPC、联机一概不下载。页面一开就挂上现成的
 * 「桂林 → 笑满天」车窗票根幕（ui.ts ticket，同一套 DOM / CSS，不另做），后台只拉园区运行时与园区资源；
 * 就绪后揭幕，玩家站在正门广场下车点，直接步行可操作。
 *
 * 本文件只顶替 main.ts 里园区真正用到的那一小撮宿主能力：渲染器、每帧大气（look/time 的 evaluate / atmo /
 * 曝光，sky-overhaul 同步，顺序同主循环 beginFrame → 园区 step → presentAtmosphere → render）、共享
 * AudioContext、toast。主城接口一律给「不可用」的桩：没有主城可回，返程键 / 返程站 F / Esc 返程单 /
 * 22:30 闭园送返在 runtime 里按 autostart === 'direct' 全部关闭（见 runtime.ts、ui.ts noReturn）。
 */
import * as THREE from 'three'
import { prepareCityAudioDuringLoad } from '../city-audio'
import { tapFrame } from '../gear/frame-tap'
import { worldNow } from '../global-time'
import { loadPageChunk } from '../lib/chunk-recovery'
import { supportsWebGL2 } from '../lib/gpu-probe'
import { installAtmosphere } from '../look/atmosphere'
import { syncSkyOverhaulEnv } from '../look/sky-overhaul'
import { atmo, env, evaluate } from '../look/time'
import { isStrictMobileDevice } from '../strict-mobile'
import { showBrowserTooOld } from '../ui/gl-lost'
import { dropPre, failPre, liftBoot } from './direct-gate'
import { CLEARING_BROADCASTS } from './park/style/park-clock'
import type { MldHostContext, MldRuntime } from './types.ts'
import { createMerrylandUi, type MldUi, type MldUiHandlers } from './ui.ts'

const RETRY_TEXT = '网络不稳，笑满天没能加载完 · 轻点屏幕重试'
const ERROR_TEXT = '发车出了点问题 · 轻点屏幕重试'
/** 迟迟没到站（园区资源卡住 / 某个 Promise 悬住）：改提示并允许轻点重进；网慢时照样继续等。 */
const STALL_MS = 60_000
/** 进园前连续这么多帧抛错就算启动失败。 */
const FRAME_FAILS = 20

/** 失败时幕不撤：改一行站名下的提示，任意轻点 / 按键整页重进。 */
function retryOnTap(ui: MldUi, text: string): void {
  dropPre(false)
  ui.ticket('go', false).status(text)
  const again = () => location.reload()
  window.addEventListener('pointerdown', again, { once: true })
  window.addEventListener('keydown', again, { once: true })
}

/** 直达口径的清场广播（按级替换 park/style 原文里的「返程专线 / 送回桂林」，原文不动）。 */
const DIRECT_CLEARING = ['烟花大秀圆满结束 · 22:30 闭园', '距 22:30 闭园还有 15 分钟', '最后 5 分钟 · 22:30 闭园', '最后 1 分钟 · 闭园后仍可在园内走走']
const DIRECT_TEXT = new Map(CLEARING_BROADCASTS.map(b => [b.text, DIRECT_CLEARING[b.stage] ?? b.text]))
/** 兜底：还在讲回城的提示直达一律不播（没有主城可回）。 */
const RETURN_TALK = /返程|返城|回城|回桂林|桂林市区/

/** 直达口径的 UI 外壳：时钟条清场倒计时讲闭园不讲返城；其余（含 getter）原样转给同一套 UI。 */
function directUi(ui: MldUi): MldUi {
  const setClockBar: MldUi['setClockBar'] = view =>
    ui.setClockBar(view.action && RETURN_TALK.test(view.action.label) ? { ...view, action: { ...view.action, label: view.action.label.replace(/后?(返城|回城)/, '后闭园') } } : view)
  return new Proxy(ui, { get: (target, key, receiver) => (key === 'setClockBar' ? setClockBar : Reflect.get(target, key, receiver)) })
}

function hostToast(): (text: string, ms?: number) => void {
  let timer = 0
  return (raw, ms = 2600) => {
    const text = DIRECT_TEXT.get(raw) ?? raw
    if (RETURN_TALK.test(text)) return
    const el = document.querySelector<HTMLElement>('body > .toast')
    if (!el) return
    el.textContent = text
    el.classList.add('show')
    clearTimeout(timer)
    timer = window.setTimeout(() => el.classList.remove('show'), ms)
  }
}

export async function startMerrylandDirect(): Promise<void> {
  // #boot 是主城的进城遮罩：直达这条路上一律不要它（index.html 的深链参数 verify / mode 等会把它先亮出来）。
  liftBoot()
  if (!supportsWebGL2()) {
    failPre('当前浏览器不支持三维画面 · 请换用系统浏览器打开', false)
    showBrowserTooOld()
    return
  }
  const params = new URLSearchParams(location.search)
  const debug = Boolean(import.meta.env.DEV) || params.has('verify')
  // 园区期间的宿主让路标记（merryland-ui.css 据此藏署名 / 底部读数等主城 HUD）；样式表到之前先直接藏。
  document.body.dataset.merrylandActive = '1'
  document.querySelectorAll<HTMLElement>('body > footer, body > output, body > .hint').forEach(el => (el.hidden = true))

  // ── 1. 票根幕先上：runtime 还在路上，UI 事件先记在转发器上，runtime 建好后接手同一套 UI ──
  let bound: MldUiHandlers | null = null
  const forward = new Proxy({} as MldUiHandlers, {
    get:
      (_target, key) =>
      (...args: unknown[]) => {
        const fn = bound?.[key as keyof MldUiHandlers] as ((...a: unknown[]) => unknown) | undefined
        return fn?.apply(bound, args)
      },
  })
  let ui: MldUi
  try {
    ui = createMerrylandUi(forward, { noReturn: true })
  } catch (err) {
    console.warn('Merryland direct: ui failed', err)
    failPre(ERROR_TEXT)
    return
  }
  // 内联「正在发车…」底幕等票根幕盖严了再淡出，中间不露底色。
  void ui.ticket('go', false).covered.then(() => dropPre())
  try {
    await startHost(ui, params, debug, handlers => (bound = handlers))
  } catch (err) {
    console.warn('Merryland direct: start failed', err)
    retryOnTap(ui, ERROR_TEXT)
  }
}

async function startHost(ui: MldUi, params: URLSearchParams, debug: boolean, bind: (h: MldUiHandlers) => void): Promise<void> {

  // ── 2. 宿主最小集：渲染器 + 大气补丁 + 共享音频上下文（园区声景首个手势后自己 resume）──
  installAtmosphere()
  void prepareCityAudioDuringLoad()
  const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance', preserveDrawingBuffer: params.has('verify') })
  renderer.debug.checkShaderErrors = params.has('debug')
  renderer.toneMapping = THREE.NoToneMapping
  renderer.info.autoReset = false
  document.body.prepend(renderer.domElement)
  // runtime 只往主城场景挂站台、拿主城相机给驶离运镜；直达模式两样都不画。
  const worldScene = new THREE.Scene()
  const worldCamera = new THREE.PerspectiveCamera(55, 1, 1, 4000)
  // 像素比上限同主城 boot/display.ts（手机 1.1 / 触屏 1.25 / 桌面 1.5）。
  const coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches
  const dpr = () => Math.min(Math.max(0.5, devicePixelRatio || 1), isStrictMobileDevice() ? 1.1 : coarse ? 1.25 : 1.5)
  let viewW = 0
  let viewH = 0
  // iOS Safari 旋转 / 回前台时 resize 事件可能迟到或不来：每帧比一次尺寸。
  const fit = () => {
    const w = Math.max(1, innerWidth)
    const h = Math.max(1, innerHeight)
    if (w === viewW && h === viewH) return
    viewW = w
    viewH = h
    renderer.setPixelRatio(dpr())
    renderer.setSize(w, h)
    worldCamera.aspect = w / h
    worldCamera.updateProjectionMatrix()
  }
  fit()
  window.addEventListener('resize', fit)
  renderer.domElement.addEventListener('webglcontextlost', event => {
    event.preventDefault()
    retryOnTap(ui, '画面中断 · 轻点屏幕重新进入')
  })

  const ctx: MldHostContext = {
    renderer,
    worldScene,
    worldCamera,
    getWalker: () => null,
    groundAt: () => undefined,
    walkTo: () => Promise.resolve(false),
    isWorldReady: () => true,
    canTravel: () => false,
    travelBlockedHint: () => '直达模式不连桂林主城',
    suspendWorld() {},
    resumeWorldAt: () => Promise.resolve(false),
    toast: hostToast(),
    bodyFlag: 'merrylandActive',
  }

  // ── 3. 只拉园区运行时（园区模块由 runtime 上车时再拉）──
  let rt: MldRuntime
  try {
    const mod = await loadPageChunk(() => import('./runtime.ts'))
    rt = mod.createMerrylandRuntime(ctx, {
      autostart: 'direct',
      debug,
      createUi: handlers => {
        bind(handlers)
        return directUi(ui)
      },
    })
  } catch (err) {
    console.warn('Merryland direct: runtime unavailable', err)
    retryOnTap(ui, RETRY_TEXT)
    return
  }
  if (debug) Object.assign(window, { viewer: { merryland: rt.probe } })

  // ── 4. 帧循环 ──
  const started = performance.now()
  let last = started
  let boarded = false
  let failed = false
  let walkable = false
  let stalled = false
  let frameFails = 0
  const fail = (text: string) => {
    if (failed || walkable) return
    failed = true
    retryOnTap(ui, text)
  }
  const frame = (now: number) => {
    requestAnimationFrame(frame)
    const dt = Math.min(0.1, Math.max(0, (now - last) / 1000))
    last = now
    try {
      fit()
      // 上车后 runtime 开 weatherShelter：时辰钉在正午、晴天；日夜氛围交给园区 park/style。
      evaluate(env.hour, 'clear', 1)
      rt.step(dt)
      atmo.uTime.value = now / 1000
      renderer.toneMappingExposure = env.exposure
      syncSkyOverhaulEnv(worldNow(), worldCamera.position.y)
      if (rt.render()) tapFrame(renderer.domElement)
      frameFails = 0
    } catch (err) {
      // 进园前连续抛错 = 启动失败，给轻点重试；进园后只记一次，画面继续跑。
      if (++frameFails === 1 || frameFails === FRAME_FAILS) console.warn('Merryland direct: frame failed', err)
      if (frameFails >= FRAME_FAILS) fail(ERROR_TEXT)
    }
    // 园区可走：不管之前发生过什么，主城 #boot 与内联底幕一律撤掉。
    if (!walkable && rt.state === 'park') {
      walkable = true
      liftBoot()
      dropPre(false)
    }
    // 直达没有主城：上过车又回到 city 只可能是园区加载失败（runtime 幕不撤），提示轻点重试。
    if (rt.state !== 'city') boarded = true
    else if (boarded) fail(RETRY_TEXT)
    if (!walkable && !failed && !stalled && now - started > STALL_MS) {
      stalled = true
      ui.ticket('go', false).status('网络较慢，仍在发车… 轻点屏幕可重试')
      // 之后真到站了就不再响应（进园后的轻点是正常操作）。
      const again = () => {
        if (!walkable) location.reload()
      }
      window.addEventListener('pointerdown', again)
      window.addEventListener('keydown', again)
    }
  }
  requestAnimationFrame(frame)
}
