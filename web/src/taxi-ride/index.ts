// 龟龟打车（IDOK-840）：叫车 → 车沿路开来 → 上车 → 地图上选路边 → 开走 → 过场传送 → 到站 → 下车，车自己开走。
// 联机时人的坐标始终留在路边（只有上下车挪一两米），车和镜头都是本机演出；传送走 walkTo 的正常联机流程。
import * as THREE from 'three'
type Walker = Awaited<ReturnType<typeof import('../walk').walk>>
import type {Veil} from '../ui/loading'
import type {CinemaRig} from '../main'
import type {Atlas} from '../map/atlas'
import type {TaxiPick} from '../play/map'
import type {Blocker} from '../traffic/overtake'
import {hits,isDutyScopeActive} from '../input/keymap'
import {isGlobalHotkeyBlocked,isModalOrOverlayOpen} from '../walk/input-guard'
import {getPlayMode} from '../game/play-mode'
import {getState} from '../game/state'
import {vehicleForbiddenAt} from '../game/car-free'
import {getLatestTraffic} from '../traffic/sim'
import {mpEnabled,mpJoining} from '../ui/mp-pref'
import {onPath,taxiDistance,taxiFare,taxiRoads,type RoadPath,type TaxiRoad,type TaxiRoads} from './roads'
import {taxiHotkeyAction} from './hotkey'
import {createTaxiModel,TAXI_SCALE,type TaxiModel} from './model'
import {chargeTaxi,taxiBalance} from './payment'
import {createTaxiSound} from './sound'
import {createTaxiUi} from './ui'
import {taxiSky,type TaxiTransit} from './sky'
import {parkCoreTaxi,summonCoreTaxi,type CoreTaxi} from './core-drive'

type Phase = 'idle'|'calling'|'coming'|'waiting'|'boarding'|'picking'|'depart'|'transit'|'arriving'|'alighting'|'leaving'
/** 这些阶段人归打车流程管，步行输入停掉 */
const ABOARD:ReadonlySet<Phase> = new Set(['boarding','picking','depart','transit','arriving','alighting'])
export interface TaxiTarget {x:number;z:number;name:string}
export interface TaxiMap {loadAtlas():Promise<Atlas|undefined>;contains(x:number,z:number):boolean;pick(options:TaxiPick):void;cancelPick():void;guide(to:TaxiTarget):void;unguide(to:TaxiTarget):void}
export interface TaxiOptions {
  scene:THREE.Scene; camera:THREE.PerspectiveCamera; walker():Walker|undefined; map():TaxiMap|undefined
  ground(x:number,z:number,hintY?:number):number
  /** 人脚下的高度（步行用的支撑面：人行道、台阶、桥面），给上下车走位用 */
  stand(x:number,z:number,hintY:number):number
  /** 地形（不含桥面、地标）高度，没载入为 undefined：判断路和人是不是同一层 */
  terrain(x:number,z:number):number|undefined
  surfaceAt(x:number,z:number):readonly number[]|undefined
  /** 传送期间由过场（上云）代替加载雾幕 */
  travel(x:number,z:number,yaw:number,name:string,cover:{view:Veil;signal:AbortSignal}):Promise<boolean>
  /** 过场接管镜头（main.setCinemaRig），stage 是画布（云上期间 HUD 藏起，它要留着） */
  cinema(rig?:CinemaRig):void
  stage():HTMLElement
  /** 切模式、飞行、室内等不能叫车的全局状态 */
  blocked():boolean
  night():number
  /** 新手引导（IDOK-903）：首单免费、地图预选目的地、到站回调。没有时一切照旧。 */
  newcomer?:TaxiNewcomer
}
export interface TaxiNewcomer {
  /** 这一单是否免费（新手首单还没用掉） */
  freeRide():boolean
  /** 叫车时没指定目的地，就预选这里 */
  preset():TaxiTarget|undefined
  /** 到站；waived = 这一单本该收费、因新手首单免了 */
  arrived(waived:boolean):void
}

/** 步行街、校园里车进不来，最远到 400 米外的路边等 */
const PICKUP_RANGE = 400, SNAP_RANGE = 200, GUIDE_FROM = 45, APPROACH = 95, REACH = 7, WAIT_S = 60
/** 人和路面高差超过这么多就算不同层（桥上 / 桥下） */
const LAYER = 2.5
/**
 * 上下车走位（车身坐标、未乘 TAXI_SCALE；车头 −Z，右侧 +X，右后门铰链在 z=.16、后沿 z=.93，向外开）：
 * HANDLE 门后沿外侧拉门的站位，PULLED 门拉开时退半步，GAP 门和车身之间，SILL 门洞低头进出点，SEAT 后排坐姿点，KERB 下车后站的路边。
 */
const HANDLE = {x:1.55,z:1.15}, PULLED = {x:1.66,z:1.28}, GAP = {x:1.42,z:.72}, SILL = {x:.88,z:.58}, SEAT = {x:.34,z:.54}, KERB = {x:2.4,z:.4}
/** 绕车走的四个角 */
const SIDE = 1.55, NOSE = -2.75, TAIL = 2.95
/** 走位速度（米/秒），轻快步伐 */
const PACE = 2.5
/** 上车：开门退半步 → 跨进门洞 → 连续弧线坐正（顺势关门），约 1.9 秒加走路时间 */
const BOARD = {open:.08,pull:.46,step:.8,closeStart:1.36,sit:1.52,close:1.82,done:1.92}
/** 下车：开门 → 连续弧线出腿起身 → 绕到门后 → 推门关上 → 走到路边，约 2.2 秒 */
const ALIGHT = {exitStart:.22,open:.36,exitEnd:.94,back:1.34,close:1.72,walk:2.12}
const smooth = (t:number)=>{const k = Math.min(1,Math.max(0,t)); return k*k*(3-2*k)}
const span = (t:number,from:number,to:number)=>smooth((t-from)/(to-from))
const quad = (a:THREE.Vector3,b:THREE.Vector3,c:THREE.Vector3,k:number,out:THREE.Vector3)=>{
  const u = 1-k
  return out.set(u*u*a.x+2*u*k*b.x+k*k*c.x,u*u*a.y+2*u*k*b.y+k*k*c.y,u*u*a.z+2*u*k*b.z+k*k*c.z)
}
const turnTo = (from:number,to:number,k:number)=>from+Math.atan2(Math.sin(to-from),Math.cos(to-from))*k
/** 角色朝向约定与车一致：本地前方为 −Z（rotation.y = 0 朝 −Z） */
const faceDir = (dx:number,dz:number)=>Math.atan2(-dx,-dz)
const toast = (text:string)=>window.dispatchEvent(new CustomEvent('walk:toast',{detail:{text,ms:2600}}))

export function createTaxiRide(options:TaxiOptions) {
  const {scene,camera,walker} = options
  const sound = createTaxiSound(), ui = createTaxiUi({board:()=>board(),cancel:()=>cancel()})
  let phase:Phase = 'idle', clock = 0, ride = 0
  const session = Date.now().toString(36)
  let model:TaxiModel|undefined, roads:TaxiRoads|undefined, roadsOf:Atlas|undefined
  let path:RoadPath|undefined, s = 0, speed = 0, kerb = 0, lane = 0, blockedFor = 0, plate = ''
  let pickup:TaxiTarget|undefined
  const stopGuide = ()=>{if(pickup) options.map()?.unguide(pickup); pickup = undefined}
  let preset:TaxiTarget|undefined, target:TaxiTarget&{fare:number;meta:string;waived?:boolean}|undefined
  const pos = new THREE.Vector3(), seat = new THREE.Vector3(), step = new THREE.Vector3(), mid = new THREE.Vector3(), anchor = new THREE.Vector3()
  const eye = new THREE.Vector3(), look = new THREE.Vector3(), eyeTo = new THREE.Vector3(), lookTo = new THREE.Vector3()
  const a = {x:0,z:0}, b = {x:0,z:0}
  let measure:(()=>number)|undefined
  let yaw = 0, pitch = 0, steer = 0
  let route:THREE.Vector3[] = [], routeLength = 0, honked = false, cut = true, walkAngle = 0
  /** 下车后从 KERB 再往外走多少米才到人行道（穿过绿化带、非机动车道） */
  let walkOut = 0, footY = 0
  const grip = new THREE.Vector3()
  let transit:TaxiTransit|undefined
  /** 过场爬升时车还在往前开（传送前）；到站后等镜头快落出云层才让车驶入路边，确保落地能看到靠边停稳 */
  let rolling = false, arriveReady = false
  const blocker:Blocker = {x:0,y:0,z:0,yaw:0,halfWidth:.9*TAXI_SCALE,halfLength:2.2*TAXI_SCALE}
  /** IDOK-1165：街面车辆核心在开这辆车（跟车、等灯、让行、第 63 条停靠）；没有核心时走下面的路径驾驶。 */
  let core:CoreTaxi|null = null, coreMiss = ''
  const dropCore = ()=>{core?.release(); core = null}

  function set(next:Phase) {
    phase = next; clock = 0
    if(ABOARD.has(next)) document.body.dataset.taxiRide = next; else delete document.body.dataset.taxiRide
  }
  const point = (x:number,z:number,y:number,out:THREE.Vector3)=>{
    const c = Math.cos(yaw), n = Math.sin(yaw)
    return out.set(pos.x+(x*c+z*n)*TAXI_SCALE,pos.y+y,pos.z+(-x*n+z*c)*TAXI_SCALE)
  }

  /** 车身坐标上的站位，贴地 */
  const standAt = (spot:{x:number,z:number},out:THREE.Vector3)=>{point(spot.x,spot.z,0,out); out.y = options.stand(out.x,out.z,pos.y); return out}
  /** 坐姿点（sit 动作臀部在 figure.y + 0.65，放 −0.14 让臀部贴齐 0.52 m 坐垫、头顶留出车顶余量不穿模；进出门洞压低到 −0.18 避开门框上沿） */
  const seatAt = (spot:{x:number,z:number},out:THREE.Vector3,lift = -.14)=>point(spot.x,spot.z,lift,out)
  /** 人在车身坐标里的位置（未乘 TAXI_SCALE） */
  const local = (x:number,z:number)=>{const dx = x-pos.x, dz = z-pos.z, c = Math.cos(yaw), n = Math.sin(yaw); return {x:(dx*c-dz*n)/TAXI_SCALE,z:(dx*n+dz*c)/TAXI_SCALE}}

  // --- 车 ---------------------------------------------------------------------------------------
  function offsetAt(at:number) {
    const near = 1-smooth((Math.abs(at-path!.stop)-3)/18)
    return lane+(kerb-lane)*near
  }
  function place(dt:number) {
    const half = 1.35*TAXI_SCALE
    onPath(path!,s+half,offsetAt(s+half),a); onPath(path!,s-half,offsetAt(s-half),b)
    const dx = a.x-b.x, dz = a.z-b.z
    if(Math.hypot(dx,dz)>.2) {
      const next = Math.atan2(-dx,-dz), turn = Math.atan2(Math.sin(next-yaw),Math.cos(next-yaw))
      steer = dt>0&&speed>.5?THREE.MathUtils.clamp(-turn/dt*.9,-1,1):0
      yaw += dt>0?turn*(1-Math.exp(-dt*9)):turn
    }
    const front = options.ground(a.x,a.z,pos.y), rear = options.ground(b.x,b.z,pos.y)
    const y = (front+rear)/2, nose = THREE.MathUtils.clamp(Math.atan2(front-rear,half*2),-.3,.3)
    // 路口接缝偶尔有一两级小台阶，按时间抹平；刚出场直接就位
    const k = dt>0?1-Math.exp(-dt*12):1
    pos.set((a.x+b.x)/2,pos.y+(y-pos.y)*k,(a.z+b.z)/2); pitch += (nose-pitch)*k
  }
  function draw(dt:number,braking:boolean) {
    const signal = Math.sin(performance.now()*.0115)>0, pulling = phase==='coming'||phase==='arriving', parked = speed<.05
    const lit = core?.vehicle.indicator
    const night = THREE.MathUtils.clamp(options.night(),0,1)
    model!.setNight(night)
    model!.rig.update({pos,heading:yaw,groundPitch:pitch,speed,steerInput:steer,braking,reversing:false,dt,
      headlight:'low',night,
      rightSignalLit:signal&&(lit?lit==='right'||lit==='hazard'||(parked&&!core?.vehicle.pullOver):parked||(pulling&&path!.stop-s<30)),
      leftSignalLit:signal&&(lit?lit==='left'||lit==='hazard':parked||((phase==='depart'||phase==='leaving')&&s-path!.stop<16))})
    blocker.x = pos.x; blocker.y = pos.y; blocker.z = pos.z; blocker.yaw = yaw
  }
  /** 前方 9 米内有车或行人就停；堵了 4 秒还不走，就当对方让了，免得一直等不来车。 */
  function roadBusy(dt:number) {
    const fx = -Math.sin(yaw), fz = -Math.cos(yaw)
    const hit = (x:number,z:number,wide:number)=>{const ahead = (x-pos.x)*fx+(z-pos.z)*fz; return ahead>1&&ahead<9&&Math.abs((x-pos.x)*-fz+(z-pos.z)*fx)<wide}
    const me = walker()
    let busy = !ABOARD.has(phase)&&!!me?.active&&hit(me.position.x,me.position.z,1.3)
    if(!busy) for(const actor of getLatestTraffic()?.actors??[])
      if(Math.abs(actor.y-pos.y)<3&&hit(actor.x,actor.z,.9+actor.halfWidth)){busy = true; break}
    blockedFor = busy?blockedFor+dt:Math.max(0,blockedFor-dt*.5)
    return busy&&blockedFor<4
  }
  /** 开向 `end`（到那里正好停住）；返回是否到了 */
  function drive(dt:number,end:number,top:number,stop = true) {
    if(core&&!core.alive()) {
      // 核心放手了（换分块 / 被核心移除）：从车现在的位置接着沿路径开，不跳回路径起点
      coreMiss = core.vehicle.removed?'removed':'cell'
      dropCore(); s = nearestOnPath(pos.x,pos.z)
    }
    if(core) return coreDrive(dt,stop)
    // 叫车时停车点那一块路面可能还没载入；快靠边时按实际路沿再量一次
    if(measure&&(phase==='coming'||phase==='arriving')&&path!.stop-s<24){kerb = measure(); measure = undefined}
    const left = end-s, want = roadBusy(dt)?0:stop?Math.min(top,Math.sqrt(Math.max(0,2*2.6*left))+.15):top
    const before = speed
    speed = want<speed?Math.max(want,speed-dt*7):Math.min(want,speed+dt*3.6)
    s = Math.min(end,s+speed*dt)
    const there = end-s<.03
    if(there&&stop) speed = 0
    place(dt); draw(dt,speed<before-.01||speed===0)
    return there
  }

  /** 位姿取自核心车辆；`stop` = 开到停靠点停住，否则出站开走（开出 80 m 算走完）。 */
  function coreDrive(dt:number,stop:boolean) {
    const taxi = core; if(!taxi) return false
    const v = taxi.vehicle
    if(!stop) taxi.depart()
    const next = Math.atan2(-v.hx,-v.hz), turn = Math.atan2(Math.sin(next-yaw),Math.cos(next-yaw))
    steer = dt>0&&v.v>.5?THREE.MathUtils.clamp(-turn/dt*.9,-1,1):0
    yaw = next
    const half = 1.35*TAXI_SCALE
    const front = options.ground(v.x+v.hx*half,v.z+v.hz*half,pos.y), rear = options.ground(v.x-v.hx*half,v.z-v.hz*half,pos.y)
    const k = dt>0?1-Math.exp(-dt*12):1
    pos.set(v.x,pos.y+((front+rear)/2-pos.y)*k,v.z); pitch += (THREE.MathUtils.clamp(Math.atan2(front-rear,half*2),-.3,.3)-pitch)*k
    speed = v.v
    draw(dt,v.brake)
    return stop?taxi.parked():taxi.away()>80
  }
  /** 路径上离 (x, z) 最近的位置（m）。 */
  function nearestOnPath(x:number,z:number) {
    let best = s, bestD = Infinity
    for(let at = 0; at<=path!.length; at += 1) {onPath(path!,at,lane,a); const d = Math.hypot(a.x-x,a.z-z); if(d<bestD){bestD = d; best = at}}
    return best
  }
  /** 停车点：路边不压人行道、不挤路边停着的车 */
  function layOut(next:RoadPath) {
    path = next; lane = Math.min(next.width/4,2.7)
    const kindsAt = (at:number,off:number)=>{onPath(next,at,off,a); return options.surfaceAt(a.x,a.z)}
    const heightAt = (at:number,off:number)=>{onPath(next,at,off,a); return options.ground(a.x,a.z,pos.y)}
    // 从行车道往右量到路沿：路面分类变了（人行道、绿化带、广场铺装）或有一级台阶就停。图上路宽只当没载入时的估计。
    const kerbAt = (at:number)=>{
      const middle = kindsAt(at,lane); if(!middle) return Math.max(0,next.width/2-1.6)
      const open = (off:number)=>{
        const kinds = kindsAt(at,off); if(!kinds) return off<next.width/2
        if(kinds.length?!kinds.includes(0)||[1,4,6].some(k=>kinds.includes(k)):middle.length>0) return false
        return heightAt(at,off)-heightAt(at,off-.5)<.06
      }
      let off = 0; while(off<next.width/2+4&&open(off+.25)) off += .25
      return Math.max(0,off-1)
    }
    // 下车后往外走到哪：路面分类 1 人行道、4 绿化带、5 非机动车道、6 盲道。车停在机动车道边，人穿过绿化带 / 非机动车道走到人行道才算到。
    // 返回 [分数, 还要往外走的米数]：2 = 7 米内走得到人行道，1 = 门外不在车道上、不掉下去（没有人行道的路），0 = 车道中间、水边或高差太大
    const kerbScore = (at:number,edge:number):[number,number]=>{
      const from = edge+KERB.x*TAXI_SCALE
      onPath(next,at,edge,a); let last = options.ground(a.x,a.z,pos.y)
      for(let more=0;more<=7;more+=.25) {
        const kinds = kindsAt(at,from+more); onPath(next,at,from+more,b)
        const foot = options.ground(b.x,b.z,last+.3); if(Math.abs(foot-last)>.45) return [0,0]
        last = foot
        if(!kinds) return [1,0]
        if(kinds.includes(1)||kinds.includes(6)) return [2,more]
        if(more===0&&!kinds.includes(0)&&!kinds.includes(5)&&!kinds.length) return [1,0]
        if(!kinds.length||kinds.includes(0)&&!kinds.includes(4)&&!kinds.includes(5)) return [more===0?0:1,0]
      }
      return [1,0]
    }
    const base = next.stop
    const choose = ()=>{
      const parked = walker()?.parked('car')??[]
      let best = base, score = -1, cross = 0
      for(const shift of [0,-6,6,-12,12,-18,18]) {
        const at = base+shift; if(at<8||at>next.length-8) continue
        const edge = kerbAt(at); onPath(next,at,edge,b)
        if(parked.some(p=>Math.hypot(p[0]-b.x,p[2]-b.z)<4.6)) continue
        const [rank,more] = kerbScore(at,edge); if(rank>score){score = rank; best = at; cross = more}
        if(rank===2) break
      }
      next.stop = Math.min(Math.max(best,.5),Math.max(.5,next.length-.5)); kerb = kerbAt(next.stop); walkOut = cross
      return score
    }
    // 远处路面还没载入时先按图上路宽停，快到时再量一次
    const loaded = !!kindsAt(base,lane)
    choose()
    measure = loaded?()=>kerbAt(next.stop):()=>{choose(); return kerb}
  }
  function summon(next:RoadPath,from:number,height:number,startSpeed:number) {
    dropCore()
    if(!model){model = createTaxiModel(); scene.add(model.root,model.rig.smokeGroup)}
    pos.y = height; layOut(next)
    s = Math.max(0,next.stop-from); speed = startSpeed; blockedFor = 0
    model.root.visible = true; model.setDoor(0); place(0); draw(0,false)
  }
  function dismiss() {
    dropCore()
    if(model) model.root.visible = false
    ui.hide(); stopGuide(); preset = target = undefined; set('idle')
  }

  // --- 叫车 -------------------------------------------------------------------------------------
  function refusal(player:Walker|undefined) {
    if(!player?.active||options.blocked()) return '走在街上才能叫车'
    if(mpEnabled()&&mpJoining()) return '联机中，稍后再叫车'
    if(isDutyScopeActive()) return '执勤中不能叫车'
    const mission = getState().mission
    if(mission&&!['available','completed','failed','abandoned'].includes(mission.status??'active')) return '任务进行中不能叫车'
    const set = document.body.dataset
    // The shops leave these flags at '0' once their module has loaded, so only '1' means busy (IDOK-1060).
    if(!player.heli.available()||player.combat.f.down||player.combat.f.helping||set.mifenCooking==='1'||set.drinksStaff==='1'||set.drinksHold==='1') return '先忙完手上的事再叫车'
    return ''
  }
  async function loadRoads() {
    const map = options.map(), atlas = await map?.loadAtlas()
    if(!map||!atlas) return undefined
    if(roadsOf!==atlas){roadsOf = atlas; roads = taxiRoads(atlas.roads as TaxiRoad[],(x,z)=>map.contains(x,z)&&!vehicleForbiddenAt(x,z))}
    return roads
  }
  async function hail(to?:TaxiTarget):Promise<boolean> {
    if(phase==='coming'||phase==='waiting'){if(to){preset = to; toast(`目的地改为${to.name}`)} return true}
    if(phase!=='idle'&&phase!=='leaving') return false
    const reason = refusal(walker()); if(reason){toast(reason); return false}
    const welcome = !!options.newcomer?.freeRide()
    if(getPlayMode()==='solo'&&!welcome&&taxiBalance()<taxiFare(0)){toast(`余额不足，起步价 ¥${taxiFare(0)}`); return false}
    dismiss(); set('calling')
    const index = await loadRoads().catch(()=>undefined), player = walker()
    if((phase as Phase)!=='calling') return false
    const again = refusal(player)
    if(!index||again||!player){set('idle'); toast(again||'路网没有载入，请再叫一次'); return false}
    // 接驾点必须和人同一层：人在桥上，车不能停到桥下那条路（反过来也一样，桥下本来就不停车）
    const foot = player.footPosition, level = (x:number,z:number)=>{const y = options.terrain(x,z); return y===undefined||Math.abs(y-foot.y)<LAYER}
    const hit = index.nearest(foot.x,foot.z,PICKUP_RANGE,level)
    if(!hit){
      const below = options.terrain(foot.x,foot.z)
      set('idle'); toast(below!==undefined&&foot.y-below>LAYER?'桥上不停车，下桥到路边再叫':'附近没有车能到的路'); return false
    }
    preset = to??options.newcomer?.preset(); ride++; honked = false
    plate = `桂C·D${String(1000+Math.floor(Math.random()*9000))}` // rng:visual
    summon(index.path(hit,foot.x,foot.z,APPROACH,70),APPROACH,options.terrain(hit.x,hit.z)??foot.y,8)
    set('coming')
    const laid = path as RoadPath
    onPath(laid,laid.stop,lane,a); onPath(laid,laid.stop+3,lane,b)
    core = summonCoreTaxi(a.x,a.z,b.x-a.x,b.z-a.z,APPROACH)
    coreMiss = core?'':(getLatestTraffic() as {coreCars?:unknown}|undefined)?.coreCars?'no-stop':'no-core'
    if(core){a.x = core.stop.x; a.z = core.stop.z; coreDrive(0,true)}
    else onPath(laid,laid.stop,kerb,a)
    if(Math.hypot(a.x-foot.x,a.z-foot.z)>GUIDE_FROM) {
      pickup = {x:a.x,z:a.z,name:'龟龟打车上车点'}; options.map()?.guide(pickup)
      toast(`车进不来这里，到${hit.name||'路边'}上车`)
    }
    return true
  }
  function cancel() {
    if(phase==='coming'||phase==='waiting'){ui.hide(); stopGuide(); preset = undefined; set('leaving')}
    else if(phase==='calling') set('idle')
  }

  // --- 上车、选点 -------------------------------------------------------------------------------
  function canBoard() {
    const player = walker(); if(phase!=='waiting'||!player||refusal(player)) return false
    point(HANDLE.x,HANDLE.z,0,step)
    const foot = player.footPosition
    return Math.hypot(foot.x-step.x,foot.z-step.z)<REACH&&Math.abs(foot.y-pos.y)<1.6
  }
  function board() {
    const player = walker(); if(!canBoard()||!player) return false
    const from = player.heli.figure.position.clone(), me = local(from.x,from.z)
    // 走到右后门后沿外侧：在车左边就绕车头或车尾（哪头近走哪头），在右边就贴着车身顺车头方向走过去
    const corners:{x:number,z:number}[] = []
    if(me.x<SIDE-.35) {
      const end = me.z<(NOSE+TAIL)/2?NOSE:TAIL, beyond = end===NOSE?me.z<NOSE:me.z>TAIL
      if(!beyond) corners.push({x:-SIDE,z:end})
      corners.push({x:SIDE,z:end})
    } else if(Math.abs(me.z-HANDLE.z)>1.5) corners.push({x:Math.min(Math.max(me.x,SIDE),SIDE+1.2),z:Math.min(Math.max(me.z,NOSE),TAIL)})
    route = [from,...corners.map(c=>standAt(c,new THREE.Vector3())),standAt(HANDLE,new THREE.Vector3())]
    routeLength = 0; for(let i=1;i<route.length;i++) routeLength += Math.hypot(route[i].x-route[i-1].x,route[i].z-route[i-1].z)
    walkAngle = player.heli.figure.rotation.y
    ui.hide(); stopGuide(); player.passenger.board('taxi'); cut = true; set('boarding')
    return true
  }
  function along(points:THREE.Vector3[],metres:number,out:THREE.Vector3) {
    for(let i=1;i<points.length;i++) {
      const l = points[i].distanceTo(points[i-1])
      if(l<1e-3&&i<points.length-1) continue
      if(metres<=l||i===points.length-1){
        out.lerpVectors(points[i-1],points[i],l?Math.min(1,metres/l):1)
        return faceDir(points[i].x-points[i-1].x,points[i].z-points[i-1].z)
      }
      metres -= l
    }
    return walkAngle
  }
  function openMap() {
    set('picking')
    const map = options.map(), index = roads
    if(!map||!index){stepOut(); return}
    const here = {x:anchor.x,z:anchor.z}, tour = getPlayMode()==='tour'
    // 新手首单（IDOK-903）：本该收费的那一单免掉；游览模式本来就不收费，免费单留着
    const waived = !tour&&!!options.newcomer?.freeRide(), free = tour||waived
    map.pick({origin:here,preset,
      snap(x,z,reach) {
        // 只停车行路路边：点在步行区、非机动车道、水面上，就落到最近车行路靠这一侧的路沿；再远就算到不了
        const hit = index.nearest(x,z,Math.max(SNAP_RANGE,reach)); if(!hit) return null
        const edge = index.kerbSide(hit,x,z), metres = taxiDistance(here.x,here.z,edge.x,edge.z), fare = free?0:taxiFare(metres)
        const short = !free&&taxiBalance()<fare, near = metres<150, off = Math.round(Math.hypot(edge.x-x,edge.z-z))
        return {x:edge.x,z:edge.z,name:hit.name||'无名路',ok:!short&&!near,
          meta:near?'就在附近':`${(metres/1000).toFixed(1)} 公里${waived?` · 新手首单免费`:free?'':` · ¥${fare}`}${off>30?` · 离所选处 ${off} 米`:''}${short?' · 余额不足':''}`}
      },
      go(choice) {
        if(phase!=='picking') return
        const metres = taxiDistance(here.x,here.z,choice.x,choice.z)
        target = {x:choice.x,z:choice.z,name:choice.name,fare:free?0:taxiFare(metres),meta:choice.meta,waived}
        set('depart')
      },
      cancel(){if(phase==='picking') stepOut()},
    })
  }
  function stepOut(){set('alighting')}

  // --- 开走、过场、到站 -------------------------------------------------------------------------
  async function go() {
    const to = target!, index = roads!, player = walker()
    const abort = new AbortController()
    set('transit')
    const id = ride, view = transit = taxiSky({name:to.name,meta:to.meta,onCancel:()=>abort.abort(new DOMException('taxi cancelled','AbortError')),
      camera,scene,rig:options.cinema,stage:options.stage,terrain:options.terrain,car:pos,rider:()=>walker()?.position,to})
    cancelTravel = ()=>abort.abort(new DOMException('taxi aborted','AbortError'))
    const stale = ()=>phase!=='transit'||ride!==id
    rolling = true
    let postNotice:(()=>void)|undefined
    try {
      await view.covered
      rolling = false
      dropCore()
      if(stale()) return
      const hit = index.nearest(to.x,to.z,40)
      // 乘客落在所选那一侧（分幅路按靠右行驶定）
      const line = hit&&index.path(hit,to.x,to.z,40,70)
      let landed = false
      if(hit&&line) {
        // 落在行车方向右侧的路边
        onPath(line,line.stop,hit.width/2+1.2,a); onPath(line,Math.min(line.length,line.stop+2),0,b)
        landed = await options.travel(a.x,a.z,Math.atan2(-(b.x-hit.x),-(b.z-hit.z)),to.name,{view,signal:abort.signal}).catch(error=>{console.warn('taxi travel',error); return false})
      }
      if(stale()) return
      const now = walker()
      if(!landed||!now?.active) {
        if(now?.active) {
          place(0); anchor.copy(now.footPosition); summonBack(); now.passenger.board('taxi'); stepOut()
        } else abortRide()
        postNotice = ()=>toast('行程没有完成，没有收费')
        return
      }
      anchor.copy(now.footPosition)
      // 落点可能被挪了几米，车按人的实际位置重新找路边
      const real = index.nearest(anchor.x,anchor.z,60)
      // 停在 40 米外等镜头开始穿云再驶入，保证落地后能完整看到车靠边停稳
      summon(real?index.path(real,anchor.x,anchor.z,40,70):line!,40,(real&&options.terrain(real.x,real.z))??anchor.y,0)
      arriveReady = false
      now.passenger.board('taxi'); cut = true; set('arriving'); draw(0,false); frame(0,now)
      view.arrive({eye,look})
      if(to.fare) {
        const paid = chargeTaxi(to.fare,`${session}-${id}`)
        postNotice = paid?()=>sound.paid():()=>toast('扣费没有成功，这趟免单')
      }
      options.newcomer?.arrived(!!to.waived)
    } finally {
      rolling = false
      cancelTravel = undefined
      await view.leave()
      if(transit===view) transit = undefined
      postNotice?.()
    }
  }
  let cancelTravel:(()=>void)|undefined
  function summonBack(){
    s = path!.stop; speed = 0; place(0); model!.root.visible = true
    dropCore(); core = parkCoreTaxi(pos.x,pos.z,-Math.sin(yaw),-Math.cos(yaw))
    if(core) coreDrive(0,true); else draw(0,true)
  }

  // --- 镜头 -------------------------------------------------------------------------------------
  function aim(x:number,y:number,z:number,lx:number,ly:number,lz:number){point(x/TAXI_SCALE,z/TAXI_SCALE,y,eyeTo); point(lx/TAXI_SCALE,lz/TAXI_SCALE,ly,lookTo)}
  function frame(dt:number,player:Walker) {
    if(phase==='arriving') {
      // 车从远处驶来：镜头定在停车点前方的路面上
      const at = Math.min(path!.length,path!.stop+7.5)
      onPath(path!,at,Math.max(0,kerb-2.4),a); eyeTo.set(a.x,options.ground(a.x,a.z,anchor.y)+1.35,a.z); lookTo.copy(pos); lookTo.y += .85
    } else if(phase==='depart') {
      // 起步时镜头留在原地慢慢升高，目送车开走
      eyeTo.copy(eye); eyeTo.y += dt*1.5; lookTo.copy(pos); lookTo.y += .8
    } else aim(3.1,1.9,5.2,.6,.75,.1)
    const under = options.ground(eyeTo.x,eyeTo.z,pos.y)+.6; if(eyeTo.y<under&&under-eyeTo.y<4) eyeTo.y = under
    if(cut&&(phase==='arriving'||phase==='picking')) {eye.copy(eyeTo); look.copy(lookTo)}
    else if(cut) {eye.copy(camera.position); camera.getWorldDirection(look); look.multiplyScalar(Math.max(3,eye.distanceTo(player.heli.figure.position))).add(eye)}
    cut = false
    const k = 1-Math.exp(-dt*(phase==='arriving'?6:3.2))
    eye.lerp(eyeTo,phase==='depart'?1:k); look.lerp(lookTo,phase==='arriving'||phase==='depart'?1-Math.exp(-dt*8):k)
    // 过场上云期间镜头归 CinemaRig（taxi-ride/sky.ts）管，这里只继续算平滑后的落点机位供俯冲对齐
    if(!transit){camera.position.copy(eye); camera.lookAt(look)}
  }

  // --- 每帧 -------------------------------------------------------------------------------------
  function tick(elapsed:number) {
    if(phase==='idle'||phase==='calling'||(phase==='transit'&&!rolling)) return
    const dt = Math.min(.1,elapsed), player = walker()
    if(!player?.active){abortRide(); return}
    clock += dt
    const passengerSeat = player.passenger
    if(phase==='coming') {
      const there = drive(dt,path!.stop,11)
      ui.coming(plate,core?Math.hypot(core.stop.x-pos.x,core.stop.z-pos.z):path!.stop-s)
      if(there){if(!honked){honked = true; sound.honk()} set('waiting')}
    } else if(phase==='waiting') {
      draw(dt,true); const gap = pos.distanceTo(player.footPosition)
      ui.ready(plate,gap,canBoard())
      if(gap>25) clock = Math.max(0,clock-dt*.75)
      if(clock>WAIT_S||gap>PICKUP_RANGE+120){toast('等太久，车先走了'); cancel()}
    } else if(phase==='boarding') {
      // 走到门后 → 顺势拉门退半步 → 迈进门洞 → 连续弧线坐进后座（朝车头）并随手带上门
      // 角色本地前方为 −Z（与车头一致）：面朝车内 = yaw + π/2，面朝车外 = yaw − π/2，朝车头 = yaw
      const walking = routeLength/PACE, t = clock-walking, faceIn = yaw+Math.PI/2, faceFwd = yaw
      let door = 0, reach = false
      if(t<0) {walkAngle = along(route,clock*PACE,step); passengerSeat.pose('taxi',step,walkAngle,'walk',dt,false)}
      else if(t<BOARD.pull) {
        const k = span(t,BOARD.open,BOARD.pull); door = k; reach = t>BOARD.open*.5
        standAt(HANDLE,step); standAt(PULLED,seat); step.lerp(seat,k)
        passengerSeat.pose('taxi',step,turnTo(walkAngle,faceIn,span(t,0,.22)),'idle',dt,false)
      } else if(t<BOARD.step) {
        door = 1; standAt(PULLED,step); standAt(GAP,seat); step.lerp(seat,span(t,BOARD.pull,BOARD.step))
        passengerSeat.pose('taxi',step,faceIn,'walk',dt,false)
      } else if(t<BOARD.sit) {
        // 连续弧线：提前弯腰切坐姿低头进门洞（SILL 压低到 −0.18 避开门框上沿），再滑坐到后排并顺势带门
        const k = span(t,BOARD.step,BOARD.sit)
        door = t<BOARD.closeStart?1:1-span(t,BOARD.closeStart,BOARD.close); reach = t>=BOARD.closeStart&&door>.25
        standAt(GAP,step); seatAt(SILL,mid,-.18); seatAt(SEAT,seat,-.14); quad(step,mid,seat,k,step)
        passengerSeat.pose('taxi',step,turnTo(faceIn,faceFwd,span(t,BOARD.step,BOARD.step+.46)),k>.12?'sit':'walk',dt,false)
      } else {
        door = 1-span(t,BOARD.closeStart,BOARD.close); reach = t<BOARD.close&&door>.25
        seatAt(SEAT,step,-.14); passengerSeat.pose('taxi',step,faceFwd,'sit',dt,t>=BOARD.close-.08)
      }
      if(t>=BOARD.sit-.15) anchor.copy(standAt(KERB,seat))
      if(model) {model.setDoor(door); if(reach) player.heli.arms.right(model.handle(grip))}
      if(clock-dt<walking+BOARD.open&&clock>=walking+BOARD.open) sound.door(true)
      if(clock-dt<walking+BOARD.close&&clock>=walking+BOARD.close) sound.door(false)
      draw(dt,true); frame(dt,player)
      if(t>BOARD.done) openMap()
    } else if(phase==='picking') {
      draw(dt,true); passengerSeat.pose('taxi',anchor,yaw,'sit',dt,true); frame(dt,player)
    } else if(phase==='transit') {
      // 镜头往云上爬，车接着往前开（镜头归过场管）
      if(path) drive(dt,path.length,10,false); passengerSeat.pose('taxi',anchor,yaw,'sit',dt,true)
    } else if(phase==='depart') {
      drive(dt,path!.length,10,false); passengerSeat.pose('taxi',anchor,yaw,'sit',dt,true); frame(dt,player)
      if(clock>2.6||path!.length-s<1) void go()
    } else if(phase==='arriving') {
      const road = path
      if(!arriveReady&&road) {
        const left = Math.max(0,road.stop-s)
        // 估算到站停稳所需时间（9 m/s 巡航 + 2.6 m/s² 减速）；留约 2.6 s 给落地后完整目送靠边停车
        const eta = Math.max(0,left-15)/9+Math.sqrt(2*Math.min(left,15)/2.6)
        if(!transit||transit.diveLeft<=Math.max(0,eta-2.6)) {
          arriveReady = true
          speed = Math.min(9,Math.sqrt(Math.max(0,2*2.6*left)))
        }
      }
      let there = false
      if(arriveReady&&road) there = drive(dt,road.stop,9)
      else draw(0,false)
      passengerSeat.pose('taxi',anchor,yaw,'sit',dt,true); frame(dt,player)
      if(there&&!transit) stepOut()
    } else if(phase==='alighting') {
      // 开门 → 连续弧线出腿迈出车门 → 绕到门后 → 顺势推门关上 → 轻快走到路边（朝车头方向）
      const t = clock, faceIn = yaw+Math.PI/2, faceOut = yaw-Math.PI/2, faceFwd = yaw
      let door = 1, reach = false, done = false
      if(t<ALIGHT.exitStart) {
        door = span(t,0,ALIGHT.open); reach = t>=.08&&door>.2
        seatAt(SEAT,step,-.14); passengerSeat.pose('taxi',step,faceFwd,'sit',dt,t<.1)
      } else if(t<ALIGHT.exitEnd) {
        door = span(t,0,ALIGHT.open); reach = t<ALIGHT.open&&door>.2
        const k = span(t,ALIGHT.exitStart,ALIGHT.exitEnd)
        seatAt(SEAT,step,-.14); seatAt(SILL,mid,-.18); standAt(GAP,seat); quad(step,mid,seat,k,step)
        passengerSeat.pose('taxi',step,turnTo(faceFwd,faceOut,span(t,ALIGHT.exitStart,ALIGHT.exitStart+.42)),k>.72?'walk':'sit',dt,false)
      } else if(t<ALIGHT.back) {
        const k = span(t,ALIGHT.exitEnd,ALIGHT.back); standAt(GAP,step); standAt(PULLED,seat)
        const angle = faceDir(seat.x-step.x,seat.z-step.z); step.lerp(seat,k)
        // 走到门后末端提前开始朝向车门，衔接推门更连贯
        const aimAngle = k<.7?turnTo(faceOut,angle,Math.min(1,k*3)):turnTo(angle,faceIn,span(k,.7,1))
        passengerSeat.pose('taxi',step,aimAngle,'walk',dt,false); walkAngle = aimAngle
      } else if(t<ALIGHT.close) {
        const k = span(t,ALIGHT.back,ALIGHT.close); door = 1-k; reach = true
        standAt(PULLED,step); standAt(HANDLE,seat); step.lerp(seat,k)
        passengerSeat.pose('taxi',step,turnTo(walkAngle,faceIn,span(t,ALIGHT.back,ALIGHT.back+.14)),'idle',dt,false)
      } else {
        door = 0; standAt(HANDLE,step); standAt({x:KERB.x+walkOut/TAXI_SCALE,z:KERB.z},seat)
        const walkEnd = ALIGHT.close+Math.max(ALIGHT.walk-ALIGHT.close,step.distanceTo(seat)/PACE)
        const k = (t-ALIGHT.close)/(walkEnd-ALIGHT.close), angle = faceDir(seat.x-step.x,seat.z-step.z)
        // 跨路沿、上绿化带按台阶走上去：高度跟着地面变，但每秒最多 2.5 米，不一帧跳上去
        step.lerp(seat,Math.min(1,k)); if(t-dt<ALIGHT.close) footY = step.y
        const y = options.stand(step.x,step.z,footY); if(Math.abs(y-footY)<.5) footY += THREE.MathUtils.clamp(y-footY,-dt*2.5,dt*2.5)
        step.y = footY
        passengerSeat.pose('taxi',step,t<ALIGHT.close+.18?turnTo(faceIn,angle,span(t,ALIGHT.close,ALIGHT.close+.18)):turnTo(angle,faceFwd,span(t,walkEnd-.26,walkEnd+.06)),k<1?'walk':'idle',dt,false)
        done = t>walkEnd+.08
      }
      if(model) {model.setDoor(door); if(reach) player.heli.arms.right(model.handle(grip))}
      if(clock-dt<=0&&clock>0) sound.door(true)
      if(clock-dt<ALIGHT.close&&clock>=ALIGHT.close) sound.door(false)
      draw(dt,true); frame(dt,player)
      if(done) {
        const at = step.clone()
        preset = target = undefined; set('leaving'); passengerSeat.alight('taxi',at); player.face(yaw,.2)
      }
    } else if(phase==='leaving') {
      model!.setDoor(0)
      const end = drive(dt,path!.length,10,false)
      if(end||clock>14) dismiss()
    }
  }
  function abortRide() {
    if(phase==='idle') return
    const picking = phase==='picking'
    cancelTravel?.(); transit?.remove(); transit = undefined
    dismiss()
    if(picking) options.map()?.cancelPick()
  }

  window.addEventListener('keydown',event=>{
    if(event.repeat) return
    if(ABOARD.has(phase)) {
      // 上下车动画期间吞掉动作键，免得顺手开了旁边的店或骑走路边的车；Esc、地图搜索不受影响
      if(phase!=='picking'&&(hits(event.code,'interact')||hits(event.code,'view')||event.code==='KeyV'||event.code==='KeyM')) {event.stopImmediatePropagation(); event.preventDefault()}
      return
    }
    if(isGlobalHotkeyBlocked(event.target)) return
    if(phase==='waiting'&&hits(event.code,'interact')) {
      const decision = walker()?.shop.getInteractDecision?.()
      if(decision&&decision.action!=='none'&&decision.priority>=1&&decision.priority<=4) return
      if(board()){event.stopImmediatePropagation(); event.preventDefault()}
    } else if(hits(event.code,'taxi')&&walker()?.active&&!isModalOrOverlayOpen()) {
      // IDOK-1022: H 也是开汽车时的喇叭键（ui/walk.ts:349）。开汽车时不弹提示、不 preventDefault，让喇叭正常响。
      const action = taxiHotkeyAction(document.body.dataset.ride, walker()?.vehicle)
      if(action==='horn') return
      event.preventDefault()
      // 骑车/乘车时按 H 不再静默忽略，提示先下车（下车受阻时残留骑行状态曾让玩家以为打车坏了）。
      if(action==='hail') void hail()
      else toast('先下车再叫车')
    }
  },true)
  window.addEventListener('taxi:hail',event=>void hail((event as CustomEvent<TaxiTarget|undefined>).detail??undefined))

  return {
    tick,hail,board,cancel,abort:abortRide,
    get active(){return ABOARD.has(phase)},
    get phase(){return phase},
    /** 停着 / 开着的车，给街上的车流避让 */
    get blocker(){return model?.root.visible&&phase!=='transit'?blocker:undefined},
    get probe(){return {phase,plate,core:!!core,coreMiss,s,speed,stop:path?.stop??0,length:path?.length??0,kerb,lane,yaw,car:{x:pos.x,y:pos.y,z:pos.z},anchor:{x:anchor.x,y:anchor.y,z:anchor.z},door:model?.door??0,target}},
  }
}
export type TaxiRide = ReturnType<typeof createTaxiRide>
