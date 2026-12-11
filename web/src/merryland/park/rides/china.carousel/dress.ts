/**
 * 旋转木马 100× 东方宫廷星海精雕构件与御苑陈设：
 * 1) 设施本体 5 钩子（由 lands/china/rides.ts carousel() 直接合批，零额外 DC）：
 *    - drawHorseDress：八角莲花鎏金圆盘基座 + 弧面流云宝鞍 + 双层垂坠绣毯金穗 + 御马羽冠额饰 + 鎏金璎珞马镫；
 *    - drawCanopyLace：双层祥云波浪雕花挂落 + 琉璃八角彩绘铭盾 + 垂坠水晶流苏；
 *    - drawMirrorBand：三层立雕鎏金拱框 + 深靛/孔雀/绯红绒面彩绘椭镜 + 外沿暖金星点灯珠环（lit）+ 琉璃珠帘；
 *    - drawPillarDress：中心八角镜柱螺旋鎏金壁柱 + 莲瓣须弥柱础与斗拱柱头 + 镜面云纹角饰；
 *    - drawCrown：攒尖重檐莲花宝座 + 镂空鎏金八角灯笼冠 + 顶端星芒宝珠 + 双层暖金光珠环（lit）。
 * 2) 周边御苑陈设（排队区绣帷灯廊、铸铁鎏金宫灯柱、桂林山水玉兰花坛、皇家御马留影画坊）。
 * 全部画进调用方给的桶：静态体进 k（toon / cutout），夜里要亮的灯体进 lit（night 槽；移动档 lit === k 走夜灯变体）。
 */
import * as THREE from 'three'
import type { Bucket, Kit } from '../../../kit.ts'
import type { MldObstacle } from '../../../contract.ts'
import type { XZ } from '../../survey.ts'
import { mazeAt, type MazeBox, type Spot } from './layout.ts'

// ── 东方御苑宫廷色板（反 AI 味：拒绝荧光紫青，严守暖金/朱漆/孔雀青/暖玉/深靛/琥珀暖灯） ──
const LACQUER = 0xb52a24
const LACQUER_D = 0x7c1b1a
const VELVET_WINE = 0x5c1828
const GOLD = 0xdfb254
const GOLD_HI = 0xf4d686
const GOLD_DARK = 0xa87a2c
const TEAL = 0x1b6e5c
const TEAL_D = 0x134e44
const TEAL_HI = 0x2e8e7a
const STONE = 0xefe9dc
const STONE_D = 0xc7bfb0
const SILK_APRICOT = 0xecd08c
const SILK_CRIMSON = 0xb9352b
const IRON = 0x23262e
const LANTERN_GLOW = 0xffcb78
const LANTERN_RED = 0xe84c32
const BULB_WARM = 0xffe59e
const LAMP_PAPER = 0xffe0a4
const BOX_GREEN = 0x457335
const BOX_GREEN_D = 0x325a27
const BOX_GREEN_HI = 0x5f8f46
const BLOOMS = [0xf5d77a, 0xfff3e2, 0xe89ab0, 0xf2c86b] as const
const CREAM = 0xf4ede0
const INDIGO_DEEP = 0x162447

export const MOD_LABEL = 'mod:china.carousel'

const TAU = Math.PI * 2
const LACE_GOLD = GOLD
const LACE_CREAM = 0xf6ead0
const SHIELD_WINE = 0x731d38
const SHIELD_TEAL = TEAL
const BLANKET_CRIMSON = 0xc8362b
const BLANKET_TEAL = TEAL
const MIRROR_VELVET = [INDIGO_DEEP, VELVET_WINE, TEAL_D] as const

// ── 共享雕花母片几何（零重复分配，高轮廓性价比） ─────────────────────────────────

/** 柔和五段弧形祥云波浪扇片（3 △，尖圆润垂落，法线 +z，告别粗糙大三角锯齿）。 */
const SCALLOP = (() => {
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute([
    0, 0, 0, -0.27, 0, 0, -0.20, -0.21, 0,
    0, 0, 0, -0.20, -0.21, 0, 0, -0.32, 0,
    0, 0, 0, 0, -0.32, 0, 0.20, -0.21, 0,
    0, 0, 0, 0.20, -0.21, 0, 0.27, 0, 0,
  ], 3))
  g.computeVertexNormals()
  return g
})()

/** 巴洛克×中式八角如意铭盾（4 △ 阶梯盾形轮廓，尖朝下）。 */
const SHIELD = (() => {
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute([
    0, 0, 0, -0.27, 0.02, 0, -0.23, -0.34, 0,
    0, 0, 0, -0.23, -0.34, 0, 0, -0.62, 0,
    0, 0, 0, 0, -0.62, 0, 0.23, -0.34, 0,
    0, 0, 0, 0.23, -0.34, 0, 0.27, 0.02, 0,
  ], 3))
  g.computeVertexNormals()
  return g
})()

/** 垂坠水晶珠：4 经 2 纬低段球（8 △，与原棱珠同面数不吃预算；平滑法线成圆润珠光）。 */
const DROP = new THREE.SphereGeometry(1, 4, 2)
const MIRROR_ARCH = new THREE.RingGeometry(0.42, 0.50, 8, 1, 0, Math.PI)
const MIRROR_HALF = new THREE.CircleGeometry(0.42, 8, 0, Math.PI)

/** 弧面垂坠绣毯梯形折片（2 △，带立体微倾，替代生硬垂直平面）。 */
const DRAPE = (() => {
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute([
    -0.28, 0.20, 0, 0.28, 0.20, 0, 0.22, -0.20, 0.055,
    -0.28, 0.20, 0, 0.22, -0.20, 0.055, -0.22, -0.20, 0.055,
  ], 3))
  g.computeVertexNormals()
  return g
})()

/**
 * 伞檐外圈祥云波浪鎏金挂落 + 八角双层彩绘琉璃铭盾 + 水晶流苏珠坠。
 * r = 檐口外接半径，y = 檐口高。桌面 ≤ 860△，移动 ≤ 220△。
 */
export function drawCanopyLace(k: Kit, r: number, y: number, mobile: boolean): void {
  const corner = (j: number): [number, number] => {
    const a = ((j + 0.5) / 8) * TAU
    return [Math.sin(a) * r, Math.cos(a) * r]
  }
  const per = mobile ? 3 : 6
  for (let j = 0; j < 8; j++) {
    const [ax, az] = corner(j)
    const [bx, bz] = corner(j + 1)
    const na = ((j + 1) / 8) * TAU
    const len = Math.hypot(bx - ax, bz - az)
    // 檐口双线金眉
    k.box(LACE_GOLD, len, 0.075, 0.07, (ax + bx) / 2, y + 0.02, (az + bz) / 2, na)
    if (!mobile) k.plane(GOLD_HI, len, 0.04, (ax + bx) / 2 + Math.sin(na) * 0.045, y - 0.04, (az + bz) / 2 + Math.cos(na) * 0.045, na)
    for (let i = 0; i < per; i++) {
      const f = (i + 0.5) / per
      const x = ax + (bx - ax) * f
      const z = az + (bz - az) * f
      k.geo(LACE_GOLD, SCALLOP, x, y - 0.01, z, na, 0, 0, 1.02, false)
      if (!mobile) {
        k.geo(i % 2 ? LACE_CREAM : TEAL_HI, SCALLOP, x + Math.sin(na) * 0.015, y - 0.045, z + Math.cos(na) * 0.015, na, 0, 0, 0.62, false)
        k.geo(GOLD_HI, DROP, x, y - 0.37, z, 0, 0, 0, 0.045, false)
      }
    }
    // 转角双层八角琉璃铭盾 + 翘角风铃坠
    const ca = ((j + 0.5) / 8) * TAU
    const cx = Math.sin(ca) * r
    const cz = Math.cos(ca) * r
    k.geo(LACE_GOLD, SHIELD, cx, y - 0.06, cz, ca, 0, 0, 1.05, false)
    k.geo(j % 2 ? SHIELD_WINE : SHIELD_TEAL, SHIELD, cx + Math.sin(ca) * 0.018, y - 0.12, cz + Math.cos(ca) * 0.018, ca, 0, 0, 0.72, false)
    k.geo(GOLD_HI, DROP, cx + Math.sin(ca) * 0.03, y - 0.32, cz + Math.cos(ca) * 0.03, 0, 0, 0, 0.068, false)
    if (!mobile) k.geo(LANTERN_GLOW, DROP, cx, y - 0.73, cz, 0, 0, 0, 0.055, false)
  }
}

/** 多层重檐莲花宝座 + 镂空鎏金八角灯笼冠 + 璀璨星芒宝珠 + 双层暖金光珠环（topY = octRoof 返回顶高）。 */
export function drawCrown(k: Kit, lit: Kit, topY: number, mobile: boolean): void {
  // 莲花须弥宝座两层
  k.cyl(GOLD_DARK, 0.72, 0.54, 0.22, 8, 0, topY - 0.38, 0, Math.PI / 8, 0, 0, true)
  k.cyl(LACE_GOLD, 0.52, 0.38, 0.28, 8, 0, topY - 0.16, 0, Math.PI / 8)
  // 镂空八角灯笼冠体 + 金尖顶
  lit.cyl(BULB_WARM, 0.42, 0.34, 0.32, 8, 0, topY + 0.12, 0, Math.PI / 8, 0, 0, true)
  k.cone(LACE_GOLD, 0.36, 0.44, 8, 0, topY + 0.44, 0, Math.PI / 8)
  // 顶端鎏金宝珠 + 星芒细刺
  k.ball(GOLD_HI, 0.23, 0, topY + 0.98, 0, mobile ? 6 : 8, mobile ? 4 : 5)
  lit.cyl(BULB_WARM, 0.76, 0.76, 0.08, 8, 0, topY - 0.40, 0, Math.PI / 8, 0, 0, true)
  if (!mobile) {
    // 冠周八棱金肋 + 16 颗暖金星珠双层环（lit）
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * TAU
      k.box(GOLD_HI, 0.045, 0.42, 0.045, Math.sin(a) * 0.44, topY + 0.28, Math.cos(a) * 0.44, a)
      lit.geo(BULB_WARM, DROP, Math.sin(a) * 0.78, topY - 0.22, Math.cos(a) * 0.78, 0, 0, 0, 0.068, false)
      const a2 = a + Math.PI / 8
      lit.geo(LANTERN_GLOW, DROP, Math.sin(a2) * 0.54, topY + 0.48, Math.cos(a2) * 0.54, 0, 0, 0, 0.052, false)
    }
  }
}

/** 中心八角镜柱精雕：八根鎏金雕花壁柱 + 皇宫镂空金窗棂格（破除夜间镜板白块过曝）+ 三层莲瓣须弥柱础与斗拱柱头。 */
export function drawPillarDress(k: Kit, deck: number, mobile: boolean): void {
  for (let i = 0; i < 8; i++) {
    const a = Math.PI / 8 + (i * Math.PI) / 4
    const px = Math.sin(a) * 1.82
    const pz = Math.cos(a) * 1.82
    k.box(LACE_GOLD, 0.12, 4.72, 0.12, px, deck + 2.71, pz, a)
    // 镜面外罩镂空宫廷暗金窗棂格（覆盖 rides.ts neon 镜板 r+0.06，桌面/移动双档彻底消除夜间纯白死块！）
    const ma = (i / 8) * TAU
    const mr = 1.75 * Math.cos(Math.PI / 8) + 0.082
    const mt = k.at(Math.sin(ma) * mr, deck + 2.9, Math.cos(ma) * mr, ma)
    if (!mobile) {
      // 上下鎏金柱箍 + 中段如意环结
      k.box(GOLD_HI, 0.18, 0.10, 0.18, px, deck + 1.55, pz, a)
      k.box(GOLD_HI, 0.18, 0.10, 0.18, px, deck + 3.95, pz, a)
      for (const my of [-0.56, 0, 0.56]) mt.box(GOLD_DARK, 0.84, 0.045, 0.03, 0, my, 0)
      for (const mx of [-0.22, 0.22]) mt.box(GOLD_DARK, 0.04, 1.82, 0.03, mx, 0, 0)
      mt.box(LACQUER_D, 0.24, 0.24, 0.032, 0, 0, 0.004, 0, 0, Math.PI / 4)
      mt.geo(GOLD_HI, DROP, 0, 1.12, 0, 0, 0, 0, 0.062, false)
    } else {
      // 移动档精简十字金棂 + 朱红菱芯（192△，破除移动夜景白块）
      mt.box(GOLD_DARK, 0.82, 0.055, 0.028, 0, 0, 0)
      mt.box(GOLD_DARK, 0.055, 1.80, 0.028, 0, 0, 0)
    }
  }
  k.cyl(LACE_GOLD, 1.94, 1.88, 0.16, 8, 0, deck + 0.28, 0, Math.PI / 8, 0, 0, true)
  k.cyl(LACE_GOLD, 1.80, 1.86, 0.16, 8, 0, deck + 4.86, 0, Math.PI / 8, 0, 0, true)
  if (!mobile) {
    k.cyl(STONE, 2.02, 1.92, 0.18, 8, 0, deck + 0.04, 0, Math.PI / 8, 0, 0, true)
    k.cyl(GOLD_DARK, 1.88, 1.74, 0.18, 8, 0, deck + 5.04, 0, Math.PI / 8, 0, 0, true)
  }
}

/**
 * 皇家御马盛装精雕（rides.ts 实例化 ×24 桌面 / ×10 移动；桌面 ≤ 236△/马，移动 ≤ 54△/马）：
 * - 马蹄下双层阶梯八角莲花鎏金圆台基座（消除浮空感）
 * - 流云弧面深绯丝绒宝鞍 + 鎏金卷云前桥 & 翘起莲瓣后靠背
 * - 双层立体微倾垂坠绣毯（孔雀青底毯 + 朱红菱格上毯 + 鎏金流苏边）
 * - 御马羽冠额饰 + 颈部鎏金璎珞项圈 + 双侧马镫与胸鞦金链
 */
export function drawHorseDress(h: Kit, desktop: boolean): void {
  // 马蹄下八角莲花鎏金底盘（消除“飘在杆上”的廉价塑料感）
  h.cyl(GOLD_DARK, 0.48, 0.44, 0.055, 8, 0, -0.64, 0, Math.PI / 8)
  if (!desktop) {
    // 移动档紧凑精雕（≤ 54△）：双面微倾彩绘绣毯 + 鎏金胸环 + 金鞍桥
    h.geo(BLANKET_TEAL, DRAPE, -0.08, 0.04, 0.175, 0, 0, 0, 1, false)
    h.geo(BLANKET_CRIMSON, DRAPE, -0.08, 0.04, -0.175, Math.PI, 0, 0, 1, false)
    h.box(GOLD_HI, 0.10, 0.12, 0.24, 0.14, 0.34, 0)
    h.box(LACE_GOLD, 0.05, 0.28, 0.28, 0.48, 0.06, 0, 0, 0, -0.3)
    return
  }
  // 桌面档内层鎏金高台盘
  h.cyl(GOLD_HI, 0.36, 0.34, 0.03, 8, 0, -0.585, 0, Math.PI / 8)

  // 流云弧面御鞍：深绯丝绒座垫 + 鎏金前桥 + 上翘莲瓣后靠背
  h.box(VELVET_WINE, 0.44, 0.09, 0.38, -0.06, 0.29, 0)
  h.box(GOLD_HI, 0.10, 0.14, 0.24, 0.16, 0.37, 0, 0, 0, 0.24)
  h.box(VELVET_WINE, 0.12, 0.16, 0.34, -0.30, 0.36, 0, 0, 0, -0.28)
  h.box(LACE_GOLD, 0.05, 0.17, 0.36, -0.35, 0.37, 0, 0, 0, -0.28)

  // 双层立体微倾垂坠绣毯（孔雀青底毯 + 朱红上毯 + 鎏金流苏压边）
  h.geo(BLANKET_TEAL, DRAPE, -0.06, 0.02, 0.18, 0, 0, 0, 1.06, false)
  h.geo(BLANKET_TEAL, DRAPE, -0.06, 0.02, -0.18, Math.PI, 0, 0, 1.06, false)
  h.geo(BLANKET_CRIMSON, DRAPE, -0.06, 0.06, 0.195, 0, 0, 0, 0.80, false)
  h.geo(BLANKET_CRIMSON, DRAPE, -0.06, 0.06, -0.195, Math.PI, 0, 0, 0.80, false)
  h.plane(GOLD_HI, 0.48, 0.045, -0.06, -0.16, 0.235, 0, 0.14)
  h.plane(GOLD_HI, 0.48, 0.045, -0.06, -0.16, -0.235, Math.PI, 0.14)

  // 鎏金马镫 + 皮带（双侧）
  for (const e of [-1, 1]) {
    h.box(0x5a2e20, 0.028, 0.22, 0.022, -0.02, 0.12, e * 0.21)
    h.box(GOLD_HI, 0.055, 0.12, 0.032, -0.02, -0.02, e * 0.22)
  }

  // 御马羽冠额饰 + 颈部鎏金璎珞胸鞦 + 胸前金铃宝珠
  h.box(LACE_GOLD, 0.06, 0.26, 0.30, 0.49, 0.07, 0, 0, 0, -0.34)
  h.geo(GOLD_HI, DROP, 0.56, -0.06, 0, 0, 0, 0, 0.055, false)
  h.box(GOLD_HI, 0.09, 0.14, 0.05, 0.78, 0.90, 0, 0, 0, 0.22)
  h.geo(BLANKET_CRIMSON, DROP, 0.80, 1.01, 0, 0, 0, 0, 0.048, false)
}

/**
 * 实景核心记忆点：檐口 16 面三层立雕鎏金拱券彩绘镜板带 + 暖金星点灯珠环（lit）+ 琉璃垂珠帘。
 * r = 边平面半径，y = 拱券起拱线高。桌面 ≤ 1380△，移动档跳过守预算。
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
      // 外鎏金框 + 内深绒古铜底 + 拱券鎏金顶框 + 立雕如意宝相金菱纹（严禁整面进 lit 造成纯白过曝！）
      t.plane(LACE_GOLD, 1.04, 0.44, 0, -0.20, 0)
      t.plane(velvet, 0.88, 0.34, 0, -0.20, 0.012)
      t.geo(LACE_GOLD, MIRROR_ARCH, 0, 0, 0.006, 0, 0, 0, 1.04, false)
      t.geo(velvet, MIRROR_HALF, 0, 0, 0.012, 0, 0, 0, 1.02, false)
      // 内嵌复古鎏金花饰细框与宝相菱纹（白昼古雅立体、夜晚零过曝白块）
      t.plane(GOLD_DARK, 0.72, 0.22, 0, -0.20, 0.018)
      t.plane(INDIGO_DEEP, 0.64, 0.16, 0, -0.20, 0.022)
      t.box(GOLD_HI, 0.14, 0.14, 0.018, 0, -0.02, 0.022, 0, 0, Math.PI / 4)
      // 拱券外沿 5 颗精致暖金星点灯珠（克制 pinpoint 暖光，告别白纸块）
      for (let b = 0; b < 5; b++) {
        const ba = (b / 4) * Math.PI
        l.geo(LANTERN_GLOW, DROP, Math.cos(ba) * 0.53, Math.sin(ba) * 0.53, 0.028, 0, 0, 0, 0.034, false)
      }
      // 镜下三串琉璃金丝垂珠
      for (const cx of [-0.34, 0, 0.34]) {
        t.plane(GOLD_HI, 0.016, 0.14, cx, -0.49, 0.012)
        t.geo(LACE_CREAM, DROP, cx, -0.59, 0.014, 0, 0, 0, 0.042, false)
      }
      idx++
    }
  }
}

// ── 周边御苑陈设（彻底洗掉工地红棚 / 绿方砖 / 廉价格子亭，严格守 4950△ / 2450△ 预算） ──

/** 遮阳廊尺寸。 */
export const PERGOLA = {
  /** 立柱离迷宫外栏外移。 */
  out: 0.3,
  /** 柱高（地面 → 枋底）。 */
  colH: 3.7,
  /** 帆布檐口高（枋顶）与屋脊抬升。 */
  ridge: 0.55,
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
 * 御苑绣帷灯廊（取代旧“工地红棚”）：
 * 汉白玉雕花柱础 + 朱漆立柱 + 鎏金斗拱 + 青绿描金额枋 + 双坡典雅绯红/杏金彩绸帷幔 +
 * 柔美波浪鎏金垂幔 + 枋下立体八角绢面鎏金宫灯（lit 暖光）。
 */
export function drawPergola(
  k: Kit, lit: Kit, m: MazeBox, ground: (x: number, z: number) => number, skip: (x: number, z: number) => boolean, mobile: boolean,
): PergolaOut {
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
      // 汉白玉双层莲花柱础
      k.block(STONE_D, 0.38, 0.14, 0.38, x, g, z)
      if (!mobile) k.cyl(STONE, 0.18, 0.14, 0.12, 6, x, g + 0.14, z)
      k.cyl(LACQUER, 0.11, 0.10, top - g - 0.24, seg, x, g + 0.24, z, 0, 0, 0, true)
      if (!mobile) {
        // 柱头鎏金斗拱 + 青绿雀替托饰
        k.block(GOLD, 0.30, 0.10, 0.30, x, top - 0.16, z)
        k.block(TEAL, 0.44, 0.08, 0.18, x, top - 0.06, z)
      }
      cols.push([x, z])
    }
  }
  // 青绿描金额枋（沿长轴两条）
  const ry = Math.atan2(-m.u[1], m.u[0])
  const len = s1 - s0 + 0.7
  for (const t of [t0, t1]) {
    const [x, z] = mazeAt(m, (s0 + s1) / 2, t)
    k.box(TEAL_D, len, 0.22, 0.17, x, top + 0.05, z, ry)
    k.box(GOLD, len, 0.045, 0.185, x, top - 0.03, z, ry)
  }
  // 横椽（沿短轴）
  const nr = Math.max(2, Math.round((s1 - s0) / (mobile ? 3.5 : 2.2)))
  for (let i = 0; i <= nr; i++) {
    const [x, z] = mazeAt(m, s0 + ((s1 - s0) * i) / nr, m.width / 2)
    k.box(TEAL, 0.08, 0.08, t1 - t0 + 0.16, x, top + 0.13, z, ry)
  }
  // 绣帷双坡顶 + 翘檐彩绸垂幔
  const eave = top + 0.17
  const ridgeY = eave + PERGOLA.ridge
  const bays = rows - 1
  for (let i = 0; i < bays; i++) {
    const sa = s0 + ((s1 - s0) * i) / bays + 0.04
    const sb = s0 + ((s1 - s0) * (i + 1)) / bays - 0.04
    const c0 = i % 2 ? SILK_CRIMSON : SILK_APRICOT
    const c1 = i % 2 ? SILK_APRICOT : SILK_CRIMSON
    const P = (s: number, t: number, y: number) => {
      const [x, z] = mazeAt(m, s, t)
      return V(x, y, z)
    }
    const tm = m.width / 2
    tris(k.bucket, c0, [P(sa, t0 - 0.16, eave), P(sb, t0 - 0.16, eave), P(sb, tm, ridgeY), P(sa, t0 - 0.16, eave), P(sb, tm, ridgeY), P(sa, tm, ridgeY)])
    tris(k.bucket, c1, [P(sa, tm, ridgeY), P(sb, tm, ridgeY), P(sb, t1 + 0.16, eave), P(sa, tm, ridgeY), P(sb, t1 + 0.16, eave), P(sa, t1 + 0.16, eave)])
    // 柔美绣金垂幔（梯形波浪荷叶边，告别刺眼大锯齿）
    const step = mobile ? 1.15 : 0.72
    const n = Math.max(2, Math.round((sb - sa) / step))
    for (const t of [t0 - 0.16, t1 + 0.16]) {
      const fl: THREE.Vector3[] = []
      const flGold: THREE.Vector3[] = []
      for (let j = 0; j < n; j++) {
        const a = sa + ((sb - sa) * j) / n
        const b = sa + ((sb - sa) * (j + 1)) / n
        const a1 = a + (b - a) * 0.18
        const b1 = b - (b - a) * 0.18
        const quad = [
          P(a, t, eave), P(b, t, eave), P(b1, t, eave - 0.24),
          P(a, t, eave), P(b1, t, eave - 0.24), P(a1, t, eave - 0.24),
        ]
        ;(j % 2 ? flGold : fl).push(...quad)
      }
      tris(k.bucket, i % 2 ? SILK_APRICOT : SILK_CRIMSON, fl)
      tris(k.bucket, GOLD, flGold)
    }
  }
  // 鎏金屋脊宝线
  {
    const [x, z] = mazeAt(m, (s0 + s1) / 2, m.width / 2)
    k.box(GOLD, len - 0.4, 0.07, 0.09, x, ridgeY + 0.02, z, ry)
  }
  // 立体八角绢面宫灯串（每 1.8m / 移动 3.0m 一盏，精致不堆数）
  const gap = mobile ? 3.0 : 1.8
  const nl = Math.floor((s1 - s0 - 0.6) / gap)
  for (const t of [t0, t1]) {
    for (let i = 0; i <= nl; i++) {
      const s = s0 + 0.3 + ((s1 - s0 - 0.6) * i) / Math.max(1, nl)
      const [x, z] = mazeAt(m, s, t)
      palaceLanternSmall(k, lit, x, top - 0.12, z, mobile)
    }
  }
  return { cols, top }
}

/** 立体六角绢面鎏金小宫灯（吊在 y 下）：金吊杆 + 翘盖 + 暖橘红绢面（lit）+ 金底托 + 垂穗。 */
function palaceLanternSmall(k: Kit, lit: Kit, x: number, y: number, z: number, mobile: boolean): void {
  if (!mobile) {
    k.box(IRON, 0.02, 0.14, 0.02, x, y - 0.07, z)
    k.cone(TEAL_D, 0.19, 0.09, 6, x, y - 0.18, z)
  }
  lit.cyl(LANTERN_RED, 0.14, 0.15, 0.25, mobile ? 5 : 6, x, y - 0.43, z, 0, 0, 0, true)
  if (!mobile) {
    k.cyl(GOLD, 0.145, 0.12, 0.04, 6, x, y - 0.47, z)
    k.geo(GOLD_HI, DROP, x, y - 0.56, z, 0, 0, 0, 0.036, false)
  }
}

/** 御苑铸铁鎏金宫灯柱：花瓶形须弥石座 + 螺旋金箍灯杆 + 卷草挑臂 + 飞檐六角琉璃宫灯（lit 暖黄绢面）。 */
export function drawLampPost(k: Kit, lit: Kit, x: number, y: number, z: number, face: number, mobile: boolean): void {
  const p = k.at(x, y, z, face)
  const l = lit.at(x, y, z, face)
  p.block(STONE_D, 0.44, 0.16, 0.44, 0, 0, 0)
  p.cyl(STONE, 0.18, 0.13, 0.18, 6, 0, 0.16, 0)
  p.cyl(IRON, 0.095, 0.068, 3.05, mobile ? 5 : 6, 0, 0.34, 0, 0, 0, 0, true)
  if (!mobile) {
    p.cyl(GOLD, 0.10, 0.09, 0.07, 6, 0, 1.15, 0)
    p.cyl(GOLD, 0.085, 0.085, 0.07, 6, 0, 2.95, 0)
    p.geo(GOLD_HI, DROP, 0, 3.52, 0, 0, 0, 0, 0.07, false)
  }
  // 铁艺卷草挑臂（朝 +z）
  p.box(IRON, 0.05, 0.05, 0.66, 0, 3.30, 0.30)
  if (!mobile) p.box(GOLD_DARK, 0.04, 0.28, 0.04, 0, 3.16, 0.10, 0, 0.62)
  // 飞檐六角琉璃宫灯
  p.cone(TEAL_D, 0.30, 0.20, 6, 0, 3.02, 0.58)
  l.cyl(LAMP_PAPER, 0.18, 0.21, 0.38, mobile ? 5 : 6, 0, 2.64, 0.58, 0, 0, 0, true)
  p.cyl(LACQUER_D, 0.22, 0.18, 0.06, 6, 0, 2.58, 0.58)
  if (!mobile) p.geo(LACQUER, DROP, 0, 2.46, 0.58, 0, 0, 0, 0.05, false)
}

/**
 * 桂林山水玉兰花坛（彻底消灭“绿方砖顶贴彩方块”）：
 * 白石雕花矮围缘 + 自然错落的曲面灌木球簇（深浅三绿起伏）+ 金桂与粉白山茶花簇。
 * 保持完全一致的碰撞盒契约（挡穿行、不越界）。
 */
export function drawHedge(
  k: Kit, c: XZ, R: number, arcs: readonly (readonly [number, number])[], ground: (x: number, z: number) => number, mobile: boolean,
): MldObstacle[] {
  const obs: MldObstacle[] = []
  const D = 0.56
  const H = 0.72
  let idx = 0
  for (const [a0, a1] of arcs) {
    const n = Math.max(1, Math.ceil(((a1 - a0) * R) / (mobile ? 2.3 : 1.75)))
    for (let i = 0; i < n; i++) {
      const a = a0 + ((a1 - a0) * (i + 0.5)) / n
      const da = (a1 - a0) / n
      const x = c[0] + Math.sin(a) * R
      const z = c[1] + Math.cos(a) * R
      const L = 2 * R * Math.sin(da / 2) + 0.06
      const g = ground(x, z)
      // 汉白玉双层雕花矮花池石缘
      k.block(STONE_D, L + 0.04, 0.10, D + 0.04, x, g, z, a)
      k.block(STONE, L, 0.18, D, x, g + 0.10, z, a)
      if (mobile) {
        k.block(idx % 2 ? BOX_GREEN : BOX_GREEN_D, L * 0.92, 0.44, D * 0.86, x, g + 0.26, z, a)
      } else {
        // 错落高低层次灌木叶簇 + 桂林玉兰亭亭杯状花冠（彻底消除“绿球毛毛虫”感）
        const t = k.at(x, g + 0.26, z, a)
        const cA = idx % 3 === 0 ? BOX_GREEN_HI : idx % 2 ? BOX_GREEN : BOX_GREEN_D
        const cB = idx % 2 ? BOX_GREEN_D : BOX_GREEN
        t.ball(cA, 0.30, -L * 0.24, 0.22 + (idx % 2) * 0.06, 0.02, 5, 4, 0.78, Math.max(0.75, L * 0.44), 0.76)
        t.ball(cB, 0.26, L * 0.22, 0.18 + ((idx + 1) % 2) * 0.05, -0.02, 5, 4, 0.74, Math.max(0.68, L * 0.42), 0.72)
        // 每两段抽枝怒放一株辨识度极高的象牙白/粉晕玉兰花杯（暗木花枝 + 四瓣玉杯 + 金蕊）
        if (idx % 2 === 0) {
          const bx = idx % 4 === 0 ? -L * 0.08 : L * 0.08
          const stemH = 0.52 + (idx % 3) * 0.07
          t.cyl(0x523928, 0.028, 0.018, stemH, 4, bx, 0.16, 0)
          const petalC = idx % 4 === 0 ? 0xfff6ea : 0xf7dde4
          t.cone(petalC, 0.15, 0.18, 5, bx, 0.16 + stemH + 0.08, 0, 0, 1, 1)
          t.geo(0xf6c963, DROP, bx, 0.16 + stemH + 0.10, 0, 0, 0, 0, 0.055, false)
          // 旁边点缀一朵含苞玉兰花蕾
          t.geo(0xfff0dc, DROP, bx + 0.24, 0.44, 0.06, 0, 0, 0.2, 0.075, false)
        }
      }
      obs.push({ kind: 'box', x, z, hw: L / 2, hd: D / 2, rot: a, label: MOD_LABEL })
      idx++
    }
  }
  return obs
}

/**
 * 皇家御马留影画坊（出口 V2 钩子：现已升级为可按 F 真实交互的「御马典藏阁 & 9:16 烫金票根画坊」）：
 * 汉白玉台基 + 朱漆金柱轩窗 + 重檐孔雀绿琉璃顶 + 暖光橱窗烫金样片墙（lit）+ 鎏金复古相机雕花圆牌 + 门前成对红宫灯。
 */
export function drawPhotoKiosk(k: Kit, lit: Kit, s: Spot, y: number, mobile: boolean): MldObstacle {
  const p = k.at(s.x, y, s.z, s.ry)
  const l = lit.at(s.x, y, s.z, s.ry)
  const W = 1.9
  const Dp = 1.35
  // 须弥白石台基 + 瓷白粉墙 + 四角朱漆金柱
  p.block(STONE_D, W + 0.24, 0.14, Dp + 0.24, 0, 0, 0)
  p.block(CREAM, W, 2.24, Dp, 0, 0.14, 0)
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      p.block(LACQUER, 0.13, 2.34, 0.13, sx * (W / 2 + 0.02), 0.14, sz * (Dp / 2 + 0.02))
      if (!mobile) p.block(GOLD, 0.17, 0.08, 0.17, sx * (W / 2 + 0.02), 2.36, sz * (Dp / 2 + 0.02))
    }
  }
  // 青绿描金额枋 + 重檐孔雀绿琉璃四坡顶 + 金宝顶
  p.box(TEAL_D, W + 0.44, 0.14, Dp + 0.44, 0, 2.46, 0)
  p.box(GOLD, W + 0.48, 0.04, Dp + 0.48, 0, 2.38, 0)
  p.cone(TEAL, (W + 0.65) * 0.72, 0.56, 4, 0, 2.52, 0, Math.PI / 4, 1, (Dp + 0.65) / (W + 0.65))
  if (!mobile) p.cone(TEAL_D, (W + 0.22) * 0.70, 0.36, 4, 0, 2.86, 0, Math.PI / 4, 1, (Dp + 0.22) / (W + 0.22))

  // 正面（+z）：暖光雕花轩窗柜台 + 朱漆金边台面
  p.box(INDIGO_DEEP, 1.04, 0.74, 0.03, -0.26, 1.40, Dp / 2 + 0.01)
  l.plane(LAMP_PAPER, 0.90, 0.58, -0.26, 1.42, Dp / 2 + 0.03)
  if (!mobile) {
    // 窗棂金十字花格
    p.box(GOLD, 0.94, 0.03, 0.03, -0.26, 1.42, Dp / 2 + 0.04)
    p.box(GOLD, 0.03, 0.62, 0.03, -0.26, 1.42, Dp / 2 + 0.04)
  }
  p.box(LACQUER, 1.22, 0.08, 0.34, -0.26, 1.00, Dp / 2 + 0.14)
  p.box(GOLD, 1.24, 0.03, 0.36, -0.26, 1.05, Dp / 2 + 0.14)

  // 鎏金限定样片展柜（4 张瓷白/鎏金/九色鹿/朱红夜宴亮面样片，白昼夜晚皆清晰诱人）
  p.box(GOLD, 0.62, 1.02, 0.035, 0.54, 1.46, Dp / 2 + 0.015)
  p.box(0x2a3552, 0.54, 0.94, 0.03, 0.54, 1.46, Dp / 2 + 0.024)
  const cardTops = [0x4c8ab8, 0xffd272, 0x4cc7ad, 0xe86b54]
  const cardBots = [0xfcf3de, 0xf6e6c4, 0xe5f2ec, 0xf5dfcf]
  for (let i = 0; i < 4; i++) {
    const cx = 0.42 + (i % 2) * 0.24
    const cy = 1.68 - Math.floor(i / 2) * 0.44
    p.plane(GOLD_HI, 0.22, 0.37, cx, cy, Dp / 2 + 0.036)
    ;(mobile ? p : l).plane(cardBots[i], 0.19, 0.34, cx, cy, Dp / 2 + 0.042)
    ;(mobile ? p : l).plane(cardTops[i], 0.17, 0.19, cx, cy + 0.06, Dp / 2 + 0.047)
    if (!mobile) p.plane(LACQUER, 0.055, 0.055, cx + 0.045, cy - 0.10, Dp / 2 + 0.049)
  }

  // 屋脊双面鎏金复古相机雕花徽章圆牌（正反双面浮雕，任何角度绝不出现“无图案纯黄圆盘”！）
  const badgeY = mobile ? 3.55 : 3.72
  p.cyl(GOLD, 0.05, 0.05, 0.36, 5, 0, badgeY - 0.55, 0)
  p.cyl(GOLD, 0.44, 0.44, 0.06, mobile ? 10 : 12, 0, badgeY, -0.03, 0, Math.PI / 2)
  p.cyl(INDIGO_DEEP, 0.37, 0.37, 0.08, mobile ? 10 : 12, 0, badgeY, -0.04, 0, Math.PI / 2)
  for (const dir of [-1, 1]) {
    if (mobile && dir < 0) continue
    const oz = dir > 0 ? 0.065 : -0.065
    p.box(GOLD_HI, 0.34, 0.21, 0.03, 0, badgeY - 0.02, oz)
    p.box(GOLD_HI, 0.10, 0.055, 0.03, -0.09 * dir, badgeY + 0.11, oz)
    p.cyl(INDIGO_DEEP, 0.085, 0.085, 0.025, 8, 0, badgeY - 0.02, oz + dir * 0.012, 0, Math.PI / 2)
    l.cyl(LANTERN_GLOW, 0.055, 0.055, 0.025, 8, 0, badgeY - 0.02, oz + dir * 0.026, 0, Math.PI / 2)
  }

  // 门前成对六角鎏金红宫灯（带飞檐帽 + 暖红绢身 + 金底托，告别纯色圆柱）
  for (const sx of [-1, 1]) {
    if (mobile && sx < 0) continue
    const lx = sx * (W / 2 + 0.06)
    const lz = Dp / 2 + 0.18
    if (!mobile) p.cone(TEAL_D, 0.15, 0.08, 6, lx, 2.22, lz)
    l.cyl(LANTERN_RED, 0.10, 0.11, 0.22, 6, lx, 1.98, lz)
    if (!mobile) {
      p.cyl(GOLD, 0.12, 0.10, 0.035, 6, lx, 1.95, lz)
      p.geo(GOLD_HI, DROP, lx, 1.88, lz, 0, 0, 0, 0.032, false)
    }
  }
  return { kind: 'box', x: s.x, z: s.z, hw: W / 2 + 0.1, hd: Dp / 2 + 0.25, rot: s.ry, label: MOD_LABEL }
}
