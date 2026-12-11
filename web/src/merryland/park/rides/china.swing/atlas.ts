/**
 * 疯狂秋千（china.swing）高清程序化国风青花孔雀图集 + 定制釉面高光着色器引擎。
 *
 * 一张紧凑四象限 CanvasTexture（桌面 512² ≈ 1.33 MB 含 mip，移动 256² ≈ 0.35 MB）：
 *   Q1 左上 青花缠枝莲 + 双开光桂林山水瓷釉（塔柱 4 扇段水平无缝循环 / 台面）
 *   Q2 右上 孔雀开屏放射翎羽万花筒（华盖伞底，景德镇青花 × 孔雀湖蓝 × 鎏金国潮色阶）
 *   Q3 左下 顶部 y2..50 宣白金底朱框钴蓝书法匾额带（0-DC 画亭匾额）+ 糖果釉面贝壳椅白色卷草蝶纹（y56..254）
 *   Q4 右下 站台青花八宝罗盘石雕同心圆地毯（径向拼石纹）
 *
 * UV 约定：CanvasTexture 保持默认 flipY = true，Canvas Y=0（顶部）对应 UV v=1。
 * sculpture.ts 请用导出的 ATLAS_UV 常量取各象限矩形，勿手写魔数。
 *
 * 材质工厂 createSwingAtlasMaterials(mobile)：
 *   columnMat 青花宝瓶塔柱（瓷釉 Fresnel + 入夜底部暖金洗墙）
 *   crownMat  孔雀华盖（aPart: 0 釉彩 / 1 鎏金 / 2 串灯珠，aPhase 驱动环形跑马流光）
 *   chairMat  48 把糖果贝壳吊椅（aPart: 0 壳体吃 instanceColor / 1 银链 / 2 鎏金压杠 / 3 星灯，
 *             银链与鎏金完全无视 instanceColor，修复彩色塑料管痛点）
 * 三者均注入园区 CAM_CLEAR 近镜头让镜；Node 无 document 环境安全降级 map: null。
 */
import * as THREE from 'three'
import {CAM_CLEAR, CAM_CLEAR_GLSL} from '../../../kit.ts'
import {SWING_PALETTE, hexCss} from './palette.ts'

// ── UV 映射（Canvas Y=0 顶部 = v=1，flipY 保持默认 true）──────────────────

export interface AtlasUvRect {
  readonly u0: number
  readonly u1: number
  readonly v0: number
  readonly v1: number
}

/** 四象限 UV 矩形：Q1 porcelain / Q2 peacock / Q3 chair / Q4 compass；kioskPlaque = Q3 顶部 0-DC 书法匾额带。 */
export const ATLAS_UV: Record<'porcelain' | 'peacock' | 'chair' | 'compass' | 'kioskPlaque', AtlasUvRect> = {
  porcelain: {u0: 0, u1: 0.5, v0: 0.5, v1: 1},
  peacock: {u0: 0.5, u1: 1, v0: 0.5, v1: 1},
  chair: {u0: 0, u1: 0.5, v0: 0, v1: 0.39},
  compass: {u0: 0.5, u1: 1, v0: 0, v1: 0.5},
  kioskPlaque: {u0: 0.015, u1: 0.485, v0: 0.406, v1: 0.494},
}

// ── 小工具 ──────────────────────────────────────────────────────────────

const TAU = Math.PI * 2
const P = SWING_PALETTE

function rgba(hex: number, a: number): string {
  const r = (hex >> 16) & 255
  const g = (hex >> 8) & 255
  const b = hex & 255
  return `rgba(${r},${g},${b},${a})`
}

/** 确定性 PRNG（纯视觉纹理，不进模拟，无需 simRandom）。 */
function mulberry32(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = s
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

// ── Q1 青花缠枝莲 + 山水开光（局部坐标 0..256，左上象限）─────────────────

function meanderUnit(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number): void {
  ctx.beginPath()
  ctx.moveTo(x + w * 0.1, y + h)
  ctx.lineTo(x + w * 0.1, y)
  ctx.lineTo(x + w * 0.9, y)
  ctx.lineTo(x + w * 0.9, y + h * 0.72)
  ctx.lineTo(x + w * 0.38, y + h * 0.72)
  ctx.lineTo(x + w * 0.38, y + h * 0.34)
  ctx.lineTo(x + w * 0.66, y + h * 0.34)
  ctx.stroke()
}

function borderBand(ctx: CanvasRenderingContext2D): void {
  // 上下精细鎏金细弦线
  ctx.strokeStyle = rgba(P.goldBright, 0.95)
  ctx.lineWidth = 1.1
  ctx.beginPath()
  ctx.moveTo(0, 3)
  ctx.lineTo(256, 3)
  ctx.moveTo(0, 27)
  ctx.lineTo(256, 27)
  ctx.stroke()
  ctx.strokeStyle = rgba(P.gold, 0.7)
  ctx.lineWidth = 0.6
  ctx.beginPath()
  ctx.moveTo(0, 5.5)
  ctx.lineTo(256, 5.5)
  ctx.moveTo(0, 24.5)
  ctx.lineTo(256, 24.5)
  ctx.stroke()
  // 苏麻离青回纹（利落深钴蓝）
  ctx.strokeStyle = rgba(P.cobaltDeep, 0.95)
  ctx.lineWidth = 1.9
  for (let x = 0; x < 256; x += 16) meanderUnit(ctx, x, 7, 16, 16)
  // 细腻尖蕉叶纹（窄长锐尖 + 白描中脉）
  for (let x = 0; x < 256; x += 16) {
    ctx.fillStyle = rgba((x / 16) % 2 === 0 ? P.cobaltMid : P.cobaltWash, 0.82)
    ctx.beginPath()
    ctx.moveTo(x + 2, 30)
    ctx.quadraticCurveTo(x + 6.4, 38, x + 8, 49)
    ctx.quadraticCurveTo(x + 9.6, 38, x + 14, 30)
    ctx.closePath()
    ctx.fill()
    ctx.strokeStyle = rgba(P.porcWhite, 0.8)
    ctx.lineWidth = 0.7
    ctx.beginPath()
    ctx.moveTo(x + 8, 31)
    ctx.lineTo(x + 8, 46)
    ctx.stroke()
  }
}

function lotusBloom(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number): void {
  const rings: Array<[number, number, number, string]> = [
    [8, 1, 0.38, rgba(P.cobaltWash, 0.5)],
    [6, 0.72, 0.58, rgba(P.cobaltMid, 0.68)],
    [4, 0.46, 0.85, rgba(P.cobaltDeep, 0.85)],
  ]
  for (const [petals, scale, alpha, fill] of rings) {
    ctx.fillStyle = fill
    for (let i = 0; i < petals; i++) {
      const a = (i / petals) * TAU + alpha
      ctx.save()
      ctx.translate(cx, cy)
      ctx.rotate(a)
      ctx.beginPath()
      ctx.ellipse(0, -r * scale * 0.55, r * scale * 0.3, r * scale * 0.58, 0, 0, TAU)
      ctx.fill()
      ctx.restore()
    }
  }
  ctx.fillStyle = rgba(P.gold, 0.95)
  ctx.beginPath()
  ctx.arc(cx, cy, r * 0.14, 0, TAU)
  ctx.fill()
}

/** 尖卷叶（缠枝藤蔓上的披针小叶）。 */
function vineLeaf(ctx: CanvasRenderingContext2D, x: number, y: number, a: number, len: number, fill: string): void {
  ctx.save()
  ctx.translate(x, y)
  ctx.rotate(a)
  ctx.fillStyle = fill
  ctx.beginPath()
  ctx.moveTo(0, 0)
  ctx.quadraticCurveTo(len * 0.45, -len * 0.26, len, 0)
  ctx.quadraticCurveTo(len * 0.45, len * 0.26, 0, 0)
  ctx.fill()
  ctx.restore()
}

/** 左右对称莲朵（画在 x=0 / 256 拼缝上，两半合起来一朵完整花）。 */
function edgeBloom(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number): void {
  const rings: Array<[number, string]> = [
    [0.62, rgba(P.cobaltWash, 0.55)],
    [0.44, rgba(P.cobaltMid, 0.78)],
  ]
  for (const [scale, fill] of rings) {
    ctx.fillStyle = fill
    for (const a of [-0.9, -0.45, 0, 0.45, 0.9]) {
      for (const dir of [-1, 1]) {
        ctx.save()
        ctx.translate(cx, cy)
        ctx.rotate(a)
        ctx.beginPath()
        ctx.ellipse(0, dir * r * scale * 0.55, r * scale * 0.28, r * scale * 0.56, 0, 0, TAU)
        ctx.fill()
        ctx.restore()
      }
    }
  }
  ctx.fillStyle = rgba(P.gold, 0.95)
  ctx.beginPath()
  ctx.arc(cx, cy, r * 0.14, 0, TAU)
  ctx.fill()
}

/** 菱花开光窗轮廓（束腰菱花，中心 cx,128）。 */
function cartouchePath(ctx: CanvasRenderingContext2D, cx: number): void {
  const cy = 128
  ctx.beginPath()
  ctx.moveTo(cx, cy - 50)
  ctx.quadraticCurveTo(cx + 32, cy - 32, cx + 38, cy)
  ctx.quadraticCurveTo(cx + 32, cy + 32, cx, cy + 50)
  ctx.quadraticCurveTo(cx - 32, cy + 32, cx - 38, cy)
  ctx.quadraticCurveTo(cx - 32, cy - 32, cx, cy - 50)
  ctx.closePath()
}

function drawPorcelain(ctx: CanvasRenderingContext2D, rnd: () => number): void {
  // 纯净通透景德镇白釉底（无暗灰渐变，仅竖向釉光）
  ctx.fillStyle = '#fcfbf7'
  ctx.fillRect(0, 0, 256, 256)
  const glaze = ctx.createLinearGradient(0, 0, 0, 256)
  glaze.addColorStop(0, 'rgba(255,255,255,0.5)')
  glaze.addColorStop(0.5, 'rgba(255,255,255,0)')
  glaze.addColorStop(1, rgba(P.porcCool, 0.16))
  ctx.fillStyle = glaze
  ctx.fillRect(0, 0, 256, 256)
  // 极细冰裂纹（仅中腹，若隐若现）
  ctx.strokeStyle = rgba(P.cobaltWash, 0.08)
  ctx.lineWidth = 0.5
  for (let i = 0; i < 18; i++) {
    let x = rnd() * 256
    let y = 52 + rnd() * 152
    ctx.beginPath()
    ctx.moveTo(x, y)
    for (let k = 0; k < 3; k++) {
      x += (rnd() - 0.5) * 30
      y += (rnd() - 0.5) * 30
      ctx.lineTo(x, y)
    }
    ctx.stroke()
  }
  // 顶部 / 底部回纹 + 尖蕉叶 + 鎏金弦线边框
  borderBand(ctx)
  ctx.save()
  ctx.translate(0, 256)
  ctx.scale(1, -1)
  borderBand(ctx)
  ctx.restore()
  // 高对比深钴蓝缠枝莲：余弦波藤蔓（周期 128，左右边缘值与斜率一致 → 水平 4 拼无缝）
  const vineY = (x: number, sign: number): number => 128 + sign * 24 * Math.cos((TAU * x) / 128)
  for (const [sign, color, w, alpha] of [
    [1, P.cobaltDeep, 2.4, 0.92],
    [-1, P.cobaltMid, 1.5, 0.66],
  ] as const) {
    ctx.strokeStyle = rgba(color, alpha)
    ctx.lineWidth = w
    ctx.beginPath()
    for (let x = 0; x <= 256; x += 4) {
      const y = vineY(x, sign)
      if (x === 0) ctx.moveTo(x, y)
      else ctx.lineTo(x, y)
    }
    ctx.stroke()
    // 藤上尖卷叶（周期 32，边缘对称）
    for (let x = 16; x < 256; x += 32) {
      const y = vineY(x, sign)
      const up = (x / 32) % 2 === 0 ? -1 : 1
      vineLeaf(ctx, x, y, up * 0.9 * sign, 13, rgba(P.cobaltMid, 0.72))
      vineLeaf(ctx, x, y, Math.PI - up * 0.7 * sign, 10, rgba(P.cobaltWash, 0.6))
    }
  }
  // 莲朵骑在波峰 / 波谷（x=0 与 256 用左右对称瓣 → 水平拼缝完全连续）
  lotusBloom(ctx, 128, 152, 15)
  lotusBloom(ctx, 128, 104, 11)
  for (const x of [0, 256]) {
    edgeBloom(ctx, x, 152, 13)
    edgeBloom(ctx, x, 104, 10)
  }
  // 双开光：内绘高对比桂林喀斯特山水云纹
  for (const cx of [64, 192]) {
    ctx.save()
    cartouchePath(ctx, cx)
    ctx.clip()
    ctx.fillStyle = '#fcfbf7'
    ctx.fillRect(cx - 40, 76, 80, 104)
    ctx.fillStyle = rgba(P.porcCool, 0.4)
    ctx.fillRect(cx - 40, 76, 80, 104)
    // 三道喀斯特峰林（挺拔尖峰，对比利落）
    const layers: Array<[number, number, string, number]> = [
      [152, 40, rgba(P.cobaltWash, 0.55), 9],
      [164, 32, rgba(P.cobaltMid, 0.74), 12],
      [178, 24, rgba(P.cobaltDeep, 0.9), 15],
    ]
    for (const [base, hump, fill, step] of layers) {
      ctx.fillStyle = fill
      ctx.beginPath()
      ctx.moveTo(cx - 42, 200)
      ctx.lineTo(cx - 42, base)
      let x = cx - 42
      while (x < cx + 42) {
        const w = step * (0.7 + rnd() * 0.6)
        const h = hump * (0.65 + rnd() * 0.7)
        ctx.bezierCurveTo(x + w * 0.18, base - h, x + w * 0.82, base - h, x + w, base)
        x += w
      }
      ctx.lineTo(cx + 42, 200)
      ctx.closePath()
      ctx.fill()
    }
    // 如意云纹（白底钴蓝描线）
    for (const [ox, oy, s] of [
      [-16, -32, 1],
      [15, -20, 0.8],
    ] as const) {
      ctx.save()
      ctx.translate(cx + ox, 128 + oy)
      ctx.scale(s, s)
      ctx.fillStyle = 'rgba(255,255,255,0.92)'
      ctx.strokeStyle = rgba(P.cobaltMid, 0.8)
      ctx.lineWidth = 1.2
      ctx.beginPath()
      ctx.arc(0, 0, 6, Math.PI, 0)
      ctx.arc(-8, 1, 4, Math.PI, 0)
      ctx.arc(8, 1, 4, Math.PI, 0)
      ctx.moveTo(-12, 1)
      ctx.lineTo(12, 1)
      ctx.closePath()
      ctx.fill()
      ctx.stroke()
      ctx.restore()
    }
    // 山脚雾带
    ctx.fillStyle = 'rgba(255,255,255,0.55)'
    ctx.fillRect(cx - 40, 168, 80, 4)
    ctx.fillRect(cx - 40, 180, 80, 2.5)
    ctx.restore()
    // 开光双描边（深钴蓝外线 + 淡青内线）
    ctx.strokeStyle = rgba(P.cobaltDeep, 0.95)
    ctx.lineWidth = 2.6
    cartouchePath(ctx, cx)
    ctx.stroke()
    ctx.save()
    ctx.translate(cx, 128)
    ctx.scale(0.9, 0.9)
    ctx.translate(-cx, -128)
    ctx.strokeStyle = rgba(P.cobaltWash, 0.75)
    ctx.lineWidth = 1.1
    cartouchePath(ctx, cx)
    ctx.stroke()
    ctx.restore()
  }
}

// ── Q2 孔雀开屏放射翎羽（局部坐标 0..256，右上象限）──────────────────────
// 景德镇青花 × 孔雀湖蓝 × 鎏金国潮色阶：深苏麻离青 / 孔雀湖蓝 / 天青玉釉 / 青花白 / 哑金，
// 彻底去掉红 / 亮橙 / 荧光绿的马戏团彩虹交替。

const QH_DEEP = 0x123c8a
const QH_LAKE = 0x168da8
const QH_CYAN = 0x3ca8b0
const QH_WHITE = 0xf4f1ea
const QH_GOLD = 0xdca846

function drawPeacock(ctx: CanvasRenderingContext2D): void {
  const cx = 128
  const cy = 128
  ctx.fillStyle = hexCss(QH_DEEP)
  ctx.fillRect(0, 0, 256, 256)
  // 通透青花宝石底（天青玉釉中心 → 孔雀湖蓝 → 深苏麻离青收边）
  const bg = ctx.createRadialGradient(cx, cy, 6, cx, cy, 126)
  bg.addColorStop(0, hexCss(QH_CYAN))
  bg.addColorStop(0.42, hexCss(QH_LAKE))
  bg.addColorStop(1, hexCss(QH_DEEP))
  ctx.fillStyle = bg
  ctx.beginPath()
  ctx.arc(cx, cy, 126, 0, TAU)
  ctx.fill()
  // 16 瓣宽舒放射大翎羽 + 宝石羽眼（湖蓝 / 天青 / 深青 / 青花白克制交替）
  const plumes = [QH_LAKE, QH_CYAN, QH_DEEP, QH_WHITE]
  for (let i = 0; i < 16; i++) {
    ctx.save()
    ctx.translate(cx, cy)
    ctx.rotate((i / 16) * TAU)
    ctx.fillStyle = rgba(plumes[i % 4], 0.95)
    ctx.beginPath()
    ctx.moveTo(0, -20)
    ctx.bezierCurveTo(18, -48, 19, -88, 0, -116)
    ctx.bezierCurveTo(-19, -88, -18, -48, 0, -20)
    ctx.closePath()
    ctx.fill()
    ctx.strokeStyle = rgba(QH_GOLD, 0.7)
    ctx.lineWidth = 1.2
    ctx.stroke()
    // 羽丝（细密放射绒光线）
    ctx.strokeStyle = 'rgba(255,255,255,0.28)'
    ctx.lineWidth = 0.7
    for (const f of [0.35, 0.55, 0.75]) {
      const y = -20 - 96 * f
      const w = 17 * Math.sin(Math.PI * f)
      ctx.beginPath()
      ctx.moveTo(0, y + 8)
      ctx.lineTo(w, y)
      ctx.moveTo(0, y + 8)
      ctx.lineTo(-w, y)
      ctx.stroke()
    }
    // 羽眼：鎏金外圈 → 孔雀晴青中环 → 深苏麻离青宝石芯 → 纯白珠光点
    const eyes: Array<[number, number, string]> = [
      [13, 17, hexCss(QH_GOLD)],
      [9.5, 13, hexCss(QH_CYAN)],
      [5.5, 7.5, hexCss(QH_DEEP)],
    ]
    for (const [rx, ry, fill] of eyes) {
      ctx.fillStyle = fill
      ctx.beginPath()
      ctx.ellipse(0, -88, rx, ry, 0, 0, TAU)
      ctx.fill()
    }
    ctx.fillStyle = 'rgba(255,255,255,0.96)'
    ctx.beginPath()
    ctx.arc(-1.6, -91.5, 1.9, 0, TAU)
    ctx.fill()
    ctx.restore()
  }
  // 哑金放射骨线
  ctx.strokeStyle = rgba(QH_GOLD, 0.9)
  ctx.lineWidth = 1.6
  for (let i = 0; i < 16; i++) {
    const a = ((i + 0.5) / 16) * TAU
    ctx.beginPath()
    ctx.moveTo(cx + Math.cos(a) * 18, cy + Math.sin(a) * 18)
    ctx.lineTo(cx + Math.cos(a) * 120, cy + Math.sin(a) * 120)
    ctx.stroke()
  }
  // 中心鎏金莲盘
  ctx.fillStyle = hexCss(QH_GOLD)
  ctx.beginPath()
  ctx.arc(cx, cy, 17, 0, TAU)
  ctx.fill()
  lotusBloom(ctx, cx, cy, 13)
  // 外缘哑金波浪蕾丝（高贵克制）+ 青花明珠点阵
  ctx.strokeStyle = rgba(QH_GOLD, 1)
  ctx.lineWidth = 2.4
  for (let k = 0; k < 24; k++) {
    const a = (k / 24) * TAU
    ctx.beginPath()
    ctx.arc(cx + Math.cos(a) * 118, cy + Math.sin(a) * 118, 8, a - Math.PI / 2, a + Math.PI / 2)
    ctx.stroke()
  }
  ctx.strokeStyle = rgba(QH_GOLD, 0.85)
  ctx.lineWidth = 1
  ctx.beginPath()
  ctx.arc(cx, cy, 110, 0, TAU)
  ctx.stroke()
  for (let k = 0; k < 24; k++) {
    const a = ((k + 0.5) / 24) * TAU
    const px = cx + Math.cos(a) * 104
    const py = cy + Math.sin(a) * 104
    ctx.fillStyle = hexCss(QH_WHITE)
    ctx.beginPath()
    ctx.arc(px, py, 2.8, 0, TAU)
    ctx.fill()
    ctx.strokeStyle = rgba(QH_GOLD, 0.95)
    ctx.lineWidth = 1
    ctx.stroke()
    ctx.fillStyle = 'rgba(255,255,255,0.95)'
    ctx.beginPath()
    ctx.arc(px - 0.8, py - 0.8, 0.9, 0, TAU)
    ctx.fill()
  }
}

// ── Q3 糖果贝壳椅白色卷草蝶纹（局部坐标 0..256，左下象限）────────────────
// 底色 porcWhite（线性亮度 ≈ 0.88），花纹纯白（1.0）：
// 片元用亮度阈值分出 55% 瓷白卷草线；鎏金护边用 r-b 色差识别，均不被糖果色染暗。

function pearlSheen(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, a: number): void {
  const g = ctx.createRadialGradient(cx, cy, 2, cx, cy, r)
  g.addColorStop(0, `rgba(255,255,255,${a})`)
  g.addColorStop(1, 'rgba(255,255,255,0)')
  ctx.fillStyle = g
  ctx.beginPath()
  ctx.arc(cx, cy, r, 0, TAU)
  ctx.fill()
}

function whiteScroll(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, dir: number): void {
  const path = (): void => {
    ctx.beginPath()
    for (let i = 0; i <= 36; i++) {
      const t = i / 36
      const a = dir * t * Math.PI * 2.2
      const rr = r * (1 - t * 0.8)
      const x = cx + Math.cos(a) * rr
      const y = cy + Math.sin(a) * rr
      if (i === 0) ctx.moveTo(x, y)
      else ctx.lineTo(x, y)
    }
  }
  ctx.strokeStyle = rgba(P.cobaltWash, 0.2)
  ctx.lineWidth = 3.6
  path()
  ctx.stroke()
  ctx.strokeStyle = 'rgba(255,255,255,0.98)'
  ctx.lineWidth = 2.4
  path()
  ctx.stroke()
}

function drawChair(ctx: CanvasRenderingContext2D): void {
  ctx.fillStyle = hexCss(P.porcWhite)
  ctx.fillRect(0, 0, 256, 256)
  // ── 顶部 0-DC 书法匾额带（本地 y 2..50 共 48px 高，仅画亭匾额平面采样，48 把吊椅绝不串入）──
  // 明亮温润宣白金底：背光不发黑，钴蓝大字高对比
  ctx.fillStyle = '#fcf5e3'
  ctx.fillRect(6, 2, 244, 48)
  const sheen = ctx.createLinearGradient(0, 2, 0, 50)
  sheen.addColorStop(0, 'rgba(255,255,255,0.55)')
  sheen.addColorStop(0.55, 'rgba(255,252,240,0)')
  sheen.addColorStop(1, 'rgba(196,164,110,0.2)')
  ctx.fillStyle = sheen
  ctx.fillRect(6, 2, 244, 48)
  // 朱红鎏金双线边框（外鎏金 + 内朱红）
  ctx.strokeStyle = hexCss(P.goldBright)
  ctx.lineWidth = 2
  ctx.strokeRect(8, 4, 240, 44)
  ctx.strokeStyle = hexCss(P.vermilion)
  ctx.lineWidth = 1.6
  ctx.strokeRect(11.5, 7.5, 233, 37)
  // 4 枚特大粗体苏麻离青宋体字「云端留影」：字距舒展居中，绝不糊成一片
  ctx.fillStyle = hexCss(P.cobaltDeep)
  ctx.font = 'bold 34px "Songti SC", "STSong", "SimSun", serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  const plaqueChars = '云端留影'
  for (let i = 0; i < 4; i++) ctx.fillText(plaqueChars[i], 128 + (i - 1.5) * 52, 27)
  // 两侧小朱砂印点（鎏金细环衬底）
  for (const gx of [24, 232]) {
    ctx.fillStyle = hexCss(P.vermilion)
    ctx.beginPath()
    ctx.arc(gx, 26, 4.2, 0, TAU)
    ctx.fill()
    ctx.strokeStyle = rgba(P.gold, 0.9)
    ctx.lineWidth = 1
    ctx.beginPath()
    ctx.arc(gx, 26, 5.6, 0, TAU)
    ctx.stroke()
    ctx.fillStyle = 'rgba(255,240,225,0.9)'
    ctx.fillRect(gx - 1.2, 24.8, 2.4, 2.4)
  }
  // ── 椅身卷草蝶纹（只画在 y 56..232，与 ATLAS_UV.chair v1=0.39 对齐，零串色）──
  ctx.save()
  ctx.beginPath()
  ctx.rect(0, 56, 256, 176)
  ctx.clip()
  ctx.translate(0, 22)
  // 半透明珠光高光
  pearlSheen(ctx, 62, 72, 88, 0.32)
  pearlSheen(ctx, 204, 130, 104, 0.26)
  pearlSheen(ctx, 128, 208, 78, 0.2)
  // 四角巴洛克 / 国风卷草
  whiteScroll(ctx, 44, 72, 24, 1)
  whiteScroll(ctx, 212, 72, 24, -1)
  whiteScroll(ctx, 44, 196, 24, -1)
  whiteScroll(ctx, 212, 196, 24, 1)
  whiteScroll(ctx, 128, 178, 20, 1)
  // 中央蝴蝶（白描 + 淡青影线）
  const wings = (): void => {
    ctx.beginPath()
    ctx.moveTo(128, 100)
    ctx.bezierCurveTo(98, 62, 62, 70, 70, 96)
    ctx.bezierCurveTo(76, 114, 106, 114, 128, 104)
    ctx.moveTo(128, 100)
    ctx.bezierCurveTo(158, 62, 194, 70, 186, 96)
    ctx.bezierCurveTo(180, 114, 150, 114, 128, 104)
    ctx.moveTo(128, 106)
    ctx.bezierCurveTo(104, 118, 92, 140, 110, 146)
    ctx.bezierCurveTo(122, 150, 128, 132, 128, 116)
    ctx.moveTo(128, 106)
    ctx.bezierCurveTo(152, 118, 164, 140, 146, 146)
    ctx.bezierCurveTo(134, 150, 128, 132, 128, 116)
  }
  ctx.strokeStyle = rgba(P.cobaltWash, 0.22)
  ctx.lineWidth = 4
  wings()
  ctx.stroke()
  ctx.strokeStyle = 'rgba(255,255,255,0.98)'
  ctx.lineWidth = 2.6
  wings()
  ctx.stroke()
  ctx.fillStyle = 'rgba(255,255,255,0.98)'
  ctx.beginPath()
  ctx.ellipse(128, 112, 3.4, 14, 0, 0, TAU)
  ctx.fill()
  ctx.strokeStyle = 'rgba(255,255,255,0.95)'
  ctx.lineWidth = 1.6
  ctx.beginPath()
  ctx.moveTo(126, 99)
  ctx.quadraticCurveTo(116, 84, 110, 82)
  ctx.moveTo(130, 99)
  ctx.quadraticCurveTo(140, 84, 146, 82)
  ctx.stroke()
  ctx.restore()
  // 底部鎏金滚边（亮金三段渐变，r-b 色差全程可被椅带着色器识别）
  const trim = ctx.createLinearGradient(0, 232, 0, 252)
  trim.addColorStop(0, hexCss(P.goldBright))
  trim.addColorStop(0.5, hexCss(P.gold))
  trim.addColorStop(1, '#c08c3a')
  ctx.fillStyle = trim
  ctx.fillRect(0, 232, 256, 20)
  ctx.strokeStyle = rgba(0x8a6a2a, 0.85)
  ctx.lineWidth = 1.2
  ctx.beginPath()
  ctx.moveTo(0, 232)
  ctx.lineTo(256, 232)
  ctx.stroke()
  ctx.fillStyle = rgba(P.porcWhite, 0.85)
  for (let x = 8; x < 256; x += 16) {
    ctx.beginPath()
    ctx.arc(x, 241, 2, 0, TAU)
    ctx.fill()
  }
}

// ── Q4 青花八宝罗盘同心圆地毯（局部坐标 0..256，右下象限）────────────────

function drawCompass(ctx: CanvasRenderingContext2D, rnd: () => number): void {
  const cx = 128
  const cy = 128
  ctx.fillStyle = hexCss(P.stone)
  ctx.fillRect(0, 0, 256, 256)
  ctx.fillStyle = hexCss(P.stoneWarm)
  ctx.beginPath()
  ctx.arc(cx, cy, 124, 0, TAU)
  ctx.fill()
  // 防滑微纹理
  ctx.fillStyle = rgba(0x8f887a, 0.2)
  for (let i = 0; i < 480; i++) {
    const a = rnd() * TAU
    const r = Math.sqrt(rnd()) * 121
    ctx.fillRect(cx + Math.cos(a) * r, cy + Math.sin(a) * r, 0.9, 0.9)
  }
  // 细腻径向拼石纹（24 道石缝 + 两道环缝）
  ctx.strokeStyle = rgba(0x8f887a, 0.3)
  ctx.lineWidth = 0.8
  for (let k = 0; k < 24; k++) {
    const a = (k / 24) * TAU + 0.13
    ctx.beginPath()
    ctx.moveTo(cx + Math.cos(a) * 49, cy + Math.sin(a) * 49)
    ctx.lineTo(cx + Math.cos(a) * 119, cy + Math.sin(a) * 119)
    ctx.stroke()
  }
  ctx.strokeStyle = rgba(0x8f887a, 0.22)
  for (const rr of [82, 105]) {
    ctx.beginPath()
    ctx.arc(cx, cy, rr, 0, TAU)
    ctx.stroke()
  }
  const ring = (r: number, w: number, color: string): void => {
    ctx.strokeStyle = color
    ctx.lineWidth = w
    ctx.beginPath()
    ctx.arc(cx, cy, r, 0, TAU)
    ctx.stroke()
  }
  // 外圈鎏金回纹收边
  ring(120, 5, hexCss(P.gold))
  ctx.strokeStyle = rgba(P.cobaltDeep, 0.85)
  ctx.lineWidth = 1.6
  for (let k = 0; k < 48; k++) {
    const a = (k / 48) * TAU
    ctx.beginPath()
    ctx.moveTo(cx + Math.cos(a) * 117, cy + Math.sin(a) * 117)
    ctx.lineTo(cx + Math.cos(a) * 123, cy + Math.sin(a) * 123)
    ctx.stroke()
  }
  // 钴蓝如意云纹环带
  ctx.fillStyle = hexCss(P.cobaltDeep)
  ctx.beginPath()
  ctx.arc(cx, cy, 115, 0, TAU)
  ctx.arc(cx, cy, 95, 0, TAU, true)
  ctx.fill()
  ctx.strokeStyle = rgba(P.porcWhite, 0.92)
  ctx.lineWidth = 1.8
  for (let k = 0; k < 12; k++) {
    const a = (k / 12) * TAU
    ctx.save()
    ctx.translate(cx + Math.cos(a) * 105, cy + Math.sin(a) * 105)
    ctx.rotate(a + Math.PI / 2)
    ctx.beginPath()
    ctx.arc(0, 0, 6, Math.PI, 0)
    ctx.arc(-8, 1, 4, Math.PI, 0)
    ctx.arc(8, 1, 4, Math.PI, 0)
    ctx.moveTo(-12, 1)
    ctx.lineTo(12, 1)
    ctx.stroke()
    ctx.restore()
  }
  // 瓷白_wave_钴蓝卷草环带
  ctx.fillStyle = hexCss(P.porcWhite)
  ctx.beginPath()
  ctx.arc(cx, cy, 94, 0, TAU)
  ctx.arc(cx, cy, 71, 0, TAU, true)
  ctx.fill()
  ctx.strokeStyle = rgba(P.cobaltMid, 0.85)
  ctx.lineWidth = 2
  for (let k = 0; k < 20; k++) {
    const a = (k / 20) * TAU
    ctx.beginPath()
    ctx.arc(cx + Math.cos(a) * 82, cy + Math.sin(a) * 82, 7, a + Math.PI * 0.6, a + Math.PI * 1.9)
    ctx.stroke()
  }
  // 青石 / 钴蓝点珠环带：八宝线描（钱 / 方胜 / 书卷 / 犀角）与明珠相间
  ctx.fillStyle = rgba(P.cobaltWash, 0.55)
  ctx.beginPath()
  ctx.arc(cx, cy, 70, 0, TAU)
  ctx.arc(cx, cy, 48, 0, TAU, true)
  ctx.fill()
  for (let k = 0; k < 16; k++) {
    const a = (k / 16) * TAU
    const px = cx + Math.cos(a) * 59
    const py = cy + Math.sin(a) * 59
    if (k % 2 === 0) {
      ctx.fillStyle = rgba(P.porcWhite, 0.95)
      ctx.beginPath()
      ctx.arc(px, py, 3, 0, TAU)
      ctx.fill()
    } else {
      ctx.save()
      ctx.translate(px, py)
      ctx.rotate(a + Math.PI / 2)
      ctx.strokeStyle = rgba(P.porcWhite, 0.95)
      ctx.lineWidth = 1.3
      ctx.beginPath()
      switch ((k >> 1) % 4) {
        case 0: // 古钱
          ctx.arc(0, 0, 4.2, 0, TAU)
          ctx.moveTo(-1.6, -1.6)
          ctx.rect(-1.6, -1.6, 3.2, 3.2)
          break
        case 1: // 方胜
          ctx.moveTo(0, -4.5)
          ctx.lineTo(3.4, 0)
          ctx.lineTo(0, 4.5)
          ctx.lineTo(-3.4, 0)
          ctx.closePath()
          break
        case 2: // 书卷
          ctx.rect(-4, -2.4, 8, 4.8)
          ctx.moveTo(-1.4, -2.4)
          ctx.lineTo(-1.4, 2.4)
          ctx.moveTo(1.4, -2.4)
          ctx.lineTo(1.4, 2.4)
          break
        default: // 犀角
          ctx.moveTo(-3.4, 3.2)
          ctx.quadraticCurveTo(-1, -4.6, 3.6, -3.4)
          ctx.quadraticCurveTo(0.4, -0.4, 1.4, 3.2)
          ctx.closePath()
          break
      }
      ctx.stroke()
      ctx.restore()
    }
  }
  // 中心青花莲花盘：小莲心 + 双莲瓣环 + 二十四向罗盘刻线 + 双细鎏金圈（r22..47 层次丰满）
  ctx.fillStyle = hexCss(P.porcWhite)
  ctx.beginPath()
  ctx.arc(cx, cy, 47, 0, TAU)
  ctx.fill()
  lotusBloom(ctx, cx, cy, 16)
  // 双细鎏金圈（内对）
  ring(21, 0.9, rgba(P.gold, 0.9))
  ring(23.5, 0.7, rgba(P.goldBright, 0.9))
  // 青花双莲瓣环：12 外瓣（钴蓝）+ 12 错位内瓣（淡青）
  for (let k = 0; k < 12; k++) {
    const a = (k / 12) * TAU
    ctx.save()
    ctx.translate(cx + Math.cos(a) * 31, cy + Math.sin(a) * 31)
    ctx.rotate(a + Math.PI / 2)
    ctx.fillStyle = rgba(P.cobaltMid, 0.72)
    ctx.beginPath()
    ctx.ellipse(0, 0, 4.2, 8.5, 0, 0, TAU)
    ctx.fill()
    ctx.strokeStyle = rgba(P.porcWhite, 0.85)
    ctx.lineWidth = 0.7
    ctx.beginPath()
    ctx.moveTo(0, -6.5)
    ctx.lineTo(0, 6.5)
    ctx.stroke()
    ctx.restore()
    const a2 = ((k + 0.5) / 12) * TAU
    ctx.save()
    ctx.translate(cx + Math.cos(a2) * 27, cy + Math.sin(a2) * 27)
    ctx.rotate(a2 + Math.PI / 2)
    ctx.fillStyle = rgba(P.cobaltWash, 0.6)
    ctx.beginPath()
    ctx.ellipse(0, 0, 3, 6, 0, 0, TAU)
    ctx.fill()
    ctx.restore()
  }
  // 二十四向罗盘放射刻线（长短相间，收在鎏金圈外缘）
  ctx.strokeStyle = rgba(P.cobaltDeep, 0.8)
  ctx.lineWidth = 0.8
  for (let k = 0; k < 24; k++) {
    const a = (k / 24) * TAU
    const r0 = k % 2 === 0 ? 40.5 : 43
    ctx.beginPath()
    ctx.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0)
    ctx.lineTo(cx + Math.cos(a) * 46, cy + Math.sin(a) * 46)
    ctx.stroke()
  }
  ring(47, 2, hexCss(P.gold))
  ring(94, 1.6, rgba(P.cobaltDeep, 0.8))
  ring(70, 1.6, rgba(P.cobaltDeep, 0.8))
  ring(115, 1.6, rgba(P.goldBright, 0.9))
  ring(124, 1.2, rgba(P.goldBright, 0.8))
  ring(49.5, 0.8, rgba(P.gold, 0.6))
  // 小如意云头环（白卷草带内缘 r74，与外圈大云纹呼应）
  ctx.strokeStyle = rgba(P.cobaltMid, 0.8)
  ctx.lineWidth = 1.5
  for (let k = 0; k < 12; k++) {
    const a = ((k + 0.5) / 12) * TAU
    ctx.save()
    ctx.translate(cx + Math.cos(a) * 74, cy + Math.sin(a) * 74)
    ctx.rotate(a + Math.PI / 2)
    ctx.scale(0.55, 0.55)
    ctx.beginPath()
    ctx.arc(0, 0, 6, Math.PI, 0)
    ctx.arc(-8, 1, 4, Math.PI, 0)
    ctx.arc(8, 1, 4, Math.PI, 0)
    ctx.moveTo(-12, 1)
    ctx.lineTo(12, 1)
    ctx.stroke()
    ctx.restore()
  }
}

// ── 图集构建 ────────────────────────────────────────────────────────────

function createAtlasTexture(mobile: boolean): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null
  const size = mobile ? 256 : 512
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  ctx.scale(size / 512, size / 512)
  const rnd = mulberry32(0x51a7c0)
  // Canvas Y=0 顶部 → UV v=1（flipY 默认 true）：Q1/Q2 画在上半，Q3/Q4 画在下半
  ctx.save()
  drawPorcelain(ctx, rnd)
  ctx.restore()
  ctx.save()
  ctx.translate(256, 0)
  drawPeacock(ctx)
  ctx.restore()
  ctx.save()
  ctx.translate(0, 256)
  drawChair(ctx)
  ctx.restore()
  ctx.save()
  ctx.translate(256, 256)
  drawCompass(ctx, rnd)
  ctx.restore()
  const tex = new THREE.CanvasTexture(canvas)
  tex.name = 'mld-china-swing-atlas'
  tex.colorSpace = THREE.SRGBColorSpace
  tex.anisotropy = 4
  tex.minFilter = THREE.LinearMipmapLinearFilter
  tex.magFilter = THREE.LinearFilter
  tex.generateMipmaps = true
  tex.wrapS = THREE.ClampToEdgeWrapping
  tex.wrapT = THREE.ClampToEdgeWrapping
  tex.needsUpdate = true
  return tex
}

// ── 定制釉面高光材质工厂 ────────────────────────────────────────────────

export interface SwingAtlasMaterials {
  texture: THREE.CanvasTexture | null
  crownMat: THREE.MeshStandardMaterial
  chairMat: THREE.MeshStandardMaterial
  columnMat: THREE.MeshStandardMaterial
  update(t: number, night: number): void
  dispose(): void
}

interface SwingPatch {
  /** 追加在顶点 color_vertex 之后（instanceColor 分流等）。 */
  vertexColor?: string
  /** 替换片元 color_fragment（留空 = 保留内建）。 */
  colorFragment?: string
  /** 追加在片元 metalnessmap_fragment 之后（roughnessFactor / metalnessFactor 已就绪）。 */
  surface?: string
  /** 追加在片元 emissivemap_fragment 之后（normal / vViewPosition / totalEmissiveRadiance 已就绪）。 */
  emissive: string
}

export function createSwingAtlasMaterials(mobile: boolean): SwingAtlasMaterials {
  const texture = createAtlasTexture(mobile)

  const uSwingTime = {value: 0}
  const uSwingNight = {value: 0}
  // ColorManagement 默认开启：new Color(hex) 已转线性工作空间，直接进光照计算
  const colorUniforms = {
    uSwingPorc: {value: new THREE.Color(P.porcWhite)},
    uSwingSilver: {value: new THREE.Color(P.silverChain)},
    uSwingGold: {value: new THREE.Color(P.goldBright)},
    // 吊椅压杠专用温暖赤金（消除柠檬黄塑料感；华盖 / 塔柱仍用亮鎏金）
    uSwingGoldWarm: {value: new THREE.Color(0xe8963c)},
    uSwingLamp: {value: new THREE.Color(P.lampWarm)},
  }

  const patch = (mat: THREE.MeshStandardMaterial, key: string, cfg: SwingPatch): void => {
    const host = mat.onBeforeCompile.bind(mat)
    mat.onBeforeCompile = (shader, renderer): void => {
      host(shader, renderer)
      Object.assign(shader.uniforms, CAM_CLEAR, colorUniforms, {uSwingTime, uSwingNight})
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          () => `#include <common>
attribute float aPart;
attribute float aPhase;
uniform vec3 uSwingPorc;
uniform vec3 uSwingSilver;
uniform vec3 uSwingGold;
uniform vec3 uSwingGoldWarm;
uniform vec3 uSwingLamp;
varying float vSwingPart;
varying float vSwingPhase;
varying float vSwingY;
varying vec3 vSwingWN;
varying vec3 vMldCW;`,
        )
        .replace(
          '#include <color_vertex>',
          () => `#include <color_vertex>
vSwingPart = aPart;
vSwingPhase = aPhase;
${cfg.vertexColor ?? ''}`,
        )
        .replace(
          '#include <project_vertex>',
          () => `#include <project_vertex>
vSwingY = transformed.y;
{ vec3 swingWN = objectNormal;
#ifdef USE_INSTANCING
swingWN = mat3( instanceMatrix ) * swingWN;
#endif
vSwingWN = normalize( mat3( modelMatrix ) * swingWN ); }
{ vec4 mldCw = vec4( transformed, 1.0 );
#ifdef USE_INSTANCING
mldCw = instanceMatrix * mldCw;
#endif
vMldCW = ( modelMatrix * mldCw ).xyz; }`,
        )
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          () => `#include <common>
uniform float uSwingTime;
uniform float uSwingNight;
uniform vec3 uSwingPorc;
uniform vec3 uSwingSilver;
uniform vec3 uSwingGold;
uniform vec3 uSwingGoldWarm;
uniform vec3 uSwingLamp;
varying float vSwingPart;
varying float vSwingPhase;
varying float vSwingY;
varying vec3 vSwingWN;
varying vec3 vMldCW;
${CAM_CLEAR_GLSL}`,
        )
        .replace(
          '#include <clipping_planes_fragment>',
          () => `#include <clipping_planes_fragment>
if ( mldClearCut( vMldCW ) ) discard;`,
        )
      if (cfg.colorFragment) {
        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <color_fragment>',
          () => cfg.colorFragment as string,
        )
      }
      if (cfg.surface) {
        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <metalnessmap_fragment>',
          () => `#include <metalnessmap_fragment>\n${cfg.surface as string}`,
        )
      }
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <emissivemap_fragment>',
        () => `#include <emissivemap_fragment>\n${cfg.emissive}`,
      )
    }
    mat.customProgramCacheKey = () => `mld-swing-atlas|${key}|v2`
  }

  // ── columnMat：青花宝瓶塔柱 + 莲花罗盘台面（解析天光清漆釉面，无 envMap 也通透绝不发黑）──
  const columnMat = new THREE.MeshStandardMaterial({
    name: 'mld-china-swing-column-atlas',
    map: texture,
    vertexColors: true,
    roughness: 0.28,
    metalness: 0.06,
  })
  patch(columnMat, 'column', {
    // 景德镇高光青花清漆釉面：日景通透漫反射补光 + 锐利清漆高光（雪白莹润、蓝纹如墨）；
    // 夜景乘法透瓷宫灯发光（白釉透暖琥珀、钴蓝纹保持深邃宝石蓝，绝不平铺洗白）
    emissive: `
vec3 swingV = normalize( vViewPosition );
vec3 swingR = reflect( -swingV, normal );
float swingFres = pow( 1.0 - clamp( dot( normal, swingV ), 0.0, 1.0 ), 2.6 );
float swingSkyK = smoothstep( -0.2, 0.75, swingR.y );
vec3 swingEnv = mix( vec3( 0.88, 0.84, 0.76 ), vec3( 0.96, 0.98, 1.0 ), swingSkyK );
float swingSunSpec = pow( clamp( dot( swingR, normalize( vec3( 0.35, 0.82, 0.45 ) ) ), 0.0, 1.0 ), 44.0 );
float swingDayK = 1.0 - 0.55 * uSwingNight;
totalEmissiveRadiance += diffuseColor.rgb * 0.28 * swingDayK;
totalEmissiveRadiance += swingEnv * swingFres * 0.22 * swingDayK + uSwingPorc * swingSunSpec * 0.48 * swingDayK;
float swingWash = 1.0 - smoothstep( 0.0, 7.0, vSwingY );
float swingLum = dot( diffuseColor.rgb, vec3( 0.299, 0.587, 0.114 ) );
vec3 swingTint = mix( vec3( 0.36, 0.56, 1.05 ), vec3( 1.28, 1.02, 0.66 ), smoothstep( 0.16, 0.72, swingLum ) );
totalEmissiveRadiance += diffuseColor.rgb * swingTint * ( 0.24 + 0.48 * swingWash ) * uSwingNight;
float swingPlaqueM = step( 2.5, vSwingPart );
totalEmissiveRadiance += diffuseColor.rgb * swingPlaqueM * ( 0.48 * swingDayK + 0.85 * uSwingNight );`,
  })

  // ── crownMat：孔雀开屏华盖（aPart 0 釉彩 / 1 鎏金 / 2 串灯珠）──
  const crownMat = new THREE.MeshStandardMaterial({
    name: 'mld-china-swing-crown-atlas',
    map: texture,
    vertexColors: true,
    roughness: 0.34,
    metalness: 0.08,
    side: THREE.DoubleSide,
  })
  patch(crownMat, 'crown', {
    // 无 scene.environment：metalness 上限压至 0.28 避免金属发黑，光泽由解析反射补足
    surface: `
float swingGoldM = step( 0.5, vSwingPart ) * ( 1.0 - step( 1.5, vSwingPart ) );
float swingBeadM = step( 1.5, vSwingPart );
roughnessFactor = mix( roughnessFactor, 0.22, swingGoldM );
metalnessFactor = mix( metalnessFactor, 0.28, swingGoldM );
roughnessFactor = mix( roughnessFactor, 0.32, swingBeadM );`,
    emissive: `
vec3 swingV = normalize( vViewPosition );
vec3 swingR = reflect( -swingV, normal );
float swingFres = pow( 1.0 - clamp( dot( normal, swingV ), 0.0, 1.0 ), 2.8 );
float swingSpec = pow( clamp( dot( swingR, normalize( vec3( 0.35, 0.82, 0.45 ) ) ), 0.0, 1.0 ), 24.0 );
float swingDayK = 1.0 - 0.5 * uSwingNight;
float swingDownK = clamp( -vSwingWN.y, 0.0, 1.0 );
float swingGlazeM = 1.0 - swingGoldM - swingBeadM;
totalEmissiveRadiance += diffuseColor.rgb * ( 0.34 + 0.30 * swingDownK ) * swingGlazeM * swingDayK;
totalEmissiveRadiance += diffuseColor.rgb * vec3( 1.06, 0.96, 0.80 ) * ( 0.36 + 0.28 * swingDownK ) * swingGlazeM * uSwingNight;
totalEmissiveRadiance += uSwingPorc * swingFres * 0.14 * ( 1.0 - swingBeadM ) * swingDayK;
totalEmissiveRadiance += uSwingGold * swingGoldM * ( 0.26 + 0.44 * swingSpec + 0.24 * swingFres );
float swingWave = 0.5 + 0.5 * sin( 6.2831853 * ( vSwingPhase - uSwingTime * 0.30 ) );
float swingChase = mix( 0.55, 1.85, swingWave * swingWave );
totalEmissiveRadiance += uSwingLamp * swingBeadM * mix( 0.30, swingChase * 1.35, uSwingNight );`,
  })

  // ── chairMat：48 把糖果贝壳吊椅（InstancedMesh，instanceColor 只染壳体）──
  const chairMat = new THREE.MeshStandardMaterial({
    name: 'mld-china-swing-chairs-atlas',
    map: texture,
    vertexColors: true,
    roughness: 0.24,
    metalness: 0.08,
    side: THREE.DoubleSide,
  })
  patch(chairMat, 'chair', {
    // 顶点分流：壳体吃 instanceColor；银链 / 鎏金 / 星灯强制固有色，杜绝彩色塑料管
    vertexColor: `
#if defined( USE_INSTANCING_COLOR )
{
  vec3 swingBase = vec3( 1.0 );
  #ifdef USE_COLOR
  swingBase = color;
  #endif
  if ( aPart < 0.5 ) {
    swingBase *= instanceColor;
  } else if ( aPart < 1.5 ) {
    swingBase *= uSwingSilver;
  } else if ( aPart < 2.5 ) {
    swingBase *= uSwingGoldWarm;
  } else {
    swingBase *= uSwingLamp;
  }
  vColor.rgb = swingBase;
}
#endif`,
    // 壳体：Q3 亮度阈值分出纯白卷草线混 55% 瓷白（不被糖果色染暗）；
    // r-b 色差识别鎏金护边；非壳体完全无视贴图保持金属固有色
    colorFragment: `
#if defined( USE_COLOR_ALPHA )
  diffuseColor *= vColor;
#elif defined( USE_COLOR )
{
  vec3 swingTex = diffuseColor.rgb;
  float swingLum = dot( swingTex, vec3( 0.299, 0.587, 0.114 ) );
  float swingLine = smoothstep( 0.97, 0.995, swingLum );
  float swingGoldM = smoothstep( 0.10, 0.24, swingTex.r - swingTex.b ) * smoothstep( 0.40, 0.70, swingTex.r );
  vec3 swingShell = mix( vColor, mix( vColor, uSwingPorc, 0.55 ), swingLine );
  swingShell = mix( swingShell, uSwingGoldWarm * ( 0.55 + 0.45 * swingLum ), swingGoldM );
  float swingShellM = 1.0 - step( 0.5, vSwingPart );
  diffuseColor.rgb = mix( vColor, swingShell, swingShellM );
}
#endif`,
    // 无 scene.environment：银链与鎏金压低 metalness、靠解析镜面高光呈现璀璨银白/赤金质感
    surface: `
float swingChainM = step( 0.5, vSwingPart ) * ( 1.0 - step( 1.5, vSwingPart ) );
float swingGoldM = step( 1.5, vSwingPart ) * ( 1.0 - step( 2.5, vSwingPart ) );
float swingStarM = step( 2.5, vSwingPart );
roughnessFactor = mix( roughnessFactor, 0.24, swingChainM );
metalnessFactor = mix( metalnessFactor, 0.26, swingChainM );
roughnessFactor = mix( roughnessFactor, 0.22, swingGoldM );
metalnessFactor = mix( metalnessFactor, 0.30, swingGoldM );`,
    emissive: `
vec3 swingV = normalize( vViewPosition );
vec3 swingR = reflect( -swingV, normal );
float swingFres = pow( 1.0 - clamp( dot( normal, swingV ), 0.0, 1.0 ), 2.7 );
float swingSpec = pow( clamp( dot( swingR, normalize( vec3( 0.35, 0.82, 0.45 ) ) ), 0.0, 1.0 ), 26.0 );
float swingShellM = 1.0 - step( 0.5, vSwingPart );
float swingDayK = 1.0 - 0.45 * uSwingNight;
totalEmissiveRadiance += uSwingPorc * ( swingFres * 0.20 + swingSpec * 0.26 ) * swingShellM * swingDayK;
totalEmissiveRadiance += uSwingSilver * swingChainM * ( 0.16 + 0.35 * swingSpec + 0.22 * swingFres );
totalEmissiveRadiance += uSwingGoldWarm * swingGoldM * ( 0.26 + 0.46 * swingSpec + 0.24 * swingFres );
float swingBreath = 0.72 + 0.28 * sin( uSwingTime * 1.3 + vSwingPhase * 6.2831853 );
totalEmissiveRadiance += uSwingLamp * swingStarM * ( 0.08 + uSwingNight * 1.6 * swingBreath );`,
  })

  return {
    texture,
    crownMat,
    chairMat,
    columnMat,
    update(t: number, night: number): void {
      uSwingTime.value = t
      uSwingNight.value = Math.min(1, Math.max(0, night))
    },
    dispose(): void {
      texture?.dispose()
      crownMat.dispose()
      chairMat.dispose()
      columnMat.dispose()
    },
  }
}
