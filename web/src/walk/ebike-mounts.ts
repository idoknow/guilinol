import * as T from 'three'
import type {StaticBikeVisualOptions} from './vehicle-model'
import type {TwoWheelStyle} from './two-wheel-models'
import {SHIELD_LAMP, shieldPair, shieldPatch, shieldPoint} from './scooter-shield'
import {chamferBox, type V3} from './vehicle-parts'

// IDOK-1042 两轮车改装件挂点（车身坐标，车头朝 −Z），按车型分流：
// - 国标车 `ebike`：强光灯是复古圆灯两侧的小射灯，天使眼贴圆灯镀铬圈，风挡低装、紧贴圆灯前上方
//   （避开灯圈、天使眼和射灯）；尾箱 / 外卖箱压在后货架上并后移，尾翼锚定在货架尾端。
// - 宽体电摩 `emoto`：强光灯是前护板下部的一对射灯，天使眼是贴护板内嵌大灯外缘的发光灯框（车身关节，
//   不随车把转），风挡下缘抬高前移、离开把头壳和悬浮仪表；尾箱 / 外卖箱抬到坐垫后端之上，带黑色金属托架；
//   装了尾箱或尾翼时由调用方隐藏原厂 U 型扶手（buildTwoWheelGeometry 的 grabRail）。
// - 金色避震下端落在平叉 / 后下叉上表面的固定座上；底盘灯条贴踏板外侧下沿，前后 45° 都看得见。
// 风挡几何是 4 条横向弧带组成的双面复合曲面，发射时 alpha < 1，调用方按半透明玻璃单独渲染。

export const cowlLamp = {y:1.106,z:-.448}
export const steeringZ = -.43

type Mount = 'front'|'body'|'glow'
type Emit = (joint:Mount,geometry:T.BufferGeometry,color:number,alpha:number)=>void

const yAxis = new T.Vector3(0,1,0), along = new T.Vector3(), turn = new T.Quaternion()

/** Cylinder from a to b (radius r). */
function rod(r:number,a:V3,b:V3,segs = 6,open = false) {
  const dx = b[0]-a[0], dy = b[1]-a[1], dz = b[2]-a[2], len = Math.hypot(dx,dy,dz)
  const g = new T.CylinderGeometry(r,r,len,segs,1,open)
  turn.setFromUnitVectors(yAxis,along.set(dx/len,dy/len,dz/len)); g.applyQuaternion(turn)
  return g.translate((a[0]+b[0])/2,(a[1]+b[1])/2,(a[2]+b[2])/2)
}

/** Windscreen shape: bottom centre (yb, zb), base lean from vertical, horizontal wrap radius, curl (rad) over the height. */
interface Screen {w:number, h:number, yb:number, zb:number, lean:number, radius:number, curl:number}

/**
 * Point on a compound-curved, back-leaning screen: x across, v up the glass. It wraps round the bars
 * horizontally (radius), bends further back toward the top (curl), and its lower edge lifts slightly at the
 * corners (a shallow smile) so it hugs the lamp below instead of reading as a flat sign board.
 */
function screenPoint(s:Screen,x:number,v:number):V3 {
  const sag = s.radius-Math.sqrt(s.radius*s.radius-x*x), lift = .35*x*x, k = s.curl/s.h, a = s.lean+k*v
  const dy = k>1e-6 ? (Math.sin(a)-Math.sin(s.lean))/k : v*Math.cos(s.lean)
  const dz = k>1e-6 ? (Math.cos(s.lean)-Math.cos(a))/k : v*Math.sin(s.lean)
  return [x,s.yb+lift+dy,s.zb+sag+dz]
}

/** Double-sided curved windscreen (6 × 4 cells, both windings): four curved horizontal bands of glass. */
function screen(s:Screen) {
  const pos:number[] = [], cols = 6, rows = 4
  for(let j=0;j<rows;j++) for(let i=0;i<cols;i++) {
    const x0 = -s.w/2+s.w*i/cols, x1 = -s.w/2+s.w*(i+1)/cols, v0 = s.h*j/rows, v1 = s.h*(j+1)/rows
    // Upper edge narrows so the screen reads as a shaped visor, not a slab.
    const P = (x:number,v:number)=>screenPoint(s,x*(1-.14*v/s.h),v)
    const a = P(x0,v0), b = P(x1,v0), c = P(x1,v1), d = P(x0,v1)
    pos.push(...a,...c,...b, ...a,...d,...c, ...a,...b,...c, ...a,...c,...d)
  }
  const g = new T.BufferGeometry()
  g.setAttribute('position',new T.Float32BufferAttribute(pos,3))
  g.computeVertexNormals()
  return g
}

/** Coil-over shock along a→b: gold body on the upper half, helical spring on the lower part, mounting eyes. */
function coilShock(emit:Emit,a:V3,b:V3,body:number,spring:number,gold:number,dark:number) {
  const d:V3 = [b[0]-a[0],b[1]-a[1],b[2]-a[2]], len = Math.hypot(d[0],d[1],d[2])
  const at = (t:number):V3 => [a[0]+d[0]*t,a[1]+d[1]*t,a[2]+d[2]*t]
  emit('body',rod(body,at(.46),at(.97),8),gold,1)
  const pts:T.Vector3[] = [], turns = 6, n = turns*8
  for(let i=0;i<=n;i++) {const t = i/n, ang = t*turns*Math.PI*2; pts.push(new T.Vector3(Math.cos(ang)*spring,(.08+.54*t)*len,Math.sin(ang)*spring))}
  const coil = new T.TubeGeometry(new T.CatmullRomCurve3(pts),30,.0045,3,false)
  turn.setFromUnitVectors(yAxis,along.set(d[0]/len,d[1]/len,d[2]/len)); coil.applyQuaternion(turn); coil.translate(a[0],a[1],a[2])
  emit('body',coil,gold,1)
  for(const t of [.02,.99]) {const p = at(t); emit('body',new T.CylinderGeometry(.014,.014,.032,6).rotateZ(Math.PI/2).translate(p[0],p[1],p[2]),dark,1)}
}

export function accessories(cfg: StaticBikeVisualOptions, paint:number, emit:Emit, style:TwoWheelStyle = cfg.bodyStyle ?? 'ebike'){
  const emoto = style==='emoto'
  function box(joint:Mount,color:number,w:number,h:number,d:number,x:number,y:number,z:number,tilt=0,alpha=1){
    emit(joint,new T.BoxGeometry(w,h,d).rotateX(tilt).translate(x,y,z),color,alpha)
  }
  const dark=0x2b2e32, metal=0xb6bec4, gold=0xe3b23c, lens=0xfff3d4, seam=0x15171a, reflector=0xc83a22
  const hasTopbox = !!cfg.topbox && cfg.topbox!=='none'

  if(cfg.headlightTier){
    const big = cfg.headlightTier===2, w = big?.08:.065, h = big?.055:.045
    for(const side of [-1,1]){
      if(emoto){
        // A pair of spot pods set into the lower shield, below the recessed headlamp (body-fixed).
        const c = shieldPoint(.55,side*.45,.025)
        box('body',dark,w,h,.04,c[0],c[1],c[2])
        emit('body',new T.PlaneGeometry(w*.78,h*.7).rotateY(Math.PI).translate(c[0],c[1],c[2]-.0215),lens,1)
      }else{
        // Spot pods clamped to both sides of the round lamp bezel.
        const x = side*(.09+w/2), y = cowlLamp.y+.024, z = cowlLamp.z-.005
        box('front',dark,w,h,.05,x,y,z)
        box('front',dark,.014,.02,.02,side*.088,y,z)
        emit('front',new T.PlaneGeometry(w*.78,h*.7).rotateY(Math.PI).translate(x,y,z-.0265),lens,1)
      }
    }
  }
  if(cfg.angelEye){
    const glow = cfg.angelEyeColor??0x6ce8ff
    if(emoto){
      // Sport light frame hugging the recessed shield lamp: brow, underline and two short ends.
      const H = SHIELD_LAMP.housing, u = H.u+.04
      emit('body',shieldPatch(H.y1+.002,H.y1+.013,-u,u,.009),glow,1)
      emit('body',shieldPatch(H.y0-.011,H.y0-.002,-u,u,.009),glow,1)
      for(const g of shieldPair(H.y0-.011,H.y1+.013,H.u+.006,u,.009)) emit('body',g,glow,1)
    }else{
      // Halo ring sitting on the round lamp's chrome bezel ring.
      emit('front',new T.TorusGeometry(.071,.006,6,24).translate(0,cowlLamp.y,cowlLamp.z-.031),glow,1)
    }
  }
  if(cfg.windshield && cfg.windshield!=='none'){
    const clear = cfg.windshield==='clear', h = clear?.34:.25, alpha = clear?.36:.62, tint = clear?0xc2e0ec:0x16202a
    // ebike: low, just in front of and above the round lamp (clear of its bezel, halo ring and spot pods);
    // emoto: lower edge lifted and moved forward off the cowl, well clear of the floating dash.
    const s:Screen = emoto
      ? {w:.38,h,yb:1.195,zb:-.49,lean:.27,radius:.58,curl:.35}
      : {w:.32,h,yb:1.135,zb:-.505,lean:.30,radius:.58,curl:.35}
    emit('front',screen(s),tint,alpha)
    for(const side of [-1,1]){
      const top = screenPoint(s,side*(s.w/2-.035)*(1-.14*.32),h*.32)
      const foot:V3 = emoto?[side*.12,1.166,-.40]:[side*.11,1.104,-.385]
      emit('front',rod(.006,foot,[top[0],top[1],top[2]+.008],5),dark,1)
    }
  }
  if(hasTopbox){
    const delivery = cfg.topbox==='delivery'
    const w = delivery?.42:emoto?.36:.30, h = delivery?.39:emoto?.26:.23, d = delivery?.36:emoto?.32:.28
    // ebike: on the rear rack, moved back clear of the seat and tail lamp; emoto: raised above the seat tail.
    const yb = emoto?.83:.745, zc = emoto?.84:(delivery?.77:.76)
    box('body',dark,w*.8,.014,d*.8,0,yb-.007,zc)
    if(emoto) for(const side of [-1,1]) box('body',dark,.025,.11,.06,side*.10,yb-.065,zc+.02)
    emit('body',chamferBox(w,h,d,.025).translate(0,yb+h/2,zc),delivery?0xd99b2a:dark,1)
    box('body',seam,w+.004,.008,d+.004,0,yb+h*.72,zc)
    box('body',delivery?dark:paint,w+.01,.018,d+.01,0,yb+h-.009,zc)
    box('body',metal,.05,.03,.012,0,yb+h*.6,zc+d/2+.006)
    box('body',reflector,w*.55,.022,.004,0,yb+h*.38,zc+d/2+.002)
  }
  if(cfg.tailWing && !hasTopbox){
    // Small wing on two struts with end plates, anchored on the rack end (ebike) or the tail bucket (emoto).
    const y = emoto?.81:.815, z = emoto?.92:.87, span = emoto?.46:.40
    emit('body',chamferBox(span,.022,.11,.008).rotateX(-.15).translate(0,y,z),paint,1)
    for(const side of [-1,1]){
      box('body',paint,.02,emoto?.10:.08,.035,side*(emoto?.08:.07),y-(emoto?.05:.042),z-.03,-.3)
      box('body',dark,.008,.07,.12,side*span/2,y-.01,z)
    }
  }
  if(cfg.goldShock){
    // Coil-overs on the stock shock lines (they enclose the stock shocks, no coplanar faces). The lower eye
    // sits on a small mounting seat on top of the swing arm (emoto) / chain stay (ebike), never through it.
    for(const side of [-1,1]){
      if(emoto){
        box('body',dark,.036,.011,.05,side*.09,.2905,.58)
        coilShock(emit,[side*.09,.303,.58],[side*.10,.56,.42],.024,.034,gold,dark)
      }else{
        box('body',dark,.028,.016,.04,side*.068,.254,.585)
        coilShock(emit,[side*.07,.262,.585],[side*.085,.705,.45],.022,.03,gold,dark)
      }
    }
  }
  if(cfg.exhaust){
    // Header bend from under the floor, black heat shield, hanger bracket to the swing arm / chain stay.
    const x = emoto?.19:.175, y = emoto?.285:.30, z0 = emoto?.36:.34, len = .38
    emit('body',rod(.016,[emoto?.10:.12,emoto?.20:.22,emoto?.12:.14],[x-.02,y-.065,z0-.10],6),metal,1)
    emit('body',rod(.016,[x-.02,y-.065,z0-.10],[x,y-.01,z0+.01],6),metal,1)
    emit('body',new T.CylinderGeometry(.042,.036,len,10).rotateX(Math.PI/2-.08).translate(x,y,z0+len/2),metal,1)
    emit('body',new T.CylinderGeometry(.039,.042,.04,10).rotateX(Math.PI/2-.08).translate(x,y+.016,z0+len+.01),dark,1)
    box('body',dark,.05,.012,.24,x+.012,y+.044,z0+len*.5,-.08)
    emit('body',rod(.011,[emoto?.095:.075,emoto?.27:.24,z0+len*.45],[x-.014,y+.016,z0+len*.45],6),dark,1)
  }
  if(cfg.underglow){
    // Light strips along the footboard's lower outer edge: inside the body's widest line, but peeking out
    // past the board side by a few millimetres so the glow reads from front and rear 45° views.
    for(const side of [-1,1]){
      if(emoto) box('glow',cfg.underglowColor??0x20d6c1,.012,.014,.40,side*.199,.182,-.115)
      else box('glow',cfg.underglowColor??0x20d6c1,.012,.012,.30,side*.14,.202,-.17)
    }
  }
}
