import {createDutyConnection} from './traffic-duty/slot'
import {config as combatConfig,type CombatPacket} from './combat/net'
import type {AnimationClip,Scene,Camera} from 'three'
import {defaultAvatar,type Avatar} from '../../lib/avatar'
import {createAuthorityClient,type WalkerAuthorityAdapter} from './net-authority-client'
import type {AuthorityPose} from './net-authority'
import {bindChat,receiveChat,setChatSelf} from './chat-store'
import {players,type Pose,type Player} from './net-players'
import {onUser} from './ui/account'
import type {MpStatus} from './ui/mp-pref'
import {setRoster,clearRoster,type RosterPlayer} from './mp-roster'
import {fingerprint,legacyFingerprint,deviceSummary} from './fingerprint'
import {UNSTUCK_RANGE_M,bindTravel,pendingCreatorClaim,prepareTravel,rejectTravel,settleCreatorClaim,travelTarget,type TravelReply} from './mp-travel'
import {fault} from './telemetry'
import {WS_MALFORMED_CLOSE_CODE,parseWsFrame} from './lib/ws-frame'
import {poseChannel} from './pose-channel'
import {rtTraffic} from './traffic/rt-feed'
/** 捞人申请的服务端应答（对应 rescue-service.mjs 的 requestRescue 返回）。 */
export type RescueReply={
  ok:boolean
  error?:string
  id?:string
  minutes?:number
  effectiveMinutes?:number
  retryAfterMs?:number
  min?:number
  max?:number
}

import {bindRide,clearRide,isPassenger,receiveRide} from './carpool/state'
import {myParking,receiveParking,setParkingUid} from './game/room-parking'
import type {CaptureClientContext, CheatCapturePacket} from './cheat-capture'
import {replayMode} from './sim/replay-guard'

function publish(detail:MpStatus){window.dispatchEvent(new CustomEvent('glol:mp-status',{detail}))}

type State='connecting'|'online'|'offline'|'replaced'
export type ActivityReport={act:string;detail?:string}
export type MobilityMode='foot'|'bike'|'bicycle'|'car'|'boat'|'drone'
export type MobilityState={mode:MobilityMode;id?:string}
let rosterRequester:(()=>void)|null=null
let subCount=0
/** 地图 / 玩家列表调用：on=true 开始收远距离名册，false 停止。引用计数，两个面板同时开也安全。
 *  计数放在模块级：地图可能比 socket 先打开，联网后要补发订阅。 */
export function requestRoster(on:boolean){subCount=Math.max(0,subCount+(on?1:-1));rosterRequester?.()}

/** 捞人申请：模块级持有者，让 UI 不用拿到 attachNet 的返回值就能发起申请。
 *  未联网时返回 offline，调用方据此回一句人话而不是空等。 */
let rescueRequester:((minutes:number)=>Promise<RescueReply>)|null=null
export function requestRescueNow(minutes:number):Promise<RescueReply>{
  return rescueRequester?rescueRequester(minutes):Promise.resolve({ok:false,error:'offline'})
}

export function attachNet(scene:Scene,clips:AnimationClip[],getPose:()=>Pose,getAvatar:()=>Avatar,camera:Camera,getActivity?:()=>ActivityReport,onCombat?:(p:CombatPacket,self:string)=>void,onSetback?:(x:number,y:number,z:number,code?:string)=>void,getCaptureContext?:()=>CaptureClientContext,getMobility?:()=>MobilityState,onMountRejected?:(reason:string)=>void,restoreHeight?:(x:number,y:number,z:number,valid:()=>boolean)=>Promise<number>,walkerAuthority?:WalkerAuthorityAdapter|Promise<WalkerAuthorityAdapter>) {
  const peers=players(scene,clips,camera)
  let authorityClient:ReturnType<typeof createAuthorityClient>|undefined
  let authorityUnsupported=false,authorityDeclared=false,authorityOnlineCount=0
  const authorityMetadata=new Map<string,Player>(),authorityPoses=new Set<string>()
  function noteAuthorityPlayer(player:Player){if(player&&typeof player.id==='string'&&player.id)authorityMetadata.set(player.id,{...player})}
  function syncAuthorityPeers(poses:AuthorityPose[]){
    const next=new Set<string>()
    for(const pose of poses){
      if(authorityPoses.has(pose.id))next.add(pose.id);else if(authorityMetadata.has(pose.id)||pose.id)next.add(pose.id)
      const base=authorityMetadata.get(pose.id)
      const player:Player={
        ...base,...pose,
        name:base?.name??`市民 ${pose.id}`,
        avatar:base?.avatar??defaultAvatar(1),
        bx:pose.x,bz:pose.z,byaw:pose.yaw,
        sc:base?.sc??0,sb:base?.sb??0,sp:base?.sp??0,br:base?.br??0,
        authority:true,
      }
      if(authorityPoses.has(pose.id))peers.moveAuthority(pose.id,player)
      else{peers.add(player);authorityPoses.add(pose.id)}
    }
    for(const id of [...authorityPoses])if(!next.has(id)){authorityPoses.delete(id);peers.remove(id)}
  }
  // 位置快照的二进制通道。Worker 解不出来（老浏览器、Worker 被禁用、解包异常）
  // 就永久降级回 JSON，不能让一次失败把整局联机打掉。
  // guiling.pose.json=1 可用于线上临时排查。
  let poseBinary=typeof Worker!=='undefined'&&localStorage.getItem('guiling.pose.json')!=='1'
  let channel:ReturnType<typeof poseChannel>|undefined
  function closeChannel(){channel?.close();channel=undefined}
  function ensureChannel(ws:WebSocket){
    if(!poseBinary)return undefined
    // 每条新连接都要设：channel 跨重连复用，只在首次创建时设会让重连后的二进制帧变成 Blob。
    ws.binaryType='arraybuffer'
    if(channel)return channel
    try{
      const worker=new Worker(new URL('./pose.worker.ts',import.meta.url),{type:'module'})
      // 回调看当前连接而不是首条连接；换连接时 invalidate 丢掉旧连接还没解完的帧。
      channel=poseChannel(worker,(id,pose)=>{if(socket)peers.move(id,pose)},()=>{
        // Worker 挂了：永久降级，重连时不再声明 pose1
        poseBinary=false;closeChannel()
        try{socket?.close(4002,'pose worker unavailable')}catch{}
      })
      return channel
    }catch{poseBinary=false;return undefined}
  }
  let travelReply:((reply:TravelReply)=>void)|undefined
  /** 捞人申请的应答回调；同一时刻只允许一条在途申请。 */
  let rescueReply:((reply:RescueReply)=>void)|undefined
  /** 在途申请的序号：迟到的旧应答不能结掉新的请求。 */
  let rescueReplySeq=0
  let rescueSequence=0
  let arrival:'restore'|'travel'|'resume'='restore'
  let landingPaused=false,rejoinTimer=0
  let account:string|null|undefined
  // 被封禁 / 票据被拒：不会有连接来改位置了，别把人一直停在「正在连接」
  let released=false
  let travelSequence=0
  let joinClaim:ReturnType<typeof pendingCreatorClaim>
  bindTravel(async(reason,x,z)=>{
    const cur=getPose(),dist=Math.hypot(cur.x-x,cur.z-z)
    if(landingPaused && dist>24)return rejectTravel('cooldown')
    if(state!=='online'||dist<=24)return true
    // 联机不能传送，去哪都坐龟龟打车：服务端只批打车下车、60 m 内复位（unstuck，按服务端位置核对）、
    // 救护车送医（hospital）和新角色机场落点（creator）；地图点选、站点直达都不再发请求
    const taxi=reason==='taxi',hop=reason==='unstuck'&&dist<=UNSTUCK_RANGE_M
    const target=taxi||hop?null:travelTarget(reason,x,z)??null
    if(reason==='unstuck'&&!hop)return rejectTravel('range')
    if(!taxi&&!hop&&!target)return rejectTravel('travel')
    if(travelReply)return rejectTravel('busy')
    const precheck=taxi||hop||dist<=200
    const granted=await prepareTravel(reason,x,z,()=>new Promise(resolve=>{
      const timeout=setTimeout(()=>travelReply?.({ok:false,code:'timeout'}),4000)
      travelReply=result=>{clearTimeout(timeout);travelReply=undefined;resolve(result)}
      send({t:'travel',seq:++travelSequence,reason:reason.split(':')[0],target:taxi?'taxi':hop?'unstuck':target,...(taxi||hop?{x,z}:{}),...(precheck?{precheck:true}:{})})
    }),delay=>{
      const earliest=performance.now()+delay
      landingPaused=true;stop();arrival='travel'
      return ()=>{if(!disposed)rejoinTimer=window.setTimeout(()=>{landingPaused=false;if(account&&!disposed)void connect()},Math.ceil(Math.max(0,earliest-performance.now())))}
    })
    // 已在线时新角色落点走普通传送：服务端批了就算确认（IDOK-1075）
    if(granted===true&&target?.startsWith('creator:'))settleCreatorClaim(true)
    return granted
  })
  let socket:WebSocket|undefined,attempt=0,generation=0,timer=0,lastSent=-Infinity,lastRoster=-Infinity,lastActCheck=-Infinity,disposed=false
  let lastRosterV=0,rosterPaused=false,subTimer=0
  let lastActKey='',lastMobKey=''
  let mobilitySeq=0
  let state:State='offline',online=0
  // AOI 之后 peers 只有身边 ~150m 的人；整座城的人来自服务端每 5s 一次的 roster（只有位置，没有朝向）
  let myId='',myUid=0,myName='',far=new Map<string,RosterPlayer>()
  const badge=new URLSearchParams(location.search).has('debug')?document.createElement('output'):null
  // ui/hud.css 的 body>output 规则（给 ?debug 帧统计用）也会套到这个徽标上，补 left/bottom:auto，否则四边都被钉住、撑满全屏成一个白色大圆
  if(badge){badge.style.cssText='position:fixed;top:0;right:0;left:auto;bottom:auto;z-index:99;background:white;color:black';document.body.append(badge)}
  let sequence=0, desired=0, sent=-1
  let sentTimes:number[]=[]
  function flushEmote(){
    if(state!=='online'||desired===sent)return
    const now=performance.now()
    sentTimes=sentTimes.filter(t=>now-t<1010)
    if(desired && sentTimes.length>=2)return
    send({t:'emote',id:desired,s:++sequence});sent=desired;if(desired)sentTimes.push(now)
  }
  function emote(id:number){if(id===desired&&id)sent=-1;desired=id;flushEmote()}
  function status(){return {state,online}}
  function update(next:State,count=0,halted=false){state=next;online=count;bindChat(next==='online'?send:undefined);if(next!=='online'){far.clear();clearRoster();onCombat?.({id:myId,hp:combatConfig.hpMax,dn:0,remaining:0,progress:0,helper:''},myId)}if(badge)badge.textContent=`${state} · ${online}`;publish({state,online,joining:!!account&&arrival==='restore'&&!released,halted})}
  /** 发出去了返回 true；连接不在（静默续连中、刚断开）返回 false，调用方据此立即提示而不是空等。 */
  function send(packet:object){
    if(authorityClient)return authorityClient.send(packet)
    if(socket?.readyState!==WebSocket.OPEN)return false
    socket.send(JSON.stringify(packet));return true
  }
  const dutySlot=createDutyConnection(send,()=>welcomed && socket?.readyState===WebSocket.OPEN)
  function replacePlayers(msg:{players:Parameters<typeof peers.add>[0][];online:number}){
    if(authorityClient){
      authorityOnlineCount=msg.online
      for(const player of msg.players)noteAuthorityPlayer(player)
      if(authorityClient.ready()){attempt=0;update('online',msg.online)}
      return
    }
    peers.clear();authorityPoses.clear();for(const player of msg.players)peers.add(player)
    attempt=0;update('online',msg.online)
  }
  // 远距离名册订阅：只在打开大地图/玩家列表时开，关闭即退订；45s 续订防止被服务端按超时清理
  function applySub(){
    if(subCount>0){
      send({t:'roster_sub',since:lastRosterV})
      if(!subTimer)subTimer=window.setInterval(()=>{if(subCount>0)send({t:'roster_ping'})},45000)
    }else{
      if(subTimer){clearInterval(subTimer);subTimer=0}
      send({t:'roster_unsub'});far.clear()
    }
  }
  bindRide(send)
  rosterRequester=applySub
  if(subCount>0)applySub()   // 地图先开了、后联网：连上即补订阅
  // 不能像以前那样 6 次之后永久放弃：满员、同一出口 IP 挤爆、切后台被断，都是暂时的。
  // 一旦放弃，玩家只能刷新页面，表现出来就是「联机时好时坏」。
  function retry(fixed?:number,quiet=false){
    // quiet：CDN 大陆节点 40–60 秒会掐一次长连接，这种断开必须无感续连——
    // 不切 offline、不显示「联机中」，界面上的在线人数和场景都不动
    if(!quiet)update('offline')
    if(disposed)return
    const backoff=fixed??Math.min(1000*2**Math.min(attempt++,5),16000)
    timer=window.setTimeout(()=>{void connect(quiet)},Math.round(backoff*(0.8+Math.random()*0.4))) // rng:net
  }
  async function connect(quiet=false){
    if(landingPaused||disposed||replayMode)return // IDOK-936: replays stay offline
    // 复用在用的连接：切偏好、重复触发、取票竞态都不能再建第二条（一条 tab 只许一条 socket）
    if(socket&&(socket.readyState===WebSocket.OPEN||socket.readyState===WebSocket.CONNECTING))return
    clearTimeout(timer)
    const version=++generation;released=false;if(!quiet)update('connecting')
    try{
      const response=await fetch('/api/rt/ticket',{method:'POST',credentials:'same-origin'})
      if(version!==generation)return
      if(response.status===403){released=true;update('offline');return}
      if(!response.ok)throw Error('ticket unavailable')
      const {ticket}=await response.json();if(version!==generation)return
      const authorityAdapter=walkerAuthority?await walkerAuthority:undefined
      if(version!==generation)return
      const endpoint=localStorage.getItem('guiling.ws')||`${location.protocol==='https:'?'wss':'ws'}://${location.host}/ws`
      const useAuthority=!!authorityAdapter&&!authorityUnsupported&&authorityDeclared
      const previous=socket
      if(authorityClient){authorityClient.disconnect();authorityClient=undefined}
      if(previous){previous.onopen=previous.onmessage=previous.onclose=previous.onerror=null;try{previous.close(1000,'replace')}catch{}}
      authorityMetadata.clear();authorityOnlineCount=0
      const ws=new WebSocket(endpoint);socket=ws;welcomed=false;channel?.invalidate()
      if(useAuthority&&authorityAdapter){
        authorityClient=createAuthorityClient({
          socket:ws,ticket,adapter:authorityAdapter,
          onReady(){if(version!==generation)return;welcomed=true;attempt=0;update('online',authorityOnlineCount)},
          // transport 交下来的是已解析对象，而 handle 只认字符串（parseWsFrame）；
          // 直接塞对象会被判 non-string-frame，累计 3 条就 close(4002) 并无限重连。
          onMessage(message){pump(new MessageEvent('message',{data:JSON.stringify(message)}))},
          onBinary(data){if(data instanceof ArrayBuffer&&rtTraffic.accepts(data))rtTraffic.receive(data)},
          onClose(event){handleClose(event)},
          onFatal(fault){console.warn('[net] authority protocol fault',fault)},
        })
      }
      // 必须在 onmessage 之前就把 binaryType 设成 arraybuffer，否则收到的
      // 二进制帧会是 Blob，永远进不了 ArrayBuffer 分支——而 channel 又只在
      // 那个分支里才会被创建，形成死锁：不设类型收不到 ArrayBuffer，
      // 收不到就不建 channel。这里提前建好。权威连接不创建旧位置 Worker。
      if(!useAuthority&&poseBinary)ensureChannel(ws)
      let badFrames=0
      if(!useAuthority)ws.onopen=()=>{badFrames=0;if(version===generation){const initial=getActivity?.();lastActKey=initial?`${initial.act}|${initial.detail??''}`:'';const mob=getMobility?.();lastMobKey=mob?`${mob.mode}|${mob.id??''}`:'';joinClaim=arrival==='restore'?pendingCreatorClaim():undefined;if(joinClaim)joinClaim.sent=true
        // IDOK-1075：新角色落在机场时，join 声明 creator 落点，服务端核对后放行或放回原处
        const joinArrival=joinClaim?'creator':arrival
        send({t:'join',ticket,fp:fingerprint(),lfp:legacyFingerprint(),dev:deviceSummary(),avatar:getAvatar(),caps:['roster3','vstate1',...(poseBinary?'pose1':''),...(rtTraffic.capability?[rtTraffic.capability]:[])],...(initial?{act:initial.act,actDetail:initial.detail}:{}),...(mob?{vmode:mob.mode,...(mob.id?{vid:mob.id}:{})}:{}),arrival:joinArrival,...(joinArrival==='restore'?{}:getPose())})}}
      // 消息必须按到达顺序处理：welcome 可能要等落点高度（restoreHeight），
      // 这期间到的 join/leave/pos 先排队，等 welcome 处理完再依次处理，
      // 否则它们会先于 welcome 生效，随后又被 welcome 的整表替换清掉。
      let backlog:MessageEvent[]|undefined
      const pump=(event:MessageEvent)=>{
        if(backlog){backlog.push(event);return}
        const pending=handle(event)
        if(!pending)return
        backlog=[]
        void pending.catch(()=>{}).then(()=>{
          const queued=backlog??[];backlog=undefined
          for(let next=queued.shift();next;next=queued.shift()){pump(next);const again=backlog as MessageEvent[]|undefined;if(again){again.push(...queued);break}}
        })
      }
      if(!useAuthority)ws.onmessage=pump
      const handle=(event:MessageEvent):Promise<void>|void=>{
        if(version!==generation)return
        // 只有服务端明确下发 authority_welcome 才启用预测/回滚；旧服务器永远走 legacy。
        if(!useAuthority&&!authorityClient&&authorityAdapter&&!authorityDeclared&&event.data&&typeof event.data==='string'&&event.data.includes('authority_welcome')){
          try{const probe=JSON.parse(event.data);if(probe?.t==='authority_welcome'&&probe?.v===5){authorityDeclared=true;setTimeout(()=>{if(version===generation)void connect(true)},0);return}}catch{}
        }
        // 二进制位置快照：首字节 0x51 是魔数，和 JSON 的 '{'(0x7B) 不撞。
        // 解码放在 Worker 里，主线程只收解析好的结构。
        // IDOK-1164：0x54 开头的是服务端车流帧（rt-feed.ts），其余二进制仍是位置快照
        if(event.data instanceof ArrayBuffer){if(rtTraffic.accepts(event.data)){rtTraffic.receive(event.data);return}(channel??ensureChannel(ws))?.push(event.data);return}
        const parsed=parseWsFrame(event.data)
        if(!parsed.ok){
          badFrames++
          console.warn('[net] malformed WS frame',{badFrames,reason:parsed.reason,snippet:parsed.snippet})
          if(badFrames===1)fault('error','net.ts',113,new SyntaxError(parsed.reason))
          if(badFrames>=3){try{ws.close(WS_MALFORMED_CLOSE_CODE,'malformed')}catch{}}
          return
        }
        badFrames=0
        const msg=parsed.msg as any
        switch(msg.t){
          case 'error':
            // Only an explicit capability refusal may select the legacy protocol on the
            // next socket. Ticket and malformed-protocol failures never take this path.
            if(useAuthority&&msg.code==='authority_unavailable')authorityUnsupported=true
            break
          case 'duty_state':dutySlot.receive(msg);break
          case 'travel_result':if(msg.seq===travelSequence)travelReply?.(msg);break
          // 捞人申请的结果：只认与在途请求序号匹配的应答，迟到的旧应答直接丢弃
          case 'rescue_ack':if(msg.seq===rescueReplySeq)rescueReply?.(msg as RescueReply);break
          case 'cheat_capture':{
            const packet=msg as CheatCapturePacket
            if(typeof packet.id==='string'&&typeof packet.token==='string'){
              void import('./cheat-capture').then(module=>module.triggerCheatCapture(packet,()=>{
                if(getCaptureContext){
                  const snap=getCaptureContext()
                  return {...snap,uid:snap.uid||myUid,nickname:snap.nickname||myName}
                }
                const pose=getPose(),act=getActivity?.()
                return {
                  uid:myUid,nickname:myName,
                  activity:act?.act??'walk',activityDetail:act?.detail??'',
                  stateLabel:act?.detail||act?.act||'步行',
                  speedMs:pose.v??0,verticalSpeedMs:0,grounded:pose.gr!==0,
                  foot:pose.foot!==false,bike:pose.bike??'',
                  x:pose.x,y:pose.y,z:pose.z,
                }
              })).catch(()=>{})
            }
            break
          }
          case 'banned':window.dispatchEvent(new CustomEvent('glol:mp-ban',{detail:msg}));break
          case 'chat':case 'chat_hist':case 'chat_del':case 'chat_mute':case 'chat_ack':receiveChat(msg);break
          case 'combat': {
            const old=peers.list().find(p=>p.id===msg.id)?.helper
            if(old)peers.helping(old,'')
            if(msg.helper)peers.helping(msg.helper,msg.id,msg.progress)
            if(msg.id===myId&&msg.by)peers.reveal(msg.by)
            peers.combat(msg);onCombat?.(msg,myId);break
          }
          case 'welcome':{
            if(useAuthority){
              sent=0;sentTimes=[];myId=String(msg.me?.id??'');myUid=Number(msg.me?.uid)||0;myName=String(msg.me?.name??'')
              authorityOnlineCount=Number(msg.online)||0
              setChatSelf(myUid);onCombat?.(msg.me,myId)
              for(const player of (msg.players??[]) as Player[])noteAuthorityPlayer(player)
              if(subCount>0)send({t:'roster_sub',since:lastRosterV})
              if(!msg.me?.resumed)clearRide()
              if(joinClaim){joinClaim=undefined;settleCreatorClaim(false)}
              // Legacy welcome is only roster/auth metadata here. Online authority starts
              // after authority_welcome plus the first full snapshot restores the Walker.
              break
            }
            sent=0;sentTimes=[];myId=String(msg.me?.id??'');myUid=Number(msg.me?.uid)||0;myName=String(msg.me?.name??'');setChatSelf(myUid);onCombat?.(msg.me,myId);if(subCount>0)send({t:'roster_sub',since:lastRosterV})
            const claim=joinClaim,accepted=!!claim&&!!msg.relocated&&Math.hypot(msg.relocated.x-claim.x,msg.relocated.z-claim.z)<=5
            joinClaim=undefined
            const finish=(floor?:number)=>{
              if(msg.relocated&&!accepted){const {x,y,z,code}=msg.relocated
                onSetback?.(x,floor??y,z,code);if(code&&code!=='resume_position')rejectTravel(code)}
              // 声明了 creator 落点（或声明还没来得及发出）：按服务端结果确认 / 回落
              if(claim||(arrival==='restore'&&pendingCreatorClaim()))settleCreatorClaim(accepted)
              welcomed=true;arrival='resume';setParkingUid(myUid);lastParkingPacket=undefined;nextParkingAt=0
              send({t:'duty',op:'status'})
              // 服务端没续上原来的会话：座位也没了（续上时服务端会补发 ride）
              if(!msg.me?.resumed)clearRide()
              // 续连（CDN 掐断后原地接管）：对账而不是清空重建，否则每 44 秒所有人的模型都会销毁再克隆一遍
              if(msg.me?.resumed){const keep=new Set((msg.players as {id:string}[]).map(p=>p.id))
                for(const p of peers.list())if(!keep.has(p.id))peers.remove(p.id)
                const have=new Set(peers.list().map(p=>p.id))
                for(const player of msg.players)if(have.has(player.id)){peers.move(player.id,player);peers.reconcile(player)}else peers.add(player)
                attempt=0;update('online',msg.online)}
              else replacePlayers(msg)
            }
            if(msg.relocated&&!accepted&&restoreHeight&&arrival==='restore'){const {x,y,z}=msg.relocated
              const valid=()=>version===generation&&ws===socket&&ws.readyState===WebSocket.OPEN
              return new Promise<number>(resolve=>resolve(restoreHeight(x,y,z,valid))).catch(()=>y).then(floor=>{if(valid())finish(floor)})
            }
            finish();break
          }
          case 'players':replacePlayers(msg);break
          case 'parking':receiveParking(msg.nearby);break
          case 'online':if(welcomed)update('online',msg.online);break
          case 'roster':far=new Map();for(const [id,name,x,z,joinedAt] of msg.players as [string,string,number,number,number][])if(id!==myId)far.set(id,{id,name,x,z,yaw:0,v:0,bike:false,joinedAt,far:true});lastRoster=-Infinity;break
          // 服务端没认可这次上车/上船/起飞：只处理当前这次请求的拒绝，退回步行并对齐到服务端位置
          case 'vstate_ack':{
            const local=getMobility?.()
            if(msg.ok!==false || (msg.seq!=null && msg.seq!==mobilitySeq) || !local || `${local.mode}|${local.id??''}`!==lastMobKey)break
            onMountRejected?.(msg.reason)
            // Authority corrections arrive in the next v5 self row and go through the
            // same rollback path; never write a parallel client-physics setback here.
            if(!useAuthority&&[msg.x,msg.y,msg.z].every(Number.isFinite))onSetback?.(msg.x,msg.y,msg.z)
            lastMobKey=msg.mode==='foot'?'foot|':''
            break}
          // 服务端判定这次移动不合法（超速/飞天/非法瞬移）：把自己拉回服务端认可的位置
          case 'setback':{
            if(useAuthority||isPassenger())break
            if(typeof msg.x==='number'&&typeof msg.z==='number')onSetback?.(msg.x,typeof msg.y==='number'?msg.y:0,msg.z)
            break}
          // 按需名册：只在打开大地图/玩家列表时订阅；near 是附近快照，full 是全量，其余是增量
          case 'roster3':{
            if(msg.paused){rosterPaused=true;lastRosterV=msg.v??lastRosterV;break}
            rosterPaused=false
            if(typeof msg.v==='number')lastRosterV=msg.v
            if(msg.full||msg.near){
              far=new Map()
              const list=(msg.full??msg.near??[]) as [string,string,number,number][]
              for(const [id,name,x,z] of list)if(id!==myId)far.set(id,{id,name,x,z,yaw:0,v:0,bike:false,far:true})
            }else{
              for(const id of (msg.del??[]) as string[])far.delete(id)
              for(const [id,name,x,z] of (msg.add??[]) as [string,string,number,number][])if(id!==myId)far.set(id,{id,name,x,z,yaw:0,v:0,bike:false,far:true})
              for(const [id,x,z] of (msg.up??[]) as [string,number,number][]){const q=far.get(id);if(q){q.x=x;q.z=z}}
            }
            if(typeof msg.total==='number')online=msg.total
            lastRoster=-Infinity;break}
          // 增量名册：只发新增/离开/移动≥2m 的人，每 30s 一次全量对账（服务端保证）
          case 'roster2':{
            if(msg.full){far=new Map();for(const [id,name,x,z,joinedAt] of msg.full as [string,string,number,number,number][])if(id!==myId)far.set(id,{id,name,x,z,yaw:0,v:0,bike:false,joinedAt,far:true})}
            else{
              for(const id of (msg.del??[]) as string[])far.delete(id)
              for(const [id,name,x,z] of (msg.add??[]) as [string,string,number,number][])if(id!==myId)far.set(id,{id,name,x,z,yaw:0,v:0,bike:false,far:true})
              for(const [id,x,z] of (msg.up??[]) as [string,number,number][]){const p=far.get(id);if(p){p.x=x;p.z=z}}
            }
            lastRoster=-Infinity;break}
          case 'join':if(useAuthority)noteAuthorityPlayer(msg.player as Player);else peers.add(msg.player);break
          case 'leave':if(!useAuthority)peers.remove(msg.id);break
          case 'pos':if(!useAuthority)peers.move(msg.id,msg);break
          case 'emote':peers.emote(msg.from,msg.id,msg.s);break
          // IDOK-613: 无人机挂真人需要在场的本人确认；服务端只做定向转发。
          case 'drone_mount_req':window.dispatchEvent(new CustomEvent('glol:drone-mount-req',{detail:{from:msg.from,name:msg.name,req:msg.req}}));break
          case 'drone_mount_res':window.dispatchEvent(new CustomEvent('glol:drone-mount-res',{detail:{from:msg.from,req:msg.req,ok:!!msg.ok}}));break
          // 牌局联机：服务端只转发 cards 信封，业务校验在 cards/room.ts（host 权威）。
          case 'ride':receiveRide(msg);break
          case 'ride_ack':window.dispatchEvent(new CustomEvent('glol:ride-ack',{detail:msg}));break
          case 'cards':window.dispatchEvent(new CustomEvent('glol:cards-net',{detail:msg}));break
          // IDOK-853：服务端运算的公交车队近况（bus/authority.ts 接收）
          case 'bus':window.dispatchEvent(new CustomEvent('glol:bus-net',{detail:msg}));break
          case 'avatar':if(useAuthority){const base=authorityMetadata.get(msg.id);if(base)base.avatar=msg.avatar;peers.avatar(msg.id,msg.avatar)}else peers.avatar(msg.id,msg.avatar);break
        }
      }
      const handleClose=(event:CloseEvent)=>{if(version!==generation)return;socket=undefined;authorityClient=undefined;welcomed=false;rtTraffic.disconnect()
        dutySlot.interrupted()
        // 续连快连路径：先别清场景。下一张 v5 全量快照会对账，
        // 清了反而会让所有模型空一帧、每 44 秒闪一次。
        const quietClose=event.code===1006||event.code===1005||event.code===1011
        if(!quietClose){peers.clear();authorityPoses.clear()}
        // 4001 = 同账号在别处在线（可能只是上次的旧连接还没被服务端回收）→ 等几秒再连
        // 另一台设备/标签页一直在线时会持续 4001，所以从 4s 起照常指数退避，不按固定间隔轮询
        // replaced = 另一台设备接管了同一个账号：这不是故障，别自动重连（否则两台设备会互相顶）
        if(event.code===4001&&/replaced/i.test(String(event.reason)))update('replaced',0,true)
        else if(event.code===4001){attempt=Math.max(attempt,2);retry()}
        // 4003 有两种：票据过期（第一次 1.2s 后重新取票，之后指数退避，免得票据一直被拒时每秒打一次）和被封禁（停下）
        else if(event.code===4003){if(/banned/i.test(String(event.reason))){released=true;update('offline')}else retry(attempt++===0?1200:undefined)}
        // 1006/1005/1011：连接被中间层掐断（CDN 节点、切网、息屏），服务端保留了 20 秒会话。
        // 前三次静默 250ms 直接续上；连续失败才回到正常的退避 + 显式 offline。
        else if(event.code===1006||event.code===1005||event.code===1011){const quick=attempt<3;retry(quick?250:undefined,quick)}
        else retry()}
    }catch{if(version===generation)retry()}
  }
  function stop(){authorityClient?.disconnect();authorityClient=undefined;dutySlot.disconnect();closeChannel();clearRide('left');generation++;clearTimeout(timer);travelReply?.({ok:false});socket?.close(1000,'stop');socket=undefined;peers.clear();update('offline')}
  function avatarChanged(){if(state==='online')send({t:'avatar',avatar:getAvatar()})}
  let welcomed=false
  function syncMobility(pose:Pose){
    if(!getMobility)return
    const next=getMobility()
    const key=`${next.mode}|${next.id??''}`
    if(key===lastMobKey)return
    lastMobKey=key
    send({t:'vstate',seq:++mobilitySeq,mode:next.mode,...(next.id?{id:next.id}:{}),...(authorityClient?{}:{x:pose.x,y:pose.y,z:pose.z})})
  }
  let lastParkingPacket:string|undefined, nextParkingAt=0
  function tick(dt:number){
    if(authorityClient){
      if(!welcomed)return
      const now=performance.now()
      authorityClient.tick(dt)
      syncAuthorityPeers(authorityClient.remotes.tick(now))
      flushEmote()
      const pose=getPose()
      syncMobility(pose)
      if(getActivity&&now-lastActCheck>=500){
        lastActCheck=now
        const next=getActivity()
        const key=`${next.act}|${next.detail??''}`
        if(key!==lastActKey){lastActKey=key;send({t:'act',act:next.act,detail:next.detail??''})}
      }
      peers.tick(dt,pose)
      if(now-lastRoster>=300){lastRoster=now;setRoster({me:{x:pose.x,z:pose.z,yaw:pose.yaw},at:now,players:mergeRoster()})}
      return
    }
    if(state!=='online'||!welcomed){if(lastParkingPacket!==undefined){setParkingUid(0);lastParkingPacket=undefined}return}
    flushEmote();const pose=getPose(),now=performance.now()
    syncMobility(pose)
    if(now>=nextParkingAt){
      nextParkingAt=now+1500
      const parked=myParking(getMobility?.().id), packet=JSON.stringify(parked)
      send({t:'parking',...(packet===lastParkingPacket?{}:{parked}),reset:lastParkingPacket===undefined});lastParkingPacket=packet
    }
    if(now-lastSent>=50 && socket && socket.bufferedAmount<4096){lastSent=now;send({t:'pos',...pose})}
    if(getActivity&&now-lastActCheck>=500){
      lastActCheck=now
      const next=getActivity()
      const key=`${next.act}|${next.detail??''}`
      if(key!==lastActKey){lastActKey=key;send({t:'act',act:next.act,detail:next.detail??''})}
    }
    peers.tick(dt,pose)
    if(now-lastRoster>=300){lastRoster=now;setRoster({me:{x:pose.x,z:pose.z,yaw:pose.yaw},at:now,players:mergeRoster()})}}
  function mergeRoster(){const live=peers.list().map(p=>({id:p.id,uid:p.uid,name:p.name,x:p.x,z:p.z,yaw:p.yaw,v:p.v,bike:!!p.bike,joinedAt:p.jt}))
    const seen=new Set(live.map(p=>p.id));return [...live,...[...far.values()].filter(p=>!seen.has(p.id))]}
  const unsubscribe=onUser(user=>{const id=user?.id??null;if(id===account)return
    account=id;stop();arrival='restore';released=false;if(id){attempt=0;void connect()}})
  window.addEventListener('glol:avatar-change',avatarChanged)
  // 切后台/关页面时干净收尾：手机浏览器经常直接冻结 WebSocket，主动关掉能立刻把服务端名额还回去，
  // 不用等心跳超时——这也是「同一账号第二次连不上」的常见来源。
  const pageHide=()=>{
    authorityClient?.disconnect();authorityClient=undefined
    dutySlot.disconnect()
    arrival='restore'
    bindChat()
    clearTimeout(timer);generation++
    const ws=socket;socket=undefined
    if(ws){ws.onopen=ws.onmessage=ws.onclose=ws.onerror=null;try{ws.close(1000,'pagehide')}catch{}}
  }
  const pageShow=()=>{if(!disposed&&!socket&&account&&state!=='replaced')retry(500)}
  window.addEventListener('pagehide',pageHide)
  window.addEventListener('pageshow',pageShow)
  const manual=()=>{if(!disposed){stop();attempt=0;void connect()}}
  window.addEventListener('glol:mp-reconnect',manual)
  // 聊天里的牌局邀请卡片问人数用；只放行牌局包。
  const cardsSend=(event:Event)=>{const p=(event as CustomEvent<{t?:string}>).detail;if(p?.t==='cards')send(p)}
  window.addEventListener('glol:cards-send',cardsSend)
  // 捞人申请：发到服务端，等 rescue_ack。离线或超时都返回可读的原因，
  // 不要把一个永远不合上的 Promise 丢给弹窗。
  const requestRescue=(minutes:number)=>new Promise<RescueReply>(resolve=>{
    if(state!=='online'||!socket||socket.readyState!==WebSocket.OPEN)return resolve({ok:false,error:'offline'})
    if(rescueReply)return resolve({ok:false,error:'busy'})
    // 记下这次请求的序号：服务端的应答要能对上，否则一个迟到的旧应答
    // 会把正在等待的新请求用旧结果结掉。
    const seq=++rescueSequence
    // 超时必须同时清掉 rescueReply，否则回调一直挂着，之后每次申请都返回 busy。
    const timeout=setTimeout(()=>{if(rescueReplySeq!==seq)return;const reply=rescueReply;rescueReply=undefined;rescueReplySeq=0;reply?.({ok:false,error:'timeout'})},8000)
    rescueReply=reply=>{clearTimeout(timeout);rescueReply=undefined;rescueReplySeq=0;resolve(reply)}
    rescueReplySeq=seq
    send({t:'rescue_req',seq,minutes})
  })
  rescueRequester=requestRescue
  return {list:peers.list,vehicle:peers.vehicle,vehicles:peers.vehicles,occupied:peers.occupied,send,emote,status,tick,who:()=>send({t:'who'}),probe:peers.probe,reconnect:manual,requestRescue,
    dutySlot,me:()=>({id:myId,uid:myUid,name:myName}),
    dispose(){setParkingUid(0);disposed=true;unsubscribe();stop();clearTimeout(timer);clearTimeout(rejoinTimer)
      bindRide();bindTravel();travelReply?.({ok:false});rescueReply?.({ok:false,error:'offline'})
      rescueRequester=null
      if(rosterRequester===applySub)rosterRequester=null
      if(subTimer){clearInterval(subTimer);subTimer=0}
      window.removeEventListener('glol:cards-send',cardsSend)
      if(socket){const ws=socket;socket=undefined;ws.onopen=ws.onmessage=ws.onclose=ws.onerror=null;try{ws.close(1000,'dispose')}catch{}}
      badge?.remove();window.removeEventListener('glol:avatar-change',avatarChanged);window.removeEventListener('glol:mp-reconnect',manual)
      window.removeEventListener('pagehide',pageHide);window.removeEventListener('pageshow',pageShow);publish({state:'off',online:0})}}
}
