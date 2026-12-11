/**
 * IDOK-644 V1 躲避球场景件（L2 · THREE）。
 *
 * 2 网格（toon 槽）：
 *   场子 1 网格：半径 DODGE.r 的黄漆圈（分段短条贴地）。
 *   动件 1 网格：圈外两个扔球的小孩（GLOL 同款学生模板缩到 1.35 m；扔的那只胳膊绕肩转：拿着时举到脑后、出手往前甩；模板到了才加进动件；
 *     那个位子是真人时这段收成一点不画）+ 两只红白躲避球 + 真人扔球时脚下的锁定圈（黄 = 普通，红 = 现在扔补得中）；
 *     每帧只改这几段顶点，不加网格。
 * 色值只取 style/palette.ts（mantuoluo 色板）；不投影。桌面 / 移动都是 2 DC（移动少分段）。
 */
import * as THREE from 'three'
import {Bucket, Kit, triangleCount} from '../../../../kit.ts'
import type {MldObstacle} from '../../../../contract.ts'
import {MLD_LAND_PALETTE} from '../../../style/palette.ts'
import type {ToonSet} from '../../../style/toon.ts'
import type {MldTier} from '../../../core/types.ts'
import {groundHeight} from '../../../terrain.ts'
import {armOnSide, figureGeometry, figureRest, posedTip, swingLimbs, type FigureRest} from '../../../life/glol-bake.ts'
import {glolCrowdTemplates} from '../../../life/glol-people.ts'
import {LIMB_ARM_R, LIMB_NONE} from '../../../life/guest-codes.ts'
import {DODGE, courtAt, type DodgeGame, type DodgeLock, type DodgeSite} from './rules.ts'

const M = MLD_LAND_PALETTE.mantuoluo
const WHITE = M.primary[0]
const YELLOW = M.roof[2]
const RED = M.accent[0]

/** 小孩目标身高（m）。 */
const KID_H = 1.35
/** 模板未到时，按旧肩轴与臂长推算手位，让球照常跟手。 */
const FALLBACK_SH_X = -0.24
const FALLBACK_SH_Y = 1.3
const FALLBACK_ARM_L = 0.76
/** 胳膊角：垂着 / 拿着举到脑后 / 出手往前甩到。 */
const ARM_IDLE = 0.15
const ARM_HOLD = 2.5
const ARM_THROW = -1.3
/** 球半径、锁定圈半径。 */
const BALL_R = 0.17
const LOCK_R = 0.62

export interface DodgeView {
  readonly group: THREE.Group
  readonly triangles: number
  readonly obstacles: MldObstacle[]
  /** 每帧：两只球、两个扔球位、本机锁定；g = null = 没开局（两个小孩站两头，各拿一只）。 */
  step(dt: number, g: DodgeGame | null, lock: DodgeLock | null): void
  clear(): void
  probe(): {balls: {a: number; b: number; y: number; state: string}[]; kids: boolean[]; lock: string | null}
  dispose(): void
}

/** 红白躲避球（中心在原点）：红球 + 一道竖白箍（转起来看得出在滚）。 */
function dodgeball(k: Kit, mobile: boolean): void {
  k.ball(RED, BALL_R, 0, 0, 0, mobile ? 8 : 12, mobile ? 6 : 8)
  k.cyl(WHITE, BALL_R + 0.004, BALL_R + 0.004, 0.07, mobile ? 8 : 12, 0, 0, -0.035, 0, Math.PI / 2, 0, true)
}

/** 贴地锁定圈（中心在原点，地面 y = 0）。 */
function lockRing(k: Kit, c: number, n: number): void {
  const seg = ((Math.PI * 2 * LOCK_R) / n) * 0.62
  for (let i = 0; i < n; i++) {
    const th = (i / n) * Math.PI * 2
    k.block(c, seg, 0.025, 0.07, Math.sin(th) * LOCK_R, 0.02, Math.cos(th) * LOCK_R, th)
  }
}

export function createDodgeView(toon: ToonSet, tier: MldTier, s: DodgeSite): DodgeView {
  const mobile = tier === 'mobile'
  const group = new THREE.Group()
  group.name = 'game:dodge'
  const [ux, uz] = s.u
  const along = Math.atan2(ux, uz)
  const g0 = groundHeight(s.c[0], s.c[1])
  const gy = (a: number, b: number) => {
    const p = courtAt(s, a, b)
    return groundHeight(p.x, p.z) - g0
  }
  const R = DODGE.r
  const T = DODGE.throwR
  /** 场地系方向 → 世界 yaw（局部 +z 朝它）。 */
  const yawOf = (da: number, db: number) => {
    const wx = ux * da + uz * db
    const wz = uz * da - ux * db
    return Math.atan2(wx, wz)
  }

  // ── 场子（静态）：局部 x = b（横），局部 z = a（沿 u）；黄圈 = 一圈切向短条 ──
  const cb = new Bucket()
  const ck = new Kit(cb).at(s.c[0], g0, s.c[1], along)
  const N = mobile ? 40 : 64
  const LW = 0.1
  const segL = (Math.PI * 2 * R) / N + 0.02
  for (let i = 0; i < N; i++) {
    const th = (i / N) * Math.PI * 2
    const a = Math.cos(th) * R
    const b = Math.sin(th) * R
    ck.block(YELLOW, segL, 0.02, LW, b, gy(a, b) + 0.012, a, th)
  }
  const cgeo = cb.build() as THREE.BufferGeometry
  const court = new THREE.Mesh(cgeo, toon.slot('toon', cgeo))
  court.name = 'dodge:court'
  court.castShadow = false
  court.receiveShadow = false
  group.add(court)

  // ── 动件：[小孩 0, 小孩 1,] 球 0、球 1、黄锁定圈、红锁定圈；模板到了再把两个小孩插到前面 ──
  const ringN = mobile ? 10 : 14
  const extras = (k: Kit) => {
    dodgeball(k, mobile)
    dodgeball(k, mobile)
    lockRing(k, YELLOW, ringN)
    lockRing(k, RED, ringN)
  }
  const partCounts = (() => {
    const one = (f: (k: Kit) => void) => {
      const b = new Bucket()
      f(new Kit(b))
      const g = b.build() as THREE.BufferGeometry
      const n = (g.attributes.position as THREE.BufferAttribute).count
      g.dispose()
      return n
    }
    const ball = one(k => dodgeball(k, mobile))
    const ring = one(k => lockRing(k, YELLOW, ringN))
    return [ball, ball, ring, ring]
  })()
  const db0 = new Bucket()
  extras(new Kit(db0))
  let dgeo = db0.build() as THREE.BufferGeometry
  const dyn = new THREE.Mesh(dgeo, toon.slot('toon', dgeo))
  dyn.name = 'dodge:kids'
  dyn.castShadow = false
  dyn.receiveShadow = false
  // 顶点每帧改，包围球直接罩住整片场子
  const sphere = () => new THREE.Sphere(new THREE.Vector3(s.c[0], g0 + 1, s.c[1]), DODGE.sideR + 1.5)
  dgeo.boundingSphere = sphere()
  group.add(dyn)

  let pos = dgeo.attributes.position as THREE.BufferAttribute
  let nrm = dgeo.attributes.normal as THREE.BufferAttribute
  let basePos = Float32Array.from(pos.array as Float32Array)
  let baseNrm = Float32Array.from(nrm.array as Float32Array)
  const startsOf = (counts: number[]) => counts.map((_, i) => counts.slice(0, i).reduce((sum, c) => sum + c, 0))
  let counts = [...partCounts]
  let starts = startsOf(counts)
  /** 球 / 锁定圈在 parts 里的下标（小孩到了往后挪 2）。 */
  let first = 0

  let rest: FigureRest | null = null
  let throwArm: number = LIMB_ARM_R
  let scratchP = new Float32Array(0)
  let scratchN = new Float32Array(0)
  const angles = new Float32Array(5)
  const tip = {x: 0, y: 0, z: 0}
  const hands: [{x: number; y: number; z: number}, {x: number; y: number; z: number}] = [
    {x: 0, y: 0, z: 0},
    {x: 0, y: 0, z: 0},
  ]

  /** 第 part 段顶点（球 / 圈）绕 y 转 yaw、平移到 (x, y, z)。 */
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
  /** 收成一点（零面积不画）。 */
  const hide = (part: number) => {
    const i0 = starts[part]
    const end = i0 + counts[part]
    for (let i = i0; i < end; i++) pos.setXYZ(i, s.c[0], g0 - 3, s.c[1])
  }

  const shownPhi = [ARM_IDLE, ARM_IDLE]
  const shownAt: [{a: number; b: number}, {a: number; b: number}] = [
    {a: -T, b: 0},
    {a: T, b: 0},
  ]
  const kidsShown = [true, true]
  const last = {balls: [] as {a: number; b: number; y: number; state: string}[], lock: null as string | null}
  let lastG: DodgeGame | null = null
  let lastLock: DodgeLock | null = null
  let disposed = false

  /** 小孩 k 站在 (a, b)，面朝圈心；更新对应顶点与 hands[k]（世界坐标）。 */
  const drawKid = (k: 0 | 1, a: number, b: number, phi: number) => {
    const p = courtAt(s, a, b)
    const y = groundHeight(p.x, p.z)
    const yaw = yawOf(-a, -b)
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

  const render = (dt: number, g: DodgeGame | null, lock: DodgeLock | null) => {
    lastG = g
    lastLock = lock
    const k = 1 - Math.exp(-dt * 18)
    const stepT = dt > 0 ? k : 1
    for (const i of [0, 1] as const) {
      const t = g ? g.thrower(i) : {a: i === 0 ? -T : T, b: 0, human: null, balls: 1, arm: 0}
      kidsShown[i] = !t.human
      if (t.human) {
        if (rest) hide(i)
        continue
      }
      const want = t.balls > 0 && t.arm < 0.05 ? ARM_HOLD : t.arm > 0 ? ARM_THROW * t.arm : ARM_IDLE
      shownAt[i].a += (t.a - shownAt[i].a) * stepT
      shownAt[i].b += (t.b - shownAt[i].b) * stepT
      // 出手那一下直接甩，不缓
      shownPhi[i] = t.arm > 0.7 ? want : shownPhi[i] + (want - shownPhi[i]) * stepT
      drawKid(i, shownAt[i].a, shownAt[i].b, shownPhi[i])
    }
    const spin = performance.now() / 90
    const bs = g
      ? g.balls()
      : [0, 1].map(i => ({a: i === 0 ? -T : T, b: 0, y: DODGE.handY, state: 'hold' as const, k: i as 0 | 1, slot: 0}))
    last.balls.length = 0
    bs.forEach((bl, i) => {
      let x: number
      let y: number
      let z: number
      let yaw = along
      if (bl.state === 'hold' && bl.slot === 0 && kidsShown[bl.k]) {
        const h = hands[bl.k]
        x = h.x
        y = h.y
        z = h.z
      } else {
        const p = courtAt(s, bl.a, bl.b)
        x = p.x
        z = p.z
        y = groundHeight(p.x, p.z) + Math.max(BALL_R, bl.y)
        if (bl.state !== 'hold') yaw += spin
      }
      place(first + i, x, y, z, yaw)
      last.balls.push({
        a: Math.round(bl.a * 100) / 100,
        b: Math.round(bl.b * 100) / 100,
        y: Math.round(bl.y * 100) / 100,
        state: bl.state,
      })
    })
    // 锁定圈：黄 / 红二选一，另一只收起
    const ringAt = (part: number, on: boolean) => {
      if (!on || !lock) return hide(part)
      const p = courtAt(s, lock.a, lock.b)
      place(part, p.x, groundHeight(p.x, p.z), p.z, performance.now() / 600)
    }
    ringAt(first + 2, !!lock && !lock.hot)
    ringAt(first + 3, !!lock && lock.hot)
    last.lock = lock ? lock.id : null
    pos.needsUpdate = true
    nrm.needsUpdate = true
  }
  render(0, null, null)

  glolCrowdTemplates().then(list => {
    if (disposed || list.length === 0) return
    const tpl = list.find(t => t.age === 0) ?? list[0]
    const rawTop = figureRest(tpl.geometry).top
    const scale = rawTop > 1e-4 ? KID_H / rawTop : 1
    const nextRest = figureRest(tpl.geometry, {scale})
    const foundArm = armOnSide(nextRest, -1)
    throwArm = foundArm === LIMB_NONE ? LIMB_ARM_R : foundArm

    const db = new Bucket()
    const dk = new Kit(db)
    dk.geo(0xffffff, figureGeometry(nextRest), 0, 0, 0, 0, 0, 0, 1, true)
    dk.geo(0xffffff, figureGeometry(nextRest), 0, 0, 0, 0, 0, 0, 1, true)
    extras(dk)
    const nextGeo = db.build() as THREE.BufferGeometry
    nextGeo.boundingSphere = sphere()

    const oldGeo = dgeo
    dgeo = nextGeo
    dyn.geometry = nextGeo
    oldGeo.dispose()

    pos = nextGeo.attributes.position as THREE.BufferAttribute
    nrm = nextGeo.attributes.normal as THREE.BufferAttribute
    basePos = Float32Array.from(pos.array as Float32Array)
    baseNrm = Float32Array.from(nrm.array as Float32Array)
    const n = nextRest.n
    counts = [n, n, ...partCounts]
    starts = startsOf(counts)
    first = 2
    rest = nextRest
    scratchP = new Float32Array(n * 3)
    scratchN = new Float32Array(n * 3)

    render(0, lastG, lastLock)
  })

  return {
    group,
    get triangles() {
      return triangleCount(court) + triangleCount(dyn)
    },
    obstacles: [],
    step: render,
    clear() {
      shownAt[0] = {a: -T, b: 0}
      shownAt[1] = {a: T, b: 0}
      shownPhi[0] = shownPhi[1] = ARM_IDLE
      render(0, null, null)
    },
    probe: () => ({balls: last.balls.map(b => ({...b})), kids: [...kidsShown], lock: last.lock}),
    dispose() {
      disposed = true
      cgeo.dispose()
      dgeo.dispose()
    },
  }
}
