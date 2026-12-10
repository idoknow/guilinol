// 龟龟打车全程（IDOK-840）：叫车 → 上车 → 地图选路 → 过场传送 → 下车。
// 先 `npx vite preview web --config web/vite.config.ts --port 4840`，再 `BASE=http://127.0.0.1:4840 node scripts/verify-taxi.mjs <截图目录>`。
// `OWNERSHIP=1` 时带 `?debug` 打开状态所有权断言，结束时要求没有越权写入（IDOK-929）。
import assert from 'node:assert/strict'
import {mkdirSync} from 'node:fs'
import {chromium} from 'playwright-core'

const out = process.argv[2]??'captures/taxi', base = process.env.BASE??'http://127.0.0.1:4840'
const ownership = process.env.OWNERSHIP==='1'
const [width,height] = (process.env.VIEWPORT??'1280x720').split('x').map(Number), touch = width<900
mkdirSync(out,{recursive:true})
const browser = await chromium.launch({executablePath:process.env.CHROMIUM??'/usr/bin/chromium',args:['--use-angle=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist']})
try {
  const page = await browser.newPage({viewport:{width,height},hasTouch:touch,isMobile:touch}), errors = []
  page.setDefaultTimeout(240000)
  page.on('pageerror',error=>errors.push(String(error)))
  page.on('console',m=>{if(/taxi/.test(m.text())) console.log('  console',m.text().slice(0,200))})
  await page.addInitScript(()=>sessionStorage.setItem('glol.portraitOk','1'))
  await page.goto(`${base}/?verify&mode=walk&play=solo${ownership?'&debug':''}`,{timeout:240000})
  const wait = (fn,arg,timeout = 240000)=>page.waitForFunction(fn,arg,{polling:200,timeout})
  await wait(()=>window.viewer?.walk?.active&&window.viewer.tour?.taxiMap&&!document.querySelector('.ld-veil:not([hidden])')&&(document.querySelector('#boot')?.hidden??true))
  await page.evaluate(()=>window.viewer.setRenderRange?.(1))
  const shot = name=>page.screenshot({path:`${out}/${name}.png`,timeout:240000})
  const probe = ()=>page.evaluate(()=>window.viewer.taxi.probe)
  // 软件渲染只有 1–2 FPS：自己按 0.05 s 推进，画面仍由正常循环画
  // IDOK-1165：车由街面车辆核心驾驶时（probe.core）只有游戏循环推进它，手动 tick 不动车：改为等真实帧
  const run = async(phase,seconds = 30)=>{
    if(await page.evaluate(()=>window.viewer.taxi.probe.core)){
      await wait(phase=>window.viewer.taxi.phase===phase,phase,Math.max(240000,seconds*20000)).catch(()=>{})
      return page.evaluate(()=>[window.viewer.taxi.phase,0])
    }
    return page.evaluate(([phase,seconds])=>{const t = window.viewer.taxi; let n = 0; while(t.phase!==phase&&n<seconds*20){t.tick(.05); n++} return [t.phase,n/20]},[phase,seconds])
  }
  const advance = seconds=>page.evaluate(seconds=>{for(let n = 0;n<seconds*20;n++) window.viewer.taxi.tick(.05)},seconds)
  // 上下车逐帧记录（IDOK-944）：人可见时每 0.05 s 水平最多挪 0.3 米、上下最多 0.2 米（不闪现），门要开到底再关上
  const trace = until=>page.evaluate(until=>{
    const t = window.viewer.taxi, f = window.viewer.walk.heli.figure, seen = []
    let last = null, jump = 0, rise = 0, at = '', door = 0, closed = 1, n = 0
    while(t.phase!==until&&n<600) {
      t.tick(.05); n++
      const d = t.probe.door; door = Math.max(door,d); if(door>.95) closed = Math.min(closed,d)
      if(f.visible) {const p = f.position.clone(); if(last){jump = Math.max(jump,Math.hypot(p.x-last.x,p.z-last.z)); const dy = Math.abs(p.y-last.y); if(dy>rise){rise = dy; at = `${t.phase}@${n}`}} last = p; seen.push(n)} else last = null
    }
    return {phase:t.phase,seconds:n/20,jump,rise,at,door,closed,visible:seen.length/20}
  },until)
  const step = text=>console.log(`${(performance.now()/1000).toFixed(0)}s ${text}`)

  // 王城是步行区：车停到外面的路边并带路；再换到十字街北的中山中路叫一次
  const far = await page.evaluate(async()=>{const v = window.viewer, ok = await v.taxi.hail(), p = v.taxi.probe; const nav = v.tour.nav.target?.name; v.taxi.cancel(); return {ok,gap:Math.hypot(p.car.x-v.walk.position.x,p.car.z-v.walk.position.z),nav}})
  step('从步行区叫车 '+JSON.stringify(far)); assert.equal(far.ok,true); assert.equal(far.nav,'龟龟打车上车点')
  await run('idle',30); assert.equal(await page.evaluate(()=>window.viewer.tour.nav.target),null)
  // IDOK-985/IDOK-1060: 店铺模块加载后旗标留在 '0'（直升机观光掠过米粉店就会触发），不能挡叫车；只有 '1' 才算忙。
  const shopFlags = await page.evaluate(async()=>{
    const set = document.body.dataset, saved = {mifenCooking:set.mifenCooking,drinksStaff:set.drinksStaff,drinksHold:set.drinksHold}
    set.mifenCooking='0'; set.drinksStaff='0'; set.drinksHold='0'
    const idle = await window.viewer.taxi.hail(); window.viewer.taxi.cancel()
    set.mifenCooking='1'
    const busy = await window.viewer.taxi.hail()
    for(const [key,value] of Object.entries(saved)) {if(value===undefined) delete set[key]; else set[key]=value}
    return {idle,busy}
  })
  step(`店铺旗标 ${JSON.stringify(shopFlags)}`); assert.equal(shopFlags.idle,true,'店铺旗标为 0 时叫不了车'); assert.equal(shopFlags.busy,false,'烹饪旗标为 1 时不该能叫车')
  await run('idle',30)
  const money = await page.evaluate(()=>Object.values(localStorage).map(v=>Number(/"money":(\d+)/.exec(v)?.[1])).find(Number.isFinite)??200)
  if(touch) assert.equal(await page.evaluate(()=>window.viewer.taxi.hail()),true)
  else {await page.keyboard.press('KeyH'); await wait(()=>window.viewer.taxi.phase==='coming')}
  step('coming '+JSON.stringify(await probe()))
  await advance(5); await page.waitForTimeout(1500); await shot('1-coming')
  assert.equal((await run('waiting',40))[0],'waiting'); step('waiting '+JSON.stringify(await probe()))
  // 走到右后门旁
  const near = await page.evaluate(async()=>{const p = window.viewer.taxi.probe, c = Math.cos(p.yaw), n = Math.sin(p.yaw); const x = p.car.x+c*2.6, z = p.car.z-n*2.6
    if(Math.hypot(window.viewer.walk.footPosition.x-x,window.viewer.walk.footPosition.z-z)>3) window.viewer.walk.clampPosition({x,y:p.car.y+.1,z}); return true})
  assert.ok(near)
  await wait(()=>!document.querySelector('.tx-board').hidden)
  await shot('2-waiting')
  await page.locator('[data-taxi=board]').click({force:true})
  await wait(()=>window.viewer.taxi.phase!=='waiting')
  await page.evaluate(()=>{const t = window.viewer.taxi; for(let n = 0;n<400&&!(t.phase==='boarding'&&t.probe.door>.9);n++) t.tick(.05); window.viewer.draw?.()}); await shot('3-boarding')
  const on = await trace('picking'); step(`boarding ${JSON.stringify(on)}`)
  assert.equal(on.phase,'picking'); assert.ok(on.jump<.3&&on.rise<.2,'上车时人瞬移了'); assert.ok(on.door>.95&&on.closed<.05,'上车没有开门、关门')
  await wait(()=>document.querySelector('.atlas.show[data-taxi]'))
  assert.ok(await page.locator('[data-taxi=go]').isDisabled())
  // 软件渲染只有 1–2 FPS：等地图首帧落定再取坐标点击，否则点进空视图选不中路
  await page.waitForTimeout(800)
  const box = await page.locator('.atlas canvas').boundingBox()
  await page.mouse.click(box.x+box.width*.68,box.y+box.height*.4)
  await wait(()=>!document.querySelector('[data-taxi=go]').disabled); await page.waitForTimeout(600); await shot('4-map')
  step('order '+await page.locator('.tx-order').innerText())
  await page.locator('[data-taxi=go]').click()
  const before = await page.evaluate(()=>({...window.viewer.walk.position}))
  await advance(1.4); await page.waitForTimeout(1200); await shot('5-depart')
  await run('transit'); await page.waitForTimeout(900); await shot('6-transit')
  await wait(()=>['arriving','alighting','leaving','idle'].includes(window.viewer.taxi.phase)&&!document.querySelector('.tx-transit'))
  const arrived = await probe(); step('arrived '+JSON.stringify(arrived))
  if(arrived.phase==='arriving') {await advance(1.2); await shot('7-arriving')}
  await run('alighting'); await advance(1.3); await page.waitForTimeout(1200); await shot('8-alighting')
  const off = await trace('leaving'); step(`alighting ${JSON.stringify(off)}`)
  assert.equal(off.phase,'leaving'); assert.ok(off.jump<.3&&off.rise<.2,'下车时人瞬移了'); assert.ok(off.door>.95&&off.closed<.05,'下车没有关门')
  // 下车站在路边：不在机动车道、非机动车道上（路面分类 0 车道、5 非机动车道），和车所在路面同一层
  const kerbside = await page.evaluate(()=>{const v = window.viewer, p = v.walk.footPosition, car = v.taxi.probe.car; return {kinds:v.stream?.surfaceAt?.(p.x,p.z)??null,dy:p.y-car.y}})
  step(`kerbside ${JSON.stringify(kerbside)}`); assert.ok(Math.abs(kerbside.dy)<.6,'下车点和车不在同一层')
  const k = kerbside.kinds??[]; assert.ok(!k.includes(5)&&!(k.length&&k.every(c=>c===0||c===2)),'下车点在车道或非机动车道上')
  await page.waitForTimeout(2500); await shot('9-leaving')
  const after = await page.evaluate(()=>({...window.viewer.walk.position,flag:document.body.dataset.taxiRide??'',money:Object.values(localStorage).map(v=>Number(/"money":(\d+)/.exec(v)?.[1])).find(Number.isFinite)??null}))
  const t = arrived.target
  step(JSON.stringify({before,after,money,target:t}))
  assert.equal(after.money,money-t.fare,'到站扣费不对')
  assert.equal(after.flag,''); assert.ok(Math.hypot(after.x-t.x,after.z-t.z)<30,'下车点离目的地太远'); assert.ok(Math.hypot(after.x-before.x,after.z-before.z)>150)
  await run('idle',20); assert.equal((await probe()).phase,'idle')
  // 桥上叫车（IDOK-944）：车只能停在和人同一层的路边，不能停到桥下那条路
  const deck = await page.evaluate(async()=>{
    const v = window.viewer, atlas = await v.tour.taxiMap.loadAtlas(), me = v.walk.footPosition
    let best = null
    for(const r of atlas.roads) if(r.b&&r.c<=2) for(let i=0;i+3<r.p.length;i+=2) {
      const l = Math.hypot(r.p[i+2]-r.p[i],r.p[i+3]-r.p[i+1]); if(l<30) continue
      const x = (r.p[i]+r.p[i+2])/2, z = (r.p[i+1]+r.p[i+3])/2, d = Math.hypot(x-me.x,z-me.z)
      if(!best||d<best.d) best = {x,z,d,name:r.n}
    }
    if(!best) return null
    await v.walkTo(best.x,best.z,0,'verify',best.name||'桥')
    const foot = v.walk.footPosition
    return {...best,foot:{x:foot.x,y:foot.y,z:foot.z},terrain:v.stream.groundAt(foot.x,foot.z)}
  })
  step(`bridge ${JSON.stringify(deck)}`)
  if(deck&&deck.terrain!==undefined&&deck.foot.y-deck.terrain>2.5) {
    const ok = await page.evaluate(()=>window.viewer.taxi.hail())
    if(ok) {
      assert.equal((await run('waiting',60))[0],'waiting')
      const at = await probe(); step(`bridge car ${JSON.stringify(at.car)}`)
      assert.ok(Math.abs(at.car.y-deck.foot.y)<2.5,'桥上叫车，车停到了另一层')
      await page.evaluate(()=>window.viewer.taxi.cancel()); await run('idle',30)
    } else step('bridge hail refused (ok)')
  }
  assert.deepEqual(errors,[])
  if(ownership) assert.deepEqual(await page.evaluate(()=>window.__glolOwnership.violations()),[],'越权写入')
  console.log('PASS taxi ride')
} finally {await browser.close()}
