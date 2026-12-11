/**
 * 威尼斯商店 `europe.venice` 高定 3D 秘殿装配器（sculpt.ts 参数化雕塑 × shaders.ts 统一 GLSL）。
 *
 * createVeniceScene：6.4m 挑高星夜穹顶穆拉诺秘殿。
 * - exteriorGroup：门前圣马可金翼面具神龛亭 + 三连拱门暖金彩窗欢迎幕（桌面 / 移动均 2 DC，进店隐藏门帘，移动档连神龛一起藏）。
 * - interiorGroup：仅进店 / 工坊开启时可见（平时 0 DC）。桌面 7 DC ≤18k△ / 移动 5 DC ≤9k△：
 *   殿堂主批（八角收口围墙 + 水磨石地面 + 星夜穹顶 + 螺旋柱 + 面具展廊 + 熔炉窑体 + 里亚托桥 + 总督圣坛 + 吊灯骨架）、
 *   穆拉诺琉璃批（移动档并入主批）、运河水镜、巡航贡多拉、熔岩 + 吹管液泡（液泡顶点动画合批 1 DC）、
 *   丁达尔光束（移动档仅揭幕显现）、三态粒子。
 * - 前两角 45° 斜壁龛把外部 pinkHouse 圆塔（|lx|>2.85 && lz>1.25）100% 包死在墙体之后，零穿帮。
 * - heroGroup：总督圣坛悬浮英雄藏品（360° 鉴赏 + 6 镀层）；companionGroup：佩戴出游伴灵（默认隐藏 0 DC）。
 * 帧由宿主主循环经 step(dt, t, night, playerPos) 驱动，本文件不自建任何动画循环。
 *
 * 兼容壳：drawInterior / drawStandBase / drawStandHead / drawStandTrim 保留旧 Kit 画法，供旧 index.ts 过渡。
 */
import * as THREE from 'three'
import type { Kit } from '../../../kit.ts'
import type { VeniceShape } from './economy.ts'
import {
  CEIL_Y, COUNTER, DOOR_HW, FLOOR_Y, type Frame, innerHD, innerHW, MASK_COLORS, PLINTH, SHELF_L, SHELF_R, SHOW_L, SHOW_R, toLocal,
} from './layout.ts'
import {
  buildChandelierParts, buildFurnaceParts, buildGondolaParts, buildGothicArchColumnParts, buildMuranoVesselParts,
  buildRialtoBridgeParts, buildShrineStandParts, buildVeniceMaskParts,
  MAT_GOLD, MAT_MARBLE, MAT_STARLIGHT, MAT_VELVET, MAT_WOOD, mergeSculptParts,
  type MaskCrest, type MaskShape, type SculptPart, type VesselShape,
} from './sculpt.ts'
import {
  createCanalWaterMaterial, createFurnaceLavaMaterial, createGodRayMaterial, createMuranoGlassMaterial,
  createPalaceMaterial, createVeniceParticles, type VeniceParticles, type VeniceRarity,
} from './shaders.ts'

const PI = Math.PI
const CREAM = 0xf4e8ce
const CORAL = 0xe6a08e
const VELVET = 0x7a1c24
const VELVET_D = 0x521018
const GOLD = 0xe8b84b
const GOLD_HI = 0xfff1b8
const NIGHT = 0x1c2b55
const WOOD = 0x8a5a38
const WOOD_D = 0x5b3a24
const WARM = 0xffc964

// ── 几何小工具（与 sculpt.ts 同约定：部件带矩阵，mergeSculptParts 合批） ──────

function trs(x: number, y: number, z: number, rx = 0, ry = 0, rz = 0, sx = 1, sy = sx, sz = sx): THREE.Matrix4 {
  return new THREE.Matrix4().compose(
    new THREE.Vector3(x, y, z),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)),
    new THREE.Vector3(sx, sy, sz),
  )
}

function P(geo: THREE.BufferGeometry, color: number, matId: number, matrix?: THREE.Matrix4): SculptPart {
  return { geo, color, matId, matrix }
}

function box(w: number, h: number, d: number, color: number, matId: number, x: number, y: number, z: number, ry = 0): SculptPart {
  return P(new THREE.BoxGeometry(w, h, d), color, matId, trs(x, y, z, 0, ry, 0))
}

/** 竖直四边形（立面朝 +z）。 */
function quad(w: number, h: number, color: number, matId: number, x: number, y: number, z: number, ry = 0): SculptPart {
  return P(new THREE.PlaneGeometry(w, h), color, matId, trs(x, y, z, 0, ry, 0))
}

function tube(pts: THREE.Vector3[], seg: number, r: number, radial = 3): THREE.BufferGeometry {
  return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), seg, r, radial, false)
}

function moveParts(parts: SculptPart[], m: THREE.Matrix4): SculptPart[] {
  for (const p of parts) p.matrix = m.clone().multiply(p.matrix ?? new THREE.Matrix4())
  return parts
}

function partVerts(parts: readonly SculptPart[]): number {
  let n = 0
  for (const p of parts) n += p.geo.index ? p.geo.index.count : p.geo.attributes.position.count
  return n
}

// ── 运河：弯月中心线（贯穿中庭，里亚托桥跨其上） ─────────────────────────────

const CANAL_Z0 = -1.75
const CANAL_Z1 = 2.65
const CANAL_HW = 1.05
const canalX = (z: number): number => 0.12 + 0.28 * Math.sin(z * 0.75)

/** 运河网格（y = 0 平面，法线朝上；widthScale 加宽做池底）。 */
function canalGridGeometry(mobile: boolean, widthScale: number): THREE.BufferGeometry {
  const uSeg = mobile ? 10 : 18
  const vSeg = 2
  const nu = uSeg + 1
  const nv = vSeg + 1
  const pos = new Float32Array(nu * nv * 3)
  const nor = new Float32Array(nu * nv * 3)
  const uv = new Float32Array(nu * nv * 2)
  let k = 0
  for (let j = 0; j < nv; j++) {
    for (let i = 0; i < nu; i++) {
      const z = CANAL_Z0 + (CANAL_Z1 - CANAL_Z0) * (i / uSeg)
      pos[k * 3] = canalX(z) + (j / vSeg - 0.5) * 2 * CANAL_HW * widthScale
      pos[k * 3 + 2] = z
      nor[k * 3 + 1] = 1
      uv[k * 2] = i / uSeg
      uv[k * 2 + 1] = j / vSeg
      k++
    }
  }
  const idx = new Uint16Array(uSeg * vSeg * 6)
  let o = 0
  for (let j = 0; j < vSeg; j++) {
    for (let i = 0; i < uSeg; i++) {
      const A = j * nu + i
      const B = A + 1
      const C = A + nu + 1
      const D = A + nu
      idx[o++] = A; idx[o++] = D; idx[o++] = C
      idx[o++] = A; idx[o++] = C; idx[o++] = B
    }
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3))
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3))
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2))
  g.setIndex(new THREE.BufferAttribute(idx, 1))
  return g
}

// ── 殿堂主批 + 琉璃批（静态建筑与陈设） ─────────────────────────────────────

function buildPalaceParts(f: Frame, mobile: boolean): { palace: SculptPart[]; glass: SculptPart[] } {
  const palace: SculptPart[] = []
  const glass: SculptPart[] = []
  const hw = innerHW(f)
  const hd = innerHD(f)
  const sideX = hw - 0.05
  const cornerX = hw - 1.55
  const H = CEIL_Y

  // 地面：水磨石大理石整板（shader 出云纹 + 菱形拼花 + 运河焦散）
  palace.push(box(hw * 2, 0.12, hd * 2, CREAM, MAT_MARBLE, 0, FLOOR_Y - 0.06, 0))
  // 运河凹池：深色池底 + 白石雕花护岸
  palace.push(P(canalGridGeometry(mobile, 1.3), 0x101820, MAT_VELVET, trs(0, FLOOR_Y + 0.015, 0)))
  for (const e of [-1, 1]) {
    const pts: THREE.Vector3[] = []
    for (let k = 0; k <= 12; k++) {
      const z = CANAL_Z0 + (CANAL_Z1 - CANAL_Z0) * (k / 12)
      pts.push(new THREE.Vector3(canalX(z) + e * CANAL_HW * 1.18, FLOOR_Y + 0.1, z))
    }
    palace.push(P(tube(pts, mobile ? 10 : 16, 0.045), CREAM, MAT_MARBLE))
  }

  // 6.4m 挑高八角收口围墙：按 cage-p 拍板「夜蓝冷壁 + 瓷白石柱分隔 + 暗红丝绒护墙」，前两角 45° 斜壁龛包死外部圆塔零穿帮
  palace.push(box(hw * 2, H, 0.15, NIGHT, MAT_VELVET, 0, H / 2, -hd))
  for (const e of [-1, 1]) {
    palace.push(box(0.15, H, hd + 0.5, NIGHT, MAT_VELVET, e * sideX, H / 2, (0.5 - hd) / 2))
    palace.push(box(0.15, H, hd - 1.1, NIGHT, MAT_VELVET, e * cornerX, H / 2, (hd + 1.1) / 2))
    const dx = sideX - cornerX
    const len = Math.hypot(dx, 0.6)
    const ry = Math.atan2(0.6, dx)
    palace.push(box(len, H, 0.15, NIGHT, MAT_VELVET, e * (cornerX + dx / 2), H / 2, 0.8, e * ry))
    // 壁龛内衬降饱和暗红丝绒
    palace.push(box(len - 0.1, 2.6, 0.06, VELVET, MAT_VELVET, e * (cornerX + dx / 2 - 0.06), FLOOR_Y + 1.4, 0.74, e * ry))
    // 前内墙门洞两侧（深夜蓝画中画压暗框）+ 门框白石柱
    const segW = cornerX - DOOR_HW
    palace.push(box(segW, H, 0.15, NIGHT, MAT_VELVET, e * (DOOR_HW + segW / 2), H / 2, hd))
    palace.push(box(0.22, 3.3, 0.26, CREAM, MAT_MARBLE, e * DOOR_HW, FLOOR_Y + 1.65, hd - 0.02))
  }
  palace.push(box(DOOR_HW * 2, H - 3.3, 0.15, NIGHT, MAT_VELVET, 0, 3.3 + (H - 3.3) / 2, hd))

  // 星夜穹顶（MAT_STARLIGHT 拱形顶）+ 奶油白石交叉肋拱
  const dome = new THREE.SphereGeometry(5.7, mobile ? 16 : 24, mobile ? 5 : 8, 0, PI * 2, 0, PI * 0.42)
  palace.push(P(dome, NIGHT, MAT_STARLIGHT, trs(0, 4.804, 0, 0, 0, 0, 1, 0.28, 1)))
  const ribSets: [number, number, number, number][] = [[-4.2, 0, 4.2, 0], [0, -3.25, 0, 3.25], [-3.1, -2.3, 3.1, 2.3], [-3.1, 2.3, 3.1, -2.3]]
  for (const [x0, z0, x1, z1] of ribSets) {
    palace.push(P(tube([
      new THREE.Vector3(x0, 5.0, z0),
      new THREE.Vector3(x0 * 0.5, 5.95, z0 * 0.5),
      new THREE.Vector3(0, 6.3, 0),
      new THREE.Vector3(x1 * 0.5, 5.95, z1 * 0.5),
      new THREE.Vector3(x1, 5.0, z1),
    ], mobile ? 8 : 14, 0.07), CREAM, MAT_MARBLE))
  }

  // 沿墙 8 根巴洛克涡卷柱 + 暗红丝绒金箔护墙板
  const colSpots: [number, number][] = [[-3.9, -3.0], [3.9, -3.0], [-4.0, -1.4], [4.0, -1.4], [-4.0, 0.3], [4.0, 0.3], [-2.55, 1.05], [2.55, 1.05]]
  for (const [x, z] of colSpots) palace.push(...moveParts(buildGothicArchColumnParts(x, z, 5.4, mobile), trs(0, FLOOR_Y, 0)))
  palace.push(box(hw * 2 - 0.2, 1.1, 0.08, VELVET, MAT_VELVET, 0, FLOOR_Y + 0.55, -hd + 0.08))
  palace.push(box(hw * 2 - 0.2, 0.06, 0.1, GOLD, MAT_GOLD, 0, FLOOR_Y + 1.13, -hd + 0.09))
  for (const e of [-1, 1]) {
    palace.push(box(0.08, 1.1, hd - 0.6, VELVET, MAT_VELVET, e * (sideX - 0.08), FLOOR_Y + 0.55, (-hd + 0.5) / 2))
    palace.push(box(0.1, 0.06, hd - 0.6, GOLD, MAT_GOLD, e * (sideX - 0.09), FLOOR_Y + 1.13, (-hd + 0.5) / 2))
    palace.push(box(0.08, 1.1, hd - 1.2, VELVET, MAT_VELVET, e * (cornerX - 0.08), FLOOR_Y + 0.55, (hd + 1.1) / 2))
  }

  // 左侧丝绒金箔面具展廊：3 座拱龛展台 + Bauta / Volto / Colombina 常驻精雕面具
  const gallery: { z: number; shape: MaskShape; hex: number; crest: MaskCrest }[] = [
    { z: -1.6, shape: 'bauta', hex: 0xb3273a, crest: 'none' },
    { z: -0.6, shape: 'volto', hex: 0x1f4fa8, crest: 'none' },
    { z: 0.4, shape: 'colombina', hex: 0x1d8a63, crest: 'peacock' },
  ]
  for (const g of gallery) {
    palace.push(box(0.55, 0.95, 0.55, CREAM, MAT_MARBLE, -3.85, FLOOR_Y + 0.475, g.z))
    palace.push(P(new THREE.TorusGeometry(0.5, 0.04, 3, mobile ? 8 : 12, PI), GOLD, MAT_GOLD, trs(-4.1, FLOOR_Y + 1.55, g.z, 0, PI / 2, 0)))
    const mask = buildVeniceMaskParts(g.shape, { baseHex: g.hex, accentHex: GOLD, glowHex: WARM, crest: g.crest, scale: 1.5, mobile })
    palace.push(...moveParts(mask, trs(-3.8, FLOOR_Y + 1.45, g.z, 0, PI / 2, 0)))
  }
  // 展廊琉璃瓶（穆拉诺批）
  palace.push(box(0.35, 0.05, 2.6, WOOD_D, MAT_WOOD, -4.05, FLOOR_Y + 1.9, -0.6))
  const shelfVases = mobile ? [0.0] : [-1.2, 0.0]
  for (const z of shelfVases) {
    glass.push(...moveParts(buildMuranoVesselParts('vase', { baseHex: 0x2e8f9e, accentHex: GOLD, glowHex: 0x62e6d8, scale: 1.2, mobile }), trs(-4.0, FLOOR_Y + 1.95, z)))
  }

  // 前角橱窗（斜壁龛墙内）：左杯右瓶，逛店路线第一站视点
  for (const e of [-1, 1]) {
    palace.push(box(0.8, 0.85, 0.6, VELVET_D, MAT_VELVET, e * 2.55, FLOOR_Y + 0.425, 2.5))
    palace.push(box(0.9, 0.06, 0.7, CREAM, MAT_MARBLE, e * 2.55, FLOOR_Y + 0.88, 2.5))
    const shape: VesselShape = e < 0 ? 'chalice' : 'vase'
    glass.push(...moveParts(
      buildMuranoVesselParts(shape, { baseHex: e < 0 ? 0xc97e2d : 0x9e2438, accentHex: GOLD, glowHex: WARM, scale: 1.6, mobile }),
      trs(e * 2.55, FLOOR_Y + 0.91, 2.5),
    ))
  }

  // 右侧穆拉诺星火熔炉高台窑体 + 黄金吹管（炉口朝向大厅中心左前，避开白柱遮挡！）
  const furnace = buildFurnaceParts(2.95, -0.65, PI * 0.78, mobile)
  palace.push(...moveParts(furnace.body, trs(0, FLOOR_Y, 0)))
  palace.push(...moveParts(furnace.blowpipe, trs(0, FLOOR_Y, 0)))

  // 中央跨水白石里亚托拱桥（宽跨 2.8m，优雅高拱跨越 2.1m 碧蓝大运河）+ 桥台
  palace.push(...moveParts(buildRialtoBridgeParts(2.8, 0.82, mobile), trs(0.12, FLOOR_Y + 0.24, 0.35)))
  for (const e of [-1, 1]) palace.push(box(0.46, 0.42, 0.9, CREAM, MAT_MARBLE, 0.12 + e * 1.42, FLOOR_Y + 0.21, 0.35))

  // 正后方总督检视圣坛：宏伟 1.16m 高白石+夜蓝八角阶梯基座 + 24K 鎏金托盘 + 深夜蓝丝绒三重哥特金拱舞台背屏
  const steps: [number, number, number, number, number][] = [
    [1.36, 1.42, 0.16, 0.08, CREAM],
    [1.12, 1.18, 0.18, 0.25, NIGHT],
    [0.86, 0.92, 0.22, 0.45, CREAM],
    [0.44, 0.52, 0.56, 0.84, CREAM],
    [0.58, 0.54, 0.08, 1.14, GOLD],
  ]
  for (const [rt, rb, h, y, col] of steps) {
    palace.push(P(new THREE.CylinderGeometry(rt, rb, h, 8), col, col === GOLD ? MAT_GOLD : col === NIGHT ? MAT_VELVET : MAT_MARBLE, trs(0, FLOOR_Y + y, -2.25)))
  }
  palace.push(P(new THREE.TorusGeometry(0.60, 0.035, 4, mobile ? 10 : 18), GOLD_HI, MAT_GOLD, trs(0, FLOOR_Y + 1.19, -2.25, PI / 2)))
  // 圣坛顶心 24K 黄金展托支柱 + 小圆托盘，稳稳托起英雄雕塑底部（彻底告别悬空/插盆）
  palace.push(P(new THREE.CylinderGeometry(0.035, 0.055, 0.24, mobile ? 6 : 10), GOLD, MAT_GOLD, trs(0, FLOOR_Y + 1.30, -2.25)))
  palace.push(P(new THREE.CylinderGeometry(0.16, 0.12, 0.03, mobile ? 8 : 12), GOLD_HI, MAT_GOLD, trs(0, FLOOR_Y + 1.41, -2.25)))
  palace.push(box(4.2, 5.2, 0.1, 0x101830, MAT_VELVET, 0, FLOOR_Y + 2.6, -hd + 0.1))
  palace.push(box(2.2, 3.8, 0.12, VELVET_D, MAT_VELVET, 0, FLOOR_Y + 1.95, -hd + 0.14))
  for (const x of [-1.25, 0, 1.25]) {
    palace.push(P(new THREE.TorusGeometry(0.58, 0.045, 4, mobile ? 8 : 14, PI), GOLD, MAT_GOLD, trs(x, FLOOR_Y + 3.25, -hd + 0.2)))
  }
  for (const x of [-1.85, -0.62, 0.62, 1.85]) {
    palace.push(P(new THREE.CylinderGeometry(0.065, 0.08, 3.3, mobile ? 6 : 10), CREAM, MAT_MARBLE, trs(x, FLOOR_Y + 1.65, -hd + 0.22)))
  }

  // 中央侧展台（PLINTH）：琉璃银河心（移至左前侧，不遮运河与拱桥）
  palace.push(box(0.75, 0.82, 0.75, CREAM, MAT_MARBLE, -2.55, FLOOR_Y + 0.41, 1.05))
  glass.push(...moveParts(buildMuranoVesselParts('orb', { baseHex: 0x27356e, accentHex: GOLD, glowHex: 0x8fb7ff, scale: 1.45, mobile }), trs(-2.55, FLOOR_Y + 0.85, 1.05)))

  // 24 臂穆拉诺三层大吊灯：y = 4.05 与圣坛藏品保持充裕纵深，鎏金骨架入主批，五彩琉璃杯入琉璃批
  const ch = buildChandelierParts(mobile)
  const chM = trs(0, 4.05, -0.15, 0, 0, 0, 1.12, 1.12, 1.12)
  palace.push(...moveParts(ch.frame, chM))
  glass.push(...moveParts(ch.glass, chM))
  palace.push(P(tube([new THREE.Vector3(0, 6.25, -0.15), new THREE.Vector3(0, 4.18, -0.15)], 2, 0.025), GOLD, MAT_GOLD))

  return { palace, glass }
}

/** 熔炉口 / 吹管前端的世界局部坐标（x=2.95, z=-0.65, ry=0.78π 旋转后，高台炉口 y = 1.36）。 */
function furnaceMouth(): THREE.Vector3 {
  const ry = PI * 0.78
  const c = Math.cos(ry)
  const s = Math.sin(ry)
  const lx = 0.84
  return new THREE.Vector3(2.95 + lx * c, FLOOR_Y + 1.36, -0.65 - lx * s)
}

/** 丁达尔光束几何：3 道高窗斜射光 + 圣坛冲天光柱（uv.y 沿柱高，godray shader 消费）。 */
function buildGodRayGeometry(mobile: boolean): THREE.BufferGeometry {
  const parts: SculptPart[] = []
  const seg = mobile ? 6 : 8
  if (!mobile) {
    for (const z of [-2.2, -0.7, 1.35]) {
      const start = new THREE.Vector3(-4.15, 5.5, z)
      const end = new THREE.Vector3(-0.9, 1.75, z + 0.35)
      const dir = end.clone().sub(start)
      const len = dir.length()
      const m = new THREE.Matrix4().compose(
        start.clone().add(end).multiplyScalar(0.5),
        new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize()),
        new THREE.Vector3(1, 1, 1),
      )
      parts.push(P(new THREE.CylinderGeometry(0.16, 0.62, len, seg, 1, true), WARM, MAT_STARLIGHT, m))
    }
  }
  parts.push(P(new THREE.CylinderGeometry(0.42, 0.62, 5.6, mobile ? 8 : 10, 1, true), WARM, MAT_STARLIGHT, trs(0, FLOOR_Y + 2.9, -2.25)))
  return mergeSculptParts(parts)
}

// ── 英雄 / 伴灵雕塑 ─────────────────────────────────────────────────────────

export interface VeniceHeroSpec {
  shape: VeniceShape
  baseHex: number
  accentHex: number
  glowHex: number
  finishId: string
  crestId: 'none' | 'peacock' | 'sunburst' | 'laurel'
}

const FINISH_MODE: Record<string, number> = {
  'default': 0, 'velvet-crimson': 1, 'marco-cobalt': 2, 'gold-crackle': 3, 'murano-aurora': 4, 'obsidian-gold': 5,
}

function buildArtifactParts(spec: VeniceHeroSpec, scale: number, mobile: boolean): SculptPart[] {
  const { shape, baseHex, accentHex, glowHex, crestId } = spec
  if (shape === 'chalice' || shape === 'vase' || shape === 'orb') {
    return buildMuranoVesselParts(shape as VesselShape, { baseHex, accentHex, glowHex, scale, mobile })
  }
  if (shape === 'gondola') {
    return buildGondolaParts({ hullHex: baseHex, seatHex: VELVET, accentHex, length: 0.62 * scale, mobile })
  }
  return buildVeniceMaskParts(shape as MaskShape, { baseHex, accentHex, glowHex, crest: crestId as MaskCrest, scale, mobile })
}

// ── 场景装配 ────────────────────────────────────────────────────────────────

export interface VeniceSceneRig {
  group: THREE.Group
  setStandColor(hex: number): void
  triggerStandHop(): void
  setVisibility(opts: { inRange: boolean; inside: boolean; workshopOpen: boolean }): void
  setFurnaceState(opts: { blowing: boolean; heat01: number; perfectFlash: number }): void
  triggerReveal(rarity: VeniceRarity): void
  showHero(spec: VeniceHeroSpec | null): void
  setHeroAngles(yaw: number, pitch: number): void
  setCompanion(spec: VeniceHeroSpec | null): void
  step(dt: number, t: number, night: number, playerPos: { x: number; y: number; z: number; yaw: number }): void
  stats(): { exteriorTris: number; interiorTris: number; visibleMeshes: number }
  reset(): void
  dispose(): void
}

const REVEAL_S = 4.5
const HOP_S = 1.0

export function createVeniceScene(opts: {
  frame: Frame
  gy: number
  standPos: { x: number; z: number; lx: number; lz: number }
  mobile: boolean
}): VeniceSceneRig {
  const { frame, gy, standPos, mobile } = opts
  const group = new THREE.Group()
  group.name = 'mld-venice-scene'
  group.position.set(frame.x, gy, frame.z)
  group.rotation.y = frame.ry

  const geometries: THREE.BufferGeometry[] = []
  const materials: THREE.ShaderMaterial[] = []
  const keepGeo = <T extends THREE.BufferGeometry>(g: T): T => { geometries.push(g); return g }
  const keepMat = <T extends THREE.ShaderMaterial>(m: T): T => { materials.push(m); return m }

  const palaceMat = keepMat(createPalaceMaterial({ doubleSide: true }))
  const centerWorldVec = new THREE.Vector3(frame.x, gy, frame.z)
  palaceMat.uniforms.uCenterWorld.value = centerWorldVec
  const canalMat = keepMat(createCanalWaterMaterial())
  const lavaMat = keepMat(createFurnaceLavaMaterial())
  const godrayMat = keepMat(createGodRayMaterial())
  const glassMat = mobile ? null : keepMat(createMuranoGlassMaterial())

  const mesh = (name: string, geo: THREE.BufferGeometry, mat: THREE.ShaderMaterial): THREE.Mesh => {
    const m = new THREE.Mesh(keepGeo(geo), mat)
    m.name = name
    m.castShadow = false
    m.receiveShadow = false
    m.matrixAutoUpdate = true
    return m
  }

  // ── 室外常驻组：神龛亭 + 暖金彩窗欢迎幕（静态主批 1 DC）+ 旋转太阳神面具（1 DC） ──
  const exteriorGroup = new THREE.Group()
  exteriorGroup.name = 'mld-venice-exterior'
  group.add(exteriorGroup)

  const shrine = buildShrineStandParts(mobile)
  const extParts: SculptPart[] = []
  extParts.push(...moveParts(shrine.base, trs(standPos.lx, 0, standPos.lz)))
  extParts.push(...moveParts(shrine.aura, trs(standPos.lx, 0, standPos.lz)))
  // 鎏金门楣 + 门侧束柱（凸出外部 archDoor 门板 +0.06，嵌于白石框 +0.19 内，零 Z-fighting）
  const curtainZ = frame.hd + 0.095
  extParts.push(box(3.35, 0.24, 0.1, GOLD, MAT_GOLD, 0, 3.25, curtainZ + 0.015))
  for (const e of [-1, 1]) extParts.push(P(new THREE.CylinderGeometry(0.065, 0.085, 3.15, mobile ? 5 : 8), CREAM, MAT_MARBLE, trs(e * 1.54, 1.58, curtainZ + 0.01)))
  const extStaticVerts = partVerts(extParts)
  // 欢迎幕：中央大拱（宽 2.88 × 高 4.5）+ 两侧小拱（x = ±3.06，宽 1.62 × 高 3.1）暖金穆拉诺彩窗 + 金门棂，进店时收拢隐藏
  const curtainParts: SculptPart[] = [
    quad(2.82, 3.1, WARM, MAT_STARLIGHT, 0, 1.55, curtainZ),
    P(new THREE.CircleGeometry(1.41, mobile ? 8 : 14, 0, PI), WARM, MAT_STARLIGHT, trs(0, 3.1, curtainZ)),
    quad(1.56, 2.28, 0xffc668, MAT_STARLIGHT, -3.06, 1.14, curtainZ),
    P(new THREE.CircleGeometry(0.78, mobile ? 6 : 10, 0, PI), 0xffc668, MAT_STARLIGHT, trs(-3.06, 2.28, curtainZ)),
    quad(1.56, 2.28, 0xffc668, MAT_STARLIGHT, 3.06, 1.14, curtainZ),
    P(new THREE.CircleGeometry(0.78, mobile ? 6 : 10, 0, PI), 0xffc668, MAT_STARLIGHT, trs(3.06, 2.28, curtainZ)),
    quad(0.06, 3.9, GOLD_HI, MAT_GOLD, -0.72, 2.0, curtainZ + 0.008),
    quad(0.06, 3.9, GOLD_HI, MAT_GOLD, 0.72, 2.0, curtainZ + 0.008),
    quad(2.8, 0.07, GOLD_HI, MAT_GOLD, 0, 2.15, curtainZ + 0.008),
    quad(2.8, 0.07, GOLD_HI, MAT_GOLD, 0, 3.1, curtainZ + 0.008),
  ]
  const curtainVerts = partVerts(curtainParts)
  const extGeo = mergeSculptParts([...extParts, ...curtainParts])
  const extStaticMesh = mesh('mld-venice-ext-static', extGeo, palaceMat)
  extStaticMesh.matrixAutoUpdate = false
  extStaticMesh.updateMatrix()
  exteriorGroup.add(extStaticMesh)
  const extPosAttr = extGeo.attributes.position as THREE.BufferAttribute
  extPosAttr.setUsage(THREE.DynamicDrawUsage)
  const curtainBase = (extPosAttr.array as Float32Array).slice(extStaticVerts * 3, (extStaticVerts + curtainVerts) * 3)
  let curtainHidden = false
  const setCurtain = (hidden: boolean): void => {
    if (hidden === curtainHidden) return
    curtainHidden = hidden
    const a = extPosAttr.array as Float32Array
    for (let i = 0; i < curtainVerts; i++) {
      const o = (extStaticVerts + i) * 3
      if (hidden) { a[o] = 0; a[o + 1] = 1.6; a[o + 2] = curtainZ }
      else { a[o] = curtainBase[i * 3]; a[o + 1] = curtainBase[i * 3 + 1]; a[o + 2] = curtainBase[i * 3 + 2] }
    }
    extPosAttr.clearUpdateRanges()
    extPosAttr.addUpdateRange(extStaticVerts * 3, curtainVerts * 3)
    extPosAttr.needsUpdate = true
  }

  // 动态神龛太阳神面具：旋转 + 换色 + 跳起
  const maskGeo = mergeSculptParts(buildVeniceMaskParts('solare', {
    baseHex: 0xf5efe2, accentHex: 0xd9a441, glowHex: WARM, crest: 'sunburst', scale: 1.5, mobile,
  }))
  const shrineMask = mesh('mld-venice-shrine-mask', maskGeo, palaceMat)
  const maskBaseY = 1.02
  shrineMask.position.set(standPos.lx, maskBaseY, standPos.lz)
  exteriorGroup.add(shrineMask)
  const maskColorAttr = maskGeo.attributes.color as THREE.BufferAttribute
  maskColorAttr.setUsage(THREE.DynamicDrawUsage)
  const maskMatId = maskGeo.attributes.aMatId as THREE.BufferAttribute
  const maskShellIdx: number[] = []
  for (let i = 0; i < maskMatId.count; i++) if (maskMatId.getX(i) === MAT_MARBLE) maskShellIdx.push(i)

  // ── 室内秘殿组（抬高 +0.42m 彻底越过桌面高细分地形局部拱起，保证碧蓝运河/拱桥/圣坛深蓝基座 100% 无遮挡呈现！） ──
  const interiorGroup = new THREE.Group()
  interiorGroup.name = 'mld-venice-interior'
  interiorGroup.position.y = 0.42
  interiorGroup.visible = false
  group.add(interiorGroup)

  const { palace, glass } = buildPalaceParts(frame, mobile)
  // 移动档琉璃并入主批（MAT_ENAMEL 由殿堂 shader 分流），省 1 DC
  const palaceMesh = mesh('mld-venice-palace', mergeSculptParts(mobile ? [...palace, ...glass] : palace), palaceMat)
  palaceMesh.matrixAutoUpdate = false
  palaceMesh.updateMatrix()
  interiorGroup.add(palaceMesh)
  const glassMesh = glassMat ? mesh('mld-venice-glass', mergeSculptParts(glass), glassMat) : null
  if (glassMesh) {
    glassMesh.matrixAutoUpdate = false
    glassMesh.updateMatrix()
    interiorGroup.add(glassMesh)
  }

  const canalGeo = canalGridGeometry(mobile, 1)
  const canalMesh = mesh('mld-venice-canal', canalGeo, canalMat)
  canalMesh.position.y = FLOOR_Y + 0.14
  interiorGroup.add(canalMesh)

  const gondolaMesh = mesh('mld-venice-gondola', mergeSculptParts(buildGondolaParts({
    hullHex: 0x1c1a18, seatHex: VELVET, accentHex: GOLD, length: 1.48, mobile,
  })), palaceMat)
  interiorGroup.add(gondolaMesh)

  // 熔岩 + 吹管液泡合批 1 DC：液泡顶点区间每帧缩放（0.25 → 1.95），在炉口正前耀眼膨胀
  const lavaParts = moveParts(buildFurnaceParts(2.95, -0.65, PI * 0.78, mobile).lava, trs(0, FLOOR_Y, 0))
  const lavaVerts = partVerts(lavaParts)
  const mouth = furnaceMouth()
  const bubbleGeo = new THREE.SphereGeometry(0.14, mobile ? 8 : 12, mobile ? 6 : 10)
  const bubblePart = P(bubbleGeo, 0xffb347, MAT_STARLIGHT, trs(mouth.x, mouth.y, mouth.z))
  const bubbleVerts = partVerts([bubblePart])
  const lavaGeo = mergeSculptParts([...lavaParts, bubblePart])
  const furnaceLavaMesh = mesh('mld-venice-lava', lavaGeo, lavaMat)
  furnaceLavaMesh.frustumCulled = false
  furnaceLavaMesh.matrixAutoUpdate = false
  furnaceLavaMesh.updateMatrix()
  interiorGroup.add(furnaceLavaMesh)
  const lavaPosAttr = lavaGeo.attributes.position as THREE.BufferAttribute
  lavaPosAttr.setUsage(THREE.DynamicDrawUsage)
  const bubbleBase = (lavaPosAttr.array as Float32Array).slice(lavaVerts * 3, (lavaVerts + bubbleVerts) * 3)
  let bubbleScale = 0.001
  const writeBubble = (s: number): void => {
    const a = lavaPosAttr.array as Float32Array
    for (let i = 0; i < bubbleVerts; i++) {
      const o = (lavaVerts + i) * 3
      a[o] = mouth.x + (bubbleBase[i * 3] - mouth.x) * s
      a[o + 1] = mouth.y + (bubbleBase[i * 3 + 1] - mouth.y) * s
      a[o + 2] = mouth.z + (bubbleBase[i * 3 + 2] - mouth.z) * s
    }
    lavaPosAttr.clearUpdateRanges()
    lavaPosAttr.addUpdateRange(lavaVerts * 3, bubbleVerts * 3)
    lavaPosAttr.needsUpdate = true
  }
  writeBubble(bubbleScale)

  const godrayGeo = buildGodRayGeometry(mobile)
  const godRayMesh = mesh('mld-venice-godray', godrayGeo, godrayMat)
  godRayMesh.matrixAutoUpdate = false
  godRayMesh.updateMatrix()
  godRayMesh.visible = !mobile
  interiorGroup.add(godRayMesh)

  const particles: VeniceParticles = createVeniceParticles({ count: mobile ? 260 : 720, radius: 3.6, height: 5.2 })
  particles.points.position.y = FLOOR_Y
  interiorGroup.add(particles.points)

  // 动态英雄展台：原点正贴 1.43m 黄金展托盘顶面，再按形制精准抬高模型底缘，100% 零捅穿零悬空！
  const heroGroup = new THREE.Group()
  heroGroup.name = 'mld-venice-hero'
  heroGroup.position.set(0, FLOOR_Y + 1.43, -2.25)
  heroGroup.visible = false
  interiorGroup.add(heroGroup)
  let heroMesh: THREE.Mesh | null = null
  let heroMat: THREE.ShaderMaterial | null = null
  let heroYaw = 0
  let heroPitch = 0
  let heroIdle = 99

  // 佩戴出游伴灵（根组下，默认隐藏 0 DC）
  const companionGroup = new THREE.Group()
  companionGroup.name = 'mld-venice-companion'
  companionGroup.visible = false
  group.add(companionGroup)
  let companionMesh: THREE.Mesh | null = null
  let companionMat: THREE.ShaderMaterial | null = null

  const clearSculpt = (m: THREE.Mesh | null, mat: THREE.ShaderMaterial | null, parent: THREE.Group): void => {
    if (m) { parent.remove(m); m.geometry.dispose() }
    if (mat) mat.dispose()
  }

  // ── 状态 ──
  let hop = 0
  let revealT = 0
  let blowing = false
  let heatTarget = 0
  let heatSm = 0
  let flash = 0
  const burstOrigin = new THREE.Vector3(0, FLOOR_Y + 1.9, -2.25)

  const setStandColor = (hex: number): void => {
    const c = new THREE.Color(hex)
    const a = maskColorAttr.array as Float32Array
    for (const i of maskShellIdx) { a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b }
    maskColorAttr.needsUpdate = true
  }

  const rig: VeniceSceneRig = {
    group,
    setStandColor,
    triggerStandHop(): void { hop = HOP_S },
    setVisibility(v): void {
      const showInterior = v.inside || v.workshopOpen
      group.visible = v.inRange
      interiorGroup.visible = showInterior
      // 12-09 主体不消失：外立面不按距离藏（整组超距由 core/far-keep 画静态代理）
      exteriorGroup.visible = !(mobile && showInterior)
      setCurtain(showInterior)
      companionGroup.visible = v.inRange && companionMesh !== null
      godRayMesh.visible = showInterior && (!mobile || revealT > 0)
    },
    setFurnaceState(v): void {
      blowing = v.blowing
      heatTarget = Math.min(1, Math.max(0, v.heat01))
      flash = Math.min(1, Math.max(0, v.perfectFlash))
    },
    triggerReveal(rarity): void {
      revealT = REVEAL_S
      particles.triggerBurst(burstOrigin, rarity)
      if (mobile) godRayMesh.visible = interiorGroup.visible
    },
    showHero(spec): void {
      clearSculpt(heroMesh, heroMat, heroGroup)
      heroMesh = null
      heroMat = null
      if (!spec) { heroGroup.visible = false; return }
      // 英雄藏品采用实体双面 PBR 高定材质（支持 6 种古董镀层），彻底消灭单面透明空心线框！
      heroMat = createPalaceMaterial({ doubleSide: true })
      heroMat.uniforms.uFinishMode.value = FINISH_MODE[spec.finishId] ?? 0
      heroMat.uniforms.uCenterWorld.value = centerWorldVec
      const isMask = spec.shape === 'bauta' || spec.shape === 'volto' || spec.shape === 'colombina' || spec.shape === 'solare'
      const heroScale = spec.shape === 'gondola' ? 1.78 : isMask ? 1.62 : 2.0
      heroMesh = new THREE.Mesh(mergeSculptParts(buildArtifactParts(spec, heroScale, mobile)), heroMat)
      heroMesh.name = 'mld-venice-hero-artifact'
      heroMesh.castShadow = false
      // 按各形制真实包围底精准接地到黄金展托盘顶面（0 穿模、0 悬空、正面朝镜头、完整露出顶部羽冠）
      heroMesh.position.y = isMask ? 0.44 : spec.shape === 'gondola' ? 0.08 : 0.02
      heroGroup.add(heroMesh)
      heroGroup.visible = true
      heroYaw = 0
      heroPitch = 0
      heroIdle = 0
    },
    setHeroAngles(yaw, pitch): void {
      heroYaw = yaw
      heroPitch = Math.min(0.9, Math.max(-0.9, pitch))
      heroIdle = 0
    },
    setCompanion(spec): void {
      clearSculpt(companionMesh, companionMat, companionGroup)
      companionMesh = null
      companionMat = null
      if (!spec) { companionGroup.visible = false; return }
      companionMat = createPalaceMaterial({ doubleSide: true })
      companionMat.uniforms.uFinishMode.value = FINISH_MODE[spec.finishId] ?? 0
      companionMat.uniforms.uCenterWorld.value = centerWorldVec
      companionMesh = new THREE.Mesh(mergeSculptParts(buildArtifactParts(spec, 0.55, true)), companionMat)
      companionMesh.name = 'mld-venice-companion-artifact'
      companionMesh.castShadow = false
      companionGroup.add(companionMesh)
      companionGroup.visible = group.visible
    },
    step(dt, t, night, playerPos): void {
      const d = Math.min(dt, 0.05)
      palaceMat.uniforms.uTime.value = t
      palaceMat.uniforms.uNight.value = night
      godrayMat.uniforms.uTime.value = t

      // 揭幕黄金氛围包络
      if (revealT > 0) revealT = Math.max(0, revealT - d)
      const env = revealT > 0 ? Math.sin((revealT / REVEAL_S) * PI * 0.5) : 0
      palaceMat.uniforms.uMoodGold.value = env
      canalMat.uniforms.uGoldFlush.value = env
      godrayMat.uniforms.uIntensity.value = (mobile ? 0 : 0.55) + 1.4 * env
      if (mobile) godRayMesh.visible = interiorGroup.visible && revealT > 0

      // 神龛面具：旋转 + 跳起 + 金光脉动
      shrineMask.rotation.y = t * 0.55
      if (hop > 0) {
        hop = Math.max(0, hop - d)
        const k = Math.sin((1 - hop / HOP_S) * PI)
        shrineMask.position.y = maskBaseY + k * 0.22
        shrineMask.scale.setScalar(1 + k * 0.08)
      } else {
        shrineMask.position.y = maskBaseY
        shrineMask.scale.setScalar(1)
      }

      // 熔炉蓄力 / 完美吹制
      heatSm += (heatTarget - heatSm) * Math.min(1, d * 6)
      lavaMat.uniforms.uTime.value = t
      lavaMat.uniforms.uHeat.value = 0.18 + 0.82 * heatSm
      lavaMat.uniforms.uPerfectFlash.value = flash
      palaceMat.uniforms.uFurnaceHeat.value = heatSm
      // 非吹气态把吹管液泡收拢至 0.001 彻底消灭圣坛旁孤立多面体！
      const want = blowing || heatTarget > 0.05 ? 0.32 + 1.45 * heatTarget : 0.001
      if (Math.abs(want - bubbleScale) > 0.002) {
        bubbleScale += (want - bubbleScale) * Math.min(1, d * 10)
        writeBubble(bubbleScale)
      }

      if (interiorGroup.visible) {
        interiorGroup.getWorldPosition(centerWorldVec)
        canalMat.uniforms.uTime.value = t
        canalMat.uniforms.uNight.value = night
        if (glassMat) {
          glassMat.uniforms.uTime.value = t
          glassMat.uniforms.uNight.value = night
          glassMat.uniforms.uPulse.value = env * 0.6
        }
        // 贡多拉在里亚托桥前明澈运河段优雅巡航，绝不穿插桥身
        const lz = 1.55 + 0.65 * Math.sin(t * 0.22)
        const lx = canalX(lz)
        const lz2 = 1.55 + 0.65 * Math.sin((t + 0.1) * 0.22)
        const vx = canalX(lz2) - lx
        const vz = lz2 - lz
        gondolaMesh.position.set(lx, FLOOR_Y + 0.14 + 0.012 * Math.sin(t * 1.3), lz)
        gondolaMesh.rotation.y = Math.atan2(-vz, vx)
        gondolaMesh.rotation.z = 0.02 * Math.sin(t * 0.9)
        canalMat.uniforms.uBoatLocal.value.set(lx, lz)
        particles.setFurnaceMode(heatSm * (blowing ? 1 : 0.35), mouth)
        particles.step(d, t)
        if (heroMesh) {
          heroIdle += d
          if (heroIdle > 3.5) heroYaw += d * 0.38
          heroGroup.rotation.y = heroYaw
          heroGroup.rotation.x = heroPitch
          heroGroup.position.y = FLOOR_Y + 1.43 + 0.012 * Math.sin(t * 1.1)
          if (heroMat) {
            heroMat.uniforms.uTime.value = t
            heroMat.uniforms.uNight.value = night
            heroMat.uniforms.uMoodGold.value = env
            heroMat.uniforms.uFurnaceHeat.value = heatSm
          }
        }
      }

      // 伴灵：玩家右肩侧后方环绕自转起伏
      if (companionMesh && companionGroup.visible) {
        const ang = playerPos.yaw + 2.45 + 0.12 * Math.sin(t * 0.6)
        const [clx, clz] = toLocal(frame, playerPos.x + Math.sin(ang) * 0.55, playerPos.z + Math.cos(ang) * 0.55)
        companionGroup.position.set(clx, playerPos.y - gy + 1.32 + 0.06 * Math.sin(t * 1.4), clz)
        companionMesh.rotation.y = t * 0.8
        if (companionMat) {
          companionMat.uniforms.uTime.value = t
          companionMat.uniforms.uNight.value = night
        }
      }
    },
    stats(): { exteriorTris: number; interiorTris: number; visibleMeshes: number } {
      const tris = (m: THREE.Mesh): number => {
        const g = m.geometry
        return Math.round((g.index ? g.index.count : g.attributes.position.count) / 3)
      }
      let exteriorTris = 0
      let interiorTris = 0
      let visibleMeshes = 0
      exteriorGroup.traverse(o => { if ((o as THREE.Mesh).isMesh) exteriorTris += tris(o as THREE.Mesh) })
      interiorGroup.traverse(o => { if ((o as THREE.Mesh).isMesh) interiorTris += tris(o as THREE.Mesh) })
      group.traverseVisible(o => { if ((o as THREE.Mesh).isMesh || (o as THREE.Points).isPoints) visibleMeshes++ })
      return { exteriorTris, interiorTris, visibleMeshes }
    },
    reset(): void {
      revealT = 0
      blowing = false
      heatTarget = 0
      heatSm = 0
      flash = 0
      hop = 0
      bubbleScale = 0.15
      writeBubble(bubbleScale)
      palaceMat.uniforms.uMoodGold.value = 0
      palaceMat.uniforms.uFurnaceHeat.value = 0
      canalMat.uniforms.uGoldFlush.value = 0
      setStandColor(MASK_COLORS[0])
      shrineMask.position.y = maskBaseY
      shrineMask.scale.setScalar(1)
    },
    dispose(): void {
      clearSculpt(heroMesh, heroMat, heroGroup)
      heroMesh = null
      heroMat = null
      clearSculpt(companionMesh, companionMat, companionGroup)
      companionMesh = null
      companionMat = null
      particles.dispose()
      for (const g of geometries) g.dispose()
      for (const m of materials) m.dispose()
      geometries.length = 0
      materials.length = 0
      group.clear()
    },
  }
  return rig
}

// ── 兼容壳：旧 Kit 画法（旧 index.ts 过渡期引用，顶点区间语义不变） ───────────

const TILE_A = 0xe8dcc0
const TILE_B = 0x6d7d8c
const BLUE = 0x3f6fb0
const RED = 0xc8452f
const GREEN = 0x3e8e5a
const GLASS = 0xbfdde6
const DARK = 0x2b2d30
const LAMP = 0xffe2a8
const ITEM_COLORS = [RED, BLUE, GOLD, GREEN, CREAM, 0xd98ab0]

/** 店内陈设（旧版轻量壳）。k = 商店局部系的 Kit。 */
export function drawInterior(k: Kit, f: Frame, mobile: boolean): void {
  const hw = innerHW(f)
  const hd = innerHD(f)
  const W = hw * 2
  const D = hd * 2
  k.plane(TILE_A, W, D, 0, FLOOR_Y, 0, 0, -PI / 2)
  const tiles = mobile ? 2 : 4
  for (let i = 0; i < tiles; i++) for (let j = 0; j < 3; j++) {
    k.box(TILE_B, 0.9, 0.01, 0.9, -hw + (W / tiles) * (i + 0.5), FLOOR_Y + 0.006, -hd + (D / 3) * (j + 0.5), PI / 4)
  }
  k.plane(CREAM, W, D, 0, CEIL_Y, 0, 0, PI / 2)
  k.plane(CORAL, W, CEIL_Y, 0, CEIL_Y / 2, -hd, 0)
  k.plane(CORAL, D, CEIL_Y, -hw, CEIL_Y / 2, 0, PI / 2)
  k.plane(CORAL, D, CEIL_Y, hw, CEIL_Y / 2, 0, -PI / 2)
  const sideW = hw - DOOR_HW
  for (const e of [-1, 1]) k.plane(CORAL, sideW, CEIL_Y, e * (DOOR_HW + sideW / 2), CEIL_Y / 2, hd, PI)
  k.plane(CORAL, DOOR_HW * 2, CEIL_Y - 3.3, 0, 3.3 + (CEIL_Y - 3.3) / 2, hd, PI)
  k.box(CREAM, W, 1.0, 0.05, 0, 0.62, -hd + 0.03)
  for (const e of [-1, 1]) k.box(CREAM, 0.05, 1.0, D, e * (hw - 0.03), 0.62, 0)
  for (const e of [-1, 1]) k.box(CREAM, sideW, 1.0, 0.05, e * (DOOR_HW + sideW / 2), 0.62, hd - 0.03)
  const beams = mobile ? 2 : 3
  for (let i = 0; i < beams; i++) k.box(WOOD_D, W, 0.14, 0.18, 0, CEIL_Y - 0.08, -hd + (D / (beams + 1)) * (i + 1))
  for (const e of [-1, 1]) k.box(CREAM, 0.2, 3.3, 0.24, e * DOOR_HW, FLOOR_Y + 1.65, hd - 0.02)

  for (const [i, s] of ([SHOW_L, SHOW_R] as const).entries()) {
    const [cx, cz, bw, bd] = s
    k.block(WOOD, bw * 2, 0.78, bd * 2, cx, FLOOR_Y, cz)
    k.box(GLASS, bw * 2 - 0.1, 0.6, bd * 2 - 0.1, cx, FLOOR_Y + 1.12, cz)
    k.box(CREAM, bw * 2, 0.06, bd * 2, cx, FLOOR_Y + 1.45, cz)
    if (i === 0) drawGondola(k, cx, FLOOR_Y + 0.82, cz, mobile)
    else drawMask(k, cx - 0.35, FLOOR_Y + 0.84, cz, GREEN, mobile)
    if (!mobile && i === 1) drawMask(k, cx + 0.38, FLOOR_Y + 0.84, cz, BLUE, mobile)
  }

  drawShelf(k, SHELF_L, 3, 2.0, mobile)
  drawShelf(k, SHELF_R, 2, 1.5, mobile)

  {
    const [cx, cz, bw, bd] = COUNTER
    k.block(WOOD, bw * 2, 1.0, bd * 2, cx, FLOOR_Y, cz)
    k.box(CREAM, bw * 2 + 0.1, 0.07, bd * 2 + 0.1, cx, FLOOR_Y + 1.03, cz)
    k.box(DARK, 0.42, 0.28, 0.34, cx - 0.9, FLOOR_Y + 1.2, cz)
    k.box(GOLD, 0.34, 0.1, 0.02, cx - 0.9, FLOOR_Y + 1.25, cz + 0.18)
    drawMask(k, cx + 0.9, FLOOR_Y + 1.06, cz + 0.05, RED, mobile)
    const jars = mobile ? 3 : 6
    k.box(WOOD_D, 3.6, 0.07, 0.4, cx, FLOOR_Y + 1.9, -hd + 0.22)
    for (let i = 0; i < jars; i++) k.cyl(ITEM_COLORS[i % ITEM_COLORS.length], 0.13, 0.11, 0.3, 6, cx - 1.5 + (3.0 / Math.max(1, jars - 1)) * i, FLOOR_Y + 1.94, -hd + 0.22)
  }

  {
    const [cx, cz, bw] = PLINTH
    k.block(CREAM, bw * 2, 0.7, bw * 2, cx, FLOOR_Y, cz)
    drawGondola(k, cx, FLOOR_Y + 0.7, cz, mobile)
  }

  const lamps = mobile ? 2 : 3
  for (let i = 0; i < lamps; i++) {
    const x = -hw / 2 + (hw / Math.max(1, lamps - 1)) * i
    k.box(LAMP, 0.6, 0.12, 0.6, x, CEIL_Y - 0.2, 0)
    k.box(DARK, 0.04, 0.35, 0.04, x, CEIL_Y - 0.1, 0)
  }
}

function drawShelf(k: Kit, s: readonly [number, number, number, number], tiers: number, h: number, mobile: boolean): void {
  const [cx, cz, bw, bd] = s
  k.block(WOOD_D, bw * 2, h, 0.06, cx, FLOOR_Y, cz - bd + 0.03)
  for (const e of [-1, 1]) k.block(WOOD, bw * 2, h, 0.08, cx, FLOOR_Y, cz + e * bd)
  const step = h / tiers
  for (let t = 0; t < tiers; t++) {
    const y = FLOOR_Y + 0.12 + t * step
    k.box(WOOD, bw * 2, 0.06, bd * 2, cx, y, cz)
    const n = mobile ? 3 : 6
    for (let i = 0; i < n; i++) {
      const z = cz - bd + 0.3 + ((bd * 2 - 0.6) / Math.max(1, n - 1)) * i
      const c = ITEM_COLORS[(i + t * 2) % ITEM_COLORS.length]
      if ((i + t) % 3 === 0) k.cyl(c, 0.1, 0.08, 0.26, 6, cx, y + 0.03, z)
      else if ((i + t) % 3 === 1) k.block(c, 0.34, 0.22, 0.26, cx, y + 0.03, z)
      else k.cone(c, 0.11, 0.3, 5, cx, y + 0.03, z)
    }
  }
}

function drawGondola(k: Kit, x: number, y: number, z: number, mobile: boolean): void {
  k.box(DARK, 0.9, 0.1, 0.22, x, y + 0.08, z)
  for (const e of [-1, 1]) k.box(DARK, 0.1, 0.22, 0.16, x + e * 0.46, y + 0.17, z, 0, 0, e * 0.35)
  k.box(RED, 0.28, 0.06, 0.18, x, y + 0.16, z)
  if (!mobile) k.box(GOLD, 0.06, 0.1, 0.02, x + 0.5, y + 0.3, z)
}

export function drawMask(k: Kit, x: number, y: number, z: number, c: number, mobile: boolean): void {
  k.ball(c, 0.15, x, y + 0.2, z, mobile ? 6 : 8, mobile ? 4 : 6, 1.25, 1, 0.55)
  for (const e of [-1, 1]) k.box(DARK, 0.07, 0.04, 0.03, x + e * 0.06, y + 0.24, z + 0.08)
  if (!mobile) k.cone(GOLD, 0.05, 0.22, 4, x + 0.12, y + 0.36, z, 0, 1, 1)
}

export function drawStandBase(k: Kit, mobile: boolean): void {
  k.cyl(WOOD_D, 0.3, 0.3, 0.1, mobile ? 6 : 10, 0, 0, 0)
  k.cyl(WOOD, 0.05, 0.05, 1.3, 6, 0, 0.1, 0)
  k.box(WOOD, 0.9, 0.05, 0.05, 0, 1.2, 0)
  k.box(CREAM, 0.7, 0.28, 0.04, 0, 0.62, 0.04)
  if (!mobile) for (const e of [-1, 1]) k.box(GOLD, 0.07, 0.07, 0.03, e * 0.22, 0.62, 0.07)
}

export function drawStandHead(k: Kit, mobile: boolean): void {
  k.ball(MASK_COLORS[0], 0.2, 0, 1.55, 0.04, mobile ? 6 : 9, mobile ? 4 : 6, 1.2, 1, 0.55)
}

export function drawStandTrim(k: Kit, mobile: boolean): void {
  for (const e of [-1, 1]) k.box(DARK, 0.09, 0.05, 0.03, e * 0.08, 1.6, 0.13)
  k.cone(GOLD, 0.05, 0.3, 4, 0.16, 1.7, 0.04)
  if (!mobile) k.cone(BLUE, 0.04, 0.26, 4, -0.16, 1.7, 0.04)
}