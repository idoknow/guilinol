// IDOK-1128: first, so modules (and their CSS) evaluate in the same order as before the split; see the file.
import './boot/import-order'
import {tickFarProps} from './far-props'
import {mountGfxBridge} from './boot/gfx-bridge'
import {gfxPrefs,skipFrameForCap} from './look/gfx-prefs'
import {createGameLoop} from './game-loop'
import {createReplayHost} from './sim/replay-host'
import {playModules} from './play-module'
import {prepareCityAudioDuringLoad} from './city-audio'
import {inRegion,nearestPlayable} from '../../lib/play-region'
import {installGeolocation} from './geolocation'
import {instrument,record} from './telemetry'
import {trackPlayFunnel} from './play-funnel'
import {trackMissions} from './mission-telemetry'
import * as THREE from 'three'
import {captureError} from './sentry'
import {compileStateReady,isRendererContextLost,warmShaders,type WarmBudget} from './shader-warmup'
import {bytes, measureFirstWorldBytes, openingTerrain, type Manifest} from './world'
import {Stream} from './stream'
import {flightFocus} from './flight-focus'
import {flight} from './flight'
import {installAtmosphere, outerGround} from './look/atmosphere'
import {setPreset,pickSpawn,spawnPool} from './presets'
import {cancelCreatorClaim} from './mp-travel'
import {isDeepLink} from './deeplink'
import {readLastView, consumeRestore, applyLastView} from './lastview'
import {safeStore} from './lib/compat'
import {isNight as isOfficerNight} from './achievements/catalog'
import {prepareMirror, renderMirror} from './look/water'
import {isRapierOomError, isRapierWorldLockedError, readWorldStepMs} from './walk/rapier-guard'
import {skyClock} from './ui/sky'
import {installWorldClock} from './global-time'
import type {Host} from './play/host'
import {streamIndicator,type FullLoader,type Veil} from './ui/loading'
import {assertModuleExports,isChunkLoadError,loadPageChunk} from './lib/chunk-recovery'
import {phaseProgress,phaseStep} from './loading-phase'
import {finishEntry,traceMark} from './entry-trace'
import {isWeakNetwork} from './lib/network'
import {warmWorldPrecache} from './precache'
import {recoverFromChunkError} from './ui/update-check'
import {loadTiles} from './look/tiles'
import {
  isCityUpgradeEnabled,
  loadCityUpgradeTextures,
  preloadCityUpgradeIndex,
} from './city-upgrade/state'
import {flags} from './debug'
import {tapFrame} from './gear/frame-tap'
import type {RenderRangeConfig} from './render-range'
import {renderRangeControl} from './ui/render-range'
import type {FeedbackView} from '../../lib/feedback-contract'
import {getPlayMode, onPlayMode, soloServices, trafficEnabled} from './game/play-mode'
import './qixing/qixing.css'
import {loadLocalSave} from './game/save'
import * as achievements from './achievements'
import {freezeStatic} from './static-freeze'

installAtmosphere()
// The title screen (ui/home.ts) pauses the scene while it covers it: no simulation, no draws.
let paused=false
let modeReady = Promise.resolve()
export const waitForMode = () => modeReady
export let leaveLocation:(remember?:boolean)=>void=()=>{}
export let enterLocation:()=>Promise<void>=async()=>{}
/** 现在不能切换模式的原因；空串表示可以切换。 */
export let modeSwitchBlocked:()=>string=()=>''
export function setPaused(on:boolean){paused=on}
import {mountDevHud} from './ui/hud-dev'
import {armOrientationGate} from './ui/orientation'
import {countStatsFrame, mountStats} from './ui/stats'
import {createSystemFrame} from './system-times'
import {mountHotkeys} from './ui/hotkeys'
import type {TrafficDutyController} from './traffic-duty'
import {applyTrafficCommands} from './traffic/contact'
import {isDown as isKnockdownDown} from './walk/knockdown'
import {pumpPacedBuilds} from './walk/build-pacer'
import {mountChat} from './ui/chat'
import {mountGuide} from './ui/guide'
import {mountLazyMerryland,type LazyMerrylandHandle} from './merryland/entry'

export let spawnCreatedCharacter:()=>Promise<void>=async()=>{}
/** 从标题回到世界（老角色）：没走完的新手引导落定后接着走（IDOK-903）。 */
export let armNewcomer:()=>void=()=>{}
/**
 * IDOK-1076: the arrival film is shot with the game's own camera in the live city. While a rig is set it places the
 * camera every frame, and the stream, traffic/crowd and shops work around `focus` instead of the player (who waits,
 * frozen and hidden, on the T2 kerb). See intro/director.ts.
 */
export type CinemaRig={frame(dt:number):void;focus:THREE.Vector3;npc:THREE.Vector3;aerial:boolean;ahead?:THREE.Vector3}
let cinemaRig:CinemaRig|undefined
export function setCinemaRig(rig?:CinemaRig){cinemaRig=rig;cinemaHooks.set(!!rig)}
const cinemaHooks={set:(_on:boolean)=>{}}
/** Engine pieces the film needs; undefined until boot has built the scene. */
export let cinemaHost:import('./intro/director').DirectorHost|undefined
/** A new character's arrival can wait for the film: the T2 hall and the newcomer guide start when it hands over. */
let arrivalDeferred=false,pendingArrival:(()=>Promise<void>)|undefined
export function deferArrival(on:boolean){arrivalDeferred=on}
export async function finishArrival(){const run=pendingArrival;pendingArrival=undefined;arrivalDeferred=false;if(run)await run()}
let titleTransition:{signal:AbortSignal;cancel:()=>void;view?:Veil}|undefined
export function setTitleTransition(value:typeof titleTransition){titleTransition=value}
async function start(loader:FullLoader,creatorSpawn=false) {
  const entrySignal=titleTransition?.signal
  // IDOK-1128: the boot modules (./boot/*) read and write start()'s mutable state through these accessors.
  const live:BootLive={
    get walker(){return walker},set walker(next){walker=next},
    get switching(){return switching},set switching(on){switching=on},
    get paused(){return paused},get cinema(){return cinema},get cinemaRig(){return cinemaRig},
    get tour(){return tour},get solo(){return solo},get trafficTick(){return trafficTick},
    get drinks(){return drinks},set drinks(next){drinks=next},
    get merryland(){return merryland},set merryland(next){merryland=next},
    get trafficDuty(){return trafficDuty},set trafficDuty(next){trafficDuty=next},
    get bootClosed(){return bootClosed},get bootView(){return bootView},get frame(){return frame},
    get walkProgramsReady(){return walkProgramsReady},set walkProgramsReady(on){walkProgramsReady=on},
    get prepareLandingContent(){return prepareLandingContent},
    get surfaceTransitCount(){return surfaceTransitCount},set surfaceTransitCount(count){surfaceTransitCount=count},
    get previous(){return previous},set previous(now){previous=now},get first(){return first},get openingStream(){return openingStream},
  }
  mountDevHud()
  armOrientationGate()
  loadLocalSave(undefined, Date.now(), getPlayMode() === 'solo')
  const params = new URLSearchParams(location.search)
  // IDOK-643: 成就面板先挂上（解锁 toast 有宿主线程），再启动引擎钩子；verify 模式暴露测试钩子。
  achievements.mountAchievements()
  achievements.bootAchievements()
  exposeAchievementsDebug(params)
  const {crash,weakRange,reducedRange,rangeStore,initialMetrics}=initRenderRange(params)

  const hasOpening=!!document.getElementById('opening-terrain')
  const {byteStage,readManifest}=createManifestReader(params,hasOpening)
  const terrain=hasOpening
    ? await openingTerrain(byteStage(false)).catch(()=>null)
    : null
  traceMark('opening')
  const previousWorld=terrain?null:await readManifest()
  entrySignal?.throwIfAborted()
  await loader.showBeforeBlockingWork()
  await prepareCityAudioDuringLoad()
  traceMark('renderer')
  const bounds=terrain??previousWorld!
  const renderer = new THREE.WebGLRenderer({antialias:false,powerPreference:'high-performance',preserveDrawingBuffer:params.has('verify')})
  renderer.debug.checkShaderErrors = import.meta.env.DEV || params.has('debug')
  // Declare lifecycle state BEFORE binding WebGL context listeners so an early context loss
  // during presentOpening() / the opening ring never hits TDZ or deadlocks the active opening loop.
  let previous=0, first=0, frame=0, sum=0
  // IDOK-495: `playable` is read by the weak-network holds long before animate() exists, so it lives up here.
  let playable=false, bootClosed=false, bootClosedAt=0
  // While #boot is up, landings report into its 可操作 stage instead of opening a second (.ld-veil) cover.
  let bootView:Veil|undefined={
    progress(fraction,detail){phaseProgress('playable',.6*Math.min(1,Math.max(0,fraction)),1,detail??'')},
    async done(){},
  }
  const frameWaiters:(()=>void)[]=[]
  // Weak link and not yet playable (bounded to 8 s after #boot lifts so even zero-tile total outage never freezes far assets forever).
  const weakHold=()=>!playable&&!(bootClosedAt>0&&performance.now()-bootClosedAt>=8000)&&isWeakNetwork()
  const deferred:(()=>void)[]=[]
  const whenBandwidth=(run:()=>void)=>{if(weakHold())deferred.push(run);else run()}
  let walkProgramsReady=false, prepareLandingContent:(()=>Promise<void>)|undefined
  // 主画布丢上下文时主循环停摆；自带画布的副玩法（牌桌、鱼类检视）由这一帧兜底继续驱动，恢复后自动停（docs/play-modules.md）。
  let playLostFrame=0
  const keepPlayModulesAlive=(now:number)=>{playLostFrame=0;if(!glGuard.lost)return;playModules.pausedFrame(now);playLostFrame=requestAnimationFrame(keepPlayModulesAlive)}
  let iblHandle: {reset(): void} | undefined
  const contextLoss=createContextLoss(renderer,params,{
    programsLost:()=>{walkProgramsReady=false;iblHandle?.reset()},
    lostFrames:()=>{if(!playLostFrame)playLostFrame=requestAnimationFrame(keepPlayModulesAlive)},
    restoreOpening:()=>openingStream?.batches.restore(),
    resetClock:()=>{previous=0},
  })
  const {glGuard,confirmRestoredFrame,showContextLostBanner}=contextLoss
  const warmPrograms=async(root:THREE.Object3D,budget?:WarmBudget)=>{
    if(glGuard.lost)return
    try{await warmShaders(renderer,root,camera,scene,budget)}catch(error){console.warn('Shader warmup unavailable',error)}
  }
  const {camera,scene,dome,drops,clouds3d,light,gfx,drawMark,hemi,ibl}=createWorldScene(renderer,params,initialMetrics)
  iblHandle=ibl
  let post:ReturnType<typeof import('./look/post').mainPass>|undefined
  // tapFrame：录像在这里、present 之前拷帧（IDOK-383，主画布没开 preserveDrawingBuffer）。
  let cabinCruise=false
  function drawMain(){if(glGuard.lost)return;if(post)stats.shadowCasters=post.render(cinemaRig?.focus??(walker?.active?walker.position:camera.position),cabinCruise,walker?.active?(walker.vehicle==='foot'?walker.footSpeed:walker.speed):0);else renderer.render(scene,camera);drawMark();tapFrame(renderer.domElement)}
  const quickWarmBudget=(ms=900):WarmBudget=>({signal:AbortSignal.timeout(ms),progress(){}})
  let arrivalPromise:Promise<void>|undefined,arrivalModule:Promise<typeof import('./arrival-programs')>|undefined
  const loadArrival=()=>(arrivalModule??=import('./arrival-programs').then(module=>assertModuleExports<typeof import('./arrival-programs')>(module,'./arrival-programs',['arrivalPrograms'])))
  // 到达批次要按真实绘制的状态编：等显示通道（look/post）登记色调映射、再画完一帧（阴影开关、IBL 环境贴图就位）。
  // 启动时只预载模块：那时编出的程序键对不上（无色调映射、无环境贴图），行驶中公交换灯、隧道进场照样在绘制里同步链接
  const warmArrival=()=>(arrivalPromise??=loadArrival()
    .then(async ({arrivalPrograms})=>{await compileStateReady(renderer,3000);await nextFrame();return warmPrograms(arrivalPrograms(),quickWarmBudget(900))})
    .catch(error=>{console.warn('Arrival warmup unavailable',error);void recoverFromChunkError(error,{force:isChunkLoadError(error)})}))
  const [left,top,width,depth] = bounds.extent
  scene.add(freezeStatic(outerGround(bounds.extent)))
  // IDOK-105: choose the opening camera pose. The camera is NOT touched here — `flight()` below sets
  // `rotation.order = 'YXZ'` and lookAt()/rotation.set() must run after it, or three.js recomputes the
  // quaternion with the wrong order and every slot gains a roll.
  const openParams = new URLSearchParams(location.search)
  // `?slot=X` pins a specific pool frame (deterministic, for captures and shared links). It is also
  // a deep link, so it skips the title screen, but it must bypass the "deep link → fixed camera"
  // fallback below. Every other deep link keeps the deterministic camera the harnesses measure.
  const forcedSlot = openParams.get('slot')
  // `restoring` is a FeedbackView only when the player picked "回到上次离开的地方" AND a usable view
  // is stored; a stale/cleared record must fall back to pickSpawn(), not the fixed camera.
  const soloStart = getPlayMode() === 'solo'
  const opening = soloStart ? null : forcedSlot !== null
    ? spawnPool.find(slot => slot.id === forcedSlot) ?? spawnPool[0]
    : isDeepLink(openParams) ? null : consumeRestore() ? readLastView(safeStore) ?? pickSpawn() : pickSpawn()
  const hasDowntown = left<=-2304 && top<=-2560 && left+width>=1280 && top+depth>=3328
  const framing = hasDowntown ? [-2304,-2560,3584,5888] : bounds.extent
  const [viewX,viewZ,viewWidth,viewDepth] = framing
  let walker:Awaited<ReturnType<typeof import('./walk').walk>>|undefined, switching=false
  let drinks:Awaited<ReturnType<typeof import('./drinks').mountDrinksShop>>|undefined
  let merryland:LazyMerrylandHandle|undefined
  const merrylandBridge=()=>{const m=merryland;return m?{getCandidate:()=>m.getInteractCandidate(),interact:()=>m.interact()}:null}
  let trafficDuty:TrafficDutyController|undefined
  let cinema=false
  let walkModPromise:Promise<typeof import('./walk')>|undefined
  const prefetchWalk = ()=>{
    walkModPromise ??= loadPageChunk(() => import('./walk'))
      .then(mod=>{
        const checked=assertModuleExports<typeof import('./walk')>(mod,'./walk',['preloadWalk','walk'])
        void checked.preloadWalk()
        return checked
      })
      .catch(error=>{walkModPromise=undefined;void recoverFromChunkError(error,{force:isChunkLoadError(error)});throw error})
    return walkModPromise
  }
  if(soloStart||params.get('mode')==='walk'||params.has('spawn')){void preloadQuietly('prefetchWalk',prefetchWalk);void preloadQuietly('loadArrival',loadArrival)}
  const controls = flight(camera,renderer.domElement,bounds.extent,()=>getPlayMode()==='tour'&&!paused&&!walker?.active&&!switching&&!cinema)
  // Apply the opening pose here, after flight() has set rotation.order='YXZ'. lookAt()/rotation.set()
  // before that line would be recomputed in the wrong Euler order and leave a permanent roll.
  let playBounds: Pick<Manifest,'bbox'|'region'> = bounds
  function clampOpening() {
    const point=nearestPlayable(playBounds,camera.position.x,camera.position.z)
    camera.position.x=point.x
    camera.position.z=point.z
  }
  function restoreOpening(view:FeedbackView) {
    applyLastView(camera,view)
    clampOpening()
  }
  if(opening) {
    if('eye' in opening) { camera.position.set(...opening.eye); camera.lookAt(...opening.look); clampOpening() }
    else restoreOpening(opening)
  } else {
    camera.position.set(viewX+viewWidth*.55,420,viewZ+viewDepth*.62)
    camera.lookAt(viewX+viewWidth*.47,150,viewZ+viewDepth*.45)
  }
  const display=createDisplay(renderer,camera,params,gfx,contextLoss.hooks)
  const {adaptiveDprEnabled,mobilePerfProfile,isMobileLowNoMirror,dprBounds,dprController,applyDpr,viewport}=display
  const clock = skyClock(params, () => (walker?.active ? {x: walker.position.x, z: walker.position.z} : null))
  // IDOK-502: start the全服 clock calibration early so the opening frame is already on world time.
  installWorldClock(params)
  if(!soloStart)setPreset(camera,params.get('cam')??params.get('spawn'),bounds.bbox)
  const flightAhead=new THREE.Vector3()
  const stats = {firstMs:0,readyMs:0,openingRingMs:0,firstWorldBytes:0,ms:0,calls:0,shadowCasters:0,frame:0,loaded:0,pending:0,visited:0,failures:0,
    geometries:0,textures:0,dpr:display.currentDpr}
  function markFirstFrame(){
    traceMark('firstFrame')
    void import('./look/post')
      .then(module=>{post=assertModuleExports<typeof import('./look/post')>(module,'./look/post',['mainPass']).mainPass(renderer,scene,camera,light,gfx)})
      .catch(error=>{console.warn('Graphics effects unavailable',error);void recoverFromChunkError(error,{force:isChunkLoadError(error)})})
    first=performance.now()
    stats.firstMs=first
    measureFirstWorldBytes(first,total=>{stats.firstWorldBytes=total})
  }
  // IDOK-495: #boot lifts only once the landing is done, the scene loop runs and has drawn a frame — never early.
  let openingStream:Stream|undefined
  const landmarkBoot=createLandmarkBoot({scene,renderer,camera,entrySignal,weakHold,live})
  const {stop:stopLandmarkWatch,reportLandmarks,loadScenery,ensureLandmarks,supportsNear,syncLandmarkWatch,primeLanding}=landmarkBoot
  entrySignal?.addEventListener('abort',()=>stopLandmarkWatch(),{once:true})
  function tryMarkPlayable(now=performance.now()){
    if(playable || !first || paused || switching || !bootClosed)return
    const activeStream=openingStream
    if(!activeStream)return
    if(deferred.length && bootClosedAt>0 && now-bootClosedAt>=8000){
      for(const run of deferred.splice(0))run()
    }
    if(activeStream.loaded.size>0){
      const onGround=Boolean(walker?.active)
      const p=onGround?walker!.position:camera.position
      const supportsReady=!onGround||supportsNear(p.x,p.z).every(entry=>activeStream.landmarks.has(entry)||activeStream.collisionLandmarks.has(entry))
      const settled=(activeStream.isInnerReady(p,false)&&supportsReady)||(bootClosedAt>0&&now-bootClosedAt>=8000)
      if(settled){
        playable=true;phaseStep('playable')
        for(const run of deferred.splice(0))run()
        warmWorldPrecache()
        if(!arrivalPromise)window.setTimeout(()=>void warmArrival(),2000)
      }
    }
  }
  let finishing:Promise<void>|undefined
  function finishLoading(){
    return finishing??=(async()=>{
      if(walker?.active||soloStart||creatorSpawn){
        phaseProgress('playable',.9,1,'')
        await warmArrival()
      }
      stopLandmarkWatch()
      bootView=undefined
      bootClosed=true
      bootClosedAt=performance.now()
      tryMarkPlayable(bootClosedAt)
      await loader.finish()
      stats.readyMs=performance.now()
    })()
  }
  // Resolves after the next animate() frame; the timeout keeps a lost GL context from holding the boot forever.
  const nextFrame=(timeout=1200)=>new Promise<void>(resolve=>{
    const timer=window.setTimeout(resolve,timeout)
    frameWaiters.push(()=>{clearTimeout(timer);resolve()})
  })
  const {advanceWeather,presentAtmosphere}=createAtmosphere({clock,light,hemi,renderer,clouds3d,camera,dome,drops,ibl})

  const presentOpening=createOpeningLoop({renderer,camera,live,contextLoss,viewport,controls,markFirstFrame,advanceWeather,presentAtmosphere,drawMain})
  if(terrain){scene.add(terrain.mesh);await presentOpening()}
  // IDOK-495: the opening loop keeps drawing (under #boot) until the first ring and the scenery are both in. Any failure
  // on the way stops it and frees the opening terrain, as the old loadFullScene().finally() did.
  let openingLive=true
  const endOpening=()=>{if(!openingLive)return;openingLive=false;glGuard.setLoop(null);terrain?.dispose()}
  const guarded=<T,>(work:Promise<T>)=>work.catch((error:unknown)=>{stopLandmarkWatch();endOpening();throw error})
  const checkpoint=()=>{if(entrySignal?.aborted){stopLandmarkWatch();endOpening();entrySignal.throwIfAborted()}}
  function ringProgress(done:number,total:number){phaseProgress('chunk',total?done:1,total||1,`街区 ${done} / ${total}`)}
  const [manifest]=await guarded(Promise.all([
    previousWorld?Promise.resolve(previousWorld):readManifest(),
    preloadCityUpgradeIndex(),
  ]))
  playBounds=manifest
  if(params.has('worldDraft'))showDraftMarks(scene,(manifest as {marks?:Parameters<typeof showDraftMarks>[1]}).marks)
  clampOpening()
  checkpoint()
  reportLandmarks()
  const walkStart=!soloStart&&!creatorSpawn&&!params.get('view')&&(params.get('mode')==='walk'||params.has('spawn'))
  // Stream the first ring where the player will stand, not around the suburb camera pose: the landing then finds its
  // tiles in place and nothing is fetched twice. The camera pose itself is untouched (tour framing, title dive).
  const landing=plannedLanding({creatorSpawn,soloStart,walkStart,params,openParams})
  const openingFocus=landing?new THREE.Vector3(landing.x,camera.position.y,landing.z):camera.position
  // With the opening terrain on screen, overview + peaks download alongside the ring. Without it the overview is the
  // ground everything stands on: it comes first, and the first frame is drawn before the first .glc request.
  const scenery=loadScenery(manifest);void scenery.catch(()=>{})
  if(!terrain){const early=await guarded(scenery);scene.add(early.base.mesh,early.peaks);checkpoint()}
  const stream=new Stream(scene,manifest,terrain??(await scenery).base,rangeStore,camera)
  openingStream=stream
  stream.holdBackground=weakHold
  const transit=createTransit({scene,camera,params,stream,live,walkTo:(...args)=>walkTo(...args),host:()=>host,cinema:setCinemaRig,xxg:()=>xxg,szj:()=>szj,aptHall:()=>aptHall,hospital:()=>hospital})
  const {heli,carpool,cityBus,newcomer,taxiRide}=transit
  if(!terrain){await guarded(presentOpening());checkpoint()}
  const output = document.querySelector('output')!
  landmarkBoot.attach(manifest,stream,landing)
  syncLandmarkWatch()
  traceMark('ring')
  await guarded(stream.loadOpeningRing(openingFocus,ringProgress))
  traceMark('scenery')
  stats.openingRingMs=performance.now()
  checkpoint()
  const {base,peaks}=await guarded(scenery)
  endOpening()
  if(terrain){scene.add(base.mesh,peaks);stream.setTerrainLayer(base)}
  let grassTick:ReturnType<typeof lawnGrass>|undefined,floraTick:ReturnType<typeof floraRenderer>|undefined,floraBake:ReturnType<typeof bakedFlora>|undefined
  const coarsePointer=matchMedia('(pointer:coarse)').matches
  checkpoint()
  stream.onPendingChange=streamIndicator(()=>stream.pending.size+(stream.updateLandmarks?.pendingCount()??0))
  let surfaceTransitCount=0
  let exitIndoorForSurface: () => { x: number; z: number; yaw: number } | null = () => null
  const {loadWalker,walkTo,landSolo,takeFlight,toggle}=createTravel({scene,camera,renderer,manifest,stream,peaks,params,openParams,live,transit,prefetchWalk,warmPrograms,primeLanding,
    exitIndoorForSurface:()=>exitIndoorForSurface(),transition:()=>titleTransition,showToast:(text,ms)=>showToast(text,ms),showMode:()=>showMode()})
  const {showMode,showToast,flushBootToasts}=mountModeUi({live,hooks:contextLoss.hooks,prefetchWalk,toggle,crash,reducedRange,weakRange})
  // IDOK-221: 按键卡 + 玩法指南 + 首次进城的新手引导（测试和分享/反馈链接不自动弹引导，?tour 强制）。
  mountGuide({autoTour:params.has('tour')||!(params.has('verify')||params.has('view')||params.has('debug'))})
  mountUnstuck({live,walkTo,showToast,exitIndoorForSurface:()=>exitIndoorForSurface(),xxg:()=>xxg,szj:()=>szj,aptHall:()=>aptHall,hospital:()=>hospital})
  const sampleMissionGroundY=missionGroundSampler(manifest,stream)
  let tour:Awaited<ReturnType<typeof import('./play').play>>|undefined
  let solo: Awaited<ReturnType<typeof import('./game/solo-layer').mountSoloLayer>> | undefined
  async function syncSolo() {
    solo?.dispose()
    solo = undefined
    const services = soloServices()
    if (services) {
      const mounted = await services.mountSoloLayer({
        scene, camera, sampleMissionGroundY, walker: () => walker, tour: () => tour, paused: () => paused,
      })
      if (soloServices() === services) solo = mounted
      else mounted.dispose()
    }
  }
  const tourCamera=camera.clone()
  modeSwitchBlocked=()=>heli.active?'直升机飞行中无法切换模式，请先下机':''
  addEventListener('glol:title-open',()=>{newcomer.abort();cancelCreatorClaim()})
  armNewcomer=()=>newcomer.arm()
  leaveLocation=(remember=true)=>{
    // IDOK-1075: switching mode ends the newcomer guide and its music.
    newcomer.abort();cancelCreatorClaim()
    if(remember&&getPlayMode()==='tour')tourCamera.copy(camera)
    cityBus.abort()
    taxiRide.abort()
    exitIndoorForSurface()
    if(walker?.active)walker.leave()
  }
  enterLocation=async()=>{newcomer.arm();if(getPlayMode()==='solo')await landSolo();else {camera.position.copy(tourCamera.position);camera.quaternion.copy(tourCamera.quaternion);camera.fov=tourCamera.fov;camera.updateProjectionMatrix()}}
  onPlayMode(()=>{
    modeReady=(async()=>{
      await enterLocation()
      await syncSolo()
      showMode()
    })()
  })
  await syncSolo()
  const renderUi = renderRangeControl({
    gfx,
    initial:rangeStore.getConfig(),
    onPreview:(next:RenderRangeConfig)=>{stream.setRenderRange(next,{persist:false,source:next.source})},
    onCommit:(next:RenderRangeConfig)=>{stream.setRenderRange(next.radius,{persist:true});return rangeStore.getConfig()},
    onReset:()=>stream.resetRenderRange(),
    getStats:(rangeRadius)=>{
      const focus = walker?.destination??(walker?.active?walker.position:camera.position)
      let targetCount = 0
      for(const tile of manifest.chunks) if(Math.hypot(tile.x+128-focus.x,tile.z+128-focus.z)<=rangeRadius) targetCount++
      return {target:targetCount,loaded:stream.loaded.size}
    },
  })
  rangeStore.subscribe(nextCfg=>{renderUi.setConfig(nextCfg)})
  window.addEventListener('glol:open-render-range',()=>renderUi.open())
  // IDOK-1173：设置页「画质」各项落到运行中的系统。
  mountGfxBridge({gfx,clouds3d,stream,pinned:{tier:['low','mid','high'].includes(params.get('gfx')??''),radius:rangeStore.getConfig().source==='url'}})
  // IDOK-178：帧率/网速/在线人数读数与设置热键（都靠 localStorage 记住上次选择）。
  mountStats()
  mountHotkeys()
  const {mifen,qixingPark}=mountVenues({scene,camera,clock,params,manifest,stream,live,transit,walkTo,showToast,sampleMissionGroundY,xxg:()=>xxg,szj:()=>szj,aptHall:()=>aptHall,hospital:()=>hospital})
  const duty=mountDutyWiring({scene,camera,renderer,live,sampleMissionGroundY,view:display,walkTo,showToast})
  const {dutyOfficers,dutyTraffic,shizijieSignals,walkerFootPos}=duty
  // 新手带玩「桂林第一天」（docs/newbie-tour.md）：懒加载，联机模式下挂 gameplay 段推进。
  let newbie:import('./newbie/tour').NewbieTour|undefined
  void import('./newbie/tour').then(m=>{newbie=m.mountNewbieTour({
    footPos:()=>walker?.active&&walker.vehicle==='foot'?{x:walker.position.x,z:walker.position.z}:null,
    vehicle:()=>walker?.active?walker.vehicle:null,
    mapOpen:()=>!!tour?.map?.active,
    droneFlying:()=>!!tour?.dronePose?.active,
    hour:()=>clock.hour,
    setNav:t=>{if(!tour)return;tour.nav.set(t,{source:'map'});tour.map?.setNavTarget(t,false)},
    navTarget:()=>tour?.nav.target??null,
    // 到场短片（newbie/film.ts）：借入场 CG 的 cinemaRig 接管相机，分块与人车随镜头走
    film:()=>{const h=cinemaHost,w=walker;if(!h||!w?.active)return null
      return{camera:h.camera,canvas:h.renderer.domElement,setRig:setCinemaRig,groundAt:(x,z)=>h.stream.groundAt(x,z)??null,
        player:()=>w.active&&w.vehicle==='foot'?w.position:null,blocked:(a,b)=>w.sightBlocked(a[0],a[1],a[2],b[0],b[1],b[2])}},
  })}).catch(err=>console.warn('[newbie-tour]',err))
  let officersOffDuty=false
  const indoor=mountIndoor({renderer,camera,scene,params,live})
  const {xxg,szj,aptHall,hospital,leaveIndoorIfMoved}=indoor
  // IDOK-644：笑满天旅游专线。DEV / verify：`?merryland=1|park` 直达园区、`?merryland=bus` 彩排；线上仅走站台。
  const merrylandParam = params.get('merryland')
  const merrylandDebug = import.meta.env.DEV || params.has('verify')
  const merrylandAutostart =
    merrylandParam === '1' || merrylandParam === 'park' ? (merrylandDebug ? 'park' : 'stop')
      : merrylandParam === 'bus' ? (merrylandDebug ? 'rehearsal' : 'stop')
        : merrylandParam === 'stop' ? 'stop'
          : null
  const isOnDuty = () => Boolean(trafficDuty && trafficDuty.getSnapshot().phase !== 'idle')
  merryland = mountLazyMerryland({
    renderer,
    worldScene: scene,
    worldCamera: camera,
    getWalker: () => {
      if (!walker?.active) return null
      const fp = walker.footPosition
      return { position: { x: fp.x, y: fp.y, z: fp.z }, yaw: walker.yaw, pitch: walker.pitch, onFoot: walker.vehicle === 'foot' }
    },
    groundAt: (x: number, z: number) => stream.groundAt(x, z),
    walkTo: (x: number, z: number, yaw: number, name: string) => walkTo(x, z, yaw, 'merryland', name),
    isWorldReady: () =>
      !switching && !!walker?.active && !heli.active && !cityBus.active && !taxiRide.active && !carpool.active &&
      !document.body.hasAttribute('data-home') && !isOnDuty() &&
      !xxg.isIndoor() && !szj.isIndoor() && !aptHall.isIndoor() && !hospital.isIndoor(),
    canTravel: () => getPlayMode() === 'tour' && !isOnDuty(),
    travelBlockedHint: () => (isOnDuty() ? '执勤中无法离开执勤区' : '单人模式请步行或骑车前往中心广场北沿站台'),
    suspendWorld: () => {
      walker?.hold(true, 'indoor')
      walker?.showFigure(false)
    },
    resumeWorldAt: async (pt: { x: number; z: number; yaw: number; footY?: number }) => {
      if (!walker?.active) return walkTo(pt.x, pt.z, pt.yaw, 'merryland-exit')
      const footY = pt.footY ?? stream.groundAt(pt.x, pt.z)
      if (footY !== undefined && Number.isFinite(footY) && walker.resumeAt(pt.x, footY, pt.z, pt.yaw)) return true
      walker.hold(false, 'indoor')
      walker.showFigure(true)
      return walker.enter(pt.x, pt.z, pt.yaw, 'merryland-exit', false)
    },
    setObstacles: (id, boxes, origin, rotationY) => walker?.setObstacleBoxes(id, boxes, origin, rotationY),
    removeObstacles: id => walker?.removeObstacleVolume(id),
    toast: (text: string, ms?: number) => showToast(text, ms),
    bodyFlag: 'merrylandActive',
  }, { autostart: merrylandAutostart, debug: merrylandDebug })
  walker?.setMerrylandBridge?.(merrylandBridge())
  // IDOK-950: the 120 ambulance brings a player whose 气血 hit 0 to the hospital and wakes them in the resus room.
  const rescue=createAmbulanceRescue({
    scene,camera,
    walkerPosition:()=>(walker?.active&&walker.vehicle==='foot'?walker.position:null),
    ground:(x,z,hintY)=>walker?.supportAt(x,z,hintY)?.y??stream.groundAt(x,z)??hintY,
    surfaceAt:(x,z)=>stream.surfaceAt(x,z),
    travel:(x,z,yaw,name)=>walkTo(x,z,yaw,'hospital',name),
    enterHospital:()=>hospital.enter('revive'),
    preloadHospital:()=>hospital.preload(),
    blocked:()=>switching||paused||heli.active||cityBus.active||taxiRide.active||carpool.active||xxg.isIndoor()||szj.isIndoor()||aptHall.isIndoor()||hospital.isIndoor()||!!merryland?.isActive(),
  })
  exitIndoorForSurface=indoor.exitIndoorForSurface
  prepareLandingContent=async()=>{
    mifen.step(0)
    const probe=mifen.getProbe() as ReturnType<typeof mifen.getProbe>&{ensureLoaded?:()=>Promise<unknown>}
    if(probe.ensureLoaded&&probe.getState().playerDistance<140){
      await probe.ensureLoaded().catch(error=>console.warn('Landing content unavailable',error))
    }
  }
  mountChat()
  const cityUpgrade=mountCityUpgrade({scene,camera,renderer,stream,gfx,whenBandwidth,mobilePerfProfile,isMobileLowNoMirror})
  const {syncCityUpgradeProps}=cityUpgrade
  const publishViewer=createViewer({scene,camera,renderer,params,manifest,stream,peaks,clock,gfx,rangeStore,stats,live,transit,contextLoss,display,duty,cityUpgrade,mifen,qixingPark,xxg,szj,aptHall,hospital,rescue,
    walkTo,loadWalker,takeFlight,restoreOpening,draw,animate,staticAudit:()=>staticAudit,post:()=>post,host:()=>host,ambience:()=>ambience})
  let staticAudit:ReturnType<typeof import('./verify-static').staticVerifier>|undefined
  const faultParam = contextLoss.faultAllowed ? params.get('fault') : null
  const faultNoRestore = contextLoss.faultAllowed && params.has('noRestore')
  let faultWebglTriggered = false
  // Outermost frame boundary guard: a WebGL context can drop mid-frame before the async
  // webglcontextlost event fires (especially WebKit shaderSource). Discard the frame and
  // reset the render target iff context is lost; otherwise rethrow untouched.
  // IDOK-989: setPixelRatio resizes the canvas and clears its buffer. Applying it after this frame's draw
  // presented a blank canvas (black flash), so the adaptive DPR change waits for the next draw instead.
  let pendingDpr:number|null=null
  function draw(){
    if(glGuard.lost||isRendererContextLost(renderer))return
    if(pendingDpr!==null){const next=pendingDpr;pendingDpr=null;applyDpr(next)}
    try{
      if(xxg.render()||szj.render()||aptHall.render()||hospital.render()||merryland?.render()){confirmRestoredFrame();return}
      if(walker?.renderFittingStage?.(renderer)){drawMark();tapFrame(renderer.domElement);confirmRestoredFrame();return}
      renderer.info.reset()
      base.update(camera,heli.phase==='cruise')
      const metrics=stream.metrics
      const ground=!!walker?.active && !cinema
      const skipMirror=flags.noMirror||frame<2||!gfxPrefs().reflections
      const mirror=prepareMirror(camera,skipMirror,ground?walker?.waterSightBlocked:undefined)
      landmarkBoot.cullLandmarks?.update(stream.landmarks.values(),camera,mirror,metrics.cullHorizon)
      peaks.update(camera,mirror,metrics,!stream.isInnerBusy())
      if(Number.isFinite(mirror))landmarkBoot.cullLandmarks?.pass(true)
      // Reuse the last reflection while tiles are still streaming: pending work is exactly when the
      // mirror costs the most, and a frame-old reflection is invisible under the ripple distortion.
      renderMirror(renderer,scene,camera,mirror,ground||(!cinema&&clock.weather==='clear'),ground)
      landmarkBoot.cullLandmarks?.pass(false)
      drawMain()
      confirmRestoredFrame()
    }catch(error){
      if(glGuard.lost||isRendererContextLost(renderer)){
        try{renderer.setRenderTarget(null)}catch{/**/}
        return
      }
      throw error
    }
  }
  // Timed camera moves from play modules (summit flight), run by the camera system below.
  let cameraShot:{step:(dt:number)=>boolean;cancel?:()=>void}|undefined
  const host:Host={scene,camera,renderer,manifest,stream,peaks,clock,walker:()=>walker,walkTo,draw,refreshMode:showMode,
    captureView:async()=>(await import('./play/feedback-view')).capture(host),
    lastView:async()=>(await import('./play/feedback-view')).currentView(host,'saved'),
    setView:async(view)=>(await import('./play/feedback-view')).setView(host,view),
    fly:takeFlight,get cinema(){return cinema},set cinema(on){cinema=on},
    cameraShot(step,cancel){const prev=cameraShot;cameraShot={step,cancel};prev?.cancel?.()}}
  cinemaHooks.set=on=>{cinema=on}
  cinemaHost={scene,camera,renderer,stream,clock,manifest,walker:()=>walker,
    ready:(x,z)=>stream.isInnerReady(new THREE.Vector3(x,stream.groundAt(x,z)??0,z)),
    traffic:(sample?:number)=>trafficTick?.stats(sample),
    paused:()=>paused||glGuard.lost}
  const persistView=installPersistence({openParams,host,hooks:contextLoss.hooks})
  const telemetryState=()=>{
    const mode=tour?.map?.active?'map':paused?'menu':walker?.active?(walker.vehicle==='foot'?'walk':'drive'):'fly'
    const position=walker && (mode==='walk'||mode==='drive')?walker.position:camera.position
    return {mode,x:position.x,z:position.z,chunks:stream.loaded.size}
  }
  const sampleFrame=instrument(renderer,telemetryState)
  trackPlayFunnel(record,telemetryState)
  trackMissions(record)
  const geoTick=installGeolocation({
    ready:()=>!!walker?.active&&!walker.geoHeld&&walker.vehicle==='foot'&&!walker.shop.isOpen()&&!switching&&!cinema&&!paused&&!tour?.map?.active,
    inside:point=>inRegion(manifest,point.x,point.z),position:()=>walker!.position,
    land:(point,yaw,signal)=>walkTo(point.x,point.z,yaw??walker!.yaw,'geolocation','我的位置',signal),
    drive:(x,z)=>walker!.drive(x,z,false),release:()=>walker?.releaseDrive(),face:yaw=>walker?.face(yaw),
  })
  let trafficTick:Awaited<ReturnType<typeof import('./traffic').traffic>>|undefined
  let trafficRequested=false
  const profiling=params.has('verify')&&params.has('frameProfile')
  let uploads=0
  if(profiling){
    const memory=renderer.info.memory
    let resident=memory.geometries
    Object.defineProperty(memory,'geometries',{get:()=>resident,set:(count:number)=>{
      uploads+=Math.max(0,count-resident);resident=count
    }})
  }
  const trafficOverride=params.get('traffic')
  const ambience=mountAmbience({scene,camera,params,manifest,stream,live,transit,xxg,szj,aptHall,hospital,mifen,gfx,mobilePerfProfile})
  const {flagTick,screenTick}=ambience
  // IDOK-715 F-Y：物理 trap 从 walker.tick() 抛出后，three 的 rAF 循环是「先回调、再订阅下一帧」，
  // 异常逃出去就再也不会订阅 → 画面永久停住、没有提示。这里只拦 Rapier 两类错误，其它照旧抛出。
  let physicsTrapReported = false
  function safeWalkerTick(run:()=>void){
    if(!walkerEnabled) return
    if(physicsTrapReported) return
    try{ run() }
    catch(error){
      if(!isRapierOomError(error) && !isRapierWorldLockedError(error)) throw error
      physicsTrapReported = true
      captureError(error, {subsystem:'walker-loop', step:'tick', dpr:devicePixelRatio})
      showContextLostBanner('物理引擎异常，画面可能不再更新，请刷新页面')
      console.error('[physics] tick trapped; frame loop kept alive', error)

    }
  }

  let walkerEnabled=false,stepMsBefore=0,trafficFrame=false,showTraffic=false,outdoorFrame=false
  const trafficBlocker=()=>walker?.active&&walker.vehicle!=='foot'?walker.roadBlocker:taxiRide.blocker
  let cameraSolve:(()=>void)|undefined
  function presentWalkerCamera(solve:()=>void){
    cameraSolve=cinemaRig?undefined:solve
    try{gameLoop.presentCameraBeforeReaders()}finally{cameraSolve=undefined}
  }
  let frameNow=0
  const gameLoop=createGameLoop({
    // Keyboard, touch stick and vehicle pad, sampled once per frame before the player reads them.
    input:{beginFrame(){safeWalkerTick(()=>walker!.frame.input())}},
    player:{
      beginFrame(dt,alpha,steps){stepMsBefore=readWorldStepMs();safeWalkerTick(()=>walker!.frame.begin(dt,alpha,steps,presentWalkerCamera))},
      fixedUpdate(){safeWalkerTick(()=>walker!.frame.control())},
      update(dt){
        safeWalkerTick(()=>walker!.frame.present())
        // Free flight and a walker whose tick returned early present here, before helicopter, bus, taxi and carpool may take over the camera.
        gameLoop.presentCameraBeforeReaders()
        if(!switching&&outdoorFrame){heli.tick(dt);cityBus.tick(dt);taxiRide.tick(dt);carpool.tick(dt)}
        cabinCruise=heli.first&&heli.phase==='cruise'
      },
    },
    physics:{fixedUpdate(){safeWalkerTick(()=>walker!.frame.physics())}},
    traffic:{
      fixedUpdate(){applyTrafficCommands();if(trafficFrame&&showTraffic)trafficTick?.fixedUpdate(cinemaRig?undefined:trafficBlocker(),cinemaRig?.npc??(walker?.active?walker.position:undefined))},
      update(dt,alpha){
        if(trafficFrame)trafficTick?.update(dt,alpha,cinemaRig?.npc??(walker?.active?walker.position:undefined),cinemaRig?undefined:trafficBlocker(),showTraffic)
        if(!outdoorFrame)return
        const stepDt=Math.min(.1,dt)
        // Duty traffic reads the duty mission's state from the previous frame; the mission itself steps in gameplay.
        dutyTraffic.step(stepDt,walkerFootPos(),{
          officerActive:trafficDuty?.getSnapshot().phase==='active',
          officerYaw:walker?.yaw??0,
          officerRunning:Boolean(walker?.active&&walker.vehicle==='foot'&&(walker.footSpeed??0)>4.6),
          vehiclePos:walker?.active&&walker.vehicle!=='foot'?(walkerFootPos()??undefined):undefined,
        })
        shizijieSignals.update(cinemaRig?.npc??(walker?.active?walker.position:camera.position),stepDt)
      },
    },
    gameplay:{
      // 已进入的副玩法模块（docs/play-modules.md）随 gameplay 推进。
      fixedUpdate(dt){playModules.system.fixedUpdate!(dt)},
      update(dt,alpha,steps){
      playModules.system.update!(dt,alpha,steps)
      const stepDt=Math.min(.1,dt)
      newcomer.tick(dt)
      newbie?.tick(dt)
      // IDOK-949: 天黑交警下班，本次会话不再出现；在岗的按交差规则自动结算一次。
      // 组的显隐归 far-props 按距离管，所以只藏警员本身（officerRoot）。
      if(!officersOffDuty&&isOfficerNight(clock.hour)){
        officersOffDuty=true
        for(const officer of Object.values(dutyOfficers.officers))officer.officerRoot.visible=false
        trafficDuty?.sunset()
      }
      // IDOK-643: 成就引擎每帧喂一次 —— 步行/飞行坐标、时辰天气、摔倒状态、无人机/直升机身姿。
      const achWalker=walker,achPos=achWalker?.active?achWalker.position:camera.position
      achievements.tick({
        dt:stepDt,
        x:achPos.x,z:achPos.z,
        vehicle:achWalker?.vehicle??'foot',
        hour:clock.hour,
        weather:clock.weather,
        drone:tour?.dronePose??null,
        heli:heli.flying?{...heli.position,active:true}:null,
        bikeDown:isKnockdownDown(),
        landed:!!achWalker?.active,
      })
      if(outdoorFrame){
        tour?.tick(dt)
        solo?.step(stepDt)
        mifen.step(stepDt)
        qixingPark.step(stepDt)
        drinks?.step(stepDt)
        trafficDuty?.step(stepDt)
      }
      const inMerryland=!!merryland?.isActive()
      if(!switching&&surfaceTransitCount===0){
        if(!szj.isIndoor()&&!aptHall.isIndoor()&&!hospital.isIndoor()&&!inMerryland)xxg.step(stepDt)
        if(!xxg.isIndoor()&&!aptHall.isIndoor()&&!hospital.isIndoor()&&!inMerryland)szj.step(stepDt)
        if(!xxg.isIndoor()&&!szj.isIndoor()&&!hospital.isIndoor()&&!inMerryland)aptHall.step(stepDt)
        if(!xxg.isIndoor()&&!szj.isIndoor()&&!aptHall.isIndoor()&&!inMerryland)hospital.step(stepDt)
      }
      if(!xxg.isIndoor()&&!szj.isIndoor()&&!aptHall.isIndoor()&&!hospital.isIndoor())merryland?.step(stepDt)
      rescue.tick(stepDt)
      persistView?.()
    }},
    npc:{update(dt){
      pumpPacedBuilds()
      if(trafficFrame)trafficTick?.presentNpcs(dt)
      if(outdoorFrame)dutyOfficers.update(Math.min(.1,dt))
    }},
    camera:{update(dt){if(cinemaRig)cinemaRig.frame(dt);else if(cameraShot){const shot=cameraShot;if(!shot.step(dt)&&cameraShot===shot)cameraShot=undefined}else if(cameraSolve)cameraSolve();else if(outdoorFrame&&!switching&&!walker?.active){controls(dt);clampOpening()}}},
    stream:{update(){
      if(!frame||switching||!outdoorFrame)return
      const target=cinemaRig?.focus??heli.lookAhead??cityBus.lookAhead??walker?.destination??(walker?.active?walker.position:camera.position)
      let ahead:THREE.Vector3|undefined
      if(cinemaRig){
        ahead=cinemaRig.ahead
      }else if(target===camera.position){
        ahead=flightFocus(camera,stream.groundAt(camera.position.x,camera.position.z),stream.radius,flightAhead)
      }else if(walker?.active&&walker.vehicle!=='foot'){
        const vel=walker.velocityXZ
        const speed=Math.hypot(vel.x,vel.z)
        if(speed>4){
          const lead=Math.min(160,speed*4.5)
          flightAhead.set(target.x+(vel.x/speed)*lead,target.y,target.z+(vel.z/speed)*lead)
          ahead=flightAhead
        }
      }
      const aerial=cinemaRig?cinemaRig.aerial:heli.phase==='cruise'
      stream.tick(target,aerial,ahead)
      if(frame>=2) syncCityUpgradeProps()
      stream.updateLandmarks?.(target,undefined,aerial,ahead)
      if(!walkModPromise && !stream.pending.size && camera.position.y<260) void prefetchWalk()
    }},
    env:{
      beginFrame(dt){
        gfx.frame(dt*1000)
        advanceWeather(dt*1000)
      },
      update(dt){
        flagTick(dt);screenTick()
        const showGrass=outdoorFrame&&gfx.quality!=='low'
        if(stats.readyMs&&showGrass)grassTick??=lawnGrass(scene,manifest.chunks)
        grassTick?.(walker?.active?walker.position:camera.position,frameNow/1000,showGrass)
        // IDOK-1228 roadside shrubs part around the walker or rider; a car never parts them.
        floraTick??=floraRenderer(scene,{mobile:coarsePointer})
        if(stats.readyMs){floraBake??=bakedFlora(manifest.chunks);floraBake(camera.position.x,camera.position.z)}
        const floraPush=!walker?.active?0:walker.vehicle==='foot'?.8:walker.vehicle==='car'||walker.vehicle==='boat'?0:1.05
        floraTick(walker?.active?walker.footPosition:camera.position,camera.position,dt,outdoorFrame,gfx.quality==='low'?60:coarsePointer?80:110,floraPush)
        presentAtmosphere(frameNow,dt*1000)
        ambience.ambient?.step(Math.min(.1,dt))
        tickFarProps(camera.position)
      },
    },
    render:{update(){replayHost.render(draw)}},
    ui:{update(dt){
      sum+=dt*1000
      if(sum>=400||frame===0){
        // 帧率由底部读数条 .hud-stat--fps（ui/stats.ts）显示，这里只写渲染调用 / 分块 / 字节，免得两处 FPS 重复
        output.value=`${renderer.info.render.calls} calls · ${stream.loaded.size} 块 · ${bytes.toLocaleString()} B`
        renderUi.refreshStats()
        sum=0
      }
    }},
  })
  const systemFrame=createSystemFrame()
  // IDOK-936: rolling input recording, and ?replay=<file> playback (docs/replay.md).
  const replayHost=createReplayHost({params,canvas:renderer.domElement,camera,walker:()=>walker,walkTo:(x,z,yaw,reason)=>walkTo(x,z,yaw,reason),
    sky:clock as {hour:number;weather:string},traffic:()=>trafficTick?.replay,trafficExpected:()=>trafficEnabled(getPlayMode(),trafficOverride),
    innerReady:at=>stream.isInnerReady(at),settled:()=>!stream.pending.size&&!(stream.updateLandmarks?.pendingCount()??0),
    streamKey:()=>`${[...stream.loaded.keys()].map(tile=>tile.file).sort().join(',')}|${[...stream.collisionLandmarks.keys()].map(entry=>entry.id).sort().join(',')}`,loop:gameLoop,build:()=>typeof __BUILD_SHA__==='string'?__BUILD_SHA__:'',
    world:()=>(manifest as {source_world?:{tag?:string}}).source_world?.tag??''})
  const systemPerf=createSystemPerf({params,gameLoop,systemFrame})

  playModules.configure({memory:()=>({geometries:renderer.info.memory.geometries,textures:renderer.info.memory.textures,heapBytes:(performance as Performance&{memory?:{usedJSHeapSize:number}}).memory?.usedJSHeapSize})})
  let frameErrorReported=false
  const verifyRun=params.has('verify')
  function animate(now:number){
    try{
      animateFrame(now)
    }catch(error){
      if(params.has('verify'))throw error
      if(!frameErrorReported){
        frameErrorReported=true
        captureError(error,{subsystem:'main-loop',frame,dpr:devicePixelRatio})
        console.error('[main] uncaught frame error; loop kept alive',error)
      }
    }
  }
  function animateFrame(now:number){
    if(glGuard.lost)return
    // IDOK-1173：帧率上限，跳过的帧什么都不做（下一帧的 dt 会把这段时间算进去）。
    if(skipFrameForCap(now,verifyRun))return
    const start=performance.now()
    countStatsFrame()
    geoTick()
    // Resizing clears the canvas, so a resized frame still renders while paused.
    const resized=viewport.sync()
    if(getPlayMode()==='solo'&&!walker?.active){playModules.pausedFrame(now);if(cityBus.active)cityBus.abort();taxiRide.abort();if(contextLoss.awaitingRestoredFrame)draw();return}
    // 牌局面板、桌游馆盖住整座城时不画城，GPU 留给 3D 牌桌 / 棋盘。
    // IDOK-852：大地图不再盖住全屏，四周露着城、开着也能走，所以地图打开时照常画、照常跑。
    if((paused||document.body.dataset.cardsOpen==='1'||document.body.dataset.fujiaOpen==='1'||document.body.dataset.youchaOpen==='1'||document.body.dataset.rongdongOpen==='1')&&frame>2){
      previous=0
      if(!resized){playModules.pausedFrame(now);if(contextLoss.awaitingRestoredFrame)draw();return}
    }
    if(!previous&&!replayHost.replaying)gameLoop.reset()
    const elapsed = previous?now-previous:0;previous=now
    const frameDt=replayHost.frame(elapsed)
    if(frameDt===null){replayHost.render(draw);return}
    frameNow=now
    leaveIndoorIfMoved()
    const anyIndoor=xxg.isIndoor()||szj.isIndoor()||aptHall.isIndoor()||hospital.isIndoor()||!!merryland?.isActive()
    outdoorFrame=!anyIndoor
    walkerEnabled=Boolean(!switching&&!anyIndoor&&walker?.active&&!heli.active&&!cityBus.active&&!taxiRide.active)
    trafficFrame=frame>0&&!switching&&!anyIndoor
    showTraffic=trafficFrame&&trafficEnabled(getPlayMode(),trafficOverride)
    gameLoop.beginFrame(frameDt)
    gameLoop.updateThrough('player')
    const walkerPhysicsMs=readWorldStepMs()-stepMsBefore
    if(frame===1) {
      if(!first)markFirstFrame()
      void import('./play')
        .then(mod=>{tour=assertModuleExports<typeof import('./play')>(mod,'./play',['play']).play(host)})
        .catch(error=>{console.warn('Play HUD unavailable',error);void recoverFromChunkError(error,{force:isChunkLoadError(error)})})
    }
    if(frame===2) void ensureLandmarks()
    if(frame===2){
      peaks.loadModels(renderer)
      void loadTiles(renderer).catch(error=>console.warn('City textures unavailable',error))
      if(isCityUpgradeEnabled()){
        whenBandwidth(()=>void loadCityUpgradeTextures(renderer).catch(error=>console.warn('City upgrade textures unavailable',error)))
        syncCityUpgradeProps(true)
      }
    }
    if(faultParam==='webgl' && !faultWebglTriggered && ((frame>=5 && post) || frame>=20)){
      faultWebglTriggered=true
      contextLoss.triggerWebGLContextLoss(faultNoRestore ? 0 : 800)
    }
    if(showTraffic&&!trafficRequested && camera.position.y<250 && !stream.pending.size){
      trafficRequested=true
      void import('./traffic').then(mod=>mod.traffic(scene,camera,params.has('verify'),(x,z,y,car)=>(car?walker?.carSupportAt(x,z,y):walker?.supportAt(x,z,y))?.y,warmPrograms,(x,z)=>stream.surfaceAt(x,z),(x,z,y,car)=>(car?walker?.trafficSupportAt(x,z,y):walker?.supportAt(x,z,y))?.y,(x0,y0,z0,x1,y1,z1)=>walker?.sightBlocked?.(x0,y0,z0,x1,y1,z1)??false)).then(tick=>{trafficTick=tick}).catch(error=>console.warn('Traffic unavailable',error))
    }
    gameLoop.updateThrough('ui')
    const loopEnd=profiling?performance.now():0
    if(frameWaiters.length)for(const wake of frameWaiters.splice(0))wake()
    const renderMs=profiling?gameLoop.systemMs('render')+gameLoop.systemMs('ui'):0
    if(staticAudit && frame%30===0)staticAudit.check()
    if(!frame)record('firstFrame',{ms:first||performance.now()})
    // IDOK-495: playable = #boot gone and the ground under the player is real (inner ring + collision landmarks), not
    // the whole render radius — with an 8 s post-boot safety bound so a broken edge tile never holds weakHold forever.
    tryMarkPlayable(now)
    frame++
    const frameMainMs=performance.now()-start
    if(adaptiveDprEnabled && frame>=45 && !switching){
      const nextDpr=dprController.sample({elapsedMs:elapsed,mainMs:frameMainMs,nowMs:now,currentDpr:display.currentDpr,bounds:dprBounds()})
      if(nextDpr!==null)pendingDpr=nextDpr
    }
    Object.assign(stats,{ms:elapsed,calls:renderer.info.render.calls,geometries:renderer.info.memory.geometries,textures:renderer.info.memory.textures,frame,loaded:stream.loaded.size,pending:stream.pending.size,
      visited:stream.visited.size,failures:stream.failures.size,dpr:display.currentDpr})
    const streamMs=gameLoop.systemMs('stream')
    if(profiling){
      Object.assign(stats,{mainMs:frameMainMs,renderMs,streamMs,simulationMs:loopEnd-start-renderMs-streamMs,uploads,triangles:renderer.info.render.triangles})
      uploads=0
    }
    if(elapsed>0&&!document.hidden)systemPerf.record(outdoorFrame,walkerPhysicsMs,streamMs,start)
    sampleFrame(elapsed,systemFrame)
  }
  spawnCreatedCharacter=createAirportArrival({openParams,live,walkTo,showMode,showToast,newcomer,aptHall,arrivalDeferred:()=>arrivalDeferred,setPendingArrival:run=>{pendingArrival=run}})
  try{
    if(creatorSpawn)await spawnCreatedCharacter()
    else if(soloStart){await landSolo();showMode()}
    if(params.has('verify')){
      const {makeStaticVerifier}=await import('./verify-static')
      staticAudit=await makeStaticVerifier(host);publishViewer()
    }
    if(!walkProgramsReady&&(soloStart||creatorSpawn||walkStart||params.has('view')))await warmPrograms(scene,quickWarmBudget(900))
    traceMark('loop')
    glGuard.setLoop(animate)
    if(!soloStart&&!creatorSpawn){
      const token=params.get('view')
      if(token){try{if(token.length>4096)throw Error();await host.setView(JSON.parse(atob(token.replace(/-/g,'+').replace(/_/g,'/'))))}catch{console.warn('Invalid feedback view')}}
      else if(walkStart){await toggle(true);showMode()}
    }
    // IDOK-495: the scene loop is live; #boot lifts after its first frame (bounded for a lost GL context).
    phaseProgress('playable',.8,1,'')
    if(weakRange)showToast('网络较慢，已先用「极速」视野加载 · 菜单 → 设置 → 画质可调',4200)
    await nextFrame()
    traceMark('arrival')
    await finishLoading()
    finishEntry()
    flushBootToasts()
  }catch(error){
    stopLandmarkWatch()
    throw error
  }
}
export const boot=start
import {lawnGrass} from './lawn-grass'
import {floraRenderer} from './flora/flora'
import {bakedFlora} from './flora/baked'
import {showDraftMarks} from './world-draft-marks'
import type {BootLive} from './boot/live'
import {exposeAchievementsDebug} from './boot/achievements-debug'
import {initRenderRange} from './boot/range'
import {createManifestReader} from './boot/manifest'
import {createContextLoss} from './boot/webgl-context'
import {createWorldScene} from './boot/scene'
import {createDisplay} from './boot/display'
import {createLandmarkBoot} from './boot/landmark-boot'
import {createAtmosphere} from './boot/atmosphere'
import {plannedLanding} from './boot/landing-plan'
import {createTransit} from './boot/transit'
import {createTravel} from './boot/travel'
import {mountModeUi} from './boot/mode-ui'
import {mountUnstuck} from './boot/unstuck'
import {missionGroundSampler} from './boot/ground'
import {mountVenues} from './boot/venues'
import {mountDutyWiring} from './boot/duty-wiring'
import {mountIndoor} from './boot/indoor'
import {createAmbulanceRescue} from './hospital/rescue'
import {mountCityUpgrade} from './boot/city-upgrade'
import {mountAmbience} from './boot/ambience'
import {createAirportArrival} from './boot/airport-arrival'
import {preloadQuietly} from './boot/preload'
import {createViewer} from './boot/viewer'
import {createOpeningLoop} from './boot/opening'
import {installPersistence} from './boot/persist'
import {createSystemPerf} from './boot/system-perf'
