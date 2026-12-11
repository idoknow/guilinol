/**
 * 镭射战船泻湖场景（2 DC）。
 *
 * - DC 1（staticMesh，toon cutout）：西岸弧形浮桥 + 两端火炬台、中央火山锥（接 lands/pacific/boats.ts 靶岛岩基：
 *   外坡玄武岩、口沿、口内熔岩壁、几道熔岩纹）、岸边试射仪、出口写真架；几何末尾是试射灯珠（试射时整颗换色）。
 * - DC 2（auraMesh，AdditiveBlending）：口内熔岩面、口上两道热浪环、熔岩火球、夜场 / 喷发冲天光柱、
 *   火炬火苗、试射激光与火山口激波环。全部暖色；被打爆（volcanoRespawn > 0）时整体压暗。
 */
import * as THREE from 'three'
import { Bucket, Kit } from '../../../kit.ts'
import type { ModCtx } from '../../mods/host.ts'
import { groundHeight, WATER_Y } from '../../terrain.ts'
import { rect, sweep } from '../../lands/pacific/track.ts'
import { LASER_CAPACITY, LASER_RADIUS, berthAngle } from './seat.ts'
import type { Battle } from './battle.ts'

export const SIGNAL_POS = { x: 85.6, z: 95.1 } as const
export const PHOTO_POS = { x: 93.8, z: 84.8, kind: 'photo' } as const
export const SIGNAL_COLORS = [0x2aff88, 0xffd23f, 0xff4a32] as const

const ALTAR_CORE_Y = WATER_Y + 5.25
/** 火山口沿高度（水面以上）与口内熔岩面高度。 */
const RIM_Y = WATER_Y + 4.6
const LAVA_Y = WATER_Y + 4.08

export interface LaserArenaMesh {
  /** 静态实景雕塑（挂作 group.children[0]，末尾顶点为试射灯珠）。 */
  readonly staticMesh: THREE.Mesh
  /** 动态加色发光层（熔岩面、热浪环、火球、冲天光柱、火苗、试射激光）。 */
  readonly auraMesh: THREE.Mesh
  readonly triStatic: number
  readonly triAura: number
  /** 切换岸边试射彩蛋色相，并触发一发横跨池面直击火山顶的真实试射激光与共振环！ */
  triggerBeacon(phase: number, now: number): void
  /** 仅同步静默色相（reset 用）。 */
  setBeaconPhase(phase: number): void
  /** 每帧驱动熔岩面、热浪环、火球、冲天光柱、火苗、试射光束淡出。 */
  update(opts: {
    readonly t: number
    readonly night: number
    readonly battle: Battle | null
    readonly poolX: number
    readonly poolZ: number
    readonly playerSlot: number
  }): void
  dispose(): void
}

function vcount(b: Bucket): number {
  let n = 0
  for (const p of b.parts) n += p.geo.index ? p.geo.index.count : p.geo.attributes.position.count
  return n
}

export function createLaserArenaMesh(ctx: ModCtx, poolX: number, poolZ: number): LaserArenaMesh {
  const mobile = ctx.tier === 'mobile'

  // ── 1. 静态实景雕塑层（DC 1） ──────────────────────────────────────────
  const sb = new Bucket()
  const k = new Kit(sb)

  const TEAK = 0x865634
  const TEAK_D = 0x5c3921
  const BRONZE = 0x9b7438
  const BRONZE_D = 0x4f3c22
  const GOLD = 0xe8b938
  const BASALT = 0x2c2b30
  const ENAMEL_NAVY = 0x1c2b55
  const CREAM = 0xf7edd5
  const RED_ENAMEL = 0xcf3a2b
  const BASALT_WARM = 0x4c403a
  const SCORCH = 0x5e3528
  const RIM = 0x7c3320
  const LAVA = 0xff6a1e
  const LAVA_D = 0xe04a18

  // 1a. 西岸弧形铜钉浮桥（踏面与原木台齐平 WATER_Y + 0.89，裙体直插水下 -0.25 消除悬空，两端封口）
  const arc: THREE.Vector3[] = []
  const pierRadius = LASER_RADIUS + 2.4
  for (let i = 0; i <= LASER_CAPACITY; i++) {
    const a = berthAngle(i - 0.5)
    arc.push(new THREE.Vector3(poolX + pierRadius * Math.sin(a), WATER_Y, poolZ + pierRadius * Math.cos(a)))
  }
  k.geo(TEAK, sweep(arc, rect(-1.25, 1.25, -0.25, 0.89)), 0, 0, 0)
  // 浮桥南北两端实心封口端板（彻底杜绝中空穿帮）
  for (const endIdx of [0, LASER_CAPACITY]) {
    const a = berthAngle(endIdx - 0.5)
    const ep = arc[endIdx]!
    k.box(TEAK_D, 2.52, 1.14, 0.18, ep.x, WATER_Y + 0.32, ep.z, a + Math.PI / 2)
  }
  // 外侧防滑压条与黄铜系缆桩
  if (!mobile) {
    k.geo(TEAK_D, sweep(arc, rect(-1.28, -1.14, 0.86, 0.96)), 0, 0, 0)
  }
  const bollardStep = mobile ? 2 : 1
  for (let i = 0; i <= LASER_CAPACITY; i += bollardStep) {
    const a = berthAngle(i - 0.5)
    const bx = poolX + (pierRadius - 1.05) * Math.sin(a)
    const bz = poolZ + (pierRadius - 1.05) * Math.cos(a)
    k.cyl(BRONZE_D, 0.11, 0.09, 0.36, 6, bx, WATER_Y + 0.88, bz)
    k.cyl(GOLD, 0.13, 0.13, 0.06, 6, bx, WATER_Y + 1.24, bz)
  }
  // 浮桥南北两端迎宾图腾火炬台
  const torchPositions: [number, number, number][] = []
  for (const idx of [0, LASER_CAPACITY]) {
    const a = berthAngle(idx - 0.5)
    const tx = poolX + (pierRadius + 0.65) * Math.sin(a)
    const tz = poolZ + (pierRadius + 0.65) * Math.cos(a)
    const tk = k.at(tx, WATER_Y + 0.88, tz, a + Math.PI / 2)
    tk.block(BASALT, 0.52, 0.32, 0.52)
    tk.cyl(BRONZE_D, 0.18, 0.14, 1.85, 6, 0, 0.32, 0)
    tk.box(RED_ENAMEL, 0.44, 0.24, 0.26, 0, 1.55, 0)
    tk.cyl(GOLD, 0.26, 0.34, 0.22, 6, 0, 2.15, 0)
    torchPositions.push([tx, WATER_Y + 0.88 + 2.52, tz])
  }

  // 1b. 火山锥（接在 lands/pacific/boats.ts 靶岛岩基上）：外坡玄武岩 + 口沿 + 口内熔岩壁，几道熔岩纹顺坡流下
  const lseg = mobile ? 10 : 16
  const lathe = (pts: readonly (readonly [number, number])[]) => new THREE.LatheGeometry(pts.map(([r, y]) => new THREE.Vector2(r, y)), lseg)
  const rimH = RIM_Y - WATER_Y
  // 坡面一直铺到水线下，把岩基整个包进去（不留悬空檐）；下段玄武岩、上段烧红的暗赭，口沿一圈更红
  k.geo(BASALT_WARM, lathe([[3.62, -0.1], [3.3, 0.7], [2.75, 1.7], [2.1, 2.9]]), poolX, WATER_Y, poolZ)
  k.geo(SCORCH, lathe([[2.1, 2.9], [1.5, 3.95], [1.24, rimH - 0.16]]), poolX, WATER_Y, poolZ)
  k.geo(RIM, lathe([[1.24, rimH - 0.16], [1.1, rimH - 0.04], [0.98, rimH]]), poolX, WATER_Y, poolZ)
  k.geo(LAVA, lathe([[0.98, rimH], [0.8, 4.42], [0.6, LAVA_Y - WATER_Y], [0, LAVA_Y - WATER_Y]]), poolX, WATER_Y, poolZ)
  const streaks = mobile ? 3 : 5
  for (let i = 0; i < streaks; i++) {
    const a = (i / streaks) * Math.PI * 2 + 0.4
    const sa = Math.sin(a)
    const ca = Math.cos(a)
    // 贴坡面外推 5 cm，越往下越细，相邻两道长短错开
    const at = (r: number, y: number) => new THREE.Vector3(poolX + sa * (r + 0.05), WATER_Y + y, poolZ + ca * (r + 0.05))
    const long = i % 2 === 0
    k.beam(LAVA, at(1.2, rimH - 0.12), at(2.1, 2.9), 0.3, 0.08)
    k.beam(LAVA_D, at(2.1, 2.9), long ? at(2.85, 1.55) : at(2.5, 2.15), 0.2, 0.08)
  }

  // 1d. 岸边升级「青铜双管试射激光仪」（原彩蛋坐标 85.6, 95.1，精准瞄向火山岛顶！）
  const sigGy = groundHeight(SIGNAL_POS.x, SIGNAL_POS.z)
  const sigYaw = Math.atan2(poolX - SIGNAL_POS.x, poolZ - SIGNAL_POS.z)
  const post = k.at(SIGNAL_POS.x, sigGy, SIGNAL_POS.z, sigYaw)
  post.cyl(BASALT, 0.36, 0.28, 0.32, 6, 0, 0, 0)
  post.cyl(BRONZE_D, 0.22, 0.17, 1.05, 6, 0, 0.32, 0)
  post.cyl(GOLD, 0.25, 0.24, 0.12, 6, 0, 1.32, 0)
  post.box(ENAMEL_NAVY, 0.42, 0.24, 0.46, 0, 1.52, 0.04)
  for (const s of [-1, 1] as const) {
    post.cyl(BRONZE, 0.045, 0.036, 0.64, 5, s * 0.13, 1.54, 0.22, 0, Math.PI / 2 - 0.12, 0)
  }

  // 1e. 出口「海战写真展架」（珐琅海军蓝 + 瓷白边框 + 战船相框，原 exitHook 坐标 93.8, 84.8）
  const rack = k.at(PHOTO_POS.x, groundHeight(PHOTO_POS.x, PHOTO_POS.z), PHOTO_POS.z, -0.45)
  rack.block(TEAK_D, 0.22, 1.35, 0.22)
  rack.box(ENAMEL_NAVY, 1.06, 0.72, 0.10, 0, 1.38, 0)
  rack.box(GOLD, 1.12, 0.06, 0.12, 0, 1.75, 0)
  rack.box(GOLD, 1.12, 0.06, 0.12, 0, 1.01, 0)
  rack.box(CREAM, 0.42, 0.48, 0.03, -0.22, 1.38, 0.06, 0, 0, -0.06)
  rack.box(CREAM, 0.36, 0.44, 0.03, 0.24, 1.36, 0.06, 0, 0, 0.08)
  rack.box(RED_ENAMEL, 0.12, 0.12, 0.04, 0.36, 1.54, 0.07)

  // 1f. 末尾彩蛋灯珠（保持在几何末尾，试射时整颗换色）
  const firstLamp = vcount(sb)
  post.ball(SIGNAL_COLORS[0], 0.15, 0, 1.74, 0.05, mobile ? 5 : 8, 4)

  const staticGeo = sb.build()!
  const staticMat = ctx.toon.slot('cutout', staticGeo)
  const staticMesh = new THREE.Mesh(staticGeo, staticMat)
  staticMesh.name = 'pacific.laser-arena-static'
  staticMesh.matrixAutoUpdate = false
  staticMesh.castShadow = false

  const staticColors = staticGeo.getAttribute('color') as THREE.BufferAttribute

  // ── 2. 动态发光奇观层（DC 2 · AdditiveBlending，白天可见、夜景与狂暴震撼炸裂！） ──
  const ab = new Bucket()
  const ak = new Kit(ab)

  // 预留纯动态四边形槽：
  // - 环 0 口内熔岩面 + 环 1、2 热浪环（每环 12/8 段）+ 熔岩火球（8 片菱面）
  // - 冲天光柱（3 片星形交叉）
  // - 2 尊码头迎宾火炬火焰（每尊 2 片十字 = 4 片）
  // - 岸边试射真实激光（2 片十字）+ 火山顶扩散共振光环（12/8 段）
  const ringSegs = mobile ? 8 : 12
  const shockSegs = mobile ? 8 : 12
  const idxRings = vcount(ab)
  for (let i = 0; i < ringSegs * 3; i++) ak.plane(0xffffff, 0.01, 0.01, 0, 0, 0)
  const idxCore = vcount(ab)
  for (let i = 0; i < 8; i++) ak.plane(0xffffff, 0.01, 0.01, 0, 0, 0)
  const idxSky = vcount(ab)
  for (let i = 0; i < 3; i++) ak.plane(0xffffff, 0.01, 0.01, 0, 0, 0)
  const idxTorch = vcount(ab)
  for (let i = 0; i < torchPositions.length * 2; i++) ak.plane(0xffffff, 0.01, 0.01, 0, 0, 0)
  const idxBeacon = vcount(ab)
  for (let i = 0; i < 2 + shockSegs; i++) ak.plane(0xffffff, 0.01, 0.01, 0, 0, 0)
  const auraTotal = vcount(ab)

  const auraGeo = ab.build()!
  auraGeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(poolX, WATER_Y + 6, poolZ), 36)
  ;(auraGeo.attributes.position as THREE.BufferAttribute).setUsage(THREE.DynamicDrawUsage)
  ;(auraGeo.attributes.color as THREE.BufferAttribute).setUsage(THREE.DynamicDrawUsage)

  const auraMat = new THREE.MeshBasicMaterial({
    name: 'pacific-laser-arena-aura',
    vertexColors: true,
    transparent: true,
    opacity: 0.92,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    toneMapped: false,
  })

  const auraMesh = new THREE.Mesh(auraGeo, auraMat)
  auraMesh.name = 'pacific.laser-arena-aura'
  auraMesh.matrixAutoUpdate = false
  auraMesh.castShadow = false
  auraMesh.renderOrder = 4

  const posAttr = auraGeo.attributes.position as THREE.BufferAttribute
  const colAttr = auraGeo.attributes.color as THREE.BufferAttribute
  const posArr = posAttr.array as Float32Array
  const colArr = colAttr.array as Float32Array

  const writeQuad = (
    v0: number,
    ax: number,
    ay: number,
    az: number,
    bx: number,
    by: number,
    bz: number,
    ux: number,
    uy: number,
    uz: number,
    w: number,
  ) => {
    const p0x = ax - ux * w, p0y = ay - uy * w, p0z = az - uz * w
    const p1x = ax + ux * w, p1y = ay + uy * w, p1z = az + uz * w
    const p2x = bx + ux * w, p2y = by + uy * w, p2z = bz + uz * w
    const p3x = bx - ux * w, p3y = by - uy * w, p3z = bz - uz * w
    const pts = [
      p0x, p0y, p0z,
      p1x, p1y, p1z,
      p2x, p2y, p2z,
      p0x, p0y, p0z,
      p2x, p2y, p2z,
      p3x, p3y, p3z,
    ]
    const base = v0 * 3
    for (let i = 0; i < 18; i++) posArr[base + i] = pts[i]!
  }

  /** 上下不等宽梯形光片（用于锥形渐隐夜场信标光羽，顶端收尖自然消散不撞屏幕顶边）。 */
  const writeQuadTapered = (
    v0: number,
    ax: number, ay: number, az: number,
    bx: number, by: number, bz: number,
    ux: number, uy: number, uz: number,
    wA: number,
    wB: number,
  ) => {
    const p0x = ax - ux * wA, p0y = ay - uy * wA, p0z = az - uz * wA
    const p1x = ax + ux * wA, p1y = ay + uy * wA, p1z = az + uz * wA
    const p2x = bx + ux * wB, p2y = by + uy * wB, p2z = bz + uz * wB
    const p3x = bx - ux * wB, p3y = by - uy * wB, p3z = bz - uz * wB
    const pts = [
      p0x, p0y, p0z,
      p1x, p1y, p1z,
      p2x, p2y, p2z,
      p0x, p0y, p0z,
      p2x, p2y, p2z,
      p3x, p3y, p3z,
    ]
    const base = v0 * 3
    for (let i = 0; i < 18; i++) posArr[base + i] = pts[i]!
  }

  const collapseQuads = (v0: number, countQuads: number) => {
    const n = countQuads * 6
    for (let i = 0; i < n; i++) {
      const j = (v0 + i) * 3
      posArr[j] = poolX
      posArr[j + 1] = ALTAR_CORE_Y
      posArr[j + 2] = poolZ
    }
  }

  const paintQuads = (v0: number, countQuads: number, r: number, g: number, b: number) => {
    const n = countQuads * 6
    for (let i = 0; i < n; i++) {
      const j = (v0 + i) * 3
      colArr[j] = r
      colArr[j + 1] = g
      colArr[j + 2] = b
    }
  }

  /** 沿四边形 a→b 方向线性渐变染色（AdditiveBlending 下末端渐隐至 0，彻底消除硬边塑料卡片感！）。 */
  const paintQuadsGrad = (
    v0: number,
    countQuads: number,
    r0: number, g0: number, b0: number,
    r1: number, g1: number, b1: number,
  ) => {
    for (let q = 0; q < countQuads; q++) {
      const base = (v0 + q * 6) * 3
      // writeQuad 顶点序：0=a, 1=a, 2=b, 3=a, 4=b, 5=b
      colArr[base] = r0; colArr[base + 1] = g0; colArr[base + 2] = b0
      colArr[base + 3] = r0; colArr[base + 4] = g0; colArr[base + 5] = b0
      colArr[base + 6] = r1; colArr[base + 7] = g1; colArr[base + 8] = b1
      colArr[base + 9] = r0; colArr[base + 10] = g0; colArr[base + 11] = b0
      colArr[base + 12] = r1; colArr[base + 13] = g1; colArr[base + 14] = b1
      colArr[base + 15] = r1; colArr[base + 16] = g1; colArr[base + 17] = b1
    }
  }

  let beaconPhase = 0
  let beaconFiredAt = -99
  const tmpC = new THREE.Color()
  const tmpC2 = new THREE.Color()

  const applyLampColor = (phase: number) => {
    beaconPhase = phase
    tmpC.setHex(SIGNAL_COLORS[phase % SIGNAL_COLORS.length]!)
    for (let i = firstLamp; i < staticColors.count; i++) {
      staticColors.setXYZ(i, tmpC.r, tmpC.g, tmpC.b)
    }
    staticColors.needsUpdate = true
  }

  collapseQuads(0, auraTotal / 6)

  return {
    staticMesh,
    auraMesh,
    triStatic: Math.round(staticGeo.attributes.position.count / 3),
    triAura: Math.round(auraTotal / 3),
    triggerBeacon(phase, now) {
      applyLampColor(phase)
      beaconFiredAt = now
    },
    setBeaconPhase(phase) {
      applyLampColor(phase)
      beaconFiredAt = -99
    },
    update({ t, night, battle, poolX: px, poolZ: pz }) {
      const erupt = battle ? battle.eruptK : 0
      const volcanoDead = battle ? battle.volcanoRespawn > 0 : false
      const dayGain = 0.52 + 0.58 * night + 0.38 * erupt

      // 1. 口内熔岩面（环 0，平铺的光环盖住口底）+ 两道往上飘散的热浪环（环 1、2）：只用暖色
      const heat = volcanoDead ? 0.22 : 0.7 + 0.4 * night + 0.6 * erupt
      for (let r = 0; r < 3; r++) {
        let rad: number
        let y: number
        let w: number
        let g: number
        let flat = false
        if (r === 0) {
          rad = 0.32
          y = LAVA_Y + 0.03
          w = 0.31
          g = heat * (0.9 + 0.15 * Math.sin(t * 3.1))
          flat = true
          tmpC.setHex(0xff7a22)
        } else {
          const u = (t * (0.32 + erupt * 0.5) + (r - 1) * 0.5) % 1
          rad = 0.7 + u * (0.9 + erupt * 1.4)
          y = RIM_Y + 0.1 + u * (1.4 + erupt * 2.2)
          w = 0.06 + erupt * 0.05
          g = heat * 0.55 * Math.sin(Math.PI * u)
          tmpC.setHex(erupt > 0.35 ? 0xff5a1c : 0xffb24a)
        }
        for (let s = 0; s < ringSegs; s++) {
          const a0 = (s / ringSegs) * Math.PI * 2
          const a1 = ((s + 1) / ringSegs) * Math.PI * 2
          const am = (a0 + a1) / 2
          const v = idxRings + (r * ringSegs + s) * 6
          // 平环：宽度方向取该段中线的径向；热浪环：竖着的一圈细带
          writeQuad(
            v,
            px + Math.sin(a0) * rad, y, pz + Math.cos(a0) * rad,
            px + Math.sin(a1) * rad, y, pz + Math.cos(a1) * rad,
            flat ? Math.sin(am) : 0, flat ? 0 : 1, flat ? Math.cos(am) : 0,
            w,
          )
          paintQuads(v, 1, tmpC.r * g, tmpC.g * g, tmpC.b * g)
        }
      }

      // 3. 火山口上方的熔岩火球（8 片星芒交叉菱面，上下渐隐；喷发时变大变亮，被打爆后缩成火星）
      const spin = t * (0.95 + erupt * 2.8)
      const coreScale = volcanoDead ? 0.16 : 0.48 + 0.07 * Math.sin(t * 5.2) + erupt * 0.24
      tmpC.setHex(erupt > 0.2 ? 0xff5a18 : 0xff8a2a)
      tmpC2.setHex(erupt > 0.2 ? 0xffd268 : 0xffc45a)
      tmpC.lerp(tmpC2, 0.30 + 0.25 * Math.sin(t * 4.5))
      const coreGain = volcanoDead ? 0.18 : 0.58 + 0.48 * erupt + 0.42 * night
      for (let i = 0; i < 8; i++) {
        const a = spin * 1.4 + (i / 8) * Math.PI * 2
        const v = idxCore + i * 6
        writeQuad(
          v,
          px, ALTAR_CORE_Y - coreScale * 1.15, pz,
          px, ALTAR_CORE_Y + coreScale * 1.15, pz,
          Math.cos(a), 0, Math.sin(a),
          coreScale * 0.52,
        )
        paintQuadsGrad(v, 1, tmpC.r * coreGain, tmpC.g * coreGain, tmpC.b * coreGain, tmpC2.r * coreGain * 0.22, tmpC2.g * coreGain * 0.22, tmpC2.b * coreGain * 0.22)
      }

      // 4. 火山冲天信标光羽（白天归零不立霓虹棍；夜场柔和锥形暖金光羽自然消散于夜空、绝不硬截顶栏；沸腾期高燃喷涌！）
      const skyPower = Math.max(night * 0.56, erupt * 1.15)
      if (skyPower > 0.04 && !volcanoDead) {
        const skyH = 4.5 + erupt * 10.5
        const wBase = 0.34 + erupt * 0.44
        const wTop = 0.03 + erupt * 0.14
        tmpC.setHex(erupt > 0.2 ? 0xff6220 : 0xffcb5c)
        tmpC.lerp(tmpC2, erupt * 0.28)
        const sg = night * 0.30 + erupt * 0.62
        for (let i = 0; i < 3; i++) {
          const a = t * 0.4 + (i * Math.PI) / 3
          const v = idxSky + i * 6
          writeQuadTapered(v, px, ALTAR_CORE_Y - 0.2, pz, px, ALTAR_CORE_Y + skyH, pz, Math.cos(a), 0, Math.sin(a), wBase, wTop)
          paintQuadsGrad(v, 1, tmpC.r * sg, tmpC.g * sg, tmpC.b * sg, 0, 0, 0)
        }
      } else {
        collapseQuads(idxSky, 3)
      }

      // 5. 码头迎宾火炬火焰（底部炽亮暖金→顶端柔化渐隐，彻底告别硬边火片）
      const flameGain = 0.72 + 0.55 * night
      for (let i = 0; i < torchPositions.length; i++) {
        const [fx, fy, fz] = torchPositions[i]!
        const fh = 0.52 + 0.14 * Math.sin(t * 9.3 + i * 2.1)
        const fw = 0.20 + 0.035 * Math.cos(t * 7.1 + i)
        const v = idxTorch + i * 12
        writeQuad(v, fx, fy - 0.12, fz, fx, fy + fh, fz, 1, 0, 0, fw)
        writeQuad(v + 6, fx, fy - 0.12, fz, fx, fy + fh, fz, 0, 0, 1, fw)
        paintQuadsGrad(v, 2, 1.0 * flameGain, 0.64 * flameGain, 0.18 * flameGain, 0.12 * flameGain, 0.02 * flameGain, 0)
      }

      // 6. 岸边试射真实激光束 + 火山顶同色扩散激波环（按 F 试射后持续 2.2s，足够游客和镜机清晰观赏！）
      const bAge = (t - beaconFiredAt) / 2.2
      if (bAge >= 0 && bAge < 1) {
        const fade = 1 - bAge
        tmpC.setHex(SIGNAL_COLORS[beaconPhase % SIGNAL_COLORS.length]!)
        const sx = SIGNAL_POS.x
        const sy = sigGy + 1.62
        const sz = SIGNAL_POS.z
        const dx = px - sx
        const dz = pz - sz
        const L = Math.hypot(dx, dz) || 1
        const bw = (0.075 + 0.03 * (1 - fade)) * (0.4 + 0.6 * fade)
        writeQuad(idxBeacon, sx, sy, sz, px, ALTAR_CORE_Y, pz, 0, 1, 0, bw)
        writeQuad(idxBeacon + 6, sx, sy, sz, px, ALTAR_CORE_Y, pz, -dz / L, 0, dx / L, bw)
        const bg = 1.55 * (0.35 + 0.65 * fade)
        paintQuads(idxBeacon, 2, tmpC.r * bg, tmpC.g * bg, tmpC.b * bg)

        // 火山顶扩散共振光环（延迟 0.08s 到达火山顶后轰然扩开到 r=5.2m！）
        const rAge = Math.max(0, (bAge - 0.05) / 0.95)
        if (rAge > 0 && rAge < 1) {
          const rad = 0.8 + rAge * 4.6
          const rw = 0.28 * (1 - rAge)
          const rg = 1.45 * (1 - rAge)
          for (let s = 0; s < shockSegs; s++) {
            const a0 = (s / shockSegs) * Math.PI * 2
            const a1 = ((s + 1) / shockSegs) * Math.PI * 2
            const v = idxBeacon + (2 + s) * 6
            writeQuad(
              v,
              px + Math.sin(a0) * rad, ALTAR_CORE_Y, pz + Math.cos(a0) * rad,
              px + Math.sin(a1) * rad, ALTAR_CORE_Y, pz + Math.cos(a1) * rad,
              0, 1, 0, rw,
            )
            paintQuads(v, 1, tmpC.r * rg, tmpC.g * rg, tmpC.b * rg)
          }
        } else {
          collapseQuads(idxBeacon + 12, shockSegs)
        }
      } else {
        collapseQuads(idxBeacon, 2 + shockSegs)
      }

      posAttr.needsUpdate = true
      colAttr.needsUpdate = true
    },
    dispose() {
      staticGeo.dispose()
      auraGeo.dispose()
      auraMat.dispose()
    },
  }
}
