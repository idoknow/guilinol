import * as THREE from 'three'
import {safeSetPointerCapture} from '../lib/dom-guards'
import {hotbarSlot,selectSlot} from '../ui/hotbar'
import {FishingEngine,type Catch} from './engine'
import {castRules,chargePower,resolveCast,type Point,nearestFishingShore,nearby,species,waters,type Method} from './config'
import {certification,collect,consume,inventory,journal,refundFullCast} from './inventory'
import {bait} from './bait'
import {fishThumb} from './fish-model'
import {reportCatch} from './report'
import {createRod,createWaterFx} from './fx'
import {airFishPose} from '../game/air-fish'
import {isModalOrOverlayOpen} from '../walk/input-guard'
import {createYuliDrawer,esc,gradeClass,zoneName} from './drawer'
import './fishing.css'

type Host={canUse:()=>boolean,position:()=>Point,heading:()=>number,onLand:(x:number,z:number)=>boolean,ashore:()=>boolean,waterAt:(x:number,z:number)=>number|null,face:(angle:number)=>void,
  teleport:(x:number,z:number,angle:number)=>Promise<boolean>,hand:()=>THREE.Object3D|undefined,scene:THREE.Scene}
const textFocus=()=>document.activeElement?.matches('input,textarea,select,[contenteditable=true]')
const terminal=['equip','land','snap','escape','miss','junk','empty-hook']
const coarse=()=>matchMedia('(pointer:coarse) and (not (any-pointer:fine))').matches
/** 钓鱼时一键开关「渔利」的电脑键（B = bag）。B 平时只给骑车 / 开车的双闪和无人机悬停用，钓鱼时都不在用；空中垂钓留给无人机。 */
export const FISHING_MENU_KEY='KeyB'
const BAG_ICON='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 12c3-4.5 8.5-6 13-3l4-3v12l-4-3c-4.5 3-10 1.5-13-3z"/><circle cx="7.5" cy="11.2" r=".9"/></svg>'

function makeFloat(){
  // 浮标：上朱下白的纺锤 + 细标尖，咬口时整体下沉。
  const g=new THREE.Group()
  const top=new THREE.Mesh(new THREE.SphereGeometry(.035,14,10,0,Math.PI*2,0,Math.PI/2),new THREE.MeshStandardMaterial({color:0xd0694c,roughness:.4,emissive:0x3a120a}))
  const bottom=new THREE.Mesh(new THREE.SphereGeometry(.035,14,10,0,Math.PI*2,Math.PI/2,Math.PI/2),new THREE.MeshStandardMaterial({color:0xf4efe2,roughness:.5}))
  top.scale.y=bottom.scale.y=1.7
  const stick=new THREE.Mesh(new THREE.CylinderGeometry(.004,.004,.12,6),new THREE.MeshStandardMaterial({color:0xffc53d,emissive:0x6a4a10}));stick.position.y=.1
  g.add(top,bottom,stick);g.name='fishing-float';g.visible=false;return g
}

export function createFishing(host:Host,verify:boolean){
  const ui=document.createElement('section');ui.className='fishing-ui';ui.hidden=true
  ui.innerHTML=`<div class="fx-bar">
      <button type="button" data-close class="fx-x" title="收竿（4）" aria-label="收竿">✕</button>
      <button type="button" data-method class="fx-method" aria-label="切换钓法"><span data-m="路亚">路亚</span><span data-m="台钓">台钓</span></button>
      <label class="fx-bait"><span>饵</span><select aria-label="鱼饵"></select></label>
      <button type="button" data-menu class="fx-menu" title="渔利（B）">${BAG_ICON}<span>渔利</span><b class="fx-count" hidden></b><kbd class="hud-key" aria-hidden="true">B</kbd></button>
    </div>
    <p class="fx-where"></p>
    <div class="fx-cue" hidden></div>
    <div class="fx-fight" hidden><div class="ff-bar"><i class="ff-slack"></i><i class="ff-red"></i><b class="ff-fill"></b><em class="ff-mark"></em></div>
      <p class="ff-meta"><span class="ff-dist"></span><span class="ff-surge">鱼在冲 · 松线！</span><span class="ff-stam"></span></p></div>
    <p class="fx-hint"></p>
    <div class="fx-act">
      <div class="fx-charge" hidden><i></i><b></b></div>
      <button type="button" class="fx-main" data-action data-cast>按住蓄力</button>
    </div>
    <div class="fx-catch" hidden></div>`
  document.body.append(ui)
  const yuli=createYuliDrawer({here:()=>spot()?.id,beforeOpen:()=>resetInput(),afterBuy:()=>options(),onChange:()=>syncCount(),inspect:id=>void inspect(id)})
  const drawer=yuli.el,openDrawer=(tab?:string)=>yuli.open(tab),closeDrawer=()=>yuli.close()
  const q=<T extends HTMLElement>(sel:string,root:HTMLElement=ui)=>root.querySelector<T>(sel)!
  const baitSelect=q<HTMLSelectElement>('select'),where=q('.fx-where'),hint=q('.fx-hint'),cue=q('.fx-cue'),card=q('.fx-catch')
  const action=q<HTMLButtonElement>('[data-action]'),chargeBox=q('.fx-charge'),chargeFill=chargeBox.querySelector('i')!,chargeText=chargeBox.querySelector('b')!
  const fightBox=q('.fx-fight'),ffFill=fightBox.querySelector<HTMLElement>('.ff-fill')!,ffMark=fightBox.querySelector<HTMLElement>('.ff-mark')!,ffDist=fightBox.querySelector<HTMLElement>('.ff-dist')!,ffStam=fightBox.querySelector<HTMLElement>('.ff-stam')!
  let chargeStart:number|null=null,owner:string|null=null,target:Point|undefined
  const signal=(name:string,detail:unknown)=>window.dispatchEvent(new CustomEvent('fishing:'+name,{detail}))
  const engine=new FishingEngine((name,detail)=>{signal(name,detail);visual(name,detail);if(name==='state')stageChanged(String(detail));else if(name==='catch')showCatch(detail as Catch);else if(name==='snap')toast('断线了 · 鱼带着饵跑了','bad')},item=>{
    const result=collect(item)
    if(result.code==='BAG_FULL'){if(receipt)refundFullCast(receipt.baitId,receipt.key);toast('渔利背包已满 · 先去出售或丢弃','bad');return 'BAG_FULL'}
    return result.ok})
  let receipt:{key:string,baitId:string}|undefined
  // 竿子从右手斜向前上方伸出（比旧版更长更粗、竿头能弯）
  const tipLocal=new THREE.Vector3(0,2.1,0)
  const rodKit=createRod(tipLocal),rod=rodKit.root,tip=rodKit.tip,reel=rodKit.reel;rod.name='fishing-grip'
  // 竿、线、浮标、水面效果统一挂进 view：商店/弹窗挂起时整体隐藏，避免只剩鱼线浮标悬在空中（IDOK-533）
  const view=new THREE.Group();view.name='fishing-view';view.add(rod)
  const fx=createWaterFx(view),targetVec=new THREE.Vector3(),endVec=new THREE.Vector3()
  let flying=false,fightSurge=false,castFrom:{x:number,z:number}|undefined
  const rodDir=new THREE.Vector3(),UP=new THREE.Vector3(0,1,0)
  function visual(name:string,detail:unknown){
    const d=(detail??{}) as {side?:number,size?:string,surge?:boolean}
    if(name==='fight'){const was=fightSurge;fightSurge=!!d.surge;if(fightSurge&&!was&&target)fx.surge(endVec)}
    if(!target)return
    targetVec.set(target.x,target.y,target.z)
    if(name==='approach')fx.approach(targetVec,d.side??0,d.size??'中型')
    else if(name==='nibble')fx.nibble(targetVec)
    else if(name==='hit'){fx.hit(targetVec);fx.pulse(targetVec,.3,1.3);navigator.vibrate?.(140)}
    else if(name==='hooked'){fx.stopPulse();fx.hooked(targetVec);navigator.vibrate?.([60,40,60])}
    else if(name==='spooked'){fx.stopPulse();fx.spook();toast('鱼被惊跑了 · 等它再游回来','dim')}
    else if(name==='missed'){fx.stopPulse();fx.spook()}
    else if(name==='catch')fx.landed(endVec)
    else if(name==='state'&&['equip','snap','escape','miss','empty-hook','idle'].includes(String(detail)))fx.clear()
  }
  const SEG=20,coords=new THREE.BufferAttribute(new Float32Array(SEG*3),3),geometry=new THREE.BufferGeometry().setAttribute('position',coords)
  const line=new THREE.Line(geometry,new THREE.LineBasicMaterial({color:0xe8e4d6,transparent:true,opacity:.75}));line.name='fishing-line';line.frustumCulled=false;line.visible=false;view.add(line)
  const float=makeFloat();view.add(float)
  const tipWorld=new THREE.Vector3(),mid=new THREE.Vector3();let method:Method='路亚',origin:ReturnType<typeof nearby>,previous:'hand'|'camera'='hand',clock=0

  function options(){
    const save=inventory(),rows=bait.filter(row=>(row.kind.startsWith('台钓')?'台钓':'路亚')===method)
    const keep=baitSelect.value
    baitSelect.replaceChildren(...rows.map(row=>{const n=save.bait[row.id]??0,o=new Option(`${row.name} ×${n}`,row.id);o.disabled=!n;return o}))
    const pick=rows.find(row=>row.id===keep&&(save.bait[row.id]??0)>0)??rows.find(row=>(save.bait[row.id]??0)>0)??rows[0];baitSelect.value=pick.id
    ui.dataset.way=method;syncCount()
    const rank=certification(),water=spot()
    where.textContent=water?`${water.name} · ${zoneName[water.zone]} · ${rank.rank} Lv ${rank.level}`:''
  }
  /** 渔利按钮上的背包件数：上鱼、卖掉、丢掉后跟着变，提醒包里还有能卖的。 */
  function syncCount(){const n=inventory().bag.length,badge=q('.fx-count');badge.hidden=!n;badge.textContent=String(n);q('[data-menu]').setAttribute('aria-label',n?`渔利 · 背包 ${n} 件可出售`:'渔利')}
  let bankCache:{x:number,z:number,angle:number,water:ReturnType<typeof nearby>}|undefined
  // 无人机把玩家吊在河面上空时，「钓者」就是飞机：位置/朝向都借 air-fish pose，
  // 岸上判定（onLand/ashore）跳过，鱼竿仍挂在玩家右手（玩家本体被吊在机腹下）。
  const air = () => airFishPose()
  function fisherPos():Point {const a=air();return a?{x:a.x,y:a.y,z:a.z}:host.position()}
  function fisherHeading():number {const a=air();return a?(bankCache?.angle??a.heading):host.heading()}
  function spot(){
    const pos=fisherPos();if(!air()&&!host.onLand(pos.x,pos.z)&&!host.ashore())return undefined
    if(bankCache&&bankCache.x===pos.x&&bankCache.z===pos.z&&bankCache.water)return bankCache.water
    const water=nearby(pos.x,pos.z);if(!water)return undefined
    const {shore}=nearestFishingShore(pos.x,pos.z),aim=Math.atan2(shore.target[0]-pos.x,shore.target[2]-pos.z)
    for(let turn=0;turn<32;turn++){
      const angle=aim+Math.ceil(turn/2)*(turn%2?1:-1)*Math.PI/16
      if(resolveCast(pos,angle,1,host.waterAt)){bankCache={x:pos.x,z:pos.z,angle,water};return water}
    }
  }
  function active(){const a=air();return hotbarSlot()==='fishing'&&(a?.active?true:host.canUse())}
  function toggle(){if(hotbarSlot()==='fishing'){selectSlot(previous);return}
    const a=air();if((!a?.active&&!host.canUse())||!spot())return
    const methods=spot()!.methods;if(!methods.includes(method))method=methods[0];q<HTMLButtonElement>('[data-method]').classList.toggle('single',methods.length===1)
    if(a||!bankCache)host.face(bankCache?.angle??fisherHeading())
    previous=hotbarSlot()==='camera'?'camera':'hand';selectSlot('fishing');host.scene.add(view);ui.hidden=false;document.body.dataset.fishing='on';engine.equip();options()}
  window.addEventListener('fishing:cancel',()=>{resetInput();away=0;suspended=false;view.visible=true;view.removeFromParent();float.visible=line.visible=false;fx.clear();flying=false;chargeBox.hidden=true;fightBox.hidden=true;ui.hidden=true;closeDrawer();delete document.body.dataset.fishing;origin=undefined;engine.cancel()})

  function stageChanged(stage:string){
    ui.dataset.stage=stage
    const lure=method==='路亚'
    const k=coarse()?'':'空格 · '
    action.textContent=terminal.includes(stage)?k+'按住蓄力':stage==='fight'?k+'按住收线':stage==='hit'?k+'提竿！':lure?k+'收线':k+'提竿'
    cue.hidden=!['hit','nibble','approach'].includes(stage);cue.className='fx-cue'+(stage==='hit'?' bite':'')
    cue.textContent=stage==='hit'?'咬钩了 · 快提竿！':stage==='nibble'?'有鱼在试探 · 别动':'鱼游过来了…'
    fightBox.hidden=stage!=='fight'
    const sp=coarse()?'':'空格'
    hint.textContent=terminal.includes(stage)?`按住${sp||'按钮'}蓄力，松开抛竿`:stage==='fight'?`按住${sp||'按钮'}收线，松开放线`:stage==='hit'?`咬钩了！马上按一下${sp||'提竿'}`:stage==='nibble'?'鱼在试探，先别动':stage==='approach'?'有鱼靠近了，稳住':lure?`等鱼来咬（按住${sp||'按钮'}收线能引鱼更快），咬钩后按一下提竿`:'盯住浮标，猛地一沉再提竿'
    if(stage==='empty-hook')toast('空钩 · 这一竿没上鱼','dim')
    else if(stage==='escape')toast(lure?'鱼脱钩了':'没等到咬口','dim')
    else if(stage==='miss')toast('提竿慢了，鱼溜了','dim')
    q<HTMLButtonElement>('[data-method]').disabled=!terminal.includes(stage)||(spot()?.methods.length??2)<2
  }
  let cardTimer=0
  function toast(text:string,tone:'bad'|'dim'){card.hidden=false;card.className=`fx-catch fx-toast ${tone}`;card.innerHTML=`<p>${esc(text)}</p>`;clearTimeout(cardTimer);cardTimer=window.setTimeout(()=>{card.hidden=true},2600)}
  function showCatch(item:Catch){
    reportCatch(item)
    const row=species.find(s=>s.id===item.speciesId),fresh=row&&inventory().bag.filter(b=>b.speciesId===row.id).length===1
    syncCount()
    // 上岸提醒：已进渔利背包，可在渔利出售（电脑写 B 键，触屏写点按钮）；「卖鱼」直接打开渔利的背包页。
    const sell=`<p class="fc-sell">已放进渔利背包 · ${document.documentElement.dataset.inputMode==='touch'?'点「卖鱼」':'按 <kbd class="hud-key">B</kbd>'}去渔利出售</p>`,sellBtn='<button type="button" class="fc-go" data-sell-open>卖鱼</button>'
    card.hidden=false;card.className=`fx-catch ${gradeClass(item.grade)}`
    card.innerHTML=row?`<img alt="" src="${fishThumb(row.id)}"><div><p class="fc-no">${row.number}${fresh?' · <b>新图鉴</b>':''}</p><h3>${esc(row.name)}</h3>
      <p class="fc-meta"><span class="fc-r">${row.rarity}</span>${row.size} · ${item.weight} kg · <b>¥${item.price}</b></p>${sell}</div><div class="fc-acts">${['high','legendary'].includes(item.grade)?`<button type="button" data-inspect="${item.id}">检视</button>`:''}${sellBtn}</div>`
      :`<div><p class="fc-no">杂物</p><h3>${esc(item.name)}</h3><p class="fc-meta">不入图鉴 · 回收 <b>¥${item.price}</b></p>${sell}</div><div class="fc-acts">${sellBtn}</div>`
    clearTimeout(cardTimer);cardTimer=window.setTimeout(()=>{card.hidden=true},row&&['high','legendary'].includes(item.grade)?7000:5200)
  }
  card.addEventListener('click',event=>{const d=(event.target as HTMLElement).closest<HTMLElement>('button')?.dataset;if(!d)return
    if(d.inspect){card.hidden=true;void inspect(d.inspect)}
    else if('sellOpen' in d){card.hidden=true;openDrawer('背包')}})

  function cast(power:number){const water=spot();if(!active()||!water||!terminal.includes(engine.stage))return false
    if(!water.methods.includes(method))return false
    const pos=fisherPos(),landing=resolveCast(pos,fisherHeading(),power,host.waterAt)
    if(!landing){signal('cast-blocked',{reason:'no-open-water'});toast('抛到岸上了 · 未消耗饵','dim');return false}
    const id=baitSelect.value,key=crypto.randomUUID(),debit=consume(id,key);if(!debit.ok){toast(debit.code==='BAG_FULL'?'渔利背包已满 · 先去出售或丢弃':debit.code==='NO_BAIT'?'这款饵用完了 · 去渔利补货':debit.code,'dim');return false}
    receipt={key,baitId:id}
    const save=inventory(),tier=(prefix:string)=>Math.max(...save.owned.filter(value=>value.startsWith(prefix)).map(value=>Number(value.slice(prefix.length))))
    target=landing.to;origin=water;card.hidden=true;signal('cast',landing);castFrom={x:pos.x,z:pos.z}
    tip.getWorldPosition(tipWorld);flying=true;fx.cast(tipWorld,new THREE.Vector3(target.x,target.y,target.z),()=>{flying=false});signal('camera',{target:[target.x,target.y,target.z],zoom:method==='台钓'})
    const result=engine.cast({distance:landing.distance,water,method,bait:id,line:tier('line'),rod:tier(method==='台钓'?'pole':'lure'),float:save.owned.includes('float'),drag:save.owned.includes('drag')});options();return result}
  const inspect=(id:string)=>import('./inspect').then(module=>module.inspect(id))

  ui.addEventListener('click',event=>{const el=(event.target as HTMLElement).closest<HTMLElement>('button');if(!el)return
    if(el.hasAttribute('data-close'))selectSlot(previous)
    if(el.hasAttribute('data-method')&&terminal.includes(engine.stage)&&(spot()?.methods.length??0)>1){method=method==='路亚'?'台钓':'路亚';options();stageChanged(engine.stage)}
    if(el.hasAttribute('data-menu')){if(drawer.hidden)openDrawer();else closeDrawer()}})
  function resetInput(){owner=null;chargeStart=null;engine.reel=false;chargeBox.hidden=true;refreshActionText()}
  /** 只刷按钮文字，不复用 stageChanged：那条路径会重复弹「脱钩了」等提示 */
  function refreshActionText(){
    const stage=ui.dataset.stage??'',lure=method==='路亚',k=coarse()?'':'空格 · '
    action.textContent=terminal.includes(stage)?k+'按住蓄力':stage==='fight'?k+'按住收线':stage==='hit'?k+'提竿！':lure?k+'收线':k+'提竿'
  }
  function press(id:string){if(owner!==null)return;owner=id
    if(terminal.includes(engine.stage)){chargeStart=performance.now();signal('charge',{power:0})}else engine.press()}
  function release(id:string,cancel=false){if(id!==owner)return;const start=chargeStart;resetInput()
    if(start!==null&&!cancel)cast(chargePower((performance.now()-start)/1000))}
  window.addEventListener('pointerdown',event=>{
    if(!active()||!drawer.hidden||event.button!==0)return
    const el=event.target as HTMLElement
    if(el!==action&&!(el.tagName==='CANVAS'&&event.pointerType==='mouse'))return
    if(el!==action&&document.pointerLockElement!==el)return
    event.preventDefault();event.stopImmediatePropagation();if(el===action)safeSetPointerCapture(el,event.pointerId);press(String(event.pointerId))
  },true)
  for(const type of ['pointerup','pointercancel','lostpointercapture'] as const)window.addEventListener(type,event=>release(String(event.pointerId),type!=='pointerup'),true)
  function menuKey(event:KeyboardEvent){
    if(event.type!=='keydown'||event.repeat||event.altKey||event.ctrlKey||event.metaKey||textFocus())return
    if(event.code==='Escape'&&!drawer.hidden){event.stopImmediatePropagation();event.preventDefault();closeDrawer();return}
    if(event.code!==FISHING_MENU_KEY||!active()||air())return
    if(!drawer.hidden){event.stopImmediatePropagation();event.preventDefault();closeDrawer();return}
    // 角力 / 咬钩那一下不开，免得误按丢鱼；其它弹层开着也不叠
    if(['hit','fight'].includes(engine.stage)||isModalOrOverlayOpen(document))return
    event.stopImmediatePropagation();event.preventDefault();openDrawer()
  }
  function key(event:KeyboardEvent){
    menuKey(event)
    if(event.code!=='Space')return
    if(event.type==='keyup'){
      // 松键必须释放：商店/弹窗/失焦期间原来会吞掉 keyup，关店后自己收线或卡在蓄力（IDOK-533）
      if(owner!=='space')return
      if(!active()||textFocus()||!drawer.hidden||isModalOrOverlayOpen(document)){release('space',true);return}
      event.stopImmediatePropagation();event.preventDefault();release('space');return
    }
    if(!active()||textFocus()||!drawer.hidden||isModalOrOverlayOpen(document))return
    event.stopImmediatePropagation();event.preventDefault();if(!event.repeat)press('space')}
  window.addEventListener('keydown',key,true);window.addEventListener('keyup',key,true);window.addEventListener('blur',resetInput)

  let suspended=false
  /** 商店等全屏层打开时挂起：藏 HUD 与整个 view，清输入；不 cancel engine，保留抛竿进度与饵数 */
  function suspend(){
    if(suspended||document.body.dataset.fishing!=='on')return
    suspended=true
    resetInput()
    closeDrawer()
    ui.hidden=true
    view.visible=false
  }
  /** 关店恢复显示；挂起期间已收竿（dataset 被删）则不再冒出来 */
  function resume(){
    if(!suspended)return
    suspended=false
    if(document.body.dataset.fishing!=='on')return
    ui.hidden=false
    view.visible=true
  }

  let away=0,recheck=0
  function tick(dt:number){if(hotbarSlot()!=='fishing')return;if(!active()){selectSlot(previous);return}
    // 岸沿走一步、起跳、图块切换都可能让钓区判定断一瞬；连续离开 leaveSeconds 才收竿。
    if(away>0){away+=dt;if((recheck-=dt)<=0){recheck=.2;if(spot())away=0}}
    else if(!spot()){away=dt;recheck=.2}
    if(away>=castRules.leaveSeconds&&spot())away=0
    if(away>=castRules.leaveSeconds){selectSlot(previous);window.dispatchEvent(new CustomEvent('walk:toast',{detail:{text:'离水边太远，已收竿',ms:2400}}));return}
    if(chargeStart!==null){const power=chargePower((performance.now()-chargeStart)/1000);signal('charge',{power})
      chargeBox.hidden=false;chargeBox.classList.toggle('full',power>=.95);chargeFill.style.transform=`scaleX(${power.toFixed(3)})`;chargeText.textContent=`${Math.round(6+24*power)} m`;action.textContent='松开抛竿'}
    else if(!chargeBox.hidden)chargeBox.hidden=true
    fx.tick(dt)
    const st=engine.stage
    rodKit.set(st==='fight'?.35+.65*engine.tension:st==='hit'?.35:st==='nibble'?.12:chargeStart!==null?-.25:.04,st==='fight'?engine.direction:0,st==='hit'?1:st==='nibble'?.4:st==='fight'&&engine.tension>.8?.6:0)
    rodKit.tick(dt)
    // 鱼竿挂在右手位置，朝人物前方斜向上（角力时压低指向鱼线）
    const hand=host.hand();if(hand){hand.updateWorldMatrix(true,false);hand.getWorldPosition(rod.position)}
    const a=fisherHeading(),fwd=rodDir.set(Math.sin(a),0,Math.cos(a)),lift=st==='fight'?.45:chargeStart!==null?1.6:.85
    fwd.y=lift;fwd.normalize();rod.quaternion.setFromUnitVectors(UP,fwd)
    clock+=dt;engine.tick(dt);line.visible=!!origin&&!terminal.includes(engine.stage);float.visible=line.visible&&method==='台钓'
    if(engine.reel)rodKit.spin(dt)
    if(line.visible&&origin&&target){
      tip.getWorldPosition(tipWorld);const fight=engine.stage==='fight',pos=fisherPos()
      const fl=flying?fx.flying():undefined
      if(fl)endVec.copy(fl)
      else{endVec.set(target.x,target.y,target.z);if(fight){const dx=target.x-pos.x,dz=target.z-pos.z,len=Math.hypot(dx,dz)||1,k=Math.min(1,Math.max(.08,engine.distance/len))
        endVec.set(pos.x+dx*k+engine.direction*.6*(fightSurge?1:0),target.y,pos.z+dz*k);fx.follow(endVec)}}
      const {x,y,z}=endVec
      fx.bait(method==='路亚'&&!flying?endVec:undefined)
      // 鱼线：竿梢到入水点的下垂弧，角力时绷直、随拉力抖动
      const sag=fight?.05*(1-engine.tension):.45,shake=fight?Math.sin(clock*40)*.03*engine.tension:0
      const end=endVec
      for(let i=0;i<SEG;i++){const u=i/(SEG-1);mid.lerpVectors(tipWorld,end,u);mid.y-=Math.sin(Math.PI*u)*sag*tipWorld.distanceTo(end)*.1;mid.x+=Math.sin(Math.PI*u)*shake;coords.setXYZ(i,mid.x,mid.y,mid.z)}
      coords.needsUpdate=true
      if(method==='台钓'){
        const bite=engine.stage==='hit',bob=bite?-.09-.03*Math.sin(clock*18):Math.sin(clock*2.2)*.012+(engine.stage==='wait'&&Math.sin(clock*7.3)>.96?-.02:0)
        float.visible=!flying;float.position.set(x,y+.02+bob,z);float.rotation.z=Math.sin(clock*1.7)*.06}
    }
    // 抛竿后走开超过 roam（4 m）：自动收线（不把人钉在原地）
    // 空中垂钓时飞机悬停也会有轻微晃动，把「走开收线」的阈值放宽到 40 m。
    if(castFrom&&!terminal.includes(engine.stage)){const p=fisherPos();if(Math.hypot(p.x-castFrom.x,p.z-castFrom.z)>(air()?castRules.roam*10:castRules.roam)){const lost=engine.stage==='fight';castFrom=undefined;fx.clear();flying=false;line.visible=float.visible=false;origin=undefined;engine.cancel();engine.equip();toast(lost?'走开了 · 鱼跑了':'走动了 · 已收线','dim')}}
    if(engine.stage==='fight'){
      ffFill.style.transform=`scaleX(${engine.tension.toFixed(3)})`;ffMark.style.left=`${(engine.tension*100).toFixed(1)}%`
      fightBox.classList.toggle('red',engine.tension>=.85);fightBox.classList.toggle('slack',engine.tension<=.1);fightBox.classList.toggle('surge',fightSurge)
      ffDist.textContent=`距岸 ${Math.max(0,engine.distance).toFixed(1)} m`;ffStam.textContent=`鱼体力 ${Math.round(engine.stamina*100)}%`
      hint.textContent=fightSurge?'鱼在冲，松开放线':engine.tension>=.85?'拉力太大，快松线':engine.tension<=.1?`线太松，按住${coarse()?'':'空格'}收线`:`按住${coarse()?'':'空格'}收线，松开放线`}
  }
  /** 无人机「空中垂钓」专用开竿：进 RC 前若还留着一局地面钓鱼，先清掉再以飞机为钓位重开。
      走独立事件而不是 fishing:slot，避免 hotbar 已经停在 fishing 时被当成「收竿」。 */
  function toggleAir(){
    if(!air()?.active)return false
    const water=spot();if(!water)return false
    if(document.body.dataset.fishing==='on')window.dispatchEvent(new Event('fishing:cancel'))
    const methods=water.methods;if(!methods.includes(method))method=methods[0]
    q<HTMLButtonElement>('[data-method]').classList.toggle('single',methods.length===1)
    previous=hotbarSlot()==='camera'?'camera':'hand'
    if(hotbarSlot()!=='fishing')selectSlot('fishing')
    suspended=false;view.visible=true;host.scene.add(view);ui.hidden=false;document.body.dataset.fishing='on'
    engine.equip();options()
    return true
  }
  const teleportToSpot=async(id:string,index=0)=>{const bank=waters.find(row=>row.id===id)?.banks[index];return !!bank&&await host.teleport(bank.x,bank.z,bank.yaw)}
  Object.assign(window,{fishing:{waters,journal,profile:certification,inspect,state:()=>({stage:engine.stage,phase:chargeStart!==null?'charge':engine.stage,distance:engine.distance,stamina:engine.stamina,direction:engine.direction,tension:engine.tension,method,spot:spot()?.id,inventory:structuredClone(inventory())}),
    ...(verify?{teleportToSpot,waterAt:host.waterAt,onLand:host.onLand,charge:(power:number)=>cast(power),forceApproach:()=>engine.approach(true),forceHit:()=>{engine.approach(true);engine.hit()},setSeed:(seed:number)=>engine.setSeed(seed),openMenu:(name?:string)=>openDrawer(name)}:{})}})
  function interruptCast(){
    if(hotbarSlot()!=='fishing')return
    if(receipt&&!terminal.includes(engine.stage))refundFullCast(receipt.baitId,receipt.key,'down')
    receipt=undefined
    selectSlot('hand')
  }
  return {toggle,toggleAir,tick,teleportToSpot,interruptCast,suspend,resume}
}
