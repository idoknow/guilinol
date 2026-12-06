// IDOK-550: a walker wedged between a verge kerb slope and a hedge wall must keep walking along the
// crease, while plain walls, wall corners and too-steep slopes stay blocked.
import assert from 'node:assert/strict'
import test from 'node:test'
import {readFileSync} from 'node:fs'
import R from '@dimforge/rapier3d-compat'
import {walkConfig as cfg} from './config.ts'
import {escapeCrease} from './crease-escape.ts'

await R.init()

const norm=v=>{const l=Math.hypot(...v);return v.map(c=>c/l)}
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]]

function scene({slope,wall,wall2}){
  const world=new R.World({x:0,y:cfg.gravity,z:0})
  const controller=world.createCharacterController(cfg.skin)
  controller.setMaxSlopeClimbAngle(cfg.slope);controller.setMinSlopeSlideAngle(cfg.slope)
  controller.enableAutostep(cfg.step,cfg.stepWidth,false);controller.enableSnapToGround(cfg.snap)
  if(slope){
    // A large triangle in the plane through the origin with the given normal.
    const n=norm(slope),u=norm(cross(n,Math.abs(n[1])>.9?[1,0,0]:[0,1,0])),w=cross(n,u),S=40
    const pt=(a,b)=>[u[0]*a+w[0]*b,u[1]*a+w[1]*b,u[2]*a+w[2]*b]
    const verts=new Float32Array([...pt(-S,-S),...pt(S,-S),...pt(0,S)])
    world.createCollider(R.ColliderDesc.trimesh(verts,new Uint32Array([0,1,2])))
  }
  for(const wl of [wall,wall2].filter(Boolean)){
    // Wall face through the origin, solid behind the face (away from the normal).
    const n=norm([wl[0],0,wl[2]]),yaw=Math.atan2(n[0],n[2]),hz=.6
    world.createCollider(R.ColliderDesc.cuboid(20,1.2,hz).setTranslation(-n[0]*hz,.6,-n[2]*hz).setRotation({x:0,y:Math.sin(yaw/2),z:0,w:Math.cos(yaw/2)}))
  }
  // Start 1 m out from the wall faces, above the slope.
  let sx=0,sz=0
  for(const wl of [wall,wall2].filter(Boolean)){const n=norm([wl[0],0,wl[2]]);sx+=n[0];sz+=n[2]}
  const n=slope?norm(slope):[0,1,0],sy=-(n[0]*sx+n[2]*sz)/n[1]+1.5
  const capsule=world.createCollider(R.ColliderDesc.capsule(cfg.height/2-cfg.radius,cfg.radius).setTranslation(sx,sy,sz))
  world.step()
  return {world,controller,capsule}
}

// Settle the walker into the scene: fall, then push toward the given direction until contact.
function settle({world,controller,capsule},push){
  for(let i=0;i<120;i++){
    controller.computeColliderMovement(capsule,{x:push[0]*.05,y:-.2,z:push[1]*.05})
    const m=controller.computedMovement(),t=capsule.translation()
    capsule.setTranslation({x:t.x+m.x,y:t.y+m.y,z:t.z+m.z});world.step()
  }
}

function stepOnce({world,controller,capsule},dir,useEscape){
  const desired={x:dir[0]*.15,y:-.0078,z:dir[1]*.15}
  controller.computeColliderMovement(capsule,desired)
  let move=controller.computedMovement()
  if(useEscape)move=escapeCrease(controller,capsule,desired,move)??move
  const t=capsule.translation()
  capsule.setTranslation({x:t.x+move.x,y:t.y+move.y,z:t.z+move.z});world.step()
  return move
}

function walk(sc,dir,ticks,useEscape){
  const a=sc.capsule.translation()
  for(let i=0;i<ticks;i++)stepOnce(sc,dir,useEscape)
  const b=sc.capsule.translation()
  return {dist:Math.hypot(b.x-a.x,b.z-a.z),rise:b.y-a.y}
}

// Real colliders captured at the airport landside stall: road and verge-kerb trimesh plus the hedge cuboid.
const fixture=JSON.parse(readFileSync(new URL('./crease-escape.fixture.json',import.meta.url),'utf8'))
function stallScene(){
  const world=new R.World({x:0,y:cfg.gravity,z:0})
  const controller=world.createCharacterController(cfg.skin)
  controller.setMaxSlopeClimbAngle(cfg.slope);controller.setMinSlopeSlideAngle(cfg.slope)
  controller.enableAutostep(cfg.step,cfg.stepWidth,false);controller.enableSnapToGround(cfg.snap)
  for(const [,v] of fixture.triangles)world.createCollider(R.ColliderDesc.trimesh(new Float32Array(v),new Uint32Array([0,1,2])))
  for(const b of fixture.boxes){
    const [x,y,z]=b.centre,[hx,hy,hz]=b.half,[qx,qy,qz,qw]=b.rotation
    world.createCollider(R.ColliderDesc.cuboid(hx,hy,hz).setTranslation(x,y,z).setRotation({x:qx,y:qy,z:qz,w:qw}))
  }
  const capsule=world.createCollider(R.ColliderDesc.capsule(cfg.height/2-cfg.radius,cfg.radius).setTranslation(0,0,0))
  world.step()
  return {world,controller,capsule}
}
// Toward the next route waypoint (-25100.3, 5369.4).
const toWaypoint=norm([3.6,13])

test('walker is stuck at the recorded kerb/hedge crease without the escape', () => {
  assert.ok(walk(stallScene(),toWaypoint,30,false).dist<.05,'baseline should reproduce the stall')
})

test('escape walks out of the recorded kerb/hedge crease', () => {
  const r=walk(stallScene(),toWaypoint,30,true)
  assert.ok(r.dist>2.5,'walker should slide past the hedge end, moved '+r.dist.toFixed(2))
  assert.ok(Math.abs(r.rise)<.3,'walker should stay on the ground, rose '+r.rise.toFixed(3))
})

test('escape does not push through or climb a plain wall', () => {
  const sc=scene({slope:[0,1,0],wall:[-1,0,0]})
  settle(sc,[1,0])
  const before=sc.capsule.translation()
  const r=walk(sc,[1,0],60,true)
  const after=sc.capsule.translation()
  assert.ok(after.x<=before.x+.01,'no penetration')
  assert.ok(r.rise<.05,'no wall climb, rose '+r.rise.toFixed(3))
})

test('escape keeps a wall corner blocked', () => {
  const sc=scene({slope:[0,1,0],wall:[-1,0,0],wall2:[0,0,-1]})
  settle(sc,[.7,.7])
  const r=walk(sc,norm([1,0,1]).filter((_,i)=>i!==1),60,true)
  assert.ok(r.dist<.05&&r.rise<.05,'corner should stay blocked, moved '+r.dist.toFixed(2)+' rose '+r.rise.toFixed(3))
})

test('escape does not climb a slope steeper than the walk limit', () => {
  const sc=scene({slope:[-Math.sin(65*Math.PI/180),Math.cos(65*Math.PI/180),0]})
  settle(sc,[1,0])
  const r=walk(sc,[1,0],60,true)
  assert.ok(r.rise<.3,'steep slope must stay unclimbable, rose '+r.rise.toFixed(3))
})
