/**
 * 梦幻世界 · R2b 过渡实现（LegacyLandAdapter）：函数体自原 prototype-zones.ts「梦幻世界」段原样搬出，坐标 / 招牌零改动。
 */
import * as THREE from 'three'
import { MLD_CHINA_SHOPS, MLD_PARK, MLD_SITES, MLD_WEST_STREET, localToWorld, type MldSite, type MldXZ } from '../../../contract.ts'
import { flyingAngle, flyingLift, flyingTilt, rideBone, rideHeightK, rideStatic, screamSwingAngle, screamSwingSpin, waterBucketTip } from '../../life/rides.ts'
import { registerSeat } from '../../life/seats.ts'
import { boneSeat, booth, fenceLine, geoOf, harnessSeat, localSeat, Route, steps, trough } from '../../kits/ride-parts-west-dream.ts'
import { SCREAM_RIG } from './spec.ts'
import { BED_Y, WATER_Y, groundHeight } from '../../terrain.ts'
import {
  ATLAS_RECT, DARK, GOLD, JADE, MARBLE, RUST, SIGN_BATTEN, SIGN_WOOD, VERMILION, WALL_GREY, WALL_GREY2, WARM, WHITE, WIN, WOOD, WOOD_D,
  atlasGeo, atlasRemap, bm, contactShadow, crenelWall, eave, faceRoad, faceWater, frontToRoad, gable, glow, hip, hipGeo, isWater, place,
  pool, roadDistance, rockGeo, roundTower, shade, sign, signBoard, signH, siteR, triGeo, win, winRow, world,
  type AtlasKey, type Kit, type ParkBuild, type Place, type RockOpts, type SolidGroup, type XZ,
} from '../../kits/legacy.ts'

/** R1b-6a：地标画法（片区入口在 dream/build.ts dreamLand；本文件只剩被调用的地标函数）。 */
export function dreamLandmarks(b: ParkBuild): void {
  dreamWorld(b)
}

// ── 梦幻世界 ────────────────────────────────────────────────────────────

/**
 * 林丘顶橘红镂空钢桁架「高空飞翔」（StarFlyer 式升降飞椅，报告第二章 + 第四章修正）：塔身 / 塔冠常驻；
 * 红黄太阳冠转盘挂运转层骨（flyingLift 升 ≈ 60 m + flyingAngle 0 → 9 rpm），16 座双人飞椅走 InstancedMesh（每座按 flyingTilt 离心外摆）。
 * 地面：环形上下客站台 + 黄边 + 安全围栏（入口朝支路端留口）+ 操作亭 + 原名招牌。
 */
function flyingTower(b: ParkBuild): void {
  const s = MLD_SITES.flyingTower
  const p = place(b, 'dream', s.x, s.z, faceRoad(s.x, s.z, 12))
  const mob = b.toon.tier !== 'desktop'
  const k = p.k.on(rideStatic(b))
  const OR = 0xf07a1e
  const RED = 0xd8262a
  const YEL = 0xf2c21a
  const H = 50 * rideHeightK('flyingTower')
  // 光滑彩绘圆柱底座（天空 / 白云 / 青山图集带，两个半圆各贴一周期，接缝无缝）+ 顶盖
  for (const t0 of [0, Math.PI]) p.sign.geo(0xffffff, atlasRemap(new THREE.CylinderGeometry(4, 4, 3.5, 14, 1, true, t0, Math.PI), 'skyBand'), 0, 1.25, 0)
  k.cyl(0x5a8a4a, 3.95, 3.95, 3.4, 20, 0, -0.5, 0)
  k.cyl(0xe8e8e8, 4.2, 4.2, 0.25, 20, 0, 3.0, 0)
  k.cyl(OR, 4.22, 4.22, 0.08, 20, 0, 2.94, 0)
  // 塔身（R1b-6a 加粗剪影原样保留）：2.2 m 见方桁架 + 实心橙芯柱 + 4 道白箍
  const L = 2.2
  const levels = Math.round((5 * H) / 50)
  const dy = (H - 6 - 3.2) / levels
  for (const [x, z] of [[-L, -L], [L, -L], [L, L], [-L, L]] as const) k.box(OR, 0.7, H - 6 - 3.2, 0.7, x, 3.2 + (H - 9.2) / 2, z)
  k.cyl(OR, 1.8, 1.8, H - 9.2, 10, 0, 3.2, 0, 0, 0, 0, true)
  for (let j = 1; j <= 4; j++) k.cyl(0xf4f1ea, 2.4, 2.4, 1.6, 10, 0, 3.2 + ((H - 9.2) * j) / 5 - 0.8, 0, 0, 0, 0, true)
  const corners: readonly [number, number][] = [[-L, -L], [L, -L], [L, L], [-L, L]]
  for (let j = 0; j < levels; j++) {
    const y0 = 3.2 + j * dy
    const y1 = y0 + dy
    for (let f = 0; f < 4; f++) {
      const [ax, az] = corners[f]
      const [cx, cz] = corners[(f + 1) % 4]
      bm(k, OR, ax, y0, az, cx, y1, cz, 0.24)
      k.box(OR, Math.abs(cx - ax) + 0.3, 0.24, Math.abs(cz - az) + 0.3, (ax + cx) / 2, y1, (az + cz) / 2)
    }
  }
  // 塔冠（静态）：机房 + 白环 + 橙尖顶 + 顶灯
  const top = H - 6
  k.cyl(OR, 2.7, 2.7, 2.2, 12, 0, top, 0)
  k.cyl(0xffffff, 2.8, 2.8, 0.3, 12, 0, top + 2.2, 0)
  k.cone(OR, 2.3, 4.4, 10, 0, top + 2.5, 0)
  // ── 太阳冠转盘（运转层骨）：静止时挂点平面 7.75 m（座面离站台 0.55 m），升程到塔冠下 6 m
  const HUB0 = 7.75
  const TRAV = top - 6 - HUB0
  const PIV = 5.9
  const CH = 6.8
  const N = 16
  const lift = (t: number) => HUB0 + flyingLift(t) * TRAV
  const pose = (t: number, m: THREE.Matrix4) => {
    m.makeRotationY(flyingAngle(t)).setPosition(0, lift(t), 0)
  }
  const hk = rideBone(b, 'flyingTower', k.m, pose)
  // 八角箍（内净 4.1 m > 桁架角柱外沿 3.6 m）+ 16 黄辐条 + 红斜撑 + 红黄相间太阳花瓣
  for (let i = 0; i < 8; i++) {
    const a = ((i + 0.5) / 8) * Math.PI * 2
    hk.box(RED, 3.75, 1.1, 0.5, Math.sin(a) * 4.35, -0.35, Math.cos(a) * 4.35, a)
  }
  for (let i = 0; i < N; i++) {
    const a = (i / N) * Math.PI * 2
    const sx = Math.sin(a)
    const sz = Math.cos(a)
    bm(hk, YEL, sx * 4.4, 0, sz * 4.4, sx * (PIV + 0.15), 0, sz * (PIV + 0.15), 0.3)
    if (!mob) bm(hk, RED, sx * 4.4, 1.2, sz * 4.4, sx * PIV, 0.1, sz * PIV, 0.16)
    hk.box(i % 2 ? RED : YEL, 1.95, 0.12, 2.5, sx * 5.3, 1.05, sz * 5.3, a, 0.32)
  }
  // ── 16 座双人飞椅：InstancedMesh（+1 DC，离玩家 > 180 m 不画）；局部系 = 挂点，+x 径向朝外，−z = 前进方向
  const seatGeo = geoOf(r => {
    r.box(0x9aa0a6, 1.3, 0.12, 0.12, 0, -0.05, 0)
    const st = r.at(0, -CH, 0, Math.PI)
    if (mob) {
      r.box(0x9aa0a6, 0.08, CH - 1.0, 0.08, 0, -(CH - 1.0) / 2 - 0.05, 0)
      st.block(RED, 1.3, 1.0, 0.5, 0, -0.06, -0.1)
      st.box(YEL, 1.2, 0.1, 0.12, 0, 0.42, 0.26)
      st.block(0x3a6ad8, 0.36, 0.85, 0.3, 0.33, -0.45, 0.12)
      return
    }
    for (const e of [-1, 1]) r.box(0x9aa0a6, 0.05, CH - 1.0, 0.05, e * 0.6, -(CH - 1.0) / 2 - 0.05, 0)
    // 双人座：座面 + 红靠背 + 黄护杠（第一视角正前方）；内侧座一位游客（躯干 + 斜伸的腿 + 头），外侧座 = 第一视角座空着
    st.box(0x2a2a30, 1.3, 0.12, 0.5, 0, 0, 0)
    st.box(RED, 1.3, 1.0, 0.12, 0, 0.5, -0.27)
    st.box(YEL, 1.2, 0.1, 0.1, 0, 0.42, 0.26)
    st.box(0x3a6ad8, 0.36, 0.55, 0.24, 0.33, 0.36, -0.08)
    st.box(0x2a3a5a, 0.3, 0.66, 0.14, 0.33, -0.14, 0.27, 0, -0.67)
    st.ball(0xf2d0b0, 0.16, 0.33, 0.8, -0.04, 5, 3)
  })
  const swingM = (t: number, i: number, out: THREE.Matrix4, tmp: THREE.Matrix4) => {
    out.makeRotationY(flyingAngle(t) + ((i / N) * Math.PI * 2 - Math.PI / 2)).setPosition(0, lift(t), 0)
    out.multiply(tmp.makeTranslation(PIV, 0, 0)).multiply(tmp.makeRotationZ(flyingTilt(t)))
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
    inst.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, (HUB0 + top) / 2, 0), (top - HUB0) / 2 + PIV + CH + 2)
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
  // 第一视角：0 号飞椅外侧座（与 InstancedMesh 同一套矩阵；朝前进方向、略俯视）
  {
    const m = new THREE.Matrix4()
    const tmp = new THREE.Matrix4()
    const EYE = new THREE.Vector3(0.33, -CH + 0.84, -0.04)
    const DIR = new THREE.Vector3(0, -0.14, -1)
    registerSeat(b, 'dream.flying', localSeat(p, (t, eye, dir) => {
      swingM(t, 0, m, tmp)
      eye.copy(EYE).applyMatrix4(m)
      dir.copy(DIR).transformDirection(m)
      return true
    }))
  }
  // ── 地面：环形站台 + 黄边（站台外沿 = 占地 r + 1.2 的项目护栏，dress/fences 统一画）+ 操作亭 + 招牌
  p.k.cyl(0xd8cfe8, 6.5, 6.5, 0.4, mob ? 12 : 20, 0, 0, 0)
  p.k.cyl(YEL, 6.56, 6.56, 0.08, mob ? 12 : 20, 0, 0.34, 0, 0, 0, 0, true)
  booth(p, -9.4, -2.6, 1.31, 0xf4f1ea, RED, OR, mob)
  signBoard(p, 'flying', 3.2, 5.6, 8.8, 1.6, -0.4)
  // 夜灯：塔冠暖光环 + 4 腿外侧竖向灯带 + 站台边灯环
  p.neon.cyl(0xffc070, 2.76, 2.76, 0.2, 12, 0, top + 0.9, 0)
  p.neon.cyl(0xffc070, 2.86, 2.86, 0.12, 12, 0, top + 2.36, 0)
  for (const [x, z] of [[-L, -L], [L, -L], [L, L], [-L, L]] as const) p.neon.box(0xffb060, 0.1, H - 9.4, 0.1, x + Math.sign(x) * 0.4, 3.3 + (H - 9.4) / 2, z + Math.sign(z) * 0.4)
  if (!mob) p.neon.cyl(0xffd890, 6.6, 6.6, 0.06, 20, 0, 0.42, 0, 0, 0, 0, true)
  glow(p, 0, H - 0.5, 0, 0xff6a40, 1.6)
  glow(p, 0, top + 1.0, 0, 0xffc070, 3.2)
  glow(p, 0, 1.2, 6.2, 0xffe0a0, 1.6)
  shade(p, 15, 15)
  b.clear.push({ x: s.x, z: s.z, r: 14 })
}

/**
 * 梦幻城堡（步行参观，报告第二章：黄墙主楼 + 粉色腰带 + 天蓝鱼鳞尖顶 + 前庭拱门 + 风车）：
 * 地标体量 = 主塔 21 m × k + 四角 16 m 圆塔（塔身 / 尖顶走常驻层，远看不消失）；西侧角塔受惊声尖叫摆幅约束（中心 x ≤ 7.6、顶 ≤ 16 m）。
 * 参观动线：拱门 → 庭院喷泉 → 左梯上二层阳台（俯看前庭）→ 右梯下 → 拱门出，第一视角沿这条循环步行。
 */
function dreamCastle(b: ParkBuild): void {
  const s = MLD_SITES.dreamCastle
  const p = place(b, 'dream', s.x, s.z, frontToRoad(s.x, s.z, s.rot, s.hd))
  const mob = b.toon.tier !== 'desktop'
  const k = p.k
  const R = p.k.on(rideStatic(b))
  const K = rideHeightK('dreamCastle')
  const YEL = 0xf4d36a
  const PINK = 0xc98ad0
  const SKY = 0x6ab8e8
  const CREAM = 0xf6ecd8
  const DOOR = 0x5a3a6a
  const WALL_H = 5.0
  const BAL = 4.2
  const FZ = 5.8
  // 庭院地坪
  k.block(0xe8dcc4, 13.0, 0.08, 7.6, 0, 0, 2.2)
  // ── 主楼（后排）：黄墙 3 层 + 粉色顶层 + 城垛；正面一楼拱门（暗）+ 两排窗
  k.block(YEL, 14.4, 9, 4.9, 0, 0, -4.05)
  k.block(PINK, 10, 3.8, 4.4, 0, 9, -4.3)
  k.box(CREAM, 14.6, 0.3, 5.1, 0, 9.0, -4.05)
  if (!mob) for (let i = 0; i < 7; i++) k.block(PINK, 0.7, 0.7, 0.5, -6.6 + i * 2.2, 9.15, -1.85)
  k.block(DOOR, 2.4, 3.0, 0.1, 0, 0, -1.55)
  k.geo(DOOR, new THREE.CircleGeometry(1.2, mob ? 6 : 10, 0, Math.PI), 0, 3.0, -1.54)
  winRow(p, 5, 11, 6.6, -1.56, 0.8, 1.2)
  winRow(p, 3, 6, 10.9, -2.08, 0.7, 1.0)
  // 二层阳台（y 4.2，z −1.6 … 0.8）+ 栏杆 + 托梁
  k.box(CREAM, 13.0, 0.3, 2.4, 0, BAL - 0.15, -0.4)
  for (const x of [-3.2, 0, 3.2]) k.block(CREAM, 0.4, BAL - 0.3, 0.4, x, 0, 0.6)
  if (!mob) fenceLine(k.at(0, BAL, 0), -4.95, 0.75, 4.95, 0.75, PINK, CREAM, 1.0, 1.0)
  else k.box(PINK, 9.8, 0.9, 0.12, 0, BAL + 0.45, 0.75)
  // 左右楼梯（x ±5.6，从 z 4.4 向后升到阳台）+ 扶手
  const STEP_N = mob ? 4 : 6
  for (const e of [-1, 1]) {
    steps(k, e * 5.6, 4.4, 0, 1.2, BAL, STEP_N, CREAM, 3.6 / STEP_N)
    if (!mob) bm(k, PINK, e * 6.25, 1.0, 4.4, e * 6.25, BAL + 1.0, 0.8, 0.1)
  }
  // ── 庭院围墙：两侧墙 + 前墙两段 + 拱门门楣 + 粉色壁柱 + 半圆冠饰；墙顶城垛
  for (const e of [-1, 1]) {
    k.block(YEL, 0.7, WALL_H, 7.6, e * 6.85, 0, 2.2)
    k.block(YEL, 4.6, WALL_H, 0.7, e * 4.2, 0, FZ)
    k.block(PINK, 0.55, WALL_H + 0.6, 0.9, e * 2.15, 0, FZ)
    k.box(CREAM, 0.7, 0.3, 0.95, e * 2.15, WALL_H + 0.75, FZ)
    if (!mob) {
      for (let i = 0; i < 3; i++) k.block(YEL, 0.7, 0.6, 0.7, e * (3.4 + i * 1.4), WALL_H, FZ)
    }
  }
  k.block(YEL, 3.8, WALL_H - 3.6, 0.7, 0, 3.6, FZ)
  k.box(CREAM, 4.2, 0.22, 0.85, 0, 3.55, FZ)
  k.geo(PINK, new THREE.CircleGeometry(1.25, mob ? 6 : 12, 0, Math.PI), 0, WALL_H, FZ + 0.36)
  k.geo(PINK, new THREE.CircleGeometry(1.25, mob ? 6 : 12, 0, Math.PI), 0, WALL_H, FZ - 0.36, Math.PI)
  sign(p, 'dreamCastle', 3.2, 0, 4.3, FZ + 0.37)
  // ── 四角圆塔（常驻层）+ 粉色腰带 + 天蓝尖顶 + 金球
  const SEG = mob ? 6 : 10
  const TW: readonly [number, number][] = [[-7.6, 5.6], [7.6, 5.6], [-7.6, -5.8], [7.6, -5.8]]
  for (const [x, z] of TW) {
    // 塔身 / 腰带顶底被尖顶与地面盖住 → 开口圆柱（省两盖）
    R.cyl(YEL, 1.5, 1.5, 10, SEG, x, 0, z, 0, 0, 0, true)
    R.cyl(PINK, 1.62, 1.62, 1.0, SEG, x, 7.2, z, 0, 0, 0, true)
    R.cone(SKY, 2.0, 6, SEG, x, 10, z)
    if (!mob) {
      k.cyl(CREAM, 1.66, 1.66, 0.25, SEG, x, 9.75, z, 0, 0, 0, true)
      k.ball(GOLD, 0.22, x, 16.15, z, 5, 3)
    }
  }
  // ── 主塔（常驻层）：粉色圆塔 + 白腰线 + 天蓝鱼鳞尖顶（双层锥）+ 金星
  const MH = 14 * K
  R.cyl(PINK, 2.6, 2.4, MH, SEG, 0, 0, -4.2, 0, 0, 0, true)
  R.cyl(CREAM, 2.75, 2.75, 0.4, SEG, 0, MH - 0.4, -4.2, 0, 0, 0, true)
  R.cone(SKY, 3.4, 7 * K, SEG, 0, MH, -4.2)
  R.cone(0x4a98d8, 2.2, 7 * K * 0.62, SEG, 0, MH + 7 * K * 0.38, -4.2, Math.PI / SEG)
  R.ball(GOLD, 0.45, 0, MH + 7 * K + 0.3, -4.2, 6, 4)
  if (!mob) for (let i = 0; i < 4; i++) win(p, Math.sin((i * Math.PI) / 2) * 2.62, MH * (0.55 + 0.12 * (i % 2)), -4.2 + Math.cos((i * Math.PI) / 2) * 2.62, 0.6, 1.1, (i * Math.PI) / 2)
  // 主楼两角小塔楼
  for (const e of [-1, 1]) roundTower(k, PINK, SKY, 0.9, 3.2, 3.0, e * 4.6, 12.8, -2.4, mob ? 5 : 8)
  // ── 前庭喷泉
  k.cyl(CREAM, 1.4, 1.4, 0.5, mob ? 8 : 12, 0, 0, 2.2)
  k.cyl(0x6cc8e8, 1.2, 1.2, 0.04, mob ? 8 : 12, 0, 0.47, 2.2)
  k.cyl(CREAM, 0.18, 0.22, 1.5, 6, 0, 0.5, 2.2)
  k.cyl(CREAM, 0.65, 0.3, 0.22, 10, 0, 1.9, 2.2)
  // ── 风车（主楼右后）：白塔身 + 红帽 + 四叶十字帆
  k.cyl(0xf2ece0, 1.1, 0.85, 8, 8, 8.6, 0, 1.5)
  k.cone(0xc8503a, 1.25, 1.6, 8, 8.6, 8, 1.5)
  for (const a of [Math.PI / 4, -Math.PI / 4]) k.box(0xf4f0e8, 0.6, 6.0, 0.08, 8.6, 7.2, 2.45, 0, 0, a)
  k.ball(0x8a6a4a, 0.25, 8.6, 7.2, 2.5, 6, 4)
  // ── 夜：塔窗 + 门楣檐口灯带 + 阳台跑马灯 + 尖顶星光 + 门内暖光
  for (const [x, z] of TW) {
    win(p, x, 6.0, z + Math.sign(z) * 1.53, 0.5, 1.0, z > 0 ? 0 : Math.PI)
    win(p, x + Math.sign(x) * 1.53, 6.0, z, 0.5, 1.0, Math.sign(x) * Math.PI / 2)
  }
  p.neon.box(0xffe2a8, 13.4, 0.1, 0.08, 0, WALL_H + 0.05, FZ + 0.38)
  for (let i = 0; i < 6; i++) p.chase.box(0xffd070, 0.18, 0.18, 0.18, -5 + i * 2, BAL + 1.05, 0.8)
  glow(p, 0, 3.0, FZ + 1.0, 0xfff0d0, 1.6)
  glow(p, 0, MH + 7 * K + 0.6, -4.2, 0xfff0d0, 1.6)
  glow(p, 0, 1.8, 2.2, 0x9ad8ff, 1.2)
  shade(p, 20, 14)
  // ── 第一视角：参观循环（眼高 1.6 m，步速 ≈ 1.1 m/s；阳台段停 4 s 俯看前庭与园路）
  const E = 1.6
  const UP = BAL + E
  const front = (d: THREE.Vector3) => d.set(d.x * 0.25, -0.18, 1)
  const route = new Route([
    { pts: [[0, E, 9.5], [0, E, FZ], [-3.0, E, 4.9], [-5.6, E, 4.9]], dur: 9 },
    { pts: [[-5.6, E, 4.9], [-5.6, UP, 0.8], [-5.6, UP, 0.1]], dur: 5, look: d => d.set(d.x, d.y * 0.35, d.z) },
    { pts: [[-5.6, UP, 0.1], [-1.2, UP, 0.1]], dur: 4.5, look: front },
    { pts: [[-1.2, UP, 0.1], [-1.2, UP, 0.1]], dur: 4, look: d => d.set(0, -0.22, 1) },
    { pts: [[-1.2, UP, 0.1], [5.6, UP, 0.1], [5.6, UP, 0.8]], dur: 6.5, look: front },
    { pts: [[5.6, UP, 0.8], [5.6, E, 4.9]], dur: 4.5, look: d => d.set(d.x, d.y * 0.35, d.z) },
    { pts: [[5.6, E, 4.9], [3.0, E, 4.9], [0, E, FZ], [0, E, 9.5]], dur: 9 },
  ])
  registerSeat(b, 'dream.castle', localSeat(p, (t, eye, dir) => route.at(t, eye, dir)))
}

/**
 * 惊声尖叫（Giant Frisbee 式大摆锤，第四章修正：等效摆长 14.5 m、满幅 110°、5 → 11 rpm 座环自转）：
 * 紫色双 A 字架 + 轴承座常驻；黄摆臂 + 顶部配重球 + 红黄座环（16 座朝外、黄色过肩护杠）挂运转层骨。
 * 摆动面顺园路方向（局部 x），整台后退 3 m 离开支路端；前后两块上客台在摆动面两侧（座环摆起时不穿台），
 * 地面护栏由 dress/fences 沿占地圈画（入口对支路端、出口 SCREAM_EXIT 通主路），操作亭在前台上，招牌挂前 A 字架横梁。
 */
function screamSwing(b: ParkBuild): void {
  const s = MLD_SITES.screamSwing
  const p = place(b, 'dream', s.x, s.z, faceRoad(s.x, s.z, s.r + 4))
  const mob = b.toon.tier !== 'desktop'
  const R = p.k.on(rideStatic(b))
  const k = p.k
  const PURP = 0x7a3ac8
  const YEL = 0xf2c21a
  const RED = 0xd8262a
  const H = SCREAM_RIG.pivotY
  const AL = SCREAM_RIG.armL
  const DR = SCREAM_RIG.discR
  const Z0 = -3
  // ── 双 A 字架（常驻）：脚 (±8.5, Z0 ± 6.6)，顶 (±0.4, H, Z0 ± 5.0)；座环 + 腿 ≤ 4.3 m < 腿内沿 4.55 m
  for (const e of [-1, 1]) {
    const zf = Z0 + e * 6.6
    const zt = Z0 + e * 5.0
    for (const x of [-1, 1]) {
      bm(R, PURP, x * 8.5, 0, zf, x * 0.4, H, zt, 0.9)
      k.cyl(0x8a8478, 0.95, 0.95, 0.4, 8, x * 8.5, 0, zf)
      const f = world(p, x * 8.5, zf)
      b.extra.push({ kind: 'circle', x: f.x, z: f.z, r: 0.95, label: 'dream-scream-leg' })
    }
    for (const [y, res] of [[7, true], [12, false]] as const) {
      if (!res && mob) continue
      const u = y / H
      bm(res ? R : k, PURP, -8.5 * (1 - u), y, zf + (zt - zf) * u, 8.5 * (1 - u), y, zf + (zt - zf) * u, 0.5)
    }
    R.box(YEL, 1.7, 1.7, 1.1, 0, H, zt)
  }
  R.box(0x3a3a44, 0.9, 0.9, 10.6, 0, H, Z0)
  R.box(0x3a3a44, 1.4, 1.2, 1.6, 0, H + 1.1, Z0 + 5.0)
  // ── 摆臂 + 配重 + 座环（运转层骨：rotZ 摆 × rotY 自转）
  const SPIN = new THREE.Matrix4()
  const pose = (t: number, m: THREE.Matrix4) => {
    m.makeRotationZ(screamSwingAngle(t)).multiply(SPIN.makeRotationY(screamSwingSpin(t)))
  }
  const rest = R.at(0, H, Z0).m
  const arm = rideBone(b, 'screamSwing', rest, pose)
  arm.box(YEL, 1.2, AL - 1.0, 1.2, 0, -AL / 2 - 0.1, 0)
  arm.box(PURP, 1.0, 3.0, 1.0, 0, 1.4, 0)
  arm.ball(PURP, 1.5, 0, 3.4, 0, mob ? 8 : 10, mob ? 5 : 7)
  arm.cyl(PURP, 0.9, 1.4, 1.6, 10, 0, -AL - 0.1, 0)
  arm.cyl(RED, DR, DR, 0.5, mob ? 16 : 24, 0, -AL - 0.5, 0)
  arm.cyl(PURP, DR - 0.05, DR - 0.05, 0.4, mob ? 16 : 24, 0, -AL, 0)
  if (!mob) {
    arm.cyl(YEL, DR + 0.1, DR + 0.1, 0.22, 24, 0, -AL - 0.42, 0)
    arm.cone(YEL, DR - 1.3, 1.2, 12, 0, -AL + 0.4, 0)
  }
  const RIDERS = [0xc8402a, 0x3a6ad8, 0xf2f2f2, 0x2a8a4a, 0xe8b830, 0x7a4ab8] as const
  const HEADS = [0xf2d0b0, 0xe8b890, 0x2a2a2e, 0xd8a880] as const
  const NS = mob ? 12 : 16
  for (let i = 0; i < NS; i++) {
    const a = (i / NS) * Math.PI * 2
    const rider = i === 0 || i % 2 === 1 ? null : RIDERS[i % RIDERS.length]
    harnessSeat(arm, Math.sin(a) * (DR - 0.35), -AL + 0.46, Math.cos(a) * (DR - 0.35), a, 0x26262c, YEL, rider, mob, HEADS[i % 4])
  }
  // 第一视角：0 号座（朝局部 +z = 园路 / 招牌一侧），随摆 + 自转
  registerSeat(b, 'dream.scream', boneSeat(rest, pose, new THREE.Vector3(0, -AL + 0.46 + 0.84, DR - 0.35 + 0.04), new THREE.Vector3(0, -0.12, 1)))
  // ── 上客台（摆动面两侧，台面 0.9 m）+ 黄边 + 台阶 + 台上栏杆
  const DK = 0x9a8ab8
  for (const e of [-1, 1]) {
    const zc = Z0 + e * 5.5
    k.block(DK, 9.6, 0.9, 2.2, 0, 0, zc)
    k.box(YEL, 9.6, 0.06, 0.22, 0, 0.9, Z0 + e * 4.5)
    const c = world(p, 0, zc)
    b.extra.push({ kind: 'box', x: c.x, z: c.z, hw: 4.8, hd: 1.1, rot: p.ry, label: 'dream-scream-deck' })
    const top = k.at(0, 0.9, 0)
    const zo = Z0 + e * 6.5
    // 前台两口：入口（对支路端）+ 出口（西端，下台直通主路）；后台一口（备用疏散）
    const gaps = e > 0 ? [-3.8, 2.6] : [0]
    if (!mob) {
      let x0 = -4.8
      for (const g of gaps) {
        fenceLine(top, x0, zo, g - 0.8, zo, PURP, YEL, 1.0)
        x0 = g + 0.8
      }
      fenceLine(top, x0, zo, 4.8, zo, PURP, YEL, 1.0)
    }
    for (const g of gaps) steps(k, g, Z0 + e * 7.35, e > 0 ? 0 : Math.PI, 1.4, 0.9, 3, 0x8a7aa8, 0.3)
  }
  booth(p, -1.4, Z0 + 5.6, Math.PI, 0xf4e6f8, PURP, YEL, mob, 0.9)
  // 招牌：前 A 字架下横梁上方（局部 z ≈ Z0 + 6.0，面朝园路）
  {
    const zs = Z0 + 6.6 + (5.0 - 6.6) * (7.6 / H) + 0.35
    k.box(PURP, 6.6, 1.9, 0.16, 0, 7.6, zs - 0.1)
    k.box(YEL, 6.9, 0.14, 0.2, 0, 8.6, zs - 0.1)
    sign(p, 'scream', 6.0, 0, 7.6, zs)
  }
  // 摆动通道整条不让走（安全包络）
  {
    const c = world(p, 0, Z0)
    b.extra.push({ kind: 'box', x: c.x, z: c.z, hw: 10.2, hd: 4.3, rot: p.ry, label: 'dream-scream-envelope' })
  }
  // ── 夜：前 A 字架腿灯带 + 横梁跑马灯 + 轴承紫灯 + 上客台光池
  for (const x of [-1, 1]) bm(p.neon, 0xd070ff, x * 8.95, 0.4, Z0 + 6.95, x * 0.85, H - 0.6, Z0 + 5.3, 0.12)
  for (let i = 0; i < 9; i++) p.chase.box(0xffe08a, 0.22, 0.22, 0.22, -4.2 + i * 1.05, 7.32, Z0 + 6.6 + (5.0 - 6.6) * (7 / H) + 0.3)
  for (const e of [-1, 1]) glow(p, 0, H + 0.6, Z0 + e * 5.0, 0xd070ff, 1.6)
  glow(p, 0, 1.6, Z0 + 5.5, 0xffb0e0, 2.4)
  glow(p, 0, 1.6, Z0 - 5.5, 0xffb0e0, 2.0)
  b.clear.push({ x: world(p, 0, Z0).x, z: world(p, 0, Z0).z, r: 19 })
}

/** 红白螺旋糖果柱站房 PIXELS STATION。 */
function pixelsStation(b: ParkBuild): void {
  const s = MLD_SITES.pixelsStation
  const p = place(b, 'dream', s.x, s.z, frontToRoad(s.x, s.z, s.rot, s.hd))
  const k = p.k
  k.block(0xf2f0ee, s.hw * 2 - 1, 4, s.hd * 2 - 1, 0, 0, -0.3)
  k.box(0xd8262a, s.hw * 2 + 0.4, 0.35, s.hd * 2 + 1.0, 0, 4.6, 0.2)
  k.box(0xffffff, s.hw * 2 + 0.6, 0.15, s.hd * 2 + 1.2, 0, 4.85, 0.2)
  for (const lx of [-5.6, -1.9, 1.9, 5.6]) {
    for (let j = 0; j < 8; j++) k.cyl(j % 2 ? 0xffffff : 0xd8262a, 0.34, 0.34, 0.55, 8, lx, j * 0.55, s.hd + 0.2, (j * Math.PI) / 8)
    k.ball(0xd8262a, 0.45, lx, 4.6, s.hd + 0.2, 8, 5)
  }
  sign(p, 'pixels', 6.4, 0, 5.4, s.hd + 0.75)
  winRow(p, 3, 7, 2.2, s.hd - 0.78, 1.6, 1.4)
  glow(p, 0, 5.0, s.hd + 1.2, 0xfff0d0, 1.4)
}

/**
 * 梦幻水世界（树屋水寨，报告第二章：多层树屋 + 粉色倾倒大水桶 + 宝蓝 / 明黄两条螺旋滑梯 + 冰雪假山 + 戏水池）：
 * 树干 / 水桶门架走常驻层；水桶挂运转层骨（30 s：24 s 蓄水微倾 → 1.2 s 翻 115° 倾倒 → 回正）。
 * 第一视角：入口 → 沿西栏走到后楼梯 → 爬 9 m 上顶层 → 过桥 → 宝蓝螺旋滑梯冲进戏水池 → 蹚水出来回入口（循环）。
 */
function waterWorld(b: ParkBuild): void {
  const s = MLD_SITES.waterWorld
  const p = place(b, 'dream', s.x, s.z, frontToRoad(s.x, s.z, s.rot, s.hd))
  const mob = b.toon.tier !== 'desktop'
  const k = p.k
  const R = p.k.on(rideStatic(b))
  const K = rideHeightK('waterWorld')
  const WOOD = 0x9a6a3a
  const BARK = 0x6a4a2e
  const LEAF = 0x3a8a3a
  const BLUE = 0x1f4fd0
  const GOLDY = 0xf2c81e
  const WATER = 0x4ab8e8
  const TILE = 0xf4f1ea
  const CZ = -2
  // 戏水地坪 + 主戏水池（两条滑梯都冲进这里）
  b.pave.geo(0x6cc8e8, new THREE.CircleGeometry(9.8, mob ? 16 : 28).rotateX(-Math.PI / 2), s.x, p.y + 0.04, s.z)
  k.cyl(TILE, 4.8, 4.8, 0.45, mob ? 14 : 24, 1.5, 0, 6)
  k.cyl(WATER, 4.5, 4.5, 0.03, mob ? 14 : 24, 1.5, 0.45, 6)
  // ── 树干（常驻层）+ 板根 + 三层树屋平台（y 3 / 6 / 9）
  R.cyl(BARK, 1.7, 1.2, 14.5, mob ? 7 : 9, 0, 0, CZ)
  if (!mob) for (let i = 0; i < 4; i++) k.box(BARK, 0.5, 1.6, 2.4, Math.sin((i * Math.PI) / 2 + 0.4) * 1.6, 0.6, CZ + Math.cos((i * Math.PI) / 2 + 0.4) * 1.6, (i * Math.PI) / 2 + 0.4, 0, 0)
  const PL: readonly [number, number][] = [[3, 3.4], [6, 3.8], [9, 4.2]]
  for (const [y, r] of PL) {
    k.cyl(WOOD, r, r, 0.4, 8, 0, y - 0.4, CZ, Math.PI / 8)
    for (let i = 0; i < 4; i++) {
      const a = Math.PI / 8 + (i * Math.PI) / 2 + Math.PI / 4
      k.cyl(BARK, 0.16, 0.16, y - 0.4, 5, Math.sin(a) * (r - 0.4), 0, CZ + Math.cos(a) * (r - 0.4), 0, 0, 0, true)
    }
    if (y < 9) {
      k.cyl(BARK, r + 0.05, r + 0.05, 0.9, 8, 0, y, CZ, Math.PI / 8, 0, 0, true)
      k.cone(LEAF, r * 0.75, 1.4, 8, r * 0.4, y + 2.0, CZ - r * 0.3)
      win(p, 0, y + 1.2, CZ + r * Math.cos(Math.PI / 8) + 0.1, 1.2, 0.8)
    }
  }
  // 顶层平台栏杆（八边形，后桥 / 西桥两段留口）+ 四柱草顶
  {
    const top = k.at(0, 9, CZ)
    const vr = 4.15
    for (let i = 0; i < 8; i++) {
      if (i === 3 || i === 5) continue
      const a0 = Math.PI / 8 + (i * Math.PI) / 4
      const a1 = a0 + Math.PI / 4
      fenceLine(top, Math.sin(a0) * vr, Math.cos(a0) * vr, Math.sin(a1) * vr, Math.cos(a1) * vr, BARK, WOOD, 1.0, mob ? 4 : 2.4)
    }
    for (let i = 0; i < 4; i++) {
      const a = (i * Math.PI) / 2 + Math.PI / 4
      top.cyl(BARK, 0.18, 0.18, 3.0, 5, Math.sin(a) * 3.5, 0, Math.cos(a) * 3.5)
    }
    R.cone(LEAF, 4.9, 2.6, mob ? 8 : 12, 0, 12, CZ)
    if (!mob) R.cone(0x58a848, 3.2, 1.6, 10, 0, 13.4, CZ, Math.PI / 10)
  }
  // ── 大水桶：门架（常驻层）+ 桶（运转层骨：makeRotationX 倾倒，开口翻向前方戏水池）
  const AX = 17 * (K / 1.3)
  const BZ = 1.2
  for (const e of [-1, 1]) {
    bm(R, 0xe86a9a, e * 2.25, 9, BZ, e * 2.25, AX + 0.4, BZ, 0.4)
    if (!mob) bm(k, 0xe86a9a, e * 2.25, 9, BZ - 1.6, e * 2.25, AX - 3.5, BZ, 0.2)
    R.box(GOLDY, 0.5, 0.5, 0.5, e * 2.12, AX, BZ)
  }
  const pose = (t: number, m: THREE.Matrix4) => {
    m.makeRotationX(waterBucketTip(t))
  }
  const bk = rideBone(b, 'waterWorld', R.at(0, AX, BZ).m, pose)
  bk.cyl(0xf06aa0, 1.35, 1.85, 1.9, mob ? 10 : 14, 0, -1.5, 0)
  bk.cyl(GOLDY, 1.92, 1.92, 0.18, mob ? 10 : 14, 0, 0.32, 0, 0, 0, 0, true)
  bk.cyl(WATER, 1.75, 1.75, 0.05, mob ? 10 : 14, 0, 0.18, 0)
  if (!mob) for (const y of [-1.2, -0.45]) bk.cyl(0xf8c0d8, 1.45 + (y + 1.5) * 0.26, 1.45 + (y + 1.5) * 0.26, 0.14, 14, 0, y, 0, 0, 0, 0, true)
  for (const e of [-1, 1]) bk.box(GOLDY, 0.3, 0.3, 0.3, e * 1.9, 0, 0)
  // ── 螺旋滑梯：U 形槽（底板 + 两侧挡板）+ 白支柱；宝蓝从顶层西口 1.25 圈下到池，明黄从二层后口半圈下到池
  const chute = (pts: readonly (readonly [number, number, number])[], c: number, post: number) => {
    // 一条连续扫掠的 U 形槽（内外壁 + 槽沿，桌面 16 △ / 段；mobile 不画槽沿 12 △ / 段）+ 白支柱（开口五棱）
    k.geo(c, trough(pts, 1.2, 0.42, 0.1, !mob), 0, 0.08, 0)
    for (let i = 0; i + 1 < pts.length; i += post) {
      const [x0, y0, z0] = pts[i]
      if (y0 > 1.2) k.cyl(0xe8e8e8, 0.14, 0.14, y0 - 0.1, 5, x0, 0, z0, 0, 0, 0, true)
    }
  }
  const spiral = (r: number, a0: number, a1: number, y0: number, y1: number, n: number) =>
    Array.from({ length: n + 1 }, (_, i) => {
      const u = i / n
      const a = a0 + (a1 - a0) * u
      return [Math.sin(a) * r, y0 + (y1 - y0) * u, CZ + Math.cos(a) * r] as const
    })
  const BLUE_PTS = [...spiral(6.2, -Math.PI / 2, Math.PI * 2, 9.2, 0.6, mob ? 16 : 24), [2.0, 0.45, 4.2] as const]
  const GOLD_PTS = [...spiral(7.6, (Math.PI * 5) / 4, Math.PI / 4, 6.2, 0.6, mob ? 9 : 14), [3.6, 0.45, 5.1] as const]
  chute(BLUE_PTS, BLUE, 3)
  chute(GOLD_PTS, GOLDY, 3)
  // 滑梯接台：顶层西口 → 宝蓝起点；二层后左口 → 明黄起点
  k.box(WOOD, 2.2, 0.3, 1.5, -5.2, 8.85, CZ)
  {
    const a = (Math.PI * 5) / 4
    const r0 = 3.6
    const r1 = 7.6
    bm(k, WOOD, Math.sin(a) * r0, 5.85, CZ + Math.cos(a) * r0, Math.sin(a) * r1, 6.05, CZ + Math.cos(a) * r1, 0.3)
  }
  // ── 后楼梯（z −10.6，x −9.6 → −0.6 升到 9 m）+ 顶台 + 后桥（顶台 → 顶层平台）
  const SZ = -10.6
  {
    const len = Math.hypot(9, 9)
    const g = k.at(-5.1, 4.5, SZ, Math.PI / 2, -Math.PI / 4)
    g.box(WOOD, 1.4, 0.2, len, 0, -0.1, 0)
    for (const e of [-1, 1]) g.box(BARK, 0.14, 0.4, len, e * 0.75, 0.05, 0)
    const n = mob ? 6 : 24 // 桌面踏板隔级画（12 级，0.75 m 一级）
    if (!mob) for (let i = 0; i < n; i += 2) k.box(0xc89a5a, 1.3, 0.1, 0.32, -9.6 + (i + 0.5) * (9 / n), (i + 1) * (9 / n), SZ, Math.PI / 2)
    for (const e of [-1, 1]) bm(k, BARK, -9.6, 1.0, SZ + e * 0.72, -0.6, 10.0, SZ + e * 0.72, 0.08)
    for (const x of [-6.6, -3.6]) k.cyl(BARK, 0.16, 0.16, x + 9.6 - 0.2, 5, x, 0, SZ - 0.72)
  }
  k.box(WOOD, 2.2, 0.3, 1.8, 0.5, 8.85, -10.5)
  for (const x of [-0.5, 1.5]) k.cyl(BARK, 0.18, 0.18, 8.7, 5, x, 0, -11.25)
  k.box(WOOD, 1.4, 0.3, 3.9, 0.5, 8.85, -7.6)
  if (!mob) for (const e of [-1, 1]) fenceLine(k.at(0, 9, 0), 0.5 + e * 0.7, -9.5, 0.5 + e * 0.7, -5.8, BARK, WOOD, 1.0, 1.3)
  // ── 冰雪假山（右后 / 右前）
  const ICE = [0xdbe8f4, 0xb8d4ea, 0xeef4fa] as const
  const ICEB: readonly [number, number, number][] = [[8.6, -8.6, 2.4], [9.0, -4.0, 1.8], [8.4, 7.6, 2.0], [6.2, 10.2, 1.6]]
  ICEB.forEach(([x, z, r], i) => k.ball(ICE[i % 3], r, x, r * 0.5, z, mob ? 5 : 7, mob ? 3 : 4, 1.15))
  // ── 西侧（入口一侧）安全栏 + 3.6 m 入口；另外三面由 dress/fences 沿占地外 1.2 m 圈（西面压园路那段它跳过）
  const FC = 0x0096c7
  const FR = 0xffd166
  const fs = mob ? 6 : 3
  fenceLine(k, -10.5, -12, -10.5, -1.8, FC, FR, 1.1, fs)
  fenceLine(k, -10.5, 1.8, -10.5, 12, FC, FR, 1.1, fs)
  booth(p, -7.8, 4.2, Math.PI / 2, 0xf4f1ea, BLUE, GOLDY, mob)
  signBoard(p, 'waterWorld', 5.0, -9.0, -4.2, 2.2, -Math.PI / 2)
  // ── 夜：树屋窗 + 滑梯沿灯 + 水桶紫光 + 池底蓝光
  if (!mob) for (let i = 0; i < BLUE_PTS.length; i += 4) p.chase.box(0x9ad8ff, 0.16, 0.16, 0.16, BLUE_PTS[i][0], BLUE_PTS[i][1] + 0.55, BLUE_PTS[i][2])
  glow(p, 0, AX + 0.8, BZ, 0xff8ac8, 2.2)
  glow(p, 1.5, 0.8, 6, 0x6ad8ff, 2.6)
  glow(p, 0, 9.8, CZ, 0xfff0d0, 1.6)
  shade(p, 21, 24)
  b.clear.push({ x: s.x, z: s.z, r: 13 })
  // ── 第一视角：步行 → 爬梯 → 顶层 → 宝蓝滑梯（眼高 = 槽面 + 0.9）→ 戏水池 → 蹚水回入口
  const E = 1.6
  const T9 = 9 + E
  const slide = BLUE_PTS.map(q => [q[0], q[1] + 0.95, q[2]] as const)
  const stairLook = (d: THREE.Vector3) => d.set(d.x, d.y * 0.4, d.z)
  const route = new Route([
    { pts: [[-11.6, E, 0], [-9.9, E, -1.0], [-9.9, E, -9.9], [-10.1, E, -10.6]], dur: 10 },
    { pts: [[-10.1, E, -10.6], [-9.3, E + 0.2, SZ], [-0.6, T9, SZ]], dur: 11, look: stairLook },
    { pts: [[-0.6, T9, SZ], [0.5, T9, -10.2], [0.5, T9, -5.9], [-1.2, T9, -4.6], [-3.9, T9, CZ], [-5.6, T9, CZ]], dur: 9 },
    { pts: [[-5.6, T9, CZ], slide[0]], dur: 2.5, look: d => d.set(-0.3, -0.35, 1) },
    { pts: slide, dur: 9 },
    { pts: [[2.0, 0.45 + 0.95, 4.2], [2.6, 0.9, 4.5]], dur: 2.5, ease: true },
    { pts: [[2.6, 0.9, 4.5], [2.4, E, 6.8], [-3.4, E, 7.4], [-9.9, E, 6.0], [-9.9, E, 1.0], [-11.6, E, 0]], dur: 14 },
  ])
  registerSeat(b, 'dream.water', localSeat(p, (t, eye, dir) => route.at(t, eye, dir)))
}

/** 水鸭蓝金顶 MAGIC FACTORY + 粉色波浪矮墙 + 金 / 灰蓝 / 砖红同心扇形马赛克 + 彩虹木栅。 */
function magicFactory(b: ParkBuild): void {
  const s = MLD_SITES.magicFactory
  const p = place(b, 'dream', s.x, s.z, frontToRoad(s.x, s.z, s.rot, s.hd))
  const k = p.k
  const TEAL = 0x1f7f86
  k.block(TEAL, s.hw * 2 - 2, 7, s.hd * 2 - 3, 0, 0, -1)
  k.box(GOLD, s.hw * 2 - 1.6, 0.4, s.hd * 2 - 2.6, 0, 7.1, -1)
  k.ball(TEAL, 4.4, 0, 7.2, -1, 12, 6, 0.7)
  k.ball(GOLD, 0.6, 0, 10.6, -1, 8, 5)
  for (const e of [-1, 1]) {
    k.cyl(TEAL, 1.2, 1.2, 9.5, 10, e * (s.hw - 1.6), 0, s.hd - 4.3)
    k.ball(GOLD, 1.3, e * (s.hw - 1.6), 9.9, s.hd - 4.3, 10, 6, 0.9)
  }
  k.block(0x2a3a48, 3.2, 3.4, 0.1, 0, 0, s.hd - 2.48)
  sign(p, 'factory', 6.4, 0, 5.4, s.hd - 2.44)
  winRow(p, 4, 10, 3.6, s.hd - 2.47, 0.9, 1.2)
  // 同心扇形马赛克铺地（门前）
  const fan = [0xd9a53f, 0x6a7a9a, 0xb04a32, 0xd9a53f] as const
  for (let i = 0; i < 4; i++) {
    const g = new THREE.RingGeometry(1.2 + i * 1.6, 2.8 + i * 1.6, 16, 1, 0, Math.PI).rotateX(-Math.PI / 2)
    const w = world(p, 0, s.hd - 2.4)
    b.pave.geo(fan[i], g, w.x, p.y + 0.045 + i * 0.002, w.z, p.ry + Math.PI)
  }
  // 粉色波浪矮墙
  for (let i = 0; i < 12; i++) {
    const lx = -s.hw + 0.7 + i * ((s.hw * 2 - 1.4) / 11)
    if (Math.abs(lx) < 3.2) continue
    k.block(0xf08ab0, 1.35, 0.7 + 0.35 * (1 + Math.sin(i * 1.3)), 0.4, lx, 0, s.hd + 0.2)
  }
  // 彩虹木栅
  const RB = [0xff3b3b, 0xff8a2a, 0xffd23a, 0x4ade6a, 0x3ad2e8, 0x3a7bff, 0xa05aff] as const
  for (let i = 0; i < 14; i++) k.block(RB[i % 7], 0.22, 1.1, 0.12, -s.hw + 0.6 + i * 0.5, 0, s.hd - 0.6)
  glow(p, 0, 5.0, s.hd - 1.6, 0xfff0d0, 1.4)
  shade(p, s.hw * 2, s.hd * 2)
}

/** 曲面顶「欢乐剧场」：墙体 + 半筒拱顶（扁）。 */
function joyTheatre(b: ParkBuild): void {
  const s = MLD_SITES.joyTheatre
  // R1b-6 L2 地标竖向夸张 k（招牌字只抬位不拉伸）
  const p = place(b, 'dream', s.x, s.z, frontToRoad(s.x, s.z, s.rot, s.hd), undefined, rideHeightK('joyTheatre'))
  const k = p.k
  const R = s.hd + 0.3
  k.block(0xf0e6d6, s.hw * 2, 6, s.hd * 2, 0, 0, 0)
  const roof = new THREE.CylinderGeometry(R, R, s.hw * 2 + 0.6, 18, 1, true, 0, Math.PI).rotateZ(Math.PI / 2).scale(1, 0.42, 1)
  k.geo(0x5a7ab8, roof, 0, 6, 0)
  for (const e of [-1, 1]) {
    const cap = new THREE.CircleGeometry(R, 12, 0, Math.PI).scale(1, 0.42, 1)
    k.geo(0xe6dccb, cap, e * (s.hw + 0.3), 6, 0, (e * Math.PI) / 2)
  }
  k.box(0xc8503a, 8, 0.3, 2.4, 0, 4.2, s.hd + 1.1)
  for (const e of [-1, 1]) k.block(0xc8503a, 0.3, 4.2, 0.3, e * 3.8, 0, s.hd + 2.1)
  k.block(0x3a2a3a, 5, 3.4, 0.1, 0, 0, s.hd + 0.02)
  sign(p, 'theatre', 3.6, 0, 4.85, s.hd + 2.32)
  winRow(p, 6, 16, 4.4, s.hd + 0.03, 1.0, 0.9)
  glow(p, 0, 4.0, s.hd + 2.5, 0xfff0d0, 1.4)
  shade(p, s.hw * 2 + 1, s.hd * 2 + 1)
}

function dreamWorld(b: ParkBuild): void {
  flyingTower(b)
  dreamCastle(b)
  screamSwing(b)
  pixelsStation(b)
  waterWorld(b)
  magicFactory(b)
  joyTheatre(b)
}

