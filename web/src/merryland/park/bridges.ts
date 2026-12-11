// @frame survey
/**
 * 5 座跨水桥 + 翡翠湾 4 条白色游船浮桥 + 海盗村栈道 / 6 孔白拱平台 + 古画舫。
 * 桥面高度一律取 collision.deckFloor（与脚底同源，零穿模），桥轴取 contract.MLD_DECKS（由 plan.ts 映射）。
 */
import * as THREE from 'three'
import { MLD_CRUISE_BOAT, MLD_DECKS, MLD_PONTOON_SHORE, axisPoint, deckById, localToWorld, type MldLineDeck, type MldRectDeck } from '../contract.ts'
import { deckFloor, deckLandRun, deckSurface, isWater } from '../collision.ts'
import type { Kit } from '../kit.ts'
import { atlasGeo, type AtlasKey } from './atlas.ts'
import type { ParkBuild } from './build.ts'
import { P, PLAN_ENABLED } from './plan.ts'
import { BED_Y, CHANNEL_BED_Y, WATER_Y, groundHeight } from './terrain.ts'

// 色板
const STONE_GREY = 0x7b827e
const STONE_CAP = 0x969b95
const WOOD_RED = 0x7a3524
const WOOD_RED2 = 0x8c3e27
const TILE_GREY = 0x4b575b
const TILE_GREY2 = 0x5a676a
const WHITE_STONE = 0xece7dc
const DARK_BROWN = 0x3e2a1e
const DARK_TILE = 0x3a3430
const SLAB_RED = 0x8a4a34
const CREAM = 0xf0e6cf
const BEIGE = 0xd8c49a
const FAUX_WOOD = 0x4a2c1a
const LANTERN = 0xff4a30
// M4 精雕：翡翠湾石雕 / 彩虹桥鎏金
const BRONZE = 0x6a5a34
const BRONZE_D = 0x4e4226
const GILD = 0xc9a64a
const GILD_BRIGHT = 0xe0b84e
const MOSS_STONE = 0x49543f
const MOSS_DARK = 0x3c4736
const CLOUD_STONE = 0xbfb9aa
const BLUESTONE = 0x5d6b6e
const BLUESTONE_L = 0x77858a

interface Frame {
  x: number
  z: number
  /** 单位切向。 */
  dx: number
  dz: number
  /** 左法向（-dz, dx）。 */
  nx: number
  nz: number
  y: number
  ry: number
}

function frame(d: MldLineDeck, s: number): Frame {
  const p = axisPoint(d, s)
  return { x: p.x, z: p.z, dx: p.dx, dz: p.dz, nx: -p.dz, nz: p.dx, y: deckFloor(d, s), ry: Math.atan2(p.dx, p.dz) }
}

/** 桥面分段节点：两端、坡顶、折点。 */
function nodes(d: MldLineDeck): number[] {
  const out = [0, d.rampStart, d.length - d.rampEnd, d.length]
  const knee = deckLandRun(d)
  if (knee > 0) out.push(knee)
  let acc = 0
  for (let i = 1; i < d.axis.length; i++) {
    acc += Math.hypot(d.axis[i][0] - d.axis[i - 1][0], d.axis[i][1] - d.axis[i - 1][1])
    out.push(acc)
  }
  out.sort((a, b) => a - b)
  const res: number[] = []
  for (const v of out) if (v >= 0 && v <= d.length + 1e-6 && (!res.length || v - res[res.length - 1] > 0.05)) res.push(Math.min(v, d.length))
  return res
}

/** s0..s1 段上、横向偏移 lat 处的一根顺桥向构件（桥面板 / 扶手 / 坐凳），顶面跟随桥面坡度。 */
function run(k: Kit, d: MldLineDeck, s0: number, s1: number, lat: number, c: number, w: number, h: number, yOff: number): void {
  const a = frame(d, s0)
  const b = frame(d, s1)
  // 折点处 axisPoint 返回上一段切向，横移统一取段中法向。
  const m = frame(d, (s0 + s1) / 2)
  const ax = a.x + m.nx * lat
  const az = a.z + m.nz * lat
  const bx = b.x + m.nx * lat
  const bz = b.z + m.nz * lat
  const len = Math.hypot(bx - ax, bz - az)
  if (len < 0.02) return
  const ay = deckSurface(d, s0, lat)
  const by = deckSurface(d, s1, lat)
  const dy = by - ay
  const ry = Math.atan2(bx - ax, bz - az)
  const rx = -Math.atan2(dy, len)
  k.box(c, w, h, Math.hypot(len, dy) + 0.04, (ax + bx) / 2, (ay + by) / 2 + yOff, (az + bz) / 2, ry, rx)
}

/** 整座桥按节点分段铺 run。 */
function runAll(k: Kit, d: MldLineDeck, lat: number, c: number, w: number, h: number, yOff: number, from = 0, to = d.length): void {
  const ns = nodes(d).filter(s => s > from + 0.01 && s < to - 0.01)
  const list = [from, ...ns, to]
  for (let i = 0; i + 1 < list.length; i++) run(k, d, list[i], list[i + 1], lat, c, w, h, yOff)
}

/**
 * 整幅桥面板（横向 ±half）：桥头落在横坡上时（deckSurface 引坡段横向随地面），该段用变形盒，中线折一次、左右半幅各贴 deckSurface；
 * 其余段同 run（单块盒随纵坡）。
 */
function slab(k: Kit, d: MldLineDeck, c: number, half: number, h: number, yOff: number, from = 0, to = d.length): void {
  const ns = nodes(d).filter(s => s > from + 0.01 && s < to - 0.01)
  const list = [from, ...ns, to]
  const tilted = (s: number) => Math.abs(deckSurface(d, s, half) - deckFloor(d, s)) > 1e-4 || Math.abs(deckSurface(d, s, -half) - deckFloor(d, s)) > 1e-4
  for (let i = 0; i + 1 < list.length; i++) {
    const s0 = list[i]
    const s1 = list[i + 1]
    if (!tilted(s0) && !tilted(s1)) {
      run(k, d, s0, s1, 0, c, half * 2, h, yOff)
      continue
    }
    const a = frame(d, s0)
    const b = frame(d, s1)
    const m = frame(d, (s0 + s1) / 2)
    const g = new THREE.BoxGeometry(1, 1, 1, 2, 1, 1)
    const pos = g.attributes.position
    for (let j = 0; j < pos.count; j++) {
      // 局部 +x → 右（-左法向）、+z → 里程增向：保持盒面绕序
      const lat = -pos.getX(j) * 2 * half
      const t = pos.getZ(j) + 0.5
      const x = a.x + (b.x - a.x) * t + m.nx * lat
      const z = a.z + (b.z - a.z) * t + m.nz * lat
      pos.setXYZ(j, x, deckSurface(d, s0 + (s1 - s0) * t, lat) + yOff + pos.getY(j) * h, z)
    }
    g.computeVertexNormals()
    k.geo(c, g)
  }
}

/** 立柱 / 栏杆柱：沿桥每 step 一根（两侧）。 */
function posts(k: Kit, d: MldLineDeck, lat: number, step: number, c: number, w: number, h: number, from = 0, to = d.length, round = false): void {
  const n = Math.max(1, Math.round((to - from) / step))
  for (let i = 0; i <= n; i++) {
    const f = frame(d, from + ((to - from) * i) / n)
    for (const side of [-1, 1]) {
      const x = f.x + f.nx * lat * side
      const z = f.z + f.nz * lat * side
      const y = deckSurface(d, from + ((to - from) * i) / n, lat * side)
      if (round) k.cyl(c, w / 2, w / 2, h, 6, x, y, z)
      else k.block(c, w, h, w, x, y, z, f.ry)
    }
  }
}

/**
 * 顺桥向双坡屋面：每段两块倾斜板，板心横移 ±off、高 deck + y。
 * box 局部 +x = 右法向（−n），故 +n 侧板 rz = +tilt 才是向屋脊抬升（人字顶而非 V 形槽）。
 */
function gableRoof(k: Kit, d: MldLineDeck, from: number, to: number, off: number, width: number, y: number, tilt: number, c: number, thick: number, overhang = 0.05): void {
  const ns = [from, ...nodes(d).filter(s => s > from + 0.01 && s < to - 0.01), to]
  for (let i = 0; i + 1 < ns.length; i++) {
    const a = frame(d, ns[i])
    const e = frame(d, ns[i + 1])
    const m = frame(d, (ns[i] + ns[i + 1]) / 2)
    const len = Math.hypot(e.x - a.x, e.z - a.z)
    for (const side of [-1, 1]) {
      k.box(c, width, thick, len + overhang, m.x + m.nx * side * off, d.deckY + y, m.z + m.nz * side * off, m.ry, 0, side * tilt)
    }
  }
}

/** 青铜玻璃宫灯（望柱顶）：青铜座 + 暖金玻璃灯身（neon 夜亮）+ 四角攒尖铜顶 + 柔晕。 */
function palaceLantern(b: ParkBuild, x: number, y: number, z: number, ry: number, s = 1): void {
  const k = b.solid.bridges
  k.cyl(0x6a5a34, 0.1 * s, 0.13 * s, 0.1 * s, 6, x, y, z)
  b.neon.box(0xffc668, 0.2 * s, 0.26 * s, 0.2 * s, x, y + 0.23 * s, z, ry)
  k.cone(0x6a5a34, 0.19 * s, 0.15 * s, 4, x, y + 0.36 * s, z, ry + Math.PI / 4)
  b.glows.add(x, y + 0.23 * s, z, 0xffb858, 0.9 * s, (x + z) * 0.05)
}

/**
 * M4 翡翠湾六角宫灯（桌面精雕）：须弥铜座 + 六柱镂空灯框 + 暖金透光玻璃芯（neon）
 * + 六角翘檐攒尖小亭顶（下檐六角 + 六翘角 + 上檐 + 宝珠）+ 柔晕。灵湖夜景水影由调用方补光池。
 */
function hexPalaceLantern(b: ParkBuild, x: number, y: number, z: number, ry: number): void {
  const k = b.solid.bridges
  k.cyl(BRONZE, 0.12, 0.15, 0.12, 6, x, y, z, ry)
  for (let i = 0; i < 6; i++) {
    const a = ry + (i * Math.PI) / 3
    k.box(BRONZE_D, 0.028, 0.28, 0.028, x + Math.sin(a) * 0.13, y + 0.26, z + Math.cos(a) * 0.13, a)
  }
  b.neon.cyl(0xffc668, 0.105, 0.105, 0.26, 6, x, y + 0.13, z, ry)
  k.cyl(BRONZE, 0.16, 0.16, 0.045, 6, x, y + 0.4, z, ry)
  k.cone(BRONZE, 0.27, 0.1, 6, x, y + 0.445, z, ry)
  for (let i = 0; i < 6; i++) {
    const a = ry + (i * Math.PI) / 3
    k.cone(BRONZE_D, 0.04, 0.08, 4, x + Math.sin(a) * 0.245, y + 0.47, z + Math.cos(a) * 0.245, a)
  }
  k.cone(BRONZE, 0.16, 0.17, 6, x, y + 0.52, z, ry)
  k.ball(GILD, 0.05, x, y + 0.72, z, 6, 4)
  b.glows.add(x, y + 0.26, z, 0xffb858, 1.0, (x + z) * 0.05)
}

/** 汉白玉莲瓣宝珠柱头：四瓣覆莲座 + 压扁宝珠。 */
function lotusFinial(k: Kit, x: number, y: number, z: number, ry: number, r: number): void {
  k.cone(WHITE_STONE, r * 1.45, r * 1.1, 4, x, y, z, ry + Math.PI / 4)
  k.ball(0xf6f2e8, r, x, y + r * 1.9, z, 6, 4, 0.85)
}

/**
 * 桥名牌。lat = 0：挂在廊下轴线（净空 > 2.6 m 的廊桥）；lat ≠ 0：桥头右侧立一块石碑 / 木桩牌，
 * 不挡步道。h = 牌高（atlasGeo 按图集比例算），stele = 碑体颜色。
 */
function endSigns(b: ParkBuild, k: Kit, d: MldLineDeck, key: AtlasKey, w: number, h: number, y: number, inset: number, lat = 0, stele = 0): void {
  for (const [s, flip] of [[inset, Math.PI], [d.length - inset, 0]] as const) {
    const f = frame(d, s)
    const out = flip ? -1 : 1
    const side = flip ? 1 : -1
    const x = f.x + f.nx * lat * side
    const z = f.z + f.nz * lat * side
    const y0 = lat ? Math.max(f.y, deckFloor(d, flip ? 0 : d.length)) : f.y
    if (lat && stele) {
      k.block(stele, w + 0.3, y + h / 2 + 0.35, 0.32, x, y0 - 0.2, z, f.ry)
      b.extra.push({ kind: 'circle', x, z, r: (w + 0.3) / 2, label: 'bridge-stele' })
    }
    b.sign.geo(0xffffff, atlasGeo(key, w), x + f.dx * out * 0.18, y0 + y, z + f.dz * out * 0.18, f.ry + flip)
  }
}

// ── 风雨侗桥 ────────────────────────────────────────────────────────────

function pavilionRoof(k: Kit, x: number, y: number, z: number, ry: number, octagon: boolean, eave: number): void {
  const seg = octagon ? 8 : 4
  const rot = ry + (octagon ? Math.PI / 8 : Math.PI / 4)
  // 下檐（压扁锥 = 起翘瓦面）、檐下红枋、上檐、宝顶
  k.cone(TILE_GREY, eave, 1.5, seg, x, y, z, rot)
  k.cyl(WOOD_RED2, eave * 0.62, eave * 0.62, 1.3, seg, x, y + 1.0, z, rot)
  k.cone(TILE_GREY2, eave * 0.78, 1.9, seg, x, y + 2.2, z, rot)
  if (octagon) {
    k.cyl(WOOD_RED2, eave * 0.42, eave * 0.42, 1.0, seg, x, y + 3.6, z, rot)
    k.cone(TILE_GREY, eave * 0.56, 1.7, seg, x, y + 4.4, z, rot)
  }
  const top = octagon ? y + 6.0 : y + 4.0
  k.cyl(0xc9a64a, 0.14, 0.05, 1.1, 6, x, top, z)
  k.ball(0xc9a64a, 0.22, x, top + 0.3, z, 6, 4)
}

const STAIR_A = 0x6c7a7b
const STAIR_B = 0x7a8888
const STAIR_NOSE = 0x9fa9a6
const PARAPET = 0x87908c
const PARAPET_CAP = 0xa4aba5

/**
 * 楔形实心桥台（s ∈ [a, z]）：侧立面为梯形——底 BED_Y、顶 = deckFloor − drop 顺坡直线，
 * 宽 w 一次挤出（两侧即平整挡土墙，无锯齿）。局部 +z 顺桥。
 */
function wedgeAbutment(k: Kit, d: MldLineDeck, a: number, z: number, w: number, drop: number, c: number): void {
  const f = frame(d, a)
  const y0 = deckFloor(d, a) - drop
  const y1 = deckFloor(d, z) - drop
  const shape = new THREE.Shape()
  shape.moveTo(0, BED_Y)
  shape.lineTo(z - a, BED_Y)
  shape.lineTo(z - a, Math.max(BED_Y + 0.1, y1))
  shape.lineTo(0, Math.max(BED_Y + 0.1, y0))
  shape.closePath()
  // 形状 x = 顺桥 s → 局部 z；挤出 z ∈ [0, w] → 局部 x ∈ [−w/2, w/2]
  const g = new THREE.ExtrudeGeometry(shape, { depth: w, bevelEnabled: false, steps: 1, curveSegments: 1 })
  g.rotateY(-Math.PI / 2).translate(w / 2, 0, 0)
  k.geo(c, g, f.x, 0, f.z, f.ry)
}

/**
 * 风雨桥一端台阶引桥：楔形桥台 + 逐级青灰踏步（踏面中点 = 碰撞坡面高，双色交替 + 浅色前沿压条）
 * + 两侧连续石栏板（压顶 + 红木扶手）+ 约 2 m 一根望柱（两端大望柱），与廊桥起点 r0 处红柱平齐衔接。
 */
function windRainStair(k: Kit, d: MldLineDeck, a: number, z: number, o: number): void {
  const climbs = deckFloor(d, z) > deckFloor(d, a)
  wedgeAbutment(k, d, a, z, o * 2 - 0.1, 0.32, STONE_GREY)
  const n = Math.max(1, Math.round((z - a) / 0.32))
  const t = (z - a) / n
  const sw = o * 2 - 0.62
  for (let i = 0; i < n; i++) {
    const s0 = a + i * t
    const s1 = s0 + t
    const sm = (s0 + s1) / 2
    const f = frame(d, sm)
    const top = deckFloor(d, sm) + 0.02
    const bot = Math.min(deckFloor(d, s0), deckFloor(d, s1)) - 0.36
    k.block(i % 2 ? STAIR_A : STAIR_B, sw, top - bot, t + 0.02, f.x, bot, f.z, f.ry)
    // 前沿（低侧）压条
    const sf = climbs ? s0 + 0.04 : s1 - 0.04
    const e = frame(d, sf)
    k.box(STAIR_NOSE, sw, 0.035, 0.08, e.x, top + 0.0, e.z, e.ry)
  }
  for (const side of [-1, 1]) {
    const lat = side * (o - 0.2)
    run(k, d, a, z, lat, PARAPET, 0.3, 1.25, 0.25)
    run(k, d, a, z, lat, PARAPET_CAP, 0.4, 0.1, 0.92)
    run(k, d, a, z, lat, WOOD_RED2, 0.18, 0.1, 1.02)
    run(k, d, a, z, side * (o - 0.02), STONE_CAP, 0.14, 0.24, -0.2)
  }
  const m = Math.max(1, Math.round((z - a) / 2.0))
  for (let i = 0; i <= m; i++) {
    const f = frame(d, a + ((z - a) * i) / m)
    const big = i === 0 || i === m
    const pw = big ? 0.6 : 0.44
    const ph = big ? 1.5 : 1.22
    for (const side of [-1, 1]) {
      const x = f.x + f.nx * side * (o - 0.2)
      const zz = f.z + f.nz * side * (o - 0.2)
      k.block(PARAPET_CAP, pw, ph, pw, x, f.y - 0.12, zz, f.ry)
      k.cone(STONE_CAP, pw * 0.78, big ? 0.42 : 0.28, 4, x, f.y - 0.12 + ph, zz, f.ry + Math.PI / 4)
    }
  }
}

function windRainBridge(b: ParkBuild, d: MldLineDeck): void {
  const k = b.solid.bridges
  const L = d.length
  const r0 = d.rampStart
  const r1 = L - d.rampEnd
  const o = d.outerHalf
  // 廊桥桥面板（红褐木）
  runAll(k, d, 0, WOOD_RED, o * 2, 0.45, -0.22, r0, r1)
  // 两端青灰条石台阶引桥：实心楔形桥台（自湖底起，顶面顺坡，两侧即干净挡土墙）+ 逐级踏步 + 连续石栏板 + 望柱 + 红木扶手
  for (const [a, z] of [[0, r0], [r1, L]] as const) windRainStair(k, d, a, z, o)
  // 5 座青灰条石方墩 + 5 座重檐桥亭（中为八角）
  // 恒等模式保留测绘原公式（逐位一致）；规划模式按甲板长度参数化（SCALE-PLAN §1.5：L=66 时 15/24/33/42/51 m）。
  const pierStep = Math.min(9, Math.max(4, (r1 - r0 - 4) / 4))
  const pierS = PLAN_ENABLED
    ? [0, 1, 2, 3, 4].map(i => L / 2 + (i - 2) * pierStep)
    : [0, 1, 2, 3, 4].map(i => 6.4 + (80.1 * (i + 1)) / 6)
  pierS.forEach((s, i) => {
    const f = frame(d, s)
    k.block(STONE_GREY, o * 2 + 0.6, d.deckY - 0.45 - BED_Y, 4.2, f.x, BED_Y, f.z, f.ry)
    k.block(STONE_CAP, o * 2 + 1.0, 0.35, 4.6, f.x, d.deckY - 0.8, f.z, f.ry)
    // 分水尖
    for (const side of [-1, 1]) {
      k.block(STONE_GREY, 2.6, d.deckY - 1.2 - BED_Y, 2.6, f.x + f.nx * side * (o + 0.3), BED_Y, f.z + f.nz * side * (o + 0.3), f.ry + Math.PI / 4)
    }
    // 亭顶压在长廊屋脊（+4.8）之上：下檐 +4.2 起，方亭内切半宽 3.5 > 廊檐 3.43。
    pavilionRoof(k, f.x, d.deckY + 4.2, f.z, f.ry, i === 2, i === 2 ? 5.6 : 5.0)
    for (const [ls, lt] of [[-1.9, -1], [-1.9, 1], [1.9, -1], [1.9, 1]] as const) {
      k.cyl(WOOD_RED2, 0.17, 0.17, 4.3, 6, f.x + f.dx * ls + f.nx * lt * (o - 0.2), d.deckY, f.z + f.dz * ls + f.nz * lt * (o - 0.2))
    }
    // 亭四角暖红灯笼
    for (const [ls, lt] of [[-1.8, -1], [-1.8, 1], [1.8, -1], [1.8, 1]] as const) {
      const lx = f.x + f.dx * ls + f.nx * lt * (o - 0.2)
      const lz = f.z + f.dz * ls + f.nz * lt * (o - 0.2)
      b.neon.box(LANTERN, 0.32, 0.42, 0.32, lx, d.deckY + 2.9, lz, f.ry)
      b.glows.add(lx, d.deckY + 2.85, lz, 0xff6a40, 1.1, i * 0.2)
    }
  })
  // 长廊：红褐柱、美人靠、双坡青灰瓦顶
  posts(k, d, o - 0.2, 2.4, WOOD_RED2, 0.28, 3.3, r0, r1, true)
  for (const side of [-1, 1]) {
    runAll(k, d, side * (o - 0.55), WOOD_RED, 0.5, 0.08, 0.48, r0, r1)
    runAll(k, d, side * (o - 0.18), WOOD_RED2, 0.1, 0.6, 0.8, r0, r1)
    runAll(k, d, side * (o - 0.2), WOOD_RED2, 0.24, 0.24, 3.25, r0, r1)
  }
  // 两坡青灰瓦屋面（顺桥分段的倾斜板，屋脊 +4.8、檐口 +3.2）+ 屋脊
  gableRoof(k, d, r0, r1, o * 0.5, o * 1.25, 4.0, 0.42, TILE_GREY, 0.14)
  runAll(k, d, 0, TILE_GREY2, 0.3, 0.3, 4.85, r0, r1)
  // 廊下红灯
  for (let s = r0 + 2.4; s < r1; s += 4.8) {
    const f = frame(d, s)
    for (const side of [-1, 1]) {
      const lx = f.x + f.nx * side * (o - 0.4)
      const lz = f.z + f.nz * side * (o - 0.4)
      b.neon.box(LANTERN, 0.26, 0.34, 0.26, lx, d.deckY + 2.85, lz)
      b.glows.add(lx, d.deckY + 2.8, lz, 0xff6a40, 0.8, s * 0.05)
    }
  }
  endSigns(b, k, d, 'windRain', 2.6, 0.65, 3.6, r0 + 0.3)
  // 古画舫（1.3×）：泊在中央通航孔前方约 14 m 的桥西南开阔水面（朝 4 号机位一侧 = 法向 z 分量为正），
  // 船身与视线成 ≈ 50° 斜角（3/4 侧影）；该侧水域不够时退到 10 m，再退到另一侧。
  const mid = frame(d, (pierS[1] + pierS[2]) / 2)
  const SC = 1.3
  const pref = mid.nz > 0 ? 1 : -1
  place: for (const side of [pref, -pref]) {
    for (const off of [14, 10]) {
      const hx = mid.x + mid.nx * side * off
      const hz = mid.z + mid.nz * side * off
      const yaw = mid.ry + 0.85 * side
      const ex = Math.sin(yaw) * 7.2 * SC
      const ez = Math.cos(yaw) * 7.2 * SC
      const bx = Math.cos(yaw) * 2.6 * SC
      const bz = -Math.sin(yaw) * 2.6 * SC
      const pts = [[hx, hz], [hx + ex, hz + ez], [hx - ex, hz - ez], [hx + bx, hz + bz], [hx - bx, hz - bz]]
      if (!pts.every(([px, pz]) => isWater(px, pz))) continue
      huafang(b, hx, WATER_Y, hz, yaw, SC)
      break place
    }
  }
}

// ── 九孔桥 ──────────────────────────────────────────────────────────────

/** 一孔拱的拱肩（矩形减半圆，沿桥向 span、厚 depth）。 */
function archBay(span: number, height: number, depth: number): THREE.BufferGeometry {
  const r = span / 2 - 0.25
  const sh = new THREE.Shape()
  sh.moveTo(-span / 2, 0)
  sh.lineTo(-r, 0)
  sh.absarc(0, 0, r, Math.PI, 0, true)
  sh.lineTo(span / 2, 0)
  sh.lineTo(span / 2, height)
  sh.lineTo(-span / 2, height)
  sh.closePath()
  const g = new THREE.ExtrudeGeometry(sh, { depth, bevelEnabled: false, curveSegments: 7 })
  g.translate(0, 0, -depth / 2)
  return g
}

function nineArchBridge(b: ParkBuild, d: MldLineDeck): void {
  const k = b.solid.bridges
  const L = d.length
  const r0 = d.rampStart
  const r1 = L - d.rampEnd
  const o = d.outerHalf
  runAll(k, d, 0, WHITE_STONE, o * 2, 0.4, -0.2)
  // 9 孔白石半圆拱（跨度随桥净跨 r1 - r0 均分 9 孔，恒等时与原值一致）
  const spring = WATER_Y + 0.25
  const span = (r1 - r0) / 9
  const archH = d.deckY - 0.4 - spring
  for (let i = 0; i < 9; i++) {
    const f = frame(d, r0 + span * (i + 0.5))
    // ExtrudeGeometry 面朝 +z、拱沿 x：转到桥向（局部 x = 切向）。
    k.geo(WHITE_STONE, archBay(span + 0.02, archH, o * 2), f.x, spring, f.z, f.ry - Math.PI / 2)
    const p = frame(d, r0 + span * i)
    k.block(WHITE_STONE, o * 2, spring - BED_Y, 0.9, p.x, BED_Y, p.z, p.ry)
  }
  const pe = frame(d, r1)
  k.block(WHITE_STONE, o * 2, spring - BED_Y, 0.9, pe.x, BED_Y, pe.z, pe.ry)
  // 两端引桥实心白石台
  for (const [a, z] of [[0, r0], [r1, L]] as const) {
    const f = frame(d, (a + z) / 2)
    const top = Math.min(deckFloor(d, a), deckFloor(d, z)) - 0.35
    if (top > BED_Y) k.block(WHITE_STONE, o * 2, top - BED_Y, z - a, f.x, BED_Y, f.z, f.ry)
  }
  // 白石栏板 + 望柱：每 5 档柱顶青铜宫灯、每 4 档莲瓣宝珠、其余四瓣莲蕾，呼应全湖夜游
  for (const side of [-1, 1]) runAll(k, d, side * (o - 0.12), WHITE_STONE, 0.22, 0.75, 0.38)
  const jn = Math.max(1, Math.round(L / 2.2))
  for (let i = 0; i <= jn; i++) {
    const f = frame(d, (L * i) / jn)
    for (const side of [-1, 1]) {
      const x = f.x + f.nx * (o - 0.12) * side
      const z = f.z + f.nz * (o - 0.12) * side
      k.block(WHITE_STONE, 0.3, 1.0, 0.3, x, f.y, z, f.ry)
      if (i % 5 === 0) palaceLantern(b, x, f.y + 1.0, z, f.ry, 0.8)
      else if (i % 4 === 0) lotusFinial(k, x, f.y + 1.0, z, f.ry, 0.11)
      else k.cone(WHITE_STONE, 0.14, 0.12, 4, x, f.y + 1.0, z, f.ry + Math.PI / 4)
    }
  }
  // 深棕木构廊 + 双坡深色瓦顶
  posts(k, d, o - 0.35, 3.0, DARK_BROWN, 0.22, 2.9, r0, r1, true)
  for (const side of [-1, 1]) {
    runAll(k, d, side * (o - 0.35), DARK_BROWN, 0.2, 0.22, 2.85, r0, r1)
  }
  // 双坡深色瓦顶：屋脊 +4.28、檐口 +2.72（柱顶 2.9 处板底 ≈ 3.0）
  gableRoof(k, d, r0, r1, o * 0.52, o * 1.25, 3.5, 0.5, DARK_TILE, 0.12, 0.6)
  runAll(k, d, 0, 0x2a2420, 0.25, 0.25, 4.3, r0, r1)
  for (let s = r0 + 3; s < r1; s += 6) {
    const f = frame(d, s)
    b.neon.box(0xffc070, 0.24, 0.3, 0.24, f.x, d.deckY + 2.7, f.z)
    b.glows.add(f.x, d.deckY + 2.65, f.z, 0xffc080, 0.8, s * 0.07)
  }
  endSigns(b, k, d, 'nineArch', 1.8, 0.45, 3.1, r0 + 0.2)
}

// ── 彩虹桥 ──────────────────────────────────────────────────────────────

function rainbowBridge(b: ParkBuild, d: MldLineDeck): void {
  const k = b.solid.bridges
  const mob = b.toon.tier !== 'desktop'
  const L = d.length
  const r0 = d.rampStart
  const r1 = L - d.rampEnd
  const o = d.outerHalf
  runAll(k, d, 0, SLAB_RED, o * 2, 0.45, -0.22)
  // 石板接缝
  for (let s = 1; s < L; s += 1.5) run(k, d, s, s + 0.06, 0, 0x6a3626, o * 2 - 0.3, 0.02, 0.005)
  // M4 青石压边线脚（桥面两侧边石，上下两道）+ 暖金地脚导引微灯
  for (const side of [-1, 1]) {
    runAll(k, d, side * (o - 0.02), BLUESTONE, 0.14, 0.1, 0.02)
    runAll(k, d, side * (o + 0.01), BLUESTONE_L, 0.18, 0.06, -0.3)
  }
  for (let s = 1.5; s < L; s += mob ? 6 : 3) {
    const f = frame(d, s)
    for (const side of [-1, 1]) {
      const gx = f.x + f.nx * side * (o - 0.3)
      const gz = f.z + f.nz * side * (o - 0.3)
      b.neon.box(0xffd27a, 0.1, 0.05, 0.18, gx, f.y + 0.03, gz, f.ry)
      if (!mob) b.glows.add(gx, f.y + 0.06, gz, 0xffc060, 0.35, s * 0.13 + side)
    }
  }
  // 米白护栏（实心栏板 + 雕花腰线 + 压顶）
  for (const side of [-1, 1]) {
    runAll(k, d, side * (o - 0.12), CREAM, 0.24, 0.85, 0.42)
    runAll(k, d, side * (o - 0.12), 0xd9c9a8, 0.26, 0.3, 0.5)
    runAll(k, d, side * (o - 0.12), 0xfaf3e2, 0.32, 0.08, 0.9)
  }
  // 雕花栏柱：每 4 档柱顶青铜托 + 暖金灯球（neon + 柔晕），夜里与拱肋倒影合成发光彩虹圈
  const pn = Math.max(1, Math.round(L / 2.5))
  for (let i = 0; i <= pn; i++) {
    const f = frame(d, (L * i) / pn)
    const lamp = i % 4 === 0 || i === pn
    for (const side of [-1, 1]) {
      const x = f.x + f.nx * (o - 0.12) * side
      const z = f.z + f.nz * (o - 0.12) * side
      k.block(CREAM, 0.3, 0.82, 0.3, x, f.y, z, f.ry)
      k.block(0xfaf3e2, 0.38, 0.1, 0.38, x, f.y + 0.82, z, f.ry)
      if (lamp) {
        k.cyl(0x8a6a3a, 0.07, 0.09, 0.08, 6, x, f.y + 0.92, z)
        b.neon.ball(0xffd27a, 0.11, x, f.y + 1.1, z, 6, 4)
        b.glows.add(x, f.y + 1.1, z, 0xffc060, 0.8, i * 0.31 + side)
      }
    }
  }
  // 桥头雕花迎宾拱门石柱 + 复古球灯（桌面精雕）；移动档保留抱鼓石墩座
  for (const s of [0.6, L - 0.6]) {
    const f = frame(d, s)
    for (const side of [-1, 1]) {
      const x = f.x + f.nx * side * (o - 0.12)
      const z = f.z + f.nz * side * (o - 0.12)
      if (mob) {
        k.block(CREAM, 0.42, 0.45, 0.42, x, f.y, z, f.ry)
        k.ball(0xfaf3e2, 0.24, x, f.y + 0.62, z, 6, 4, 0.9, 0.55, 1)
      } else {
        k.block(CREAM, 0.5, 0.16, 0.5, x, f.y, z, f.ry)
        k.block(CREAM, 0.34, 1.7, 0.34, x, f.y + 0.16, z, f.ry)
        k.block(0xfaf3e2, 0.42, 0.1, 0.42, x, f.y + 1.0, z, f.ry)
        k.block(0xfaf3e2, 0.46, 0.1, 0.46, x, f.y + 1.86, z, f.ry)
        k.cone(CREAM, 0.24, 0.14, 4, x, f.y + 1.96, z, f.ry + Math.PI / 4)
        k.cyl(0x8a6a3a, 0.09, 0.12, 0.1, 6, x, f.y + 2.1, z)
        b.neon.ball(0xffd27a, 0.15, x, f.y + 2.32, z, 6, 4)
        b.glows.add(x, f.y + 2.32, z, 0xffc060, 1.0, s * 0.07 + side)
      }
    }
    // 迎宾拱门横枋（跨步道，净空 > 1.8 m）+ 鎏金压脊
    if (!mob) {
      k.box(CREAM, (o - 0.12) * 2, 0.14, 0.16, f.x, f.y + 1.9, f.z, f.ry)
      k.box(GILD, (o - 0.12) * 2 + 0.1, 0.05, 0.2, f.x, f.y + 1.99, f.z, f.ry)
    }
  }
  // 两侧各 3 道七彩拱肋（外红 → 内紫 6 条同心色带，每条 0.15 m）+ 米白墩
  // M4：多色平滑光带（neon 弧）+ 拱顶鎏金横撑桁架 + 吊杆底端金属法兰座（桌面精雕）
  const span = (r1 - r0) / 3
  const BANDS = [0xe8262a, 0xf28a1e, 0xf6d21e, 0x3cb44a, 0x2a78e0, 0x8a3ab8] as const
  for (let i = 0; i < 3; i++) {
    const f = frame(d, r0 + span * (i + 0.5))
    // 外圈（红）顶贴桥面板底，0.15π..0.85π 弧段两脚落到水面（rad·sin0.15π ≈ 0.45 rad）。
    const rad = span / 2
    const cy = d.deckY - 0.45 - rad
    for (const side of [-1, 1]) {
      BANDS.forEach((c, j) => {
        // 外两环（红 / 橙）轮廓最显眼，加密弧段求顺滑；内环保持 16 段省面。
        const g = new THREE.TorusGeometry(rad - 0.075 - j * 0.15, 0.085, 4, j < 2 ? 22 : 16, Math.PI * 0.7).rotateZ(Math.PI * 0.15)
        k.geo(c, g, f.x + f.nx * side * (o - 0.05), cy, f.z + f.nz * side * (o - 0.05), f.ry - Math.PI / 2)
      })
      if (!mob) {
        const lg = new THREE.TorusGeometry(rad - 0.45, 0.035, 3, 18, Math.PI * 0.7).rotateZ(Math.PI * 0.15)
        b.neon.geo(0xffe9b0, lg, f.x + f.nx * side * (o - 0.05), cy, f.z + f.nz * side * (o - 0.05), f.ry - Math.PI / 2)
      }
      // 垂直吊杆：拱肋 → 桥面板底，拱脚侧长、拱顶侧短，底端金属节点
      for (const t of [0.2, 0.32, 0.68, 0.8]) {
        const th = Math.PI * t
        const hf = frame(d, r0 + span * (i + 0.5) + rad * Math.cos(th))
        const yb = cy + rad * Math.sin(th)
        const hx = hf.x + hf.nx * side * (o - 0.05)
        const hz = hf.z + hf.nz * side * (o - 0.05)
        k.block(0x7a6a4a, 0.055, d.deckY - 0.45 - yb, 0.055, hx, yb, hz, hf.ry)
        k.box(0x8a7a54, 0.13, 0.13, 0.13, hx, yb + 0.06, hz, hf.ry)
        if (!mob) {
          k.box(0x8a7a54, 0.2, 0.05, 0.2, hx, d.deckY - 0.47, hz, hf.ry)
          k.cone(BRONZE_D, 0.06, 0.09, 4, hx, d.deckY - 0.59, hz, hf.ry)
        }
      }
    }
    // 拱顶鎏金连接横撑桁架：上下弦 + 腹杆，横跨两舷拱肋
    if (!mob) {
      const tl = (o - 0.05) * 2
      k.box(GILD, tl, 0.07, 0.07, f.x, d.deckY - 0.52, f.z, f.ry)
      k.box(GILD, tl, 0.07, 0.07, f.x, d.deckY - 0.78, f.z, f.ry)
      for (const [t, rz] of [[-0.6, 0.7], [-0.3, -0.7], [0, 0.7], [0.3, -0.7], [0.6, 0.7]] as const) {
        k.box(GILD_BRIGHT, 0.34, 0.06, 0.06, f.x + f.nx * t * o, d.deckY - 0.65, f.z + f.nz * t * o, f.ry, 0, rz)
      }
    }
  }
  for (let i = 0; i <= 3; i++) {
    const p = frame(d, r0 + span * i)
    k.block(CREAM, o * 2 - 0.2, d.deckY - 0.45 - BED_Y, 1.0, p.x, BED_Y, p.z, p.ry)
    // 墩顶线脚 + 入水分水尖
    k.block(0xfaf3e2, o * 2, 0.18, 1.3, p.x, d.deckY - 0.63, p.z, p.ry)
    for (const side of [-1, 1]) {
      k.cone(0xe2d7bd, 0.4, WATER_Y + 0.3 - BED_Y, 4, p.x + p.nx * side * (o - 0.1), BED_Y, p.z + p.nz * side * (o - 0.1), p.ry + Math.PI / 4)
    }
  }
  for (const [a, z] of [[0, r0], [r1, L]] as const) {
    const f = frame(d, (a + z) / 2)
    const top = Math.min(deckFloor(d, a), deckFloor(d, z)) - 0.4
    if (top > BED_Y) k.block(CREAM, o * 2 - 0.2, top - BED_Y, z - a, f.x, BED_Y, f.z, f.ry)
  }
  endSigns(b, k, d, 'rainbow', 1.6, 0.4, 0.9, 0.6, o + 1.2, CREAM)
}

// ── 翡翠湾桥 + 4 条白色浮桥 ───────────────────────────────────────────────

function emeraldBridge(b: ParkBuild, d: MldLineDeck): void {
  const k = b.solid.bridges
  const mob = b.toon.tier !== 'desktop'
  const o = d.outerHalf
  const L = d.length
  const r0 = d.rampStart
  const r1 = L - d.rampEnd
  slab(k, d, 0xd9d4c8, o, 0.4, -0.2)
  // 雕花石栏：收腰望柱（下枋 + 收腰 + 枋帽）+ 莲瓣宝珠柱头；桥头 / 中段柱顶青铜宫灯
  const lat = o - 0.1
  const n = Math.max(1, Math.round(L / 2.4))
  const lampI = new Set([0, Math.round(n / 2), n])
  const ss: number[] = []
  const lampXZ: Array<readonly [number, number]> = []
  for (let i = 0; i <= n; i++) {
    const s = (L * i) / n
    ss.push(s)
    const f = frame(d, s)
    for (const side of [-1, 1]) {
      const x = f.x + f.nx * lat * side
      const z = f.z + f.nz * lat * side
      const y = deckSurface(d, s, lat * side)
      k.block(WHITE_STONE, 0.26, 0.5, 0.26, x, y, z, f.ry)
      k.block(WHITE_STONE, 0.19, 0.28, 0.19, x, y + 0.5, z, f.ry)
      k.block(STONE_CAP, 0.32, 0.08, 0.32, x, y + 0.78, z, f.ry)
      // M4 双层莲瓣须弥基座：下枋 + 仰莲 + 覆莲（桌面精雕）
      if (!mob) {
        k.block(WHITE_STONE, 0.36, 0.1, 0.36, x, y, z, f.ry)
        k.cone(WHITE_STONE, 0.2, 0.1, 4, x, y + 0.42, z, f.ry + Math.PI / 4)
        k.cyl(WHITE_STONE, 0.13, 0.2, 0.09, 4, x, y + 0.7, z, f.ry + Math.PI / 4)
      }
      if (lampI.has(i)) {
        if (mob) palaceLantern(b, x, y + 0.86, z, f.ry)
        else {
          hexPalaceLantern(b, x, y + 0.86, z, f.ry)
          lampXZ.push([x, z])
        }
      } else lotusFinial(k, x, y + 0.86, z, f.ry, 0.09)
    }
  }
  // 望柱间镂空花窗栏板：底枋 + 上枋 + 双竖棂，平跨段中心嵌海棠雕件 + 回纹钩头
  for (let i = 0; i < n; i++) {
    const a = ss[i] + 0.18
    const z2 = ss[i + 1] - 0.18
    const fm = frame(d, (ss[i] + ss[i + 1]) / 2)
    const flat = fm.y >= d.deckY - 0.01
    for (const side of [-1, 1]) {
      run(k, d, a, z2, lat * side, WHITE_STONE, 0.14, 0.12, 0.14)
      run(k, d, a, z2, lat * side, WHITE_STONE, 0.14, 0.08, 0.68)
      for (const t of [0.3, 0.7]) {
        const sv = ss[i] + (ss[i + 1] - ss[i]) * t
        const f = frame(d, sv)
        k.block(WHITE_STONE, 0.07, 0.44, 0.07, f.x + f.nx * lat * side, deckSurface(d, sv, lat * side) + 0.2, f.z + f.nz * lat * side, f.ry)
      }
      if (flat) {
        k.box(STONE_CAP, 0.05, 0.2, 0.2, fm.x + fm.nx * lat * side, fm.y + 0.42, fm.z + fm.nz * lat * side, fm.ry, Math.PI / 4)
      }
      // M4 回纹钩头（两端交圈）+ 平跨海棠四瓣栏心
      if (!mob) {
        for (const [t, yy] of [[0.1, 0.58], [0.9, 0.24]] as const) {
          const sv = ss[i] + (ss[i + 1] - ss[i]) * t
          const f = frame(d, sv)
          k.box(WHITE_STONE, 0.05, 0.07, 0.2, f.x + f.nx * lat * side, deckSurface(d, sv, lat * side) + yy, f.z + f.nz * lat * side, f.ry)
        }
        if (flat) {
          const cx = fm.x + fm.nx * lat * side
          const cz = fm.z + fm.nz * lat * side
          for (const [du, dv] of [[0.15, 0], [-0.15, 0], [0, 0.15], [0, -0.15]] as const) {
            k.box(STONE_CAP, 0.045, 0.1, 0.1, cx + fm.dx * du, fm.y + 0.42 + dv, cz + fm.dz * du, fm.ry, Math.PI / 4)
          }
        }
      }
    }
  }
  // 扶手压顶线脚（通长）
  for (const side of [-1, 1]) runAll(k, d, lat * side, STONE_CAP, 0.34, 0.09, 0.82)
  // 入水石砌桥墩：墩顶线脚 + 分水尖；墩间弧形拱券肋（椭圆券，券脚入水、券顶贴桥底板）
  // M4：放射状券石（voussoirs）+ 拱心雕花挂石 + 水线青苔分水台（桌面精雕）
  const pierN = 4
  const step = (r1 - r0) / pierN
  const spring = WATER_Y - 0.1
  const rise = d.deckY - 0.4 - spring
  for (let i = 0; i <= pierN; i++) {
    const f = frame(d, r0 + step * i)
    k.block(0xc9c4b8, o * 2 - 0.3, d.deckY - 0.4 - BED_Y, 0.8, f.x, BED_Y, f.z, f.ry)
    k.block(STONE_CAP, o * 2 - 0.1, 0.18, 1.1, f.x, d.deckY - 0.58, f.z, f.ry)
    for (const side of [-1, 1]) {
      k.cone(0xb8b3a6, 0.42, WATER_Y + 0.35 - BED_Y, 4, f.x + f.nx * side * (o - 0.15), BED_Y, f.z + f.nz * side * (o - 0.15), f.ry + Math.PI / 4)
    }
    if (!mob) {
      k.block(MOSS_STONE, o * 2 + 0.2, 0.22, 1.25, f.x, WATER_Y - 0.12, f.z, f.ry)
      k.block(MOSS_DARK, o * 2 + 0.4, 0.12, 1.45, f.x, WATER_Y - 0.24, f.z, f.ry)
    }
    if (i < pierN) {
      const m = frame(d, r0 + step * (i + 0.5))
      const rad = (step - 0.8) / 2
      for (const side of [-1, 1]) {
        const g = new THREE.TorusGeometry(rad, 0.07, 3, 7, Math.PI)
        g.scale(1, rise / rad, 1)
        k.geo(STONE_CAP, g, m.x + m.nx * side * (o - 0.04), spring, m.z + m.nz * side * (o - 0.04), m.ry - Math.PI / 2)
        if (!mob) {
          const ox = m.x + m.nx * side * (o - 0.04)
          const oz = m.z + m.nz * side * (o - 0.04)
          const ryA = m.ry - Math.PI / 2
          const dth = 0.06 * Math.PI
          for (let j = 0; j < 7; j++) {
            const th = Math.PI * (0.14 + 0.12 * j)
            const u = (rad + 0.09) * Math.cos(th)
            const v = (rise + 0.09) * Math.sin(th)
            const al = Math.atan2(rise * Math.cos(th), -rad * Math.sin(th))
            const chord = Math.hypot(rad * (Math.cos(th - dth) - Math.cos(th + dth)), rise * (Math.sin(th + dth) - Math.sin(th - dth)))
            const key = j === 3
            k.box(key ? STONE_CAP : 0xd6d1c4, chord * (key ? 1.04 : 0.9), key ? 0.27 : 0.2, 0.12, ox + m.dx * u, spring + v, oz + m.dz * u, ryA, 0, al)
          }
          k.box(STONE_CAP, 0.13, 0.13, 0.1, ox, spring + rise - 0.17, oz, ryA, 0, Math.PI / 4)
          for (const e of [-1, 1]) {
            k.box(MOSS_DARK, 0.46, 0.18, 0.14, ox + m.dx * e * rad * 0.92, WATER_Y - 0.03, oz + m.dz * e * rad * 0.92, m.ry)
          }
        }
      }
    }
  }
  // 桥身腰线石雕（平跨两侧通长）+ M4 雕刻云纹腰线团（桌面精雕）
  for (const side of [-1, 1]) run(k, d, r0, r1, side * o, 0xa8a396, 0.12, 0.14, -0.52)
  if (!mob) {
    for (let s = r0 + 1.2; s < r1 - 0.5; s += 2.4) {
      const f = frame(d, s)
      for (const side of [-1, 1]) {
        const cx = f.x + f.nx * side * (o + 0.02)
        const cz = f.z + f.nz * side * (o + 0.02)
        k.box(CLOUD_STONE, 0.06, 0.16, 0.16, cx, f.y - 0.52, cz, f.ry, Math.PI / 4)
        k.box(CLOUD_STONE, 0.06, 0.12, 0.12, cx + f.dx * 0.14, f.y - 0.5, cz + f.dz * 0.14, f.ry, Math.PI / 4)
        k.box(CLOUD_STONE, 0.05, 0.06, 0.3, cx - f.dx * 0.18, f.y - 0.55, cz - f.dz * 0.18, f.ry)
      }
    }
  }
  for (const [a, z] of [[0, r0], [r1, L]] as const) {
    const f = frame(d, (a + z) / 2)
    const top = Math.min(deckFloor(d, a), deckFloor(d, z)) - 0.35
    if (top > BED_Y) k.block(0xc9c4b8, o * 2 - 0.3, top - BED_Y, z - a, f.x, BED_Y, f.z, f.ry)
  }
  // M4 桥头四座汉白玉抱鼓石 + 宫灯灵湖水影（桌面精雕）
  if (!mob) {
    for (const s of [0.5, L - 0.5]) {
      const f = frame(d, s)
      for (const side of [-1, 1]) {
        const x = f.x + f.nx * side * (o + 0.45)
        const z = f.z + f.nz * side * (o + 0.45)
        const gy = groundHeight(x, z)
        k.block(WHITE_STONE, 0.55, 0.18, 0.8, x, gy, z, f.ry)
        k.block(WHITE_STONE, 0.4, 0.22, 0.62, x, gy + 0.18, z, f.ry)
        k.cyl(WHITE_STONE, 0.3, 0.3, 0.16, 10, x, gy + 0.62, z, f.ry + Math.PI / 2, Math.PI / 2)
        k.ball(0xf6f2e8, 0.09, x + f.nx * side * 0.1, gy + 0.62, z + f.nz * side * 0.1, 6, 4)
        b.extra.push({ kind: 'circle', x, z, r: 0.4, label: 'bridge-drum' })
      }
    }
    for (const [lx, lz] of lampXZ) {
      const water = isWater(lx, lz)
      const py = water ? WATER_Y + 0.04 : groundHeight(lx, lz) + 0.06
      const sz = water ? 2.6 : 1.6
      b.pools.plane(0xffb858, sz, sz, lx, py, lz, 0, -Math.PI / 2)
      if (water) b.glows.add(lx, WATER_Y + 0.12, lz, 0xffb060, 1.4, (lx + lz) * 0.03)
    }
  }
}

function pontoon(b: ParkBuild, d: MldLineDeck): void {
  const k = b.solid.bridges
  const o = d.outerHalf
  // 跳板：陆上段贴地平铺，入水后下坡到浮箱（防滑条只铺坡段）
  runAll(k, d, 0, 0xcfcac0, o * 2, 0.3, -0.15, 0, d.rampStart)
  for (let s = deckLandRun(d) + 0.3; s < d.rampStart; s += 0.6) run(k, d, s, s + 0.1, 0, 0x9a968e, o * 2 - 0.2, 0.03, 0.01)
  // 白色浮箱板（2 m 一节，留缝）+ 灰色浮体
  for (let s = d.rampStart; s < d.length - 0.1; s += 2.05) {
    const e = Math.min(d.length, s + 1.95)
    run(k, d, s, e, 0, 0xf7f7f4, o * 2, 0.22, -0.11)
    run(k, d, s, e, 0, 0x8d9496, o * 2 - 0.3, 0.45, -0.42)
  }
  // 系缆桩 + 端头白栏
  for (let s = d.rampStart + 2; s < d.length; s += 6) {
    const f = frame(d, s)
    for (const side of [-1, 1]) k.cyl(0x2f3438, 0.1, 0.1, 0.35, 6, f.x + f.nx * side * (o - 0.15), f.y, f.z + f.nz * side * (o - 0.15))
  }
  const end = frame(d, d.length - 0.15)
  k.block(0xffffff, o * 2, 0.9, 0.1, end.x, end.y, end.z, end.ry)
}

/** 翡翠湾西岸低石栏（浮桥处留阶梯缺口）。 */
function pontoonRail(b: ParkBuild): void {
  const k = b.solid.bridges
  const gaps = MLD_DECKS
    .filter((d): d is MldLineDeck => d.kind === 'line' && d.id.startsWith('pontoon-'))
    .map(d => d.axis[0][0])
  const shoreZ = (x: number) => MLD_PONTOON_SHORE(x) - 0.4
  const [xStart] = P(2, 123.5 + 0.241 * (2 + 0.7))
  const [xEnd] = P(40, 123.5 + 0.241 * (40 + 0.7))
  let x = Math.min(xStart, xEnd)
  const limit = Math.max(xStart, xEnd)
  const step = 2
  while (x < limit) {
    const nx = Math.min(limit, x + step)
    const mid = (x + nx) / 2
    if (!gaps.some(g => Math.abs(mid - g) < 1.6)) {
      const z0 = shoreZ(x)
      const z1 = shoreZ(nx)
      const zm = (z0 + z1) / 2
      const len = Math.hypot(nx - x, z1 - z0)
      const ry = Math.atan2(nx - x, z1 - z0)
      const y = groundHeight(mid, zm - 0.3) - 0.1
      k.block(0xd8d3c6, 0.28, 0.65, len, mid, y, zm, ry)
      k.block(0xe6e1d4, 0.36, 0.08, len, mid, y + 0.65, zm, ry)
    }
    x = nx
  }
}

// ── 峡谷桥 ──────────────────────────────────────────────────────────────

function canyonBridge(b: ParkBuild, d: MldLineDeck): void {
  const k = b.solid.bridges
  const o = d.outerHalf
  slab(k, d, BEIGE, o, 0.4, -0.2)
  for (let s = 0.6; s < d.length; s += 0.9) slab(k, d, 0xb8a27a, o - 0.1, 0.02, 0.005, s, s + 0.05)
  // 深棕粗壮仿木栏：粗方柱 + 两道粗横杆
  posts(k, d, o - 0.2, 1.8, FAUX_WOOD, 0.34, 1.2)
  for (const side of [-1, 1]) {
    runAll(k, d, side * (o - 0.2), FAUX_WOOD, 0.26, 0.24, 1.08)
    runAll(k, d, side * (o - 0.2), FAUX_WOOD, 0.22, 0.2, 0.55)
  }
  for (let s = d.rampStart; s <= d.length - d.rampEnd + 0.01; s += (d.length - d.rampStart - d.rampEnd) / 2) {
    const f = frame(d, s)
    k.block(0x6a4a34, o * 2 - 0.4, d.deckY - 0.4 - CHANNEL_BED_Y, 0.7, f.x, CHANNEL_BED_Y, f.z, f.ry)
  }
  // 「禁止攀爬」警示牌挂在两侧栏杆中段
  const m = frame(d, d.length / 2)
  for (const side of [-1, 1]) {
    b.sign.geo(0xffffff, atlasGeo('noClimb', 0.9), m.x + m.nx * side * (o - 0.02), m.y + 0.85, m.z + m.nz * side * (o - 0.02), m.ry + (side > 0 ? -Math.PI / 2 : Math.PI / 2))
  }
  endSigns(b, k, d, 'canyonBridge', 1.2, 0.3, 0.9, 0.4, o + 0.9, FAUX_WOOD)
}

// ── 海盗村栈道 + 6 孔白拱平台 ─────────────────────────────────────────────

function pirateDecks(b: ParkBuild, walk: MldLineDeck, plat: MldRectDeck): void {
  const k = b.solid.pirate
  const o = walk.outerHalf
  runAll(k, walk, 0, 0x8a6a48, o * 2, 0.3, -0.15)
  posts(k, walk, o - 0.1, 2.0, 0x4a3020, 0.18, 1.0)
  for (const side of [-1, 1]) runAll(k, walk, side * (o - 0.1), 0x5a3a26, 0.12, 0.12, 0.95)
  for (let s = walk.rampStart; s < walk.length; s += 3) {
    const f = frame(walk, s)
    for (const side of [-1, 1]) k.cyl(0x4a3020, 0.16, 0.16, walk.deckY - BED_Y, 6, f.x + f.nx * side * (o - 0.3), BED_Y, f.z + f.nz * side * (o - 0.3))
  }
  // 平台：白抹灰基座（自湖底起）+ 木甲板 + 四周 6 孔半圆拱
  const top = plat.deckY
  k.block(0xf1ede4, plat.hw * 2, top - 0.15 - BED_Y, plat.hd * 2, plat.x, BED_Y, plat.z, plat.rot)
  k.block(0x8a6a48, plat.hw * 2 + 0.2, 0.15, plat.hd * 2 + 0.2, plat.x, top - 0.15, plat.z, plat.rot)
  const pt = (lx: number, lz: number) =>
    plat.rot === 0 ? { x: plat.x + lx, z: plat.z + lz } : localToWorld(plat.x, plat.z, plat.rot, lx, lz)
  const archGeo = () => new THREE.CircleGeometry(0.9, 10, 0, Math.PI)
  for (const side of [-1, 1]) {
    for (let i = 0; i < 6; i++) {
      const a = pt(-plat.hw + (plat.hw * 2 * (i + 0.5)) / 6, side * (plat.hd + 0.02))
      const ry = plat.rot + (side > 0 ? 0 : Math.PI)
      k.geo(0x2c3a40, archGeo(), a.x, WATER_Y + 0.55, a.z, ry)
      k.plane(0x2c3a40, 1.8, 0.55, a.x, WATER_Y + 0.275, a.z, ry)
    }
  }
  // 栏杆（西侧栈道接口留空）
  const rail = (lx0: number, lz0: number, lx1: number, lz1: number) => {
    const p0 = pt(lx0, lz0)
    const p1 = pt(lx1, lz1)
    const len = Math.hypot(p1.x - p0.x, p1.z - p0.z)
    if (len < 0.05) return
    const ry = Math.atan2(p1.x - p0.x, p1.z - p0.z)
    k.block(0x5a3a26, 0.12, 0.12, len, (p0.x + p1.x) / 2, top + 0.9, (p0.z + p1.z) / 2, ry)
    const n = Math.max(1, Math.round(len / 2))
    for (let i = 0; i <= n; i++) k.block(0x4a3020, 0.16, 1.0, 0.16, p0.x + ((p1.x - p0.x) * i) / n, top, p0.z + ((p1.z - p0.z) * i) / n, ry)
  }
  const lx0 = -plat.hw + 0.1
  const lx1 = plat.hw - 0.1
  const lz0 = -plat.hd + 0.1
  const lz1 = plat.hd - 0.1
  rail(lx0, lz0, lx1, lz0)
  rail(lx0, lz1, lx1, lz1)
  rail(lx1, lz0, lx1, lz1)
  const wEnd = walk.axis[walk.axis.length - 1]
  const wLz =
    plat.rot === 0
      ? wEnd[1] - plat.z
      : (wEnd[0] - plat.x) * Math.sin(plat.rot) + (wEnd[1] - plat.z) * Math.cos(plat.rot)
  rail(lx0, lz0, lx0, wLz - walk.halfWidth - 0.2)
  rail(lx0, wLz + walk.halfWidth + 0.2, lx0, lz1)
}

// ── 古画舫 ──────────────────────────────────────────────────────────────

/**
 * 黄瓦画舫四坡顶（局部 cz 处、檐口高 y、半宽 w、长 len）：左右长坡 + 前后短坡 + 正脊 + 四角起翘。
 * 外挑不超 w + 0.06（画舫半宽 1.9 包络内）。
 */
function boatHipRoof(k: Kit, cz: number, len: number, y: number, w: number, c: number, ridge: number): void {
  // 左右坡：rz = −side·0.5 → 外沿下压（Rz(φ)·x̂ = (cosφ, sinφ, 0)）
  for (const side of [-1, 1]) k.box(c, w + 0.3, 0.14, len, side * (w / 2 - 0.1), y + 0.32, cz, 0, 0, side * -0.5)
  // 前后坡：Rx(θ)·ẑ = (0, −sinθ, cosθ)，朝 e·ẑ 下压取 θ = e·0.55
  for (const e of [-1, 1]) k.box(c, w * 1.25, 0.14, 0.9, 0, y + 0.3, cz + e * (len / 2 - 0.25), 0, e * 0.55, 0)
  k.box(ridge, 0.22, 0.24, Math.max(0.4, len - 1.0), 0, y + 0.78, cz)
  for (const e of [-1, 1]) k.box(ridge, 0.16, 0.42, 0.16, 0, y + 0.86, cz + e * (Math.max(0.4, len - 1.0) / 2))
  // 四角起翘（外端上挑）
  for (const side of [-1, 1]) for (const e of [-1, 1]) k.box(ridge, 0.62, 0.12, 0.18, side * (w - 0.25), y + 0.08, cz + e * (len / 2 - 0.12), 0, 0, side * 0.5)
}

/**
 * 黄瓦画舫（official_mandala_01：墨绿船身 + 金线 + 船头卷涡；红柱玻璃长舱，三段亮黄琉璃四坡顶——前亭低、中舱长、后亭重檐）。
 * 局部 +z = 船头；未缩放包络 |x| ≤ 1.9、|z| ≤ 7.25、顶高 ≈ 5.0（contract.MLD_CRUISE_BOAT 同源）。
 */
export function huafang(b: ParkBuild, x: number, y: number, z: number, yaw: number, sc = 1): void {
  const k = b.solid.mantuoluo.at(x, y, z, yaw, 0, 0, sc)
  const HULL = 0x1f5a52
  const HULL_D = 0x143d38
  const TRIM = 0xd8b040
  const RED = 0xb8352a
  const RED_D = 0x7a2418
  const ROOF = 0xf2c230
  const RIDGE = 0xd89a1c
  const GLASS = 0x8fb8c0
  // 船身：墨绿长舱底 + 吃水深色带 + 金线 + 朱红舷边 + 甲板
  k.box(HULL, 3.6, 1.1, 10.4, 0, 0.15, 0)
  k.box(HULL_D, 3.64, 0.3, 10.44, 0, -0.25, 0)
  for (const e of [-1, 1]) k.box(HULL, 2.55, 1.0, 2.55, 0, 0.25, e * 5.2, Math.PI / 4)
  k.box(TRIM, 3.7, 0.09, 10.5, 0, 0.6, 0)
  k.box(0x8a2a20, 3.75, 0.14, 10.6, 0, 0.72, 0)
  k.box(0x8a5a38, 3.4, 0.08, 10.2, 0, 0.78, 0)
  // 船尾上翘：Rx(θ)·ẑ = (0, −sinθ, cosθ)，朝 −ẑ 抬升取 θ = 0.5
  k.box(HULL, 1.2, 0.6, 1.6, 0, 0.75, -6.3, 0, 0.5)
  // 船头卷涡：上翘板 + 横卧卷筒（墨绿）+ 金色涡心（rz = π/2 的圆柱自基点沿 −x 伸出）
  k.box(HULL, 1.1, 0.5, 1.4, 0, 0.82, 6.2, 0, -0.6)
  k.cyl(HULL, 0.45, 0.45, 1.0, 10, 0.5, 1.3, 6.75, 0, 0, Math.PI / 2)
  k.cyl(TRIM, 0.22, 0.22, 1.06, 8, 0.53, 1.3, 6.75, 0, 0, Math.PI / 2)
  const y0 = 0.82
  // 前亭（船头侧，低檐四坡顶，敞开 + 朱红美人靠）
  for (const pz of [2.75, 4.6]) for (const px of [-1.45, 1.45]) k.cyl(RED, 0.1, 0.1, 2.75 - y0, 6, px, y0, pz)
  for (const px of [-1.45, 1.45]) k.box(RED_D, 0.07, 0.45, 1.85, px, y0 + 0.25, 3.68)
  k.box(RED_D, 2.9, 0.45, 0.07, 0, y0 + 0.25, 4.6)
  k.box(RED, 3.1, 0.18, 2.1, 0, 2.66, 3.68)
  boatHipRoof(k, 3.68, 2.4, 2.75, 1.7, ROOF, RIDGE)
  // 中舱（长玻璃舱：下裙板 + 通长玻璃 + 红柱分格）
  for (const pz of [-2.4, -0.8, 0.8, 2.4]) for (const px of [-1.5, 1.5]) k.cyl(RED, 0.11, 0.11, 2.95 - y0, 6, px, y0, pz)
  for (const px of [-1.5, 1.5]) {
    k.box(RED_D, 0.08, 0.6, 4.8, px, y0 + 0.3, 0)
    k.box(GLASS, 0.05, 1.2, 4.8, px, 2.05, 0)
  }
  k.box(RED, 3.2, 0.22, 5.0, 0, 2.86, 0)
  boatHipRoof(k, 0, 5.4, 2.95, 1.75, ROOF, RIDGE)
  // 后亭（船尾侧，重檐：下檐 + 小上檐）
  for (const pz of [-2.75, -4.6]) for (const px of [-1.5, 1.5]) k.cyl(RED, 0.11, 0.11, 3.1 - y0, 6, px, y0, pz)
  for (const px of [-1.5, 1.5]) k.box(RED_D, 0.07, 1.5, 1.85, px, y0 + 0.75, -3.68)
  k.box(RED, 3.2, 0.2, 2.1, 0, 3.0, -3.68)
  boatHipRoof(k, -3.68, 2.4, 3.1, 1.75, ROOF, RIDGE)
  k.block(RED, 1.6, 0.5, 1.2, 0, 3.6, -3.68)
  boatHipRoof(k, -3.68, 1.4, 4.0, 1.05, ROOF, RIDGE)
  k.ball(TRIM, 0.16, 0, 4.98, -3.68, 6, 4)
  // 檐下红灯笼（前亭 / 后亭四角）
  const c = Math.cos(yaw)
  const s = Math.sin(yaw)
  for (const [px, pz, py] of [[-1.6, 4.5, 2.3], [1.6, 4.5, 2.3], [-1.6, -4.5, 2.6], [1.6, -4.5, 2.6]] as const) {
    const wx = x + (px * c + pz * s) * sc
    const wz = z + (-px * s + pz * c) * sc
    b.neon.box(LANTERN, 0.28 * sc, 0.38 * sc, 0.28 * sc, wx, y + py * sc, wz)
    b.glows.add(wx, y + (py - 0.05) * sc, wz, 0xff6a40, 0.9 * sc, px * 0.1 + pz * 0.03)
  }
  // 中舱玻璃暖光（两舷各 3 扇，夜间点亮）
  const nk = b.neon.at(x, y, z, yaw, 0, 0, sc)
  for (const side of [-1, 1]) for (const pz of [-1.6, 0, 1.6]) nk.box(0xffc070, 0.04, 0.9, 1.4, side * 1.53, 2.05, pz)
}

// ── 入口 ────────────────────────────────────────────────────────────────

export function buildBridges(b: ParkBuild): void {
  for (const d of MLD_DECKS) {
    if (d.kind !== 'line') continue
    switch (d.id) {
      case 'windRainDong':
        windRainBridge(b, d)
        break
      case 'nineArch':
        nineArchBridge(b, d)
        break
      case 'rainbow':
        rainbowBridge(b, d)
        break
      case 'emeraldBay':
        emeraldBridge(b, d)
        break
      case 'canyonRafting':
        canyonBridge(b, d)
        break
      default:
        if (d.id.startsWith('pontoon-')) pontoon(b, d)
    }
  }
  pontoonRail(b)
  const walk = deckById('pirate-boardwalk')
  const plat = deckById('pirate-platform')
  if (walk?.kind === 'line' && plat?.kind === 'rect') pirateDecks(b, walk, plat)
  // R1b-6c 游湖码头黄瓦画舫：贴码头湖侧卵石栏靠泊，夸张放大 MLD_CRUISE_BOAT.scale 倍（泊位 / 包络 contract 同源，
  // lands-r1b6c 测试验泊位在水上、不压栈台）。
  const boat = MLD_CRUISE_BOAT
  huafang(b, boat.x, WATER_Y, boat.z, boat.yaw, boat.scale)
}
