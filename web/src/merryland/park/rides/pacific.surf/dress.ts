/**
 * 飞艇冲浪排队陈设（W2B-2 升级）：星潮冲浪工坊展示阁 + 出口黄铜冲浪留影画廊立牌。
 * 全部画进调用方同一个静态桶（1 DC）；暖灯部件走 lampKit 夜灯标记（同桶同变换，夜间自发光由 lampMaterial 变体点亮）。
 * 中间那块冲浪板的顶点范围照旧交给 createBoardEgg：走近按 F 点亮金色、0.85 s 复原（surf.test.mjs 口径不变）。
 */
import * as THREE from 'three'
import { PATTERN_INDEX } from '../../core/types.ts'
import type { Bucket, Kit } from '../../../kit.ts'
import { lampKit } from '../../kits/night-lamp.ts'
import { MLD_LAND_PALETTE } from '../../style/palette.ts'
import { groundHeight } from '../../terrain.ts'
import type { Spot } from './layout.ts'

const PAC = MLD_LAND_PALETTE.pacific
const TEAK = 0x6b4226
const TEAK_D = 0x4a2c1a
const TEAK_L = 0x8a6a48
const BASALT = PAC.primary[1]
const BASALT_L = 0x55555a
const THATCH = PAC.roof[0]
const THATCH_D = PAC.roof[1]
const BRASS = 0xc8973a
const CARD = 0xf8eac6
const LAMP_AMBER = 0xffb066
const LAMP_GOLD = 0xffd08a
/** 三块浪板：珊瑚赤红 / 翡翠碧绿 / 太阳暖金；中脊撞色条纹。 */
const BOARD = [0xe85b35, 0x2fa58a, 0xe7c84d] as const
const STRIPE = [0xf4efe6, 0xe7c84d, 0xe85b35] as const

function vertices(b: Bucket): number {
  let n = 0
  for (const p of b.parts) n += p.geo.index ? p.geo.index.count : p.geo.attributes.position.count
  return n
}

/** 修长尖头鱼尾曲面浪板：多段轮廓 + 沿板长的翘度（rocker）弯折。 */
function boardGeo(mobile: boolean): THREE.ExtrudeGeometry {
  const s = new THREE.Shape()
  s.moveTo(0, 0.98)
  s.quadraticCurveTo(0.13, 0.82, 0.17, 0.5)
  s.quadraticCurveTo(0.21, 0.1, 0.17, -0.42)
  s.quadraticCurveTo(0.15, -0.68, 0.13, -0.8)
  // 鱼尾：尾缘中央内凹
  s.lineTo(0.05, -0.88)
  s.quadraticCurveTo(0, -0.78, -0.05, -0.88)
  s.lineTo(-0.13, -0.8)
  s.quadraticCurveTo(-0.15, -0.68, -0.17, -0.42)
  s.quadraticCurveTo(-0.21, 0.1, -0.17, 0.5)
  s.quadraticCurveTo(-0.13, 0.82, 0, 0.98)
  const g = new THREE.ExtrudeGeometry(s, { depth: 0.06, bevelEnabled: false, curveSegments: mobile ? 3 : 6 })
  const pos = g.attributes.position as THREE.BufferAttribute
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i)
    pos.setZ(i, pos.getZ(i) + 0.09 * y * y)
  }
  g.computeVertexNormals()
  return g
}

/** 三角织锦旗 / 浪纹齿（1 △，双面材质下两档同形）。 */
function pennant(w: number, h: number): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute([-w / 2, 0, 0, w / 2, 0, 0, 0, -h, 0], 3))
  g.computeVertexNormals()
  return g
}

/** 星潮冲浪工坊展示阁：柚木门架 + 双层茅草檐 + 火山岩踏台 + 檐下贝壳暖灯 + 三块曲面浪板。 */
export function drawRack(k: Kit, spot: Spot, mobile: boolean): { readonly egg: readonly [number, number]; readonly obstacle: { kind: 'box'; x: number; z: number; hw: number; hd: number; rot: number; label: string } } {
  const y = groundHeight(spot.x, spot.z)
  const p = k.at(spot.x, y, spot.z, spot.yaw)
  // 深灰火山岩踏台（两级）
  p.block(BASALT, 2.7, 0.16, 1.05, 0, 0, 0)
  p.block(BASALT_L, 2.3, 0.14, 0.85, 0, 0.16, 0)
  // 斜撑雕花柚木门架
  for (const sx of [-0.95, 0.95]) {
    p.block(TEAK, 0.16, 2.3, 0.16, sx, 0.3, 0)
    p.box(TEAK_D, 0.26, 0.1, 0.26, sx, 2.64, 0)
    if (!mobile) {
      p.box(TEAK_L, 0.21, 0.06, 0.21, sx, 1.92, 0)
      p.box(TEAK_L, 0.21, 0.06, 0.21, sx, 0.72, 0)
      p.beam(TEAK_D, new THREE.Vector3(sx, 0.42, 0), new THREE.Vector3(sx * 0.52, 1.5, 0), 0.07)
    }
  }
  p.box(TEAK_L, 2.14, 0.13, 0.13, 0, 1.62, 0)
  p.box(TEAK, 2.14, 0.1, 0.1, 0, 0.44, 0)
  // 横梁木雕浪花（桌面档三朵小白浪）
  if (!mobile) for (const wx of [-0.6, 0, 0.6]) p.ball(PAC.primary[0], 0.07, wx, 1.74, 0.02, 4, 3)
  // 两侧波利尼西亚彩绘浪纹侧板
  for (const sx of [-1.14, 1.14]) {
    p.box(TEAK_D, 0.05, 1.15, 0.52, sx, 1.0, 0)
    p.box(PAC.accent[7], 0.06, 0.16, 0.44, sx, 1.28, 0)
    if (!mobile) for (let i = 0; i < 3; i++) p.geo(PAC.primary[0], pennant(0.14, 0.12), sx + (sx > 0 ? 0.03 : -0.03), 0.92 - i * 0.24, 0, sx > 0 ? Math.PI / 2 : -Math.PI / 2)
  }
  // 三块尖头鱼尾曲面浪板（中间那块留精确顶点范围给彩蛋）
  let egg: readonly [number, number] = [0, 0]
  for (let i = 0; i < 3; i++) {
    const x = (i - 1) * 0.55
    const start = i === 1 ? vertices(k.bucket) : -1
    p.geo(BOARD[i], boardGeo(mobile), x, 0.98, 0.1, 0, -0.09, (i - 1) * 0.05)
    p.box(STRIPE[i], 0.055, 1.42, 0.02, x, 1.0, 0.17, 0, -0.09, (i - 1) * 0.05)
    if (!mobile) p.geo(TEAK_D, pennant(0.1, 0.16), x, 0.24, 0.02, 0, 0.5)
    if (i === 1) egg = [start, vertices(k.bucket)]
  }
  // 双层波浪纹茅草小檐
  const roof = k.at(spot.x, y, spot.z, spot.yaw)
  const thatch = roof.at()
  thatch.pat = PATTERN_INDEX.thatch
  thatch.cone(THATCH_D, 1.95, 0.4, mobile ? 5 : 7, 0, 2.62, 0)
  thatch.cone(THATCH, 1.55, 0.62, mobile ? 5 : 7, 0, 2.86, 0)
  roof.box(TEAK, 2.5, 0.1, 0.14, 0, 2.6, 0)
  // 檐下 5 颗暖琥珀贝壳小灯（夜亮）
  const lk = lampKit(roof)
  for (let i = 0; i < 5; i++) lk.ball(LAMP_AMBER, 0.06, (i - 2) * 0.44, 2.5, 0.16, 5, 3)
  return {
    egg,
    obstacle: { kind: 'box', x: spot.x, z: spot.z, hw: 1.15, hd: 0.55, rot: spot.yaw, label: 'mod:pacific.surf' },
  }
}

/** 出口黄铜雕花冲浪留影画廊立牌：双立柱柚木框 + 迷你草檐 + 暖金射灯 + 复古明信片展板（避障半径 0.36 由调用方登记）。 */
export function drawPhotoGallery(k: Kit, x: number, z: number, mobile: boolean): void {
  const y = groundHeight(x, z)
  const p = k.at(x, y, z, 0)
  p.block(BRASS, 0.56, 0.1, 0.42, 0, 0, 0)
  for (const sx of [-0.44, 0.44]) {
    p.block(TEAK, 0.12, 1.52, 0.12, sx, 0.1, 0)
    if (!mobile) p.box(BRASS, 0.17, 0.06, 0.17, sx, 0.9, 0)
  }
  p.box(TEAK_D, 1.08, 0.74, 0.08, 0, 1.36, 0)
  p.box(BRASS, 1.16, 0.06, 0.11, 0, 1.76, 0)
  p.box(BRASS, 1.16, 0.06, 0.11, 0, 0.96, 0)
  // 复古冲浪明信片展板（三张，面内 Z 轴微倾更有生活气；三层 z 错开杜绝共面打架）
  for (let i = 0; i < 3; i++) {
    const cx = (i - 1) * 0.33
    const tilt = (i - 1) * 0.06
    p.at(cx, 1.36, 0.046, 0, 0, tilt).plane(CARD, 0.28, 0.4, 0, 0, 0)
    p.at(cx, 1.42, 0.052, 0, 0, tilt).plane(i === 1 ? PAC.accent[7] : PAC.accent[8], 0.2, 0.16, 0, 0, 0)
    if (!mobile) p.at(cx, 1.26, 0.058, 0, 0, tilt + 0.3).plane(BOARD[i], 0.07, 0.22, 0, 0, 0)
  }
  // 顶部迷你小草檐
  const thatch = p.at()
  thatch.pat = PATTERN_INDEX.thatch
  thatch.cone(THATCH, 0.78, 0.34, mobile ? 5 : 7, 0, 1.8, 0)
  // 暖金画廊小射灯（夜亮）
  const lk = lampKit(p)
  for (const sx of [-0.36, 0.36]) {
    lk.ball(LAMP_GOLD, 0.05, sx, 1.72, 0.1, 5, 3)
    if (!mobile) p.box(TEAK_D, 0.08, 0.05, 0.08, sx, 1.78, 0.08)
  }
}

/** Highlight the middle board in place when the guest taps the rack; no new material or draw call. */
export function createBoardEgg(geo: THREE.BufferGeometry, range: readonly [number, number]) {
  const attr = geo.getAttribute('color') as THREE.BufferAttribute
  const base = (attr.array as Float32Array).slice(range[0] * 3, range[1] * 3)
  const paint = (hex: number) => {
    const c = new THREE.Color(hex)
    const a = attr.array as Float32Array
    for (let i = range[0]; i < range[1]; i++) {
      a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b
    }
    attr.addUpdateRange(range[0] * 3, (range[1] - range[0]) * 3)
    attr.needsUpdate = true
  }
  return {
    paint,
    reset() {
      ;(attr.array as Float32Array).set(base, range[0] * 3)
      attr.addUpdateRange(range[0] * 3, (range[1] - range[0]) * 3)
      attr.needsUpdate = true
    },
  }
}