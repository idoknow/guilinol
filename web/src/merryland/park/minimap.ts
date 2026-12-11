// 园区地图：右上角小地图（桌面随视角转的圆角方框 / 触屏上北圆盘）+ 展开的全园导览图。
// 底图一次性离屏烘焙（湖面、陆地、片区色、园路、桥、设施入口），每帧只做一次带旋转的 drawImage + 标记。
// 数据全取园区规划（PLAN / 园路图 / contract），与 3D 场景同一套坐标：x 东、z 南（屏幕上北）。
import { strokeMldIcon } from '../brand/icons.ts'
import { MLD_PARK, MLD_ZONE_LABEL, type MldZoneId } from '../contract.ts'
import { buildPathGraph } from './core/paths.ts'
import type { MldTier, PathNode } from './core/types.ts'
import { PLAN, zoneOfPlan } from './plan.ts'
import { PLAY_MARKS } from './play/marks.ts'
import { rideEntrances } from './ride-entrances.ts'
import type { Ring, XZ } from './survey.ts'

export interface MapPose {
  readonly x: number
  readonly z: number
  /** 相机 yaw（前方 = (−sin, −cos)）。 */
  readonly yaw: number
  /** 主角朝向（前方 = (sin, cos)）。 */
  readonly heading: number
}

export interface ParkMapPainter {
  /** 小地图：size 为 CSS 像素边长；rotate = 随视角转（GTA 式），否则上北。返回「北」相对屏幕上方的角度。 */
  mini(g: CanvasRenderingContext2D, size: number, dpr: number, pose: MapPose, rotate: boolean): number
  /** 全园导览（上北，铺满 w×h CSS 像素）。 */
  atlas(g: CanvasRenderingContext2D, w: number, h: number, dpr: number, pose: MapPose): void
  /** 全园图宽高比（展开面板按它定形，不留水边）。 */
  readonly aspect: number
  dispose(): void
}

/** 小地图半径内看多少米（桌面方框半边 / 触屏圆盘半径）。 */
export const MINI_VIEW_M = 78

/** 项目入口 = 现场排队牌坊中心：contract 选址键（AttractionSpec.site）→ [x, z]，core/park.ts 按运行时迷宫规划给。 */
export type RideEntrances = ReadonlyMap<string, XZ>

/**
 * 入口墨点：有牌坊的项目落现场牌坊（路网 entrance 节点是入口支线端点，离牌坊可差 10–46 m）；
 * 没牌坊的设施（店铺 / 场馆门）仍落路网入口节点。
 */
export function entranceDots(nodes: readonly PathNode[], rides?: RideEntrances): XZ[] {
  const out: XZ[] = []
  for (const n of nodes) {
    if (n.kind !== 'entrance' || (n.ref !== undefined && rides?.has(n.ref))) continue
    out.push([n.x, n.z])
  }
  if (rides) out.push(...rides.values())
  return out
}

const PAD_M = 36
const ZONE_CELL_M = 4

// 珐琅灯牌导览图配色（V2-C）：湖青、瓷白陆地、各片区色压淡 28% 叠在瓷白上；标记用马戏红、字用珐琅蓝。
const C = {
  water: '#9fc6cf',
  waterDeep: '#8bb7c3',
  shore: '#5f8fa0',
  land: '#f7edd5',
  woods: 'rgba(62,138,79,.26)',
  roadCase: 'rgba(28,43,85,.26)',
  road: '#fffaf0',
  bridgeCase: '#1c2b55',
  ferry: 'rgba(255,250,240,.85)',
  entrance: '#1c2b55',
  seal: '#cf3a2b',
  paper: '#f7edd5',
  ink: '#1c2b55',
  halo: 'rgba(255,250,240,.94)',
}

// 片区色（同 3D 招牌 / HUD 令牌）× 28% + 瓷白 72%。
const ZONE_TINT: Record<Exclude<MldZoneId, 'bridge'>, string> = {
  gate: '#f3daa8',
  china: '#ecbba5',
  west: '#dac4a5',
  dream: '#edc2bd',
  pirate: '#bec9c0',
  pacific: '#f1ccaa',
  europe: '#c3c5cd',
  mantuoluo: '#c3d1b0',
}

const DISP = '"Hiragino Sans GB","PingFang SC","Heiti SC","Microsoft YaHei",sans-serif'

interface Base {
  canvas: HTMLCanvasElement | OffscreenCanvas
  /** 底图像素 / 米。 */
  ppm: number
  x0: number
  z0: number
  w: number
  h: number
  labels: { zone: MldZoneId; x: number; z: number }[]
}

function ringsBounds(rings: readonly Ring[]): { minX: number; maxX: number; minZ: number; maxZ: number } {
  let minX = Infinity
  let maxX = -Infinity
  let minZ = Infinity
  let maxZ = -Infinity
  for (const r of rings)
    for (const [x, z] of r) {
      if (x < minX) minX = x
      if (x > maxX) maxX = x
      if (z < minZ) minZ = z
      if (z > maxZ) maxZ = z
    }
  return { minX, maxX, minZ, maxZ }
}

function makeCanvas(w: number, h: number): HTMLCanvasElement | OffscreenCanvas {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h)
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  return c
}

type Ctx2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D

function ringPath(g: Ctx2D, ring: Ring, tx: (x: number) => number, tz: (z: number) => number): void {
  if (ring.length < 3) return
  g.moveTo(tx(ring[0][0]), tz(ring[0][1]))
  for (let i = 1; i < ring.length; i++) g.lineTo(tx(ring[i][0]), tz(ring[i][1]))
  g.closePath()
}

function linePath(g: Ctx2D, pts: readonly XZ[], tx: (x: number) => number, tz: (z: number) => number): void {
  g.moveTo(tx(pts[0][0]), tz(pts[0][1]))
  for (let i = 1; i < pts.length; i++) g.lineTo(tx(pts[i][0]), tz(pts[i][1]))
}

const landRings = (): Ring[] => [PLAN.eastMainland, PLAN.westIsland, PLAN.mantuoluoWalk, PLAN.parkingLot]

function bakeBase(tier: MldTier, rides?: RideEntrances): Base {
  const land = landRings()
  const b = ringsBounds(land)
  const x0 = b.minX - PAD_M
  const z0 = b.minZ - PAD_M
  const wm = b.maxX - b.minX + PAD_M * 2
  const hm = b.maxZ - b.minZ + PAD_M * 2
  const ppm = tier === 'mobile' ? 1.4 : 2.2
  const w = Math.ceil(wm * ppm)
  const h = Math.ceil(hm * ppm)
  const canvas = makeCanvas(w, h)
  const g = canvas.getContext('2d') as Ctx2D
  const tx = (x: number) => (x - x0) * ppm
  const tz = (z: number) => (z - z0) * ppm

  // 湖面：近岸浅、远处略深（径向一层，够「是水」）
  g.fillStyle = C.waterDeep
  g.fillRect(0, 0, w, h)
  const wash = g.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.15, w / 2, h / 2, Math.max(w, h) * 0.7)
  wash.addColorStop(0, C.water)
  wash.addColorStop(1, C.waterDeep)
  g.fillStyle = wash
  g.fillRect(0, 0, w, h)

  // 陆地 + 岸线
  const landPath = () => {
    g.beginPath()
    for (const r of land) ringPath(g, r, tx, tz)
  }
  landPath()
  g.lineJoin = 'round'
  g.strokeStyle = C.shore
  g.lineWidth = 3 * ppm
  g.stroke()
  g.fillStyle = C.land
  g.fill()

  // 片区淡彩：4 m 栅格判区 → 小图平滑放大，裁进陆地
  const cols = Math.ceil(wm / ZONE_CELL_M)
  const rows = Math.ceil(hm / ZONE_CELL_M)
  const tint = makeCanvas(cols, rows)
  const tg = tint.getContext('2d') as Ctx2D
  const img = tg.createImageData(cols, rows)
  const sum = new Map<MldZoneId, { x: number; z: number; n: number }>()
  const rgb = new Map<string, [number, number, number]>()
  for (const [k, hex] of Object.entries(ZONE_TINT)) {
    const v = parseInt(hex.slice(1), 16)
    rgb.set(k, [(v >> 16) & 255, (v >> 8) & 255, v & 255])
  }
  for (let r = 0; r < rows; r++) {
    const z = z0 + (r + 0.5) * ZONE_CELL_M
    for (let c = 0; c < cols; c++) {
      const x = x0 + (c + 0.5) * ZONE_CELL_M
      const zone = zoneOfPlan(x, z)
      if (!zone || zone === 'bridge') continue
      const col = rgb.get(zone)
      if (!col) continue
      const o = (r * cols + c) * 4
      img.data[o] = col[0]
      img.data[o + 1] = col[1]
      img.data[o + 2] = col[2]
      img.data[o + 3] = 255
      const s = sum.get(zone) ?? { x: 0, z: 0, n: 0 }
      s.x += x
      s.z += z
      s.n++
      sum.set(zone, s)
    }
  }
  tg.putImageData(img, 0, 0)
  g.save()
  landPath()
  g.clip()
  g.imageSmoothingEnabled = true
  g.globalAlpha = 0.85
  g.drawImage(tint as CanvasImageSource, 0, 0, cols * ZONE_CELL_M * ppm, rows * ZONE_CELL_M * ppm)
  g.globalAlpha = 1
  // 林地、漂流水道
  g.fillStyle = C.woods
  g.beginPath()
  for (const r of PLAN.woods) ringPath(g, r, tx, tz)
  g.fill()
  g.fillStyle = C.water
  g.beginPath()
  ringPath(g, PLAN.raftingChannel, tx, tz)
  g.fill()
  g.restore()

  // 园路：先描边后填芯；桥用深色描边压在水上；渡船虚线
  const graph = buildPathGraph()
  g.lineCap = 'round'
  g.lineJoin = 'round'
  for (const pass of [0, 1] as const) {
    for (const e of graph.edges) {
      if (e.points.length < 2) continue
      if (e.kind === 'ferry') {
        if (pass === 0) continue
        g.save()
        g.setLineDash([2.2 * ppm, 2.6 * ppm])
        g.strokeStyle = C.ferry
        g.lineWidth = 1.1 * ppm
        g.beginPath()
        linePath(g, e.points, tx, tz)
        g.stroke()
        g.restore()
        continue
      }
      // 地图上路要比实宽粗一点才看得清（小路 ≥ 2.6 m）
      const wpx = Math.max(2.6, e.widthM) * ppm
      g.beginPath()
      linePath(g, e.points, tx, tz)
      if (pass === 0) {
        g.strokeStyle = e.kind === 'bridge' || e.kind === 'boardwalk' ? C.bridgeCase : C.roadCase
        g.lineWidth = wpx + (e.kind === 'bridge' ? 2.4 : 1.6) * ppm
      } else {
        g.strokeStyle = C.road
        g.lineWidth = wpx
      }
      g.stroke()
    }
  }
  // 设施入口：小墨点（有牌坊落牌坊）
  g.fillStyle = C.entrance
  for (const [x, z] of entranceDots(graph.nodes, rides)) {
    g.beginPath()
    g.arc(tx(x), tz(z), 1.5 * ppm, 0, Math.PI * 2)
    g.fill()
  }

  const labels: Base['labels'] = []
  for (const [zone, s] of sum) {
    if (s.n < 12) continue
    labels.push({ zone, x: s.x / s.n, z: s.z / s.n })
  }
  return { canvas, ppm, x0, z0, w, h, labels }
}

/** 主角箭头：朱印色、纸边；angle = 屏幕上的朝向（0 = 朝上，顺时针）。 */
function drawArrow(g: CanvasRenderingContext2D, x: number, y: number, angle: number, s: number): void {
  g.save()
  g.translate(x, y)
  g.rotate(angle)
  g.beginPath()
  g.moveTo(0, -s)
  g.lineTo(s * 0.72, s * 0.78)
  g.lineTo(0, s * 0.36)
  g.lineTo(-s * 0.72, s * 0.78)
  g.closePath()
  g.lineJoin = 'round'
  g.lineWidth = Math.max(2, s * 0.32)
  g.strokeStyle = C.paper
  g.stroke()
  g.fillStyle = C.seal
  g.fill()
  g.restore()
}

/** 返程车站：马戏红方签 + 瓷白公交图标（同 HUD 返程签、导览图例）。 */
function drawBusStop(g: CanvasRenderingContext2D, x: number, y: number, s: number): void {
  // 马戏红方签（站牌形，区别于圆形玩法印）+ 瓷白描边 + 公交图标。
  const h = s * 0.56
  const r = s * 0.16
  g.save()
  g.beginPath()
  g.moveTo(x - h + r, y - h)
  g.lineTo(x + h - r, y - h)
  g.quadraticCurveTo(x + h, y - h, x + h, y - h + r)
  g.lineTo(x + h, y + h - r)
  g.quadraticCurveTo(x + h, y + h, x + h - r, y + h)
  g.lineTo(x - h + r, y + h)
  g.quadraticCurveTo(x - h, y + h, x - h, y + h - r)
  g.lineTo(x - h, y - h + r)
  g.quadraticCurveTo(x - h, y - h, x - h + r, y - h)
  g.closePath()
  g.fillStyle = C.seal
  g.fill()
  g.lineWidth = Math.max(1.5, s * 0.12)
  g.strokeStyle = C.paper
  g.stroke()
  g.restore()
  strokeMldIcon(g, 'bus', x, y, s * 0.74, C.paper, 2.2)
}

/** 玩法标记：瓷白圆章 + 马戏红边（区别于实心红的车站 / 箭头）；导览图上够大时写单字印文。 */
function drawPlayMark(g: CanvasRenderingContext2D, x: number, y: number, s: number, seal: string | null): void {
  g.save()
  g.beginPath()
  g.arc(x, y, s * 0.5, 0, Math.PI * 2)
  g.fillStyle = C.paper
  g.fill()
  g.lineWidth = Math.max(1.6, s * 0.15)
  g.strokeStyle = C.seal
  g.stroke()
  if (seal) {
    g.fillStyle = C.seal
    g.font = `700 ${Math.round(s * 0.58)}px ${DISP}`
    g.textAlign = 'center'
    g.textBaseline = 'middle'
    g.fillText(seal, x, y + s * 0.04)
  }
  g.restore()
}

/** 屏幕上的朝向角（0 = 屏幕上方，顺时针为正）：世界方向 (dx, dz)，z 朝屏幕下方。 */
const screenAngle = (dx: number, dz: number) => Math.atan2(dx, -dz)

/** rides = 各项目现场牌坊，缺省取 core/park.ts 建园时登记的（ride-entrances.ts）；还没建园则墨点全落路网入口节点。 */
export function createParkMap(tier: MldTier, rides?: RideEntrances): ParkMapPainter {
  let base: Base | null = null
  const ensure = () => (base ??= bakeBase(tier, rides ?? rideEntrances()))
  const bus = MLD_PARK.returnBus
  const lb = ringsBounds(landRings())
  const aspect = (lb.maxX - lb.minX + PAD_M * 2) / (lb.maxZ - lb.minZ + PAD_M * 2)

  return {
    aspect,
    mini(g, size, dpr, pose, rotate) {
      const B = ensure()
      const px = size * dpr
      g.setTransform(1, 0, 0, 1, 0, 0)
      g.fillStyle = C.waterDeep
      g.fillRect(0, 0, px, px)
      // 每米多少设备像素：半边正好 MINI_VIEW_M 米
      const k = px / 2 / MINI_VIEW_M
      const camF = screenAngle(-Math.sin(pose.yaw), -Math.cos(pose.yaw))
      const theta = rotate ? -camF : 0
      g.save()
      g.translate(px / 2, px / 2)
      g.rotate(theta)
      g.scale(k / B.ppm, k / B.ppm)
      g.translate(-(pose.x - B.x0) * B.ppm, -(pose.z - B.z0) * B.ppm)
      g.imageSmoothingEnabled = true
      g.drawImage(B.canvas as CanvasImageSource, 0, 0)
      g.restore()
      // 返程车站（夹在边缘内，走远了也知道往哪回）
      const bx = (bus.x - pose.x) * k
      const bz = (bus.z - pose.z) * k
      const cs = Math.cos(theta)
      const sn = Math.sin(theta)
      let sx = bx * cs - bz * sn
      let sy = bx * sn + bz * cs
      // 标记随框缩放：150 px 框 13 / 7.5 px，触屏 88 px 圆盘约 9 / 5.5 px，免得挤成一团
      const busS = Math.min(13, Math.max(9, size * 0.088)) * dpr
      const arrowS = Math.min(7.5, Math.max(5.5, size * 0.05)) * dpr
      const lim = px / 2 - busS * 0.75
      const m = rotate ? Math.max(Math.abs(sx), Math.abs(sy)) : Math.hypot(sx, sy)
      if (m > lim) {
        sx *= lim / m
        sy *= lim / m
      }
      // 玩法标记：只画框内的，不夹边（夹边只留给返程车站）
      const markS = Math.min(8, Math.max(6, size * 0.05)) * dpr
      for (const p of PLAY_MARKS) {
        const dx = (p.x - pose.x) * k
        const dz = (p.z - pose.z) * k
        const mx = dx * cs - dz * sn
        const my = dx * sn + dz * cs
        if ((rotate ? Math.max(Math.abs(mx), Math.abs(my)) : Math.hypot(mx, my)) > px / 2 - markS * 0.6) continue
        drawPlayMark(g, px / 2 + mx, px / 2 + my, markS, null)
      }
      drawBusStop(g, px / 2 + sx, px / 2 + sy, busS)
      drawArrow(g, px / 2, px / 2, screenAngle(Math.sin(pose.heading), Math.cos(pose.heading)) + theta, arrowS)
      return theta
    },
    atlas(g, w, h, dpr, pose) {
      const B = ensure()
      const W = w * dpr
      const H = h * dpr
      g.setTransform(1, 0, 0, 1, 0, 0)
      g.fillStyle = C.waterDeep
      g.fillRect(0, 0, W, H)
      const fit = Math.min(W / B.w, H / B.h)
      const ox = (W - B.w * fit) / 2
      const oy = (H - B.h * fit) / 2
      g.imageSmoothingEnabled = true
      g.drawImage(B.canvas as CanvasImageSource, ox, oy, B.w * fit, B.h * fit)
      const sx = (x: number) => ox + (x - B.x0) * B.ppm * fit
      const sy = (z: number) => oy + (z - B.z0) * B.ppm * fit
      // 片区名：招牌字珐琅蓝 + 瓷白晕边
      const fs = Math.round(Math.max(12, Math.min(17, w / 34)) * dpr)
      g.textAlign = 'center'
      g.textBaseline = 'middle'
      g.lineJoin = 'round'
      const busS = Math.max(14, Math.min(18, w / 40)) * dpr
      const bx = sx(bus.x)
      const by = sy(bus.z)
      const markS = Math.max(15, Math.min(19, w / 36)) * dpr
      const pins = [{ x: bx, y: by, r: busS * 0.6 }, ...PLAY_MARKS.map(p => ({ x: sx(p.x), y: sy(p.z), r: markS * 0.6 }))]
      for (const p of PLAY_MARKS) drawPlayMark(g, sx(p.x), sy(p.z), markS, p.seal)
      g.font = `700 ${fs}px ${DISP}`
      for (const l of B.labels) {
        const name = MLD_ZONE_LABEL[l.zone].name
        const lx = sx(l.x)
        let ly = sy(l.z)
        // 片区名别压在返程车站 / 玩法印上：重叠就挪到它上方
        const half = g.measureText(name).width / 2
        for (const o of pins) if (Math.abs(lx - o.x) < half + o.r && Math.abs(ly - o.y) < fs * 0.6 + o.r) ly = o.y - o.r - fs * 0.75
        g.lineWidth = 4 * dpr
        g.strokeStyle = C.halo
        g.strokeText(name, lx, ly)
        g.fillStyle = C.ink
        g.fillText(name, lx, ly)
      }
      drawBusStop(g, bx, by, busS)
      drawArrow(g, sx(pose.x), sy(pose.z), screenAngle(Math.sin(pose.heading), Math.cos(pose.heading)), Math.max(7, Math.min(10, w / 70)) * dpr)
    },
    dispose() {
      if (base && 'width' in base.canvas) {
        base.canvas.width = 0
        base.canvas.height = 0
      }
      base = null
    },
  }
}
