/**
 * 飞艇冲浪 W2B-2 雕塑舞台（three）：沿真实水道的 3 座图腾迎浪巨拱 + 终点海神双龙大水门 +
 * 水道图腾航标水桩与火山礁 + 站台提基火把，全部合进同一静态桶，lampMaterial 夜灯变体 1 DC。
 * 白天雕塑原色、夜间暖金火把 / 航灯 / 串灯自发光（lampKit 标记，同 uMldNight）。
 * 只在航线建好后由调用方挂入场景；远距显隐口径登记在 mesh.userData.hideM（桌面 75 m / 移动 45 m）。
 * 坐标 = 园区 root 局部（与 surfPose / route 同系）。巨拱净空宽 ≥ 3.4 m、净空高 ≥ 3.6 m；
 * 水桩 / 礁石一律放在 capL/capR + HULL_HW + 1.1 m 之外，绝不阻挡船体。
 */
import * as THREE from 'three'
import { Bucket, Kit } from '../../../kit.ts'
import { lampKit, lightLamps } from '../../kits/night-lamp.ts'
import type { ModCtx } from '../../mods/host.ts'
import { MLD_LAND_PALETTE } from '../../style/palette.ts'
import { isWater } from '../../../collision.ts'
import { BED_Y, WATER_Y, groundHeight, isWaterAt } from '../../terrain.ts'
import { HULL_HW, sample, worldOf, type Route } from './haul.ts'

const PAC = MLD_LAND_PALETTE.pacific
const TEAK = 0x6b4226
const TEAK_D = 0x4a2c1a
const TEAK_L = 0x8a6a48
const BASALT = 0x3a3a3e
const BASALT_L = 0x55555a
const BRASS = 0xc8973a
const GOLD = 0xffd08a
const EMBER = 0xff7a2a
const FLAG = [0xe02a2a, 0xe8662a, 0xe7c84d] as const
const WHITE = PAC.primary[0]
const JADE = PAC.accent[7]

export interface SurfStage {
  readonly mesh: THREE.Mesh
  readonly tri: number
  dispose(): void
}

/** 弧长 → 周期相位（route.u 按 route.s 插值）。 */
function uOfS(route: Route, s: number): number {
  const a = route.s
  const n = a.length
  if (s <= a[0]) return route.u[0]
  if (s >= a[n - 1]) return route.u[n - 1]
  let lo = 0
  let hi = n - 1
  while (hi - lo > 1) {
    const mid = (hi + lo) >> 1
    if (a[mid] <= s) lo = mid
    else hi = mid
  }
  const w = (s - a[lo]) / Math.max(1e-9, a[hi] - a[lo])
  return route.u[lo] + (route.u[hi] - route.u[lo]) * w
}

function pennant(w: number, h: number): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute([-w / 2, 0, 0, w / 2, 0, 0, 0, -h, 0], 3))
  g.computeVertexNormals()
  return g
}

const footY = (x: number, z: number): number => (isWater(x, z) ? BED_Y : groundHeight(x, z))

/** 拱 1：链条坡中段，深棕双柱 + 木雕浪花横梁 + 暖金防风航灯 + 红橙金织锦旗。
 * 柱脚按真实世界坐标下探到地表以下 ≥1 m；横梁 / 彩旗整体抬高，梁底净空 4.93 m 避开 44° 坡上的头盔机位。 */
function archLift(bucket: Bucket, M: THREE.Matrix4, mobile: boolean): void {
  const k = new Kit(bucket, M)
  const lamp = lampKit(k)
  const e = M.elements
  for (const sx of [-2.05, 2.05]) {
    const wx = e[12] + e[0] * sx
    const wz = e[14] + e[2] * sx
    const foot = Math.min(groundHeight(wx, wz), WATER_Y) - 1.0 - e[13]
    k.block(TEAK_D, 0.4, 5.1 - foot, 0.4, sx, foot, 0)
    k.box(TEAK, 0.54, 0.14, 0.54, sx, 5.18, 0)
    if (!mobile) k.box(TEAK_L, 0.66, 0.07, 0.66, sx, 5.28, 0)
    lamp.ball(GOLD, 0.2, sx, 5.46, 0, mobile ? 4 : 5, mobile ? 2 : 3)
    if (!mobile) k.box(TEAK_L, 0.44, 0.08, 0.44, sx, 2.4, 0)
  }
  k.box(TEAK, 4.7, 0.34, 0.3, 0, 5.1, 0)
  if (!mobile) for (const wx of [-1.1, 0, 1.1]) k.ball(WHITE, 0.09, wx, 5.32, 0.12, 4, 3)
  const n = mobile ? 4 : 6
  for (let i = 0; i < n; i++) {
    const x = -1.6 + (3.2 * i) / (n - 1)
    k.geo(FLAG[i % 3], pennant(0.3, 0.42), x, 5.07, 0.16)
  }
}

/** 拱 2：火山顶俯冲悬崖门，波利尼西亚图腾双柱 + 太阳神冠 + 炽橙燃火盆。 */
function archVolcano(bucket: Bucket, M: THREE.Matrix4, mobile: boolean): void {
  const k = new Kit(bucket, M)
  const lamp = lampKit(k)
  const e = M.elements
  for (const sx of [-2.15, 2.15]) {
    const wx = e[12] + e[0] * sx
    const wz = e[14] + e[2] * sx
    // 柱脚插进火山岩体内部 ≥2 m，坡上绝不悬空
    const foot = Math.min(groundHeight(wx, wz), WATER_Y) - 2.2 - e[13]
    k.block(BASALT, 0.42, 4.4 - foot, 0.42, sx, foot, 0)
    k.box(TEAK_D, 0.54, 0.18, 0.54, sx, 4.48, 0)
    if (!mobile) {
      k.box(PAC.accent[1], 0.46, 0.34, 0.46, sx, 2.6, 0)
      k.box(PAC.accent[2], 0.46, 0.34, 0.46, sx, 1.2, 0)
      k.box(WHITE, 0.3, 0.1, 0.48, sx, 3.4, 0)
    }
    // 燃火盆（夜炽橙，1.9× 大火焰）
    k.cyl(TEAK_D, 0.26, 0.18, 0.24, mobile ? 4 : 6, sx, 4.58, 0)
    lamp.cone(EMBER, 0.26, 0.66, mobile ? 4 : 5, sx, 4.8, 0)
  }
  k.box(TEAK_D, 4.95, 0.4, 0.36, 0, 4.32, 0)
  // 太阳神冠：金锥 + 放射冠芒
  k.cone(BRASS, 0.85, 0.72, mobile ? 5 : 8, 0, 4.56, 0)
  lamp.ball(GOLD, 0.22, 0, 5.42, 0, mobile ? 4 : 5, mobile ? 2 : 3)
  if (!mobile) for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2
    k.geo(BRASS, pennant(0.16, 0.4), Math.sin(a) * 0.95, 5.0, Math.cos(a) * 0.95, a, 0, 0)
  }
}

/** 拱 3：击水池导流槽入口，±2.45 m 宽跨距图腾双柱（避开木导轨与火把堆）+ 阶梯玄武岩柱础 +
 * 赤红暖白刻纹环 + 柱顶燃烧 Tiki 火盆；三段微拱飞檐雕花梁 + 顶脊黄铜饰条 + 2.5× 暖金贝壳灯笼。 */
function archTrough(bucket: Bucket, M: THREE.Matrix4, mobile: boolean): void {
  const k = new Kit(bucket, M)
  const lamp = lampKit(k)
  const e = M.elements
  for (const sx of [-2.45, 2.45]) {
    const wx = e[12] + e[0] * sx
    const wz = e[14] + e[2] * sx
    const foot = Math.min(groundHeight(wx, wz), WATER_Y) - 1.2 - e[13]
    k.cyl(TEAK, 0.26, 0.21, 3.85 - foot, mobile ? 4 : 6, sx, foot, 0)
    // 阶梯玄武岩图腾柱础
    k.box(BASALT, 0.62, 0.16, 0.62, sx, foot + 0.08, 0)
    if (!mobile) k.box(BASALT_L, 0.5, 0.14, 0.5, sx, foot + 0.23, 0)
    // 中段赤红 + 暖白图腾刻纹环
    k.box(PAC.accent[1], 0.5, 0.3, 0.5, sx, 2.2, 0)
    if (!mobile) k.box(WHITE, 0.44, 0.1, 0.52, sx, 2.9, 0)
    // 柱顶燃烧 Tiki 火盆 + 炽橙大火焰
    k.cyl(TEAK_D, 0.26, 0.18, 0.24, 4, sx, 3.92, 0)
    lamp.cone(EMBER, 0.26, 0.6, mobile ? 4 : 5, sx, 4.14, 0)
  }
  // 三段微拱波利尼西亚飞檐雕花梁：中段拱起 + 两侧上翘飞檐 + 顶脊黄铜饰条
  k.box(TEAK_L, 2.7, 0.26, 0.24, 0, 3.8, 0)
  for (const e2 of [-1, 1]) k.box(TEAK_L, 1.6, 0.24, 0.24, e2 * 1.95, 3.86, 0, 0, 0, e2 * 0.14)
  if (!mobile) k.box(BRASS, 2.9, 0.07, 0.26, 0, 3.97, 0)
  const n = mobile ? 3 : 7
  for (let i = 0; i < n; i++) {
    const x = -1.7 + (3.4 * i) / (n - 1)
    const sag = 0.16 * Math.sin((Math.PI * i) / (n - 1))
    lamp.ball(GOLD, 0.16, x, 3.52 - sag, 0.1, 4, mobile ? 2 : 3)
  }
}

/** 终点海神双龙凯旋大水门：玄武岩图腾石柱 + 火盆 + 黄铜双龙喷水嘴 + 悬空金铃横牌。 */
function seaGate(bucket: Bucket, route: Route, mobile: boolean): { x: number; z: number; yaw: number } {
  const s = route.arch
  const ax = sample(route, route.x, s)
  const az = sample(route, route.z, s)
  const rx = sample(route, route.rx, s)
  const rz = sample(route, route.rz, s)
  const yaw = Math.atan2(-rz, rx)
  const k = new Kit(bucket, new THREE.Matrix4().makeRotationY(yaw).setPosition(ax, WATER_Y, az))
  const lamp = lampKit(k)
  for (const sx of [-1.85, 1.85]) {
    k.cyl(BASALT, 0.3, 0.26, 3.6, mobile ? 5 : 6, sx, -0.4, 0)
    k.box(BASALT_L, 0.5, 0.16, 0.5, sx, 3.28, 0)
    if (!mobile) {
      k.box(PAC.accent[1], 0.42, 0.3, 0.42, sx, 1.7, 0)
      k.box(WHITE, 0.34, 0.1, 0.44, sx, 2.5, 0)
    }
    k.cyl(TEAK_D, 0.24, 0.16, 0.22, mobile ? 4 : 6, sx, 3.38, 0)
    lamp.cone(EMBER, 0.26, 0.6, mobile ? 4 : 5, sx, 3.58, 0)
    // 黄铜双龙斜仰喷水嘴（朝水道中心上方）
    k.cyl(BRASS, 0.08, 0.05, 0.5, mobile ? 4 : 5, sx * 0.86, 2.72, 0, 0, 0, sx > 0 ? 0.7 : -0.7)
    lamp.ball(GOLD, 0.18, sx * 0.72, 3.02, 0, 4, mobile ? 2 : 3)
  }
  // 悬空金铃横牌（牌底离水面 ≥ 3.0 m，不挡船体与机位）
  k.box(TEAK_D, 4.3, 0.3, 0.12, 0, 3.42, 0)
  k.box(BRASS, 4.42, 0.07, 0.16, 0, 3.6, 0)
  for (const bx of [-1.2, 0, 1.2]) lamp.ball(GOLD, 0.16, bx, 3.16, 0, mobile ? 4 : 5, mobile ? 2 : 3)
  return { x: ax, z: az, yaw }
}

/** 水道图腾航标水桩：顶灯夜亮，在水面拉出温暖流光水路。 */
function markerPile(bucket: Bucket, x: number, z: number, mobile: boolean): void {
  const base = footY(x, z)
  const top = Math.max(base + 1.5, WATER_Y + 1.15)
  const k = new Kit(bucket, new THREE.Matrix4().makeTranslation(x, 0, z))
  k.cyl(TEAK, 0.13, 0.11, top - base, mobile ? 4 : 5, 0, base, 0)
  if (!mobile) k.box(TEAK_D, 0.3, 0.1, 0.3, 0, top - 0.3, 0)
  k.box(PAC.accent[1], 0.2, 0.14, 0.2, 0, top - 0.12, 0)
  lampKit(k).ball(GOLD, 0.07, 0, top + 0.06, 0, 4, mobile ? 2 : 3)
}

/** 站台提基火把：2.4 m 高，顶部暖橙大火焰（1.9×）夜亮。 */
function tikiTorch(bucket: Bucket, x: number, z: number, mobile: boolean): void {
  const y = groundHeight(x, z)
  const k = new Kit(bucket, new THREE.Matrix4().makeTranslation(x, y, z))
  k.cyl(TEAK_D, 0.09, 0.07, 2.4, mobile ? 4 : 5, 0, 0, 0)
  if (!mobile) k.cyl(TEAK, 0.19, 0.13, 0.26, 5, 0, 2.28, 0)
  if (!mobile) k.box(PAC.accent[2], 0.16, 0.12, 0.16, 0, 1.5, 0)
  lampKit(k).cone(EMBER, 0.23, 0.62, mobile ? 4 : 5, 0, mobile ? 2.36 : 2.5, 0)
}

/** 从轨道位姿提取竖直站立矩阵（保留位置与水平偏航，去除俯仰倾斜让巨拱垂直立稳）。 */
function uprightOf(src: THREE.Matrix4, out: THREE.Matrix4): THREE.Matrix4 {
  const e = src.elements
  const yaw = Math.atan2(e[8], e[10])
  return out.makeRotationY(yaw).setPosition(e[12], e[13], e[14])
}

export function createSurfStage(ctx: ModCtx, pose: (u: number, out: THREE.Matrix4) => void, route: Route): SurfStage {
  const mobile = ctx.tier === 'mobile'
  const bucket = new Bucket()
  const M = new THREE.Matrix4()
  const U = new THREE.Matrix4()

  // ── 3 座图腾迎浪巨拱（竖直立稳，净空宽 ≥ 3.4 / 高 ≥ 3.6，船体与机位绝不擦碰）──
  const arches: { u: number; clearW: number; clearH: number }[] = []
  pose(18.5, M)
  archLift(bucket, uprightOf(M, U), mobile)
  arches.push({ u: 18.5, clearW: 2 * (2.05 - 0.2), clearH: 4.93 })
  pose(27.6, M)
  archVolcano(bucket, uprightOf(M, U), mobile)
  arches.push({ u: 27.6, clearW: 2 * (2.15 - 0.21), clearH: 4.12 })
  const u3 = uOfS(route, 14.5)
  pose(u3, M)
  archTrough(bucket, uprightOf(M, U), mobile)
  arches.push({ u: u3, clearW: 2 * (2.45 - 0.26), clearH: 3.67 })

  // ── 终点海神双龙大水门 ──
  const gate = seaGate(bucket, route, mobile)

  // ── 8 根航标水桩（严格在船体包络外）+ 5 簇火山礁（仅桌面）──
  const piles: { s: number; lat: number }[] = []
  const pileS = [4.5, 7.5, 10.5, 13.2, 18, 24, 30, 36]
  pileS.forEach((s, i) => {
    const side = i % 2 === 0 ? 1 : -1
    const cap = sample(route, side < 0 ? route.capL : route.capR, s)
    const lat = side * (cap + HULL_HW + 1.1)
    const [x, z] = worldOf(route, s, lat)
    markerPile(bucket, x, z, mobile)
    piles.push({ s, lat })
  })
  if (!mobile) {
    // 5 簇火山礁：逐簇实测 isWaterAt 全在水中、彼此间距 ≥2.2 m、岩体外缘仍在船体包络外
    const reefSpots: readonly (readonly [number, number])[] = [[5, -1], [8, 1], [20, 1], [28, -1], [36, 1]]
    reefSpots.forEach(([s, side], i) => {
      const cap = sample(route, side < 0 ? route.capL : route.capR, s)
      const [x, z] = worldOf(route, s, side * (cap + HULL_HW + 1.7))
      if (!isWaterAt(x, z)) return
      const k = new Kit(bucket, new THREE.Matrix4().makeTranslation(x, 0, z))
      for (let j = 0; j < 3; j++) {
        const r = 0.5 + 0.35 * ((i + j) % 3) / 2
        const g = new THREE.IcosahedronGeometry(r, 0)
        k.geo(j === 1 ? BASALT_L : BASALT, g, Math.sin(i * 2.1 + j * 2.4) * 0.8, WATER_Y - 0.35 + j * 0.22, Math.cos(i * 1.7 + j * 2.9) * 0.8, i + j * 1.3, 0.3, 0)
      }
    })
  }

  // ── 站台暖金夜场提基火把 × 4（站房四角外沿空位）──
  for (const [x, z] of [[118.2, 9.2], [118.2, 19.6], [110.2, 9.2], [110.5, 19.1]] as const) tikiTorch(bucket, x, z, mobile)
  // ── 观景台岸坡边沿暖金 Tiki 火把 × 2（isWaterAt 校验在陆地观景岸上，打破夜场前景死黑）──
  for (const [x, z] of [[87.5, 5.8], [88.5, 7.5]] as const) if (!isWaterAt(x, z)) tikiTorch(bucket, x, z, mobile)

  const geo = bucket.build() ?? new THREE.BufferGeometry()
  const mesh = new THREE.Mesh(geo, ctx.toon.slot('cutout', geo))
  lightLamps(ctx.toon, mesh, 'cutout')
  mesh.name = 'pacific.surf-stage'
  mesh.matrixAutoUpdate = false
  mesh.castShadow = false
  mesh.userData.hideM = { desktop: 75, mobile: 45 }
  mesh.userData.surfStage = { arches, gate, piles }
  return {
    mesh,
    tri: Math.round((geo.index ? geo.index.count : geo.attributes.position.count) / 3),
    dispose() {
      geo.dispose()
      mesh.removeFromParent()
    },
  }
}