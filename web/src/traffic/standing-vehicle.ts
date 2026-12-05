import {STANDING_FOR, STANDING_SPEED, type Blocker} from './overtake.ts'

export class StandingVehicle {
  current?:Blocker
  private standingSince=Infinity
  private lastVehicle={x:NaN,z:NaN}
  update(vehicle:Blocker|undefined,dt:number,time:number){
    const moved=vehicle?Math.hypot(vehicle.x-this.lastVehicle.x,vehicle.z-this.lastVehicle.z):NaN
    if(!(moved<=STANDING_SPEED*dt))this.standingSince=vehicle?time:Infinity
    this.lastVehicle.x=vehicle?.x??NaN;this.lastVehicle.z=vehicle?.z??NaN
    this.current=vehicle&&time-this.standingSince>=STANDING_FOR?vehicle:undefined
  }
}
