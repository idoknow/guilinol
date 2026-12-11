/**
 * 惊涛骇浪 `pirate.storm` 设备本体（12-10 重做，照实拍 harvest_v3/05_pirate_village/pirate_waves_baidu_06.jpg）。
 *
 * 片区 lands/pirate/rides.ts 调这里画：静态件进海盗区实体桶（stormStatic），会动的 13 件进片区 partRig（drawStormPart + stormPose）。
 * - 台面：圆台 R 5.4 × 0.6 m，侧裙红黄扇面板；台面上客圈刷蓝。黑铁栏一圈，34° 上客闸、0° 出口闸，西侧石堡操作亭。
 * - 中心：蓝色粗柱（深蓝链环）顶一圈白浪沫 + 蓝浪尖，浪上顶一艘船头高翘的黄船（蓝舷窗、红橙桅杆横桁、米色帆）。
 * - 转环（件 0）：铰点高度一圈黄转环 + 红腰带 + 六个铰座 + 白浪沫裙，绕柱转。
 * - 六臂（件 1–6）：黄底红橙菱格扁梁，臂端铰点吊座舱。
 * - 座舱（件 7–12）：一排 4 座朝外，蓝色浪卷靠背 + 白浪沫边 + 顶上黄城垛冠（红带），各座黄压杠，腿悬空踩蓝踏杆。
 *
 * 去掉的旧件（12-10 投诉）：霓虹蓝环、box 拼的倾斜沉船和断桅破帆、红箱梁臂、藏青方盒座舱、整盘浪尖转盘（与 GPU 覆壳双份）。
 *
 * 尺寸、姿态、座位系见 ./rig.ts（座位 / 骑手 / 单测共用同一套数）。
 */
import * as THREE from 'three'
import {MLD_SITES} from '../../../contract.ts'
import {glow, place, shade, type Kit, type ParkBuild} from '../../kits/legacy.ts'
import {CONCRETE, booth, fenceArc, gate, litSign} from '../../kits/ride-parts-pirate-pacific.ts'
import {STORM_ARM, STORM_ARMS, STORM_HINGE, STORM_HUB} from './clock.ts'
import {
  STORM_BAR,
  STORM_DECK_R,
  STORM_DECK_Y,
  STORM_FOOT,
  STORM_SEATS,
  STORM_SEAT_TOP,
  STORM_SEAT_X,
  STORM_SEAT_Z,
  type StormGeo,
} from './rig.ts'

const TAU = Math.PI * 2
const DEG = Math.PI / 180

/** 色板：实拍蓝浪柱 / 白浪沫 / 黄船黄臂 / 红橙菱格 + 园区票根藏青。 */
export const STORM_PAL = {
  wave: 0x2f74c0,
  waveDeep: 0x1d4f8f,
  waveLight: 0x8fc3e8,
  foam: 0xf3f1ea,
  yellow: 0xf2c230,
  orange: 0xe0552b,
  red: 0xc8402c,
  navy: 0x1e3a6e,
  stone: 0xd8d2c4,
  iron: 0x23262b,
  wood: 0xa8763e,
  sail: 0xf4efe2,
} as const

/** 船身侧影（x 沿船长、y 上；船首 +x 高翘，船尾带尾楼），挤出成船体。 */
function hullShape(): THREE.Shape {
  const s = new THREE.Shape()
  s.moveTo(-1.7, 0)
  s.lineTo(1.0, 0)
  s.quadraticCurveTo(1.9, 0.05, 2.25, 1.15)
  s.lineTo(1.95, 1.2)
  s.quadraticCurveTo(1.4, 0.75, 0.9, 0.72)
  s.lineTo(-1.3, 0.72)
  s.lineTo(-1.45, 1.1)
  s.lineTo(-2.0, 1.12)
  s.quadraticCurveTo(-2.05, 0.4, -1.7, 0)
  return s
}

/** 座舱浪卷靠背侧影（舱系 x–y）：背板贴铰点，顶上浪头往前卷过骑手头顶。 */
function waveBackShape(): THREE.Shape {
  const s = new THREE.Shape()
  s.moveTo(0, -1.2)
  s.lineTo(0.24, -1.2)
  s.lineTo(0.24, -0.3)
  s.quadraticCurveTo(0.27, 0.1, 0.38, 0.28)
  s.quadraticCurveTo(0.48, 0.3, 0.6, 0.26)
  s.quadraticCurveTo(0.58, 0.42, 0.38, 0.5)
  s.quadraticCurveTo(0.15, 0.5, 0, 0.3)
  s.lineTo(0, -1.2)
  return s
}

/** 浪尖侧影（x 朝外、y 上）：中心柱顶那圈浪。 */
function crestShape(): THREE.Shape {
  const s = new THREE.Shape()
  s.moveTo(-0.35, 0)
  s.lineTo(0.3, 0)
  s.quadraticCurveTo(0.45, 0.35, 0.2, 0.75)
  s.quadraticCurveTo(0.05, 0.95, -0.15, 0.8)
  s.quadraticCurveTo(0.08, 0.7, 0.05, 0.45)
  s.quadraticCurveTo(-0.1, 0.2, -0.35, 0)
  return s
}

function extrude(shape: THREE.Shape, depth: number, desk: boolean, bevel: number): THREE.ExtrudeGeometry {
  const g = new THREE.ExtrudeGeometry(shape, {
    depth,
    curveSegments: desk ? 6 : 3,
    bevelEnabled: desk && bevel > 0,
    bevelThickness: bevel,
    bevelSize: bevel * 0.8,
    bevelSegments: 2,
  })
  g.translate(0, 0, -depth / 2)
  return g
}

/** 中心柱顶的黄船（k 原点 = 船底中点，船首朝 +x）。 */
function drawShip(k: Kit, desk: boolean): void {
  const P = STORM_PAL
  k.geo(P.yellow, extrude(hullShape(), 1.1, desk, 0.14), 0.15, 0, 0)
  // 红橙舷带 + 甲板
  const half = desk ? 0.69 : 0.55
  k.box(P.orange, 2.4, 0.09, half * 2 + 0.04, -0.15, 0.66, 0)
  k.box(P.wood, 2.25, 0.04, 1.18, -0.2, 0.72, 0)
  // 蓝圆舷窗
  const n = desk ? 4 : 3
  for (let i = 0; i < n; i++) {
    const x = -1.05 + (i * 1.9) / (n - 1)
    for (const e of [-1, 1]) k.ball(P.wave, 0.12, x, 0.38, e * (half + 0.01), 8, 5, 1, 1, 0.3)
  }
  // 桅杆、横桁、米帆、瞭望斗、红旗、船首斜桅
  k.cyl(P.orange, 0.08, 0.06, 2.8, 6, 0.05, 0.72, 0)
  k.box(P.orange, 0.07, 0.07, 1.9, 0.05, 2.75, 0)
  k.box(P.sail, 0.05, 1.45, 1.6, 0.11, 1.95, 0, 0, 0, -4 * DEG)
  k.cyl(P.red, 0.22, 0.25, 0.22, 8, 0.05, 3.05, 0)
  k.box(P.red, 0.5, 0.26, 0.02, 0.33, 3.42, 0)
  k.beam(P.orange, new THREE.Vector3(2.05, 1.1, 0), new THREE.Vector3(2.85, 1.45, 0), 0.07)
  if (desk) {
    k.box(P.wood, 0.05, 0.05, 1.5, -1.72, 1.16, 0)
    k.cyl(P.orange, 0.03, 0.03, 0.4, 4, -1.72, 1.12, 0.62)
    k.cyl(P.orange, 0.03, 0.03, 0.4, 4, -1.72, 1.12, -0.62)
  }
}

/**
 * 静态件：台面、中心柱 + 浪冠 + 黄船、围栏闸门、操作亭、灯柱。返回设施原点（台底中心，地面高）。
 */
export function stormStatic(b: ParkBuild): StormGeo {
  const P = STORM_PAL
  const s = MLD_SITES.stormWaves
  const desk = b.toon.tier === 'desktop'
  const p = place(b, 'pirate', s.x, s.z, 0)
  const k = p.k
  const R = STORM_DECK_R
  const H = STORM_DECK_Y
  const seg = desk ? 32 : 16
  // 圆台 + 上客圈刷蓝 + 中间石面
  k.cyl(P.stone, R, R + 0.08, H, seg, 0, 0, 0)
  k.cyl(P.wave, 5.05, 5.05, 0.02, seg, 0, H, 0)
  k.cyl(P.stone, 2.9, 2.9, 0.03, seg, 0, H, 0)
  // 侧裙红黄扇面板
  const fan = desk ? 24 : 12
  const fw = ((TAU * (R + 0.1)) / fan) * 0.92
  for (let i = 0; i < fan; i++) {
    const a = ((i + 0.5) / fan) * TAU
    k.box(i % 2 ? P.yellow : P.red, fw, H * 0.72, 0.04, Math.sin(a) * (R + 0.1), H * 0.48, Math.cos(a) * (R + 0.1), a)
  }
  // 中心蓝浪柱（深蓝链环）
  k.cyl(P.wave, 0.66, 0.58, 6.5, desk ? 14 : 10, 0, H, 0)
  if (desk) for (let i = 0; i < 9; i++) k.cyl(P.waveDeep, 0.66, 0.66, 0.08, 14, 0, H + 3.4 + i * 0.32, 0)
  // 柱顶浪冠：白浪沫托 + 一圈蓝浪尖 + 浪沫团
  const top = H + 6.5
  k.cyl(P.foam, 1.05, 1.45, 0.4, desk ? 16 : 10, 0, top - 0.3, 0)
  const crest = desk ? 10 : 6
  const cg = extrude(crestShape(), 0.55, desk, 0)
  for (let i = 0; i < crest; i++) {
    const a = (i / crest) * TAU
    k.at(Math.sin(a) * 1.15, top, Math.cos(a) * 1.15, a - Math.PI / 2).geo(i % 2 ? P.waveLight : P.wave, cg)
    k.ball(P.foam, desk ? 0.2 : 0.24, Math.sin(a + 0.3) * 1.35, top + 0.08, Math.cos(a + 0.3) * 1.35, desk ? 8 : 6, desk ? 5 : 4, 0.7)
  }
  drawShip(k.at(0, top + 0.25, 0, 0.55, 0, 10 * DEG), desk)
  glow(p, 0, top + 3.6, 0, 0xffc46b, 1.0)
  // 黑铁栏：台面外沿一圈，34° 上客闸、0° 出口闸
  const fenceSeg = desk ? 20 : 10
  const gapA = [28 * DEG, 40 * DEG]
  const gapB = [-6 * DEG, 6 * DEG]
  const arcs: [number, number][] = [
    [gapA[1], gapB[0] + TAU],
    [gapB[1], gapA[0]],
  ]
  for (const [a0, a1] of arcs)
    fenceArc(k, R - 0.15, a0, a1, Math.max(2, Math.round(((a1 - a0) / TAU) * fenceSeg)), 1.1, H)
  for (const a of [34 * DEG, 0]) {
    gate(k, Math.sin(a) * (R - 0.15), Math.cos(a) * (R - 0.15), a, 1.0, H)
    k.at(Math.sin(a) * (R + 0.35), 0, Math.cos(a) * (R + 0.35), a).block(CONCRETE, 1.2, 0.3, 0.9, 0, 0, 0)
  }
  // 石堡操作亭（垛口女儿墙）+ 原名招牌
  const bx = -5.1
  const bz = 3.9
  const ba = Math.atan2(-bx, -bz)
  booth(p, bx, bz, ba, 2.2, 1.8, 2.6, 0xd8d6ce, 0x8f8a80)
  const bk = k.at(bx, 2.6, bz, ba)
  for (let i = 0; i < 4; i++) bk.block(0xd8d6ce, 0.35, 0.4, 0.35, -0.9 + i * 0.6, 0.22, 0.95)
  litSign(p, 'storm', 2.6, bx - Math.sin(ba) * 0.2, 3.5, bz - Math.cos(ba) * 0.2, ba + Math.PI, 0x0d47a1, 0xffd54f)
  // 船灯柱 2 根（东 / 西，避开园路）：铁杆 + 暖色马灯
  for (const a of [80 * DEG, 270 * DEG]) {
    const lx = Math.sin(a) * (R + 0.05)
    const lz = Math.cos(a) * (R + 0.05)
    k.block(P.iron, 0.14, 4.2, 0.14, lx, 0, lz)
    k.cyl(P.iron, 0.16, 0.2, 0.08, 6, lx, 4.2, lz)
    k.ball(0xffc46b, 0.17, lx, 4.42, lz, 8, 5)
    k.cone(P.iron, 0.22, 0.2, 6, lx, 4.6, lz)
    glow(p, lx, 4.42, lz, 0xffc46b, 0.9)
  }
  shade(p, 12, 12)
  return {x: p.x, y: p.y, z: p.z}
}

/** 会动的件（partRig 'pirate' 里惊涛骇浪段第 i 件）：0 转环、1–6 臂、7–12 座舱。 */
export function drawStormPart(k: Kit, i: number, desk: boolean): void {
  const P = STORM_PAL
  if (i === 0) {
    // 转环（原点 = 台面中心，铰点在 y = HINGE − DECK）
    const hy = STORM_HINGE - STORM_DECK_Y
    const seg = desk ? 16 : 10
    k.cyl(P.yellow, 1.2, 1.2, 0.9, seg, 0, hy - 0.45, 0)
    k.cyl(P.red, 1.23, 1.23, 0.14, seg, 0, hy - 0.07, 0)
    k.cyl(P.wave, 1.2, 0.85, 0.32, seg, 0, hy + 0.45, 0)
    for (let a = 0; a < STORM_ARMS; a++) {
      const th = (a * TAU) / STORM_ARMS
      k.box(P.iron, 0.32, 0.56, 0.42, Math.cos(th) * 1.3, hy, -Math.sin(th) * 1.3, th)
    }
    const puff = desk ? 12 : 6
    for (let j = 0; j < puff; j++) {
      const a = ((j + 0.5) / puff) * TAU
      k.ball(P.foam, 0.26, Math.sin(a) * 1.15, hy - 0.5, Math.cos(a) * 1.15, desk ? 8 : 6, 4, 0.75)
    }
    return
  }
  if (i <= STORM_ARMS) {
    // 臂（原点 = 铰点，+x 沿臂）：黄扁梁 + 两面红橙菱格 + 上下红边 + 两头铰节
    const L = STORM_ARM
    k.box(P.yellow, L, 0.36, 0.2, L / 2, 0, 0)
    const n = desk ? 7 : 4
    for (let j = 0; j < n; j++) {
      const x = ((j + 0.5) / n) * L
      for (const e of [-1, 1]) k.box(P.orange, 0.2, 0.2, 0.02, x, 0, e * 0.105, 0, 0, Math.PI / 4)
    }
    if (desk) for (const e of [-1, 1]) k.box(P.red, L, 0.04, 0.22, L / 2, e * 0.18, 0)
    k.cyl(P.iron, 0.16, 0.16, 0.34, 8, 0, 0, -0.17, 0, Math.PI / 2)
    k.cyl(P.iron, 0.13, 0.13, 0.5, 8, L, 0, -0.25, 0, Math.PI / 2)
    return
  }
  // 座舱（舱系 G：原点 = 臂端铰点，+x 朝外）
  const W = 2.24
  k.geo(P.wave, extrude(waveBackShape(), W, desk, 0.03))
  const side = extrude(waveBackShape(), 0.05, desk, 0)
  for (const e of [-1, 1]) k.geo(P.foam, side, 0, 0, e * (W / 2 + 0.03))
  const puff = desk ? 5 : 3
  for (let j = 0; j < puff; j++) {
    const z = -0.9 + (j * 1.8) / (puff - 1)
    k.ball(P.foam, 0.15, 0.47, 0.42, z, desk ? 8 : 6, 4, 0.7)
  }
  // 顶上黄城垛冠 + 红带
  k.box(P.yellow, 0.36, 0.2, W + 0.06, 0.1, 0.56, 0)
  k.box(P.red, 0.38, 0.05, W + 0.08, 0.1, 0.5, 0)
  const mer = desk ? 6 : 4
  for (let j = 0; j < mer; j++) {
    const z = -(W / 2 - 0.15) + (j * (W - 0.3)) / (mer - 1)
    k.box(P.yellow, 0.3, 0.16, 0.2, 0.1, 0.74, z)
  }
  // 铰节
  k.cyl(P.iron, 0.13, 0.13, 0.5, 8, 0, 0, -0.25, 0, Math.PI / 2)
  // 座底梁 + 四座 + 扶手隔板 + 压杠 + 踏杆
  k.box(P.wave, 0.5, 0.12, W, STORM_SEAT_X - 0.05, STORM_SEAT_TOP - 0.16, 0)
  for (const z of STORM_SEAT_Z) {
    k.box(P.navy, 0.42, 0.1, 0.44, STORM_SEAT_X, STORM_SEAT_TOP - 0.05, z)
    const a = new THREE.Vector3(STORM_SEAT_X + 0.19, STORM_SEAT_TOP, z)
    const c = new THREE.Vector3(STORM_BAR.x, STORM_BAR.y, z)
    k.beam(P.yellow, a, c, 0.06)
    k.box(P.yellow, 0.07, 0.07, 0.38, STORM_BAR.x, STORM_BAR.y, z)
    if (desk) for (const e of [-1, 1]) k.box(P.iron, 0.08, 0.08, 0.09, STORM_BAR.x, STORM_BAR.y, z + e * 0.14)
  }
  for (let j = 0; j < STORM_SEATS - 1; j++) {
    const z = (STORM_SEAT_Z[j] + STORM_SEAT_Z[j + 1]) / 2
    k.box(P.yellow, 0.36, 0.16, 0.05, STORM_SEAT_X - 0.02, STORM_SEAT_TOP + 0.08, z)
  }
  k.box(P.wave, 0.1, 0.06, W - 0.1, STORM_FOOT.x, STORM_FOOT.y - 0.03, 0)
  for (const e of [-1, 1]) {
    const a = new THREE.Vector3(STORM_SEAT_X + 0.12, STORM_SEAT_TOP - 0.2, e * 1.02)
    const c = new THREE.Vector3(STORM_FOOT.x, STORM_FOOT.y - 0.03, e * 1.02)
    k.beam(P.wave, a, c, 0.06)
  }
}
