import {chromium} from 'playwright'
import {mkdir} from 'node:fs/promises'
await mkdir('captures/idok-1237',{recursive:true})
const X=-832.5350098747963, Z=874.6895267766645
const b=await chromium.launch({args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']})
const p=await b.newPage({viewport:{width:960,height:600}})
p.on('pageerror',e=>console.log('PAGEERR',e.message.slice(0,160)))
await p.route('**/favicon.ico',r=>r.fulfill({status:204}))
await p.goto('http://127.0.0.1:5199/?verify&mode=walk&flow=0',{waitUntil:'domcontentloaded',timeout:120000})
await p.waitForFunction(()=>window.viewer?.walk?.active,null,{timeout:120000})
await p.evaluate(async({X,Z})=>{const w=window.viewer.walk;const ac=new AbortController();const t=setTimeout(()=>ac.abort(),55000);await w.enter(X,Z,0,'repro',true,ac.signal);clearTimeout(t)},{X,Z})
await p.waitForFunction(()=>!window.viewer.stream.pending.size,null,{timeout:60000}).catch(()=>{})
await p.waitForTimeout(600)
const snap=()=>p.evaluate(()=>{const w=window.viewer.walk;const q=w.probe();return{x:+q.x.toFixed(2),z:+q.z.toFixed(2),foot:+q.foot.toFixed(2),g:q.grounded,wet:q.wet,bw:q.blockedWater,sw:q.swim.inWater,wy:q.swim.waterY,dep:+q.swim.depth.toFixed(2),ph:q.swim.phase,sk:q.surfaceKind,sy:q.surfaceY==null?null:+q.surfaceY.toFixed(2),spd:+q.planarSpeed.toFixed(2)}})
console.log('START',JSON.stringify(await snap()))
// step east in 1m increments, 1s sim each, watch for the water trap
for(let i=0;i<12;i++){
  const r=await p.evaluate(async()=>{const w=window.viewer.walk;const a=w.probe();w.drive(1,0);for(let k=0;k<10;k++)w.tick(.1);w.drive(0,0);const q=w.probe();return{moved:+Math.hypot(q.x-a.x,q.z-a.z).toFixed(2),x:+q.x.toFixed(2),z:+q.z.toFixed(2),foot:+q.foot.toFixed(2),g:q.grounded,wet:q.wet,bw:q.blockedWater,sw:q.swim.inWater,wy:q.swim.waterY,dep:+q.swim.depth.toFixed(2),ph:q.swim.phase,sk:q.surfaceKind,sy:q.surfaceY==null?null:+q.surfaceY.toFixed(2)}})
  console.log('E'+i,JSON.stringify(r))
  if(r.bw||r.sw||r.foot<145){await p.screenshot({path:'captures/idok-1237/trap.png'});break}
}
// try to escape by driving all 4 directions from current spot
for(const [l,dx,dz] of [['N',0,-1],['S',0,1],['E',1,0],['W',-1,0]]){
  const r=await p.evaluate(async({dx,dz})=>{const w=window.viewer.walk;const a=w.probe();w.drive(dx,dz);for(let k=0;k<20;k++)w.tick(.1);w.drive(0,0);const q=w.probe();return{moved:+Math.hypot(q.x-a.x,q.z-a.z).toFixed(2),bw:q.blockedWater,sw:q.swim.inWater,foot:+q.foot.toFixed(2)}},{dx,dz})
  console.log('ESC_'+l,JSON.stringify(r))
}
console.log('UNSTUCK',JSON.stringify(await p.evaluate(()=>window.viewer.walk.findUnstuck())))
await b.close()
