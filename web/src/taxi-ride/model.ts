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
import {PartKit, TriSoup, type V3} from '../walk/vehicle-parts'
import {VEHICLE_MAT} from '../look/vehicle-material'

const JADE = 0x5f9c8a, JADE_DARK = 0x417163, CREAM = 0xf1ead8, SKIN = 0x9cc27a, INK = 0x1c2420
const CABIN = 0x2e3236, SEAT = 0x35373b, GLASS = 0x20343f, JAMB = 0x2a2d31, HIGH_STOP = 0xd8342c
/** 龟龟打车按 1:1 真实紧凑轿车比例绘制（长 4.46 m、宽 1.82 m、顶高 1.445 m），与 1.7 m 角色上下车及坐姿比例自然、不顶棚穿模。 */
export const TAXI_SCALE = 1
/** 右后门在车身坐标里的范围（车头朝 −Z，未乘 TAXI_SCALE）：门底 y0（贴门槛）、腰线 y1，B 柱 z0 到 C 柱 z1。 */
const DOOR = {y0:.226,y1:.92,z0:.165,z1:.915}
/** 车身上被收起的右后门区：B / C 柱站位（车身 z = 0.16 / 0.92）之间、门槛（y ≈ 0.22）到窗框上沿。 */
const HOLE = {z0:.16,z1:.92,ySill:.215}
/** 门轴（竖直）离车身中心线的距离：贴着门前缘的外表面。 */
const HINGE_X = .9
/** 门板外表面比车壳外凸的距离、门板厚度。 */
const DOOR_SKIN = .006, THICK = .035
/** 门板放样的 z 截面：B 柱、车身站位 0.58、C 柱前。 */
const DOOR_Z = [DOOR.z0,.58,DOOR.z1] as const
/** 门把手统一位置（前后门严格同高 y = 0.82，位于「龟龟打车」大字上方留白区，原版米白长条）。 */
const HANDLE = {y:.82,z:.55}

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
  g.computeVertexNormals()
  return g
}

function turtle() {
  // 保留原版龟龟打车标志性的低多边形龟甲小龟（一面一色、深浅相间、棱角分明、夜间自发光）。
  const shell = new T.IcosahedronGeometry(1,1).scale(.36,.25,.44), pos = shell.attributes.position
  shell.deleteAttribute('uv')
  const colors = new Float32Array(pos.count*3), a = new T.Color(0x9a7440), b = new T.Color(0xd2aa5c)
  for(let f=0;f<pos.count;f+=3) {const c = (f/3)%4===3?b:a; for(let k=0;k<3;k++) colors.set([c.r,c.g,c.b],(f+k)*3)}
  for(let i=0;i<pos.count;i++) if(pos.getY(i)<0) pos.setY(i,pos.getY(i)*.2)
  shell.setAttribute('color',new T.BufferAttribute(colors,3))
  const parts = [shell,
    paint(new T.CylinderGeometry(.375,.4,.05,12).scale(1,1,1.2),CREAM),
    paint(new T.IcosahedronGeometry(.13,1).translate(0,.1,-.56),SKIN),
    paint(new T.CylinderGeometry(.07,.09,.2,7).rotateX(-1.2).translate(0,.04,-.46),SKIN),
    paint(new T.ConeGeometry(.05,.16,5).rotateX(1.7).translate(0,0,.56),SKIN)]
  for(const s of [-1,1]) {
    parts.push(paint(new T.SphereGeometry(.024,6,5).translate(s*.075,.15,-.655),INK))
    for(const z of [-.27,.27]) parts.push(paint(new T.SphereGeometry(.11,7,5).scale(1.25,.42,.8).rotateY(s*(z<0?.5:-.5)).translate(s*.4,0,z),SKIN))
  }
  return merged(parts)
}

/** 前门朱印「龟」：与观景点立牌 / 相机落款同款的圆角朱砂方印 + 宣纸细内框 + 宋体白文单字「龟」。 */
function sealMark() {
  const size = 256, canvas = document.createElement('canvas')
  canvas.width = size; canvas.height = size
  const g = canvas.getContext('2d')!
  const seal = '#b24538', paper = '#f4efe2'
  g.fillStyle = seal
  g.beginPath(); g.roundRect(14,14,size-28,size-28,22); g.fill()
  g.strokeStyle = paper; g.lineWidth = 8
  g.beginPath(); g.roundRect(30,30,size-60,size-60,12); g.stroke()
  g.fillStyle = paper; g.textAlign = 'center'; g.textBaseline = 'middle'
  g.font = '700 144px "Noto Serif SC","Source Han Serif SC","Songti SC",serif'
  g.fillText('龟',size/2,size/2+6)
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
      // 保留原版通体青玉门板，窗框四周保持深墨灰（避免开门时铰链/窗框出现斜白条）。
      const outer = glass ? GLASS : JADE, cls = glass ? M.GLASS : M.PAINT
      soup.quad(P(i,j,out),P(i+1,j,out),P(i+1,j+1,out),P(i,j+1,out),[1,0,0],outer,cls)
      soup.quad(P(i,j,inn),P(i+1,j,inn),P(i+1,j+1,inn),P(i,j+1,inn),[-1,0,0],glass?GLASS:CABIN,glass?M.GLASS:M.TRIM)
    }
    // Bottom edge of the door and dark upper window frame rail.
    soup.quad(P(i,0,DOOR_SKIN),P(i+1,0,DOOR_SKIN),P(i+1,0,DOOR_SKIN-THICK),P(i,0,DOOR_SKIN-THICK),[0,-1,0],CABIN,M.TRIM)
    soup.quad(P(i,6,DOOR_SKIN+.004),P(i+1,6,DOOR_SKIN+.004),P(i+1,6,DOOR_SKIN-.016),P(i,6,DOOR_SKIN-.016),[0,1,0],INK,M.TRIM)
  }
  // Front and rear edges: painted jade shut faces on the lower door, dark window frame above the belt.
  for(const [i,dir] of [[0,-1],[secs.length-1,1]] as const) for(let j=0;j<6;j++) {
    const glass = j>=3, inn = glass ? DOOR_SKIN-.016 : DOOR_SKIN-THICK, outO = glass ? DOOR_SKIN+.004 : DOOR_SKIN
    soup.quad(P(i,j,outO),P(i,j+1,outO),P(i,j+1,inn),P(i,j,inn),[0,0,dir],glass?INK:JADE,glass?M.TRIM:M.PAINT)
  }
  const kit = new PartKit()
  kit.push(soup.build(40))
  // 门把手与前门把手完全同高（HANDLE.y = 0.82）、同尺寸、同米白造型，无多余黑底框。
  const hx = sideX(HANDLE.z,HANDLE.y)+DOOR_SKIN-HINGE_X, hz = HANDLE.z-DOOR.z0
  kit.box(.024,.032,.16,hx+.010,HANDLE.y,hz,CREAM,M.PAINT)
  return kit.merge()
}

/** Window-frame top (y) and its x on the body side at z: greenhouse point 6 of the section. */
const windowTop = (z:number) => carSideProfile('sedan',z)[6]
/** Roof edge just inboard of the window frame (section point 7). */
const roofEdge = (z:number) => carSideProfile('sedan',z)[7]

/**
 * Enclosed dark cabin seen through the open rear door (floor, left inner wall, front-right inner wall,
 * front dashboard/firewall, windshield ceiling backing, headliner, B/C jambs, rear bulkhead, grounded
 * front & rear seats) + symmetric warm cream A/C pillar framing + unified cream door handles + black sills.
 */
function cabinGeometry() {
  const soup = new TriSoup(), M = VEHICLE_MAT
  const zFront = -.74, zMid = HOLE.z0+.003, zBack = HOLE.z1-.005
  const zs = [zFront,-.24,zMid,.58,zBack]
  const topY = (z:number)=>Math.min(windowTop(z)[1]-.04,1.36)
  const roofY = (z:number)=>Math.min(roofEdge(z)[1]-.028,1.38)
  // Full enclosed cabin floor (zFront..zBack) so no ground/sky leaks under the front seats.
  soup.quad([-.76,.24,zFront],[.76,.24,zFront],[.76,.24,zBack],[-.76,.24,zBack],[0,1,0],CABIN,M.TRIM)
  // Left full inner wall + continuous headliner from windshield top to C-pillar (seals backface-culled shell).
  for(let i=0;i<zs.length-1;i++) {
    const a = zs[i], b = zs[i+1]
    soup.quad([-.76,.24,a],[-.76,topY(a),a],[-.76,topY(b),b],[-.76,.24,b],[1,0,0],CABIN,M.TRIM)
    soup.quad([-.76,topY(a),a],[.62,roofY(a),a],[.62,roofY(b),b],[-.76,topY(b),b],[0,-1,0],CABIN,M.TRIM)
    const wa:V3 = [windowTop(a)[0]-.012,windowTop(a)[1]-.004,a]
    const wb:V3 = [windowTop(b)[0]-.012,windowTop(b)[1]-.004,b]
    soup.quad([.62,roofY(a),a],wa,wb,[.62,roofY(b),b],[0,-1,0],INK,M.TRIM)
  }
  // Right-front door inner wall (zFront..B-pillar) so looking forward never sees through the right-front skin.
  soup.quad([.76,.24,zFront],[.76,topY(zFront),zFront],[.76,topY(zMid),zMid],[.76,.24,zMid],[-1,0,0],CABIN,M.TRIM)
  // Front firewall / dashboard bulkhead at zFront (closes forward end completely, zero floating left mirror).
  soup.quad([-.76,.24,zFront],[.76,.24,zFront],[.76,topY(zFront),zFront],[-.76,topY(zFront),zFront],[0,0,1],CABIN,M.TRIM)
  // B / C pillar jambs: from the body side inward 7 cm, sill to window frame, facing into the opening.
  for(const [z,dir] of [[HOLE.z0+.001,1],[HOLE.z1-.001,-1]] as const) {
    const sec = [[sideX(z,DOOR.y0),DOOR.y0] as const,...carSideProfile('sedan',z).slice(1,7)]
    for(let j=0;j<sec.length-1;j++) {
      const [x0,y0] = sec[j], [x1,y1] = sec[j+1], color = y0 >= DOOR.y1-.01 ? INK : JAMB
      soup.quad([x0,y0,z],[x1,y1,z],[x1-.07,y1,z],[x0-.07,y0,z],[0,0,dir],color,M.TRIM)
    }
  }
  // Rear parcel-shelf bulkhead closes the cabin behind the C-pillar.
  {
    const z = HOLE.z1-.01
    const sec = [[sideX(z,.24)-.07,.24] as const,...carSideProfile('sedan',z).slice(2,7).map(([x,y])=>[x-.07,y] as const)]
    for(let j=0;j<sec.length-1;j++) soup.quad([-.76,sec[j][1],z],[sec[j][0],sec[j][1],z],[sec[j+1][0],sec[j+1][1],z],[-.76,sec[j+1][1],z],[0,0,-1],CABIN,M.TRIM)
  }
  // Symmetric solid warm CREAM A-pillars & C-pillars (both left & right sides, uniform width, raised +8 mm off glass).
  const addPillarStrip = (zsP:readonly number[], inW:number, dirZ:number) => {
    for(const s of [-1,1] as const) for(let i=0;i<zsP.length-1;i++) {
      const z0 = zsP[i], z1 = zsP[i+1]
      const p0 = carSideProfile('sedan',z0), p1 = carSideProfile('sedan',z1)
      const [x0o,y0o] = p0[6], [x0r,y0r] = p0[7]
      const [x1o,y1o] = p1[6], [x1r,y1r] = p1[7]
      const aO:V3 = [s*(x0o+.008),y0o+.005,z0], aI:V3 = [s*(x0r-inW),y0r+.009,z0]
      const bO:V3 = [s*(x1o+.008),y1o+.005,z1], bI:V3 = [s*(x1r-inW),y1r+.009,z1]
      soup.quad(aO,bO,bI,aI,[s*.45,.7,dirZ*.55],CREAM,M.PAINT)
      // Side edge of the pillar bar so it reads solid from 45° views too.
      const aB:V3 = [s*(x0o-.015),y0o-.02,z0], bB:V3 = [s*(x1o-.015),y1o-.02,z1]
      soup.quad(aB,bB,bO,aO,[s,0,0],CREAM,M.PAINT)
    }
  }
  addPillarStrip([-.84,-.70,-.55,-.25],.095,-1)
  addPillarStrip([.58,.92,1.14],.12,1)

  const kit = new PartKit()
  kit.push(soup.build(35))
  // Sill plate, grounded rear bench (pedestal + cushion + backrest + headrests) & grounded front seats + dashboard.
  kit.box(.10,.03,HOLE.z1-HOLE.z0-.02,.79,.235,(HOLE.z0+HOLE.z1)/2,JAMB,M.METAL)
  kit.box(1.30,.19,.44,0,.335,.63,CABIN,M.TRIM)
  kit.box(1.30,.12,.46,0,.46,.63,SEAT,M.TRIM)
  kit.box(1.30,.50,.10,0,.74,.87,SEAT,M.TRIM,.18)
  kit.box(1.42,.26,.34,0,.76,-.60,CABIN,M.TRIM)
  for(const x of [-.38,.38]) {
    kit.box(.22,.13,.08,x,1.04,.92,SEAT,M.TRIM,.18)
    kit.box(.46,.22,.46,x,.35,-.22,CABIN,M.TRIM)
    kit.box(.46,.10,.46,x,.47,-.22,SEAT,M.TRIM)
    kit.box(.46,.52,.10,x,.70,-.04,SEAT,M.TRIM,.16)
    kit.box(.22,.13,.08,x,1.02,-.01,SEAT,M.TRIM,.16)
  }
  // 统一前后门米白把手（右前、左前、左后均与右后开门把手严格同高 y = 0.82、同尺寸）。
  for(const [s,hz] of [[1,-.12],[-1,-.12],[-1,.55]] as const) {
    kit.box(.024,.032,.16,s*(sideX(hz,HANDLE.y)+.012),HANDLE.y,hz,CREAM,M.PAINT)
  }
  // 补回原版前后轮之间的黑色侧裙护板 + 后挡顶缘高位刹车灯。
  for(const s of [-1,1] as const) kit.box(.05,.075,1.82,s*.855,.215,-.02,INK,M.TRIM)
  kit.box(.42,.032,.03,0,1.385,.63,HIGH_STOP,M.LAMP)
  return kit.merge()
}

/**
 * Collapses the body shell's own right-rear door to zero area: every triangle with all three corners on the
 * right side inside the B–C pillars, from the sill up to the window frame (paint, belt chrome, the rear side
 * window glass and the original handle). The opening door supplies all of it when closed.
 */
function hideShellDoor(geometry:T.BufferGeometry) {
  const pos = geometry.attributes.position as T.BufferAttribute
  const mats = geometry.attributes.aMat as T.BufferAttribute | undefined
  const inside = (i:number) => {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i)
    return x>.5 && z>=HOLE.z0-.005 && z<=HOLE.z1+.005 && y>=HOLE.ySill && y<=windowTop(z)[1]+1e-3
  }
  for(let f=0;f<pos.count;f+=3) {
    const ax = Math.abs((pos.getX(f)+pos.getX(f+1)+pos.getX(f+2))/3)
    const ay = (pos.getY(f)+pos.getY(f+1)+pos.getY(f+2))/3
    const az = (pos.getZ(f)+pos.getZ(f+1)+pos.getZ(f+2))/3
    const origHandle = mats && Math.round(mats.getX(f))===VEHICLE_MAT.METAL && ax>.85 && ay>.74 && ay<.82 && az>-.24 && az<.68
    if(!origHandle && (!inside(f) || !inside(f+1) || !inside(f+2))) continue
    const x = pos.getX(f), y = pos.getY(f), z = pos.getZ(f)
    for(let i=f;i<f+3;i++) pos.setXYZ(i,x,y,z)
  }
  pos.needsUpdate = true
  geometry.computeBoundingSphere()
}

export function createTaxiModel() {
  const rig = createDynamicCar(0), own:{dispose():void}[] = []
  rig.root.scale.setScalar(TAXI_SCALE)
  const keep = <V extends {dispose():void}>(v:V)=>{own.push(v); return v}
  const body = rig.suspensionPivot.children[0] as T.Mesh
  const colors = body.geometry.attributes.color, at = body.geometry.attributes.position
  const mats = body.geometry.attributes.aMat as T.BufferAttribute | undefined
  // 恢复原版龟龟打车双拼：从前挡根部到后挡根部的整条 A 柱、车顶与宽大 C 柱连续涂暖米白（B 柱与窗下饰条保持深色），
  // 车身主体（引擎盖/车门/后备箱）为清亮青玉绿，仅最底门槛窄边深青玉。
  const base = new T.Color(WALK_SEDAN_PAINTS[0]), shade = base.clone().multiplyScalar(.88), jade = new T.Color(JADE), dark = new T.Color(JADE_DARK), cream = new T.Color(CREAM), inkCol = new T.Color(INK)
  const same = (i:number,c:T.Color)=>Math.abs(colors.getX(i)-c.r)+Math.abs(colors.getY(i)-c.g)+Math.abs(colors.getZ(i)-c.b)<.03
  for(let f=0;f<at.count;f+=3) {
    const x = (at.getX(f)+at.getX(f+1)+at.getX(f+2))/3
    const y = (at.getY(f)+at.getY(f+1)+at.getY(f+2))/3
    const z = (at.getZ(f)+at.getZ(f+1)+at.getZ(f+2))/3
    const aPillar = y>.87 && z>=-.86 && z<=-.24
    const cPillar = y>.93 && z>=.58 && z<=1.16
    const beltTrim = Math.abs(x)>.82 && y>.86 && y<.96 && z>-.58 && z<.95
    for(let i=f;i<f+3;i++) {
      const m = mats ? Math.round(mats.getX(i)) : -1
      const next = mats
        ? (beltTrim && m===VEHICLE_MAT.METAL ? inkCol
          : aPillar && (m===VEHICLE_MAT.TRIM || m===VEHICLE_MAT.PAINT) ? cream
          : cPillar && m===VEHICLE_MAT.PAINT ? cream
          : m===VEHICLE_MAT.PAINT ? (y>1.02?cream:y<.24?dark:jade)
          : null)
        : same(i,base)?(y>1.02?cream:jade):same(i,shade)?dark:null
      if(next) colors.setXYZ(i,next.r,next.g,next.b)
    }
  }
  colors.needsUpdate = true
  hideShellDoor(body.geometry)

  // 龟龟打车专用温润哑光低多边形车漆（保留原版干脆利落的低模切面与纯正青玉/暖米白本色），
  // 同时把四轮刹车卡钳恢复为原版醒目红色。
  const bodyMat = keep(new T.MeshStandardMaterial({vertexColors:true,flatShading:true,roughness:.78,metalness:.04}))
  body.material = bodyMat
  const redCaliper = keep(new T.MeshStandardMaterial({color:HIGH_STOP,flatShading:true,roughness:.45,metalness:.2}))
  rig.root.traverse(o => {
    if(o instanceof T.Mesh && o.geometry.attributes.position?.count===36 && o!==body) o.material = redCaliper
  })

  const cabin = new T.Group(); cabin.position.copy(body.position); rig.suspensionPivot.add(cabin)
  const lamp = keep(new T.MeshStandardMaterial({vertexColors:true,flatShading:true,roughness:.76,emissive:0x364426,emissiveIntensity:.48}))
  // 车顶小龟微前移至 z = 0.08、y = 1.47，底座与后蹼完整稳坐于米白车顶之内、不后探悬空。
  const mascot = new T.Mesh(keep(turtle()),lamp); mascot.scale.setScalar(1.2); mascot.position.set(0,1.47,.08); cabin.add(mascot)

  const interior = new T.Mesh(keep(cabinGeometry()),bodyMat)
  const door = new T.Group(); door.position.set(HINGE_X,0,DOOR.z0)
  door.add(new T.Mesh(keep(doorGeometry()),bodyMat))
  // 门把手位置：人拉门、关门时手伸到这里
  const grip = new T.Object3D()
  grip.position.set(sideX(HANDLE.z,HANDLE.y)+DOOR_SKIN+.02-HINGE_X,HANDLE.y,HANDLE.z-DOOR.z0)
  door.add(grip)
  cabin.add(interior,door)

  // 前门朱印单字「龟」（0.34 × 0.34，位于前门中部 y = 0.61, z = -0.34，距门把手留白充裕）。
  const map = keep(sealMark())
  const ink = keep(new T.MeshStandardMaterial({map,emissive:0xffffff,emissiveMap:map,emissiveIntensity:.24,transparent:true,depthWrite:false,polygonOffset:true,polygonOffsetFactor:-2}))
  const plate = keep(new T.PlaneGeometry(.34,.34))
  for(const s of [-1,1]) {
    const text = new T.Mesh(plate,ink); text.position.set(s*(sideX(-.34,.61)+.012),.61,-.34); text.rotation.y = s*Math.PI/2; cabin.add(text)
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
