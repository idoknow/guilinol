import {chromium} from 'playwright'
const X=-832.5350098747963, Z=874.6895267766645
const b=await chromium.launch({args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']})
const p=await b.newPage({viewport:{width:960,height:600}})
await p.route('**/favicon.ico',r=>r.fulfill({status:204}));p.on('console',m=>{const t=m.text();if(t.startsWith('DBG1237')||t.startsWith('DBGPRE'))console.log(t)})
await p.goto('http://127.0.0.1:5199/?verify&mode=walk&flow=0',{waitUntil:'domcontentloaded',timeout:120000})
await p.waitForFunction(()=>window.viewer?.walk?.active,null,{timeout:120000})
await p.evaluate(async({X,Z})=>{const w=window.viewer.walk;const ac=new AbortController();const t=setTimeout(()=>ac.abort(),55000);await w.enter(X,Z,0,'repro',true,ac.signal);clearTimeout(t)},{X,Z})
await p.waitForFunction(()=>!window.viewer.stream.pending.size,null,{timeout:60000}).catch(()=>{})
await p.waitForTimeout(600)
const snap=(l)=>p.evaluate((l)=>{const w=window.viewer.walk;const q=w.probe();return{l,x:+q.x.toFixed(2),foot:+q.foot.toFixed(2),g:q.grounded,wet:q.wet,bw:q.blockedWater,sw:q.swim.inWater,ph:q.swim.phase,sk:q.surfaceKind,resets:q.resets,kd:q.knockdown??q.down}},{l}).then(r=>console.log(JSON.stringify(r)))
await p.evaluate(async()=>{const w=window.viewer.walk;w.drive(1,0);for(let k=0;k<12;k++)w.tick(.1);w.drive(0,0)})
await snap('trap')
// release input, let knockdown recover
await p.evaluate(async()=>{const w=window.viewer.walk;for(let k=0;k<60;k++)w.tick(.1)})
await snap('after6s_idle')
await p.evaluate(async()=>{const w=window.viewer.walk;for(let k=0;k<60;k++)w.tick(.1)})
await snap('after12s_idle')
// gentle push 3s
await p.evaluate(async()=>{const w=window.viewer.walk;w.drive(0,-1);for(let k=0;k<30;k++)w.tick(.1);w.drive(0,0)})
await snap('after_pushN')
await b.close()
