/**
 * 跟拍镜头避障（纯逻辑，零 THREE / DOM，node 可测）—— IDOK-644 V2「跟拍镜头不穿体块」。
 *
 * 镜头臂 = 注视点 L 沿视线反向外伸 boom 米。每帧求「臂最多伸多长」（armReach），再由 BoomSmoother 平滑收放：
 * 1. 平面占地（contract 碰撞表 + b.extra，FootprintIndex）：沿臂每 CAM_STEP 采样，采样点（含相机球半径）落进占地、
 *    且离脚底高度低于该占地的假定顶高就算挡。细栏（排队迷宫 / 围合 / 护栏 / 拴马桩：半厚 ≤ RAIL_HALF_M；整园围栏）
 *    顶高按 RAIL_TOP_M 算 —— 镜头从栏杆上方越过不再被收成近景；其余占地仍按 OVER_ROOF 当实心体块（同旧版）。
 *    矮宽台（正门假山）按 CAM_FOOT_BANDS 拆成竖直圆柱段：台面交体块三角，台上不进网格的雕塑 / 招牌按段挡。
 * 2. 体块三角（TriSet = 多块 TriGrid；数据由 player 登记：园区远圈总表 mld-far 常驻 + 玩家附近 followMax+6 m 内的
 *    近圈簇网格 `<簇>:near:toon`，边全 < 1.2 m 的小件不收；城门、门楼、站台棚、挑檐这类不进碰撞表的体块靠它挡）：
 *    网格只取臂扫过的几格，5 条射线（臂中线 + 相机端上下左右各偏 camRadius 的收敛线）双面求交。
 *    低于注视点的近水平面（地面条带 / 台面顶）不算，贴地交给 player.clampCamera 抬高（旧行为）。
 *    每条挡线同时给出「挡区」[撞点前 HARD_GAP, 穿出点 + 半径]：相机落在挡区里就是在体块内部。
 * 3. BoomSmoother：相机进了挡区当帧退到挡区近端（硬约束，不切进墙）；其余被挡时临界阻尼收臂（IN_S，起步零速，
 *    转镜头把柱 / 墙扫进臂中间也不一帧跳）；挡解除后先稳住 RELEASE_HOLD_S 再临界阻尼缓放；挡 / 不挡逐帧交替也不抖。
 *    另探一条「相机端 + 提前量」线（CamLead：横移速度 × LEAD_S）—— 转镜头扫进墙角 / 柱子之前就开始收。
 * 4. 地形（terrainReach，V2-E §7-4 镜头避台）：相机中心落点下限 = CamFloor（地面 / 桥面 / 台边压顶矮墙顶 + CAM_GROUND_M，
 *    水面 + 0.3；player.clampCamera 同一口径）。沿臂采样：落点被地形抬高的增量陡过 TERRAIN_LIFT_SLOPE（臂扫到压顶矮墙 /
 *    桥面边 / 陡坎）或注视点到落点的视线擦地（低于地面 + SIGHT_M）就收在该处之前。匀坡 / 台阶 / 墙脚仰视贴地只抬不收。
 *    不记挡区：抬高本身保证不入地，收放交给 BoomSmoother 平滑（不一帧跳）。
 */
import { MLD_PLAYER, type MldObstacle } from '../contract.ts'

/** 平面占地沿臂采样步长（米，同旧版）。 */
export const CAM_STEP = 0.35
/** 平面占地无高度：采样点高出脚底这么多即视为已越过屋顶（同旧版）。 */
export const OVER_ROOF = 12
/** 细栏判定：有向矩形半厚 ≤ 该值（排队栏 0.06、围合 0.06 / 0.08、拴马桩 0.12）。 */
export const RAIL_HALF_M = 0.13
/** 细栏假定顶高（米，离脚底；排队栏 / 护栏实高 ≈ 1.0–1.2）。 */
export const RAIL_TOP_M = 1.3
/** 平面占地挡住时的最短臂（同旧版）。 */
export const FOOT_MIN_REACH = 0.45
/** 体块挡住时的最短臂（背贴墙：相机几乎在注视点，角色已藏起）。 */
export const MIN_REACH = 0.3
/** 相机离撞点的硬下限（米）：平滑收臂再慢也不越过「撞点前这么远」—— 近裁面 0.15 m，不切进墙。 */
export const HARD_GAP = 0.15
/** 体块三角网格边长（米）。 */
export const TRI_CELL_M = 8
/** 低于注视点这么多的近水平三角不算挡（地面条带 / 台面顶；贴地由 clampCamera 抬高）。 */
export const NEAR_FLOOR_M = 0.55
/** 近水平判定：|法线 y| ≥ 该值。 */
const FLAT_NY = 0.85
/** 收臂平滑时间（秒，临界阻尼：约 0.24 s 收掉 95%；起步零速，转镜头扫进柱 / 墙也不一帧跳）。 */
export const IN_S = 0.1
/** 放臂平滑时间（秒，临界阻尼：0.5 s 放回约 60%、1.5 s 放回 > 95%；起步零速）。 */
export const RELEASE_S = 0.5
/** 最近一次收臂后要稳住这么久才开始放（防挡 / 不挡交替时来回弹）。 */
export const RELEASE_HOLD_S = 0.3
/** 挡点比现臂长远出这么多（米）就不算压着相机（放臂稳住期照走）。 */
const BLOCK_EPS = 0.02
/** 提前量：相机端按当前横移速度外推这么久（秒）再探一条线 —— 转镜头扫进墙角 / 柱子之前就开始收，不靠挡区硬退。 */
export const LEAD_S = 0.15
/** 提前量上限（米）。 */
export const LEAD_MAX_M = 3
/** 横移速度低通（秒；滤掉指针抖动）。 */
const LEAD_FILTER_S = 0.05
/** 提前量短于此（米）不探。 */
const LEAD_MIN_M = 0.05

// ── 平面占地 ─────────────────────────────────────────────────────────────

/** 占地对镜头的假定顶高（米，离脚底）：细栏矮，其余按实心体块。 */
export function footTop(o: MldObstacle): number {
  if (o.label === 'perimeter-rail') return RAIL_TOP_M
  if (o.kind === 'box' && Math.min(o.hw, o.hd) <= RAIL_HALF_M) return RAIL_TOP_M
  return OVER_ROOF
}

/** 镜头专用占地改写的一段竖直圆柱（半径 / 底高 / 顶高，米；高度离脚底）。 */
export interface CamFootBand {
  readonly r: number
  readonly lo: number
  readonly hi: number
}

/**
 * 镜头专用：圆形占地按 label 拆成竖直圆柱段（走路碰撞不变）。
 * 正门假山（lands/gate/build.ts）= 须弥座 + 主岩团顶 ≈ 2 m 的矮宽台：岩团在体块三角网格里，镜头按真实岩面收；
 * 台上两只吉祥物（脚 ≈ 1.7、托举手 ≈ 3.7，离中心 ≈ 2 m）与 6.6 m 云牌（≈ 3.66–5.72）是小件 / 招牌、不进网格，按实心段挡（各留相机球）。
 * 旧口径整圈 r 4.2 当 12 m 高墙：贴着假山把镜头转向岩团，臂第一步就收到 FOOT_MIN_REACH（镜头钻进角色脑袋、满屏岩壁）。
 */
export const CAM_FOOT_BANDS: Readonly<Record<string, readonly CamFootBand[]>> = {
  'gate-mascot-rock': [
    { r: 2.6, lo: 1.45, hi: 4.1 },
    { r: 3.7, lo: 3.35, hi: 6.1 },
  ],
}

/** 镜头专用：盒形占地按 label 换外包盒（半宽 hw / 半长 hd / 中心沿局部 z 偏移 dz，米；走路碰撞不变）。 */
export interface CamFootBox {
  readonly hw: number
  readonly hd: number
  readonly dz: number
}

/**
 * 镜头专用：盒形占地按 label 追加一块外包盒（走路碰撞不变）。
 * 返程大巴（bus.ts 局部系车头朝 −z，+x 车门侧）：行走盒 1.32 × 6.1 不含兔耳后视镜（x ±1.49、z −6.52）与开足的外摆门
 * （外缘 ≈ 1.45、z −5.6..−3.53）。正门开场镜头臂擦着车头右角停在镜子后 1.2 m，深色镜壳 + 车影 = 画面左上纯黑块。
 * 外包盒只包车头 3.3 m（半宽 1.55、z −6.7..−3.4）：开场镜头收在车头右角外侧，镜子偏出视场。
 * 外包盒是「软」占地：行走盒照留；注视点离外包盒不到相机球 + 2 步（人贴车头站）时这一臂不查它，
 * 免得臂头一两步就被挡、镜头收到 FOOT_MIN_REACH 钻进脑袋（行走盒比相机球多出玩家半径 − 相机球 = 0.05 m，外包盒没有）。
 */
export const CAM_FOOT_BOXES: Readonly<Record<string, CamFootBox>> = {
  'return-bus': { hw: 1.55, hd: 1.65, dz: -5.05 },
}

/** 镜头外包盒（局部 z 偏移按 footHit 同一旋转换回世界）。 */
function camBox(o: MldObstacle & { kind: 'box' }, g: CamFootBox): MldObstacle {
  return { ...o, x: o.x + g.dz * Math.sin(o.rot), z: o.z + g.dz * Math.cos(o.rot), hw: g.hw, hd: g.hd }
}

function footHit(o: MldObstacle, x: number, z: number, r: number): boolean {
  const dx = x - o.x
  const dz = z - o.z
  if (o.kind === 'circle') return dx * dx + dz * dz < (o.r + r) * (o.r + r)
  const c = Math.cos(o.rot)
  const s = Math.sin(o.rot)
  // 世界 → 局部（同 collision.obstaclePush）
  const lx = dx * c - dz * s
  const lz = dx * s + dz * c
  const ox = Math.abs(lx) - o.hw
  const oz = Math.abs(lz) - o.hd
  if (ox <= 0 && oz <= 0) return true
  const qx = Math.max(0, ox)
  const qz = Math.max(0, oz)
  return qx * qx + qz * qz < r * r
}

const cellKey = (kx: number, kz: number) => (kx + 32768) * 65536 + (kz + 32768)

/** 平面占地 + 假定顶高的均匀网格（只给镜头臂用；走路碰撞仍是 collision.ts）。 */
export class FootprintIndex {
  readonly size: number
  private readonly list: readonly MldObstacle[]
  private readonly top: Float32Array
  /** 底高（CAM_FOOT_BANDS 段才有；其余 −∞ = 落地实心）。 */
  private readonly bot: Float32Array
  private readonly cells = new Map<number, number[]>()
  /** CAM_FOOT_BOXES 软盒下标（少量，逐个查）。 */
  private readonly soft: readonly number[]
  private readonly isSoft: Uint8Array
  private readonly stamp: Uint32Array
  private tick = 0
  readonly cellM: number
  constructor(src: readonly MldObstacle[], cellM = 16) {
    this.cellM = cellM
    const list: MldObstacle[] = []
    const lo: number[] = []
    const hi: number[] = []
    const soft: number[] = []
    for (const o of src) {
      const bands = o.kind === 'circle' ? CAM_FOOT_BANDS[o.label] : undefined
      if (o.kind === 'circle' && bands) {
        for (const b of bands) {
          list.push({ ...o, r: b.r })
          lo.push(b.lo)
          hi.push(b.hi)
        }
      } else {
        list.push(o)
        lo.push(-Infinity)
        hi.push(footTop(o))
        const g = o.kind === 'box' ? CAM_FOOT_BOXES[o.label] : undefined
        if (o.kind === 'box' && g) {
          soft.push(list.length)
          list.push(camBox(o, g))
          lo.push(-Infinity)
          hi.push(footTop(o))
        }
      }
    }
    this.soft = soft
    this.isSoft = new Uint8Array(list.length)
    for (const i of soft) this.isSoft[i] = 1
    this.list = list
    this.size = src.length
    this.top = Float32Array.from(hi)
    this.bot = Float32Array.from(lo)
    this.stamp = new Uint32Array(list.length)
    for (let i = 0; i < list.length; i++) {
      const o = list[i]
      const R = o.kind === 'circle' ? o.r : Math.hypot(o.hw, o.hd)
      const x0 = Math.floor((o.x - R) / cellM)
      const x1 = Math.floor((o.x + R) / cellM)
      const z0 = Math.floor((o.z - R) / cellM)
      const z1 = Math.floor((o.z + R) / cellM)
      for (let kx = x0; kx <= x1; kx++) {
        for (let kz = z0; kz <= z1; kz++) {
          const k = cellKey(kx, kz)
          const c = this.cells.get(k)
          if (c) c.push(i)
          else this.cells.set(k, [i])
        }
      }
    }
  }

  /** 同 blocked，返回挡住的占地 label（验收对账用，不进每帧路径）。 */
  hitLabel(x: number, z: number, r: number, h: number): string | null {
    for (let i = 0; i < this.list.length; i++) {
      if (h < this.top[i] && h >= this.bot[i] && footHit(this.list[i], x, z, r)) return this.list[i].label
    }
    return null
  }

  /** 点 (x, z) 离某个软盒是否不到 r（人贴车站：这一臂只查硬占地）。 */
  softAt(x: number, z: number, r: number): boolean {
    for (const i of this.soft) if (footHit(this.list[i], x, z, r)) return true
    return false
  }

  /** 半径 r 的球心 (x, z)、离脚底 h 米：是否落进某个顶高 > h 的占地（hard = 不查软盒）。 */
  blocked(x: number, z: number, r: number, h: number, hard = false): boolean {
    const m = this.cellM
    const x0 = Math.floor((x - r) / m)
    const x1 = Math.floor((x + r) / m)
    const z0 = Math.floor((z - r) / m)
    const z1 = Math.floor((z + r) / m)
    const t = ++this.tick
    for (let kx = x0; kx <= x1; kx++) {
      for (let kz = z0; kz <= z1; kz++) {
        const c = this.cells.get(cellKey(kx, kz))
        if (!c) continue
        for (let j = 0; j < c.length; j++) {
          const i = c[j]
          if (this.stamp[i] === t) continue
          this.stamp[i] = t
          if (hard && this.isSoft[i]) continue
          if (h < this.top[i] && h >= this.bot[i] && footHit(this.list[i], x, z, r)) return true
        }
      }
    }
    return false
  }
}

// ── 体块三角 ─────────────────────────────────────────────────────────────

/** 射线求交源（单张 TriGrid 或多张拼的 TriSet）。 */
export interface TriCaster {
  /** 已收进来的三角数。 */
  readonly count: number
  /** 上次 raycast 实测的三角数（性能统计）。 */
  readonly tested: number
  raycast(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, maxT: number, floorY?: number): number
}

/**
 * 三角汤（每 9 个数一个三角）的 XZ 均匀网格 + 双面射线求交。可分批收（add），收一半也能查（已收的部分生效）。
 * add 可带 4×4 列主序矩阵（局部 → 世界）与最短最长边门槛（小件不挡镜头）。
 */
export class TriGrid implements TriCaster {
  count = 0
  tested = 0
  readonly cellM: number
  /** 已收三角的世界包围盒（多张拼查时先按它剔）。 */
  minX = Infinity
  maxX = -Infinity
  minY = Infinity
  maxY = -Infinity
  minZ = Infinity
  maxZ = -Infinity
  /** 每三角：v0(3) e1(3) e2(3)。 */
  private readonly v: Float32Array
  /** 每三角包围盒：minX maxX minY maxY minZ maxZ。 */
  private readonly box: Float32Array
  /** 近水平三角。 */
  private readonly flat: Uint8Array
  private readonly cells = new Map<number, number[]>()
  private readonly stamp: Uint32Array
  private tick = 0

  constructor(capacity: number, cellM = TRI_CELL_M) {
    this.cellM = cellM
    this.v = new Float32Array(capacity * 9)
    this.box = new Float32Array(capacity * 6)
    this.flat = new Uint8Array(capacity)
    this.stamp = new Uint32Array(capacity)
  }

  /** 世界坐标三角汤一次收完（测试 / 远圈总表）。 */
  static fromSoup(pos: ArrayLike<number>, triCount: number, cellM = TRI_CELL_M): TriGrid {
    const g = new TriGrid(triCount, cellM)
    g.add(pos, 0, triCount, null, 0)
    return g
  }

  /**
   * 收第 from…to−1 个三角（pos 每 9 个数一个三角）；m = 局部 → 世界（列主序 16 个数，null = 已是世界）；
   * 最长边 < minEdge 的三角不收（小件 / 碎件不挡镜头）。
   */
  add(pos: ArrayLike<number>, from: number, to: number, m: ArrayLike<number> | null, minEdge: number): void {
    const cellM = this.cellM
    const v = this.v
    const box = this.box
    const cap = this.stamp.length
    const me2 = minEdge * minEdge
    const P = new Float64Array(9)
    for (let t = from; t < to && this.count < cap; t++) {
      const o = t * 9
      for (let j = 0; j < 9; j += 3) {
        const x = pos[o + j], y = pos[o + j + 1], z = pos[o + j + 2]
        if (m) {
          P[j] = m[0] * x + m[4] * y + m[8] * z + m[12]
          P[j + 1] = m[1] * x + m[5] * y + m[9] * z + m[13]
          P[j + 2] = m[2] * x + m[6] * y + m[10] * z + m[14]
        } else {
          P[j] = x
          P[j + 1] = y
          P[j + 2] = z
        }
      }
      const ax = P[0], ay = P[1], az = P[2]
      const e1x = P[3] - ax, e1y = P[4] - ay, e1z = P[5] - az
      const e2x = P[6] - ax, e2y = P[7] - ay, e2z = P[8] - az
      if (me2 > 0) {
        const fx = P[6] - P[3], fy = P[7] - P[4], fz = P[8] - P[5]
        const l1 = e1x * e1x + e1y * e1y + e1z * e1z
        const l2 = e2x * e2x + e2y * e2y + e2z * e2z
        const l3 = fx * fx + fy * fy + fz * fz
        if (l1 < me2 && l2 < me2 && l3 < me2) continue
      }
      const nx = e1y * e2z - e1z * e2y
      const ny = e1z * e2x - e1x * e2z
      const nz = e1x * e2y - e1y * e2x
      const nl = Math.hypot(nx, ny, nz)
      if (!(nl > 1e-8)) continue
      const n = this.count++
      const w = n * 9
      v[w] = ax; v[w + 1] = ay; v[w + 2] = az
      v[w + 3] = e1x; v[w + 4] = e1y; v[w + 5] = e1z
      v[w + 6] = e2x; v[w + 7] = e2y; v[w + 8] = e2z
      const b = n * 6
      const x0 = Math.min(ax, P[3], P[6]), x1 = Math.max(ax, P[3], P[6])
      const y0 = Math.min(ay, P[4], P[7]), y1 = Math.max(ay, P[4], P[7])
      const z0 = Math.min(az, P[5], P[8]), z1 = Math.max(az, P[5], P[8])
      box[b] = x0; box[b + 1] = x1; box[b + 2] = y0; box[b + 3] = y1; box[b + 4] = z0; box[b + 5] = z1
      if (x0 < this.minX) this.minX = x0
      if (x1 > this.maxX) this.maxX = x1
      if (y0 < this.minY) this.minY = y0
      if (y1 > this.maxY) this.maxY = y1
      if (z0 < this.minZ) this.minZ = z0
      if (z1 > this.maxZ) this.maxZ = z1
      this.flat[n] = Math.abs(ny) / nl >= FLAT_NY ? 1 : 0
      const kx0 = Math.floor(x0 / cellM), kx1 = Math.floor(x1 / cellM)
      const kz0 = Math.floor(z0 / cellM), kz1 = Math.floor(z1 / cellM)
      for (let kx = kx0; kx <= kx1; kx++) {
        for (let kz = kz0; kz <= kz1; kz++) {
          const k = cellKey(kx, kz)
          const c = this.cells.get(k)
          if (c) c.push(n)
          else this.cells.set(k, [n])
        }
      }
    }
  }

  /** 线段 o + d·t（0 < t ≤ maxT）的包围盒是否碰到已收三角的包围盒。 */
  touches(ox: number, oy: number, oz: number, ex: number, ey: number, ez: number): boolean {
    return !(
      Math.max(ox, ex) < this.minX || Math.min(ox, ex) > this.maxX ||
      Math.max(oy, ey) < this.minY || Math.min(oy, ey) > this.maxY ||
      Math.max(oz, ez) < this.minZ || Math.min(oz, ez) > this.maxZ
    )
  }

  /**
   * 线段 o + d·t（d 单位向量，0 < t ≤ maxT）与三角的最近交点 t；没有 = Infinity。
   * 双面（站在馆里往外也挡）；低于 floorY 的近水平三角跳过。
   */
  raycast(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, maxT: number, floorY = -Infinity): number {
    this.tested = 0
    if (this.count === 0) return Infinity
    const ex = ox + dx * maxT
    const ey = oy + dy * maxT
    const ez = oz + dz * maxT
    if (!this.touches(ox, oy, oz, ex, ey, ez)) return Infinity
    const sx0 = Math.min(ox, ex), sx1 = Math.max(ox, ex)
    const sy0 = Math.min(oy, ey), sy1 = Math.max(oy, ey)
    const sz0 = Math.min(oz, ez), sz1 = Math.max(oz, ez)
    const m = this.cellM
    const kx0 = Math.floor(sx0 / m), kx1 = Math.floor(sx1 / m)
    const kz0 = Math.floor(sz0 / m), kz1 = Math.floor(sz1 / m)
    const t = ++this.tick
    const V = this.v
    const B = this.box
    let best = Infinity
    let tested = 0
    for (let kx = kx0; kx <= kx1; kx++) {
      for (let kz = kz0; kz <= kz1; kz++) {
        const c = this.cells.get(cellKey(kx, kz))
        if (!c) continue
        for (let j = 0; j < c.length; j++) {
          const i = c[j]
          if (this.stamp[i] === t) continue
          this.stamp[i] = t
          const b = i * 6
          if (B[b] > sx1 || B[b + 1] < sx0 || B[b + 2] > sy1 || B[b + 3] < sy0 || B[b + 4] > sz1 || B[b + 5] < sz0) continue
          if (this.flat[i] && B[b + 3] < floorY) continue
          tested++
          const w = i * 9
          const e1x = V[w + 3], e1y = V[w + 4], e1z = V[w + 5]
          const e2x = V[w + 6], e2y = V[w + 7], e2z = V[w + 8]
          // Möller–Trumbore（双面）
          const px = dy * e2z - dz * e2y
          const py = dz * e2x - dx * e2z
          const pz = dx * e2y - dy * e2x
          const det = e1x * px + e1y * py + e1z * pz
          if (det > -1e-10 && det < 1e-10) continue
          const inv = 1 / det
          const qx0 = ox - V[w], qy0 = oy - V[w + 1], qz0 = oz - V[w + 2]
          const u = (qx0 * px + qy0 * py + qz0 * pz) * inv
          if (u < 0 || u > 1) continue
          const qx = qy0 * e1z - qz0 * e1y
          const qy = qz0 * e1x - qx0 * e1z
          const qz = qx0 * e1y - qy0 * e1x
          const vv = (dx * qx + dy * qy + dz * qz) * inv
          if (vv < 0 || u + vv > 1) continue
          const hit = (e2x * qx + e2y * qy + e2z * qz) * inv
          if (hit > 1e-4 && hit <= maxT && hit < best) best = hit
        }
      }
    }
    this.tested = tested
    return best
  }
}

/** 多张 TriGrid 拼查（远圈总表 + 玩家附近的近圈簇网格）：取最近交点。 */
export class TriSet implements TriCaster {
  readonly grids: TriGrid[] = []
  tested = 0
  get count(): number {
    let n = 0
    for (const g of this.grids) n += g.count
    return n
  }

  raycast(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, maxT: number, floorY = -Infinity): number {
    let best = Infinity
    let tested = 0
    for (const g of this.grids) {
      const h = g.raycast(ox, oy, oz, dx, dy, dz, Math.min(maxT, best), floorY)
      tested += g.tested
      if (h < best) best = h
    }
    this.tested = tested
    return best
  }
}

/** 骨骼网格分块登记的一块：紧凑三角汤（网格局部系，已乘停站矩阵）+ 局部包围盒 + 门控。 */
export interface RigOccPart {
  readonly pos: Float32Array
  readonly total: number
  readonly min: readonly [number, number, number]
  readonly max: readonly [number, number, number]
  readonly bone: number
  /** 会动的骨：此刻是否停在登记位姿（null = 静态骨，恒参与）。 */
  readonly live: (() => boolean) | null
}

/** 会动骨的停站登记（第二段由 life/rides.ts 写进 mesh.userData.mldRideOcc）。m = 骨局部 → 网格局部（列主序 16 数）。 */
export interface RigOccBone {
  readonly bone: number
  readonly m: ArrayLike<number>
  readonly live: () => boolean
}

/** 骨骼网格分块 XZ 格边长（米）。 */
export const RIG_OCC_CELL_M = 24
/** 骨骼网格每块最多三角（超了同格再分块）。 */
export const RIG_OCC_MAX_TRIS = 2048

/** 停站位姿扫描步长 / 时长（秒）：确定性步进，至多 STATION_SCAN_S / STATION_STEP_S 步，只在构建时跑一次。 */
export const STATION_STEP_S = 0.05
export const STATION_SCAN_S = 240

/**
 * 动骨的停站时刻（V2-CAMFIX：船身 / 飞翔转盘按这一刻的位姿进镜头三角）：[0, scan) 内第一段连续停站窗的中点；
 * 扫描内一直在动 = null（不登记）；从 0 起一直停 = 0。
 */
export function stationT(moving: (t: number) => boolean, step = STATION_STEP_S, scan = STATION_SCAN_S): number | null {
  if (!(step > 0) || !(scan > 0) || !Number.isFinite(step + scan)) return null
  const n = Math.min(1e6, Math.round(scan / step))
  let from = -1
  for (let i = 0; i < n; i++) {
    const t = i * step
    if (!moving(t)) {
      if (from < 0) from = t
    } else if (from >= 0) return (from + t - step) / 2
  }
  return from >= 0 ? from : null
}

interface RigOccGroup {
  readonly bone: number
  readonly m: ArrayLike<number> | null
  readonly live: (() => boolean) | null
  count: number
  partOffset: number
  written: number
}

/**
 * 大设施骨骼网格按骨号与 XZ 格分块（登记时调用，两遍扫描少分配）：
 * 只收 staticBone（原样坐标，live = null）与 tagged 列出的骨（乘停站矩阵，live = tagged.live）；
 * 三顶点骨号不一致、非有限坐标及未登记骨跳过，重复 tag 以先出现者为准，骨号 = staticBone 的 tag 忽略。
 */
export function rigOccParts(
  pos: ArrayLike<number>,
  bone: ArrayLike<number>,
  staticBone: number,
  tagged: readonly RigOccBone[] | null,
  cellM = RIG_OCC_CELL_M,
  maxTris = RIG_OCC_MAX_TRIS,
): RigOccPart[] {
  const nTris = Math.min(Math.floor(pos.length / 9), Math.floor(bone.length / 3))
  if (nTris <= 0 || !Number.isFinite(cellM) || cellM <= 0) return []
  const cap = Number.isFinite(maxTris) && maxTris >= 1 ? Math.floor(maxTris) : RIG_OCC_MAX_TRIS

  let tagMap: Map<number, RigOccBone> | null = null
  if (tagged && tagged.length > 0) {
    tagMap = new Map()
    for (let i = 0; i < tagged.length; i++) {
      const it = tagged[i]
      if (!it) continue
      const b = it.bone
      if (!Number.isInteger(b) || b < 0 || b === staticBone || tagMap.has(b)) continue
      if (!it.m || it.m.length < 16 || typeof it.live !== 'function') continue
      tagMap.set(b, it)
    }
    if (!tagMap.size) tagMap = null
  }

  // 第一遍：筛选、算分组与各组三角数
  const triGroup = new Int32Array(nTris)
  triGroup.fill(-1)
  const keyToGroup = new Map<string, number>()
  const groups: RigOccGroup[] = []

  for (let t = 0; t < nTris; t++) {
    const v0 = t * 3
    const b0 = Math.round(bone[v0])
    if (!Number.isFinite(b0) || Math.round(bone[v0 + 1]) !== b0 || Math.round(bone[v0 + 2]) !== b0) continue
    let m: ArrayLike<number> | null = null
    let live: (() => boolean) | null = null
    if (b0 !== staticBone) {
      const tag = tagMap?.get(b0)
      if (!tag) continue
      m = tag.m
      live = tag.live
    }
    const o = t * 9
    let x0 = pos[o], y0 = pos[o + 1], z0 = pos[o + 2]
    let x1 = pos[o + 3], y1 = pos[o + 4], z1 = pos[o + 5]
    let x2 = pos[o + 6], y2 = pos[o + 7], z2 = pos[o + 8]
    if (
      !Number.isFinite(x0) || !Number.isFinite(y0) || !Number.isFinite(z0) ||
      !Number.isFinite(x1) || !Number.isFinite(y1) || !Number.isFinite(z1) ||
      !Number.isFinite(x2) || !Number.isFinite(y2) || !Number.isFinite(z2)
    ) continue
    if (m) {
      const m0 = m[0], m1 = m[1], m2 = m[2]
      const m4 = m[4], m5 = m[5], m6 = m[6]
      const m8 = m[8], m9 = m[9], m10 = m[10]
      const m12 = m[12], m13 = m[13], m14 = m[14]
      const ax = m0 * x0 + m4 * y0 + m8 * z0 + m12
      const ay = m1 * x0 + m5 * y0 + m9 * z0 + m13
      const az = m2 * x0 + m6 * y0 + m10 * z0 + m14
      const bx = m0 * x1 + m4 * y1 + m8 * z1 + m12
      const by = m1 * x1 + m5 * y1 + m9 * z1 + m13
      const bz = m2 * x1 + m6 * y1 + m10 * z1 + m14
      const cx = m0 * x2 + m4 * y2 + m8 * z2 + m12
      const cy = m1 * x2 + m5 * y2 + m9 * z2 + m13
      const cz = m2 * x2 + m6 * y2 + m10 * z2 + m14
      if (
        !Number.isFinite(ax) || !Number.isFinite(ay) || !Number.isFinite(az) ||
        !Number.isFinite(bx) || !Number.isFinite(by) || !Number.isFinite(bz) ||
        !Number.isFinite(cx) || !Number.isFinite(cy) || !Number.isFinite(cz)
      ) continue
      x0 = ax; y0 = ay; z0 = az
      x1 = bx; y1 = by; z1 = bz
      x2 = cx; y2 = cy; z2 = cz
    }
    const gx = Math.floor(((x0 + x1 + x2) / 3) / cellM)
    const gz = Math.floor(((z0 + z1 + z2) / 3) / cellM)
    if (!Number.isFinite(gx) || !Number.isFinite(gz)) continue
    const key = `${b0}|${gx}|${gz}`
    let gi = keyToGroup.get(key)
    if (gi === undefined) {
      gi = groups.length
      keyToGroup.set(key, gi)
      groups.push({ bone: b0, m, live, count: 0, partOffset: 0, written: 0 })
    }
    groups[gi].count++
    triGroup[t] = gi
  }

  if (!groups.length) return []

  // 按每组精确三角数一次性分配输出块（顺序确定：组首次出现序 → 组内块序）
  const parts: {
    readonly pos: Float32Array
    readonly total: number
    readonly min: [number, number, number]
    readonly max: [number, number, number]
    readonly bone: number
    readonly live: (() => boolean) | null
  }[] = []
  for (let i = 0; i < groups.length; i++) {
    const g = groups[i]
    g.partOffset = parts.length
    let rem = g.count
    while (rem > 0) {
      const n = rem > cap ? cap : rem
      parts.push({
        pos: new Float32Array(n * 9),
        total: n,
        min: [Infinity, Infinity, Infinity],
        max: [-Infinity, -Infinity, -Infinity],
        bone: g.bone,
        live: g.live,
      })
      rem -= n
    }
  }

  // 第二遍：拷贝变换后坐标，并用写入后的 float32 值更新局部包围盒（确保严格包住块内顶点）
  for (let t = 0; t < nTris; t++) {
    const gi = triGroup[t]
    if (gi < 0) continue
    const g = groups[gi]
    const idx = g.written++
    const p = parts[g.partOffset + Math.floor(idx / cap)]
    const w = (idx % cap) * 9
    const o = t * 9
    let x0 = pos[o], y0 = pos[o + 1], z0 = pos[o + 2]
    let x1 = pos[o + 3], y1 = pos[o + 4], z1 = pos[o + 5]
    let x2 = pos[o + 6], y2 = pos[o + 7], z2 = pos[o + 8]
    const m = g.m
    if (m) {
      const m0 = m[0], m1 = m[1], m2 = m[2]
      const m4 = m[4], m5 = m[5], m6 = m[6]
      const m8 = m[8], m9 = m[9], m10 = m[10]
      const m12 = m[12], m13 = m[13], m14 = m[14]
      const ax = m0 * x0 + m4 * y0 + m8 * z0 + m12
      const ay = m1 * x0 + m5 * y0 + m9 * z0 + m13
      const az = m2 * x0 + m6 * y0 + m10 * z0 + m14
      const bx = m0 * x1 + m4 * y1 + m8 * z1 + m12
      const by = m1 * x1 + m5 * y1 + m9 * z1 + m13
      const bz = m2 * x1 + m6 * y1 + m10 * z1 + m14
      const cx = m0 * x2 + m4 * y2 + m8 * z2 + m12
      const cy = m1 * x2 + m5 * y2 + m9 * z2 + m13
      const cz = m2 * x2 + m6 * y2 + m10 * z2 + m14
      x0 = ax; y0 = ay; z0 = az
      x1 = bx; y1 = by; z1 = bz
      x2 = cx; y2 = cy; z2 = cz
    }
    const dst = p.pos
    dst[w] = x0; dst[w + 1] = y0; dst[w + 2] = z0
    dst[w + 3] = x1; dst[w + 4] = y1; dst[w + 5] = z1
    dst[w + 6] = x2; dst[w + 7] = y2; dst[w + 8] = z2
    const mn = p.min
    const mx = p.max
    for (let k = 0; k < 9; k += 3) {
      const vx = dst[w + k]
      const vy = dst[w + k + 1]
      const vz = dst[w + k + 2]
      if (vx < mn[0]) mn[0] = vx
      if (vx > mx[0]) mx[0] = vx
      if (vy < mn[1]) mn[1] = vy
      if (vy > mx[1]) mx[1] = vy
      if (vz < mn[2]) mn[2] = vz
      if (vz > mx[2]) mx[2] = vz
    }
  }

  return parts
}

// ── 臂长 ────────────────────────────────────────────────────────────────

export interface ArmQuery {
  /** 注视点。 */
  lx: number
  ly: number
  lz: number
  /** 臂方向（单位向量，= 视线反向）。 */
  bx: number
  by: number
  bz: number
  /** 想要的臂长。 */
  boom: number
  /** 脚底高度（世界）。 */
  feetY: number
  /** 相机右 / 上（单位向量，均垂直于臂）。 */
  rx: number
  ry: number
  rz: number
  ux: number
  uy: number
  uz: number
  /** 相机端提前量（世界米，垂直于臂；CamLead 给，缺省 0 = 不探）。 */
  ax?: number
  ay?: number
  az?: number
}

/** 挡区最多几段（占地 1 + 射线 5，合并后）。 */
const MAX_ZONES = 6

export interface ArmHit {
  /** 平滑目标臂长（被挡 = 撞点前留相机球半径）。 */
  reach: number
  /**
   * 挡区（臂长区间，按 lo 升序、互不重叠）：相机中心臂长落在 (lo, hi) 内 = 相机在挡块里 / 贴着挡块，要立刻退到 lo。
   * lo = 撞点前 HARD_GAP（近裁面不切进去），hi = 穿出挡块再留相机球半径；穿不出（臂尽头还在块里）= Infinity。
   */
  readonly zones: Float64Array
  /** 有效挡区段数。 */
  nz: number
  /** 0 不挡、1 平面占地、2 体块三角、3 地形（台边矮墙 / 陡坎 / 视线擦地）。 */
  by: 0 | 1 | 2 | 3
  /** 本次实测三角数。 */
  tested: number
}

export const newArmHit = (): ArmHit => ({ reach: 0, zones: new Float64Array(MAX_ZONES * 2), nz: 0, by: 0, tested: 0 })

const OFFSETS = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
] as const

/** 挡区插入并合并（保持 lo 升序、互不重叠）。 */
function addZone(out: ArmHit, lo: number, hi: number): void {
  const z = out.zones
  let n = out.nz
  // 先把与 [lo, hi] 重叠的段并进来
  let w = 0
  for (let i = 0; i < n; i++) {
    const a = z[i * 2]
    const b = z[i * 2 + 1]
    if (b >= lo && a <= hi) {
      lo = Math.min(lo, a)
      hi = Math.max(hi, b)
    } else {
      z[w * 2] = a
      z[w * 2 + 1] = b
      w++
    }
  }
  n = w
  if (n >= MAX_ZONES) n = MAX_ZONES - 1
  let at = n
  while (at > 0 && z[(at - 1) * 2] > lo) {
    z[at * 2] = z[(at - 1) * 2]
    z[at * 2 + 1] = z[(at - 1) * 2 + 1]
    at--
  }
  z[at * 2] = lo
  z[at * 2 + 1] = hi
  out.nz = n + 1
}

/** 沿射线 o + d·t 从 t0 起找穿出点（下一个面）；没有 = Infinity。 */
function exitAt(tris: TriCaster, ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, t0: number, maxT: number, floorY: number): number {
  const s = t0 + 1e-3
  if (s >= maxT) return Infinity
  const h = tris.raycast(ox + dx * s, oy + dy * s, oz + dz * s, dx, dy, dz, maxT - s, floorY)
  return h === Infinity ? Infinity : s + h
}

/** 镜头臂最多伸多长 + 挡区（纯函数：同输入同输出）。foot / tris 缺省 = 不查那一路。 */
export function armReach(q: ArmQuery, foot: FootprintIndex | null, tris: TriCaster | null, out: ArmHit = newArmHit(), floor: CamFloor | null = null): ArmHit {
  const R = MLD_PLAYER.camRadius
  const boom = q.boom
  let reach = boom
  let by: 0 | 1 | 2 | 3 = 0
  let tested = 0
  out.nz = 0
  // 人贴着软盒站：这一臂（含提前量线）只查硬占地 —— 软盒挡住时臂长 ≥ 2 步，不收到最短
  const hard = foot !== null && foot.softAt(q.lx, q.lz, R + 2 * CAM_STEP)
  if (foot) {
    let hit = -1
    for (let d = CAM_STEP; d <= boom + 1e-6; d += CAM_STEP) {
      const h = q.ly + q.by * d - q.feetY
      const inside = h < OVER_ROOF && foot.blocked(q.lx + q.bx * d, q.lz + q.bz * d, R, h, hard)
      if (hit < 0) {
        if (!inside) continue
        hit = d
        reach = Math.max(FOOT_MIN_REACH, d - CAM_STEP)
        by = 1
      } else if (!inside) {
        addZone(out, reach + HARD_GAP, d)
        hit = -2
        break
      }
    }
    if (hit > 0) addZone(out, reach + HARD_GAP, Infinity)
  }
  if (tris && tris.count > 0) {
    const floorY = q.ly - NEAR_FLOOR_M
    const far = boom + R
    // 臂中线：多探一个相机球半径（相机落点到墙面要留 R）
    const h0 = tris.raycast(q.lx, q.ly, q.lz, q.bx, q.by, q.bz, far, floorY)
    tested += tris.tested
    if (h0 < Infinity) {
      if (h0 - R < reach) {
        reach = h0 - R
        by = 2
      }
      const e = exitAt(tris, q.lx, q.ly, q.lz, q.bx, q.by, q.bz, h0, far, floorY)
      tested += tris.tested
      addZone(out, h0 - HARD_GAP, e + R)
    }
    // 相机端上下左右各偏 R 的收敛线（从注视点出发，掠过侧墙 / 檐口时近裁面不切进去）
    const cx = q.lx + q.bx * boom
    const cy = q.ly + q.by * boom
    const cz = q.lz + q.bz * boom
    for (const [a, b] of OFFSETS) {
      const ex = cx + (q.rx * a + q.ux * b) * R - q.lx
      const ey = cy + (q.ry * a + q.uy * b) * R - q.ly
      const ez = cz + (q.rz * a + q.uz * b) * R - q.lz
      const len = Math.hypot(ex, ey, ez)
      if (len < 1e-6) continue
      const dx = ex / len
      const dy = ey / len
      const dz = ez / len
      const h = tris.raycast(q.lx, q.ly, q.lz, dx, dy, dz, len, floorY)
      tested += tris.tested
      if (h === Infinity) continue
      // 收敛线上的距离换成臂长（相机端偏 R，臂长 boom ↔ 线长 len）
      const k = boom / len
      if (h * k - 0.05 < reach) {
        reach = h * k - 0.05
        by = 2
      }
      const e = exitAt(tris, q.lx, q.ly, q.lz, dx, dy, dz, h, len, floorY)
      tested += tris.tested
      addZone(out, h * k, e === Infinity ? Infinity : e * k)
    }
  }
  // 提前量线：从注视点到「相机端 + 提前量」。只压目标臂长、不记挡区 —— 扫进来之前先收，真扫进时已收得差不多。
  const ax = q.ax ?? 0
  const ay = q.ay ?? 0
  const az = q.az ?? 0
  if (Math.hypot(ax, ay, az) > LEAD_MIN_M) {
    const ex = q.bx * boom + ax
    const ey = q.by * boom + ay
    const ez = q.bz * boom + az
    const len = Math.hypot(ex, ey, ez)
    if (len > 1e-6) {
      const k = boom / len
      const dx = ex / len
      const dy = ey / len
      const dz = ez / len
      if (foot) {
        for (let d = CAM_STEP; d <= len + 1e-6; d += CAM_STEP) {
          const h = q.ly + dy * d - q.feetY
          if (h < OVER_ROOF && foot.blocked(q.lx + dx * d, q.lz + dz * d, R, h, hard)) {
            const r = Math.max(FOOT_MIN_REACH, d * k - CAM_STEP)
            if (r < reach) {
              reach = r
              if (by === 0) by = 1
            }
            break
          }
        }
      }
      if (tris && tris.count > 0) {
        const h = tris.raycast(q.lx, q.ly, q.lz, dx, dy, dz, len + R, q.ly - NEAR_FLOOR_M)
        tested += tris.tested
        if (h < Infinity && h * k - R < reach) {
          reach = h * k - R
          by = 2
        }
      }
    }
  }
  // 地形：臂中线 + 提前量线（提前量线换算回臂长）
  if (floor) {
    const t = terrainReach(q.lx, q.ly, q.lz, q.bx, q.by, q.bz, boom, floor, steepAt)
    if (t < reach) {
      reach = t
      by = 3
    }
    // 陡坎（压顶矮墙 / 桥面边）挡区：相机过了坎前半个球半径就当帧退回 —— 快速倒退 / 快转时不让相机一帧被抬过矮墙
    if (steepAt.d < Infinity) addZone(out, Math.max(MIN_REACH, steepAt.d - (0.5 * MLD_PLAYER.camRadius) / Math.max(0.3, Math.hypot(q.bx, q.bz))), Infinity)
    if (Math.hypot(ax, ay, az) > LEAD_MIN_M) {
      const ex = q.bx * boom + ax
      const ey = q.by * boom + ay
      const ez = q.bz * boom + az
      const len = Math.hypot(ex, ey, ez)
      if (len > 1e-6) {
        const k = boom / len
        const tl = terrainReach(q.lx, q.ly, q.lz, ex / len, ey / len, ez / len, len, floor) * k
        if (tl < reach) {
          reach = tl
          by = 3
        }
      }
    }
  }
  out.reach = Math.min(boom, Math.max(MIN_REACH, reach))
  out.by = by
  out.tested = tested
  return out
}

// ── 地形 ────────────────────────────────────────────────────────────────

/** 相机中心离地下限（米，地面 / 桥面 / 压顶矮墙顶；§7-4「镜头点 y ≥ 地面高 + 0.5」）。 */
export const CAM_GROUND_M = 0.5

/**
 * V2-CAMFIX 排队 / 上下客跟拍（玩家被乘坐流程接管、人群贴身前后站）：吊臂俯角至少 CROWD_PITCH（rad，负 = 俯视），
 * 镜头从人群头顶斜上方看人，不平着钻进身后游客的身体 / 头发；臂同时收到最短档（crowdBoom）。
 * followMin 3.2 m × sin 0.45 → 镜头离脚 ≈ 1.45 + 1.39 = 2.84 m（高过游客头顶 1.9 m，廊下 / 屋檐下 ≤ 3.5 m 也放得下）；
 * 臂上离注视点 1.5 m 处（身后第一位游客）高 ≈ 1.45 + 1.5·tan 0.45 = 2.17 m，臂线从后面人头顶上过。
 */
export const CROWD_PITCH = -0.45
/** 俯角封顶缓动速率（1/s）：进队 / 出队时镜头缓抬 / 缓放，不跳。 */
export const CROWD_PITCH_K = 4

/** 俯角封顶逐帧缓动：cap 朝 on ? CROWD_PITCH : free 走（free = 不封顶时的上限，取玩家仰视上限）。dt ≤ 0 不推进。 */
export function crowdPitchCap(cap: number, on: boolean, free: number, dt: number): number {
  const goal = on ? CROWD_PITCH : free
  if (!Number.isFinite(cap)) return goal
  if (!(dt > 0)) return cap
  return cap + (goal - cap) * (1 - Math.exp(-CROWD_PITCH_K * Math.min(dt, 0.25)))
}

/**
 * 俯角封顶同步收臂：cap 从 free 走到 CROWD_PITCH 的进度 w ∈ [0, 1]，臂长从 boom 线性收到 min(boom, near)。
 * 只压俯角不收臂时，6.5 m 臂 × 俯角把镜头顶进廊顶 / 屋檐，被顶棚让位拉回后反而贴到后脑勺。cap 非有限 = 不收。
 */
export function crowdBoom(boom: number, near: number, cap: number, free: number): number {
  const span = free - CROWD_PITCH
  const w = span > 0 && Number.isFinite(cap) ? Math.min(1, Math.max(0, (free - cap) / span)) : 0
  return boom + (Math.min(boom, near) - boom) * w
}
/**
 * V2-CAMFIX 第二段 A 上客让位转臂（ParkPlayer 跟拍：乘坐流程接管、未上座时）：臂被挡到 < SWING_BLOCK_M 持续 SWING_HOLD_S、
 * 且玩家 SWING_IDLE_S 内没转过视角 → 每帧试一个候选偏航（SWING_OFFS，相对开始搜索时的 yaw，转角从小到大），
 * 臂长比当前多 SWING_GAIN_M 才记为更好（转角小的优先）；试完有更好就缓转过去（SWING_K），没有就 SWING_RETRY_S 后再搜。
 * 梦幻旅程上客点背后紧贴闸口顶，原臂当帧收到下限 0.3 m（镜头钉在后脑、角色被藏）。
 */
export const SWING_BLOCK_M = 1.2
export const SWING_HOLD_S = 0.4
export const SWING_IDLE_S = 1.2
export const SWING_GAIN_M = 0.8
export const SWING_K = 2.5
export const SWING_RETRY_S = 2
export const SWING_DONE_RAD = 0.02
export const SWING_OFFS = [0.5, -0.5, 1, -1, 1.5, -1.5, 2, -2, 2.6, -2.6, Math.PI] as const

/** 让位转臂状态：state 0 空闲 / 1 逐帧试候选 / 2 缓转；blockT 连续被挡时长（负 = 重试冷却）；idleT 距上次转视角。 */
export interface ArmSwing {
  state: number
  i: number
  base: number
  best: number
  bestYaw: number
  blockT: number
  idleT: number
}

export const newArmSwing = (): ArmSwing => ({ state: 0, i: 0, base: 0, best: 0, bestYaw: 0, blockT: 0, idleT: SWING_IDLE_S })

/** 玩家自己转视角：让位立刻交还，SWING_IDLE_S 内不再接管。 */
export function armSwingRelease(sw: ArmSwing): void {
  sw.state = 0
  sw.blockT = 0
  sw.idleT = 0
}

const wrapPi = (a: number) => Math.atan2(Math.sin(a), Math.cos(a))

/**
 * 让位转臂一帧，返回本帧 yaw（不转 = 原值）。reach = 本帧主吊臂目标臂长；on = 乘坐流程接管且未上座；
 * probe(yaw) = 该偏航下的臂长（同俯角 / 注视点 / 臂长；调用方预建、零分配），只在搜索态调、每帧至多 1 次。
 * dt > 0 帧：搜索下标 +1、候选表定长；缓转态每帧收敛或被 armSwingRelease 打断。dt ≤ 0 帧原样返回、不查壳不改状态。
 */
export function armSwingStep(sw: ArmSwing, yaw: number, reach: number, dt: number, on: boolean, probe: (yaw: number) => number): number {
  if (dt > 0) sw.idleT += dt
  if (!on || sw.idleT < SWING_IDLE_S) {
    sw.state = 0
    // 离开接管（上座 / 离队）连负冷却一起清，不把冷却带进下一个项目；拖动静默期只清正向累计
    if (!on || sw.blockT > 0) sw.blockT = 0
    return yaw
  }
  // dt ≤ 0 帧（暂停 / 同帧补调 update(0)）不推进状态、不查壳
  if (!(dt > 0)) return yaw
  if (sw.state === 0) {
    if (reach >= SWING_BLOCK_M) {
      if (sw.blockT > 0) sw.blockT = 0
      else if (sw.blockT < 0) sw.blockT = Math.min(0, sw.blockT + dt)
      return yaw
    }
    sw.blockT += dt
    if (sw.blockT < SWING_HOLD_S) return yaw
    sw.state = 1
    sw.i = 0
    sw.base = yaw
    sw.best = reach
    sw.bestYaw = yaw
    return yaw
  }
  if (sw.state === 1) {
    if (reach >= SWING_BLOCK_M) {
      sw.state = 0
      sw.blockT = 0
      return yaw
    }
    const cand = sw.base + SWING_OFFS[sw.i]
    const r = probe(cand)
    if (r > sw.best + SWING_GAIN_M) {
      sw.best = r
      sw.bestYaw = cand
    }
    sw.i++
    if (sw.i >= SWING_OFFS.length) {
      if (sw.bestYaw !== sw.base) sw.state = 2
      else {
        sw.state = 0
        sw.blockT = -SWING_RETRY_S
      }
    }
    return yaw
  }
  const d = wrapPi(sw.bestYaw - yaw)
  if (Math.abs(d) < SWING_DONE_RAD) {
    sw.state = 0
    sw.blockT = 0
    return yaw
  }
  return yaw + d * (1 - Math.exp(-dt * SWING_K))
}

/** 按偏航 / 俯角填候选吊臂查询（同 player.ts 约定：臂 = (sin·cp, −sin p, cos·cp)），注视点 / 臂长 / 脚高沿用 q；不带提前量。 */
export function armSwingQuery(q: ArmQuery, yaw: number, pitch: number, out: ArmQuery): ArmQuery {
  const cp = Math.cos(pitch)
  const sp = Math.sin(pitch)
  const sy = Math.sin(yaw)
  const cy = Math.cos(yaw)
  out.lx = q.lx
  out.ly = q.ly
  out.lz = q.lz
  out.bx = sy * cp
  out.by = -sp
  out.bz = cy * cp
  out.boom = q.boom
  out.feetY = q.feetY
  out.rx = cy
  out.ry = 0
  out.rz = -sy
  out.ux = sy * sp
  out.uy = cp
  out.uz = cy * sp
  return out
}
/** 相机中心离水面下限（米，同旧版）。 */
export const CAM_WATER_M = 0.3
/** 沿臂每米「被地形抬高」的增量上限：匀坡 ≤ 0.85 + 仰视 0.48 都在内；压顶矮墙（0.62 落在一步 0.35 m 里）、桥面边、陡坎超过。 */
export const TERRAIN_LIFT_SLOPE = 1.5
/** 注视点 → 相机的视线离地面余量（米）。 */
export const SIGHT_M = 0.1
/** 地形收臂二分细化次数（CAM_STEP / 2^4 ≈ 2 cm）。 */
const TERRAIN_REFINE = 4

/** 地形口径的相机落点下限：(x, z) → 相机中心最低世界高（含 CAM_GROUND_M / CAM_WATER_M 余量）。 */
export type CamFloor = (x: number, z: number) => number

/**
 * 地形允许的最远臂长：从 (ox, oy, oz) 沿单位方向 (dx, dy, dz) 外伸，相机落点 Y(d) = max(臂上高, floor)。
 * 每 CAM_STEP 采样（探到 len + 半径），从近往远第一个不合格的采样处二分细化后截断：
 * - 抬高增量 lift(d) − lift(上一合格点) > TERRAIN_LIFT_SLOPE × 间距 → 陡坎（压顶矮墙 / 桥面边 / 台壁）：收在坎前再留相机球半径；
 * - 视线 (o → Y(d)) 低于更近采样处的地面 + SIGHT_M（凹形地面：台下仰看台上、矮墙挡在中间）→ 收在视线刚好擦过处。
 * 匀坡 / 台阶（线性抬高、视线在坡面上方）、平地仰视贴地都不收。
 * steep（可选）：陡坎处的臂长（未留半径；没有 = Infinity），armReach 拿它记挡区。
 */
export function terrainReach(
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number,
  len: number,
  floor: CamFloor,
  steep?: { d: number },
): number {
  if (steep) steep.d = Infinity
  const hz = Math.max(0.3, Math.hypot(dx, dz))
  const R = MLD_PLAYER.camRadius
  let prevD = 0
  let prevLift = Math.max(0, floor(ox, oz) - oy)
  // 视线所需最小斜率：max_j (地面_j + SIGHT_M − oy) / d_j（地面_j = floor_j − CAM_GROUND_M）
  let sig = -Infinity
  const lift = (d: number, f: number) => Math.max(0, f - (oy + dy * d))
  const ok = (d: number, f: number) => lift(d, f) - prevLift <= TERRAIN_LIFT_SLOPE * (d - prevD) + 1e-9 && (Math.max(f, oy + dy * d) - oy) / d >= sig - 1e-9
  // 多探一个相机球半径（水平折算）：陡坎刚进臂尽头时就开始收，挡区前沿不会一出现就压到当前臂长前面（不一帧跳）
  const scan = len + R / hz
  for (let k = 1; ; k++) {
    const d = Math.min(scan, k * CAM_STEP)
    if (d <= prevD) return len
    const f = floor(ox + dx * d, oz + dz * d)
    if (!ok(d, f)) {
      const isSteep = lift(d, f) - prevLift > TERRAIN_LIFT_SLOPE * (d - prevD)
      let lo = prevD
      let hi = d
      for (let i = 0; i < TERRAIN_REFINE; i++) {
        const m = (lo + hi) / 2
        if (ok(m, floor(ox + dx * m, oz + dz * m))) lo = m
        else hi = m
      }
      if (!isSteep) return Math.min(len, lo)
      if (steep) steep.d = lo
      return Math.min(len, Math.max(0, lo - R / hz))
    }
    const s = (f - CAM_GROUND_M + SIGHT_M - oy) / d
    if (s > sig) sig = s
    prevD = d
    prevLift = lift(d, f)
    if (d >= scan) return len
  }
}

const steepAt = { d: Infinity }

/** 压顶矮墙一段：台地边线 a → b，(nx, nz) 朝台外单位法向；ya / yb = 两端矮墙顶高（与 CamFloor 的地面同一口径，不含余量）。 */
export interface ParapetSeg {
  readonly a: readonly [number, number]
  readonly b: readonly [number, number]
  readonly nx: number
  readonly nz: number
  readonly ya: number
  readonly yb: number
}

const PARAPET_CELL_M = 8

/**
 * 压顶矮墙顶高查询（相机落点口径，纯逻辑）：点落在「矮墙体（边线内 inLo…inHi）+ 外扩 pad」的条带里，返回该处矮墙顶高，否则 −Infinity。
 * 矮墙体不进镜头三角（走驳岸网格），靠这里把相机落点抬过墙顶。
 */
export class ParapetIndex {
  private readonly cells = new Map<number, number[]>()
  private readonly segs: readonly ParapetSeg[]
  private readonly inLo: number
  private readonly inHi: number
  private readonly pad: number
  constructor(segs: readonly ParapetSeg[], inLo: number, inHi: number, pad: number) {
    this.segs = segs
    this.inLo = inLo
    this.inHi = inHi
    this.pad = pad
    const reach = inHi + pad
    segs.forEach((s, i) => {
      const x0 = Math.min(s.a[0], s.b[0]) - reach
      const x1 = Math.max(s.a[0], s.b[0]) + reach
      const z0 = Math.min(s.a[1], s.b[1]) - reach
      const z1 = Math.max(s.a[1], s.b[1]) + reach
      for (let kx = Math.floor(x0 / PARAPET_CELL_M); kx <= Math.floor(x1 / PARAPET_CELL_M); kx++) {
        for (let kz = Math.floor(z0 / PARAPET_CELL_M); kz <= Math.floor(z1 / PARAPET_CELL_M); kz++) {
          const key = cellKey(kx, kz)
          const list = this.cells.get(key)
          if (list) list.push(i)
          else this.cells.set(key, [i])
        }
      }
    })
  }

  top(x: number, z: number): number {
    const list = this.cells.get(cellKey(Math.floor(x / PARAPET_CELL_M), Math.floor(z / PARAPET_CELL_M)))
    if (!list) return -Infinity
    let best = -Infinity
    for (const i of list) {
      const s = this.segs[i]
      const ux = s.b[0] - s.a[0]
      const uz = s.b[1] - s.a[1]
      const len = Math.hypot(ux, uz)
      if (len < 1e-6) continue
      const rx = x - s.a[0]
      const rz = z - s.a[1]
      const along = (rx * ux + rz * uz) / len
      if (along < -this.pad || along > len + this.pad) continue
      const depth = -(rx * s.nx + rz * s.nz)
      if (depth < this.inLo - this.pad || depth > this.inHi + this.pad) continue
      const t = Math.min(1, Math.max(0, along / len))
      const y = s.ya + (s.yb - s.ya) * t
      if (y > best) best = y
    }
    return best
  }
}

/**
 * 相机端提前量：跟踪满臂相机端（注视点 + 臂 × boom）的速度，去掉沿臂分量（推拉臂长 / 前后走交给主射线），
 * 乘 LEAD_S、限 LEAD_MAX_M，填进 ArmQuery.ax / ay / az。dt ≤ 0（传送 / 落位）或非跟拍模式 reset。
 */
export class CamLead {
  x = 0
  y = 0
  z = 0
  private px = NaN
  private py = 0
  private pz = 0
  private vx = 0
  private vy = 0
  private vz = 0

  reset(): void {
    this.px = NaN
    this.vx = this.vy = this.vz = 0
    this.x = this.y = this.z = 0
  }

  /** (ex, ey, ez) = 满臂相机端（世界）；(bx, by, bz) = 臂单位向量。 */
  step(ex: number, ey: number, ez: number, bx: number, by: number, bz: number, dt: number): void {
    if (!(dt > 0) || Number.isNaN(this.px)) {
      this.reset()
      this.px = ex
      this.py = ey
      this.pz = ez
      return
    }
    const a = 1 - Math.exp(-dt / LEAD_FILTER_S)
    this.vx += ((ex - this.px) / dt - this.vx) * a
    this.vy += ((ey - this.py) / dt - this.vy) * a
    this.vz += ((ez - this.pz) / dt - this.vz) * a
    this.px = ex
    this.py = ey
    this.pz = ez
    const along = this.vx * bx + this.vy * by + this.vz * bz
    let lx = (this.vx - along * bx) * LEAD_S
    let ly = (this.vy - along * by) * LEAD_S
    let lz = (this.vz - along * bz) * LEAD_S
    const n = Math.hypot(lx, ly, lz)
    if (n > LEAD_MAX_M) {
      const f = LEAD_MAX_M / n
      lx *= f
      ly *= f
      lz *= f
    }
    this.x = lx
    this.y = ly
    this.z = lz
  }
}

// ── 平滑 ────────────────────────────────────────────────────────────────

/** 臂长 v 落在某段挡区 (lo, hi) 里就退到该段 lo，否则原样。 */
function outOf(v: number, zones: ArrayLike<number>, nz: number): number {
  for (let i = 0; i < nz; i++) if (v > zones[i * 2] && v < zones[i * 2 + 1]) return zones[i * 2]
  return v
}

/** 临界阻尼一步（Unity SmoothDamp 同式）：返回 [新值, 新速度]，不越过 want。 */
function damp(value: number, vel: number, want: number, smooth: number, dt: number): [number, number] {
  const w = 2 / smooth
  const x = w * dt
  const k = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x)
  const change = value - want
  const temp = (vel + w * change) * dt
  let v = want + (change + temp) * k
  let nv = (vel - w * temp) * k
  if ((change > 0) === (v < want)) {
    v = want
    nv = 0
  }
  return [v, nv]
}

/**
 * 臂长平滑：被挡临界阻尼快收（IN_S）、挡解除稳住 RELEASE_HOLD_S 后临界阻尼缓放（RELEASE_S），收放都从零速起步、不越过目标。
 * 硬约束只管「相机在挡块里」：当前臂长落在挡区 (lo, hi) 内就立刻退到 lo（不穿模优先于平滑）；
 * 相机在挡块外侧（转镜头把柱 / 墙扫进臂中间）不跳，平滑收，收的途中穿过挡区那一帧直接越到 lo（不停在块里）。
 */
export class BoomSmoother {
  value: number
  /** 臂长速度（m/s，临界阻尼状态；收 < 0、放 > 0）。 */
  private vel = 0
  /** 距最近一次「被挡」的时间（秒）。 */
  private since = Infinity
  constructor(value: number) {
    this.value = value
  }

  /** 直接落位（传送 / 固定机位 / 非跟拍模式同步）。 */
  snap(v: number): number {
    this.value = v
    this.vel = 0
    this.since = Infinity
    return v
  }

  /**
   * want = 目标臂长；zones / nz = 挡区（armReach 出的 [lo, hi] 对，lo 升序、互不重叠）；
   * blocked = 本帧臂被挡（滚轮推拉不算挡，推远不用等）。
   */
  step(want: number, zones: ArrayLike<number>, nz: number, dt: number, blocked = false): number {
    if (!(dt > 0)) return this.snap(want)
    // 「被挡」只算挡点压到相机（want 不比现臂长远）：挡点在相机身后更远处（俯仰变陡 / 走开后挡点后移）照样稳住后放臂
    this.since = blocked && want < this.value + BLOCK_EPS ? 0 : this.since + dt
    // 相机在挡块里 / 贴着挡块：立即退到挡区前沿
    let v = outOf(this.value, zones, nz)
    if (v !== this.value) this.vel = 0
    if (want < v - 1e-4) {
      if (this.vel > 0) this.vel = 0
      ;[v, this.vel] = damp(v, this.vel, want, IN_S, dt)
      // 平滑收的途中扫进挡区：这一帧直接越到挡区前沿（不停在块里）
      const o = outOf(v, zones, nz)
      if (o !== v) {
        v = o
        this.vel = 0
      }
    } else if (want > v + 1e-4 && this.since >= RELEASE_HOLD_S) {
      if (this.vel < 0) this.vel = 0
      ;[v, this.vel] = damp(v, this.vel, want, RELEASE_S, dt)
    } else this.vel = 0
    this.value = v
    return v
  }
}

// ── 模式 ────────────────────────────────────────────────────────────────

/**
 * 吊臂避障走哪套：
 * - fixed：固定验收机位（shotLock），不收短（同旧版）；
 * - legacy：合影受限环绕 / 开场运镜，保持旧版平面占地收短（行为不变）；
 * - clear：跟拍（第三人称）—— 本模块的占地 + 体块三角 + 平滑收放。
 * 乘坐镜头（ride-camera.ts）在跟拍摆好之后整帧覆盖相机，不经过这里。
 */
export type ArmMode = 'fixed' | 'legacy' | 'clear'

export function armMode(s: { readonly shotLock: boolean; readonly photo: boolean; readonly intro: boolean }): ArmMode {
  if (s.shotLock) return 'fixed'
  if (s.photo || s.intro) return 'legacy'
  return 'clear'
}
