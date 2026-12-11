/**
 * 梦幻旅程 V3 核心暗馆 3D 视觉引擎（4 DC：视差全景穹壁 + PBR-Toon 雕塑套壳 + 3D 体积光束 + GPU 魔法粒子）。
 *
 * - 零越界：100% 建在馆内局部坐标系（乘 tr.site 落入世界），精准包覆 lands/west/rides.ts 的旧简易占位块；
 * - 零 Z-fighting：穹壁内缩 6 cm，北墙精确避开入口门 [-2.2, 0.2] 与出口门 [-9.4, -7.0] 门洞；
 *   三条低岩墙包覆高严控 ≤ 0.98 m（绝不遮挡 y = 1.0 的 5 盏打卡提灯与宝箱石台）；
 * - 馆外 0 开销：仅在玩家处于馆内（inside === true）时显示与步进，绝不抬高全园 29 机位扫描峰值。
 */
import * as THREE from 'three'
import { Bucket, Kit } from '../../../kit.ts'
import { CHEST } from './acts.ts'
import { BEAMS_FRAG, BEAMS_VERT, DOME_FRAG, DOME_VERT, PARTICLES_FRAG, PARTICLES_VERT, SCULPT_FRAG, SCULPT_VERT } from './scenery-shaders.ts'

export interface SceneryState {
  readonly t: number
  readonly levels: ArrayLike<number>
  readonly chest: number
  readonly dragon: number
  readonly fever: number
  readonly carLocalPos: THREE.Vector3
  readonly carLocalDir: THREE.Vector3
  /** 车载探照光束开关（仅乘坐中亮起，避免停站/进门时车头空射光柱）。 */
  readonly beamOn: boolean
  /** 车载探照光束瞄准偏角 [-1, 1]（0 为正前方）。 */
  readonly beamAim: number
  /** 票档增益（0 标准 / 1 鎏金 / 2 皇家）。 */
  readonly tierRank: number
  /** 最近一次击中闪光（0..1，衰减中）与击中目标的馆局部 3D 坐标。 */
  readonly zapFlash: number
  readonly zapTarget: THREE.Vector3
  /** 蒸汽火车鸣笛喷汽爆发强度（0..1）。 */
  readonly steamSurge: number
}

export interface JourneyScenery {
  readonly group: THREE.Group
  readonly budget: { readonly dc: number; readonly tri: number; readonly particles: number }
  place(site: THREE.Matrix4): void
  setVisible(on: boolean): void
  spawnBurst(localPos: readonly [number, number, number], colorHex: number, count?: number, spread?: number): void
  /** 预约在下一帧主屏幕渲染完成前执行一次回调（传入 renderer 用于 gl.readPixels 保真抓拍）。 */
  requestCapture(cb: (renderer: THREE.WebGLRenderer) => void): void
  update(state: SceneryState): void
  dispose(): void
}

// ── 统一高定色板（可随审美终审一键微调，严防廉价霓虹） ───────────────────────────
export const SCENE_PAL = {
  // ① 幽蓝灵晶秘境
  mineBg: 0x0b1a26,
  mineVein: 0x18cbbd,
  mineHi: 0x9cf7ec,
  // ② 赤焰丹霞裂谷
  canyonBg: 0x2c110c,
  canyonRock: 0xa64628,
  canyonSun: 0xff9b40,
  canyonHi: 0xffe09c,
  // ③ 苍穹星渊幻境（深靛古星图 × 鎏金星轨 × 冰银银河，拒绝赛博紫粉）
  starsBg: 0x060b1c,
  starsNebula: 0x244682,
  starsGold: 0xe6b655,
  starsSilver: 0xb6d6ff,
  // ④ 黄金蒸汽巨兽
  trainBg: 0x141218,
  trainSteel: 0x252830,
  trainBrass: 0xdca538,
  trainFire: 0xff6e24,
  trainBeam: 0xffe6b3,
  // ⑤ 失落黄金圣殿
  goldBg: 0x18110a,
  goldStone: 0x3b2c1d,
  goldMetal: 0xe8b538,
  goldHi: 0xfff0b8,
  // ⑥ 隐藏龙脉极光（鎏金 × 孔雀翠 × 朱砂赤金）
  dragonGold: 0xffcb52,
  dragonJade: 0x26bfa8,
  dragonCinnabar: 0xd94b32,
} as const

// 馆内净空包络（东墙 X1=11.98 贴近旧内壳 12.0 避开回站直轨外缘；其余缩进 6 cm 防 Z-fighting）
const X0 = -12.54
const X1 = 11.98
const Z0 = -5.54
const Z1 = 3.54
const Y0 = 0.025
const Y1 = 5.54
const GAL_LOCAL: readonly [number, number, number] = [11.94, 3.65, -0.65]

function prng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

// ── DC #1：五幕视差全景穹壁 + 湿润倒影地坪（Custom GLSL） ────────────────────────

function buildDomeMesh(mobile: boolean): { mesh: THREE.Mesh; mat: THREE.ShaderMaterial; tri: number } {
  const pos: number[] = []
  const nor: number[] = []
  const wallId: number[] = []

  const addQuad = (
    a: readonly [number, number, number],
    b: readonly [number, number, number],
    c: readonly [number, number, number],
    d: readonly [number, number, number],
    n: readonly [number, number, number],
    wid: number,
  ) => {
    const pts = [a, b, c, a, c, d]
    for (const p of pts) {
      pos.push(p[0], p[1], p[2])
      nor.push(n[0], n[1], n[2])
      wallId.push(wid)
    }
  }

  // wallId: 0=地面, 1=西墙(蒸汽巨兽), 2=东墙(苍穹星渊), 3=南墙(黄金圣殿), 4=北墙(矿洞+门洞), 5=顶棚
  // 0. 地面（微反光暗石地坪）
  addQuad([X0, Y0, Z0], [X0, Y0, Z1], [X1, Y0, Z1], [X1, Y0, Z0], [0, 1, 0], 0)
  // 5. 顶棚（面朝下）
  addQuad([X0, Y1, Z0], [X1, Y1, Z0], [X1, Y1, Z1], [X0, Y1, Z1], [0, -1, 0], 5)
  // 1. 西墙（x = X0，面朝 +x）
  addQuad([X0, Y0, Z1], [X0, Y0, Z0], [X0, Y1, Z0], [X0, Y1, Z1], [1, 0, 0], 1)
  // 2. 东墙（x = X1，面朝 -x，细分 1×1 足够，片元做 4 层深空视差！）
  addQuad([X1, Y0, Z0], [X1, Y0, Z1], [X1, Y1, Z1], [X1, Y1, Z0], [-1, 0, 0], 2)
  // 3. 南墙（z = Z0，面朝 +z）
  addQuad([X0, Y0, Z0], [X1, Y0, Z0], [X1, Y1, Z0], [X0, Y1, Z0], [0, 0, 1], 3)
  // 4. 北墙（z = Z1，面朝 -z）：精确留出出口门 [-9.45, -6.95] 和入口门 [-2.25, 0.25]（y < 3.1）门洞！
  const DH = 3.1
  const cuts: readonly (readonly [number, number])[] = [
    [X0, -9.45],
    [-6.95, -2.25],
    [0.25, X1],
  ]
  for (const [xa, xb] of cuts) {
    addQuad([xb, Y0, Z1], [xa, Y0, Z1], [xa, DH, Z1], [xb, DH, Z1], [0, 0, -1], 4)
  }
  // 北墙门洞上方整段横楣 [DH, Y1]
  addQuad([X1, DH, Z1], [X0, DH, Z1], [X0, Y1, Z1], [X1, Y1, Z1], [0, 0, -1], 4)

  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3))
  geo.setAttribute('aWall', new THREE.Float32BufferAttribute(wallId, 1))

  const mat = new THREE.ShaderMaterial({
    side: THREE.FrontSide,
    fog: false,
    uniforms: {
      uTime: { value: 0 },
      uLevels: { value: new Float32Array([0.45, 0.45, 0.45, 0.45, 0.45]) },
      uChest: { value: 0 },
      uDragon: { value: 0 },
      uFever: { value: 0 },
      uSteam: { value: 0 },
      uCarPos: { value: new THREE.Vector3(0, 1.2, 2.4) },
      uCarDir: { value: new THREE.Vector3(-1, 0, 0) },
      uSiteInv: { value: new THREE.Matrix4() },
      uDetail: { value: mobile ? 0.0 : 1.0 },
    },
    vertexShader: DOME_VERT,
    fragmentShader: DOME_FRAG,
  })
  mat.name = 'west.journey-dome'

  const mesh = new THREE.Mesh(geo, mat)
  mesh.name = 'west.journey-dome'
  mesh.matrixAutoUpdate = false
  mesh.frustumCulled = false
  mesh.visible = false
  mesh.renderOrder = 0
  return { mesh, mat, tri: Math.round(pos.length / 9) }
}

// ── DC #2：高精雕塑实景套壳合批网格（自定义 PBR-Toon 金属/菲涅尔/车头点光 Shader） ──

function buildSculptMesh(mobile: boolean): { mesh: THREE.Mesh; mat: THREE.ShaderMaterial; tri: number } {
  const bucket = new Bucket()
  const k = new Kit(bucket)
  const metaList: { count: number; act: number; metal: number; em: number }[] = []

  const mark = (act: number, metal: number, em: number, draw: () => void) => {
    const before = bucket.parts.length
    draw()
    let verts = 0
    for (let i = before; i < bucket.parts.length; i++) {
      const g = bucket.parts[i]!.geo
      verts += g.index ? g.index.count : g.attributes.position.count
    }
    if (verts > 0) metaList.push({ count: verts, act, metal, em })
  }

  const R = prng(1900)

  // ── 0. 三条低岩墙精致包覆（严控顶高 y ≤ 0.98m，绝不吞掉 y=1.0 的 5 盏提灯和石台！）──
  // A/B 间低岩墙（z=1.2，原 x -9.6..7.6）：深蓝岩层 + 侧嵌冰蓝发光灵晶脉（杜绝①幕左墙死灰！）
  mark(0, 0.12, 0.05, () => {
    k.block(0x1b2c3c, 17.5, 0.94, 0.42, -1.0, 0, 1.2)
    k.block(0x2a455a, 17.6, 0.05, 0.48, -1.0, 0.93, 1.2)
    const step = mobile ? 4.2 : 2.1
    for (let x = -8.5; x <= 6.8; x += step) {
      k.block(0x23394b, 1.15, 0.72 + (R() * 0.2), 0.54, x, 0, 1.2, (R() - 0.5) * 0.12)
    }
  })
  // ①幕低岩墙北侧镶嵌发光晶脉条（沿 A 道左侧清晰闪耀冰蓝翡翠晶纹！）
  mark(0, 0.85, 0.72, () => {
    for (const x of mobile ? [-6.5, -1.5, 3.5] : [-8.2, -5.0, -1.8, 1.4, 4.6]) {
      k.box(0x22e3d4, 1.35, 0.1, 0.06, x, 0.52, 1.45, 0, 0, 0.18)
      k.box(0x88faf0, 0.85, 0.07, 0.06, x + 0.55, 0.3, 1.45, 0, 0, -0.22)
    }
  })
  // B/C 间低岩墙（z=-1.2）：全段暖赤丹霞叠层砂岩 + 东段古铜金线（杜绝②幕右墙灰蓝平涂！）
  mark(1, 0.12, 0.05, () => {
    k.block(0x7c3420, 11.4, 0.5, 0.42, -3.9, 0, -1.2)
    k.block(0xa84b28, 11.4, 0.26, 0.45, -3.9, 0.5, -1.2)
    k.block(0x6b2a19, 11.4, 0.18, 0.42, -3.9, 0.76, -1.2)
    k.block(0xc86234, 11.5, 0.05, 0.48, -3.9, 0.93, -1.2)
  })
  mark(2, 0.65, 0.08, () => {
    k.block(0x1f2842, 6.2, 0.94, 0.42, 4.8, 0, -1.2)
    k.block(0xd8a83e, 6.3, 0.06, 0.48, 4.8, 0.93, -1.2)
  })
  // C/D 间低岩墙（z=-3.5，原 x -9.6..9.4）：黑曜石神殿基墙 + 鎏金镶边（给黄金圣殿铺底气！）
  mark(4, 0.45, 0.06, () => {
    k.block(0x2d2118, 19.3, 0.94, 0.42, -0.1, 0, -3.5)
    k.block(0xcfa03a, 19.4, 0.05, 0.48, -0.1, 0.93, -3.5)
    if (!mobile) {
      for (let x = -8.6; x <= 6.0; x += 2.4) {
        // 避开 3 座金堆和宝箱石台，只在侧面雕神殿金饰块
        k.box(0xd9a83c, 0.26, 0.78, 0.5, x, 0.46, -3.5)
      }
    }
  })

  // ── ① 幽蓝灵晶秘境（A 道 z=2.4）：5 座精雕矿洞木石拱肋 + 多面体发光冰蓝/翡翠晶簇 + 钟乳石 ──
  const archXs = mobile ? [-6.8, -3.4, 1.4] : [-8.6, -6.4, -4.2, -1.8, 1.6, 4.4]
  mark(0, 0.15, 0.04, () => {
    for (const x of archXs) {
      // 南柱收在 z=1.40（宽 0.28 -> z∈[1.26,1.54] < A道车厢缘 1.60，零擦边！）
      const skipNorth = Math.abs(x - -8.2) < 1.35 || Math.abs(x - -1.0) < 1.35
      k.block(0x4b2f1c, 0.28, 3.15, 0.28, x, 0, 1.4)
      k.block(0xc89a3c, 0.3, 0.08, 0.3, x, 0.9, 1.4)
      if (!skipNorth) {
        k.block(0x4b2f1c, 0.28, 3.15, 0.28, x, 0, 3.4)
        k.block(0xc89a3c, 0.3, 0.08, 0.3, x, 0.9, 3.4)
      }
      // 拱形斜撑梁 + 顶横梁（高 y=3.35，完全包覆旧木框且留足站立与车厢净空）
      k.box(0x5c3920, 0.36, 0.3, 2.38, x, 3.32, 2.4)
      k.box(0x3c2516, 0.26, 0.22, 0.95, x, 2.95, 1.72, 0, 0.7)
      k.box(0x3c2516, 0.26, 0.22, 0.95, x, 2.95, 3.08, 0, -0.7)
      // 顶挂复古铜矿灯壳
      k.cyl(0x242830, 0.04, 0.04, 0.34, 6, x, 2.95, 2.4)
      k.cone(0xcfa03a, 0.22, 0.14, 6, x, 2.86, 2.4)
    }
    // 顶部倒挂钟乳石群（底尖顶粗，真正悬垂于矿洞穹顶）
    const stalXs = mobile ? [-9.5, -5.0, 0.5, 5.5] : [-10.5, -8.0, -5.5, -3.0, 0.5, 3.2, 6.2]
    for (const x of stalXs) {
      for (const z of [1.5, 3.25]) {
        const h = 0.65 + R() * 0.72
        k.cyl(0x284354, 0.015, 0.17 + R() * 0.12, h, 6, x + (R() - 0.5) * 0.5, Y1 - h, z)
      }
    }
  })
  // 发光多面体冰蓝/翡翠晶簇（贴紧北墙 z=3.40 与岩墙顶 z=1.2，严控倾角 ≤0.14 rad 绝不侵入车道与西 U 弯！）
  mark(0, 0.85, 0.72, () => {
    const spots: readonly (readonly [number, number, number])[] = mobile
      ? [[-6.0, 0.96, 1.2], [-0.4, 0.96, 1.2], [4.2, 0, 3.4], [-4.8, 0, 3.4]]
      : [[-7.6, 0, 3.4], [-5.4, 0, 3.4], [-3.2, 0, 3.4], [1.2, 0, 3.4], [4.8, 0, 3.4], [-7.4, 0.96, 1.2], [-3.8, 0.96, 1.2], [0.4, 0.96, 1.2], [4.0, 0.96, 1.2]]
    for (const [cx, cy, cz] of spots) {
      const cnt = mobile ? 3 : 5
      for (let i = 0; i < cnt; i++) {
        const ang = (i / cnt) * Math.PI * 2 + R() * 0.5
        const r = 0.07 + R() * 0.07
        const h = 0.42 + R() * 0.65
        const cHex = i % 2 === 0 ? 0x22e3d4 : 0x7ef7ec
        const tilt = 0.06 + R() * 0.08
        k.cyl(cHex, r, r * 0.2, h, 5, cx + Math.cos(ang) * 0.14, cy, cz + Math.sin(ang) * 0.06, ang, tilt, 0)
      }
    }
  })

  // ── ② 赤焰丹霞裂谷（B 道西半 z=0 东行）：3 座 4.4m 螺旋层岩丹霞巨峰 + 高空木矿桥与火把台 ──
  const spirePos: readonly (readonly [number, number, number])[] = [
    [-6.8, -1.2, -0.35],
    [-3.0, 1.2, 0.3],
    [0.0, -1.2, -0.25],
  ]
  mark(1, 0.08, 0.06, () => {
    const colors = [0x82311b, 0xa24426, 0xbc5730, 0x913b20, 0x722b18]
    for (const [sx, sz, rot0] of spirePos) {
      // 精准放大包覆旧红石笋（原宽 1.15 高 2.92），叠 6 层螺旋错落红砂岩体直抵 4.4m！
      const tiers = mobile ? 4 : 6
      for (let t = 0; t < tiers; t++) {
        const f = t / tiers
        const w = 1.45 - f * 0.45 + Math.sin(t * 2.1) * 0.2
        const d = 0.88 - f * 0.16 + Math.cos(t * 1.7) * 0.14
        const h = 4.4 / tiers + 0.06
        k.block(colors[t % colors.length]!, w, h, d, sx, t * (4.4 / tiers), sz, rot0 + t * 0.22)
      }
      // 标志性风化丹霞大宽石冠
      k.block(0xb54e29, 1.75, 0.38, 1.05, sx, 4.25, sz, rot0 + 0.15)
    }
    // 两座横跨 B 道高空 y=3.75 的百年西部木矿桥（从下方穿梭极具空间层次感！）
    for (const bx of mobile ? [-4.8] : [-8.4, -4.8, -1.4]) {
      k.box(0x4e2d1a, 0.7, 0.16, 2.7, bx, 3.85, 0)
      k.box(0x3a2012, 0.14, 0.55, 2.7, bx - 0.34, 4.18, 0)
      k.box(0x3a2012, 0.14, 0.55, 2.7, bx + 0.34, 4.18, 0)
      // 斜撑接两侧巨峰
      k.box(0x4a2a18, 0.2, 0.2, 1.25, bx, 3.45, -1.05, 0, -0.75)
      k.box(0x4a2a18, 0.2, 0.2, 1.25, bx, 3.45, 1.05, 0, 0.75)
    }
  })
  // 丹霞裂隙火把盆（高自发光）
  mark(1, 0.6, 0.9, () => {
    for (const [fx, fz] of [[-8.4, -1.15], [-4.8, 1.15], [-1.4, -1.15]] as const) {
      k.cyl(0x28262b, 0.14, 0.22, 0.28, 6, fx, 1.02, fz)
      k.cone(0xff842a, 0.16, 0.34, 6, fx, 1.28, fz)
      k.ball(0xffe084, 0.11, fx, 1.42, fz, 6, 4)
    }
  })

  // ── ③ 苍穹星渊幻境（B 道东半 + 东墙）：避开 x=11.2 回站直轨！祭坛坐 B/C 内弯安全岛，星门立柱高空悬吊 ──
  mark(2, 0.85, 0.16, () => {
    // 东 U 弯内部安全岛 (8.1, 0, -1.2)：圆心内侧半径 ≤ 0.45m 绝不侵 B(z=0) 与 C(z=-2.4) 车道！
    const ax = 8.1
    const az = -1.2
    k.cyl(0x1e2842, 0.46, 0.38, 1.25, mobile ? 8 : 12, ax, 0, az)
    k.cyl(0xd4a23e, 0.48, 0.44, 0.08, mobile ? 8 : 12, ax, 1.25, az)
    k.cyl(0x273558, 0.32, 0.22, 0.72, mobile ? 8 : 12, ax, 1.33, az)
    k.geo(0xf4cf6a, new THREE.DodecahedronGeometry(0.24, 0), ax, 2.28, az)
    // 东墙上方高空悬吊鎏金天文门柱与拱楣（严控 y ≥ 2.75 m，下方 x=11.2 回站列车畅通无阻！）
    for (const pz of [-2.85, 1.55]) {
      k.cyl(0x1f2b48, 0.26, 0.22, 2.5, mobile ? 6 : 10, 11.65, 2.78, pz)
      for (const ry of [2.85, 3.8, 4.85]) {
        k.cyl(0xe2b148, 0.3, 0.3, 0.1, mobile ? 6 : 10, 11.65, ry, pz)
      }
      if (!mobile) k.geo(0xf4cf6a, new THREE.DodecahedronGeometry(0.24, 0), 11.65, 2.66, pz)
    }
    k.box(0xdba838, 0.34, 0.26, 4.8, 11.65, 5.22, -0.65)
  })

  // ── ④ 黄金蒸汽巨兽（C 道西墙迎面）：紧凑精雕暗金锅炉（严退西墙 x≤-11.48 且偏北避开 C→D 西 U 弯！）──
  const tx = -12.02
  const tz = -2.28
  mark(3, 0.78, 0.08, () => {
    // 铸铁重型底盘（严控 z ∈ [-2.96, -1.60]，距 (-10,-3.5) 弯心 > 2.18 > 2.15 扫掠半径！）
    k.block(0x1e2028, 0.96, 0.56, 1.34, tx, 0, tz)
    // 主锅炉大圆筒（r=0.88 完美包覆旧 0.85 圆柱，x 从 -11.55 伸向西墙 -12.48）
    const seg = mobile ? 10 : 16
    k.cyl(0x232630, 0.88, 0.88, 0.92, seg, -11.55, 1.46, tz, 0, 0, Math.PI / 2)
    for (const gx of [-11.66, -11.96, -12.26]) {
      k.cyl(0xe0aa3c, 0.92, 0.92, 0.07, seg, gx, 1.46, tz, 0, 0, Math.PI / 2)
    }
    // 烟箱前盖与鎏金五芒星徽（最东止于 -11.48）
    k.cyl(0x181a22, 0.74, 0.8, 0.1, seg, -11.49, 1.46, tz, 0, 0, Math.PI / 2)
    k.cyl(0xf0c250, 0.26, 0.22, 0.1, 8, -11.46, 1.46, tz, 0, 0, Math.PI / 2)
    // 皇冠高烟囱
    k.cyl(0x22252e, 0.25, 0.32, 1.45, mobile ? 8 : 12, -12.16, 2.26, tz)
    k.cyl(0xe0aa3c, 0.4, 0.3, 0.24, mobile ? 8 : 12, -12.16, 3.64, tz)
    // 顶部蒸汽穹顶鼓包 + 黄铜汽笛管
    k.ball(0xdba438, 0.34, -12.2, 2.44, tz - 0.42, 8, 6)
    k.cyl(0xf2ca62, 0.08, 0.08, 0.62, 6, -11.98, 2.4, tz + 0.44)
    // 车头硕大鎏金探照大灯壳
    k.box(0x252832, 0.42, 0.46, 0.48, -11.78, 2.46, tz)
    k.cyl(0xe4b040, 0.32, 0.22, 0.22, mobile ? 8 : 12, -11.54, 2.46, tz, 0, 0, Math.PI / 2)
    // 朱红交叉钢制排障牛栏（紧凑收于车头下，不入西 U 弯）
    k.box(0xb52d22, 0.48, 0.5, 1.36, -11.82, 0.32, tz, 0, 0, 0.42)
    if (!mobile) {
      for (let i = -2; i <= 2; i++) {
        k.box(0xe2b044, 0.54, 0.07, 0.07, -11.76, 0.34, tz + i * 0.24, 0, 0, 0.45)
      }
      // C 道高架蒸汽铜管与气阀（抬升至 y=2.65 飞越 1 号提灯与火把，绝不穿模！）
      k.cyl(0xc88a34, 0.08, 0.08, 14.0, 6, -9.8, 2.65, -1.2, 0, 0, -Math.PI / 2)
      for (const vx of [-8.0, -4.0, 0.0, 4.0]) {
        k.cyl(0xe8b542, 0.18, 0.18, 0.06, 8, vx, 2.65, -1.14, 0, Math.PI / 2, 0)
      }
    }
  })
  // 火车大灯发光晶镜 + 车底炽红熔炉格栅（强自发光！）
  mark(3, 0.5, 0.96, () => {
    k.cyl(0xfff5d4, 0.27, 0.27, 0.06, mobile ? 8 : 12, -11.51, 2.46, tz, 0, 0, Math.PI / 2)
    k.box(0xff6b20, 0.14, 0.3, 0.96, -11.55, 0.72, tz)
    if (!mobile) {
      for (const lz of [-0.58, 0.58]) k.ball(0xffd068, 0.13, -11.56, 1.92, tz + lz, 6, 4)
    }
  })

  // ── ⑤ 失落黄金圣殿（D 道 z=-4.6 东行）：南墙贴壁浮雕金柱廊 + 窄深宽幅宝石圣坛（双侧车道 0 侵入！）──
  mark(4, 0.88, 0.14, () => {
    // 南墙贴壁浮雕壁柱（z=-5.49、厚 0.10 -> 最北只到 z=-5.44 < D 道车厢外缘 -5.40，零刮车！）
    const colXs = mobile ? [-8.5, -3.5, 1.5, 6.5] : [-9.5, -6.5, -3.5, -0.5, 2.5, 5.5, 8.5]
    for (const x of colXs) {
      k.block(0x3a2a1a, 0.68, 0.45, 0.1, x, 0, -5.49)
      k.block(0xc89530, 0.38, 4.5, 0.08, x, 0.45, -5.49)
      k.block(0xe8b942, 0.74, 0.36, 0.1, x, 4.92, -5.49)
    }
    // 顶部高空黄金神殿檐楣（y=5.34 远离车顶）
    k.box(0xdba838, 21.0, 0.34, 0.32, -0.3, 5.34, -5.38)
    // 三座华丽黄金圣坛（严格收窄 z 纵深至 ±0.28m ∈ [-3.78,-3.22] 零侵入 C/D 车道，拉宽 x 向做磅礴金宝山！）
    for (const gx of [-1.0, 2.0, 5.0]) {
      k.block(0x281e15, 1.68, 0.16, 0.56, gx, 0.96, -3.5)
      k.cone(0xeab836, 0.56, 0.86, mobile ? 6 : 10, gx, 1.1, -3.5, 0, 1.25, 0.5)
      k.cone(0xf6cf5c, 0.42, 0.6, 6, gx - 0.52, 1.1, -3.5, 0, 1.0, 0.55)
      k.cone(0xd8a028, 0.42, 0.54, 6, gx + 0.52, 1.1, -3.5, 0, 1.0, 0.55)
      if (!mobile) {
        k.box(0xf8d868, 0.3, 0.12, 0.14, gx - 0.62, 1.18, -3.44, 0.2)
        k.box(0xf0c244, 0.3, 0.12, 0.14, gx + 0.62, 1.18, -3.56, -0.2)
        k.cyl(0xffdf78, 0.08, 0.14, 0.34, 6, gx, 1.92, -3.5)
      }
    }
    // 宝箱祭坛鎏金包边（严控纵深 0.56m ∈ [-3.78,-3.22]，零侵入双侧车道）
    k.block(0x2a1f16, 1.48, 0.15, 0.56, CHEST.at[0], 0.96, CHEST.at[2])
    k.block(0xeab836, 1.54, 0.05, 0.58, CHEST.at[0], 1.07, CHEST.at[2])
  })
  // 圣殿红/翠/蓝巨型多面宝石簇（高金属 + 高自发光！）
  mark(4, 0.95, 0.78, () => {
    const gems: readonly (readonly [number, number, number, number])[] = [
      [-1.35, 1.52, -3.62, 0xe83b3b],
      [-0.62, 1.46, -3.42, 0x22d4a8],
      [1.65, 1.54, -3.42, 0x3b9eff],
      [2.38, 1.48, -3.6, 0xe83b3b],
      [4.68, 1.52, -3.62, 0x22d4a8],
      [5.35, 1.5, -3.44, 0xffd24a],
    ]
    for (const [x, y, z, c] of gems) {
      k.geo(c, new THREE.DodecahedronGeometry(mobile ? 0.15 : 0.19, 0), x, y, z, 0.4, 0.25, 0)
    }
  })

  const geo = bucket.build()!
  const vCount = geo.attributes.position.count
  const metaArr = new Float32Array(vCount * 3)
  let offset = 0
  for (const m of metaList) {
    for (let i = 0; i < m.count && offset < vCount; i++, offset++) {
      metaArr[offset * 3] = m.act
      metaArr[offset * 3 + 1] = m.metal
      metaArr[offset * 3 + 2] = m.em
    }
  }
  geo.setAttribute('aMeta', new THREE.BufferAttribute(metaArr, 3))

  const mat = new THREE.ShaderMaterial({
    vertexColors: true,
    fog: false,
    uniforms: {
      uTime: { value: 0 },
      uLevels: { value: new Float32Array([0.45, 0.45, 0.45, 0.45, 0.45]) },
      uChest: { value: 0 },
      uDragon: { value: 0 },
      uFever: { value: 0 },
      uCarPos: { value: new THREE.Vector3(0, 1.2, 2.4) },
      uCarDir: { value: new THREE.Vector3(-1, 0, 0) },
      uSiteInv: { value: new THREE.Matrix4() },
    },
    vertexShader: SCULPT_VERT,
    fragmentShader: SCULPT_FRAG,
  })
  mat.name = 'west.journey-sculpt'

  const mesh = new THREE.Mesh(geo, mat)
  mesh.name = 'west.journey-sculpt'
  mesh.matrixAutoUpdate = false
  mesh.frustumCulled = false
  mesh.visible = false
  mesh.renderOrder = 1
  return { mesh, mat, tri: Math.round(vCount / 3) }
}

// ── DC #3：3D 体积丁达尔光束 + 宝箱冲天光瀑 + 玩家实时车载探照光束（1 DC） ──────────

interface BeamsBuild {
  mesh: THREE.Mesh
  mat: THREE.ShaderMaterial
  tri: number
  /** 动态光束顶点起始偏移（玩家探照双光束 + 击中瞬间能量锁链）。 */
  dynOffset: number
  dynVerts: number
}

function buildBeamsMesh(mobile: boolean): BeamsBuild {
  const pos: number[] = []
  const nor: number[] = []
  const uv: number[] = []
  const col: number[] = []
  const meta: number[] = [] // [channel 0..6, streakSpeed, power]

  const tmpC = new THREE.Color()
  const pushV = (p: readonly [number, number, number], n: readonly [number, number, number], u: number, v: number, c: THREE.Color, ch: number, spd: number, pow: number) => {
    pos.push(p[0], p[1], p[2])
    nor.push(n[0], n[1], n[2])
    uv.push(u, v)
    col.push(c.r, c.g, c.b)
    meta.push(ch, spd, pow)
  }

  /** 添加一段开放圆台体积光锥（从 a 半径 ra 到 b 半径 rb），片元做软边缘衰减！ */
  const addConeBeam = (
    ax: number, ay: number, az: number, ra: number,
    bx: number, by: number, bz: number, rb: number,
    hex: number, ch: number, spd = 0.6, pow = 1.0, seg = mobile ? 8 : 14,
  ) => {
    tmpC.setHex(hex)
    const A = new THREE.Vector3(ax, ay, az)
    const B = new THREE.Vector3(bx, by, bz)
    const axis = new THREE.Vector3().subVectors(B, A)
    const len = axis.length()
    if (len < 1e-4) return
    axis.divideScalar(len)
    const ref = Math.abs(axis.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0)
    const U = new THREE.Vector3().crossVectors(axis, ref).normalize()
    const V = new THREE.Vector3().crossVectors(axis, U).normalize()
    const pt = (origin: THREE.Vector3, r: number, th: number): [number, number, number] => {
      const ca = Math.cos(th) * r
      const sa = Math.sin(th) * r
      return [origin.x + U.x * ca + V.x * sa, origin.y + U.y * ca + V.y * sa, origin.z + U.z * ca + V.z * sa]
    }
    const nr = (th: number): [number, number, number] => {
      const ca = Math.cos(th)
      const sa = Math.sin(th)
      return [U.x * ca + V.x * sa, U.y * ca + V.y * sa, U.z * ca + V.z * sa]
    }
    for (let i = 0; i < seg; i++) {
      const t0 = (i / seg) * Math.PI * 2
      const t1 = ((i + 1) / seg) * Math.PI * 2
      const u0 = i / seg
      const u1 = (i + 1) / seg
      const p00 = pt(A, ra, t0), p10 = pt(A, ra, t1)
      const p01 = pt(B, rb, t0), p11 = pt(B, rb, t1)
      const n0 = nr(t0), n1 = nr(t1)
      pushV(p00, n0, u0, 0, tmpC, ch, spd, pow)
      pushV(p10, n1, u1, 0, tmpC, ch, spd, pow)
      pushV(p11, n1, u1, 1, tmpC, ch, spd, pow)
      pushV(p00, n0, u0, 0, tmpC, ch, spd, pow)
      pushV(p11, n1, u1, 1, tmpC, ch, spd, pow)
      pushV(p01, n0, u0, 1, tmpC, ch, spd, pow)
    }
  }

  // ① 矿洞：斜射冰蓝灵晶光柱
  for (const x of mobile ? [-5.5, 1.0] : [-7.5, -4.0, -0.5, 3.2]) {
    addConeBeam(x, 5.4, 2.9, 0.24, x - 0.5, 0.08, 2.1, 1.05, 0x24e0d4, 0, 0.45, 0.55)
  }
  // ② 丹霞峡谷：天窗炽橙熔金斜光瀑
  for (const x of mobile ? [-5.2, -1.2] : [-7.4, -4.2, -1.0]) {
    addConeBeam(x + 0.6, 5.45, -0.3, 0.35, x - 0.5, 0.08, 0.25, 1.55, 0xff9438, 1, 0.55, 0.68)
  }
  // ③ 星渊：银心向外扩散的双层深蓝鎏金旋转光环锥（克制通透，绝不吞掉浑天仪！）
  addConeBeam(GAL_LOCAL[0] - 0.05, 3.45, GAL_LOCAL[2], 0.24, GAL_LOCAL[0] - 3.2, 3.45, GAL_LOCAL[2], 1.65, 0x3b72e6, 2, 0.9, 0.34)
  addConeBeam(GAL_LOCAL[0] - 0.08, 3.45, GAL_LOCAL[2], 0.14, GAL_LOCAL[0] - 2.1, 3.45, GAL_LOCAL[2], 0.88, 0xd9a438, 2, -0.7, 0.30)
  // ④ 蒸汽巨兽：暖琥珀金 9.5m 体积探照光锥（轮廓分明不洗白巨兽机身！）
  addConeBeam(-11.36, 2.48, -2.4, 0.26, -2.4, 1.15, -2.4, 1.32, 0xffba4a, 3, 0.85, 0.46, mobile ? 10 : 18)
  // 蒸汽烟囱升腾微光柱
  addConeBeam(-12.1, 3.9, -2.4, 0.22, -11.4, 5.45, -2.4, 0.78, 0xff8430, 3, 1.3, 0.36)
  // ⑤ 黄金圣殿：三座金坛克制微光柱（严控半径 ≤0.58m 不侵入 D 道视野！）
  for (const gx of mobile ? [2.0] : [-1.0, 2.0, 5.0]) {
    addConeBeam(gx, 1.45, -3.5, 0.24, gx, 4.7, -3.5, 0.58, 0xe8a828, 4, 0.5, 0.28)
  }
  // 宝箱冲天主光柱（严收紧半径 ≤0.62m 坐于 z=-3.5 宝箱正上方，绝不贴脸爆白！）
  addConeBeam(CHEST.at[0], CHEST.at[1] + 0.45, CHEST.at[2], 0.22, CHEST.at[0], 5.45, CHEST.at[2], 0.62, 0xf2b830, 5, 1.4, 0.56, mobile ? 10 : 16)
  addConeBeam(CHEST.at[0], CHEST.at[1] + 0.45, CHEST.at[2], 0.10, CHEST.at[0], 5.45, CHEST.at[2], 0.28, 0xffe898, 5, -1.8, 0.46, mobile ? 8 : 12)
  // ⑥ 龙脉觉醒极光丝绸光幕（高悬于南壁圣殿上方 y=2.6..5.5、z=-5.28，绝不压在 D 道 z=-4.6 贴脸爆白！）
  for (const dx of mobile ? [1.5, 7.5] : [-3.5, 1.2, 5.4, 8.8]) {
    addConeBeam(dx, 5.5, -5.28, 0.32, dx, 2.45, -5.28, 0.85, dx > 4 ? 0xf2b42e : 0x16c8a8, 6, 1.1, 0.44)
  }

  // 动态槽位（通道 7 = 玩家车载探照双光束 + 击中瞬间黄金锁链，预留 48 顶点 = 16 三角）
  const dynOffset = pos.length / 3
  const dynVerts = 48
  for (let i = 0; i < dynVerts; i++) {
    pushV([0, -10, 0], [0, 1, 0], (i % 2), (i % 3 === 2 ? 1 : 0), new THREE.Color(0xffe07a), 7, 2.4, 1.0)
  }

  const geo = new THREE.BufferGeometry()
  const P = new THREE.Float32BufferAttribute(pos, 3)
  const C = new THREE.Float32BufferAttribute(col, 3)
  P.setUsage(THREE.DynamicDrawUsage)
  C.setUsage(THREE.DynamicDrawUsage)
  geo.setAttribute('position', P)
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3))
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
  geo.setAttribute('color', C)
  geo.setAttribute('aMeta', new THREE.Float32BufferAttribute(meta, 3))

  const mat = new THREE.ShaderMaterial({
    vertexColors: true,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    premultipliedAlpha: true,
    side: THREE.DoubleSide,
    fog: false,
    uniforms: {
      uTime: { value: 0 },
      uLevels: { value: new Float32Array([0.45, 0.45, 0.45, 0.45, 0.45]) },
      uChest: { value: 0 },
      uDragon: { value: 0 },
      uFever: { value: 0 },
      uSteam: { value: 0 },
      uSiteInv: { value: new THREE.Matrix4() },
    },
    vertexShader: BEAMS_VERT,
    fragmentShader: BEAMS_FRAG,
  })
  mat.name = 'west.journey-beams'

  const mesh = new THREE.Mesh(geo, mat)
  mesh.name = 'west.journey-beams'
  mesh.matrixAutoUpdate = false
  mesh.frustumCulled = false
  mesh.visible = false
  mesh.renderOrder = 3
  return { mesh, mat, tri: Math.round(pos.length / 9), dynOffset, dynVerts }
}

// ── DC #4：全 GPU 3D 魔法粒子系统（五幕氛围孢子/火星/星尘/蒸汽/金箔 + 实时爆发池） ────

interface ParticleSystem {
  points: THREE.Points
  mat: THREE.ShaderMaterial
  count: number
  spawnBurst(localPos: readonly [number, number, number], colorHex: number, count?: number, spread?: number): void
  setTime(t: number): void
}

function buildParticles(mobile: boolean): ParticleSystem {
  const R = prng(2026)
  const ambPerAct = mobile ? [80, 75, 110, 75, 100] : [220, 200, 320, 210, 330]
  const burstCap = mobile ? 80 : 120
  const ambTotal = ambPerAct.reduce((a, b) => a + b, 0)
  const total = ambTotal + burstCap

  const pos = new Float32Array(total * 3)
  const vel = new Float32Array(total * 3) // 爆发粒子用速度，氛围粒子用轨道参数 [radius, speed, heightSpan]
  const col = new Float32Array(total * 3)
  const info = new Float32Array(total * 4) // [kind(0..4氛围/5爆发), phaseOrBirth, size, extra]

  const tmpC = new THREE.Color()
  let idx = 0
  const setP = (x: number, y: number, z: number, vx: number, vy: number, vz: number, hex: number, kind: number, ph: number, sz: number, ex: number) => {
    pos[idx * 3] = x; pos[idx * 3 + 1] = y; pos[idx * 3 + 2] = z
    vel[idx * 3] = vx; vel[idx * 3 + 1] = vy; vel[idx * 3 + 2] = vz
    tmpC.setHex(hex)
    col[idx * 3] = tmpC.r; col[idx * 3 + 1] = tmpC.g; col[idx * 3 + 2] = tmpC.b
    info[idx * 4] = kind; info[idx * 4 + 1] = ph; info[idx * 4 + 2] = sz; info[idx * 4 + 3] = ex
    idx++
  }

  // ① 矿洞荧光孢子（A 道 z ∈ [1.2, 3.45]）
  for (let i = 0; i < ambPerAct[0]!; i++) {
    setP(-11.5 + R() * 22.0, 0.3 + R() * 3.8, 1.25 + R() * 2.15, 0.18 + R() * 0.25, 0.35 + R() * 0.45, 2.2 + R() * 2.0, R() < 0.6 ? 0x26ebd8 : 0x9efcf0, 0, R() * 10, 12 + R() * 16, R())
  }
  // ② 丹霞火星余烬（B 道西 x ∈ [-11.5, 1.5], z ∈ [-1.2, 1.2]）
  for (let i = 0; i < ambPerAct[1]!; i++) {
    setP(-11.4 + R() * 13.0, 0.2 + R() * 4.5, -1.15 + R() * 2.3, 0.25 + R() * 0.3, 0.7 + R() * 0.9, 3.8 + R() * 1.4, R() < 0.65 ? 0xff7b28 : 0xffd270, 1, R() * 10, 10 + R() * 15, R())
  }
  // ③ 苍穹星渊立体公转星尘 + 流星（围绕东墙银心 GAL_LOCAL 与东半穹顶）
  for (let i = 0; i < ambPerAct[2]!; i++) {
    const isOrbit = i < ambPerAct[2]! * 0.65
    if (isOrbit) {
      const r = 0.55 + R() * 2.85
      setP(GAL_LOCAL[0] - 0.15 - R() * 2.8, GAL_LOCAL[1], GAL_LOCAL[2], r, (0.28 + R() * 0.45) * (R() < 0.5 ? 1 : -1), 0.72, R() < 0.35 ? 0xf2c55c : R() < 0.7 ? 0x9ec8ff : 0xffffff, 2, R() * 6.283, 11 + R() * 17, 1.0)
    } else {
      setP(0.8 + R() * 10.6, 1.4 + R() * 3.9, -2.5 + R() * 4.8, 0.12, 0.2 + R() * 0.3, 1.0, R() < 0.4 ? 0xf4cf6a : 0xd4e8ff, 2, R() * 10, 9 + R() * 14, 0.0)
    }
  }
  // ④ 蒸汽巨兽滚滚白金烟雾 + 炽铁火花（C 道西墙火车头附近）
  for (let i = 0; i < ambPerAct[3]!; i++) {
    const isSpark = R() < 0.45
    setP(
      isSpark ? -11.4 + R() * 4.5 : -12.1 + (R() - 0.5) * 0.5,
      isSpark ? 0.5 + R() * 1.6 : 3.85,
      -2.4 + (R() - 0.5) * (isSpark ? 1.8 : 0.6),
      isSpark ? 1.8 + R() * 2.8 : 0.9 + R() * 1.4,
      isSpark ? 0.6 + R() * 1.2 : 1.1 + R() * 0.9,
      isSpark ? 1.2 : 1.8,
      isSpark ? 0xff9e3c : 0xe8dfd0,
      3,
      R() * 6,
      isSpark ? 10 + R() * 11 : 28 + R() * 24,
      isSpark ? 1.0 : 0.0,
    )
  }
  // ⑤ 失落黄金圣殿：漫天金箔 + 宝箱黄金瀑布喷泉（ex > 0.5 专属于宝箱喷泉，随 uChest 爆发！）
  for (let i = 0; i < ambPerAct[4]!; i++) {
    const isFountain = i < ambPerAct[4]! * 0.42
    if (isFountain) {
      const ang = R() * Math.PI * 2
      const spd = 0.55 + R() * 1.45
      setP(CHEST.at[0], CHEST.at[1] + 0.5, CHEST.at[2], Math.cos(ang) * spd, 2.8 + R() * 2.2, Math.sin(ang) * spd, R() < 0.7 ? 0xffd248 : 0xfff5c0, 4, R() * 4, 15 + R() * 16, 1.0)
    } else {
      setP(-11.0 + R() * 22.0, 0.6 + R() * 4.8, -5.3 + R() * 2.0, 0.25 + R() * 0.25, 0.55 + R() * 0.65, 4.4, R() < 0.75 ? 0xf5c842 : 0xfff0a8, 4, R() * 10, 11 + R() * 14, 0.0)
    }
  }

  // 爆发物理粒子池初始化（休眠在 birth = -100）
  for (let i = 0; i < burstCap; i++) {
    setP(0, -10, 0, 0, 0, 0, 0xffd858, 5, -100, 18, 0)
  }

  const geo = new THREE.BufferGeometry()
  const P = new THREE.BufferAttribute(pos, 3)
  const V = new THREE.BufferAttribute(vel, 3)
  const C = new THREE.BufferAttribute(col, 3)
  const I = new THREE.BufferAttribute(info, 4)
  P.setUsage(THREE.DynamicDrawUsage)
  V.setUsage(THREE.DynamicDrawUsage)
  C.setUsage(THREE.DynamicDrawUsage)
  I.setUsage(THREE.DynamicDrawUsage)
  geo.setAttribute('position', P)
  geo.setAttribute('aVel', V)
  geo.setAttribute('color', C)
  geo.setAttribute('aInfo', I)

  const mat = new THREE.ShaderMaterial({
    vertexColors: true,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    premultipliedAlpha: true,
    fog: false,
    uniforms: {
      uTime: { value: 0 },
      uLevels: { value: new Float32Array([0.45, 0.45, 0.45, 0.45, 0.45]) },
      uChest: { value: 0 },
      uDragon: { value: 0 },
      uFever: { value: 0 },
      uSteam: { value: 0 },
      uScale: { value: mobile ? 340 : 460 },
    },
    vertexShader: PARTICLES_VERT,
    fragmentShader: PARTICLES_FRAG,
  })
  mat.name = 'west.journey-particles'

  const points = new THREE.Points(geo, mat)
  points.name = 'west.journey-particles'
  points.matrixAutoUpdate = false
  points.frustumCulled = false
  points.visible = false
  points.renderOrder = 4

  let curT = 0
  let burstCursor = 0
  const burstRnd = prng(8888)

  return {
    points,
    mat,
    count: total,
    setTime(t: number) {
      curT = t
      mat.uniforms.uTime.value = t
    },
    spawnBurst(localPos, colorHex, count = mobile ? 14 : 24, spread = 2.6) {
      const n = Math.min(burstCap, Math.max(4, count))
      tmpC.setHex(colorHex)
      let minIdx = burstCap
      let maxIdx = 0
      for (let i = 0; i < n; i++) {
        const slot = ambTotal + burstCursor
        minIdx = Math.min(minIdx, burstCursor)
        maxIdx = Math.max(maxIdx, burstCursor)
        burstCursor = (burstCursor + 1) % burstCap

        const th = burstRnd() * Math.PI * 2
        const elev = 0.25 + burstRnd() * 1.15
        const spd = (0.45 + burstRnd() * 0.75) * spread
        pos[slot * 3] = localPos[0] + (burstRnd() - 0.5) * 0.2
        pos[slot * 3 + 1] = localPos[1] + (burstRnd() - 0.5) * 0.2
        pos[slot * 3 + 2] = localPos[2] + (burstRnd() - 0.5) * 0.2
        vel[slot * 3] = Math.cos(th) * Math.cos(elev) * spd
        vel[slot * 3 + 1] = Math.sin(elev) * spd + 0.9
        vel[slot * 3 + 2] = Math.sin(th) * Math.cos(elev) * spd
        const bright = 0.85 + burstRnd() * 0.3
        col[slot * 3] = Math.min(1, tmpC.r * bright)
        col[slot * 3 + 1] = Math.min(1, tmpC.g * bright)
        col[slot * 3 + 2] = Math.min(1, tmpC.b * bright)
        info[slot * 4] = 5
        info[slot * 4 + 1] = curT
        info[slot * 4 + 2] = 16 + burstRnd() * 18
        info[slot * 4 + 3] = 1
      }
      // 仅更新爆发段缓冲区
      const start = ambTotal * 3
      const len3 = burstCap * 3
      P.clearUpdateRanges(); P.addUpdateRange(start, len3); P.needsUpdate = true
      V.clearUpdateRanges(); V.addUpdateRange(start, len3); V.needsUpdate = true
      C.clearUpdateRanges(); C.addUpdateRange(start, len3); C.needsUpdate = true
      I.clearUpdateRanges(); I.addUpdateRange(ambTotal * 4, burstCap * 4); I.needsUpdate = true
      void minIdx; void maxIdx
    },
  }
}

// ── 组装导出 ─────────────────────────────────────────────────────────────────

export function createJourneyScenery(mobile: boolean): JourneyScenery {
  const group = new THREE.Group()
  group.name = 'west.journey-scenery-v3'
  group.matrixAutoUpdate = false
  group.visible = false

  const dome = buildDomeMesh(mobile)
  const sculpt = buildSculptMesh(mobile)
  const beams = buildBeamsMesh(mobile)
  const particles = buildParticles(mobile)

  group.add(dome.mesh, sculpt.mesh, beams.mesh, particles.points)

  const siteInv = new THREE.Matrix4()
  let boundSite: THREE.Matrix4 | null = null

  // 动态车载探照光束更新辅助向量（零热路径分配）
  const beamOrigin = new THREE.Vector3()
  const beamDir = new THREE.Vector3()
  const beamRight = new THREE.Vector3()
  const beamUp = new THREE.Vector3(0, 1, 0)
  const beamTip = new THREE.Vector3()
  const beamCol = new THREE.Color()

  const writePlayerBeam = (st: SceneryState) => {
    const P = beams.mesh.geometry.attributes.position as THREE.BufferAttribute
    const C = beams.mesh.geometry.attributes.color as THREE.BufferAttribute
    const pa = P.array as Float32Array
    const ca = C.array as Float32Array
    const base = beams.dynOffset

    // 车头灯出发点
    beamDir.copy(st.carLocalDir).normalize()
    beamRight.crossVectors(beamDir, beamUp).normalize()
    beamOrigin.copy(st.carLocalPos).addScaledVector(beamDir, 0.95)
    beamOrigin.y += 0.68

    // 根据 aim ∈ [-1, 1] 左右偏转探照角（最大 ±34°）
    const yawOff = -st.beamAim * 0.6
    const cy = Math.cos(yawOff)
    const sy = Math.sin(yawOff)
    const dx = beamDir.x * cy + beamRight.x * sy
    const dz = beamDir.z * cy + beamRight.z * sy
    const len = st.tierRank >= 2 ? 7.2 : st.tierRank === 1 ? 6.4 : 5.4
    const halfW = st.tierRank >= 2 ? 0.68 : st.tierRank === 1 ? 0.54 : 0.38
    beamTip.set(beamOrigin.x + dx * len, beamOrigin.y + 0.15, beamOrigin.z + dz * len)

    // 光束色：普通暖金、鎏金舱亮金、皇家龙脉流金翡翠、狂热态白金
    if (st.fever > 0.05) beamCol.setHex(0xfff4c2)
    else if (st.tierRank >= 2) beamCol.setHex(0x4cf0d6)
    else if (st.tierRank === 1) beamCol.setHex(0xffd252)
    else beamCol.setHex(0xffe092)

    let v = base
    const putQuad = (
      a0x: number, a0y: number, a0z: number,
      a1x: number, a1y: number, a1z: number,
      b0x: number, b0y: number, b0z: number,
      b1x: number, b1y: number, b1z: number,
      c: THREE.Color,
    ) => {
      const pts = [
        [a0x, a0y, a0z], [a1x, a1y, a1z], [b1x, b1y, b1z],
        [a0x, a0y, a0z], [b1x, b1y, b1z], [b0x, b0y, b0z],
      ]
      for (const q of pts) {
        pa[v * 3] = q[0]!; pa[v * 3 + 1] = q[1]!; pa[v * 3 + 2] = q[2]!
        ca[v * 3] = c.r; ca[v * 3 + 1] = c.g; ca[v * 3 + 2] = c.b
        v++
      }
    }

    // 十字交叉双光带构成 3D 体积感探照光束（仅乘坐中显示；非乘坐直接折叠隐藏）
    const rx = beamRight.x
    const rz = beamRight.z
    if (st.beamOn) {
      putQuad(
        beamOrigin.x - rx * 0.12, beamOrigin.y, beamOrigin.z - rz * 0.12,
        beamOrigin.x + rx * 0.12, beamOrigin.y, beamOrigin.z + rz * 0.12,
        beamTip.x - rx * halfW, beamTip.y, beamTip.z - rz * halfW,
        beamTip.x + rx * halfW, beamTip.y, beamTip.z + rz * halfW,
        beamCol,
      )
      putQuad(
        beamOrigin.x, beamOrigin.y - 0.1, beamOrigin.z,
        beamOrigin.x, beamOrigin.y + 0.1, beamOrigin.z,
        beamTip.x, beamTip.y - halfW * 0.65, beamTip.z,
        beamTip.x, beamTip.y + halfW * 0.65, beamTip.z,
        beamCol,
      )
    }

    // 击中目标瞬间爆发能量锁链光束（剩余 24 顶点：未击中折叠到地下隐藏）
    if (st.zapFlash > 0.02) {
      const zc = new THREE.Color(st.tierRank >= 2 ? 0xffe875 : 0xfff3be).multiplyScalar(st.zapFlash * 1.8)
      const zw = 0.08 + 0.16 * st.zapFlash
      const tx = st.zapTarget.x
      const ty = st.zapTarget.y
      const tz = st.zapTarget.z
      putQuad(
        beamOrigin.x - rx * 0.07, beamOrigin.y, beamOrigin.z - rz * 0.07,
        beamOrigin.x + rx * 0.07, beamOrigin.y, beamOrigin.z + rz * 0.07,
        tx - rx * zw, ty, tz - rz * zw,
        tx + rx * zw, ty, tz + rz * zw,
        zc,
      )
      putQuad(
        beamOrigin.x, beamOrigin.y - 0.07, beamOrigin.z,
        beamOrigin.x, beamOrigin.y + 0.07, beamOrigin.z,
        tx, ty - zw, tz,
        tx, ty + zw, tz,
        zc,
      )
    }
    while (v < base + beams.dynVerts) {
      pa[v * 3] = 0; pa[v * 3 + 1] = -20; pa[v * 3 + 2] = 0
      ca[v * 3] = 0; ca[v * 3 + 1] = 0; ca[v * 3 + 2] = 0
      v++
    }
    P.clearUpdateRanges()
    P.addUpdateRange(base * 3, beams.dynVerts * 3)
    P.needsUpdate = true
    C.clearUpdateRanges()
    C.addUpdateRange(base * 3, beams.dynVerts * 3)
    C.needsUpdate = true
  }

  const syncUniforms = (u: Record<string, THREE.IUniform>, st: SceneryState) => {
    u.uTime.value = st.t
    const lv = u.uLevels.value as Float32Array
    for (let i = 0; i < 5; i++) lv[i] = st.levels[i] ?? 0.45
    u.uChest.value = st.chest
    u.uDragon.value = st.dragon
    u.uFever.value = st.fever
    if (u.uSteam) u.uSteam.value = st.steamSurge
    if (u.uCarPos) (u.uCarPos.value as THREE.Vector3).copy(st.carLocalPos)
    if (u.uCarDir) (u.uCarDir.value as THREE.Vector3).copy(st.carLocalDir)
  }

  // 每帧按真正含 root.position.y (MLD_PARK_Y=152) 的 group.matrixWorld 求逆，确保 vCamLoc / camFade / 菲涅尔 / 星渊视差 100% 精确！
  const syncWorldInv = () => {
    siteInv.copy(group.matrixWorld).invert()
    dome.mat.uniforms.uSiteInv.value.copy(siteInv)
    sculpt.mat.uniforms.uSiteInv.value.copy(siteInv)
    beams.mat.uniforms.uSiteInv.value.copy(siteInv)
  }
  dome.mesh.onBeforeRender = syncWorldInv

  let pendingCapture: ((renderer: THREE.WebGLRenderer) => void) | null = null
  particles.points.onAfterRender = (renderer) => {
    // 跳过阴影/倒影离屏 RenderTarget pass，仅在主屏幕相机渲染完成、交换缓冲前抓取真实高光帧！
    if (!pendingCapture || renderer.getRenderTarget() !== null) return
    const fn = pendingCapture
    pendingCapture = null
    fn(renderer)
  }

  return {
    group,
    budget: {
      dc: 4,
      tri: dome.tri + sculpt.tri + beams.tri,
      particles: particles.count,
    },
    place(site) {
      if (boundSite === site) return
      boundSite = site
      group.matrix.copy(site)
      group.matrixWorldNeedsUpdate = true
      siteInv.copy(site).invert()
      dome.mat.uniforms.uSiteInv.value.copy(siteInv)
      sculpt.mat.uniforms.uSiteInv.value.copy(siteInv)
      beams.mat.uniforms.uSiteInv.value.copy(siteInv)
      for (const child of group.children) {
        child.matrix.identity()
        child.matrixWorldNeedsUpdate = true
      }
    },
    setVisible(on) {
      group.visible = on
      dome.mesh.visible = on
      sculpt.mesh.visible = on
      beams.mesh.visible = on
      particles.points.visible = on
    },
    spawnBurst(localPos, colorHex, count, spread) {
      particles.spawnBurst(localPos, colorHex, count, spread)
    },
    requestCapture(cb) {
      pendingCapture = cb
    },
    update(st) {
      syncUniforms(dome.mat.uniforms, st)
      syncUniforms(sculpt.mat.uniforms, st)
      syncUniforms(beams.mat.uniforms, st)
      syncUniforms(particles.mat.uniforms, st)
      particles.setTime(st.t)
      writePlayerBeam(st)
    },
    dispose() {
      pendingCapture = null
      dome.mesh.onBeforeRender = () => {}
      particles.points.onAfterRender = () => {}
      dome.mesh.geometry.dispose(); dome.mat.dispose()
      sculpt.mesh.geometry.dispose(); sculpt.mat.dispose()
      beams.mesh.geometry.dispose(); beams.mat.dispose()
      particles.points.geometry.dispose(); particles.mat.dispose()
      group.clear()
    },
  }
}
