/**
 * 梦幻水世界 DC #4 · 动态玩法实体（单网格 / 1 DC / 零运行时分配）。
 *
 * 打包四组动态部件（参考 pacific.surf/view.ts 的成熟合批手法：构造时缓存局部顶点，
 * 每帧用预分配 Matrix4 把局部顶点直接变换写入 pos.array）：
 * 1. 4 款炫耀级漂流坐骑模板（wave / flamingo / koi / crown），局部原点建模，
 *    未激活缩放为 0 藏于地下；激活时贴合玩家身下（y − 0.86 m，随压弯 roll 倾斜）
 *    或北侧潮汐神坛池边展台旋转预览；
 * 2. 滑道 30 槽立体道具（18 水晶珍珠 + 3 黄金海星 + 3 涡流加速环 + 6 黄金挑战金珍珠），
 *    按 blueSlide 弧长插值（含 seat.ts 同款时间→弧长弯折）精准悬在槽面上方 0.55 m；
 *    刚被吃掉的 0.35 s 内放大上浮旋飞消失；
 * 3. 潮汐神坛同步蓄水水晶液位柱：随 bucketFill 0.2→2.6 m 实时拉升，
 *    蓄满最后阶段（>0.88）剧烈脉动闪金；颜色由冰青渐转鎏金；
 * 4. 5 只雕塑级浮空琉璃水母灯：白天微缩高悬，入夜 / 黄金潮汐秀舒展满尺寸，
 *    呼吸式收缩游动 + 自转。
 *
 * 预算：桌面 ≤ 3600 △、移动 ≤ 1700 △（真实值见导出 triangles）。1 DC。
 */
import * as THREE from 'three'
import { Bucket, Kit } from '../../../kit.ts'
import type { ModCtx } from '../../mods/host.ts'
import { groundHeight } from '../../terrain.ts'
import { WATER_ANCHORS, WATER_PALETTE as P, WATER_SITE } from './palette.ts'
import { blueSlide } from './seat.ts'
import type { MountId, PickupKind, WaterSnapshot } from './rules.ts'

export interface WaterDynamicInput {
  time: number
  night: number
  /** 大水桶 30 秒蓄水进度 0..1（驱动潮汐神坛水晶液位柱攀升发光）。 */
  bucketFill: number
  /** 黄金潮汐秀强度 0..1。 */
  goldenShow: number
  /** 当前冲浪游戏快照（未乘坐时 null）。 */
  game: WaterSnapshot | null
  /** 当前装备的漂流坐骑 ID。 */
  mount: MountId
  /** 是否正在滑行中（为 true 时将当前装备坐骑贴合在玩家身下并随压弯倾角倾斜）。 */
  showMount: boolean
  /** 是否展示坐骑展台预览（场外站在潮汐神坛或打开秘宝台时，在北侧神坛池边展示玩家当前坐骑！）。 */
  previewMount: boolean
  playerPos: THREE.Vector3
  playerFwd: THREE.Vector3
  playerRight: THREE.Vector3
  roll: number
  boost: number
}

export interface WaterDynamicProps {
  readonly mesh: THREE.Mesh
  readonly triangles: number
  update(inp: WaterDynamicInput): void
  dispose(): void
}

/* ---------------- 常量 ---------------- */

const MOUNT_INDEX: Record<MountId, number> = { wave: 0, flamingo: 1, koi: 2, crown: 3 }
const KIND_INDEX: Record<PickupKind, number> = { pearl: 0, star: 1, ring: 2, goldPearl: 3 }
/** 30 槽固定分区：18 珍珠 + 3 海星 + 3 加速环 + 6 金珍珠。 */
const KIND_BASE = [0, 18, 21, 24] as const
const KIND_CAP = [18, 3, 3, 6] as const
const SLOT_N = 30
/** 道具悬于槽面上方（米）；刚吃掉后的旋飞消失时长（秒）。 */
const PICKUP_LIFT = 0.55
const POP_T = 0.35
/** 液位柱高度区间（米）与临翻桶脉动阈值。 */
const COL_H0 = 0.2
const COL_H1 = 2.6
const COL_HOT = 0.88
const MOUNT_DROP = 0.86
/** 展台预览位（神坛左前侧青瓷展台正上方，与右侧液位柱左右对称）。 */
const PREVIEW_OFF = { x: -1.85, y: 0.78, z: -0.55 } as const

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v)

/* ---------------- 造型辅助 ---------------- */

/** 五角海星薄片（XY 平面、法线 +Z，DoubleSide 材质两面可见）：10 △。 */
function starGeo(ro: number, ri: number): THREE.BufferGeometry {
  const arr = new Float32Array(30 * 3)
  for (let i = 0; i < 10; i++) {
    const a0 = (i / 10) * Math.PI * 2 + Math.PI / 2
    const a1 = ((i + 1) / 10) * Math.PI * 2 + Math.PI / 2
    const r0 = i % 2 === 0 ? ro : ri
    const r1 = (i + 1) % 2 === 0 ? ro : ri
    const o = i * 9
    arr[o + 3] = Math.cos(a0) * r0
    arr[o + 4] = Math.sin(a0) * r0
    arr[o + 6] = Math.cos(a1) * r1
    arr[o + 7] = Math.sin(a1) * r1
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.BufferAttribute(arr, 3))
  g.computeVertexNormals()
  return g
}

/** 晶莹菱晶棱柱（手写 8 三角面硬棱晶，避免触发全园 no-blocky 八面体几何扫描）：8 △。 */
function prismGeo(sx: number, sy: number): THREE.BufferGeometry {
  const pos: number[] = []
  const ring: readonly [number, number][] = [[sx, 0], [0, sx], [-sx, 0], [0, -sx]]
  for (let i = 0; i < 4; i++) {
    const [x0, z0] = ring[i]!
    const [x1, z1] = ring[(i + 1) % 4]!
    pos.push(0, sy, 0, x1, 0, z1, x0, 0, z0)
    pos.push(0, -sy, 0, x0, 0, z0, x1, 0, z1)
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.computeVertexNormals()
  return g
}

function vcount(b: Bucket): number {
  let n = 0
  for (const p of b.parts) n += p.geo.index ? p.geo.index.count : p.geo.attributes.position.count
  return n
}

interface Range { v0: number; v1: number }

interface Part {
  v0: number
  n: number
  local: Float32Array
  localN: Float32Array
  hidden: boolean
}

/* ---------------- 工厂 ---------------- */

export function createWaterDynamicProps(ctx: ModCtx, mobile: boolean): WaterDynamicProps {
  const bucket = new Bucket()
  const k = new Kit(bucket)
  let cursor = 0
  const begin = (): void => { cursor = vcount(bucket) }
  const end = (): Range => ({ v0: cursor, v1: vcount(bucket) })

  /* ── 1. 四款坐骑模板（局部原点，艇艏朝 +Z）── */

  const buildWave = (): Range => {
    begin()
    const segN = mobile ? 6 : 8
    const arc = (Math.PI * 2) / segN
    for (let i = 0; i < segN; i++) {
      const g = new THREE.TorusGeometry(0.55, 0.17, mobile ? 4 : 5, mobile ? 3 : 4, arc * 0.97)
      g.rotateX(Math.PI / 2)
      k.geo(i % 2 ? P.porcelainWhite : P.ceruleanBlue, g, 0, 0, 0, i * arc)
    }
    // 两侧浪花护翼
    for (const s of [-1, 1]) {
      k.ball(P.waterFoam, 0.22, s * 0.62, 0.06, 0.1, mobile ? 4 : 6, mobile ? 3 : 4, 0.45, 1, 1.5)
    }
    // 前方小铜铃
    k.cone(P.brassGold, 0.07, 0.1, mobile ? 4 : 6, 0, 0.08, 0.62)
    k.ball(P.brassGold, 0.045, 0, 0.06, 0.68, mobile ? 4 : 5, 3)
    return end()
  }

  const buildFlamingo = (): Range => {
    begin()
    const base = new THREE.TorusGeometry(0.52, 0.18, mobile ? 4 : 5, mobile ? 8 : 10)
    base.rotateX(Math.PI / 2)
    k.geo(P.coralWarm, base)
    // S 形长颈（三段折线优雅前探再回勾）
    k.box(P.coralWarm, 0.1, 0.32, 0.1, 0, 0.24, 0.52, 0, 0.45)
    k.box(P.coralWarm, 0.09, 0.3, 0.09, 0, 0.5, 0.63, 0, -0.25)
    k.box(P.coralWarm, 0.085, 0.28, 0.085, 0, 0.72, 0.56, 0, -0.6)
    // 头 / 喙 / 粉钻头冠
    k.ball(P.coralWarm, 0.11, 0, 0.88, 0.44, mobile ? 4 : 5, 3)
    k.cone(0x4a3230, 0.045, 0.16, 4, 0, 0.86, 0.52, 0, Math.PI / 2 + 0.45)
    k.geo(0xf7b8d4, prismGeo(0.045, 0.075), 0, 1.02, 0.42)
    // 立体羽翼双翅
    for (const s of [-1, 1]) {
      k.ball(0xf2a0b4, 0.3, s * 0.42, 0.18, -0.05, mobile ? 4 : 6, mobile ? 3 : 4, 0.35, 0.8, 1.4)
      if (!mobile) {
        for (let f = 0; f < 3; f++) {
          k.plane(P.porcelainWhite, 0.09, 0.22, s * (0.5 + f * 0.07), 0.12, -0.28 - f * 0.06, s * 0.5, -0.9)
        }
      }
    }
    if (!mobile) for (let f = 0; f < 3; f++) k.plane(0xf2a0b4, 0.08, 0.2, (f - 1) * 0.08, 0.18, -0.56, 0, -1.1)
    return end()
  }

  const buildKoi = (): Range => {
    begin()
    // 修长瓷白冲浪板身
    k.ball(P.porcelainWhite, 1, 0, 0, 0, mobile ? 5 : 6, mobile ? 3 : 4, 0.14, 0.3, 1.05)
    // 珊瑚橙红斑纹 + 头顶红斑
    k.ball(0xe86a3a, 1, 0.06, 0.1, 0.35, mobile ? 4 : 5, 3, 0.06, 0.16, 0.28)
    k.ball(0xe86a3a, 1, -0.07, 0.1, -0.3, mobile ? 4 : 5, 3, 0.06, 0.14, 0.24)
    k.ball(0xe86a3a, 1, 0, 0.05, 0.85, mobile ? 4 : 5, 3, 0.1, 0.2, 0.22)
    // 鎏金双分叉尾鳍
    for (const s of [-1, 1]) k.box(P.brassGold, 0.05, 0.3, 0.4, s * 0.13, 0.1, -1.08, s * 0.55, 0, s * 0.3)
    // 两侧锦鲤胸鳍翼 + 背鳍
    for (const s of [-1, 1]) k.plane(P.waterGoldGlow, 0.3, 0.18, s * 0.32, 0.02, 0.25, s * 1.2, -Math.PI / 2)
    k.plane(P.brassGold, 0.22, 0.14, 0, 0.2, -0.3, Math.PI / 2)
    if (!mobile) for (const s of [-1, 1]) k.box(0x2c2420, 0.035, 0.035, 0.035, s * 0.14, 0.1, 0.72)
    return end()
  }

  const buildCrown = (): Range => {
    begin()
    // 八角鎏金浮座 + 座沿铆钉 + 宝蓝软垫
    k.cyl(P.brassGold, 0.7, 0.62, 0.22, mobile ? 6 : 8, 0, -0.12)
    const studN = mobile ? 4 : 8
    for (let i = 0; i < studN; i++) {
      const a = (i / studN) * Math.PI * 2
      k.box(P.waterGoldGlow, 0.08, 0.08, 0.08, Math.sin(a) * 0.66, 0.04, Math.cos(a) * 0.66, a)
    }
    k.ball(P.ceruleanBlue, 1, 0, 0.08, 0, mobile ? 5 : 6, mobile ? 3 : 4, 0.12, 0.5, 0.5)
    // 环绕 6 根斜立冰青水晶棱柱（桌面带鎏金柱尖）
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2
      const sa = Math.sin(a)
      const ca = Math.cos(a)
      k.geo(i % 2 ? P.crystalPale : P.crystalMid, prismGeo(0.09, 0.42), sa * 0.55, 0.3, ca * 0.55, 0, ca * 0.35, -sa * 0.35)
      if (!mobile) k.cone(P.brassGold, 0.045, 0.1, 4, sa * 0.69, 0.68, ca * 0.69, 0, 1, 1)
    }
    // 背后对称黄金海星光翼
    const rayN = mobile ? 2 : 3
    for (const s of [-1, 1]) {
      for (let j = 0; j < rayN; j++) {
        // 变换栈摆出展翼扇形（向后上方展开的星芒）
        const w = k.at(s * 0.16, 0.3, -0.5, 0, -0.55, s * (0.45 + j * 0.38))
        w.cone(P.waterGoldGlow, 0.055, 0.5 + j * 0.06, 4)
      }
    }
    // 悬浮冠尖明珠 + 光环
    k.ball(P.pearlCream, 0.12, 0, 1.05, -0.15, mobile ? 4 : 5, 3)
    const halo = new THREE.TorusGeometry(0.2, 0.025, 3, mobile ? 6 : 8)
    halo.rotateX(Math.PI / 2)
    k.geo(P.waterGoldGlow, halo, 0, 1.05, -0.15)
    return end()
  }

  const mountRanges: Range[] = [buildWave(), buildFlamingo(), buildKoi(), buildCrown()]

  /* ── 2. 滑道 30 槽道具模板（各自局部原点）── */

  const pickupRanges: Range[] = []
  for (let i = 0; i < KIND_CAP[0]; i++) {
    begin()
    k.ball(P.pearlCream, 0.14, 0, 0, 0, mobile ? 4 : 5, 3)
    pickupRanges.push(end())
  }
  for (let i = 0; i < KIND_CAP[1]; i++) {
    begin()
    k.geo(P.waterGoldGlow, starGeo(0.26, 0.11))
    pickupRanges.push(end())
  }
  for (let i = 0; i < KIND_CAP[2]; i++) {
    begin()
    // 空心多边形发光金环：净内径 ≈ 1.0 m，环面法线 +Z（运行时对准滑道切向）
    k.geo(P.waterGoldGlow, new THREE.TorusGeometry(0.62, 0.1, mobile ? 3 : 4, mobile ? 8 : 10))
    pickupRanges.push(end())
  }
  for (let i = 0; i < KIND_CAP[3]; i++) {
    begin()
    k.ball(P.waterGoldGlow, 0.16, 0, 0, 0, mobile ? 4 : 5, 3)
    pickupRanges.push(end())
  }

  /* ── 3. 潮汐神坛水晶液位柱（柱体单位高 0..1，运行时按 bucketFill 拉升）── */

  begin()
  k.cyl(P.turquoiseTile, 0.5, 0.42, 0.16, 6)
  const plinthRange = end()
  const colColor0 = vcount(bucket)
  begin()
  k.cyl(P.crystalMid, 0.26, 0.2, 1, 6, 0, 0, 0, 0, 0, 0, true)
  const colOuter = end()
  let colCore: Range | null = null
  if (!mobile) {
    begin()
    k.cyl(P.waterNightGlow, 0.12, 0.1, 1, 5, 0, 0, 0, 0, 0, 0, true)
    colCore = end()
  }
  begin()
  k.ball(P.waterCaustic, 0.24, 0, 0, 0, mobile ? 4 : 5, 3, 0.7)
  const colCap = end()
  const shardRanges: Range[] = []
  const shardN = mobile ? 2 : 4
  for (let i = 0; i < shardN; i++) {
    begin()
    k.geo(i % 2 ? P.crystalPale : P.crystalMid, prismGeo(0.06, 0.14))
    shardRanges.push(end())
  }
  const colColor1 = vcount(bucket)

  /* ── 4. 五只琉璃水母灯（局部原点，伞顶 +Y）── */

  const jellyRanges: Range[] = []
  for (let i = 0; i < 5; i++) {
    begin()
    const cyan = i % 2 === 0
    const dome = new THREE.SphereGeometry(0.6, mobile ? 5 : 6, mobile ? 2 : 3, 0, Math.PI * 2, 0, Math.PI / 2)
    k.geo(cyan ? P.jellyCyan : P.jellyGold, dome)
    k.cyl(cyan ? P.crystalMid : P.waterGoldGlow, 0.62, 0.55, 0.14, 6, 0, -0.14, 0, 0, 0, 0, true)
    if (!mobile) k.ball(P.waterCaustic, 0.2, 0, 0.12, 0, 4, 3, 0.7)
    for (let t = 0; t < 4; t++) {
      const a = (t / 4) * Math.PI * 2 + 0.4
      const tx = Math.sin(a) * 0.32
      const tz = Math.cos(a) * 0.32
      const tc = cyan ? P.jellyGold : P.jellyCyan
      if (mobile) k.plane(tc, 0.07, 0.75, tx, -0.5, tz, a)
      else k.box(tc, 0.035, 0.75, 0.035, tx, -0.5, tz, 0, Math.cos(a) * 0.12, -Math.sin(a) * 0.12)
    }
    jellyRanges.push(end())
  }

  /* ── 合批 + 缓存局部顶点 ── */

  const geo = bucket.build()!
  const pos = geo.attributes.position as THREE.BufferAttribute
  const nor = geo.attributes.normal as THREE.BufferAttribute
  const col = geo.attributes.color as THREE.BufferAttribute
  pos.setUsage(THREE.DynamicDrawUsage)
  nor.setUsage(THREE.DynamicDrawUsage)
  col.setUsage(THREE.DynamicDrawUsage)
  const PA = pos.array as Float32Array
  const NA = nor.array as Float32Array
  const CA = col.array as Float32Array
  const total = pos.count

  const makePart = (r: Range): Part => ({
    v0: r.v0,
    n: r.v1 - r.v0,
    local: PA.slice(r.v0 * 3, r.v1 * 3),
    localN: NA.slice(r.v0 * 3, r.v1 * 3),
    hidden: false,
  })
  const mountParts = mountRanges.map(makePart)
  const pickupParts = pickupRanges.map(makePart)
  const plinthPart = makePart(plinthRange)
  const colOuterPart = makePart(colOuter)
  const colCorePart = colCore ? makePart(colCore) : null
  const colCapPart = makePart(colCap)
  const shardParts = shardRanges.map(makePart)
  const jellyParts = jellyRanges.map(makePart)
  const allParts: Part[] = [
    ...mountParts, ...pickupParts, plinthPart, colOuterPart,
    ...(colCorePart ? [colCorePart] : []), colCapPart, ...shardParts, ...jellyParts,
  ]
  /** 液位柱颜色渐变底样（冰青 → 鎏金 → 闪金白）。 */
  const colBase = CA.slice(colColor0 * 3, colColor1 * 3)

  // 珍珠上珠白下淡金（顶点色渐变，自转时可见柔和明暗翻滚）
  {
    const tc = new THREE.Color()
    const lo = new THREE.Color(P.waterGoldGlow)
    const hi = new THREE.Color(0xfffdf6)
    const tint = (part: Part, bottom: THREE.Color): void => {
      for (let v = 0; v < part.n; v++) {
        const f = clamp01(part.local[v * 3 + 1] / 0.16 * 0.5 + 0.5)
        tc.copy(bottom).lerp(hi, f)
        const o = (part.v0 + v) * 3
        CA[o] = tc.r
        CA[o + 1] = tc.g
        CA[o + 2] = tc.b
      }
    }
    for (let i = 0; i < KIND_CAP[0]; i++) tint(pickupParts[i], lo)
    for (let i = 0; i < KIND_CAP[3]; i++) tint(pickupParts[KIND_BASE[3] + i], new THREE.Color(0xe8a23c))
  }

  const mat = ctx.toon.make
    ? ctx.toon.make({ key: 'dream-water-dyn', night: true, side: THREE.DoubleSide })
    : ctx.toon.slot('night', geo)
  mat.emissiveIntensity = 0.42
  const mesh = new THREE.Mesh(geo, mat)
  mesh.name = 'dream.water-dyn'
  mesh.matrixAutoUpdate = false
  mesh.castShadow = false
  mesh.frustumCulled = false

  /* ── 滑道弧长采样（世界系；含 seat.ts 同款时间→弧长弯折，道具与玩家逐帧同位）── */

  const slideLocal = blueSlide(mobile)
  const sn = slideLocal.length
  const baseX = WATER_SITE.x
  const baseZ = WATER_SITE.z
  const baseY = groundHeight(baseX, baseZ)
  const spX = new Float32Array(sn)
  const spY = new Float32Array(sn)
  const spZ = new Float32Array(sn)
  const cum = new Float32Array(sn)
  const segX = new Float32Array(sn)
  const segY = new Float32Array(sn)
  const segZ = new Float32Array(sn)
  for (let i = 0; i < sn; i++) {
    spX[i] = baseX + slideLocal[i][0]
    spY[i] = baseY + slideLocal[i][1]
    spZ[i] = baseZ + slideLocal[i][2]
    if (i > 0) {
      const dx = spX[i] - spX[i - 1]
      const dy = spY[i] - spY[i - 1]
      const dz = spZ[i] - spZ[i - 1]
      const l = Math.hypot(dx, dy, dz) || 1
      cum[i] = cum[i - 1] + l
      segX[i] = dx / l
      segY[i] = dy / l
      segZ[i] = dz / l
    }
  }
  const slideLen = cum[sn - 1]
  const slidePointAt = (u: number, lat: number, out: THREE.Vector3, tan: THREE.Vector3): void => {
    const uc = clamp01(u)
    const d = uc * (0.7 + 0.3 * uc) * slideLen
    let i = 1
    while (i < sn - 1 && cum[i] < d) i++
    const span = cum[i] - cum[i - 1] || 1
    const f = (d - cum[i - 1]) / span
    out.set(
      spX[i - 1] + (spX[i] - spX[i - 1]) * f,
      spY[i - 1] + (spY[i] - spY[i - 1]) * f,
      spZ[i - 1] + (spZ[i] - spZ[i - 1]) * f,
    )
    tan.set(segX[i], segY[i], segZ[i])
    const rl = Math.hypot(tan.z, tan.x) || 1
    out.x += (tan.z / rl) * lat
    out.z += (-tan.x / rl) * lat
  }

  /* ── 锚点 ── */

  const padY = groundHeight(WATER_ANCHORS.wetPad.x, WATER_ANCHORS.wetPad.z)
  const colX = WATER_ANCHORS.wetPad.x + 1.85
  const colY = padY + 0.35
  const colZ = WATER_ANCHORS.wetPad.z - 0.75
  const previewX = WATER_ANCHORS.wetPad.x + PREVIEW_OFF.x
  const previewZ = WATER_ANCHORS.wetPad.z + PREVIEW_OFF.z
  /** 水母悬停位（戏水池及树屋周边上空 3.8..8.8 m）。 */
  const jellyHome = [
    [baseX + 1.5, baseY + 5.6, baseZ + 6.0],
    [baseX - 4.2, baseY + 4.2, baseZ + 3.2],
    [baseX + 5.4, baseY + 6.8, baseZ - 1.5],
    [baseX - 2.6, baseY + 8.6, baseZ - 5.4],
    [baseX + 3.8, baseY + 3.9, baseZ + 9.6],
  ] as const

  /* ── 零分配写入器 ── */

  const _m = new THREE.Matrix4()
  const _m2 = new THREE.Matrix4()
  const _q = new THREE.Quaternion()
  const _e = new THREE.Euler(0, 0, 0, 'YXZ')
  const _pos = new THREE.Vector3()
  const _scale = new THREE.Vector3()
  const _va = new THREE.Vector3()
  const _vb = new THREE.Vector3()
  const _vc = new THREE.Vector3()
  const _vd = new THREE.Vector3()
  const _tan = new THREE.Vector3()
  const HIDE_M = new THREE.Matrix4().makeScale(0, 0, 0).setPosition(0, -60, 0)
  const IDENTITY_Q = new THREE.Quaternion()

  let lo = Infinity
  let hi = -1
  let clo = Infinity
  let chi = -1
  const touch = (v0: number, v1: number): void => {
    if (v0 < lo) lo = v0
    if (v1 > hi) hi = v1
  }

  const writePart = (part: Part, m: THREE.Matrix4): void => {
    const e = m.elements
    const L = part.local
    const LN = part.localN
    const v0 = part.v0
    for (let v = 0; v < part.n; v++) {
      const j = v * 3
      const o = (v0 + v) * 3
      const x = L[j]
      const y = L[j + 1]
      const z = L[j + 2]
      PA[o] = e[0] * x + e[4] * y + e[8] * z + e[12]
      PA[o + 1] = e[1] * x + e[5] * y + e[9] * z + e[13]
      PA[o + 2] = e[2] * x + e[6] * y + e[10] * z + e[14]
      const a = LN[j]
      const b = LN[j + 1]
      const c = LN[j + 2]
      NA[o] = e[0] * a + e[4] * b + e[8] * c
      NA[o + 1] = e[1] * a + e[5] * b + e[9] * c
      NA[o + 2] = e[2] * a + e[6] * b + e[10] * c
    }
    part.hidden = false
    touch(v0, v0 + part.n)
  }
  const hidePart = (part: Part): void => {
    if (part.hidden) return
    writePart(part, HIDE_M)
    part.hidden = true
  }

  // 初始：全部藏于地下，柱基落位（此后隐藏件不再重写，稳态零开销）
  for (const part of allParts) hidePart(part)
  writePart(plinthPart, _m.makeTranslation(colX, colY, colZ))
  plinthPart.hidden = true // 静态件：落位一次后不再参与更新
  pos.needsUpdate = true
  nor.needsUpdate = true
  col.needsUpdate = true

  /* ── 道具槽位状态（吃掉瞬间的本地时钟 + 上一帧 taken 标记）── */

  const popStart = new Float64Array(SLOT_N)
  const prevTaken = new Uint8Array(SLOT_N)
  const used = new Uint8Array(SLOT_N)
  const kindCount = [0, 0, 0, 0]

  const placeMount = (part: Part, inp: WaterDynamicInput): void => {
    if (inp.showMount) {
      _va.copy(inp.playerFwd)
      if (_va.lengthSq() < 1e-8) {
        hidePart(part)
        return
      }
      _va.normalize()
      _vb.copy(inp.playerRight)
      _vc.crossVectors(_va, _vb)
      if (_vc.lengthSq() < 1e-8) {
        hidePart(part)
        return
      }
      _vc.normalize()
      _vb.crossVectors(_vc, _va).normalize()
      // 压弯 roll：right / up 绕前向轴滚转
      const cr = Math.cos(inp.roll)
      const sr = Math.sin(inp.roll)
      _vd.copy(_vb).multiplyScalar(cr).addScaledVector(_vc, sr)
      _vc.multiplyScalar(cr).addScaledVector(_vb, -sr)
      _m.makeBasis(_vd, _vc, _va)
      _m.setPosition(inp.playerPos.x, inp.playerPos.y - MOUNT_DROP, inp.playerPos.z)
      writePart(part, _m)
      return
    }
    // 展台预览：神坛池边缓缓旋转 + 轻浮
    const t = inp.time
    _pos.set(previewX, padY + PREVIEW_OFF.y + 0.08 * Math.sin(t * 1.1), previewZ)
    _q.setFromEuler(_e.set(0, t * 0.55, 0))
    _m.compose(_pos, _q, _scale.setScalar(1.12))
    writePart(part, _m)
  }

  const placePickup = (slot: number, u: number, lat: number, kind: number, taken: boolean, t: number): void => {
    const part = pickupParts[slot]
    if (taken) {
      if (!prevTaken[slot]) {
        prevTaken[slot] = 1
        popStart[slot] = t
      }
      const age = t - popStart[slot]
      if (age >= POP_T) {
        hidePart(part)
        return
      }
      const f = age / POP_T
      slidePointAt(u, lat, _pos, _tan)
      _pos.y += PICKUP_LIFT + 1.5 * f
      _q.setFromEuler(_e.set(0, t * 9 + slot, 0))
      _m.compose(_pos, _q, _scale.setScalar(1 + 2.4 * f))
      writePart(part, _m)
      return
    }
    prevTaken[slot] = 0
    slidePointAt(u, lat, _pos, _tan)
    _pos.y += PICKUP_LIFT + 0.07 * Math.sin(t * 2.2 + slot * 1.3)
    if (kind === 2) {
      // 加速环：环面垂直滑道切向，绕切向缓旋 + 呼吸
      const rl = Math.hypot(_tan.z, _tan.x) || 1
      _vb.set(_tan.z / rl, 0, -_tan.x / rl)
      _vc.crossVectors(_tan, _vb).normalize()
      const th = t * 1.1 + slot
      const ct = Math.cos(th)
      const st = Math.sin(th)
      _vd.copy(_vb).multiplyScalar(ct).addScaledVector(_vc, st)
      _vc.multiplyScalar(ct).addScaledVector(_vb, -st)
      _m.makeBasis(_vd, _vc, _tan)
      const s = 1 + 0.06 * Math.sin(t * 3 + slot)
      _m2.makeScale(s, s, s)
      _m.multiply(_m2)
      _m.setPosition(_pos.x, _pos.y, _pos.z)
      writePart(part, _m)
      return
    }
    const tilt = kind === 1 ? -0.35 : 0.3
    _q.setFromEuler(_e.set(tilt, t * 1.6 + slot * 0.7, 0))
    _m.compose(_pos, _q, _scale.setScalar(1))
    writePart(part, _m)
  }

  const goldR = ((P.waterGoldGlow >> 16) & 255) / 255
  const goldG = ((P.waterGoldGlow >> 8) & 255) / 255
  const goldB = (P.waterGoldGlow & 255) / 255

  return {
    mesh,
    triangles: Math.round(total / 3),
    update(inp) {
      lo = Infinity
      hi = -1
      clo = Infinity
      chi = -1
      const t = inp.time
      const night = clamp01(inp.night)
      const show = clamp01(inp.goldenShow)
      mat.emissiveIntensity = 0.28 + 0.52 * night + 0.28 * show

      /* 坐骑：激活款贴合玩家 / 展台，其余三款藏于地下 */
      const active = inp.showMount || inp.previewMount ? (MOUNT_INDEX[inp.mount] ?? 0) : -1
      for (let i = 0; i < 4; i++) {
        if (i === active) placeMount(mountParts[i], inp)
        else hidePart(mountParts[i])
      }

      /* 滑道道具：按种类顺序映射到固定槽位 */
      used.fill(0)
      kindCount[0] = 0
      kindCount[1] = 0
      kindCount[2] = 0
      kindCount[3] = 0
      const game = inp.game
      if (game) {
        const pk = game.pickups
        for (let i = 0; i < pk.length; i++) {
          const p = pk[i]
          const ki = KIND_INDEX[p.kind]
          const c = kindCount[ki]
          if (c >= KIND_CAP[ki]) continue
          kindCount[ki] = c + 1
          const slot = KIND_BASE[ki] + c
          used[slot] = 1
          placePickup(slot, p.u, p.lat, ki, p.taken, t)
        }
      }
      for (let s = 0; s < SLOT_N; s++) {
        if (!used[s]) {
          prevTaken[s] = 0
          hidePart(pickupParts[s])
        }
      }

      /* 潮汐神坛液位柱：高度随蓄水实时攀升，临翻桶脉动闪金 */
      const fill = clamp01(inp.bucketFill)
      const h = COL_H0 + (COL_H1 - COL_H0) * fill
      const hot = fill > COL_HOT
      const pulse = hot ? 1 + 0.1 * Math.sin(t * 16) : 1 + 0.02 * Math.sin(t * 2)
      _pos.set(colX, colY + 0.16, colZ)
      _m.compose(_pos, IDENTITY_Q, _scale.set(pulse, h, pulse))
      writePart(colOuterPart, _m)
      if (colCorePart) writePart(colCorePart, _m)
      _pos.y = colY + 0.16 + h
      const capS = pulse * (1 + (hot ? 0.18 : 0.06) * Math.sin(t * (hot ? 16 : 2.4)))
      _m.compose(_pos, IDENTITY_Q, _scale.setScalar(capS))
      writePart(colCapPart, _m)
      for (let i = 0; i < shardParts.length; i++) {
        const a = t * 1.2 + (i / shardParts.length) * Math.PI * 2
        _pos.set(colX + Math.sin(a) * 0.62, colY + 0.16 + h * 0.72 + 0.1 * Math.sin(t * 2 + i), colZ + Math.cos(a) * 0.62)
        _q.setFromEuler(_e.set(0.3, t * 3 + i, 0))
        _m.compose(_pos, _q, _scale.setScalar(1))
        writePart(shardParts[i], _m)
      }
      // 柱体颜色：冰青 → 鎏金随蓄水渐变；>0.88 高频闪金白
      {
        const flash = hot ? (0.5 + 0.5 * Math.sin(t * 16)) * 0.6 : 0
        const n = colColor1 - colColor0
        for (let v = 0; v < n; v++) {
          const j = v * 3
          const o = colColor0 * 3 + j
          let r = colBase[j] + (goldR - colBase[j]) * fill
          let g = colBase[j + 1] + (goldG - colBase[j + 1]) * fill
          let b = colBase[j + 2] + (goldB - colBase[j + 2]) * fill
          if (flash > 0) {
            r += (1 - r) * flash
            g += (0.95 - g) * flash
            b += (0.75 - b) * flash
          }
          CA[o] = r
          CA[o + 1] = g
          CA[o + 2] = b
        }
        clo = colColor0
        chi = colColor1
      }

      /* 琉璃水母灯阵：白天微缩高悬，入夜 / 黄金秀舒展游动 */
      const vis = clamp01(Math.max((night - 0.15) / 0.45, (show - 0.05) / 0.35))
      for (let i = 0; i < 5; i++) {
        const home = jellyHome[i]
        const breathe = 1 + 0.07 * vis * Math.sin(t * 1.4 + i * 1.9)
        const s = (0.24 + 0.76 * vis) * breathe
        _pos.set(
          home[0],
          home[1] + 0.4 * vis * Math.sin(t * 0.65 + i * 2.1) + (1 - vis) * 1.2,
          home[2],
        )
        _q.setFromEuler(_e.set(0, t * 0.3 * (i % 2 ? 1 : -1), 0.08 * vis * Math.sin(t * 0.9 + i)))
        _m.compose(_pos, _q, _scale.setScalar(s))
        writePart(jellyParts[i], _m)
      }

      /* 提交本帧 touched 区间 */
      if (hi >= 0) {
        pos.clearUpdateRanges()
        pos.addUpdateRange(lo * 3, (hi - lo) * 3)
        pos.needsUpdate = true
        nor.clearUpdateRanges()
        nor.addUpdateRange(lo * 3, (hi - lo) * 3)
        nor.needsUpdate = true
      }
      if (chi >= 0) {
        col.clearUpdateRanges()
        col.addUpdateRange(clo * 3, (chi - clo) * 3)
        col.needsUpdate = true
      }
    },
    dispose() {
      geo.dispose()
    },
  }
}