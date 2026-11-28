import * as THREE from 'three'
import {drone, type DroneId, type DroneSpec} from './specs'

// IDOK-215: procedural fleet, in the same spirit as web/src/gear/models.ts — build a believable
// silhouette now, and swap in sg claude's glTF (`./models/drones/<id>.glb`) when it lands.
// IDOK-6xx: 细节升级 —— 用户反馈「不够细节」。程序化模型是 glTF 的兜底，所以按真机结构补细节：
// 桨叶扭转、涵道剖面、碳板夹臂、镜头组、货箱绑带、卷扬机……单机三角面仍压在 2 万以内，
// 材质继续走 mat()/glow() 缓存（disposeDrone 只回收 geometry）。
const ROOT = './models/drones/'
const UP = new THREE.Vector3(0,1,0)
const cache = new Map<string,THREE.MeshStandardMaterial>()

function mat(color:string, rough = .55, metal = .25) {
  const key = `${color}|${rough}|${metal}`
  const hit = cache.get(key)
  if (hit) return hit
  const made = new THREE.MeshStandardMaterial({color,roughness:rough,metalness:metal})
  cache.set(key,made)
  return made
}
function glow(color:string) {
  const key = `glow|${color}`
  const hit = cache.get(key)
  if (hit) return hit
  const made = new THREE.MeshStandardMaterial({color,emissive:color,emissiveIntensity:1.4,roughness:.4,metalness:0})
  cache.set(key,made)
  return made
}

function box(w:number,h:number,d:number,material:THREE.Material,round = .012) {
  const shape = new THREE.BoxGeometry(w,h,d,1,1,1)
  if (round > 0) {
    const pos = shape.attributes.position as THREE.BufferAttribute
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i)
      // Pull the corners in a hair so the body does not read as a raw cube.
      pos.setXYZ(i, x * (1 - round), y * (1 - round * .6), z * (1 - round))
    }
    shape.computeVertexNormals()
  }
  return new THREE.Mesh(shape, material)
}
function cyl(rt:number,rb:number,h:number,seg:number,material:THREE.Material) {
  return new THREE.Mesh(new THREE.CylinderGeometry(rt,rb,h,seg),material)
}
function sphere(r:number,material:THREE.Material,seg = 16) {
  return new THREE.Mesh(new THREE.SphereGeometry(r,seg,Math.max(8,seg/2)),material)
}
/** 任意两点之间的圆杆：机臂、斜撑、绑线、钢丝都走它。 */
function tube(from:THREE.Vector3, to:THREE.Vector3, r:number, seg:number, material:THREE.Material) {
  const dir = to.clone().sub(from)
  const len = dir.length()
  const made = new THREE.Mesh(new THREE.CylinderGeometry(r,r,Math.max(len,.001),seg),material)
  made.position.copy(from).add(to).multiplyScalar(.5)
  if (len > 1e-5) made.quaternion.setFromUnitVectors(UP,dir.normalize())
  return made
}
/** 水平方向的扁梁（XZ 平面内），用于机臂夹板。 */
function strand(from:THREE.Vector3, to:THREE.Vector3, w:number, h:number, material:THREE.Material) {
  const dx = to.x - from.x, dz = to.z - from.z
  const len = Math.hypot(dx,dz)
  const made = new THREE.Mesh(new THREE.BoxGeometry(Math.max(len,.001),h,w),material)
  made.position.set((from.x + to.x) * .5,(from.y + to.y) * .5,(from.z + to.z) * .5)
  made.rotation.y = Math.atan2(-dz,dx)
  return made
}
/** 平放的窄圆环（默认躺回 XZ 平面），做外沿色环、灯圈、法兰。 */
function hoop(radius:number, thick:number, seg:number, radial:number, material:THREE.Material) {
  const made = new THREE.Mesh(new THREE.TorusGeometry(radius,thick,radial,seg),material)
  made.rotation.x = Math.PI / 2
  return made
}
/**
 * 涵道环：一圈旋转体，横截面是个闭合的“方圆角”环 —— 一次成型就有内壁、外壁和上下唇口，
 * 比单根 torus 更像真机的注塑鸭翼。剖面按「内壁向下、底面外扩、外壁向上、顶面收口」走，
 * 这样旋转出来的法线才朝外。
 */
function duct(inner:number, outer:number, height:number, seg:number, material:THREE.Material) {
  const h = height * .5
  const profile = [
    new THREE.Vector2(inner, h * .92),
    new THREE.Vector2(inner * 1.004, h * .34),
    new THREE.Vector2(inner, -h * .52),
    new THREE.Vector2(inner * 1.02, -h * .92),
    new THREE.Vector2(outer * .982, -h),
    new THREE.Vector2(outer, -h * .55),
    new THREE.Vector2(outer, h * .46),
    new THREE.Vector2(outer * .972, h * .95),
    new THREE.Vector2(inner * 1.06, h),
    new THREE.Vector2(inner, h * .92),
  ]
  return new THREE.Mesh(new THREE.LatheGeometry(profile,seg),material)
}
type LoftSection = {z:number; w:number; h:number; y?:number; n?:number}
/**
 * 机身放样：沿 −Z 依次给若干圆角矩形截面，中间自动接面、两端封口。
 * n 越大截面越方（2 = 椭圆，3~3.4 = 圆角机身，5 = 接近方盒）。
 */
function loft(sections:LoftSection[], steps:number, material:THREE.Material) {
  const verts:number[] = []
  const index:number[] = []
  const ring = Math.max(4,steps)
  // 截面一律按「机尾 → 机头」（z 递减）处理，否则绕序会反、法线朝内。
  const ordered = sections[sections.length - 1].z > sections[0].z ? [...sections].reverse() : sections
  for (const s of ordered) {
    const e = 2 / (s.n ?? 3)
    for (let i = 0; i < ring; i++) {
      const a = (i / ring) * Math.PI * 2
      const c = Math.cos(a), sn = Math.sin(a)
      const x = Math.sign(c) * Math.abs(c) ** e * s.w * .5
      const y = Math.sign(sn) * Math.abs(sn) ** e * s.h * .5 + (s.y ?? 0)
      verts.push(x,y,s.z)
    }
  }
  for (let r = 0; r < ordered.length - 1; r++) {
    for (let i = 0; i < ring; i++) {
      const a = r * ring + i
      const b = r * ring + (i + 1) % ring
      const c = (r + 1) * ring + i
      const d = (r + 1) * ring + (i + 1) % ring
      index.push(a,c,b, b,c,d)
    }
  }
  // 前后封口：加一个中心点拉扇面，免得从正前方看到机身是空心的。
  const capRing = (row:number, flip:boolean) => {
    const s = ordered[row]
    const base = verts.length / 3
    verts.push(0,s.y ?? 0,s.z)
    for (let i = 0; i < ring; i++) {
      const a = row * ring + i
      const b = row * ring + (i + 1) % ring
      if (flip) index.push(base,b,a)
      else index.push(base,a,b)
    }
  }
  capRing(0,true)
  capRing(ordered.length - 1,false)
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(verts,3))
  geo.setIndex(index)
  geo.computeVertexNormals()
  return new THREE.Mesh(geo,material)
}

/**
 * 一片桨叶：沿 +X 展向取 4 个站位，每个站位的弦长、厚度、扭转角都不同 ——
 * 根部大桨距、桨尖几乎放平并收窄，这就是真桨看起来「薄而有咬角」的原因。
 */
function twistedBlade(radius:number, chord:number, thick:number, material:THREE.Material, dir:number) {
  const stations:Array<[number,number,number]> = [
    [.10, .34 * dir, .58],
    [.46, .22 * dir, .86],
    [.78, .10 * dir, .68],
    [1.0, -.04 * dir, .30],
  ]
  // 六点剖面（上/下翼面各三点），厚度沿展向收薄。
  const section:Array<[number,number]> = [[0,-.5],[.5,-.22],[.5,.22],[0,.5],[-.5,.22],[-.5,-.22]]
  const verts:number[] = []
  const index:number[] = []
  // 反向桨距只是转动截面（保向变换），绕序不用动，否则法线会翻到内侧。
  const tri = (a:number,b:number,c:number) => { index.push(a,b,c) }
  for (const [t,pitch,scale] of stations) {
    const x = radius * t
    const c = chord * scale
    const th = thick * (.55 + scale * .45)
    const cos = Math.cos(pitch), sin = Math.sin(pitch)
    for (const [ny,nz] of section) {
      const y0 = ny * th, z0 = nz * c
      verts.push(x, y0 * cos - z0 * sin, y0 * sin + z0 * cos)
    }
  }
  for (let r = 0; r < stations.length - 1; r++) {
    for (let i = 0; i < section.length; i++) {
      const a = r * section.length + i
      const b = r * section.length + (i + 1) % section.length
      const c = (r + 1) * section.length + i
      const d = (r + 1) * section.length + (i + 1) % section.length
      tri(a,b,c)
      tri(b,d,c)
    }
  }
  // 桨尖封口（根部被桨毂挡住，可不封）
  const tip = verts.length / 3
  const last = (stations.length - 1) * section.length
  verts.push(radius,0,0)
  for (let i = 0; i < section.length; i++) tri(tip,last + (i + 1) % section.length,last + i)
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(verts,3))
  geo.setIndex(index)
  geo.computeVertexNormals()
  return new THREE.Mesh(geo,material)
}

/**
 * 螺旋桨：桨毂在原点（`spinProps` 绕自身 +Y 转），桨叶挂在下面的子 Group 上。
 * 返回的 Group 轴心必须留空，否则桨会绕着偏移点甩出去。
 */
function propeller(radius:number, opts:{
  chord:number; thick:number; hubR:number; blades?:number; dir?:number
  material:THREE.Material; hubMaterial:THREE.Material; nutMaterial:THREE.Material
}) {
  const group = new THREE.Group()
  const hub = cyl(opts.hubR,opts.hubR * 1.06,opts.hubR * .9,12,opts.hubMaterial)
  group.add(hub)
  const nut = cyl(opts.hubR * .44,opts.hubR * .44,opts.hubR * .34,6,opts.nutMaterial)
  nut.position.y = opts.hubR * .52
  group.add(nut)
  const blades = opts.blades ?? 2
  for (let i = 0; i < blades; i++) {
    const arm = new THREE.Group()
    arm.rotation.y = (i * Math.PI * 2) / blades
    arm.add(twistedBlade(radius,opts.chord,opts.thick,opts.material,(opts.dir ?? 1) * (i % 2 ? -1 : 1)))
    group.add(arm)
  }
  return group
}

export interface DroneMesh {
  root:THREE.Group
  props:THREE.Object3D[]
  gimbal:THREE.Object3D
  lens:THREE.Object3D
  lights:THREE.Object3D[]
  gear?:THREE.Object3D
}

/**
 * 云台相机：减振顶板 + 两侧支臂 + 镜头组。镜头由外圈金属环、内圈遮光筒、玻璃和一圈
 * 发光小环叠出来，近看能分出层次；`gimbal` / `lens` 两个节点名是运行时契约。
 */
function gimbalBlock(spec:DroneSpec, size:{w:number,h:number,d:number}, lenses:number, opts:{hood?:boolean} = {}) {
  const shell = mat(spec.color.shell,.45,.3)
  const dark = mat(spec.color.dark,.6,.38)
  const metal = mat(spec.color.metal,.28,.9)
  const glass = mat('#14202c',.08,.86)
  const lamp = glow(spec.color.accent)

  const gimbal = new THREE.Group()
  gimbal.name = 'gimbal'
  // 减振板 + 四点橡胶球
  const mount = box(size.w * .8,.012,size.d * .62,dark,.1)
  mount.position.y = size.h * .12
  gimbal.add(mount)
  for (const sx of [-1,1]) {
    for (const sz of [-1,1]) {
      const damper = sphere(size.w * .07,dark,8)
      damper.position.set(sx * size.w * .32,size.h * .12,sz * size.d * .22)
      gimbal.add(damper)
    }
  }
  // 两侧支臂（Y 形叉臂），比原来一根立柱更像真云台
  const yoke = new THREE.Group()
  gimbal.add(yoke)
  for (const sx of [-1,1]) {
    const arm = box(.014,size.h * .82,.026,metal,0)
    arm.position.set(sx * size.w * .56,-size.h * .3,0)
    yoke.add(arm)
    const cap = cyl(.009,.009,.006,10,metal)
    cap.rotation.z = Math.PI / 2
    cap.position.set(sx * size.w * .56,-size.h * .66,0)
    yoke.add(cap)
  }
  const head = new THREE.Group()
  head.position.y = -size.h * .7
  yoke.add(head)
  // 相机壳体 + 顶部散热片 + 侧面色条
  const barrel = box(size.w,size.h,size.d,dark,.08)
  head.add(barrel)
  for (let i = 0; i < 3; i++) {
    const fin = box(size.w * .82,.004,size.d * .1,metal,0)
    fin.position.set(0,size.h * .5,-size.d * .18 + i * size.d * .16)
    head.add(fin)
  }
  const stripe = box(size.w * 1.02,.006,size.d * .62,shell,0)
  stripe.position.y = size.h * .42
  head.add(stripe)

  const lens = new THREE.Group()
  lens.name = 'lens'
  lens.position.z = -size.d * .5
  head.add(lens)
  for (let i = 0; i < lenses; i++) {
    const spread = lenses > 1 ? .3 : 0
    const ox = (i - (lenses - 1) / 2) * size.w * spread
    const oy = lenses > 1 ? 0 : -size.h * .06
    const rOuter = size.h * (lenses > 1 ? .27 : .40)
    const rInner = rOuter * .74
    // 金属镜圈 → 遮光筒 → 玻璃 → 发光内环，四层叠出景深
    const collar = cyl(rOuter,rOuter * 1.06,size.d * .16,20,metal)
    collar.rotation.x = Math.PI / 2
    collar.position.set(ox,oy,-size.d * .04)
    lens.add(collar)
    const barrelLip = cyl(rOuter * .92,rOuter * .98,size.d * .08,20,dark)
    barrelLip.rotation.x = Math.PI / 2
    barrelLip.position.set(ox,oy,-size.d * .14)
    lens.add(barrelLip)
    const pupil = cyl(rInner,rInner,size.d * .05,20,glass)
    pupil.rotation.x = Math.PI / 2
    pupil.position.set(ox,oy,-size.d * .19)
    lens.add(pupil)
    const iris = new THREE.Mesh(new THREE.TorusGeometry(rInner * .82,rOuter * .05,6,18),lamp)
    iris.position.set(ox,oy,-size.d * .185)
    lens.add(iris)
  }
  if (opts.hood) {
    // 半圆遮光罩：一段开口向下的半圆柱壳，扣在镜头上方
    const rHood = size.h * .52
    const hoodGeo = new THREE.CylinderGeometry(rHood,rHood,size.d * .44,16,1,true,Math.PI * .45,Math.PI * 1.1)
    const hood = new THREE.Mesh(hoodGeo,dark)
    hood.rotation.x = Math.PI / 2
    hood.position.set(0,size.h * .06,-size.d * .24)
    head.add(hood)
    const visor = box(size.w * 1.04,.004,size.d * .2,dark,0)
    visor.position.set(0,size.h * .52,-size.d * .3)
    head.add(visor)
  }
  return {gimbal, lens}
}

// ---------------------------------------------------------------- FPV 穿越机

// IDOK-458: the FPV breakaway — four ducted props on a wide X frame, nose camera pod tilted up so the
// pilot sees the props in frame at 270 km/h. The ducts are what make it read as a 穿越机 and not a Mini.
// IDOK-6xx: 涵道做成真实剖面（内外壁 + 唇口），桨叶带扭转角和桨尖收窄，机臂改上下碳板夹心，
// 镜头组按「金属圈 + 遮光筒 + 玻璃 + 发光内环」叠，再把天线、排线、散热槽、脚垫补齐。
function buildFpv(spec:DroneSpec):DroneMesh {
  const W = .115, H = .048, D = .17, REACH = .245
  const shell = mat(spec.color.shell,.4,.22)
  const dark = mat(spec.color.dark,.66,.32)
  const accent = mat(spec.color.accent,.42,.35)
  const metal = mat(spec.color.metal,.3,.9)
  const carbon = mat('#101215',.5,.42)
  const glass = mat('#26406b',.09,.95)
  const rotor = mat('#191c20',.62,.14)

  const root = new THREE.Group()
  const body = new THREE.Group()
  root.add(body)

  // --- 机身：一体式锥形壳（尾部略宽、机头压低），顶盖 + 电池卡扣 + 正面铭牌
  const hull = loft([
    {z:.085,w:.046,h:.026,y:.004,n:2.4},
    {z:.070,w:.084,h:.040,y:.008,n:3.0},
    {z:.030,w:.108,h:.047,y:.008,n:3.4},
    {z:-.020,w:.104,h:.048,y:.006,n:3.4},
    {z:-.058,w:.082,h:.040,y:.002,n:3.0},
    {z:-.085,w:.048,h:.026,y:-.002,n:2.4},
  ],22,shell)
  body.add(hull)
  const hatch = box(W * .62,.010,D * .42,dark,.14)
  hatch.position.set(0,H * .62,.014)
  body.add(hatch)
  const catchLatch = box(W * .22,.005,.008,accent,0)
  catchLatch.position.set(0,H * .78,.044)
  body.add(catchLatch)
  const nameplate = box(W * .30,.002,.016,metal,0)
  nameplate.position.set(0,H * .60,-.058)
  body.add(nameplate)
  // 底部碳板 + 一圈略亮的金属压边
  const belly = box(W * .90,.006,D * .88,carbon,0)
  belly.position.y = -H * .5
  body.add(belly)
  const bellyRim = box(W * .94,.0018,D * .92,metal,0)
  bellyRim.position.y = -H * .56
  body.add(bellyRim)
  // 侧面散热槽：一排竖条，靠近最宽处才不会浮在壳体外面
  for (const sx of [-1,1]) {
    for (let i = 0; i < 5; i++) {
      const slot = box(.004,H * .3,.009,dark,0)
      slot.position.set(sx * W * .485,H * .1,-.018 + i * .013)
      body.add(slot)
    }
  }

  // --- 四角机臂：上下两片碳板夹一层垫块，根部有加强座，中段套热缩管 + 两圈绑线
  const corners:Array<[number,number]> = [[1,1],[1,-1],[-1,1],[-1,-1]]
  const props:THREE.Object3D[] = []
  const ductInner = .076, ductOuter = .099, ductH = .042
  const propR = .072
  for (let i = 0; i < corners.length; i++) {
    const [sx,sz] = corners[i]
    const hub = new THREE.Vector3(sx * .152,.004,sz * .125)
    const shoulder = new THREE.Vector3(sx * W * .36,.002,sz * D * .28)
    // 根部加强座
    const boss = box(.022,.016,.024,carbon,.05)
    boss.position.copy(shoulder)
    body.add(boss)
    for (const dy of [.0055,-.0055]) {
      const plateTop = strand(shoulder.clone().setY(dy),hub.clone().setY(dy),.028,.0035,carbon)
      body.add(plateTop)
    }
    const spacer = box(.020,.010,.024,metal,0)
    spacer.position.lerpVectors(shoulder,hub,.18)
    body.add(spacer)
    // 热缩管 + 两圈绑线
    const sleeve = tube(shoulder.clone().lerp(hub,.52).setY(0),shoulder.clone().lerp(hub,.66).setY(0),.011,10,dark)
    body.add(sleeve)
    for (const t of [.42,.74]) {
      const tie = tube(shoulder.clone().lerp(hub,t).setY(0),shoulder.clone().lerp(hub,t + .035).setY(0),.0125,8,dark)
      body.add(tie)
    }
    // 电机：外转子的钟形壳 + 顶盖
    const motor = cyl(.019,.021,.014,16,metal)
    motor.position.copy(hub).setY(hub.y + .004)
    body.add(motor)
    const bell = cyl(.014,.014,.006,12,dark)
    bell.position.copy(hub).setY(hub.y + .014)
    body.add(bell)
    // 涵道环：深色剖面环 + 外沿一圈窄色环 + 三根支撑辐条
    const shroud = duct(ductInner,ductOuter,ductH,28,dark)
    shroud.position.copy(hub)
    body.add(shroud)
    const lip = hoop(ductOuter * 1.008,.0028,28,6,accent)
    lip.position.copy(hub).setY(hub.y + ductH * .46)
    body.add(lip)
    for (const deg of [90,210,330]) {
      const a = THREE.MathUtils.degToRad(deg)
      const outer = new THREE.Vector3(hub.x + Math.cos(a) * ductInner * 1.01,hub.y + .006,hub.z + Math.sin(a) * ductInner * 1.01)
      const inner = new THREE.Vector3(hub.x + Math.cos(a) * .030,hub.y + .010,hub.z + Math.sin(a) * .030)
      body.add(tube(inner,outer,.0035,6,dark))
    }
    // 螺旋桨：桨毂中心落在涵道轴心上，桨叶在环内扫
    const prop = propeller(propR,{
      chord:.026,thick:.0032,hubR:.011,material:rotor,hubMaterial:dark,nutMaterial:metal,dir:i % 2 ? -1 : 1,
    })
    prop.position.copy(hub).setY(hub.y + .012)
    prop.name = `prop_${i + 1}`
    body.add(prop)
    props.push(prop)
    // 涵道下方的航行灯：前红后绿（真机惯例）
    const nav = sphere(.0055,glow(sz < 0 ? '#e0553f' : '#35c26a'),10)
    nav.position.copy(hub).setY(hub.y - ductH * .62).setX(hub.x * .78).setZ(hub.z * .72)
    body.add(nav)
  }

  // --- 机头相机舱：斜置镜头组 + 排线，云台相机单独挂在机腹
  const pod = new THREE.Group()
  pod.position.set(0,H * .58,-.092)
  pod.rotation.x = -.32
  body.add(pod)
  pod.add(box(.050,.034,.058,dark,.1))
  const podFace = box(.044,.026,.004,metal,0)
  podFace.position.z = -.030
  pod.add(podFace)
  const barrel = cyl(.020,.020,.010,20,metal)
  barrel.rotation.x = Math.PI / 2
  barrel.position.z = -.036
  pod.add(barrel)
  const collar = cyl(.0165,.0175,.008,20,dark)
  collar.rotation.x = Math.PI / 2
  collar.position.z = -.044
  pod.add(collar)
  const glassFace = cyl(.0135,.0135,.003,20,glass)
  glassFace.rotation.x = Math.PI / 2
  glassFace.position.z = -.049
  pod.add(glassFace)
  const iris = new THREE.Mesh(new THREE.TorusGeometry(.0115,.0012,6,20),glow(spec.color.accent))
  iris.position.z = -.0485
  pod.add(iris)
  // 排线：两段细长方体，从相机舱折回机身
  const flex = mat('#9a6a30',.55,.35)
  const fpcA = box(.014,.0016,.030,flex,0)
  fpcA.position.set(0,.014,-.058)
  fpcA.rotation.x = -.62
  body.add(fpcA)
  const fpcB = box(.012,.0016,.020,flex,0)
  fpcB.position.set(0,.004,-.042)
  fpcB.rotation.x = -.18
  body.add(fpcB)

  const {gimbal,lens} = gimbalBlock(spec,{w:.044,h:.036,d:.044},1)
  gimbal.position.set(0,-H * .72,-.080)
  body.add(gimbal)

  // --- 顶部：两根后掠天线 + 图传天线座 + 电源插头，尾部一颗频闪
  for (const sx of [-1,1]) {
    const base = new THREE.Vector3(sx * .016,H * .58,.048)
    const tip = new THREE.Vector3(sx * .026,H * 1.5,.080)
    body.add(tube(base,tip,.0028,8,dark))
    const knob = sphere(.005,dark,10)
    knob.position.copy(tip)
    body.add(knob)
  }
  const vtxSeat = box(.020,.010,.016,dark,.1)
  vtxSeat.position.set(0,H * .62,.056)
  body.add(vtxSeat)
  const vtx = box(.012,.002,.024,accent,0)
  vtx.position.set(0,H * .70,.062)
  vtx.rotation.x = .25
  body.add(vtx)
  const plug = cyl(.006,.006,.009,10,metal)
  plug.position.set(.026,H * .60,.044)
  body.add(plug)
  body.add(tube(new THREE.Vector3(.026,H * .60,.044),new THREE.Vector3(.040,H * .34,.020),.0022,6,dark))
  const strobe = sphere(.0035,glow('#f2f6ff'),8)
  strobe.position.set(0,H * .34,.086)
  body.add(strobe)

  // --- 起落架：两条贴地滑橇 + 两片脚垫（穿越机就落在涵道和滑橇上）
  const gear = new THREE.Group()
  gear.name = 'gear'
  for (const sx of [-1,1]) {
    const rail = box(.20,.007,.013,metal,0)
    rail.position.set(sx * .070,-H * 1.02,.006)
    gear.add(rail)
    for (const sz of [-1,1]) {
      const strut = tube(
        new THREE.Vector3(sx * .058,-H * .56,sz * .034),
        new THREE.Vector3(sx * .070,-H * 1.0,sz * .048),.0035,8,dark)
      gear.add(strut)
    }
  }
  for (const sx of [-1,1]) {
    const pad = box(.048,.005,.030,carbon,.06)
    pad.position.set(sx * .040,-H * 1.25,-.004)
    gear.add(pad)
  }
  body.add(gear)

  // 机腹绿色电源灯 + 尾部红色 LED
  const light = sphere(.006,glow('#35c26a'),10)
  light.position.set(0,-H * .72,.072)
  body.add(light)
  const tailLamp = sphere(.0045,glow('#e0553f'),8)
  tailLamp.position.set(0,H * .42,.080)
  body.add(tailLamp)

  return {root,props,gimbal,lens,lights:[light,tailLamp,strobe],gear}
}

// ---------------------------------------------------------------- FlyCart 200

// IDOK-6xx: 八轴重载机。四根对角机臂 + 上下同轴电机（prop_1..4 在上、prop_5..8 在下），
// 和 glTF 的节点命名保持一致；机身三段式（上壳 / 中段格栅 / 底部承力板），
// 货箱带绑带和金属包角，卷扬机露出滚筒、法兰、钢丝和挂钩，起落架补横撑与斜撑。
function buildFlyCart(spec:DroneSpec):DroneMesh {
  const W = .62, H = .24, D = .90, REACH = 1.30
  const HUB = REACH * .86 * Math.SQRT1_2
  const shell = mat(spec.color.shell,.45,.24)
  const dark = mat(spec.color.dark,.7,.3)
  const accent = mat(spec.color.accent,.45,.35)
  const metal = mat(spec.color.metal,.3,.88)
  const carbon = mat('#191c1a',.5,.4)
  const glass = mat('#182630',.1,.85)
  const rotor = mat('#16181b',.6,.15)

  const root = new THREE.Group()
  const body = new THREE.Group()
  root.add(body)

  // --- 机身：放样出来的胖机身（机头略低），上壳 + 中段格栅 + 底部承力板
  const hull = loft([
    {z:.45,w:.34,h:.150,y:.010,n:2.6},
    {z:.38,w:.50,h:.200,y:.012,n:3.2},
    {z:.18,w:.60,h:.235,y:.010,n:3.6},
    {z:-.10,w:.62,h:.240,y:.006,n:3.6},
    {z:-.34,w:.54,h:.210,y:-.004,n:3.2},
    {z:-.45,w:.34,h:.150,y:-.020,n:2.6},
  ],24,shell)
  body.add(hull)
  // 上壳（电池舱盖）+ 两侧橙色腰线
  const deck = box(W * .52,.024,D * .40,dark,.12)
  deck.position.set(0,H * .56,.02)
  body.add(deck)
  for (const sx of [-1,1]) {
    const line = box(.008,.026,D * .82,accent,0)
    line.position.set(sx * W * .494,H * .16,-.01)
    body.add(line)
    // 中段格栅：一圈小竖条散热孔
    for (let i = 0; i < 12; i++) {
      const slot = box(.005,.052,.012,dark,0)
      slot.position.set(sx * W * .496,-H * .04,-.254 + i * .046)
      body.add(slot)
    }
  }
  // 底部承力板 + 两条纵向加强筋
  const keel = box(W * .86,.020,D * .84,carbon,.02)
  keel.position.y = -H * .5
  body.add(keel)
  for (const sx of [-1,1]) {
    const rib = box(.024,.014,D * .74,metal,0)
    rib.position.set(sx * W * .24,-H * .58,0)
    body.add(rib)
  }
  // 电池包：两块 DB2000，带橙色提手
  for (const sx of [-1,1]) {
    const pack = box(.22,.10,.32,dark,.1)
    pack.position.set(sx * .132,H * .70,.04)
    body.add(pack)
    const bar = tube(new THREE.Vector3(sx * .132,H * .84,.14),new THREE.Vector3(sx * .132,H * .84,-.08),.010,8,accent)
    body.add(bar)
    for (const sz of [-.08,.14]) {
      body.add(tube(new THREE.Vector3(sx * .132,H * .76,sz),new THREE.Vector3(sx * .132,H * .84,sz),.010,8,accent))
    }
  }
  // 机头毫米波雷达 + 尾部雷达 + 前视双摄 + 腹部下视
  const noseRadar = box(.20,.07,.02,glass,.06)
  noseRadar.position.set(0,.0,-.448)
  body.add(noseRadar)
  const tailRadar = box(.16,.055,.02,glass,.06)
  tailRadar.position.set(0,.03,.448)
  body.add(tailRadar)
  for (const sx of [-1,1]) {
    const eye = cyl(.020,.022,.006,14,glass)
    eye.rotation.x = Math.PI / 2
    eye.position.set(sx * .17,.075,-.44)
    body.add(eye)
    const bellyEye = cyl(.016,.018,.005,12,glass)
    bellyEye.position.set(sx * .10,-H * .56,-.10)
    body.add(bellyEye)
  }
  // GPS 蘑菇：圆盘 + 短杆
  const gpsRod = cyl(.012,.014,.070,10,metal)
  gpsRod.position.set(0,H * .84,.30)
  body.add(gpsRod)
  const gpsDisc = cyl(.062,.070,.020,18,dark)
  gpsDisc.position.set(0,H * .92,.30)
  body.add(gpsDisc)
  const gpsTop = cyl(.050,.056,.008,18,shell)
  gpsTop.position.set(0,H * .96,.30)
  body.add(gpsTop)

  // --- 四根对角机臂 + 上下同轴电机（8 桨）
  const corners:Array<[number,number]> = [[1,1],[1,-1],[-1,1],[-1,-1]]
  const props:THREE.Object3D[] = []
  const hubY = .10, propR = .55, motorY = .17
  for (let i = 0; i < corners.length; i++) {
    const [sx,sz] = corners[i]
    const hub = new THREE.Vector3(sx * HUB,0,sz * HUB)
    hub.y = hubY
    const rootMount = new THREE.Vector3(sx * .28,.02,sz * .30)
    const armEnd = new THREE.Vector3(sx * HUB * .93,hubY - .02,sz * HUB * .93)
    // 机身侧面加强座 + 折叠关节 + 粗碳臂
    const boss = box(.12,.10,.12,dark,.06)
    boss.position.copy(rootMount)
    body.add(boss)
    const bolt = cyl(.026,.026,.012,10,accent)
    bolt.rotation.z = Math.PI / 2
    bolt.position.set(rootMount.x + sx * .062,rootMount.y + .02,rootMount.z)
    body.add(bolt)
    body.add(tube(rootMount,armEnd,.045,12,carbon))
    const jointAt = rootMount.clone().lerp(armEnd,.52)
    const joint = cyl(.056,.056,.06,12,dark)
    joint.quaternion.setFromUnitVectors(UP,armEnd.clone().sub(rootMount).normalize())
    joint.position.copy(jointAt)
    body.add(joint)
    const jointRing = hoop(.058,.004,12,6,accent)
    jointRing.quaternion.setFromUnitVectors(UP,armEnd.clone().sub(rootMount).normalize())
    jointRing.position.copy(jointAt)
    body.add(jointRing)
    // 同轴电机舱：收腰的短舱，上下各一个电机 + 短整流罩
    const nacelle = loft([
      {z:-.17,w:.10,h:.10,y:0,n:2},
      {z:-.12,w:.165,h:.165,y:0,n:2},
      {z:.12,w:.165,h:.165,y:0,n:2},
      {z:.17,w:.10,h:.10,y:0,n:2},
    ],14,dark)
    nacelle.geometry.rotateX(Math.PI / 2)
    nacelle.position.copy(hub)
    body.add(nacelle)
    for (const dir of [1,-1]) {
      const motor = cyl(.086,.082,.075,18,metal)
      motor.position.set(hub.x,hub.y + dir * motorY,hub.z)
      body.add(motor)
      const cowl = cyl(.092,.072,.030,16,dark)
      cowl.position.set(hub.x,hub.y + dir * (motorY - .052),hub.z)
      body.add(cowl)
      const prop = propeller(propR,{
        chord:.11,thick:.012,hubR:.055,material:rotor,hubMaterial:dark,nutMaterial:metal,dir:dir * (i % 2 ? -1 : 1),
      })
      prop.position.set(hub.x,hub.y + dir * .255,hub.z)
      prop.name = `prop_${dir > 0 ? i + 1 : i + 5}`
      body.add(prop)
      props.push(prop)
    }
    // 机臂航行灯：前红后绿
    const nav = sphere(.022,glow(sz < 0 ? '#e0553f' : '#35c26a'),10)
    nav.position.set(hub.x * .80,hub.y - .03,hub.z * .80)
    body.add(nav)
  }
  const strobe = sphere(.020,glow('#f2f6ff'),10)
  strobe.position.set(0,H * .34,.452)
  body.add(strobe)

  // --- 货箱：绑带（两横两竖）+ 四角金属包角 + 一面压印横槽
  const cargo = new THREE.Group()
  cargo.name = 'cargo_box'
  cargo.position.set(0,-.39,.02)
  body.add(cargo)
  const crateMat = mat('#2a2f2a',.82,.12)
  cargo.add(box(.54,.32,.70,crateMat,.05))
  const crateLid = box(.56,.028,.72,dark,.03)
  crateLid.position.y = .166
  cargo.add(crateLid)
  for (const sy of [.07,-.11]) {
    for (const sz of [-1,1]) {
      const band = box(.56,.05,.008,accent,0)
      band.position.set(0,sy,sz * .354)
      cargo.add(band)
    }
    for (const sx of [-1,1]) {
      const band = box(.008,.05,.70,accent,0)
      band.position.set(sx * .274,sy,0)
      cargo.add(band)
    }
  }
  for (const sx of [-1,1]) {
    const strap = box(.05,.004,.72,accent,0)
    strap.position.set(sx * .17,.180,0)
    cargo.add(strap)
    for (const sz of [-1,1]) {
      const drop = box(.05,.30,.004,accent,0)
      drop.position.set(sx * .17,0,sz * .352)
      cargo.add(drop)
    }
  }
  for (const sx of [-1,1]) {
    for (const sz of [-1,1]) {
      const corner = box(.05,.06,.05,metal,.04)
      corner.position.set(sx * .262,.145,sz * .34)
      cargo.add(corner)
    }
  }
  for (let i = 0; i < 3; i++) {
    const groove = box(.50,.007,.004,dark,0)
    groove.position.set(0,-.02 - i * .07,-.353)
    cargo.add(groove)
  }

  // --- 卷扬机：吊点在节点原点，滚筒/法兰/钢丝在它上方，钩子垂在下面
  const winch = new THREE.Group()
  winch.name = 'winch'
  winch.position.set(0,-.31,.02)
  body.add(winch)
  const winchMount = box(.17,.055,.14,dark,.08)
  winchMount.position.y = .155
  winch.add(winchMount)
  const drum = cyl(.055,.055,.13,16,metal)
  drum.rotation.z = Math.PI / 2
  drum.position.y = .095
  winch.add(drum)
  for (const sx of [-1,1]) {
    const flange = cyl(.072,.072,.012,16,metal)
    flange.rotation.z = Math.PI / 2
    flange.position.set(sx * .071,.095,0)
    winch.add(flange)
    const hubBolt = cyl(.018,.018,.020,10,accent)
    hubBolt.rotation.z = Math.PI / 2
    hubBolt.position.set(sx * .080,.095,0)
    winch.add(hubBolt)
  }
  const cable = cyl(.004,.004,.075,8,dark)
  cable.position.y = .033
  winch.add(cable)
  const ring = new THREE.Mesh(new THREE.TorusGeometry(.017,.005,6,12),metal)
  ring.position.y = -.002
  winch.add(ring)
  const hook = new THREE.Mesh(new THREE.TorusGeometry(.013,.0045,6,10,Math.PI * 1.5),accent)
  hook.position.y = -.034
  hook.rotation.z = Math.PI * .25
  winch.add(hook)

  // --- 起落架：两根滑橇（两端上翘）+ 斜撑 + 横撑 + 脚垫
  const gear = new THREE.Group()
  gear.name = 'gear'
  const footY = -.58, skidX = .43
  for (const sx of [-1,1]) {
    gear.add(tube(new THREE.Vector3(sx * skidX,footY,-.50),new THREE.Vector3(sx * skidX,footY,.50),.022,10,metal))
    for (const sz of [-1,1]) {
      gear.add(tube(
        new THREE.Vector3(sx * skidX,footY,sz * .50),
        new THREE.Vector3(sx * skidX,footY + .075,sz * .60),.022,10,metal))
      // 斜撑：机腹加强座 → 滑橇
      gear.add(tube(
        new THREE.Vector3(sx * .26,-H * .52,sz * .30),
        new THREE.Vector3(sx * skidX,footY + .02,sz * .36),.024,10,carbon))
      const footBlock = box(.07,.06,.07,dark,.06)
      footBlock.position.set(sx * .26,-H * .56,sz * .30)
      gear.add(footBlock)
      const pad = box(.07,.030,.16,dark,.04)
      pad.position.set(sx * skidX,footY + .012,sz * .34)
      gear.add(pad)
    }
  }
  for (const sz of [-1,1]) {
    gear.add(tube(new THREE.Vector3(-skidX,footY + .10,sz * .34),new THREE.Vector3(skidX,footY + .10,sz * .34),.016,8,carbon))
  }
  body.add(gear)

  // --- 云台相机（带遮光罩）
  const {gimbal,lens} = gimbalBlock(spec,{w:.13,h:.09,d:.09},2,{hood:true})
  gimbal.position.set(0,-.15,-.46)
  body.add(gimbal)

  const light = sphere(.016,glow(spec.color.accent),10)
  light.position.set(0,-H * .62,.30)
  body.add(light)

  return {root,props,gimbal,lens,lights:[light,strobe],gear}
}

const builders:Record<DroneId,(spec:DroneSpec)=>DroneMesh> = {
  fpv:buildFpv, flycart200:buildFlyCart,
}

export function buildDrone(id:DroneId):DroneMesh {
  const spec = drone(id)
  const made = builders[id](spec)
  made.root.name = `drone-${id}`
  made.root.userData.spec = spec.id
  return made
}

/** sg claude's glTF, when present: expect nodes prop_*, gimbal, lens, gear. */
export async function buildDroneAsync(id:DroneId):Promise<DroneMesh> {
  try {
    const {GLTFLoader} = await import('three/addons/loaders/GLTFLoader.js')
    const loader = new GLTFLoader()
    const [gltf, manifest] = await Promise.all([
      loader.loadAsync(`${ROOT}${id}.glb`),
      fetch(`${ROOT}manifest.json`).then(r => r.ok ? r.json() : null).catch(() => null),
    ])
    const entry = manifest?.drones?.[id]
    const root = new THREE.Group()
    const scene = gltf.scene
    if (entry?.scale) scene.scale.setScalar(entry.scale)
    if (entry?.rot) scene.rotation.fromArray(entry.rot)
    if (entry?.offset) scene.position.fromArray(entry.offset)
    root.add(scene)
    root.name = `drone-${id}`
    root.userData.spec = id
    root.userData.source = 'gltf'
    const props:THREE.Object3D[] = []
    scene.traverse(node => { if (/^prop/i.test(node.name)) props.push(node) })
    return {
      root, props,
      gimbal:scene.getObjectByName('gimbal') ?? root,
      lens:scene.getObjectByName('lens') ?? root,
      gear:scene.getObjectByName('gear'),
      lights:[],
    }
  } catch {
    return buildDrone(id)
  }
}

export function disposeDrone(mesh:DroneMesh) {
  mesh.root.removeFromParent()
  mesh.root.traverse(node => {
    const withGeometry = node as THREE.Mesh
    // Materials come from the module cache, so only geometry is owned here.
    if (withGeometry.geometry) withGeometry.geometry.dispose()
  })
}

/** Prop blur: the rig calls this every frame while the rotors are spinning. */
export function spinProps(mesh:DroneMesh, dt:number, throttle:number) {
  const rate = 40 + throttle * 90
  for (const prop of mesh.props) prop.rotation.y += rate * dt
}
