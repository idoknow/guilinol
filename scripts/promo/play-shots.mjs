// IDOK-750 gameplay promo shot list (order = film order). World metres: +x east, +z south, y up.
// dur = seconds used in the cut; play.mjs renders dur × 1.5 for trimming room.
// ui: 'none' films the bare canvas; otherwise the always-on HUD is hidden and the feature's own UI stays.
// setup(ctx) gets the game into the scene; frame(ctx,f,u) drives inputs before each frame (u = 0..1).

// Always-on HUD; feature UIs (fishing, cards, mifen, missions, duty, drone RC, photo bar) are separate nodes.
export const HIDE_HUD = `body :is(.hud-me,.btn-unstuck,.btn-feedback,.btn-mode,.sky-ui,.render-entry,.render-pop,.toast,output,.hint,
.minimap,.road-name,.dock,.keys-card,.hud-stats,footer,.cb-ui,.cb-fx,.hotbar,.ld-corner,.walk-ui,.emote-toggle,.chat-dock,
.update-pill,.summit-pill,.ach-toast,.ach-toasts,[class*=ach-toast],.vehicle-action,.spot-card,.coach,.walk-toast,.account-entry,.mp-status){display:none!important}`

const lerp=(a,b,t)=>a.map((v,i)=>v+(b[i]-v)*t)
const smooth=t=>t*t*(3-2*t)
// Two- or three-key camera move: keys [{eye,look}], eased.
function path(keys,u,ease=smooth){
  const e=ease(u)
  if(keys.length===2)return {eye:lerp(keys[0].eye,keys[1].eye,e),look:lerp(keys[0].look,keys[1].look,e)}
  const t=e*(keys.length-1), i=Math.min(keys.length-2,Math.floor(t)), l=t-i
  return {eye:lerp(keys[i].eye,keys[i+1].eye,l),look:lerp(keys[i].look,keys[i+1].look,l)}
}
// Hold W/A/D to steer the player's vehicle toward the next waypoint (route = [[x,z],...]).
const steer=(ctx,route,kmh)=>ctx.ev(([route,speed])=>{
  const w=window.viewer.walk, s=(window.__steer??={i:0}), held=(window.__promoKeys??=new Set())
  const press=(code,on)=>{if(held.has(code)===on)return;on?held.add(code):held.delete(code);window.dispatchEvent(new KeyboardEvent(on?'keydown':'keyup',{code}))}
  const p=w.position
  while(s.i<route.length-1&&Math.hypot(route[s.i][0]-p.x,route[s.i][1]-p.z)<4)s.i++
  const [x,z]=route[s.i], a=Math.atan2(-(x-p.x),-(z-p.z))-w.heading, err=Math.atan2(Math.sin(a),Math.cos(a))
  press('KeyA',err>.04);press('KeyD',err<-.04)
  const want=Math.abs(err)>.4?speed*.4:speed
  press('KeyW',w.speed<want);press('KeyS',w.speed>want+.5)
},[route,kmh/3.6])

// Tested e-bike route (scripts/ride-path.json): Jiefang Rd east to the bridge.
const RIDE=[[-537,-80.7],[-511,-74.7],[-490,-67.7],[-463,-58.7],[-378,-29.7],[-347,-18.7],[-303,-3.7],[-261,10.3],[-197,32.3],[-75,78]]
const ELEPHANT_LOOK=[-855,160,1104]
// Panned ~15° left of the hill so 象鼻山 sits in the right third and the title has open sky/water.
const ELEPHANT_LOOK_R=[-872,159,1150]
// Tested car route (IDOK-159 s11) along Jiefang Rd toward the bridge.
const CAR_ROUTE=[[-443,-62],[-457,-66],[-475,-72],[-491,-77],[-410,-48],[-378,-25],[-347,-14],[-303,1],[-261,15],[-197,37],[-75,78]]

export const shots = [
  // ---- 开场：象鼻山（封面同机位）----
  {id:'p01',title:'象鼻山 开场',dur:5,hour:7.6,ui:'none',traffic:false,radius:1200,
    keys:[{eye:[-686,151.2,1222],look:[-866,159,1172]},{eye:[-694,151,1188],look:ELEPHANT_LOOK_R}],
    async setup(ctx){await ctx.walkTo(-640,1180);for(const u of [1,.5,0]){await ctx.cam({...path(this.keys,u),fov:48});await ctx.settle(6)}},
    frame(ctx,f,u){return ctx.cam({...path(this.keys,u),fov:48})}},

  // ---- 玩法 ----
  {id:'p02',title:'坐竹筏游漓江',dur:3.5,hour:9,ui:'none',radius:900,
    async setup(ctx){
      await ctx.walkTo(-156,156)
      await ctx.pump(()=>{const b=document.querySelector('.vehicle-action');if(b&&b.textContent.includes('上船')&&!/^F /.test(b.textContent))b.click();return window.viewer.walk.vehicle==='boat'},'board raft',60000)
      for(let i=0;i<20*30;i++){await ctx.run(1000/30);if(i%60===0&&await ctx.ev(()=>window.viewer.walk.speed>.5))break}
      await ctx.cam({follow:{offset:[6,2.2,-5],look:[2,.8],smooth:.15},fov:50}); await ctx.settle(6)
    }},
  {id:'p03',title:'骑电驴',dur:3,hour:15,ui:'none',params:{stunt:'1'},
    async setup(ctx){
      await ctx.mount('bike',[-490,-67.7])
      await ctx.ev(()=>{const e=window.viewer.walk.ebike;e?.setPark?.(false,true);e?.setKickstand?.(false,true);e?.setGear?.(3)})
      await ctx.cam({follow:{offset:[1.5,1.3,-5.5],look:[1.5,.9],smooth:.25},fov:50})
      for(let i=0;i<120;i++){await steer(ctx,RIDE,25);await ctx.run(1000/30)}
    },
    async frame(ctx,f){await steer(ctx,RIDE,25)}},
  {id:'p04',title:'开车跑出租',dur:3,hour:16,params:{solo:'1'},routes:[['**/api/**',r=>r.fulfill({status:404})]],
    async setup(ctx){
      await ctx.mount('car',[-433,-59],'开车')
      await ctx.ev(()=>{const m=window.viewer.game.missions;m.abandon?.();m.start('taxi-01')})
      for(let i=0;i<60;i++){await steer(ctx,CAR_ROUTE,40);await ctx.run(1000/30)}
    },
    frame(ctx){return steer(ctx,CAR_ROUTE,40)}},
  {id:'p05',title:'坐公交',dur:3,hour:10,ui:'feature',css:'.bus-dock{display:none!important}',
    async setup(ctx){
      await ctx.ev(()=>window.viewer.bus.summonBusToStop('2',4))
      await ctx.ev(()=>window.viewer.bus.teleportToStop('2',4)); await ctx.settle(8)
      await ctx.pump(()=>window.viewer.bus.snapshot().boardCandidate,'bus candidate',60000)
      await ctx.ev(()=>window.viewer.bus.board())
      await ctx.pump(()=>window.viewer.bus.snapshot().phase==='seated','seated',60000)
      await ctx.ev(()=>window.viewer.bus.advanceActiveToStop?.(5,200))
      await ctx.ev(()=>window.viewer.bus.toggleView?.())
      for(let i=0;i<90;i++)await ctx.run(1000/30)
    }},
  {id:'p06',title:'米粉店经营',dur:3.5,hour:12,params:{mifen:''},
    storage:{'glol.mifen.story.v1':{version:1,unlocked:true,completedBeats:['meet'],lastChoices:{}}},
    async setup(ctx){
      await ctx.pump(()=>window.viewer.mifen,'mifen',60000)
      await ctx.ev(async()=>{const m=window.viewer.mifen;await m.ensureLoaded?.();await window.viewer.mifen.teleportToShop()}); await ctx.settle(8)
      await ctx.pump(()=>typeof window.viewer.mifen.walkToStation==='function','mifen controller',60000)
      await ctx.ev(async()=>{const m=window.viewer.mifen;await m.walkInside('front');for(let i=0;i<3;i++)m.spawnCustomerNow()})
      for(let i=0;i<60;i++)await ctx.run(1000/30)
      await ctx.ev(async()=>{const m=window.viewer.mifen;await m.walkInside('kitchen');await m.walkToStation('boil');m.interactStation('boil')})
      await ctx.pump(()=>document.querySelector('.mifen-cook-panel'),'cook panel',30000)
    },
    frame(ctx){return ctx.ev(()=>{const p=document.querySelector('.mifen-cook-panel');if(!p||window.__locked)return
      const pos=+p.dataset.boilPos,lo=+p.dataset.boilGoldMin,hi=+p.dataset.boilGoldMax
      if(pos>lo+(hi-lo)*.3&&pos<hi){p.querySelector('[data-action=lock-boil]')?.click();window.__locked=1}})}},
  {id:'p08',title:'漓江钓鱼',dur:3.5,hour:17.4,
    async setup(ctx){
      await ctx.tap('Digit4'); await ctx.pump(()=>window.fishing?.teleportToSpot,'fishing api',60000)
      await ctx.tap('Space'); await ctx.pump(()=>window.fishing.state().stage==='idle','fishing idle',30000)
      await ctx.ev(()=>window.fishing.teleportToSpot('lijiang_xiangbi',0)); await ctx.settle(10); await ctx.dismiss()
      await ctx.cam({follow:{offset:[4.2,1.9,2.4],look:[6,1.1],smooth:.2},fov:50})
      await ctx.tap('Digit4'); await ctx.pump(()=>window.fishing.state().stage==='equip','equip',30000)
    },
    async frame(ctx,f){
      if(f===2)await ctx.key('Space')
      if(f===22)await ctx.key('Space',false)
      if(f===60)await ctx.ev(()=>{window.fishing.setSeed(1);window.fishing.forceHit()})
      if(f===68)await ctx.tap('Space',40)
      if(f>75)await ctx.ev(()=>{const s=window.fishing.state(),on=s.tension<.6,held=(window.__promoKeys??=new Set())
        if(on!==held.has('Space')){on?held.add('Space'):held.delete('Space');window.dispatchEvent(new KeyboardEvent(on?'keydown':'keyup',{code:'Space'}))}})
    }},
  {id:'p09',title:'桂林牌局',dur:3,hour:14,params:{cardgfx:'0'},
    async setup(ctx){
      await ctx.pump(()=>document.querySelector('.dock-cards'),'cards dock',60000)
      await ctx.ev(()=>document.querySelector('.dock-cards').onclick(new MouseEvent('click')))
      await ctx.pump(()=>window.cardsDebug&&document.querySelector('.cards-root .cards-panel'),'cards',60000)
      await ctx.ev(()=>{const c=window.cardsDebug;c.seed(31);c.fund(30000);c.open('mahjong');c.start('mahjong',50)})
      await ctx.pump(()=>document.querySelectorAll('.cd-hand .cd-card').length>=13,'hand',60000)
      for(let i=0;i<30;i++)await ctx.run(1000/30)
    },
    frame(ctx,f){return ctx.ev(f=>{const c=window.cardsDebug,s=c.state()
      if(s.turn===0&&s.phase==='discard'&&f-(window.__lastDiscard??-99)>24){
        if(s.actions?.includes?.('hu'))c.action('hu');else{const n=document.querySelectorAll('.cd-hand .cd-card').length;c.select(n-1);c.action('discard')}
        window.__lastDiscard=f}},f)}},
  {id:'p10',title:'辅警执勤',dur:3,hour:11,params:{play:'solo'},
    async setup(ctx){
      await ctx.pump(()=>window.viewer.trafficDuty&&window.viewer.dutyTraffic,'duty api',60000)
      await ctx.walkTo(-268.5,24.8,0,'traffic-duty','解放桥')
      await ctx.pump(()=>{for(const s of ['.coach.in .coach-skip','.spot-card.show .card-close'])document.querySelector(s)?.click();return window.viewer.walk.shop?.getInteractDecision?.()?.action==='talk_officer'},'officer',90000,undefined,()=>({pos:window.viewer.walk.position,d:window.viewer.walk.shop?.getInteractDecision?.()}))
      await ctx.tap('KeyF')
      await ctx.pump(()=>{const d=document.querySelector('.td-story-dialog');(d?.querySelector('[data-td-story-choice]')??d?.querySelector('[data-td-story-action=next]'))?.click()
        return window.viewer.trafficDuty.getSnapshot().phase==='active'},'duty active',90000)
      for(let i=0;i<60;i++)await ctx.run(1000/30)
    },
    async frame(ctx,f){if(f===8)await ctx.tap('KeyQ',80);if(f===40)await ctx.key('KeyE');if(f===85)await ctx.key('KeyE',false)}},
  {id:'p11',title:'无人机航拍',dur:3.5,hour:10,css:'.drone-hint{display:none!important}',
    async setup(ctx){
      await ctx.walkTo(-265,15)
      await ctx.pump(()=>window.droneStart,'drone api',60000)
      await ctx.ev(()=>window.droneStart('fpv')); await ctx.pump(()=>document.body.dataset.drone==='rc','rc',30000)
      await ctx.ev(()=>window.droneChase({distance:5,height:1.6,side:1.2}))
      await ctx.ev(()=>window.droneStep(0.1,20))
      const y=await ctx.ev(()=>window.viewer.walk.position.y)
      await ctx.ev(y=>window.droneFlyTo(-262,y+14,10),y)
      await ctx.ev(()=>window.droneStep(0.1,5))
      await ctx.key('ArrowUp')
    },
    async frame(ctx,f){if(f===80){await ctx.key('ArrowUp',false);await ctx.key('KeyW')}await ctx.ev(()=>window.droneStep(1/30))}},
  {id:'p12',title:'直升机观光',dur:4,hour:16.5,ui:'none',params:{solo:'1'},
    routes:[['**/api/helicopter**',async r=>{
      const body=r.request().postDataJSON?.()??{}, now=await r.request().frame().evaluate(()=>Date.now()).catch(()=>Date.now())
      const mode='dynamic'
      const state=body.action==='ping'&&!globalThis.__heliJoined?{code:'OK',now,state:'idle',mine:null,ahead:0,eta:0,flight:null}
        : body.action==='join'?(globalThis.__heliJoined=1,{code:'OK',now,state:'queued',mine:{ticket:'t1',offered:true,mode},ahead:0,eta:0,flight:null})
        : {code:'OK',now,state:'flying',mine:{ticket:'t1',offered:true,mode},ahead:0,eta:0,flight:{t0:(globalThis.__heliT0??=now+3000),mode,version:'plaza-v2',passengerUid:0,seat:0}}
      await r.fulfill({json:state})}],
      ['**/api/me',r=>r.fulfill({json:{id:'promo',nickname:'桂林游客',uid:100001}})]],
    async setup(ctx){
      await ctx.walkTo(-805.9,256.8,-1.57)
      await ctx.pump(()=>document.querySelector('.heli-prompt'),'heli prompt',60000)
      await ctx.click('.heli-prompt')
      await ctx.pump(()=>{const i=document.querySelector('.heli-panel input[value=dynamic]');if(i)i.checked=true;document.querySelector('.heli-confirm')?.click();return window.viewer.heli?.active},'heli active',60000)
      await ctx.pump(()=>document.body.dataset.helicopter==='ascend','ascend',60000,undefined,()=>document.body.dataset.helicopter)
    },
    async frame(ctx,f){if(f===0)await ctx.cam({follow:{offset:[15,4.5,6],look:[0,1.8],smooth:.08},fov:50})}},
  {id:'p13',title:'相机拍照',dur:3,hour:17,css:'.photo-bar{opacity:1}',
    async setup(ctx){
      await ctx.page.on('download',d=>d.cancel().catch(()=>{}))
      await ctx.walkTo(-660,1185,1.18)
      await ctx.tap('Digit2'); await ctx.pump(()=>window.viewer.walk.handAnchor?.().children.some(c=>/^camera/.test(c.name)),'camera in hand',30000)
      await ctx.ev(()=>document.querySelector('.dock-photo')?.click()); await ctx.pump(()=>document.body.dataset.photo==='on','photo mode',30000)
      await ctx.click('[data-group=filter] [data-v="3"]')
      await ctx.cam({rel:[4.5,1.6,3.5],look:[-855,158,1104],fov:50})
    },
    async frame(ctx,f){if(f===80)await ctx.click('.photo-shutter')}},
  {id:'p14',title:'升旗敬礼',dur:3,hour:8,css:'.ceremony-dock,.ceremony-action{visibility:hidden!important}',routes:[['**/national-anthem*',r=>r.abort()]],
    async setup(ctx){
      await ctx.walkTo(-866,226,0)
      await ctx.pump(()=>{for(const s of ['.coach.in .coach-skip','.spot-card.show .card-close'])document.querySelector(s)?.click();document.body.removeAttribute('data-home');return window.viewer.flag?.probe().button},'flag button',90000,undefined,()=>({flag:window.viewer.flag?.probe?.(),pos:window.viewer.walk.position,overlay:[...document.querySelectorAll('dialog[open],.shop-overlay.show,.fx-drawer:not([hidden])')].map(e=>e.className),body:{...document.body.dataset},home:document.body.hasAttribute('data-home'),veh:window.viewer.walk.vehicle}))
      await ctx.click('.ceremony-action')
      await ctx.ev(()=>window.viewer.walk.emote.play(7))
      for(let i=0;i<30;i++)await ctx.run(1000/30)
    },
    frame(ctx,f,u){return ctx.cam({...path([{eye:[-858,156.5,232],look:[-869,163,223]},{eye:[-856,157.5,236],look:[-869,170,223]}],u),fov:45})}},

  // ---- 结尾：日月双塔夜景 ----
  {id:'p18',title:'日月双塔 夜',dur:6,hour:20.5,ui:'none',radius:1600,
    keys:[{eye:[-1130,200,560],look:[-977,170,631]},{eye:[-1180,280,780],look:[-900,165,560]}],
    async setup(ctx){await ctx.walkTo(-1060,560);for(const u of [1,.5,0]){await ctx.cam({...path(this.keys,u),fov:50});await ctx.settle(6)}},
    frame(ctx,f,u){return ctx.cam({...path(this.keys,u),fov:50})}},
]
// Cover stills: final p01 pose at three times of day.
for(const [id,hour,look] of [['cover',7.6],['cover-noon',12],['cover-dusk',17.8],['cover-noon2',12,[-864,159.5,1128]],['cover-dusk2',17.8,[-864,159.5,1128]]])
  shots.push({id,title:'封面 象鼻山 '+hour,dur:.1,hour,ui:'none',traffic:false,radius:1200,
    async setup(ctx){await ctx.walkTo(-640,1180);await ctx.cam({eye:[-694,151,1188],look:look??ELEPHANT_LOOK_R,fov:48});await ctx.settle(10)}})
