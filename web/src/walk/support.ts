import {walkConfig as cfg} from './config'

/** IDOK-883: how far above or below a traffic lane's height a road is still taken before the ground under the lane (m). */
export const TRAFFIC_ROAD_REACH=2.5

/** IDOK-1169: a fallback surface this far above the placement height is an overpass, not a step up to it (m). */
export const OVERPASS_ABOVE=1.2

/** IDOK-984: how far above a bus's baked route height a bridge deck is still the surface it drives on (m). */
export const BUS_DECK_REACH=2.6

/** The one cast every support sampler needs; ride.ts shares it so a bike is placed where the player stands. */
export type SupportKind='ground'|'overview'|'road'|'deck'|'deckThin'|'building'|'peak'|'tree'|'rail'|'sidewalk'|'landmark'|'bridgeSurface'
export type SupportSurface=(x:number,z:number,kind:SupportKind,origin?:number,reach?:number)=>{y:number;slope:number;thin:boolean}|null

type SurfaceHit={y:number;slope:number;thin:boolean}

/**
 * The player's standing surface, with the kind of the layer that won. `supportAt` and `rideSupport` share this one
 * competition so a bike is placed where the player stands, and so the water test can be judged on the winning layer.
 */
function pickStanding(sim:{surface:SupportSurface},x:number,z:number,refY:number):{hit:SurfaceHit;kind:SupportKind}|null{
  const deck=sim.surface(x,z,'deck',refY+.35,1.4)
  let hit:SurfaceHit|null=deck&&deck.y<=refY+.35?deck:null
  let kind:SupportKind='deck'
  const bridge=sim.surface(x,z,'bridgeSurface',refY+.55,1.8)
  if(bridge&&bridge.slope<=cfg.slope&&(!hit||bridge.y>hit.y)){hit=bridge;kind='bridgeSurface'}
  const lm=sim.surface(x,z,'landmark',refY+.35,1.4)
  if(lm&&lm.y<=refY+.35&&lm.slope<=cfg.slope&&(!hit||lm.y>hit.y)){hit=lm;kind='landmark'}
  const sw=sim.surface(x,z,'sidewalk',refY+.35,1.4)
  if(sw&&sw.y<=refY+.35&&sw.slope<=cfg.slope&&(!hit||sw.y>hit.y)){hit=sw;kind='sidewalk'}
  // IDOK-1169: the carriageway competes too. A sidewalk's welded skirt runs 0.26–0.4 m under the road beside it, and a
  // deck can lie a metre under a road drawn over it, so the road was passed over for either.
  const road=sim.surface(x,z,'road',refY+.35,1.4)
  if(road&&road.y<=refY+.35&&road.slope<=cfg.slope&&(!hit||road.y>hit.y)){hit=road;kind='road'}
  if(hit)return {hit,kind}
  const swAny=sim.surface(x,z,'sidewalk')
  const roadAny=swAny?null:sim.surface(x,z,'road')
  const groundAny=swAny||roadAny?null:sim.surface(x,z,'ground')
  const fallback=swAny??roadAny??groundAny
  if(!fallback)return null
  const fallbackKind:SupportKind=swAny?'sidewalk':roadAny?'road':'ground'
  if(fallback.y<=refY+OVERPASS_ABOVE)return {hit:fallback,kind:fallbackKind}
  // the highest pavement or road anywhere is an overpass well above the ray: stand on the terrain in the ray instead
  // (IDOK-1169, 65_54: 2.7 m); a kerb or shore step up to OVERPASS_ABOVE (wading exits) still takes the fallback
  const ground=sim.surface(x,z,'ground',refY+.35,1.4)
  return ground&&ground.y<=refY+.35?{hit:ground,kind:'ground'}:{hit:fallback,kind:fallbackKind}
}

export function playerSupport(sim:{surface:SupportSurface}){
  function supportAt(x:number,z:number,refY:number){
    return pickStanding(sim,x,z,refY)?.hit??null
  }
  function carSupportAt(x:number,z:number,refY:number){
    const deck=sim.surface(x,z,'deck',refY+.55,1.8)
    let hit=deck&&deck.y<=refY+.55?deck:null
    const lm=sim.surface(x,z,'landmark',refY+.55,1.8)
    if(lm&&lm.y<=refY+.55&&lm.slope<=cfg.slope&&(!hit||lm.y>hit.y))hit=lm
    // IDOK-1110: the carriageway competes by height with the bridge layers. 解放桥头's bridge model puts a landmark
    // tread 0.55 m under the road the car drives on; taking that tread sank every car crossing the bridge head.
    const road=sim.surface(x,z,'road',refY+.55,1.8)
    if(road&&(!hit||road.y>hit.y))hit=road
    return hit??sim.surface(x,z,'road')??sim.surface(x,z,'ground')??sim.surface(x,z,'sidewalk')
  }
  /**
   * IDOK-883: support under a moving traffic car (its centre and wheels). On a deck or landmark tread within the ray
   * only the carriageway inside that same ray competes by height (IDOK-1110), so an elevated road above the ray cannot
   * lift the car off the deck it drives on. Without a bridge layer the lane is found as below.
   * Where no road lies within the ray:
   * - a road within `TRAFFIC_ROAD_REACH` above or below is taken first (a lane baked under its own road); with roads
   *   both above and below in that band the layer cannot be told, and the highest is taken, as `carSupportAt` did;
   * - then terrain within the ray, and only then the highest road anywhere (which can be a tunnel floor far below).
   * Where nothing is loaded (a phone's far cars, beyond the physics) it casts 5 rays, one fewer than `carSupportAt`:
   * the unbounded road and ground casts come first and the bounded ones only run when they can differ.
   * Traffic cars only: the player's car keeps `carSupportAt`/`carTreadAt`, street furniture the shared sampler.
   */
  function trafficSupportAt(x:number,z:number,refY:number){
    const deck=sim.surface(x,z,'deck',refY+.55,1.8)
    let bridgeHit=deck&&deck.y<=refY+.55?deck:null
    const lm=sim.surface(x,z,'landmark',refY+.55,1.8)
    if(lm&&lm.y<=refY+.55&&lm.slope<=cfg.slope&&(!bridgeHit||lm.y>bridgeHit.y))bridgeHit=lm
    const top=refY+.55,bottom=refY-1.25
    // IDOK-1110: on a bridge layer only the carriageway inside the same ray competes by height; the out-of-ray
    // close/unbounded fallbacks would lift the car onto an elevated road above the deck it drives on.
    if(bridgeHit){
      const inRay=sim.surface(x,z,'road',top,1.8)
      return inRay&&inRay.y>bridgeHit.y?inRay:bridgeHit
    }
    const road=sim.surface(x,z,'road')
    let lane:SurfaceHit|null=null
    if(road){
      if(road.y<=top&&road.y>=bottom)lane=road
      else if(road.y>top){
        const inRay=sim.surface(x,z,'road',top,1.8)
        if(inRay)lane=inRay
        else{
          const close=road.y<=refY+TRAFFIC_ROAD_REACH?road:sim.surface(x,z,'road',refY+TRAFFIC_ROAD_REACH,2*TRAFFIC_ROAD_REACH)
          if(close)lane=close
        }
      }else if(road.y>=refY-TRAFFIC_ROAD_REACH)lane=road
    }
    if(!lane){
      const ground=sim.surface(x,z,'ground')
      if(ground){
        if(ground.y<=top&&ground.y>=bottom)lane=ground
        else if(ground.y>top){const inRay=sim.surface(x,z,'ground',top,1.8);if(inRay)lane=inRay}
      }
      if(!lane)lane=road??ground??sim.surface(x,z,'sidewalk')
    }
    return lane
  }
  /**
   * IDOK-984: support under a city bus's wheels. Route heights are baked from the lane beneath a bridge approach, up to
   * ~2.3 m below the walkable deck the bus is drawn driving on, so a deck within `BUS_DECK_REACH` above the baked height
   * wins (a bus is 3 m tall, so no passable road runs under a deck that close); everything else uses `trafficSupportAt`
   * so surface roads over an underpass do not snap down onto the tunnel floor.
   */
  function busSupportAt(x:number,z:number,refY:number){
    const deck=sim.surface(x,z,'deck',refY+BUS_DECK_REACH,2*BUS_DECK_REACH)
    return deck&&deck.y<=refY+BUS_DECK_REACH?deck:trafficSupportAt(x,z,refY)
  }
  // The player's car also drives on pavements, squares and slabs, so the highest one within a kerb's
  // reach wins over the carriageway or terrain under it. Traffic keeps carSupportAt.
  function carTreadAt(x:number,z:number,refY:number){
    const base=carSupportAt(x,z,refY),walk=sim.surface(x,z,'sidewalk',refY+.55,1.8)
    return walk&&walk.slope<=cfg.slope&&(!base||walk.y>base.y)?walk:base
  }
  return {supportAt,carSupportAt,carTreadAt,trafficSupportAt,busSupportAt}
}

/**
 * IDOK-1110: where a two-wheeler's rider stands to mount, step out or right the bike — the player's own surface, from
 * the same single competition `supportAt` uses. 解放桥头 puts the bridge model's riverside tread 0.55 m under the
 * carriageway the bike parks on; taking that tread sank every candidate capsule into the road, so all 17 spots were
 * refused and the bike could not be mounted or picked up. Water is judged on the layer that won: a bridge deck or
 * tread carries the rider over the river, a road or the terrain under it does not.
 */
export function rideSupport(ctx:{surface:SupportSurface;wet:(x:number,z:number)=>boolean},x:number,z:number,refY:number){
  const picked=pickStanding(ctx,x,z,refY)
  if(!picked)return null
  const {hit,kind}=picked
  if(hit.slope>cfg.slope)return null
  const overWater=kind==='deck'||kind==='deckThin'||kind==='bridgeSurface'||kind==='landmark'
  if(!overWater&&ctx.wet(x,z))return null
  const peak=ctx.surface(x,z,'peak')
  if(peak&&peak.y>hit.y+.05)return null
  return hit
}
