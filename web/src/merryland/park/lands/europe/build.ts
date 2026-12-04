// @frame plan
/**
 * 欧洲区 片区构建（R1b-6b，照 pacific/build.ts 结构）：spec 纯数据 + ParkBuild 画法。
 * 地标沿用 legacy.ts（本轮已改：鹅黄圆塔尖顶 ×1.35 + 白窗套；威尼斯商店珊瑚粉四级阶梯山墙 + 双蓝鳞尖塔 + 三连拱；
 * 熊猫城堡双塔锥顶 ×1.35 + 拱窗 + 拱门；马可波罗双层喷泉；D式漂移黑白格龙门 + 起跑灯 + 静置卡丁车 + 蓝檐维修棚）。
 * 本文件补：#20 白石拱门（无字，铸铁拱 + 柱顶煤气灯 + 花钵）、各口铸铁煤气灯 / 花箱 / 长椅 / 修剪绿篱 / 圆锥柏 /
 * 小花车 / 轮胎堆，两组排队栏，夜煤气灯暖白。全部部件 place(b, 'europe') → 进 town / kart 两簇。道具无字（红线 1）。
 */
import * as THREE from 'three'
import type { LegacyLandAdapter } from '../../core/types.ts'
import { glow, place, shade, type ParkBuild, type Place } from '../../kits/legacy.ts'
import { bench, flowerbed, queueLanes } from '../../kits/props.ts'
import { groundHeight } from '../../terrain.ts'
import { queueAt, queueLanesArgs } from '../queues.ts'
import { europeLandmarks } from './legacy.ts'
import { EUROPE_GATE, EUROPE_LAYOUT, EUROPE_PAVE, EUROPE_QUEUES, EUROPE_SPEC, type EuropeProp, type EuropeQueueId } from './spec.ts'

export const europeLand: LegacyLandAdapter & { readonly spec: typeof EUROPE_SPEC } = {
  land: 'europe',
  spec: EUROPE_SPEC,
  build: (b: ParkBuild) => europeLandBuild(b),
}

const PI = Math.PI
const IRON = 0x1c1e22
const STONE = 0xefe6d2
const STONE_D = 0xd6cbb2
const LAMP = 0xfff0c8
const HEDGE = 0x3f6a34
const HEDGE_L = 0x4f7e40
const CYPRESS = 0x2f5a32
const CORAL = 0xf29a8c
const CREAM = 0xefe2c0

function lcg(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 4294967296
  }
}

/** 铸铁煤气灯：八角底座 + 细柱 + 卷草横担 + 四面玻璃灯笼（夜暖白 #FFF0C8）。 */
function gasLamp(p: Place, h = 3.2, ox = 0, oy = 0, oz = 0): void {
  const k = p.k.at(ox, oy, oz)
  const n = p.neon.at(ox, oy, oz)
  k.cyl(IRON, 0.2, 0.16, 0.45, 8, 0, 0, 0)
  k.cyl(IRON, 0.07, 0.055, h - 0.45, 6, 0, 0.45, 0)
  k.cyl(IRON, 0.11, 0.11, 0.08, 6, 0, Math.min(1.2, h * 0.4), 0)
  k.box(IRON, 0.5, 0.05, 0.05, 0, h - 0.25, 0)
  for (const e of [-1, 1]) k.ball(IRON, 0.05, e * 0.25, h - 0.18, 0, 5, 3)
  k.cyl(IRON, 0.06, 0.2, 0.14, 4, 0, h - 0.2, 0, PI / 4)
  n.cyl(LAMP, 0.16, 0.12, 0.42, 4, 0, h - 0.06, 0, PI / 4)
  k.cone(IRON, 0.24, 0.26, 4, 0, h + 0.36, 0, PI / 4)
  k.ball(IRON, 0.05, 0, h + 0.64, 0, 5, 3)
  glow(p, ox, oy + h + 0.15, oz, LAMP, 1.1)
}

/** 圆锥柏（C3 植被）：赭陶盆 + 深绿长锥（×1.2）。 */
function cypress(p: Place, rnd: () => number): void {
  const k = p.k
  const s = 1 + rnd() * 0.25
  k.cyl(0xb5643a, 0.5, 0.38, 0.5, 8, 0, 0, 0)
  k.cyl(0x4e3a2a, 0.46, 0.46, 0.04, 8, 0, 0.5, 0)
  k.cyl(0x5a4232, 0.07, 0.07, 0.5, 5, 0, 0.5, 0)
  k.cone(CYPRESS, 0.55 * s, 3.4 * s, 7, 0, 0.75, 0)
  k.cone(0x3a6a3c, 0.42 * s, 2.2 * s, 7, 0, 1.9 * s, 0)
  shade(p, 1.3, 1.3)
}

/** 修剪绿篱（沿局部 x 1.8 m，端墩到 ±1.15 —— 与 spec 碰撞 / EUROPE_PROP_R 同源）：方墩 + 浅绿顶面 + 两端石墩赭陶球。 */
function hedge(p: Place): void {
  const k = p.k
  k.block(HEDGE, 1.8, 0.85, 0.85, 0, 0, 0)
  k.block(HEDGE_L, 1.7, 0.08, 0.75, 0, 0.85, 0)
  for (const e of [-1, 1]) {
    k.block(STONE_D, 0.3, 0.9, 0.3, e * 1.0, 0, 0)
    k.ball(0xb5643a, 0.16, e * 1.0, 1.04, 0, 6, 4)
  }
  shade(p, 2.4, 1.2)
}

/** 小花车：木轮手推车 + 珊瑚 / 奶油条纹篷 + 三层花箱（无字）。 */
function flowerCart(p: Place, rnd: () => number): void {
  const k = p.k
  k.block(0x7a4a2a, 1.8, 0.7, 0.9, 0, 0.35, 0)
  k.block(CREAM, 1.84, 0.08, 0.94, 0, 1.05, 0)
  for (const e of [-1, 1]) {
    k.cyl(0x3a2a1a, 0.38, 0.38, 0.07, 10, e * 0.6, 0.38, 0.5, 0, PI / 2)
    k.cyl(0x3a2a1a, 0.38, 0.38, 0.07, 10, e * 0.6, 0.38, -0.5, 0, PI / 2)
  }
  k.box(0x3a2a1a, 0.06, 0.06, 0.9, 1.15, 0.85, 0, 0, 0, 0.3)
  for (const [x, z] of [[-0.82, -0.4], [0.82, -0.4], [-0.82, 0.4], [0.82, 0.4]] as const) k.cyl(0x6a4a2a, 0.03, 0.03, 1.4, 4, x, 1.1, z)
  for (let i = 0; i < 6; i++) p.cloth.box(i % 2 ? CREAM : CORAL, 0.33, 0.06, 1.15, -0.83 + i * 0.33, 2.55, 0, 0, 0.18)
  for (let t = 0; t < 3; t++) {
    k.block(0x5a4232, 1.5 - t * 0.35, 0.18, 0.5, 0, 1.13 + t * 0.32, -0.05 * t)
    for (let i = 0; i < 4 - t; i++) {
      const c = [0xe8505a, 0xf4d36a, 0xe8e2f0, 0xf29a8c][(i + t + Math.floor(rnd() * 4)) % 4]
      k.ball(c, 0.15, -0.55 + t * 0.17 + i * 0.37, 1.38 + t * 0.32, -0.05 * t, 5, 3)
    }
  }
  shade(p, 2.4, 1.6)
}

/** 卡丁车轮胎堆：四层黑胎 + 红白顶箍。 */
function tyres(p: Place): void {
  const k = p.k
  for (let j = 0; j < 4; j++) k.cyl(0x161616, 0.42, 0.42, 0.24, 10, 0, j * 0.24, 0)
  k.cyl(0xd8262a, 0.43, 0.43, 0.04, 10, 0, 0.94, 0)
  shade(p, 1.1, 1.1)
}

function layoutProps(b: ParkBuild): void {
  const rnd = lcg(0xe0c0b1e)
  for (const it of EUROPE_LAYOUT.props as readonly EuropeProp[]) {
    const p = place(b, 'europe', it.at[0], it.at[1], it.yaw)
    switch (it.kind) {
      case 'gas-lamp':
        gasLamp(p)
        break
      case 'planter':
        flowerbed(p, 'planter', rnd)
        break
      case 'bench':
        bench(p, 'wood')
        break
      case 'hedge':
        hedge(p)
        break
      case 'cypress':
        cypress(p, rnd)
        break
      case 'flower-cart':
        flowerCart(p, rnd)
        break
      case 'tyres':
        tyres(p)
        break
    }
    b.clear.push({ x: it.at[0], z: it.at[1], r: 1.6 })
  }
}

/** #20 白石拱门：两座方石墩（线脚 ×1.25）+ 双道铸铁半圆拱 + 卷草撑 + 拱顶金球 + 墩顶煤气灯 / 花钵；无字。 */
function archGate(b: ParkBuild): void {
  const g = EUROPE_GATE
  if (!g) return
  const p = place(b, 'europe', g.at[0], g.at[1], g.yaw)
  const k = p.k
  const span = Math.hypot(g.posts[0][0] - g.at[0], g.posts[0][1] - g.at[1])
  const pierH = 3.6
  let top = 0
  g.posts.forEach(([x, z], i) => {
    const e = i === 0 ? 1 : -1
    const y0 = groundHeight(x, z) - p.y
    const px = e * span
    k.block(STONE_D, 1.4, 0.5, 1.4, px, y0, 0)
    k.block(STONE, 1.1, pierH - 0.9, 1.1, px, y0 + 0.5, 0)
    // 嵌板 + 线脚
    for (const s of [-1, 1]) k.box(STONE_D, 0.7, 1.4, 0.04, px, y0 + 1.7, s * 0.57)
    k.block(STONE_D, 1.36, 0.16, 1.36, px, y0 + pierH - 0.4, 0)
    k.block(STONE, 1.5, 0.24, 1.5, px, y0 + pierH - 0.24, 0)
    // 柱顶煤气灯（短杆）+ 墩脚两侧花箱
    gasLamp(p, 1.5, px, y0 + pierH, 0)
    for (const s of [-1, 1]) {
      k.block(STONE_D, 0.9, 0.42, 0.5, px, y0, s * 1.0)
      k.ball(HEDGE_L, 0.36, px, y0 + 0.42, s * 1.0, 7, 4, 0.55)
      for (let f = 0; f < 4; f++) k.ball(f % 2 ? CORAL : 0xf4d36a, 0.09, px - 0.3 + f * 0.2, y0 + 0.62, s * 1.0, 5, 3)
    }
    top = Math.max(top, y0 + pierH)
  })
  // 双道铸铁半圆拱（XY 平面，跨两墩中心）+ 竖向卷草撑 + 拱顶金球
  for (const dz of [-0.28, 0.28]) {
    k.geo(IRON, new THREE.TorusGeometry(span, 0.07, 5, 28, PI), 0, top, dz)
    k.geo(IRON, new THREE.TorusGeometry(span - 0.55, 0.045, 4, 24, PI), 0, top, dz)
  }
  for (let i = 1; i < 8; i++) {
    const a = (i / 8) * PI
    const x = Math.cos(a) * (span - 0.28)
    const y = top + Math.sin(a) * (span - 0.28)
    k.box(IRON, 0.05, 0.55, 0.62, x, y, 0, 0, 0, a - PI / 2)
    k.ball(IRON, 0.07, x, y, 0, 5, 3)
  }
  k.ball(0xd4a63a, 0.32, 0, top + span + 0.2, 0, 8, 6)
  for (const e of [-1, 1]) k.ball(0xd4a63a, 0.14, e * span * 0.7, top + span * 0.72 + 0.1, 0, 6, 4)
  shade(p, span * 2 + 1.6, 1.8)
  b.clear.push({ x: g.at[0], z: g.at[1], r: span + 2.5 })
}

function queueGroups(b: ParkBuild): void {
  for (const id of Object.keys(EUROPE_QUEUES) as EuropeQueueId[]) {
    const g = EUROPE_QUEUES[id]
    if (!g) continue
    const a = queueLanesArgs(g)
    queueLanes(place(b, 'europe', a.x, a.z, a.yaw), 'europe', a.x0, a.dirX, a.lanes, a.pitch, a.z0, a.z1)
    const mid = (g.rails[0] + g.rails[g.rails.length - 1]) / 2
    const [cx, cz] = queueAt(g, (g.s0 + g.s1) / 2, mid)
    b.clear.push({ x: cx, z: cz, r: (g.s1 - g.s0) / 2 + 1.5 })
  }
}

function paveClears(b: ParkBuild): void {
  for (const set of EUROPE_PAVE) {
    for (const c of set.circles) b.clear.push({ x: c.x, z: c.z, r: c.r + 1 })
    for (const l of set.lines) {
      for (let i = 0; i + 1 < l.line.length; i++) {
        const [ax, az] = l.line[i]
        const [cx, cz] = l.line[i + 1]
        const n = Math.max(1, Math.ceil(Math.hypot(cx - ax, cz - az) / 4))
        for (let j = 0; j <= n; j++) b.clear.push({ x: ax + ((cx - ax) * j) / n, z: az + ((cz - az) * j) / n, r: l.half + 0.5 })
      }
    }
  }
}

function europeLandBuild(b: ParkBuild): void {
  europeLandmarks(b)
  archGate(b)
  layoutProps(b)
  queueGroups(b)
  paveClears(b)
  b.extra.push(...EUROPE_SPEC.obstacles)
}
