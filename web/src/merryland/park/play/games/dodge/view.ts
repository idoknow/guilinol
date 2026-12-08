/**
 * IDOK-644 V1 丢沙包场景件（L2 · THREE）。
 *
 * 2 网格（toon 槽）：
 *   场子 1 网格：黄漆边线 + 中线、四角石墩、两头扔沙包站的短线。
 *   动件 1 网格：两头扔沙包的小孩（GLOL 同款学生模板缩到 1.35 m；扔的那只胳膊绕肩转：拿着时举到脑后、出手往前甩；模板到了才加进动件）+ 一只拼布沙包；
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
import { armOnSide, figureGeometry, figureRest, posedTip, swingLimbs, type FigureRest } from '../../../life/glol-bake.ts'
import { glolCrowdTemplates } from '../../../life/glol-people.ts'
import { LIMB_ARM_R, LIMB_NONE } from '../../../life/guest-codes.ts'
import { DODGE, courtAt, type DodgeBag, type DodgeSite } from './rules.ts'

const M = MLD_LAND_PALETTE.mantuoluo
const MT = MLD_LAND_TONES.mantuoluo
const WHITE = M.primary[0]
const YELLOW = M.roof[2]
const RED = M.accent[0]
const GREEN = M.accent[2]
const STONE = MT.stone[0]

/** 小孩目标身高（m）。 */
const KID_H = 1.35
/** 模板未到时，按旧肩轴与臂长推算手位，让沙包照常跟手。 */
const FALLBACK_SH_X = -0.24
const FALLBACK_SH_Y = 1.3
const FALLBACK_ARM_L = 0.76
/** 胳膊角：垂着 / 拿着举到脑后 / 出手往前甩到。 */
const ARM_IDLE = 0.15
const ARM_HOLD = 2.5
const ARM_THROW = -1.3

const SIDES: readonly [0, 1] = [0, 1]
const IDLE_THROWER = { b: 0, arm: 0 } as const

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

  // ── 动件：初始只有沙包；GLOL 学生模板就绪后再重建成 [小孩 0, 小孩 1, 沙包] 三段 ──
  const db0 = new Bucket()
  sack(new Kit(db0))
  let dgeo = db0.build()!
  const dyn = new THREE.Mesh(dgeo, toon.slot('toon', dgeo))
  dyn.name = 'dodge:kids'
  dyn.castShadow = false
  dyn.receiveShadow = false
  // 顶点每帧改，包围球直接罩住整片场子
  dgeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(s.c[0], g0 + 1, s.c[1]), T + 2)
  group.add(dyn)

  let pos = dgeo.attributes.position as THREE.BufferAttribute
  let nrm = dgeo.attributes.normal as THREE.BufferAttribute
  let basePos = Float32Array.from(pos.array as Float32Array)
  let baseNrm = Float32Array.from(nrm.array as Float32Array)
  const sackCount = pos.count
  let starts: number[] = [0]
  let counts: number[] = [sackCount]
  let sackPart = 0

  let rest: FigureRest | null = null
  let throwArm: number = LIMB_ARM_R
  let scratchP = new Float32Array(0)
  let scratchN = new Float32Array(0)
  const angles = new Float32Array(5)
  const tip = { x: 0, y: 0, z: 0 }
  const hands: [{ x: number; y: number; z: number }, { x: number; y: number; z: number }] = [
    { x: 0, y: 0, z: 0 },
    { x: 0, y: 0, z: 0 },
  ]

  /** 把第 part 段顶点（沙包）绕 y 转 yaw、平移到 (x, y, z)。 */
  const place = (part: number, x: number, y: number, z: number, yaw: number) => {
    const cy = Math.cos(yaw)
    const sy = Math.sin(yaw)
    const i0 = starts[part]
    const end = i0 + counts[part]
    for (let i = i0; i < end; i++) {
      const o = i * 3
      const vx = basePos[o]
      const vy = basePos[o + 1]
      const vz = basePos[o + 2]
      const nx = baseNrm[o]
      const ny = baseNrm[o + 1]
      const nz = baseNrm[o + 2]
      pos.setXYZ(i, x + vx * cy + vz * sy, y + vy, z - vx * sy + vz * cy)
      nrm.setXYZ(i, nx * cy + nz * sy, ny, -nx * sy + nz * cy)
    }
  }

  const shownB = [0, 0]
  const shownPhi = [ARM_IDLE, ARM_IDLE]
  const last: { a: number; b: number; y: number; state: string } = { a: -T, b: 0, y: DODGE.handY, state: 'hold' }
  let lastBag: DodgeBag | null = null
  let lastTh: ((k: 0 | 1) => { b: number; arm: number }) | null = null
  let disposed = false

  /** 小孩 k 站在 (±T, b)，面朝场里；更新对应顶点与 hands[k]（世界坐标）。 */
  const drawKid = (k: 0 | 1, b: number, phi: number) => {
    const a = k === 0 ? -T : T
    const p = courtAt(s, a, b)
    const y = groundHeight(p.x, p.z)
    const yaw = k === 0 ? along : along + Math.PI
    const cy = Math.cos(yaw)
    const sy = Math.sin(yaw)
    const hand = hands[k]
    if (rest) {
      angles.fill(0)
      angles[throwArm] = phi
      swingLimbs(rest, angles, scratchP, scratchN)
      const i0 = starts[k]
      const n = counts[k]
      for (let j = 0; j < n; j++) {
        const o = j * 3
        const vx = scratchP[o]
        const vy = scratchP[o + 1]
        const vz = scratchP[o + 2]
        const nx = scratchN[o]
        const ny = scratchN[o + 1]
        const nz = scratchN[o + 2]
        pos.setXYZ(i0 + j, p.x + vx * cy + vz * sy, y + vy, p.z - vx * sy + vz * cy)
        nrm.setXYZ(i0 + j, nx * cy + nz * sy, ny, -nx * sy + nz * cy)
      }
      if (posedTip(rest, throwArm, phi, tip)) {
        hand.x = p.x + tip.x * cy + tip.z * sy
        hand.y = y + tip.y
        hand.z = p.z - tip.x * sy + tip.z * cy
        return
      }
    }
    const hy = FALLBACK_SH_Y - FALLBACK_ARM_L * Math.cos(phi)
    const hz = -FALLBACK_ARM_L * Math.sin(phi)
    hand.x = p.x + FALLBACK_SH_X * cy + hz * sy
    hand.y = y + hy
    hand.z = p.z - FALLBACK_SH_X * sy + hz * cy
  }

  const render = (dt: number, bag: DodgeBag | null, th: ((k: 0 | 1) => { b: number; arm: number }) | null) => {
    lastBag = bag
    lastTh = th
    const k = 1 - Math.exp(-dt * 18)
    const stepT = dt > 0 ? k : 1
    for (let idx = 0; idx < 2; idx++) {
      const i = SIDES[idx]
      const t = th ? th(i) : IDLE_THROWER
      const holding = bag ? bag.state === 'hold' && bag.side === i : i === 0
      const want = holding ? ARM_HOLD : t.arm > 0 ? ARM_THROW * t.arm : ARM_IDLE
      shownB[i] += (t.b - shownB[i]) * stepT
      // 出手那一下直接甩，不缓
      shownPhi[i] = t.arm > 0.7 ? want : shownPhi[i] + (want - shownPhi[i]) * stepT
      drawKid(i, shownB[i], shownPhi[i])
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
      by = groundHeight(p.x, p.z) + bag.y
      spin = bag.state === 'ground' ? 0 : performance.now() / 90
    }
    place(sackPart, bx, by, bz, along + spin)
    if (bag) {
      last.a = bag.a
      last.b = bag.b
      last.y = bag.y
      last.state = bag.state
    } else {
      last.a = -T
      last.b = 0
      last.y = DODGE.handY
      last.state = 'hold'
    }
    pos.needsUpdate = true
    nrm.needsUpdate = true
  }
  render(0, null, null)

  glolCrowdTemplates().then(list => {
    if (disposed || list.length === 0) return
    const tpl = list.find(t => t.age === 0) ?? list[0]
    const rawTop = figureRest(tpl.geometry).top
    const scale = rawTop > 1e-4 ? KID_H / rawTop : 1
    const nextRest = figureRest(tpl.geometry, { scale })
    const foundArm = armOnSide(nextRest, -1)
    throwArm = foundArm === LIMB_NONE ? LIMB_ARM_R : foundArm

    const db = new Bucket()
    const dk = new Kit(db)
    dk.geo(0xffffff, figureGeometry(nextRest), 0, 0, 0, 0, 0, 0, 1, true)
    dk.geo(0xffffff, figureGeometry(nextRest), 0, 0, 0, 0, 0, 0, 1, true)
    sack(dk)
    const nextGeo = db.build()!
    nextGeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(s.c[0], g0 + 1, s.c[1]), T + 2)

    const oldGeo = dgeo
    dgeo = nextGeo
    dyn.geometry = nextGeo
    oldGeo.dispose()

    pos = nextGeo.attributes.position as THREE.BufferAttribute
    nrm = nextGeo.attributes.normal as THREE.BufferAttribute
    basePos = Float32Array.from(pos.array as Float32Array)
    baseNrm = Float32Array.from(nrm.array as Float32Array)
    const n = nextRest.n
    starts = [0, n, n * 2]
    counts = [n, n, sackCount]
    sackPart = 2
    rest = nextRest
    scratchP = new Float32Array(n * 3)
    scratchN = new Float32Array(n * 3)

    render(0, lastBag, lastTh)
  })

  const ends = [-1, 1].flatMap(sa => [-1, 1].map(sb => courtAt(s, sa * (A + 0.25), sb * (B + 0.25))))

  return {
    group,
    get triangles() {
      return triangleCount(court) + triangleCount(dyn)
    },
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
      disposed = true
      cgeo.dispose()
      dgeo.dispose()
    },
  }
}
