/**
 * IDOK-644 V1 一二三木头人场景件（L2 · THREE）。
 *
 * 2 网格（toon 槽）：
 *   跑道 1 网格：起跑米线 + 两根小旗桩、两侧四个草垛、终点红线、铃架（两柱一梁 + 柱头两盏灯 + 挂着的铁三角铃）、木头人脚下树桩。
 *     灯：念字时绿、转身 / 盯人时红、闲时暖黄；敲铃时三角铃一闪——都改顶点色。
 *   木头人 1 网格：彩绘木牛仔（帽、红领巾、马甲、金星章、八字胡；放大 1.5 倍、连树桩约 3.8 m，起跑线上看得清正反面），整件绕 y 转：背身念字、转身盯人。
 * 色值只取 style/palette.ts（west 色板）；不投影。桌面 / 移动都是 2 DC（移动少分段）。
 */
import * as THREE from 'three'
import { Bucket, Kit, triangleCount } from '../../../../kit.ts'
import type { MldObstacle } from '../../../../contract.ts'
import { MLD_LAND_PALETTE, MLD_LAND_TONES } from '../../../style/palette.ts'
import type { ToonSet } from '../../../style/toon.ts'
import type { MldTier } from '../../../core/types.ts'
import { groundHeight } from '../../../terrain.ts'
import { CALLER_D, FREEZE, laneAt, type FreezePhase, type FreezeSite } from './rules.ts'

const W = MLD_LAND_PALETTE.west
const WT = MLD_LAND_TONES.west
const RED = W.primary[0]
const SHIRT = W.primary[1]
const RUST = W.primary[2]
const CREAM = W.primary[3]
const GOLD = W.primary[4]
const VEST = W.roof[0]
const WOOD = W.roof[1]
const PANTS = W.roof[2]
const SKIN = W.ground[0]
const STEEL = WT.steel
const DARK = 0x2a2420

/** 铃闪衰减（秒）。 */
const RING_S = 0.4
/** 木头人转身跟随（1/s）。 */
const TURN_K = 26
const STUMP_H = 0.55
/** 木头人放大（站 20 m 外的起跑线也看得清正脸 / 后背）。 */
const MAN_S = 1.5
/** 铃架横梁高（压在木头人腰下，不挡脸和金星章）。 */
const BEAM_Y = 2.0
const POST_B = 0.85
const BALE_B = FREEZE.half + 0.5

export type FreezeLamp = 'idle' | 'go' | 'stop'

export interface FreezeView {
  readonly group: THREE.Group
  readonly triangles: number
  readonly obstacles: MldObstacle[]
  /** 每帧：木头人朝向（0 背身 … 1 盯着）与阶段（null = 没开局）。 */
  step(dt: number, facing: number, phase: FreezePhase | null): void
  /** 有人敲到铃。 */
  ring(): void
  clear(): void
  probe(): { facing: number; lamp: FreezeLamp; ring: number }
  dispose(): void
}

function vertsOf(draw: (k: Kit) => void): number {
  const b = new Bucket()
  draw(new Kit(b))
  const g = b.build()!
  const n = g.attributes.position.count
  g.dispose()
  return n
}

/** 木头人（局部 +z 为脸，脚底 y = 0）。 */
function cowboy(k: Kit, seg: number): void {
  for (const sx of [-1, 1]) {
    k.block(DARK, 0.2, 0.18, 0.32, sx * 0.13, 0, 0.03)
    k.block(PANTS, 0.2, 0.72, 0.22, sx * 0.13, 0.18, 0)
    // 胳膊垂在身侧，手是木色
    k.block(SHIRT, 0.14, 0.58, 0.16, sx * 0.33, 0.96, 0)
    k.block(SKIN, 0.13, 0.13, 0.13, sx * 0.33, 0.84, 0)
    // 马甲前片
    k.block(VEST, 0.17, 0.56, 0.03, sx * 0.165, 0.98, 0.14)
  }
  k.block(DARK, 0.52, 0.08, 0.3, 0, 0.88, 0)
  k.block(GOLD, 0.1, 0.07, 0.02, 0, 0.885, 0.15)
  k.block(SHIRT, 0.5, 0.62, 0.28, 0, 0.94, 0)
  k.block(VEST, 0.52, 0.56, 0.03, 0, 0.98, -0.155)
  // 金星章（五边形片）
  k.cyl(GOLD, 0.065, 0.065, 0.02, 5, -0.165, 1.36, 0.155, 0, Math.PI / 2)
  // 脖子 + 红领巾（前面垂一角）
  k.block(SKIN, 0.14, 0.08, 0.14, 0, 1.56, 0)
  k.block(RED, 0.36, 0.1, 0.3, 0, 1.52, 0)
  k.box(RED, 0.15, 0.15, 0.03, 0, 1.5, 0.15, 0, 0, Math.PI / 4)
  // 木头脑袋：画上去的眼睛、八字胡、嘴
  k.block(SKIN, 0.34, 0.36, 0.32, 0, 1.62, 0)
  for (const sx of [-1, 1]) {
    k.box(DARK, 0.06, 0.07, 0.02, sx * 0.08, 1.83, 0.165)
    k.box(DARK, 0.09, 0.04, 0.03, sx * 0.055, 1.735, 0.17, 0, 0, sx * 0.25)
  }
  k.box(WOOD, 0.05, 0.08, 0.05, 0, 1.775, 0.18)
  k.box(RUST, 0.1, 0.025, 0.02, 0, 1.69, 0.165)
  // 后脑勺一片深色头发，背身也认得出是后背
  k.block(DARK, 0.35, 0.2, 0.03, 0, 1.68, -0.165)
  // 牛仔帽：宽檐 + 帽箍 + 帽冠
  k.cyl(WOOD, 0.44, 0.42, 0.035, seg, 0, 1.95, 0)
  k.cyl(DARK, 0.205, 0.2, 0.05, seg, 0, 1.985, 0)
  k.cyl(WOOD, 0.2, 0.16, 0.24, seg, 0, 2.035, 0)
}

export function createFreezeView(toon: ToonSet, tier: MldTier, s: FreezeSite): FreezeView {
  const mobile = tier === 'mobile'
  const seg = mobile ? 8 : 14
  const group = new THREE.Group()
  group.name = 'game:freeze'
  const [ux, uz] = s.u
  const along = Math.atan2(ux, uz)
  const g0 = groundHeight(s.c[0], s.c[1])
  /** 跑道系落地高度（相对场心）。 */
  const gy = (a: number, b: number) => {
    const p = laneAt(s, a, b)
    return groundHeight(p.x, p.z) - g0
  }
  const sb = new Bucket()
  // 跑道系：局部 x = b（横），局部 z = a（往铃）
  const lk = new Kit(sb).at(s.c[0], g0, s.c[1], along)

  // ── 起跑米线 + 两根小旗桩 ──
  lk.block(CREAM, FREEZE.half * 2, 0.02, 0.24, 0, gy(0, 0) + 0.012, 0)
  for (const sb_ of [-1, 1]) {
    const b = sb_ * (FREEZE.half + 0.35)
    lk.cyl(WOOD, 0.055, 0.045, 1.0, 6, b, gy(0, b), 0)
    lk.box(RED, 0.02, 0.2, 0.3, b, gy(0, b) + 0.86, 0.16)
  }
  // ── 两侧草垛（捆两道麻绳） ──
  for (const a of [6, 12]) {
    for (const sb_ of [-1, 1]) {
      const b = sb_ * BALE_B
      const y = gy(a, b)
      lk.block(GOLD, 0.6, 0.55, 1.0, b, y, a)
      for (const da of [-0.26, 0.26]) lk.block(RUST, 0.62, 0.565, 0.05, b, y - 0.005, a + da)
    }
  }
  // ── 终点红线 ──
  lk.block(RED, FREEZE.half * 2, 0.02, 0.24, 0, gy(FREEZE.len, 0) + 0.012, FREEZE.len)
  // ── 铃架 ──
  const A = FREEZE.len + FREEZE.bellD
  const ya = gy(A, 0)
  for (const sb_ of [-1, 1]) {
    lk.cyl(WOOD, 0.07, 0.06, BEAM_Y + 0.1, 6, sb_ * POST_B, gy(A, sb_ * POST_B), A)
    lk.box(DARK, 0.3, 0.04, 0.3, sb_ * POST_B, ya + BEAM_Y + 0.46, A)
  }
  lk.box(WOOD, POST_B * 2 + 0.3, 0.1, 0.1, 0, ya + BEAM_Y, A)
  // 吊绳 + 敲棒
  lk.box(DARK, 0.015, 0.14, 0.015, 0, ya + BEAM_Y - 0.12, A)
  lk.box(DARK, 0.015, 0.14, 0.015, 0.36, ya + BEAM_Y - 0.12, A)
  lk.box(STEEL, 0.025, 0.36, 0.025, 0.36, ya + BEAM_Y - 0.37, A)
  // ── 木头人脚下树桩 ──
  const AC = FREEZE.len + CALLER_D
  const yc = gy(AC, 0)
  lk.cyl(WOOD, 0.55, 0.5, STUMP_H, seg, 0, yc, AC)
  lk.cyl(CREAM, 0.47, 0.47, 0.012, seg, 0, yc + STUMP_H, AC)

  // ── 会变色的件最后加：两盏柱头灯，再铁三角铃 ──
  const lamp = (k: Kit) => k.box(CREAM, 0.24, 0.32, 0.24, 0, 0, 0)
  const TRI = 0.42
  const TH = (TRI * Math.sqrt(3)) / 2
  const bell = (k: Kit) => {
    k.box(STEEL, TRI, 0.035, 0.035, 0, -TH, 0)
    k.box(STEEL, TRI, 0.035, 0.035, -TRI / 4, -TH / 2, 0, 0, 0, Math.PI / 3)
    k.box(STEEL, TRI, 0.035, 0.035, TRI / 4, -TH / 2, 0, 0, 0, -Math.PI / 3)
  }
  const lampV = vertsOf(lamp)
  const bellV = vertsOf(bell)
  for (const sb_ of [-1, 1]) lamp(lk.at(sb_ * POST_B, ya + BEAM_Y + 0.28, A))
  bell(lk.at(0, ya + BEAM_Y - 0.19, A))

  const geo = sb.build()!
  const mesh = new THREE.Mesh(geo, toon.slot('toon', geo))
  mesh.name = 'freeze:lane'
  mesh.castShadow = false
  mesh.receiveShadow = false
  group.add(mesh)

  // ── 木头人（单独网格，绕 y 转） ──
  const cb = new Bucket()
  cowboy(new Kit(cb).at(0, 0, 0, 0, 0, 0, MAN_S), seg)
  const cgeo = cb.build()!
  const man = new THREE.Mesh(cgeo, toon.slot('toon', cgeo))
  man.name = 'freeze:caller'
  man.castShadow = false
  man.receiveShadow = false
  const ca = laneAt(s, AC, 0)
  man.position.set(ca.x, g0 + yc + STUMP_H, ca.z)
  /** 脸朝起跑线。 */
  const faceIn = Math.atan2(-ux, -uz)
  man.rotation.y = faceIn
  group.add(man)
  const triangles = triangleCount(mesh) + triangleCount(man)

  const col = geo.attributes.color as THREE.BufferAttribute
  const bell0 = col.count - bellV
  const lamp0 = bell0 - lampV * 2
  const paint = (i0: number, n: number, c: THREE.Color) => {
    for (let i = i0; i < i0 + n; i++) col.setXYZ(i, c.r, c.g, c.b)
    col.needsUpdate = true
  }
  const cLamp: Record<FreezeLamp, THREE.Color> = {
    idle: new THREE.Color(W.nightWarm),
    go: new THREE.Color(W.foliage[0]).multiplyScalar(3),
    stop: new THREE.Color(WT.totem[1]).multiplyScalar(1.6),
  }
  const cSteel = new THREE.Color(STEEL)
  const cBurst = new THREE.Color(GOLD).multiplyScalar(2.2)
  const tmp = new THREE.Color()
  let lampNow: FreezeLamp | '' = ''
  let ringK = -1
  let flash = 0
  let shown = 1
  const setLamp = (l: FreezeLamp) => {
    if (l === lampNow) return
    lampNow = l
    paint(lamp0, lampV * 2, cLamp[l])
  }
  setLamp('idle')
  paint(bell0, bellV, cSteel)

  const p0 = laneAt(s, 0, -(FREEZE.half + 0.35))
  const p1 = laneAt(s, 0, FREEZE.half + 0.35)
  const posts = [-1, 1].map(sb_ => laneAt(s, A, sb_ * POST_B))
  const bales = [6, 12].flatMap(a => [-1, 1].map(sb_ => laneAt(s, a, sb_ * BALE_B)))

  return {
    group,
    triangles,
    obstacles: [
      ...posts.map((p, i) => ({ kind: 'circle', x: p.x, z: p.z, r: 0.14, label: `freeze-bell-${i}` }) as MldObstacle),
      { kind: 'circle', x: ca.x, z: ca.z, r: 0.6, label: 'freeze-caller' },
      { kind: 'circle', x: p0.x, z: p0.z, r: 0.08, label: 'freeze-flag-0' },
      { kind: 'circle', x: p1.x, z: p1.z, r: 0.08, label: 'freeze-flag-1' },
      ...bales.map((p, i) => ({ kind: 'box', x: p.x, z: p.z, hw: 0.3, hd: 0.5, rot: along, label: `freeze-bale-${i}` }) as MldObstacle),
    ],
    step(dt, facing, phase) {
      shown += (facing - shown) * (1 - Math.exp(-dt * TURN_K))
      man.rotation.y = faceIn + Math.PI * (1 - shown)
      setLamp(phase === null || phase === 'ready' || phase === 'done' ? 'idle' : phase === 'go' ? 'go' : 'stop')
      flash = Math.max(0, flash - dt / RING_S)
      const k = Math.round(flash * 20)
      if (k !== ringK) {
        ringK = k
        paint(bell0, bellV, tmp.copy(cSteel).lerp(cBurst, k / 20))
      }
    },
    ring() {
      flash = 1
    },
    clear() {
      flash = 0
      ringK = -1
      shown = 1
      man.rotation.y = faceIn
      setLamp('idle')
      paint(bell0, bellV, cSteel)
    },
    probe: () => ({ facing: Math.round(shown * 100) / 100, lamp: lampNow || 'idle', ring: Math.round(flash * 100) / 100 }),
    dispose() {
      geo.dispose()
      cgeo.dispose()
    },
  }
}
