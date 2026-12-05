/**
 * IDOK-644 V1 打竹鼠场景件（L2 · THREE）。
 *
 * 摊棚 + 洞板 1 网格（toon 槽）：后柜台 + 竹竿撑青白条纹篷 + 柜面三只竹鼠玩偶；摊前地上四块木洞板，每块 3×3 洞。
 *   谁站在哪个洞上，那圈洞沿就亮（自己金、别人粉）——改顶点色，不加网格。
 * 竹鼠 1 网格（InstancedMesh · toon 槽）：冒头升起、敲中压扁缩回；金竹鼠改实例色。
 * 色值只取 style/palette.ts（mantuoluo 色板，竹鼠毛色取 bridge 米黄）；不投影。2 DC（桌面 / 移动同）。
 */
import * as THREE from 'three'
import { Bucket, Kit, triangleCount } from '../../../../kit.ts'
import type { MldObstacle } from '../../../../contract.ts'
import { MLD_LAND_PALETTE } from '../../../style/palette.ts'
import type { ToonSet } from '../../../style/toon.ts'
import type { MldTier } from '../../../core/types.ts'
import { groundHeight } from '../../../terrain.ts'
import { HOLES, boardAt, holeAt, ratT, type RatSite } from './rules.ts'

const MT = MLD_LAND_PALETTE.mantuoluo
const PAPER = MT.primary[0]
const STONE = MT.primary[1]
const WOOD = MT.primary[2]
const GOLD = MT.roof[2]
const RED = MT.accent[0]
const GREEN = MT.accent[2]
const PINK = MT.accent[3]
/** 竹鼠毛色：桥头米黄（板子深木色上跳得出来）。 */
const FUR = MLD_LAND_PALETTE.bridge.primary[2]
const DARK = 0x2a2420

/** 同时露头的竹鼠上限（四块板 × 3）。 */
const CAP = { desktop: 12, mobile: 8 } as const
const BOARDS = 4
/** 洞板厚（竹鼠藏在板里）。 */
const PAD_H = 0.12
const RISE = 0.42
const SQUASH_S = 0.22

export interface RatShow {
  readonly board: number
  readonly hole: number
  readonly gold: boolean
  readonly k: number
}

export interface RatView {
  readonly group: THREE.Group
  readonly triangles: number
  readonly obstacles: MldObstacle[]
  /** 每帧：露头的竹鼠、每块板谁站在哪个洞（−1 不亮）、自己是第几块板。 */
  step(dt: number, ups: readonly RatShow[], cursors: readonly number[], mine: number): void
  /** 敲中：原地压扁缩回。 */
  hit(board: number, hole: number, gold: boolean): void
  clear(): void
  probe(): { up: number; squash: number; lit: number }
  dispose(): void
}

/** 竹鼠（底面在 y = 0，鼻子朝 +z）。 */
function rat(k: Kit, seg: number) {
  k.cyl(FUR, 0.15, 0.12, 0.26, seg, 0, 0, 0)
  k.cyl(FUR, 0.12, 0.05, 0.14, seg, 0, 0.26, 0.02, 0, -0.5)
  k.box(PINK, 0.05, 0.04, 0.04, 0, 0.33, 0.12)
  for (const s of [-1, 1]) {
    k.box(FUR, 0.07, 0.07, 0.03, s * 0.08, 0.34, -0.03)
    k.box(DARK, 0.03, 0.03, 0.02, s * 0.05, 0.31, 0.09)
  }
  k.box(PAPER, 0.06, 0.04, 0.02, 0, 0.24, 0.135)
}

export function createRatView(toon: ToonSet, tier: MldTier, s: RatSite): RatView {
  const mobile = tier === 'mobile'
  const seg = mobile ? 6 : 10
  const group = new THREE.Group()
  group.name = 'game:rat'
  const [nx, nz] = s.n
  const [tx, tz] = ratT(s)
  const face = Math.atan2(nx, nz)
  const at = (a: number, d: number) => ({ x: s.c[0] + tx * a + nx * d, z: s.c[1] + tz * a + nz * d })

  // ── 摊棚（洞板后 2.2 m 起） ──
  const sb = new Bucket()
  const sk = new Kit(sb)
  const W = BOARDS * s.pitch + 0.4
  const back = s.hole * 1.5 + 0.9
  const cb = at(0, back)
  const g0 = groundHeight(cb.x, cb.z)
  sk.block(WOOD, W, 0.86, 0.55, cb.x, g0, cb.z, face)
  sk.block(RED, W + 0.1, 0.08, 0.62, cb.x, g0 + 0.86, cb.z, face)
  // 柜面三只竹鼠玩偶（奖品）
  for (const a of [-s.pitch * 1.2, 0.3, s.pitch * 1.4]) {
    const p = at(a, back)
    const m = new THREE.Matrix4().compose(new THREE.Vector3(p.x, g0 + 0.94, p.z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), face + Math.PI), new THREE.Vector3(1.3, 1.3, 1.3))
    const tmp = new Bucket()
    rat(new Kit(tmp), seg)
    sb.add(tmp.build()!, m, 0xffffff, 0, true)
  }
  // 竹竿 + 篷（前低后高，青白相间条）
  const postA = [-W / 2 + 0.1, -W / 6, W / 6, W / 2 - 0.1]
  for (const a of postA) {
    for (const [d, h] of [
      [back + 0.35, 2.7],
      [back - 0.75, 2.35],
    ] as const) {
      const p = at(a, d)
      sk.cyl(GREEN, 0.05, 0.05, h, 6, p.x, groundHeight(p.x, p.z), p.z)
    }
  }
  const slats = mobile ? 8 : 12
  for (let i = 0; i < slats; i++) {
    const a = -W / 2 + (W * (i + 0.5)) / slats
    const p = at(a, back - 0.2)
    sk.box(i % 2 ? PAPER : GREEN, W / slats + 0.01, 0.05, 1.5, p.x, g0 + 2.48, p.z, face, -0.24)
  }
  // 篷前沿挂一排红短帘
  const v = at(0, back - 0.95)
  sk.box(RED, W, 0.16, 0.03, v.x, g0 + 2.24, v.z, face)

  // ── 洞板 ──
  for (let k = 0; k < BOARDS; k++) {
    const b = boardAt(s, k)
    const y = groundHeight(b.x, b.z)
    sk.block(WOOD, s.hole * 3 + 0.3, PAD_H, s.hole * 3 + 0.3, b.x, y, b.z, face)
    for (let h = 0; h < HOLES; h++) {
      const p = holeAt(s, k, h)
      sk.cyl(DARK, 0.23, 0.23, 0.012, seg, p.x, y + PAD_H, p.z)
    }
  }
  // 洞沿最后加：顶点区间按序号算，亮哪个洞就改哪段顶点色
  const one = new Bucket()
  new Kit(one).cyl(STONE, 0.31, 0.29, 0.03, seg, 0, 0, 0, 0, 0, 0, true)
  const og = one.build()!
  const rimV = og.attributes.position.count
  og.dispose()
  for (let k = 0; k < BOARDS; k++) {
    const y = groundHeight(boardAt(s, k).x, boardAt(s, k).z)
    for (let h = 0; h < HOLES; h++) {
      const p = holeAt(s, k, h)
      sk.cyl(STONE, 0.31, 0.29, 0.03, seg, p.x, y + PAD_H, p.z, 0, 0, 0, true)
    }
  }
  const stat = sb.build()!
  const stall = new THREE.Mesh(stat, toon.slot('toon', stat))
  stall.name = 'rat:stall'
  stall.castShadow = false
  stall.receiveShadow = false
  group.add(stall)
  const colAttr = stat.attributes.color as THREE.BufferAttribute
  const rim0 = colAttr.count - BOARDS * HOLES * rimV
  const cStone = new THREE.Color(STONE)
  const cMine = new THREE.Color(GOLD).multiplyScalar(1.25)
  const cOther = new THREE.Color(PINK)
  const lit = new Array<number>(BOARDS).fill(-1)
  const paint = (k: number, h: number, c: THREE.Color) => {
    const i0 = rim0 + (k * HOLES + h) * rimV
    for (let i = i0; i < i0 + rimV; i++) colAttr.setXYZ(i, c.r, c.g, c.b)
    colAttr.needsUpdate = true
  }

  // ── 竹鼠（实例） ──
  const max = CAP[tier]
  const rb = new Bucket()
  rat(new Kit(rb), seg)
  const rg = rb.build()!
  const rats = new THREE.InstancedMesh(rg, toon.slot('toon', rg), max)
  rats.name = 'rat:rats'
  rats.count = 0
  rats.castShadow = false
  rats.receiveShadow = false
  rats.frustumCulled = false
  rats.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
  const cFur = new THREE.Color(0xffffff)
  const cGold = new THREE.Color(GOLD).multiplyScalar(1.6)
  for (let i = 0; i < max; i++) rats.setColorAt(i, cFur)
  group.add(rats)
  const ratTri = (rg.index ? rg.index.count : rg.attributes.position.count) / 3
  const triangles = triangleCount(stall) + ratTri * max

  let squash: { board: number; hole: number; gold: boolean; t: number }[] = []
  let shown = 0
  const m4 = new THREE.Matrix4()
  const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), face + Math.PI)
  const pos = new THREE.Vector3()
  const scl = new THREE.Vector3()
  const put = (n: number, board: number, hole: number, gold: boolean, lift: number, sy: number) => {
    const p = holeAt(s, board, hole)
    const y = groundHeight(boardAt(s, board).x, boardAt(s, board).z) + PAD_H
    pos.set(p.x, y - RISE + lift * RISE, p.z)
    scl.set(1 + (1 - sy) * 0.6, sy, 1 + (1 - sy) * 0.6)
    m4.compose(pos, q, scl)
    rats.setMatrixAt(n, m4)
    rats.setColorAt(n, gold ? cGold : cFur)
  }

  return {
    group,
    triangles,
    obstacles: [
      (() => {
        const p = at(0, back + 0.05)
        return { kind: 'box', x: p.x, z: p.z, hw: W / 2 + 0.1, hd: 0.45, rot: Math.atan2(-nx, -nz), label: 'rat-counter' } as MldObstacle
      })(),
    ],
    step(dt, ups, cursors, mine) {
      squash = squash.filter(x => (x.t += dt) < SQUASH_S)
      for (let k = 0; k < BOARDS; k++) {
        const h = cursors[k] ?? -1
        if (h === lit[k]) continue
        if (lit[k] >= 0) paint(k, lit[k], cStone)
        if (h >= 0) paint(k, h, k === mine ? cMine : cOther)
        lit[k] = h
      }
      if (!group.visible) return
      let n = 0
      for (const u of ups) {
        if (n >= max || u.k <= 0) continue
        put(n++, u.board, u.hole, u.gold, u.k, 1)
      }
      for (const x of squash) {
        if (n >= max) break
        const f = x.t / SQUASH_S
        put(n++, x.board, x.hole, x.gold, 1 - f, 0.35)
      }
      shown = n
      rats.count = n
      rats.instanceMatrix.needsUpdate = true
      if (rats.instanceColor) rats.instanceColor.needsUpdate = true
    },
    hit(board, hole, gold) {
      squash.push({ board, hole, gold, t: 0 })
    },
    clear() {
      squash = []
      rats.count = 0
      shown = 0
      for (let k = 0; k < BOARDS; k++) if (lit[k] >= 0) paint(k, lit[k], cStone)
      lit.fill(-1)
    },
    probe: () => ({ up: shown, squash: squash.length, lit: lit.filter(h => h >= 0).length }),
    dispose() {
      stat.dispose()
      rg.dispose()
      rats.dispose()
    },
  }
}
