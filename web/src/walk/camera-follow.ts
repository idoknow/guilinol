function angleDiff(from:number,to:number){
  return Math.atan2(Math.sin(to-from),Math.cos(to-from))
}

export function createFootCameraFollow(rate=4.5,now=()=>performance.now()){
  let movementBasis=0
  let moving=false
  let tracking=false
  let resumeAt=0

  function movementYaw(yaw:number,active:boolean){
    if(!active){
      moving=false
      movementBasis=yaw
      return yaw
    }
    if(!moving){
      movementBasis=yaw
      moving=true
    }
    return movementBasis
  }

  return {
    reset(yaw:number){
      movementBasis=yaw
      moving=false
      tracking=false
      resumeAt=0
    },
    manualLook(yaw:number){
      if(!moving)movementBasis=yaw
      resumeAt=now()+450
    },
    movementYaw,
    setMovementWish(yaw:number,right:number,forward:number,enabled:boolean,out:{set(x:number,z:number):unknown}){
      const active=enabled&&Math.hypot(right,forward)>.06
      const basis=movementYaw(yaw,active)
      out.set(right*Math.cos(basis)-forward*Math.sin(basis),-forward*Math.cos(basis)-right*Math.sin(basis))
      return active
    },
    update(yaw:number,heading:number,dt:number,active:boolean){
      const elapsed=Math.min(.12,Math.max(0,dt))
      const manualWait=now()<resumeAt
      if(active&&!manualWait)tracking=true
      if(!tracking||manualWait)return yaw
      const difference=angleDiff(yaw,heading)
      if(!active&&Math.abs(difference)<.01){tracking=false;return heading}
      return yaw+difference*(1-Math.exp(-rate*elapsed))
    },
  }
}
