/**
 * IDOK-644 V1 丢沙包场景件（L2 · THREE）。
 *
 * 2 网格（toon 槽）：
 *   场子 1 网格：黄漆边线 + 中线、四角石墩、两头扔沙包站的短线。
 *   动件 1 网格：两头扔沙包的小孩（扔的那只胳膊绕肩转：拿着时举到脑后、出手往前甩）+ 一只拼布沙包；
 *     每帧只改这几段顶点（横移 / 甩臂 / 沙包跟着走），不加网格。
 * 色值只取 style/palette.ts（mantuoluo 色板）；不投影。桌面 / 移动都是 2 DC（移动少分段）。
 */
import * as THREE from 'three'
import { Bucket, Kit, triangleCount } from '../../../../kit.ts'
import type { MldObstacle } from '../../../../contract.ts'
import { MLD_LAND_PALETTE, MLD_LAND_TONES } from '../../../style/palette.ts'
import type { ToonSet } from '../../../style/toon.ts'
import type { MldTier } from '../../../core/types.ts'
import { groundHeight } from '../../../terrain.ts'
import { DODGE, courtAt, type DodgeBag, type DodgeSite } from './rules.ts'

const M = MLD_LAND_PALETTE.mantuoluo
const MT = MLD_LAND_TONES.mantuoluo
const WHITE = M.primary[0]
const WOOD = M.primary[2]
const DARK = M.primary[3]
const NAVY = M.roof[0]
const YELLOW = M.roof[2]
const RED = M.accent[0]
const GREEN = M.accent[2]
const PINK = M.accent[3]
const STONE = MT.stone[0]
const SKIN = MLD_LAND_PALETTE.west.ground[0]

/** 小孩放大（站场子另一头也看得清甩臂）。 */
const KID_S = 1.2
/** 肩轴（局部，未放大）。 */
const SHOULDER = { x: 0.2, y: 1.08 }
/** 胳膊角：垂着 / 拿着举到脑后 / 出手往前甩到。 */
const ARM_IDLE = 0.15
const ARM_HOLD = 2.5
const ARM_THROW = -1.3

export interface DodgeView {
  readonly group: THREE.Group
  readonly triangles: number
  readonly obstacles: MldObstacle[]
  /** 每帧：沙包、两头扔的人（横向位置 + 抬手）；null = 没开局（各回中间，沙包在 0 号手里）。 */
  step(dt: number, bag: DodgeBag | null, thrower: ((k: 0 | 1) => { b: number; arm: number }) | null): void
  clear(): void
  probe(): { bag: { a: number; b: number; y: number; state: string }; throwers: number[] }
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

/** 小孩身子（局部 +z 朝场里，脚底 y = 0，不含扔沙包的右臂）。 */
function kid(k: Kit, shirt: number, seg: number): void {
  for (const sx of [-1, 1]) {
    k.block(DARK, 0.13, 0.1, 0.22, sx * 0.09, 0, 0.02)
    k.block(SKIN, 0.1, 0.36, 0.11, sx * 0.09, 0.1, 0)
    k.block(NAVY, 0.15, 0.2, 0.17, sx * 0.09, 0.42, 0)
  }
  k.block(shirt, 0.36, 0.48, 0.22, 0, 0.6, 0)
  // 左臂垂着
  k.block(shirt, 0.1, 0.24, 0.12, -0.23, 0.82, 0)
  k.block(SKIN, 0.08, 0.24, 0.09, -0.23, 0.6, 0)
  k.block(SKIN, 0.1, 0.07, 0.1, 0, 1.08, 0)
  k.block(SKIN, 0.28, 0.28, 0.26, 0, 1.13, 0)
  // 眼睛、嘴；后脑头发
  for (const sx of [-1, 1]) k.box(DARK, 0.04, 0.05, 0.02, sx * 0.065, 1.3, 0.135)
  k.box(RED, 0.08, 0.02, 0.02, 0, 1.2, 0.135)
  k.block(DARK, 0.3, 0.12, 0.28, 0, 1.36, -0.01)
  k.block(DARK, 0.29, 0.2, 0.04, 0, 1.2, -0.13)
  // 小圆帽
  k.cyl(shirt, 0.15, 0.15, 0.04, seg, 0, 1.44, 0)
}

/** 扔沙包的右臂（肩在原点，垂直往下）。 */
function arm(k: Kit, shirt: number): void {
  k.block(shirt, 0.1, 0.24, 0.12, 0, -0.24, 0)
  k.block(SKIN, 0.08, 0.26, 0.09, 0, -0.5, 0)
}

/** 拼布沙包（中心在原点）。 */
function sack(k: Kit): void {
  k.box(RED, 0.2, 0.12, 0.2, 0, 0, 0)
  k.box(YELLOW, 0.21, 0.125, 0.06, 0, 0, 0)
  k.box(GREEN, 0.06, 0.13, 0.21, 0, 0, 0)
}

export function createDodgeView(toon: ToonSet, tier: MldTier, s: DodgeSite): DodgeView {
  const mobile = tier === 'mobile'
  const seg = mobile ? 6 : 10
  const group = new THREE.Group()
  group.name = 'game:dodge'
  const [ux, uz] = s.u
  const along = Math.atan2(ux, uz)
  const g0 = groundHeight(s.c[0], s.c[1])
  const gy = (a: number, b: number) => {
    const p = courtAt(s, a, b)
    return groundHeight(p.x, p.z) - g0
  }
  const A = DODGE.halfA
  const B = DODGE.halfB
  const T = DODGE.throwA

  // ── 场子（静态）：局部 x = b（横），局部 z = a（长轴） ──
  const cb = new Bucket()
  const ck = new Kit(cb).at(s.c[0], g0, s.c[1], along)
  const LW = 0.09
  for (const sa of [-1, 1]) ck.block(YELLOW, B * 2 + LW, 0.02, LW, 0, gy(sa * A, 0) + 0.012, sa * A)
  for (const sb of [-1, 1]) ck.block(YELLOW, LW, 0.02, A * 2, sb * B, gy(0, sb * B) + 0.012, 0)
  ck.block(YELLOW, B * 2, 0.02, LW * 0.7, 0, gy(0, 0) + 0.012, 0)
  // 扔沙包的站线
  for (const sa of [-1, 1]) ck.block(WHITE, 2.4, 0.02, LW, 0, gy(sa * T, 0) + 0.012, sa * (T - 0.45))
  // 四角石墩
  for (const sa of [-1, 1]) for (const sb of [-1, 1]) ck.cyl(STONE, 0.16, 0.19, 0.32, seg, sb * (B + 0.25), gy(sa * A, sb * B), sa * (A + 0.25))
  const cgeo = cb.build()!
  const court = new THREE.Mesh(cgeo, toon.slot('toon', cgeo))
  court.name = 'dodge:court'
  court.castShadow = false
  court.receiveShadow = false
  group.add(court)

  // ── 动件：小孩 0 身子、右臂，小孩 1 身子、右臂，沙包（都建在原点，顶点按段改） ──
  const shirts = [RED, PINK] as const
  const parts: ((k: Kit) => void)[] = [
    k => kid(k.at(0, 0, 0, 0, 0, 0, KID_S), shirts[0], seg),
    k => arm(k.at(0, 0, 0, 0, 0, 0, KID_S), shirts[0]),
    k => kid(k.at(0, 0, 0, 0, 0, 0, KID_S), shirts[1], seg),
    k => arm(k.at(0, 0, 0, 0, 0, 0, KID_S), shirts[1]),
    k => sack(k),
  ]
  const counts = parts.map(vertsOf)
  const db = new Bucket()
  for (const p of parts) p(new Kit(db))
  const dgeo = db.build()!
  const dyn = new THREE.Mesh(dgeo, toon.slot('toon', dgeo))
  dyn.name = 'dodge:kids'
  dyn.castShadow = false
  dyn.receiveShadow = false
  // 顶点每帧改，包围球直接罩住整片场子
  dgeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(s.c[0], g0 + 1, s.c[1]), T + 2)
  group.add(dyn)
  const triangles = triangleCount(court) + triangleCount(dyn)

  const pos = dgeo.attributes.position as THREE.BufferAttribute
  const nrm = dgeo.attributes.normal as THREE.BufferAttribute
  const basePos = Float32Array.from(pos.array as Float32Array)
  const baseNrm = Float32Array.from(nrm.array as Float32Array)
  const starts: number[] = []
  counts.reduce((o, n) => (starts.push(o), o + n), 0)

  /** 把第 part 段顶点：先（可选）绕肩 x 轴转 phi，再绕 y 转 yaw、平移到 (x, y, z)。 */
  const place = (part: number, x: number, y: number, z: number, yaw: number, phi = 0, pivot: [number, number, number] = [0, 0, 0]) => {
    const cy = Math.cos(yaw)
    const sy = Math.sin(yaw)
    const cp = Math.cos(phi)
    const sp = Math.sin(phi)
    const i0 = starts[part]
    for (let i = i0; i < i0 + counts[part]; i++) {
      let vx = basePos[i * 3]
      let vy = basePos[i * 3 + 1]
      let vz = basePos[i * 3 + 2]
      let nx = baseNrm[i * 3]
      let ny = baseNrm[i * 3 + 1]
      let nz = baseNrm[i * 3 + 2]
      if (phi) {
        const ry = vy * cp - vz * sp
        const rz = vy * sp + vz * cp
        vy = ry
        vz = rz
        const qy = ny * cp - nz * sp
        const qz = ny * sp + nz * cp
        ny = qy
        nz = qz
      }
      vx += pivot[0]
      vy += pivot[1]
      vz += pivot[2]
      pos.setXYZ(i, x + vx * cy + vz * sy, y + vy, z - vx * sy + vz * cy)
      nrm.setXYZ(i, nx * cy + nz * sy, ny, -nx * sy + nz * cy)
    }
  }

  const sh = { x: -SHOULDER.x * KID_S, y: SHOULDER.y * KID_S }
  const ARM_L = 0.63 * KID_S
  const shownB = [0, 0]
  const shownPhi = [ARM_IDLE, ARM_IDLE]
  let last: { a: number; b: number; y: number; state: string } = { a: -T, b: 0, y: DODGE.handY, state: 'hold' }

  /** 小孩 k 站在 (±T, b)，面朝场里；返回手的位置（世界）。 */
  const drawKid = (k: 0 | 1, b: number, phi: number) => {
    const a = k === 0 ? -T : T
    const p = courtAt(s, a, b)
    const y = g0 + gy(a, b)
    const yaw = k === 0 ? along : along + Math.PI
    place(k * 2, p.x, y, p.z, yaw)
    // 右臂在局部 −x 侧（面朝 +z 时的右手）
    place(k * 2 + 1, p.x, y, p.z, yaw, phi, [sh.x, sh.y, 0])
    const hy = sh.y - ARM_L * Math.cos(phi)
    const hz = -ARM_L * Math.sin(phi)
    const cy = Math.cos(yaw)
    const sy = Math.sin(yaw)
    return { x: p.x + sh.x * cy + hz * sy, y: y + hy, z: p.z - sh.x * sy + hz * cy }
  }

  const render = (dt: number, bag: DodgeBag | null, th: ((k: 0 | 1) => { b: number; arm: number }) | null) => {
    const k = 1 - Math.exp(-dt * 18)
    const hands: { x: number; y: number; z: number }[] = []
    for (const i of [0, 1] as const) {
      const t = th ? th(i) : { b: 0, arm: 0 }
      const holding = bag ? bag.state === 'hold' && bag.side === i : i === 0
      const want = holding ? ARM_HOLD : t.arm > 0 ? ARM_THROW * t.arm : ARM_IDLE
      shownB[i] += (t.b - shownB[i]) * (dt > 0 ? k : 1)
      // 出手那一下直接甩，不缓
      shownPhi[i] = t.arm > 0.7 ? want : shownPhi[i] + (want - shownPhi[i]) * (dt > 0 ? k : 1)
      hands.push(drawKid(i, shownB[i], shownPhi[i]))
    }
    let bx: number
    let by: number
    let bz: number
    let spin = 0
    if (!bag || bag.state === 'hold') {
      const h = hands[bag ? bag.side : 0]
      bx = h.x
      by = h.y
      bz = h.z
    } else {
      const p = courtAt(s, bag.a, bag.b)
      bx = p.x
      bz = p.z
      by = g0 + gy(bag.a, bag.b) + bag.y
      spin = bag.state === 'ground' ? 0 : performance.now() / 90
    }
    place(4, bx, by, bz, along + spin)
    last = bag ? { a: bag.a, b: bag.b, y: bag.y, state: bag.state } : { a: -T, b: 0, y: DODGE.handY, state: 'hold' }
    pos.needsUpdate = true
    nrm.needsUpdate = true
  }
  render(0, null, null)

  const ends = [-1, 1].flatMap(sa => [-1, 1].map(sb => courtAt(s, sa * (A + 0.25), sb * (B + 0.25))))

  return {
    group,
    triangles,
    obstacles: ends.map((p, i) => ({ kind: 'circle', x: p.x, z: p.z, r: 0.19, label: `dodge-post-${i}` }) as MldObstacle),
    step: render,
    clear() {
      shownB[0] = shownB[1] = 0
      shownPhi[0] = shownPhi[1] = ARM_IDLE
      render(0, null, null)
    },
    probe: () => ({
      bag: { a: Math.round(last.a * 100) / 100, b: Math.round(last.b * 100) / 100, y: Math.round(last.y * 100) / 100, state: last.state },
      throwers: shownB.map(b => Math.round(b * 100) / 100),
    }),
    dispose() {
      cgeo.dispose()
      dgeo.dispose()
    },
  }
}
