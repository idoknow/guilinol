/**
 * 神马影院 `china.shenma`（欢乐中国城）V1 项目插件。
 *
 * 乘坐流程（围合 / 闸 / 出口通道 / 同队 / 自由视角）由框架按 ./flow.ts 全自动；分座 + 进出场走位 + 4D 抖动在 ./seat.ts（片区 rides.ts 登记）。
 * 本文件只管陈设与彩蛋：
 * - 候场廊：排队迷宫上方朱柱青瓦两坡顶（柱立迷宫外框栏线外，避开牌坊柱与临街铺面），后檐下挂四张片子海报。
 * - 出口 V2 钩子位：出口闸外入口支路西侧「照片取件」小亭（青瓦顶 + 金框样片板，柜台不营业）。
 * - 专属彩蛋「银幕神马」：取件亭边石座上一匹带翅白马。看片时它从银幕里跃出、掠过观众头顶再回银幕（这时石座是空的）；
 *   散场出来它又站回石座。走近 F 摸一下——「神马都是浮云」：白马缩成一朵白云升起飘一圈，10 s 后落回变回马。
 *
 * V2 喝彩（12-05，./cheer.ts 纯逻辑 + ./cheer-view.ts 场景件）：演出段（ride().id === 本项目 && stage === 'ride'）接住 F——
 * 银幕下沿一排灯逐盏亮到头就是喝彩点，窗内按 F 算合拍；NPC 观众按各自命中率自动喝彩（被玩家带动），台口评分匾实时显示全场合拍率；
 * 全场越齐结尾神马越大（复用片中飞行 flyAt + 浮云 poof，按档放大），散场 toast 一行；自己 ≥ 80% 且全场 ≥ 70% 记「最佳观众」。
 *
 * 预算：两档都是 1 DC（静态 cutout，ctx.toon 共享材质）；神马 / 浮云顶点并在静态网格末尾，只在动的时候逐帧改写（不另起 DC）。
 * 喝彩件另 1 DC（ctx.toon 自发光变体，只改顶点色），只在本项目演出段显示，平时 0 DC / 0△。
 * 离迷宫 / 取件亭 / 神马 / 影院都超 70 m（移动 40 m）整组隐藏。
 */
import * as THREE from 'three'
import type { MldObstacle } from '../../../contract.ts'
import { insideObstacle, isWater } from '../../../collision.ts'
import { Bucket, Kit } from '../../../kit.ts'
import { getPathQuery } from '../../core/paths.ts'
import { pathEdgeDist } from '../../dress/queue-maze.ts'
import type { ModCtx, ModInstance, ParkMod } from '../../mods/host.ts'
import { createLocalLink } from '../../play/glol-link.ts'
import { groundHeight } from '../../terrain.ts'
import {
  ACH_ID, CHEER_T0, CheerRound, FINALE, LEAD_MAX_S, cheerAward, cloudFade, finaleAt, finaleTier, lampPhase,
} from './cheer.ts'
import { LAMP, createCheerView } from './cheer-view.ts'
import flow from './flow.ts'
import {
  ARCH, FLY, GALLERY, HORSE_PREF, HORSE_REACH_M, KIOSK, KIOSK_PREF, MAZE, MOD_LABEL, PLINTH_H, POOF_S, RIDE_ID, SITE,
  flyAt, hallToWorld, inHall, mazeToWorld, poof, type XZ,
} from './layout.ts'

const HIDE_M = { desktop: 70, mobile: 40 } as const

const COL_RED = 0xa82420
const TILE = 0x1f4d3a
const TILE_UNDER = 0xd8642a
const GOLD = 0xd9a53f
const STONE = 0xb9b2a4
const WOOD = 0x6b4426
const CREAM = 0xf2ead8
const INK = 0x2a2226
const HORSE_W = 0xf4f1ea
const WING = 0xf6e7b8
const CLOUD = 0xfbfbf8

// ── 绘制 ─────────────────────────────────────────────────────────────────

/** 迷宫系 → 世界 Kit 原点（地面高），ry = 0（迷宫 u = −z，v = −x，与世界轴对齐）。 */
function gallery(k: Kit, mobile: boolean, own: MldObstacle[]): void {
  const G = GALLERY
  const aF = -0.25
  const aB = MAZE.depth + 0.3
  // 前排不立西山柱：牌坊在迷宫西侧临街（迷宫系 a 0.8、b 19.4），西山前角柱会落进牌坊口；后排东柱避临街铺面（x ≥ 142）
  const bE = -0.35
  const front = [bE, 4.75, 8.4]
  const back = [bE, MAZE.width / 2, MAZE.width + 0.3]
  const bW = MAZE.width + 0.3
  const gy = (x: number, z: number) => groundHeight(x, z)
  const y0 = Math.min(...[...front.map(b => mazeToWorld(aF, b)), ...back.map(b => mazeToWorld(aB, b))].map(([x, z]) => gy(x, z)))
  const col = (a: number, b: number) => {
    const [x, z] = mazeToWorld(a, b)
    const y = gy(x, z)
    k.block(STONE, 0.42, 0.22, 0.42, x, y, z)
    k.cyl(COL_RED, G.colR, G.colR * 0.9, y0 + G.beamY - y + 0.1, mobile ? 5 : 6, x, y + 0.2, z)
    own.push({ kind: 'circle', x, z, r: G.colR + 0.08, label: MOD_LABEL })
  }
  for (const b of front) col(aF, b)
  for (const b of back) col(aB, b)
  // 额枋：前后两道 + 两山
  const [xE] = mazeToWorld(0, bE - 0.15)
  const [xW] = mazeToWorld(0, bW + 0.15)
  const [, zF] = mazeToWorld(aF, 0)
  const [, zB] = mazeToWorld(aB, 0)
  const xm = (xE + xW) / 2
  const len = xE - xW
  const by = y0 + G.beamY
  k.box(COL_RED, len, 0.24, 0.2, xm, by, zF)
  k.box(COL_RED, len, 0.24, 0.2, xm, by, zB)
  if (!mobile) {
    k.box(GOLD, len, 0.05, 0.22, xm, by - 0.1, zF)
    k.box(0x2a6a7a, len, 0.14, 0.21, xm, by + 0.05, zB)
  }
  for (const x of [xE, xW]) k.box(COL_RED, 0.2, 0.24, zF - zB, x, by, (zF + zB) / 2)
  // 两坡青瓦顶：脊沿 x，前坡（临街）挑出 0.3 m 收在牌坊前，后坡挑出 G.overA
  const zR = (zF + zB) / 2
  const yR = y0 + G.ridgeY
  const yE = y0 + G.eaveY
  const zFe = zF + 0.3
  const zBe = zB - G.overA
  const rl = len + 0.25
  for (const [z1, s] of [[zFe, 1], [zBe, -1]] as const) {
    const run = Math.abs(z1 - zR)
    const th = Math.atan2(yR - yE, run)
    const d = Math.hypot(run, yR - yE)
    k.box(TILE, rl, 0.12, d, xm, (yR + yE) / 2, (zR + z1) / 2, 0, s * th)
    if (!mobile) k.box(TILE_UNDER, rl - 0.1, 0.04, d - 0.06, xm, (yR + yE) / 2 - 0.08, (zR + z1) / 2, 0, s * th)
  }
  k.box(TILE, rl + 0.2, 0.2, 0.26, xm, yR + 0.04, zR)
  if (!mobile) for (const e of [-1, 1]) k.cone(TILE, 0.16, 0.32, 4, xm + e * (rl / 2 + 0.05), yR + 0.1, zR)
  // 后檐下四张片子海报（朝迷宫 / 临街 +z）：金框 + 底色 + 一块对比色剪影
  const POST = [[0x2f5d9a, 0xf2d27a], [0xb83a2c, 0xf6e7b8], [0x2a8a62, 0xf0a86a], [0x6a3a7a, 0xf3d2b4]] as const
  const n = mobile ? 2 : 4
  for (let i = 0; i < n; i++) {
    const b = mobile ? G.posters[i * 2 + 1] : G.posters[i]
    const [x, z] = mazeToWorld(aB, b)
    const py = by - 0.18 - G.posterH / 2
    k.box(GOLD, G.posterW + 0.1, G.posterH + 0.1, 0.05, x, py, z + 0.14)
    k.plane(POST[i][0], G.posterW, G.posterH, x, py, z + 0.17)
    k.plane(POST[i][1], G.posterW * 0.55, G.posterH * 0.32, x, py + 0.16, z + 0.18)
    k.box(COL_RED, 0.03, 0.2, 0.03, x - 0.4, by - 0.08, z + 0.14)
    k.box(COL_RED, 0.03, 0.2, 0.03, x + 0.4, by - 0.08, z + 0.14)
  }
}

/** 照片取件小亭（局部 +z = 正面）：木柜台 + 红漆台面 + 后板 + 两红柱 + 四坡青瓦小顶 + 金框样片板。 */
function kiosk(k: Kit, s: Spot, mobile: boolean): MldObstacle {
  const p = k.at(s.x, groundHeight(s.x, s.z), s.z, s.ry)
  const W = KIOSK.hw * 2 - 0.1
  const D = KIOSK.hd * 2 - 0.1
  p.block(WOOD, W, 0.95, D, 0, 0, 0)
  p.box(COL_RED, W + 0.12, 0.08, D + 0.12, 0, 0.99, 0)
  p.block(WOOD, W, 1.5, 0.1, 0, 1.03, -D / 2 + 0.05)
  for (const sx of [-1, 1]) p.block(COL_RED, 0.1, 1.5, 0.1, sx * (W / 2 - 0.05), 1.03, D / 2 - 0.05)
  p.cone(TILE, (W + 0.5) * 0.72, 0.55, 4, 0, 2.53, 0, Math.PI / 4, 1, (D + 0.6) / (W + 0.5))
  p.box(GOLD, 1.2, 0.8, 0.04, 0, 1.85, -D / 2 + 0.12)
  const pics = [0x8fc4e8, 0xf4c9a0, 0xb8d89a, 0xf0a8b8]
  for (let i = 0; i < (mobile ? 2 : 4); i++) p.plane(pics[i], 0.5, 0.32, -0.28 + (i % 2) * 0.56, 2.03 - Math.floor(i / 2) * 0.36, -D / 2 + 0.145)
  if (!mobile) p.box(CREAM, 0.5, 0.04, 0.34, 0.45, 1.05, 0.1)
  return { kind: 'box', x: s.x, z: s.z, hw: KIOSK.hw + 0.1, hd: KIOSK.hd + 0.1, rot: s.ry, label: MOD_LABEL }
}

/** 神马石座（静态）：八角石墩 + 金线。 */
function plinth(k: Kit, s: Spot): void {
  const p = k.at(s.x, groundHeight(s.x, s.z), s.z, s.ry)
  p.cyl(STONE, 0.66, 0.58, PLINTH_H, 8, 0, 0, 0)
  p.cyl(GOLD, 0.6, 0.6, 0.04, 8, 0, PLINTH_H, 0, 0, 0, 0, true)
}

/** 带翅白马（k 原点 = 蹄底，正脸朝 +z）：椭球身 + 四腿金蹄 + 前倾颈 + 头 + 金鬃 + 尾 + 一对小翅。 */
function horse(k: Kit, mobile: boolean): void {
  k.ball(HORSE_W, 0.42, 0, 0.95, 0, 6, 4, 0.72, 0.72, 1.35)
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    k.box(HORSE_W, 0.12, 0.72, 0.12, sx * 0.16, 0.42, sz * 0.36)
    k.box(GOLD, 0.14, 0.08, 0.15, sx * 0.16, 0.04, sz * 0.36)
  }
  k.box(HORSE_W, 0.22, 0.62, 0.26, 0, 1.28, 0.46, 0, 0.55)
  k.box(HORSE_W, 0.2, 0.22, 0.5, 0, 1.56, 0.72, 0, 0.3)
  k.box(GOLD, 0.07, 0.62, 0.12, 0, 1.36, 0.36, 0, 0.55)
  k.box(GOLD, 0.08, 0.5, 0.1, 0, 0.86, -0.66, 0, -0.7)
  for (const sx of [-1, 1]) {
    k.box(INK, 0.04, 0.05, 0.05, sx * 0.1, 1.62, 0.84)
    if (!mobile) k.cone(HORSE_W, 0.05, 0.14, 4, sx * 0.06, 1.66, 0.58)
    k.box(WING, 0.78, 0.05, 0.46, sx * 0.48, 1.18, 0.04, 0, 0, sx * 0.38)
  }
}

/** 一团浮云（k 原点 = 云心）。 */
function cloud(k: Kit, mobile: boolean): void {
  k.ball(CLOUD, 0.42, 0, 0, 0, 6, 4)
  k.ball(CLOUD, 0.32, 0.42, -0.08, 0.08, 6, 4)
  k.ball(CLOUD, 0.33, -0.4, -0.06, -0.04, 6, 4)
  if (!mobile) k.ball(CLOUD, 0.28, 0.06, 0.16, -0.26, 6, 4)
}

function vcount(b: Bucket): number {
  let n = 0
  for (const p of b.parts) n += p.geo.index ? p.geo.index.count : p.geo.attributes.position.count
  return n
}

// ── 落点 ─────────────────────────────────────────────────────────────────

interface Spot {
  readonly x: number
  readonly z: number
  readonly ry: number
}

/** 首选点附近找空地：离园路 ≥ r + 0.3、不压碰撞 / 水面；朝向 ry。 */
function pick(pref: XZ, r: number, ry: number, ok: (x: number, z: number, r: number) => boolean): Spot | null {
  for (let ring = 0; ring <= 6; ring++) {
    const n = ring === 0 ? 1 : ring * 8
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2
      const x = pref[0] + Math.cos(a) * ring * 0.4
      const z = pref[1] + Math.sin(a) * ring * 0.4
      if (ok(x, z, r)) return { x, z, ry }
    }
  }
  return null
}

// ── 插件 ─────────────────────────────────────────────────────────────────

const verify = (() => {
  try {
    return typeof location !== 'undefined' && new URLSearchParams(location.search).has('verify')
  } catch {
    return false
  }
})()

function mount(ctx: ModCtx): ModInstance {
  const mobile = ctx.tier === 'mobile'
  const edgeDist = pathEdgeDist(ctx.paths ?? getPathQuery())
  const own: MldObstacle[] = []
  const ok = (x: number, z: number, r: number) => edgeDist(x, z) >= r + 0.3 && !isWater(x, z) && insideObstacle(x, z, r + 0.2, [...ctx.extra, ...own]) === null
  const sb = new Bucket()
  const k = new Kit(sb)

  gallery(k, mobile, own)
  // 取件亭正面朝 +x（入口支路散场人流）；神马朝东南（支路与主路两头都看得见侧身）
  const ks = pick(KIOSK_PREF, Math.hypot(KIOSK.hw, KIOSK.hd), Math.PI / 2, ok)
  if (ks) own.push(kiosk(k, ks, mobile))
  const hs = pick(HORSE_PREF, 0.7, (Math.PI * 3) / 4, ok)
  if (hs) {
    plinth(k, hs)
    own.push({ kind: 'circle', x: hs.x, z: hs.z, r: 0.7, label: MOD_LABEL })
  }
  // 神马 / 浮云顶点放最后（逐帧改写），基准顶点存相对各自原点
  const hv0 = vcount(sb)
  if (hs) horse(k, mobile)
  const hv1 = vcount(sb)
  if (hs) cloud(k, mobile)
  const cv1 = vcount(sb)
  const tri = Math.round(cv1 / 3)

  const group = new THREE.Group()
  group.name = `mod:${RIDE_ID}`
  const meshes: THREE.Mesh[] = []
  const g = sb.build()
  if (g) {
    // 神马看片时飞进影厅：包围球并上影厅，免得只看银幕时整网格被视锥剔掉
    g.computeBoundingSphere()
    const hall = new THREE.Sphere(new THREE.Vector3(SITE.x, groundHeight(SITE.x, SITE.z) + 3, SITE.z), 11)
    if (g.boundingSphere) g.boundingSphere.union(hall)
  }
  const stat = g ? new THREE.Mesh(g, ctx.toon.slot('cutout', g)) : null
  if (stat) {
    stat.name = `${RIDE_ID}-dress`
    stat.matrixAutoUpdate = false
    stat.castShadow = false
    group.add(stat)
    meshes.push(stat)
  }
  // V2 喝彩件（预告灯 + 评分匾）：平时隐藏
  const cv = createCheerView(ctx)
  if (cv.mesh) {
    group.add(cv.mesh)
    meshes.push(cv.mesh)
  }
  ctx.extra.push(...own)
  group.userData.exitHook = ks ? { x: ks.x, z: ks.z, yaw: ks.ry, kind: 'photo', gate: [145.81, 193.54] } : null
  group.userData.budget = { dc: meshes.length - (cv.mesh ? 1 : 0), tri, cheer: { dc: cv.mesh ? 1 : 0, tri: cv.tri } }
  group.userData.easterEgg = hs ? { x: hs.x, z: hs.z, kind: 'screen-horse' } : null

  // ── 彩蛋：银幕神马 ──
  const P = stat ? (stat.geometry.attributes.position as THREE.BufferAttribute) : null
  const hBase = P && hs ? (P.array as Float32Array).slice(hv0 * 3, hv1 * 3) : null
  const cBase = P && hs ? (P.array as Float32Array).slice(hv1 * 3, cv1 * 3) : null
  if (P && hBase) P.setUsage(THREE.DynamicDrawUsage)
  const top = hs ? new THREE.Vector3(hs.x, groundHeight(hs.x, hs.z) + PLINTH_H + 0.02, hs.z) : null
  const hallY = groundHeight(SITE.x, SITE.z)
  const M = new THREE.Matrix4()
  const S = new THREE.Matrix4()
  const v = new THREE.Vector3()
  const writeRange = (base: Float32Array, from: number, m: THREE.Matrix4) => {
    const a = P!.array as Float32Array
    for (let i = 0; i < base.length / 3; i++) {
      v.set(base[i * 3], base[i * 3 + 1], base[i * 3 + 2]).applyMatrix4(m)
      const j = (from + i) * 3
      a[j] = v.x
      a[j + 1] = v.y
      a[j + 2] = v.z
    }
  }
  /** 写神马（世界位姿 + 缩放 + 俯仰）与浮云（世界位置 + 缩放；0 = 收成一点藏起）。 */
  const write = (hx: number, hy: number, hz: number, yaw: number, pitch: number, hk: number, cx: number, cy: number, cz: number, ck: number) => {
    if (!P || !hBase || !cBase) return
    M.makeTranslation(hx, hy, hz).multiply(S.makeRotationY(yaw)).multiply(S.makeRotationX(pitch)).multiply(S.makeScale(hk, hk, hk))
    writeRange(hBase, hv0, M)
    M.makeTranslation(cx, cy, cz).multiply(S.makeScale(ck * 1.25, ck, ck * 1.25))
    writeRange(cBase, hv1, M)
    P.clearUpdateRanges()
    P.addUpdateRange(hv0 * 3, (cv1 - hv0) * 3)
    P.needsUpdate = true
  }
  /** 片中神马基准顶点是蹄底 → 飞的时候身体中心约 1 m 高，往下挪半个身子。 */
  const restHorse = () => {
    if (top && hs) write(top.x, top.y, top.z, hs.ry, 0, 1, top.x, top.y + 0.5, top.z, 0)
  }
  restHorse()

  let clock = 0
  let patT = -Infinity
  let pats = 0
  let hallT = -1
  let flies = 0
  let sawFly = false
  let toldExit = false
  let dirty = false
  const toasts: string[] = []
  const near = (x: number, z: number, r: number) => Math.hypot(ctx.player.x - x, ctx.player.z - z) <= r
  const flying = () => hallT >= FLY.t0 && hallT <= FLY.t0 + FLY.d
  const canPat = () => hs !== null && !ctx.blocked() && !flying() && clock - patT >= POOF_S && near(hs.x, hs.z, HORSE_REACH_M)

  const hideM = HIDE_M[ctx.tier]
  const keys: XZ[] = [mazeToWorld(MAZE.depth / 2, MAZE.width / 2), ARCH, [SITE.x, SITE.z]]
  if (ks) keys.push([ks.x, ks.z])
  if (hs) keys.push([hs.x, hs.z])

  // ── V2 喝彩 ──
  const link = createLocalLink(typeof localStorage === 'undefined' ? null : localStorage)
  let round: CheerRound | null = null
  let inShow = false
  let showT = 0
  let npcScan = 0
  const npcSeen = new Set<number>()
  let tier: 0 | 1 | 2 | 3 | null = null
  let hitFlashT = -Infinity
  let waveT = -Infinity
  let waveK = 0
  let waveHit = false
  let cheerFin = false
  const lampCols = Array.from({ length: cv.lamps }, () => new THREE.Color())
  const showing = () => {
    const r = ctx.ride?.()
    return !!r && r.id === RIDE_ID && r.stage === 'ride'
  }
  const pct = (x: number | null) => Math.round((x ?? 0) * 100)
  /** 同场 NPC：乘坐段（activity ride）且在影院附近的游客，开演后到第一拍前陆续进厅，记下来就不再变。 */
  const scanNpc = () => {
    for (const a of ctx.agents) if (a.activity === 'ride' && Math.hypot(a.x - SITE.x, a.z - SITE.z) < 15) npcSeen.add(a.id)
  }
  /** 逐帧拼灯色：自己合拍白金闪 > 全场声浪琥珀闪（亮度 = 本拍全场命中占比）> 预告逐盏亮 / 窗开更亮；3 档结尾跑马。 */
  const paintLamps = () => {
    const r = round
    if (!r) return
    const n = cv.lamps
    const ph = lampPhase(r.beats, showT, n)
    const hitK = 1 - (showT - hitFlashT) / 0.45
    const wk = 1 - (showT - waveT) / 0.5
    const finTau = tier !== null ? showT - r.finaleT : -1
    for (let i = 0; i < n; i++) {
      const c = lampCols[i]
      if (tier === 3 && finTau >= 0 && finTau < 4) c.copy((Math.floor(finTau * 9) + i) % 3 === 0 ? LAMP.hit : LAMP.lit)
      else if (hitK > 0 && hitK <= 1) c.copy(LAMP.open).lerp(LAMP.hit, hitK)
      else if (wk > 0 && wk <= 1) c.copy(LAMP.off).lerp(waveHit ? LAMP.open : LAMP.wave, Math.min(1, 0.25 + waveK) * wk)
      else if (ph.i >= 0 && i < ph.lit) c.copy(ph.open ? LAMP.open : LAMP.lit)
      else c.copy(LAMP.off)
    }
    cv.setLamps(lampCols)
  }
  const endShow = () => {
    const r = round
    if (r && r.done) {
      const house = r.house ?? 0
      const award = cheerAward(r.hits, r.n, house)
      if (award) link.achievement(ACH_ID)
      toasts.push(`全场合拍 ${pct(house)}% · 你喝中 ${r.hits}/${r.n}${award ? ' · 最佳观众' : ''}`)
    }
    round = null
    tier = null
    if (cv.mesh) cv.mesh.visible = false
  }
  /** 喝彩状态（验收 / Agent 探针用，只读）。 */
  const cheerState = () => {
    const r = round
    const ph = r ? lampPhase(r.beats, showT, cv.lamps) : null
    return {
      on: inShow, showT: +showT.toFixed(2), beats: r?.beats ?? null, hits: r?.hits ?? 0, closed: r?.closed ?? 0, n: r?.n ?? 0,
      npc: npcSeen.size, house: r?.house ?? null, tier, open: ph?.open ?? false, lit: ph?.lit ?? 0, beat: ph?.i ?? -1,
      visible: cv.mesh?.visible ?? false, budget: { dc: cv.mesh ? 1 : 0, tri: cv.tri },
    }
  }
  group.userData.cheerState = cheerState

  /** 彩蛋状态（验收 / Agent 探针用，只读）；?verify 下另挂 globalThis.__mldShenma。 */
  const eggState = () => ({
    at: hs ? [hs.x, hs.z] : null, pats, flies, flying: flying(), cloud: clock - patT < POOF_S, hallT,
    kiosk: ks ? [ks.x, ks.z] : null, load: flow.load ?? null,
  })
  group.userData.eggState = eggState
  if (verify) (globalThis as Record<string, unknown>).__mldShenma = { eggState, cheerState }

  return {
    group,
    busy: showing,
    hud() {
      if (showing()) {
        const r = round
        if (r?.done) return { prompt: `全场合拍 ${pct(r.house)}% · 你喝中 ${r.hits}/${r.n}`, act: '喝彩' }
        return { prompt: r && r.closed > 0 ? `灯亮到头按 F 喝彩 · 中 ${r.hits}` : '银幕下的灯亮到头，按 F 喝彩', act: '喝彩' }
      }
      if (!canPat()) return null
      return { prompt: pats ? '再摸一下神马 · 看它又变成什么' : '摸一下神马 · 它是从银幕里跑出来的', act: '摸' }
    },
    interact() {
      if (showing()) {
        // 演出段 F 全归喝彩（窗外按不算不扣分，只短锁防连按）；没开场（还在进场）也接住，免得落回乘坐流程
        if (round && round.press(showT) === 'hit') hitFlashT = showT
        return true
      }
      if (!canPat()) return false
      patT = clock
      pats++
      toasts.push(pats === 1 ? '神马都是浮云——白马一抖鬃毛，化成一朵白云飘起来了' : '神马又变成浮云飘了一圈')
      return true
    },
    step(_dt, t) {
      const dt = Math.max(0, Math.min(0.1, t - clock))
      clock = t
      const px = ctx.player.x
      const pz = ctx.player.z
      let d = Infinity
      for (const [x, z] of keys) d = Math.min(d, Math.hypot(px - x, pz - z))
      group.visible = d < hideM
      // 进厅计时（乘坐中才进得来）：出厅清零
      if (inHall(px, pz)) hallT = hallT < 0 ? 0 : hallT + dt
      else {
        if (hallT >= FLY.t0 + FLY.d && !toldExit && hs) {
          toldExit = true
          toasts.push('银幕里那匹神马跑到出口外照相亭边上了——走过去摸摸它')
        }
        hallT = -1
      }
      // V2 喝彩：演出段计时与 ctx.ride 的 rideT 同步（同一帧 dt 累加）
      const now = showing()
      if (now && !inShow) {
        round = new CheerRound()
        showT = 0
        npcScan = 0
        npcSeen.clear()
        tier = null
        hitFlashT = waveT = -Infinity
        cheerFin = false
        cv.setRate(null)
      } else if (!now && inShow) endShow()
      inShow = now
      if (now && round) {
        showT += Math.max(0, _dt)
        if (showT < CHEER_T0 - LEAD_MAX_S && (npcScan -= _dt) <= 0) {
          npcScan = 0.5
          scanNpc()
        }
        for (const i of round.advance(showT, npcSeen.size)) {
          waveT = showT
          waveK = round.wave[i] ?? 0
          waveHit = round.mine[i]
          cv.setRate(round.house)
        }
        if (round.done && tier === null && showT >= round.finaleT) tier = finaleTier(round.house ?? 0)
        if (cv.mesh) cv.mesh.visible = true
        paintLamps()
      }
      if (!group.visible || !top || !hs) return
      // 结尾神马（按档放大）：片中飞行曲线 + 浮云 poof
      const fin = round && tier !== null && !cheerFin ? finaleAt(tier, showT - round.finaleT) : null
      if (fin && fin.done) cheerFin = true
      if (fin && !fin.done && fin.fly !== null && !flying()) {
        const F = FINALE[tier!]
        const f = flyAt(fin.fly)
        if (f) {
          const [x, z] = hallToWorld(f[0], f[2])
          const gallop = fin.poofT === null ? Math.sin(clock * 9) : 0
          const p = fin.poofT === null ? null : poof(fin.poofT)
          const hk = p ? Math.max(1e-3, p.horse) * F.horse : F.horse
          const ck = p ? p.cloud * F.cloud * cloudFade(fin.poofT!) : 0
          const y = hallY + f[1] - 0.9 * F.horse + gallop * 0.08
          write(x, y, z, SITE.rot + f[3], gallop * 0.12, hk, x + (p?.drift ?? 0), hallY + f[1] - 0.4 + (p ? p.rise * 0.4 : 0), z, ck)
          dirty = true
        }
        return
      }
      if (flying()) {
        const u = (hallT - FLY.t0) / FLY.d
        const f = flyAt(u)
        if (f) {
          const [x, z] = hallToWorld(f[0], f[2])
          const gallop = Math.sin(clock * 9)
          write(x, hallY + f[1] - 0.9 + gallop * 0.08, z, SITE.rot + f[3], gallop * 0.12, 1, top.x, top.y + 0.5, top.z, 0)
          dirty = true
        }
        if (!sawFly) {
          sawFly = true
          flies++
          toasts.push('银幕里一匹带翅的白色神马跃了出来，从头顶掠过去了')
        }
        return
      }
      if (hallT < FLY.t0) sawFly = false
      const tau = clock - patT
      if (tau >= 0 && tau < POOF_S) {
        const p = poof(tau)
        const cx = top.x + Math.cos(hs.ry) * p.drift
        const cz = top.z - Math.sin(hs.ry) * p.drift
        write(top.x, top.y, top.z, hs.ry, 0, Math.max(1e-3, p.horse), cx, top.y + 0.6 + p.rise, cz, p.cloud)
        dirty = true
      } else if (dirty) {
        restHorse()
        dirty = false
      }
    },
    takeToast: () => toasts.shift() ?? null,
    reset() {
      patT = -Infinity
      hallT = -1
      round = null
      inShow = false
      tier = null
      if (cv.mesh) cv.mesh.visible = false
      restHorse()
    },
    dispose() {
      if (verify) delete (globalThis as Record<string, unknown>).__mldShenma
      for (let i = ctx.extra.length - 1; i >= 0; i--) if (ctx.extra[i].label === MOD_LABEL) ctx.extra.splice(i, 1)
      for (const m of meshes) m.geometry.dispose()
      cv.dispose()
      group.clear()
    },
  }
}

const mod: ParkMod = { id: RIDE_ID, flow, mount }
export default mod
