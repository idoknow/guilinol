import {beginNewcomer,freeRideAvailable,guideUnfinished,hasPass,spendFreeRide} from './pass'
import type {TaxiNewcomer} from '../taxi-ride'
import type {NewcomerHost} from './guide'

/** 联机迟迟落不定（连不上、服务端不答）时最多等这么久，再按当前位置接着引导。 */
const SETTLE_TIMEOUT_S = 15

/**
 * 新手引导的主包入口（IDOK-903）：main.ts 只调这里。界面和引导逻辑（./guide）在需要时才加载：
 * 新角色第一次进城，或卡还没领的玩家进了机场到达厅。
 */
export function mountNewcomer(host:NewcomerHost) {
  let guide:ReturnType<typeof import('./guide').createNewcomerGuide>|undefined
  let loading = false, generation = 0
  // 每次进入地点（启动落地、回标题后再进）武装一次：引导没走完的，落定后接着走
  let resumeArmed = true, resuming = false, waited = 0
  function load(mode:'guide'|'counter') {
    if(guide?.active||loading) return
    loading = true
    const ticket = generation
    void import('./guide').then(m=>{if(ticket===generation) guide = m.createNewcomerGuide(host,mode)})
      .catch(error=>console.warn('[newcomer] guide unavailable',error)).finally(()=>{loading = false})
  }
  /** 退出重进：卡还没领、人又在 T2 门外，就像新角色那样先进到达厅，再接着引导 */
  async function resume() {
    resuming = true
    const ticket = generation
    try {
      if(!hasPass()&&!host.hall.isIndoor()&&host.atArrivals())
        await host.hall.enter('spawn').catch(error=>{console.warn('[newcomer] hall resume failed',error); return false})
      if(ticket===generation) load('guide')
    } finally {resuming = false}
  }
  const taxi:TaxiNewcomer = {
    freeRide:()=>freeRideAvailable(),
    preset:()=>guide?.active?guide.preset():undefined,
    arrived(waived) {
      if(waived) spendFreeRide()
      guide?.arrived()
    },
  }
  return {
    taxi,
    /** 新角色出生（入场动画之后）：写入新手块并开始引导；老存档不会开始。 */
    start(){resumeArmed = false; if(beginNewcomer()) load('guide')},
    /** 进入地点（换模式回来、从标题重进）：引导没走完的，落定后接着走。 */
    arm(){resumeArmed = true; waited = 0},
    /** 回落路径（IDOK-1075）：停 BGM、结束引导；还在加载的引导也作废。返回是否真的结束了一个引导。 */
    abort(){
      generation++
      resumeArmed = false
      const was = !!guide?.active||loading
      guide?.abort(); guide = undefined; loading = false
      return was
    },
    tick(dt:number) {
      if(guide?.active){guide.tick(dt); return}
      if(loading||resuming) return
      if(resumeArmed&&guideUnfinished()) {
        const present = host.onFoot()||host.hall.isIndoor()
        if(present) waited += dt
        if(present&&(host.settled()||waited>SETTLE_TIMEOUT_S)){resumeArmed = false; void resume()}
        return
      }
      // 以后再来机场：卡还没领，进了到达厅就挂上柜台提示
      if(host.hall.isIndoor()&&!hasPass()) load('counter')
    },
    get probe(){return {step:guide?.active?guide.step:null,pass:hasPass(),freeRide:freeRideAvailable(),unfinished:guideUnfinished()}},
  }
}
