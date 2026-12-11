/**
 * 欢乐中国城正门精雕蹲坐石狮（IDOK-644）：明清官式「左雄右雌」——雄狮右前爪踏锦带绣球，雌狮左前爪护仰头幼狮。
 *
 * - 全部经 p.k 合进 china 静态桶（顶点色合批，0 新增 DrawCall）；面朝局部 +z，底面 y = 0。
 * - 桌面档：四层须弥座（圭角 / 覆莲 / 开光束腰 / 仰莲 + 上枋）+ 朱红鎏金狮毯 + 雕刻狮躯 + 三层螺髻卷鬃 + 绶带金铃 +
 *   三缕云纹大尾。
 * - 低档：保留雌雄区分与神韵的精简版。
 * - 坡肩落位：占地下探 s > 0.02 m 时用深石裙座实心下探 s + 0.18 m，防止台边放坡处悬空。
 *
 * 局部坐标约定：狮子自身的右侧 = 局部 −x，左侧 = 局部 +x（面朝 +z）。
 * 门前布置按建筑礼制，雄狮在门轴的局部 +x 一侧、雌狮在 −x 一侧，所以雄狮头部向 −x、雌狮向 +x 微偏 0.08 rad 迎客。
 */
import * as THREE from 'three'
import type {Kit, Place} from '../../kits/legacy.ts'
import {GOLD, MARBLE, shade, sinkUnder} from '../../kits/legacy.ts'
import {PATTERN_INDEX} from '../../style/toon.ts'

export type LionRole = 'male' | 'female'

type V3 = readonly [number, number, number]

const PI = Math.PI
const O3: V3 = [0, 0, 0]

// 须弥座暖灰石四阶（暗 → 亮）+ 坡肩裙座
const S0 = 0x9e9688
const S1 = 0xbfb7a6
const S2 = 0xd8d1c2
const S3 = 0xe5dfd0
const SKIRT = 0x8e8677
// 狮身汉白玉三阶 + 卷鬃
const BODY = 0xd6cebd
const HI = 0xe4ddce
const SH = 0xb7ad99
const MANE = 0xcdc4b1
const MANE_D = 0xbab09b
// 五官 / 织锦
const EYE = 0x24201c
const MOUTH = 0x5c473e
const TEETH = 0xf3efe6
const RED = 0x8f221d
const RED_D = 0x711a16
const BELL_SLOT = 0x5a4524

/** 须弥座顶面高度（m）。 */
const TOP = 0.92

const _v = new THREE.Vector3()
const _q = new THREE.Quaternion()
const AXIS_Y = new THREE.Vector3(0, 1, 0)
const AXIS_Z = new THREE.Vector3(0, 0, 1)

// ── 雕刻笔刷 ────────────────────────────────────────────────────────────

/** 椭球：中心 at、三向半径 r、YXZ 欧拉朝向 rot（x, y, z）、经纬段数 w × h。 */
function ell(k: Kit, c: number, at: V3, r: V3, rot: V3 = O3, w = 7, h = 5): void {
  const kk = rot === O3 ? k : k.at(at[0], at[1], at[2], rot[1], rot[0], rot[2])
  const p = rot === O3 ? at : O3
  kk.ball(c, 1, p[0], p[1], p[2], w, h, r[1], r[0], r[2])
}

/** 把几何的 from 轴转向 n，再平移到 at（就地改写并返回）。 */
function aim(g: THREE.BufferGeometry, from: THREE.Vector3, n: V3, at: V3): THREE.BufferGeometry {
  _v.set(n[0], n[1], n[2]).normalize()
  _q.setFromUnitVectors(from, _v)
  g.applyQuaternion(_q)
  g.translate(at[0], at[1], at[2])
  return g
}

const mid = (a: V3, b: V3): V3 => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2]
const add = (a: V3, x: number, y: number, z: number): V3 => [a[0] + x, a[1] + y, a[2] + z]

/** 两点之间的圆润肢段（胶囊，平滑法线）。 */
function limb(k: Kit, c: number, a: V3, b: V3, r: number, seg = 7, cap = 2): void {
  const d: V3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]]
  const len = Math.hypot(d[0], d[1], d[2])
  if (len < 1e-4) return
  k.geo(c, aim(new THREE.CapsuleGeometry(r, len, cap, seg), AXIS_Y, d, mid(a, b)))
}

/** 螺髻卷鬃：fine = 菱形截面卷环（石雕螺旋发），否则压扁圆髻（背后层）。n = 外法线。 */
function curl(k: Kit, c: number, at: V3, n: V3, size: number, fine: boolean): void {
  const g = fine
    ? new THREE.TorusGeometry(size * 0.6, size * 0.42, 3, 7).scale(1, 1, 0.72)
    : new THREE.SphereGeometry(size, 6, 3).scale(1, 1, 0.58)
  k.geo(c, aim(g, AXIS_Z, n, at))
}

/** 曲线管（狮尾 / 锦带）。 */
function tube(k: Kit, c: number, pts: readonly V3[], r: number, seg: number, radial = 6): void {
  const curve = new THREE.CatmullRomCurve3(pts.map(p => new THREE.Vector3(p[0], p[1], p[2])))
  k.geo(c, new THREE.TubeGeometry(curve, seg, r, radial, false))
}

/** 莲瓣轮廓（自 +z 看逆时针：底左 → 底右 → 右腰 → 瓣尖 → 左腰）：[u 横, v 纵, 外翻比例]。 */
const PETAL: readonly V3[] = [
  [-0.96, 0, 0],
  [0.96, 0, 0],
  [0.98, 0.46, 0.5],
  [0, 1, 0.78],
  [-0.98, 0.46, 0.5],
]

/**
 * 一排莲瓣（法线朝局部 +z，沿 x 排开，底边贴核心块面 z = 0）：每瓣 = 尖拱轮廓 + 外鼓瓣心的扇面，硬棱面法线 = 刀刻感。
 * up = 仰莲（瓣尖朝上外翻），否则覆莲（瓣尖朝下外翻）。
 */
function lotusRow(len: number, n: number, h: number, out: number, up: boolean): THREE.BufferGeometry {
  const w = len / n
  const pos: number[] = []
  for (let i = 0; i < n; i++) {
    const cx = -len / 2 + w * (i + 0.5)
    const P = PETAL.map(([u, v, f]) => [cx + (u * w) / 2, (up ? v : 1 - v) * h, out * f])
    const C = [cx, (up ? 0.44 : 0.56) * h, out]
    for (let j = 0; j < P.length; j++) {
      const a = P[j]
      const b = P[(j + 1) % P.length]
      // 覆莲上下翻转后绕序反向：交换两点保持外法线
      if (up) pos.push(...C, ...a, ...b)
      else pos.push(...C, ...b, ...a)
    }
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.computeVertexNormals()
  return g
}

/** 一圈莲瓣：核心块 w × d 的四面各一排（底 y0，高 h，外翻 out）。 */
function lotusRing(k: Kit, w: number, d: number, y0: number, h: number, up: boolean, nx: number, nz: number): void {
  for (const e of [-1, 1]) {
    k.geo(S2, lotusRow(w, nx, h, 0.065, up), 0, y0, (e * d) / 2, e > 0 ? 0 : PI)
    k.geo(S2, lotusRow(d, nz, h, 0.065, up), (e * w) / 2, y0, 0, (e * PI) / 2)
  }
}

/** 如意卷云浮雕（面朝局部 +z）：左右对卷涡 + 中心云头。 */
function ruyiCloud(k: Kit, x: number, y: number, z: number, ry: number, s: number): void {
  const kk = k.at(x, y, z, ry)
  for (const e of [-1, 1]) {
    const g = new THREE.TorusGeometry(s * 0.5, s * 0.15, 3, 7, PI * 1.5).scale(1, 1, 0.6)
    kk.geo(S3, g, e * s * 0.62, -s * 0.05, 0, 0, 0, e > 0 ? -PI / 2 : 0)
  }
  kk.ball(S3, 1, 0, s * 0.18, 0, 6, 3, s * 0.42, s * 0.5, s * 0.2)
}

/** 开光框（四根细石条围出的浮雕框，面朝局部 +z）。 */
function frame(k: Kit, x: number, y: number, z: number, ry: number, w: number, h: number): void {
  const kk = k.at(x, y, z, ry)
  const t = 0.024
  for (const e of [-1, 1]) {
    kk.box(S3, w, t, 0.022, 0, (e * (h - t)) / 2, 0)
    kk.box(S3, t, h, 0.022, (e * (w - t)) / 2, 0, 0)
  }
}

/** 狮毯垂片轮廓：顶边在 y = 0，下缘三尖垂角。 */
function drapeGeo(w: number, h: number, tip: number, depth: number): THREE.BufferGeometry {
  const s = new THREE.Shape()
  s.moveTo(-w / 2, 0)
  s.lineTo(-w / 2, -h)
  s.lineTo(-w / 3, -h - tip)
  s.lineTo(-w / 6, -h)
  s.lineTo(0, -h - tip)
  s.lineTo(w / 6, -h)
  s.lineTo(w / 3, -h - tip)
  s.lineTo(w / 2, -h)
  s.lineTo(w / 2, 0)
  s.closePath()
  return new THREE.ExtrudeGeometry(s, {depth, bevelEnabled: false, curveSegments: 1})
}

// ── 桌面档：分部件精雕 ──────────────────────────────────────────────────

/** 四层明清须弥座 + 朱红鎏金狮毯（y = 0 ~ 0.92）。 */
function pedestal(k: Kit): void {
  const ka = k.at()
  ka.pat = PATTERN_INDEX.ashlar
  // 圭角（四角云足）+ 下枋
  ka.block(S0, 1.48, 0.14, 1.88, 0, 0, 0)
  for (const ex of [-1, 1]) for (const ez of [-1, 1]) k.block(S1, 0.2, 0.05, 0.2, ex * 0.66, 0.14, ez * 0.86)
  ka.block(S1, 1.4, 0.1, 1.8, 0, 0.14, 0)
  // 覆莲
  k.block(S1, 1.3, 0.12, 1.7, 0, 0.24, 0)
  lotusRing(k, 1.3, 1.7, 0.235, 0.13, false, 5, 7)
  // 束腰 + 四角玛瑙柱 + 四面开光框与如意卷云
  k.block(S1, 1.16, 0.22, 1.56, 0, 0.36, 0)
  for (const ex of [-1, 1]) for (const ez of [-1, 1]) k.cyl(S2, 0.045, 0.045, 0.22, 6, ex * 0.58, 0.36, ez * 0.78)
  for (const e of [-1, 1]) {
    frame(k, 0, 0.47, e * 0.786, e > 0 ? 0 : PI, 0.92, 0.17)
    ruyiCloud(k, 0, 0.47, e * 0.79, e > 0 ? 0 : PI, 0.085)
    frame(k, e * 0.586, 0.47, 0, (e * PI) / 2, 1.3, 0.17)
    ruyiCloud(k, e * 0.59, 0.47, 0, (e * PI) / 2, 0.075)
  }
  // 仰莲
  k.block(S1, 1.3, 0.12, 1.7, 0, 0.58, 0)
  lotusRing(k, 1.3, 1.7, 0.575, 0.14, true, 5, 7)
  // 上枋 + 压顶
  ka.block(S2, 1.44, 0.16, 1.84, 0, 0.7, 0)
  k.box(S1, 1.46, 0.03, 1.86, 0, 0.73, 0)
  k.block(S3, 1.48, 0.06, 1.88, 0, 0.86, 0)

  // 狮毯：顶面平铺段（狮爪落在毯上）+ 前沿垂片（鎏金衬边 + 中心金章 + 回纹金带 + 三尖垂苏）
  k.block(RED, 0.66, 0.016, 0.36, 0, TOP, 0.76)
  for (const e of [-1, 1]) k.block(GOLD, 0.022, 0.018, 0.36, e * 0.34, TOP, 0.76)
  k.box(GOLD, 0.7, 0.024, 0.024, 0, TOP + 0.006, 0.944)
  k.geo(GOLD, drapeGeo(0.7, 0.19, 0.085, 0.01), 0, TOP + 0.012, 0.942)
  k.geo(RED, drapeGeo(0.66, 0.17, 0.08, 0.014), 0, TOP + 0.004, 0.948)
  k.box(GOLD, 0.62, 0.014, 0.006, 0, 0.775, 0.965)
  k.cyl(GOLD, 0.055, 0.055, 0.012, 10, 0, 0.84, 0.962, 0, PI / 2)
  k.cyl(RED_D, 0.03, 0.03, 0.008, 6, 0, 0.84, 0.972, 0, PI / 2)
  for (const x of [-0.22, 0, 0.22]) {
    k.ball(GOLD, 0.02, x, 0.672, 0.96, 5, 3)
    k.at(x, 0.66, 0.96, 0, PI).cone(GOLD, 0.022, 0.085, 6)
  }
}

/** 雄健蹲坐狮躯：后臀 / 大腿 / 后小腿 / 后爪 / 躯干 / 阔胸 / 肩（不含前腿）。 */
function body(k: Kit): void {
  // 饱满蹲踞的后臀
  ell(k, BODY, [0, 1.13, -0.5], [0.36, 0.27, 0.3], O3, 10, 7)
  for (const e of [-1, 1]) {
    // 强健弯折的大腿 + 外侧肌腱隆起
    ell(k, BODY, [e * 0.31, 1.16, -0.3], [0.17, 0.25, 0.34], [0.35, 0, e * 0.08], 9, 6)
    ell(k, HI, [e * 0.42, 1.2, -0.3], [0.06, 0.15, 0.22], [0.35, 0, 0], 5, 3)
    // 后小腿（踝 → 爪，平贴座面）+ 扣紧座面的后爪
    limb(k, BODY, [e * 0.36, 1.01, -0.55], [e * 0.37, 0.995, 0.06], 0.07, 6)
    ell(k, HI, [e * 0.37, 0.975, 0.14], [0.1, 0.06, 0.12], O3, 6, 4)
    for (const dx of [-0.055, 0, 0.055]) k.ball(HI, 0.036, e * 0.37 + dx, 0.965, 0.245, 4, 3)
  }
  // 挺拔躯干（前倾）+ 劲健收腹
  ell(k, BODY, [0, 1.36, -0.16], [0.32, 0.44, 0.33], [0.42, 0, 0], 10, 8)
  ell(k, SH, [0, 1.16, 0.06], [0.22, 0.12, 0.16], [0.2, 0, 0], 6, 4)
  // 阔胸 + 双胸肌 + 前胸肋肌轮廓 + 肩
  ell(k, BODY, [0, 1.46, 0.16], [0.3, 0.3, 0.24], [0.2, 0, 0], 10, 7)
  for (const e of [-1, 1]) {
    ell(k, HI, [e * 0.12, 1.5, 0.29], [0.15, 0.17, 0.11], [0.25, 0, -e * 0.15], 6, 5)
    limb(k, SH, [e * 0.2, 1.34, 0.25], [e * 0.22, 1.2, 0.16], 0.022, 4, 1)
    ell(k, BODY, [e * 0.23, 1.4, 0.26], [0.14, 0.21, 0.16], [0.15, 0, 0], 6, 5)
  }
}

/** 前腿：肩 → 肘 → 掌，肘后对称卷毛 + 前臂筋骨 + 分趾五爪。e = +1 左前腿（局部 +x）。 */
function foreleg(k: Kit, e: number, elbow: V3, paw: V3): void {
  limb(k, BODY, [e * 0.24, 1.34, 0.31], elbow, 0.09)
  limb(k, BODY, elbow, paw, 0.078)
  // 前臂筋骨（前侧凸棱）
  limb(k, HI, add(mid(elbow, paw), 0, 0.07, 0.055), add(paw, 0, 0.06, 0.06), 0.026, 4, 1)
  // 肘后对称卷毛
  curl(k, MANE, add(elbow, e * 0.05, 0.03, -0.075), [e * 0.6, 0.1, -1], 0.055, true)
  curl(k, MANE_D, add(elbow, e * 0.02, -0.06, -0.08), [e * 0.4, -0.2, -1], 0.045, false)
  // 狮掌：掌垫 + 四前趾 + 内侧悬趾（五爪）
  ell(k, HI, add(paw, 0, 0, 0.02), [0.1, 0.065, 0.12], O3, 6, 5)
  for (const t of [-1.5, -0.5, 0.5, 1.5]) {
    k.ball(HI, 0.042, paw[0] + t * 0.045, paw[1] - 0.008, paw[2] + 0.11 - Math.abs(t) * 0.016, 5, 3)
  }
  k.ball(HI, 0.03, paw[0] - e * 0.09, paw[1] + 0.02, paw[2] + 0.02, 4, 3)
}

/** 雄狮绣球：汉白玉球 + 交错十字朱红绶带 + 鎏金赤道带 + 中心花结 + 垂落锦带。 */
function embroideredBall(k: Kit, c: V3): void {
  const r = 0.15
  k.ball(MARBLE, r, c[0], c[1], c[2], 10, 8)
  for (const a of [PI / 4, -PI / 4]) k.geo(RED, new THREE.TorusGeometry(r * 1.01, 0.016, 3, 14), c[0], c[1], c[2], a)
  k.geo(GOLD, new THREE.TorusGeometry(r * 1.01, 0.011, 3, 14), c[0], c[1], c[2], 0, PI / 2)
  // 花结（朝前上方）：金心 + 四瓣朱红
  const kn = add(c, 0, r * 0.5, r * 0.87)
  k.ball(GOLD, 0.032, kn[0], kn[1], kn[2], 6, 4)
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * PI * 2 + PI / 4
    ell(k, RED, add(kn, Math.cos(a) * 0.035, Math.sin(a) * 0.03, -0.004), [0.026, 0.02, 0.012], [-0.5, 0, a], 5, 3)
  }
  // 垂落锦带（花结 → 座面）
  for (const e of [-1, 1]) {
    const end: V3 = [kn[0] + e * 0.08, TOP + 0.03, kn[2] + 0.06]
    tube(k, RED, [kn, add(kn, e * 0.05, -0.06, 0.04), end], 0.012, 5, 4)
  }
}

/** 幼狮小卷鬃位置（幼狮头局部系）。 */
const CUB_CURLS: readonly V3[] = [
  [0, 0.075, -0.035],
  [-0.05, 0.045, -0.055],
  [0.05, 0.045, -0.055],
  [0, 0.02, -0.08],
]

/** 雌狮护着的微缩幼狮：前趴仰头望母、双竖耳、圆眼、小卷鬃、前爪搭母腿、小卷尾。 */
function cub(k: Kit): void {
  // 身 + 臀 + 后腿
  ell(k, BODY, [0.4, 1, 0.52], [0.1, 0.075, 0.14], O3, 8, 6)
  k.ball(BODY, 0.078, 0.41, 1, 0.63, 8, 5)
  for (const e of [-1, 1]) ell(k, HI, [0.41 + e * 0.07, 0.95, 0.64], [0.035, 0.03, 0.06])
  // 两前爪搭在母狮前腿边
  for (const e of [-1, 1]) {
    limb(k, BODY, [0.41 + e * 0.035, 1, 0.43], [0.35 + e * 0.035, 1.12, 0.34], 0.026, 5, 1)
    k.ball(HI, 0.03, 0.35 + e * 0.035, 1.13, 0.33, 6, 4)
  }
  // 俏皮小卷尾
  k.geo(MANE, new THREE.TorusGeometry(0.03, 0.012, 3, 8, PI * 1.6), 0.42, 1.03, 0.71, PI / 2, 0, PI / 4)
  // 仰头望向母狮的小圆头（局部 +z = 脸朝向）
  const h = k.at(0.43, 1.12, 0.37, -0.55, -0.62)
  h.ball(BODY, 0.085, 0, 0, 0, 8, 6)
  h.ball(HI, 1, 0, -0.028, 0.066, 6, 4, 0.034, 0.046, 0.034)
  h.ball(EYE, 0.014, 0, -0.012, 0.1, 5, 3)
  for (const e of [-1, 1]) {
    h.ball(EYE, 0.015, e * 0.034, 0.02, 0.07, 5, 3)
    h.ball(TEETH, 0.004, e * 0.03, 0.025, 0.083, 4, 2)
    // 双竖耳
    h.at(e * 0.055, 0.07, -0.005, 0, 0, -e * 0.3).ball(BODY, 1, 0, 0, 0, 5, 4, 0.038, 0.028, 0.018)
  }
  for (const p of CUB_CURLS) curl(h, MANE, p, add(p, 0, 0.02, 0), 0.032, false)
}

/** 下颌腮边胡髯卷鬃 [x, y, 尺寸]（狮首局部系，左右对称）。 */
const BEARD: readonly V3[] = [
  [0.3, -0.01, 0.07],
  [0.285, -0.13, 0.068],
  [0.235, -0.235, 0.064],
  [0.155, -0.31, 0.06],
  [0.06, -0.345, 0.056],
]
/** 吻部胡须纹 [dx, z, dy]。 */
const WHISKERS: readonly V3[] = [
  [0, 0.374, 0],
  [0.035, 0.366, -0.008],
  [0.065, 0.352, -0.016],
]

/** 威严神采狮首：h = 头心局部系（面朝 +z）。 */
function head(h: Kit): void {
  // 方圆相济的狮颅 + 饱满额骨
  ell(h, BODY, [0, 0.02, -0.03], [0.3, 0.27, 0.27], O3, 10, 8)
  ell(h, HI, [0, 0.11, 0.18], [0.22, 0.07, 0.09], [-0.2, 0, 0], 6, 4)
  for (const e of [-1, 1]) {
    // 上挑卷云浓眉：眉身 + 外端卷涡
    ell(h, HI, [e * 0.1, 0.148, 0.24], [0.075, 0.028, 0.03], [-0.2, e * 0.2, e * 0.35], 5, 3)
    curl(h, HI, [e * 0.172, 0.19, 0.212], [e * 0.45, 0.25, 1], 0.05, true)
    // 立体深邃眼眶 + 圆睁狮目（眼球 + 墨石瞳 + 眼眶石脊）
    ell(h, SH, [e * 0.1, 0.05, 0.222], [0.074, 0.054, 0.036], O3, 6, 4)
    ell(h, HI, [e * 0.1, 0.05, 0.245], [0.055, 0.05, 0.04])
    ell(h, EYE, [e * 0.098, 0.048, 0.276], [0.029, 0.031, 0.014], O3, 6, 4)
    h.geo(HI, new THREE.TorusGeometry(0.058, 0.013, 3, 7, PI), e * 0.1, 0.054, 0.254, e * 0.25)
    // 鼻翼 + 鼻孔
    ell(h, BODY, [e * 0.065, -0.05, 0.32], [0.04, 0.035, 0.035], O3, 5, 3)
    h.ball(EYE, 0.015, e * 0.035, -0.066, 0.384, 4, 3)
    // 吻部胡须垫 + 胡须纹
    ell(h, HI, [e * 0.07, -0.11, 0.29], [0.095, 0.065, 0.085], O3, 6, 4)
    for (const [dx, z, dy] of WHISKERS) h.ball(SH, 0.011, e * (0.07 + dx), -0.1 + dy, z, 4, 2)
    // 上下白石獠牙（柔和倒角感）
    h.at(e * 0.07, -0.15, 0.32, 0, PI).cone(TEETH, 0.014, 0.044, 6)
    h.cone(TEETH, 0.013, 0.038, 6, e * 0.074, -0.236, 0.308)
    // 立体大狮耳：外耳廓 + 内耳凹槽
    const ear = h.at(e * 0.25, 0.1, 0.08, e * 0.55, 0.15, -e * 0.5)
    ear.ball(BODY, 1, 0, 0, 0, 6, 4, 0.09, 0.07, 0.038)
    ear.ball(SH, 1, 0, -0.006, 0.026, 5, 3, 0.058, 0.04, 0.018)
  }
  // 宽厚如意鼻梁 + 圆润大鼻头
  limb(h, HI, [0, 0.1, 0.24], [0, -0.01, 0.31], 0.04, 5, 1)
  ell(h, HI, [0, -0.035, 0.335], [0.085, 0.055, 0.06])
  // 阔口微张：口腔深影 + 上齿 + 下颌 + 汉白玉石珠
  ell(h, MOUTH, [0, -0.19, 0.27], [0.12, 0.062, 0.07], O3, 6, 4)
  h.box(TEETH, 0.085, 0.016, 0.012, 0, -0.152, 0.33)
  ell(h, BODY, [0, -0.265, 0.235], [0.12, 0.05, 0.1], [0.2, 0, 0], 6, 4)
  h.ball(MARBLE, 0.048, 0, -0.195, 0.308, 7, 5)

  // 卷鬃第 1 层：发际冠鬃（前排卷环 7 + 后排 4）
  for (let i = 0; i < 7; i++) {
    const a = ((i - 3) / 3) * 0.9
    const s = Math.sin(a)
    const c = Math.cos(a)
    curl(h, MANE, [s * 0.285, 0.03 + c * 0.265, 0.05], [s, c, 0.45], 0.068, true)
  }
  for (let i = 0; i < 4; i++) {
    const a = ((i - 1.5) / 1.5) * 0.72
    const s = Math.sin(a)
    const c = Math.cos(a)
    curl(h, MANE_D, [s * 0.29, 0.01 + c * 0.27, -0.13], [s, c, -0.25], 0.08, false)
  }
  // 卷鬃第 2 层：两颊 → 下颌腮边胡髯（左右各 5）
  for (const e of [-1, 1]) {
    for (const [x, y, s] of BEARD) curl(h, MANE, [e * x, y, 0.09], [e * x, y + 0.02, 0.5], s, true)
  }
}

/** 卷鬃第 3 层：自颈背垂落到肩（狮躯系）。 */
function neckMane(k: Kit): void {
  for (const x of [-0.17, 0, 0.17]) {
    curl(k, MANE_D, [x, 2.04 - Math.abs(x) * 0.3, 0.02], [x * 0.8, 0.15, -1], 0.085, false)
  }
  for (const x of [-0.3, -0.1, 0.1, 0.3]) {
    curl(k, MANE, [x, 1.87 - Math.abs(x) * 0.15, -0.07], [x * 0.9, 0.3, -1], 0.09, false)
  }
  for (const x of [-0.22, 0, 0.22]) {
    curl(k, MANE_D, [x, 1.68 - Math.abs(x) * 0.1, -0.2], [x, 0.5, -0.86], 0.095, false)
  }
  for (const e of [-1, 1]) {
    curl(k, MANE, [e * 0.29, 1.82, 0.1], [e, 0.2, 0.15], 0.08, true)
    curl(k, MANE_D, [e * 0.31, 1.64, 0.16], [e, 0.1, 0.25], 0.075, false)
  }
}

/** 颈下朱红绶带（鎏金铆钉）+ 鎏金大铃（铃口凹槽）+ 两侧花结飘带。 */
function collar(k: Kit): void {
  const tilt = 0.35
  k.geo(RED, new THREE.TorusGeometry(0.235, 0.034, 4, 14), 0, 1.66, 0.16, 0, PI / 2 + tilt)
  for (let i = -2; i <= 2; i++) {
    const a = i * 0.32
    const f = Math.cos(a) * 0.262
    k.ball(GOLD, 0.016, Math.sin(a) * 0.262, 1.66 - f * Math.sin(tilt), 0.16 + f * Math.cos(tilt), 4, 2)
  }
  // 金铃 + 铃口凹槽
  k.geo(GOLD, new THREE.TorusGeometry(0.018, 0.006, 3, 6), 0, 1.575, 0.42)
  k.ball(GOLD, 0.07, 0, 1.5, 0.425, 8, 6)
  k.box(BELL_SLOT, 0.1, 0.012, 0.03, 0, 1.478, 0.477)
  k.box(BELL_SLOT, 0.012, 0.038, 0.024, 0, 1.452, 0.474)
  k.ball(BELL_SLOT, 0.012, 0, 1.432, 0.47, 4, 2)
  // 两侧花结飘带 + 金垂苏
  for (const e of [-1, 1]) {
    const b: V3 = [e * 0.17, 1.6, 0.33]
    for (const s of [-1, 1]) ell(k, RED, add(b, s * 0.038, 0, 0), [0.04, 0.026, 0.016], [0, e * 0.4, s * 0.4], 5, 3)
    k.ball(GOLD, 0.02, b[0], b[1], b[2] + 0.01, 4, 3)
    const end = add(b, e * 0.03, -0.17, 0.03)
    tube(k, RED, [b, add(b, e * 0.02, -0.08, 0.04), end], 0.012, 4, 3)
    k.at(end[0], end[1], end[2], 0, PI).cone(GOLD, 0.018, 0.05, 5)
  }
}

/** S 形紧贴脊背的大狮尾骨线 + 尾端三缕扇形 [扇角, 尺寸]。 */
const TAIL_SPINE: readonly V3[] = [
  [0, 1, -0.74],
  [0, 1.1, -0.85],
  [0, 1.3, -0.8],
  [0, 1.48, -0.62],
  [0, 1.64, -0.52],
]
const TAIL_FAN: readonly (readonly [number, number])[] = [
  [0, 1],
  [-0.62, 0.86],
  [0.62, 0.86],
]

/** S 形紧贴脊背高卷的大狮尾 + 三缕卷云扇形尾毛（侧面 / 背面都完整）。 */
function tail(k: Kit): void {
  tube(k, BODY, TAIL_SPINE, 0.05, 12, 5)
  for (const [a, s] of TAIL_FAN) {
    const t = k.at(0, 1.66, -0.52, 0, -0.25, a)
    ell(t, MANE, [0, 0.1 * s, 0], [0.052 * s, 0.11 * s, 0.045], O3, 6, 4)
    curl(t, MANE_D, [0, 0.2 * s, -0.012], [0, 0.35, -1], 0.06 * s, true)
    curl(t, MANE, [0, 0.2 * s, 0.012], [0, 0.35, 1], 0.05 * s, false)
  }
  k.ball(MANE_D, 0.06, 0, 1.63, -0.52, 5, 3)
}

function desktopLion(k: Kit, role: LionRole): void {
  pedestal(k)
  body(k)
  if (role === 'male') {
    // 雄狮：右前爪（局部 −x）高踏绣球，左前爪自然落地
    foreleg(k, -1, [-0.25, 1.1, 0.36], [-0.27, 1.235, 0.57])
    embroideredBall(k, [-0.27, TOP + 0.15, 0.6])
    foreleg(k, 1, [0.24, 1.15, 0.4], [0.24, 0.98, 0.52])
  } else {
    // 雌狮：左前爪（局部 +x）微曲轻扶幼狮背肩，避免压穿幼狮胸颈；右前爪自然落地
    foreleg(k, 1, [0.27, 1.15, 0.35], [0.35, 1.16, 0.5])
    cub(k)
    foreleg(k, -1, [-0.24, 1.15, 0.4], [-0.24, 0.98, 0.52])
  }
  // 颈 + 绶带金铃 + 颈背卷鬃 + 大尾
  ell(k, BODY, [0, 1.74, 0.14], [0.24, 0.24, 0.22], O3, 10, 7)
  collar(k)
  neckMane(k)
  tail(k)
  // 狮首：微昂首、向门中轴偏转 0.08 rad
  head(k.at(0, 2.04, 0.3, role === 'male' ? -0.08 : 0.08, -0.07))
}

// ── 低档：保留神韵与雌雄区分的精简雕刻 ──────────────────────────────────

function lowLion(k: Kit, role: LionRole): void {
  const ka = k.at()
  ka.pat = PATTERN_INDEX.ashlar
  ka.block(S0, 1.48, 0.18, 1.88, 0, 0, 0)
  k.block(S1, 1.3, 0.12, 1.7, 0, 0.18, 0)
  k.block(S2, 1.18, 0.26, 1.58, 0, 0.3, 0)
  k.block(S1, 1.34, 0.12, 1.74, 0, 0.56, 0)
  ka.block(S3, 1.48, 0.24, 1.88, 0, 0.68, 0)
  // 狮毯
  k.box(RED, 0.64, 0.24, 0.02, 0, 0.8, 0.95)
  k.box(GOLD, 0.68, 0.03, 0.024, 0, 0.68, 0.95)
  // 身 / 臀 / 胸
  k.ball(BODY, 1, 0, 1.3, -0.22, 8, 6, 0.42, 0.34, 0.36)
  for (const e of [-1, 1]) k.ball(BODY, 1, e * 0.3, 1.14, -0.28, 6, 4, 0.22, 0.16, 0.3)
  k.ball(BODY, 1, 0, 1.48, 0.16, 8, 5, 0.28, 0.28, 0.22)
  // 前腿 + 掌：雄狮右前爪抬上绣球，雌狮左前爪搭在幼狮背上
  const raised = role === 'male' ? -1 : 1
  for (const e of [-1, 1]) {
    if (e === raised) {
      const paw: V3 = role === 'male' ? [-0.27, 1.23, 0.57] : [0.35, 1.16, 0.5]
      limb(k, BODY, [e * 0.24, 1.36, 0.32], paw, 0.08, 6, 1)
      k.ball(HI, 1, paw[0], paw[1], paw[2] + 0.02, 6, 4, 0.06, 0.1, 0.12)
    } else {
      k.cyl(BODY, 0.085, 0.08, 0.44, 6, e * 0.24, TOP, 0.46)
      k.ball(HI, 1, e * 0.24, 0.97, 0.53, 6, 4, 0.06, 0.1, 0.12)
    }
  }
  if (role === 'male') {
    k.ball(MARBLE, 0.15, -0.27, TOP + 0.15, 0.6, 8, 6)
    k.geo(RED, new THREE.TorusGeometry(0.152, 0.016, 3, 10), -0.27, TOP + 0.15, 0.6, PI / 4)
  } else {
    k.ball(BODY, 1, 0.4, 1, 0.52, 6, 4, 0.075, 0.1, 0.14)
    k.ball(BODY, 0.08, 0.43, 1.12, 0.38, 6, 4)
    for (const e of [-1, 1]) k.ball(EYE, 0.013, 0.43 + e * 0.03, 1.15, 0.45, 4, 2)
  }
  // 颈带 + 金铃
  k.cyl(RED, 0.25, 0.23, 0.07, 8, 0, 1.6, 0.15, 0, 0.35)
  k.ball(GOLD, 0.065, 0, 1.5, 0.42, 6, 4)
  // 狮首
  const h = k.at(0, 2.03, 0.3, role === 'male' ? -0.08 : 0.08, -0.07)
  h.ball(BODY, 1, 0, 0.02, -0.03, 8, 6, 0.27, 0.3, 0.27)
  h.ball(HI, 1, 0, -0.08, 0.25, 6, 4, 0.11, 0.15, 0.1)
  h.ball(MOUTH, 1, 0, -0.18, 0.27, 5, 3, 0.05, 0.1, 0.05)
  h.ball(MARBLE, 0.045, 0, -0.18, 0.31, 5, 3)
  for (const e of [-1, 1]) {
    h.ball(EYE, 0.035, e * 0.1, 0.05, 0.25, 5, 3)
    h.box(HI, 0.12, 0.035, 0.04, e * 0.1, 0.13, 0.22, 0, 0, e * 0.3)
    h.ball(BODY, 1, e * 0.25, 0.1, 0.06, 5, 3, 0.08, 0.06, 0.04)
  }
  // 卷鬃一冠 + 颈背
  for (let i = 0; i < 5; i++) {
    const a = ((i - 2) / 2) * 1.1
    h.ball(MANE, 1, Math.sin(a) * 0.29, 0.02 + Math.cos(a) * 0.27, 0, 4, 3, 0.08, 0.08, 0.05)
  }
  for (const x of [-0.18, 0, 0.18]) k.ball(MANE_D, 1, x, 1.86, -0.06, 4, 3, 0.09, 0.09, 0.06)
  // 尾
  k.ball(MANE, 1, 0, 1.36, -0.72, 5, 4, 0.16, 0.07, 0.06)
  k.ball(MANE_D, 0.08, 0, 1.56, -0.66, 5, 4)
}

/**
 * 欢乐中国城正门精雕蹲坐石狮（面朝局部 +z，底面 y = 0）。
 * - role = 'male'：雄狮（右前爪高踏雕花双十字锦带绣球）
 * - role = 'female'：雌狮（左前爪温柔护着仰头嬉戏的小幼狮）
 * 全部通过 p.k 合并进 china 静态桶（0 新增 DrawCall）。
 */
export function buildStoneLion(p: Place, role: LionRole): void {
  const k = p.k
  const s = sinkUnder(p, 0.85, 1, 0, 0, 0.4)
  // 恒定深探实心石基裙座：保证城门斜坡两侧左右双狮等高对称，绝不出现底台被斜坡斜切或悬空。
  const skirtH = Math.max(0.42, s + 0.24)
  const ka = k.at()
  ka.pat = PATTERN_INDEX.ashlar
  ka.block(S0, 1.54, skirtH, 1.94, 0, -skirtH, 0)
  if (p.b.toon.tier !== 'desktop') lowLion(k, role)
  else desktopLion(k, role)
  if (s <= 0.08) shade(p, 1.9, 2.2)
}
