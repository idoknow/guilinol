/**
 * 城区街坊的房子，一栋一个样：路边骑楼（廊柱、彩色立面、招牌）、老城自建小楼（阳台、楼顶水塔和热水器）、
 * 外圈白墙马头墙、桂北木楼（出挑二层、晒辣椒玉米，水边架在吊脚上）、偶尔一座红墙黄瓦小庙。
 * 全部塞进同一个 Parts，合成一个网格；随机只用传进来的 r，不碰别的流。
 */
import * as THREE from 'three'
import type {Parts} from './kit'

export type HouseKind = 'qilou' | 'horse' | 'wood' | 'modern' | 'temple'

export interface HouseSpec {
  x: number
  y: number
  z: number
  /** 门脸朝向：0 = 朝 +z */
  ry: number
  w: number
  d: number
  kind: HouseKind
  /** 水边：木楼架吊脚 */
  water: boolean
  r: () => number
}

/** 层高 */
const F = 0.72

const QILOU = ['#e9c98f', '#d6e2c4', '#efc0a4', '#eadfca', '#cad9e2', '#f0d7a0']
const SIGN = ['#c8402f', '#2f7f7a', '#2c4f7c', '#cf952a', '#8a3a5c']
const MODERN = ['#f3ece2', '#d3e4ee', '#f2d9cc', '#ece2bf', '#d7e8d2', '#f0f0ea']
const RAIL = ['#f7f5ef', '#3f8f86', '#c4553e', '#4f6fa0', '#7d5a46']
const WHITE = '#f0ece2',
  BRICK = '#9a9d99',
  PLINTH = '#7b7f82',
  INK = '#30363a',
  TILE = ['#3a4145', '#454d51', '#5a4a3e'],
  WOOD = '#8a5a36',
  WOOD_D = '#6a4329',
  WOOD_L = '#b98a5c',
  RED = '#d6402e',
  GOLD = '#e2a52a'

const tint = new THREE.Color()
/** 同一色板里每栋再抖一点明暗，挨着的两栋不会一模一样 */
const jitter = (hex: string, r: () => number, k = 0.06) =>
  `#${tint
    .set(hex)
    .multiplyScalar(1 + (r() - 0.5) * k * 2)
    .getHexString()}`

export function townHouse(P: Parts, o: HouseSpec): void {
  const {x: X, y: Y, z: Z, ry, r} = o
  const c = Math.cos(ry),
    s = Math.sin(ry)
  const wx = (lx: number, lz: number) => X + lx * c + lz * s,
    wz = (lx: number, lz: number) => Z - lx * s + lz * c
  const pick = <T>(a: readonly T[]) => a[Math.floor(r() * a.length) % a.length]
  const box = (w: number, h: number, d: number, col: string, lx: number, ly: number, lz: number, glow = 0) =>
    P.box(w, h, d, col, wx(lx, lz), Y + ly, wz(lx, lz), ry, glow)
  const gable = (w: number, d: number, h: number, col: string, ly: number, eave = 0.22) =>
    P.gable(w, d, h, col, X, Y + ly, Z, ry, eave)
  const cyl = (
    rt: number,
    rb: number,
    h: number,
    col: string,
    lx: number,
    ly: number,
    lz: number,
    sides = 6,
    glow = 0,
  ) => P.cyl(rt, rb, h, col, wx(lx, lz), Y + ly, wz(lx, lz), sides, glow, ry)
  const ball = (rad: number, col: string, lx: number, ly: number, lz: number, glow = 0, sy = 1) =>
    P.ball(rad, col, wx(lx, lz), Y + ly, wz(lx, lz), glow, sy)
  /** 先绕本地 x 倾斜再转朝向（热水器板、雨棚） */
  const tilt = (w: number, h: number, d: number, col: string, lx: number, ly: number, lz: number, rx: number) => {
    const g = new THREE.BoxGeometry(w, h, d).rotateX(rx)
    P.add(g, col, 0, wx(lx, lz), Y + ly, wz(lx, lz), ry)
  }
  const lanterns = (y: number, z: number, span: number) => {
    ball(0.11, RED, -span, y, z, 2, 1.3)
    ball(0.11, RED, span, y, z, 2, 1.3)
  }

  const {w, d} = o
  switch (o.kind) {
    case 'qilou': {
      // 骑楼：底层退进去做铺面，前面一排廊柱撑着楼上；立面刷彩色，女儿墙中间起个山花
      const floors = 2 + (r() < 0.45 ? 1 : 0)
      const face = jitter(pick(QILOU), r),
        arc = 0.42
      box(w - 0.04, F, d - arc, jitter('#d9cdb6', r), 0, 0, -arc / 2, 1)
      for (const k of [-1, 0, 1]) box(0.15, F, 0.15, face, k * (w / 2 - 0.1), 0, d / 2 - 0.1)
      box(w * 0.84, 0.2, 0.05, pick(SIGN), 0, F * 0.62, d / 2 - arc + 0.03, 2)
      const top = F * floors
      box(w, top - F, d, face, 0, F, 0, 1)
      for (let i = 1; i < floors; i++) box(w + 0.06, 0.05, d + 0.06, '#f4efe4', 0, F * i, 0)
      box(w, 0.06, d, '#9c9a92', 0, top, 0)
      box(w + 0.04, 0.24, 0.1, face, 0, top, d / 2 - 0.05)
      box(w * 0.36, 0.2, 0.1, face, 0, top + 0.24, d / 2 - 0.05)
      ball(0.06, '#f4efe4', 0, top + 0.47, d / 2 - 0.05)
      lanterns(F * 0.82, d / 2 - 0.08, w / 2 - 0.36)
      // 四成挂一块竖招牌，晚上亮
      if (r() < 0.4) box(0.06, 0.72, 0.24, pick(SIGN), w / 2 + 0.03, F + 0.12, d / 2 - 0.3, 2)
      break
    }
    case 'horse': {
      // 白墙（三成青砖）黑瓦，山墙头上马头墙一级级跌下来
      const floors = r() < 0.55 ? 2 : 1
      const wall = r() < 0.3 ? jitter(BRICK, r) : jitter(WHITE, r, 0.03)
      const h = F * floors + 0.1,
        roof = pick(TILE)
      box(w + 0.05, 0.16, d + 0.05, PLINTH, 0, 0, 0)
      box(w, h, d, wall, 0, 0.02, 0, 1)
      if (floors > 1) box(w + 0.08, 0.06, d + 0.14, INK, 0, F + 0.04, 0)
      gable(w - 0.04, d, 0.48, roof, h, 0.16)
      const steps = w > 1.85 ? 3 : 2
      for (const sx of [-1, 1])
        for (let i = 0; i < steps; i++) {
          const dd = d * (1 - i * 0.3) + 0.04,
            yy = h + i * 0.2
          box(0.12, 0.24, dd, wall, sx * (w / 2), yy - 0.02, 0)
          box(0.22, 0.05, dd + 0.08, INK, sx * (w / 2), yy + 0.22, 0)
        }
      box(0.42, 0.56, 0.04, '#7d2c22', 0, 0.16, d / 2 + 0.01)
      lanterns(0.72, d / 2 + 0.06, 0.34)
      break
    }
    case 'wood': {
      // 桂北木楼：一层收进去、二层出挑一圈带栏杆，腰檐一道；水边架吊脚；屋檐下晒辣椒和玉米
      const y0 = o.water ? 0.42 : 0
      if (o.water)
        for (const sx of [-1, 1])
          for (const sz of [-1, 1]) cyl(0.06, 0.06, y0, '#4a3424', sx * (w / 2 - 0.14), 0, sz * (d / 2 - 0.14), 5)
      box(w * 0.9, F, d * 0.9, jitter(WOOD_D, r), 0, y0, 0, 1)
      box(w + 0.26, 0.06, d + 0.26, '#3c3833', 0, y0 + F, 0)
      const up = jitter(WOOD, r)
      box(w + 0.14, F * 0.92, d + 0.14, up, 0, y0 + F + 0.06, 0, 1)
      box(w + 0.22, 0.2, 0.05, WOOD_L, 0, y0 + F + 0.06, (d + 0.14) / 2 + 0.04)
      const top = y0 + F * 1.92 + 0.06
      gable(w + 0.34, d + 0.34, 0.6, '#3a3632', top, 0.32)
      // 辣椒一串、玉米一挂
      for (let i = 0; i < 4; i++) ball(0.045, '#c8321f', -w * 0.3, top - 0.12 - i * 0.08, d / 2 + 0.16, 0, 1.6)
      cyl(0.05, 0.05, 0.3, '#e0a823', w * 0.3, top - 0.42, d / 2 + 0.16, 5)
      break
    }
    case 'modern': {
      // 自建小楼：彩色瓷砖立面、一楼卷闸门、楼上每层一个阳台（彩栏杆、花盆）、侧墙空调外机；
      // 楼顶楼梯间 + 蓝水塔或太阳能热水器，三成在楼顶种菜搭瓜棚
      const floors = 3 + (r() < 0.4 ? 1 : 0)
      const face = jitter(pick(MODERN), r, 0.03),
        rail = pick(RAIL)
      const h = F * floors
      box(w, h, d, face, 0, 0, 0, 1)
      box(w + 0.02, 0.1, d + 0.02, rail, 0, F - 0.06, 0)
      box(w * 0.8, F * 0.7, 0.04, '#8d9496', 0, 0, d / 2 + 0.01)
      box(w * 0.86, 0.18, 0.05, pick(SIGN), 0, F * 0.72, d / 2 + 0.03, 2)
      for (let i = 1; i < floors; i++) {
        box(w * 0.72, 0.05, 0.3, '#d9d6cf', 0, F * i, d / 2 + 0.15)
        box(w * 0.72, 0.2, 0.04, rail, 0, F * i + 0.05, d / 2 + 0.29)
        if (r() < 0.7) ball(0.07, r() < 0.5 ? '#5b8f3e' : '#d8573f', (r() - 0.5) * w * 0.6, F * i + 0.3, d / 2 + 0.24)
        if (r() < 0.6) box(0.22, 0.16, 0.12, '#eceae4', w / 2 + 0.06, F * i + 0.2, (r() - 0.5) * d * 0.6)
      }
      box(w + 0.06, 0.14, d + 0.06, '#b9b6ae', 0, h, 0)
      if (r() < 0.65) box(0.56, 0.44, 0.56, face, -w * 0.22, h + 0.14, -d * 0.2, 1)
      const roof = r()
      if (roof < 0.3) {
        // 楼顶菜园：两畦绿 + 竹竿瓜棚
        box(w * 0.36, 0.08, d * 0.5, '#5f8a3c', w * 0.2, h + 0.14, d * 0.12)
        for (const sx of [-1, 1]) cyl(0.025, 0.025, 0.42, '#b8a06a', w * 0.2 + sx * w * 0.16, h + 0.14, d * 0.32, 4)
        box(w * 0.4, 0.04, d * 0.3, '#6f9a45', w * 0.2, h + 0.56, d * 0.2)
      } else if (roof < 0.65) {
        // 太阳能热水器：一根横水箱 + 一块斜集热板
        const g = new THREE.CylinderGeometry(0.09, 0.09, 0.8, 8).rotateZ(Math.PI / 2)
        P.add(g, '#d7dbdc', 0, wx(w * 0.18, d * 0.18), Y + h + 0.42, wz(w * 0.18, d * 0.18), ry)
        tilt(0.8, 0.04, 0.5, '#2b4a6e', w * 0.18, h + 0.3, d * 0.18 + 0.2, -0.75)
      } else cyl(0.19, 0.19, 0.34, '#2f6fb6', w * 0.22, h + 0.14, d * 0.15, 8)
      if (r() < 0.25) box(0.14, h * 0.5, 0.03, RED, w / 2 - 0.16, h * 0.3, d / 2 + 0.02, 2)
      break
    }
    case 'temple': {
      // 小庙：白台基、红墙、两重黄瓦檐、宝顶；门口一只香炉
      const R = Math.max(w, d)
      box(w + 0.3, 0.22, d + 0.3, '#d6cbb2', 0, 0, 0)
      box(w * 0.8, 0.9, d * 0.7, '#b4372b', 0, 0.22, 0)
      P.eave(R * 0.72, 0.3, GOLD, X, Y + 1.12, Z, 4, ry)
      P.eave(R * 0.42, 0.3, GOLD, X, Y + 1.42, Z, 4, ry)
      ball(0.08, GOLD, 0, 1.72, 0)
      cyl(0.12, 0.09, 0.2, '#5a4a3a', 0, 0.22, d * 0.5, 6)
      lanterns(0.9, d * 0.35 + 0.08, w * 0.3)
      break
    }
  }
}
