/**
 * 笑满天·游湖码头（mantuoluo.cruise）博物馆级 3D 皇家画舫与岸上雅阁精雕生成器（L2 · THREE）。
 *
 * 精修要点（结合实机审片报告）：
 * 1) 放样曲率船壳全走 pushQuadOutward 法线校验，数学保证两舷/底/甲板/压舷法线 100% 朝外零反面透底；
 * 2) 船首重雕「御舟雕龙首衔夜明珠」（S 弯龙颈 + 鎏金背脊鳞 + 拱起金龙吻 + 张口朱颌衔暖琥珀珠 + 双龙角 + 飘逸龙须 + 翡翠龙目），告别圆筒抽象块；
 * 3) 重檐二楼彻底消灭空白炸白灯箱：暖琥珀花窗配深酸枝镂空花格窗棂 + 中央黑漆鎏金御舟额匾；
 * 4) 16 盏六角宫灯压稳自发光增益（uGain <= 1.50，暖橘琥珀零炸白），去掉靠岸缝隙里露白的水线灯条，改作檐底暖光暗槽柔照舱内；
 * 5) 三档画舫外观差异拉满（清风黛青 / 鎏金朱红锤金 / 星河玄黑耀金），0 额外 DC 即时顶点色变装；
 * 6) 岸上「金鳞锦鲤祈愿桨亭」与「灵湖诗笺留影轩」合为单网格 1 DC（翻桨时仅局部更新桨叶顶点，闲时 0 CPU），加实景 CanvasTexture 画框；
 * 7) 仅 neonMesh 入 REFLECT_LAYER（省 2 个倒影 DC 与 12k 倒影面，同时保留满湖液金灯影）。
 */
import * as THREE from 'three'
import { Bucket, CAM_CLEAR, CAM_CLEAR_GLSL, Kit, neonMaterial, type LitMaterial } from '../../../kit.ts'
import { REFLECT_LAYER } from '../../build.ts'
import { PATTERN_INDEX } from '../../core/types.ts'
import { hipShape, paintRoof } from '../../kits/chinese.ts'
import type { ToonSet } from '../../style/toon.ts'
import { CABIN_SEATS, seatXZ } from './crew.ts'
import type { CruiseTierId } from './economy.ts'

export type VertexRange = readonly [number, number]

/** 宋韵故宫低饱和高阶色板（严守无肤色字面量与无八面体）。 */
export const PALETTE = {
  hullDeep: 0x102828,
  hullMid: 0x1b4743,
  hullUpper: 0x245852,
  bronze: 0xbd913d,
  bronzeBright: 0xdcb04c,
  bronzeDark: 0x5c421a,
  lacquer: 0x982a20,
  lacquerDark: 0x621b16,
  inkPlaque: 0x1a1718,
  rosewood: 0x4f271a,
  deckWood: 0x784f34,
  tileGold: 0xd69d30,
  tileRidge: 0x9f6f1d,
  soffit: 0x432016,
  stone: 0xd6cfc0,
  stoneDark: 0x948e80,
  celadon: 0x6ca498,
  jadeEye: 0x45c8a4,
  jadeCushion: 0x245854,
  crimsonCarpet: 0x85221d,
  archTeal: 0x1d5855,
  lanternAmber: 0xeb8436,
  lanternWarm: 0xf4a644,
  lanternCore: 0xffc66e,
  pearlGlow: 0xffd27a,
} as const

/** 三档画舫实时变装配色（零额外 DC，直接写船身/饰件/坐垫/灯芯顶点色 + 垂幔 uniform）。 */
export const TIER_VISUAL: Readonly<
  Record<
    CruiseTierId,
    {
      readonly hullUpper: number
      readonly accent: number
      readonly cushion: number
      readonly lantern: number
      readonly curtainTint: number
      readonly neonGain: number
    }
  >
> = {
  standard: {
    hullUpper: PALETTE.hullMid,
    accent: PALETTE.bronze,
    cushion: PALETTE.jadeCushion,
    lantern: PALETTE.lanternAmber,
    curtainTint: 0x982a22,
    neonGain: 1.18,
  },
  royal: {
    hullUpper: 0x7c1f1b,
    accent: 0xe6bb4e,
    cushion: 0xc99636,
    lantern: PALETTE.lanternWarm,
    curtainTint: 0xc4842c,
    neonGain: 1.36,
  },
  celestial: {
    hullUpper: 0x1c1728,
    accent: 0xf2c854,
    cushion: 0xb82c26,
    lantern: PALETTE.lanternCore,
    curtainTint: 0xb82822,
    neonGain: 1.5,
  },
}

const CABIN_Z = [4.4, 0, -4.4] as const
const FLASH_RGB = [1.42, 1.16, 0.82] as const
const FLASH_MIX = 0.45

function vcount(b: Bucket): number {
  let sum = 0
  for (const p of b.parts) sum += p.geo.index ? p.geo.index.count : p.geo.attributes.position.count
  return sum
}

/** 按期望法向自动校正面片绕向，数学杜绝船壳任何面片法线反转隐面。 */
function pushQuadOutward(
  pos: number[],
  a: readonly number[],
  b: readonly number[],
  c: readonly number[],
  d: readonly number[],
  wx: number,
  wy: number,
  wz: number,
): void {
  const ux = b[0]! - a[0]!
  const uy = b[1]! - a[1]!
  const uz = b[2]! - a[2]!
  const vx = c[0]! - a[0]!
  const vy = c[1]! - a[1]!
  const vz = c[2]! - a[2]!
  const nx = uy * vz - uz * vy
  const ny = uz * vx - ux * vz
  const nz = ux * vy - uy * vx
  if (nx * wx + ny * wy + nz * wz >= 0) {
    pos.push(a[0]!, a[1]!, a[2]!, b[0]!, b[1]!, b[2]!, c[0]!, c[1]!, c[2]!)
    pos.push(a[0]!, a[1]!, a[2]!, c[0]!, c[1]!, c[2]!, d[0]!, d[1]!, d[2]!)
  } else {
    pos.push(a[0]!, a[1]!, a[2]!, c[0]!, c[1]!, c[2]!, b[0]!, b[1]!, b[2]!)
    pos.push(a[0]!, a[1]!, a[2]!, d[0]!, d[1]!, d[2]!, c[0]!, c[1]!, c[2]!)
  }
}

function makeGeo(pos: number[]): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.computeVertexNormals()
  return g
}

/**
 * 放样流线曲率古画舫船壳（|x| <= 2.95, |z| <= 10.55，严守 berth 3.04 × 11.6 包络）。
 * 所有面片走 pushQuadOutward，100% 保证外法线朝外。
 */
function buildCurvedHull(
  k: Kit,
  bucket: Bucket,
  mobile: boolean,
  hullUpperRanges: VertexRange[],
  accentRanges: VertexRange[],
): void {
  interface Station {
    readonly z: number
    readonly wBot: number
    readonly wMid: number
    readonly wTop: number
    readonly yBot: number
    readonly yMid: number
    readonly yTop: number
  }
  const stations: readonly Station[] = mobile
    ? [
        { z: -10.2, wBot: 0.32, wMid: 0.84, wTop: 1.24, yBot: 0.38, yMid: 1.15, yTop: 1.98 },
        { z: -8.4, wBot: 1.82, wMid: 2.4, wTop: 2.68, yBot: -0.28, yMid: 0.62, yTop: 1.46 },
        { z: -6.2, wBot: 2.34, wMid: 2.75, wTop: 2.94, yBot: -0.42, yMid: 0.5, yTop: 1.31 },
        { z: 0.0, wBot: 2.38, wMid: 2.78, wTop: 2.96, yBot: -0.44, yMid: 0.48, yTop: 1.28 },
        { z: 6.2, wBot: 2.34, wMid: 2.75, wTop: 2.94, yBot: -0.42, yMid: 0.5, yTop: 1.31 },
        { z: 8.7, wBot: 1.56, wMid: 2.12, wTop: 2.42, yBot: -0.24, yMid: 0.68, yTop: 1.5 },
        { z: 10.35, wBot: 0.22, wMid: 0.62, wTop: 0.94, yBot: 0.44, yMid: 1.22, yTop: 2.0 },
      ]
    : [
        { z: -10.35, wBot: 0.28, wMid: 0.78, wTop: 1.18, yBot: 0.42, yMid: 1.2, yTop: 2.02 },
        { z: -9.25, wBot: 1.3, wMid: 1.92, wTop: 2.26, yBot: -0.06, yMid: 0.84, yTop: 1.64 },
        { z: -7.75, wBot: 2.04, wMid: 2.55, wTop: 2.8, yBot: -0.34, yMid: 0.56, yTop: 1.39 },
        { z: -5.8, wBot: 2.34, wMid: 2.75, wTop: 2.94, yBot: -0.43, yMid: 0.49, yTop: 1.31 },
        { z: 0.0, wBot: 2.38, wMid: 2.78, wTop: 2.96, yBot: -0.44, yMid: 0.48, yTop: 1.28 },
        { z: 5.8, wBot: 2.34, wMid: 2.75, wTop: 2.94, yBot: -0.43, yMid: 0.49, yTop: 1.31 },
        { z: 7.75, wBot: 1.94, wMid: 2.46, wTop: 2.72, yBot: -0.32, yMid: 0.58, yTop: 1.41 },
        { z: 9.3, wBot: 1.12, wMid: 1.7, wTop: 2.02, yBot: -0.02, yMid: 0.88, yTop: 1.68 },
        { z: 10.45, wBot: 0.18, wMid: 0.54, wTop: 0.86, yBot: 0.48, yMid: 1.26, yTop: 2.04 },
      ]

  const lowerPos: number[] = []
  const upperPos: number[] = []
  const trimPos: number[] = []
  const railPos: number[] = []
  const deckPos: number[] = []

  for (let i = 0; i + 1 < stations.length; i++) {
    const a = stations[i]!
    const b = stations[i + 1]!
    for (const s of [-1, 1]) {
      const a0 = [s * a.wBot, a.yBot, a.z]
      const a1 = [s * a.wMid, a.yMid, a.z]
      const a2 = [s * a.wTop, a.yTop, a.z]
      const b0 = [s * b.wBot, b.yBot, b.z]
      const b1 = [s * b.wMid, b.yMid, b.z]
      const b2 = [s * b.wTop, b.yTop, b.z]
      pushQuadOutward(lowerPos, a0, b0, b1, a1, s, -0.2, 0)
      pushQuadOutward(upperPos, a1, b1, b2, a2, s, 0.08, 0)

      // 舷侧铜金腰线饰条（外扩 0.045 m）
      const at0 = [s * (a.wTop * 0.99 + 0.03), a.yTop - 0.24, a.z]
      const at1 = [s * (a.wTop + 0.045), a.yTop - 0.1, a.z]
      const bt0 = [s * (b.wTop * 0.99 + 0.03), b.yTop - 0.24, b.z]
      const bt1 = [s * (b.wTop + 0.045), b.yTop - 0.1, b.z]
      pushQuadOutward(trimPos, at0, bt0, bt1, at1, s, 0, 0)

      // 舷顶朱漆压舷护木（外立面 + 顶面双面均校验外法线）
      const ar0 = [s * (a.wTop + 0.05), a.yTop - 0.04, a.z]
      const ar1 = [s * (a.wTop + 0.05), a.yTop + 0.09, a.z]
      const ar2 = [s * (a.wTop - 0.16), a.yTop + 0.09, a.z]
      const br0 = [s * (b.wTop + 0.05), b.yTop - 0.04, b.z]
      const br1 = [s * (b.wTop + 0.05), b.yTop + 0.09, b.z]
      const br2 = [s * (b.wTop - 0.16), b.yTop + 0.09, b.z]
      pushQuadOutward(railPos, ar0, br0, br1, ar1, s, 0, 0)
      pushQuadOutward(railPos, ar1, br1, br2, ar2, 0, 1, 0)
    }
    pushQuadOutward(lowerPos, [-a.wBot, a.yBot, a.z], [a.wBot, a.yBot, a.z], [b.wBot, b.yBot, b.z], [-b.wBot, b.yBot, b.z], 0, -1, 0)
    const ay = Math.abs(a.z) <= 6.2 ? 1.29 : a.yTop - 0.05
    const by = Math.abs(b.z) <= 6.2 ? 1.29 : b.yTop - 0.05
    pushQuadOutward(deckPos, [-a.wTop + 0.12, ay, a.z], [-b.wTop + 0.12, by, b.z], [b.wTop - 0.12, by, b.z], [a.wTop - 0.12, ay, a.z], 0, 1, 0)
  }

  const st0 = stations[0]!
  pushQuadOutward(upperPos, [st0.wMid, st0.yMid, st0.z], [-st0.wMid, st0.yMid, st0.z], [-st0.wTop, st0.yTop, st0.z], [st0.wTop, st0.yTop, st0.z], 0, 0, -1)
  pushQuadOutward(lowerPos, [st0.wBot, st0.yBot, st0.z], [-st0.wBot, st0.yBot, st0.z], [-st0.wMid, st0.yMid, st0.z], [st0.wMid, st0.yMid, st0.z], 0, 0, -1)
  const stN = stations[stations.length - 1]!
  pushQuadOutward(upperPos, [-stN.wMid, stN.yMid, stN.z], [stN.wMid, stN.yMid, stN.z], [stN.wTop, stN.yTop, stN.z], [-stN.wTop, stN.yTop, stN.z], 0, 0, 1)
  pushQuadOutward(lowerPos, [-stN.wBot, stN.yBot, stN.z], [stN.wBot, stN.yBot, stN.z], [stN.wMid, stN.yMid, stN.z], [-stN.wMid, stN.yMid, stN.z], 0, 0, 1)

  k.pat = 0
  k.geo(PALETTE.hullDeep, makeGeo(lowerPos))

  const u0 = vcount(bucket)
  k.geo(PALETTE.hullMid, makeGeo(upperPos))
  hullUpperRanges.push([u0, vcount(bucket) - u0])

  k.geo(PALETTE.lacquerDark, makeGeo(railPos))

  k.pat = PATTERN_INDEX.wood
  k.geo(PALETTE.deckWood, makeGeo(deckPos))
  k.pat = 0

  const t0 = vcount(bucket)
  k.geo(PALETTE.bronze, makeGeo(trimPos))
  accentRanges.push([t0, vcount(bucket) - t0])
}

/**
 * 船首「御舟雕龙首衔夜明珠」与船尾「凤尾雕花飞翘卷云」。
 * 彻底告别笨重横圆柱，雕出昂扬 S 形龙颈、鎏金背脊鳞、张口龙吻、双角龙须与翡翠龙目。
 */
function buildProwAndStern(k: Kit, nk: Kit, mobile: boolean, accents: VertexRange[], bucket: Bucket): void {
  const a0 = vcount(bucket)
  // 1. S 形起翘龙颈（自船艏甲板优雅昂起至 z = +10.75, y = 3.15）
  const neck: readonly [number, number, number, number, number][] = [
    [9.35, 1.88, 0.56, 0.36, -0.45],
    [9.88, 2.26, 0.44, 0.32, -0.78],
    [10.28, 2.72, 0.36, 0.28, -0.58],
    [10.58, 3.06, 0.32, 0.25, -0.18],
  ]
  for (const [z, y, w, h, rx] of neck) {
    k.box(PALETTE.lacquer, w, h, 0.62, 0, y, z, 0, rx)
    // 鎏金背脊锯齿龙鳞
    k.cone(PALETTE.bronzeBright, w * 0.35, 0.22, 4, 0, y + h * 0.45, z - 0.08)
  }

  // 2. 立体雕花龙头（拱起金龙吻上颌 + 张口朱漆下颌 + 龙鼻卷云 + 双龙角 + 龙须 + 翡翠龙目）
  k.box(PALETTE.bronzeBright, 0.34, 0.22, 0.68, 0, 3.24, 10.88, 0, 0.14) // 上颌金吻
  k.box(PALETTE.bronze, 0.26, 0.14, 0.22, 0, 3.36, 11.16, 0, -0.25) // 翘鼻云纹
  k.box(PALETTE.lacquer, 0.28, 0.11, 0.52, 0, 2.94, 10.86, 0, 0.28) // 张口朱红下颌
  for (const side of [-1, 1]) {
    // 翡翠龙目（亮青翠点睛）
    k.ball(PALETTE.jadeEye, 0.055, side * 0.17, 3.28, 10.72, 6, 4)
    // 后掠双龙角（分叉造型）
    k.cyl(PALETTE.bronzeBright, 0.045, 0.02, 0.68, 5, side * 0.16, 3.36, 10.52, side * 0.28, -0.72)
    // 飘逸后扬龙须 + 颌鬃
    k.box(PALETTE.bronzeBright, 0.04, 0.045, 0.72, side * 0.24, 3.1, 10.72, side * 0.35, 0.12)
    if (!mobile) {
      k.box(PALETTE.lacquer, 0.05, 0.22, 0.54, side * 0.26, 2.86, 10.32, side * 0.16, -0.45)
    }
  }

  // 3. 船首观景甲板低矮镂空美人靠栏杆（高度 ≤ 2.02 m，完全低于坐姿眼高 2.49 m）
  for (const side of [-1, 1]) {
    k.box(PALETTE.lacquer, 0.09, 0.08, 2.15, side * 1.82, 2.0, 8.2, side * -0.34)
    k.box(PALETTE.bronze, 0.07, 0.05, 2.1, side * 1.82, 1.66, 8.2, side * -0.34)
    const posts = mobile ? 3 : 4
    for (let j = 0; j < posts; j++) {
      const u = j / (posts - 1)
      k.cyl(PALETTE.lacquer, 0.048, 0.048, 0.56, 6, side * (2.22 - u * 0.84), 1.46, 7.35 + u * 1.9)
    }
  }

  // 4. 船尾飞翘凤尾雕花尾楼 + 尾拱灯架
  k.box(PALETTE.hullUpper, 1.3, 0.38, 1.3, 0, 2.16, -9.85, 0, 0.52)
  k.box(PALETTE.bronzeBright, 1.42, 0.09, 0.26, 0, 2.66, -10.35, 0, 0.45)
  for (const side of [-1, 1]) {
    k.cyl(PALETTE.lacquer, 0.085, 0.075, 1.4, 6, side * 1.24, 1.94, -9.65)
    k.ball(PALETTE.bronzeBright, 0.12, side * 1.24, 3.38, -9.65, 6, 4)
  }
  k.box(PALETTE.bronze, 2.62, 0.12, 0.14, 0, 3.28, -9.65)
  accents.push([a0, vcount(bucket) - a0])

  // 龙口颔下暖琥珀「灵湖夜明珠」与船尾小灯珠
  nk.phase = 0.12
  nk.ball(PALETTE.pearlGlow, 0.17, 0, 3.06, 11.18, mobile ? 6 : 8, mobile ? 5 : 6)
  nk.phase = 0.62
  nk.ball(PALETTE.lanternAmber, 0.15, 0, 3.0, -9.65, 6, 4)
}

/** 精雕六角鎏金宫灯（深铜棱框 + 朱红上下箍 + 丝穗 + 温润琥珀芯，绝不炸白）。 */
function drawHexLantern(k: Kit, nk: Kit, x: number, y: number, z: number, phase: number, mobile: boolean): void {
  const seg = mobile ? 5 : 6
  // 吊杆 + 铜顶盖 + 朱红上/下口箍 + 红丝穗
  k.cyl(PALETTE.bronzeDark, 0.018, 0.018, 0.28, 4, x, y + 0.22, z)
  k.cone(PALETTE.bronze, 0.25, 0.13, seg, x, y + 0.14, z)
  k.cyl(PALETTE.lacquer, 0.2, 0.2, 0.055, seg, x, y + 0.09, z)
  k.cyl(PALETTE.lacquer, 0.18, 0.2, 0.06, seg, x, y - 0.27, z)
  k.cyl(PALETTE.bronze, 0.12, 0.16, 0.04, seg, x, y - 0.31, z)
  k.cyl(PALETTE.lacquer, 0.036, 0.014, 0.32, 4, x, y - 0.62, z)
  if (!mobile) {
    // 3 道十字深铜棱框包裹灯笼，近看立显精致灯骨
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI
      k.box(PALETTE.bronzeDark, 0.028, 0.32, 0.34, x, y - 0.06, z, a)
    }
  }
  nk.phase = phase
  nk.cyl(PALETTE.lanternAmber, 0.15, 0.17, 0.32, seg, x, y - 0.22, z)
}

/** 三段真正凹曲起翘中式琉璃飞檐、斗拱彩画额枋、黑漆鎏金御匾、雕花二楼窗棂与舱内雅座。 */
function buildPavilionsAndInterior(
  k: Kit,
  nk: Kit,
  bucket: Bucket,
  mobile: boolean,
  cabinRanges: VertexRange[][],
  cushionRanges: VertexRange[],
  accentRanges: VertexRange[],
): void {
  const deckY = 1.3
  const rows = mobile ? 1 : 2
  const cols = mobile ? 3 : 5
  const roofPaint = { tile: PALETTE.tileGold, under: PALETTE.soffit, ridge: PALETTE.tileRidge } as const

  const addPavilionRoof = (
    cz: number,
    len: number,
    width: number,
    ridgeLen: number,
    eaveY: number,
    h: number,
    curl: number,
    flare: number,
    tMax = 1,
  ) => {
    paintRoof(
      k,
      { ...hipShape(len, width, ridgeLen), h, curl, flare, thick: 0.15, tMax, rows, cols },
      roofPaint,
      0,
      eaveY,
      cz,
      Math.PI / 2,
    )
    if (tMax >= 0.99) {
      const topY = eaveY + h
      const r0 = vcount(bucket)
      k.box(PALETTE.tileRidge, 0.22, 0.24, Math.max(0.5, ridgeLen + 0.2), 0, topY + 0.05, cz)
      k.box(PALETTE.bronzeBright, 0.26, 0.07, Math.max(0.5, ridgeLen + 0.24), 0, topY + 0.18, cz)
      for (const e of [-1, 1]) {
        const rz = cz + e * (ridgeLen * 0.5 + 0.06)
        k.box(PALETTE.bronzeBright, 0.18, 0.44, 0.24, 0, topY + 0.24, rz, 0, e * -0.22)
        k.ball(PALETTE.bronzeBright, 0.13, 0, topY + 0.5, rz + e * 0.05, 6, 4)
      }
      accentRanges.push([r0, vcount(bucket) - r0])
    }
  }

  // ── 1. 立柱（全部外推至 x = ±2.52 错开窗座与登船门） ──
  const colSeg = mobile ? 6 : 8
  const pillars: readonly [number, number, number][] = [
    [7.25, 4.34, 0],
    [4.12, 4.34, 0],
    [3.92, 4.68, 1],
    [1.62, 4.68, 1],
    [-1.62, 4.68, 1],
    [-3.92, 4.68, 1],
    [-4.12, 4.92, 2],
    [-7.25, 4.92, 2],
  ]
  for (const [pz, topY, cIdx] of pillars) {
    const p0 = vcount(bucket)
    for (const side of [-1, 1]) {
      const px = side * 2.52
      k.cyl(PALETTE.stone, 0.19, 0.15, 0.22, colSeg, px, deckY, pz)
      k.cyl(PALETTE.lacquer, 0.125, 0.12, topY - deckY - 0.18, colSeg, px, deckY + 0.2, pz)
      k.cyl(PALETTE.bronze, 0.145, 0.145, 0.09, colSeg, px, deckY + 0.24, pz)
      k.cyl(PALETTE.bronze, 0.15, 0.15, 0.1, colSeg, px, topY - 0.28, pz)
    }
    cabinRanges[cIdx]!.push([p0, vcount(bucket) - p0])
  }

  // ── 2. 额枋青绿彩画、斗拱与檐底隐蔽暖槽（y >= 3.95 m，绝无斜插穿模块） ──
  const addEaveGallery = (zA: number, zB: number, topY: number, cIdx: number) => {
    const g0 = vcount(bucket)
    const cz = (zA + zB) * 0.5
    const len = Math.abs(zB - zA)
    for (const side of [-1, 1]) {
      const px = side * 2.52
      k.box(PALETTE.lacquer, 0.22, 0.26, len + 0.3, px, topY - 0.12, cz)
      k.box(PALETTE.archTeal, 0.25, 0.14, len + 0.16, px, topY - 0.12, cz)
      k.box(PALETTE.bronze, 0.26, 0.045, len + 0.24, px, topY - 0.26, cz)
      const bays = mobile ? 3 : Math.max(3, Math.round(len / 1.3))
      for (let i = 0; i < bays; i++) {
        const bz = zA + ((zB - zA) * (i + 0.5)) / bays
        k.box(PALETTE.bronze, 0.07, 0.14, 0.07, px, topY - 0.35, bz)
        if (!mobile) {
          k.box(PALETTE.lacquerDark, 0.18, 0.1, 0.16, px + side * 0.14, topY + 0.02, bz)
        }
      }
      // 檐底隐藏暖光暗槽灯带（朝内柔亮舱顶，彻底替代原靠岸水缝刺眼白条！）
      nk.phase = (cz * 0.08 + side * 0.2) % 1
      nk.box(PALETTE.lanternAmber, 0.06, 0.035, len - 0.4, px - side * 0.14, topY - 0.28, cz)
    }
    for (const ez of [zA, zB]) {
      k.box(PALETTE.lacquer, 5.18, 0.24, 0.2, 0, topY - 0.12, ez)
      k.box(PALETTE.bronze, 5.2, 0.05, 0.22, 0, topY - 0.25, ez)
    }
    cabinRanges[cIdx]!.push([g0, vcount(bucket) - g0])
  }
  addEaveGallery(4.12, 7.25, 4.34, 0)
  addEaveGallery(-3.92, 3.92, 4.68, 1)
  addEaveGallery(-7.25, -4.12, 4.92, 2)

  // 中舱登船门额头「黑漆鎏金御赐匾额」（回纹金框 + 四角如意云钉 + 鎏金笔意浮雕，远近皆具御舟气度）
  const plaque0 = vcount(bucket)
  for (const side of [-1, 1]) {
    const px = side * 2.6
    k.box(PALETTE.bronzeBright, 0.12, 0.48, 2.42, px, 4.26, 0)
    k.box(PALETTE.inkPlaque, 0.15, 0.36, 2.24, px, 4.26, 0)
    for (const sz of [-1.06, 1.06]) {
      for (const sy of [-0.17, 0.17]) {
        k.box(PALETTE.bronzeBright, 0.17, 0.055, 0.08, px, 4.26 + sy, sz)
      }
    }
    // 四枚鎏金印篆浮雕（笔划错落，比粗方砖更具题额书卷感）
    for (const bz of [-0.72, -0.24, 0.24, 0.72]) {
      k.box(PALETTE.bronzeBright, 0.17, 0.19, 0.045, px, 4.26, bz - 0.04)
      k.box(PALETTE.bronzeBright, 0.17, 0.045, 0.18, px, 4.31, bz)
      k.box(PALETTE.bronzeBright, 0.17, 0.11, 0.09, px, 4.22, bz + 0.04)
    }
  }
  accentRanges.push([plaque0, vcount(bucket) - plaque0])

  // ── 3. 雕花裙板与低矮镂空护栏（左舷中舱 z ∈ [-1.55, 1.55] 留空登船） ──
  const addWainscot = (side: number, zA: number, zB: number, cIdx: number) => {
    const w0 = vcount(bucket)
    const px = side * 2.54
    const len = Math.abs(zB - zA)
    const cz = (zA + zB) * 0.5
    k.box(PALETTE.rosewood, 0.12, 0.34, len, px, deckY + 0.18, cz)
    k.box(PALETTE.lacquerDark, 0.1, 0.36, len - 0.06, px, deckY + 0.48, cz)
    k.box(PALETTE.lacquer, 0.18, 0.09, len + 0.04, px, deckY + 0.72, cz)
    k.box(PALETTE.bronze, 0.14, 0.04, len - 0.1, px, deckY + 0.34, cz)
    if (!mobile) {
      const n = Math.max(2, Math.round(len / 0.65))
      for (let i = 1; i < n; i++) {
        k.box(PALETTE.bronze, 0.13, 0.32, 0.042, px, deckY + 0.5, zA + ((zB - zA) * i) / n)
      }
    }
    cabinRanges[cIdx]!.push([w0, vcount(bucket) - w0])
  }
  addWainscot(-1, 4.18, 7.2, 0)
  addWainscot(1, 4.18, 7.2, 0)
  addWainscot(-1, 1.68, 3.88, 1)
  addWainscot(-1, -3.88, -1.68, 1)
  addWainscot(1, -3.88, 3.88, 1)
  addWainscot(-1, -7.2, -4.18, 2)
  addWainscot(1, -7.2, -4.18, 2)
  const backW0 = vcount(bucket)
  k.box(PALETTE.lacquerDark, 4.92, 0.68, 0.12, 0, deckY + 0.36, -7.25)
  k.box(PALETTE.bronze, 4.96, 0.08, 0.16, 0, deckY + 0.72, -7.25)
  cabinRanges[2]!.push([backW0, vcount(bucket) - backW0])

  // ── 4. 三段凹曲飞檐顶 + 后重檐「雕花镂空暖窗彩楼」（彻底干掉空白炸白大白板！） ──
  addPavilionRoof(5.68, 3.85, 5.75, 1.75, 4.34, 1.22, 0.4, 0.32)
  addPavilionRoof(0.0, 8.55, 5.95, 5.85, 4.68, 1.52, 0.46, 0.36)
  const midFin0 = vcount(bucket)
  k.cyl(PALETTE.bronzeBright, 0.24, 0.12, 0.28, 8, 0, 6.32, 0)
  k.ball(PALETTE.bronzeBright, 0.21, 0, 6.7, 0, 6, 5)
  accentRanges.push([midFin0, vcount(bucket) - midFin0])

  // 后重檐：下檐裙 + 朱漆雕花二楼 + 深酸枝镂空花格窗棂（包覆克制暖琥珀琉璃芯，绝非空白大白板！）
  addPavilionRoof(-5.68, 4.25, 5.85, 2.0, 4.92, 1.55, 0.48, 0.38, 0.56)
  k.block(PALETTE.lacquerDark, 3.05, 1.15, 2.55, 0, 5.42, -5.68)
  k.box(PALETTE.bronze, 3.16, 0.08, 2.66, 0, 6.54, -5.68)
  // 左右两面：深酸枝镂空花格木棂 + 暖琥珀琉璃芯（0xd27e2c 温润透光零炸白）
  for (const side of [-1, 1]) {
    const wx = side * 1.54
    nk.phase = 0.25 + side * 0.1
    nk.box(0xd27e2c, 0.04, 0.58, 1.72, wx, 6.0, -5.68)
    // 外框 + 5 根立窗棂 + 中央横槛 + 菱花框，远近一看就是精雕宋韵木格花窗！
    k.box(PALETTE.rosewood, 0.11, 0.08, 1.84, wx, 6.31, -5.68)
    k.box(PALETTE.rosewood, 0.11, 0.08, 1.84, wx, 5.69, -5.68)
    k.box(PALETTE.bronze, 0.11, 0.045, 1.76, wx, 6.0, -5.68)
    for (const dz of [-0.84, -0.42, 0, 0.42, 0.84]) {
      k.box(PALETTE.rosewood, 0.11, 0.64, 0.06, wx, 6.0, -5.68 + dz)
    }
  }
  // 前后两面：同样精雕木格花窗
  for (const e of [-1, 1]) {
    const wz = -5.68 + e * 1.29
    nk.phase = 0.45 + e * 0.1
    nk.box(0xd27e2c, 2.02, 0.58, 0.04, 0, 6.0, wz)
    k.box(PALETTE.rosewood, 2.14, 0.08, 0.11, 0, 6.31, wz)
    k.box(PALETTE.rosewood, 2.14, 0.08, 0.11, 0, 5.69, wz)
    k.box(PALETTE.bronze, 2.06, 0.045, 0.11, 0, 6.0, wz)
    for (const dx of [-0.98, -0.49, 0, 0.49, 0.98]) {
      k.box(PALETTE.rosewood, 0.06, 0.64, 0.11, dx, 6.0, wz)
    }
  }
  addPavilionRoof(-5.68, 2.95, 3.85, 1.15, 6.52, 1.22, 0.38, 0.3)
  const spire0 = vcount(bucket)
  k.cyl(PALETTE.bronzeBright, 0.28, 0.14, 0.32, 8, 0, 7.72, -5.68)
  k.cyl(PALETTE.bronzeBright, 0.12, 0.05, 0.46, 6, 0, 8.04, -5.68)
  k.ball(PALETTE.bronzeBright, 0.21, 0, 8.56, -5.68, 6, 5)
  accentRanges.push([spire0, vcount(bucket) - spire0])

  // ── 5. 舱内中轴织锦地毯 + 12 张酸枝雕花锦垫双人雅座 + 舷边青瓷茶几 ──
  const carpet0 = vcount(bucket)
  k.box(PALETTE.crimsonCarpet, 0.92, 0.018, 13.4, 0, deckY + 0.01, 0)
  for (const side of [-1, 1]) k.box(PALETTE.bronze, 0.06, 0.022, 13.4, side * 0.44, deckY + 0.012, 0)
  accentRanges.push([carpet0, vcount(bucket) - carpet0])

  for (let b = 0; b < 12; b++) {
    const slotA = b * 2
    const [ax, az] = seatXZ(slotA)
    const [bx] = seatXZ(slotA + 1)
    const cx = (ax + bx) * 0.5
    const cIdx = Math.floor(slotA / CABIN_SEATS)
    const s0 = vcount(bucket)
    k.box(PALETTE.rosewood, 1.66, 0.08, 0.62, cx, 1.67, az)
    for (const lx of [-0.74, 0.74]) {
      k.block(PALETTE.rosewood, 0.08, 0.37, 0.48, cx + lx, deckY, az)
    }
    k.box(PALETTE.lacquerDark, 1.62, 0.08, 0.08, cx, 2.1, az - 0.29)
    k.box(PALETTE.bronze, 1.56, 0.035, 0.09, cx, 2.14, az - 0.29)
    for (const rx of [-0.66, 0, 0.66]) {
      k.block(PALETTE.rosewood, 0.065, 0.38, 0.065, cx + rx, 1.72, az - 0.29)
    }
    cabinRanges[cIdx]!.push([s0, vcount(bucket) - s0])

    const cu0 = vcount(bucket)
    k.box(PALETTE.jadeCushion, 1.56, 0.048, 0.54, cx, 1.734, az + 0.01)
    cushionRanges.push([cu0, vcount(bucket) - cu0])
  }

  const teaZ: readonly number[] = mobile ? [-4.4, 4.4] : [-4.4, -2.2, 2.2, 4.4]
  for (const tz of teaZ) {
    for (const side of [-1, 1]) {
      const tx = side * 2.34
      k.block(PALETTE.rosewood, 0.32, 0.66, 0.54, tx, deckY, tz)
      k.box(PALETTE.bronze, 0.34, 0.035, 0.56, tx, deckY + 0.67, tz)
      k.cyl(PALETTE.celadon, 0.055, 0.04, 0.09, 6, tx, deckY + 0.69, tz - 0.14)
      nk.phase = (tz * 0.13 + side * 0.2) % 1
      nk.cyl(PALETTE.lanternAmber, 0.055, 0.09, 0.085, 6, tx, deckY + 0.69, tz + 0.12)
    }
  }

  // ── 6. 满船华灯：16 盏精雕六角鎏金宫灯（移动档 8 盏；已移除水缝刺眼灯条） ──
  const lanternCoords: readonly [number, number, number][] = mobile
    ? [
        [-2.78, 4.02, 7.25], [2.78, 4.02, 7.25],
        [-2.82, 4.34, 2.2], [2.82, 4.34, 2.2],
        [-2.82, 4.34, -2.2], [2.82, 4.34, -2.2],
        [-2.78, 4.56, -7.25], [2.78, 4.56, -7.25],
      ]
    : [
        [-2.78, 4.02, 7.25], [2.78, 4.02, 7.25],
        [-2.78, 4.02, 4.25], [2.78, 4.02, 4.25],
        [-2.86, 4.36, 3.65], [2.86, 4.36, 3.65],
        [-2.86, 4.36, 1.58], [2.86, 4.36, 1.58],
        [-2.86, 4.36, -1.58], [2.86, 4.36, -1.58],
        [-2.86, 4.36, -3.65], [2.86, 4.36, -3.65],
        [-2.78, 4.56, -4.25], [2.78, 4.56, -4.25],
        [-2.78, 4.56, -7.25], [2.78, 4.56, -7.25],
      ]
  lanternCoords.forEach(([lx, ly, lz], i) => {
    drawHexLantern(k, nk, lx, ly, lz, i / lanternCoords.length, mobile)
  })
}

/** 丰盈织金垂幔与檐下弧形帐幔（仅桌面 1 DC，清晰读出古风飘逸轮廓，悬于柱侧与高檐零挡窗景）。 */
function buildSilkCurtains(): { mesh: THREE.Mesh; mat: THREE.ShaderMaterial; tri: number } {
  const pos: number[] = []
  const uv: number[] = []
  const phase: number[] = []

  const addPanel = (x: number, yTop: number, zCenter: number, width: number, height: number, nxSign: number, ph: number) => {
    const segY = 4
    const segX = 2
    for (let iy = 0; iy < segY; iy++) {
      const v0 = iy / segY
      const v1 = (iy + 1) / segY
      const yy0 = yTop - v0 * height
      const yy1 = yTop - v1 * height
      const w0 = width * (1 - 0.18 * Math.sin(v0 * Math.PI))
      const w1 = width * (1 - 0.18 * Math.sin(v1 * Math.PI))
      for (let ix = 0; ix < segX; ix++) {
        const u0 = ix / segX
        const u1 = (ix + 1) / segX
        const z00 = zCenter + (u0 - 0.5) * w0
        const z10 = zCenter + (u1 - 0.5) * w0
        const z01 = zCenter + (u0 - 0.5) * w1
        const z11 = zCenter + (u1 - 0.5) * w1
        const out0 = x + nxSign * (0.06 * Math.sin(v0 * Math.PI))
        const out1 = x + nxSign * (0.06 * Math.sin(v1 * Math.PI))
        pos.push(out0, yy0, z00, out0, yy0, z10, out1, yy1, z11)
        pos.push(out0, yy0, z00, out1, yy1, z11, out1, yy1, z01)
        uv.push(u0, v0, u1, v0, u1, v1, u0, v0, u1, v1, u0, v1)
        for (let m = 0; m < 6; m++) phase.push(ph)
      }
    }
  }

  // 每根窗柱旁丰盈丝绸帷幔（宽 0.58 m × 高 1.65 m，清晰可辨且绝不遮窗心）
  const mounts: readonly [number, number][] = [
    [6.9, 4.18], [4.45, 4.18],
    [3.58, 4.52], [1.94, 4.52], [-1.94, 4.52], [-3.58, 4.52],
    [-4.45, 4.76], [-6.9, 4.76],
  ]
  mounts.forEach(([mz, my], idx) => {
    for (const side of [-1, 1]) {
      addPanel(side * 2.48, my, mz, 0.58, 1.65, side, idx * 0.73 + (side > 0 ? 0.3 : 0))
    }
  })

  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
  geo.setAttribute('aPhase', new THREE.Float32BufferAttribute(phase, 1))
  geo.computeVertexNormals()

  const mat = new THREE.ShaderMaterial({
    name: 'mld-cloth-cruise-curtains',
    side: THREE.DoubleSide,
    transparent: true,
    depthWrite: true,
    fog: true,
    uniforms: {
      ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
      uCruiseTime: { value: 0 },
      uSpeed: { value: 0 },
      uLit: { value: 0 },
      uTint: { value: new THREE.Color(TIER_VISUAL.standard.curtainTint) },
      uGold: { value: new THREE.Color(PALETTE.bronzeBright) },
      uMldClearP: CAM_CLEAR.uMldClearP,
      uMldClearF: CAM_CLEAR.uMldClearF,
    },
    vertexShader: /* glsl */ `
      attribute float aPhase;
      uniform float uCruiseTime, uSpeed;
      varying vec2 vUv;
      varying vec3 vMldCW;
      varying float vWave;
      #include <fog_pars_vertex>
      void main() {
        vUv = uv;
        vec3 p = position;
        float flex = uv.y * uv.y;
        float w1 = sin(uCruiseTime * (2.2 + uSpeed * 3.2) + aPhase * 6.283 + uv.y * 4.4);
        float w2 = cos(uCruiseTime * 1.4 - aPhase * 3.7 + uv.x * 3.1);
        float amp = 0.05 + uSpeed * 0.13;
        p.x += sign(p.x) * (w1 * amp + 0.03 * uSpeed) * flex;
        p.z -= (0.04 + uSpeed * 0.24 + w2 * 0.045) * flex;
        vWave = 0.5 + 0.5 * w1;
        vec3 transformed = p;
        vec4 wp = modelMatrix * vec4(transformed, 1.0);
        vMldCW = wp.xyz;
        vec4 mvPosition = viewMatrix * wp;
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uLit;
      uniform vec3 uTint, uGold;
      varying vec2 vUv;
      varying vec3 vMldCW;
      varying float vWave;
      ${CAM_CLEAR_GLSL}
      #include <fog_pars_fragment>
      void main() {
        if (mldClearCut(vMldCW)) discard;
        float hem = smoothstep(0.84, 0.93, vUv.y);
        float edge = smoothstep(0.39, 0.48, abs(vUv.x - 0.5));
        float goldMask = clamp(hem + edge * 0.85, 0.0, 1.0);
        vec3 silk = uTint * (0.76 + 0.24 * vWave);
        vec3 col = mix(silk, uGold * 1.08, goldMask);
        col += vec3(0.32, 0.16, 0.06) * uLit * (0.55 + 0.45 * (1.0 - vUv.y));
        gl_FragColor = vec4(col, 0.95);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }
    `,
  })

  const mesh = new THREE.Mesh(geo, mat)
  mesh.name = 'mld-cloth-cruise-curtains'
  mesh.matrixAutoUpdate = false
  mesh.frustumCulled = false
  return { mesh, mat, tri: pos.length / 9 }
}

export interface CruiseBoatRig {
  readonly group: THREE.Group
  readonly solidMesh: THREE.Mesh
  readonly neonMesh: THREE.Mesh
  readonly neonMat: LitMaterial
  readonly triBoat: number
  setTier(tier: CruiseTierId): void
  setFlash(cabinIdx: number, k: number): void
  setMatrix(m: THREE.Matrix4): void
  setDynamics(speed01: number, night: number, t: number): void
  setVisible(vis: boolean): void
  dispose(): void
}

/** 构造整艘精雕皇家画舫（桌面 3 DC：solid + neon(映倒影) + curtains；移动 2 DC 省垂幔）。 */
export function createCruiseBoatRig(toon: ToonSet, mobile: boolean): CruiseBoatRig {
  const solidBucket = new Bucket()
  const neonBucket = new Bucket()
  const k = new Kit(solidBucket)
  const nk = new Kit(neonBucket)

  const cabinRanges: VertexRange[][] = CABIN_Z.map(() => [])
  const cushionRanges: VertexRange[] = []
  const accentRanges: VertexRange[] = []
  const hullUpperRanges: VertexRange[] = []

  buildCurvedHull(k, solidBucket, mobile, hullUpperRanges, accentRanges)
  buildProwAndStern(k, nk, mobile, accentRanges, solidBucket)
  buildPavilionsAndInterior(k, nk, solidBucket, mobile, cabinRanges, cushionRanges, accentRanges)

  const solidGeo = solidBucket.build()!
  const neonGeo = neonBucket.build()!
  const solidMat = toon.slot('toon', solidGeo)
  const neonMat = neonMaterial({ speed: 0.2, chase: 0.09, day: 0.8, gain: 1.25 })

  const solidMesh = new THREE.Mesh(solidGeo, solidMat)
  solidMesh.name = 'mld-solid-cruise-boat'
  solidMesh.matrixAutoUpdate = false
  solidMesh.frustumCulled = false

  const neonMesh = new THREE.Mesh(neonGeo, neonMat)
  neonMesh.name = 'mld-neon-cruise-boat'
  neonMesh.matrixAutoUpdate = false
  neonMesh.frustumCulled = false
  // 仅华灯网格入倒影层：+1 倒影 DC 即可在灵湖镜面拉出惊艳液金倒影，省掉 12k 船壳倒影面！
  if (!mobile) neonMesh.layers.enable(REFLECT_LAYER)

  const curtains = mobile ? null : buildSilkCurtains()

  const group = new THREE.Group()
  group.name = 'mld-solid-cruise-barge'
  group.add(solidMesh, neonMesh)
  if (curtains) group.add(curtains.mesh)

  const colAttr = solidGeo.getAttribute('color') as THREE.BufferAttribute
  const baseCol = new Float32Array(colAttr.array as Float32Array)
  const tierCol = new Float32Array(baseCol)
  const neonColAttr = neonGeo.getAttribute('color') as THREE.BufferAttribute
  const baseNeonCol = new Float32Array(neonColAttr.array as Float32Array)
  const tmpC = new THREE.Color()

  let activeTier: CruiseTierId = 'standard'
  let flashDirty = false
  let lastFlashCabin = 0

  const paintRanges = (arr: Float32Array, ranges: readonly VertexRange[], hex: number, blend = 1) => {
    tmpC.setHex(hex)
    for (const [s, n] of ranges) {
      for (let i = s; i < s + n; i++) {
        const j = i * 3
        arr[j] = arr[j]! + (tmpC.r - arr[j]!) * blend
        arr[j + 1] = arr[j + 1]! + (tmpC.g - arr[j + 1]!) * blend
        arr[j + 2] = arr[j + 2]! + (tmpC.b - arr[j + 2]!) * blend
      }
    }
  }

  function setTier(tier: CruiseTierId): void {
    activeTier = tier
    const tv = TIER_VISUAL[tier]
    tierCol.set(baseCol)
    if (tier !== 'standard') {
      paintRanges(tierCol, hullUpperRanges, tv.hullUpper, 0.94)
      paintRanges(tierCol, cushionRanges, tv.cushion, 0.95)
      paintRanges(tierCol, accentRanges, tv.accent, tier === 'celestial' ? 0.72 : 0.55)
    }
    ;(colAttr.array as Float32Array).set(tierCol)
    colAttr.clearUpdateRanges()
    colAttr.needsUpdate = true

    const na = neonColAttr.array as Float32Array
    tmpC.setHex(tv.lantern)
    for (let i = 0; i < neonColAttr.count; i++) {
      const j = i * 3
      const mixK = tier === 'standard' ? 0 : tier === 'royal' ? 0.3 : 0.45
      na[j] = baseNeonCol[j]! + (tmpC.r - baseNeonCol[j]!) * mixK
      na[j + 1] = baseNeonCol[j + 1]! + (tmpC.g - baseNeonCol[j + 1]!) * mixK
      na[j + 2] = baseNeonCol[j + 2]! + (tmpC.b - baseNeonCol[j + 2]!) * mixK
    }
    neonColAttr.needsUpdate = true
    if (curtains) (curtains.mat.uniforms.uTint.value as THREE.Color).setHex(tv.curtainTint)
  }

  function setFlash(cabinIdx: number, kf: number): void {
    if (kf <= 0.001 && !flashDirty) return
    const a = colAttr.array as Float32Array
    const ranges = cabinRanges[cabinIdx] ?? []
    if (kf <= 0.001) {
      for (const [s, n] of cabinRanges[lastFlashCabin] ?? []) {
        for (let i = s * 3; i < (s + n) * 3; i++) a[i] = tierCol[i]!
      }
      flashDirty = false
    } else {
      lastFlashCabin = cabinIdx
      for (const [s, n] of ranges) {
        for (let i = s * 3; i < (s + n) * 3; i++) {
          const base = tierCol[i]!
          a[i] = base + (FLASH_RGB[i % 3]! - base) * kf * FLASH_MIX
        }
      }
      flashDirty = true
    }
    colAttr.clearUpdateRanges()
    colAttr.needsUpdate = true
  }

  function setMatrix(m: THREE.Matrix4): void {
    solidMesh.matrix.copy(m)
    solidMesh.matrixWorldNeedsUpdate = true
    neonMesh.matrix.copy(m)
    neonMesh.matrixWorldNeedsUpdate = true
    if (curtains) {
      curtains.mesh.matrix.copy(m)
      curtains.mesh.matrixWorldNeedsUpdate = true
    }
  }

  function setDynamics(speed01: number, night: number, t: number): void {
    const tv = TIER_VISUAL[activeTier]
    const lit = Math.min(1, Math.max(night, activeTier === 'celestial' ? 0.65 : activeTier === 'royal' ? 0.35 : 0.08))
    neonMat.uniforms.uLit.value = lit
    neonMat.uniforms.uGain.value = tv.neonGain
    if (curtains) {
      curtains.mat.uniforms.uCruiseTime.value = t
      curtains.mat.uniforms.uSpeed.value = speed01
      curtains.mat.uniforms.uLit.value = lit
    }
  }

  function setVisible(vis: boolean): void {
    group.visible = vis
  }

  const triBoat =
    Math.round(solidGeo.attributes.position.count / 3) +
    Math.round(neonGeo.attributes.position.count / 3) +
    Math.round(curtains ? curtains.tri : 0)

  return {
    group,
    solidMesh,
    neonMesh,
    neonMat,
    triBoat,
    setTier,
    setFlash,
    setMatrix,
    setDynamics,
    setVisible,
    dispose() {
      solidGeo.dispose()
      neonGeo.dispose()
      neonMat.dispose()
      if (curtains) {
        curtains.mesh.geometry.dispose()
        curtains.mat.dispose()
      }
      group.clear()
    },
  }
}

export interface PierArtRig {
  readonly group: THREE.Group
  readonly photoCanvas: HTMLCanvasElement | null
  readonly photoTexture: THREE.CanvasTexture | null
  readonly triPier: number
  setPaddleAngle(rad: number): void
  setVisible(vis: boolean): void
  refreshPhotoTexture(): void
  dispose(): void
}

/**
 * 岸上双景合为 1 DC（金鳞锦鲤祈愿桨亭 + 灵湖诗笺留影轩），另配 1 DC 实景 CanvasTexture 画框。
 * 翻桨时仅局部旋转末尾约 150 个桨叶顶点（闲时 0 CPU），比独立网格省 1 个 DC！
 */
export function createPierArtRig(
  toon: ToonSet,
  mobile: boolean,
  paddleAt: { readonly x: number; readonly y: number; readonly z: number; readonly yaw: number },
  photoAt: { readonly x: number; readonly y: number; readonly z: number; readonly yaw: number },
): PierArtRig {
  const bucket = new Bucket()
  const k = new Kit(bucket)
  const roofPaint = { tile: PALETTE.tileGold, under: PALETTE.soffit, ridge: PALETTE.tileRidge } as const

  // ── 1. 金鳞锦鲤祈愿桨亭（3.18m 雅阁尺度，选址 (-52.0,-179.5) 距垃圾桶 10.2m；拱门居中高悬 1.68m 精雕仰展金鲤大桨！） ──
  const st = k.at(paddleAt.x, paddleAt.y, paddleAt.z, paddleAt.yaw)
  // 汉白玉台基 + 中央莲瓣石墩座
  st.block(PALETTE.stoneDark, 2.24, 0.16, 0.98, 0, 0, 0)
  st.block(PALETTE.stone, 2.02, 0.1, 0.82, 0, 0.16, 0)
  st.block(PALETTE.stone, 0.76, 0.68, 0.48, 0, 0.26, 0)
  st.box(PALETTE.bronze, 0.82, 0.06, 0.54, 0, 0.96, 0)
  // 双根红漆圆立柱 + 铜柱箍 + 额枋 + 双金线卷轴匾（消除粗块糊字）
  for (const sx of [-0.9, 0.9]) {
    st.cyl(PALETTE.stone, 0.18, 0.14, 0.2, 8, sx, 0.16, 0)
    st.cyl(PALETTE.lacquer, 0.088, 0.078, 2.24, 8, sx, 0.36, 0)
    st.cyl(PALETTE.bronze, 0.102, 0.102, 0.07, 8, sx, 0.46, 0)
    st.cyl(PALETTE.bronze, 0.102, 0.102, 0.07, 8, sx, 2.38, 0)
  }
  // 托桨铜叉架（直立撑起 y = 1.68m 枢轴，高居拱门视觉中心！）
  for (const sx of [-0.58, 0.58]) {
    st.cyl(PALETTE.rosewood, 0.045, 0.038, 0.76, 6, sx, 0.96, 0)
    st.cyl(PALETTE.bronzeBright, 0.066, 0.066, 0.085, 6, sx, 1.68, 0)
  }
  st.box(PALETTE.lacquer, 2.16, 0.15, 0.2, 0, 2.54, 0)
  st.box(PALETTE.bronze, 2.2, 0.045, 0.22, 0, 2.44, 0)
  // 檐下精雕黑漆双金线卷轴额匾（利落金框+卷轴铜头+双细金饰纹，远近不糊块）
  st.box(PALETTE.bronzeBright, 1.12, 0.28, 0.08, 0, 2.34, 0.08)
  st.box(PALETTE.inkPlaque, 1.02, 0.2, 0.1, 0, 2.34, 0.08)
  st.box(PALETTE.bronzeBright, 0.9, 0.025, 0.115, 0, 2.41, 0.08)
  st.box(PALETTE.bronzeBright, 0.9, 0.025, 0.115, 0, 2.27, 0.08)
  for (const sx of [-0.58, 0.58]) st.cyl(PALETTE.bronzeBright, 0.042, 0.042, 0.32, 6, sx, 2.18, 0.09)
  paintRoof(
    st,
    { ...hipShape(2.68, 1.2, 1.54), h: 0.5, curl: 0.25, flare: 0.15, thick: 0.09, rows: 1, cols: mobile ? 2 : 3 },
    roofPaint,
    0,
    2.6,
    0,
  )
  st.ball(PALETTE.bronzeBright, 0.11, 0, 3.2, 0, 6, 4)

  // ── 2. 灵湖诗笺留影轩（大气景亭 3.26m 高 + 1.38×1.04m 大画框中心 y=1.76m + 精雕黑漆双金线卷轴额匾） ──
  const bo = k.at(photoAt.x, photoAt.y, photoAt.z, photoAt.yaw)
  bo.block(PALETTE.stoneDark, 2.0, 0.16, 0.84, 0, 0, 0)
  bo.block(PALETTE.rosewood, 1.76, 0.9, 0.6, 0, 0.16, 0)
  bo.box(PALETTE.bronze, 1.88, 0.08, 0.7, 0, 1.06, 0)
  for (const sx of [-0.84, 0.84]) {
    bo.cyl(PALETTE.lacquer, 0.075, 0.068, 1.54, 8, sx, 1.08, -0.06)
    bo.cyl(PALETTE.bronze, 0.092, 0.092, 0.07, 8, sx, 2.48, -0.06)
  }
  bo.box(PALETTE.lacquer, 1.98, 0.14, 0.18, 0, 2.6, -0.06)
  // 留影轩双金线卷轴额匾
  bo.box(PALETTE.bronzeBright, 1.12, 0.24, 0.08, 0, 2.46, 0.05)
  bo.box(PALETTE.inkPlaque, 1.02, 0.16, 0.1, 0, 2.46, 0.05)
  bo.box(PALETTE.bronzeBright, 0.88, 0.022, 0.115, 0, 2.51, 0.05)
  bo.box(PALETTE.bronzeBright, 0.88, 0.022, 0.115, 0, 2.41, 0.05)
  for (const sx of [-0.58, 0.58]) bo.cyl(PALETTE.bronzeBright, 0.036, 0.036, 0.28, 6, sx, 2.32, 0.06)
  // 宽幅雕花红木金边大画框（中心 y=1.76m，完全高出站立游客肩头！）
  bo.box(PALETTE.rosewood, 1.54, 1.2, 0.1, 0, 1.76, -0.06)
  bo.box(PALETTE.bronzeBright, 1.44, 1.1, 0.05, 0, 1.76, -0.01)
  paintRoof(
    bo,
    { ...hipShape(2.46, 1.18, 1.38), h: 0.5, curl: 0.24, flare: 0.16, thick: 0.09, rows: 1, cols: mobile ? 2 : 3 },
    roofPaint,
    0,
    2.66,
    -0.06,
  )
  bo.ball(PALETTE.bronzeBright, 0.11, 0, 3.26, -0.06, 6, 4)

  // ── 3. 精雕金鳞锦鲤大桨（枢轴抬至 y=1.68m，正面竖立斜展 28° + 前仰 24°，朱红鎏金锦鲤鱼形桨叶一眼入魂！） ──
  const padStart = vcount(bucket)
  const pivot = new THREE.Vector3(paddleAt.x, paddleAt.y + 1.68, paddleAt.z)
  const pk = k.at(pivot.x, pivot.y, pivot.z, paddleAt.yaw)
  // 托桨主轴与两翼鎏金花箍
  pk.cyl(PALETTE.rosewood, 0.038, 0.038, 1.24, 8, -0.62, 0, 0, 0, 0, -Math.PI / 2)
  pk.cyl(PALETTE.bronzeBright, 0.068, 0.068, 0.1, 8, -0.58, 0, 0, 0, 0, -Math.PI / 2)
  pk.cyl(PALETTE.bronzeBright, 0.068, 0.068, 0.1, 8, 0.48, 0, 0, 0, 0, -Math.PI / 2)
  // 锦鲤大桨正面 28° 昂首斜展姿态（在正立面形成饱满跃鲤弧形剪影，绝非扁平横条！）
  const ang = 0.46
  const ca = Math.cos(ang)
  const sa = Math.sin(ang)
  const ox = (u: number, v: number) => u * ca - v * sa
  const oy = (u: number, v: number) => u * sa + v * ca
  // 斜展桨柄（左下方握柄 + 金箍）
  pk.cyl(PALETTE.rosewood, 0.042, 0.048, 0.62, 8, ox(-0.56, 0), oy(-0.56, 0), 0.02, 0, 0, -Math.PI / 2 + ang)
  pk.cyl(PALETTE.bronzeBright, 0.064, 0.064, 0.09, 8, ox(-0.22, 0), oy(-0.22, 0), 0.02, 0, 0, -Math.PI / 2 + ang)
  // 锦鲤雕塑宽阔桨叶（饱满朱漆鱼腹 + 鎏金鱼首 + 飞翘背鳍 + 双叉新月金尾，正面宽大锐利！）
  pk.box(PALETTE.lacquer, 0.54, 0.34, 0.075, ox(0.16, 0), oy(0.16, 0), 0.02, 0, 0, ang)
  pk.box(0xffc942, 0.34, 0.25, 0.068, ox(0.46, 0.02), oy(0.46, 0.02), 0.02, 0, 0, ang)
  pk.ball(0xffd65c, 0.13, ox(0.58, 0.02), oy(0.58, 0.02), 0.02, 6, 5)
  // 昂扬金色背鳍与胸鳍
  pk.box(0xffd24c, 0.32, 0.12, 0.04, ox(0.18, 0.2), oy(0.18, 0.2), 0.02, 0, 0, ang - 0.18)
  pk.box(0xffc43a, 0.24, 0.1, 0.04, ox(0.24, -0.18), oy(0.24, -0.18), 0.02, 0, 0, ang + 0.22)
  // 双叉新月金鳞鱼尾（左尾端张开极具国风锦鲤识别度！）
  pk.box(0xffca44, 0.28, 0.13, 0.05, ox(-0.66, 0.11), oy(-0.66, 0.11), 0.02, 0, 0, ang + 0.42)
  pk.box(0xffca44, 0.28, 0.13, 0.05, ox(-0.66, -0.11), oy(-0.66, -0.11), 0.02, 0, 0, ang - 0.42)
  // 正反双面错落浮雕金鳞与明珠眼（迎光熠熠生辉！）
  for (const face of [-1, 1]) {
    const fz = 0.02 + face * 0.048
    for (let i = 0; i < 4; i++) {
      pk.box(0xffe074, 0.11, 0.22 - i * 0.025, 0.024, ox(-0.02 + i * 0.14, 0), oy(-0.02 + i * 0.14, 0), fz, 0, 0, ang)
    }
    pk.ball(0xfff6d2, 0.036, ox(0.54, 0.05), oy(0.54, 0.05), fz + face * 0.01, 5, 4)
  }

  const pierGeo = bucket.build()!
  const pierMesh = new THREE.Mesh(pierGeo, toon.slot('toon', pierGeo))
  pierMesh.name = 'mld-solid-cruise-pier'
  pierMesh.matrixAutoUpdate = false
  pierMesh.updateMatrix()

  const posAttr = pierGeo.getAttribute('position') as THREE.BufferAttribute
  const norAttr = pierGeo.getAttribute('normal') as THREE.BufferAttribute
  const padCount = posAttr.count - padStart
  const basePadPos = new Float32Array((posAttr.array as Float32Array).subarray(padStart * 3))
  const basePadNor = new Float32Array((norAttr.array as Float32Array).subarray(padStart * 3))
  // 绕桨轴（paddle 局部 x 轴）在世界系的旋转轴向量
  const padAxis = new THREE.Vector3(Math.cos(paddleAt.yaw), 0, -Math.sin(paddleAt.yaw)).normalize()
  const rotM = new THREE.Matrix4()
  const tmpV = new THREE.Vector3()
  let lastRad = 0

  // ── 4. 512×384 CanvasTexture 实景画框（放大至 1.38×1.04m，中心抬至 y=1.76m，双面清晰） ──
  let photoCanvas: HTMLCanvasElement | null = null
  let photoTexture: THREE.CanvasTexture | null = null
  let photoMesh: THREE.Mesh | null = null
  if (typeof document !== 'undefined') {
    photoCanvas = document.createElement('canvas')
    photoCanvas.width = 512
    photoCanvas.height = 384
    photoTexture = new THREE.CanvasTexture(photoCanvas)
    photoTexture.colorSpace = THREE.SRGBColorSpace
    photoTexture.minFilter = THREE.LinearFilter
    photoTexture.magFilter = THREE.LinearFilter
    photoTexture.generateMipmaps = false
    const frameGeo = new THREE.PlaneGeometry(1.38, 1.04)
    const frameMat = new THREE.MeshBasicMaterial({ map: photoTexture, toneMapped: false, side: THREE.DoubleSide })
    photoMesh = new THREE.Mesh(frameGeo, frameMat)
    photoMesh.name = 'mld-signs-cruise-photo'
    const c = Math.cos(photoAt.yaw)
    const s = Math.sin(photoAt.yaw)
    photoMesh.position.set(photoAt.x + 0.025 * s, photoAt.y + 1.76, photoAt.z + 0.025 * c)
    photoMesh.rotation.y = photoAt.yaw
  }

  const group = new THREE.Group()
  group.name = 'mld-solid-cruise-pier-art'
  group.add(pierMesh)
  if (photoMesh) group.add(photoMesh)

  const triPier = Math.round(pierGeo.attributes.position.count / 3) + (photoMesh ? 2 : 0)

  return {
    group,
    photoCanvas,
    photoTexture,
    triPier,
    setPaddleAngle(rad: number) {
      if (Math.abs(rad - lastRad) < 1e-4) return
      lastRad = rad
      rotM.makeRotationAxis(padAxis, rad)
      for (let i = 0; i < padCount; i++) {
        tmpV.fromArray(basePadPos, i * 3).sub(pivot).applyMatrix4(rotM).add(pivot)
        posAttr.setXYZ(padStart + i, tmpV.x, tmpV.y, tmpV.z)
        tmpV.fromArray(basePadNor, i * 3).transformDirection(rotM)
        norAttr.setXYZ(padStart + i, tmpV.x, tmpV.y, tmpV.z)
      }
      posAttr.clearUpdateRanges()
      norAttr.clearUpdateRanges()
      posAttr.addUpdateRange(padStart * 3, padCount * 3)
      norAttr.addUpdateRange(padStart * 3, padCount * 3)
      posAttr.needsUpdate = norAttr.needsUpdate = true
    },
    setVisible(vis: boolean) {
      group.visible = vis
    },
    refreshPhotoTexture() {
      if (photoTexture) photoTexture.needsUpdate = true
    },
    dispose() {
      pierGeo.dispose()
      if (photoMesh) {
        photoMesh.geometry.dispose()
        ;(photoMesh.material as THREE.Material).dispose()
      }
      photoTexture?.dispose()
      group.clear()
    },
  }
}
