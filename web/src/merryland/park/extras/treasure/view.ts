/**
 * IDOK-644 V1 海盗寻宝场景（L1 · THREE）：骷髅岩南脚的沙地。
 *
 * - 静态 1 网格（ctx.toon 共享材质）：铺沙、椰树、骷髅旗杆、倒扣破舢板、半埋铁锚、沙地边的乱石、告示牌 + 卷轴桶。
 * - 动态 1 网格（batch.ts 合批）：13 个沙堆（挖时塌下去）、挖开后的坑、宝箱（升起、开盖、金币）、螃蟹、扬沙、
 *   挖宝铲（V2：谁在挖谁手边一把，2–3 下铲进去 / 端起 / 甩沙，挖完收起；只改矩阵，人物模型不动）。
 * - 双档都是 2 DC；桌面约 4.6k △，移动约 3.1k △。超出显示半径整组隐藏（index.ts）。
 */
import * as THREE from 'three'
import type { MldObstacle } from '../../../contract.ts'
import type { MldTier } from '../../core/types.ts'
import { Bucket, Kit, T, triangleCount } from '../../../kit.ts'
import type { ToonSet } from '../../style/toon.ts'
import { groundHeight } from '../../terrain.ts'
import { DynBatch, type DynPiece } from './batch.ts'
import { HUNT, HUNT_ROOM, type MoundRt } from './rules.ts'
import { BLADE_Y, BLADE_Z, SHOVEL_TIP, STOW_S, freeSlot, shovelDig, shovelStow, tossed, type ShovelPose } from './shovel.ts'
import { ANCHOR, BOARD, BOAT, FIELD, FLAG, MOUNDS, PALM } from './sites.ts'

const SAND = 0xe2c48c
const SAND2 = 0xcfa96c
const SAND_DK = 0x8a6a42
const WOOD = 0x7a5232
const WOOD2 = 0x5a3a22
const WOOD_DK = 0x3c2617
const IRON = 0x3b3d40
const RUST = 0x7c4a2c
const LEAF = 0x4c8a3a
const LEAF2 = 0x3a6e2e
const TRUNK = 0x8c6a44
const CREAM = 0xf0e0b8
const RED = 0xa8322a
const GOLD = 0xe2b23c
const GOLD2 = 0xf2d26a
const INK = 0x2a231e
const STONE = 0x8e8a80
const CRAB = 0xd5532e
const STEEL = 0x7b7d78

/** 正在挖的人（园区局部脚底、身体朝向 heading 系），t = 挖了几秒、dur = 一堆要几秒。 */
export interface Digger {
  readonly id: string
  readonly x: number
  readonly z: number
  readonly face: number
  readonly t: number
  readonly dur: number
}

/** 人此刻在哪（收铲时跟着人走）。 */
export type WhereFn = (id: string) => readonly [number, number, number] | null

/**
 * 握铲（V2 收尾二）：铲子摆好后交给持铲人的手——m = 铲子世界矩阵（局部 +y 朝把、原点 = 下手握点），可就地挪；
 * handleY = 顶上横把（局部 y）；w = 0..1 拔铲 / 收铲权重；pose = 本帧铲子姿态（弯腰下蹲用）；返回 true = 动过 m。
 */
export type GripFn = (id: string, m: THREE.Matrix4, handleY: number, w: number, pose: ShovelPose) => boolean | void

export interface TreasureView {
  readonly group: THREE.Group
  readonly obstacles: readonly MldObstacle[]
  readonly triangles: number
  /** 新一局：沙堆复原、宝箱 / 螃蟹收起。 */
  clear(): void
  /** 沙堆 i 被挖开时谁在旁边（宝箱正面朝他）。 */
  face(i: number, fromX: number, fromZ: number): void
  /** diggers：此刻在挖的人（本机排最前，铲子槽不够时先给本机）；where：收铲时人在哪；grip：持铲人的手握住铲子。 */
  step(dt: number, mounds: readonly MoundRt[] | null, diggers?: readonly Digger[], where?: WhereFn, grip?: GripFn): void
  /** crowd.step 之后（插件 postCrowd）：对场上每把铲子从握前矩阵重来一遍 grip（NPC 的手这时才摆定）；有动过就重写实例并 flush。没铲子 / 组隐藏时零开销。 */
  regrip(grip: GripFn): void
  /** 探针：铲子槽占用（id@挖了几秒 / stow）。 */
  spades(): string[]
  /** 探针：活着的沙粒位置（组局部，扁平 x,y,z…）。 */
  grains(): number[]
  dispose(): void
}

const gy = (x: number, z: number) => groundHeight(x, z)
const ease = (k: number) => 1 - (1 - Math.min(1, Math.max(0, k))) ** 3

/** 铺沙：不规则多边形扇面，每个顶点贴地 +3 cm。 */
function sandGeo(seg: number): THREE.BufferGeometry {
  const [cx, cz] = FIELD.at
  const pos: number[] = []
  const ring: [number, number][] = []
  for (let i = 0; i < seg; i++) {
    const a = (i / seg) * Math.PI * 2
    const r = FIELD.r * (0.9 + 0.1 * Math.sin(i * 2.7) + 0.05 * Math.cos(i * 5.1))
    ring.push([cx + Math.sin(a) * r, cz + Math.cos(a) * r])
  }
  const y0 = gy(cx, cz) + 0.035
  for (let i = 0; i < seg; i++) {
    const a = ring[i]!
    const b = ring[(i + 1) % seg]!
    pos.push(cx, y0, cz, a[0], gy(a[0], a[1]) + 0.03, a[1], b[0], gy(b[0], b[1]) + 0.03, b[1])
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.computeVertexNormals()
  return g
}

function palm(k: Kit, mobile: boolean): void {
  const seg = mobile ? 5 : 6
  let x = 0
  let y = 0
  const n = mobile ? 3 : 4
  for (let i = 0; i < n; i++) {
    const lean = 0.08 + i * 0.05
    k.cyl(i % 2 ? TRUNK : SAND_DK, 0.2 - i * 0.025, 0.17 - i * 0.025, 1.25, seg, x, y, 0, 0, 0, -lean)
    x += Math.sin(lean) * 1.25
    y += Math.cos(lean) * 1.2
  }
  const leaves = mobile ? 5 : 7
  for (let i = 0; i < leaves; i++) {
    const a = (i / leaves) * Math.PI * 2
    k.box(i % 2 ? LEAF : LEAF2, 0.5, 0.06, 2.1, x + Math.sin(a) * 0.9, y - 0.25, Math.cos(a) * 0.9, a, 0.42, 0)
  }
  for (let i = 0; i < 3; i++) k.ball(WOOD2, 0.13, x + Math.sin(i * 2.1) * 0.22, y - 0.18, Math.cos(i * 2.1) * 0.22, 5, 4)
}

function flag(k: Kit): void {
  k.cyl(WOOD_DK, 0.08, 0.06, 3.4, 5, 0, 0, 0)
  k.box(INK, 0.04, 0.8, 1.15, 0, 2.9, 0.6)
  // 白骷髅：脑壳 + 两眼 + 交叉骨
  k.box(CREAM, 0.05, 0.26, 0.3, 0.005, 3.0, 0.55)
  k.box(INK, 0.06, 0.07, 0.07, 0.005, 3.02, 0.49)
  k.box(INK, 0.06, 0.07, 0.07, 0.005, 3.02, 0.61)
  k.box(CREAM, 0.05, 0.06, 0.55, 0.005, 2.72, 0.55, 0, 0.6)
  k.box(CREAM, 0.05, 0.06, 0.55, 0.005, 2.72, 0.55, 0, -0.6)
  // 桩脚压沙
  k.cone(SAND2, 0.5, 0.25, 6)
}

function boat(k: Kit): void {
  // 倒扣：船底朝天，一头埋进沙里。
  k.box(WOOD, BOAT.hw * 2, 0.12, BOAT.hd * 1.6, 0, 0.55, 0, 0, 0, 0.08)
  k.box(WOOD2, BOAT.hw * 2, 0.5, 0.1, 0, 0.3, BOAT.hd * 0.82, 0, 0.2)
  k.box(WOOD2, BOAT.hw * 2, 0.5, 0.1, 0, 0.3, -BOAT.hd * 0.82, 0, -0.2)
  k.box(WOOD_DK, 0.1, 0.12, BOAT.hd * 1.7, BOAT.hw * 0.4, 0.63, 0)
  k.box(WOOD_DK, 0.1, 0.12, BOAT.hd * 1.7, -BOAT.hw * 0.4, 0.6, 0)
  k.box(WOOD, 0.12, 0.06, 1.3, BOAT.hw + 0.3, 0.06, 0.3, 0.5)
  k.cone(SAND2, 0.7, 0.32, 6, -BOAT.hw + 0.2, 0, 0, 0, 1, 1.3)
}

function anchor(k: Kit): void {
  k.box(IRON, 0.14, 1.5, 0.14, 0, 0.55, 0, 0, 0, 0.35)
  k.box(IRON, 0.12, 0.12, 0.8, -0.27, 1.25, 0, 0, 0, 0.35)
  k.box(RUST, 0.1, 0.32, 0.1, -0.36, 1.48, 0)
  k.box(IRON, 0.12, 0.14, 0.9, 0.25, -0.05, 0, Math.PI / 2, 0, 0.35)
  k.box(IRON, 0.12, 0.4, 0.14, 0.62, 0.12, 0, 0, 0, -0.7)
  k.cone(SAND2, 0.65, 0.22, 6)
}

function board(k: Kit, mobile: boolean): void {
  k.block(WOOD_DK, 0.14, 2.2, 0.14, -0.85, 0, 0)
  k.block(WOOD_DK, 0.14, 2.2, 0.14, 0.85, 0, 0)
  k.box(WOOD, 2.0, 1.05, 0.08, 0, 1.45, 0)
  k.box(WOOD_DK, 2.2, 0.12, 0.2, 0, 2.05, 0)
  // 告示：一张大羊皮纸 + 朱砂 X + 两张小纸
  k.box(CREAM, 0.95, 0.75, 0.02, -0.35, 1.45, 0.05)
  k.box(RED, 0.5, 0.07, 0.022, -0.35, 1.45, 0.06, 0, 0, 0.75)
  k.box(RED, 0.5, 0.07, 0.022, -0.35, 1.45, 0.06, 0, 0, -0.75)
  k.box(CREAM, 0.45, 0.32, 0.02, 0.5, 1.65, 0.05, 0, 0, 0.06)
  k.box(SAND2, 0.45, 0.3, 0.02, 0.5, 1.22, 0.05, 0, 0, -0.05)
  // 卷轴桶：立在牌前右手边，插满卷轴
  k.cyl(WOOD2, 0.3, 0.33, 0.7, mobile ? 6 : 8, 1.25, 0, 0.55)
  k.cyl(IRON, 0.335, 0.335, 0.06, mobile ? 6 : 8, 1.25, 0.12, 0.55, 0, 0, 0, true)
  k.cyl(IRON, 0.31, 0.31, 0.06, mobile ? 6 : 8, 1.25, 0.6, 0.55, 0, 0, 0, true)
  for (let i = 0; i < 4; i++) {
    const a = i * 1.6
    k.cyl(CREAM, 0.05, 0.05, 0.55, 5, 1.25 + Math.sin(a) * 0.14, 0.45, 0.55 + Math.cos(a) * 0.14, 0, 0.15 * Math.cos(a), 0.15 * Math.sin(a))
    k.box(RED, 0.11, 0.03, 0.11, 1.25 + Math.sin(a) * 0.14 - 0.15 * Math.sin(a) * 0.2, 0.98, 0.55 + Math.cos(a) * 0.14)
  }
}

/** 宝箱身（局部系：底面中心，正面 +z）。 */
function chestBody(k: Kit, mobile: boolean, fake: boolean): void {
  const c = fake ? WOOD2 : WOOD
  k.block(c, 0.62, 0.36, 0.42, 0, 0, 0)
  k.block(fake ? RUST : IRON, 0.64, 0.05, 0.44, 0, 0.05, 0)
  k.block(fake ? RUST : IRON, 0.07, 0.37, 0.44, -0.22, 0, 0)
  k.block(fake ? RUST : IRON, 0.07, 0.37, 0.44, 0.22, 0, 0)
  if (!fake) {
    // 箱里冒尖的金币
    const n = mobile ? 3 : 5
    for (let i = 0; i < n; i++) k.cyl(i % 2 ? GOLD : GOLD2, 0.07, 0.07, 0.025, 6, -0.18 + i * (0.36 / Math.max(1, n - 1)), 0.33 + (i % 2) * 0.03, -0.04 + (i % 3) * 0.04, 0, 0.3 * (i % 2), 0.2)
    k.ball(GOLD, 0.2, 0, 0.32, 0, mobile ? 5 : 6, 3, 0.35, 1.2, 0.85)
  }
}

/** 箱盖（局部系：铰链在后沿上，盖朝 +z 伸出）。 */
function chestLid(k: Kit, fake: boolean): void {
  k.box(fake ? WOOD2 : WOOD, 0.62, 0.14, 0.42, 0, 0.07, 0.21)
  k.box(fake ? RUST : IRON, 0.07, 0.15, 0.43, -0.22, 0.07, 0.21)
  k.box(fake ? RUST : IRON, 0.07, 0.15, 0.43, 0.22, 0.07, 0.21)
  k.box(GOLD, 0.1, 0.12, 0.04, 0, 0.0, 0.43)
}

/** 挖宝铲（局部系：下手握点在原点，杆朝 +y，铲尖在 −y SHOVEL_TIP）。桌面 68 △ / 移动 36 △。 */
function spade(k: Kit, mobile: boolean): void {
  if (mobile) {
    k.box(WOOD, 0.04, 0.68, 0.04, 0, -0.14, 0)
    k.box(WOOD_DK, 0.12, 0.04, 0.045, 0, 0.23, 0)
    k.box(STEEL, 0.19, 0.3, 0.022, 0, -SHOVEL_TIP + 0.15, 0.01)
    return
  }
  k.cyl(WOOD, 0.022, 0.02, 0.63, 5, 0, -0.45, 0, 0, 0, 0, true)
  k.box(WOOD_DK, 0.032, 0.08, 0.032, 0, 0.21, 0)
  k.box(WOOD_DK, 0.12, 0.034, 0.038, 0, 0.255, 0)
  k.cyl(IRON, 0.03, 0.025, 0.09, 5, 0, -0.53, 0, 0, 0, 0, true)
  k.box(STEEL, 0.19, 0.2, 0.018, 0, -0.6, 0.012)
  // 铲尖：转 45° 的方片，下半截从铲面底下露出个尖
  k.box(STEEL, 0.134, 0.134, 0.018, 0, -0.7, 0.012, 0, 0, Math.PI / 4)
}

function crab(k: Kit): void {
  k.ball(CRAB, 0.14, 0, 0.1, 0, 6, 4, 0.55, 1.25, 1)
  for (const s of [-1, 1]) {
    k.box(CRAB, 0.08, 0.06, 0.1, s * 0.2, 0.12, 0.13, s * 0.4)
    k.box(RED, 0.1, 0.07, 0.07, s * 0.24, 0.13, 0.2)
    for (let i = 0; i < 3; i++) k.box(RED, 0.16, 0.025, 0.025, s * 0.17, 0.04, -0.06 + i * 0.06, 0, 0, s * 0.5)
    k.box(INK, 0.03, 0.08, 0.03, s * 0.05, 0.2, 0.1)
  }
}

interface Chest {
  readonly body: DynPiece
  readonly lid: DynPiece
}

interface Grain {
  p: DynPiece
  pos: THREE.Vector3
  v: THREE.Vector3
  life: number
  /** 刚甩出、本帧未积分（留给 postCrowd regrip 修正）。 */
  fresh: boolean
  /** 谁甩的（铲槽）；环形复用被别人覆盖时 regrip 不再挪它。 */
  by: object | null
}

export function createTreasureView(toon: ToonSet, tier: MldTier): TreasureView {
  const mobile = tier === 'mobile'
  const group = new THREE.Group()
  group.name = 'extra:treasure'
  const obstacles: MldObstacle[] = []

  // ── 静态 ──
  const sb = new Bucket()
  const k0 = new Kit(sb)
  k0.geo(SAND, sandGeo(mobile ? 12 : 18))
  palm(k0.at(PALM.at[0], gy(...PALM.at), PALM.at[1], 0.4), mobile)
  flag(k0.at(FLAG.at[0], gy(...FLAG.at), FLAG.at[1], 0.3))
  boat(k0.at(BOAT.at[0], gy(...BOAT.at), BOAT.at[1], BOAT.yaw))
  anchor(k0.at(ANCHOR.at[0], gy(...ANCHOR.at), ANCHOR.at[1], -0.6))
  board(k0.at(BOARD.at[0], gy(...BOARD.at), BOARD.at[1], BOARD.yaw), mobile)
  // 沙地边的乱石（压边）
  const stones = mobile ? 6 : 10
  for (let i = 0; i < stones; i++) {
    const a = 0.4 + (i / stones) * Math.PI * 2
    const r = FIELD.r * (0.95 + 0.08 * Math.sin(i * 3.3))
    const x = FIELD.at[0] + Math.sin(a) * r
    const z = FIELD.at[1] + Math.cos(a) * r
    if (Math.hypot(x - BOARD.at[0], z - BOARD.at[1]) < 2.5 || z < 9) continue
    k0.ball(i % 2 ? STONE : SAND_DK, 0.28 + 0.1 * Math.abs(Math.sin(i * 1.7)), x, gy(x, z) + 0.06, z, 5, 3, 0.6)
  }
  const sg = sb.build()!
  const stat = new THREE.Mesh(sg, toon.slot('toon', sg))
  stat.name = 'treasure:static'
  stat.matrixAutoUpdate = false
  group.add(stat)
  obstacles.push(
    { kind: 'circle', x: PALM.at[0], z: PALM.at[1], r: PALM.r, label: 'treasure:palm' },
    { kind: 'circle', x: FLAG.at[0], z: FLAG.at[1], r: FLAG.r, label: 'treasure:flag' },
    { kind: 'box', x: BOAT.at[0], z: BOAT.at[1], hw: BOAT.hw, hd: BOAT.hd, rot: BOAT.yaw, label: 'treasure:boat' },
    { kind: 'circle', x: ANCHOR.at[0], z: ANCHOR.at[1], r: ANCHOR.r, label: 'treasure:anchor' },
    { kind: 'box', x: BOARD.at[0], z: BOARD.at[1], hw: 0.25, hd: 1.15, rot: 0, label: 'treasure:board' },
    { kind: 'circle', x: BOARD.at[0] + 0.55, z: BOARD.at[1] - 1.25, r: 0.38, label: 'treasure:scrolls' },
  )

  // ── 动态 ──
  const batch = new DynBatch()
  const seg = mobile ? 5 : 7
  const moundP = MOUNDS.map((_, i) =>
    batch.draw(k => {
      k.cone(i % 2 ? SAND : SAND2, 0.72, 0.36, seg, 0, 0, 0, i * 0.7, 1, 0.85)
      k.ball(SAND2, 0.22, 0.28, 0.12, -0.12, 5, 3, 0.6)
    }),
  )
  const holeGeo = new THREE.CircleGeometry(0.5, mobile ? 6 : 8)
  const holeP = MOUNDS.map(() =>
    batch.draw(k => {
      k.geo(SAND_DK, holeGeo, 0, 0.045, 0, 0, -Math.PI / 2, 0, 1, false)
      const rim = mobile ? 3 : 5
      for (let j = 0; j < rim; j++) {
        const a = (j / rim) * Math.PI * 2
        k.box(SAND2, 0.32, 0.12, 0.2, Math.sin(a) * 0.62, 0.05, Math.cos(a) * 0.62, a)
      }
    }),
  )
  holeGeo.dispose()
  /** 真宝箱槽（挖开时领一个，坑填平时还；不够就收回开得最久的那只）+ 一只假宝箱。 */
  const SLOTS = mobile ? 4 : 6
  const chests: Chest[] = Array.from({ length: SLOTS }, () => ({
    body: batch.draw(k => chestBody(k, mobile, false)),
    lid: batch.draw(k => chestLid(k, false)),
  }))
  const fakeC: Chest = { body: batch.draw(k => chestBody(k, mobile, true)), lid: batch.draw(k => chestLid(k, true)) }
  const owner: number[] = chests.map(() => -1)
  const slotOf = new Map<number, number>()
  let crabAt = -1
  const crabP = batch.draw(crab)
  const grains: Grain[] = Array.from({ length: mobile ? 6 : 10 }, (_, i) => ({
    p: batch.draw(k => k.box(i % 2 ? SAND : SAND2, 0.09, 0.07, 0.09)),
    pos: new THREE.Vector3(),
    v: new THREE.Vector3(),
    life: 0,
    fresh: false,
    by: null,
  }))
  let grainNext = 0
  /** 铲子槽：双档都 = 满房人数（HUNT_ROOM.max = 6，每人一把；移动档单把 36 △，6 把 216 △，整组不在场时随组隐藏）。 */
  const spades = Array.from({ length: HUNT_ROOM.max }, () => ({
    p: batch.draw(k => spade(k, mobile)),
    id: null as string | null,
    t: 0,
    dur: 1,
    /** 收铲进度（秒）；−1 = 还在挖。 */
    stow: -1,
    x: 0,
    z: 0,
    face: 0,
    seen: false,
    /** 握之前的组局部矩阵（postCrowd 重握用）。 */
    base: new THREE.Matrix4(),
    pose: null as ShovelPose | null,
    shown: false,
    tossA: -1,
    tossB: -1,
  }))
  const dyn = batch.build(g => toon.slot('toon', g), 'treasure:dynamic')
  group.add(dyn)

  const faces = MOUNDS.map(() => 0)
  const last: string[] = MOUNDS.map(() => '')
  const m4 = new THREE.Matrix4()
  const m5 = new THREE.Matrix4()
  const mw = new THREE.Matrix4()
  const mInv = new THREE.Matrix4()
  /** 顶上横把（铲子局部 y），见 spade()。 */
  const handleY = mobile ? 0.23 : 0.255
  let gripFn: GripFn | undefined
  const blade = new THREE.Vector3()
  const blade0 = new THREE.Vector3()
  const gm = new THREE.Matrix4()
  const ge = new THREE.Euler()
  const gq = new THREE.Quaternion()
  const one = new THREE.Vector3(1, 1, 1)
  let clock = 0

  const setGrain = (g: Grain) => {
    ge.set(g.life * 5, g.life * 9, 0, 'YXZ')
    gq.setFromEuler(ge)
    gm.compose(g.pos, gq, one)
    g.p.set(gm)
  }

  const hideChest = (c: Chest) => {
    c.body.hide()
    c.lid.hide()
  }
  const hideAll = () => {
    for (const c of chests) hideChest(c)
    hideChest(fakeC)
    owner.fill(-1)
    slotOf.clear()
    crabAt = -1
    crabP.hide()
    for (const sp of spades) {
      sp.id = null
      sp.stow = -1
      sp.shown = false
      sp.pose = null
      sp.tossA = -1
      sp.tossB = -1
      sp.p.hide()
    }
    for (const g of grains) {
      g.life = 0
      g.fresh = false
      g.by = null
      g.p.hide()
    }
  }
  const sandAll = () => {
    MOUNDS.forEach((m, i) => {
      moundP[i]!.set(T(m.at[0], gy(...m.at), m.at[1]))
      holeP[i]!.hide()
      last[i] = 'sand'
    })
  }
  sandAll()
  hideAll()

  const spray = (x: number, y: number, z: number) => {
    const g = grains[grainNext]!
    grainNext = (grainNext + 1) % grains.length
    const a = Math.random() * Math.PI * 2 // rng:visual
    g.pos.set(x + Math.sin(a) * 0.3, y + 0.25, z + Math.cos(a) * 0.3)
    g.v.set(Math.sin(a) * 1.4, 2.6 + Math.random() * 1.2, Math.cos(a) * 1.4) // rng:visual
    g.life = 0.7
    g.fresh = false
    g.by = null
  }

  /** 铲子摆到人手边：人脚底 → 握点（往前 / 往右 / 高）→ 甩、倒、翻；s 缩放（拔出 / 收起）。 */
  const placeSpade = (sp: (typeof spades)[number], q: ShovelPose) => {
    if (q.s <= 0.01) {
      sp.shown = false
      sp.pose = null
      sp.p.hide()
      return
    }
    m4.copy(T(sp.x, gy(sp.x, sp.z), sp.z, sp.face))
    m5.multiplyMatrices(m4, T(-q.right, q.up, q.fwd, -q.twist, -q.tilt, q.flick, q.s, q.s, q.s))
    sp.base.copy(m5)
    sp.pose = q
    sp.shown = true
    if (gripFn && sp.id !== null) {
      // 手握杆：换到世界系交给持铲人，挪完再换回本组局部
      mw.multiplyMatrices(dyn.matrixWorld, m5)
      gripFn(sp.id, mw, handleY, q.s, q)
      m5.multiplyMatrices(mInv, mw)
    }
    sp.p.set(m5)
  }

  /** 甩沙：从当帧铲面中心（m5）沿人→铲面水平方向连扬两粒，本帧不积分。 */
  const toss = (sp: (typeof spades)[number]) => {
    blade.set(0, BLADE_Y, BLADE_Z).applyMatrix4(m5)
    let dx = blade.x - sp.x
    let dz = blade.z - sp.z
    const len = Math.hypot(dx, dz)
    if (len < 1e-3) {
      const a = Math.random() * Math.PI * 2 // rng:visual
      dx = Math.sin(a)
      dz = Math.cos(a)
    } else {
      dx /= len
      dz /= len
    }
    for (let k = 0; k < 2; k++) {
      const idx = grainNext
      const g = grains[idx]!
      grainNext = (grainNext + 1) % grains.length
      const a = Math.random() * Math.PI * 2 // rng:visual
      g.pos.copy(blade)
      g.v.set(dx * 1.1 + Math.sin(a) * 0.5, 2.6 + Math.random() * 1.2, dz * 1.1 + Math.cos(a) * 0.5) // rng:visual
      g.life = 0.7
      g.fresh = true
      g.by = sp
      setGrain(g)
      if (k === 0) sp.tossA = idx
      else sp.tossB = idx
    }
  }

  /** 铲子：在挖的人领槽、按挖的秒数摆 2–3 下；人不挖了就收起（STOW_S 内缩没）再还槽。 */
  const stepSpades = (dt: number, diggers: readonly Digger[], where: WhereFn | undefined) => {
    for (const sp of spades) {
      sp.seen = false
      sp.tossA = -1
      sp.tossB = -1
    }
    for (const d of diggers) {
      let sp = spades.find(x => x.id === d.id)
      if (!sp) {
        // 先拿空槽，再拿正在收的；本机还没有就从 NPC 手里抢一把（槽数 = 满房人数，抢只在收铲未完时兜底）
        sp = freeSlot(spades, d.id)
        if (!sp) continue
        sp.id = d.id
        sp.t = 0
        sp.stow = -1
      }
      const t0 = sp.stow >= 0 ? d.t : sp.t
      sp.seen = true
      sp.stow = -1
      sp.x = d.x
      sp.z = d.z
      sp.face = d.face
      sp.dur = d.dur
      sp.t = d.t
      placeSpade(sp, shovelDig(d.t, d.dur))
      if (sp.shown && tossed(t0, d.t, d.dur)) toss(sp)
    }
    for (const sp of spades) {
      if (sp.id === null || sp.seen) continue
      sp.stow = sp.stow < 0 ? 0 : sp.stow + dt
      const w = where?.(sp.id)
      if (w) {
        sp.x = w[0]
        sp.z = w[1]
        sp.face = w[2]
      }
      if (sp.stow >= STOW_S) {
        sp.p.hide()
        sp.id = null
        sp.stow = -1
        sp.shown = false
        sp.pose = null
        continue
      }
      placeSpade(sp, shovelStow(sp.stow))
    }
  }

  /** 挖开后的宝箱 / 螃蟹：升起、开盖；坑快填平时沉回沙里。 */
  const drawChest = (c: Chest, m: MoundRt, fake: boolean) => {
    const [x, z] = m.at
    const y0 = gy(x, z)
    const ry = faces[m.i]!
    const rise = ease(m.t / 0.6)
    const sink = ease((m.t - (HUNT.refillS - 1.2)) / 1.1)
    const y = y0 - 0.42 + rise * 0.46 - sink * 0.5
    const open = ease((m.t - 0.55) / 0.45) * (1 - sink)
    m4.copy(T(x, y, z, ry))
    c.body.set(m4)
    m5.multiplyMatrices(m4, T(0, 0.36, -0.21, 0, -open * (fake ? 2.2 : 1.85)))
    c.lid.set(m5)
    if (!fake) return
    // 假宝箱：盖一开，螃蟹蹦出来横着跑，跑几米钻回沙里。
    const tc = m.t - 1.0
    if (tc < 0 || tc > 5.2) {
      crabP.hide()
      return
    }
    const dx = x - FIELD.at[0]
    const dz = z - FIELD.at[1]
    const dl = Math.hypot(dx, dz) || 1
    const ux = dx / dl
    const uz = dz / dl
    const jump = Math.min(1, tc / 0.45)
    const run = Math.max(0, Math.min(4.2, (tc - 0.45) * 1.5))
    const burrow = Math.max(0, tc - 4.0) / 1.2
    const cx = x + ux * (0.35 + run)
    const cz = z + uz * (0.35 + run)
    const hop = Math.sin(jump * Math.PI) * 0.55 + (jump < 1 ? 0.35 * (1 - jump) : 0)
    const wig = Math.sin(clock * 22) * 0.06
    const cy = gy(cx, cz) + hop - burrow * 0.3 + Math.abs(wig) * 0.3
    // 横着跑：身子正面（+z）垂直于跑向
    crabP.set(T(cx, cy, cz, Math.atan2(ux, uz) + Math.PI / 2 + wig))
  }

  return {
    group,
    obstacles,
    get triangles() {
      return triangleCount(group)
    },
    clear() {
      sandAll()
      hideAll()
    },
    face(i, fromX, fromZ) {
      const m = MOUNDS[i]
      if (m) faces[i] = Math.atan2(fromX - m.at[0], fromZ - m.at[1])
    },
    spades: () => spades.filter(s => s.id !== null).map(s => `${s.id}@${s.stow >= 0 ? `stow${s.stow.toFixed(2)}` : s.t.toFixed(2)}`),
    grains() {
      const out: number[] = []
      for (const g of grains) if (g.life > 0) out.push(g.pos.x, g.pos.y, g.pos.z)
      return out
    },
    step(dt, mounds, diggers, where, grip) {
      clock += dt
      gripFn = grip
      if (grip) {
        dyn.updateWorldMatrix(true, false)
        mInv.copy(dyn.matrixWorld).invert()
      }
      if (mounds) {
        for (const m of mounds) {
          const [x, z] = m.at
          const y0 = gy(x, z)
          if (m.state === 'sand') {
            if (last[m.i] !== 'sand') {
              moundP[m.i]!.set(T(x, y0, z))
              holeP[m.i]!.hide()
              last[m.i] = 'sand'
            }
          } else if (m.state === 'dig') {
            const k = Math.min(1, m.t / HUNT.digS)
            const jig = Math.sin(clock * 30) * 0.04 * (1 - k)
            moundP[m.i]!.set(T(x + jig, y0, z, 0, 0, 0, 1 + k * 0.25, 1 - k * 0.7, 1 + k * 0.25))
            last[m.i] = 'dig'
            if (Math.random() < dt * 9) spray(x, y0, z) // rng:visual
          } else {
            if (last[m.i] !== 'open') {
              moundP[m.i]!.hide()
              holeP[m.i]!.set(T(x, y0, z, faces[m.i]!))
              last[m.i] = 'open'
              for (let s = 0; s < 3; s++) spray(x, y0, z)
            }
          }
          const anim = m.t < 7 || m.t > HUNT.refillS - 1.3
          if (m.what === 'gold' && m.state === 'open') {
            let j = slotOf.get(m.i)
            let fresh = false
            if (j === undefined) {
              j = owner.indexOf(-1)
              if (j < 0) {
                j = 0
                for (let s = 1; s < owner.length; s++) if ((mounds[owner[s]!]?.t ?? 0) > (mounds[owner[j]!]?.t ?? 0)) j = s
                slotOf.delete(owner[j]!)
              }
              owner[j] = m.i
              slotOf.set(m.i, j)
              fresh = true
            }
            if (anim || fresh) drawChest(chests[j]!, m, false)
          } else {
            const j = slotOf.get(m.i)
            if (j !== undefined) {
              hideChest(chests[j]!)
              owner[j] = -1
              slotOf.delete(m.i)
            }
          }
          if (m.what === 'crab' && m.state === 'open') {
            crabAt = m.i
            if (anim) drawChest(fakeC, m, true)
          } else if (crabAt === m.i) {
            hideChest(fakeC)
            crabP.hide()
            crabAt = -1
          }
        }
      }
      // 先积分已有沙粒，再跑 stepSpades：刚甩出的本帧不减寿不积分，且 fresh 留到 postCrowd regrip
      for (const g of grains) {
        if (g.life <= 0) continue
        g.fresh = false
        g.life -= dt
        if (g.life <= 0) {
          g.p.hide()
          continue
        }
        g.v.y -= 9 * dt
        g.pos.addScaledVector(g.v, dt)
        setGrain(g)
      }
      stepSpades(dt, diggers ?? [], where)
      batch.flush()
    },
    regrip(grip) {
      if (!group.visible) return
      let has = false
      for (const sp of spades) {
        if (sp.shown && sp.id !== null && sp.pose) {
          has = true
          break
        }
      }
      if (!has) return
      dyn.updateWorldMatrix(true, false)
      mInv.copy(dyn.matrixWorld).invert()
      let any = false
      for (const sp of spades) {
        if (!sp.shown || sp.id === null || !sp.pose) continue
        mw.multiplyMatrices(dyn.matrixWorld, sp.base)
        if (grip(sp.id, mw, handleY, sp.pose.s, sp.pose) === true) {
          m5.multiplyMatrices(mInv, mw)
          sp.p.set(m5)
          if (sp.tossA >= 0 || sp.tossB >= 0) {
            blade.set(0, BLADE_Y, BLADE_Z).applyMatrix4(m5)
            blade0.set(0, BLADE_Y, BLADE_Z).applyMatrix4(sp.base)
            blade.sub(blade0)
            for (let k = 0; k < 2; k++) {
              const idx = k === 0 ? sp.tossA : sp.tossB
              if (idx < 0) continue
              const g = grains[idx]!
              if (!g.fresh || g.by !== sp || g.life <= 0) continue
              g.pos.add(blade)
              g.fresh = false
              g.by = null
              setGrain(g)
            }
            sp.tossA = -1
            sp.tossB = -1
          }
          any = true
        }
      }
      if (any) batch.flush()
    },
    dispose() {
      batch.dispose()
      stat.geometry.dispose()
      group.removeFromParent()
    },
  }
}
