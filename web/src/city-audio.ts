let shared:AudioContext|null=null
let resuming:Promise<boolean>|undefined
let held=false

export function audioCtor(){
  if(typeof window==='undefined')return null
  return window.AudioContext??(window as Window&{webkitAudioContext?:typeof AudioContext}).webkitAudioContext??null
}

export function existingCityAudio(){return shared?.state==='closed'?null:shared}

export function resumeCityAudio(context:AudioContext){
  if(held)return Promise.resolve(false)
  if(context.state==='running')return Promise.resolve(true)
  return resuming??=context.resume().then(()=>context.state==='running',()=>false).finally(()=>{resuming=undefined})
}

/** 桌游馆这类自带声音的全屏副玩法开着时，主城整条声音线让位：挂起，期间点按也不恢复；放开后接着响 */
export function holdCityAudio(on:boolean){
  held=on
  const context=existingCityAudio()
  if(!context)return
  if(on){if(context.state==='running')void context.suspend().catch(()=>{})}
  else void resumeCityAudio(context)
}

export async function prepareCityAudioDuringLoad(){
  if(existingCityAudio())return
  try{
    const Ctor=audioCtor()
    if(!Ctor)return
    const context=new Ctor()
    if(context.state==='running')await context.suspend()
    shared=context
  }catch{shared=null}
}
