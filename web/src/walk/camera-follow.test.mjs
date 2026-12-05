import assert from 'node:assert/strict'
import test from 'node:test'
import {createFootCameraFollow} from './camera-follow.ts'

test('camera follows a fixed movement heading without rotating held movement',()=>{
  const follow=createFootCameraFollow()
  const basis=follow.movementYaw(0,true)
  let yaw=0
  for(let frame=0;frame<60;frame++){
    yaw=follow.update(yaw,-Math.PI/2,1/60,true)
    assert.equal(follow.movementYaw(yaw,true),basis)
  }
  assert.ok(Math.abs(yaw+Math.PI/2)<.02)
  assert.equal(follow.movementYaw(yaw,false),yaw)
})

test('manual look pauses follow and changes the movement basis',()=>{
  let now=0
  const follow=createFootCameraFollow(4.5,()=>now)
  follow.movementYaw(0,true)
  let yaw=follow.update(0,Math.PI/2,1/60,true)
  follow.manualLook(yaw+.4)
  yaw+=.4
  const manualYaw=yaw
  assert.equal(follow.movementYaw(yaw,true),yaw)
  for(let frame=0;frame<60;frame++){
    now+=1000/60
    if(now>=450)break
    yaw=follow.update(yaw,-1,1/60,true)
  }
  assert.equal(yaw,manualYaw)
  now=500
  for(let frame=0;frame<60;frame++)yaw=follow.update(yaw,-1,1/60,true)
  assert.ok(yaw<-.8)
})

test('manual pause ends on wall time even with a slow frame',()=>{
  let now=0
  const follow=createFootCameraFollow(4.5,()=>now)
  follow.movementYaw(0,true)
  follow.manualLook(0)
  now=600
  assert.ok(follow.update(0,1,.12,true)>0)
})

test('follow uses shortest rotation and stays close across frame rates',()=>{
  const angle=(fps)=>{
    const follow=createFootCameraFollow()
    follow.movementYaw(Math.PI-.1,true)
    let yaw=Math.PI-.1
    for(let frame=0;frame<fps;frame++)yaw=follow.update(yaw,-Math.PI+.1,1/fps,true)
    return yaw
  }
  const slow=angle(30),fast=angle(120)
  assert.ok(slow>Math.PI)
  assert.ok(Math.abs(slow-fast)<1e-9)
})

test('reset stops automatic camera movement',()=>{
  const follow=createFootCameraFollow()
  follow.movementYaw(0,true)
  follow.update(0,1,.1,true)
  follow.reset(.3)
  assert.equal(follow.update(.3,1,.1,false),.3)
})
