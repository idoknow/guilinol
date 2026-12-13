import {nearestPlayable} from '../../../lib/play-region'
import {FOG_LIT} from '../../../lib/fog'
import {fogAnchors, fogLit} from '../walk/fog'
import {getPlayMode} from '../game/play-mode'
import {operation} from '../telemetry'
import {safeSetPointerCapture} from '../lib/dom-guards'
import * as THREE from 'three'
import type {Host} from './host'
import type {Atlas, Place} from '../map/atlas'
import {spots, waterDocks, type Spot, type WaterDock} from './spots'
import {mapLandmarks, LANDMARK_KIND_LABEL, type LandmarkKind, type MapLandmark} from './map-landmarks'
import {isGlobalHotkeyBlocked,isTextInputTarget} from '../walk/input-guard'
import {builtBoundary,loadRegional,northwest as regionNW,southeast as regionSE} from '../map/regional'
import {loadBuildingMarks,type BuildingMarks} from '../map/building-marks'
import {ll2xz} from '../../../lib/projection'
import {parkingOf} from '../game/bike-location'
import {getState} from '../game/state'
import {hasClaimedSpotBounty} from '../game/commerce'
import {listShops, type ShopTriggerDef} from '../game/shops'
import {buildGameplayFixedPins, carouselGroupOf, carouselLabelOf, formatDistance, GAMEPLAY_CATEGORY_BY_ID, GAMEPLAY_FAMILIES, GAMEPLAY_FAMILY_BY_ID, landmarksReplacedByPins, mapLabelOf, mapLayerOf, mapPoiPins, moneyOf, poiListRows, type GameplayMoney, searchGameplay, separateCoincidentPins, type GameplayCategoryId, type GameplayPin} from './gameplay-map-pins'
import {createPoiList, type PoiEntry, type PoiRow, type PoiSection} from './map-poi-list'
import {PERSONAL_EBIKE_MODELS} from '../game/catalog'
import {drawBadge, renderIconSvg, gameplayBadgeStyle, landmarkBadgeStyle, ownedEbikeStyle, scenicBadgeStyle, type MapPaletteName} from './gameplay-map-icons'
import {roster, bearing, type RosterPlayer} from '../mp-roster'
/** 玩家昵称等外部字符串写进 innerHTML 前必须转义。 */
const esc = (v: unknown): string => String(v ?? '').replace(/[&<>"']/g, ch => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[ch] ?? ch))
import {requestRoster} from '../net'
import {touchUi} from '../ui/input-mode'
import type {DroneWreck} from '../drone'
import {TURTLE_SVG} from '../taxi-ride/ui'
import {busMapStops, busRoutePath, busRoutes, drawBusMark, type BusMapStop} from './bus-map'

// 地图 (M4): one canvas painter shared by the minimap and the full map. North up, world z grows south.
// Look follows docs/style.md: rice-paper ground, jade water, pale-green parks, karst peaks as ink mounds,
// vermilion only for the player and the viewpoint seals.
const C = {paper:'#efe8d8', green:'#d3dcc0', water:'#a6c9c1', waterEdge:'#86ada5', building:'#e0d6c3', buildingEdge:'#cdc1aa',
  road:'#fcfaf3', casing:'#cbbea4', major:'#f8ebcb', majorCasing:'#c4a676', path:'#b7aa90', ink:'#2a302c', inkSoft:'#5d655f',
  peak:'#7f9a7b', peakDark:'#4f6b55', seal:'#a9503c', sealSoft:'rgba(169,80,60,.55)', paperText:'#f4efe2',
  lmHub:'#2c4257', lmScenic:'#2f5d4b', lmCivic:'#8c5a2b', lmCampus:'#5c4569', lmFill:'rgba(244,239,226,.94)',
  bus:'#1f5aa6', busText:'#1c4c8a',
  shop:'#d9822b', shopText:'#9c4e0e', route:'#20d6c1', peer:'#2f7d70',
  halo:'rgba(239,232,216,.92)', roadHalo:'rgba(252,250,243,.95)',
  // IDOK-620：未探索区域盖一层 50% 的雾，底下的路网、水系、建筑轮廓都要看得清。
  fog:'rgba(104,116,122,.5)'}
// Phase 2 街头 palette (docs/style.md 第二期 · 小地图): night-asphalt ground, grey roads, white arterials, jade water.
const STREET:typeof C = {paper:'#1b1f25', green:'#1f3329', water:'#17414c', waterEdge:'#245866', building:'#2a2f37', buildingEdge:'#353b45',
  road:'#7d838c', casing:'#14171b', major:'#e9e6de', majorCasing:'#0d0f12', path:'#4c525b', ink:'#f6f4ef', inkSoft:'#c9ccd2',
  peak:'#2d4a3a', peakDark:'#203629', seal:'#20d6c1', sealSoft:'rgba(32,214,193,.5)', paperText:'#101216',
  lmHub:'#66b2ff', lmScenic:'#4bd4a0', lmCivic:'#e8b058', lmCampus:'#b896e8', lmFill:'rgba(27,31,37,.92)',
  bus:'#4f95ee', busText:'#9cc6ff',
  shop:'#f5b841', shopText:'#ffd166', route:'#20d6c1', peer:'#8fe3ff',
  halo:'rgba(16,18,22,.9)', roadHalo:'rgba(16,18,22,.9)',
  fog:'rgba(64,76,84,.5)'}
function landmarkColor(kind:LandmarkKind){
  return kind==='hub'?C.lmHub:kind==='scenic'?C.lmScenic:kind==='civic'?C.lmCivic:C.lmCampus
}
function drawOctagon(g:CanvasRenderingContext2D, half:number){
  const c = half*.52
  g.beginPath()
  g.moveTo(-half+c,-half); g.lineTo(half-c,-half); g.lineTo(half,-half+c); g.lineTo(half,half-c)
  g.lineTo(half-c,half); g.lineTo(-half+c,half); g.lineTo(-half,half-c); g.lineTo(-half,-half+c)
  g.closePath()
}
// IDOK-1106：区域地标不再盖单字印，换成四枚几何微徽（枢纽菱环 / 双峰 / 亭檐三柱 / 展卷书页），浅底托低权重，不抢玩法图标。
const LANDMARK_ICON = {hub:'lm_hub', scenic:'lm_scenic', civic:'lm_civic', campus:'lm_campus'} as const
let PALETTE:MapPaletteName = 'ink'
function drawLandmarkBadge(g:CanvasRenderingContext2D, x:number, y:number, s:number, m:MapLandmark, selected:boolean, dpr:number){
  const col = landmarkColor(m.kind)
  if(selected){
    g.save(); g.translate(x,y); g.globalAlpha = .3; g.strokeStyle = col; g.lineWidth = 3.2
    drawOctagon(g,s/2+3.5); g.stroke(); g.restore()
  }
  drawBadge(g,x,y,LANDMARK_ICON[m.kind],s,landmarkBadgeStyle(col,C.lmFill,m.tier),dpr)
}
// IDOK-1106：玩法点位徽章 = 家族矿物色 + 三级形状（宣纸 / 街头双主题），画布与右侧兴趣点列表共用。
function gameplayStyle(cat:GameplayCategoryId){
  const c = GAMEPLAY_CATEGORY_BY_ID[cat]
  return gameplayBadgeStyle(GAMEPLAY_FAMILY_BY_ID[c.family].palette[PALETTE],c.tier,PALETTE)
}
/** 兴趣点列表的钱包小图标：能赚钱 = 带加号的铜钱，能消费 = 购物袋。颜色由 play.css 的 .atlas-money-* 给。 */
const MONEY_ICON:Record<GameplayMoney,string> = {
  earn:'<svg class="atlas-money-earn" viewBox="0 0 12 12" width="12" height="12" aria-hidden="true"><circle cx="6" cy="6" r="5.3" fill="currentColor"/><path d="M6 3.5v5M3.5 6h5" stroke="#fff" stroke-width="1.5" stroke-linecap="round"/></svg>',
  spend:'<svg class="atlas-money-spend" viewBox="0 0 12 12" width="12" height="12" aria-hidden="true"><path d="M4.3 4.6V3.5a1.7 1.7 0 0 1 3.4 0v1.1" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/><path d="M2.3 4.3h7.4l-.6 6a.9.9 0 0 1-.9.8H3.8a.9.9 0 0 1-.9-.8Z" fill="currentColor"/></svg>',
}
const MONEY_LABEL:Record<GameplayMoney,string> = {earn:'能赚钱', spend:'能消费'}
/** 玩法徽章尺寸（CSS px）：Tier 1 > 2 > 3，小地图整体缩小。 */
const badgePx = (tier:number, mini:boolean)=>mini?(tier===1?14:tier===2?12.5:11):(tier===1?21:tier===2?19:17)
export function setMapPalette(name:'ink'|'street'){if(name==='street')Object.assign(C,STREET); PALETTE = name}
const SERIF = '"Noto Serif SC","Source Han Serif SC","Songti SC",serif'
const CELL = 256
const ROAD_PX:[number,number][] = [[7.5,5.4],[6,4.2],[3.8,2.6],[2,1.2]] // [casing,fill] px at zoom 1 by class

type Item = {path?:Path2D; rings:number[][]; closed:boolean; box:[number,number,number,number]}
type Road = Item & {c:number; n:string; label?:{x:number,z:number,angle:number,len:number}}

function index<T extends Item>(items:T[]) {
  const grid = new Map<string,T[]>()
  for(const item of items) {
    const [x0,z0,x1,z1] = item.box
    for(let gx=Math.floor(x0/CELL);gx<=Math.floor(x1/CELL);gx++) for(let gz=Math.floor(z0/CELL);gz<=Math.floor(z1/CELL);gz++) {
      const key = gx+','+gz; let list = grid.get(key); if(!list) grid.set(key,list = []); list.push(item)
    }
  }
  return (x0:number,z0:number,x1:number,z1:number)=>{
    const out = new Set<T>()
    for(let gx=Math.floor(x0/CELL);gx<=Math.floor(x1/CELL);gx++) for(let gz=Math.floor(z0/CELL);gz<=Math.floor(z1/CELL);gz++)
      for(const item of grid.get(gx+','+gz)??[]) out.add(item)
    return out
  }
}
const turtlePaths = [...TURTLE_SVG.matchAll(/ d="([^"]+)"/g)].map(m=>new Path2D(m[1]))
function ring(path:Path2D, p:number[], close:boolean) {
  path.moveTo(p[0],p[1]); for(let i=2;i<p.length;i+=2) path.lineTo(p[i],p[i+1]); if(close) path.closePath()
}
function drawPath(item:Item) {
  if(!item.path){
    item.path = new Path2D()
    for(const points of item.rings) ring(item.path,points,item.closed)
  }
  return item.path
}
function bounds(rings:number[][]):[number,number,number,number] {
  let x0=Infinity,z0=Infinity,x1=-Infinity,z1=-Infinity
  for(const p of rings) for(let i=0;i<p.length;i+=2){x0=Math.min(x0,p[i]);x1=Math.max(x1,p[i]);z0=Math.min(z0,p[i+1]);z1=Math.max(z1,p[i+1])}
  return [x0,z0,x1,z1]
}

/** 龟龟打车选点（IDOK-840）：点哪里都吸附到最近的车行路，只有路上能下单。 */
export interface TaxiPick {
  origin:{x:number,z:number}; preset?:{x:number,z:number,name:string}
  snap(x:number,z:number,reach:number):TaxiChoice|null
  go(choice:TaxiChoice):void; cancel():void
}
export interface TaxiChoice {x:number; z:number; name:string; meta:string; ok:boolean}

export function mapView(host:Host, atlas:Atlas, ui:{slot:HTMLElement; buttons:HTMLElement; stamps:Set<string>;
  goPoint(x:number,z:number,name:string):void; goSpot(spot:Spot):void; goDock(dock:WaterDock):void; goShop?:(shop:ShopTriggerDef)=>void
  /** IDOK-350: route planner hooks — told whenever the nav target changes; returns the remaining route polyline */
  onNav?:(target:{x:number,z:number,name:string}|null)=>void; navPath?:()=>number[][]|null
  /** IDOK-619: the live nav target (also set by missions) and who owns the route */
  navTarget?:()=>{x:number,z:number,name:string}|null
  navSource?:()=>'map'|'mission'
  /** IDOK-613: 损坏待修的无人机 —— 地图上画残骸标记，点开可以导航过去。 */
  droneWrecks?:()=>DroneWreck[]}) {
  // 玩法点位唯一来源：gameplay-map-pins 登记表（随 ?drinksSite / ?drinks=0 联动）。
  // badge 层画玩法徽章、进兴趣点列表、可搜可点；scenic 层是景册打卡印（点亮后才出）；bus 层由公交图层画；menu / anywhere 不上图。
  const gameplayPins = buildGameplayFixedPins(location.search)
  const badgePins = gameplayPins.filter(p=>mapLayerOf(p)==='badge'), scenicPins = gameplayPins.filter(p=>mapLayerOf(p)==='scenic')
  const shopById = new Map(listShops().map(sh=>[sh.shopId,sh])), dockById = new Map(waterDocks.map(d=>[d.id,d])), spotById = new Map(spots.map(sp=>[sp.id,sp]))
  /** 登记表点位 → 浮卡 pin：带上原生对象，「前往」走 goShop / goSpot / goDock，其余 goPoint。 */
  const pinOf = (p:GameplayPin)=>({x:p.x,z:p.z,name:p.name,sub:p.sub,poiId:p.id,
    shop:p.shopId?shopById.get(p.shopId):undefined,dock:p.dockId?dockById.get(p.dockId):undefined,spot:p.spotId?spotById.get(p.spotId):undefined})
  function goTarget(t:{x:number,z:number,name:string,shop?:ShopTriggerDef,spot?:Spot,dock?:WaterDock}) {
    if(t.shop){if(ui.goShop) ui.goShop(t.shop); else ui.goPoint(t.x,t.z,t.name)}
    else if(t.spot) ui.goSpot(t.spot)
    else if(t.dock) ui.goDock(t.dock)
    else ui.goPoint(t.x,t.z,t.name)
  }
  /** 徽章屏幕落位（绘制与点选共用）：大地图街区层级把同点徽章拆开到 22 px 以上；小地图和城区总览（scale < 0.09）不拆、画小。 */
  // 连锁 / 同类多处（分店、钓点）：选中其中一处时，同类全部描边、其它玩法徽章淡下去，屏外的在地图边上给方向签（点了跳过去）。
  let edgeHits:{x:number,y:number,pin:GameplayPin}[] = []
  const layoutBadges = (cx:number,cz:number,scale:number,w:number,h:number,mini:boolean)=>{
    const overview = !mini&&scale<.09
    const scr = badgePins.map(p=>({pin:p,x:w/2+(p.x-cx)*scale,y:h/2+(p.z-cz)*scale,worldX:p.x,worldZ:p.z})).filter(o=>o.x>-24&&o.y>-24&&o.x<w+24&&o.y<h+24)
    return (mini||overview?scr:separateCoincidentPins(scr,22)).map(o=>({...o,s:overview?(o.pin.tier===1?15:12):badgePx(o.pin.tier,mini)}))
  }
  // Index the footprints citywide; create canvas paths when they enter the map viewport.
  const polygon = (rings:number[][]):Item=>({rings,closed:true,box:bounds(rings)})
  const water = index(atlas.water.map(polygon)), green = index(atlas.green.map(polygon))
  const buildings = index(atlas.buildings.map(p=>polygon([p])))
  const roadItems:Road[] = atlas.roads.map(r=>{
    let best = 0, label
    for(let i=0;i+3<r.p.length;i+=2){const dx = r.p[i+2]-r.p[i], dz = r.p[i+3]-r.p[i+1], len = Math.hypot(dx,dz)
      if(len>best){best = len; let angle = Math.atan2(dz,dx); if(angle>Math.PI/2) angle -= Math.PI; if(angle<-Math.PI/2) angle += Math.PI
        label = {x:(r.p[i]+r.p[i+2])/2, z:(r.p[i+1]+r.p[i+3])/2, angle, len}}}
    return {rings:[r.p],closed:false,box:bounds([r.p]),c:r.c,n:r.n,label}})
  const roads = index(roadItems)
  const peaks = host.manifest.peaks.entries.map(p=>({x:p.center[0],z:p.center[2],h:p.center[1]-((p as {baseHeight?:number}).baseHeight??150),name:/[一-鿿]/.test(p.name)&&!/^\d/.test(p.name)?p.name:''}))
  const placeLabels = atlas.places.filter(p=>p.k!=='road'&&p.k!=='peak'&&p.k!=='water')
  const built=builtBoundary(host.manifest), style=getComputedStyle(document.documentElement)
  const activeLandmarks=mapLandmarks.filter(m=>built.contains(m.x,m.z))
  // 玩法徽章顶替的地标（人民医院、两江机场 T2、七星公园·花桥）：街区层级只画徽章，城区总览仍画地标和名字。
  const replacedLandmarks = landmarksReplacedByPins(badgePins)
  const streetLandmarks = activeLandmarks.filter(m=>!replacedLandmarks.has(m.id))
  // Pan limit = regional sheet ∪ playable bbox (+~600 m), so an expanded world (IDOK-170 花江, 110.424E)
  // is never clipped by the fixed regional-map frame.
  const [bS,bW,bN,bE]=host.manifest.bbox, pad=.006, bNW=ll2xz(bN+pad,bW-pad), bSE=ll2xz(bS-pad,bE+pad)
  const northwest={x:Math.min(regionNW.x,bNW.x),z:Math.min(regionNW.z,bNW.z)}, southeast={x:Math.max(regionSE.x,bSE.x),z:Math.max(regionSE.z,bSE.z)}
  const mask=new Path2D(built.path); mask.rect(-1e6,-1e6,2e6,2e6)
  let regional:Awaited<ReturnType<typeof loadRegional>>|undefined, edge:typeof regional
  const pending=new Set<string>()
  function requestMap(file:string){
    if(pending.has(file))return
    pending.add(file)
    loadRegional(file).then(map=>{if(file==='overview.bin')regional=map;else edge=map;redraw()}).catch(error=>{console.warn(error); setTimeout(()=>pending.delete(file),10000)})
  }

  let marks:BuildingMarks|undefined
  const loadMarks = (file:string)=>{loadBuildingMarks(file).then(loaded=>{marks = loaded; redraw()}).catch(error=>{console.warn('map buildings',error); setTimeout(()=>loadMarks(file),15000)})}
  if(host.manifest.distantBuildings) loadMarks(host.manifest.distantBuildings.file)

  // IDOK-811：坐公交时，箭头指车头方向（相机此时是车厢里的自由视角），地图上画这趟车的线路。
  const ridingRoute = ()=>{const id = document.body.dataset.bus ? document.body.dataset.busRoute : undefined; return id ? busRoutes.find(route=>route.id===id) : undefined}
  const travel = {x:NaN,z:NaN,angle:0}
  function heading() {
    const w = host.walker()
    if(w?.active&&ridingRoute()) {
      const p = w.position, dx = p.x-travel.x, dz = p.z-travel.z
      if(!(Math.abs(dx)+Math.abs(dz)<.6)) {if(Number.isFinite(dx)) travel.angle = Math.atan2(dx,dz); travel.x = p.x; travel.z = p.z}
      return travel.angle
    }
    if(w?.active) return Math.atan2(-Math.sin(w.yaw),-Math.cos(w.yaw))
    const d = host.camera.getWorldDirection(new THREE.Vector3()); return Math.atan2(d.x,d.z)
  }
  const here = ()=>{const w = host.walker(); return w?.active?w.position:host.camera.position}
  /** IDOK-852：最近的足迹（每走 3 m 记一点，留 90 s），大地图上画成一串渐淡的朱点。 */
  const TRAIL_MS = 90_000, trail:{x:number,z:number,t:number}[] = []
  function recordTrail() {
    const p = here(), now = performance.now(), last = trail[trail.length-1]
    if(last&&Math.hypot(p.x-last.x,p.z-last.z)>400) trail.length = 0 // 传送 / 换场景：旧足迹不连上
    else if(last&&Math.hypot(p.x-last.x,p.z-last.z)<3) return
    trail.push({x:p.x,z:p.z,t:now})
    while(trail.length&&(now-trail[0].t>TRAIL_MS||trail.length>120)) trail.shift()
  }

  // --- 迷雾（IDOK-588 / IDOK-605）：只有走过的地方才是亮的，和 GTA 线下版的开图手感一致。
  // 先在离屏 canvas 上铺一层水汽，再把走过的轨迹向外 FOG_LIT 米（fogAnchors 的圆）挖掉，整层贴上主画布。
  // 离屏画布比屏幕大一圈（FOG_PAD），这样高斯模糊的边缘落在屏幕外，不会在四边漏出透明缝。
  const FOG_PAD = 16
  const fogLayer = document.createElement('canvas')
  /** IDOK-620：地标、景册、地名只在点亮范围里显示。商铺、米粉店、奶茶店、观光直升机、码头和钓点是兴趣点，不受迷雾影响，一直显示。 */
  const unlocked = (x:number, z:number)=>fogLit(x,z)
  function paintFog(g:CanvasRenderingContext2D, w:number, h:number, dpr:number, cx:number, cz:number, scale:number) {
    const pw = Math.max(1,Math.round(w*dpr)), ph = Math.max(1,Math.round(h*dpr)), pad = Math.round(FOG_PAD*dpr)
    if(fogLayer.width!==pw+pad*2||fogLayer.height!==ph+pad*2){fogLayer.width = pw+pad*2; fogLayer.height = ph+pad*2}
    const mg = fogLayer.getContext('2d'); if(!mg) return
    mg.setTransform(1,0,0,1,0,0); mg.globalCompositeOperation = 'source-over'
    // 必须先清：底色是半透明的，不清就会一次次叠上去，缩放/拖动几下就成了实心（IDOK-620）。
    mg.clearRect(0,0,fogLayer.width,fogLayer.height)
    mg.fillStyle = C.fog; mg.fillRect(0,0,fogLayer.width,fogLayer.height)
    const anchors = fogAnchors(), k = scale*dpr
    // 半径留个底：全图缩放下 120 m 只有几个像素，走过的地方也得看得见。
    const r = Math.max(3*dpr,FOG_LIT*k), ox = pad+(w/2-cx*scale)*dpr, oy = pad+(h/2-cz*scale)*dpr
    const step = 1.5*dpr, seen = new Set<number>()
    mg.globalCompositeOperation = 'destination-out'; mg.fillStyle = '#000'
    mg.beginPath()
    for(let i = 0; i < anchors.length; i += 2) {
      const x = ox+anchors[i]*k, y = oy+anchors[i+1]*k
      if(x<-r||y<-r||x>fogLayer.width+r||y>fogLayer.height+r) continue
      // 缩小后圆心挤在一起：落在同一两个像素里的只画一个，边缘看不出差别
      const bin = Math.floor(y/step)*65536+Math.floor(x/step)
      if(seen.has(bin)) continue
      seen.add(bin); mg.moveTo(x+r,y); mg.arc(x,y,r,0,Math.PI*2)
    }
    mg.fill()
    // 模糊在离屏层上原地做完再贴（逐像素和直接在主画布上加 filter 一样）：给挂在页面里的主画布设 filter
    // 会逼浏览器当场重算一遍样式，手机上一次 5–12 ms。
    mg.globalCompositeOperation = 'copy'; mg.filter = 'blur(2px)'; mg.drawImage(fogLayer,0,0); mg.filter = 'none'
    mg.globalCompositeOperation = 'source-over'
    g.save(); g.setTransform(1,0,0,1,0,0)
    g.drawImage(fogLayer,-pad,-pad)
    g.restore()
  }

  // --- Painter
  function paint(g:CanvasRenderingContext2D, w:number, h:number, dpr:number, cx:number, cz:number, scale:number, mini:boolean) {
    g.setTransform(dpr,0,0,dpr,0,0); g.fillStyle = C.paper; g.fillRect(0,0,w,h)
    const x0 = cx-w/2/scale, x1 = cx+w/2/scale, z0 = cz-h/2/scale, z1 = cz+h/2/scale
    g.setTransform(scale*dpr,0,0,scale*dpr,(w/2-cx*scale)*dpr,(h/2-cz*scale)*dpr)
    const px = (v:number)=>v/scale
    const far=scale<.09
    if(mini&&!regional&&!edge&&(!built.contains(x0,z0)||!built.contains(x1,z1)))requestMap('overview-edge.bin')
    ;(regional??edge)?.paint(g,x0,z0,x1,z1,scale,style)
    // 选中公交站：画出停靠线路的全程；点了某一路就只画那一路。压在雾上，未探索的路段也看得见走向。
    // 坐在车上：小地图和大地图都只画这趟车的线路。
    const riding = ridingRoute()
    const paintBusLines = ()=>{
      if(!riding&&(mini||!pin?.bus)) return
      g.save(); g.setTransform(scale*dpr,0,0,scale*dpr,(w/2-cx*scale)*dpr,(h/2-cz*scale)*dpr); g.lineCap = g.lineJoin = 'round'
      const shown = riding?[riding]:!pin?.bus?[]:busLine&&pin.bus.routes.some(route=>route.id===busLine)?pin.bus.routes.filter(route=>route.id===busLine):pin.bus.routes
      for(const route of shown) {g.strokeStyle = C.halo; g.lineWidth = px(6.5); g.stroke(busRoutePath(route))}
      for(const route of shown) {g.strokeStyle = C.bus; g.lineWidth = px(3.2); g.stroke(busRoutePath(route))}
      g.restore()
    }
    const sx = (x:number)=>w/2+(x-cx)*scale, sz = (z:number)=>h/2+(z-cz)*scale
    const player = here(), hx = sx(player.x), hy = sz(player.z)
    // 玩法徽章：登记表 badge 层全部点位，压在雾上，没走到也显示；同点（如杉湖码头 / 杉湖亲水岸）在屏幕空间拆开。
    const placedBadges = layoutBadges(cx,cz,scale,w,h,mini)
    const group = mini?[]:carouselGroupOf(pin?.poiId,badgePins), groupCat = group[0]?.category
    // 选中那处：粗朱红框；同类其它几处：细框 + 淡底；不相干的徽章压到 40 %。
    const ring = (x:number,y:number,s:number,strong:boolean)=>{g.save(); g.strokeStyle = C.seal; g.beginPath(); g.roundRect(x-s/2-3.5,y-s/2-3.5,s+7,s+7,s*.3)
      if(strong) g.lineWidth = 2.6; else {g.globalAlpha = .18; g.fillStyle = C.seal; g.fill(); g.globalAlpha = .9; g.lineWidth = 1.6}
      g.stroke(); g.restore()}
    const drawBadgePins = ()=>{for(const o of placedBadges) {
      const selected = !mini&&!!pin&&(pin.poiId===o.pin.id||Math.hypot(pin.x-o.worldX,pin.z-o.worldZ)<1.5), kin = o.pin.category===groupCat
      if(selected||kin) ring(o.x,o.y,o.s,selected)
      if(groupCat&&!kin&&!selected) g.globalAlpha = .4
      drawBadge(g,o.x,o.y,o.pin.category,o.s,gameplayStyle(o.pin.category),dpr)
      g.globalAlpha = 1
    }}
    if(!far){
    g.save();g.clip(built.path,'evenodd')
    g.fillStyle = C.green; for(const it of green(x0,z0,x1,z1)) g.fill(drawPath(it),'evenodd')
    g.fillStyle = C.water; g.strokeStyle = C.waterEdge; g.lineWidth = px(1.1)
    for(const it of water(x0,z0,x1,z1)){g.fill(drawPath(it),'evenodd'); g.stroke(drawPath(it))}
    if(scale>.14&&marks) {g.fillStyle = C.building; g.strokeStyle = C.buildingEdge; g.lineWidth = px(1); marks.draw(g,x0,z0,x1,z1,scale>.35)}
    if(scale>.18) {g.fillStyle = C.building; g.strokeStyle = C.buildingEdge; g.lineWidth = px(.6)
      for(const it of buildings(x0,z0,x1,z1)){g.fill(drawPath(it)); if(scale>.5) g.stroke(drawPath(it))}}
    const visible = [...roads(x0,z0,x1,z1)], zoom = Math.min(1.7,Math.max(.55,scale/.7))
    g.lineCap = g.lineJoin = 'round'
    for(const pass of [0,1]) for(const c of [3,2,1,0]) {
      if(c===3&&scale<.35) continue; if(c===2&&scale<.12) continue
      g.strokeStyle = c===3?(pass?C.road:C.path):c<=1?(pass?C.major:C.majorCasing):(pass?C.road:C.casing)
      if(c===3&&pass===0) continue
      g.lineWidth = px(ROAD_PX[c][pass]*zoom); g.setLineDash(c===3?[px(3),px(2.5)]:[])
      for(const r of visible) if(r.c===c) g.stroke(drawPath(r))
    }
    g.setLineDash([])
    // Peaks: an ink mound per karst peak, darker ridge on the left; scaled by height.
    g.setTransform(dpr,0,0,dpr,0,0)
    const taken:[number,number,number,number][] = []
    const free = (x:number,y:number,bw:number,bh:number)=>{for(const [a,b,c,d] of taken) if(x<c&&x+bw>a&&y<d&&y+bh>b) return false; taken.push([x,y,x+bw,y+bh]); return true}
    for(const p of peaks) {
      const x = sx(p.x), y = sz(p.z); if(x<-70||y<-70||x>w+70||y>h+70) continue
      const r = Math.max(4,Math.min(60,p.h*.9*scale))  // footprint ≈ 0.8–1× relative height (karst aspect)
      g.fillStyle = C.peak; g.beginPath(); g.moveTo(x-r,y+r*.45); g.quadraticCurveTo(x-r*.7,y-r*1.15,x,y-r*1.1); g.quadraticCurveTo(x+r*.7,y-r*1.15,x+r,y+r*.45); g.closePath(); g.fill()
      g.fillStyle = C.peakDark; g.beginPath(); g.moveTo(x-r,y+r*.45); g.quadraticCurveTo(x-r*.7,y-r*1.15,x-r*.05,y-r*1.1); g.quadraticCurveTo(x-r*.45,y-r*.2,x-r*.1,y+r*.45); g.closePath(); g.fill()
    }
    // 雾压在路网/建筑之上、图标文字之下：已解锁的地标不会被旁边的雾盖住。
    paintFog(g,w,h,dpr,cx,cz,scale)
    paintBusLines()
    const text = (s:string,x:number,y:number,size:number,color:string,weight='')=>{
      g.font = `${weight} ${size}px ${SERIF}`; const bw = g.measureText(s).width
      if(!free(x-bw/2-2,y-size/2-2,bw+4,size+4)) return false
      g.lineWidth = 3.2; g.strokeStyle = C.halo; g.strokeText(s,x,y); g.fillStyle = color; g.fillText(s,x,y); return true}
    g.textAlign = 'center'; g.textBaseline = 'middle'
    // Spots, regional landmarks, shops and the player go into `taken` first so labels never cover them.
    taken.push([hx-12,hy-12,hx+12,hy+12])
    const seals = scenicPins.filter(p=>unlocked(p.x,p.z)).map(p=>({p,x:sx(p.x),y:sz(p.z)})).filter(o=>o.x>-20&&o.y>-20&&o.x<w+20&&o.y<h+20)
    const sealSize = mini?13:20
    for(const o of seals) taken.push([o.x-sealSize/2,o.y-sealSize/2,o.x+sealSize/2,o.y+sealSize/2])
    const visibleLandmarks = streetLandmarks.filter(m=>unlocked(m.x,m.z))
      .map(m=>({m,x:sx(m.x),y:sz(m.z),s:mini?(m.tier===1?11:9.5):(m.tier===1?19:16)}))
      .filter(o=>o.x>-24&&o.y>-24&&o.x<w+24&&o.y<h+24)
    for(const o of visibleLandmarks) taken.push([o.x-o.s/2-1,o.y-o.s/2-1,o.x+o.s/2+1,o.y+o.s/2+1])
    // 公交站是公共设施，没走到也显示。缩小时只留圆点，拉近到街区层级才是车标和站名。
    const busSize = mini?10:scale<.2?5:scale<.45?11:15
    const ridingStops = new Set(riding?.stops.map(stop=>stop.stopId))
    const busPins = busMapStops.map(b=>({b,x:sx(b.x),y:sz(b.z)})).filter(o=>o.x>-20&&o.y>-20&&o.x<w+20&&o.y<h+20)
    if(scale>=.2) for(const o of busPins) taken.push([o.x-busSize/2,o.y-busSize/2,o.x+busSize/2,o.y+busSize/2])
    // Tier 1 徽章各级缩放都写名；Tier 2/3（钓点、码头、亲水岸、游园点等）拉近到滨水层级（scale >= 0.24）再写。
    for(const o of placedBadges) if(o.pin.tier===1||scale>=.24||o.pin.category===groupCat) taken.push([o.x-o.s/2-2,o.y-o.s/2-2,o.x+o.s/2+2,o.y+o.s/2+2])
    if(!mini) {
      for(const o of placedBadges) if(o.pin.tier===1) text(mapLabelOf(o.pin),o.x,o.y+o.s*.5+10,12.5,GAMEPLAY_FAMILY_BY_ID[o.pin.family].palette[PALETTE].fill,'700')
      for(const o of seals) text(o.p.name,o.x,o.y+sealSize*.5+10,13,C.seal,'600')
      for(const o of visibleLandmarks) if(o.m.tier===1) text(scale<.13?(o.m.short??o.m.name):o.m.name,o.x,o.y+o.s*.5+10,12.5,landmarkColor(o.m.kind),'600')
      for(const o of visibleLandmarks) if(o.m.tier===2) text(scale<.16?(o.m.short??o.m.name):o.m.name,o.x,o.y+o.s*.5+9,11.5,landmarkColor(o.m.kind),'600')
      for(const o of placedBadges) if(o.pin.tier!==1&&(scale>=.24||o.pin.category===groupCat)) text(mapLabelOf(o.pin),o.x,o.y+o.s*.5+10,12,GAMEPLAY_FAMILY_BY_ID[o.pin.family].palette[PALETTE].fill,'600')
      if(scale>=.45) for(const o of busPins) text(o.b.name,o.x,o.y+busSize*.5+9,11.5,C.busText,'600')
      for(const p of peaks) if(p.name&&scale>.14&&unlocked(p.x,p.z)) text(p.name,sx(p.x),sz(p.z)+12,12,C.peakDark)
      if(scale>.24) for(const p of placeLabels) {const x = sx(p.x), y = sz(p.z); if(x>0&&y>0&&x<w&&y<h&&unlocked(p.x,p.z)) text(p.n,x,y,11.5,C.inkSoft)}
    }
    // Road names along the longest segment.
    if(scale>(mini?.28:.25)) for(const r of visible) {
      if(!r.n||!r.label||(r.c>1&&scale<.6)||r.label.len*scale<r.n.length*12) continue
      const x = sx(r.label.x), y = sz(r.label.z); if(x<0||y<0||x>w||y>h) continue
      const size = mini?10:r.c<=1?12:11; g.font = `${size}px ${SERIF}`; const bw = g.measureText(r.n).width
      const ax = Math.abs(Math.cos(r.label.angle))*bw+Math.abs(Math.sin(r.label.angle))*size, ay = Math.abs(Math.sin(r.label.angle))*bw+Math.abs(Math.cos(r.label.angle))*size
      if(!free(x-ax/2,y-ay/2,ax,ay)) continue
      g.save(); g.translate(x,y); g.rotate(r.label.angle); g.lineWidth = 3; g.strokeStyle = C.roadHalo; g.strokeText(r.n,0,0)
      g.fillStyle = C.inkSoft; g.fillText(r.n,0,0); g.restore()
    }
    for(const o of busPins) drawBusMark(g,o.x,o.y,busSize,C.bus,C.paperText,ridingStops.has(o.b.id)||!mini&&pin?.bus?.id===o.b.id)
    for(const o of visibleLandmarks) if(o.m.tier===2) drawLandmarkBadge(g,o.x,o.y,o.s,o.m,pin?.landmark?.id===o.m.id,dpr)
    for(const o of visibleLandmarks) if(o.m.tier===1) drawLandmarkBadge(g,o.x,o.y,o.s,o.m,pin?.landmark?.id===o.m.id,dpr)
    for(const o of seals) {
      const s = sealSize, done = ui.stamps.has(o.p.spotId ?? '')
      if(!mini&&(pin?.poiId===o.p.id||!!o.p.spotId&&pin?.spot?.id===o.p.spotId)){g.save(); g.strokeStyle = C.seal; g.lineWidth = 2.6; g.beginPath(); g.roundRect(o.x-s/2-3.5,o.y-s/2-3.5,s+7,s+7,s*.24); g.stroke(); g.restore()}
      drawBadge(g,o.x,o.y,'scenic_photo',s,scenicBadgeStyle(done,PALETTE),dpr)
    }
    drawBadgePins()
    g.restore()
    }else{
      g.save(); g.clip(built.path,'evenodd'); paintFog(g,w,h,dpr,cx,cz,scale); g.restore(); paintBusLines()
    }
    g.fillStyle=style.getPropertyValue('--region-mask');g.fill(mask,'evenodd')
    g.strokeStyle=style.getPropertyValue('--region-boundary');g.lineWidth=px(parseFloat(style.getPropertyValue('--region-boundary-width')));g.stroke(built.path)
    // Far overview (scale < 0.09): pre-layout Tier-1 regional landmarks + core central anchors so
    // regional district labels cleanly yield wherever a landmark badge occupies the same spot.
    const farMarks:{m:MapLandmark,x:number,y:number,label:string,ly:number}[] = []
    const farSeals:{s:Spot,x:number,y:number,ly:number}[] = []
    const farBadgeSize = 15
    if(far&&!mini) {
      g.save(); g.setTransform(dpr,0,0,dpr,0,0); g.font = `600 11.5px ${SERIF}`
      const farTaken:[number,number,number,number][] = [[hx-12,hy-12,hx+12,hy+12]]
      const fits = (x:number,y:number,bw:number,bh:number)=>!farTaken.some(([a,b,c,d])=>x<c&&x+bw>a&&y<d&&y+bh>b)
      const place = (x:number,y:number,label:string,pad:number)=>{
        const iconBox:[number,number,number,number] = [x-pad,y-pad,x+pad,y+pad]
        if(!fits(iconBox[0],iconBox[1],pad*2,pad*2)) return null
        const bw = g.measureText(label).width
        for(const ly of [y+farBadgeSize*.5+9, y-farBadgeSize*.5-9]) {
          if(fits(x-bw/2-2,ly-7,bw+4,14)) {
            farTaken.push(iconBox,[x-bw/2-2,ly-7,x+bw/2+2,ly+7])
            return ly
          }
        }
        return null
      }
      for(const m of activeLandmarks) {
        if(m.tier!==1||!unlocked(m.x,m.z)) continue
        const x = sx(m.x), y = sz(m.z)
        if(x<-20||y<-20||x>w+20||y>h+20) continue
        const label = m.short??m.name, ly = place(x,y,label,farBadgeSize/2+3)
        if(ly!==null) farMarks.push({m,x,y,label,ly})
      }
      for(const s of spots) {
        if(!built.contains(s.x,s.z)||!unlocked(s.x,s.z)) continue
        const x = sx(s.x), y = sz(s.z)
        if(x<-20||y<-20||x>w+20||y>h+20) continue
        const ly = place(x,y,s.name,16)
        if(ly!==null) farSeals.push({s,x,y,ly})
      }
      g.restore()
    }
    const skipRegional = (x:number,z:number,kind:string)=>{
      // 城区/乡镇名是路网底图的一部分，留着认方向；山名等地名走到了才显示。
      if(kind!=='district'&&!unlocked(x,z)) return true
      if(!far) return built.contains(x,z)
      if(!built.contains(x,z)) return false
      const rx = sx(x), ry = sz(z)
      for(const o of farMarks) if(Math.abs(o.x-rx)<46 && Math.abs(o.y-ry)<30) return true
      for(const o of farSeals) if(Math.abs(o.x-rx)<54 && Math.abs(o.y-ry)<34) return true
      return Math.abs(hx-rx)<44 && Math.abs(hy-ry)<28
    }
    ;(regional??edge)?.labels(g,x0,z0,x1,z1,scale,style,skipRegional)
    g.setTransform(dpr,0,0,dpr,0,0)
    if(far&&!mini) {
      g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = `600 11.5px ${SERIF}`
      const farText = (label:string,x:number,y:number,color:string)=>{
        g.lineWidth = 3; g.strokeStyle = C.halo; g.strokeText(label,x,y); g.fillStyle = color; g.fillText(label,x,y)
      }
      for(const o of farSeals) farText(o.s.name,o.x,o.ly,C.seal)
      for(const o of farMarks) farText(o.label,o.x,o.ly,landmarkColor(o.m.kind))
      for(const o of farMarks) drawLandmarkBadge(g,o.x,o.y,farBadgeSize,o.m,pin?.landmark?.id===o.m.id,dpr)
      for(const o of farSeals) drawBadge(g,o.x,o.y,'scenic_photo',farBadgeSize,scenicBadgeStyle(ui.stamps.has(o.s.id),PALETTE),dpr)
      drawBadgePins()
    }
    const bikeGroup = !mini&&!!pin?.poiId?.startsWith('my-ebike-')
    if(getPlayMode()==='solo') for(const vehicle of Object.values(getState().garage.vehicles)) {
      const pose=parkingOf(vehicle)
      if(!pose)continue
      if(bikeGroup) ring(sx(pose.x),sz(pose.z),22,pin?.poiId===`my-ebike-${vehicle.id}`)
      drawBadge(g,sx(pose.x),sz(pose.z),'owned_ebike',mini?16:22,ownedEbikeStyle(PALETTE),dpr)
    }
    const routeTarget = ui.navTarget ? ui.navTarget() : navTarget
    if(routeTarget) {
      const navTarget = routeTarget
      // IDOK-350: the road route (漓江青, dark casing so it reads on both palettes); straight dashed line only
      // while planning or when no connected road was found.
      const nx = sx(navTarget.x), ny = sz(navTarget.z), runs = ui.navPath?.()
      const navLm = activeLandmarks.find(m=>Math.hypot(m.x-navTarget!.x,m.z-navTarget!.z)<2)
      const navSpot = !navLm ? spots.find(s=>Math.hypot(s.x-navTarget!.x,s.z-navTarget!.z)<2) : undefined
      const ringR = mini ? 10 : 14
      g.save(); g.lineCap = g.lineJoin = 'round'
      if(runs) {
        const line = new Path2D()
        for(const path of runs){line.moveTo(sx(path[0]),sz(path[1])); for(let i=2;i<path.length;i+=2) line.lineTo(sx(path[i]),sz(path[i+1]))}
        g.strokeStyle = 'rgba(8,40,37,.55)'; g.lineWidth = mini?6:7.5; g.stroke(line)
        g.strokeStyle = C.route; g.lineWidth = mini?3.6:4.5; g.stroke(line)
        const last = runs[runs.length-1]
        if(last&&last.length>=4) {
          // last leg from the road to an off-road target (peak, lake) stays dashed
          const ex = sx(last[last.length-2]), ey = sz(last[last.length-1])
          if(Math.hypot(ex-nx,ey-ny)>3){g.setLineDash([4,4]); g.lineWidth = 2; g.beginPath(); g.moveTo(ex,ey); g.lineTo(nx,ny); g.stroke(); g.setLineDash([])}
        }
      } else {
        const dx = nx-hx, dy = ny-hy, len = Math.hypot(dx,dy)
        const trim = (navLm||navSpot) && len>ringR+12 ? ringR : 0
        g.strokeStyle = C.route; g.lineWidth = mini ? 2 : 2.5; g.setLineDash([6,4])
        g.beginPath(); g.moveTo(hx,hy); g.lineTo(nx-(trim?dx/len*trim:0),ny-(trim?dy/len*trim:0)); g.stroke()
        g.setLineDash([])
      }
      if(nx > -24 && ny > -24 && nx < w + 24 && ny < h + 24) {
        if(navLm||navSpot) {
          g.fillStyle = 'rgba(32,214,193,.22)'; g.beginPath(); g.arc(nx,ny,mini?12:18,0,Math.PI*2); g.fill()
          g.strokeStyle = C.route; g.lineWidth = mini?2:2.5; g.beginPath(); g.arc(nx,ny,ringR,0,Math.PI*2); g.stroke()
          g.textAlign = 'center'; g.textBaseline = 'middle'
          if(navLm) {
            const s = mini?(navLm.tier===1?11:9.5):far?farBadgeSize:(navLm.tier===1?19:16)
            drawLandmarkBadge(g,nx,ny,s,navLm,false,dpr)
          } else if(navSpot) {
            const s = mini?13:far?farBadgeSize:20
            drawBadge(g,nx,ny,'scenic_photo',s,scenicBadgeStyle(ui.stamps.has(navSpot.id),PALETTE),dpr)
          }
        } else {
          g.fillStyle = 'rgba(32,214,193,.26)'; g.beginPath(); g.arc(nx,ny,mini?11:16,0,Math.PI*2); g.fill()
          g.fillStyle = C.route; g.strokeStyle = C.paperText; g.lineWidth = 2; g.beginPath(); g.arc(nx,ny,mini?5.5:7.5,0,Math.PI*2); g.fill(); g.stroke()
        }
      }
      g.restore()
    }
    const missionTarget = getPlayMode()==='solo' && getState().mission?.target
    if(missionTarget) {
      const tx = sx(missionTarget[0]), ty = sz(missionTarget[1])
      // IDOK-619: when navigation follows the mission the route above replaces the straight dashed line
      const following = !!routeTarget && ui.navSource?.()==='mission' && Math.hypot(routeTarget.x-missionTarget[0],routeTarget.z-missionTarget[1])<1
      g.save()
      if(!following) {
        g.strokeStyle = '#20d6c1'; g.lineWidth = mini ? 2 : 2.5; g.setLineDash([5,4])
        g.beginPath(); g.moveTo(hx,hy); g.lineTo(tx,ty); g.stroke()
        g.setLineDash([])
      }
      if(tx > -24 && ty > -24 && tx < w + 24 && ty < h + 24) {
        g.fillStyle = 'rgba(32,214,193,.28)'; g.beginPath(); g.arc(tx,ty,mini?10:15,0,Math.PI*2); g.fill()
        g.fillStyle = '#ffc53d'; g.strokeStyle = '#101216'; g.lineWidth = 2
        g.beginPath(); g.arc(tx,ty,mini?5:7,0,Math.PI*2); g.fill(); g.stroke()
      }
      g.restore()
    }
    // 同城玩家（IDOK-222）：青玉圆点 + 一道朝向短线；大地图上带名字，视野外的贴边画半个点指方向。
    const peers = roster().players
    if(peers.length) {
      g.save(); g.textAlign = 'center'; g.textBaseline = 'middle'
      const r = mini?3.6:5.2, labels:[number,number,number,number][] = [[hx-14,hy-14,hx+14,hy+14]]
      for(const p of peers) {
        let x = sx(p.x), y = sz(p.z), edge = false
        if(x<-r||y<-r||x>w+r||y>h+r) {
          if(!mini) continue
          // 小地图：视野外的人贴着圆边画一个小点，告诉你他在哪个方向
          const dx = x-w/2, dy = y-h/2, k = (w/2-r-2)/Math.hypot(dx,dy); x = w/2+dx*k; y = h/2+dy*k; edge = true
        }
        // 视野外（far）的人只有 5s 一次的大致位置、没有朝向：不画朝向线，淡一点
        g.globalAlpha = edge?.55:p.far?.72:1
        g.fillStyle = C.peer; g.strokeStyle = C.paperText; g.lineWidth = mini?1.2:1.8
        if(!edge&&!p.far) {g.beginPath(); g.moveTo(x,y); g.lineTo(x-Math.sin(p.yaw)*(r+5),y-Math.cos(p.yaw)*(r+5)); g.strokeStyle = C.peer; g.lineWidth = mini?1.4:2; g.stroke(); g.strokeStyle = C.paperText; g.lineWidth = mini?1.2:1.8}
        g.beginPath(); g.arc(x,y,edge?r*.8:r,0,Math.PI*2); g.fill(); g.stroke()
        if(!mini&&!edge&&scale>.06) {g.font = `600 12px ${SERIF}`
          // 名字互相不压、也不压自己的箭头；挤在一起时只留一个，点圆点仍能看到是谁
          const bw = g.measureText(p.name).width, box:[number,number,number,number] = [x-bw/2-3,y-r-18,x+bw/2+3,y-r-2]
          if(labels.some(([a,b,c,d])=>box[0]<c&&box[2]>a&&box[1]<d&&box[3]>b)) continue
          labels.push(box); g.lineWidth = 3.2; g.strokeStyle = C.halo; g.strokeText(p.name,x,y-r-10); g.fillStyle = C.peer; g.fillText(p.name,x,y-r-10)}
      }
      g.restore()
    }
    paintWreckMarks(g,w,h,cx,cz,scale,mini)
    if(!mini) edgeHits = paintGroupEdges(g,w,h,dpr,group,sx,sz)
    // IDOK-852：大地图上画最近走过的一串朱砂足迹，越早越淡，一眼看出自己正往哪儿走。
    if(!mini&&trail.length>1) {
      g.save(); g.fillStyle = C.seal
      const newest = trail[trail.length-1].t
      for(let i = 0; i < trail.length-1; i++) {
        const t = trail[i], x = sx(t.x), y = sz(t.z)
        if(x<-6||y<-6||x>w+6||y>h+6||Math.hypot(x-hx,y-hy)<14) continue
        const age = Math.min(1,(newest-t.t)/TRAIL_MS)
        g.globalAlpha = .75*(1-age)+.08; g.beginPath(); g.arc(x,y,2.6-age*1.2,0,Math.PI*2); g.fill()
      }
      g.restore()
    }
    // Player: vermilion arrow with a paper outline, pointing where the camera faces.
    const a = heading()
    g.save(); g.translate(hx,hy); g.rotate(Math.PI-a)
    g.fillStyle = C.sealSoft; g.globalAlpha = .35; g.beginPath(); g.arc(0,0,mini?11:16,0,Math.PI*2); g.fill(); g.globalAlpha = 1
    g.beginPath(); g.moveTo(0,-9); g.lineTo(6.5,7); g.lineTo(0,3.5); g.lineTo(-6.5,7); g.closePath()
    g.fillStyle = C.seal; g.strokeStyle = C.paperText; g.lineWidth = 1.8; g.stroke(); g.fill(); g.restore()
  }

  /** IDOK-613: 损坏的无人机 —— 橙色四旋翼标记；小地图上超出视野时压到盘边指方向。 */
  /** 同类里跑到屏外的几处：贴着可视区边缘（让开搜索框和右侧兴趣点列表）画小徽章 + 朝外的三角 + 离我多远；落点相距 < 34 px 的并成一枚，右上角写总数，点它去其中离我最近的一处。 */
  function paintGroupEdges(g:CanvasRenderingContext2D, w:number, h:number, dpr:number, group:readonly GameplayPin[], sx:(x:number)=>number, sz:(z:number)=>number) {
    const hits:{x:number,y:number,pin:GameplayPin}[] = []
    if(!group.length) return hits
    const L = 26, T = 84, R = w-poiSidebarReserve()-26, B = h-48, ox = (L+R)/2, oy = (T+B)/2, me = here()
    if(R-L<80||B-T<80) return hits
    const marks:{x:number,y:number,ux:number,uy:number,pin:GameplayPin,d:number,n:number}[] = []
    for(const p of [...group].sort((a,b)=>Math.hypot(a.x-me.x,a.z-me.z)-Math.hypot(b.x-me.x,b.z-me.z))) {
      const px = sx(p.x), py = sz(p.z)
      if(px>=L&&px<=R&&py>=T&&py<=B) continue
      const dx = px-ox, dy = py-oy, k = Math.min(dx?((dx>0?R:L)-ox)/dx:Infinity, dy?((dy>0?B:T)-oy)/dy:Infinity), len = Math.hypot(dx,dy)
      const x = ox+dx*k, y = oy+dy*k, near = marks.find(o=>Math.hypot(o.x-x,o.y-y)<34)
      if(near) near.n++
      else marks.push({x,y,ux:dx/len,uy:dy/len,pin:p,d:Math.hypot(p.x-me.x,p.z-me.z),n:1})
    }
    g.save(); g.textAlign = 'center'; g.textBaseline = 'middle'
    for(const {x,y,ux,uy,pin:p,d,n} of marks) {
      const tip = 19
      g.fillStyle = C.seal; g.beginPath(); g.moveTo(x+ux*tip,y+uy*tip); g.lineTo(x+ux*12-uy*5,y+uy*12+ux*5); g.lineTo(x+ux*12+uy*5,y+uy*12-ux*5); g.closePath(); g.fill()
      g.beginPath(); g.arc(x,y,13,0,Math.PI*2); g.fillStyle = C.halo; g.fill(); g.lineWidth = 1.6; g.strokeStyle = C.seal; g.stroke()
      drawBadge(g,x,y,p.category,18,gameplayStyle(p.category),dpr)
      if(n>1){g.beginPath(); g.arc(x+11,y-11,7.5,0,Math.PI*2); g.fillStyle = C.seal; g.fill(); g.font = `700 10px ${SERIF}`; g.fillStyle = '#fff'; g.fillText(String(n),x+11,y-10.5)}
      const label = formatDistance(d), ly = uy>.3?y-22:y+22
      g.font = `600 10.5px ${SERIF}`; g.lineWidth = 3; g.strokeStyle = C.halo; g.strokeText(label,x,ly); g.fillStyle = C.seal; g.fillText(label,x,ly)
      hits.push({x,y,pin:p})
    }
    g.restore()
    return hits
  }
  function paintWreckMarks(g:CanvasRenderingContext2D, w:number, h:number, cx:number, cz:number, scale:number, mini:boolean) {
    const sx = (x:number)=>w/2+(x-cx)*scale, sz = (z:number)=>h/2+(z-cz)*scale
    const wreckMarks = ui.droneWrecks?.() ?? []
    for(const wreck of wreckMarks) {
      let x = sx(wreck.x), y = sz(wreck.z)
      const s = mini ? 10 : 17
      let edgeMark = false
      if(x < -s || y < -s || x > w + s || y > h + s) {
        if(!mini) continue
        const dx = x - w/2, dy = y - h/2, len = Math.hypot(dx,dy) || 1
        const k = (Math.min(w,h)/2 - s - 2) / len
        x = w/2 + dx*k; y = h/2 + dy*k; edgeMark = true
      }
      g.save(); g.translate(x,y); g.globalAlpha = edgeMark ? .55 : 1
      g.fillStyle = 'rgba(224,138,46,.2)'
      g.beginPath(); g.arc(0,0,s*(.9+Math.sin(performance.now()/420)*.12),0,Math.PI*2); g.fill()
      g.strokeStyle = 'rgba(224,138,46,.75)'; g.lineWidth = mini ? 1 : 1.4
      g.beginPath(); g.arc(0,0,s*.74,0,Math.PI*2); g.stroke()
      for(const [ax,ay] of [[1,1],[1,-1],[-1,1],[-1,-1]]) {
        g.strokeStyle = '#e08a2e'; g.lineWidth = mini ? 1 : 1.8
        g.beginPath(); g.moveTo(0,0); g.lineTo(ax*s*.33,ay*s*.33); g.stroke()
        g.fillStyle = '#e08a2e'; g.strokeStyle = C.paperText; g.lineWidth = mini ? .8 : 1.3
        g.beginPath(); g.arc(ax*s*.4,ay*s*.4,s*.2,0,Math.PI*2); g.fill(); g.stroke()
      }
      g.fillStyle = '#fff6ec'; g.beginPath(); g.arc(0,0,s*.17,0,Math.PI*2); g.fill()
      g.fillStyle = '#e08a2e'; g.beginPath(); g.arc(0,0,s*.075,0,Math.PI*2); g.fill()
      g.restore()
      if(!mini) {
        g.font = `600 12px ${SERIF}`; g.textAlign = 'center'; g.textBaseline = 'middle'
        g.lineWidth = 3.2; g.strokeStyle = C.halo; g.strokeText(wreck.label,x,y+s*.74+10)
        g.fillStyle = '#a35a12'; g.fillText(wreck.label,x,y+s*.74+10)
      }
    }
  }

  // --- Minimap + road name (dock slot)
  const mini = document.createElement('button'); mini.className = 'minimap'; mini.setAttribute('aria-label','打开地图（M）'); mini.title = '打开地图（M）'
  const miniCanvas = document.createElement('canvas'); mini.append(miniCanvas)
  const north = document.createElement('i'); north.textContent = '北'; mini.append(north)
  const road = document.createElement('div'); road.className = 'road-name'
  ui.slot.append(mini,road)
  registerPageUI(mini); registerPageUI(road)
  // IDOK-256: the minimap disc is the only map entry (the old「地图」dock button opened the same atlas). M still works.
  // IDOK-605：桌面端小地图走 GTA 那种「随朝向转的圆角方框」，触屏仍是上北下南的圆盘。
  const spin = document.createElement('canvas')
  const fine = ()=>matchMedia('(hover:hover) and (pointer:fine)').matches
  mini.classList.toggle('gta',fine())
  let lastRoad = ''
  let cachedMiniSize = 0
  const miniCamDir = new THREE.Vector3()
  let lastMiniX = Infinity, lastMiniZ = Infinity, lastMiniTheta = NaN, lastMiniScale = -1, lastMiniSize = 0, lastMiniAt = -Infinity
  let lastNorthAngle = '', lastNorthR = ''
  if (typeof ResizeObserver !== 'undefined') {
    const ro = new ResizeObserver(entries => {
      const w = entries[0]?.contentRect?.width
      if (w && w > 0) cachedMiniSize = Math.round(w)
    })
    ro.observe(mini)
  }
  addEventListener('resize', () => { cachedMiniSize = 0 })
  function drawMini(force = false) {
    const size = cachedMiniSize || (cachedMiniSize = mini.clientWidth)
    if(!size) return
    const p = here(), altitude = host.walker()?.active?0:Math.max(0,p.y-200)
    const scale = altitude>150?.1:altitude>40?.22:.42
    const walker = host.walker()
    // 屏幕上的朝向向量（x 向右、y 向下，世界 z 就是屏幕 y）。
    let fx:number, fz:number
    if(walker?.active) { fx = -Math.sin(walker.yaw); fz = -Math.cos(walker.yaw) }
    else { host.camera.getWorldDirection(miniCamDir); fx = miniCamDir.x; fz = miniCamDir.z }
    const theta = -Math.PI/2 - Math.atan2(fz,fx)
    const now = performance.now()
    const hasLivePeers = roster().players.length > 0
    if(!force && !hasLivePeers && size === lastMiniSize && scale === lastMiniScale &&
       (p.x - lastMiniX) ** 2 + (p.z - lastMiniZ) ** 2 < 0.0225 &&
       Math.abs(Math.atan2(Math.sin(theta - lastMiniTheta), Math.cos(theta - lastMiniTheta))) < 0.006 &&
       now - lastMiniAt < 2000) {
      return
    }
    lastMiniX = p.x; lastMiniZ = p.z; lastMiniTheta = theta; lastMiniScale = scale; lastMiniSize = size; lastMiniAt = now
    const dpr = Math.min(2,devicePixelRatio)
    if(miniCanvas.width!==Math.round(size*dpr)){miniCanvas.width = miniCanvas.height = Math.round(size*dpr)}
    const g = miniCanvas.getContext('2d')!
    if(mini.classList.contains('gta')) {
      // 整张地图按「朝哪儿、哪边朝上」转，玩家箭头永远指屏幕正上方 —— GTA 的手感。
      const side = Math.round(size*dpr*1.45)
      if(spin.width!==side){spin.width = spin.height = side}
      const sg = spin.getContext('2d')!
      sg.setTransform(1,0,0,1,0,0); sg.clearRect(0,0,side,side)
      paint(sg,side/dpr,side/dpr,dpr,p.x,p.z,scale*1.45,true)
      g.setTransform(1,0,0,1,0,0); g.clearRect(0,0,size*dpr,size*dpr)
      g.save(); g.translate(size*dpr/2,size*dpr/2); g.rotate(theta); g.drawImage(spin,-side/2,-side/2); g.restore()
    } else {
      paint(g,size,size,dpr,p.x,p.z,scale,true)
    }
    const nextAngle = `${theta.toFixed(4)}rad`
    if(nextAngle !== lastNorthAngle){ lastNorthAngle = nextAngle; mini.style.setProperty('--north-angle', nextAngle) }
    const nextR = `${Math.max(10,size/2-11)}px`
    if(nextR !== lastNorthR){ lastNorthR = nextR; mini.style.setProperty('--north-r', nextR) }
    const found = atlas.roadAt(p.x,p.z,host.walker()?.active?18:0)?.name ?? ''
    if(found!==lastRoad){lastRoad = found; road.textContent = found; registerPageUI(road,true); road.hidden = !found}
  }

  // --- Full map
  // 搜索框下的快捷签：商铺、米粉 / 茶饮店、直升机和两处主码头（都在登记表里，其余玩法看右侧兴趣点列表）。
  // 直达签只放十字街三家总店：全城分店走兴趣点列表（合成一行切换）和搜索，不把签排成一长串。
  const quickPins = badgePins.filter(p=>p.family==='food_work'||(p.shopId&&!shopById.get(p.shopId)?.landmarkId.startsWith('branch:'))||p.dockId||p.category==='helicopter')
  const sheet = document.createElement('section'); sheet.className = 'atlas'; sheet.hidden = true
  sheet.innerHTML = `<canvas></canvas><div class="atlas-search"><input type="search" placeholder="搜地名" aria-label="搜索地点" enterkeyhint="search"><div class="atlas-docks">${quickPins.map(p=>`<button type="button"${p.dockId?'':' class="atlas-shop-btn"'} data-pin="${esc(p.id)}">${esc(p.name)} · ${esc(p.dockId?dockById.get(p.dockId)?.badge:p.shopId?shopById.get(p.shopId)?.mapMarker.badge:GAMEPLAY_CATEGORY_BY_ID[p.category].actionHint)}</button>`).join('')}</div><ol></ol></div>
    <i class="atlas-me" aria-hidden="true"></i>
    <h2 class="atlas-title" aria-hidden="true"><span>桂林</span><b>地图</b></h2>
    <i class="atlas-compass" aria-hidden="true"><svg viewBox="0 0 64 64"><circle cx="32" cy="32" r="29"/><circle cx="32" cy="32" r="23.5" class="thin"/><path d="M32 7 37 32 32 29 27 32Z" class="n"/><path d="M32 57 37 32 32 35 27 32Z"/><path d="M7 32 32 27.5 29 32 32 36.5ZM57 32 32 27.5 35 32 32 36.5Z" class="ew"/></svg><b>北</b></i>
    <div class="atlas-scale" aria-hidden="true"><i></i><span></span></div>
    <aside class="atlas-pois" id="atlas-pois-panel" aria-label="地图兴趣点列表">
      <header class="atlas-pois-head"><h3>兴趣点</h3><span class="atlas-pois-count ui-num"></span></header>
      <p class="atlas-pois-legend">${MONEY_ICON.earn}${MONEY_LABEL.earn}${MONEY_ICON.spend}${MONEY_LABEL.spend}</p>
      <div class="atlas-pois-list" role="listbox" aria-label="兴趣点"></div>
    </aside>
    <button class="atlas-close" aria-label="关闭地图">×</button><button class="atlas-here" aria-label="回到我的位置" aria-pressed="true">◎</button>
    <div class="atlas-pop" hidden></div>`
  document.body.append(sheet)
  const canvas = sheet.querySelector('canvas')!, input = sheet.querySelector('input')!, results = sheet.querySelector('ol')!, pop = sheet.querySelector<HTMLElement>('.atlas-pop')!
  const poiPanel = sheet.querySelector<HTMLElement>('.atlas-pois'), poiListEl = sheet.querySelector<HTMLElement>('.atlas-pois-list'), poiCountEl = sheet.querySelector<HTMLElement>('.atlas-pois-count')
  for(const b of Array.from(sheet.querySelectorAll<HTMLButtonElement>('.atlas-docks button[data-pin]'))) b.onclick = ()=>{const p = quickPins.find(x=>x.id===b.dataset.pin); if(p){close(); goTarget(pinOf(p))}}
  const view = {x:0,z:0,scale:.5}
  const meRing = sheet.querySelector<HTMLElement>('.atlas-me')!, hereBtn = sheet.querySelector<HTMLButtonElement>('.atlas-here')!
  const scaleBar = sheet.querySelector<HTMLElement>('.atlas-scale i')!, scaleText = sheet.querySelector<HTMLElement>('.atlas-scale span')!
  let poiPins = new Map<string,GameplayPin>()
  const poiSidebarReserve = ()=>!taxi&&(poiPanel?.offsetWidth??0)>0?(poiPanel?.offsetWidth??0)+14:0
  // 列表一行（docs/gameplay-map-pins.md「兴趣点列表」）：连锁分店、钓点、我的电动车合成一行左右切换，见 map-poi-list.ts。
  const poiList = poiListEl?createPoiList({list:poiListEl,count:poiCountEl,here,select:selectPoi}):null
  // 点选的聚焦比例（越小看到的范围越大）：拉到街区层级，能看清这一处和周边几个路口。
  const FOCUS_SCALE = .45
  function selectPoi(entry:PoiEntry) {
    const nextScale = Math.max(view.scale,FOCUS_SCALE)
    const reserve = poiSidebarReserve()
    focus(entry.x+(reserve/2)/nextScale,entry.z,nextScale)
    const item = poiPins.get(entry.id)
    setPin(item?pinOf(item):{x:entry.x,z:entry.z,name:'我的电动车',sub:entry.title.split(' · ')[1],poiId:entry.id})
  }
  const syncPoiDistances = (force=false)=>poiList?.syncDistances(force)
  function syncPoiSelection(scrollIntoView=false) {
    const currentPin = pin
    const activeId = currentPin?.poiId ?? (currentPin?poiList?.entries().find(e=>Math.hypot(e.x-currentPin.x,e.z-currentPin.z)<1.5)?.id:undefined)
    poiList?.syncSelection(activeId,scrollIntoView)
  }
  function poiEntry(item:GameplayPin, inRow:boolean):PoiEntry {
    // 景册打卡的赏金只发一次：领过的点不再标「能赚钱」
    const money = moneyOf(item).filter(m=>!(m==='earn'&&item.spotId&&hasClaimedSpotBounty(item.spotId)))
    const moneyText = money.map(m=>MONEY_LABEL[m]).join('、')
    const done = !!item.spotId&&ui.stamps.has(item.spotId), scenic = mapLayerOf(item)==='scenic'
    return {id:item.id,x:item.x,z:item.z,name:inRow?carouselLabelOf(item):item.name,title:[item.name,item.sub,moneyText].filter(Boolean).join(' · '),done,
      badge:renderIconSvg(item.category,{size:14,badge:scenic?scenicBadgeStyle(done,PALETTE):gameplayStyle(item.category)}),moneyHtml:money.map(m=>MONEY_ICON[m]).join(''),moneyText}
  }
  /** 我的电动车（只在单机层有实体）：停车位，没骑过就是买车那家店的提车位。 */
  function myBikeRows():PoiRow[] {
    if(getPlayMode()!=='solo') return []
    const badge = renderIconSvg('owned_ebike',{size:14,badge:ownedEbikeStyle(PALETTE)}), p = here()
    const entries = Object.values(getState().garage.vehicles).flatMap(vehicle=>{
      const pose = parkingOf(vehicle), model = vehicle.nickname ?? PERSONAL_EBIKE_MODELS[vehicle.modelId]?.name ?? '电动车'
      return pose?[{id:`my-ebike-${vehicle.id}`,x:pose.x,z:pose.z,name:model,title:`我的电动车 · ${model}`,badge,moneyHtml:'',moneyText:''}]:[]
    }).sort((a,b)=>Math.hypot(a.x-p.x,a.z-p.z)-Math.hypot(b.x-p.x,b.z-p.z))
    if(!entries.length) return []
    return entries.length>1?[{carousel:'我的电动车',entries}]:[{entries:[{...entries[0],name:'我的电动车'}]}]
  }
  function renderPoiList() {
    if(!poiList) return
    const items = mapPoiPins(gameplayPins,{contains:built.contains,unlocked}), p = here()
    poiPins = new Map(items.map(item=>[item.id,item]))
    const sections:PoiSection[] = [{label:'我的',rows:myBikeRows()}]
    for(const family of GAMEPLAY_FAMILIES) sections.push({label:family.label,rows:poiListRows(items.filter(item=>item.family===family.id),p).map(row=>{
      const carousel = row.items.length>1?GAMEPLAY_CATEGORY_BY_ID[row.category].carousel:undefined
      return {carousel,entries:row.items.map(item=>poiEntry(item,!!carousel))}
    })})
    poiList.render(sections)
    syncPoiSelection(false)
  }
  poiListEl?.addEventListener('keydown',event=>{
    if(event.key!=='ArrowDown'&&event.key!=='ArrowUp') return
    const all = Array.from(poiListEl.querySelectorAll<HTMLButtonElement>('.atlas-poi-item'))
    if(!all.length) return
    event.preventDefault()
    const cur = all.indexOf(document.activeElement as HTMLButtonElement)
    const next = cur<0?0:(cur+(event.key==='ArrowDown'?1:-1)+all.length)%all.length
    all[next].focus(); all[next].click()
  })
  if(fine()) input.placeholder = '搜地名（按 / ）'
  // 宣纸纹：一小块噪点平铺，正片叠底压在图上；四角再晕一圈淡墨，像一张装裱过的旧图。
  let grain:CanvasPattern|null|undefined
  function paperFinish(g:CanvasRenderingContext2D, w:number, h:number, dpr:number) {
    if(grain===undefined) {
      const tile = document.createElement('canvas'); tile.width = tile.height = 96
      const tg = tile.getContext('2d'), img = tg?.createImageData(96,96)
      if(tg&&img) {
        let seed = 852
        for(let i = 0; i < img.data.length; i += 4) {seed = (seed*16807)%2147483647; const v = 214+(seed%42); img.data[i] = v; img.data[i+1] = v-4; img.data[i+2] = v-14; img.data[i+3] = 255}
        tg.putImageData(img,0,0); grain = g.createPattern(tile,'repeat')
      } else grain = null
    }
    g.save(); g.setTransform(dpr,0,0,dpr,0,0)
    if(grain){g.globalCompositeOperation = 'multiply'; g.globalAlpha = .32; g.fillStyle = grain; g.fillRect(0,0,w,h); g.globalAlpha = 1; g.globalCompositeOperation = 'source-over'}
    const r = Math.hypot(w,h)/2, vg = g.createRadialGradient(w/2,h/2,r*.62,w/2,h/2,r)
    vg.addColorStop(0,'rgba(92,70,40,0)'); vg.addColorStop(1,'rgba(92,70,40,.24)')
    g.fillStyle = vg; g.fillRect(0,0,w,h); g.restore()
  }
  /** 比例尺：挑一个 70–150 px 之间的整数距离。 */
  const STEPS = [20,50,100,200,500,1000,2000,5000,10000,20000]
  let lastScale = -1
  function syncScale() {
    if(view.scale===lastScale) return
    lastScale = view.scale
    const m = STEPS.find(d=>d*view.scale>=70) ?? STEPS[STEPS.length-1]
    scaleBar.style.width = `${Math.round(m*view.scale)}px`; scaleText.textContent = m>=1000?`${m/1000} 公里`:`${m} 米`
  }
  function setFollow(on:boolean){followMe = on; hereBtn.setAttribute('aria-pressed',String(on))}
  let pin:{x:number,z:number,name:string,sub?:string,poiId?:string,spot?:Spot,landmark?:MapLandmark,dock?:WaterDock,shop?:ShopTriggerDef,peer?:RosterPlayer,wreck?:DroneWreck,bus?:BusMapStop}|null = null
  let busLine = ''
  let navTarget:{x:number,z:number,name:string}|null = null
  let taxi:TaxiPick|null = null, choice:TaxiChoice|null = null
  const order = document.createElement('section'); order.className = 'tx-order'; order.hidden = true; order.setAttribute('aria-label','龟龟打车'); order.setAttribute('aria-live','polite')
  order.innerHTML = `<i class="tx-mark">${TURTLE_SVG}</i><b class="tx-order__name"></b><span class="tx-order__meta ui-num"></span><button type="button" class="ui-seal-btn" data-taxi="go">出发</button>`
  sheet.append(order)
  const orderName = order.querySelector('b')!, orderMeta = order.querySelector('span')!, orderGo = order.querySelector('button')!
  function choose(at:{x:number,z:number,name:string}|null) {
    choice = at&&built.contains(at.x,at.z)?taxi!.snap(at.x,at.z,36/view.scale):null
    if(choice&&at!.name&&at!.name!=='这里'&&Math.hypot(choice.x-at!.x,choice.z-at!.z)<320) choice = {...choice,name:at!.name}
    orderName.textContent = choice?choice.name:at?'附近没有能停车的路':'龟龟打车'
    orderMeta.textContent = choice?choice.meta:at?'':'在路上点一处'
    orderGo.disabled = !choice?.ok
    order.dataset.state = choice?choice.ok?'ok':'short':'empty'
    redraw()
  }
  orderGo.onclick = ()=>{const pick = taxi, to = choice; if(!pick||!to?.ok) return; taxi = null; close(); pick.go(to)}
  function endTaxi() {delete sheet.dataset.taxi; order.hidden = true; choice = null}
  function pickTaxi(pick:TaxiPick) {
    taxi = pick; sheet.dataset.taxi = ''; order.hidden = false
    open(); setFollow(false)
    const to = pick.preset
    if(to){view.x = (pick.origin.x+to.x)/2; view.z = (pick.origin.z+to.z)/2
      view.scale = Math.min(.9,.6*Math.min(innerWidth/(Math.abs(to.x-pick.origin.x)+80),innerHeight/(Math.abs(to.z-pick.origin.z)+80)))}
    else view.scale = Math.min(view.scale,.32)
    clampView(); choose(to??null)
  }
  // 能去的路描成青玉，其余压淡；起点是小圆，终点是龟印。
  function drawTaxi(g:CanvasRenderingContext2D,w:number,h:number,dpr:number) {
    g.setTransform(dpr,0,0,dpr,0,0); g.globalAlpha = .34; g.fillStyle = C.paper; g.fillRect(0,0,w,h); g.globalAlpha = 1
    const k = view.scale, hw = w/2/k, hh = h/2/k
    g.setTransform(dpr*k,0,0,dpr*k,(w/2-view.x*k)*dpr,(h/2-view.z*k)*dpr); g.lineCap = g.lineJoin = 'round'; g.strokeStyle = '#4f7f7a'
    for(const r of roads(view.x-hw,view.z-hh,view.x+hw,view.z+hh)) {
      const c = (r as Road).c; if(c>2||(c===2&&k<.16)||(c===1&&k<.05)) continue
      g.globalAlpha = c===2?.6:.85; g.lineWidth = Math.max([3.4,2.6,1.6][c]/k,c===2?3:5); g.stroke(drawPath(r))
    }
    g.setTransform(dpr,0,0,dpr,0,0); g.globalAlpha = 1
    const X = (x:number)=>w/2+(x-view.x)*k, Z = (z:number)=>h/2+(z-view.z)*k, from = taxi!.origin
    if(choice){g.strokeStyle = C.seal; g.lineWidth = 2.5; g.setLineDash([2,8]); g.beginPath(); g.moveTo(X(from.x),Z(from.z)); g.lineTo(X(choice.x),Z(choice.z)); g.stroke(); g.setLineDash([])}
    g.fillStyle = C.ink; g.beginPath(); g.arc(X(from.x),Z(from.z),7,0,Math.PI*2); g.fill(); g.fillStyle = C.paperText; g.beginPath(); g.arc(X(from.x),Z(from.z),3,0,Math.PI*2); g.fill()
    if(choice) {
      const x = X(choice.x), y = Z(choice.z)-30
      g.fillStyle = C.seal; g.beginPath(); g.moveTo(x-6,y+14); g.lineTo(x,y+30); g.lineTo(x+6,y+14); g.fill(); g.beginPath(); g.roundRect(x-18,y-18,36,36,4); g.fill()
      g.save(); g.translate(x-13.2,y-13.2); g.scale(1.1,1.1); g.strokeStyle = C.paperText; g.lineWidth = 1.5; for(const d of turtlePaths) g.stroke(d); g.restore()
    }
  }
  function redraw() {
    if(sheet.hidden) return
    const w = sheet.clientWidth, h = sheet.clientHeight, dpr = Math.min(2,devicePixelRatio)
    if(canvas.width!==Math.round(w*dpr)||canvas.height!==Math.round(h*dpr)){canvas.width = Math.round(w*dpr); canvas.height = Math.round(h*dpr)}
    const g = canvas.getContext('2d')!; paint(g,w,h,dpr,view.x,view.z,view.scale,false); paperFinish(g,w,h,dpr)
    const me = here(); meRing.style.transform = `translate(${Math.round(w/2+(me.x-view.x)*view.scale)}px,${Math.round(h/2+(me.z-view.z)*view.scale)}px)`
    syncScale(); lastDraw = performance.now(); drawnX = me.x; drawnZ = me.z
    syncPoiDistances()
    if(taxi){drawTaxi(g,w,h,dpr); return}
    if(pin) {
      const x = w/2+(pin.x-view.x)*view.scale, y = h/2+(pin.z-view.z)*view.scale
      if(pin.landmark&&view.scale<.09){
        g.setTransform(dpr,0,0,dpr,0,0); g.textAlign = 'center'; g.textBaseline = 'middle'
        drawLandmarkBadge(g,x,y,15,pin.landmark,true,dpr)
      }else if(!pin.spot&&!pin.landmark&&!pin.shop&&!pin.dock&&!pin.poiId&&!pin.peer&&!pin.wreck&&!pin.bus){g.setTransform(dpr,0,0,dpr,0,0); g.fillStyle = C.ink; g.beginPath(); g.arc(x,y-14,7,0,Math.PI*2); g.moveTo(x-5.5,y-10); g.lineTo(x,y); g.lineTo(x+5.5,y-10); g.fill()
        g.fillStyle = C.paper; g.beginPath(); g.arc(x,y-14,2.6,0,Math.PI*2); g.fill()}
      // 浮卡不出可视区：横向夹在左边缘和右侧兴趣点列表之间；窄屏放不下时退一步，只夹在画布内（盖住一点列表）。
      const half = pop.offsetWidth/2, free = w-poiSidebarReserve()-8, right = free-8>half*2?free:w-8, px = Math.min(Math.max(x,8+half),right-half)
      pop.style.transform = `translate(${Math.round(px)}px,${Math.round(y-(pin.peer?12:pin.spot||pin.landmark||pin.shop||pin.dock||pin.poiId||pin.wreck||pin.bus?20:26))}px) translate(-50%,-100%)`
    }
  }
  function clampView(){view.scale = Math.min(3,Math.max(Math.min(sheet.clientWidth/(southeast.x-northwest.x),sheet.clientHeight/(southeast.z-northwest.z))*.9,view.scale))
    function axis(value:number,min:number,max:number,pixels:number){const half=pixels/(2*view.scale)
      return half*2>=max-min?(min+max)/2:Math.min(max-half,Math.max(min+half,value))}
    view.x=axis(view.x,northwest.x,southeast.x,sheet.clientWidth);view.z=axis(view.z,northwest.z,southeast.z,sheet.clientHeight)}
  // IDOK-852：打开大地图默认跟着自己走（走路、骑车、坐车都算）；一拖动或搜索就停，点「◎」再跟上。
  let followMe = false, lastDraw = 0, drawnX = NaN, drawnZ = NaN
  function open() {
    setFollow(true)
    sheet.querySelectorAll<HTMLElement>('.atlas-docks').forEach(el=>{el.hidden=getPlayMode()==='solo'})
    const start=performance.now()
    requestMap('overview.bin')
    const p = here(); view.x = p.x; view.z = p.z; view.scale = innerWidth<700?.45:.6
    renderPoiList()
    sheet.hidden = false; requestRoster(true); requestAnimationFrame(()=>{sheet.classList.add('show'); redraw();operation('mapOpen',start)})
    // 不再自动聚焦搜索框：地图开着也能用 WASD 接着走（按 / 再搜）。
  }
  function close(){const left = taxi; taxi = null; endTaxi(); left?.cancel()
    sheet.classList.remove('show'); setPin(null); requestRoster(false); input.value = ''; results.innerHTML = ''; input.blur()
    setTimeout(()=>{if(!sheet.classList.contains('show')) sheet.hidden = true},240)}
  function setPin(next:typeof pin) {
    if(taxi){if(next) choose(next); return}
    if(next?.bus?.id!==pin?.bus?.id) busLine = ''
    pin = next; pop.hidden = !pin
    syncPoiSelection(true)
    if(pin) {
      // 残骸可能落在开放区外（落水/山里），仍然允许导航过去找。
      if(!pin.wreck&&!built.contains(pin.x,pin.z)){pop.textContent='未开放'; redraw(); return}
      const me = roster().me
      const sub = pin.wreck?`${pin.wreck.cause}损坏 · 点「导航过去」走到残骸旁修复`
        :pin.peer?`同城玩家${pin.peer.uid?` · ${pin.peer.uid}`:''}${me?` · ${bearing(me,pin.peer)}`:''}`:pin.shop?pin.sub??pin.shop.displayName:pin.spot?pin.spot.sub:pin.landmark?`${pin.landmark.region} · ${pin.landmark.sub}`:pin.dock?pin.dock.sub:pin.bus?`公交站 · ${pin.bus.routes.length} 条线路停靠`:pin.sub ?? atlas.roadAt(pin.x,pin.z,40)?.name ?? ''
      const isNav = !!navTarget && Math.hypot(navTarget.x-pin.x,navTarget.z-pin.z)<1
      pop.innerHTML = `<b>${esc(pin.name)}</b>${sub&&sub!==pin.name?`<span>${esc(sub)}</span>`:''}${pin.bus?`<div class="atlas-bus">${pin.bus.routes.map(route=>`<button type="button" data-line="${esc(route.id)}" aria-pressed="${route.id===busLine}">${esc(route.code)}</button>`).join('')}</div>${pin.bus.routes.filter(route=>route.id===busLine).map(route=>`<span>${esc(route.name)} · ${esc(route.hours)}</span>`).join('')}`:''}<button type="button" data-act="go" ${getPlayMode()==='solo'||pin.wreck?'hidden disabled':''}>前往</button><button type="button" class="atlas-nav-btn" data-act="nav">${isNav?'取消导航':pin.wreck?'导航过去':'标记导航'}</button>${pin.wreck||document.body.dataset.taxiRide?'':'<button type="button" class="atlas-nav-btn atlas-taxi-btn" data-act="taxi">打车去</button>'}`
      pop.querySelector<HTMLButtonElement>('[data-act="taxi"]')?.addEventListener('click',()=>{const {x,z,name} = pin!; close(); window.dispatchEvent(new CustomEvent('taxi:hail',{detail:{x,z,name}}))})
      // 学校是安静区：campus 徽标不出租车目的地；渲染后直接摘掉按钮，不动上面那行模板（XSS 扫描把整行当新代码）。
      if(pin.landmark?.kind==='campus') pop.querySelector('[data-act="taxi"]')?.remove()
      for(const b of Array.from(pop.querySelectorAll<HTMLButtonElement>('[data-line]'))) b.onclick = ()=>{const same = pin!; busLine = busLine===b.dataset.line?'':b.dataset.line!; setPin(same)}
      pop.querySelector<HTMLButtonElement>('[data-act="nav"]')!.onclick = ()=>{
        const target = pin!
        navTarget = isNav ? null : {x:target.x,z:target.z,name:target.name}
        window.dispatchEvent(new CustomEvent('walk:toast',{detail:{text:navTarget?`已标记导航：${navTarget.name}`:'已取消导航',ms:2200}}))
        ui.onNav?.(navTarget)
        drawMini()
        setPin(target)
      }
      pop.querySelector<HTMLButtonElement>('[data-act="go"]')!.onclick = ()=>{const target = pin!; close(); goTarget(target)}
    }
    redraw()
  }
  function focus(x:number,z:number,scale=Math.max(view.scale,1.1)){setFollow(false); view.x = x; view.z = z; view.scale = scale; clampView()}
  input.oninput = ()=>{
    const q = input.value.trim()
    const hits:{name:string,sub:string,x:number,z:number,poiId?:string,spot?:Spot,landmark?:MapLandmark,dock?:WaterDock,shop?:ShopTriggerDef,bus?:BusMapStop,line?:string}[] = q?[
      ...busRoutes.filter(b=>/^[a-z]?\d+路?$/i.test(q)&&(b.id===q||b.code===q)).map(b=>{const at = busMapStops.find(stop=>stop.id===b.stops[0].stopId)!; return {name:b.code,sub:`公交 · ${b.name}`,x:at.x,z:at.z,bus:at,line:b.id}}),
      ...searchGameplay(q,[...badgePins,...scenicPins]).map(p=>{const label = GAMEPLAY_CATEGORY_BY_ID[p.category].label; return {...pinOf(p),sub:p.name.includes(label)?p.sub:`${label} · ${p.sub}`}}),
      ...activeLandmarks.filter(m=>m.name.includes(q)||m.short?.includes(q)||m.sub.includes(q)||m.region.includes(q)||m.keywords?.includes(q)).map(m=>{const by = replacedLandmarks.get(m.id); return by?{...pinOf(by),sub:`${GAMEPLAY_CATEGORY_BY_ID[by.category].label} · ${by.sub}`}:{name:m.name,sub:`${LANDMARK_KIND_LABEL[m.kind]} · ${m.region} · ${m.sub}`,x:m.x,z:m.z,landmark:m}}),
      ...busMapStops.filter(b=>b.name.includes(q)||q==='公交').map(b=>({name:`${b.name}公交站`,sub:b.routes.map(route=>route.code).join(' '),x:b.x,z:b.z,bus:b})),
      ...atlas.search(q,8).map((p:Place)=>({name:p.n,sub:{peak:'山',scenic:'景点',gate:'城门',bridge:'桥',water:'水面',park:'公园',museum:'博物馆',memorial:'纪念地',road:'道路',school:'学校'}[p.k],x:p.x,z:p.z}))]:[]
    const seen = new Set<string>()
    results.innerHTML = ''
    for(const source of hits) {
      if(seen.has(source.name)||seen.size>=8)continue
      let hit=source
      if(!built.contains(source.x,source.z)){
        if(!host.manifest.region)continue
        hit={name:source.name,sub:source.sub,...nearestPlayable(host.manifest,source.x,source.z)}
      }
      seen.add(hit.name)
      const li = document.createElement('li'); li.innerHTML = `<b>${esc(hit.name)}</b><span>${esc(hit.sub)}</span>`
      li.onclick = ()=>{const nextScale = Math.max(view.scale,FOCUS_SCALE); const reserve = poiSidebarReserve(); focus(hit.x+(reserve/2)/nextScale,hit.z,nextScale); setPin({x:hit.x,z:hit.z,name:hit.name,sub:hit.sub,poiId:hit.poiId,spot:hit.spot,landmark:hit.landmark,dock:hit.dock,shop:hit.shop,bus:hit.bus}); if(hit.line){busLine = hit.line; setPin(pin); focus(hit.x,hit.z,.12); redraw()} results.innerHTML = ''; input.blur()}
      results.append(li)}
    if(q&&!seen.size) results.innerHTML = '<li class="none">没有找到</li>'
  }
  input.onkeydown = event=>{if(event.key==='Enter') results.querySelector<HTMLElement>('li:not(.none)')?.click(); if(event.key==='Escape'){event.stopPropagation(); close()}}
  sheet.querySelector<HTMLButtonElement>('.atlas-close')!.onclick = close
  sheet.querySelector<HTMLButtonElement>('.atlas-here')!.onclick = ()=>{const p = here(); focus(p.x,p.z,view.scale); setFollow(true); redraw()}
  // Pan / zoom / tap
  const pointers = new Map<number,{x:number,y:number}>(); let moved = 0, pinch = 0
  canvas.onpointerdown = e=>{setFollow(false); safeSetPointerCapture(canvas,e.pointerId); pointers.set(e.pointerId,{x:e.clientX,y:e.clientY}); moved = 0
    if(pointers.size===2){const [a,b] = [...pointers.values()]; pinch = Math.hypot(a.x-b.x,a.y-b.y)}}
  canvas.onpointermove = e=>{const last = pointers.get(e.pointerId); if(!last) return
    if(pointers.size===1){view.x -= (e.clientX-last.x)/view.scale; view.z -= (e.clientY-last.y)/view.scale; moved += Math.abs(e.clientX-last.x)+Math.abs(e.clientY-last.y)}
    pointers.set(e.pointerId,{x:e.clientX,y:e.clientY})
    if(pointers.size===2){const [a,b] = [...pointers.values()], d = Math.hypot(a.x-b.x,a.y-b.y); if(pinch) view.scale *= d/pinch; pinch = d; moved = 99}
    clampView(); redraw()}
  canvas.onpointerup = e=>{pointers.delete(e.pointerId); pinch = 0
    if(moved<6&&pointers.size===0) {
      const r = canvas.getBoundingClientRect(), x = view.x+(e.clientX-r.left-r.width/2)/view.scale, z = view.z+(e.clientY-r.top-r.height/2)/view.scale
      const r2 = (o:{x:number,z:number})=>Math.hypot(o.x-x,o.z-z)*view.scale
      const edge = edgeHits.find(o=>Math.hypot(o.x-(e.clientX-r.left),o.y-(e.clientY-r.top))<17)
      if(edge){focus(edge.pin.x+(poiSidebarReserve()/2)/view.scale,edge.pin.z,view.scale); setPin(pinOf(edge.pin)); return}
      const ownedBike=getPlayMode()==='solo'&&Object.values(getState().garage.vehicles).map(parkingOf).find(pose=>pose&&r2(pose)<14)
      if(ownedBike){setPin({x:ownedBike.x,z:ownedBike.z,name:'我的电动车'});return}
      // 点选玩法徽章按画出来的位置算（同点拆开后各点各的）；景册印只在点亮后可点。
      const tapX = e.clientX-r.left, tapY = e.clientY-r.top
      const nearBadge = built.contains(x,z)&&layoutBadges(view.x,view.z,view.scale,r.width,r.height,false).map(o=>({o,d:Math.hypot(o.x-tapX,o.y-tapY)})).filter(o=>o.d<o.o.s*.5+8).sort((a,b)=>a.d-b.d)[0]?.o.pin
      const near = !nearBadge&&built.contains(x,z)&&scenicPins.filter(p=>built.contains(p.x,p.z)&&unlocked(p.x,p.z)&&r2(p)<16).sort((a,b)=>r2(a)-r2(b))[0]
      const nearLandmark = !nearBadge&&!near&&built.contains(x,z)&&(view.scale>=.09?streetLandmarks:activeLandmarks).filter(m=>unlocked(m.x,m.z)&&(m.tier===1||view.scale>=.09)&&r2(m)<16).sort((a,b)=>r2(a)-r2(b))[0]
      const nearBus = built.contains(x,z)&&view.scale>=.09&&busMapStops.filter(b=>r2(b)<14).sort((a,b)=>r2(a)-r2(b))[0]
      const nearPeer = roster().players.filter(p=>r2(p)<14).sort((a,b)=>r2(a)-r2(b))[0]
      const nearWreck = ui.droneWrecks?.().find(w=>Math.hypot(w.x-x,w.z-z)*view.scale<18)
      if(nearWreck) setPin({x:nearWreck.x,z:nearWreck.z,name:nearWreck.label,wreck:nearWreck})
      else if(nearPeer) setPin({x:nearPeer.x,z:nearPeer.z,name:nearPeer.name,peer:nearPeer})
      else if(nearBadge) setPin(pinOf(nearBadge))
      else if(near) setPin(pinOf(near))
      else if(nearLandmark) setPin({x:nearLandmark.x,z:nearLandmark.z,name:nearLandmark.name,landmark:nearLandmark})
      else if(nearBus) setPin({x:nearBus.x,z:nearBus.z,name:nearBus.name,bus:nearBus})
      else setPin({x,z,name:atlas.roadAt(x,z,40)?.name ?? '这里'})
    }}
  canvas.onpointercancel = e=>{pointers.delete(e.pointerId); pinch = 0}
  canvas.onwheel = e=>{e.preventDefault(); setFollow(false); const r = canvas.getBoundingClientRect(), ox = e.clientX-r.left-r.width/2, oy = e.clientY-r.top-r.height/2
    const before = {x:view.x+ox/view.scale,z:view.z+oy/view.scale}; view.scale *= Math.exp(-e.deltaY*.0015); clampView()
    view.x = before.x-ox/view.scale; view.z = before.z-oy/view.scale; clampView(); redraw()}
  addEventListener('resize',redraw)
  mini.onclick = ()=>sheet.hidden?open():close()
  addEventListener('keydown',e=>{
    if(e.code==='Escape'&&!sheet.hidden){close();return}
    if(e.key==='/'&&!sheet.hidden&&document.activeElement!==input){e.preventDefault(); input.focus(); return}
    if(e.code==='KeyM'&&!e.repeat){
      // 在搜索框里打字（米粉、庙…）或输入法组字时，m 是字母不是快捷键。
      if(!sheet.hidden){if(!e.isComposing&&!isTextInputTarget(e.target)) close();return}
      // 不拦默认行为的话，打开后搜索框拿到焦点，这一下的「m」会打进去
      if(!isGlobalHotkeyBlocked(e.target)){e.preventDefault(); open()}
    }
  })

  addEventListener('glol:mp-locate',event=>{
    const p = roster().players.find(item=>item.id===(event as CustomEvent<{id:string}>).detail?.id); if(!p) return
    if(sheet.hidden) open()
    requestAnimationFrame(()=>{focus(p.x,p.z,Math.max(view.scale,.9)); setPin({x:p.x,z:p.z,name:p.name,peer:p})})
  })

  let clock = 0
  return {paint, focus, contains:built.contains, extent:atlas.extent, roadAt:atlas.roadAt.bind(atlas), open, close, pickTaxi, cancelTaxi(){taxi = null; if(!sheet.hidden) close()}, get active(){return !sheet.hidden}, get navTarget(){return navTarget}, setNavTarget:(next:typeof navTarget,notify=true)=>{navTarget=next;if(notify)ui.onNav?.(navTarget);drawMini(true);redraw()}, roadName:()=>lastRoad, search:(q:string)=>{input.value = q; input.oninput?.(new Event('input'))},
    tick(dt:number){
      recordTrail()
      // IDOK-852：地图开着时实时跟随 —— 人在动就以 ~25 fps 重画（跟随时镜头平滑追上），静止时仍 5 fps 刷同城玩家。
      if(!sheet.hidden&&!pointers.size) {
        const p = here(), now = performance.now()
        if(followMe){const k = 1-Math.exp(-10*Math.min(.1,dt)); view.x += (p.x-view.x)*k; view.z += (p.z-view.z)*k; clampView()}
        const moved = Math.hypot(p.x-drawnX,p.z-drawnZ)*view.scale>.4 || followMe&&Math.hypot(p.x-view.x,p.z-view.z)*view.scale>.4
        if(moved&&now-lastDraw>=40) redraw()
      }
      clock += dt; if(clock<.2) return; clock = 0
      if(pin?.peer){const live = roster().players.find(p=>p.id===pin!.peer!.id); if(live){pin.x = live.x; pin.z = live.z}}
      if(document.body.dataset.photo!=='on') drawMini()
      if(!sheet.hidden&&!pointers.size&&performance.now()-lastDraw>=150) redraw()}}
}
import {registerPageUI} from '../capture-page'
