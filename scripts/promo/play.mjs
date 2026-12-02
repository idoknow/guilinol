// IDOK-750 gameplay promo renderer. Frame-exact capture of scripted gameplay, game UI included.
//
//   node scripts/promo/play.mjs                       # every shot in play-shots.mjs, 1920x1080 @30
//   node scripts/promo/play.mjs --shots p06,p08
//   node scripts/promo/play.mjs --still 0,.5,1 --scale .5   # storyboard frames only
//
// Time is virtual (Playwright clock): each output frame advances the game by exactly 1/fps.
// Frames come from CDP Page.captureScreenshot, so DOM UI (fishing bar, mahjong table, shop panels)
// is filmed together with the WebGL canvas; page.screenshot would wait for a real rAF and hang.
// Needs `npm run build` with the full world in public/world. On a Mac set QA_NATIVE_GPU=1.
import {chromium} from 'playwright'
import {preview} from 'vite'
import {mkdir, writeFile, rm} from 'node:fs/promises'
import {spawnSync} from 'node:child_process'
import {parseArgs} from 'node:util'
import {browserOptions} from '../qa-browser.mjs'
import {shots, HIDE_HUD} from './play-shots.mjs'

const {values:opt} = parseArgs({options:{
  shots:{type:'string'}, still:{type:'string'}, scale:{type:'string',default:'1'}, fps:{type:'string',default:'30'},
  out:{type:'string',default:'captures/promo-play'}, keep:{type:'boolean',default:false}, slack:{type:'string',default:'1.5'},
}})
const fps = Number(opt.fps), scale = Number(opt.scale)
const width = Math.round(1920*scale/2)*2, height = Math.round(1080*scale/2)*2
const stills = opt.still?.split(',').map(Number)
const wanted = opt.shots ? opt.shots.split(',') : shots.map(s=>s.id)
await mkdir(opt.out,{recursive:true})

const server = await preview({root:'web',configFile:'web/vite.config.ts',preview:{host:'127.0.0.1',port:0}})
const base = `http://127.0.0.1:${server.httpServer.address().port}/`
const browser = await chromium.launch(browserOptions())

function makeCtx(page, shot){
  const ctx = {
    page, shot, fps, width, height,
    ev:(fn,arg)=>page.evaluate(fn,arg),
    run:ms=>page.clock.runFor(ms),
    async pump(fn,what,timeout=90000,arg,debug){
      const end = Date.now()+timeout
      while(Date.now()<end){
        await page.clock.runFor(34)
        const ok=await page.evaluateHandle(fn,arg).then(async h=>{const v=await h.evaluate(x=>!!x);await h.dispose();return v}).catch(()=>false)
        if(ok)return true
        await new Promise(r=>setTimeout(r,20))
      }
      const info = debug ? ' '+JSON.stringify(await page.evaluate(debug).catch(e=>e.message)) : ''
      throw Error(`[${shot.id}] ${what} not reached in ${timeout/1000}s${info}`)
    },
    async settle(frames=4,timeout=60000){
      for(let i=0;i<frames;i++)await page.clock.runFor(34)
      await ctx.pump(()=>{const v=window.viewer;return !v.stats.pending&&!(v.stream.forest?.pending?.size)},'stream idle',timeout).catch(e=>console.log('  !',e.message))
    },
    held:new Set(),
    async key(code,down=true){
      if(down===ctx.held.has(code))return
      down?ctx.held.add(code):ctx.held.delete(code)
      await (down?page.keyboard.down(code):page.keyboard.up(code))
    },
    async tap(code,holdMs=60){await ctx.key(code,true);await page.clock.runFor(holdMs);await ctx.key(code,false)},
    click:sel=>page.evaluate(sel=>{const el=document.querySelector(sel);if(!el)return false;el.click();return true},sel),
    // Camera override: a static pose {eye,look,fov}, or {follow:{offset:[back,up,side],look:[ahead,up],smooth}}
    // that tracks the player/vehicle. null hands the camera back to the game.
    cam:pose=>page.evaluate(p=>{window.__promoCam=p},pose),
    async walkTo(x,z,yaw=0,reason='promo',name){
      await ctx.pump(([x,z,yaw,reason,name])=>window.viewer.walkTo(x,z,yaw,reason,name),'walkTo',60000,[x,z,yaw,reason,name])
      await ctx.settle(8)
      await ctx.dismiss()
    },
    dismiss:()=>page.evaluate(()=>{for(const s of ['.spot-card.show .card-close','.coach.in .coach-skip'])document.querySelector(s)?.click()}),
    // Board the nearest parked vehicle of `kind` whose action button mentions `label` (skips shared e-bikes etc).
    async mount(kind, near, label){
      const list = await page.evaluate(([k,[x,z]])=>[...window.viewer.walk.parked(k)].sort((a,b)=>Math.hypot(a[0]-x,a[2]-z)-Math.hypot(b[0]-x,b[2]-z)).slice(0,6),[kind,near])
      for(const p of list){
        await ctx.walkTo(p[0],p[2])
        const ok = await ctx.pump(([k,label])=>{
          const w=window.viewer.walk
          if(w.vehicle===k)return true
          const b=document.querySelector('.vehicle-action')
          if(b&&(!label||b.textContent.includes(label)))b.click()
          return w.vehicle===k
        },'mount '+kind,8000,[kind,label]).catch(()=>false)
        if(ok){console.log('  mounted',kind,p.map(Math.round).join(','));return}
      }
      throw Error(`[${shot.id}] could not mount ${kind} near ${near}`)
    },
  }
  return ctx
}

async function openPage(shot){
  const page = await browser.newPage({viewport:{width,height},deviceScaleFactor:1})
  page.on('pageerror',e=>console.log(`[${shot.id}] pageerror`,e.message))
  await page.route('**/stats.rcpd.cc/**',r=>r.fulfill({status:204}))
  await page.route('**/api/t',r=>r.fulfill({status:204}))
  await page.route('**/api/live',r=>r.fulfill({json:{online:42}}))
  for(const [pattern,handler] of shot.routes??[])await page.route(pattern,handler)
  if(shot.ws)await page.routeWebSocket(shot.ws[0],shot.ws[1])
  await page.addInitScript(([seed,storage])=>{
    let s = seed
    Math.random = ()=>{s=(Math.imul(s,1664525)+1013904223)>>>0;return s/4294967296}
    localStorage.setItem('glol.stamps','[]')
    for(const [k,v] of Object.entries(storage))localStorage.setItem(k,typeof v==='string'?v:JSON.stringify(v))
    // Camera override hook, applied right before the renderer reads the camera matrices.
    const install=()=>{
      const v=window.viewer; if(!v?.camera){requestAnimationFrame(install);return}
      const c=v.camera, orig=c.updateMatrixWorld.bind(c); let prev=null
      c.updateMatrixWorld=function(force){
        const p=window.__promoCam
        if(p){
          let eye=p.eye, look=p.look
          if(p.rel){const pos=v.walk.position;eye=[pos.x+p.rel[0],pos.y+p.rel[1],pos.z+p.rel[2]]}
          if(p.follow){
            const w=v.walk, pos=w.position, h=w.heading, [back,up,side]=p.follow.offset, [ahead,lup]=p.follow.look
            const fx=-Math.sin(h),fz=-Math.cos(h),rx=-fz,rz=fx
            eye=[pos.x-fx*back+rx*side,pos.y+up,pos.z-fz*back+rz*side]; look=[pos.x+fx*ahead,pos.y+lup,pos.z+fz*ahead]
            const k=p.follow.smooth??.2
            if(prev){eye=eye.map((e,i)=>prev.eye[i]+(e-prev.eye[i])*k);look=look.map((e,i)=>prev.look[i]+(e-prev.look[i])*k)}
          }
          prev={eye,look}
          c.position.set(...eye); c.lookAt(...look)
          if(p.fov&&c.fov!==p.fov){c.fov=p.fov;c.updateProjectionMatrix()}
          c.layers.disable(2)
        } else prev=null
        return orig(force)
      }
    }
    install()
  },[shot.seed??750, shot.storage??{}])
  await page.clock.install({time:new Date(shot.date??'2026-11-23T08:00:00+08:00')})
  const params = new URLSearchParams({verify:'',gfx:'high',smoke:'0',flow:'0',mode:'walk',time:String(shot.hour??12),
    weather:shot.weather??'clear',radius:String(shot.radius??700),traffic:shot.traffic===false?'0':'1',...shot.params})
  await page.goto(base+'?'+params.toString().replace(/=(&|$)/g,'$1'))
  const ctx = makeCtx(page,shot)
  await ctx.pump(()=>window.viewer?.stats.firstMs>0,'first frame',240000)
  await ctx.pump(()=>window.viewer.walk?.active,'walker',180000)
  await ctx.pump(()=>!document.querySelector('.ld-veil'),'loading veil',20000).catch(()=>{})
  await ctx.dismiss()
  await page.addStyleTag({content:shot.ui==='none'?'body>*:not(canvas){display:none!important}canvas{display:block!important}':HIDE_HUD+(shot.css??'')})
  await page.addStyleTag({content:'.ld-veil,#boot{display:none!important}'})
  return ctx
}

async function grab(cdp,file){
  const {data} = await cdp.send('Page.captureScreenshot',{format:'png',fromSurface:true})
  await writeFile(file,Buffer.from(data,'base64'))
}

for(const id of wanted){
  const shot = shots.find(s=>s.id===id); if(!shot)throw Error(`unknown shot ${id}`)
  const t0 = Date.now(), frames = Math.round(shot.dur*Number(opt.slack)*fps)
  console.log(`${shot.id} ${shot.title} ${frames}f ${width}x${height}`)
  const ctx = await openPage(shot)
  const cdp = await ctx.page.context().newCDPSession(ctx.page)
  const dir = `${opt.out}/${shot.id}`; await rm(dir,{recursive:true,force:true}); await mkdir(dir,{recursive:true})
  try{
    await shot.setup?.(ctx)
    console.log('  setup',((Date.now()-t0)/1000).toFixed(0)+'s')
    const at = new Set((stills??[]).map(u=>Math.round(u*(frames-1))))
    for(let f=0;f<frames;f++){
      const u = f/(frames-1)
      await shot.frame?.(ctx,f,u)
      await ctx.run(1000/fps)
      if(f%15===0&&(!stills||at.has(f)))await ctx.pump(()=>{const v=window.viewer;return !v.stats.pending},'stream',stills?60000:15000).catch(()=>{})
      if(stills&&!at.has(f))continue
      await grab(cdp,stills?`${opt.out}/${shot.id}-${u.toFixed(2).replace('.','')}.png`:`${dir}/${String(f).padStart(4,'0')}.png`)
    }
  }catch(e){console.log('  FAILED',e.message)}
  await ctx.page.close()
  if(!stills){
    const r=spawnSync('ffmpeg',['-y','-loglevel','error','-framerate',String(fps),'-i',`${dir}/%04d.png`,'-c:v','libx264','-preset','slow','-crf','12','-pix_fmt','yuv420p',`${opt.out}/${shot.id}.mp4`],{stdio:'inherit'})
    if(r.status!==0)console.log(`  ffmpeg failed for ${shot.id}`)
    if(!opt.keep)await rm(dir,{recursive:true,force:true})
  } else {
    await rm(dir,{recursive:true,force:true})
    // Storyboard row: this shot's stills side by side (scaled to 480 px wide each).
    const files = stills.map(u=>`${opt.out}/${shot.id}-${u.toFixed(2).replace('.','')}.png`)
    const inputs = files.flatMap(f=>['-i',f])
    spawnSync('ffmpeg',['-y','-loglevel','error',...inputs,'-filter_complex',files.map((_,i)=>`[${i}]scale=480:-2[s${i}]`).join(';')+';'+files.map((_,i)=>`[s${i}]`).join('')+`hstack=${files.length}`,`${opt.out}/row-${shot.id}.jpg`],{stdio:'inherit'})
  }
  console.log(`  done in ${((Date.now()-t0)/1000).toFixed(0)}s`)
}
await browser.close(); await server.close()
