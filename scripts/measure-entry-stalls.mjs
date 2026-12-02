// IDOK-781: measure main-thread stalls while entering the world (单人模式), e.g. under 6x CPU throttling.
// usage: node scripts/measure-entry-stalls.mjs [cpuThrottle=6] [label=entry] [url-suffix=?verify&play=solo]
// Needs a built dist (vite build). Writes captures/entry-stalls/<label>.json (+ .png) and prints the entry trace:
// phase marks, the longest stall per phase, and per long task the shader programs linked inside it.
import {preview} from 'vite'
import {chromium} from 'playwright'
import {writeFileSync} from 'node:fs'
import {mkdirSync} from 'node:fs'
const [rate='6',label='entry',suffix='?verify&play=solo']=process.argv.slice(2)
mkdirSync('captures/entry-stalls',{recursive:true})
const server=await preview({root:'web',configFile:'web/vite.config.ts',logLevel:'error',preview:{host:'127.0.0.1',port:0}})
const port=server.httpServer.address().port
const browser=await chromium.launch({args:['--use-angle=swiftshader','--enable-unsafe-swiftshader','--disable-renderer-backgrounding','--disable-background-timer-throttling']})
const t0=Date.now()
try{
  const ctx=await browser.newContext({viewport:{width:844,height:390},deviceScaleFactor:1,hasTouch:true,isMobile:false})
  await ctx.addInitScript(()=>{
    try{sessionStorage.setItem('glol.portraitOk','1')}catch{}
    window.__lt=[];window.__lost=[]
    new PerformanceObserver(list=>{for(const e of list.getEntries())window.__lt.push([Math.round(e.startTime),Math.round(e.duration)])}).observe({type:'longtask',buffered:true})

    window.__gl=[]
    const P=WebGL2RenderingContext.prototype,names=new WeakMap(),pn=new WeakMap(),linked=new WeakMap()
    const ss=P.shaderSource;P.shaderSource=function(sh,src){const m=/#define SHADER_NAME (.*)/.exec(src);const t=/#define SHADER_TYPE (.*)/.exec(src);names.set(sh,(m?.[1]||t?.[1]||'?')+(src.includes('DEPTH_PACKING')?':depth':'')+(src.includes('USE_SHADOWMAP')?':shadow':'')+(src.includes('USE_INSTANCING')?':inst':''));return ss.call(this,sh,src)}
    const as=P.attachShader;P.attachShader=function(p,sh){if(names.has(sh)&&!pn.has(p))pn.set(p,names.get(sh));return as.call(this,p,sh)}
    const lp=P.linkProgram;P.linkProgram=function(p){linked.set(p,performance.now());return lp.call(this,p)}
    const gp=P.getProgramParameter;P.getProgramParameter=function(p,k){const t=performance.now();const r=gp.call(this,p,k);const d=performance.now()-t;if(k===0x8B82||k===0x8B86){if(d>2||k===0x8B82)window.__gl.push([Math.round(t),Math.round(d),k===0x8B82?'LINK':'UNIF',pn.get(p)||'?',Math.round(t-(linked.get(p)??t))])}return r}
    addEventListener('webglcontextlost',e=>window.__lost.push(performance.now()),true)
  })
  const page=await ctx.newPage()
  const errors=[];page.on('pageerror',e=>errors.push(e.message))
  page.on('console',m=>{if(m.type()==='error')errors.push('console: '+m.text().slice(0,200))})
  const cdp=await ctx.newCDPSession(page)
  await cdp.send('Emulation.setCPUThrottlingRate',{rate:Number(rate)})
  await cdp.send('Profiler.enable');await cdp.send('Profiler.setSamplingInterval',{interval:2000})
  await page.goto(`http://127.0.0.1:${port}/${suffix}`,{waitUntil:'commit'})
  await cdp.send('Profiler.start')
  const anchor=await page.evaluate(()=>performance.now())
  await page.waitForFunction(()=>window.viewer?.walk?.active&&![1,2].includes(window.__loading?.level),null,{timeout:560000,polling:500})
  const readyAt=await page.evaluate(()=>performance.now())
  await page.waitForTimeout(3000);await page.screenshot({path:`captures/entry-stalls/${label}.png`,timeout:180000}).catch(()=>{})
  const {profile}=await cdp.send('Profiler.stop')
  const {lt,marks,lost,gl}=await page.evaluate(()=>({gl:window.__gl,lt:window.__lt,lost:window.__lost,marks:performance.getEntriesByType('mark').filter(m=>m.name.startsWith('glol:entry')).map(m=>[m.name,Math.round(m.startTime)])}))
  // map samples to page time
  const nodes=new Map(profile.nodes.map(n=>[n.id,n]));const parent=new Map()
  for(const n of profile.nodes)for(const c of n.children??[])parent.set(c,n.id)
  let t=profile.startTime;const samples=[]
  profile.samples.forEach((id,i)=>{t+=profile.timeDeltas[i];samples.push([anchor+(t-profile.startTime)/1000,id])})
  const big=lt.filter(([,d])=>d>=150).sort((a,b)=>b[1]-a[1])
  const report=[]
  for(const [s,d] of big.slice(0,12)){
    const incl=new Map(),self=new Map()
    for(const [ts,id] of samples){if(ts<s||ts>s+d)continue
      const n=nodes.get(id);const k=fr(n);self.set(k,(self.get(k)??0)+1)
      const seen=new Set();let cur=id;while(cur){const f=fr(nodes.get(cur));if(!seen.has(f)){seen.add(f);incl.set(f,(incl.get(f)??0)+1)};cur=parent.get(cur)}}
    const top=m=>[...m].filter(([k])=>!/^\((root|program|idle)\)/.test(k)).sort((a,b)=>b[1]-a[1]).slice(0,14)
    report.push({start:s,dur:d,incl:top(incl),self:top(self).slice(0,6)})
  }
  function fr(n){const c=n.callFrame;return `${c.functionName||'(anon)'} ${c.url.replace(/^.*\//,'')}:${c.lineNumber+1}`}
  const entry=await page.evaluate(()=>window.__entryTrace?.());const out={entry,label,rate,readyAt:Math.round(readyAt),wall:Date.now()-t0,lost,marks,longTasks:lt.length,top:big.slice(0,20),report,gl,errors:errors.slice(0,10)}
  writeFileSync(`captures/entry-stalls/${label}.json`,JSON.stringify(out,null,1))
  console.log(JSON.stringify({label,rate,readyAt:out.readyAt,lost,marks:entry?.marks,worst:entry?.worst,stalls:entry?.stalls},null,1))
}finally{await browser.close();await server.close()}
