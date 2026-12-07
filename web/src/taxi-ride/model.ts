// 龟龟打车的车：沿用玩家轿车的底盘（会转的轮子、悬挂、车灯），换青玉 / 米白双色，
// 车顶趴一只小龟，前门有字，右后门真的能开。
// 右后门按车身截面（carSideProfile）放样：外板青玉、内板深灰、窗框玻璃贴合车窗线，门把手跟门一起转。
// 车身原位的右后门整块（门槛以上到窗框上沿，含右后车窗玻璃、窗下镀铬条和原门把手）收成零面积，
// 关门时由门扇本身补上；开门后门洞上下贯通，看到常显的深色车厢：地板、门槛、后排坐垫 / 靠背 / 头枕、
// 对侧内壁、顶棚，以及 B–C 柱内门框。
import * as T from 'three'
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js'
import {createDynamicCar} from '../walk/vehicle-model'
import {WALK_SEDAN_PAINTS, carSideProfile} from '../walk/car-models'
import {PartKit, TriSoup, smoothNormals, type V3} from '../walk/vehicle-parts'
import {VEHICLE_MAT, vehicleMaterial} from '../look/vehicle-material'

const JADE = 0x5f9c8a, JADE_DARK = 0x417163, CREAM = 0xf1ead8, SKIN = 0x9cc27a, INK = 0x1c2420
const CABIN = 0x2e3236, SEAT = 0x35373b, GLASS = 0x1e2a32, CHROME = 0xcdd2d8, JAMB = 0x2a2d31
/** 右后门在车身坐标里的范围（车头朝 −Z，未乘 CAR_SCALE）：门底 y0（贴门槛）、腰线 y1，B 柱 z0 到 C 柱 z1。 */
const DOOR = {y0:.226,y1:.92,z0:.165,z1:.915}
/** 车身上被收起的右后门区：B / C 柱站位（车身 z = 0.16 / 0.92）之间、门槛（y ≈ 0.22）到窗框上沿。 */
const HOLE = {z0:.16,z1:.92,ySill:.215}
/** 门轴（竖直）离车身中心线的距离：贴着门前缘的外表面。 */
const HINGE_X = .9
/** 门板外表面比车壳外凸的距离、门板厚度。 */
const DOOR_SKIN = .006, THICK = .035
/** 门板放样的 z 截面：B 柱、车身站位 0.58、C 柱前。 */
const DOOR_Z = [DOOR.z0,.58,DOOR.z1] as const
/** 门把手位置（与 car-models SEDAN 的右后门把手同位）。 */
const HANDLE = {y:.785,z:.55}

function paint(raw:T.BufferGeometry,color:number) {
  const g = raw.index?raw.toNonIndexed():raw
  if(g!==raw) raw.dispose()
  g.deleteAttribute('uv')
  const c = new T.Color(color), n = g.attributes.position.count, colors = new Float32Array(n*3)
  for(let i=0;i<n;i++) colors.set([c.r,c.g,c.b],i*3)
  g.setAttribute('color',new T.BufferAttribute(colors,3))
  return g
}
function merged(parts:T.BufferGeometry[]) {
  const g = mergeGeometries(parts,false)
  for(const p of parts) p.dispose()
  // Welded smooth normals: a rounded shell, head and limbs instead of faceted origami.
  return smoothNormals(g,60)
}

function turtle() {
  // IcosahedronGeometry 本身就是非索引几何，不再 toNonIndexed()（会触发 three 的告警）。
  const shell = new T.IcosahedronGeometry(1,2).scale(.36,.25,.44), pos = shell.attributes.position
  shell.deleteAttribute('uv')
  // 一面一色，深浅相间，远看就是龟甲
  const colors = new Float32Array(pos.count*3), a = new T.Color(0x9a7440), b = new T.Color(0xd2aa5c)
  for(let f=0;f<pos.count;f+=3) {const c = (f/3)%4===3?b:a; for(let k=0;k<3;k++) colors.set([c.r,c.g,c.b],(f+k)*3)}
  for(let i=0;i<pos.count;i++) if(pos.getY(i)<0) pos.setY(i,pos.getY(i)*.2)
  shell.setAttribute('color',new T.BufferAttribute(colors,3))
  const parts = [shell,
    // 贴合车顶弧面的米白底座：上窄下宽、边缘薄
    paint(new T.CylinderGeometry(.385,.415,.04,20).scale(1,1,1.2).translate(0,-.012,0),CREAM),
    paint(new T.IcosahedronGeometry(.13,2).translate(0,.1,-.56),SKIN),
    paint(new T.CylinderGeometry(.07,.09,.2,10).rotateX(-1.2).translate(0,.04,-.46),SKIN),
    paint(new T.ConeGeometry(.05,.16,8).rotateX(1.7).translate(0,0,.56),SKIN)]
  for(const s of [-1,1]) {
    parts.push(paint(new T.SphereGeometry(.024,8,6).translate(s*.075,.15,-.655),INK))
    for(const z of [-.27,.27]) parts.push(paint(new T.SphereGeometry(.11,10,6).scale(1.25,.42,.8).rotateY(s*(z<0?.5:-.5)).translate(s*.4,0,z),SKIN))
  }
  return merged(parts)
}

function lettering() {
  const canvas = document.createElement('canvas'); canvas.width = 512; canvas.height = 128
  const g = canvas.getContext('2d')!
  g.fillStyle = '#f1ead8'; g.textAlign = 'center'; g.textBaseline = 'middle'
  g.font = '700 104px "Noto Serif SC","Source Han Serif SC","Songti SC",serif'
  g.fillText('龟龟打车',256,68,500)
  const map = new T.CanvasTexture(canvas); map.colorSpace = T.SRGBColorSpace; map.anisotropy = 4
  return map
}

/** Door-height samples of the body side at z: [bottom of door, lower door, shoulder, belt, 3 window points]. */
function doorSection(z:number):[number,number][] {
  const p = carSideProfile('sedan',z)
  // p[0] sill … p[3] belt, p[4..6] greenhouse. The door bottom sits on the sill→lower-door segment at y0.
  const [a,b] = [p[0],p[1]], t = Math.min(1,Math.max(0,(DOOR.y0-a[1])/Math.max(1e-6,b[1]-a[1])))
  return [[a[0]+(b[0]-a[0])*t,DOOR.y0],p[1],p[2],p[3],p[4],p[5],p[6]]
}
/** Body-side x at (z, y) between the door bottom and the belt line. */
function sideX(z:number,y:number) {
  const s = doorSection(z)
  for(let i=0;i<3;i++) if(y<=s[i+1][1]) return s[i][0]+(s[i+1][0]-s[i][0])*(y-s[i][1])/Math.max(1e-6,s[i+1][1]-s[i][1])
  return s[3][0]
}

/** Opening rear door in hinge space (hinge axis at x = HINGE_X, z = DOOR.z0): outer + inner skins, edges, glass, handle. */
function doorGeometry() {
  const soup = new TriSoup(), secs = DOOR_Z.map(z=>doorSection(z))
  const P = (i:number,j:number,off:number):V3 => [secs[i][j][0]+off-HINGE_X,secs[i][j][1],DOOR_Z[i]-DOOR.z0]
  const M = VEHICLE_MAT
  for(let i=0;i<secs.length-1;i++) {
    for(let j=0;j<6;j++) {
      const glass = j>=3, out = DOOR_SKIN, inn = glass ? DOOR_SKIN-.012 : DOOR_SKIN-THICK
      // The lowest band (door bottom → lower-door crease) matches the body's dark-jade sill band.
      const outer = glass ? GLASS : j===0 ? JADE_DARK : JADE, cls = glass ? M.GLASS : M.PAINT
      soup.quad(P(i,j,out),P(i+1,j,out),P(i+1,j+1,out),P(i,j+1,out),[1,0,0],outer,cls)
      soup.quad(P(i,j,inn),P(i+1,j,inn),P(i+1,j+1,inn),P(i,j+1,inn),[-1,0,0],glass?GLASS:CABIN,glass?M.GLASS:M.TRIM)
    }
    // Bottom edge of the door and the top edge of the window frame.
    soup.quad(P(i,0,DOOR_SKIN),P(i+1,0,DOOR_SKIN),P(i+1,0,DOOR_SKIN-THICK),P(i,0,DOOR_SKIN-THICK),[0,-1,0],CABIN,M.TRIM)
    soup.quad(P(i,6,DOOR_SKIN+.004),P(i+1,6,DOOR_SKIN+.004),P(i+1,6,DOOR_SKIN-.016),P(i,6,DOOR_SKIN-.016),[0,1,0],INK,M.TRIM)
  }
  // Front and rear edges: painted shut faces on the lower door, black window frame above the belt.
  for(const [i,dir] of [[0,-1],[secs.length-1,1]] as const) for(let j=0;j<6;j++) {
    const glass = j>=3, inn = glass ? DOOR_SKIN-.016 : DOOR_SKIN-THICK, outO = glass ? DOOR_SKIN+.004 : DOOR_SKIN
    soup.quad(P(i,j,outO),P(i,j+1,outO),P(i,j+1,inn),P(i,j,inn),[0,0,dir],glass?INK:j===0?JADE_DARK:JADE,glass?M.TRIM:M.PAINT)
  }
  const kit = new PartKit()
  kit.push(soup.build(40))
  // Handle and its recess ride on the door skin, so they turn with it.
  const hx = sideX(HANDLE.z,HANDLE.y)+DOOR_SKIN-HINGE_X, hz = HANDLE.z-DOOR.z0
  kit.box(.006,.04,.17,hx+.003,HANDLE.y,hz,0x24282c,M.TRIM)
  kit.box(.022,.028,.15,hx+.012,HANDLE.y,hz,CHROME,M.METAL)
  return kit.merge()
}

/** Window-frame top (y) and its x on the body side at z: greenhouse point 6 of the section. */
const windowTop = (z:number) => carSideProfile('sedan',z)[6]
/** Roof edge just inboard of the window frame (section point 7). */
const roofEdge = (z:number) => carSideProfile('sedan',z)[7]

/**
 * The cabin seen through the open rear door (always drawn, so the door's 5 mm shut lines show dark, not sky):
 * floor and sill, rear bench cushion / back / headrests, the far side's inner wall, the headliner with its
 * rail down to the window frame, and dark B / C pillar jambs that close the cut edges of the body shell.
 */
function cabinGeometry() {
  const soup = new TriSoup(), M = VEHICLE_MAT, zs = [HOLE.z0+.003,.58,HOLE.z1-.003]
  const zIn = zs[0], zOut = zs[2]
  // Floor, far wall (x = −0.72) and headliner, sampled at the door stations so they follow the roof line.
  soup.quad([-.72,.25,zIn],[.74,.25,zIn],[.74,.25,zOut],[-.72,.25,zOut],[0,1,0],CABIN,M.TRIM)
  for(let i=0;i<zs.length-1;i++) {
    const a = zs[i], b = zs[i+1], top = (z:number)=>windowTop(z)[1]-.05, liner = (z:number)=>roofEdge(z)[1]-.035
    soup.quad([-.72,.25,a],[-.72,top(a),a],[-.72,top(b),b],[-.72,.25,b],[1,0,0],CABIN,M.TRIM)
    soup.quad([-.72,top(a),a],[.60,liner(a),a],[.60,liner(b),b],[-.72,top(b),b],[0,-1,0],CABIN,M.TRIM)
    // Headliner rail from the liner edge down to the right window frame.
    const w = (z:number):V3 => [windowTop(z)[0]-.012,windowTop(z)[1]-.004,z]
    soup.quad([.60,liner(a),a],w(a),w(b),[.60,liner(b),b],[0,-1,0],INK,M.TRIM)
  }
  // B / C pillar jambs: from the body side inward 7 cm, sill to window frame, facing into the opening.
  for(const [z,dir] of [[HOLE.z0+.001,1],[HOLE.z1-.001,-1]] as const) {
    const sec = [[sideX(z,DOOR.y0),DOOR.y0] as const,...carSideProfile('sedan',z).slice(1,7)]
    for(let j=0;j<sec.length-1;j++) {
      const [x0,y0] = sec[j], [x1,y1] = sec[j+1], color = y0 >= DOOR.y1-.01 ? INK : JAMB
      soup.quad([x0,y0,z],[x1,y1,z],[x1-.07,y1,z],[x0-.07,y0,z],[0,0,dir],color,M.TRIM)
    }
  }
  // Front seat backs (B side) and the parcel-shelf bulkhead (C side) close the cabin ends inboard of the jambs.
  for(const [z,dir] of [[HOLE.z0+.01,1],[HOLE.z1-.01,-1]] as const) {
    const sec = [[sideX(z,.25)-.07,.25] as const,...carSideProfile('sedan',z).slice(2,7).map(([x,y])=>[x-.07,y] as const)]
    for(let j=0;j<sec.length-1;j++) soup.quad([-.72,sec[j][1],z],[sec[j][0],sec[j][1],z],[sec[j+1][0],sec[j+1][1],z],[-.72,sec[j+1][1],z],[0,0,dir],CABIN,M.TRIM)
  }
  const kit = new PartKit()
  kit.push(soup.build(40))
  // Sill plate, rear bench (cushion, back leaning rearward, two headrests).
  kit.box(.10,.03,HOLE.z1-HOLE.z0-.02,.79,.235,(HOLE.z0+HOLE.z1)/2,JAMB,M.METAL)
  kit.box(1.30,.12,.46,0,.44,.63,SEAT,M.TRIM)
  kit.box(1.30,.50,.10,0,.74,.87,SEAT,M.TRIM,.18)
  for(const x of [-.38,.38]) kit.box(.22,.13,.08,x,1.04,.92,SEAT,M.TRIM,.18)
  return kit.merge()
}

/**
 * Collapses the body shell's own right-rear door to zero area: every triangle with all three corners on the
 * right side inside the B–C pillars, from the sill up to the window frame (paint, belt chrome, the rear side
 * window glass and the original handle). The opening door supplies all of it when closed.
 */
function hideShellDoor(geometry:T.BufferGeometry) {
  const pos = geometry.attributes.position as T.BufferAttribute
  const inside = (i:number) => {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i)
    return x>.5 && z>=HOLE.z0-.005 && z<=HOLE.z1+.005 && y>=HOLE.ySill && y<=windowTop(z)[1]+1e-3
  }
  for(let f=0;f<pos.count;f+=3) {
    if(!inside(f) || !inside(f+1) || !inside(f+2)) continue
    const x = pos.getX(f), y = pos.getY(f), z = pos.getZ(f)
    for(let i=f;i<f+3;i++) pos.setXYZ(i,x,y,z)
  }
  pos.needsUpdate = true
  geometry.computeBoundingSphere()
}

export function createTaxiModel() {
  const rig = createDynamicCar(0), own:{dispose():void}[] = []
  const keep = <V extends {dispose():void}>(v:V)=>{own.push(v); return v}
  const body = rig.suspensionPivot.children[0] as T.Mesh
  const colors = body.geometry.attributes.color, at = body.geometry.attributes.position
  const mats = body.geometry.attributes.aMat as T.BufferAttribute | undefined
  // 车漆面（aMat = PAINT）按高度分上下两色：车顶米白、车身青玉，门槛以下一圈深青玉；
  // 没有 aMat 的旧几何按白漆颜色匹配兜底。
  const base = new T.Color(WALK_SEDAN_PAINTS[0]), shade = base.clone().multiplyScalar(.88), jade = new T.Color(JADE), dark = new T.Color(JADE_DARK), cream = new T.Color(CREAM)
  const same = (i:number,c:T.Color)=>Math.abs(colors.getX(i)-c.r)+Math.abs(colors.getY(i)-c.g)+Math.abs(colors.getZ(i)-c.b)<.03
  for(let f=0;f<at.count;f+=3) {
    const y = (at.getY(f)+at.getY(f+1)+at.getY(f+2))/3
    for(let i=f;i<f+3;i++) {
      const next = mats
        ? (Math.round(mats.getX(i))===VEHICLE_MAT.PAINT ? (y>1.02?cream:y<.42?dark:jade) : null)
        : same(i,base)?(y>1.02?cream:jade):same(i,shade)?dark:null
      if(next) colors.setXYZ(i,next.r,next.g,next.b)
    }
  }
  colors.needsUpdate = true
  hideShellDoor(body.geometry)

  const cabin = new T.Group(); cabin.position.copy(body.position); rig.suspensionPivot.add(cabin)
  const lamp = keep(new T.MeshStandardMaterial({vertexColors:true,flatShading:false,emissive:0x2a3a22,emissiveIntensity:.5}))
  const mascot = new T.Mesh(keep(turtle()),lamp); mascot.scale.setScalar(1.2); mascot.position.set(0,1.5,.16); cabin.add(mascot)

  // Door and cabin share the layered vehicle material with the body (one program, not disposed here).
  // The cabin is always drawn: it shows through the open door and keeps the closed door's shut lines dark.
  const interior = new T.Mesh(keep(cabinGeometry()),vehicleMaterial())
  const door = new T.Group(); door.position.set(HINGE_X,0,DOOR.z0)
  door.add(new T.Mesh(keep(doorGeometry()),vehicleMaterial()))
  // 门把手位置：人拉门、关门时手伸到这里
  const grip = new T.Object3D()
  grip.position.set(sideX(HANDLE.z,HANDLE.y)+DOOR_SKIN+.02-HINGE_X,HANDLE.y,HANDLE.z-DOOR.z0)
  door.add(grip)
  cabin.add(interior,door)

  // 前门字样：整块落在前门中下部（A 柱后、B 柱前、门把手下方），避开后门开门缝。
  const map = keep(lettering())
  const ink = keep(new T.MeshStandardMaterial({map,emissive:0xffffff,emissiveMap:map,emissiveIntensity:.42,transparent:true,depthWrite:false,polygonOffset:true,polygonOffsetFactor:-2}))
  const plate = keep(new T.PlaneGeometry(.80,.20))
  for(const s of [-1,1]) {
    const text = new T.Mesh(plate,ink); text.position.set(s*(sideX(-.42,.64)+.012),.64,-.42); text.rotation.y = s*Math.PI/2; cabin.add(text)
  }

  let opened = 0
  return {
    rig, root:rig.root,
    /** 0 关 → 1 全开 */
    setDoor(value:number){opened = value; door.rotation.y = value*1.12},
    get door(){return opened},
    /** 门把手的世界坐标（随门转） */
    handle(out:T.Vector3){rig.root.updateMatrixWorld(true); return grip.getWorldPosition(out)},
    /** 夜里小龟自己亮 */
    setNight(night:number){lamp.emissiveIntensity = .5+night*2.2},
    dispose(){rig.dispose(); for(const item of own) item.dispose()},
  }
}
export type TaxiModel = ReturnType<typeof createTaxiModel>
