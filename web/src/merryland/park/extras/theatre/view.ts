/**
 * IDOK-644 V1 欢乐剧场场景（L1 · THREE）：贴在 joyTheatre 门洞前的舞台、幕框、幕布、后台侧门、观众站位、灯架。
 *
 * - 静态 1 网格（ctx.toon 共享材质）：木台 + 半圆伸台 + 台口脚灯、幕框（两柱 + 扇贝帷头）、后台侧门 + 台阶、两根灯架、观众站位圈。
 * - 动态 1 网格（batch.ts 合批）：两扇幕布（开演向两侧收拢）、帷头 7 盏热度灯（亮几盏 = 全场热度）、
 *   台上 3 件道具（扇 / 花球 / 扇，踩准了举起来）、台下 8 面彩旗（喝彩举旗）、彩带、幕后探头的小丑（满堂彩彩蛋）。
 * - 双档都是 2 DC。超出显示半径整组隐藏（index.ts）。lands/ 不动：幕框、幕布是独立网格，贴墙前 8–20 cm。
 */
import * as THREE from 'three'
import type { MldObstacle } from '../../../contract.ts'
import type { MldTier } from '../../core/types.ts'
import { Bucket, Kit, T, triangleCount } from '../../../kit.ts'
import type { ToonSet } from '../../style/toon.ts'
import { groundHeight, groundMinUnder } from '../../terrain.ts'
import { DynBatch, type DynPiece } from './batch.ts'
import type { Act } from './rules.ts'
import { BACKDOOR, DECK, DOOR, SEATS, STAGE_C, WALL_Z } from './sites.ts'

const WOOD = 0xb07a48
const WOOD2 = 0x93623a
const WOOD_DK = 0x5c3a22
const RED = 0xc8503a
const CURTAIN = 0xa8282e
const CURTAIN2 = 0x8a1e26
const GOLD = 0xe8b840
const GOLD2 = 0xf6dc7a
const CREAM = 0xf3ead8
const INK = 0x2a2230
const PINK = 0xf58cb8
const SKY = 0x6ec6f0
const BLUE = 0x1f5fd0
const LILAC = 0xc99ad8
const BULB_OFF = 0x6a5a48
const BULB_ON = 0xfff2b0
const IRON = 0x3c3c44

const gy = (x: number, z: number) => groundHeight(x, z)
const ease = (k: number) => 1 - (1 - Math.min(1, Math.max(0, k))) ** 3
const clamp01 = (k: number) => Math.min(1, Math.max(0, k))

/** 画面上一个人（演员 / 观众）此刻的状态。 */
export interface Actor {
  readonly x: number
  readonly z: number
  /** 面朝方向（atan2(dx, dz)）。 */
  readonly face: number
  /** 台上：站在木台上（脚底抬 DECK.y）。 */
  readonly onDeck: boolean
  /** 正在演的动作与进度（0..1）；null = 站着。 */
  readonly act: Act | null
  readonly k: number
}

export interface ViewState {
  /** 幕布开合目标（0 = 合，1 = 开）。 */
  readonly open: number
  readonly heat: number
  readonly stage: readonly (Actor | null)[]
  readonly crowd: readonly (Actor | null)[]
}

export interface TheatreView {
  readonly group: THREE.Group
  readonly obstacles: readonly MldObstacle[]
  readonly triangles: number
  /** 满堂彩：彩带 + 幕后小丑探头。 */
  egg(): void
  /** 彩蛋还在演（秒）。 */
  readonly eggLeft: number
  step(dt: number, s: ViewState | null): void
  dispose(): void
}

/** 半圆伸台（CylinderGeometry 半边，朝 +z）。 */
function halfDisc(r: number, h: number, seg: number): THREE.BufferGeometry {
  return new THREE.CylinderGeometry(r, r, h, seg, 1, false, -Math.PI / 2, Math.PI)
}

function deck(k: Kit, mobile: boolean): void {
  const w = DECK.x1 - DECK.x0
  const d = DECK.z1 - DECK.z0
  const cx = (DECK.x0 + DECK.x1) / 2
  const cz = (DECK.z0 + DECK.z1) / 2
  const y0 = gy(cx, cz)
  // 台身下探到占地最低地面（台面高度不变，坡上低侧不露缝）
  const sink = Math.max(0, y0 - groundMinUnder(cx, cz, 0, w / 2, d / 2)) + 0.03
  k.block(WOOD, w, DECK.y + sink, d, cx, y0 - sink, cz)
  // 伸台：半圆，前沿一圈红漆
  const seg = mobile ? 8 : 14
  k.geo(WOOD, halfDisc(DECK.apronR, DECK.y, seg), STAGE_C[0], y0 + DECK.y / 2, DECK.z1, 0, 0, 0, 1)
  k.geo(RED, halfDisc(DECK.apronR + 0.06, DECK.y * 0.9, seg), STAGE_C[0], y0 + DECK.y * 0.45, DECK.z1 + 0.001, 0, 0, 0, 1)
  // 木纹缝
  const n = mobile ? 6 : 12
  for (let i = 1; i < n; i++) k.box(WOOD2, 0.035, 0.006, d - 0.1, DECK.x0 + (w * i) / n, y0 + DECK.y + 0.003, cz)
  // 前沿裙边：红底金线
  k.box(RED, w, DECK.y * 0.9, 0.05, cx, y0 + DECK.y * 0.45, DECK.z1 + 0.02)
  k.box(GOLD, w, 0.025, 0.06, cx, y0 + DECK.y + 0.005, DECK.z1 + 0.02)
  // 脚灯：伸台前沿一圈小灯罩
  const lamps = mobile ? 5 : 9
  for (let i = 0; i < lamps; i++) {
    const a = -Math.PI / 2 + 0.25 + ((Math.PI - 0.5) * i) / (lamps - 1)
    const x = STAGE_C[0] + Math.sin(a) * (DECK.apronR - 0.18)
    const z = DECK.z1 + Math.cos(a) * (DECK.apronR - 0.18)
    k.box(WOOD_DK, 0.2, 0.07, 0.12, x, y0 + DECK.y + 0.035, z, a)
    k.ball(BULB_ON, 0.07, x + Math.sin(a) * -0.03, y0 + DECK.y + 0.09, z + Math.cos(a) * -0.03, 6, 4, 0.8)
  }
}

/** 幕框：两根奶白柱 + 金柱头 + 红帷头（下沿扇贝），贴门洞前。 */
function frame(k: Kit, mobile: boolean): void {
  const z = WALL_Z + 0.16
  const y0 = gy(DOOR.x, z)
  const half = DOOR.w / 2
  for (const s of [-1, 1]) {
    const x = DOOR.x + s * (half + 0.2)
    // 柱脚落各自脚下地面（门洞两侧地面有坡：低侧柱不悬空），柱顶仍齐 y0 基准
    const yb = Math.min(y0, gy(x, z)) - 0.03
    k.block(CREAM, 0.42, DOOR.h + 0.5 + y0 - yb, 0.26, x, yb, z)
    k.block(GOLD, 0.52, 0.16, 0.32, x, Math.max(yb, gy(x, z) - 0.02), z)
    k.block(GOLD, 0.52, 0.18, 0.32, x, y0 + DOOR.h + 0.32, z)
    k.ball(GOLD2, 0.14, x, y0 + DOOR.h + 0.62, z + 0.05, mobile ? 6 : 8, 5)
  }
  // 帷头
  const vw = DOOR.w + 0.4
  const vy = y0 + DOOR.h - 0.28
  k.box(CURTAIN, vw, 0.62, 0.14, DOOR.x, vy + 0.31, z + 0.1)
  k.box(GOLD, vw, 0.06, 0.16, DOOR.x, vy + 0.6, z + 0.1)
  const sc = mobile ? 5 : 9
  for (let i = 0; i < sc; i++) {
    const x = DOOR.x - vw / 2 + (vw * (i + 0.5)) / sc
    k.ball(CURTAIN2, vw / sc / 2, x, vy, z + 0.12, mobile ? 6 : 8, 4, 0.55, 1, 0.3)
    k.ball(GOLD, 0.05, x, vy - 0.12, z + 0.2, 5, 3)
  }
}

/** 后台侧门：墙上门板 + 门框 + 圆舷窗 + 台阶 + 一盏小壁灯。 */
function backdoor(k: Kit, mobile: boolean): void {
  const x = BACKDOOR.x
  const z = WALL_Z + 0.04
  const y0 = gy(x, z + 0.6)
  k.block(WOOD_DK, 1.42, 2.62, 0.08, x, y0, z)
  k.block(LILAC, 1.18, 2.42, 0.06, x, y0 + 0.1, z + 0.04)
  k.box(WOOD_DK, 1.0, 0.04, 0.03, x, y0 + 1.2, z + 0.085)
  k.cyl(GOLD, 0.24, 0.24, 0.04, mobile ? 8 : 12, x, y0 + 1.85, z + 0.07, 0, Math.PI / 2)
  k.cyl(SKY, 0.18, 0.18, 0.04, mobile ? 8 : 12, x, y0 + 1.85, z + 0.09, 0, Math.PI / 2)
  k.ball(GOLD, 0.06, x + 0.42, y0 + 1.15, z + 0.12, 6, 4)
  k.block(WOOD2, 1.7, 0.12, 0.62, x, y0, z + 0.36)
  k.block(IRON, 0.08, 0.3, 0.12, x + 0.95, y0 + 2.5, z + 0.06)
  k.ball(BULB_ON, 0.12, x + 0.95, y0 + 2.4, z + 0.2, 6, 4)
}

/** 灯架：一根杆 + 斜挑的聚光灯头，朝台口。 */
function lampPost(k: Kit, mobile: boolean, x: number, z: number): void {
  const y0 = gy(x, z)
  const face = Math.atan2(STAGE_C[0] - x, DECK.z0 + 1 - z)
  const seg = mobile ? 5 : 7
  k.cyl(IRON, 0.16, 0.12, 0.12, seg, x, y0, z)
  k.cyl(IRON, 0.06, 0.05, 3.6, seg, x, y0, z)
  const h = k.at(x, y0 + 3.6, z, face)
  h.box(IRON, 0.5, 0.06, 0.06, 0, 0, 0)
  for (const s of [-1, 1]) {
    h.cyl(INK, 0.15, 0.2, 0.36, seg, s * 0.22, 0, 0.02, 0, 1.15)
    h.cyl(BULB_ON, 0.17, 0.17, 0.02, seg, s * 0.22, -0.07, 0.2, 0, 1.15)
  }
}

/** 彩带（一条细长纸带）。 */
const RIBBON = [PINK, GOLD2, SKY, LILAC, 0xffffff, RED] as const

interface Ribbon {
  readonly p: DynPiece
  x: number
  y: number
  z: number
  vy: number
  spin: number
  ph: number
  live: number
}

export const LAMP_POSTS: readonly (readonly [number, number])[] = [
  [127.2, -85.4],
  [137.6, -85.4],
]

export function createTheatreView(toon: ToonSet, tier: MldTier): TheatreView {
  const mobile = tier === 'mobile'
  const group = new THREE.Group()
  group.name = 'extra:theatre'
  const obstacles: MldObstacle[] = []

  // ── 静态 ──
  const sb = new Bucket()
  const k0 = new Kit(sb)
  deck(k0, mobile)
  frame(k0, mobile)
  backdoor(k0, mobile)
  for (const [x, z] of LAMP_POSTS) lampPost(k0, mobile, x, z)
  // 观众站位圈（小圆垫，红奶白相间）
  const pad = new THREE.CircleGeometry(0.34, mobile ? 6 : 10).rotateX(-Math.PI / 2)
  SEATS.forEach(([x, z], i) => {
    k0.geo(i % 2 ? CREAM : RED, pad.clone(), x, gy(x, z) + 0.035, z)
    k0.geo(GOLD, pad.clone().scale(0.45, 1, 0.45), x, gy(x, z) + 0.04, z)
  })
  pad.dispose()
  const sg = sb.build()!
  const stat = new THREE.Mesh(sg, toon.slot('toon', sg))
  stat.name = 'theatre:static'
  stat.matrixAutoUpdate = false
  group.add(stat)
  for (const [x, z] of LAMP_POSTS) obstacles.push({ kind: 'circle', x, z, r: 0.22, label: 'theatre:lamp' })
  obstacles.push({ kind: 'box', x: BACKDOOR.x, z: WALL_Z + 0.36, hw: 0.85, hd: 0.08, rot: 0, label: 'theatre:step' })

  // ── 动态 ──
  const batch = new DynBatch()
  const fold = mobile ? 4 : 7
  /** 幕布：局部原点 = 外侧上沿（收拢时往外缩），向门中线铺开 1 个单位（按半门宽缩放，不用负缩放免得翻面）。 */
  const curtainP = [-1, 1].map(s =>
    batch.draw(k => {
      for (let i = 0; i < fold; i++) {
        const w = 1 / fold
        k.box(i % 2 ? CURTAIN : CURTAIN2, w * 1.02, DOOR.h, i % 2 ? 0.1 : 0.06, -s * w * (i + 0.5), -DOOR.h / 2, i % 2 ? 0.02 : 0)
      }
      k.box(GOLD, 1, 0.08, 0.12, -s * 0.5, -DOOR.h + 0.06, 0.02)
    }),
  )
  /** 收拢的幕布束带（开着时才显示）。 */
  const tieP = [-1, 1].map(() => batch.draw(k => k.box(GOLD, 0.34, 0.1, 0.2, 0, 0, 0)))
  const BULBS = 7
  const bulbOff: DynPiece[] = []
  const bulbOn: DynPiece[] = []
  for (let i = 0; i < BULBS; i++) {
    bulbOff.push(batch.draw(k => k.ball(BULB_OFF, 0.09, 0, 0, 0, 6, 4)))
    bulbOn.push(batch.draw(k => k.ball(BULB_ON, 0.12, 0, 0, 0, 6, 4)))
  }
  // 道具：扇（半圆扇面 + 扇骨）/ 花球
  const fan = (c: number) =>
    batch.draw(k => {
      k.box(WOOD_DK, 0.03, 0.34, 0.03, 0, 0.17, 0)
      k.geo(c, new THREE.CircleGeometry(0.42, mobile ? 6 : 9, 0, Math.PI), 0, 0.3, 0, 0, 0, 0)
      k.geo(GOLD, new THREE.CircleGeometry(0.44, mobile ? 6 : 9, 0, Math.PI), 0, 0.29, -0.01, Math.PI, 0, 0)
    })
  const ball = () =>
    batch.draw(k => {
      k.box(WOOD_DK, 0.03, 0.36, 0.03, 0, 0.18, 0)
      k.ball(PINK, 0.2, 0, 0.45, 0, mobile ? 6 : 8, 5)
      k.ball(GOLD2, 0.1, 0.13, 0.52, 0.08, 5, 3)
      k.ball(SKY, 0.1, -0.12, 0.5, 0.1, 5, 3)
    })
  const propP = [fan(PINK), ball(), fan(SKY)]
  const FLAG_C = [PINK, GOLD2, SKY, LILAC, RED, GOLD2, PINK, SKY]
  const flagP = SEATS.map((_, i) =>
    batch.draw(k => {
      k.box(WOOD_DK, 0.025, 0.5, 0.025, 0, 0.25, 0)
      const tri = new THREE.BufferGeometry()
      tri.setAttribute('position', new THREE.Float32BufferAttribute([0, 0.5, 0, 0, 0.26, 0, 0.36, 0.38, 0, 0, 0.5, 0, 0.36, 0.38, 0, 0, 0.26, 0], 3))
      tri.computeVertexNormals()
      k.geo(FLAG_C[i % FLAG_C.length]!, tri)
    }),
  )
  const ribbons: Ribbon[] = Array.from({ length: mobile ? 14 : 30 }, (_, i) => ({
    p: batch.draw(k => k.box(RIBBON[i % RIBBON.length]!, 0.07, 0.3, 0.012)),
    x: 0,
    y: 0,
    z: 0,
    vy: 0,
    spin: 0,
    ph: 0,
    live: 0,
  }))
  /** 小丑脸（原创）：白脸、红鼻、蓝菱形眼、红笑口、彩褶领、尖帽。局部原点 = 脸心，正面 +z。 */
  const clownP = batch.draw(k => {
    k.ball(0xfbf6ee, 0.34, 0, 0, 0, mobile ? 8 : 10, 7, 1.05)
    k.ball(0xe23a3a, 0.08, 0, -0.02, 0.33, 6, 4)
    for (const s of [-1, 1]) {
      k.box(BLUE, 0.1, 0.1, 0.03, s * 0.13, 0.1, 0.3, 0, 0, Math.PI / 4)
      k.box(INK, 0.035, 0.05, 0.035, s * 0.13, 0.1, 0.32)
      k.ball(PINK, 0.06, s * 0.2, -0.08, 0.26, 5, 3, 0.6)
      k.ball(0xf6a23a, 0.12, s * 0.33, 0.12, -0.02, 6, 4)
    }
    k.box(0xe23a3a, 0.22, 0.04, 0.03, 0, -0.16, 0.31)
    for (const s of [-1, 1]) k.box(0xe23a3a, 0.07, 0.04, 0.03, s * 0.12, -0.13, 0.31, 0, 0, s * 0.5)
    const n = mobile ? 6 : 9
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2
      k.ball(i % 3 === 0 ? GOLD2 : i % 3 === 1 ? SKY : PINK, 0.1, Math.sin(a) * 0.28, -0.38, Math.cos(a) * 0.2, 5, 3, 0.6)
    }
    k.cone(GOLD2, 0.22, 0.42, mobile ? 6 : 8, 0, 0.28, 0, 0, 1, 1)
    k.ball(0xe23a3a, 0.07, 0, 0.72, 0, 5, 3)
  })
  const dyn = batch.build(g => toon.slot('toon', g), 'theatre:dynamic')
  group.add(dyn)

  const zC = WALL_Z + 0.32
  const yTop = gy(DOOR.x, zC) + DOOR.h - 0.05
  let open = 0
  let eggT = 0
  let clock = 0
  const lastLit: boolean[] = Array.from({ length: BULBS }, () => false)
  let litInit = false
  const m4 = new THREE.Matrix4()

  const placeCurtains = () => {
    const half = DOOR.w / 2
    const e = ease(open)
    curtainP.forEach((p, j) => {
      const s = j === 0 ? -1 : 1
      const x = DOOR.x + s * half
      // 合：铺满半门（内沿在门中线）；开：收成 0.22 宽一束贴边，下摆往外撩一点
      const sx = half * (1 - e * 0.84)
      p.set(m4.copy(T(x, yTop, zC + 0.02 * j, 0, 0, 0, sx, 1, 1)))
      const tie = tieP[j]!
      if (e > 0.6) tie.set(T(x - s * (sx * 0.5), yTop - DOOR.h * 0.55, zC + 0.08))
      else tie.hide()
    })
  }

  const heatBulbs = (heat: number) => {
    const lit = Math.round(clamp01(heat) * BULBS)
    const z = WALL_Z + 0.42
    const y = gy(DOOR.x, z) + DOOR.h - 0.36
    for (let i = 0; i < BULBS; i++) {
      const on = i < lit
      if (litInit && lastLit[i] === on) continue
      lastLit[i] = on
      // 从两边往中间亮：0 6 1 5 2 4 3
      const at = i % 2 === 0 ? i / 2 : BULBS - 1 - (i - 1) / 2
      const bx = DOOR.x - DOOR.w / 2 + 0.25 + ((DOOR.w - 0.5) * at) / (BULBS - 1)
      if (on) {
        bulbOn[i]!.set(T(bx, y, z))
        bulbOff[i]!.hide()
      } else {
        bulbOff[i]!.set(T(bx, y, z))
        bulbOn[i]!.hide()
      }
    }
    litInit = true
  }

  /** 演员手里的道具：平时垂在身侧，举 / 转 / 上前 / 鞠躬各有一套摆法。 */
  const drawProp = (p: DynPiece, a: Actor | null, crowd: boolean) => {
    if (!a) {
      p.hide()
      return
    }
    const y0 = gy(a.x, a.z) + (a.onDeck ? DECK.y : 0)
    const side = 0.36
    const rx = Math.cos(a.face) * -side
    const rz = Math.sin(a.face) * side
    const k = a.act ? clamp01(a.k) : 0
    const up = a.act && a.act !== 'bow' ? Math.sin(k * Math.PI) : 0
    const wave = a.act === 'cheer' || a.act === 'prop' ? Math.sin(clock * 14) * 0.35 * up : 0
    let y = y0 + (crowd ? 0.95 : 0.9) + up * (crowd ? 0.95 : 1.05)
    let tilt = -0.5 + up * 0.5 + wave
    if (a.act === 'bow') {
      y -= Math.sin(k * Math.PI) * 0.25
      tilt = -0.5 - Math.sin(k * Math.PI) * 0.9
    }
    const spin = a.act === 'turn' ? k * Math.PI * 2 : 0
    p.set(T(a.x + rx + Math.sin(a.face) * 0.12, y, a.z + rz + Math.cos(a.face) * 0.12, a.face + spin, 0, tilt))
  }

  const dropRibbons = () => {
    ribbons.forEach((r, i) => {
      r.x = DECK.x0 + 0.4 + Math.random() * (DECK.x1 - DECK.x0 - 0.8) // rng:visual
      r.z = DECK.z0 + 0.6 + Math.random() * (DECK.z1 - DECK.z0 + 1.4) // rng:visual
      r.y = gy(r.x, r.z) + 5.3 + Math.random() * 1.2 + (i % 3) * 0.3 // rng:visual
      r.vy = 0.9 + Math.random() * 0.6 // rng:visual
      r.spin = (Math.random() - 0.5) * 7 // rng:visual
      r.ph = Math.random() * 6 // rng:visual
      r.live = 6.5
    })
  }

  const stepRibbons = (dt: number) => {
    for (const r of ribbons) {
      if (r.live <= 0) continue
      r.live -= dt
      const floor = gy(r.x, r.z) + 0.02
      if (r.y > floor) {
        r.y = Math.max(floor, r.y - r.vy * dt)
        r.x += Math.sin(clock * 2.2 + r.ph) * 0.5 * dt
        r.z += Math.cos(clock * 1.7 + r.ph) * 0.3 * dt
      }
      if (r.live <= 0) {
        r.p.hide()
        continue
      }
      const landed = r.y <= floor + 0.001
      r.p.set(T(r.x, r.y + (landed ? 0 : 0.15), r.z, r.ph + clock * (landed ? 0 : r.spin), landed ? Math.PI / 2 : Math.sin(clock * 5 + r.ph) * 0.8, 0))
    }
  }

  /** 小丑：从左幕束后探出半张脸、歪头、晃两下、缩回去。 */
  const stepClown = () => {
    if (eggT <= 0) {
      clownP.hide()
      return
    }
    const T0 = 6.5 - eggT
    const out = ease(T0 / 0.8) * (1 - ease((T0 - 5.2) / 0.6))
    if (out <= 0.001) {
      clownP.hide()
      return
    }
    const half = DOOR.w / 2
    const edge = DOOR.x - half + half * (1 - ease(open) * 0.84) - 0.05
    const x = edge - 0.32 + out * 0.62
    const z = zC - 0.12
    const y = gy(DOOR.x, z) + 2.55 + Math.sin(T0 * 3) * 0.05
    clownP.set(T(x, y, z, 0.25, 0, -0.35 * out + Math.sin(T0 * 4) * 0.12))
  }

  placeCurtains()
  heatBulbs(0)
  for (const p of propP) p.hide()
  for (const p of flagP) p.hide()
  for (const r of ribbons) r.p.hide()
  clownP.hide()

  return {
    group,
    obstacles,
    get triangles() {
      return triangleCount(group)
    },
    get eggLeft() {
      return eggT
    },
    egg() {
      eggT = 6.5
      dropRibbons()
    },
    step(dt, s) {
      clock += dt
      const want = s ? s.open : 0
      if (Math.abs(want - open) > 1e-3) {
        open += Math.sign(want - open) * Math.min(Math.abs(want - open), dt / 1.6)
        placeCurtains()
      }
      heatBulbs(s ? s.heat : 0)
      propP.forEach((p, i) => drawProp(p, s?.stage[i] ?? null, false))
      flagP.forEach((p, i) => drawProp(p, s?.crowd[i] ?? null, true))
      if (eggT > 0) eggT = Math.max(0, eggT - dt)
      stepRibbons(dt)
      stepClown()
      batch.flush()
    },
    dispose() {
      batch.dispose()
      stat.geometry.dispose()
      group.removeFromParent()
    },
  }
}
