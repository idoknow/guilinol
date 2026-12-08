/**
 * 旋转木马排队区与站台外陈设（像真游乐园）：迷宫上方朱漆立柱 + 青绿额枋遮阳廊（杏黄 / 朱红双坡帆布、三角旗檐），
 * 枋下挂红灯笼串；迷宫四角铸铁宫灯柱；站台石栏外一圈黄杨绿篱（缀花）；出口外照片取件亭（V2 钩子占位）。
 * 全部画进调用方给的桶：静态体进 k（toon / cutout），夜里要亮的灯体进 lit（night 槽；移动档 lit === k）。
 */
import * as THREE from 'three'
import type { Bucket, Kit } from '../../../kit.ts'
import type { MldObstacle } from '../../../contract.ts'
import type { XZ } from '../../survey.ts'
import { mazeAt, type MazeBox, type Spot } from './layout.ts'

const LACQUER = 0xb52a24
const LACQUER_D = 0x8c1d1a
const GOLD = 0xd9a53f
const TEAL = 0x1f7a68
const TEAL_D = 0x166858
const STONE = 0xd9d4c8
const STONE_D = 0xb9b2a4
const APRICOT = 0xf2b64a
const VERMIL = 0xd2402e
const IRON = 0x24262b
const LANTERN = 0xe8442e
const LAMP_PAPER = 0xffd9a0
const BOX_GREEN = 0x4d7a36
const BOX_GREEN_D = 0x3f6a2e
const BLOOMS = [0xf2a7c3, 0xfff4e8, 0xf6cf4a, 0xe8604c] as const
const CREAM = 0xf2ead8

export const MOD_LABEL = 'mod:china.carousel'

// ── M4 旋转木马精雕构件（伞檐蕾丝 / 攒尖金冠 / 镜柱线脚 / 木马彩绘） ─────────────
// 纯几何语法：只画进调用方给的 Kit，不 new 材质、不挂场景；由 lands/china/rides.ts carousel() 调用。
const TAU = Math.PI * 2
const LACE_GOLD = 0xd9a53f
const LACE_CREAM = 0xf6ead0
const SHIELD_PURPLE = 0x8a2452
const SHIELD_TEAL = 0x1f7a68
const BLANKET_RED = 0xd8452f
const BLANKET_TEAL = 0x2a8a7a

/** 波浪蕾丝扇片（尖朝下，1 △，法线 +z）。 */
const SCALLOP = (() => {
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute([-0.26, 0, 0, 0.26, 0, 0, 0, -0.34, 0], 3))
  g.computeVertexNormals()
  return g
})()
/** 饰盾牌（4 △ 扇形轮廓，尖朝下）。 */
const SHIELD = (() => {
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute([
    0, 0, 0, -0.25, 0, 0, -0.22, -0.35, 0,
    0, 0, 0, -0.22, -0.35, 0, 0, -0.6, 0,
    0, 0, 0, 0, -0.6, 0, 0.22, -0.35, 0,
    0, 0, 0, 0.22, -0.35, 0, 0.25, 0, 0,
  ], 3))
  g.computeVertexNormals()
  return g
})()
const DROP = new THREE.TetrahedronGeometry(1)

/**
 * 伞檐外圈巴洛克波浪蕾丝鎏金花边 + 八角弧形饰盾牌。r = 檐口外接半径，y = 檐口高。
 * 扇片双层（金外 / 米内）+ 尖下垂珠；八角挂盾（紫 / 青相间 + 金 Boss）。
 */
export function drawCanopyLace(k: Kit, r: number, y: number, mobile: boolean): void {
  const corner = (j: number): [number, number] => {
    const a = ((j + 0.5) / 8) * TAU
    return [Math.sin(a) * r, Math.cos(a) * r]
  }
  const per = mobile ? 4 : 7
  for (let j = 0; j < 8; j++) {
    const [ax, az] = corner(j)
    const [bx, bz] = corner(j + 1)
    const na = ((j + 1) / 8) * TAU
    const len = Math.hypot(bx - ax, bz - az)
    k.box(LACE_GOLD, len, 0.07, 0.06, (ax + bx) / 2, y + 0.02, (az + bz) / 2, na)
    for (let i = 0; i < per; i++) {
      const f = (i + 0.5) / per
      const x = ax + (bx - ax) * f
      const z = az + (bz - az) * f
      k.geo(LACE_GOLD, SCALLOP, x, y, z, na, 0, 0, 1, false)
      k.geo(LACE_CREAM, SCALLOP, x, y - 0.03, z, na, 0, 0, 0.6, false)
      k.geo(LACE_GOLD, DROP, x, y - 0.37, z, 0, 0, 0, 0.05, false)
    }
    // 角上饰盾牌
    const ca = ((j + 0.5) / 8) * TAU
    const cx = Math.sin(ca) * r
    const cz = Math.cos(ca) * r
    k.geo(LACE_GOLD, SHIELD, cx, y - 0.08, cz, ca, 0, 0, 1, false)
    k.geo(j % 2 ? SHIELD_PURPLE : SHIELD_TEAL, SHIELD, cx, y - 0.13, cz, ca, 0, 0, 0.68, false)
    k.geo(LACE_GOLD, DROP, cx, y - 0.3, cz, 0, 0, 0, 0.07, false)
  }
}

/** 多层收分攒尖金冠顶 + 鎏金宝珠 + 冠座霓虹环（topY = octRoof 返回顶高）。 */
export function drawCrown(k: Kit, lit: Kit, topY: number, mobile: boolean): void {
  k.cyl(LACE_GOLD, 0.6, 0.48, 0.26, 8, 0, topY - 0.34, 0)
  k.cyl(LACE_GOLD, 0.42, 0.3, 0.28, 8, 0, topY - 0.08, 0)
  k.cone(LACE_GOLD, 0.26, 0.4, 8, 0, topY + 0.2, 0)
  k.ball(LACE_GOLD, 0.22, 0, topY + 0.74, 0, 8, 5)
  lit.cyl(0xffe0a0, 0.64, 0.64, 0.08, 8, 0, topY - 0.38, 0, 0, 0, 0, true)
  if (!mobile) {
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * TAU
      lit.ball(0xffd070, 0.07, Math.sin(a) * 0.66, topY - 0.2, Math.cos(a) * 0.66, 5, 3)
    }
  }
}

/** 中心八角镜柱精雕：八根鎏金壁柱 + 上下古典柱头线脚（deck = 台面高）。 */
export function drawPillarDress(k: Kit, deck: number, mobile: boolean): void {
  for (let i = 0; i < 8; i++) {
    const a = Math.PI / 8 + (i * Math.PI) / 4
    k.box(LACE_GOLD, 0.12, 4.7, 0.12, Math.sin(a) * 1.8, deck + 0.35, Math.cos(a) * 1.8, a)
  }
  k.cyl(LACE_GOLD, 1.9, 1.9, 0.14, 8, 0, deck + 0.32, 0, Math.PI / 8, 0, 0, true)
  k.cyl(LACE_GOLD, 1.78, 1.78, 0.14, 8, 0, deck + 4.86, 0, Math.PI / 8, 0, 0, true)
  if (!mobile) {
    k.cyl(LACE_GOLD, 1.72, 1.86, 0.18, 8, 0, deck + 0.05, 0, Math.PI / 8, 0, 0, true)
    k.cyl(LACE_GOLD, 1.84, 1.72, 0.18, 8, 0, deck + 5.05, 0, Math.PI / 8, 0, 0, true)
  }
}

/** 木马精雕：鎏金圆盘底座 +（桌面档）彩绘马鞍 / 双面鞍毯金边 / 鎏金马镫皮带 / 胸鞦。马体由 rides.ts 桌面档雕出。 */
export function drawHorseDress(h: Kit, desktop: boolean): void {
  h.cyl(LACE_GOLD, 0.44, 0.44, 0.05, 8, 0, -0.62, 0)
  if (!desktop) {
    h.plane(BLANKET_TEAL, 0.5, 0.34, -0.1, 0.05, 0.19)
    h.plane(BLANKET_RED, 0.5, 0.34, -0.1, 0.05, -0.19, Math.PI)
    return
  }
  // 马鞍：座面 / 鞍桥 / 金边 / 前桥 / 后桥
  h.box(0x6e1e30, 0.44, 0.1, 0.4, -0.06, 0.3, 0)
  h.box(0x6e1e30, 0.5, 0.22, 0.36, -0.06, 0.16, 0)
  h.box(LACE_GOLD, 0.52, 0.035, 0.37, -0.06, 0.045, 0)
  h.box(LACE_GOLD, 0.08, 0.1, 0.16, 0.16, 0.36, 0)
  h.box(0x4a1420, 0.1, 0.12, 0.3, -0.3, 0.34, 0)
  // 双面彩绘鞍毯 + 金压边
  h.plane(BLANKET_TEAL, 0.56, 0.38, -0.06, 0.02, 0.19)
  h.plane(BLANKET_RED, 0.56, 0.38, -0.06, 0.02, -0.19, Math.PI)
  h.plane(LACE_GOLD, 0.58, 0.05, -0.06, -0.16, 0.195)
  h.plane(LACE_GOLD, 0.58, 0.05, -0.06, -0.16, -0.195, Math.PI)
  // 鎏金马镫 + 皮带
  for (const e of [-1, 1]) {
    h.box(0x5a3020, 0.03, 0.2, 0.02, -0.02, 0.14, e * 0.2)
    h.box(LACE_GOLD, 0.05, 0.14, 0.03, -0.02, 0.0, e * 0.21)
  }
  // 胸鞦金带
  h.box(LACE_GOLD, 0.05, 0.3, 0.3, 0.5, 0.06, 0, 0, 0, -0.3)
}

// ── M4 100× 檐口镜板带（16 面拱形鎏金框彩绘镜板 + 水晶垂珠） ─────────────────────
const MIRROR_BLUE = 0x1e3a6e
const MIRROR_WINE = 0x6e1e30
const MIRROR_EMERALD = 0x1e5e40
const MIRROR_VELVET = [MIRROR_BLUE, MIRROR_WINE, MIRROR_EMERALD] as const
const MIRROR_ARCH = new THREE.RingGeometry(0.43, 0.5, 6, 1, 0, Math.PI)
const MIRROR_HALF = new THREE.CircleGeometry(0.43, 6, 0, Math.PI)

/**
 * 檐口下双层拱形鎏金框彩绘镜板带：八边每边 2 面（共 16），深蓝 / 酒红 / 翡翠绒底轮换，
 * 金拱框 + 顶珠 + 卷草 + 三串水晶垂珠；夜里镜面微亮（lit）。r = 边平面半径，y = 拱券起拱线高。
 * 移动档不画（守预算）。
 */
export function drawMirrorBand(k: Kit, lit: Kit, r: number, y: number, mobile: boolean): void {
  if (mobile) return
  const corner = (j: number): [number, number] => {
    const a = ((j + 0.5) / 8) * TAU
    return [Math.sin(a) * r, Math.cos(a) * r]
  }
  let idx = 0
  for (let j = 0; j < 8; j++) {
    const [ax, az] = corner(j)
    const [bx, bz] = corner(j + 1)
    const na = ((j + 1) / 8) * TAU
    for (const f of [0.27, 0.73]) {
      const t = k.at(ax + (bx - ax) * f, y, az + (bz - az) * f, na)
      const l = lit.at(ax + (bx - ax) * f, y, az + (bz - az) * f, na)
      const velvet = MIRROR_VELVET[idx % 3]
      t.plane(LACE_GOLD, 0.98, 0.4, 0, -0.2, 0)
      t.plane(velvet, 0.86, 0.32, 0, -0.2, 0.012)
      t.geo(LACE_GOLD, MIRROR_ARCH, 0, 0, 0.006, 0, 0, 0, 1, false)
      t.geo(velvet, MIRROR_HALF, 0, 0, 0.012, 0, 0, 0, 1, false)
      t.geo(LACE_GOLD, DROP, 0, 0.54, 0.02, 0, 0, 0, 0.05, false)
      for (const e of [-1, 1]) t.geo(LACE_GOLD, DROP, e * 0.5, 0.02, 0.02, 0, 0, 0, 0.04, false)
      for (const cx of [-0.32, 0, 0.32]) {
        t.plane(LACE_GOLD, 0.016, 0.12, cx, -0.46, 0.01)
        t.geo(LACE_CREAM, DROP, cx, -0.56, 0.01, 0, 0, 0, 0.045, false)
      }
      l.plane(0xffe8b0, 0.8, 0.26, 0, -0.2, 0.02)
      idx++
    }
  }
}

/** 遮阳廊尺寸。 */
export const PERGOLA = {
  /** 立柱离迷宫外栏外移。 */
  out: 0.3,
  /** 柱高（地面 → 枋底）。 */
  colH: 3.7,
  /** 帆布檐口高（枋顶）与屋脊抬升。 */
  ridge: 0.5,
  /** 立柱行数（沿长轴）。 */
  rows: 5,
} as const

/** 直接用世界坐标点画三角面（cutout 双面）；owned 合批后释放。 */
function tris(b: Bucket, c: number, pts: readonly THREE.Vector3[]): void {
  const g = new THREE.BufferGeometry()
  const a = new Float32Array(pts.length * 3)
  pts.forEach((p, i) => a.set([p.x, p.y, p.z], i * 3))
  g.setAttribute('position', new THREE.BufferAttribute(a, 3))
  g.computeVertexNormals()
  b.add(g, new THREE.Matrix4(), c, 0, true)
}

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z)

export interface PergolaOut {
  readonly cols: XZ[]
  /** 檐口高（世界 y）。 */
  readonly top: number
}

/**
 * 遮阳廊：k 世界系。ground(x, z) 取地面；skip(x, z) 为真的柱位不立（压牌坊 / 彩蛋 / 路）。
 * 帆布双坡（脊线沿迷宫长轴居中），每跨换色；外缘挂三角旗檐，枋下挂灯笼（lit）。
 */
export function drawPergola(k: Kit, lit: Kit, m: MazeBox, ground: (x: number, z: number) => number, skip: (x: number, z: number) => boolean, mobile: boolean): PergolaOut {
  const o = PERGOLA.out
  const t0 = -o
  const t1 = m.width + o
  const s0 = 0.5
  const s1 = m.depth - 0.5
  const rows = PERGOLA.rows
  const cols: XZ[] = []
  let gmax = -Infinity
  for (let i = 0; i <= 8; i++) {
    for (const t of [t0, t1, m.width / 2]) {
      const [x, z] = mazeAt(m, s0 + ((s1 - s0) * i) / 8, t)
      gmax = Math.max(gmax, ground(x, z))
    }
  }
  const top = gmax + PERGOLA.colH
  const seg = mobile ? 6 : 8
  for (let r = 0; r < rows; r++) {
    const s = s0 + ((s1 - s0) * r) / (rows - 1)
    for (const t of [t0, t1]) {
      const [x, z] = mazeAt(m, s, t)
      if (skip(x, z)) continue
      const g = ground(x, z)
      k.block(STONE_D, 0.34, 0.22, 0.34, x, g, z)
      // 柱身开口（两端藏在柱础 / 斗下，省掉盖面）
      k.cyl(LACQUER, 0.11, 0.1, top - g - 0.22, seg, x, g + 0.22, z, 0, 0, 0, true)
      if (!mobile) k.block(GOLD, 0.26, 0.1, 0.26, x, top - 0.16, z)
      cols.push([x, z])
    }
  }
  // 额枋（沿长轴两条）+ 金线
  const ry = Math.atan2(-m.u[1], m.u[0])
  const len = s1 - s0 + 0.6
  for (const t of [t0, t1]) {
    const [x, z] = mazeAt(m, (s0 + s1) / 2, t)
    k.box(TEAL_D, len, 0.22, 0.16, x, top + 0.05, z, ry)
    k.box(GOLD, len, 0.04, 0.17, x, top - 0.02, z, ry)
  }
  // 横椽（沿短轴）：每 2 m 一根
  const nr = Math.max(2, Math.round((s1 - s0) / (mobile ? 3.2 : 2)))
  for (let i = 0; i <= nr; i++) {
    const [x, z] = mazeAt(m, s0 + ((s1 - s0) * i) / nr, m.width / 2)
    k.box(TEAL, 0.08, 0.08, t1 - t0, x, top + 0.12, z, ry)
  }
  // 帆布：每跨双坡，跨间换色；檐口 top + 0.16，屋脊再抬 ridge
  const eave = top + 0.16
  const ridgeY = eave + PERGOLA.ridge
  const bays = rows - 1
  for (let i = 0; i < bays; i++) {
    const sa = s0 + ((s1 - s0) * i) / bays + 0.04
    const sb = s0 + ((s1 - s0) * (i + 1)) / bays - 0.04
    const c0 = i % 2 ? VERMIL : APRICOT
    const c1 = i % 2 ? APRICOT : VERMIL
    const P = (s: number, t: number, y: number) => {
      const [x, z] = mazeAt(m, s, t)
      return V(x, y, z)
    }
    const tm = m.width / 2
    tris(k.bucket, c0, [P(sa, t0 - 0.1, eave), P(sb, t0 - 0.1, eave), P(sb, tm, ridgeY), P(sa, t0 - 0.1, eave), P(sb, tm, ridgeY), P(sa, tm, ridgeY)])
    tris(k.bucket, c1, [P(sa, tm, ridgeY), P(sb, tm, ridgeY), P(sb, t1 + 0.1, eave), P(sa, tm, ridgeY), P(sb, t1 + 0.1, eave), P(sa, t1 + 0.1, eave)])
    // 三角旗檐（两长边）
    const step = mobile ? 0.9 : 0.5
    const n = Math.max(2, Math.round((sb - sa) / step))
    for (const t of [t0 - 0.1, t1 + 0.1]) {
      const fl: THREE.Vector3[] = []
      const fl2: THREE.Vector3[] = []
      for (let j = 0; j < n; j++) {
        const a = sa + ((sb - sa) * j) / n
        const b = sa + ((sb - sa) * (j + 1)) / n
        const tri = [P(a, t, eave), P(b, t, eave), P((a + b) / 2, t, eave - 0.3)]
        ;(j % 2 ? fl2 : fl).push(...tri)
      }
      tris(k.bucket, i % 2 ? APRICOT : VERMIL, fl)
      tris(k.bucket, GOLD, fl2)
    }
  }
  // 屋脊金线
  {
    const [x, z] = mazeAt(m, (s0 + s1) / 2, m.width / 2)
    k.box(GOLD, len - 0.4, 0.06, 0.08, x, ridgeY + 0.02, z, ry)
  }
  // 灯笼串：枋下每 1.35 m（移动档 2.7 m）一盏
  const gap = mobile ? 2.7 : 1.35
  const nl = Math.floor((s1 - s0 - 0.6) / gap)
  for (const t of [t0, t1]) {
    for (let i = 0; i <= nl; i++) {
      const s = s0 + 0.3 + ((s1 - s0 - 0.6) * i) / Math.max(1, nl)
      const [x, z] = mazeAt(m, s, t)
      lantern(k, lit, x, top - 0.12, z, mobile)
    }
  }
  return { cols, top }
}

/** 小红灯笼（吊在 y 下）：金顶 + 红身（lit）+ 穗。 */
function lantern(k: Kit, lit: Kit, x: number, y: number, z: number, mobile: boolean): void {
  if (!mobile) {
    k.box(IRON, 0.02, 0.14, 0.02, x, y - 0.07, z)
    k.cyl(GOLD, 0.08, 0.1, 0.04, 6, x, y - 0.18, z)
  }
  lit.cyl(LANTERN, 0.15, 0.15, 0.24, mobile ? 5 : 6, x, y - 0.42, z)
  if (!mobile) k.box(GOLD, 0.03, 0.14, 0.03, x, y - 0.5, z)
}

/** 铸铁宫灯柱：须弥小座、铁柱、金箍、卷草挑臂、四角宫灯（灯体 lit）。face = 宫灯挑出方向 yaw。 */
export function drawLampPost(k: Kit, lit: Kit, x: number, y: number, z: number, face: number, mobile: boolean): void {
  const p = k.at(x, y, z, face)
  const l = lit.at(x, y, z, face)
  p.block(STONE_D, 0.4, 0.26, 0.4, 0, 0, 0)
  p.cyl(IRON, 0.1, 0.07, 3.1, mobile ? 5 : 6, 0, 0.26, 0)
  if (!mobile) {
    p.cyl(GOLD, 0.09, 0.09, 0.06, 6, 0, 1.2, 0)
    p.cyl(GOLD, 0.08, 0.08, 0.06, 6, 0, 3.0, 0)
  }
  // 挑臂（朝 +z）+ 卷尾
  p.box(IRON, 0.05, 0.05, 0.62, 0, 3.24, 0.28)
  if (!mobile) p.box(IRON, 0.04, 0.24, 0.04, 0, 3.12, 0.06, 0, 0.6)
  // 宫灯：顶盖（四坡）+ 灯体 + 底托
  p.cone(TEAL_D, 0.26, 0.18, 4, 0, 2.98, 0.56, Math.PI / 4)
  l.box(LAMP_PAPER, 0.3, 0.38, 0.3, 0, 2.78, 0.56)
  p.box(LACQUER_D, 0.34, 0.05, 0.34, 0, 2.57, 0.56)
  if (!mobile) p.box(LACQUER, 0.03, 0.16, 0.03, 0, 2.48, 0.56)
}

/**
 * 黄杨绿篱：沿 arcs（俯视角 atan2(x, z)）在半径 R 上分段，每段 ≤ 1.6 m；顶缀小花丛（桌面档）。
 * 返回段的碰撞盒（挡穿行）。
 */
export function drawHedge(k: Kit, c: XZ, R: number, arcs: readonly (readonly [number, number])[], ground: (x: number, z: number) => number, mobile: boolean): MldObstacle[] {
  const obs: MldObstacle[] = []
  const D = 0.55
  const H = 0.72
  let idx = 0
  for (const [a0, a1] of arcs) {
    const n = Math.max(1, Math.ceil(((a1 - a0) * R) / (mobile ? 2.2 : 1.6)))
    for (let i = 0; i < n; i++) {
      const a = a0 + ((a1 - a0) * (i + 0.5)) / n
      const da = (a1 - a0) / n
      const x = c[0] + Math.sin(a) * R
      const z = c[1] + Math.cos(a) * R
      const L = 2 * R * Math.sin(da / 2) + 0.06
      // 切向 = (cos a, −sin a)；box 局部 x 沿切向 → ry = a
      const g = ground(x, z)
      k.block(idx % 2 ? BOX_GREEN : BOX_GREEN_D, L, H, D, x, g, z, a)
      if (!mobile && idx % 2 === 0) {
        const bc = BLOOMS[(idx / 2) % BLOOMS.length]
        k.block(bc, L * 0.5, 0.12, D * 0.7, x, g + H, z, a)
      }
      obs.push({ kind: 'box', x, z, hw: L / 2, hd: D / 2, rot: a, label: MOD_LABEL })
      idx++
    }
  }
  return obs
}

/**
 * 出口 V2 钩子：照片取件亭（占位）。朱漆框、米色墙、青瓦四坡顶，正面柜台窗 + 六格样片墙，顶上相机圆牌。
 * 文字留给 V2 接真招牌（图集不在本项目改）。返回碰撞盒。
 */
export function drawPhotoKiosk(k: Kit, lit: Kit, s: Spot, y: number, mobile: boolean): MldObstacle {
  const p = k.at(s.x, y, s.z, s.ry)
  const l = lit.at(s.x, y, s.z, s.ry)
  const W = 1.8
  const Dp = 1.3
  p.block(STONE_D, W + 0.2, 0.12, Dp + 0.2, 0, 0, 0)
  p.block(CREAM, W, 2.2, Dp, 0, 0.12, 0)
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) p.block(LACQUER, 0.12, 2.3, 0.12, sx * (W / 2 + 0.02), 0.12, sz * (Dp / 2 + 0.02))
  // 四坡青瓦顶 + 檐板
  p.box(LACQUER_D, W + 0.5, 0.1, Dp + 0.5, 0, 2.44, 0)
  p.cone(TEAL_D, (W + 0.6) * 0.72, 0.62, 4, 0, 2.48, 0, Math.PI / 4, 1, (Dp + 0.6) / (W + 0.6))
  // 正面（+z）：柜台窗（暗）+ 柜台板 + 六格样片
  p.box(0x3a2a24, 1.0, 0.7, 0.02, -0.25, 1.35, Dp / 2 + 0.01)
  p.box(LACQUER, 1.16, 0.08, 0.3, -0.25, 0.98, Dp / 2 + 0.12)
  // 样片墙：金框底板 + 六张样片（面片，夜里亮）
  const pics = [0x8fc4e8, 0xf4c9a0, 0xb8d89a, 0xf0a8b8, 0xa8c8f0, 0xf6e08a]
  p.box(GOLD, 0.56, 0.92, 0.03, 0.52, 1.42, Dp / 2 + 0.015)
  for (let i = 0; i < 6; i++) {
    const cx = 0.39 + (i % 2) * 0.26
    const cy = 1.72 - Math.floor(i / 2) * 0.3
    ;(mobile ? p : l).plane(pics[i], 0.2, 0.22, cx, cy, Dp / 2 + 0.035)
  }
  // 相机圆牌：金圈 + 黑机身 + 镜头（立在屋脊上，正反两面）
  p.cyl(GOLD, 0.05, 0.05, 0.3, 5, 0, 3.0, 0)
  // 圆牌盘面沿 +z 立起（cyl 绕 x 转 90°，底面在 z0）
  p.cyl(GOLD, 0.42, 0.42, 0.06, mobile ? 10 : 14, 0, 3.6, -0.04, 0, Math.PI / 2)
  p.cyl(CREAM, 0.37, 0.37, 0.08, mobile ? 10 : 14, 0, 3.6, -0.03, 0, Math.PI / 2)
  p.box(IRON, 0.36, 0.22, 0.1, 0, 3.58, 0.09)
  p.box(IRON, 0.1, 0.06, 0.1, -0.1, 3.72, 0.09)
  p.cyl(0x6a8ca8, 0.07, 0.07, 0.1, 8, 0, 3.58, 0.13, 0, Math.PI / 2)
  // 门前小灯（夜里亮）
  l.box(LAMP_PAPER, 0.16, 0.22, 0.16, W / 2 + 0.02, 2.0, Dp / 2 + 0.16)
  return { kind: 'box', x: s.x, z: s.z, hw: W / 2 + 0.1, hd: Dp / 2 + 0.25, rot: s.ry, label: MOD_LABEL }
}
