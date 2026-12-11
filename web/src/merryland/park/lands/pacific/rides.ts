// @frame plan
/**
 * IDOK-644 南太平洋区设备：蹦极跳、飞艇冲浪、破浪过山车、镭射战船（报告第二章 / 第四章口径，不求比例只求像 + 夸张）。
 *
 * - 蹦极跳（本文件）：64° 前倾图腾塔（常驻层）+ 塔腹斜行升降笼（30 s：顶 → 空笼下放 → 底站装客 → 快升登顶）+ 塔顶开口跳台 +
 *   湖面浮标禁航圈 + 红色回收艇（接人送岸边小码头）+ 底站台 / 售票亭 / 观演茅草亭 / 图腾拱门夜光招牌。
 * - 飞艇冲浪 / 镭射战船 / 回收艇：boats.ts；破浪过山车：coaster.ts（中心线 coaster-course.ts）；轨道工具：track.ts。
 * 会动的件合成 2 个 partRig（各 1 DC）：「pacific-coaster」= 机车 + 客车 + 蹦极升降笼 / 主绳 / 跳客（桌面远景常显；移动档组心 140 m 外不画）；
 * 「pacific-boats」= 镭射战船 + 冲浪 3 艘 + 回收艇（桌面 180 m / 移动 110 m 外不画）。不占运转层骨。
 */
import * as THREE from 'three'
import { MLD_SITES } from '../../../contract.ts'
import { PATTERN_INDEX } from '../../core/types.ts'
import { DARK, WOOD_D, bm, glow, hip, isWater, place, shade, signH, triGeo, type Kit, type ParkBuild, type Place } from '../../kits/legacy.ts'
import {
  CONCRETE, STEEL, booth, fenceLine, fencePath, gate, litSign, partRig, stairs,
} from '../../kits/ride-parts-pirate-pacific.ts'
import { BUNGEE_CYCLE, BUNGEE_JUMP, BUNGEE_UNHOOK, bungeeDepth, rideHeightK, rideMover, rideStatic } from '../../life/rides.ts'
import { registerSceneRiders, registerSeat } from '../../life/seats.ts'
import { BED_Y, WATER_Y, groundHeight } from '../../terrain.ts'
import {
  SURF_BOATS, drawLaserBoat, drawRescueBoat, drawSurfBoat, laserPool, laserPose, rescueAt, surfPose, surfRide,
} from './boats.ts'
import { COASTER_SEAT, coasterRide } from './coaster.ts'
import { coasterSeat } from '../../rides/pacific.coaster/seat.ts'
import { surfDispatch } from '../../rides/pacific.surf/seat.ts'
import { laserSeat } from '../../rides/pacific.laser/seat.ts'
import { BUNGEE_UNLOAD, bungeeCageK, bungeeLandBlend, bungeeLive, bungeeSlotDx } from '../../rides/pacific.bungee/seat.ts'
import { lerp, mod, smooth } from './track.ts'
import { MLD_LAND_TONES } from '../../style/palette.ts'

const TAU = Math.PI * 2
const DEG = Math.PI / 180
/** 立柱落脚高：水面落湖床、陆地落地面。 */
const footY = (x: number, z: number): number => (isWater(x, z) ? BED_Y : groundHeight(x, z))

// ── 蹦极跳 ────────────────────────────────────────────────────────────────

/** 塔朝向（东偏南 22.5°：塔顶悬在开阔湖面，离镭射池 / 过山车都 ≥ 13 m）。 */
const BG_RY = (3 * Math.PI) / 8
const BG_EL = 64 * DEG
/** 升降笼中心离主弦平面（向湖一侧）的距离、笼高。 */
const BG_CAGE_OFF = 1.75
const BG_CAGE_H = 2.2
/** 跳客眼位缩放（V1 积木跳客 2.2 m 高时定的口径；乘坐相机仍按它取头顶眼位）。 */
const BG_JUMPER_S = 1.25
const BG_RESCUE = [15.5, 21.5, 24, 30] as const

interface Bungee {
  /** 塔局部 → root 局部。 */
  readonly m: THREE.Matrix4
  readonly ty: number
  readonly tz: number
  readonly hangY: number
  readonly hangZ: number
  readonly boat: number
  readonly deckY: number
  /** 回收艇停泊点（root 局部 xz）：吊点正下方 / 岸边小码头。 */
  readonly wait: readonly [number, number]
  readonly pier: readonly [number, number]
  readonly waterY: number
  cageT(t: number): number
}

function bungeeTower(b: ParkBuild, desk: boolean): Bungee {
  const s = MLD_SITES.bungee
  const fx = s.x + Math.sin(BG_RY) * 1.2
  const fz = s.z + Math.cos(BG_RY) * 1.2
  const p = place(b, 'pacific', fx, fz, BG_RY)
  const k = p.k.on(rideStatic(b))
  const K = rideHeightK('bungee')
  const L = 50 * K
  const tz = L * Math.cos(BG_EL)
  const ty = L * Math.sin(BG_EL)
  const TOTEM = [0xc8402a, 0xf2c030, 0x1f7a8a, 0xf2e6c8] as const
  const WEB = 0x8fd0f0
  const chord = (x0: number, z0: number, x1: number, z1: number, t: number) => ({ x: x0 + (x1 - x0) * t, y: ty * t, z: z0 + (z1 - z0) * t })
  const seg = Math.round(8 * K)
  for (const e of [-1, 1]) {
    for (let i = 0; i < seg; i++) {
      const a = chord(e * 2.2, 0, e * 1.2, tz, i / seg)
      const c = chord(e * 2.2, 0, e * 1.2, tz, (i + 1) / seg)
      bm(k, TOTEM[i % 4], a.x, a.y, a.z, c.x, c.y, c.z, 0.95)
    }
    // 夜景：主管外侧暖橙灯条
    bm(p.neon, 0xff8a3a, e * 2.75, 0.6, 0, e * 1.75, ty - 0.3, tz, 0.12)
  }
  bm(k, WEB, 0, 0, -2.6, 0, ty - 1.2, tz - 2.2, 0.4)
  const lv = Math.round(12 * K)
  for (let j = 1; j <= lv; j++) {
    const t = j / lv
    const l = chord(-2.2, 0, -1.2, tz, t)
    const r = chord(2.2, 0, 1.2, tz, t)
    const bk = chord(0, -2.6, 0, tz - 2.2, t)
    const bkY = (ty - 1.2) * t
    bm(k, WEB, l.x, l.y, l.z, r.x, r.y, r.z, 0.16)
    const tp = (j - 1) / lv
    const lp = chord(-2.2, 0, -1.2, tz, tp)
    const rp = chord(2.2, 0, 1.2, tz, tp)
    bm(k, WEB, j % 2 ? lp.x : rp.x, j % 2 ? lp.y : rp.y, j % 2 ? lp.z : rp.z, j % 2 ? r.x : l.x, j % 2 ? r.y : l.y, j % 2 ? r.z : l.z, 0.12)
    bm(k, WEB, l.x, l.y, l.z, bk.x, bkY, bk.z, 0.12)
    bm(k, WEB, r.x, r.y, r.z, bk.x, bkY, bk.z, 0.12)
  }
  // 升降笼双导轨（主弦平面向湖一侧 0.55 m，到台底止）
  const cn = Math.cos(BG_EL)
  const sn = Math.sin(BG_EL)
  for (const e of [-0.55, 0.55]) bm(k, 0x546e7a, e, 0.45 - 0.55 * cn, 0.55 * sn, e, ty * 0.99 - 0.55 * cn, tz * 0.99 + 0.55 * sn, 0.14)
  // 顶部悬挑跳台：中间留升降笼舱口（x ±0.95、z 0.5 … 3.4），前缘 1.2 m 无栏起跳口
  const top = k.at(0, ty, tz)
  const DECK = 0x37474f
  const CANOPY_RED = 0xd84315
  top.box(DECK, 5.2, 0.3, 1.7, 0, 0, -0.35)
  top.box(DECK, 5.2, 0.3, 1.8, 0, 0, 4.3)
  for (const e of [-1, 1]) top.box(DECK, 1.65, 0.3, 2.9, e * 1.775, 0, 1.95)
  for (const z of [-0.8, 3.6, 4.8]) top.box(0x263238, 5.2, 0.42, 0.22, 0, -0.34, z)
  for (const x of [-2.45, -1.05, 1.05, 2.45]) top.box(0x263238, 0.24, 0.46, 6.4, x, -0.36, 2.0)
  for (const [x, z] of [[-2.4, -1], [2.4, -1], [-2.4, 4.9], [2.4, 4.9]] as const) top.box(CANOPY_RED, 0.18, 2.6, 0.18, x, 1.45, z)
  top.box(0xf5f5f5, 5.6, 0.12, 6.6, 0, 2.8, 2.0)
  for (const e of [-1, 1]) {
    top.box(CANOPY_RED, 5.7, 0.22, 0.08, 0, 2.7, 2.0 + e * 3.32)
    top.box(STEEL, 0.06, 1.35, 6.4, e * 2.6, 0.82, 2.0)
    top.box(STEEL, 2.0, 1.35, 0.06, e * 1.6, 0.82, 5.15)
  }
  top.box(0x212121, 0.5, 0.12, 0.5, 0, -0.62, 5.0)
  // 两组后拉钢索 + 锚墩
  for (const e of [-1, 1]) {
    for (const dx of [-0.5, 0.5]) bm(k, 0x455a64, e * 1.2, ty, tz, e * 7 + dx, 0.4, -26, 0.09)
    k.block(0x78736a, 3.0, 1.4, 2.4, e * 7, -0.3, -26)
  }
  // 航空障碍灯 + 台底绿 / 红状态灯带
  p.chase.box(0xff1744, 0.4, 0.4, 0.4, 0, ty + 3.1, tz + 2)
  glow(p, 0, ty + 3.2, tz + 2, 0xff1744, 1.8)
  p.neon.box(0x00e676, 5.2, 0.1, 0.1, 0, ty - 0.2, tz + 5.25)
  p.neon.box(0xff1744, 5.2, 0.1, 0.1, 0, ty - 0.2, tz - 1.25)

  const hangY = ty - 0.6
  const hangZ = tz + 5.0
  const waterY = WATER_Y - p.y
  // 回收艇：吊点正下方等候 → 岸边小码头（主路东侧）
  const m = p.k.m.clone()
  const hw = new THREE.Vector3(0, 0, hangZ).applyMatrix4(m)
  const pierX = 99.6
  const pierZ = hw.z
  bungeeStation(b, p, desk, ty, tz, hw.x, hw.z, pierX, pierZ)
  const tTop = (ty + 0.15 + BG_CAGE_H / 2 + BG_CAGE_OFF * cn) / ty
  const tBot = (0.45 + BG_CAGE_H / 2 + BG_CAGE_OFF * cn) / ty
  return {
    m,
    ty,
    tz,
    hangY,
    hangZ,
    deckY: ty + 0.15,
    boat: hangY - (waterY + 0.35) - 2.2,
    wait: [hw.x, hw.z],
    pier: [pierX + 7.1, pierZ],
    waterY: WATER_Y,
    // 演示周期 0–4 顶 → 4–12 下 → 12–22.5 底 → 22.5–28 上；玩家坐这一趟时按玩家的编排（rides/pacific.bungee/run.ts）
    cageT: t => lerp(tBot, tTop, bungeeCageK(t)),
  }
}

/** 升降笼中心（塔局部）。 */
function cageCenter(bg: Bungee, t: number, out: THREE.Vector3): THREE.Vector3 {
  const u = bg.cageT(t)
  return out.set(0, bg.ty * u - BG_CAGE_OFF * Math.cos(BG_EL), bg.tz * u + BG_CAGE_OFF * Math.sin(BG_EL))
}

const TIKI = [0xc8402a, 0xf2c030, 0x1f7a8a, 0xf2e6c8] as const
const THATCH = MLD_LAND_TONES.pacific.thatch.light
const FLAG_RED = 0xd8282a

/** 图腾柱（底在 (x, y, z)，高 h，脸朝局部 ry）：彩段 + 白眼 + 黑獠牙嘴 + 顶翼。 */
function totem(k: Kit, x: number, y: number, z: number, h: number, ry: number, r = 0.3): void {
  const t = k.at(x, y, z, ry)
  const n = Math.max(2, Math.round(h / 0.9))
  const sh = h / n
  for (let i = 0; i < n; i++) {
    t.box(TIKI[i % 4], r * 2, sh * 0.96, r * 2, 0, sh * (i + 0.5), 0)
    for (const e of [-1, 1]) t.box(0xffffff, r * 0.5, sh * 0.22, 0.06, e * r * 0.45, sh * (i + 0.64), r + 0.02)
    t.box(DARK, r * 1.2, sh * 0.12, 0.06, 0, sh * (i + 0.3), r + 0.03)
  }
  t.box(TIKI[0], r * 3.4, 0.2, r * 1.3, 0, h + 0.1, 0)
}

/** 茅草四坡亭（4 柱 + 草顶 + 檐口红燕尾旗）。 */
function thatchHut(p: Place, x: number, z: number, ry: number, w: number, d: number, h: number, flags = 2, y = 0): void {
  const k = p.k.at(x, y, z, ry)
  for (const [ex, ez] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) k.block(WOOD_D, 0.2, h, 0.2, (ex * (w - 0.5)) / 2, 0, (ez * (d - 0.5)) / 2)
  k.box(0x8a6a3a, w, 0.16, d, 0, h, 0)
  // R4：草顶带 aPat thatch 草束纹（0 三角形）
  const th = k.at()
  th.pat = PATTERN_INDEX.thatch
  hip(th, THATCH, w + 0.8, d + 0.8, Math.min(w, d) * 0.45, 0, h + 0.06, 0)
  const c = p.cloth.at(x, y, z, ry)
  for (let i = 0; i < flags; i++) {
    const fx = flags > 1 ? -w / 2 + (w * i) / (flags - 1) : 0
    c.block(WOOD_D, 0.06, 1.2, 0.06, fx, h + Math.min(w, d) * 0.3, d / 2 + 0.2)
    c.geo(FLAG_RED, triGeo(0.5, 0.75), fx + 0.38, h + Math.min(w, d) * 0.3 + 0.95, d / 2 + 0.2, Math.PI / 2, 0, -Math.PI / 2)
  }
}

/** 蹦极底站：台基 / 双台阶 / 安全围栏 / 闸门 / 售票操作亭 / 观演茅草亭 / 图腾拱门夜光招牌 + 回收艇小码头 + 浮标禁航圈。 */
function bungeeStation(b: ParkBuild, p: Place, desk: boolean, ty: number, tz: number, hx: number, hz: number, pierX: number, pierZ: number): void {
  const k = p.k
  const PL = 0.45
  k.block(CONCRETE, 5.9, PL - 0.06, 6.8, -0.55, 0, 0.4)
  k.block(0xa0764a, 5.8, 0.06, 6.7, -0.55, PL - 0.06, 0.4)
  for (const [w, d, x, z] of [[1.9, 0.1, 0, 1.95], [1.9, 0.1, 0, 3.45], [0.1, 1.6, -0.95, 2.7], [0.1, 1.6, 0.95, 2.7]] as const) {
    k.box(0xf5c400, w, 0.02, d, x, PL + 0.01, z)
  }
  // 入口台阶（前右角，向 −z 上台）/ 出口台阶（右侧，向 +x 下台）
  stairs(k, 1.6, 4.7, Math.PI, 1.6, PL)
  stairs(k, 3.3, 0.8, -Math.PI / 2, 1.4, PL)
  fencePath(k, [[2.4, 0.05], [2.4, -3.0], [-3.5, -3.0], [-3.5, 3.8], [0.8, 3.8]], 1.1, PL)
  fenceLine(k, 2.4, 1.55, 2.4, 3.8, 1.1, PL)
  gate(k, 1.0, 2.7, Math.PI / 2, 1.3, PL)
  gate(k, 2.4, 0.8, Math.PI / 2, 1.4, PL)
  booth(p, -5.0, 0.6, Math.PI / 2, 1.8, 1.6, 2.3, 0xf2e6c8, 0xc8402a)
  thatchHut(p, -4.8, -5.2, 0.3, 3.6, 3.0, 2.5, 2)
  if (desk) for (const [x, z] of [[-5.6, -4.4], [-4.0, -6.0]] as const) k.block(WOOD_D, 1.4, 0.42, 0.4, x, 0, z, 0.3)
  // 图腾拱门 + 原名夜光招牌（迎入口）
  totem(k, 0.6, 0, 4.95, 3.6, 0)
  totem(k, 2.55, 0, 4.95, 3.6, 0)
  k.box(TIKI[2], 2.9, 0.34, 0.5, 1.58, 3.85, 4.95)
  litSign(p, 'bungee', 2.3, 1.58, 4.75, 5.05, 0)
  // 塔身侧招牌（朝东南主路 / 入园视廊）
  const st = 9 / ty
  litSign(p, 'bungee', 4.2, 2.2 - st + 0.6, 9, st * tz, Math.PI / 2)
  // 牌后钢立杆：图腾拱门横梁顶（4.02）→ 牌底，贴塔腿前侧（牌板挂塔腿 = 常驻层，杆让中 / 远圈的牌也有落地支撑链）
  k.block(0x546e7a, 0.16, 9 - (signH('bungee', 4.2) + 0.4) / 2 + 0.18 - 4.02, 0.16, 2.3, 4.02, 4.75)
  shade(p, 6.6, 7.6)
  // 回收艇小码头（岸上 → 湖面，园区坐标）
  const wk = b.solid.pacific
  const dy = 0.2
  wk.box(0x9a6a40, 5.0, 0.18, 1.6, pierX + 2.5, dy, pierZ)
  for (let x = pierX + 0.4; x <= pierX + 4.9; x += 1.5) {
    for (const e of [-0.72, 0.72]) {
      const y0 = footY(x, pierZ + e)
      wk.cyl(WOOD_D, 0.11, 0.11, dy + 0.35 - y0, 5, x, y0, pierZ + e)
    }
  }
  fenceLine(wk, pierX + 0.3, pierZ + 0.75, pierX + 4.9, pierZ + 0.75, 1.0, dy + 0.09)
  wk.cyl(0xff6d00, 0.22, 0.22, 0.12, 8, pierX + 4.6, dy + 0.09, pierZ - 0.5)
  if (desk) {
    // 浮标禁航圈（红白相间 + 黄色浮索）
    const n = 12
    for (let i = 0; i < n; i++) {
      const a0 = (i / n) * TAU
      const a1 = ((i + 1) / n) * TAU
      const x0 = hx + Math.sin(a0) * 6
      const z0 = hz + Math.cos(a0) * 6
      if (!isWater(x0, z0)) continue
      wk.cyl(i % 2 ? 0xffffff : 0xe53935, 0.3, 0.2, 0.7, 6, x0, WATER_Y - 0.25, z0)
      bm(wk, 0xffd600, x0, WATER_Y + 0.04, z0, hx + Math.sin(a1) * 6, WATER_Y + 0.04, hz + Math.cos(a1) * 6, 0.06)
    }
  }
  const c = Math.cos(p.ry)
  const s = Math.sin(p.ry)
  const w = (lx: number, lz: number) => ({ x: p.x + lx * c + lz * s, z: p.z - lx * s + lz * c, r: 3 })
  b.clear.push({ ...w(0, 0), r: 7 }, w(-5, -5), w(7, -26), w(-7, -26), { x: pierX + 2.5, z: pierZ, r: 3 })
}

// ── 蹦极活动件（升降笼 / 主绳，塔局部系；跳客是场景乘客，见 pacificRides） ─────

/** 升降笼（中心 = 原点）：钢框 + 网板 + 红顶。 */
function drawCage(k: Kit): void {
  const h = BG_CAGE_H
  for (const [x, z] of [[-0.75, -0.75], [0.75, -0.75], [-0.75, 0.75], [0.75, 0.75]] as const) k.box(STEEL, 0.08, h, 0.08, x, 0, z)
  k.box(0x455a64, 1.6, 0.1, 1.6, 0, -h / 2, 0)
  k.box(0xd84315, 1.7, 0.12, 1.7, 0, h / 2, 0)
  // 背板 + 左板；右侧（站台上客闸那边）与前侧（塔顶出笼走台口）敞开
  for (const [w, d, x, z] of [[1.5, 0.03, 0, -0.75], [0.03, 1.5, -0.75, 0]] as const) k.box(0x90a4ae, w, h * 0.55, d, x, -h * 0.15, z)
}

/** 跳客在塔局部系的位姿：台口站立 → 倒挂绳端 → 回收艇上 → 升降笼里 → 走回台口。 */
function jumperLocal(bg: Bungee, t: number, out: THREE.Matrix4, boatRoot: (t: number, out: THREE.Matrix4) => THREE.Matrix4, tmp: THREE.Matrix4): THREE.Matrix4 | null {
  const c = mod(t, BUNGEE_CYCLE)
  if (c < BUNGEE_JUMP) return out.makeTranslation(0, bg.deckY, bg.hangZ - 0.6)
  if (c < BUNGEE_UNHOOK) {
    const d = bungeeDepth(t, bg.boat)
    // 起跳后 0.4 s 内从站立翻成倒挂
    const flip = Math.min(1, (c - BUNGEE_JUMP) / 0.4) * Math.PI
    out.makeTranslation(0, bg.hangY - d, bg.hangZ)
    return out.multiply(tmp.makeRotationX(flip))
  }
  if (c < 21.5) {
    // 回收艇上（园区 root → 塔局部）
    boatRoot(t, out)
    out.premultiply(tmp.copy(bg.m).invert())
    return out.multiply(tmp.makeTranslation(0.3, 0.3, 0.4))
  }
  if (c < 22.5) return null
  if (c < 28) {
    cageCenter(bg, t, V)
    return out.makeTranslation(V.x, V.y - BG_CAGE_H / 2 + 0.06, V.z)
  }
  const u = smooth((c - 28) / 2)
  const top = bg.cageT(28)
  return out.makeTranslation(0, bg.deckY, lerp(bg.tz * top + 1.2, bg.hangZ - 0.6, u))
}

const V = new THREE.Vector3()

// ── 南太平洋设备总入口 ─────────────────────────────────────────────────────

/** 南太平洋设备总入口（landmarks.ts → pacificLandmarks 调用）：静态件 + 2 个 partRig + 4 个第一视角座位。 */
export function pacificRides(b: ParkBuild): void {
  const desk = b.toon.tier === 'desktop'
  const bg = bungeeTower(b, desk)
  const coaster = coasterRide(b, desk)
  const surf = surfRide(b, desk)
  const laser = laserPool(b, desk)
  const tmp = new THREE.Matrix4()
  const tmp2 = new THREE.Matrix4()

  // 回收艇（园区 root 局部）
  const boatRoot = (t: number, out: THREE.Matrix4): THREE.Matrix4 => {
    const own = bungeeLive.run
    if (own && own.boatX === own.boatX) {
      // 玩家坐这一趟：艇按玩家编排让开落点 / 接人 / 靠码头
      out.makeRotationY(own.boatYaw)
      out.setPosition(own.boatX, WATER_Y + 0.02 + 0.04 * Math.sin(t * 2.1), own.boatZ)
      return out
    }
    const r = rescueAt(bg.wait, bg.pier, t, BUNGEE_CYCLE)
    out.makeRotationY(r.yaw)
    out.setPosition(r.x, WATER_Y + 0.02 + 0.04 * Math.sin(t * 2.1), r.z)
    return out
  }

  // ① pacific-coaster：机车 + 客车 + 升降笼 + 主绳 + 跳客
  const nTrain = 1 + coaster.cars
  const iCage = nTrain
  const iRope = nTrain + 1
  const iJumper = nTrain + 2
  const HIDE = new THREE.Matrix4().makeScale(1e-4, 1e-4, 1e-4)
  const cPose = (t: number, i: number, out: THREE.Matrix4): void => {
    if (i < nTrain) {
      coaster.pose(t, i, out)
      return
    }
    if (i === iCage) {
      cageCenter(bg, t, V)
      out.copy(bg.m).multiply(tmp.makeTranslation(V.x, V.y, V.z))
      return
    }
    if (i === iRope) {
      const c = mod(t, BUNGEE_CYCLE)
      const d = c < BUNGEE_JUMP || bungeeLive.run?.hideDemo ? 0 : bungeeDepth(t, bg.boat)
      if (d < 0.05) {
        out.copy(HIDE)
        return
      }
      out.copy(bg.m).multiply(tmp.makeTranslation(0, bg.hangY, bg.hangZ)).multiply(tmp2.makeScale(1, d, 1))
      return
    }
    const j = jumperLocal(bg, t, tmp2, boatRoot, tmp)
    if (!j) out.copy(HIDE)
    else out.copy(bg.m).multiply(j)
  }
  const sc = MLD_SITES.coasterStation
  partRig(
    b,
    { name: 'pacific-coaster', parts: nTrain + 3, center: [(sc.x + bg.wait[0]) / 2, 18, (sc.z + bg.wait[1]) / 2], radius: 75, updateM: 200, hideFar: !desk, showM: desk ? undefined : 140 },
    (i, k) => {
      if (i < nTrain) coaster.draw(i, k)
      else if (i === iCage) drawCage(k)
      else if (i === iRope) k.box(0x212121, 0.09, 1, 0.09, 0, -0.5, 0)
      // iJumper：V2-A 起不烤积木跳客（空件不进几何），人由人群按桂林OL模板画
    },
    cPose,
  )

  // 运转统计（atmos.ridesMovingInView）：蹦极绳 + 跳客、过山车列车画在 partRig 里不占骨，按动件中心登记
  const mvM = new THREE.Matrix4()
  rideMover(b, 'bungee', (t, out) => {
    const d = bungeeDepth(t, bg.boat)
    out.set(0, bg.hangY - d / 2, bg.hangZ).applyMatrix4(bg.m)
    return Math.max(8, d / 2 + 3)
  })
  rideMover(b, 'coaster', (t, out) => {
    coaster.pose(t, nTrain >> 1, mvM)
    out.setFromMatrixPosition(mvM)
    return 4 + nTrain * 1.5
  })

  // 蹦极表演跳客（V2-A 场景乘客）：台口站 → 倒挂绳端 → 回收艇 → 升降笼 → 走回台口，位姿同 jumperLocal，站姿矩阵照搬（倒挂也照搬）
  const sjm = new THREE.Matrix4()
  const sjt = new THREE.Matrix4()
  registerSceneRiders(b, {
    n: 1,
    sit: false,
    seed: 0x6267,
    // 移动档 rig 140 m 外藏（showM）
    maxM: desk ? undefined : 135,
    pose: (t, _k, out) => {
      // 玩家坐这一趟：演示跳客不在场（玩家自己就是跳客）
      if (bungeeLive.run?.hideDemo) return false
      const j = jumperLocal(bg, t, sjm, boatRoot, sjt)
      if (!j) return false
      out.copy(bg.m).multiply(j)
      return true
    },
  })

  // ② pacific-boats：镭射战船 + 冲浪 3 艘 + 回收艇
  const dispatch = surfDispatch((phase, boat, out) => surfPose(surf, phase, boat, out))
  const iSurf = laser.boats
  const iRescue = laser.boats + SURF_BOATS
  const bPose = (t: number, i: number, out: THREE.Matrix4): void => {
    if (i < iSurf) laserPose(laser, t, i, out, tmp)
    else if (i < iRescue) dispatch.boatPose(t, i - iSurf, out)
    else boatRoot(t, out)
  }
  const ls = MLD_SITES.laserPool
  partRig(
    b,
    { name: 'pacific-boats', parts: iRescue + 1, center: [(ls.x + 100) / 2, 4, (ls.z + 10) / 2], radius: 62, hideFar: true, updateM: 150, showM: desk ? undefined : 110 },
    (i, k) => {
      if (i < iSurf) drawLaserBoat(k, i, desk)
      else if (i < iRescue) drawSurfBoat(k, i - iSurf + 1, desk)
      else drawRescueBoat(k, desk)
    },
    bPose,
  )

  // 第一视角座位
  // 过山车分座：V1 乘坐流程按 ctx.slot 分到可坐的空座，上座自带台阶走位（rides/pacific.coaster/seat.ts）
  registerSeat(b, 'pacific.coaster', coasterSeat(cPose, coaster.cars, desk, COASTER_SEAT.eye, COASTER_SEAT.look))
  registerSeat(b, 'pacific.surf', dispatch.seat)
  registerSeat(b, 'pacific.laser', laserSeat(bPose, laser))
  // 蹦极：跳客眼睛（倒挂时头朝下 → 视线朝湖面）；艇上 / 笼里看塔。capacity 2 按 slot 左右分座（rides/pacific.bungee/seat.ts），
  // 落站（landed）从塔顶缓降到湖边码头下客点，避免瞬移；离座后框架再沿出口通道走上岸。
  const jm = new THREE.Matrix4()
  const jl = new THREE.Matrix4()
  const jt = new THREE.Matrix4()
  const topP = new THREE.Vector3()
  const pierP = new THREE.Vector3()
  const pierF = new THREE.Vector3(-1, -0.08, -0.18).normalize()
  // 同批最多 capacity 2 名乘客，按 slot 各记一份落站时钟（座位回调对所有 rider 共用）。
  const lastStage = new Map<number, string>()
  const landAt = new Map<number, number>()
  registerSeat(b, 'pacific.bungee', (t, seat, fwd, ctx) => {
    if (!jumperLocal(bg, t, jl, boatRoot, jt)) return false
    const stage = ctx?.stage ?? 'ride'
    const slot = Math.max(0, Math.floor(ctx?.slot ?? 0))
    const dx = bungeeSlotDx(slot)
    jm.copy(bg.m).multiply(jl)
    topP.set(dx, 1.6 * BG_JUMPER_S, 0.12).applyMatrix4(jm)
    const c = mod(t, BUNGEE_CYCLE)
    const jump = c >= BUNGEE_JUMP && c < BUNGEE_UNHOOK
    if (stage === 'landed') {
      if (lastStage.get(slot) !== 'landed') landAt.set(slot, t)
      // 码头站位：两名乘客在码头岸端并排（沿甲板宽 z 分开），脸朝出口园路
      const [ux, uz] = BUNGEE_UNLOAD
      const side = dx > 0 ? 1 : -1
      pierP.set(ux, groundHeight(ux, uz) + 1.6, uz + side * 0.35)
      seat.lerpVectors(topP, pierP, bungeeLandBlend(t - (landAt.get(slot) ?? t)))
      fwd.copy(pierF)
    } else {
      seat.copy(topP)
      if (jump) fwd.set(0, -1, 0.25).transformDirection(bg.m)
      else fwd.set(0, -0.25, 1).transformDirection(jm)
    }
    lastStage.set(slot, stage)
    return true
  })
}
