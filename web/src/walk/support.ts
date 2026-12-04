import type {createPhysics} from './physics'
import {walkConfig as cfg} from './config'

/** IDOK-883: how far above a traffic lane's height a deck is still its road (m); clearances under real decks are far larger. */
export const TRAFFIC_DECK_REACH=1.2
/** IDOK-883: how far above or below a traffic lane's height a road is still taken before the ground under the lane (m). */
export const TRAFFIC_ROAD_REACH=2.5

export function playerSupport(sim:Awaited<ReturnType<typeof createPhysics>>){
  function supportAt(x:number,z:number,refY:number){
    const deck=sim.surface(x,z,'deck',refY+.35,1.4)
    const validDeck=deck&&deck.y<=refY+.35?deck:null
    const bridge=sim.surface(x,z,'bridgeSurface',refY+.55,1.8)
    const validBridge=bridge&&bridge.slope<=cfg.slope?bridge:null
    const lm=sim.surface(x,z,'landmark',refY+.35,1.4)
    const validLm=lm&&lm.y<=refY+.35&&lm.slope<=cfg.slope?lm:null
    const sw=sim.surface(x,z,'sidewalk',refY+.35,1.4)
    const validSw=sw&&sw.y<=refY+.35&&sw.slope<=cfg.slope?sw:null
    let elevated=validDeck
    if(validBridge&&(!elevated||validBridge.y>elevated.y))elevated=validBridge
    if(validLm&&(!elevated||validLm.y>elevated.y))elevated=validLm
    if(validSw&&(!elevated||validSw.y>elevated.y))elevated=validSw
    return elevated??sim.surface(x,z,'sidewalk')??sim.surface(x,z,'road')??sim.surface(x,z,'ground')
  }
  function carSupportAt(x:number,z:number,refY:number){
    const deck=sim.surface(x,z,'deck',refY+.55,1.8)
    const validDeck=deck&&deck.y<=refY+.55?deck:null
    const lm=sim.surface(x,z,'landmark',refY+.55,1.8)
    const validLm=lm&&lm.y<=refY+.55&&lm.slope<=cfg.slope?lm:null
    const bridgeHit=validDeck&&validLm?(validLm.y>validDeck.y?validLm:validDeck):(validDeck??validLm)
    return bridgeHit??sim.surface(x,z,'road',refY+.55,1.8)??sim.surface(x,z,'road')??sim.surface(x,z,'ground')??sim.surface(x,z,'sidewalk')
  }
  /**
   * IDOK-883: support under a traffic car's wheel. As `carSupportAt`, except:
   * - a deck up to `TRAFFIC_DECK_REACH` above the lane is taken (a lane baked on the ground under a low deck);
   * - with no road within the ray, a road within `TRAFFIC_ROAD_REACH` above or below (a lane baked under its own road),
   *   then terrain within the ray, come before the highest road anywhere (which can be a tunnel floor far below).
   * Traffic only: the player's car keeps `carSupportAt`/`carTreadAt`.
   */
  function trafficSupportAt(x:number,z:number,refY:number){
    const deck=sim.surface(x,z,'deck',refY+TRAFFIC_DECK_REACH,1.25+TRAFFIC_DECK_REACH)
    const validDeck=deck&&deck.y<=refY+TRAFFIC_DECK_REACH?deck:null
    const lm=sim.surface(x,z,'landmark',refY+.55,1.8)
    const validLm=lm&&lm.y<=refY+.55&&lm.slope<=cfg.slope?lm:null
    const bridgeHit=validDeck&&validLm?(validLm.y>validDeck.y?validLm:validDeck):(validDeck??validLm)
    return bridgeHit??sim.surface(x,z,'road',refY+.55,1.8)??sim.surface(x,z,'road',refY+TRAFFIC_ROAD_REACH,2*TRAFFIC_ROAD_REACH)
      ??sim.surface(x,z,'ground',refY+.55,1.8)??sim.surface(x,z,'road')??sim.surface(x,z,'ground')??sim.surface(x,z,'sidewalk')
  }
  // The player's car also drives on pavements, squares and slabs, so the highest one within a kerb's
  // reach wins over the carriageway or terrain under it. Traffic keeps carSupportAt.
  function carTreadAt(x:number,z:number,refY:number){
    const base=carSupportAt(x,z,refY),walk=sim.surface(x,z,'sidewalk',refY+.55,1.8)
    return walk&&walk.slope<=cfg.slope&&(!base||walk.y>base.y)?walk:base
  }
  return {supportAt,carSupportAt,carTreadAt,trafficSupportAt}
}
