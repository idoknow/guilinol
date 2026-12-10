// IDOK-936: first, so a ?replay page blocks writes to /api and WebSockets before anything else loads.
import './sim/replay-guard'
import './sentry-boot'
import {getPlayMode, lastPlayMode, linkedPlayMode, setPlayMode, type PlayMode} from './game/play-mode'
import './telemetry'
import {captureError} from './sentry'
import {createExpectedAbort} from './lib/error-normalize'
import './ui/theme.css'
import './ui/hud.css'
import './ui/hud-zones.css'
import './ui/input-mode'
import {directTitle,dropPre,failPre,isMerrylandDirect,liftBoot} from './merryland/direct-gate'
// IDOK-644 笑满天直达（?merryland=direct）：不进标题页、不启动主城，也不注册预缓存（空闲时会拉全城资源）。
const merrylandDirect = isMerrylandDirect(location.search, location.hostname)
if (!merrylandDirect) registerPrecache()
// 直达不走主城：index.html 因深链参数先亮出的 #boot 立刻撤；不是直达则把内联「正在发车…」底幕拿掉（一般本就没亮）。
if (merrylandDirect) liftBoot(); else dropPre(false)
// 禁止右键菜单和长按菜单（输入框除外），避免手机长按按钮弹出复制/保存图片
document.addEventListener('contextmenu',event=>{if(!(event.target as Element|null)?.closest?.('input,textarea,[contenteditable]:not([contenteditable=false])'))event.preventDefault()})
document.addEventListener('dragstart',event=>{if((event.target as Element|null)?.tagName==='IMG')event.preventDefault()})
import {fullscreenOnEntry,guardFullscreenGestures} from './ui/orientation'
guardFullscreenGestures()
import {home} from './ui/home'
import {accountEntry, consumeCreatorSpawn, onUser, requireUser} from './ui/account'
import {isDeepLink} from './deeplink'
import {cancelRestore} from './lastview'
import {pullSpots} from './spot-sync'
import {polyfillRoundRect} from './lib/compat'
polyfillRoundRect()
import {dismissBoot,fullLoader,veil,inlineBusy,type FullLoader,type Veil} from './ui/loading'
import {assertModuleExports,isChunkLoadError,loadPageChunk} from './lib/chunk-recovery'
import {mountMpGate} from './ui/mp-gate'
import {ENGINE_SHARE,LOAD_PHASES,onPhaseProgress,onPhaseStep,phaseProgress} from './loading-phase'
import {recoverFromChunkError,watchForUpdates} from './ui/update-check'
import {landingFailureMessage} from './lib/entry-failure'
import {supportsWebGL2} from './lib/gpu-probe'
import {showBrowserTooOld} from './ui/gl-lost'
import {registerPrecache} from './precache'
import {maybeShowGpuGuide} from './ui/gpu-guide'
import {bindInteractionMenu, toggleInteractionMenu} from './ui/interaction-menu'
import {isPauseMenuOpen, openPauseMenu, registerPauseMenu} from './ui/pause-menu'
import {mountDebugBanner} from './lib/debug-mode'
import {reportExpectedBytes} from './lib/download-stats'

// Page entry. A plain visit lands on the title screen (ui/home.ts) and the 3D city (main.ts, three.js + world data)
// only boots on 开始游览. Deep links — shares, feedback views, test harnesses — skip the title screen and boot directly.
const params = new URLSearchParams(location.search)
if (params.has('verify') || params.has('debug')) document.body.dataset.debug = ''
const deepLink = isDeepLink(params)
watchForUpdates()
onUser(user => markSession(user?.uid ?? null))
mountMarkOverlay()
mountDebugBanner()
// Playing requires a signed-in account (IDOK-99). Local test harnesses (Playwright on 127.0.0.1 with deep-link params) skip it.
const harness = deepLink && ['127.0.0.1', 'localhost'].includes(location.hostname)
// IDOK-962: desktop browsers drawing on the CPU (硬件加速 off) get a settings guide before the title screen.
if (!harness || params.get('gpucheck') === 'force') maybeShowGpuGuide(params)

let engine: Promise<typeof import('./main')> | undefined
const loadEngine = () =>
  (engine ??= loadPageChunk(() => import('./main'))
    .then(mod => assertModuleExports<typeof import('./main')>(mod, './main', ['boot', 'setPaused', 'setTitleTransition', 'waitForMode', 'leaveLocation', 'enterLocation', 'modeSwitchBlocked']))
    .catch(error => {
      engine = undefined
      void recoverFromChunkError(error, { force: isChunkLoadError(error) })
      throw error
    }))
let started = false
// IDOK-782：切换失败后连恢复落地也没成功，人还没站到街上；下次进入即使模式没变也要重新落地。
let stranded = false

import {waitForOnline} from './ui/mp-pref'
import {finishEntry,traceEntry,traceMark} from './entry-trace'
import {holdBackground,releaseBackground} from './after-entry'
import {playIntro,stopIntro} from './intro'
const title = merrylandDirect ? directTitle() : home((mode,pointerType) => {
  if (!started && !entering) fullscreenOnEntry(pointerType)
  void enter(mode)
})
const openTitle = (resumed: boolean) => {
  // IDOK-1075: back on the title screen the newcomer guide (and its music) ends.
  window.dispatchEvent(new CustomEvent('glol:title-open'))
  dismissBoot()
  title.open(resumed)
}
window.addEventListener('glol:registered',()=>void enter(lastPlayMode()))
let entering = false
// 单人模式已删除：solo 玩法层一律联机（ui/mp-pref.ts），游览不连。
async function enter(mode: PlayMode, remember = true) {
  if (entering) return
  // IDOK-1182: 内核拿不到 WebGL 2（Chrome < 105 一类国产壳、老系统 WebView）时，首页正常但永远画不出第一帧，
  // 以前是静默失败、只能来群里问。进场前就拦下并说清楚要换浏览器。?verify 验收页跳过，免得起不来。
  if (!harness && !supportsWebGL2()) {
    // 深链接那条路没有标题页，遮罩会一直挂着；先把遮罩收掉并露出标题页，弹窗才是玩家唯一要看的东西。
    dismissBoot()
    if (!started && !title.shown) openTitle(false)
    showBrowserTooOld()
    title.idle()
    return
  }
  entering = true
  traceEntry(mode)
  if(!started)holdBackground()
  const previous=getPlayMode(),initial=!started,controller=new AbortController()
  const online=mode==='solo',changed=previous!==mode
  let loader:FullLoader|undefined,cover:Veil|undefined,timer=0,cancelTimer=0
  const unbind:(()=>void)[]=[]
  let main:typeof import('./main')|undefined,left=false
  const cancel=()=>{controller.abort(createExpectedAbort('entry-cancel'));if(initial)location.replace(location.pathname)}
  try {
    if (!harness) {
      const user = await requireUser()
      if (user) await pullSpots(user.id)
      if (!user) { cancelRestore(); dismissBoot(); if (!title.shown) openTitle(started); return }
    }
    // The title camera dives on the press; let it play before the loader covers it (~0.8 s, 0 without a live cover).
    await title.launch()
    const creator=consumeCreatorSpawn()
    // IDOK-904/1076: a freshly created character watches the arrival film, shot live in the booted city (?intro=1 forces
    // it on test pages). The T2 hall and the newcomer guide wait for its hand-over.
    const film=creator&&!harness||params.get('intro')==='1'&&initial
    if(initial){
      // IDOK-495: four real stages (清单 · 地标 · 首瓦片 · 可操作). The resource layer reports through loading-phase;
      // this card only listens, so the ink bar never moves on a timer.
      const card=loader=fullLoader([...LOAD_PHASES])
      unbind.push(onPhaseProgress(event=>card.stage(event.phase,event.done,event.total,event.detail)),onPhaseStep(event=>card.complete(event.phase)))
      // The engine scripts are the first ~35 % of the 清单 stage (main.ts carries opening.bin + manifest.json bytes on from there).
      const chunks=Object.entries<number>(JSON.parse(document.querySelector<HTMLMetaElement>('meta[name=engine-chunks]')?.content??'{}'))
      for(const [path,size] of chunks)reportExpectedBytes(path,size)
      const total=chunks.reduce((sum,[,size])=>sum+size,0)
      timer=window.setInterval(()=>{let done=0
        for(const [path,size] of chunks){const url=new URL(path,document.baseURI);const resource=performance.getEntriesByName(url.href)[0] as PerformanceResourceTiming|undefined
          if(resource?.responseEnd)done+=Math.min(size,resource.decodedBodySize||size)}
        if(total)phaseProgress('manifest',ENGINE_SHARE*Math.min(1,done/total),1,`引擎 ${(done/1048576).toFixed(1)} / ${(total/1048576).toFixed(1)} MB`)
      },100)
      const cancelButton=document.querySelector<HTMLButtonElement>('.ld-cancel')!;cancelButton.onclick=cancel
      cancelTimer=window.setTimeout(()=>cancelButton.hidden=false,15000)
    }else cover=veil(creator?'正在进入桂林':'正在切换模式',{onCancel:cancel})
    main=await loadEngine();traceMark('engine');main.deferArrival(film&&creator)
clearInterval(timer);if(loader)phaseProgress('manifest',ENGINE_SHARE,1,'')
    main.setTitleTransition({signal:controller.signal,view:cover,cancel})
    controller.signal.throwIfAborted()
    // 直升机上 walkTo 一律拒绝：先离场再落地必然失败，所以离场前就拦下（IDOK-782）。
    const blocked=started&&changed?main.modeSwitchBlocked():''
    if(blocked)throw Error(blocked)
    if(started&&changed){left=true;main.leaveLocation()}
    await setPlayMode(mode,false,controller.signal)
    if(started)await main.waitForMode()
    if(started&&(changed||stranded)&&previous===mode)await main.enterLocation()
    stranded=false
    controller.signal.throwIfAborted()
    title.close()
    if(started){if(creator)await main.spawnCreatedCharacter();else main.armNewcomer();main.setPaused(false);finishEntry();if(film)void playFilm(main)}
    else {const world=main;mountMpGate(()=>{world.setPaused(true);openTitle(true)},()=>import('./mp-arrival').then(sky=>sky.createSkyArrival(world)));hud(main);await main.boot(loader!,creator);started=true;if(film)void playFilm(main)}
    if(!initial&&online&&remember&&changed){
      cover?.progress(.95,'正在连接联机服务…')
      try{await waitForOnline(controller.signal)}catch{
        main.setTitleTransition(undefined)
        main.leaveLocation(false)
        await setPlayMode(previous,false)
        await main.waitForMode()
        if(previous===mode)await main.enterLocation()
        main.setPaused(false)
        window.dispatchEvent(new CustomEvent('walk:toast',{detail:{text:'未能连接联机服务，已返回原模式',ms:3200}}))
        return
      }
    }
    controller.signal.throwIfAborted()
    if(remember)await setPlayMode(mode,true)
  } catch(error) {
    // A failed entry must not hide behind the film: stop it so the error card is visible.
    stopIntro()
    main?.deferArrival(false)
    if(loader){
      loader.fail(landingFailureMessage(error),()=>{sessionStorage.setItem('glol.retryMode',mode);location.reload()})
      return
    }
    main?.setTitleTransition(undefined)
    if(left){
      // 恢复落地再失败也要走到下面的 openTitle，否则玩家卡在没有角色的画面里。
      try{main?.leaveLocation(false);await setPlayMode(previous,false);await main?.waitForMode();if(previous===mode)await main?.enterLocation();stranded=false}
      catch(failure){stranded=true;captureError(failure,{stage:'mode-switch-recovery',mode,previous})}
    }
    main?.setPaused(true)
    openTitle(started)
    if(!controller.signal.aborted){
      if(isChunkLoadError(error)) void recoverFromChunkError(error, { force: true })
      else window.alert(error instanceof Error ? error.message : '无法进入模式')
    }
  } finally {
    releaseBackground()
    if(initial&&!started&&!loader)dismissBoot()
    clearInterval(timer);clearTimeout(cancelTimer);unbind.forEach(off=>off());main?.setTitleTransition(undefined);await cover?.done()
    title.idle()
    entering = false
  }
}

/** The arrival film over the live city; the new character's T2 arrival runs on its closing black (or right away when the film cannot play). */
async function playFilm(main: typeof import('./main')) {
  const result=await playIntro({arrive:()=>main.finishArrival()})
  if(result==='failed')await main.finishArrival()
}

function hud(main: typeof import('./main')) {
  // Signing out mid-game goes back to the title screen; 继续游览 then asks for a login again.
  if (!harness) onUser(user => { if (!user && !title.shown) { main.setPaused(true); openTitle(true) } })
  const box = document.createElement('div'); box.className = 'hud-me'
  // IDOK-1173：Esc / 「菜单」打开左侧菜单（切换模式 · 我的角色 · 设置），模式切换走和主界面一样的 enter()。
  registerPauseMenu({
    onPause: () => main.setPaused(true),
    onResume: () => main.setPaused(false),
    onReturnTitle: () => { main.setPaused(true); openTitle(true) },
    onSwitchMode: mode => { void enter(mode) },
  })
  const openPause = () => openPauseMenu()
  const menu = document.createElement('button'); menu.type = 'button'; menu.className = 'btn-menu'
  menu.innerHTML = '<span>菜单</span><kbd class="hud-key" aria-hidden="true">Esc</kbd>'; menu.setAttribute('aria-label', '菜单'); menu.title = '菜单（Esc）'
  menu.onclick = openPause
  const interactBtn = document.createElement('button'); interactBtn.type = 'button'; interactBtn.className = 'btn-interact-menu'
  interactBtn.innerHTML = '<span>互动</span><kbd class="hud-key" aria-hidden="true">L</kbd>'; interactBtn.setAttribute('aria-label', '快捷互动菜单'); interactBtn.title = '快捷互动菜单（L）'
  interactBtn.onclick = () => toggleInteractionMenu()
  box.append(menu, interactBtn); accountEntry(box); document.body.append(box)
  bindInteractionMenu()
  registerPageUI(box)
  // Phase 2 street HUD (IDOK-109 / IDOK-123): live game state by default, demoSource when ?hudDemo= is passed.
  const street = params.get('hud') === 'street'
  if (street) {const done=inlineBusy(menu,'载入街道界面');void Promise.all([import('./ui/street-hud'), import('./play/map')]).then(([hudModule, map]) => {
    map.setMapPalette('street')
    const source = params.has('hudDemo') ? hudModule.demoSource(params.get('hudDemo')) : hudModule.gameStateHudSource()
    hudModule.mountStreetHud(source, {
      phone: params.has('phone'),
      onApp: id => {
        if (getPlayMode() !== 'solo') return
        if (id === 'jobs') window.dispatchEvent(new CustomEvent('game:open-missions'))
        else if (id === 'wardrobe') window.dispatchEvent(new CustomEvent('game:open-wardrobe'))
        else if (id === 'garage') window.dispatchEvent(new CustomEvent('game:open-garage'))
      },
    })
  }).finally(done)}
  addEventListener('keydown', event => {
    if (
      event.code !== 'Escape' ||
      event.defaultPrevented ||
      title.shown ||
      isPauseMenuOpen() ||
      document.body.dataset.interactionMenu === '1' ||
      document.body.dataset.drinksUiOpen === '1' ||
      document.body.dataset.mifenCooking === '1' ||
      document.body.dataset.mifenDrawer === '1' ||
      document.body.dataset.mifenStoryActive === '1' ||
      document.body.dataset.layoutEditor === '1' ||
      document.body.dataset.cardsOpen === '1' ||
      document.body.dataset.youchaOpen === '1' ||
      document.body.dataset.rongdongOpen === '1' ||
      document.body.dataset.fujiaOpen === '1' ||
      // IDOK-1149：这些面板自己处理 Esc（或点 × 关闭），Esc 不能先弹出暂停菜单。
      document.querySelector('.chat-dock[data-open="1"],.gear-mask:not([hidden]),.mp-roster:not([hidden]),.st-phone:not([hidden]),.ml-editor:not([hidden])') ||
      document.querySelector('dialog[open],.about-mask:not([hidden]),.atlas:not([hidden]),.book:not([hidden]),.spot-card:not([hidden]),.photo-bar:not([hidden]),.render-pop:not([hidden]),.shop-overlay.show,.wardrobe-overlay.show,.garage-overlay.show,.drinks-order-panel:not([hidden]),.mifen-cook-panel:not([hidden]),.mifen-upgrade-drawer:not([hidden]),.mifen-econ-panel:not([hidden]),.mifen-story-dialog:not([hidden]),[data-story-dialog="1"]:not([hidden])')
    ) return
    menu.click()
  })
}

const retry=sessionStorage.getItem('glol.retryMode');sessionStorage.removeItem('glol.retryMode')
if(merrylandDirect)void import('./merryland/direct').then(m=>m.startMerrylandDirect()).catch(error=>{console.warn('Merryland direct unavailable',error);failPre('网络不稳，没能发车 · 轻点屏幕重试')})
else if(retry==='solo'||retry==='tour')void enter(retry)
else if (deepLink) void enter(linkedPlayMode(params), false)
else {
  openTitle(false)
  // Warm the engine module while the player reads the menu; the world data is already preloaded by index.html.
  const warm = () => void loadEngine().catch(()=>{})
  if ('requestIdleCallback' in window) requestIdleCallback(warm, {timeout: 2500}); else setTimeout(warm, 1200)
}
import {markSession} from './session-mark'
import {mountMarkOverlay} from './session-mark-dom'
import {registerPageUI} from './capture-page'
