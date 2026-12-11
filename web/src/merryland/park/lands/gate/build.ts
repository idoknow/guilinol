/**
 * 正门 A 票口（实测 +104.4, +254.7，门楼朝东面向停车场）+ 皮索假山台 + 园区围墙 / 中国城南仿古城墙
 * + 停车场南侧返程大巴落客港湾。所有尺寸与 contract.MLD_OBSTACLES 的碰撞体一一对应。
 * R3：片区卡 spec.ts（纯数据）+ 本文件（画）。门楼 / 围墙 / 城墙 / 排队栏 / 广场道具走 gateLand 进簇流式，
 * 返程港湾 + 常驻大巴走 buildReturnStop（base 常驻：上车点任何时刻都在）。R4 新区照抄本文件 + spec.ts 结构。
 *
 * 原型（PROTOTYPE-VISUAL-BIBLE 红线 1）：6 根大红圆柱 + 红橙（赭红）琉璃瓦平檐中式长廊门楼（R3b 按实拍定：片区卡旧写
 * 「翠绿瓦」有误），左右对称 2 层白墙八角重檐红橙瓦阁楼，白女儿墙深蓝立体繁体 `桂林 笑滿天 主題樂園` / `GUILIN MERRYLAND THEME PARK` + 云朵笑脸太阳徽标；
 * 门前红褐假山台 `5A级旅游景区` 红牌 + 三只皮索家族吉祥物托举 `AAAAA` 蓝云牌；黄黑腰高检票闸机。
 */
import * as THREE from 'three'
import { MLD_PARK, MLD_RETURN_PYLON_DX, localToWorld, returnDoorPoint, type MldXZ } from '../../../contract.ts'
import { PATTERN_INDEX, type LegacyLandAdapter } from '../../core/types.ts'
import { hipShape, octRoof, paintRoof, polyShape, type RoofPaint } from '../../kits/chinese.ts'
import { WALL_ASHLAR, atlasGeo, contactShadow, createBus, crenelWall, place, triGeo, type BusModel, type Kit, type ParkBuild, type Place, type XZ } from '../../kits/legacy.ts'
import { PROP_COLORS, balloonStall, bench, flagPole, flowerbed, kiosk, lampPost, mapBoard, parasol, queueLanes, signpost } from '../../kits/props.ts'
import { FENCE_TREE_RING_R, GATE_LAYOUT, GATE_QUEUE, GATE_QUEUE_YAW, GATE_SPEC, fenceTreeSpots, gateRoadPoint, inGateSight } from './spec.ts'
import { mazeYield } from '../../dress/queue-maze.ts'
import { mascotGroup } from './mascots.ts'
import { GATE_STONE, sceneStoneGeo, stoneFaceAt, stonePlants } from './stone.ts'
import { PROMENADE_CLEAR, PROMENADE_LAYOUT, PROMENADE_OBSTACLES } from './promenade.ts'
import { WINDOW_GLASS } from '../../style/night.ts'

const VERMILION = 0xb3231e
const BEAM_RED = 0x9e2a22
/** 柱廊平檐 / 售票亭瓦面：红橙琉璃瓦（实拍），封檐板赭红（与八角阁 TOWER_ROOF 同色系）。 */
const EAVE_TILE = 0xc8552e
const EAVE_FASCIA = 0x9e2a22
const WHITE_WALL = 0xf2efe6
const SOFFIT = 0xe4ddd0
const PLINTH = 0xe0dacb
const GOLD = 0xd9a53f
const WARM = 0xffd08a
const IRON = 0x2b3a33
const TURN_YELLOW = 0xf2c21a
const TURN_BLACK = 0x1c1c1c

/** R1b-5 门楼竖向夸张（片区卡 exaggeration.height）：柱廊 / 八角阁整体拉高，闸机 / 栏杆 / 假山台保持人尺度。 */
const GATE_H = GATE_SPEC.exaggeration.height
const STRETCH = new THREE.Matrix4().makeScale(1, GATE_H, 1)
/** 同桶子画笔，局部 y × GATE_H（水平不变：柱距 / 碰撞体与 contract 一致）。 */
function tall(k: Kit): Kit {
  const t = k.at()
  t.m.multiply(STRETCH)
  return t
}

const v3 = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z)

// ── M4 100×：门楼长廊举折曲面筒瓦檐 ──────────────────────────────────────

/**
 * 35 m 长廊瓦檐（局部 +z 朝外，y 为拉伸前坐标）：
 * surf = 举折微凹瓦面（t^1.35）+ 檐底 + 封檐板 + 逐垄滴水舌瓦（顶点色）；
 * ribs = 逐垄半圆筒瓦肋（顺曲面 4 段折线挤出）+ 檐口鎏金勾头瓦当圆盘。ribN = 0 只出瓦面（移动档）。
 */
function eaveGeos(w: number, ribN: number, lite = false): { surf: THREE.BufferGeometry; ribs: THREE.BufferGeometry | null } {
  const z0 = 4.5, z1 = 6.9, y0 = 7.78, y1 = 6.95, thick = 0.16
  const pz = (t: number) => z0 + (z1 - z0) * t
  const py = (t: number) => y0 - (y0 - y1) * t ** 1.35
  const pos: number[] = [], col: number[] = [], rpos: number[] = [], rcol: number[] = []
  const cc = new THREE.Color()
  const tri = (P: number[], K: number[], a: number[], b: number[], c: number[], want: number[], hex: number) => {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2]
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2]
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx
    if (nx * nx + ny * ny + nz * nz < 1e-12) return
    cc.setHex(hex)
    const order = nx * want[0] + ny * want[1] + nz * want[2] < 0 ? [a, c, b] : [a, b, c]
    for (const p of order) { P.push(p[0], p[1], p[2]); K.push(cc.r, cc.g, cc.b) }
  }
  const geoOf = (P: number[], K: number[]) => {
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3))
    g.setAttribute('color', new THREE.Float32BufferAttribute(K, 3))
    g.computeVertexNormals()
    return g
  }
  const cols = lite ? 12 : 18, rows = lite ? 2 : 3
  for (let i = 0; i < cols; i++) {
    const xa = -w / 2 + (w * i) / cols, xb = -w / 2 + (w * (i + 1)) / cols
    for (let r = 0; r < rows; r++) {
      const t0 = r / rows, t1 = (r + 1) / rows
      const A = [xa, py(t0), pz(t0)], B = [xb, py(t0), pz(t0)], C = [xb, py(t1), pz(t1)], D = [xa, py(t1), pz(t1)]
      tri(pos, col, A, B, C, [0, 1, 0.3], EAVE_TILE)
      tri(pos, col, A, C, D, [0, 1, 0.3], EAVE_TILE)
      const a2 = [xa, py(t0) - thick, pz(t0)], b2 = [xb, py(t0) - thick, pz(t0)], c2 = [xb, py(t1) - thick, pz(t1)], d2 = [xa, py(t1) - thick, pz(t1)]
      tri(pos, col, a2, b2, c2, [0, -1, 0], EAVE_FASCIA)
      tri(pos, col, a2, c2, d2, [0, -1, 0], EAVE_FASCIA)
    }
    tri(pos, col, [xa, py(1), pz(1)], [xb, py(1), pz(1)], [xb, py(1) - thick, pz(1)], [0, 0, 1], 0x8a3a26)
    tri(pos, col, [xa, py(1), pz(1)], [xb, py(1) - thick, pz(1)], [xa, py(1) - thick, pz(1)], [0, 0, 1], 0x8a3a26)
  }
  const pitch = w / Math.max(1, ribN)
  for (let i = 0; i < ribN; i++) {
    const xg = -w / 2 + (i + 1) * pitch
    tri(pos, col, [xg - pitch * 0.3, py(1) - 0.02, z1 + 0.01], [xg + pitch * 0.3, py(1) - 0.02, z1 + 0.01], [xg, py(1) - 0.16, z1 + 0.02], [0, 0.3, 1], 0xa8432a)
  }
  if (ribN > 0) {
    const R = 0.1, S = 3, SEG = 4
    for (let i = 0; i < ribN; i++) {
      const xm = -w / 2 + (i + 0.5) * pitch
      const hex = i % 2 ? 0xd06038 : 0xc8552e
      let prev: number[][] | null = null
      for (let s = 0; s <= S; s++) {
        const t = 0.02 + (0.98 * s) / S
        const ring: number[][] = []
        for (let g = 0; g <= SEG; g++) {
          const a = (g / SEG) * Math.PI
          ring.push([xm + R * Math.cos(a), py(t) + 0.015 + R * Math.sin(a), pz(t)])
        }
        if (prev) {
          for (let g = 0; g < SEG; g++) {
            const am = ((g + 0.5) / SEG) * Math.PI
            const want = [Math.cos(am), Math.sin(am), 0.2]
            tri(rpos, rcol, prev[g], prev[g + 1], ring[g + 1], want, hex)
            tri(rpos, rcol, prev[g], ring[g + 1], ring[g], want, hex)
          }
        }
        prev = ring
      }
      const cy = py(1) + 0.015 + R * 0.5, cz = z1 + 0.035
      for (let g = 0; g < 6; g++) {
        const a0 = (g / 6) * Math.PI * 2, a1 = ((g + 1) / 6) * Math.PI * 2
        tri(rpos, rcol, [xm, cy, cz], [xm + R * 1.3 * Math.cos(a0), cy + R * 1.3 * Math.sin(a0), cz], [xm + R * 1.3 * Math.cos(a1), cy + R * 1.3 * Math.sin(a1), cz], [0, 0, 1], GOLD)
      }
    }
  }
  return { surf: geoOf(pos, col), ribs: ribN > 0 ? geoOf(rpos, rcol) : null }
}

// ── 门楼长廊 ────────────────────────────────────────────────────────────

/** 门楼局部 → 世界（局部 +z = 东 / 停车场，+x = 北）。 */
function gw(lx: number, lz: number): MldXZ {
  const g = MLD_PARK.gate
  return localToWorld(g.x, g.z, g.yaw, lx, lz)
}

function colonnade(b: ParkBuild, k: Kit): void {
  const D = b.toon.tier === 'desktop'
  const P = MLD_PARK
  const rowZ = P.gateColumnRowZ
  // 6 根朱红大柱 × 前后两排（三级汉白玉须弥座、仰莲柱础、铜防撞箍、多层斗栱）；R3：柱径 ×1.15（片区卡 trim）
  const nb = tall(b.neon.at(...gateAt()))
  for (const lx of P.gateColumnsX) {
    for (const lz of [-rowZ, rowZ]) {
      k.cyl(0xd6cfbe, 0.88, 0.84, 0.12, 8, lx, 0, lz, Math.PI / 8)
      k.cyl(PLINTH, 0.82, 0.76, 0.45, 8, lx, 0, lz, Math.PI / 8)
      // 双层仰莲柱础：箍环 + 上下两圈莲瓣（错半格）
      k.cyl(0xece6d8, 0.7, 0.62, 0.14, 8, lx, 0.45, lz, Math.PI / 8, 0, 0, true)
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2
        // 圆瓣：压扁椭球（径向薄、切向宽、竖向长）外翻，贴近看不再是一圈白尖刺
        k.at(lx + Math.cos(a) * 0.62, 0.42, lz + Math.sin(a) * 0.62, -a, 0, -0.55).ball(0xe8e2d2, 0.15, 0, 0.12, 0, 6, 4, 1.15, 0.42, 1.05)
        if (D) {
          const a2 = a + Math.PI / 8
          k.at(lx + Math.cos(a2) * 0.55, 0.58, lz + Math.sin(a2) * 0.55, -a2, 0, -0.35).ball(0xf2ecdf, 0.13, 0, 0.1, 0, 6, 4, 1.1, 0.42, 1.05)
        }
      }
      k.cyl(VERMILION, 0.575, 0.55, 5.9, D ? 16 : 10, lx, 0.45, lz)
      if (D) k.cyl(0x8a6a3a, 0.6, 0.6, 0.1, 12, lx, 0.6, lz, 0, 0, 0, true)
      k.block(GOLD, 1.3, 0.35, 1.3, lx, 6.0, lz)
      k.cyl(GOLD, 0.62, 0.62, 0.12, 10, lx, 5.6, lz)
      // 斗栱层：坐斗十字栱 + 四角斗块 + 二跳交互斗 / 挑檐枋（桌面档）
      k.box(0xc08a30, 1.56, 0.14, 0.46, lx, 5.92, lz)
      k.box(0xc08a30, 0.46, 0.14, 1.56, lx, 5.92, lz)
      for (const ex of [-1, 1]) for (const ez of [-1, 1]) k.box(GOLD, 0.26, 0.14, 0.26, lx + ex * 0.56, 5.92, lz + ez * 0.56)
      if (D) {
        k.box(0xc08a30, 1.9, 0.12, 0.4, lx, 6.4, lz)
        k.box(0xc08a30, 0.4, 0.12, 1.9, lx, 6.4, lz)
        for (const ex of [-1, 1]) for (const ez of [-1, 1]) k.box(GOLD, 0.22, 0.12, 0.22, lx + ex * 0.78, 6.4, lz + ez * 0.78)
      }
      nb.cyl(WARM, 0.6, 0.6, 0.1, 10, lx, 5.78, lz, 0, 0, 0, true)
    }
    k.box(BEAM_RED, 0.6, 0.6, rowZ * 2 + 0.8, lx, 6.62, 0)
  }
  // 额枋和玺彩画（前后）：朱红底枋 + 宝蓝中心嵌板 + 鎏金包边 + 石青箍头 + 找头分线（纯几何，不写字）
  for (const side of [-1, 1]) {
    k.box(BEAM_RED, 33.2, 0.72, 0.72, 0, 6.66, side * rowZ)
    k.box(GOLD, 33.2, 0.08, 0.76, 0, 6.28, side * rowZ)
    const fz = side * (rowZ + 0.37)
    k.box(0x2f5fa8, 30.4, 0.42, 0.05, 0, 6.66, fz)
    k.box(GOLD, 33.2, 0.05, 0.06, 0, 6.9, fz)
    k.box(GOLD, 33.2, 0.05, 0.06, 0, 6.42, fz)
    if (D) for (const lx of P.gateColumnsX) k.box(GOLD, 0.09, 0.42, 0.06, lx, 6.66, fz)
    for (const e of [-1, 1]) k.box(0x3a7a5e, 1.1, 0.42, 0.055, e * 15.9, 6.66, fz)
    if (D) {
      for (let i = 0; i + 1 < P.gateColumnsX.length; i++) {
        const mx = (P.gateColumnsX[i] + P.gateColumnsX[i + 1]) / 2
        k.box(GOLD, 0.26, 0.26, 0.05, mx, 6.66, fz + side * 0.01, 0, 0, Math.PI / 4)
      }
    }
  }
  // 红橙琉璃瓦曲面檐：举折微凹瓦面 + 逐垄半圆筒瓦肋 + 滴水 / 鎏金勾头 + 檐底外露飞椽（前后外挑）
  const tile = k.at()
  tile.pat = PATTERN_INDEX['tile-rows']
  const ribN = D ? 30 : 0
  for (const side of [-1, 1]) {
    const { surf, ribs } = eaveGeos(35.0, ribN, !D)
    tile.at(0, 0, 0, side > 0 ? 0 : Math.PI).geo(0xffffff, surf)
    if (ribs) k.at(0, 0, 0, side > 0 ? 0 : Math.PI).geo(0xffffff, ribs)
    const rn = D ? ribN : 10
    for (let i = 0; i < rn; i++) {
      const lx = -17.5 + ((i + 0.5) * 35) / rn
      k.box(0x8a3a26, 0.09, 0.09, 0.66, lx, 6.72, side * 6.62, 0, side * 0.42)
    }
    k.box(EAVE_FASCIA, 35.1, 0.14, 0.18, 0, 6.62, side * 6.5)
    k.box(BEAM_RED, 35.1, 0.1, 0.1, 0, 6.5, side * 6.6)
  }
  k.box(SOFFIT, 34.6, 0.42, 9.4, 0, 7.3, 0)
  // M4 二阶：开间镂空花格挂落（上下枋 + 竖棂）+ 柱头雀替 + 门廊天花井字藻井线条
  for (let i = 0; i + 1 < P.gateColumnsX.length; i++) {
    const x0 = P.gateColumnsX[i] + 0.7
    const x1 = P.gateColumnsX[i + 1] - 0.7
    const mid = (x0 + x1) / 2
    const span = x1 - x0
    for (const side of [-1, 1]) {
      const lz = side * rowZ
      k.box(BEAM_RED, span, 0.09, 0.07, mid, 6.2, lz)
      for (let j = 0; j <= 5; j++) k.box(GOLD, 0.05, 0.3, 0.05, x0 + (span * j) / 5, 6.0, lz)
      k.box(BEAM_RED, span, 0.06, 0.06, mid, 5.82, lz)
    }
  }
  for (const lx of P.gateColumnsX) {
    for (const side of [-1, 1]) {
      for (const e of [-1, 1]) k.geo(BEAM_RED, triGeo(0.55, 0.4), lx + e * 0.62, 5.9, side * (rowZ + 0.37), side > 0 ? 0 : Math.PI)
    }
  }
  for (const lz of [-2.3, 0, 2.3]) k.box(BEAM_RED, 33.4, 0.06, 0.09, 0, 7.05, lz)
  for (const lx of P.gateColumnsX) k.box(BEAM_RED, 0.09, 0.06, 8.6, lx, 7.05, 0)
  // M4 100×：井字藻井格心菱花灯盘 + 暖光吊灯 + 格交垂花（桌面档）
  for (let i = 0; i + 1 < P.gateColumnsX.length; i++) {
    const mx = (P.gateColumnsX[i] + P.gateColumnsX[i + 1]) / 2
    k.box(BEAM_RED, 0.86, 0.05, 0.86, mx, 7.06, 0, Math.PI / 4)
    k.box(GOLD, 0.6, 0.07, 0.6, mx, 7.02, 0, Math.PI / 4)
    nb.ball(WARM, 0.13, mx, 6.9, 0, 6, 4)
    const wc = gw(mx, 0)
    b.glows.add(wc.x, 6.82 * GATE_H, wc.z, 0xffd08a, 0.9, i * 0.17)
  }
  if (D) for (const lx of P.gateColumnsX) for (const lz of [-2.3, 0, 2.3]) k.box(GOLD, 0.12, 0.1, 0.12, lx, 6.98, lz)
  // M4 100×：前后 5 开间各垂一盏八肋椭球大红宫灯（金灯骨 + 镂空灯盖 + 吊链 + 双层流苏，夜入 neon + glows）
  for (let i = 0; i + 1 < P.gateColumnsX.length; i++) {
    const mx = (P.gateColumnsX[i] + P.gateColumnsX[i + 1]) / 2
    for (const side of [-1, 1]) {
      const lz = side * rowZ
      const cy = 5.62
      k.beam(GOLD, v3(mx, 6.3, lz), v3(mx, 6.06, lz), 0.03)
      k.cyl(GOLD, 0.2, 0.27, 0.12, 6, mx, 5.94, lz)
      nb.ball(0xe03428, 0.42, mx, cy, lz, D ? 8 : 6, D ? 5 : 4, 1.12)
      if (D) {
        for (let j = 0; j < 8; j++) {
          const a = (j / 8) * Math.PI * 2
          const ex = mx + Math.sin(a) * 0.43, ez = lz + Math.cos(a) * 0.43
          k.beam(GOLD, v3(mx, 5.98, lz), v3(ex, cy, ez), 0.025)
          k.beam(GOLD, v3(ex, cy, ez), v3(mx, 5.26, lz), 0.025)
        }
      }
      k.cyl(GOLD, 0.27, 0.18, 0.12, 6, mx, 5.14, lz)
      k.ball(GOLD, 0.07, mx, 5.06, lz, 4, 3)
      k.at(mx, 5.02, lz, 0, Math.PI).cone(0xc0302a, 0.1, 0.3, 6)
      k.at(mx, 4.72, lz, 0, Math.PI).cone(0xe03428, 0.06, 0.18, 6)
      const wl = gw(mx, lz)
      b.glows.add(wl.x, cy * GATE_H, wl.z, 0xff8a50, 1.0, (i * 0.19 + (side > 0 ? 0.5 : 0)) % 1)
    }
  }
  // 白女儿墙（前）+ 深蓝立体繁体大标；后侧矮女儿墙
  k.block(WHITE_WALL, 34, 4.2, 0.6, 0, 7.5, 4.3)
  k.box(0xd9d2c2, 34.4, 0.2, 0.8, 0, 11.8, 4.3)
  k.block(WHITE_WALL, 34, 1.0, 0.4, 0, 7.5, -4.5)
  // M4 100×：女儿墙顶红橙琉璃压顶小檐脊 + 两端翘角吻兽 + 顶部小脊饰
  const cp = k.at()
  cp.pat = PATTERN_INDEX['tile-rows']
  cp.box(EAVE_TILE, 34.6, 0.16, 0.95, 0, 11.98, 4.3)
  k.box(EAVE_FASCIA, 34.7, 0.12, 0.3, 0, 12.12, 4.3)
  for (const e of [-1, 1]) {
    k.at(e * 17.2, 12.16, 4.3, 0, 0, e * -0.5).cone(EAVE_FASCIA, 0.14, 0.42, 4)
    k.ball(GOLD, 0.08, e * 17.34, 12.52, 4.3, 4, 3)
  }
  for (let i = -2; i <= 2; i++) k.box(GOLD, 0.14, 0.16, 0.14, i * 6.6, 12.24, 4.3)
  // M4 100×：主招牌两侧两进式回纹 / 海棠浮雕嵌板（浅灰石框 + 鎏金内线 + 四角云纹角花；桌面档）
  if (D) for (const e of [-1, 1]) {
    const px = e * 13.35, py = 9.6, pz = 4.62, pw = 5.0, ph = 2.7
    for (const ey of [-1, 1]) k.box(0xd9d2c2, pw, 0.16, 0.1, px, py + ey * (ph / 2), pz)
    for (const ex of [-1, 1]) k.box(0xd9d2c2, 0.16, ph, 0.1, px + ex * (pw / 2), py, pz)
    for (const ey of [-1, 1]) k.box(0xe8e2d2, pw - 0.5, 0.1, 0.12, px, py + ey * (ph / 2 - 0.3), pz + 0.01)
    for (const ex of [-1, 1]) k.box(0xe8e2d2, 0.1, ph - 0.5, 0.12, px + ex * (pw / 2 - 0.3), py, pz + 0.01)
    for (const ey of [-1, 1]) k.box(GOLD, pw - 0.9, 0.04, 0.13, px, py + ey * (ph / 2 - 0.52), pz + 0.02)
    for (const ex of [-1, 1]) k.box(GOLD, 0.04, ph - 0.9, 0.13, px + ex * (pw / 2 - 0.52), py, pz + 0.02)
    k.box(0xece6d8, pw - 1.1, ph - 1.1, 0.06, px, py, pz)
    for (const ex of [-1, 1]) for (const ey of [-1, 1]) k.ball(GOLD, 0.11, px + ex * (pw / 2 - 0.32), py + ey * (ph / 2 - 0.32), pz + 0.06, 4, 3)
    k.box(0xd9d2c2, 0.7, 0.7, 0.08, px, py, pz + 0.03, 0, 0, Math.PI / 4)
    k.ball(GOLD, 0.12, px, py, pz + 0.08, 5, 3)
    if (D) for (const [dx, dy] of [[0.52, 0], [-0.52, 0], [0, 0.44], [0, -0.44]] as const) k.ball(0xd9d2c2, 0.13, px + dx, py + dy, pz + 0.05, 4, 3)
  }
  // 大标不拉伸（字形等比）：随女儿墙抬高、宽 ×1.15（4:1 → 高 4.83 < 女儿墙 4.2 × GATE_H）
  const SW = 16.8 * 1.15
  const SH = SW / 4
  const SY = 9.6 * GATE_H
  b.sign.at(...gateAt()).geo(0xffffff, atlasGeo('gate', SW), 0, SY, 4.62)
  // 立体灯箱：青铜边框 + 金内衬 + 上下浮雕檐口（下带齿饰）+ 顶部 4 只外挑射灯（不再用 wash 面片，防白牌被洗成暖黄）
  const fk = b.solid.gate.at(...gateAt())
  const BRONZE = 0x7a5c30
  for (const e of [-1, 1]) {
    fk.box(BRONZE, SW + 0.7, 0.3, 0.34, 0, SY + e * (SH / 2 + 0.15), 4.64)
    fk.box(GOLD, SW + 0.1, 0.06, 0.36, 0, SY + e * (SH / 2 + 0.03), 4.65)
    fk.box(BRONZE, SW + 1.5, 0.16, 0.6, 0, SY + e * (SH / 2 + 0.42), 4.72)
  }
  for (const e of [-1, 1]) {
    fk.box(BRONZE, 0.3, SH + 0.6, 0.34, e * (SW / 2 + 0.2), SY, 4.64)
    fk.box(GOLD, 0.06, SH + 0.12, 0.36, e * (SW / 2 + 0.03), SY, 4.65)
  }
  fk.box(GOLD, SW + 1.1, 0.1, 0.45, 0, SY + SH / 2 + 0.56, 4.7)
  // M4 100×：匾下细腻齿饰托檐 + 四角雕花青铜云纹角花钉
  fk.box(BRONZE, SW + 0.9, 0.12, 0.4, 0, SY - SH / 2 - 0.26, 4.74)
  const dn = D ? 6 : 4
  for (let i = -dn; i <= dn; i++) fk.box(BRONZE, 0.26, 0.16, 0.3, (i * 9.2) / dn, SY - SH / 2 - 0.4, 4.78)
  if (D) for (const ex of [-1, 1]) for (const ey of [-1, 1]) {
    fk.ball(BRONZE, 0.16, ex * (SW / 2 + 0.2), SY + ey * (SH / 2 + 0.15), 4.84, 6, 4)
    fk.ball(GOLD, 0.06, ex * (SW / 2 + 0.2), SY + ey * (SH / 2 + 0.15), 4.96, 4, 3)
  }
  const snk = b.neon.at(...gateAt())
  // M4 100×：6 只弯脖鹅颈青铜射灯（弯臂 + 喇叭灯罩 + 暖金灯芯，不挡字、无 wash 面片；移动档 4 只）
  for (const lx of D ? [-8, -4.8, -1.6, 1.6, 4.8, 8] : [-7.2, -2.4, 2.4, 7.2]) {
    const ty = SY + SH / 2 + 0.56
    fk.box(0x3a3630, 0.1, 0.16, 0.1, lx, ty + 0.06, 4.78)
    fk.beam(0x3a3630, v3(lx, ty + 0.12, 4.78), v3(lx, ty + 0.44, 4.92), 0.045)
    fk.beam(0x3a3630, v3(lx, ty + 0.44, 4.92), v3(lx, ty + 0.36, 5.2), 0.045)
    fk.at(lx, ty + 0.3, 5.24, 0, 0.5).cone(0x3a3630, 0.15, 0.26, 8)
    snk.box(WARM, 0.1, 0.05, 0.1, lx, ty + 0.2, 5.2)
    const w = gw(lx, 5.2)
    b.glows.add(w.x, ty + 0.22, w.z, 0xfff0d0, 0.55, Math.abs(lx * 0.03))
  }
  // 夜景：女儿墙上下沿暖光灯带（neon，进倒影层）
  const nk = tall(b.neon.at(...gateAt()))
  nk.box(WARM, 33.6, 0.1, 0.1, 0, 7.56, 4.66)
  nk.box(WARM, 33.8, 0.08, 0.08, 0, 11.68, 4.66)
  for (const lx of [-16.9, 16.9]) nk.box(WARM, 0.08, 4.1, 0.08, lx, 9.6, 4.66)
  // 檐下暖灯（逐开间）+ 夜间招牌泛光
  for (let i = 0; i + 1 < P.gateColumnsX.length; i++) {
    const lx = (P.gateColumnsX[i] + P.gateColumnsX[i + 1]) / 2
    for (const lz of [-rowZ, rowZ]) {
      const w = gw(lx, lz)
      b.neon.box(WARM, 0.5, 0.12, 0.5, w.x, 6.24 * GATE_H, w.z)
      b.glows.add(w.x, 6.1 * GATE_H, w.z, 0xffd08a, 1.2, i * 0.13)
    }
  }
  for (const lx of [-6, 0, 6]) {
    const w = gw(lx, 6.4)
    b.glows.add(w.x, 7.0 * GATE_H, w.z, 0xfff0d0, 1.6, lx * 0.05)
  }
}

function gateAt(): [number, number, number, number] {
  const g = MLD_PARK.gate
  return [g.x, 0, g.z, g.yaw]
}

/** 八角阁瓦色（实拍 vr720_03 / gate_full_baidu_01：赭红陶瓦 + 深褐脊，檐底朱红）。 */
const TOWER_ROOF: RoofPaint = { tile: 0xb5532e, under: 0x9e2a22, ridge: 0x5a2a1e }
/** 阁楼正面竖幅（纯色块 + 图形，不写字）：北阁宝蓝、南阁朱橙。 */
const TOWER_BANNER = [[0x2f6fc0, 0xf2c21a, 0xf4f1ea], [0xd8452f, 0xf2c21a, 0xf4f1ea]] as const

/** 2 层白墙八角重檐阁楼（R3：赭红陶瓦凹曲檐 + 翼角起翘、二层腰檐裙、正面竖幅、夜间金色轮廓跑灯）。 */
function octTower(b: ParkBuild, k: Kit, lx: number): void {
  const D = b.toon.tier === 'desktop'
  const q = Math.PI / 8
  k.cyl(PLINTH, 5.6, 5.5, 0.5, 8, lx, 0, 0, q)
  k.cyl(WHITE_WALL, 5.1, 5.1, 4.6, 8, lx, 0.5, 0, q)
  k.cyl(VERMILION, 5.15, 5.15, 0.5, 8, lx, 4.6, 0, q)
  // 下檐（陶瓦腰檐裙，出檐 ×1.3）
  paintRoof(k, { ...polyShape(6.9, 8), h: 2.2, curl: 0.4, flare: 0.25, thick: 0.22, tMax: 0.55, rows: 2, cols: 4 }, TOWER_ROOF, lx, 4.98, 0)
  // 二层（墙脚下探到腰檐裙内，不留缝）
  k.cyl(WHITE_WALL, 4.2, 4.2, 3.9, 8, lx, 5.5, 0, q)
  k.cyl(VERMILION, 4.25, 4.25, 0.4, 8, lx, 9.1, 0, q)
  // 上檐攒尖顶 + 金宝顶
  octRoof(k, 5.9, 3.4, 0.5, TOWER_ROOF, lx, 9.45, 0, 8, GOLD)
  // 暖光窗贴八角各面中心（面心半径 = 外接半径 · cos π/8）：二层 8 面、一层朝停车场两斜面（正面挂竖幅）
  const g = MLD_PARK.gate
  const ci = Math.cos(q)
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2
    const sx = Math.sin(a)
    const sz = Math.cos(a)
    const r2 = 4.2 * ci + 0.04
    const w2 = localToWorld(g.x, g.z, g.yaw, lx + sx * r2, sz * r2)
    b.neon.box(WINDOW_GLASS, 0.9, 1.5 * GATE_H, 0.12, w2.x, 7.0 * GATE_H, w2.z, g.yaw + a)
    // M4 100×：深凹朱红窗套 + 金线十字窗棂（局部 y 未拉伸，随 tall 画笔 ×GATE_H；桌面档）
    if (D) {
      const f2 = k.at(lx + sx * r2, 0, sz * r2, a)
      for (const ex of [-1, 1]) f2.box(0x8a1f1a, 0.12, 1.7, 0.14, ex * 0.52, 7.0, 0.02)
      for (const ey of [-1, 1]) f2.box(0x8a1f1a, 1.16, 0.12, 0.14, 0, 7.0 + ey * 0.85, 0.02)
      f2.box(GOLD, 0.04, 1.5, 0.05, 0, 7.0, 0.09)
      f2.box(GOLD, 0.9, 0.04, 0.05, 0, 7.0, 0.09)
    }
    if (sz > 0.3 && i !== 0) {
      const r1 = 5.1 * ci + 0.04
      const w1 = localToWorld(g.x, g.z, g.yaw, lx + sx * r1, sz * r1)
      b.neon.box(WINDOW_GLASS, 1.0, 1.9 * GATE_H, 0.12, w1.x, 1.6 * GATE_H, w1.z, g.yaw + a)
      if (D) {
        const f1 = k.at(lx + sx * r1, 0, sz * r1, a)
        for (const ex of [-1, 1]) f1.box(0x8a1f1a, 0.12, 2.06, 0.14, ex * 0.56, 1.6, 0.02)
        for (const ey of [-1, 1]) f1.box(0x8a1f1a, 1.24, 0.12, 0.14, 0, 1.6 + ey * 1.03, 0.02)
      }
    }
  }
  // 阁楼底座石阶线脚：两级八角踏跺外圈
  k.cyl(0xd6cfbe, 5.95, 5.85, 0.18, 8, lx, 0, 0, q)
  k.cyl(PLINTH, 5.75, 5.68, 0.16, 8, lx, 0.18, 0, q)
  // M4 100×：两层八角转角外露朱红圆柱（白石柱础 + 金色柱头斗栱），切分白墙立面
  const c8 = Math.cos(q)
  for (const [r, y0, y1] of [[5.1, 0.5, 4.6], [4.2, 5.6, 9.1]] as const) {
    for (let j = 0; j < 8; j++) {
      const a = ((j + 0.5) / 8) * Math.PI * 2
      const cx = lx + Math.sin(a) * r, cz = Math.cos(a) * r
      k.cyl(VERMILION, 0.17, 0.15, y1 - y0, D ? 8 : 6, cx, y0, cz)
      k.box(GOLD, 0.4, 0.14, 0.4, cx, y1, cz)
      if (y0 < 1 && D) {
        k.cyl(0xe8e2d2, 0.24, 0.2, 0.16, 8, cx, y0 - 0.16, cz)
        k.box(0xc08a30, 0.56, 0.08, 0.18, cx, y1 + 0.14, cz, a)
        k.box(0xc08a30, 0.18, 0.08, 0.56, cx, y1 + 0.14, cz, a)
      }
    }
  }
  // M4 100×：上下檐 8 条立体弧曲垂脊（顺 t^1.4 曲面从宝顶飞翘至翼角）
  for (const [r, y, h, curl, flare, tMax, segs] of [[5.9, 9.45, 3.4, 0.5, 0.275, 1, 2], [6.9, 4.98, 2.2, 0.4, 0.25, 0.55, 2]] as const) {
    for (let j = 0; j < 8; j++) {
      const a = ((j + 0.5) / 8) * Math.PI * 2
      const sx = Math.sin(a), sz = Math.cos(a)
      let prev: THREE.Vector3 | null = null
      for (let s = 0; s <= segs; s++) {
        const t = (tMax * s) / segs
        const rr = (r + flare * (1 - t) * (1 - t)) * (1 - t)
        const p = v3(lx + sx * rr, y + h * t ** 1.4 + curl * (1 - t) * (1 - t) + 0.06, sz * rr)
        if (prev) k.beam(TOWER_ROOF.ridge, prev, p, 0.13)
        prev = p
      }
    }
  }
  // M4 100×：上檐每面放射状 3D 筒瓦肋（桌面档）
  if (D) {
    for (let i = 0; i < 8; i++) {
      const af = (i / 8) * Math.PI * 2
      for (const off of [-0.16, 0.16]) {
        const a = af + off
        const sx = Math.sin(a), sz = Math.cos(a)
        const re = (5.9 * c8) / Math.cos(off)
        let prev: THREE.Vector3 | null = null
        for (let s = 0; s <= 2; s++) {
          const t = 0.06 + (0.88 * s) / 2
          const p = v3(lx + sx * re * (1 - t), 9.45 + 3.4 * t ** 1.4 + 0.5 * 0.125 * (1 - t) * (1 - t) + 0.04, sz * re * (1 - t))
          if (prev) k.beam(0xc4633a, prev, p, 0.09)
          prev = p
        }
      }
    }
  }
  // M4 100×：三层鎏金攒尖葫芦宝顶（莲花座 + 仰覆莲 + 宝瓶 + 避雷金尖）
  const fy = 9.45 + 3.4
  k.cyl(GOLD, 0.4, 0.32, 0.2, 8, lx, fy - 0.18, 0)
  k.at(lx, fy + 0.14, 0, 0, Math.PI).cone(GOLD, 0.3, 0.2, 8)
  k.cyl(GOLD, 0.24, 0.3, 0.14, 8, lx, fy + 0.14, 0)
  k.ball(GOLD, 0.2, lx, fy + 0.62, 0, 8, 5)
  k.ball(GOLD, 0.13, lx, fy + 0.86, 0, 6, 4)
  k.cone(GOLD, 0.035, 0.5, 4, lx, fy + 1.2, 0)
  // M4 100×：二层八角环绕汉白玉游廊栏杆（望柱 + 莲头 + 寻杖 + 雕花栏板）
  const rb = 4.55
  for (let j = 0; j < 8; j++) {
    const a = ((j + 0.5) / 8) * Math.PI * 2
    const a2 = ((j + 1.5) / 8) * Math.PI * 2
    const px = lx + Math.sin(a) * rb, pz = Math.cos(a) * rb
    const qx = lx + Math.sin(a2) * rb, qz = Math.cos(a2) * rb
    k.block(0xf2efe6, 0.16, 0.72, 0.16, px, 5.42, pz)
    k.ball(0xf2efe6, 0.1, px, 6.2, pz, 4, 3)
    const mx = (px + qx) / 2, mz = (pz + qz) / 2
    const ry = Math.atan2(qx - px, qz - pz)
    const len = Math.hypot(qx - px, qz - pz)
    k.box(0xece6d8, len, 0.09, 0.12, mx, 6.08, mz, ry)
    k.box(0xe8e2d2, len - 0.2, 0.34, 0.06, mx, 5.78, mz, ry)
    if (D) k.box(0xd9d2c2, 0.07, 0.3, 0.08, mx, 5.78, mz, ry)
  }
  // M4 二阶：每层八角起翘翼角脊兽剪影（与 chase 轮廓灯同位同参数）+ M4 100×：走兽队列 + 鎏金小风铃
  for (const [r, y, curl, flare] of [[5.9, 9.45, 0.5, 0.275], [6.9, 4.98, 0.4, 0.25]] as const) {
    for (let j = 0; j < 8; j++) {
      const a = ((j + 0.5) / 8) * Math.PI * 2
      const rr = r + flare
      const bx = lx + Math.sin(a) * rr
      const bz = Math.cos(a) * rr
      k.at(bx, y + curl - 0.04, bz, a, 0.55).cone(TOWER_ROOF.ridge, 0.09, 0.34, 4)
      k.ball(TOWER_ROOF.ridge, 0.055, bx + Math.sin(a) * 0.18, y + curl + 0.26, bz + Math.cos(a) * 0.18, 4, 3)
      if (D) k.ball(TOWER_ROOF.ridge, 0.045, bx + Math.sin(a) * 0.36, y + curl + 0.12, bz + Math.cos(a) * 0.36, 4, 3)
      if (D) {
        const ty = y + curl - 0.06
        k.beam(GOLD, v3(bx, ty, bz), v3(bx, ty - 0.16, bz), 0.02)
        k.at(bx, ty - 0.16, bz, 0, Math.PI).cone(GOLD, 0.075, 0.13, 4)
      }
    }
  }
  // 二层窗下雕花挂落栏板：赭红挂落 + 三垂珠 + 白石寻杖栏板（八面）
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2
    const fr = 4.2 * ci + 0.06
    const f = k.at(lx + Math.sin(a) * fr, 0, Math.cos(a) * fr, a)
    f.box(BEAM_RED, 1.16, 0.28, 0.06, 0, 6.1, 0)
    for (const dx of [-0.45, 0, 0.45]) f.box(GOLD, 0.05, 0.16, 0.05, dx, 5.88, 0)
    f.box(WHITE_WALL, 1.3, 0.07, 0.16, 0, 5.76, 0.04)
    for (const dx of [-0.5, 0, 0.5]) f.box(WHITE_WALL, 0.06, 0.2, 0.06, dx, 5.65, 0.04)
  }
  // 正面竖幅：底色 + 白圆日 + 黄波带 + 上下横杆（不拉伸画笔：日轮保持正圆，只按 GATE_H 抬位 / 加长底幅）
  const [bg, band, sun] = TOWER_BANNER[lx < 0 ? 1 : 0]
  const fz = 5.1 * ci + 0.06
  const kb = b.solid.gate.at(...gateAt())
  const H = GATE_H
  kb.box(bg, 2.2, 3.6 * H, 0.04, lx, 2.65 * H, fz)
  kb.cyl(sun, 0.62, 0.62, 0.03, 12, lx, 3.55 * H, fz + 0.03, 0, Math.PI / 2)
  kb.box(band, 2.2, 0.32, 0.03, lx, 2.25 * H, fz + 0.03, 0, 0, 0.12)
  kb.box(band, 2.2, 0.18, 0.03, lx, 1.7 * H, fz + 0.03, 0, 0, -0.1)
  for (const y of [0.82, 4.48]) kb.box(BEAM_RED, 2.5, 0.08, 0.08, lx, y * H, fz + 0.04)
  // 夜间金色轮廓：上下两圈檐口角 + 边中跑灯（chase，aPhase 逐盏递增）
  const ck = b.chase.at(...gateAt())
  const ph = ck.phase
  // [檐口外接半径, 檐口高, 起翘, 翼角外伸]（与上面 octRoof / paintRoof 参数一致：octRoof flare = curl · 0.55）
  for (const [r, y, curl, flare] of [[5.9, 9.45, 0.5, 0.275], [6.9, 4.98, 0.4, 0.25]] as const) {
    for (let i = 0; i < 16; i++) {
      const corner = i % 2 === 0
      const j = Math.floor(i / 2)
      const a = ((j + (corner ? 0.5 : 0)) / 8) * Math.PI * 2
      const rr = corner ? r + flare : r * ci
      ck.phase = i / 16
      ck.ball(0xffd27a, 0.14, lx + Math.sin(a) * rr, (y + (corner ? curl : 0.02)) * GATE_H + 0.12, Math.cos(a) * rr, 6, 4)
    }
  }
  ck.phase = ph
  const c = gw(lx, 0)
  contactShadow(b.shadows, c.x, c.z, 14, 14)
}

/** 黄黑腰高检票闸机（中央 |lx| < gateLaneHalf 无障碍通道留空）+ 两端飞檐亭式售票亭。 */
function turnstiles(b: ParkBuild, k: Kit): void {
  const D = b.toon.tier === 'desktop'
  const lane = MLD_PARK.gateLaneHalf
  const nk = b.neon.at(...gateAt())
  for (const side of [-1, 1]) {
    for (let i = 0; i < 6; i++) {
      const lx = side * (lane + 0.2 + i * 1.2)
      k.block(TURN_YELLOW, 0.32, 0.98, 0.7, lx, 0, 0)
      k.block(TURN_BLACK, 0.34, 0.12, 0.74, lx, 0.98, 0)
      k.block(TURN_BLACK, 0.34, 0.16, 0.72, lx, 0.32, 0)
      // M4 100×：倒角不锈钢顶板 + 刷卡感应对光面（暖绿）+ 指示灯
      k.box(0xe8e8e2, 0.3, 0.03, 0.68, lx, 1.115, 0)
      nk.box(0x9fe8b0, 0.16, 0.02, 0.26, lx, 1.135, 0.12)
      nk.ball(0x7fe89a, 0.03, lx, 1.135, -0.2, 4, 2)
      // M4 100×：拉丝金属三辊转杆（轮毂 + 120° 三杆）
      if (i < 5) {
        const hx = lx + side * 0.6
        k.cyl(0xb8bcc0, 0.07, 0.07, 0.14, 6, hx, 0.88, 0.1, 0, 0, Math.PI / 2)
        for (let j = 0; j < 3; j++) {
          const a = (j / 3) * Math.PI * 2 + 0.5
          k.beam(0xc8ccd0, v3(hx, 0.88, 0.1), v3(hx, 0.88 + Math.cos(a) * 0.42, 0.1 + Math.sin(a) * 0.42), 0.045)
        }
      }
    }
    // 售票亭（门廊两端）：白墙 + 微型四坡凹曲琉璃瓦亭顶 + 翘角脊饰 + 售票窗 / 售票处牌
    const ox = side * 12
    k.block(WHITE_WALL, 6, 3.0, 6.4, ox, 0, 0)
    paintRoof(k, { ...hipShape(6.7, 7.1, 0.8), h: 1.05, curl: 0.26, flare: 0.16, thick: 0.16, rows: 2, cols: D ? 4 : 3 }, { tile: EAVE_TILE, under: EAVE_FASCIA, ridge: EAVE_FASCIA }, ox, 3.06, 0)
    k.block(0xbdb5a5, 6.1, 0.35, 6.5, ox, 0, 0)
    // 亭顶正脊 + 两端翘脊 + 中央金宝珠 + 四翼角脊饰
    k.box(EAVE_FASCIA, 1.6, 0.16, 0.3, ox, 4.16, 0)
    for (const e of [-1, 1]) k.at(ox + e * 0.85, 4.2, 0, 0, 0, e * -0.5).cone(EAVE_FASCIA, 0.11, 0.28, 4)
    k.ball(GOLD, 0.12, ox, 4.32, 0, 6, 4)
    for (const ex of [-1, 1]) for (const ez of [-1, 1]) k.at(ox + ex * 3.32, 3.3, ez * 3.52, Math.atan2(ex, ez), 0.55).cone(EAVE_FASCIA, 0.08, 0.24, 4)
    // 雕花柱头（四角）
    for (const ex of [-1, 1]) for (const ez of [-1, 1]) k.box(GOLD, 0.3, 0.18, 0.3, ox + ex * 2.9, 2.9, ez * 3.1)
    for (const lz of [-3.22, 3.22]) {
      const wz = lz > 0 ? 1 : -1
      for (const wx of [-1.6, 0, 1.6]) {
        const w = gw(ox + wx, lz)
        b.neon.box(WINDOW_GLASS, 1.2, 1.1, 0.06, w.x, 1.75, w.z, MLD_PARK.gate.yaw)
        // M4 100×：弧形窗套（竖框 + 两肩弧块）+ 青铜栏栅（桌面档）
        const fr = k.at(ox + wx, 0, lz, wz > 0 ? 0 : Math.PI)
        for (const ex of [-1, 1]) fr.box(0x8a1f1a, 0.1, 1.16, 0.1, ex * 0.65, 1.74, 0.04)
        fr.box(0x8a1f1a, 0.42, 0.09, 0.1, -0.5, 2.36, 0.04, 0, 0, 0.5)
        fr.box(0x8a1f1a, 0.42, 0.09, 0.1, 0.5, 2.36, 0.04, 0, 0, -0.5)
        if (D) {
          fr.box(0x7a5c30, 0.03, 1.1, 0.03, -0.22, 1.75, 0.08)
          fr.box(0x7a5c30, 0.03, 1.1, 0.03, 0.22, 1.75, 0.08)
        }
      }
      b.sign.at(...gateAt()).geo(0xffffff, atlasGeo('tickets', 1.8), ox, 2.65, lz + wz * 0.02, wz > 0 ? 0 : Math.PI)
      // M4 二阶：立体窗眉雨棚（斜瓦面 + 封檐板 + 三托块）+ 服务台石台面（挑出 + 两托墩）
      k.box(EAVE_TILE, 5.6, 0.09, 0.78, ox, 2.28, lz + wz * 0.34, 0, wz * 0.32)
      k.box(EAVE_FASCIA, 5.6, 0.12, 0.08, ox, 2.12, lz + wz * 0.68)
      for (const wx of [-2.2, 0, 2.2]) k.box(0xbdb5a5, 0.1, 0.3, 0.3, ox + wx, 2.16, lz + wz * 0.16)
      k.box(0xd8d2c4, 5.4, 0.12, 0.5, ox, 1.12, lz + wz * 0.26)
      for (const wx of [-2.3, 2.3]) k.box(0xbdb5a5, 0.14, 0.32, 0.34, ox + wx, 0.91, lz + wz * 0.2)
      // M4 100×：汉白玉弧边柜台（圆端 + 鎏金线脚）
      for (const wx of [-2.7, 2.7]) k.cyl(0xd8d2c4, 0.25, 0.25, 0.12, 8, ox + wx, 1.12, lz + wz * 0.26)
      k.box(GOLD, 5.4, 0.03, 0.52, ox, 1.2, lz + wz * 0.26)
    }
    // M4 100×：亭内暖光顶灯（夜透窗）
    nk.box(WARM, 0.5, 0.06, 0.5, ox, 2.85, 0)
    const wi = gw(ox, 0)
    b.glows.add(wi.x, 2.7, wi.z, 0xffd08a, 0.9, side > 0 ? 0.2 : 0.7)
  }
}

/** 门前粉褐刻字景石 + 石后棕竹 + 吉祥物群雕托 5A 云牌（朝东迎客）。 */
function mascotRock(b: ParkBuild): void {
  const D = b.toon.tier === 'desktop'
  const R = MLD_PARK.mascotRock
  const k = b.solid.gate.at(R.x, 0, R.z, MLD_PARK.gate.yaw)
  const nk = b.neon.at(R.x, 0, R.z, MLD_PARK.gate.yaw)
  // 照 gatestone_01 近景：吉祥物群雕直接站在扁平不规则的红褐刻字卧石上，身后一片棕竹，石脚一圈垂草，四周低矮地被；
  // 无须弥座 / 喀斯特假山 / 石前立牌（刻字匾嵌在石头正面居中）。占地仍在碰撞圆 4.2 内。
  const ST = GATE_STONE
  const SZ = 1.0
  k.cyl(0x3d5a30, 3.95, 4.05, 0.1, D ? 28 : 18, 0, 0, 0)
  k.geo(0xffffff, sceneStoneGeo(ST, D ? 40 : 28), 0, 0, SZ)
  stonePlants(k, D, ST, SZ)
  const SHRUB = [0x2f5a2b, 0x3a6a33, 0x2a4e26, 0x44743a] as const
  // 地被沿：小而密、互相压叠的低矮丛，连成一圈绿边（不是一颗颗绿包）
  const ring = D ? 26 : 16
  for (let i = 0; i < ring; i++) {
    const a = (i / ring) * Math.PI * 2 + 0.2
    const rr = 3.5 + ((i * 7) % 3) * 0.1
    k.ball(SHRUB[(i * 3) % 4], 0.5 + (i % 2) * 0.08, Math.sin(a) * rr, 0.08, Math.cos(a) * rr, D ? 7 : 6, 4, 0.36, 1.25, 1.1)
  }
  // 4 盏嵌入地被的暖金地埋投光灯（neon + glows）
  for (const [ux, uz] of [[2.9, 2.3], [-2.9, 2.3], [2.6, -2.6], [-2.6, -2.6]] as const) {
    k.cyl(0x3a3630, 0.13, 0.15, 0.1, 6, ux, 0.08, uz)
    nk.cyl(WARM, 0.09, 0.09, 0.05, 6, ux, 0.18, uz)
    const w = localToWorld(R.x, R.z, MLD_PARK.gate.yaw, ux, uz)
    b.glows.add(w.x, 0.3, w.z, 0xffd08a, 0.9, Math.abs(ux * 0.13 + uz * 0.07) % 1)
  }
  const sk = b.sign.at(R.x, 0, R.z, MLD_PARK.gate.yaw)
  // 照 gatestone_01 群雕：深蓝云形 5A 证书牌 + 蓝河马（弓步双臂托牌）+ 粉河马（招手）+ 薄荷绿恐龙（攀牌左沿），见 mascots.ts
  mascotGroup(k, sk, D)
  // 刻字嵌匾：贴在景石正面后仰平切面上，居中略偏下，匾宽约石宽 55%（照 gatestone_01，匾下沿被垂草半掩）
  const PY = 0.44
  const face = stoneFaceAt(ST, PY)
  sk.geo(0xffffff, atlasGeo('rockPlaque', 3.2), 0, PY, SZ + face.z + 0.012, 0, face.rx)
  contactShadow(b.shadows, R.x, R.z, R.r * 2.4, R.r * 2.4)
  b.glows.add(R.x + 4.6, 0.4, R.z - 2, 0xfff0d0, 1.4, 0.3)
  b.glows.add(R.x + 4.6, 0.4, R.z + 2, 0xfff0d0, 1.4, 0.6)
}

// ── 围墙 / 城墙 ─────────────────────────────────────────────────────────

/** 园区围墙：白墙灰瓦压顶（与 park-fence 碰撞墙同线，厚 0.6）。 */
function parkFence(b: ParkBuild, a: XZ, c: XZ): void {
  const k = b.solid.gate
  const dx = c[0] - a[0]
  const dz = c[1] - a[1]
  const len = Math.hypot(dx, dz)
  const ry = Math.atan2(dx, dz)
  const mx = (a[0] + c[0]) / 2
  const mz = (a[1] + c[1]) / 2
  k.block(0xbdb5a5, 0.7, 0.5, len, mx, 0, mz, ry)
  k.block(WHITE_WALL, 0.5, 2.0, len, mx, 0.5, mz, ry)
  k.box(0x4e5a5e, 0.9, 0.18, len + 0.2, mx, 2.58, mz, ry)
  const n = Math.max(1, Math.round(len / 4))
  for (let i = 0; i <= n; i++) {
    const t = i / n
    k.block(0xd8d2c4, 0.66, 2.55, 0.5, a[0] + dx * t, 0, a[1] + dz * t, ry)
  }
}

const BED_FLOWERS = [0xe05a78, 0xf2c81e, 0xf08aa0, 0xffffff, 0xe8562a, 0xc8304a] as const
const BED_GREEN = [0x4f8a3a, 0x5a9444, 0x46803a] as const

/**
 * 白围墙前（side = 墙左法向 (−dz, dx) 的符号，指向广场一侧）：条石镶边低花坛（四季花灌丛）+ 墙根绿篱 + 一排行道树。
 * 直接写入 b.trees（不受 plantTrees 的门前清空圆限制），行道树进 extra 碰撞。
 */
function fencePlanting(b: ParkBuild, a: XZ, c: XZ, side: number): void {
  const k = b.solid.gate
  const dx = c[0] - a[0]
  const dz = c[1] - a[1]
  const len = Math.hypot(dx, dz)
  const tx = dx / len
  const tz = dz / len
  const nx = (-tz) * side
  const nz = tx * side
  const ry = Math.atan2(dx, dz)
  // 起点让开八角阁楼（门楼两端），终点让开环路
  const t0 = 5
  const t1 = len - 3
  const at = (t: number, o: number): [number, number] => [a[0] + tx * t + nx * o, a[1] + tz * t + nz * o]
  // 花坛：条石镶边 + 深色种植土（离墙 1.9 m，宽 1.5 m，高 0.34 m）
  const [mx, mz] = at((t0 + t1) / 2, 1.9)
  k.block(0xc9c1b0, 1.7, 0.3, t1 - t0 + 0.2, mx, 0, mz, ry)
  k.block(0x5a4232, 1.4, 0.34, t1 - t0, mx, 0, mz, ry)
  let n = 0
  for (let t = t0 + 0.5; t < t1 - 0.3; t += 1.05) {
    for (const o of [1.55, 2.25]) {
      const [x, z] = at(t + (o > 2 ? 0.5 : 0), o)
      b.trees.bush.push({ x, z, s: 0.42 + ((n * 37) % 10) * 0.012, rot: n * 1.7, tint: 1, color: BED_FLOWERS[n % BED_FLOWERS.length], y: 0.34 })
      n++
    }
  }
  // 墙根绿篱
  for (let t = t0; t < t1; t += 1.6) {
    const [x, z] = at(t, 0.75)
    b.trees.bush.push({ x, z, s: 0.62, rot: t * 0.9, tint: 1, color: BED_GREEN[Math.floor(t) % 3] })
  }
  // 行道树（离墙 4.3 m，间距 6 m；树位纯数据，树池压到排队迷宫就不种）
  for (const { x, z, s, rot } of fenceTreeSpots(a, c, side)) {
    if (mazeYield(x, z, FENCE_TREE_RING_R)) continue
    b.trees.round.push({ x, z, s, rot, tint: 0.95 })
    b.extra.push({ kind: 'circle', x, z, r: 0.28 * s, label: 'tree' })
    k.cyl(0xb8b0a0, FENCE_TREE_RING_R, FENCE_TREE_RING_R, 0.14, 8, x, 0, z)
  }
}

/** 中国城南侧仿古城墙（外侧 = 停车场一侧垛口，内侧矮女儿墙）。R1b-5b：同中国城白灰毛石（照实拍，非青灰 / 米黄）。 */
function cityWall(b: ParkBuild): void {
  const W = MLD_PARK.cityWall
  const k = b.solid.china.at()
  k.pat = PATTERN_INDEX.ashlar
  for (let i = 1; i < W.length; i++) crenelWall(k, W[i - 1], W[i], 5.5, 1.6, 0xdcdbd5, 0, WALL_ASHLAR)
}

// ── 返程落客港湾 ────────────────────────────────────────────────────────

function returnStop(b: ParkBuild): BusModel {
  const P = MLD_PARK
  const sh = P.returnShelter
  const k = b.solid.gate
  const n = b.neon
  // 候车亭：后墙（北面挂返程牌）、悬挑屋面、前柱、长椅、顶棚灯带
  const backZ = sh.z - 1.35
  k.block(IRON, 9.4, 0.25, 0.44, sh.x, 0, backZ)
  k.block(0x9fbcc0, 9.0, 2.35, 0.08, sh.x, 0.25, backZ)
  k.box(IRON, 9.4, 0.12, 0.46, sh.x, 2.66, backZ)
  for (const x of [-4.6, -1.5, 1.5, 4.6]) k.block(IRON, 0.12, 2.75, 0.44, sh.x + x, 0, backZ)
  k.box(0x1f5e50, 3.9, 2.05, 0.08, sh.x, 1.48, backZ - 0.27)
  b.sign.geo(0xffffff, atlasGeo('returnSign', 3.7), sh.x, 1.48, backZ - 0.32, Math.PI)
  k.box(0x2f6a5a, 10.2, 0.22, 3.9, sh.x, 2.96, sh.z + 0.4)
  k.box(GOLD, 10.3, 0.08, 4.0, sh.x, 2.82, sh.z + 0.4)
  n.box(WARM, 9.9, 0.07, 0.05, sh.x, 2.8, sh.z + 2.38)
  n.box(0xfff0d0, 8.6, 0.04, 0.18, sh.x, 2.76, sh.z + 0.5)
  for (const x of [-4.7, 4.7]) {
    k.cyl(IRON, 0.08, 0.08, 2.85, 8, sh.x + x, 0, sh.z + 1.4)
    b.extra.push({ kind: 'circle', x: sh.x + x, z: sh.z + 1.4, r: 0.12, label: 'return-shelter-post' })
  }
  k.box(0x8a6a48, 6.2, 0.1, 0.6, sh.x, 0.48, sh.z - 0.75)
  k.box(0x8a6a48, 6.2, 0.5, 0.08, sh.x, 0.78, sh.z - 1.02)
  for (const x of [-2.8, 0, 2.8]) k.block(IRON, 0.08, 0.43, 0.5, sh.x + x, 0, sh.z - 0.75)
  for (let i = 0; i < 5; i++) b.glows.add(sh.x - 4 + i * 2, 2.72, sh.z + 0.5, 0xfff0d0, 0.8, i / 5)
  b.pools.plane(0xfff0d0, 11, 5, sh.x, 0.1, sh.z + 0.5, 0, -Math.PI / 2)
  contactShadow(b.shadows, sh.x, sh.z + 0.3, 11, 4.6)
  // 站牌柱（双面返程牌）：候车亭东侧、车尾之外，不挡大巴侧身字样。
  const px = sh.x + MLD_RETURN_PYLON_DX
  const pz = sh.z + 1.0
  k.block(0x1f5e50, 0.7, 3.7, 0.5, px, 0, pz)
  k.box(GOLD, 0.78, 0.1, 0.58, px, 3.72, pz)
  for (const f of [-1, 1]) {
    b.sign.geo(0xffffff, atlasGeo('returnSign', 1.5, 0.75), px, 2.95, pz + f * 0.26, f > 0 ? 0 : Math.PI)
    n.box(WARM, 0.05, 3.2, 0.05, px + f * 0.37, 1.85, pz + 0.26)
  }
  b.glows.add(px, 3.85, pz, 0xffc070, 0.9, 0.1)
  // 上车光圈：车门前地面金色呼吸环
  const door = returnDoorPoint()
  b.chase.phase = 0.25
  b.chase.geo(0xffc96a, new THREE.RingGeometry(0.82, 1.0, 40).rotateX(-Math.PI / 2), door.x, 0.11, door.z)
  b.chase.geo(0xffc96a, new THREE.RingGeometry(0.36, 0.44, 28).rotateX(-Math.PI / 2), door.x, 0.11, door.z)
  b.pools.plane(0xffc96a, 3.2, 3.2, door.x, 0.1, door.z, 0, -Math.PI / 2)

  // 常驻返程大巴：车门常开，车灯随昼夜。
  const bus = createBus()
  bus.group.position.set(P.returnBus.x, 0, P.returnBus.z)
  bus.group.rotation.y = P.returnBus.yaw
  bus.group.name = 'mld-return-bus'
  bus.group.traverse(o => {
    o.castShadow = true
  })
  bus.setDoor(1)
  bus.setFade(1)
  bus.setWheelSpin(0)
  b.root.add(bus.group)
  let lastNight = -1
  b.animators.push((_t, _dt, night) => {
    if (Math.abs(night - lastNight) < 0.004) return
    lastNight = night
    bus.setLights(night, false)
  })
  return bus
}

// ── 入口 ────────────────────────────────────────────────────────────────

export interface EntranceHandle {
  bus: BusModel
}

// ── R3 广场版式（坐标 / 碰撞全在 spec.ts GATE_LAYOUT） ────────────────────────────

/** 闸机外南北两组主题排队栏（朱红立柱 + 金帽 + 翠绿扶手，S 形 2 道），沿 #148 走向。 */
function queueGroups(b: ParkBuild): void {
  const [ox, oz] = gateRoadPoint(0, 0)
  const p = place(b, 'gate', ox, oz, GATE_QUEUE_YAW)
  const { s0, s1, rails } = GATE_QUEUE
  const pitch = rails[1] - rails[0]
  queueLanes(p, 'gate', rails[0], 1, 2, pitch, s0, s1)
  queueLanes(p, 'gate', -rails[0], -1, 2, pitch, s0, s1)
}

const KIOSK_TONES: readonly (readonly [number, number, readonly [number, number]])[] = [
  [0xf2efe6, 0x2f8a56, [0xd8452f, 0xf4eee4]],
  [0xf4e2b8, 0xd8452f, [0x2f7fc0, 0xf4eee4]],
  [0xf2efe6, 0xf0b23a, [0x3a9a5e, 0xf4eee4]],
]
const TALL_BANNERS = [0x2f6fc0, 0xd8452f, 0xf2b23a] as const

/** 7.5 m 高旗杆 + 竖幅（纯色 + 白边 + 金顶球），布面进 cloth 随风。 */
function tallBanner(p: Place, color: number, phase: number): void {
  const k = p.k
  k.cyl(0xe8e6e0, 0.09, 0.07, 7.5, 6, 0, 0, 0)
  k.cyl(0xc9c1b0, 0.3, 0.3, 0.3, 8, 0, 0, 0)
  k.ball(GOLD, 0.14, 0, 7.6, 0, 6, 4)
  for (const y of [7.1, 3.7]) k.box(0x5a5e60, 0.05, 0.05, 1.1, 0, y, 0.52)
  p.cloth.phase = phase
  p.cloth.plane(color, 1.0, 3.3, 0, 5.4, 0.56, Math.PI / 2)
  p.cloth.plane(0xf4eee4, 1.02, 0.14, 0, 3.8, 0.56, Math.PI / 2)
}

function plazaProps(b: ParkBuild): void {
  let seed = 0x6a7e0644
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0
    return seed / 4294967296
  }
  let flagI = 0
  for (const it of GATE_LAYOUT.props) {
    const p = place(b, 'gate', it.at[0], it.at[1], it.yaw)
    const tone = it.tone ?? 0
    switch (it.kind) {
      case 'kiosk': {
        const [body, roof, awning] = KIOSK_TONES[tone % KIOSK_TONES.length]
        kiosk(p, body, roof, awning)
        break
      }
      case 'map-board':
        mapBoard(p)
        break
      case 'flowerbed':
        flowerbed(p, 'round', rnd)
        break
      case 'parasol':
        parasol(p, 0, 0, PROP_COLORS.parasols[tone % PROP_COLORS.parasols.length])
        break
      case 'signpost':
        signpost(p)
        break
      case 'flag-tall':
        tallBanner(p, TALL_BANNERS[tone % TALL_BANNERS.length], (flagI++ * 0.37) % 1)
        break
    }
  }
  // 假山周边高棕榈（手种：不受门前清空圆限制），树干进碰撞
  GATE_LAYOUT.palms.forEach(([x, z], i) => {
    const s = 1.0 + (i % 3) * 0.09
    b.trees.palm.push({ x, z, s, rot: i * 1.31, tint: 1 })
    b.extra.push({ kind: 'circle', x, z, r: 0.34 * s, label: 'gate-palm' })
  })
}

/**
 * R1b-6a 修 2：正门 → 中国城湖滨步道摆件（版式见 promenade.ts，落点已过 freeSpot / 视廊 / 机位）。
 * place(b, 'gate') → 部件按几何就近进柱廊簇（[112, 254.7] r 40 + 20 m 边距），不新增 DC。
 */
function promenadeProps(b: ParkBuild): void {
  let seed = 0x9e3c0644
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0
    return seed / 4294967296
  }
  for (const it of PROMENADE_LAYOUT.props) {
    const p = place(b, 'gate', it.at[0], it.at[1], it.yaw)
    switch (it.kind) {
      case 'kiosk': {
        const [body, roof, awning] = KIOSK_TONES[(it.tone + 1) % KIOSK_TONES.length]
        kiosk(p, body, roof, awning)
        break
      }
      case 'balloon':
        balloonStall(p, rnd)
        break
      case 'flowerbed':
        flowerbed(p, it.tone % 2 ? 'planter' : 'round', rnd)
        break
      case 'signpost':
        signpost(p)
        break
      case 'pennant':
        flagPole(p, 'pennant', PROP_COLORS.flags[it.tone % PROP_COLORS.flags.length], (it.tone * 0.29) % 1)
        break
      case 'bench':
        bench(p, 'wood')
        break
      case 'lamp':
        lampPost(p, 'candy', it.tone % 2 ? TALL_BANNERS[it.tone % TALL_BANNERS.length] : undefined)
        break
    }
  }
  b.extra.push(...PROMENADE_OBSTACLES)
  b.clear.push(...PROMENADE_CLEAR)
}

/**
 * M4 二阶：门前广场入口两侧汉白玉雕花花钵（人尺度，不拉伸）：两级八角阶座 + 束腰钵柱 + 车削钵体
 * 金箍 + 层级花卉（中心花球 + 外环六花 + 垂绿）。落点让开排队栏（|lx| ≤ 4.4）与售票亭（lz ≤ 3.2）。
 */
function marbleUrn(b: ParkBuild, k: Kit, lx: number, lz: number): void {
  const D = b.toon.tier === 'desktop'
  const u = k.at(lx, 0, lz)
  u.cyl(0xe8e4da, 1.0, 0.94, 0.16, 8, 0, 0, 0, Math.PI / 8)
  u.cyl(PLINTH, 0.86, 0.8, 0.14, 8, 0, 0.16, 0, Math.PI / 8)
  u.cyl(0xf2efe6, 0.34, 0.42, 0.5, 8, 0, 0.3, 0)
  // M4 100×：束腰浮雕珠 + 钵体阶梯莲瓣层 + 鎏金环线（桌面档）
  if (D) {
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + Math.PI / 4
      u.ball(0xe0dacb, 0.07, Math.sin(a) * 0.4, 0.55, Math.cos(a) * 0.4, 4, 3)
    }
  }
  const prof = [
    new THREE.Vector2(0.3, 0), new THREE.Vector2(0.52, 0.12), new THREE.Vector2(0.62, 0.34),
    new THREE.Vector2(0.56, 0.52), new THREE.Vector2(0.6, 0.58),
  ]
  u.geo(0xf4f1ea, new THREE.LatheGeometry(prof, D ? 14 : 10), 0, 0.8, 0)
  if (D) for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2
    u.at(Math.sin(a) * 0.56, 1.0, Math.cos(a) * 0.56, a, -0.45).cone(0xf2efe6, 0.12, 0.34, 4)
  }
  u.cyl(0xe0dacb, 0.64, 0.64, 0.08, 10, 0, 1.36, 0, 0, 0, 0, true)
  u.cyl(GOLD, 0.6, 0.6, 0.05, 10, 0, 1.1, 0, 0, 0, 0, true)
  u.cyl(GOLD, 0.63, 0.63, 0.03, 12, 0, 1.28, 0, 0, 0, 0, true)
  u.cyl(0x5a4232, 0.54, 0.54, 0.06, 10, 0, 1.38, 0)
  // 精雕多层花瀑（翡翠底叶 + 盛放花球 + 6 朵环绕多瓣花 + 垂蔓 + 夜场微光，紧凑面数）
  u.ball(0x46883a, 0.48, 0, 1.48, 0, 7, 5, 0.45)
  u.ball(0xff6b8b, 0.28, 0, 1.68, 0, 7, 5, 0.85)
  u.ball(0xffd24a, 0.14, 0, 1.92, 0, 6, 4)
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2
    u.ball(BED_FLOWERS[(i + 1) % BED_FLOWERS.length], 0.15, Math.sin(a) * 0.4, 1.56 + (i % 2) * 0.06, Math.cos(a) * 0.4, 6, 4)
    u.ball(BED_GREEN[i % 3], 0.12, Math.sin(a + 0.3) * 0.58, 1.36, Math.cos(a + 0.3) * 0.58, 5, 3, 0.7)
  }
  const w = gw(lx, lz)
  b.glows.add(w.x, 1.9, w.z, WARM, 0.72, (lx + lz) * 0.07)
  b.extra.push({ kind: 'circle', x: w.x, z: w.z, r: 1.0, label: 'gate-urn' })
  contactShadow(b.shadows, w.x, w.z, 2.4, 2.4)
}

/** 落客港湾 → A 票口 75m 黄金首屏林荫花带（严格避开 B0 视线走廊与车行道，让玩家刚下车 3 秒即置身吉卜力花树长廊）。 */
function arrivalBoulevard(b: ParkBuild): void {
  // 南北两侧对称迎宾金桂/红枫花树与四季花丛（含靠近正门两侧的金桂英雄树，严格避开 B0 视线走廊）
  const trees: readonly (readonly [number, number, 'round' | 'maple', number])[] = [
    [168.0, 237.0, 'round', 1.15],
    [158.0, 236.5, 'maple', 1.08],
    [148.0, 237.2, 'round', 1.18],
    [124.0, 236.2, 'round', 1.22],
    [168.0, 266.8, 'round', 1.12],
    [158.0, 267.5, 'round', 1.16],
    [148.0, 267.0, 'maple', 1.06],
    [124.0, 272.2, 'round', 1.22],
  ]
  trees.forEach(([x, z, kind, s], i) => {
    if (inGateSight(x, z, 3)) return
    b.trees[kind].push({ x, z, s, rot: i * 1.45, tint: 1.0 })
    b.extra.push({ kind: 'circle', x, z, r: 0.3 * s, label: 'gate-boulevard-tree' })
    // 树下环绕三簇迎宾花丛
    for (let j = 0; j < 3; j++) {
      const a = i * 0.9 + (j / 3) * Math.PI * 2
      b.trees.bush.push({
        x: x + Math.cos(a) * 1.45,
        z: z + Math.sin(a) * 1.45,
        s: 0.56 + (j % 2) * 0.14,
        rot: a,
        tint: 1,
        color: BED_FLOWERS[(i * 3 + j) % BED_FLOWERS.length],
      })
    }
  })
}

/** 门楼长廊 + 八角阁 + 闸机 + 假山台 + 围墙绿篱 + 中国城南城墙 + R3 排队栏 / 广场道具 / 棕榈（部件进簇流式）。 */
function gateA(b: ParkBuild): void {
  const k = b.solid.gate.at(...gateAt())
  const kt = tall(k)
  colonnade(b, kt)
  for (const side of [-1, 1]) octTower(b, kt, side * MLD_PARK.gateTowerX)
  turnstiles(b, k)
  for (const e of [-1, 1]) marbleUrn(b, k, e * 7.8, 8.2)
  mascotRock(b)
  queueGroups(b)
  plazaProps(b)
  promenadeProps(b)
  arrivalBoulevard(b)
  b.extra.push(...GATE_SPEC.obstacles)
  parkFence(b, MLD_PARK.fenceNorth[0], MLD_PARK.fenceNorth[1])
  parkFence(b, MLD_PARK.fenceSouth[0], MLD_PARK.fenceSouth[1])
  // 北墙（104.4,228.6 → 138.7,221.5）左法向朝南 = 广场侧；南墙（104.4,280.8 → 106.8,320.6）左法向朝西 = 园内 → 取反朝东
  fencePlanting(b, MLD_PARK.fenceNorth[0], MLD_PARK.fenceNorth[1], 1)
  fencePlanting(b, MLD_PARK.fenceSouth[0], MLD_PARK.fenceSouth[1], -1)
  cityWall(b)
  // 门楼前后不种树（门道 + 假山台视线）
  const g = MLD_PARK.gate
  b.clear.push({ x: g.x, z: g.z, r: 30 })
}

/** 正门片区（R3）：spec 纯数据 + ParkBuild 构建（R4 前仍走 LegacyLandAdapter 入口，簇路由不变）。 */
export const gateLand: LegacyLandAdapter & { readonly spec: typeof GATE_SPEC } = {
  land: 'gate',
  spec: GATE_SPEC,
  build: (b: ParkBuild) => gateA(b),
}

/** 返程落客港湾 + 常驻大巴（base 常驻：上车点任何时刻都在；大巴资源由调用方 dispose）。须紧随 gateLand 调用（与旧 buildEntrance 顺序一致）。 */
export function buildReturnStop(b: ParkBuild): EntranceHandle {
  return { bus: returnStop(b) }
}
