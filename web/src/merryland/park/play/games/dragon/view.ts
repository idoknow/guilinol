/**
 * IDOK-644 V1 舞龙场景件（L2 · THREE）。
 *
 * 静态 1 网格（cutout 槽）：8 字阵线朱红虚线、起步石墩、堂鼓鼓架、两面龙旗。
 * 动态 1 网格（cutout 槽，CPU 每帧改顶点）：龙头 · 龙身布筒（过各杆顶的样条）· 背鳍 · 龙尾 · 每节木杆 · 鼓面。
 *   龙身节数 = 本局人数（3–8）：布筒的环一直是那么多，按节数重新分布在样条上，不增删顶点。
 * 没人时龙趴在起步石墩上（杆插墩里、龙身放低）；有人入座就从墩上拿起自己那节。
 * 色值只取 style/palette.ts（china + 正门金 / 黑）；不投影。
 */
import * as THREE from 'three'
import { Bucket, Kit, triangleCount } from '../../../../kit.ts'
import type { MldCircleObstacle } from '../../../../contract.ts'
import { MLD_LAND_PALETTE } from '../../../style/palette.ts'
import type { ToonSet } from '../../../style/toon.ts'
import type { MldTier } from '../../../core/types.ts'
import { groundHeight } from '../../../terrain.ts'
import { DRAGON, lobbySpot, type DragonCourt, type DragonFx, type DragonRoute } from './rules.ts'

const CN = MLD_LAND_PALETTE.china
const GT = MLD_LAND_PALETTE.gate
const RED = CN.primary[0]
const STONE = CN.primary[1]
const CREAM = CN.primary[3]
const GREEN = CN.roof[0]
const WOOD = CN.roof[1]
const EAVE = CN.accent[0]
const GOLD = GT.accent[1]
const BRIGHT = GT.accent[2]
const INK = GT.accent[3]

/** 一节木杆握在手里的高度、举起时龙身离地、趴墩时龙身离地。 */
const HAND_Y = 0.95
const HOLD_Y = 2.2
const REST_Y = 1.25
/** 布筒半径。 */
const BODY_R = 0.3

/** 场上每节此刻：谁举着（世界 xz + 朝向）；null = 杆插在墩上。 */
export interface DragonHolder {
  readonly x: number
  readonly z: number
  readonly hx: number
  readonly hz: number
}

export interface DragonPose {
  /** 龙身节数（3..segs）。 */
  readonly n: number
  readonly holders: readonly (DragonHolder | null)[]
  /** 正在舞（龙身有起伏）。 */
  readonly live: boolean
  /** 龙抬头小节。 */
  readonly rising: boolean
}

export interface DragonView {
  readonly group: THREE.Group
  readonly triangles: number
  readonly obstacles: readonly MldCircleObstacle[]
  step(dt: number, pose: DragonPose): void
  fx(fx: DragonFx): void
  dispose(): void
}

interface Rigid {
  readonly start: number
  readonly count: number
  readonly lp: Float32Array
  readonly ln: Float32Array
  readonly m: THREE.Matrix4
}

/** 龙头：局部 +z 朝前，原点在颈口（接布筒那一圈的圆心）。 */
function headGeo(k: Kit, mobile: boolean): void {
  const seg = mobile ? 6 : 8
  // 颅 + 上颚（金）、鼻球（朱）、下颚张嘴（朱）、白牙、舌
  k.box(GOLD, 0.62, 0.48, 0.62, 0, 0.06, 0.24)
  k.box(GOLD, 0.5, 0.2, 0.56, 0, 0.1, 0.78, 0, -0.12)
  k.ball(RED, 0.13, 0, 0.2, 1.04, seg, 5)
  k.box(RED, 0.44, 0.09, 0.5, 0, -0.17, 0.66, 0, 0.32)
  for (const x of [-0.17, 0.17]) k.cone(CREAM, 0.045, 0.12, 4, x, -0.06, 0.98, 0, 1, 1)
  k.box(EAVE, 0.16, 0.03, 0.34, 0, -0.1, 0.72, 0, 0.18)
  // 眼（白球 + 黑瞳）、绿眉
  for (const s of [-1, 1]) {
    k.ball(CREAM, 0.11, s * 0.2, 0.32, 0.46, seg, 5)
    k.ball(INK, 0.055, s * 0.21, 0.34, 0.55, 6, 4)
    k.box(GREEN, 0.2, 0.06, 0.16, s * 0.2, 0.45, 0.44, s * 0.25)
  }
  // 角：主枝向后上，分一小叉
  for (const s of [-1, 1]) {
    k.beam(BRIGHT, new THREE.Vector3(s * 0.14, 0.3, 0.12), new THREE.Vector3(s * 0.32, 0.82, -0.28), 0.06)
    k.beam(BRIGHT, new THREE.Vector3(s * 0.23, 0.56, -0.08), new THREE.Vector3(s * 0.42, 0.66, 0.02), 0.045)
  }
  // 须：鼻侧两根往后飘
  for (const s of [-1, 1]) k.beam(CREAM, new THREE.Vector3(s * 0.16, 0.12, 0.98), new THREE.Vector3(s * 0.62, 0.02, 0.6), 0.025)
  // 颔下白须、颈后朱红鬃（双面片）
  k.cone(CREAM, 0.1, 0.3, 4, 0, -0.42, 0.42, 0, 1, 0.6)
  const mane = mobile ? 5 : 7
  for (let i = 0; i < mane; i++) {
    const a = ((i / (mane - 1)) - 0.5) * 2.6
    k.plane(i % 2 ? EAVE : RED, 0.16, 0.5, Math.sin(a) * 0.3, 0.12 + Math.cos(a) * 0.22, -0.06, a * 0.3, 0.45)
  }
}

/** 龙尾：局部 +z 朝后（顺布筒方向往外），原点在最后一环。 */
function tailGeo(k: Kit): void {
  k.plane(RED, 0.5, 0.7, 0, 0.12, 0.3, 0, -1.2)
  k.plane(GOLD, 0.3, 0.55, 0.12, 0.2, 0.28, 0.3, -1.1)
  k.plane(GOLD, 0.3, 0.55, -0.12, 0.2, 0.28, -0.3, -1.1)
}

/** 堂鼓：四脚木架 + 朱红鼓身（鼓面单独做动态件）。 */
function drumStand(k: Kit, mobile: boolean): void {
  const seg = mobile ? 8 : 12
  for (const [x, z] of [[-0.5, -0.5], [0.5, -0.5], [-0.5, 0.5], [0.5, 0.5]] as const) {
    k.beam(WOOD, new THREE.Vector3(x * 1.1, 0, z * 1.1), new THREE.Vector3(x * 0.7, 0.62, z * 0.7), 0.07)
  }
  k.box(WOOD, 0.9, 0.06, 0.06, 0, 0.62, -0.35)
  k.box(WOOD, 0.9, 0.06, 0.06, 0, 0.62, 0.35)
  k.cyl(RED, 0.5, 0.56, 0.62, seg, 0, 0.62, 0)
  k.cyl(GOLD, 0.53, 0.53, 0.05, seg, 0, 0.66, 0)
  k.cyl(GOLD, 0.58, 0.58, 0.05, seg, 0, 1.18, 0)
  // 鼓槌搁在架边
  k.beam(WOOD, new THREE.Vector3(0.62, 1.0, -0.25), new THREE.Vector3(0.9, 0.7, -0.1), 0.04)
  k.beam(WOOD, new THREE.Vector3(0.62, 1.0, 0.25), new THREE.Vector3(0.9, 0.7, 0.1), 0.04)
}

/** 龙旗：旗杆 + 三角旗（朱底金边）。 */
function banner(k: Kit): void {
  k.cyl(WOOD, 0.06, 0.05, 4.2, 6, 0, 0, 0)
  k.ball(BRIGHT, 0.09, 0, 4.25, 0, 6, 4)
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute([0, 4.05, 0, 0, 2.75, 0, 1.25, 3.4, 0], 3))
  k.geo(RED, g)
  k.box(GOLD, 0.05, 1.3, 0.05, 0.03, 3.4, 0)
}

export function createDragonView(toon: ToonSet, tier: MldTier, court: DragonCourt, route: DragonRoute): DragonView {
  const mobile = tier === 'mobile'
  const S = DRAGON.segs
  const group = new THREE.Group()
  group.name = 'game:dragon'

  // ── 静态 ──
  const sb = new Bucket()
  const k = new Kit(sb)
  const dashL = 0.5
  const dashGap = mobile ? 1.1 : 0.85
  for (let s = 0; s < route.length - dashL; s += dashGap) {
    const p = route.at(s + dashL / 2)
    k.box(RED, 0.12, 0.02, dashL, p.x, groundHeight(p.x, p.z) + 0.02, p.z, Math.atan2(p.hx, p.hz))
  }
  const rests: { x: number; z: number; y: number; hx: number; hz: number }[] = []
  for (let i = 0; i < S; i++) {
    const p = lobbySpot(route, i)
    const y = groundHeight(p.x, p.z)
    rests.push({ x: p.x, z: p.z, y, hx: p.hx, hz: p.hz })
    k.block(STONE, 0.34, 0.2, 0.34, p.x, y, p.z, Math.atan2(p.hx, p.hz))
  }
  const [dx, dz] = court.drum
  const dy = groundHeight(dx, dz)
  const dYaw = Math.atan2(court.at[0] - dx, court.at[1] - dz)
  drumStand(k.at(dx, dy, dz, dYaw), mobile)
  const side = dYaw + Math.PI / 2
  const flags: [number, number][] = [-1, 1].map(s => [dx + Math.sin(side) * s * 1.6 - Math.sin(dYaw) * 0.5, dz + Math.cos(side) * s * 1.6 - Math.cos(dYaw) * 0.5])
  for (const [fx, fz] of flags) banner(k.at(fx, groundHeight(fx, fz), fz, dYaw + Math.PI / 2))
  const sg = sb.build()!
  const stat = new THREE.Mesh(sg, toon.slot('cutout', sg))
  stat.name = 'dragon:static'
  stat.matrixAutoUpdate = false
  stat.updateMatrix()
  group.add(stat)

  // ── 动态：刚体件（局部几何 + 骨矩阵）+ 布筒 / 背鳍（每帧重算） ──
  const pieces: { geo: THREE.BufferGeometry; m: THREE.Matrix4 }[] = []
  const rigidOf = (build: (k: Kit) => void): THREE.BufferGeometry => {
    const b = new Bucket()
    build(new Kit(b))
    return b.build()!
  }
  const headG = rigidOf(kk => headGeo(kk, mobile))
  const tailG = rigidOf(tailGeo)
  const poleG = rigidOf(kk => kk.cyl(WOOD, 0.035, 0.035, 1, mobile ? 5 : 6, 0, 0, 0, 0, 0, 0, true))
  const skinG = rigidOf(kk => {
    kk.cyl(CREAM, 0.5, 0.5, 0.03, mobile ? 10 : 14, 0, 0, 0)
    kk.ball(RED, 0.07, 0, 0.03, 0, 6, 4)
  })
  pieces.push({ geo: headG, m: new THREE.Matrix4() }, { geo: tailG, m: new THREE.Matrix4() })
  for (let i = 0; i < S; i++) pieces.push({ geo: poleG, m: new THREE.Matrix4() })
  pieces.push({ geo: skinG, m: new THREE.Matrix4() })

  const RAD = mobile ? 6 : 8
  const PER = mobile ? 3 : 5
  const RINGS = S * PER + 1
  const tubeV = (RINGS - 1) * RAD * 6
  const finV = (RINGS - 1) * 3
  let rigidV = 0
  for (const p of pieces) rigidV += p.geo.attributes.position.count
  const total = rigidV + tubeV + finV
  const pos = new Float32Array(total * 3)
  const nor = new Float32Array(total * 3)
  const col = new Float32Array(total * 3)
  const pha = new Float32Array(total)
  const rigids: Rigid[] = []
  let o = 0
  for (const p of pieces) {
    const P = p.geo.attributes.position.array as Float32Array
    const N = p.geo.attributes.normal.array as Float32Array
    const C = p.geo.attributes.color.array as Float32Array
    const n = P.length / 3
    col.set(C, o * 3)
    rigids.push({ start: o, count: n, lp: P, ln: N, m: p.m })
    o += n
  }
  const tube0 = o
  const fin0 = tube0 + tubeV
  // 布筒配色：背金、腹奶白，每 PER 环一道朱红箍（节与节之间）；背鳍朱红。
  const cGold = new THREE.Color(GOLD)
  const cBright = new THREE.Color(BRIGHT)
  const cCream = new THREE.Color(CREAM)
  const cRed = new THREE.Color(RED)
  const ringCol = (j: number, r: number): THREE.Color => {
    if (j % PER === 0 && j > 0 && j < RINGS - PER) return cRed
    const a = (r / RAD) * Math.PI * 2
    const up = Math.sin(a)
    if (up < -0.45) return cCream
    return (j + r) % 2 ? cGold : cBright
  }
  {
    let v = tube0
    for (let j = 0; j < RINGS - 1; j++) {
      for (let r = 0; r < RAD; r++) {
        const quad = [[j, r], [j + 1, r], [j + 1, r + 1], [j, r], [j + 1, r + 1], [j, r + 1]] as const
        for (const [jj, rr] of quad) {
          const c = ringCol(j, rr % RAD)
          col[v * 3] = c.r
          col[v * 3 + 1] = c.g
          col[v * 3 + 2] = c.b
          v++
        }
      }
    }
    for (let j = 0; j < (RINGS - 1) * 3; j++) {
      col[(fin0 + j) * 3] = cRed.r
      col[(fin0 + j) * 3 + 1] = cRed.g
      col[(fin0 + j) * 3 + 2] = cRed.b
    }
  }
  const dg = new THREE.BufferGeometry()
  const posA = new THREE.BufferAttribute(pos, 3)
  const norA = new THREE.BufferAttribute(nor, 3)
  posA.setUsage(THREE.DynamicDrawUsage)
  norA.setUsage(THREE.DynamicDrawUsage)
  dg.setAttribute('position', posA)
  dg.setAttribute('normal', norA)
  dg.setAttribute('color', new THREE.BufferAttribute(col, 3))
  dg.setAttribute('aPhase', new THREE.BufferAttribute(pha, 1))
  dg.boundingSphere = new THREE.Sphere(new THREE.Vector3(court.at[0], groundHeight(court.at[0], court.at[1]) + 2, court.at[1]), Math.hypot(court.a, court.b / 2) + 6)
  const dyn = new THREE.Mesh(dg, toon.slot('cutout', dg))
  dyn.name = 'dragon:body'
  group.add(dyn)
  for (const m of [stat, dyn]) {
    m.castShadow = false
    m.receiveShadow = false
  }
  for (const g of [headG, tailG, poleG, skinG]) g.dispose()

  // ── 每节杆的状态（xz 平滑跟手，y 弹簧起伏） ──
  const poles = rests.map(r => ({ x: r.x, z: r.z, gy: r.y, lift: 0, vel: 0, shown: true }))
  let drumPulse = 0
  let rearing = 0
  let finale = 0
  let clock = 0

  const v3 = new THREE.Vector3()
  const n3 = new THREE.Vector3()
  const nm = new THREE.Matrix3()
  const q = new THREE.Quaternion()
  const eul = new THREE.Euler(0, 0, 0, 'YXZ')
  const one = new THREE.Vector3(1, 1, 1)
  const sc = new THREE.Vector3()
  const writeRigid = (r: Rigid) => {
    nm.getNormalMatrix(r.m)
    for (let i = 0; i < r.count; i++) {
      v3.fromArray(r.lp, i * 3).applyMatrix4(r.m)
      n3.fromArray(r.ln, i * 3).applyMatrix3(nm).normalize()
      v3.toArray(pos, (r.start + i) * 3)
      n3.toArray(nor, (r.start + i) * 3)
    }
  }
  const setM = (m: THREE.Matrix4, x: number, y: number, z: number, yaw: number, pitch: number, s: THREE.Vector3 = one) => {
    eul.set(pitch, yaw, 0, 'YXZ')
    q.setFromEuler(eul)
    m.compose(v3.set(x, y, z), q, s)
  }

  // 样条控制点（杆顶 + 尾端），Catmull-Rom
  const cp = Array.from({ length: S + 1 }, () => new THREE.Vector3())
  const cr = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, d: THREE.Vector3, t: number, out: THREE.Vector3) => {
    const t2 = t * t
    const t3 = t2 * t
    out.set(
      0.5 * (2 * b.x + (-a.x + c.x) * t + (2 * a.x - 5 * b.x + 4 * c.x - d.x) * t2 + (-a.x + 3 * b.x - 3 * c.x + d.x) * t3),
      0.5 * (2 * b.y + (-a.y + c.y) * t + (2 * a.y - 5 * b.y + 4 * c.y - d.y) * t2 + (-a.y + 3 * b.y - 3 * c.y + d.y) * t3),
      0.5 * (2 * b.z + (-a.z + c.z) * t + (2 * a.z - 5 * b.z + 4 * c.z - d.z) * t2 + (-a.z + 3 * b.z - 3 * c.z + d.z) * t3),
    )
    return out
  }
  const centers = Array.from({ length: RINGS }, () => new THREE.Vector3())
  const tan = Array.from({ length: RINGS }, () => new THREE.Vector3())
  const radius = new Float32Array(RINGS)
  const ringPos = new Float32Array(RINGS * RAD * 3)
  const ringNor = new Float32Array(RINGS * RAD * 3)
  const up = new THREE.Vector3()
  const sideV = new THREE.Vector3()
  const WORLD_UP = new THREE.Vector3(0, 1, 0)
  const tmpA = new THREE.Vector3()
  const tmpB = new THREE.Vector3()

  const obstacles: MldCircleObstacle[] = [
    { kind: 'circle', x: dx, z: dz, r: 0.85, label: 'dragon-drum' },
    ...flags.map(([x, z]) => ({ kind: 'circle' as const, x, z, r: 0.2, label: 'dragon-flag' })),
  ]

  const view: DragonView = {
    group,
    triangles: 0,
    obstacles,
    step(dt, pose) {
      clock += dt
      const n = Math.max(3, Math.min(S, pose.n))
      const a = 1 - Math.exp(-12 * dt)
      drumPulse = Math.max(0, drumPulse - dt * 5)
      rearing += ((pose.rising ? 1 : 0) - rearing) * (1 - Math.exp(-4 * dt))
      finale = Math.max(0, finale - dt * 0.6)
      // 杆：有人举 = 跟手；没人 = 插回墩
      for (let i = 0; i < S; i++) {
        const p = poles[i]
        const h = pose.holders[i] ?? null
        p.shown = i < n
        const tx = h ? h.x + h.hx * 0.3 : rests[i].x
        const tz = h ? h.z + h.hz * 0.3 : rests[i].z
        p.x += (tx - p.x) * a
        p.z += (tz - p.z) * a
        p.gy = groundHeight(p.x, p.z)
        // 弹簧：举杆冲量往上弹，自己落回
        const acc = -70 * p.lift - 10 * p.vel
        p.vel += acc * dt
        p.lift += p.vel * dt
      }
      for (let i = 0; i < n; i++) {
        const p = poles[i]
        const held = !!pose.holders[i]
        const wave = pose.live ? Math.sin(clock * ((Math.PI * 2) / (DRAGON.beatS * 2)) - i * 0.85) * 0.18 : 0
        const rear = (rearing * 0.7 + finale * 0.9) * Math.max(0, 1 - i / n)
        cp[i].set(p.x, p.gy + (held ? HOLD_Y : REST_Y) + p.lift + wave + rear, p.z)
      }
      // 尾端：顺最后两杆方向再拖 1.3 m、低一点
      tmpA.subVectors(cp[n - 1], cp[n - 2]).setY(0)
      if (tmpA.lengthSq() < 1e-6) tmpA.set(-rests[n - 1].hx, 0, -rests[n - 1].hz)
      tmpA.normalize()
      cp[n].copy(cp[n - 1]).addScaledVector(tmpA, 1.3)
      cp[n].y -= 0.35
      // 布筒环：均匀铺在 [0, n] 段（最后一段是尾巴）
      for (let j = 0; j < RINGS; j++) {
        const u = (j / (RINGS - 1)) * n
        const seg = Math.min(n - 1, Math.floor(u))
        const t = u - seg
        const p0 = cp[Math.max(0, seg - 1)]
        const p1 = cp[seg]
        const p2 = cp[seg + 1]
        const p3 = cp[Math.min(n, seg + 2)]
        cr(p0, p1, p2, p3, t, centers[j])
        radius[j] = u <= n - 1 ? BODY_R * (j === 0 ? 0.92 : 1) : BODY_R * (1 - (u - (n - 1)) * 0.82)
      }
      for (let j = 0; j < RINGS; j++) {
        tan[j].subVectors(centers[Math.min(RINGS - 1, j + 1)], centers[Math.max(0, j - 1)]).normalize()
        sideV.crossVectors(tan[j], WORLD_UP).normalize()
        up.crossVectors(sideV, tan[j]).normalize()
        for (let r = 0; r < RAD; r++) {
          const ang = (r / RAD) * Math.PI * 2
          const cx = Math.cos(ang)
          const sy = Math.sin(ang)
          const o3 = (j * RAD + r) * 3
          const nx = sideV.x * cx + up.x * sy
          const ny = sideV.y * cx + up.y * sy
          const nz = sideV.z * cx + up.z * sy
          ringNor[o3] = nx
          ringNor[o3 + 1] = ny
          ringNor[o3 + 2] = nz
          ringPos[o3] = centers[j].x + (sideV.x * cx + up.x * sy * 1.15) * radius[j]
          ringPos[o3 + 1] = centers[j].y + (sideV.y * cx + up.y * sy * 1.15) * radius[j]
          ringPos[o3 + 2] = centers[j].z + (sideV.z * cx + up.z * sy * 1.15) * radius[j]
        }
      }
      let v = tube0
      for (let j = 0; j < RINGS - 1; j++) {
        for (let r = 0; r < RAD; r++) {
          const r1 = (r + 1) % RAD
          for (const [jj, rr] of [[j, r], [j + 1, r], [j + 1, r1], [j, r], [j + 1, r1], [j, r1]] as const) {
            const s3 = (jj * RAD + rr) * 3
            pos[v * 3] = ringPos[s3]
            pos[v * 3 + 1] = ringPos[s3 + 1]
            pos[v * 3 + 2] = ringPos[s3 + 2]
            nor[v * 3] = ringNor[s3]
            nor[v * 3 + 1] = ringNor[s3 + 1]
            nor[v * 3 + 2] = ringNor[s3 + 2]
            v++
          }
        }
      }
      // 背鳍：每段一片三角，立在背脊上往后斜
      const topR = Math.round(RAD / 4) % RAD
      for (let j = 0; j < RINGS - 1; j++) {
        const s0 = (j * RAD + topR) * 3
        const s1 = ((j + 1) * RAD + topR) * 3
        const h = j < RINGS - PER ? 0.24 : 0.12
        tmpA.fromArray(ringPos, s0)
        tmpB.fromArray(ringPos, s1)
        sideV.crossVectors(tan[j], WORLD_UP).normalize()
        const f = (fin0 + j * 3) * 3
        tmpA.toArray(pos, f)
        tmpB.toArray(pos, f + 3)
        pos[f + 6] = tmpB.x + WORLD_UP.x * h
        pos[f + 7] = tmpB.y + h
        pos[f + 8] = tmpB.z
        for (let q3 = 0; q3 < 3; q3++) sideV.toArray(nor, f + q3 * 3)
      }
      // 龙头：接第一环、朝布筒反方向（往前）
      tmpA.copy(tan[0]).negate()
      const hy = Math.atan2(tmpA.x, tmpA.z)
      const hp = -Math.asin(Math.max(-1, Math.min(1, tmpA.y))) - rearing * 0.35 - finale * 0.4 - Math.max(0, poles[0].lift) * 0.4
      setM(rigids[0].m, centers[0].x, centers[0].y - 0.04, centers[0].z, hy, hp)
      writeRigid(rigids[0])
      // 龙尾
      tmpA.copy(tan[RINGS - 1])
      setM(rigids[1].m, centers[RINGS - 1].x, centers[RINGS - 1].y, centers[RINGS - 1].z, Math.atan2(tmpA.x, tmpA.z), -Math.asin(Math.max(-1, Math.min(1, tmpA.y))))
      writeRigid(rigids[1])
      // 木杆：手高到龙身底（没用到的节缩成 0）
      for (let i = 0; i < S; i++) {
        const p = poles[i]
        const r = rigids[2 + i]
        if (!p.shown) {
          r.m.makeScale(0, 0, 0).setPosition(p.x, p.gy, p.z)
        } else {
          const y0 = p.gy + (pose.holders[i] ? HAND_Y : 0.18)
          const len = Math.max(0.2, cp[i].y - BODY_R - y0)
          setM(r.m, p.x, y0, p.z, 0, 0, sc.set(1, len, 1))
        }
        writeRigid(r)
      }
      // 鼓面：敲一下鼓一下
      const skin = rigids[2 + S]
      const kick = 1 + drumPulse * 0.08
      const skinY = dy + 1.21 + drumPulse * 0.03
      eul.set(0, dYaw, 0)
      q.setFromEuler(eul)
      skin.m.compose(v3.set(dx, skinY, dz), q, sc.set(kick, 1, kick))
      writeRigid(skin)
      posA.needsUpdate = true
      norA.needsUpdate = true
    },
    fx(fx) {
      if (fx.kind === 'beat') drumPulse = fx.big ? 1.4 : 1
      else if (fx.kind === 'hit') {
        const p = poles[fx.seg]
        if (!p) return
        p.vel += fx.grade === 'perfect' ? (fx.big ? 5.4 : 4.2) : fx.grade === 'good' ? 2.8 : -1.6
      } else if (fx.kind === 'finale' && fx.team) finale = 1
    },
    dispose() {
      group.removeFromParent()
    },
  }
  view.step(0, { n: S, holders: [], live: false, rising: false })
  return { ...view, triangles: triangleCount(group) }
}
