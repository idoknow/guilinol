/**
 * 美国西部 · R2b 过渡实现（LegacyLandAdapter）：函数体自原 prototype-zones.ts「美国西部」段原样搬出，坐标 / 招牌零改动。
 * 木构色 WOOD / WOOD_D / RUST 移到 kits/legacy.ts（南太平洋共用）。
 */
import * as THREE from 'three'
import { MLD_CHINA_SHOPS, MLD_PARK, MLD_SITES, MLD_WEST_STREET, localToWorld, type MldSite, type MldXZ } from '../../../contract.ts'
import { htlLift, journeyCart, rideBone, rideHeightK, rideStatic } from '../../life/rides.ts'
import { registerSeat } from '../../life/seats.ts'
import { arcPts, boneSeat, booth, fenceLine, harnessSeat, innerBox, LoopPath, palisade, steps } from '../../kits/ride-parts-west-dream.ts'
import { HTL_YAW } from './spec.ts'
import { BED_Y, WATER_Y, groundHeight } from '../../terrain.ts'
import {
  ATLAS_RECT, DARK, GOLD, JADE, MARBLE, RUST, SIGN_BATTEN, SIGN_WOOD, VERMILION, WALL_GREY, WALL_GREY2, WARM, WHITE, WIN, WOOD, WOOD_D,
  atlasGeo, atlasRemap, bm, contactShadow, crenelWall, eave, faceRoad, faceWater, frontToRoad, gable, glow, hip, hipGeo, isWater, place,
  pool, roadDistance, rockGeo, roundTower, shade, sign, signBoard, signH, siteR, triGeo, win, winRow, world,
  type AtlasKey, type Kit, type ParkBuild, type Place, type RockOpts, type SolidGroup, type XZ,
} from '../../kits/legacy.ts'

/** R1b-6a：地标画法（片区入口在 west/build.ts westLand；本文件只剩被调用的地标函数）。 */
export function westLandmarks(b: ParkBuild): void {
  wildWest(b)
}

// ── 美国西部 ────────────────────────────────────────────────────────────


function raftStation(b: ParkBuild): void {
  const s = MLD_SITES.raftStation
  const p = place(b, 'west', s.x, s.z, frontToRoad(s.x, s.z, s.rot, s.hd))
  const k = p.k
  k.block(WOOD_D, s.hw * 2, 0.6, s.hd * 2, 0, -0.1, 0)
  for (const lx of [-6.4, -3.2, 0, 3.2, 6.4]) for (const lz of [-3.9, 3.9]) k.block(WOOD_D, 0.3, 3.6, 0.3, lx, 0.5, lz)
  k.block(WOOD, s.hw * 2 - 2, 2.6, 2.4, 0, 0.5, -2.6)
  gable(k, RUST, s.hw * 2, s.hd * 2, 2.0, 0, 4.1, 0, 0, 0.5, WOOD, 0x4a2a1a)
  // R1b-6a：「大峡谷急流泛舟」不在 C3 西部招牌白名单 → 撤牌（C3 补录交 R1b-6b），檐下留暖灯
  glow(p, 0, 3.0, s.hd + 0.6, WARM, 1.3)
  // 圆形橡皮艇（附近水面）
  let n = 0
  for (let i = 0; i < 12 && n < 3; i++) {
    const a = (i / 12) * Math.PI * 2
    const x = s.x + Math.sin(a) * 13
    const z = s.z + Math.cos(a) * 13
    if (!isWater(x, z)) continue
    b.solid.west.cyl(0xf28a2a, 1.4, 1.4, 0.6, 10, x, WATER_Y - 0.15, z)
    b.solid.west.cyl(0x2a2a2a, 1.0, 1.0, 0.62, 10, x, WATER_Y - 0.14, z)
    n++
  }
}

/** 峡谷左侧岩洞口：横跨河道的红褐岩拱 + 洞内暗面（朝河道方向）。 */
function canyonCave(b: ParkBuild): void {
  const s = MLD_SITES.canyonCave
  const wet = isWater(s.x, s.z)
  // 河道走向：各方向两侧 8 m 仍是水的方向
  let axis = 0
  let bestN = -1
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI
    let n = 0
    for (const r of [-12, -6, 6, 12]) if (isWater(s.x + Math.sin(a) * r, s.z + Math.cos(a) * r)) n++
    if (n > bestN) {
      bestN = n
      axis = a
    }
  }
  const y0 = wet ? WATER_Y : groundHeight(s.x, s.z)
  const p = place(b, 'west', s.x, s.z, axis, y0)
  const k = p.k
  k.geo(0x8a4030, new THREE.TorusGeometry(s.r - 0.6, 1.7, 6, 12, Math.PI), 0, 0, 0)
  k.geo(0x120c0a, new THREE.CircleGeometry(s.r - 2.2, 12, 0, Math.PI), 0, 0, -1.2)
  k.geo(0x120c0a, new THREE.CircleGeometry(s.r - 2.2, 12, 0, Math.PI), 0, 0, -1.25, Math.PI)
  for (const [x, y, r] of [[-6.2, 1.5, 2.6], [6.4, 1.8, 2.8], [-3.5, 6.8, 2.4], [3.2, 7.0, 2.6], [0, 7.8, 2.2]] as const) {
    k.ball(0x9a4a34, r, x, y, 0, 7, 5, 0.9, 1.1, 1.3)
  }
}

function magicCastle(b: ParkBuild): void {
  const s = MLD_SITES.magicCastle
  // R1b-6 L2 地标竖向夸张 k（SCALE-PLAN §2；招牌字只抬位不拉伸）
  const p = place(b, 'west', s.x, s.z, faceRoad(s.x, s.z, s.r + 4), undefined, rideHeightK('magicCastle'))
  const k = p.k
  // 城堡（岩壁之后）
  k.block(0x7a6a8a, 12, 8, 7, 0, 0, -4)
  for (const [x, z, h] of [[-5.4, -6.5, 13], [5.4, -6.5, 12], [0, -6.8, 16]] as const) roundTower(k, 0x7a6a8a, 0x3a3a6a, 1.6, h, 5, x, 0, z)
  // 瀑布岩壁：红褐岩团弧墙 + 两道瀑布 + 跌水池
  // R1b-6a 修 5：原弧半径 8 + 岩团 r 4 → 外伸到局部 x ±11.5、前压瀑布（z 5.7），穿出盒碰撞（±10）与站点圆。
  // 收到弧半径 6.2、r ≤ 3.6、竖 1.2 / 进深 0.75、整体后退 2.1 m：外沿 x ±9.4、前沿 z 2.3（瀑布 2.7 在前），全部落在下方盒碰撞内。
  const ROCK = [0x8a4a32, 0x7a4030, 0x9a5a3c] as const
  for (let i = 0; i < 7; i++) {
    const a = -1.2 + (i / 6) * 2.4
    k.ball(ROCK[i % 3], 3.0 + (i % 2) * 0.6, Math.sin(a) * 6.2, 3.5 + (i % 3) * 1.6, Math.cos(a) * 2.2 - 2.6, 7, 5, 1.2, 1.0, 0.75)
  }
  for (const x of [-2.2, 2.4]) {
    k.box(0xd8eef4, 2.2, 8.5, 0.3, x, 4.6, 2.7)
    k.box(0xf4fbff, 1.2, 8.5, 0.32, x + 0.2, 4.6, 2.75)
  }
  k.cyl(0x4a9ab8, 4.2, 4.2, 0.25, 14, 0, 0, 4.2)
  k.cyl(0xe6e2d8, 4.5, 4.5, 0.2, 14, 0, 0, 4.2)
  signBoard(p, 'magicCastle', 2.6, 0, s.r - 1.4, 1.3, 0, WOOD_D)
  // 占地本身不做碰撞（站点圆含跌水池前场），只给岩壁 + 城堡实体补一块盒碰撞
  // 局部 x ±10.6、z −8.8…2.4：含岩团外沿（±10.1 / 前 2.3）与后排圆塔（z −8.4）
  const c = world(p, 0, -3.2)
  b.extra.push({ kind: 'box', x: c.x, z: c.z, hw: 10.6, hd: 5.6, rot: p.ry, label: 'magic-castle' })
}

/**
 * 轰天雷（Power Tower 式弹射塔，报告第二章 + 第四章修正）：橙钢四柱桁架塔 + 下段四节雕刻图腾 + 雷鸟展翼塔冠 + 背后一对黑钢斜撑（夜景剪影）；
 * 座架挂运转层骨（U 形紫框：前 4 + 左右各 6 = 16 座朝外坐，黄色过肩护杠），htlLift 弹射 / 失重 / 回弹 / 缓降。
 * 正面对入口支路端 HTL_IN：八角站台 0.6 m（前沿进站台阶、左前出站台阶）+ 亮紫站台栏 + 淡粉紫八角环形雨棚（中间留塔洞）+ 招牌挂雨棚前檐；
 * 操作亭在站台左侧；背后尖头木栅。占地外 1.2 m 的项目护栏由 dress 统一画（站台外沿 5.2 m < 5.7 m）。
 * 高大件（塔柱 / 图腾体块 / 塔冠 / 斜撑弦杆）进常驻层；腹杆 / 雕刻五官 / 站台 / 栏 / 棚 / 亭 / 木栅进片区 solid（近处才画）。
 */
function hongtianlei(b: ParkBuild): void {
  const s = MLD_SITES.hongtianlei
  const p = place(b, 'west', s.x, s.z, HTL_YAW)
  const mob = b.toon.tier !== 'desktop'
  const R = p.k.on(rideStatic(b))
  const k = p.k
  // R1b-5：锚点 k 1.5 → 塔高 45 m（SCALE-PLAN 视廊 lakeshore-htl）
  const K = rideHeightK('hongtianlei')
  const H = 30 * K
  const TW = 1.5
  const TT = 19.6
  const ORANGE = 0xd95b26
  const PURP = 0x8a3ffc
  const LILAC = 0xd8b4d8
  const DECK = 0.6
  const O8 = Math.PI / 8
  // ── 八角站台（平边朝正面，边心距 4.8）+ 黄边；前沿进站 / 左前出站各两级台阶
  k.cyl(0x7d746b, 5.2, 5.2, DECK, 8, 0, 0, 0, O8)
  k.cyl(0xe0b030, 5.25, 5.25, 0.08, 8, 0, DECK - 0.08, 0, O8)
  steps(k, 0, 4.95, 0, 2.4, DECK, 2, 0x9a8a76, 0.3)
  steps(k, -3.5, 3.5, -Math.PI / 4, 1.8, DECK, 2, 0x9a8a76, 0.3)
  // 站台栏（亮紫，r 5.0 八角弦）：正前（进站）与左前（出站）两条边留口
  const V = (i: number): [number, number] => [Math.sin(O8 + (i * Math.PI) / 4) * 5.0, Math.cos(O8 + (i * Math.PI) / 4) * 5.0]
  const kd = k.at(0, DECK, 0)
  for (let i = 0; i < 6; i++) {
    const [ax, az] = V(i)
    const [bx, bz] = V(i + 1)
    // mobile：每条边一块紫色栏板（1 件），桌面：立柱 + 两道横栏
    if (mob) kd.block(PURP, Math.hypot(bx - ax, bz - az), 1.05, 0.08, (ax + bx) / 2, 0.1, (az + bz) / 2, Math.atan2(bx - ax, bz - az) + Math.PI / 2)
    else fenceLine(kd, ax, az, bx, bz, PURP, PURP, 1.15, 2.6)
  }
  // 淡粉紫八角环形雨棚：8 根深棕木柱 + 8 块外低内高的坡板（内沿边心距 3.55，留塔洞给座架穿过）+ 檐下暖白灯带
  for (let i = 0; i < 8; i++) {
    const [x, z] = V(i)
    k.block(0x5c3a21, 0.24, 3.2, 0.24, x, DECK, z)
    const r = k.at(0, 0, 0, (i * Math.PI) / 4)
    r.box(LILAC, 3.9, 0.14, 2.0, 0, 4.0, 4.5, 0, 0.4)
    if (!mob) r.box(0x5c3a21, 4.1, 0.16, 0.14, 0, 3.6, 5.42)
    p.neon.at(0, 0, 0, (i * Math.PI) / 4).box(0xffe4b5, 3.8, 0.07, 0.07, 0, 3.5, 5.36)
  }
  // ── 塔：四角橙钢立柱（常驻）+ 图腾段以上的桁架横杆 / 腹杆
  const C: readonly (readonly [number, number])[] = [[-TW, -TW], [TW, -TW], [TW, TW], [-TW, TW]]
  for (const [x, z] of C) R.block(ORANGE, 0.38, H - DECK, 0.38, x, DECK, z)
  const bay = 3.05
  let j = 0
  for (let y = TT; y < H - 2; y += bay, j++) {
    const res = j % 2 === 0
    if (!res && mob) continue
    for (let f = 0; f < 4; f++) {
      const [ax, az] = C[f]
      const [cx, cz] = C[(f + 1) % 4]
      bm(res ? R : k, 0xe06324, ax, y, az, cx, y, cz, 0.2)
      // 腹杆：桌面隔节画（四面同向斜，远看仍是格构塔）
      if (!mob && j % 2 === 0) bm(k, 0xe06324, ax, y, az, cx, y + bay, cz, 0.14)
    }
  }
  // ── 图腾柱：四个叠起的雕刻头像（体块 + 顶檐常驻；五官近处，前后两面；鼻尖 < 1.94 让开座架前框）
  const TOT = [0x5a3928, 0xb9382c, 0x2f8f8b, 0x6a3a22] as const
  const BROW = [0xd99b38, 0x2f8f8b, 0xd99b38, 0xb9382c] as const
  const HS = [5.0, 4.4, 4.8, 4.8] as const
  let y0 = DECK
  for (let i = 0; i < 4; i++) {
    const h = HS[i]
    R.block(TOT[i], 3.3, h - 0.45, 3.3, 0, y0, 0)
    R.block(BROW[i], 3.6, 0.45, 3.6, 0, y0 + h - 0.45, 0)
    for (const e of mob ? [1] : [1, -1]) {
      const z = e * 1.66
      const f = k.at(0, y0, z, e > 0 ? 0 : Math.PI)
      const n = p.neon.at(0, y0, z, e > 0 ? 0 : Math.PI)
      f.box(0xf2efe6, 2.4, 0.7, 0.1, 0, h * 0.62, 0.02)
      for (const sx of [-0.62, 0.62]) n.box(i % 2 ? 0xffd040 : 0x40e0ff, 0.5, 0.42, 0.08, sx, h * 0.62, 0.08)
      // 背面（朝木栅，游客到不了）只留眼带 + 灯眼
      if (mob || e < 0) continue
      f.box(0x1e1e22, 2.6, 0.18, 0.12, 0, h * 0.62 + 0.5, 0.04)
      f.box(BROW[(i + 1) % 4], 0.6, 1.3, 0.3, 0, h * 0.4, 0.12, 0, -0.25)
      f.box(0xd83a2a, 1.6, 0.36, 0.14, 0, h * 0.2, 0.04)
      f.box(0xf2efe6, 1.2, 0.12, 0.16, 0, h * 0.2, 0.06)
      for (const sx of [-1, 1]) f.box(BROW[(i + 2) % 4], 0.28, h * 0.7, 0.1, sx * 1.42, h * 0.15, 0.02)
    }
    y0 += h
  }
  // ── 塔冠：机房 + 雷鸟头（黄喙）+ 白色展翼（红尖、黑羽纹）+ 避雷针
  R.block(0x3a3a44, 3.4, 2.2, 3.4, 0, H - 3.6, 0)
  R.block(0xb9382c, 2.6, 2.4, 2.8, 0, H - 1.4, 0.2)
  R.box(0xe8b22a, 0.9, 0.7, 1.6, 0, H - 0.4, 1.9, 0, 0.35)
  for (const e of [-1, 1]) {
    R.box(0xf2efe9, 6.4, 0.5, 2.0, e * 4.3, H - 1.2, 0, 0, 0, e * 0.32)
    R.box(0xb9382c, 2.0, 0.52, 2.04, e * 7.4, H + 0.05, 0, 0, 0, e * 0.32)
    if (!mob) for (let q = 0; q < 3; q++) R.box(0x1e1e1e, 0.5, 0.18, 1.4, e * (2.6 + q * 1.6), H - 1.75 + q * 0.5, 0.2, 0, 0, e * 0.32)
  }
  R.cyl(0xc8c8c8, 0.06, 0.06, 3.2, 4, 0, H + 1, 0)
  // ── 背后斜撑桁架（夜景剪影：靠在塔背上的斜格构臂，座架背面敞口让它穿过）：弦杆常驻、腹杆近处
  const FZ = -12.5
  const TZ = -TW
  const TY = 33
  for (const e of [-1, 1]) {
    bm(R, 0x2b2d30, e * 2.4, 0.4, FZ, e * 1.0, TY, TZ, 0.5)
    k.block(0x8a8478, 1.6, 0.5, 1.6, e * 2.4, 0, FZ)
    const foot = world(p, e * 2.4, FZ)
    b.extra.push({ kind: 'circle', x: foot.x, z: foot.z, r: 1.0, label: 'htl-brace-foot' })
  }
  const SEG = 8
  for (let q = 1; q < SEG; q++) {
    const u = q / SEG
    const x = 2.4 + (1.0 - 2.4) * u
    const y = 0.4 + (TY - 0.4) * u
    const z = FZ + (TZ - FZ) * u
    bm(q % 2 ? R : k, 0x2b2d30, -x, y, z, x, y, z, 0.26)
    if (!mob) {
      const u1 = (q + 1) / SEG
      bm(k, 0x2b2d30, -x, y, z, 2.4 + (1.0 - 2.4) * u1, 0.4 + (TY - 0.4) * u1, FZ + (TZ - FZ) * u1, 0.16)
    }
  }
  // ── 座架（运转层骨）：U 形紫框套在图腾外（内净 1.95），前 4 座 + 左右各 6 座朝外；背面敞口
  const lift = (t: number, m: THREE.Matrix4) => {
    m.makeTranslation(0, htlLift(t) * (H - 9), 0)
  }
  const ck = rideBone(b, 'hongtianlei', R.m, lift)
  const IN = 1.95
  for (const y of [DECK + 0.5, DECK + 2.7]) {
    ck.box(PURP, IN * 2 + 0.5, 0.26, 0.26, 0, y, IN + 0.12)
    for (const e of [-1, 1]) ck.box(PURP, 0.26, 0.26, IN * 2 + 0.25, e * (IN + 0.12), y, 0)
  }
  for (const [x, z] of [[-IN, IN], [IN, IN], [-IN, -IN], [IN, -IN]] as const) ck.box(PURP, 0.24, 2.6, 0.24, x + Math.sign(x) * 0.12, DECK + 1.6, z + Math.sign(z) * 0.12)
  // 顶框外沿黄饰条（远看座架轮廓）
  ck.box(0xf4c430, IN * 2 + 0.7, 0.14, 0.1, 0, DECK + 2.9, IN + 0.3)
  for (const e of [-1, 1]) ck.box(0xf4c430, 0.1, 0.14, IN * 2 + 0.5, e * (IN + 0.3), DECK + 2.9, 0)
  const SEAT_Y = DECK + 0.47
  const SEAT_D = IN + 0.42
  const XS = [-1.3, -0.43, 0.43, 1.3] as const
  const ZS = [-1.55, -0.93, -0.31, 0.31, 0.93, 1.55] as const
  const RIDERS = [0xc8402a, 0x3a6ad8, 0xf2f2f2, 0x2a8a4a, 0xe8b830, 0x7a4ab8] as const
  const HEADS = [0xf2d0b0, 0xe8b890, 0x2a2a2e, 0xd8a880] as const
  let n = 0
  const seat = (x: number, z: number, ry: number, first = false) => {
    if (mob) return
    // 第一视角座位（前排左二）不画乘客，免得相机埋进人头
    const rider = first || n % 3 === 2 ? null : RIDERS[n % RIDERS.length]
    harnessSeat(ck, x, SEAT_Y, z, ry, 0x3b4252, 0xf4c430, rider, mob, HEADS[n % 4])
    n++
  }
  XS.forEach((x, i) => seat(x, SEAT_D, 0, i === 1))
  for (const e of [-1, 1]) for (const z of ZS) seat(e * SEAT_D, -e * z, (e * Math.PI) / 2)
  // mobile：前 / 左 / 右三条长椅（座 + 靠背一块）+ 一道黄护杠
  if (mob) {
    for (const [x, z, ry, w] of [[0, SEAT_D, 0, 3.5], [-SEAT_D, 0, -Math.PI / 2, 3.7], [SEAT_D, 0, Math.PI / 2, 3.7]] as const) {
      const bk = ck.at(x, SEAT_Y, z, ry)
      bk.block(0x3b4252, w, 1.0, 0.5, 0, -0.06, -0.12)
      bk.box(0xf4c430, w - 0.1, 0.16, 0.18, 0, 0.62, 0.26)
    }
  }
  registerSeat(b, 'west.htl', boneSeat(R.m, lift, new THREE.Vector3(XS[1], SEAT_Y + 0.82, SEAT_D - 0.02), new THREE.Vector3(0, -0.12, 1)))
  // ── 夜：塔前两角竖向跑马灯（图腾以上）+ 塔冠暖光 + 展翼尖红灯
  for (let y = TT + 1; y < H - 3; y += 3.3) for (const x of [-TW, TW]) p.chase.box(0xffd166, 0.22, 0.22, 0.22, x, y, TW + 0.24)
  glow(p, 0, H - 2.4, 2.0, 0xffc857, 2.6)
  for (const e of [-1, 1]) glow(p, e * 8.2, H + 0.4, 0, 0xff4030, 1.2)
  glow(p, 0, H + 2.4, 0, 0xff3020, 1.0)
  // ── 招牌挂雨棚前檐（紫底板 + 原名灯箱）
  k.box(0x4a2a5e, 3.9, 1.15, 0.12, 0, 4.15, 5.5)
  sign(p, 'hongtianlei', 3.6, 0, 4.15, 5.58)
  // ── 操作亭（站台左侧、窗朝站台）
  booth(p, -7.4, -1.4, Math.PI / 2, 0x6e472b, 0x8a3a2a, 0xe0b030, mob)
  const bw = world(p, -7.4, -1.4)
  b.extra.push({ kind: 'circle', x: bw.x, z: bw.z, r: 1.4, label: 'htl-booth' })
  // ── 背后尖头木栅
  palisade(k, 7.6, Math.PI * 0.62, Math.PI * 1.38, 4.2, 1.6, 0x8a6a46, 0x6a4a2e, mob)
  for (let a = Math.PI * 0.62; a <= Math.PI * 1.38 + 1e-6; a += (Math.PI * 0.76) / 6) {
    const w = world(p, Math.sin(a) * 7.6, Math.cos(a) * 7.6)
    b.extra.push({ kind: 'circle', x: w.x, z: w.z, r: 1.1, label: 'htl-palisade' })
  }
  // 站台碰撞：圆 r 4.7（入口点 HTL_IN 在 5.14，留 0.44 > 玩家半径）
  b.extra.push({ kind: 'circle', x: s.x, z: s.z, r: 4.7, label: 'htl-deck' })
  b.clear.push({ x: s.x, z: s.z, r: 9 })
  const bc = world(p, 0, -8)
  b.clear.push({ x: bc.x, z: bc.z, r: 5 })
}

/**
 * 梦幻旅程（室内暗乘矿车，报告第二章：黄墙红边城堡式馆 + 阶梯山花假立面 + 原名灯箱）：馆 25 × 9.6 m 退离支路，
 * 前右角让开支路弯（局部 x > 2 的前沿只到 z 3.8），左段假立面挑出雨棚 + 进 / 出两门、两侧小塔楼。
 * 室内 = 面朝内的暗色壳（外面看不见）+ 4 条往返车道：A 矿洞木框 → B 峡谷石笋 + 星穹 → C 迎面火车头 → D 金矿回程，东侧回站。
 * 单车挂运转层骨（journeyCart 0…1 轨程），第一视角 = 前排左座。
 */
export const JOURNEY_TRACK_Y = 0.3
export function journeyTrack(): [number, number, number][] {
  const Y = JOURNEY_TRACK_Y
  const raw: [number, number, number][] = [
    [9.0, Y, 2.4],
    ...arcPts(-10, 1.2, 1.2, Y, 0, -Math.PI, 6),
    ...arcPts(8.2, -1.2, 1.2, Y, 0, Math.PI, 6),
    ...arcPts(-10, -3.5, 1.1, Y, 0, -Math.PI, 6),
    ...arcPts(10.4, -3.8, 0.8, Y, Math.PI, Math.PI / 2, 3),
    ...arcPts(10.4, 1.6, 0.8, Y, Math.PI / 2, 0, 3),
  ]
  return raw.filter((q, i) => i === 0 || Math.hypot(q[0] - raw[i - 1][0], q[2] - raw[i - 1][2]) > 1e-3)
}

function magicalJourney(b: ParkBuild): void {
  const s = MLD_SITES.magicalJourney
  // 朝向 = 占地 rot（入口 / 支路在局部 +z；spec 的出口按同一朝向换算）
  const p = place(b, 'west', s.x, s.z, s.rot ?? 0)
  const mob = b.toon.tier !== 'desktop'
  const k = p.k
  const YEL = 0xf2c81e
  const RED = 0xc83a2a
  const DOOR = 0x6a1e18
  const HX = -0.3
  const HZ = -1
  const FZ = 3.8
  // ── 外壳：黄馆 + 红檐 + 阶梯山花（假立面，左段）+ 原名灯箱
  k.block(YEL, 25, 7, 9.6, HX, 0, HZ)
  k.block(RED, 25.3, 0.4, 9.9, HX, 7, HZ)
  const GX = -4.6
  for (let i = 0; i < 4; i++) k.block(YEL, 12 - i * 3, 1.2, 0.6, GX, 7.4 + i * 1.2, FZ - 0.3)
  sign(p, 'journey', 7.6, GX, 9.0, FZ + 0.06)
  // 进 / 出两门（暗红门洞 + 半圆拱）+ 挑出雨棚（无落地柱）
  for (const x of [-1.0, -8.2]) {
    k.block(DOOR, 2.4, 2.9, 0.12, x, 0, FZ + 0.02)
    k.geo(DOOR, new THREE.CircleGeometry(1.2, mob ? 5 : 8, 0, Math.PI), x, 2.9, FZ + 0.03)
    glow(p, x, 3.2, FZ + 0.9, 0xfff0d0, 1.3)
  }
  k.box(RED, 10.8, 0.22, 1.6, GX, 3.75, FZ + 0.8)
  if (!mob) for (const x of [-10, GX, 0.8]) k.box(0x7a2418, 0.14, 0.14, 1.6, x, 3.25, FZ + 0.7, 0, -0.55)
  // 两侧小塔楼（立在假立面两端外侧，不压室内壳）
  for (const x of [-12.0, 1.9]) {
    k.cyl(YEL, 1.0, 1.0, 9.6, mob ? 6 : 8, x, 0, 4.7, 0, 0, 0, true)
    k.cone(RED, 1.4, 3.0, mob ? 6 : 8, x, 9.6, 4.7)
    glow(p, x, 8.6, 5.8, 0xfff0d0, 0.9)
  }
  // 右段（让支路那段）：三扇窗；桌面档屋顶两台空调箱
  for (const x of [4.5, 7.5, 10.5]) win(p, x, 5.2, FZ + 0.04, 1.0, 1.2)
  if (!mob) for (const [x, z] of [[6, -2], [-6, -3.2]] as const) k.block(0xb8b8c0, 1.6, 0.9, 1.2, x, 7.4, z)
  shade(p, 27, 12)
  // ── 室内：暗色内壳（x −12.6…12.0、z −5.6…3.6、高 5.6）+ 车道间低岩墙 + 站台
  k.geo(0x1a1d2a, innerBox(24.6, 5.6, 9.2), HX, 0, HZ)
  const ROCKW = 0x5a3a2e
  k.block(ROCKW, 17.2, 1.0, 0.3, -1.0, 0, 1.2)
  k.block(ROCKW, 17.2, 1.0, 0.3, -1.0, 0, -1.2)
  k.block(ROCKW, 19.0, 1.0, 0.3, -0.1, 0, -3.5)
  k.block(0x8a7a6a, 6, 0.6, 0.5, 8, 0, 3.35)
  glow(p, 6, 2.8, 3.2, 0xffe0a0, 1.0)
  glow(p, 10, 2.8, 3.2, 0xffe0a0, 1.0)
  // A 矿洞：木框（桌面 3 架、mobile 1 架）+ 吊灯 + 金块微光
  for (const x of mob ? [-4.5] : [-7, -4.5, -2]) {
    for (const z of [1.45, 3.35]) k.block(0x6a4a2a, 0.24, 2.7, 0.24, x, 0, z)
    k.box(0x6a4a2a, 0.3, 0.3, 2.2, x, 2.75, 2.4)
    glow(p, x, 2.4, 2.4, 0xffb050, 0.8)
  }
  // B 峡谷：两根红石笋 + 星穹（顶上冷光点，精灵不占三角）
  if (!mob) for (const [x, z, r] of [[-3, 1.2, 0.3], [3.2, -1.2, -0.4]] as const) k.block(0xa04a32, 0.9, 2.6, 0.5, x, 0, z, r)
  for (const x of [-7, -3.5, 0, 3.5, 6.5]) glow(p, x, 5.1, (x * 0.13) % 0.8, 0xcfe4ff, 0.5)
  // C 火车：西墙上迎面的火车头（烟箱 + 排障器 + 大灯）
  k.cyl(0x2a2a30, 0.85, 0.85, 0.7, mob ? 6 : 8, -11.9, 1.3, -2.4, 0, 0, Math.PI / 2)
  if (!mob) k.box(0xc83a2a, 0.5, 0.5, 1.6, -12.1, 0.35, -2.4, 0, 0, 0.5)
  glow(p, -11.75, 2.2, -2.4, 0xfff4c0, 1.6)
  // D 金矿：岩墙顶上金堆 + 宝箱
  for (const x of mob ? [1] : [-1, 2, 5]) {
    k.cone(GOLD, 0.5, 0.6, mob ? 5 : 8, x, 1.0, -3.5)
    glow(p, x, 1.4, -3.9, 0xffd040, 0.8)
  }
  if (!mob) k.block(0x8a5a2a, 0.9, 0.6, 0.5, 8, 1.0, -3.5)
  // 桌面档：车道下的暗轨条（第一视角脚下有轨道）
  if (!mob) {
    for (const [x0, x1, z] of [[-10, 9, 2.4], [-10, 8.2, 0], [-10, 8.2, -2.4], [-10, 10.4, -4.6]] as const) k.box(0x34343c, x1 - x0, 0.08, 0.6, (x0 + x1) / 2, 0.26, z)
    k.box(0x34343c, 0.6, 0.08, 5.4, 11.2, 0.26, -1.1)
  }
  // ── 矿车（运转层骨）：木车斗 + 金边 + 红靠背 + 黄护杠；第一视角 = 前排左座
  const path = new LoopPath(journeyTrack(), true)
  const pos = new THREE.Vector3()
  const dir = new THREE.Vector3()
  const pose = (t: number, m: THREE.Matrix4) => {
    path.at(journeyCart(t) * path.length, pos, dir)
    m.makeRotationY(Math.atan2(dir.x, dir.z)).setPosition(pos)
  }
  const ck = rideBone(b, 'magicalJourney', p.k.m, pose)
  ck.block(0x7a4a24, 1.44, 0.86, 1.9, 0, 0, 0)
  ck.box(0xd8a830, 1.12, 0.1, 0.1, 0, 1.12, 0.25)
  if (!mob) {
    ck.box(0xd8a830, 1.52, 0.12, 1.98, 0, 0.86, 0)
    ck.box(0x8a1e1e, 1.3, 0.7, 0.14, 0, 1.15, -0.76)
    ck.box(0xffe08a, 0.34, 0.2, 0.06, 0, 0.6, 0.96)
  }
  registerSeat(b, 'west.journey', boneSeat(p.k.m, pose, new THREE.Vector3(-0.33, 1.38, -0.3), new THREE.Vector3(0, -0.08, 1)))
}

/** 1849 西部木屋街：假立面木屋 + 门廊（正面朝园路）。 */
function westHouse(b: ParkBuild, s: MldSite, i: number): void {
  const hw = s.hw ?? 3.5
  const hd = s.hd ?? 4
  const p = place(b, 'west', s.x, s.z, frontToRoad(s.x, s.z, s.rot ?? 0, hd))
  const k = p.k
  const TONE = [0x8a5a3a, 0x9a6a44, 0x7a4a30, 0xa0784e, 0x6a4a34] as const
  k.block(TONE[i % 5], hw * 2, 4.2, hd * 2, 0, 0, 0)
  // 脊沿进深（局部 z），假立面挡住正面山墙
  gable(k, 0x5a4a3a, hd * 2, hw * 2 - 0.4, 1.4, 0, 4.2, 0, Math.PI / 2, 0.3, TONE[i % 5])
  // 假立面（高出屋脊的方形山墙）+ 门廊。R1b-6a（C3 夸张：假立面 ×1.3、招牌 ×1.3）：6.4 → 8.3 m，顶沿加厚 + 双层线脚
  const FF = 6.4 * 1.3
  k.block(TONE[(i + 2) % 5], hw * 2 + 0.2, FF, 0.3, 0, 0, hd)
  k.box(0xe8dcc0, hw * 2 + 0.5, 0.34, 0.55, 0, FF, hd)
  k.box(0xe8dcc0, hw * 2 + 0.3, 0.14, 0.42, 0, FF - 0.55, hd)
  k.box(WOOD_D, hw * 2, 0.12, 2.0, 0, 3.0, hd + 1.1, 0, 0.12)
  for (const e of [-1, 1]) k.block(WOOD_D, 0.18, 3.0, 0.18, e * (hw - 0.3), 0, hd + 1.9)
  k.block(WOOD_D, hw * 2, 0.25, 2.0, 0, 0, hd + 1.1)
  k.block(0x3a2416, 1.3, 2.3, 0.08, 0, 0.25, hd + 0.17)
  win(p, -hw * 0.55, 1.6, hd + 0.17, 1.0, 1.2)
  win(p, hw * 0.55, 1.6, hd + 0.17, 1.0, 1.2)
  win(p, 0, 4.5, hd + 0.17, 1.6, 1.0)
  if (i === 0) sign(p, 'bank1849', Math.min(hw * 2 - 0.3, (hw * 2 - 0.6) * 1.3), 0, 6.6, hd + 0.17)
  glow(p, 0, 2.8, hd + 1.6, WARM, 1.0)
}

function wildWest(b: ParkBuild): void {
  raftStation(b)
  canyonCave(b)
  magicCastle(b)
  hongtianlei(b)
  magicalJourney(b)
  MLD_WEST_STREET.forEach((s, i) => westHouse(b, s, i))
}

