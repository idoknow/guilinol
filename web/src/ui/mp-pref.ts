// 同城联机（IDOK-192 / IDOK-392）。单人模式已删除：玩法层 solo 一律连联机服，游览（tour）不连。
// 唯一例外是本机验收：127.0.0.1 / localhost 上的深链（Playwright 的 ?verify&play=solo 等，和 entry.ts 的 harness 同一判定）
// 不连联机服，加 ?mp=1 才连。线上没有不联机的街头玩法。
import {getPlayMode} from '../game/play-mode'
import {isDeepLink} from '../deeplink'

const harnessOffline = (() => {
  if (typeof location === 'undefined') return true // node 单测：没有联机服
  const params = new URLSearchParams(location.search)
  return params.get('mp') !== '1' && isDeepLink(params) && ['127.0.0.1', 'localhost'].includes(location.hostname)
})()

/**
 * 浏览器能不能自己跑车流 / 公交车队。车辆和 NPC 一律由联机服权威下发，只有本机验收（上面的 harnessOffline）
 * 不连联机服，才让浏览器跑同一份核心，免得验收页街上是空的。
 */
export const localSimAllowed = () => harnessOffline

/** 当前是否该连联机服：只要在 solo 玩法层（步行、开车、任务……）就连。 */
export function mpEnabled() {
  return getPlayMode() === 'solo' && !harnessOffline
}

export type MpState = 'off' | 'connecting' | 'online' | 'offline' | 'replaced'
/** joining：还没落到上次退出的位置（IDOK-652），此时不许操作；halted：不会再自动重连，要玩家自己点。 */
export interface MpStatus {state: MpState; online: number; joining?: boolean; halted?: boolean}

let state:MpState='off',joining=false
if(typeof window!=='undefined')window.addEventListener('glol:mp-status',event=>{const s=(event as CustomEvent<MpStatus>).detail;state=s.state;joining=!!s.joining})
/** 联机刚进来、服务端还没把人放回上次的位置：移动和操作都先停住。 */
export const mpJoining=()=>joining
export const mpOnline=()=>state==='online'
export function waitForOnline(signal:AbortSignal){
  if(state==='online')return Promise.resolve()
  return new Promise<void>((resolve,reject)=>{
    const finish=(ok:boolean)=>{clearTimeout(timer);window.removeEventListener('glol:mp-status',check);signal.removeEventListener('abort',cancel);if(ok)resolve();else reject(Error('未能连接联机服务，请重试'))}
    const check=()=>{if(state==='online')finish(true)}
    const cancel=()=>finish(false),timer=window.setTimeout(cancel,15000)
    window.addEventListener('glol:mp-status',check);signal.addEventListener('abort',cancel,{once:true});if(signal.aborted)cancel()
  })
}
