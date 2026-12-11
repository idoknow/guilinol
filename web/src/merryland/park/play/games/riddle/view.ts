/**
 * IDOK-644 V1 猜灯谜场景件（L2 · THREE）。
 *
 * 静态 1 网格（cutout 槽）：两根朱红灯杆（石墩 · 挑臂）、灯楼（双柱 · 琉璃顶 · 卷轴衬板；下枋挂二号灯）、起步石台。
 * 夜灯 1 网格（night 槽，桌面档）：三盏挑灯 + 灯楼檐角两盏 + 两串小灯。揭晓时对的那盏更亮、错的压暗（改顶点色，不换材质）。
 *   移动档：灯笼并进静态网格，不挂小灯串（2 DC）。
 * 谜面 / 谜签 1 网格（贴图）：灯楼竖排谜面 + 三张竖签；出题、挂签、揭晓时重画一张画布。
 *   签底一排金点 = 这盏灯下挂了几张签；揭晓：对的签描金、错的转青灰。
 * 色值只取 style/palette.ts（china + 正门金 / 黑）；不投影。
 */
import * as THREE from 'three'
import { Bucket, Kit, SERIF, canvasTexture, triangleCount } from '../../../../kit.ts'
import type { MldCircleObstacle } from '../../../../contract.ts'
import { MLD_LAND_PALETTE } from '../../../style/palette.ts'
import type { ToonSet } from '../../../style/toon.ts'
import type { MldTier } from '../../../core/types.ts'
import { groundHeight } from '../../../terrain.ts'
import { lampKit, lightLamps } from '../../../kits/night-lamp.ts'
import { RIDDLE, boardSpot, lanternSpot, riddleWorld, type Riddle, type RiddleCourt, type RiddleFx, type Spot } from './rules.ts'

const CN = MLD_LAND_PALETTE.china
const GT = MLD_LAND_PALETTE.gate
const RED = CN.primary[0]
const STONE = CN.primary[1]
const SLAB = CN.primary[2]
const CREAM = CN.primary[3]
const GREEN = CN.roof[0]
const WOOD = CN.roof[1]
const SLATE = CN.roof[2]
const GOLD = GT.accent[1]
const INK = GT.accent[3]
const css = (c: number) => `#${c.toString(16).padStart(6, '0')}`

/** 挑灯：灯心离地、灯杆在灯后多远。 */
const LAMP_Y = 2.12
const POST_BACK = 0.6
/** 谜签（米）：顶 / 宽 / 高（宽高比 = 画布签区 64×320）。 */
const SLIP_TOP = 1.82
const SLIP_W = 0.3
const SLIP_H = 1.5
/** 灯楼（米）：柱距半宽、下枋（挂二号灯）、上枋；卷轴在两枋之间（宽高比 = 画布卷轴区 320×512）。 */
const BOARD_HW = 0.8
const LINTEL_Y = 2.62
const BOARD_TOP = 4.5
const SCROLL_Y = LINTEL_Y + 0.16
const SCROLL_W = 1.0
const SCROLL_H = 1.6

/** 画布（桌面 px；移动档整体 ×0.5）：卷轴 320×512 在左，三张签各 64×320 在右上。 */
const TEX = 512
const BOARD_PX = [0, 0, 320, 512] as const
const slipPx = (i: number) => [320 + i * 64, 0, 64, 320] as const
const NUMERALS = ['一', '二', '三'] as const

export interface RiddleShow {
  readonly riddle: Riddle | null
  /** 洗位后三盏灯的答案；没出题 null。 */
  readonly opts: readonly string[] | null
  /** 谜底灯号；未揭晓 −1。 */
  readonly answer: number
  /** 每盏灯下挂了几张签。 */
  readonly hung: readonly number[]
}

export interface RiddleView {
  readonly group: THREE.Group
  readonly triangles: number
  readonly obstacles: readonly MldCircleObstacle[]
  step(dt: number, show: RiddleShow): void
  fx(fx: RiddleFx): void
  /** verify：三盏灯当前亮度倍数 + 各自首顶点红通道（看顶点色是否真改了）。 */
  probe(): { glow: number[]; red: number[] }
  dispose(): void
}

/** 世界位置 + 朝向 → Kit（局部 +z = 朝向）。 */
const frame = (k: Kit, s: Spot) => k.at(s.x, groundHeight(s.x, s.z), s.z, s.face)

/** 灯的吊绳（从 top 吊到灯顶）、签绳、签背衬（背面也是一张红签）。 */
function hangSlip(k: Kit, top: number): void {
  const lt = LAMP_Y + 0.27
  k.box(INK, 0.015, top - lt, 0.015, 0, (top + lt) / 2, 0)
  k.box(INK, 0.012, 0.06, 0.012, 0, SLIP_TOP + 0.02, 0)
  k.box(RED, SLIP_W + 0.02, SLIP_H + 0.02, 0.014, 0, SLIP_TOP - SLIP_H / 2, -0.012)
}

function lampPost(k: Kit): void {
  k.block(SLAB, 0.42, 0.16, 0.42, 0, 0, -POST_BACK)
  k.cyl(RED, 0.075, 0.06, 2.8, 8, 0, 0.16, -POST_BACK)
  k.ball(GOLD, 0.08, 0, 3.0, -POST_BACK, 8, 6)
  // 挑臂 + 斜撑
  k.box(RED, 0.07, 0.07, POST_BACK + 0.12, 0, 2.66, -POST_BACK / 2 + 0.03)
  k.beam(RED, new THREE.Vector3(0, 2.2, -POST_BACK), new THREE.Vector3(0, 2.63, -POST_BACK * 0.45), 0.05)
  hangSlip(k, 2.63)
}

/** 圆宫灯：灯身 + 上下金箍（r = 灯身半径）。 */
function lantern(k: Kit, x: number, y: number, z: number, r: number, mobile: boolean): void {
  k.ball(RED, r, x, y, z, mobile ? 8 : 10, mobile ? 6 : 8, 0.84)
  k.cyl(GOLD, r * 0.5, r * 0.42, r * 0.24, 8, x, y + r * 0.78, z)
  k.cyl(GOLD, r * 0.42, r * 0.5, r * 0.24, 8, x, y - r * 0.78 - r * 0.24, z)
}

/** 灯楼：双柱、下枋挂二号灯和签、两枋之间卷轴、琉璃两坡顶。 */
function board(k: Kit): void {
  for (const s of [-1, 1]) {
    k.block(SLAB, 0.36, 0.14, 0.36, s * BOARD_HW, 0, 0)
    k.cyl(RED, 0.085, 0.075, BOARD_TOP + 0.27 - 0.14, 8, s * BOARD_HW, 0.14, 0)
  }
  k.box(RED, BOARD_HW * 2, 0.12, 0.15, 0, LINTEL_Y, 0)
  k.box(RED, BOARD_HW * 2 + 0.3, 0.13, 0.15, 0, BOARD_TOP, 0)
  // 琉璃两坡顶 + 金脊
  const rw = BOARD_HW * 2 + 0.6
  k.box(GREEN, rw, 0.06, 0.6, 0, BOARD_TOP + 0.24, 0.24, 0, 0.5)
  k.box(GREEN, rw, 0.06, 0.6, 0, BOARD_TOP + 0.24, -0.24, 0, -0.5)
  k.box(GOLD, rw + 0.08, 0.07, 0.08, 0, BOARD_TOP + 0.4, 0)
  // 卷轴衬板 + 上下轴头
  k.box(WOOD, SCROLL_W + 0.08, SCROLL_H + 0.06, 0.04, 0, SCROLL_Y + SCROLL_H / 2, -0.035)
  for (const y of [SCROLL_Y - 0.02, SCROLL_Y + SCROLL_H + 0.02]) k.cyl(INK, 0.03, 0.03, SCROLL_W + 0.2, 6, -(SCROLL_W + 0.2) / 2, y, -0.02, 0, 0, -Math.PI / 2)
  hangSlip(k, LINTEL_Y - 0.06)
}

// ── 画布 ──

function drawBoard(ctx: CanvasRenderingContext2D, s: RiddleShow): void {
  const [x0, y0, w, h] = BOARD_PX
  ctx.fillStyle = css(CREAM)
  ctx.fillRect(x0, y0, w, h)
  ctx.strokeStyle = css(RED)
  ctx.lineWidth = 6
  ctx.strokeRect(x0 + 9, y0 + 9, w - 18, h - 18)
  ctx.lineWidth = 1.5
  ctx.strokeRect(x0 + 18, y0 + 18, w - 36, h - 36)
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  const r = s.riddle
  if (!r) {
    const sz = 92
    ctx.fillStyle = css(INK)
    ctx.font = `700 ${sz}px ${SERIF}`
    ;['灯', '谜'].forEach((ch, i) => ctx.fillText(ch, x0 + w / 2, y0 + h / 2 + (i - 0.5) * sz * 1.15))
    return
  }
  const pad = 30
  const side = 46
  // 左栏：上谜目（打一字…），下谜底（揭晓才写）
  const kind = r.kind
  const ks = 24
  ctx.fillStyle = css(RED)
  ctx.font = `600 ${ks}px ${SERIF}`
  ;[...kind].forEach((ch, i) => ctx.fillText(ch, x0 + pad + side / 2 - 4, y0 + pad + 8 + ks / 2 + i * ks * 1.1))
  if (s.answer >= 0 && s.opts) {
    const ans = [...s.opts[s.answer]]
    const as = 30
    const bh = ans.length * as * 1.08 + 16
    const bx = x0 + pad - 4
    const by = y0 + h - pad - bh
    ctx.fillStyle = css(RED)
    ctx.fillRect(bx, by, side - 2, bh)
    ctx.fillStyle = css(CREAM)
    ctx.font = `700 ${as}px ${SERIF}`
    ans.forEach((ch, i) => ctx.fillText(ch, bx + (side - 2) / 2, by + 8 + as / 2 + i * as * 1.08))
  }
  // 谜面：逗号分列，竖排右起
  const cols = r.q.split('，')
  const maxLen = Math.max(...cols.map(c => c.length))
  const areaW = w - pad * 2 - side
  const areaH = h - pad * 2 - 8
  const colW = Math.min(76, areaW / cols.length)
  const sz = Math.floor(Math.min(58, colW / 1.22, areaH / (maxLen * 1.08)))
  const right = x0 + w - pad - (areaW - colW * cols.length) / 2
  ctx.fillStyle = css(INK)
  ctx.font = `600 ${sz}px ${SERIF}`
  cols.forEach((col, ci) => {
    const cx = right - colW * (ci + 0.5)
    ;[...col].forEach((ch, i) => ctx.fillText(ch, cx, y0 + pad + 8 + sz / 2 + i * sz * 1.08))
  })
}

function drawSlip(ctx: CanvasRenderingContext2D, i: number, s: RiddleShow): void {
  const [x0, y0, w, h] = slipPx(i)
  const revealed = s.answer >= 0
  const right = revealed && s.answer === i
  const wrong = revealed && !right
  ctx.fillStyle = css(right ? GOLD : wrong ? SLATE : RED)
  ctx.fillRect(x0, y0, w, h)
  ctx.strokeStyle = css(right ? RED : GOLD)
  ctx.globalAlpha = wrong ? 0.35 : 0.9
  ctx.lineWidth = 2
  ctx.strokeRect(x0 + 4, y0 + 4, w - 8, h - 8)
  ctx.globalAlpha = 1
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  const cx = x0 + w / 2
  // 灯号
  ctx.fillStyle = css(right ? RED : GOLD)
  ctx.globalAlpha = wrong ? 0.5 : 1
  ctx.font = `700 26px ${SERIF}`
  ctx.fillText(NUMERALS[i], cx, y0 + 26)
  const text = s.opts ? s.opts[i] : ''
  if (text) {
    const chars = [...text]
    const top = y0 + 58
    const room = h - 58 - 44
    const sz = Math.floor(Math.min(50, (w - 10) / 1.02, room / (chars.length * 1.06)))
    const gap = sz * 1.06
    const start = top + (room - gap * chars.length) / 2 + gap / 2
    ctx.fillStyle = css(right ? RED : CREAM)
    ctx.font = `700 ${sz}px ${SERIF}`
    chars.forEach((ch, k) => ctx.fillText(ch, cx, start + k * gap))
  }
  // 挂了几张：底沿金点（最多两排 8 个）
  const n = Math.min(8, s.hung[i] ?? 0)
  ctx.fillStyle = css(right ? RED : GOLD)
  for (let k = 0; k < n; k++) {
    const row = Math.floor(k / 4)
    const col = k % 4
    ctx.beginPath()
    ctx.arc(x0 + 11 + col * 14, y0 + h - 30 + row * 13, 4.2, 0, Math.PI * 2)
    ctx.fill()
  }
  ctx.globalAlpha = 1
}

/** 一张贴图四边形：中心 c、右向 rt、上向 up（单位），尺寸 w×h，UV 取画布像素矩形。 */
function pushQuad(pos: number[], nor: number[], uv: number[], idx: number[], c: THREE.Vector3, rt: THREE.Vector3, up: THREE.Vector3, w: number, h: number, px: readonly [number, number, number, number]): void {
  const n = new THREE.Vector3().crossVectors(rt, up).normalize()
  const base = pos.length / 3
  const [u0, v0, pw, ph] = px
  const corners: [number, number, number, number][] = [
    [-0.5, -0.5, u0, v0 + ph],
    [0.5, -0.5, u0 + pw, v0 + ph],
    [0.5, 0.5, u0 + pw, v0],
    [-0.5, 0.5, u0, v0],
  ]
  for (const [a, b, u, v] of corners) {
    pos.push(c.x + rt.x * a * w + up.x * b * h, c.y + rt.y * a * w + up.y * b * h, c.z + rt.z * a * w + up.z * b * h)
    nor.push(n.x, n.y, n.z)
    uv.push(u / TEX, 1 - v / TEX)
  }
  idx.push(base, base + 1, base + 2, base, base + 2, base + 3)
}

export function createRiddleView(toon: ToonSet, tier: MldTier, court: RiddleCourt): RiddleView {
  const mobile = tier === 'mobile'
  const group = new THREE.Group()
  group.name = 'game:riddle'
  const lamps = [0, 1, 2].map(i => lanternSpot(court, i))
  /** 中间那盏挂在灯楼下枋。 */
  const MID = (RIDDLE.lanterns - 1) / 2
  const bd = boardSpot(court)

  // ── 静态 ──
  const sb = new Bucket()
  const k = new Kit(sb)
  const [sx, sz] = riddleWorld(court, ...RIDDLE.start)
  k.cyl(SLAB, 1.75, 1.75, 0.05, mobile ? 14 : 20, sx, groundHeight(sx, sz) - 0.01, sz)
  lamps.forEach((s, i) => i !== MID && lampPost(frame(k, s)))
  board(frame(k, bd))

  // ── 夜灯（移动档并进静态） ──
  const nb = mobile ? sb : new Bucket()
  const nk = mobile ? lampKit(k) : new Kit(nb)
  /** 三盏挑灯在夜灯桶里的顶点区间（改顶点色用）。 */
  const ranges: [number, number][] = []
  const vcount = (b: Bucket, from: number) => b.parts.slice(from).reduce((n, p) => n + (p.geo.index ? p.geo.index.count : p.geo.attributes.position.count), 0)
  let vAt = 0
  for (const s of lamps) {
    const before = nb.parts.length
    lantern(frame(nk, s), 0, LAMP_Y, 0, 0.27, mobile)
    const n = vcount(nb, before)
    ranges.push([vAt, vAt + n])
    vAt += n
  }
  {
    const f = frame(nk, bd)
    for (const s of [-1, 1]) {
      f.box(INK, 0.012, 0.22, 0.012, s * (BOARD_HW + 0.22), BOARD_TOP + 0.02, 0.3)
      lantern(f, s * (BOARD_HW + 0.22), BOARD_TOP - 0.24, 0.3, 0.13, mobile)
    }
  }
  if (!mobile) {
    // 两串小灯：灯楼檐角 → 两侧灯杆顶，垂弧 0.45 m
    const roofW = (side: number) => {
      const c = Math.cos(bd.face)
      const s = Math.sin(bd.face)
      return new THREE.Vector3(bd.x + c * side * (BOARD_HW + 0.32), groundHeight(bd.x, bd.z) + BOARD_TOP + 0.18, bd.z - s * side * (BOARD_HW + 0.32))
    }
    const postTop = (s: Spot) => new THREE.Vector3(s.x - Math.sin(s.face) * POST_BACK, groundHeight(s.x, s.z) + 2.98, s.z - Math.cos(s.face) * POST_BACK)
    for (const [a, b] of [
      [roofW(-1), postTop(lamps[2])],
      [roofW(1), postTop(lamps[0])],
    ]) {
      const N = 5
      const pts = Array.from({ length: N + 1 }, (_, i) => {
        const t = i / N
        return new THREE.Vector3().lerpVectors(a, b, t).add(new THREE.Vector3(0, -0.45 * 4 * t * (1 - t), 0))
      })
      for (let i = 0; i < N; i++) k.beam(INK, pts[i], pts[i + 1], 0.014)
      for (let i = 1; i < N; i++) {
        k.box(INK, 0.01, 0.12, 0.01, pts[i].x, pts[i].y - 0.06, pts[i].z)
        lantern(nk, pts[i].x, pts[i].y - 0.2, pts[i].z, 0.09, false)
      }
    }
  }

  const sg = sb.build()!
  const stat = new THREE.Mesh(sg, toon.slot('cutout', sg))
  stat.name = 'riddle:static'
  const meshes: THREE.Mesh[] = [stat]
  let lampCol: THREE.BufferAttribute | null = null
  let lampBase: Float32Array | null = null
  if (!mobile) {
    const ng = nb.build()!
    const night = new THREE.Mesh(ng, toon.slot('night', ng))
    night.name = 'riddle:lamps'
    meshes.push(night)
    lampCol = ng.getAttribute('color') as THREE.BufferAttribute
    lampBase = Float32Array.from(lampCol.array as Float32Array)
  } else lightLamps(toon, stat, 'cutout')

  // ── 谜面 / 谜签贴图 ──
  const scale = mobile ? 0.5 : 1
  let shown: RiddleShow = { riddle: null, opts: null, answer: -1, hung: [0, 0, 0] }
  const paint = (ctx: CanvasRenderingContext2D) => {
    ctx.save()
    ctx.scale(scale, scale)
    ctx.clearRect(0, 0, TEX, TEX)
    drawBoard(ctx, shown)
    for (let i = 0; i < 3; i++) drawSlip(ctx, i, shown)
    ctx.restore()
  }
  const tex = canvasTexture(TEX * scale, TEX * scale, paint)
  tex.name = 'riddle:paper'
  const pos: number[] = []
  const nor: number[] = []
  const uv: number[] = []
  const idx: number[] = []
  const UP = new THREE.Vector3(0, 1, 0)
  const rightOf = (face: number) => new THREE.Vector3(Math.cos(face), 0, -Math.sin(face))
  {
    const gy = groundHeight(bd.x, bd.z)
    pushQuad(pos, nor, uv, idx, new THREE.Vector3(bd.x, gy + SCROLL_Y + SCROLL_H / 2, bd.z), rightOf(bd.face), UP, SCROLL_W, SCROLL_H, BOARD_PX)
  }
  lamps.forEach((s, i) => {
    const gy = groundHeight(s.x, s.z)
    pushQuad(pos, nor, uv, idx, new THREE.Vector3(s.x, gy + SLIP_TOP - SLIP_H / 2, s.z), rightOf(s.face), UP, SLIP_W, SLIP_H, slipPx(i))
  })
  const pg = new THREE.BufferGeometry()
  pg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  pg.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3))
  pg.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
  pg.setIndex(idx)
  const paperMat = new THREE.MeshLambertMaterial({ map: tex, emissiveMap: tex, emissive: 0xffffff, emissiveIntensity: 0.15 })
  paperMat.name = 'riddle:paper'
  const paper = new THREE.Mesh(pg, paperMat)
  paper.name = 'riddle:paper'
  meshes.push(paper)
  for (const m of meshes) {
    m.matrixAutoUpdate = false
    m.updateMatrix()
    m.castShadow = false
    m.receiveShadow = false
    group.add(m)
  }

  const obstacles: MldCircleObstacle[] = [
    ...lamps.filter((_, i) => i !== MID).map(s => ({ kind: 'circle' as const, x: s.x - Math.sin(s.face) * POST_BACK, z: s.z - Math.cos(s.face) * POST_BACK, r: 0.3, label: 'riddle-lamp' })),
    ...[-1, 1].map(side => ({ kind: 'circle' as const, x: bd.x + Math.cos(bd.face) * side * BOARD_HW, z: bd.z - Math.sin(bd.face) * side * BOARD_HW, r: 0.3, label: 'riddle-board' })),
    // 灯楼当中挂签处不让穿
    { kind: 'circle', x: bd.x, z: bd.z, r: 0.35, label: 'riddle-board' },
  ]

  /** 灯亮度：当前 / 锁签闪一下。 */
  const glow = [1, 1, 1]
  const pulse = [0, 0, 0]
  let lastKey = ''
  const keyOf = (s: RiddleShow) => `${s.riddle?.q ?? ''}|${s.opts?.join(',') ?? ''}|${s.answer}|${s.hung.join(',')}`
  const nightMat = toon.slot('night')

  return {
    group,
    triangles: triangleCount(group),
    obstacles,
    step(dt, show) {
      const key = keyOf(show)
      if (key !== lastKey) {
        lastKey = key
        shown = show
        const ctx = (tex.image as HTMLCanvasElement).getContext('2d')
        if (ctx) {
          paint(ctx)
          tex.needsUpdate = true
        }
      }
      // 夜里纸面跟着灯亮一点（白天 0.15）
      paperMat.emissiveIntensity = 0.15 + Math.min(0.55, nightMat.emissiveIntensity * 0.45)
      if (!lampCol || !lampBase) return
      let dirty = false
      for (let i = 0; i < 3; i++) {
        pulse[i] = Math.max(0, pulse[i] - dt * 3)
        const want = show.answer >= 0 ? (show.answer === i ? 1.45 : 0.4) : 1 + pulse[i] * 0.4
        const g = glow[i] + (want - glow[i]) * (1 - Math.exp(-8 * dt))
        if (Math.abs(g - glow[i]) < 1e-3 && Math.abs(want - glow[i]) < 1e-3) continue
        glow[i] = Math.abs(want - g) < 1e-3 ? want : g
        const [a, b] = ranges[i]
        const arr = lampCol.array as Float32Array
        for (let v = a * 3; v < b * 3; v++) arr[v] = lampBase[v] * glow[i]
        dirty = true
      }
      if (dirty) lampCol.needsUpdate = true
    },
    fx(fx) {
      if (fx.kind === 'lock') pulse[fx.opt] = 1
    },
    probe: () => ({
      glow: [...glow],
      red: ranges.map(([a]) => (lampCol ? (lampCol.array as Float32Array)[a * 3] : -1)),
    }),
    dispose() {
      group.removeFromParent()
      for (const m of meshes) m.geometry.dispose()
      paperMat.dispose()
      tex.dispose()
    },
  }
}
