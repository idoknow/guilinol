import {Color,InstancedMesh,Mesh,SkinnedMesh} from 'three'
import type {Camera,Material,Object3D,Scene,WebGLRenderer} from 'three'

type Program=NonNullable<WebGLRenderer['info']['programs']>[number]
type Pending={resolve:()=>void,reject:(error:unknown)=>void,promise:Promise<void>,enqueuedAt:number}
const MAX_PROGRAM_READY_WAIT_MS=3000
type QueueState={
  enqueue:(program:Program)=>Promise<void>|undefined
  invalidate:()=>void
}

export function isRendererContextLost(renderer:WebGLRenderer|null|undefined):boolean{
  if(!renderer||typeof renderer.getContext!=='function')return false
  try{
    const gl=renderer.getContext()
    if(!gl)return true
    if(typeof gl.isContextLost==='function'&&gl.isContextLost())return true
    if(typeof gl.getContextAttributes==='function'&&gl.getContextAttributes()===null)return true
    return false
  }catch{
    return true
  }
}

export type RenderLoopCallback=(now:number)=>void
export interface WebGLContextGuard{
  readonly lost:boolean
  readonly lostCount:number
  readonly restoredCount:number
  setLoop:(callback:RenderLoopCallback|null)=>void
  dispose:()=>void
}

export function createWebGLContextGuard(
  renderer:Pick<WebGLRenderer,'domElement'|'setAnimationLoop'|'getContext'>,
  hooks:{onLost?:()=>void;onRestored?:(hasLoop:boolean)=>void;onLoopStopped?:()=>void}={},
):WebGLContextGuard{
  let lost=isRendererContextLost(renderer as WebGLRenderer)
  let lostCount=0
  let restoredCount=0
  let activeLoop:RenderLoopCallback|null=null
  const handleLost=(event:Event)=>{
    event.preventDefault()
    lost=true
    lostCount++
    invalidateShaderWarmup(renderer as WebGLRenderer)
    renderer.setAnimationLoop(null)
    hooks.onLost?.()
  }
  const handleRestored=()=>{
    lost=false
    restoredCount++
    invalidateShaderWarmup(renderer as WebGLRenderer)
    hooks.onRestored?.(activeLoop!==null)
    if(activeLoop&&!isRendererContextLost(renderer as WebGLRenderer)){
      renderer.setAnimationLoop(activeLoop)
    }
  }
  renderer.domElement?.addEventListener?.('webglcontextlost',handleLost)
  renderer.domElement?.addEventListener?.('webglcontextrestored',handleRestored)
  return {
    get lost(){return lost||isRendererContextLost(renderer as WebGLRenderer)},
    get lostCount(){return lostCount},
    get restoredCount(){return restoredCount},
    setLoop(callback){
      activeLoop=callback
      const unavailable=lost||isRendererContextLost(renderer as WebGLRenderer)
      renderer.setAnimationLoop(unavailable?null:callback)
      if(!callback&&!unavailable)hooks.onLoopStopped?.()
    },
    dispose(){
      renderer.domElement?.removeEventListener?.('webglcontextlost',handleLost)
      renderer.domElement?.removeEventListener?.('webglcontextrestored',handleRestored)
    },
  }
}

function reflectionQueue(renderer:WebGLRenderer):QueueState{
  const complete=new WeakSet<Program>(),pending=new Map<Program,Pending>()
  let scheduled=false,rafId=0
  const invalidate=()=>{
    if(rafId&&typeof cancelAnimationFrame==='function')cancelAnimationFrame(rafId)
    rafId=0
    for(const job of pending.values())job.resolve()
    pending.clear()
    scheduled=false
  }
  renderer.domElement?.addEventListener?.('webglcontextlost',invalidate)
  function slice(){
    rafId=0
    if(isRendererContextLost(renderer)){invalidate();return}
    const deadline=performance.now()+8
    for(const [program,job] of pending){
      if(isRendererContextLost(renderer)){invalidate();return}
      try{
        const programs=renderer.info?.programs
        if(program&&Array.isArray(programs)&&programs.includes(program)){
          const readyFn=(program as Program&{isReady?:()=>boolean}).isReady
          if(typeof readyFn==='function'&&!readyFn.call(program)){
            if(performance.now()-job.enqueuedAt<MAX_PROGRAM_READY_WAIT_MS)continue
          }else{
            if(typeof program.getUniforms==='function')program.getUniforms()
            if(typeof program.getAttributes==='function')program.getAttributes()
            complete.add(program)
          }
        }
        job.resolve()
      }catch(error){
        if(isRendererContextLost(renderer)){invalidate();return}
        job.reject(error)
      }
      pending.delete(program)
      if(performance.now()>=deadline)break
    }
    scheduled=pending.size>0
    if(scheduled)rafId=requestAnimationFrame(slice)
  }
  const enqueue=(program:Program)=>{
    if(!program||isRendererContextLost(renderer)||complete.has(program))return
    if(!pending.has(program)){
      let resolve!:()=>void,reject!:(error:unknown)=>void
      const promise=new Promise<void>((ok,fail)=>{resolve=ok;reject=fail})
      pending.set(program,{promise,resolve,reject,enqueuedAt:performance.now()})
      if(!scheduled){scheduled=true;rafId=requestAnimationFrame(slice)}
    }
    return pending.get(program)?.promise
  }
  return {enqueue,invalidate}
}
const queues=new WeakMap<WebGLRenderer,QueueState>()
export type WarmBudget={signal:AbortSignal,progress:()=>void}

/** Runs `compile` with the renderer in the state the scene is really drawn in. */
export type CompileState=(compile:()=>void)=>void
const compileStates=new WeakMap<WebGLRenderer,CompileState>()
const stateWaiters=new WeakMap<WebGLRenderer,Set<()=>void>>()
/**
 * IDOK-781: three.js keys a program on the renderer state at compile time (tone mapping among others). The
 * display pass draws the scene with a tone mapping the bare renderer does not carry, so a warm-up compiled in
 * the bare state built programs the frame never used, and the first live frame linked every real one
 * synchronously. The display pass
 * registers its state here and every warm-up compiles inside it.
 */
export function setCompileState(renderer:WebGLRenderer,state:CompileState|null){
  if(!state){compileStates.delete(renderer);return}
  compileStates.set(renderer,state)
  const waiting=stateWaiters.get(renderer)
  stateWaiters.delete(renderer)
  for(const wake of waiting??[])wake()
}
/**
 * Resolves once the display pass has registered its compile state, or after `timeoutMs` (no display pass: the bare
 * renderer is then the real state). A warm-up that compiles before registration keys its programs on the bare
 * renderer (no tone mapping), and the frame draws with programs nobody warmed.
 */
export function compileStateReady(renderer:WebGLRenderer,timeoutMs:number):Promise<void>{
  if(compileStates.has(renderer))return Promise.resolve()
  let waiting=stateWaiters.get(renderer)
  if(!waiting){waiting=new Set();stateWaiters.set(renderer,waiting)}
  const set=waiting
  return new Promise(resolve=>{
    const done=()=>{clearTimeout(timer);set.delete(done);resolve()}
    const timer=setTimeout(done,timeoutMs)
    set.add(done)
  })
}

export function invalidateShaderWarmup(renderer:WebGLRenderer|null|undefined){
  if(!renderer)return
  const state=queues.get(renderer)
  if(state){state.invalidate();queues.delete(renderer)}
}

export function shouldWarmLanding(reason:string,touch:boolean,parallelCompile:boolean){
  return reason!=='flight'||!touch||parallelCompile
}

export function landingWarmBudget(start:number){
  const stop=new AbortController(),end=start+120_000
  let timer:number
  function progress(){
    clearTimeout(timer)
    const remaining=end-performance.now()
    if(remaining<=0)stop.abort()
    else if(!stop.signal.aborted)timer=window.setTimeout(()=>stop.abort(),Math.min(3000,remaining))
  }
  progress()
  return {signal:stop.signal,progress,dispose(){clearTimeout(timer);stop.abort()}}
}

export function createWarmBudget(maxMs:number){
  const stop=new AbortController()
  const timer=typeof setTimeout==='function'?setTimeout(()=>stop.abort(),maxMs):0
  return {signal:stop.signal,progress(){},dispose(){if(timer&&typeof clearTimeout==='function')clearTimeout(timer);stop.abort()}}
}

function waitOrAbort(promise:Promise<void>|undefined,signal?:AbortSignal){
  if(!promise||!signal)return promise
  if(signal.aborted)return Promise.resolve()
  return new Promise<void>((resolve,reject)=>{
    const onAbort=()=>{cleanup();resolve()}
    const cleanup=()=>signal.removeEventListener('abort',onAbort)
    signal.addEventListener('abort',onAbort,{once:true})
    promise.then(()=>{cleanup();resolve()},error=>{cleanup();reject(error)})
  })
}

/**
 * Everything in a program cache key that comes from the object rather than the material: instancing, skinning,
 * vertex layout and morph targets. Two meshes that share a material but differ here draw with different programs.
 */
export function drawVariant(mesh:Mesh){
  const g=mesh.geometry, attr=(name:string)=>g.getAttribute(name)?1:0, morph=g.morphAttributes
  const kind=mesh instanceof InstancedMesh?(mesh.instanceColor?'c':'i')+(mesh.morphTexture?'m':''):mesh instanceof SkinnedMesh?'s':'m'
  return `${kind}${g.getAttribute('color')?.itemSize??0}${attr('tangent')}${attr('uv1')}${attr('uv2')}${attr('uv3')}${morph.position?.length??0}${morph.normal?1:0}${morph.color?1:0}`
}

/** A stand-in that compiles exactly the program `mesh` draws `material` with (same geometry, same object kind), so
 * materials can be warmed one at a time. Dispose an InstancedMesh stand-in after use. */
export function warmProxy(mesh:Mesh,material:Material):Mesh{
  if(mesh instanceof SkinnedMesh)return new SkinnedMesh(mesh.geometry,material)
  if(!(mesh instanceof InstancedMesh))return new Mesh(mesh.geometry,material)
  const proxy=new InstancedMesh(mesh.geometry,material,1)
  if(mesh.instanceColor)proxy.setColorAt(0,new Color())
  proxy.morphTexture=mesh.morphTexture
  return proxy
}

/** `state` overrides the registered display state, for warm-ups of scenes drawn elsewhere (e.g. into a render target). */
export async function warmShaders(renderer:WebGLRenderer,root:Object3D,camera:Camera,scene:Scene,budget?:WarmBudget,state:CompileState|undefined=compileStates.get(renderer)){
  if(budget?.signal.aborted||isRendererContextLost(renderer))return
  if(typeof renderer.compile==='function'){
    const compile=()=>{renderer.compile(root,camera,scene)}
    if(state)state(compile);else compile()
  }
  if(budget?.signal.aborted||isRendererContextLost(renderer))return
  let queue=queues.get(renderer)
  if(!queue){queue=reflectionQueue(renderer);queues.set(renderer,queue)}
  const seen=new Set<Program>()
  do{
    if(budget?.signal.aborted||isRendererContextLost(renderer))break
    const batch=(renderer.info?.programs??[]).filter((program):program is Program=>Boolean(program)&&!seen.has(program))
    if(!batch.length)break
    for(const program of batch)seen.add(program)
    await Promise.all(batch.map(async program=>{await waitOrAbort(queue!.enqueue(program),budget?.signal);budget?.progress()}))
  }while(root===scene&&!budget?.signal.aborted&&!isRendererContextLost(renderer))
}
