/**
 * 三多路三轮车行的铁皮棚（docs/tricycle-rental.md「门店」）：蓝彩钢瓦单坡棚 + 方钢柱、三色彩条防水布围后墙和西墙、
 * 东头一只橙红集装箱当收银（临街开窗、撑起的遮阳翻板、窗边价目牌、窗上红布横幅），棚顶前沿立灯箱招牌，
 * 前檐两串三角彩旗；棚下两辆待租三轮 + 一格黄框交车位（租出去的车就停这格），西头维修角（轮胎垛、工作台、
 * 挂板、气泵、油桶），西角门前一块 A 字黑板。全部局部坐标（site.ts），一个 Group 摆到世界里。
 *
 * 绘制：车身类件一张合批几何 + 车辆材质（1 次）、玻璃 1 次、字面图集 2 次（灯箱自发光 / 普通）、
 * 夜灯（灯管、灯泡串、窗内暖光）1 次、夜里地上光斑 1 次。无实时光源、不投影。
 */
import * as T from 'three'
import {vehicleMaterial} from '../../look/vehicle-material'
import {kit, M, mergeAll, uvQuad} from '../geo'
import {buildTrikeParts, TRIKE_CART} from '../trike/model'
import {acquireAtlas, ATLAS, R, releaseAtlas} from './atlas'
import {BAY, BOX, SHED} from './site'
import type {ObstacleBox} from '../../walk/obstacle-volumes'

const C = {
  roof: 0x2f6eae,
  roofUnder: 0xb7bcbf,
  post: 0x6b7178,
  beam: 0x2c5f97,
  slab: 0x8a8781,
  oil: 0x4a4744,
  box: 0xc4552f,
  boxDark: 0x9c4022,
  boxRib: 0xb44c29,
  steel: 0xb8bec4,
  inner: 0x2a2622,
  tire: 0x1d1f22,
  wood: 0x8a6440,
  red: 0xc8281e,
  yellow: 0xf2c230,
  hose: 0xe0b020,
  drum: 0x2d5f9a,
  white: 0xf1efe9,
}
/** 三色彩条布的条纹（从上往下循环）。 */
const TARP = [0x2c64b8, 0xf0efe9, 0xc8322a, 0xf0efe9]
const FLAGS = [0xd8382c, 0xf2c230, 0x2f6fd0, 0x2f9a55, 0xf2f0ea, 0xe0722a]
/** A 字黑板（局部）：西角门前，不占盲道。 */
const CHALK = {x: -4.3, z: 0.85}

/** 棚顶下沿高度（局部 z ≤ 0）：前高后低单坡。 */
export const roofY = (z: number) => SHED.front + ((SHED.back - SHED.front) * -z) / SHED.depth

/** 待租三轮的局部位置（车头朝 +Z 马路）。 */
export const DISPLAY_TRIKES: readonly {x: number; z: number}[] = [
  {x: -2.95, z: -1.25},
  {x: -1.6, z: -1.25},
]

function corrugatedRoof(): T.BufferGeometry {
  // 梯形波纹：沿 x 每 0.125 m 一个折点，顶面高低交替，顺坡向拉伸成条。
  const x0 = -SHED.halfW - 0.3
  const x1 = SHED.halfW + 0.3
  const zf = 0.5
  const zb = -SHED.depth - 0.3
  const pts: number[] = []
  const n = Math.round((x1 - x0) / 0.125)
  for (let i = 0; i <= n; i++) pts.push(x0 + i * 0.125, i % 4 === 1 || i % 4 === 2 ? 0.035 : 0)
  const pos: number[] = []
  const yf = roofY(zf) + 0.06
  const yb = roofY(zb) + 0.06
  for (let i = 0; i < n; i++) {
    const [ax, ay, bx, by] = [pts[i * 2], pts[i * 2 + 1], pts[i * 2 + 2], pts[i * 2 + 3]]
    pos.push(ax, yf + ay, zf, bx, yb + by, zb, bx, yf + by, zf, ax, yf + ay, zf, ax, yb + ay, zb, bx, yb + by, zb)
  }
  const g = new T.BufferGeometry()
  g.setAttribute('position', new T.Float32BufferAttribute(pos, 3))
  g.computeVertexNormals()
  return g
}

/** 彩条布墙：竖直面，横向条纹，带一点鼓包；`len` 沿局部 x，`h` 高，法线朝 +Z。 */
function tarpWall(len: number, h: number, band = 0.14): T.BufferGeometry[] {
  const out: T.BufferGeometry[] = []
  const rows = Math.ceil(h / band)
  const cols = Math.max(2, Math.round(len / 0.8))
  for (let r = 0; r < rows; r++) {
    const y0 = h - r * band
    const y1 = Math.max(0, y0 - band)
    const g = new T.PlaneGeometry(len, y0 - y1, cols, 1)
    const p = g.attributes.position as T.BufferAttribute
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i)
      const y = p.getY(i) + (y0 + y1) / 2
      p.setXYZ(i, x, y, Math.sin((x / len) * Math.PI * cols * 0.5) * 0.035 * Math.sin((y / h) * Math.PI))
    }
    g.userData.color = TARP[r % TARP.length]
    out.push(g)
  }
  return out
}

/** 一串三角彩旗：从 a 到 b 的悬链（下垂 sag），每 0.34 m 一面。 */
function bunting(
  k: ReturnType<typeof kit>,
  a: readonly [number, number, number],
  b: readonly [number, number, number],
  sag: number,
  seed: number,
) {
  const len = Math.hypot(b[0] - a[0], b[2] - a[2])
  const n = Math.max(3, Math.floor(len / 0.34))
  const pt = (t: number): [number, number, number] => [
    a[0] + (b[0] - a[0]) * t,
    a[1] + (b[1] - a[1]) * t - sag * 4 * t * (1 - t),
    a[2] + (b[2] - a[2]) * t,
  ]
  for (let i = 0; i < 12; i++) k.tube(0.006, pt(i / 12), pt((i + 1) / 12), 0x3a3a3a, M.TRIM, 4)
  for (let i = 1; i < n; i++) {
    const [x, y, z] = pt(i / n)
    const g = new T.BufferGeometry()
    const w = 0.12
    // 双面三角（两套绕序），顺串方向展开，尖朝下
    const ux = (b[0] - a[0]) / len
    const uz = (b[2] - a[2]) / len
    const v = [x - ux * w, y, z - uz * w, x + ux * w, y, z + uz * w, x, y - 0.27, z]
    g.setAttribute(
      'position',
      new T.Float32BufferAttribute([...v, v[0], v[1], v[2], v[6], v[7], v[8], v[3], v[4], v[5]], 3),
    )
    g.computeVertexNormals()
    k.add(g, FLAGS[(i + seed) % FLAGS.length], M.PLAIN)
  }
}

export interface Shed {
  group: T.Group
  /** 碰撞盒（局部，交给 `syncObstacleVolume`）。 */
  boxes: ObstacleBox[]
  /** 夜色 0–1：灯管、灯泡、灯箱、地上光斑跟着亮。 */
  setNight(n: number): void
  /** 交车位上有没有车（没有时地标更显眼）。 */
  dispose(): void
}

export function buildShed(): Shed {
  const k = kit()
  const {halfW: hw, depth: D} = SHED
  // 地坪：油污水泥板，顶面高出地面 1.5 cm（原点高度取交车位地面），往下埋 0.5 m 盖住坡
  k.box(hw * 2 + 0.2, 0.5, D + 0.3, 0, 0.015 - 0.25, -D / 2 + 0.05, C.slab, M.PLAIN)
  for (const [x, z, r] of [
    [-2.6, -1.9, 0.5],
    [-0.4, -0.8, 0.38],
    [-4.1, -3.2, 0.6],
    [0.9, -2.6, 0.33],
  ] as const)
    k.add(new T.CircleGeometry(r, 14).rotateX(-Math.PI / 2).scale(1, 1, 0.7), C.oil, M.TRIM, x, 0.019, z)
  // 立柱、前后梁、檩条
  const front = [-hw + 0.08, -2.27, 1.78, hw - 0.08]
  const back = [-hw + 0.08, -1.2, 1.78, hw - 0.08]
  for (const x of front) k.box(0.1, roofY(0) + 0.3, 0.1, x, (roofY(0) - 0.3) / 2, -0.06, C.post, M.METAL)
  for (const x of back) k.box(0.1, roofY(-D) + 0.3, 0.1, x, (roofY(-D) - 0.3) / 2, -D + 0.06, C.post, M.METAL)
  k.box(hw * 2 + 0.3, 0.16, 0.08, 0, roofY(0) - 0.02, -0.04, C.beam, M.PAINT)
  k.box(hw * 2 + 0.3, 0.12, 0.08, 0, roofY(-D) - 0.02, -D + 0.04, C.beam, M.PAINT)
  for (const x of [-hw, -2.4, 0.4, 3.2, hw]) {
    k.tube(0.03, [x, roofY(0.3) + 0.02, 0.3], [x, roofY(-D - 0.2) + 0.02, -D - 0.2], C.post, M.METAL, 6)
  }
  // 彩钢瓦：顶面蓝、底面镀锌灰；前檐包边
  k.add(corrugatedRoof(), C.roof, M.PLAIN)
  const under = new T.PlaneGeometry(hw * 2 + 0.6, Math.hypot(D + 0.8, SHED.front - SHED.back)).rotateX(Math.PI / 2)
  under.rotateX(-Math.atan2(SHED.front - SHED.back, D))
  k.add(under, C.roofUnder, M.METAL, 0, (roofY(0.5) + roofY(-D - 0.3)) / 2 + 0.045, (0.5 - D - 0.3) / 2)
  k.box(hw * 2 + 0.62, 0.12, 0.04, 0, roofY(0.5) + 0.05, 0.52, C.roof, M.PLAIN)

  // 集装箱收银：箱体、竖向波纹、门端把手、临街开窗（内墙暗、台板、窗框）、遮阳翻板 + 撑杆
  const bx = (BOX.x0 + BOX.x1) / 2
  const bz = (BOX.z0 + BOX.z1) / 2
  const bw = BOX.x1 - BOX.x0
  const bd = BOX.z1 - BOX.z0
  k.box(bw, BOX.h, bd, bx, BOX.h / 2 + 0.04, bz, C.box, M.PLAIN)
  for (let x = BOX.x0 + 0.12; x < BOX.x1 - 0.05; x += 0.21) {
    if (x > 2.25 && x < 4.05) continue
    k.box(0.07, BOX.h - 0.24, 0.03, x, BOX.h / 2 + 0.04, BOX.z1 + 0.012, C.boxRib, M.PLAIN)
  }
  for (let z = BOX.z0 + 0.15; z < BOX.z1 - 0.1; z += 0.21) {
    k.box(0.03, BOX.h - 0.24, 0.07, BOX.x0 - 0.012, BOX.h / 2 + 0.04, z, C.boxRib, M.PLAIN)
  }
  k.box(bw + 0.04, 0.1, bd + 0.04, bx, BOX.h + 0.03, bz, C.boxDark, M.PLAIN)
  k.box(bw + 0.04, 0.1, bd + 0.04, bx, 0.09, bz, C.boxDark, M.PLAIN)
  for (const z of [-0.55, -1.25, -1.95]) k.box(0.03, 2.1, 0.04, BOX.x1 + 0.03, 1.2, z, C.steel, M.METAL)
  // 窗洞：内墙（暗）、两侧窗框、上沿、外挑不锈钢台板
  k.box(1.7, 1.02, 0.02, 3.15, 1.56, BOX.z1 - 0.3, C.inner, M.PLAIN)
  k.box(0.07, 1.1, 0.32, 2.27, 1.56, BOX.z1 - 0.14, C.steel, M.METAL)
  k.box(0.07, 1.1, 0.32, 4.03, 1.56, BOX.z1 - 0.14, C.steel, M.METAL)
  k.box(1.83, 0.07, 0.32, 3.15, 2.1, BOX.z1 - 0.14, C.steel, M.METAL)
  k.box(1.9, 0.05, 0.5, 3.15, 1.04, BOX.z1 + 0.1, C.steel, M.METAL)
  for (const x of [2.4, 3.9]) k.tube(0.015, [x, 1.02, BOX.z1 + 0.3], [x, 0.7, BOX.z1 + 0.02], C.steel, M.METAL, 6)
  const flap = new T.BoxGeometry(1.9, 0.03, 0.9).translate(0, 0, 0.45).rotateX(-0.3)
  k.add(flap, C.box, M.PLAIN, 3.15, 2.18, BOX.z1 + 0.02)
  for (const x of [2.3, 4.0]) k.tube(0.012, [x, 2.34, BOX.z1 + 0.59], [x, 1.3, BOX.z1 + 0.04], C.steel, M.METAL, 5)
  // 窗里：收银台、小风扇、一摞押金单
  k.box(1.5, 0.08, 0.4, 3.15, 1.0, BOX.z1 - 0.5, C.wood, M.PLAIN)
  k.cyl(0.11, 0.11, 0.04, 2.6, 1.5, BOX.z1 - 0.32, C.white, M.PLAIN, 10)

  // 待租三轮：车身、车轮直接烘进棚子（不动，不单独绘制）
  const trike = buildTrikeParts({lid: true})
  const glassParts: T.BufferGeometry[] = []
  const mtx = new T.Matrix4()
  const yawM = new T.Matrix4().makeRotationY(Math.PI)
  for (const d of DISPLAY_TRIKES) {
    mtx.makeTranslation(d.x, 0.015, d.z).multiply(yawM)
    k.parts.push(trike.body.clone().applyMatrix4(mtx))
    k.parts.push(trike.front.clone().translate(0, 0.25, -0.66).applyMatrix4(mtx))
    k.parts.push(trike.rear.clone().translate(0, 0.25, 1.0).applyMatrix4(mtx))
    glassParts.push(trike.glass.clone().applyMatrix4(mtx))
  }
  for (const g of [trike.body, trike.front, trike.rear, trike.glass]) g.dispose()

  // 维修角：轮胎垛、挂起的一只、工作台 + 台钳 + 红工具箱、洞洞挂板 + 扳手、气泵、蓝油桶
  for (let i = 0; i < 4; i++) {
    k.add(
      new T.TorusGeometry(0.22, 0.075, 8, 18).rotateX(Math.PI / 2),
      C.tire,
      M.RUBBER,
      -4.55 + (i % 2) * 0.03,
      0.12 + i * 0.15,
      -1.3,
    )
  }
  k.add(new T.TorusGeometry(0.22, 0.075, 8, 18), C.tire, M.RUBBER, -4.9, 2.05, -2.4)
  k.box(1.5, 0.06, 0.62, -4.2, 0.86, -4.55, C.wood, M.PLAIN)
  for (const x of [-4.88, -3.52]) for (const z of [-4.3, -4.8]) k.box(0.05, 0.84, 0.05, x, 0.43, z, C.post, M.METAL)
  k.box(1.4, 0.04, 0.55, -4.2, 0.3, -4.55, C.post, M.METAL)
  k.box(0.14, 0.12, 0.16, -3.7, 0.95, -4.4, 0x3d4247, M.METAL)
  k.box(0.46, 0.22, 0.24, -4.5, 1.0, -4.62, C.red, M.PAINT)
  k.box(1.5, 0.9, 0.03, -4.2, 1.6, -4.9, 0xc9b38c, M.PLAIN)
  for (let i = 0; i < 6; i++) k.box(0.03, 0.28 + (i % 3) * 0.06, 0.02, -4.75 + i * 0.2, 1.62, -4.87, 0x9aa1a8, M.METAL)
  k.cyl(0.17, 0.17, 0.62, -3.7, 0.3, -2.4, C.red, M.PAINT, 14)
  k.add(new T.CylinderGeometry(0.17, 0.17, 0.62, 14).rotateZ(Math.PI / 2), C.red, M.PAINT, -3.7, 0.3, -2.4)
  k.box(0.3, 0.22, 0.24, -3.7, 0.6, -2.4, 0x2b2e32, M.TRIM)
  k.add(new T.TorusGeometry(0.16, 0.014, 5, 16).rotateX(Math.PI / 2), C.hose, M.PLAIN, -3.25, 0.03, -2.1)
  k.add(new T.TorusGeometry(0.13, 0.014, 5, 16).rotateX(Math.PI / 2), C.hose, M.PLAIN, -3.25, 0.06, -2.1)
  k.cyl(0.29, 0.29, 0.88, -4.75, 0.48, -3.3, C.drum, M.PAINT, 16)
  for (const y of [0.25, 0.72]) k.cyl(0.3, 0.3, 0.03, -4.75, y, -3.3, 0x24507f, M.PAINT, 16)

  // A 字黑板支架（字面另成件）、交车位黄框
  // 两块板顶上合拢、脚分开 0.4 m
  for (const s of [-1, 1])
    k.add(new T.BoxGeometry(0.72, 1.08, 0.04).rotateX(-s * 0.19), 0x7a5434, M.PLAIN, CHALK.x, 0.54, CHALK.z + s * 0.1)
  const by = 0.019
  k.box(BAY.w, 0.008, 0.08, BAY.cx, by, BAY.cz + BAY.d / 2 - 0.04, C.yellow, M.PLAIN)
  k.box(BAY.w, 0.008, 0.08, BAY.cx, by, BAY.cz - BAY.d / 2 + 0.04, C.yellow, M.PLAIN)
  for (const s of [-1, 1]) k.box(0.08, 0.008, BAY.d, BAY.cx + s * (BAY.w / 2 - 0.04), by, BAY.cz, C.yellow, M.PLAIN)
  for (let i = 0; i < 5; i++) k.boxY(0.06, 0.008, 0.5, BAY.cx, by, BAY.cz - 0.4 - i * 0.24, 0.8, C.yellow, M.PLAIN)

  // 彩旗：前檐两串 + 灯箱到集装箱一串
  const fy = roofY(0.4) - 0.08
  // 东段前檐留给红布横幅
  bunting(k, [-hw, fy, 0.42], [-2.27, fy, 0.42], 0.3, 0)
  bunting(k, [-2.27, fy, 0.42], [1.78, fy, 0.42], 0.4, 3)
  bunting(k, [-hw + 0.1, roofY(-4.6) - 0.1, -4.6], [1.8, roofY(-0.6) - 0.1, -0.6], 0.35, 1)

  // 彩条布：后墙（集装箱以西）和西墙
  const tarpH = roofY(-D) - 0.1
  const backLen = BOX.x0 + hw - 0.1
  for (const g of tarpWall(backLen, tarpH))
    k.add(g, g.userData.color as number, M.PLAIN, -hw + backLen / 2 + 0.05, 0.05, -D + 0.12)
  for (const g of tarpWall(D - 0.2, roofY(-D / 2) - 0.12)) {
    const c = g.userData.color as number
    g.rotateY(Math.PI / 2)
    k.add(g, c, M.PLAIN, -hw + 0.12, 0.05, -D / 2)
  }
  // 灯箱架（站在前梁上）
  k.box(4.72, 0.9, 0.16, -0.7, roofY(0) + 0.6, 0.02, 0xd9dde2, M.PAINT)
  for (const x of [-2.8, 1.4]) k.box(0.06, 0.3, 0.06, x, roofY(0) + 0.08, 0.02, C.post, M.METAL)

  const mat = vehicleMaterial()
  const body = new T.Mesh(k.merge(), mat)
  body.castShadow = false
  body.receiveShadow = false

  const glassMat = new T.MeshStandardMaterial({
    color: 0xd8eef2,
    transparent: true,
    opacity: 0.26,
    roughness: 0.04,
    metalness: 0.1,
    depthWrite: false,
    side: T.DoubleSide,
  })
  const glass = new T.Mesh(mergeAll(glassParts), glassMat)
  glass.renderOrder = 2

  // 字面：灯箱（自发光）+ 其余（受光）
  const tex = acquireAtlas()
  const lit = new T.MeshBasicMaterial({map: tex})
  const paint = new T.MeshStandardMaterial({map: tex, roughness: 0.82, metalness: 0})
  const signG = uvQuad(4.6, 0.79, R.sign, ATLAS).translate(-0.7, roofY(0) + 0.6, 0.105)
  const signMesh = new T.Mesh(signG, lit)
  const faces: T.BufferGeometry[] = [
    uvQuad(2.98, 0.3, R.banner, ATLAS).translate(bx, roofY(0) - 0.26, 0.01),
    uvQuad(0.72, 1.0, R.price, ATLAS).translate(4.48, 1.35, BOX.z1 + 0.034),
    uvQuad(0.6, 0.8, R.chalk, ATLAS)
      .rotateX(-0.19)
      .translate(CHALK.x, 0.56, CHALK.z + 0.13),
    uvQuad(0.6, 0.8, R.chalk, ATLAS)
      .rotateY(Math.PI)
      .rotateX(0.19)
      .translate(CHALK.x, 0.56, CHALK.z - 0.13),
    uvQuad(1.16, 0.58, R.bay, ATLAS)
      .rotateX(-Math.PI / 2)
      .translate(BAY.cx, 0.023, BAY.cz + BAY.d / 2 - 0.42),
    uvQuad(0.24, 0.31, R.slip, ATLAS)
      .rotateX(-Math.PI / 2 + 0.25)
      .translate(3.55, 1.08, BOX.z1 + 0.15),
  ]
  const faceMesh = new T.Mesh(mergeAll(faces), paint)

  // 夜灯：棚下两根灯管、前檐一串灯泡、窗里暖光
  const glowParts: T.BufferGeometry[] = []
  const tint = (g: T.BufferGeometry, hex: number) => {
    const col = new T.Color(hex)
    const n = g.attributes.position.count
    const a = new Float32Array(n * 3)
    for (let i = 0; i < n; i++) a.set([col.r, col.g, col.b], i * 3)
    g.setAttribute('color', new T.BufferAttribute(a, 3))
    for (const key of Object.keys(g.attributes)) if (key !== 'position' && key !== 'color') g.deleteAttribute(key)
    return g.index ? g.toNonIndexed() : g
  }
  for (const x of [-2.6, 0.2])
    glowParts.push(
      tint(
        new T.CylinderGeometry(0.025, 0.025, 1.2, 6).rotateZ(Math.PI / 2).translate(x, roofY(-1.6) - 0.08, -1.6),
        0xf4fbff,
      ),
    )
  for (let i = 0; i <= 14; i++) {
    const t = i / 14
    const x = -hw + 0.3 + (hw * 2 - 0.6) * t
    glowParts.push(
      tint(new T.SphereGeometry(0.045, 6, 4).translate(x, roofY(0) - 0.22 - 0.3 * 4 * t * (1 - t), 0.1), 0xffd48a),
    )
  }
  glowParts.push(tint(new T.PlaneGeometry(1.66, 0.98).translate(3.15, 1.56, BOX.z1 - 0.29), 0xffe2a8))
  const glowMat = new T.MeshBasicMaterial({vertexColors: true})
  const glow = new T.Mesh(mergeAll(glowParts), glowMat)

  // 夜里地上的暖光斑
  const pc = document.createElement('canvas')
  pc.width = pc.height = 128
  const pg = pc.getContext('2d')
  if (pg) {
    const gr = pg.createRadialGradient(64, 64, 4, 64, 64, 64)
    gr.addColorStop(0, 'rgba(255,214,150,0.9)')
    gr.addColorStop(1, 'rgba(255,214,150,0)')
    pg.fillStyle = gr
    pg.fillRect(0, 0, 128, 128)
  }
  const poolTex = new T.CanvasTexture(pc)
  const poolMat = new T.MeshBasicMaterial({
    map: poolTex,
    transparent: true,
    depthWrite: false,
    blending: T.AdditiveBlending,
    opacity: 0,
  })
  const pool = new T.Mesh(new T.PlaneGeometry(11, 7).rotateX(-Math.PI / 2).translate(-0.3, 0.07, -1.2), poolMat)
  pool.renderOrder = 1

  const group = new T.Group()
  group.name = 'trike-rental'
  group.add(body, glass, signMesh, faceMesh, glow, pool)

  const boxes: ObstacleBox[] = [
    {minX: BOX.x0, maxX: BOX.x1, minZ: BOX.z0, maxZ: BOX.z1, minY: 0, maxY: BOX.h},
    {minX: -hw, maxX: BOX.x0, minZ: -D - 0.05, maxZ: -D + 0.2, minY: 0, maxY: 2.6},
    {minX: -hw - 0.05, maxX: -hw + 0.2, minZ: -D, maxZ: 0, minY: 0, maxY: 2.6},
    {minX: -4.95, maxX: -3.45, minZ: -4.9, maxZ: -4.2, minY: 0, maxY: 0.9},
    {minX: -4.8, maxX: -4.3, minZ: -1.55, maxZ: -1.05, minY: 0, maxY: 0.7},
    {minX: -5.05, maxX: -4.45, minZ: -3.6, maxZ: -3.0, minY: 0, maxY: 0.92},
    {minX: CHALK.x - 0.36, maxX: CHALK.x + 0.36, minZ: CHALK.z - 0.3, maxZ: CHALK.z + 0.3, minY: 0, maxY: 1.1},
    ...[...front.map(x => [x, -0.06]), ...back.map(x => [x, -D + 0.06])].map(([x, z]) => ({
      minX: x - 0.07,
      maxX: x + 0.07,
      minZ: z - 0.07,
      maxZ: z + 0.07,
      minY: 0,
      maxY: 3,
    })),
    ...DISPLAY_TRIKES.map(d => ({
      minX: d.x - 0.55,
      maxX: d.x + 0.55,
      minZ: d.z - TRIKE_CART.z - 0.85,
      maxZ: d.z + 0.95,
      minY: 0,
      maxY: 1.5,
    })),
  ]

  let lastNight = -1
  return {
    group,
    boxes,
    setNight(n) {
      const q = Math.round(n * 20) / 20
      if (q === lastNight) return
      lastNight = q
      glowMat.color.setScalar(0.42 + q * 0.75)
      lit.color.setScalar(0.88 + q * 0.3)
      poolMat.opacity = q * 0.55
      pool.visible = q > 0.02
    },
    dispose() {
      for (const m of [body, glass, signMesh, faceMesh, glow, pool]) m.geometry.dispose()
      for (const m of [glassMat, lit, paint, glowMat, poolMat]) m.dispose()
      poolTex.dispose()
      releaseAtlas()
      group.removeFromParent()
    },
  }
}
