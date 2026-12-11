/**
 * 笑满天旅游专线大巴（12 m 旅游客车）：珍珠白车身 + 青玉绿裙边 + 朱砂/赭金飘带，侧身「桂林 ⇄ 笑满天 MERRYLAND」，
 * 透光车窗与暖光车厢，车头点阵路牌，入夜点亮前大灯 / 示廓灯 / 尾灯与地面光池；外摆移门、滚动车轮。
 *
 * 大巴局部系：原点在车身中心正下方地面，车头朝 −z，+x 为右侧（车门侧），长 12、宽 2.55、高约 3.4。
 * 约 12 次 draw call、≈ 6k 三角形；主城站台与园区返程站共用。
 */
import * as THREE from 'three'
import { MLD_LINE } from './contract.ts'
import { Bucket, GlowSet, Kit, canvasTexture, disposeTree, glowMaterial, neonMaterial, solidMaterial, textureBytes, washMaterial, SANS, SERIF, type DisposeCounts, type LitMaterial } from './kit.ts'
import { LedPanel, fitText, spacedText } from './led.ts'

export const BUS = {
  length: 12,
  width: 2.55,
  height: 3.4,
  wheelR: 0.52,
  frontAxle: -3.75,
  rearAxle: 3.4,
  /** 右侧车门开口（z 范围）。 */
  door: { z0: -5.6, z1: -4.55 },
} as const

const HW = BUS.width / 2

/**
 * 车厢（大巴局部）：地板面 1.0 m、顶棚底 2.8 m，1.7 m 的人能站直、坐下不顶棚；
 * 车门井三级踏步（由外到内）面高 steps、内沿 x = stepEdge[i + 1]；坐垫面 seatTop。上下车编排（boarding.ts）按它走位。
 */
export const BUS_CABIN = {
  floor: 1.0,
  steps: [0.3, 0.55, 0.78],
  stepEdge: [HW - 0.04, 0.92, 0.74, 0.55],
  seatTop: 1.5,
  ceil: 2.8,
} as const

/** 车门正前方的站立点（大巴局部）。 */
export function busDoorLocal(out = 0.65): { x: number; z: number } {
  return { x: HW + out, z: (BUS.door.z0 + BUS.door.z1) / 2 }
}

// sRGB 调色（山水印：珍珠白、青玉、朱砂、赭金、墨）。
const PEARL = 0xf3efe5
const PEARL_SH = 0xe2ddd0
const JADE = 0x1f5e50
const JADE_DK = 0x173f37
const VERM = 0xc4472f
const OCHRE = 0xd8a24a
const TRIM = 0x1d2426
const TRIM_DK = 0x0f1314
const RUBBER = 0x151718
const RIM = 0xb9bdbc
const FLOOR = 0x7d6248
const CEIL = 0xefe8da
const SEAT = 0x2c6a5b
const SEAT_HEAD = 0xf2ede2
const HEAD = 0xfff4e2
const DRL = 0xe6f2ff
const AMBER = 0xffa126
const RED = 0xff2a1c

export interface BusModel {
  readonly group: THREE.Group
  /** 0 关 → 1 全开。 */
  setDoor(t: number): void
  /** 车轮转角（弧度，沿行进方向累加）。 */
  setWheelSpin(angle: number): void
  setLights(night: number, braking: boolean): void
  /** 0 → 1：远端淡入淡出。 */
  setFade(alpha: number): void
  /** 光晕点屏幕尺度（随画布与视场）。 */
  setGlowScale(scale: number): void
  readonly textureBytes: number
  dispose(): DisposeCounts
}

function slab(k: Kit, c: number, x0: number, x1: number, y0: number, y1: number, z0: number, z1: number): void {
  k.box(c, x1 - x0, y1 - y0, z1 - z0, (x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2)
}

function swooshShape(sign: 1 | -1, zStart: number): THREE.Shape {
  // 平面坐标 (u, v) = (sign · z, y)：右侧 ry = +π/2 时局部 +x → 世界 −z，故右侧 sign = −1。
  const P = (z: number, y: number) => new THREE.Vector2(sign * z, y)
  const s = new THREE.Shape()
  const a = P(zStart, 1.37)
  s.moveTo(a.x, a.y)
  const b0 = P(-1.2, 1.2)
  const b1 = P(3.4, 1.18)
  s.quadraticCurveTo(b0.x, b0.y, b1.x, b1.y)
  const c0 = P(5.5, 1.18)
  const c1 = P(5.97, 1.7)
  s.quadraticCurveTo(c0.x, c0.y, c1.x, c1.y)
  const d = P(5.97, 2.62)
  s.lineTo(d.x, d.y)
  const e0 = P(5.6, 1.86)
  const e1 = P(3.6, 1.5)
  s.quadraticCurveTo(e0.x, e0.y, e1.x, e1.y)
  const f0 = P(-1.2, 1.47)
  const f1 = P(zStart, 1.47)
  s.quadraticCurveTo(f0.x, f0.y, f1.x, f1.y)
  s.closePath()
  return s
}

function drawSideLivery(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  ctx.clearRect(0, 0, w, h)
  const parts = MLD_LINE.livery.split(' ')
  const en = parts.pop() ?? 'MERRYLAND'
  const cn = parts.join(' ')
  // 先量后画：整行（朱印 + 中文 + 英文）严格收在 [h·0.2, w − h·0.25] 内并居中，
  // 右端（右侧车身 = 车头方向）不再顶出贴图被前轮拱 / 车门黑框裁掉末位字母。
  const left = h * 0.2
  const right = w - h * 0.25
  const s = h * 0.7
  const sealGap = h * 0.28
  const enGap = h * 0.3
  const enSpacing = h * 0.055
  const cnFont = (px: number) => `700 ${px}px ${SERIF}`
  const enFont = (px: number) => `700 ${px}px ${SANS}`
  ctx.textBaseline = 'middle'
  // 中文限宽 w·0.44
  const cnMax = w * 0.44
  let cnPx = Math.round(h * 0.6)
  ctx.font = cnFont(cnPx)
  const cnRaw = ctx.measureText(cn).width
  if (cnRaw > cnMax) cnPx = Math.max(8, Math.floor((cnPx * cnMax) / cnRaw))
  ctx.font = cnFont(cnPx)
  const cnW = Math.min(cnMax, ctx.measureText(cn).width)
  // 英文：h·0.30 起，量出含字距的总宽，超出右边界就等比收字号
  const enRoom = right - (left + s + sealGap + cnW + enGap)
  const spacedW = (px: number) => {
    ctx.font = enFont(px)
    return [...en].reduce((a, ch) => a + ctx.measureText(ch).width, 0) + enSpacing * Math.max(0, en.length - 1)
  }
  let enPx = Math.round(h * 0.3)
  let enW = spacedW(enPx)
  while (enW > enRoom && enPx > 8) {
    enPx = Math.max(8, Math.floor((enPx * enRoom) / enW) - (enPx > 9 ? 1 : 0))
    enW = spacedW(enPx)
  }
  const total = s + sealGap + cnW + enGap + enW
  const sx = left + Math.max(0, (right - left - total) / 2)
  const sy = (h - s) / 2
  // 朱印「乐」：提亮朱砂 + 宣纸外沿，压在深青玉裙边上也跳得出来
  ctx.shadowColor = 'rgba(8,26,22,0.55)'
  ctx.shadowBlur = h * 0.06
  ctx.fillStyle = '#d0583d'
  ctx.fillRect(sx, sy, s, s)
  ctx.shadowBlur = 0
  ctx.shadowColor = 'transparent'
  ctx.strokeStyle = 'rgba(251,244,228,0.92)'
  ctx.lineWidth = h * 0.03
  ctx.strokeRect(sx + h * 0.015, sy + h * 0.015, s - h * 0.03, s - h * 0.03)
  ctx.strokeStyle = 'rgba(251,244,228,0.95)'
  ctx.lineWidth = h * 0.035
  ctx.strokeRect(sx + h * 0.075, sy + h * 0.075, s - h * 0.15, s - h * 0.15)
  ctx.fillStyle = '#fffaf0'
  ctx.textAlign = 'center'
  ctx.font = `700 ${Math.round(s * 0.62)}px ${SERIF}`
  ctx.fillText('乐', sx + s / 2, h / 2 + h * 0.02)
  // 中文线名（奶白）+ 英文（暖金，字距收紧）：深色柔光描边托底，青玉裙边上反差足够。
  const x0 = sx + s + sealGap
  ctx.shadowColor = 'rgba(8,26,22,0.7)'
  ctx.shadowBlur = h * 0.08
  ctx.fillStyle = '#fbf4e4'
  fitText(ctx, cn, x0, h * 0.53, cnMax, cnFont, cnPx)
  ctx.fillStyle = '#f3c873'
  ctx.font = enFont(enPx)
  ctx.textAlign = 'left'
  spacedText(ctx, en, x0 + cnW + enGap, h * 0.55, enSpacing)
  ctx.shadowBlur = 0
  ctx.shadowColor = 'transparent'
  // 收尾细线：只托在文字下方，不越过右边界
  ctx.fillStyle = 'rgba(226,178,90,0.75)'
  ctx.fillRect(x0, h * 0.86, Math.min(right, x0 + cnW + enGap + enW) - x0, Math.max(2, h * 0.025))
}

/** 椭圆柔边接地阴影（alphaMap 读绿通道）。 */
export function drawContactShadow(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  ctx.fillStyle = '#000'
  ctx.fillRect(0, 0, w, h)
  ctx.save()
  ctx.scale(1, h / w)
  const g = ctx.createRadialGradient(w / 2, w / 2, 0, w / 2, w / 2, w / 2)
  g.addColorStop(0, 'rgba(255,255,255,1)')
  g.addColorStop(0.7, 'rgba(255,255,255,0.82)')
  g.addColorStop(1, 'rgba(255,255,255,0)')
  ctx.fillStyle = g
  ctx.fillRect(0, 0, w, w)
  ctx.restore()
}

export function createBus(): BusModel {
  const group = new THREE.Group()
  group.name = 'merryland-bus'

  const solidB = new Bucket()
  const glassB = new Bucket()
  const cabinB = new Bucket()
  const lightB = new Bucket()
  const tailB = new Bucket()
  const signB = new Bucket({ uv: true })
  const washB = new Bucket({ uv: true })
  const glows = new GlowSet()

  const k = new Kit(solidB)
  const g = k.on(glassB)
  const cab = k.on(cabinB)
  const lit = k.on(lightB)
  const tail = k.on(tailB)

  // ── 下车身（裙边青玉绿，避开轮拱与右侧车门井） ─────────────────────────
  const [fa0, fa1] = [BUS.frontAxle - 0.7, BUS.frontAxle + 0.7]
  const [ra0, ra1] = [BUS.rearAxle - 0.7, BUS.rearAxle + 0.7]
  const { z0: d0, z1: d1 } = BUS.door
  slab(k, JADE, -HW, 0.55, 0.32, 1.15, -6, fa0)
  slab(k, JADE, 0.55, HW, 0.32, 1.15, -6, d0)
  slab(k, JADE, 0.55, HW, 0.32, 1.15, d1, fa0)
  slab(k, JADE, -HW, HW, 0.32, 1.15, fa1, ra0)
  slab(k, JADE, -HW, HW, 0.32, 1.15, ra1, 6)
  // 轮拱内衬；车厢地板以上的轮罩只占座椅下方，过道平整（上车走位要过前轮）。
  const FL = BUS_CABIN.floor
  for (const [z0, z1] of [[fa0, fa1], [ra0, ra1]] as const) {
    slab(k, TRIM_DK, -0.92, 0.92, 0.32, FL, z0, z1)
    for (const sx of [-1, 1]) {
      slab(k, TRIM_DK, sx > 0 ? 0.55 : -HW + 0.02, sx > 0 ? HW - 0.02 : -0.55, FL, 1.15, z0, z1)
      slab(k, TRIM, sx > 0 ? HW - 0.04 : -HW - 0.02, sx > 0 ? HW + 0.02 : -HW + 0.04, 1.1, 1.19, z0 - 0.06, z1 + 0.06)
    }
  }
  // 腰线带（珍珠白）
  slab(k, PEARL, -HW, 0.55, 1.15, 1.55, -6, 6)
  slab(k, PEARL, 0.55, HW, 1.15, 1.55, -6, d0)
  slab(k, PEARL, 0.55, HW, 1.15, 1.55, d1, 6)
  // 车门井三级踏步 + 黄色防滑边 + 地板前沿踢面
  const [st1, st2, st3] = BUS_CABIN.steps
  slab(k, TRIM, 0.92, HW - 0.04, 0.12, st1, d0, d1)
  slab(k, TRIM, 0.74, 0.92, 0.12, st2, d0, d1)
  slab(k, TRIM, 0.55, 0.74, 0.12, st3, d0, d1)
  slab(k, TRIM, 0.5, 0.55, 0.12, FL - 0.1, d0, d1)
  slab(k, OCHRE, 0.9, 0.95, st1, st1 + 0.025, d0, d1)
  slab(k, OCHRE, 0.72, 0.77, st2, st2 + 0.025, d0, d1)
  slab(k, OCHRE, 0.53, 0.58, st3, st3 + 0.025, d0, d1)
  // 行李舱门缝、侧面示廓灯
  for (const sx of [-1, 1]) {
    const x0 = sx > 0 ? HW : -HW - 0.016
    for (const z of [-2.75, -0.2, 2.45]) slab(k, JADE_DK, x0, x0 + 0.016, 0.4, 1.08, z - 0.018, z + 0.018)
    // 赭金腰线（右侧在车门处断开）
    for (const [z0, z1] of sx > 0 ? [[-6, d0], [d1, 6]] : [[-6, 6]]) slab(k, OCHRE, x0, x0 + 0.016, 1.125, 1.165, z0, z1)
    for (const z of [-5.8, -1.6, 1.7, 5.35]) {
      slab(lit, AMBER, x0, x0 + 0.02, 0.4, 0.47, z - 0.07, z + 0.07)
      glows.add(sx * (HW + 0.03), 0.435, z, AMBER, 0.32)
    }
  }

  // ── 车窗带：立柱、侧窗玻璃、后侧围（实心，承载飘带） ─────────────────────
  const top = 2.85
  for (const sx of [-1, 1]) {
    const xo = sx > 0 ? HW - 0.1 : -HW
    const xi = sx > 0 ? HW : -HW + 0.1
    const pillars = sx > 0 ? [-5.93, d0 - 0.02, d1 + 0.04, -2.9, -0.95, 0.95, 2.9] : [-5.93, -3.95, -1.95, 0, 1.95, 3.9]
    for (const z of pillars) slab(k, TRIM, xo, xi, 1.55, top, z - 0.065, z + 0.065)
    slab(k, PEARL, xo, xi, 1.55, top, 4.4, 6)
    slab(k, TRIM, xo, xi, 2.79, top, -6, 4.4)
    for (const [z0, z1] of sx > 0 ? [[-6, d0], [d1, 4.4]] : [[-6, 4.4]]) slab(k, TRIM, xo, xi, 1.55, 1.6, z0, z1)
  }
  // 右侧：A 柱小窗 + 门后长窗；左侧整条长窗。玻璃平面法线朝外。
  g.plane(0x2a3a3f, d0 - 0.02 - -5.93, 1.24, HW - 0.012, 2.19, (-5.93 + d0) / 2, Math.PI / 2)
  g.plane(0x2a3a3f, 4.4 - (d1 + 0.04), 1.24, HW - 0.012, 2.19, (4.4 + d1 + 0.04) / 2, Math.PI / 2)
  g.plane(0x2a3a3f, 4.4 + 5.93, 1.24, -HW + 0.012, 2.19, (4.4 - 5.93) / 2, -Math.PI / 2)
  // 车门上方横梁
  slab(k, TRIM, HW - 0.1, HW, 2.78, top, d0, d1)

  // ── 车厢内饰（暖光，透过车窗可见） ────────────────────────────────────
  const CE = BUS_CABIN.ceil
  slab(cab, FLOOR, -HW + 0.08, 0.55, FL - 0.1, FL, -5.5, 5.85)
  slab(cab, FLOOR, 0.55, HW - 0.08, FL - 0.1, FL, d1, 5.85)
  slab(cab, CEIL, -HW + 0.08, HW - 0.08, CE, CE + 0.04, -5.85, 5.85)
  for (const sx of [-1, 1]) {
    slab(cab, TRIM, sx > 0 ? 0.78 : -HW + 0.1, sx > 0 ? HW - 0.1 : -0.78, 2.68, 2.72, -4.6, 5.6)
    slab(cab, CEIL, sx > 0 ? 0.74 : -0.8, sx > 0 ? 0.8 : -0.74, 2.62, 2.72, -4.6, 5.6)
  }
  // 座椅：坐垫 + 靠背 + 头枕（座椅腿藏在腰线下，省掉）。
  const sy = BUS_CABIN.seatTop - 0.06
  for (let z = -3.6; z <= 5.3; z += 0.82) {
    for (const x of [-0.98, -0.53, 0.53, 0.98]) {
      cab.box(SEAT, 0.42, 0.12, 0.44, x, sy, z)
      cab.box(SEAT, 0.42, 0.64, 0.1, x, sy + 0.3, z + 0.24, 0, 0.12)
      cab.box(SEAT_HEAD, 0.36, 0.16, 0.115, x, sy + 0.52, z + 0.27, 0, 0.12)
    }
  }
  // 司机位与仪表台（右侧车门前留出通道）：台面略高出风挡下沿。
  slab(cab, TRIM, -HW + 0.1, 0.5, FL, 1.66, -5.92, -5.48)
  slab(cab, TRIM, 0.55, HW - 0.06, FL, 1.6, -5.95, d0 + 0.02)
  cab.box(TRIM_DK, 0.48, 0.1, 0.48, -0.72, sy, -4.85)
  cab.box(TRIM_DK, 0.48, 0.62, 0.1, -0.72, sy + 0.3, -4.6, 0, 0.12)
  cab.geo(TRIM, new THREE.TorusGeometry(0.21, 0.025, 6, 16), -0.72, 1.84, -5.3, 0, -1.05)
  // 顶棚暖光灯带
  for (const sx of [-1, 1]) slab(lit, 0xffd9a6, sx * 0.55 - 0.03, sx * 0.55 + 0.03, CE - 0.017, CE, -5.2, 5.6)
  for (let z = -4.2; z <= 5.2; z += 2.35) glows.add(0, CE - 0.1, z, 0xffcf96, 0.55)

  // ── 车头：风挡、前脸、大灯、路牌眉、后视镜 ─────────────────────────────
  g.plane(0x22343a, HW * 2 - 0.12, top - 1.55, 0, (top + 1.55) / 2, -6.02, Math.PI)
  slab(k, PEARL, -HW, HW, 0.62, 1.55, -6.06, -5.99)
  slab(k, JADE, -HW, HW, 1.45, 1.555, -6.085, -6.055)
  slab(k, OCHRE, -HW, HW, 1.405, 1.45, -6.085, -6.055)
  slab(k, TRIM, -0.62, 0.62, 0.66, 0.98, -6.09, -6.05)
  for (const y of [0.74, 0.82, 0.9]) slab(k, PEARL_SH, -0.58, 0.58, y, y + 0.022, -6.1, -6.085)
  slab(k, VERM, -0.12, 0.12, 1.08, 1.32, -6.1, -6.06)
  slab(k, PEARL, -0.075, 0.075, 1.125, 1.275, -6.11, -6.095)
  slab(k, TRIM, -HW - 0.02, HW + 0.02, 0.3, 0.62, -6.14, -5.95)
  slab(k, 0xe0b230, -0.24, 0.24, 0.38, 0.54, -6.16, -6.135)
  for (const sx of [-1, 1]) {
    const a = sx * 0.78
    const b = sx * 1.12
    slab(lit, HEAD, Math.min(a, b), Math.max(a, b), 0.7, 0.9, -6.1, -6.055)
    slab(lit, DRL, Math.min(sx * 0.62, sx * 1.16), Math.max(sx * 0.62, sx * 1.16), 0.925, 0.955, -6.1, -6.055)
    slab(lit, AMBER, Math.min(sx * 1.12, sx * 1.23), Math.max(sx * 1.12, sx * 1.23), 0.7, 0.9, -6.1, -6.055)
    glows.add(sx * 0.95, 0.8, -6.16, HEAD, 1.7)
    glows.add(sx * 1.18, 0.8, -6.14, AMBER, 0.42)
    // 兔耳后视镜
    k.beam(TRIM, new THREE.Vector3(sx * 1.16, 3.0, -5.98), new THREE.Vector3(sx * 1.44, 2.82, -6.42), 0.05)
    k.box(TRIM, 0.1, 0.6, 0.16, sx * 1.44, 2.5, -6.44)
    // 雨刮
    k.beam(TRIM_DK, new THREE.Vector3(sx * 0.95, 1.62, -6.05), new THREE.Vector3(sx * 0.18, 2.1, -6.05), 0.03, 0.02)
  }
  // 路牌眉（点阵屏挂在眉板前面）
  slab(k, PEARL, -HW, HW, top, 3.2, -6.1, -5.9)
  slab(k, TRIM, -1.02, 1.02, 2.88, 3.17, -6.125, -6.1)
  for (const sx of [-1, 1]) {
    slab(lit, AMBER, Math.min(sx * 1.06, sx * 1.22), Math.max(sx * 1.06, sx * 1.22), 3.12, 3.18, -6.13, -6.105)
    glows.add(sx * 1.14, 3.15, -6.15, AMBER, 0.32)
  }

  // ── 车顶：圆润顶边、空调舱 ───────────────────────────────────────────
  slab(k, PEARL, -HW + 0.06, HW - 0.06, top, 3.08, -6, 6)
  for (const sx of [-1, 1]) k.cyl(PEARL, 0.09, 0.09, 12, 8, sx * (HW - 0.08), 2.97, -6, 0, Math.PI / 2)
  slab(k, PEARL_SH, -0.95, 0.95, 3.08, 3.36, -1.2, 2.4)
  for (const z of [-0.7, 0.4, 1.5]) slab(k, TRIM, -0.6, 0.6, 3.36, 3.39, z - 0.22, z + 0.22)

  // ── 车尾：后窗、尾灯、高位刹车灯 ──────────────────────────────────────
  slab(k, PEARL, -HW, HW, 1.55, 2.05, 5.96, 6.045)
  slab(k, TRIM, -HW, HW, 2.8, top, 5.96, 6.045)
  g.plane(0x22343a, HW * 2 - 0.2, 0.75, 0, 2.425, 6.03)
  slab(k, TRIM, -HW - 0.02, HW + 0.02, 0.3, 0.6, 5.95, 6.12)
  slab(k, 0xe0b230, -0.24, 0.24, 0.66, 0.82, 6.045, 6.07)
  for (const sx of [-1, 1]) {
    slab(tail, RED, Math.min(sx * 1.0, sx * 1.24), Math.max(sx * 1.0, sx * 1.24), 0.66, 1.48, 6.045, 6.075)
    slab(lit, 0xf4f4ee, Math.min(sx * 0.72, sx * 0.92), Math.max(sx * 0.72, sx * 0.92), 0.66, 0.78, 6.045, 6.07)
    slab(tail, RED, Math.min(sx * 1.06, sx * 1.22), Math.max(sx * 1.06, sx * 1.22), 2.92, 2.98, 6.045, 6.07)
    glows.add(sx * 1.12, 1.07, 6.1, RED, 0.95)
    glows.add(sx * 1.14, 2.95, 6.09, RED, 0.3)
  }
  slab(tail, RED, -0.45, 0.45, 3.0, 3.05, 5.98, 6.03)

  // ── 侧面飘带与线名牌 ─────────────────────────────────────────────────
  k.geo(VERM, new THREE.ShapeGeometry(swooshShape(-1, d1 + 0.03), 10), HW + 0.012, 0, 0, Math.PI / 2)
  k.geo(VERM, new THREE.ShapeGeometry(swooshShape(1, -5.92), 10), -HW - 0.012, 0, 0, -Math.PI / 2)
  const signTex = canvasTexture(1024, 128, drawSideLivery)
  const signGeo = new THREE.PlaneGeometry(5.2, 0.65)
  const sk = new Kit(signB)
  const signZ = (fa1 + ra0) / 2
  sk.geo(0xffffff, signGeo, HW + 0.02, 0.72, signZ, Math.PI / 2, 0, 0, 1, false)
  sk.geo(0xffffff, signGeo, -HW - 0.02, 0.72, signZ, -Math.PI / 2, 0, 0, 1, false)

  // ── 地面光池：车头灯、车窗暖光、尾灯 ─────────────────────────────────
  // plane() 旋转 rx = −π/2 后法线朝上，宽沿 x、高沿 z。
  const wk = new Kit(washB)
  wk.plane(0xfff0d2, 3.4, 7.2, 0, 0.035, -9.6, 0, -Math.PI / 2)
  for (const sx of [-1, 1]) wk.plane(0xffc890, 2.4, 10.5, sx * (HW + 1.15), 0.035, 0.4, 0, -Math.PI / 2)
  wk.plane(0xff3a24, 2.6, 2.2, 0, 0.035, 7.2, 0, -Math.PI / 2)
  // 顶棚柔光：三块朝下的柔边光斑贴在顶棚下，车厢亮度集中在顶上、往下自然衰减（取代整体橙色自发光）。
  for (const z of [-3.4, 0.6, 4.4]) wk.plane(0xffe6c4, 2.3, 4.4, 0, BUS_CABIN.ceil - 0.025, z, 0, Math.PI / 2)

  // ── 材质与网格 ───────────────────────────────────────────────────────
  const solidMat = solidMaterial({ roughness: 0.42, metalness: 0.1 })
  // 夜间车身环境补光（冷灰蓝，极弱）：珍珠白车身在夜里仍有体积感，不会沉成一块黑。
  solidMat.emissive.setHex(0x3a4656)
  solidMat.emissiveIntensity = 0
  const glassMat = new THREE.MeshStandardMaterial({
    vertexColors: true, roughness: 0.08, metalness: 0.25, transparent: true, opacity: 0.4, depthWrite: false,
  })
  const cabinMat = solidMaterial({ roughness: 0.85 })
  cabinMat.emissive.setHex(0xffd6a8)
  cabinMat.emissiveIntensity = 0
  const lightMat = neonMaterial({ day: 0.9, gain: 2.6 })
  const tailMat = neonMaterial({ day: 0.55, gain: 2.1 })
  // 侧身字样：奶白 / 暖金字自带 emissiveMap，夜里在青玉裙边上依旧清晰（不再暗绿压暗绿）。
  const signMat = new THREE.MeshStandardMaterial({
    map: signTex, emissiveMap: signTex, emissive: 0xfff1d6, emissiveIntensity: 0.08,
    transparent: true, roughness: 0.45, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
  })
  const led = new LedPanel(512, 64, 4)
  led.draw('front', (ctx, w, h) => {
    ctx.fillStyle = '#ffb347'
    ctx.textBaseline = 'middle'
    fitText(ctx, `${MLD_LINE.short} · MERRYLAND`, w / 2, h * 0.54, w - 24, px => `700 ${px}px ${SANS}`, Math.round(h * 0.7), 'center')
  })
  const ledMat = new THREE.MeshBasicMaterial({ map: led.texture })
  const wheelMat = solidMaterial({ roughness: 0.78 })
  const glowMat = glowMaterial()
  const washMat = washMaterial(0, { gain: 0.9 })

  const add = (geo: THREE.BufferGeometry | null, mat: THREE.Material, order = 0, shadow = false): THREE.Mesh | null => {
    if (!geo) return null
    const mesh = new THREE.Mesh(geo, mat)
    mesh.renderOrder = order
    mesh.castShadow = shadow
    group.add(mesh)
    return mesh
  }
  add(solidB.build(), solidMat, 0, true)
  add(cabinB.build(), cabinMat)
  add(lightB.build(), lightMat)
  add(tailB.build(), tailMat)
  add(signB.build(), signMat, 1)
  signGeo.dispose()
  add(glassB.build(), glassMat, 3)
  add(washB.build(), washMat, 2)
  const ledMesh = new THREE.Mesh(new THREE.PlaneGeometry(1.92, 0.26), ledMat)
  ledMesh.position.set(0, 3.025, -6.14)
  ledMesh.rotation.y = Math.PI
  group.add(ledMesh)
  const glowPts = glows.build(glowMat)
  if (glowPts) group.add(glowPts)

  // 接地阴影
  const shadowTex = canvasTexture(64, 128, drawContactShadow)
  const shadowMat = new THREE.MeshBasicMaterial({
    color: 0x000000, alphaMap: shadowTex, transparent: true, opacity: 0.5, depthWrite: false,
    polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
  })
  const shadow = new THREE.Mesh(new THREE.PlaneGeometry(3.3, 13.2), shadowMat)
  shadow.rotation.x = -Math.PI / 2
  shadow.position.y = 0.025
  shadow.renderOrder = 1
  group.add(shadow)

  // ── 车门（外摆移门：先外推再沿车身向后滑） ─────────────────────────────
  const doorB = new Bucket()
  const doorGB = new Bucket()
  const dk = new Kit(doorB)
  const dLen = d1 - d0
  slab(dk, TRIM, -0.03, 0.03, 0.36, 2.78, -dLen / 2, -dLen / 2 + 0.06)
  slab(dk, TRIM, -0.03, 0.03, 0.36, 2.78, dLen / 2 - 0.06, dLen / 2)
  slab(dk, TRIM, -0.03, 0.03, 2.72, 2.78, -dLen / 2, dLen / 2)
  slab(dk, JADE, -0.03, 0.03, 0.36, 1.12, -dLen / 2 + 0.06, dLen / 2 - 0.06)
  slab(dk, TRIM, -0.03, 0.03, 1.12, 1.18, -dLen / 2, dLen / 2)
  slab(dk, OCHRE, 0.03, 0.045, 1.6, 2.2, dLen / 2 - 0.16, dLen / 2 - 0.12)
  new Kit(doorGB).plane(0x2a3a3f, dLen - 0.12, 1.54, 0.01, 1.95, 0, Math.PI / 2)
  const door = new THREE.Group()
  const doorSolid = doorB.build()
  const doorGlass = doorGB.build()
  if (doorSolid) door.add(new THREE.Mesh(doorSolid, solidMat))
  if (doorGlass) {
    const m = new THREE.Mesh(doorGlass, glassMat)
    m.renderOrder = 3
    door.add(m)
  }
  const doorBase = new THREE.Vector3(HW - 0.03, 0, (d0 + d1) / 2)
  door.position.copy(doorBase)
  group.add(door)

  // ── 车轮（InstancedMesh ×4） ─────────────────────────────────────────
  const wheelB = new Bucket()
  const wkit = new Kit(wheelB)
  const R = BUS.wheelR
  wkit.cyl(RUBBER, R, R, 0.3, 22, 0.15, 0, 0, 0, 0, Math.PI / 2)
  wkit.cyl(RIM, R * 0.6, R * 0.6, 0.31, 16, 0.155, 0, 0, 0, 0, Math.PI / 2)
  wkit.cyl(0x5f6566, 0.1, 0.1, 0.33, 8, 0.165, 0, 0, 0, 0, Math.PI / 2)
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2
    // 长轴（局部 z）经 Rx(a − π/2) 后指向径向 (cos a, sin a)。
    for (const sx of [-1, 1]) wkit.box(0x3c4142, 0.012, 0.05, R * 0.42, sx * 0.157, Math.cos(a) * R * 0.33, Math.sin(a) * R * 0.33, 0, a - Math.PI / 2)
  }
  const wheelGeo = wheelB.build() ?? new THREE.BufferGeometry()
  const wheels = new THREE.InstancedMesh(wheelGeo, wheelMat, 4)
  wheels.castShadow = true
  wheels.frustumCulled = false
  const wheelPos = [
    new THREE.Vector3(-1.1, R, BUS.frontAxle),
    new THREE.Vector3(1.1, R, BUS.frontAxle),
    new THREE.Vector3(-1.1, R, BUS.rearAxle),
    new THREE.Vector3(1.1, R, BUS.rearAxle),
  ]
  const wm = new THREE.Matrix4()
  const wr = new THREE.Matrix4()
  const setWheelSpin = (angle: number) => {
    wr.makeRotationX(-angle)
    for (let i = 0; i < 4; i++) {
      wm.makeTranslation(wheelPos[i].x, wheelPos[i].y, wheelPos[i].z).multiply(wr)
      wheels.setMatrixAt(i, wm)
    }
    wheels.instanceMatrix.needsUpdate = true
  }
  setWheelSpin(0)
  group.add(wheels)

  const fadeTargets: THREE.Material[] = [solidMat, cabinMat, signMat, ledMat, wheelMat, lightMat, tailMat]
  let fadeOpaque = true
  const bytes = textureBytes(signTex) + led.bytes + textureBytes(shadowTex)

  let doorT = -1
  return {
    group,
    setDoor(t: number) {
      const c = Math.min(1, Math.max(0, t))
      if (Math.abs(c - doorT) < 1e-4) return
      doorT = c
      const ease = (x: number) => x * x * (3 - 2 * x)
      const out = ease(Math.min(1, c / 0.3)) * 0.16
      const slide = ease(Math.min(1, Math.max(0, (c - 0.22) / 0.78))) * (dLen - 0.03)
      door.position.set(doorBase.x + out, doorBase.y, doorBase.z + slide)
    },
    setWheelSpin,
    setLights(night: number, braking: boolean) {
      const n = Math.min(1, Math.max(0, night))
      lightMat.uniforms.uLit.value = n
      glowMat.uniforms.uLit.value = n
      washMat.uniforms.uLit.value = n
      tailMat.uniforms.uLit.value = Math.max(n, braking ? 0.85 : 0)
      tailMat.uniforms.uGain.value = braking ? 3.4 : 2.1
      tailMat.uniforms.uDay.value = braking ? 1.4 : 0.55
      cabinMat.emissiveIntensity = n * 0.16
      solidMat.emissiveIntensity = n * 0.55
      signMat.emissiveIntensity = 0.08 + n * 0.62
      ledMat.color.setScalar(1 + n * 0.55)
    },
    setFade(alpha: number) {
      const a = Math.min(1, Math.max(0, alpha))
      const opaque = a >= 0.999
      if (opaque !== fadeOpaque) {
        fadeOpaque = opaque
        for (const m of fadeTargets) {
          m.transparent = !opaque || m === signMat
          m.needsUpdate = true
        }
      }
      for (const m of fadeTargets) {
        if (m instanceof THREE.ShaderMaterial) (m as LitMaterial).uniforms.uAlpha.value = a
        else m.opacity = a
      }
      glassMat.opacity = 0.4 * a
      shadowMat.opacity = 0.5 * a
      glowMat.uniforms.uAlpha.value = a
      washMat.uniforms.uAlpha.value = a
      group.visible = a > 0.002
      // 进出站淡到 0 是「车走了」不是「车远了」：far-keep 别在原地补体素大巴代理
      group.userData.mldHideAll = a <= 0.002
    },
    setGlowScale(scale: number) {
      glowMat.uniforms.uScale.value = scale
    },
    textureBytes: bytes,
    dispose() {
      const counts = disposeTree(group, [signTex, shadowTex])
      led.dispose()
      return counts
    },
  }
}
