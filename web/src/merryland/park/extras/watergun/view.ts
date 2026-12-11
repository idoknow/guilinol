/**
 * IDOK-644 V1 水枪大战场景（L1 · THREE）：梦幻世界主路北侧平地上的一方水仗场。
 *
 * - 静态 1 网格（ctx.toon 共享材质）：蓝 / 粉两色半场铺地、矮围栏（门洞两处）、中线水渠、进口招牌门、出口门、
 *   6 座炮台底座、6 个泡泡靶架、两端队旗。
 * - 动态 1 网格（batch.ts 合批）：6 个炮头（跟着落点转）、6 个泡泡（挨水抖、破、再吹起）、7 道水柱（6 炮 + 鸭子回喷，
 *   每道几段拉伸方块沿抛物线流动）、水花粒子池、小黄鸭。
 * - 双档都是 2 DC；三角数见 PLAN.md。超出显示半径整组隐藏（index.ts）。
 */
import * as THREE from 'three'
import type { MldTier } from '../../core/types.ts'
import { Bucket, Kit, T, triangleCount } from '../../../kit.ts'
import type { ToonSet } from '../../style/toon.ts'
import { groundHeight } from '../../terrain.ts'
import { DynBatch, type DynPiece } from './batch.ts'
import { paintSign } from './sign.ts'
import { WG, type WaterFight } from './rules.ts'
import {
  BUBBLE_Y,
  BODY_Y,
  CHANNEL_HW,
  CHANNEL_V1,
  GATE_IN,
  GATE_OUT,
  POSTS,
  WG_NAME,
  WG_SITE,
  boardLocal,
  duckLocal,
  fenceSegs,
  sideOf,
  standLocal,
  teamOfPost,
  toWorld,
  turretLocal,
} from './site.ts'

const S = WG_SITE

const BLUE = 0x3f7fc4
const BLUE_LT = 0xc9dcea
const BLUE_BUB = 0x86c4ec
const PINK = 0xd9618f
const PINK_LT = 0xf1d6de
const PINK_BUB = 0xf4a3c2
const WHITE = 0xf5f1e8
const STONE = 0xd8d0c0
const STONE_DK = 0xa89c88
const WATER = 0x4fa9cf
const JET = 0xbfe6f5
const DROP = 0xdff4fb
const INK = 0x23466f
const YELLOW = 0xf4cb34
const ORANGE = 0xe9822a
const DARK = 0x37424c
const BRASS = 0xc59d48

const teamC = (t: 0 | 1) => (t === 0 ? BLUE : PINK)
/** 炮头转轴离地高 / 炮管长。 */
const PIVOT_Y = 0.86
const BARREL_L = 0.72

export interface WaterView {
  readonly group: THREE.Group
  readonly triangles: number
  clear(): void
  /** pos：NPC / 本机的世界位置（湿身水滴用）。 */
  step(dt: number, g: WaterFight | null): void
  /** 某个局部点（离地 y）的世界坐标（探针 / 飘分用）。 */
  worldOf(u: number, v: number, y: number): THREE.Vector3
  dispose(): void
}

const W = (u: number, v: number) => toWorld(S, u, v)
const gyL = (u: number, v: number) => {
  const [x, z] = W(u, v)
  return groundHeight(x, z)
}
/** 局部 (u, v) 处贴地的 kit：kit 局部 x = u、z = v。 */
const atL = (k: Kit, u: number, v: number, ry = 0, dy = 0) => {
  const [x, z] = W(u, v)
  return k.at(x, groundHeight(x, z) + dy, z, S.rot + ry)
}

/** 贴地铺面：u0..u1 × v0..v1 的网格，每个顶点贴地 + lift。 */
function padGeo(u0: number, u1: number, v0: number, v1: number, nu: number, nv: number, lift: number): THREE.BufferGeometry {
  const pos: number[] = []
  const P = (i: number, j: number) => {
    const u = u0 + ((u1 - u0) * i) / nu
    const v = v0 + ((v1 - v0) * j) / nv
    const [x, z] = W(u, v)
    return [x, groundHeight(x, z) + lift, z]
  }
  for (let i = 0; i < nu; i++) {
    for (let j = 0; j < nv; j++) {
      const a = P(i, j)
      const b = P(i + 1, j)
      const c = P(i + 1, j + 1)
      const d = P(i, j + 1)
      // 世界里 u 轴朝 −z、v 轴朝 +x：这样绕法法线朝上
      pos.push(...a, ...c, ...b, ...a, ...d, ...c)
    }
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.computeVertexNormals()
  if ((g.attributes.normal!.array as Float32Array)[1]! < 0) {
    // 绕反了就翻过来
    const arr = g.attributes.position!.array as Float32Array
    for (let t = 0; t < arr.length; t += 9) {
      for (let q = 0; q < 3; q++) {
        const tmp = arr[t + 3 + q]!
        arr[t + 3 + q] = arr[t + 6 + q]!
        arr[t + 6 + q] = tmp
      }
    }
    g.computeVertexNormals()
  }
  return g
}

function fence(k0: Kit, mobile: boolean): void {
  const step = mobile ? 2.4 : 1.25
  const top = 0.72
  for (const [a, b] of fenceSegs(S)) {
    const len = Math.hypot(b[0] - a[0], b[1] - a[1])
    const n = Math.max(1, Math.round(len / step))
    let prev: THREE.Vector3[] | null = null
    for (let i = 0; i <= n; i++) {
      const u = a[0] + ((b[0] - a[0]) * i) / n
      const v = a[1] + ((b[1] - a[1]) * i) / n
      const team = u < 0 ? 0 : 1
      const [x, z] = W(u, v)
      const y = groundHeight(x, z)
      k0.box(WHITE, 0.1, top, 0.1, x, y + top / 2, z, S.rot)
      if (!mobile) k0.box(teamC(team), 0.15, 0.08, 0.15, x, y + top + 0.04, z, S.rot)
      const hi = new THREE.Vector3(x, y + top - 0.08, z)
      const lo = new THREE.Vector3(x, y + 0.3, z)
      if (prev) {
        k0.beam(teamC(team), prev[0]!, hi, 0.07, 0.05)
        if (!mobile) k0.beam(WHITE, prev[1]!, lo, 0.05, 0.04)
      }
      prev = [hi, lo]
    }
  }
}

function gate(k0: Kit, g: readonly [number, number], sign: boolean, mobile: boolean): void {
  const mid = (g[0] + g[1]) / 2
  const w = g[1] - g[0]
  for (const u of g) {
    const k = atL(k0, u, S.H)
    k.block(WHITE, 0.16, 2.35, 0.16, 0, 0, 0)
    k.cyl(u < 0 ? BLUE : PINK, 0.12, 0.12, 0.1, mobile ? 6 : 8, 0, 2.35, 0)
  }
  // 门楣：kit 转半圈，局部 −z 朝园路（+v），招牌字落在门楣外侧面
  const k = atL(k0, mid, S.H, Math.PI)
  k.box(sign ? WHITE : STONE, w + 0.42, 0.5, 0.1, 0, 2.18, 0)
  k.box(sign ? BLUE : PINK, w + 0.5, 0.07, 0.14, 0, 2.46, 0)
  k.box(sign ? PINK : BLUE, w + 0.5, 0.07, 0.14, 0, 1.9, 0)
  if (sign) paintSign(k, WG_NAME, INK, mobile ? 18 : 26, 0.34, 2.18, -0.056)
  else {
    // 出口门楣：一滴水的轮廓（两块斜板 + 圆底）
    k.box(WATER, 0.06, 0.2, 0.02, -0.05, 2.25, -0.06, 0, 0, 0.5)
    k.box(WATER, 0.06, 0.2, 0.02, 0.05, 2.25, -0.06, 0, 0, -0.5)
    k.cyl(WATER, 0.1, 0.1, 0.02, 7, 0, 2.12, -0.05, 0, Math.PI / 2)
  }
}

function channel(k0: Kit, mobile: boolean): void {
  const v0 = -S.H
  const v1 = CHANNEL_V1
  const len = v1 - v0
  const parts = mobile ? 2 : 4
  for (let p = 0; p < parts; p++) {
    const a = v0 + (len * p) / parts
    const l = len / parts
    const k = atL(k0, 0, a + l / 2)
    for (const s of [-1, 1]) k.block(STONE, 0.14, 0.24, l + 0.005, s * (CHANNEL_HW + 0.07), 0, 0)
    k.box(WATER, CHANNEL_HW * 2 + 0.02, 0.04, l + 0.01, 0, 0.15, 0)
    k.box(STONE_DK, CHANNEL_HW * 2, 0.02, l, 0, 0.03, 0)
  }
  const k = atL(k0, 0, v1 + 0.07)
  k.block(STONE, CHANNEL_HW * 2 + 0.28, 0.26, 0.14, 0, 0, 0)
  // 西头出水口：围栏上一截铜管
  const kp = atL(k0, 0, -S.H + 0.12)
  kp.block(STONE, 0.5, 0.55, 0.16, 0, 0, 0)
  kp.cyl(BRASS, 0.06, 0.06, 0.3, 6, 0, 0.42, -0.02, 0, Math.PI / 2)
}

function turretBase(k: Kit, team: 0 | 1, mobile: boolean): void {
  const seg = mobile ? 6 : 8
  k.cyl(STONE, 0.4, 0.33, 0.12, seg, 0, 0, 0)
  k.cyl(WHITE, 0.26, 0.22, 0.56, seg, 0, 0.1, 0)
  k.cyl(teamC(team), 0.27, 0.27, 0.08, seg, 0, 0.5, 0)
  // 水箱 + 水管（站岗位一侧）
  if (!mobile) {
    k.cyl(teamC(team), 0.16, 0.16, 0.5, 6, 0.0, 0, -0.55)
    k.cyl(WHITE, 0.17, 0.17, 0.05, 6, 0.0, 0.48, -0.55, 0, 0, 0, true)
  }
}

function boardStand(k: Kit, team: 0 | 1, mobile: boolean): void {
  k.cyl(teamC(team), 0.3, 0.34, 0.08, mobile ? 6 : 7, 0, 0, 0)
  k.cyl(WHITE, 0.045, 0.045, BUBBLE_Y - 0.4, 5, 0, 0.06, 0)
  // 圈框：面朝 ±u（kit 局部 x），泡泡吹在圈里
  const ring = new THREE.TorusGeometry(0.5, 0.045, mobile ? 3 : 4, mobile ? 8 : 12)
  k.geo(teamC(team), ring, 0, BUBBLE_Y, 0, Math.PI / 2)
  k.box(WHITE, 0.08, 0.1, 0.16, 0, BUBBLE_Y - 0.53, 0)
}

function flag(k: Kit, team: 0 | 1, out: number): void {
  k.cyl(WHITE, 0.05, 0.04, 2.6, 5, 0, 0, 0)
  k.ball(teamC(team), 0.08, 0, 2.64, 0, 6, 4)
  k.box(teamC(team), 0.04, 0.42, 0.7, 0, 2.3, 0.36 * out)
  k.box(WHITE, 0.045, 0.1, 0.5, 0, 2.3, 0.3 * out)
}

function duckBody(k: Kit, mobile: boolean): void {
  const w = mobile ? 6 : 8
  k.ball(YELLOW, 0.2, 0, 0.09, 0, w, 5, 0.72, 1, 1.25)
  k.ball(YELLOW, 0.12, 0, 0.27, 0.15, w, 5)
  k.box(ORANGE, 0.1, 0.05, 0.12, 0, 0.25, 0.28)
  k.box(DARK, 0.03, 0.04, 0.03, -0.075, 0.31, 0.22)
  k.box(DARK, 0.03, 0.04, 0.03, 0.075, 0.31, 0.22)
  k.box(YELLOW, 0.1, 0.12, 0.08, 0, 0.18, -0.24, 0, -0.6)
}

function turretHead(k: Kit, team: 0 | 1, mobile: boolean): void {
  const seg = mobile ? 6 : 8
  // 转轴在原点；炮管沿 +z
  k.box(teamC(team), 0.3, 0.2, 0.3, 0, -0.06, 0)
  k.cyl(WHITE, 0.11, 0.09, BARREL_L, seg, 0, 0, -0.12, 0, Math.PI / 2)
  if (!mobile) {
    k.cyl(teamC(team), 0.12, 0.12, 0.08, seg, 0, 0, 0.3, 0, Math.PI / 2)
    k.cyl(DARK, 0.06, 0.07, 0.1, 6, 0, 0, BARREL_L - 0.14, 0, Math.PI / 2)
  }
  // 两个握把朝站岗位（−z）
  for (const s of [-1, 1]) k.box(DARK, 0.05, 0.05, 0.24, s * 0.17, -0.02, -0.26)
}

interface Jet {
  readonly segs: DynPiece[]
  reach: number
  flow: number
  on: boolean
}

interface Drop {
  readonly p: DynPiece
  readonly pos: THREE.Vector3
  readonly v: THREE.Vector3
  life: number
}

export function createWaterView(toon: ToonSet, tier: MldTier): WaterView {
  const mobile = tier === 'mobile'
  const group = new THREE.Group()
  group.name = 'extra:watergun'

  // ── 静态 ──
  const sb = new Bucket()
  const k0 = new Kit(sb)
  const nu = mobile ? 3 : 5
  const nv = mobile ? 4 : 6
  k0.geo(BLUE_LT, padGeo(-S.L, -CHANNEL_HW - 0.14, -S.H, S.H, nu, nv, 0.035))
  k0.geo(PINK_LT, padGeo(CHANNEL_HW + 0.14, S.L, -S.H, S.H, nu, nv, 0.035))
  k0.geo(WHITE, padGeo(-CHANNEL_HW - 0.14, CHANNEL_HW + 0.14, CHANNEL_V1, S.H, 1, 2, 0.036))
  // 进出口门外一小块踏步
  for (const g of [GATE_IN, GATE_OUT]) k0.geo(STONE, padGeo(g[0] - 0.1, g[1] + 0.1, S.H, S.H + 1.2, 1, 1, 0.03))
  fence(k0, mobile)
  gate(k0, GATE_IN, true, mobile)
  gate(k0, GATE_OUT, false, mobile)
  channel(k0, mobile)
  for (let i = 0; i < POSTS; i++) {
    const team = teamOfPost(i)
    const [tu, tv] = turretLocal(i)
    turretBase(atL(k0, tu, tv, sideOf(team) > 0 ? Math.PI / 2 : -Math.PI / 2), team, mobile)
    const [bu, bv] = boardLocal(i)
    boardStand(atL(k0, bu, bv), team, mobile)
  }
  for (const team of [0, 1] as const) {
    const sg = sideOf(team)
    for (const v of mobile ? [0] : [-S.H + 0.4, S.H - 0.4]) flag(atL(k0, sg * (S.L + 0.45), v), team, sg)
  }
  const sg0 = sb.build()!
  const stat = new THREE.Mesh(sg0, toon.slot('toon', sg0))
  stat.name = 'watergun:static'
  stat.matrixAutoUpdate = false
  group.add(stat)

  // ── 动态 ──
  const batch = new DynBatch()
  const heads = Array.from({ length: POSTS }, (_, i) => batch.draw(k => turretHead(k, teamOfPost(i), mobile)))
  const bubbles = Array.from({ length: POSTS }, (_, i) =>
    batch.draw(k => {
      k.ball(teamOfPost(i) === 0 ? BLUE_BUB : PINK_BUB, 0.42, 0, 0, 0, mobile ? 6 : 10, mobile ? 4 : 7)
      if (!mobile) k.ball(WHITE, 0.09, 0.12, 0.2, 0.22, 5, 4)
    }),
  )
  const K = mobile ? 4 : 6
  const jets: Jet[] = Array.from({ length: POSTS + 1 }, () => ({
    // 不封口六棱管段（沿 +z，长 1、径 1）：比方块更像一股水，三角数和方块一样。
    segs: Array.from({ length: K }, () => batch.draw(k => k.cyl(JET, 0.5, 0.5, 1, 6, 0, 0, -0.5, 0, Math.PI / 2, 0, true))),
    reach: 0,
    flow: 0,
    on: false,
  }))
  const drops: Drop[] = Array.from({ length: mobile ? 12 : 24 }, () => ({
    p: batch.draw(k => k.geo(DROP, new THREE.OctahedronGeometry(0.055))),
    pos: new THREE.Vector3(),
    v: new THREE.Vector3(),
    life: 0,
  }))
  const duckP = batch.draw(k => duckBody(k, mobile))
  const dyn = batch.build(g => toon.slot('toon', g), 'watergun:dynamic')
  group.add(dyn)

  let dropNext = 0
  let clock = 0
  const m4 = new THREE.Matrix4()
  const v3 = new THREE.Vector3()
  const ax = new THREE.Vector3()
  const ay = new THREE.Vector3()
  const az = new THREE.Vector3()
  const UP = new THREE.Vector3(0, 1, 0)
  const nozzle = new THREE.Vector3()
  const end = new THREE.Vector3()
  const bub = bubbles.map(() => ({ s: 1, burst: 0 }))
  const duckY0 = gyL(0, 0) + 0.15
  const duckLast = new THREE.Vector3()
  let duckYaw = 0
  const used: boolean[] = Array.from({ length: POSTS }, () => false)

  const worldOf = (u: number, v: number, y: number) => {
    const [x, z] = W(u, v)
    return new THREE.Vector3(x, groundHeight(x, z) + y, z)
  }

  const spawn = (p: THREE.Vector3, speed: number, up: number) => {
    const d = drops[dropNext]!
    dropNext = (dropNext + 1) % drops.length
    const a = Math.random() * Math.PI * 2 // rng:visual
    d.pos.copy(p)
    d.v.set(Math.sin(a) * speed * (0.4 + Math.random() * 0.6), up * (0.6 + Math.random() * 0.6), Math.cos(a) * speed * (0.4 + Math.random() * 0.6)) // rng:visual
    d.life = 0.45 + Math.random() * 0.25 // rng:visual
  }

  /** 一道水柱：nozzle → end 抛物线，K 段拉伸方块沿线流动；reach < 1 时只画到 reach。 */
  const drawJet = (j: Jet, from: THREE.Vector3, to: THREE.Vector3, dt: number, on: boolean) => {
    j.on = on
    j.reach = Math.max(0, Math.min(1, j.reach + (on ? dt * 5 : -dt * 4)))
    j.flow = (j.flow + dt * 3.2) % 1
    if (j.reach <= 0) {
      for (const s of j.segs) s.hide()
      return
    }
    const d = from.distanceTo(to)
    const apex = 0.25 + d * 0.06
    const pt = (t: number, out: THREE.Vector3) => out.lerpVectors(from, to, t).addScaledVector(UP, 4 * apex * t * (1 - t))
    const tail = on ? 0 : 1 - j.reach
    const head = on ? j.reach : 1
    for (let i = 0; i < K; i++) {
      const s = j.segs[i]!
      let t0 = (i + j.flow) / K
      let t1 = t0 + 0.92 / K
      t0 = Math.max(t0, tail)
      t1 = Math.min(t1, head, 1)
      if (t1 - t0 < 0.01) {
        s.hide()
        continue
      }
      pt(t0, ax)
      pt(t1, ay)
      az.subVectors(ay, ax)
      const len = az.length()
      az.normalize()
      v3.crossVectors(UP, az)
      if (v3.lengthSq() < 1e-6) v3.set(1, 0, 0)
      v3.normalize()
      const w = 0.1 + 0.12 * ((t0 + t1) / 2)
      const yv = new THREE.Vector3().crossVectors(az, v3)
      m4.makeBasis(v3.multiplyScalar(w), yv.multiplyScalar(w), az.clone().multiplyScalar(len * 1.08))
      m4.setPosition((ax.x + ay.x) / 2, (ax.y + ay.y) / 2, (ax.z + ay.z) / 2)
      s.set(m4)
    }
  }

  const hideAll = () => {
    for (const j of jets) {
      j.reach = 0
      for (const s of j.segs) s.hide()
    }
    for (const d of drops) {
      d.life = 0
      d.p.hide()
    }
  }

  const rest = () => {
    for (let i = 0; i < POSTS; i++) {
      const [tu, tv] = turretLocal(i)
      const p = worldOf(tu, tv, PIVOT_Y)
      const sg = sideOf(teamOfPost(i))
      const [dx, dz] = [W(-sg, 0)[0] - W(0, 0)[0], W(-sg, 0)[1] - W(0, 0)[1]]
      heads[i]!.set(T(p.x, p.y, p.z, Math.atan2(dx, dz), -0.12))
      const [bu, bv] = boardLocal(i)
      const b = worldOf(bu, bv, BUBBLE_Y)
      bubbles[i]!.set(T(b.x, b.y, b.z))
      bub[i]!.s = 1
    }
    const [du, dv] = duckLocal(S, 0)
    const d = worldOf(du, dv, 0)
    duckP.set(T(d.x, duckY0, d.z, 0))
  }
  rest()
  hideAll()
  batch.flush()

  return {
    group,
    get triangles() {
      return triangleCount(group)
    },
    worldOf,
    clear() {
      rest()
      hideAll()
    },
    step(dt, g) {
      clock += dt
      if (g) {
        // 炮头 + 水柱
        used.fill(false)
        for (const s of g.shooters.values()) {
          const i = s.post
          used[i] = true
          const [tu, tv] = turretLocal(i)
          const piv = worldOf(tu, tv, PIVOT_Y)
          const hit = s.hit
          const yEnd = hit === 'board' ? BUBBLE_Y : hit === 'man' ? BODY_Y : hit === 'duck' ? 0.25 : 0.06
          const aim = worldOf(s.aim[0], s.aim[1], yEnd)
          const dx = aim.x - piv.x
          const dz = aim.z - piv.z
          const yaw = Math.atan2(dx, dz)
          const dist = Math.hypot(dx, dz)
          const pitch = s.mounted ? 0.16 + dist * 0.022 : -0.12
          m4.copy(T(piv.x, piv.y, piv.z, yaw, -pitch))
          heads[i]!.set(m4)
          nozzle.set(0, 0, BARREL_L - 0.06).applyMatrix4(m4)
          const on = g.spraying(s.id)
          drawJet(jets[i]!, nozzle, aim, dt, on)
          if (on && jets[i]!.reach > 0.9 && Math.random() < dt * (mobile ? 10 : 18)) spawn(aim, 1.6, 2.2) // rng:visual
          // 被浇：头顶淋水
          if (s.stun > 0 && Math.random() < dt * 10) { // rng:visual
            const [su, sv] = standLocal(i)
            spawn(worldOf(su, sv, 1.9), 0.5, 0.4)
          }
        }
        for (let i = 0; i < POSTS; i++) {
          if (used[i]) continue
          jets[i]!.reach = 0
          for (const sgm of jets[i]!.segs) sgm.hide()
        }
        // 泡泡：挨水抖、破了收起、重新吹起
        for (const b of g.boards) {
          const p = bubbles[b.i]!
          const st = bub[b.i]!
          const [bu, bv] = b.at
          const c = worldOf(bu, bv, BUBBLE_Y)
          if (b.pop >= 0) {
            if (st.burst === 0) {
              st.burst = 1
              for (let n = 0; n < (mobile ? 5 : 9); n++) spawn(c, 2.6, 2.4)
            }
            const grow = Math.max(0, (b.pop - 2.6) / 1.4)
            if (grow <= 0) p.hide()
            else p.set(T(c.x, c.y, c.z, 0, 0, 0, grow, grow, grow))
            continue
          }
          st.burst = 0
          const w = b.wob > 0 ? Math.sin(clock * 40) * 0.08 * (b.wob / 0.3) : 0
          const hurt = 1 - b.hp / WG.boardHp
          const breathe = 1 + Math.sin(clock * 2.2 + b.i) * 0.025
          p.set(T(c.x, c.y + Math.sin(clock * 1.7 + b.i) * 0.03, c.z, clock * 0.3, 0, 0, breathe * (1 + w + hurt * 0.12), breathe * (1 - w), breathe * (1 + w)))
        }
        // 小黄鸭
        const dk = g.duck
        const dw = worldOf(dk.u, dk.v, 0)
        let dy = duckY0 + Math.sin(clock * 3.1) * 0.02
        const mvx = dw.x - duckLast.x
        const mvz = dw.z - duckLast.z
        if (Math.hypot(mvx, mvz) > 1e-4) duckYaw = Math.atan2(mvx, mvz)
        duckLast.copy(dw)
        let yaw = duckYaw
        let tilt = dk.flinch > 0 ? Math.sin(clock * 50) * 0.25 : 0
        const q = dk.squirt
        if (q) {
          const t = worldOf(q.at[0], q.at[1], 0)
          yaw = Math.atan2(t.x - dw.x, t.z - dw.z)
          tilt = -0.35
          const beak = new THREE.Vector3(0, 0.25, 0.32).applyMatrix4(T(dw.x, dy, dw.z, yaw, tilt))
          const tgt = worldOf(q.at[0], q.at[1], BODY_Y + 0.3)
          drawJet(jets[POSTS]!, beak, tgt, dt, q.t < 1.0)
          if (q.t > 0.35 && q.t < 1.0 && Math.random() < dt * 14) spawn(tgt, 1.2, 1.6) // rng:visual
        } else drawJet(jets[POSTS]!, nozzle, nozzle, dt, false)
        if (dk.dive > 0) {
          // 叫一声扎下去，潜一会儿再浮上来
          const left = dk.dive
          const sink = Math.min(1, (WG.duckDiveS - left) / 0.5)
          const rise = Math.max(0, 1 - left / 0.6)
          const k = Math.max(0, sink - rise)
          dy -= k * 0.5
          tilt = 0.9 * k
          if (k >= 0.99) duckP.hide()
          else duckP.set(T(dw.x, dy, dw.z, yaw, tilt))
        } else duckP.set(T(dw.x, dy, dw.z, yaw, tilt))
      }
      for (const d of drops) {
        if (d.life <= 0) continue
        d.life -= dt
        if (d.life <= 0) {
          d.p.hide()
          continue
        }
        d.v.y -= 9.5 * dt
        d.pos.addScaledVector(d.v, dt)
        d.p.set(T(d.pos.x, d.pos.y, d.pos.z, d.life * 7, d.life * 4))
      }
      batch.flush()
    },
    dispose() {
      batch.dispose()
      stat.geometry.dispose()
      group.removeFromParent()
    },
  }
}
