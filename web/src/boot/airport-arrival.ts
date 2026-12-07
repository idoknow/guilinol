// 新角色的到达流程：降落两江机场 T2、联机认领、到达厅与新手引导（IDOK-904 / 1075 / 1076）。IDOK-1128 从 main.ts 拆出；
// main.ts 把返回的函数赋给导出的 `spawnCreatedCharacter`，等入场影片交接的 `pendingArrival` 仍由 main.ts 持有。
import {isDeepLink} from '../deeplink'
import {airportArrival, arrivalFlowOn} from '../intro/arrival'
import {cancelCreatorClaim, claimCreatorArrival, creatorVerdict} from '../mp-travel'
import type {mountNewcomer} from '../onboarding/entry'
import {mpEnabled} from '../ui/mp-pref'
import {walkConfig} from '../walk/config'
import type {AirportHall, BootLive, ShowToast, WalkTo} from './live'

export function createAirportArrival(ctx: {
  openParams: URLSearchParams
  live: BootLive
  walkTo: WalkTo
  showMode: () => void
  showToast: ShowToast
  newcomer: ReturnType<typeof mountNewcomer>
  aptHall: AirportHall
  arrivalDeferred: () => boolean
  setPendingArrival: (run: () => Promise<void>) => void
}) {
  const {openParams, live, walkTo, showMode, showToast, newcomer, aptHall} = ctx
  // IDOK-904: a new character arrives by air — the film ends at Liangjiang's arrivals door, so that is where they stand.
  const spawnCreatedCharacter = async () => {
    const fresh = !isDeepLink(openParams) && arrivalFlowOn,
      gate = walkConfig.gate
    newcomer.abort()
    if (fresh && (await arriveAtAirport())) {
      showMode()
      return
    }
    if (!(await walkTo(gate.x, gate.z, gate.yaw, 'creator'))) throw Error('出生点暂时无法进入')
    showMode()
  }
  /**
   * IDOK-1075: a new character lands at T2 arrivals door 3 and starts inside, beside carousel 2 (IDOK-902), in both
   * modes. Online, the server has to accept the landing (a `creator` join claim, or a creator:airport travel grant
   * when already connected) before the newcomer guide — and its looping music — begins. Every way out of that path
   * ends the guide, leaves the save without an onboarding block and says why. False = not landed, use the gate.
   */
  async function arriveAtAirport(): Promise<boolean> {
    const claim = claimCreatorArrival(airportArrival.x, airportArrival.z)
    if (!(await walkTo(airportArrival.x, airportArrival.z, airportArrival.yaw, 'creator'))) {
      cancelCreatorClaim()
      showToast('暂时无法降落到两江机场，已送你到中心广场', 4200)
      return false
    }
    const verdict = await creatorVerdict(claim, mpEnabled())
    // Rejected: the server already put the player back on its spawn (net shows the toast). Late: carry on, no guide.
    if (verdict === false) return true
    if (verdict === 'late') {
      const late = async () => {
        showToast('联机服务响应较慢，新手引导已跳过', 4200)
        void claim.promise.then(ok => {
          if (
            ok &&
            !live.switching &&
            live.walker?.active &&
            Math.hypot(live.walker.position.x - airportArrival.x, live.walker.position.z - airportArrival.z) < 40
          )
            newcomer.start()
        })
      }
      if (ctx.arrivalDeferred()) ctx.setPendingArrival(late)
      else await late()
      return true
    }
    // IDOK-1076: with the film playing the player waits on the kerb; the hall and the guide open when the film hands over.
    const arrive = async () => {
      if (
        !(await aptHall.enter('spawn').catch(error => {
          console.warn('Airport hall spawn failed', error)
          return false
        }))
      ) {
        showToast('到达厅暂时无法进入，新手引导已取消', 4200)
        return
      }
      newcomer.start()
    }
    if (ctx.arrivalDeferred()) ctx.setPendingArrival(arrive)
    else await arrive()
    return true
  }
  return spawnCreatedCharacter
}
