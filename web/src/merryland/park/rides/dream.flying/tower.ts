/**
 * 高空飞翔塔本体（片区 lands/dream/rides.ts flyingTower 转进来；对照 harvest_v3/04_dreamworld 实拍）：
 * 塔脚天空壁画方箱 → 细长橘红方桁架（4 根圆管角柱 + 横档 + X 斜撑）→ 塔顶镂空球笼 + 尖顶航标灯；
 * 运转层骨：桁架轴套 + 16 根上扬放射桁架臂（上下弦 + 腹杆），挂 16 只 V 形双链蓝紫双人吊椅（InstancedMesh）。
 *
 * 挂点几何与 seat.ts 互锁（PIV 5.9 / CH 6.8 / HUB0 7.75 / TRAV = 塔冠 − 6 − HUB0），改这里要同步 seat.ts 与单测。
 * 塔脚方箱外角半径 ≤ 4.03 m：上座走道 4.75、离座走道 4.45 都在外面。
 */
import * as THREE from 'three'
import {MLD_SITES} from '../../../contract.ts'
import {flyingAngle, flyingLift, flyingTilt, rideBone, rideHeightK, rideStatic} from '../../life/rides.ts'
import {registerSeat} from '../../life/seats.ts'
import {booth, geoOf} from '../../kits/ride-parts-west-dream.ts'
import {atlasRemap, bm, faceRoad, glow, place, shade, signBoard, type ParkBuild} from '../../kits/legacy.ts'
import {MLD_LAND_TONES} from '../../style/palette.ts'
import flyingFlow from './flow.ts'
import {flyingSeat} from './seat.ts'

/** 挂点平面静止高（座面离站台 0.55 m）。 */
export const FLY_HUB0 = 7.75
/** 挂点半径（m）。 */
export const FLY_PIV = 5.9
const CH = 6.8
const N = 16
/** 塔身方桁架半宽（m）：外角 + 管径 ≈ 2.0，轴套 2.4 套得进。 */
const HW = 1.3
/** 塔脚方箱半宽 / 高（m）。 */
const BOX_HW = 2.8
const BOX_H = 4.2
const DECK = 0.4

const RED = 0xc8302a
const BLUE = 0x2f58c4
const VIOLET = 0x6a44b8
const STEEL = 0x8a9098
const SKY = 0x3f9fe8
const CREAM = 0xf2ead8

export function flyingTowerBuild(b: ParkBuild): void {
  const s = MLD_SITES.flyingTower
  const p = place(b, 'dream', s.x, s.z, faceRoad(s.x, s.z, 12))
  const mob = b.toon.tier !== 'desktop'
  const k = p.k.on(rideStatic(b))
  const OR = MLD_LAND_TONES.dream.flyingTruss
  const H = 50 * rideHeightK('flyingTower')
  const top = H - 6

  // ── 塔脚天空壁画方箱：下段贴「天空白云青山」图集带（原生 4:1 微拉），上段同色天蓝，白檐 + 红腰线
  const y0 = DECK
  k.block(SKY, BOX_HW * 2, BOX_H, BOX_HW * 2, 0, y0, 0)
  k.block(CREAM, BOX_HW * 2 + 0.24, 0.26, BOX_HW * 2 + 0.24, 0, y0 + BOX_H, 0)
  k.block(RED, BOX_HW * 2 + 0.06, 0.12, BOX_HW * 2 + 0.06, 0, y0 + BOX_H - 0.3, 0)
  k.block(0x4a5058, BOX_HW * 2 + 0.1, 0.24, BOX_HW * 2 + 0.1, 0, y0, 0)
  const bandH = (BOX_HW * 2) / 3.2
  for (let f = 0; f < 4; f++) {
    const ry = (f * Math.PI) / 2
    const g = atlasRemap(new THREE.PlaneGeometry(BOX_HW * 2, bandH), 'skyBand')
    p.sign.geo(0xffffff, g, Math.sin(ry) * (BOX_HW + 0.012), y0 + 0.24 + bandH / 2, Math.cos(ry) * (BOX_HW + 0.012), ry)
  }

  // ── 塔身：4 根圆管角柱 + 每层横档 + X 斜撑（移动档单斜撑、层距加倍）
  const legY0 = y0 + BOX_H
  const legY1 = top - 0.6
  const corners: readonly (readonly [number, number])[] = [
    [-HW, -HW],
    [HW, -HW],
    [HW, HW],
    [-HW, HW],
  ]
  for (const [x, z] of corners) k.cyl(OR, 0.17, 0.17, legY1 - legY0, 6, x, legY0, z)
  const levels = Math.round((legY1 - legY0) / (mob ? 5.4 : 2.7))
  const dy = (legY1 - legY0) / levels
  for (let j = 0; j <= levels; j++) {
    const ya = legY0 + j * dy
    for (let f = 0; f < 4; f++) {
      const [ax, az] = corners[f]
      const [cx, cz] = corners[(f + 1) % 4]
      bm(k, OR, ax, ya, az, cx, ya, cz, j % 4 === 0 ? 0.2 : 0.12)
      if (j === levels) continue
      const yb = ya + dy
      if (mob) {
        if ((j + f) % 2) bm(k, OR, ax, ya, az, cx, yb, cz, 0.1)
        else bm(k, OR, cx, ya, cz, ax, yb, az, 0.1)
      } else {
        bm(k, OR, ax, ya, az, cx, yb, cz, 0.08)
        bm(k, OR, cx, ya, cz, ax, yb, az, 0.08)
      }
    }
  }

  // ── 塔顶：镂空球笼（纬圈 + 经线）+ 内芯 + 尖顶 + 航标灯
  const bc = top + 1.6
  const BR = 2.3
  const lats = mob ? [-0.5, 0, 0.5] : [-0.75, -0.4, 0, 0.4, 0.75]
  for (const u of lats) {
    const r = BR * Math.sqrt(1 - u * u)
    k.cyl(OR, r, r, 0.14, mob ? 10 : 16, 0, bc + u * BR - 0.07, 0, 0, 0, 0, true)
  }
  const mer = mob ? 6 : 10
  const segs = mob ? 4 : 6
  for (let i = 0; i < mer; i++) {
    const a = (i / mer) * Math.PI * 2
    for (let j = 0; j < segs; j++) {
      const t0 = -Math.PI / 2 + (j / segs) * Math.PI
      const t1 = -Math.PI / 2 + ((j + 1) / segs) * Math.PI
      bm(
        k,
        OR,
        Math.sin(a) * Math.cos(t0) * BR,
        bc + Math.sin(t0) * BR,
        Math.cos(a) * Math.cos(t0) * BR,
        Math.sin(a) * Math.cos(t1) * BR,
        bc + Math.sin(t1) * BR,
        Math.cos(a) * Math.cos(t1) * BR,
        0.09,
      )
    }
  }
  k.ball(0xa8401c, 1.0, 0, bc, 0, mob ? 8 : 10, mob ? 5 : 7)
  k.cyl(OR, 0.32, 0.1, H - 0.6 - (bc + BR), 6, 0, bc + BR, 0)
  k.ball(RED, 0.28, 0, H - 0.5, 0, 6, 4)

  // ── 运转层骨：轴套 + 16 根上扬放射桁架臂（挂点平面 y = 0，挂点 r = PIV）
  const TRAV = top - 6 - FLY_HUB0
  const lift = (t: number) => FLY_HUB0 + flyingLift(t) * TRAV
  const hk = rideBone(b, 'flyingTower', k.m, (t, m) => {
    m.makeRotationY(flyingAngle(t)).setPosition(0, lift(t), 0)
  })
  hk.cyl(OR, 2.5, 2.5, 0.5, 16, 0, -1.25, 0)
  hk.cyl(OR, 2.3, 2.3, 0.36, 16, 0, 1.38, 0)
  hk.cyl(0xf2c21a, 2.52, 2.52, 0.1, 16, 0, -0.9, 0, 0, 0, 0, true)
  for (let i = 0; i < 8; i++) {
    const a = ((i + 0.5) / 8) * Math.PI * 2
    bm(hk, OR, Math.sin(a) * 2.42, -0.8, Math.cos(a) * 2.42, Math.sin(a) * 2.28, 1.4, Math.cos(a) * 2.28, 0.16)
  }
  const tip = FLY_PIV + 0.15
  for (let i = 0; i < N; i++) {
    const a = (i / N) * Math.PI * 2
    const sx = Math.sin(a)
    const sz = Math.cos(a)
    bm(hk, OR, sx * 2.5, -1.0, sz * 2.5, sx * tip, 0.05, sz * tip, 0.22)
    bm(hk, OR, sx * 2.3, 1.55, sz * 2.3, sx * tip, 0.2, sz * tip, 0.15)
    if (!mob) {
      for (const r of [3.7, 4.9]) {
        const f = (r - 2.4) / (tip - 2.4)
        bm(hk, OR, sx * r, -1.0 + 1.05 * f, sz * r, sx * r, 1.55 - 1.35 * f, sz * r, 0.08)
      }
    }
    hk.box(RED, 0.34, 0.34, 0.34, sx * tip, 0.12, sz * tip, a)
  }

  // ── 16 只双人吊椅：InstancedMesh（+1 DC）；局部系 = 挂点，+x 径向朝外，−z = 前进方向；座面在挂点下 CH
  const seatGeo = geoOf(r => {
    r.box(STEEL, 0.22, 0.16, 0.22, 0, -0.08, 0)
    const hy = -CH + 0.52
    for (const e of [-1, 1])
      r.beam(STEEL, new THREE.Vector3(0, -0.12, 0), new THREE.Vector3(e * 0.63, hy, 0.02), mob ? 0.05 : 0.035)
    const st = r.at(0, -CH, 0, Math.PI)
    // 座盆（座面 + 两侧扶手板）+ 紫靠背 + 脚踏 + 黄护杠
    st.box(BLUE, 1.32, 0.14, 0.56, 0, -0.03, 0)
    st.box(VIOLET, 1.32, 0.82, 0.1, 0, 0.4, -0.28, 0, -0.1)
    if (!mob) {
      for (const e of [-1, 1]) st.box(BLUE, 0.08, 0.5, 0.62, e * 0.66, 0.24, -0.02)
      st.box(STEEL, 1.0, 0.05, 0.2, 0, -0.44, 0.36)
      for (const e of [-1, 1]) st.box(STEEL, 0.04, 0.44, 0.04, e * 0.45, -0.22, 0.27)
      st.box(0xf2c21a, 1.16, 0.05, 0.05, 0, 0.3, 0.27)
    } else {
      // 手机也留黄护杠：手扶得到东西，第一视角下沿有参照
      st.box(STEEL, 1.0, 0.05, 0.2, 0, -0.44, 0.36)
      st.box(0xf2c21a, 1.16, 0.05, 0.05, 0, 0.3, 0.27)
    }
  })
  const swingM = (t: number, i: number, out: THREE.Matrix4, tmp: THREE.Matrix4) => {
    out.makeRotationY(flyingAngle(t) + ((i / N) * Math.PI * 2 - Math.PI / 2)).setPosition(0, lift(t), 0)
    out.multiply(tmp.makeTranslation(FLY_PIV, 0, 0)).multiply(tmp.makeRotationZ(flyingTilt(t)))
  }
  if (seatGeo) {
    const rig = new THREE.Group()
    rig.name = 'mld-dream-flying-swings'
    rig.position.set(p.x, p.y, p.z)
    rig.rotation.y = p.ry
    rig.userData.mldRide = true
    b.root.add(rig)
    const inst = new THREE.InstancedMesh(seatGeo, b.toon.slot('toon', seatGeo), N)
    inst.name = 'mld-dream-flying-swings'
    inst.castShadow = false
    inst.receiveShadow = false
    inst.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
    inst.boundingSphere = new THREE.Sphere(
      new THREE.Vector3(0, (FLY_HUB0 + top) / 2, 0),
      (top - FLY_HUB0) / 2 + FLY_PIV + CH + 2,
    )
    rig.add(inst)
    const m4 = new THREE.Matrix4()
    const tmp = new THREE.Matrix4()
    const pose16 = (t: number) => {
      for (let i = 0; i < N; i++) {
        swingM(t, i, m4, tmp)
        inst.setMatrixAt(i, m4)
      }
      inst.instanceMatrix.needsUpdate = true
    }
    pose16(0)
    b.animators.push(t => pose16(t))
  }
  registerSeat(b, 'dream.flying', flyingSeat(p.k.m, swingM, flyingFlow.load ?? null))

  // ── 地面：环形站台（暖灰）+ 黄安全边 + 操作亭 + 原名招牌（护栏由 dress/fences 沿占地画）
  p.k.cyl(0xd6cfc2, 6.5, 6.5, DECK, mob ? 12 : 20, 0, 0, 0)
  p.k.cyl(0xf2c21a, 6.56, 6.56, 0.08, mob ? 12 : 20, 0, DECK - 0.06, 0, 0, 0, 0, true)
  booth(p, -9.4, -2.6, 1.31, 0xf4f1ea, RED, OR, mob)
  signBoard(p, 'flying', 3.2, 5.6, 8.8, 1.6, -0.4)

  // 夜灯（暖色、细）：球笼腰圈 + 塔身四角竖灯线 + 站台边灯环；航标红灯
  p.neon.cyl(0xffc070, BR + 0.04, BR + 0.04, 0.1, 16, 0, bc - 0.05, 0, 0, 0, 0, true)
  for (const [x, z] of corners)
    p.neon.box(
      0xffb060,
      0.06,
      legY1 - legY0 - 1,
      0.06,
      x + Math.sign(x) * 0.24,
      (legY0 + legY1) / 2,
      z + Math.sign(z) * 0.24,
    )
  if (!mob) p.neon.cyl(0xffd890, 6.6, 6.6, 0.06, 20, 0, DECK + 0.02, 0, 0, 0, 0, true)
  glow(p, 0, H - 0.5, 0, 0xff5a3a, 1.4)
  glow(p, 0, bc, 0, 0xffc070, 2.6)
  glow(p, 0, 1.2, 6.2, 0xffe0a0, 1.6)
  shade(p, 15, 15)
  b.clear.push({x: s.x, z: s.z, r: 14})
}
