// Attaches lazily loaded high-tier post passes only while the WebGL context is alive.
// postprocessing reads renderer.getContext().getContextAttributes() inside addPass(); during a
// context loss that returns null and throws, so a gfx-high chunk that resolves mid-loss is parked
// and attached on the first frame after webglcontextrestored (the render loop is paused until then).

export interface PassHost<P> {
  addPass(pass:P,index?:number):void
  removePass(pass:P):void
}

export interface HighAttachOptions<T,P> {
  composer:PassHost<P>
  contextLost:()=>boolean
  /** Ordered [pass, insertion index] pairs; index is computed at attach time. */
  passes:(loaded:T)=>ReadonlyArray<readonly [P,()=>number]>
  onDeferred?:()=>void
  onAttached?:(loaded:T)=>void
  onFailed?:(error:unknown)=>void
}

export function createHighAttach<T,P>(options:HighAttachOptions<T,P>){
  let pending:T|undefined, attached:T|undefined, failed=false, deferredNotified=false
  const attach=():T|undefined=>{
    if(attached||failed||pending===undefined)return attached
    if(options.contextLost()){
      if(!deferredNotified){deferredNotified=true;options.onDeferred?.()}
      return undefined
    }
    const loaded=pending, added:P[]=[]
    pending=undefined
    try{
      for(const [pass,index] of options.passes(loaded)){options.composer.addPass(pass,index());added.push(pass)}
      attached=loaded
      options.onAttached?.(loaded)
    }catch(error){
      failed=true
      for(const pass of added.reverse()){try{options.composer.removePass(pass)}catch{/**/}}
      options.onFailed?.(error)
    }
    return attached
  }
  return {
    get high(){return attached},
    get pending(){return pending!==undefined},
    get failed(){return failed},
    /** Called when the chunk resolves; attaches now or parks until the context is back. */
    offer(loaded:T){if(!attached&&!failed){pending=loaded;attach()}},
    /** Per-frame retry; cheap no-op once attached or failed. */
    attach,
  }
}
