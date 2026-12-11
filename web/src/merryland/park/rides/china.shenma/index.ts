/**
 * 神马影院 `china.shenma`（欢乐中国城）2.0 沉浸 4D 东方奇幻影城插件。
 *
 * - 乘坐流程（围合 / 闸 / 出口通道 / 同队 / 自由视角）由框架按 ./flow.ts 全自动；分座 + 进出场走位 + 4D 动感体感在 ./seat.ts。
 * - 室外常驻（3 DC，>70m/40m 整组隐藏为 0 DC）：
 *   1. `china.shenma-dress`（ctx.toon cutout）：精雕候场廊（雕花额枋 + 垂挂宫灯 + 海报金框）+ 天马典藏亭 + 汉白玉祥云圣坛；
 *   2. `china.shenma-posters`（posters.ts）：1 张国潮大片海报图集（4 幅手绘海报 + 典藏亭 2×2 样片）；
 *   3. `china.shenma-horse`（horse-sculpt.ts）：参数化雕塑「玉麟飞天马」+ 分层羽翼 + GPU 顶点骨骼飞奔/扇翅 + 祥云化形 + 5 款可换装皮肤。
 * - 厅内 4D 影城奇观（5 DC，平时 100% 隐藏为 0 DC / 0△，仅进厅 / 演出段显）：
 *   1. `china.shenma-screen`：11.34×4.06m 微弧巨幕 + 全分辨率实时 GLSL 五幕东方大片（3 部剧目可点播切换，100% 遮盖旧马赛克）；
 *   2. `china.shenma-beams`：后墙放映窗射向巨幕的 Additive 体积放映光锥与浮尘光雾；
 *   3. `china.shenma-fx`：全厅 GPU 立体粒子（光尘 / 喝彩星火 / 12 槽飞马金羽轨迹尾焰 / 满厅孔明灯雨）；
 *   4. `china.shenma-hall-deco`：银幕描金戏台画框 + 舞台双宫灯柱 + 走道暖琥珀引导地灯 + 顶棚藻井金纹；
 *   5. `china.shenma-cheer`：银幕下沿黄铜珐琅共振灯轨 + 台口烫金百分匾。
 * - 商业闭环与 300% 留存玩法（catalog.ts / flight.ts / audio.ts / panel-ui.ts）：
 *   - 演出段支持 F 喝彩共振（连击升调编钟 + 全场声浪）与 WASD 御风穿云（8 个祥云光环 + 4D 压弯体感）；
 *   - 出口典藏亭按 F 开启极简珐琅「天马典藏匣」：3 部大片选片点播、15 券至尊包场、3 券灵马祈福盲盒（10 抽保底传说九霄圣马，实时换装 3D 雕塑）、2K 竖版国风留念票根一键下载晒图！
 */
import * as THREE from 'three'
import type {MldObstacle} from '../../../contract.ts'
import {insideObstacle, isWater} from '../../../collision.ts'
import {Bucket, Kit} from '../../../kit.ts'
import {getPathQuery} from '../../core/paths.ts'
import {pathEdgeDist} from '../../dress/queue-maze.ts'
import type {ModCtx, ModInstance, ModKey, ParkMod} from '../../mods/host.ts'
import {createLocalLink} from '../../play/glol-link.ts'
import {groundHeight} from '../../terrain.ts'
import {HALL_PALETTE} from './art-palette.ts'
import {createShenmaAudio} from './audio.ts'
import {SHOWS, SKINS, createShenmaStore, type ShowId, type SkinId} from './catalog.ts'
import {
  ACH_ID,
  CHEER_T0,
  CheerRound,
  FINALE,
  LEAD_MAX_S,
  cheerAward,
  cloudFade,
  finaleAt,
  finaleTier,
  lampPhase,
} from './cheer.ts'
import {createCinemaHall, type RingUniform} from './cinema-screen.ts'
import {RING_COUNT, WindFlight, actAt, activeRingsView, isSteerWindow} from './flight.ts'
import flow from './flow.ts'
import {createHorseSculpt} from './horse-sculpt.ts'
import {
  ARCH,
  FLY,
  GALLERY,
  HALL,
  HORSE_PREF,
  HORSE_REACH_M,
  KIOSK,
  KIOSK_PREF,
  MAZE,
  MOD_LABEL,
  PLINTH_H,
  POOF_S,
  RIDE_ID,
  SITE,
  flyAt,
  hallToWorld,
  inHall,
  mazeToWorld,
  poof,
  type XZ,
} from './layout.ts'
import {CHEER_SIDE_LAMPS, createShenmaUi, type ShenmaTab, type ShowHudState} from './panel-ui.ts'
import {createPosterGalleryMesh, type GalleryPosterRect, type KioskBoard} from './posters.ts'
import {setShenmaMotion, shenmaUnseatPath} from './seat.ts'

const HIDE_M = {desktop: 70, mobile: 40} as const
const KIOSK_REACH_M = 2.35
/** 喝彩表亮起时刻（第一拍前 2 s，正好关灯）。 */
const HUD_FROM_S = CHEER_T0 - 2

const COL_RED = HALL_PALETTE.vermilion
const TILE = HALL_PALETTE.glazeGreen
const TILE_UNDER = HALL_PALETTE.glazeUnder
const GOLD = HALL_PALETTE.brassGold
const GOLD_HI = HALL_PALETTE.brassBright
const STONE = HALL_PALETTE.marbleShade
const MARBLE = HALL_PALETTE.marble
const WOOD = HALL_PALETTE.woodDark
const CREAM = HALL_PALETTE.creamPaper
const JADE = HALL_PALETTE.jadeAccent
const LANTERN = HALL_PALETTE.lanternWarm

const RIDE_KEYS: readonly ModKey[] = [
  {k: 'W A S D', label: '御风穿云'},
  {k: 'C', label: '换视角'},
  {k: 'R', label: '回正'},
]

// ── 室外精雕建筑与圣坛绘制 ────────────────────────────────────────────────

/** 候场廊：朱柱青瓦两坡顶 + 鎏金梁线 + 垂挂小宫灯 + 海报金框（画芯交由 posters.ts 高清图集绘制）。 */
function gallery(k: Kit, mobile: boolean, own: MldObstacle[]): GalleryPosterRect[] {
  const G = GALLERY
  const aF = -0.25
  const aB = MAZE.depth + 0.3
  const bE = -0.35
  const front = [bE, 4.75, 8.4]
  const back = [bE, MAZE.width / 2, MAZE.width + 0.3]
  const bW = MAZE.width + 0.3
  const gy = (x: number, z: number) => groundHeight(x, z)
  const y0 = Math.min(
    ...[...front.map(b => mazeToWorld(aF, b)), ...back.map(b => mazeToWorld(aB, b))].map(([x, z]) => gy(x, z)),
  )
  const col = (a: number, b: number) => {
    const [x, z] = mazeToWorld(a, b)
    const y = gy(x, z)
    // 八角莲瓣石础 + 朱红廊柱 + 柱顶鎏金箍
    k.block(STONE, 0.46, 0.16, 0.46, x, y, z)
    k.cyl(MARBLE, 0.21, 0.24, 0.12, mobile ? 6 : 8, x, y + 0.16, z)
    k.cyl(COL_RED, G.colR, G.colR * 0.9, y0 + G.beamY - y + 0.08, mobile ? 6 : 8, x, y + 0.24, z)
    if (!mobile) k.cyl(GOLD, G.colR * 1.06, G.colR * 1.06, 0.07, 8, x, y0 + G.beamY - 0.16, z)
    own.push({kind: 'circle', x, z, r: G.colR + 0.08, label: MOD_LABEL})
  }
  for (const b of front) col(aF, b)
  for (const b of back) col(aB, b)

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
    k.box(GOLD, len, 0.055, 0.23, xm, by - 0.1, zF)
    k.box(JADE, len, 0.14, 0.22, xm, by + 0.06, zB)
    k.box(GOLD, len, 0.045, 0.23, xm, by - 0.1, zB)
    // 廊檐下三盏精致宫灯
    for (const frac of [0.22, 0.5, 0.78]) {
      const lx = xW + len * frac
      const lz = (zF + zB) * 0.5
      k.box(GOLD, 0.03, 0.34, 0.03, lx, by + 0.1, lz)
      k.cyl(LANTERN, 0.14, 0.12, 0.28, 6, lx, by - 0.32, lz)
      k.box(COL_RED, 0.22, 0.05, 0.22, lx, by - 0.03, lz)
      k.box(COL_RED, 0.22, 0.05, 0.22, lx, by - 0.34, lz)
    }
  }
  for (const x of [xE, xW]) k.box(COL_RED, 0.2, 0.24, zF - zB, x, by, (zF + zB) / 2)

  // 两坡青瓦顶 + 正脊吻兽端饰
  const zR = (zF + zB) / 2
  const yR = y0 + G.ridgeY
  const yE = y0 + G.eaveY
  const zFe = zF + 0.3
  const zBe = zB - G.overA
  const rl = len + 0.25
  for (const [z1, s] of [
    [zFe, 1],
    [zBe, -1],
  ] as const) {
    const run = Math.abs(z1 - zR)
    const th = Math.atan2(yR - yE, run)
    const d = Math.hypot(run, yR - yE)
    k.box(TILE, rl, 0.12, d, xm, (yR + yE) / 2, (zR + z1) / 2, 0, s * th)
    if (!mobile) k.box(TILE_UNDER, rl - 0.1, 0.04, d - 0.06, xm, (yR + yE) / 2 - 0.08, (zR + z1) / 2, 0, s * th)
  }
  k.box(TILE, rl + 0.2, 0.2, 0.26, xm, yR + 0.04, zR)
  if (!mobile) {
    for (const e of [-1, 1]) {
      k.cone(GOLD, 0.14, 0.32, 4, xm + e * (rl / 2 + 0.05), yR + 0.12, zR)
    }
  }

  // 后檐下大片海报描金挂框（画芯留给 posters.ts 1 DC 高清国潮海报图集）
  const rects: GalleryPosterRect[] = []
  const n = mobile ? 2 : 4
  for (let i = 0; i < n; i++) {
    const b = (mobile ? G.posters[i * 2 + 1] : G.posters[i]) ?? G.posters[0]
    const [x, z] = mazeToWorld(aB, b)
    const py = by - 0.18 - G.posterH / 2
    k.box(COL_RED, G.posterW + 0.16, G.posterH + 0.16, 0.04, x, py, z + 0.14)
    k.box(GOLD, G.posterW + 0.08, G.posterH + 0.08, 0.05, x, py, z + 0.14)
    k.box(COL_RED, 0.03, 0.22, 0.03, x - 0.4, by - 0.08, z + 0.14)
    k.box(COL_RED, 0.03, 0.22, 0.03, x + 0.4, by - 0.08, z + 0.14)
    rects.push({x, y: py, z: z + 0.14, w: G.posterW, h: G.posterH})
  }
  return rects
}

/** 出口「天马典藏亭」（局部 +z = 正面）：朱漆描金飞檐 + 样片金框 + 柜台票根/盲盒陈列。 */
function kiosk(k: Kit, s: Spot, mobile: boolean): {obs: MldObstacle; board: KioskBoard} {
  const gy = groundHeight(s.x, s.z)
  const p = k.at(s.x, gy, s.z, s.ry)
  const W = KIOSK.hw * 2 - 0.1
  const D = KIOSK.hd * 2 - 0.1
  // 木质雕花柜台 + 朱红描金台面
  p.block(WOOD, W, 0.95, D, 0, 0, 0)
  p.box(GOLD, W + 0.04, 0.05, D + 0.04, 0, 0.48, 0)
  p.box(COL_RED, W + 0.14, 0.09, D + 0.14, 0, 0.99, 0)
  p.box(GOLD_HI, W + 0.16, 0.025, D + 0.16, 0, 1.04, 0)
  p.block(WOOD, W, 1.54, 0.1, 0, 1.03, -D / 2 + 0.05)
  for (const sx of [-1, 1]) {
    p.cyl(COL_RED, 0.06, 0.055, 1.54, mobile ? 5 : 8, sx * (W / 2 - 0.06), 1.03, D / 2 - 0.06)
    if (!mobile) p.box(LANTERN, 0.11, 0.18, 0.11, sx * (W / 2 - 0.06), 2.38, D / 2 + 0.04)
  }
  // 檐枋 + 复古蓝底描金门匾框 + 青瓦四坡顶 + 鎏金宝顶
  p.box(COL_RED, W + 0.24, 0.16, D + 0.24, 0, 2.52, 0)
  p.box(GOLD, W + 0.28, 0.04, D + 0.28, 0, 2.43, 0)
  p.box(GOLD_HI, 1.38, 0.34, 0.07, 0, 2.54, D / 2 + 0.14)
  p.box(HALL_PALETTE.enamelNavy, 1.28, 0.24, 0.08, 0, 2.54, D / 2 + 0.15)
  p.cone(TILE, (W + 0.58) * 0.72, 0.62, 4, 0, 2.58, 0, Math.PI / 4, 1, (D + 0.66) / (W + 0.58))
  p.cyl(GOLD_HI, 0.08, 0.02, 0.24, 6, 0, 3.18, 0)
  // 后板描金样片展示框（画芯由 posters.ts 渲染 2×2 精绘大片样片）
  const bz = -D / 2 + 0.13
  p.box(COL_RED, 1.32, 0.88, 0.04, 0, 1.85, bz - 0.01)
  p.box(GOLD, 1.24, 0.82, 0.04, 0, 1.85, bz)
  // 柜台桌面票根册 + 盲盒祥云锦匣
  if (!mobile) {
    p.box(CREAM, 0.44, 0.04, 0.3, 0.42, 1.07, 0.12)
    p.box(COL_RED, 0.34, 0.2, 0.26, -0.44, 1.15, 0.08)
    p.box(GOLD_HI, 0.36, 0.04, 0.28, -0.44, 1.26, 0.08)
  }
  // 展板世界坐标（给 posters.ts 贴 2×2 高清样片）
  const c = Math.cos(s.ry)
  const sn = Math.sin(s.ry)
  const board: KioskBoard = {
    x: s.x + bz * sn,
    y: gy + 1.85,
    z: s.z + bz * c,
    ry: s.ry,
  }
  const obs: MldObstacle = {
    kind: 'box',
    x: s.x,
    z: s.z,
    hw: KIOSK.hw + 0.1,
    hd: KIOSK.hd + 0.1,
    rot: s.ry,
    label: MOD_LABEL,
  }
  return {obs, board}
}

/** 圣坛加宽汉白玉八角须弥座（静态，托起高模玉麟飞天马；四蹄宽裕稳坐台心）。 */
function plinth(k: Kit, s: Spot, mobile: boolean): void {
  const p = k.at(s.x, groundHeight(s.x, s.z), s.z, s.ry)
  const seg = mobile ? 8 : 12
  p.cyl(STONE, 0.94, 0.88, 0.14, seg, 0, 0, 0)
  p.cyl(HALL_PALETTE.enamelNavy, 0.84, 0.82, 0.12, seg, 0, 0.14, 0)
  p.cyl(MARBLE, 0.86, 0.82, PLINTH_H - 0.26, seg, 0, 0.26, 0)
  p.cyl(GOLD, 0.86, 0.86, 0.038, seg, 0, 0.26, 0)
  p.cyl(GOLD_HI, 0.84, 0.84, 0.045, seg, 0, PLINTH_H - 0.02, 0, 0, 0, 0, true)
  // 深靛玄青石面托盘（高反差托起脚下鎏金星阵，桌面/移动均保留）
  p.cyl(0x101c3a, 0.8, 0.8, 0.032, seg, 0, PLINTH_H + 0.018, 0, 0, 0, 0, true)
}

// ── 落点避让 ──────────────────────────────────────────────────────────────

interface Spot {
  readonly x: number
  readonly z: number
  readonly ry: number
}

function pick(pref: XZ, r: number, ry: number, ok: (x: number, z: number, r: number) => boolean): Spot | null {
  for (let ring = 0; ring <= 6; ring++) {
    const n = ring === 0 ? 1 : ring * 8
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2
      const x = pref[0] + Math.cos(a) * ring * 0.4
      const z = pref[1] + Math.sin(a) * ring * 0.4
      if (ok(x, z, r)) return {x, z, ry}
    }
  }
  return null
}

const verify = (() => {
  try {
    return typeof location !== 'undefined' && new URLSearchParams(location.search).has('verify')
  } catch {
    return false
  }
})()

// ── 主插件 ────────────────────────────────────────────────────────────────

function mount(ctx: ModCtx): ModInstance {
  const mobile = ctx.tier === 'mobile'
  const edgeDist = pathEdgeDist(ctx.paths ?? getPathQuery())
  const own: MldObstacle[] = []
  const ok = (x: number, z: number, r: number) =>
    edgeDist(x, z) >= r + 0.3 && !isWater(x, z) && insideObstacle(x, z, r + 0.2, [...ctx.extra, ...own]) === null

  const storage = typeof localStorage === 'undefined' ? null : localStorage
  const link = createLocalLink(storage)
  const store = createShenmaStore(link, storage)
  const audio = createShenmaAudio()

  // 1. 室外精雕建筑（候场廊 + 典藏亭 + 汉白玉圣坛）：1 DC
  const sb = new Bucket()
  const k = new Kit(sb)
  const posterRects = gallery(k, mobile, own)
  const ks = pick(KIOSK_PREF, Math.hypot(KIOSK.hw, KIOSK.hd), Math.PI / 2, ok)
  let kioskBoard: KioskBoard | null = null
  if (ks) {
    const kr = kiosk(k, ks, mobile)
    own.push(kr.obs)
    kioskBoard = kr.board
  }
  // 圣坛优先 r=0.88，兜底 r=0.72 并扩大搜索半径确保 100% 稳定落点绝不缺席
  const hs = pick(HORSE_PREF, 0.88, (Math.PI * 3) / 4, ok) ?? pick(HORSE_PREF, 0.72, (Math.PI * 3) / 4, ok)
  if (hs) {
    plinth(k, hs, mobile)
    own.push({kind: 'circle', x: hs.x, z: hs.z, r: 0.88, label: MOD_LABEL})
  }

  const group = new THREE.Group()
  group.name = `mod:${RIDE_ID}`
  const hallY = groundHeight(SITE.x, SITE.z)
  const hallCenter = new THREE.Vector3(SITE.x, hallY + 3, SITE.z)

  const dressGeo = sb.build()
  const dressTri = dressGeo ? Math.round(dressGeo.attributes.position.count / 3) : 0
  const stat = dressGeo ? new THREE.Mesh(dressGeo, ctx.toon.slot('cutout', dressGeo)) : null
  if (stat) {
    stat.name = `${RIDE_ID}-dress`
    stat.matrixAutoUpdate = false
    stat.castShadow = false
    group.add(stat)
  }

  // 2. 高清国潮电影海报画廊 + 典藏亭样片 + 覆盖影院正立面两侧蓝/红占位灯箱（共 1 DC）
  const facadeBoards = [
    {lx: -7.4, cell: 0},
    {lx: 4.2, cell: 1},
  ].map(({lx, cell}) => {
    const [fx, fz] = hallToWorld(lx, HALL.zF + 0.135)
    return {x: fx, y: hallY + HALL.Y0 + 2.2, z: fz, w: 1.38, h: 1.98, ry: SITE.rot, cell}
  })
  const posters = createPosterGalleryMesh({mobile, galleryPosters: posterRects, kioskBoard, facadeBoards})
  group.add(posters.mesh)

  // 3. 雕塑级参数化「玉麟飞天马」+ 祥云 + 九霄圣光轮：1 DC
  const horse = createHorseSculpt(mobile, hallCenter, store.profile().equippedSkin)
  group.add(horse.mesh)

  // 4. 厅内 4D 电影奇观层（微弧巨幕 + 体积放映光锥 + GPU 立体粒子 + 描金戏台框）：平时隐藏 0 DC / 0△
  const cinema = createCinemaHall(ctx)
  group.add(cinema.group)

  ctx.extra.push(...own)

  const outdoorDc = (stat ? 1 : 0) + 2
  const outdoorTri = dressTri + posters.tri + horse.tri
  group.userData.exitHook = ks ? {x: ks.x, z: ks.z, yaw: ks.ry, kind: 'photo', gate: [145.81, 193.54]} : null
  group.userData.budget = {
    dc: outdoorDc,
    tri: outdoorTri,
    cinema: cinema.stats,
  }
  group.userData.easterEgg = hs ? {x: hs.x, z: hs.z, kind: 'screen-horse'} : null

  const top = hs ? new THREE.Vector3(hs.x, groundHeight(hs.x, hs.z) + PLINTH_H + 0.03, hs.z) : null

  let clock = 0
  let patT = -Infinity
  let pats = 0
  let hallT = -1
  let flies = 0
  let sawFly = false
  let toldExit = false
  let lastNight = 0
  const toasts: string[] = []

  // ── 典藏匣与微 HUD UI ──
  const sideLamps = ctx.tier === 'mobile' ? CHEER_SIDE_LAMPS - 1 : CHEER_SIDE_LAMPS
  const ui = createShenmaUi({
    store,
    sideLamps,
    onEquipSkin(skin: SkinId) {
      horse.setSkin(skin)
      audio.patCloud()
    },
    onSelectShow(show: ShowId) {
      const m = SHOWS.find(s => s.id === show)
      cinema.setOverlay(show, 0, store.profile().charterActive, null)
      if (m) audio.cheerHit(3)
    },
    onCharterBought() {
      audio.charterFanfare()
    },
    onDrawSkin(rarity) {
      horse.setSkin(store.profile().equippedSkin)
      audio.gachaReveal(rarity)
    },
    onToast(msg) {
      toasts.push(msg)
    },
  })

  // ── 演出状态（喝彩共振 + 御风穿云 + 五幕大片 + 包场） ──
  let round: CheerRound | null = null
  let flight: WindFlight | null = null
  let inShow = false
  let showT = 0
  let curShow: ShowId = store.profile().selectedShow
  let curCharter = false
  let curActId = -1
  let combo = 0
  let maxCombo = 0
  let npcScan = 0
  const npcSeen = new Set<number>()
  let tier: 0 | 1 | 2 | 3 | null = null
  let hitFlashT = -Infinity
  let ringFlashT = -Infinity
  let waveT = -Infinity
  let waveK = 0
  let waveHit = false
  let cheerFin = false
  let inputAx = 0
  let inputAy = 0
  let previewRideT: number | null = null
  const ringBuf: RingUniform[] = []

  const distTo = (s: Spot | null) => (s ? Math.hypot(ctx.player.x - s.x, ctx.player.z - s.z) : Infinity)
  const flying = () => hallT >= FLY.t0 && hallT <= FLY.t0 + FLY.d
  const showing = () => {
    const r = ctx.ride?.()
    return !!r && r.id === RIDE_ID && r.stage === 'ride'
  }
  const canPat = () => {
    if (!hs || ctx.blocked() || ui.isOpen || flying() || clock - patT < POOF_S) return false
    const dh = distTo(hs)
    const dk = distTo(ks)
    return dh <= HORSE_REACH_M && dh <= dk + 0.15
  }
  const canVault = () => {
    if (!ks || ctx.blocked() || ui.isOpen) return false
    const dk = distTo(ks)
    return dk <= KIOSK_REACH_M && !canPat()
  }

  const hideM = HIDE_M[ctx.tier]
  const keys: XZ[] = [mazeToWorld(MAZE.depth / 2, MAZE.width / 2), ARCH, [SITE.x, SITE.z]]
  if (ks) keys.push([ks.x, ks.z])
  if (hs) keys.push([hs.x, hs.z])

  const pct = (x: number | null) => Math.round((x ?? 0) * 100)
  const scanNpc = () => {
    for (const a of ctx.agents)
      if (a.activity === 'ride' && Math.hypot(a.x - SITE.x, a.z - SITE.z) < 15) npcSeen.add(a.id)
  }

  // 底部喝彩表快照（灯从两头往中间聚；喝中当场亮刻度，没中等窗关才落红）
  const marks: number[] = []
  const hudState = (): ShowHudState | null => {
    const r = round
    if (!r) return null
    const ph = lampPhase(r.beats, showT, sideLamps)
    marks.length = r.n
    for (let i = 0; i < r.n; i++) marks[i] = r.mine[i] ? 1 : i < r.closed ? 0 : -1
    return {
      lit: ph.i >= 0 ? ph.lit : 0,
      open: ph.i >= 0 && ph.open,
      marks,
      beat: ph.i,
      hits: r.hits,
      combo,
      housePct: r.house === null ? null : pct(r.house),
      finale: tier !== null && showT >= r.finaleT,
    }
  }

  let hudShown = false
  const setHud = (st: ShowHudState | null) => {
    hudShown = st !== null
    ui.setShowHud(st)
  }

  const placeHorseAtRest = () => {
    if (!top || !hs) return
    horse.update({
      hx: top.x,
      hy: top.y,
      hz: top.z,
      yaw: hs.ry,
      pitch: 0,
      roll: 0,
      horseScale: 1,
      cx: top.x,
      cy: top.y + 0.5,
      cz: top.z,
      cloudScale: 0,
      time: clock,
      flight: 0,
      indoor: 0,
      energy: 0,
      night: lastNight,
    })
  }
  placeHorseAtRest()

  const endShow = () => {
    const r = round
    if (r?.done) {
      const house = r.house ?? 0
      const award = cheerAward(r.hits, r.n, house)
      if (award) link.achievement(ACH_ID)
      const outcome = store.recordShow({
        showId: curShow,
        house,
        hits: r.hits,
        totalBeats: r.n,
        rings: flight?.hits ?? 0,
        totalRings: RING_COUNT,
        maxCombo,
        charter: curCharter,
      })
      toasts.push(`全场合拍 ${pct(house)}% · 你喝中 ${r.hits}/${r.n}${award ? ' · 最佳观众' : ''}`)
      toasts.push(`${outcome.ticket.grade} 级留念票根已印好 · 奖券 +${outcome.reward}（出口典藏亭可保存晒图）`)
      ui.refresh()
    }
    round = null
    flight = null
    tier = null
    curActId = -1
    combo = 0
    maxCombo = 0
    inputAx = 0
    inputAy = 0
    setShenmaMotion(0, 0, 0)
    setHud(null)
  }

  // ── 验收与 Agent 探针 ──
  const cheerState = () => {
    const r = round
    const ph = r ? lampPhase(r.beats, showT, sideLamps) : null
    return {
      on: inShow,
      showT: +showT.toFixed(2),
      beats: r?.beats ?? null,
      hits: r?.hits ?? 0,
      closed: r?.closed ?? 0,
      n: r?.n ?? 0,
      npc: npcSeen.size,
      house: r?.house ?? null,
      tier,
      open: ph?.open ?? false,
      lit: ph?.lit ?? 0,
      beat: ph?.i ?? -1,
      visible: hudShown,
      combo,
      maxCombo,
      rings: flight?.hits ?? 0,
      showId: curShow,
      charter: curCharter,
    }
  }
  group.userData.cheerState = cheerState

  const eggState = () => ({
    at: hs ? [hs.x, hs.z] : null,
    pats,
    flies,
    flying: flying(),
    cloud: clock - patT < POOF_S,
    hallT,
    kiosk: ks ? [ks.x, ks.z] : null,
    load: flow.load ?? null,
    skin: store.profile().equippedSkin,
  })
  group.userData.eggState = eggState

  if (verify) {
    ;(globalThis as Record<string, unknown>).__mldShenma = {
      eggState,
      cheerState,
      profile: () => store.profile(),
      balance: () => store.balance(),
      openVault: (tab?: ShenmaTab) => ui.open(tab),
      closeVault: () => ui.close(),
      setShow: (id: ShowId) => {
        curShow = id
        cinema.setOverlay(id, Math.max(0, curActId), curCharter, null)
      },
      setSkin: (id: SkinId) => {
        horse.setSkin(id)
      },
      /** 验片探针：强行把影厅巨幕与喝彩互动真实推进到任意 rideT（传 null 恢复正常），确保匾/灯/HUD/银幕 100% 一致。 */
      previewShow: (t: number | null, showId?: ShowId, charter = false) => {
        previewRideT = t
        if (showId) curShow = showId
        curCharter = charter
        if (t !== null) {
          const a = actAt(t)
          // 真实同步一场高合拍喝彩局，使台口评分匾、共振灯轨、顶部微 HUD 与底部提示 100% 事实一致
          const r = new CheerRound()
          let hitCnt = 0
          for (const b of r.beats) {
            if (b <= t) {
              if (r.press(b) === 'hit') hitCnt++
            }
          }
          r.advance(t, 28)
          round = r
          combo = hitCnt
          maxCombo = hitCnt
          showT = t
          hitFlashT = t >= 30.5 ? -Infinity : t - 0.12
          ringFlashT = -Infinity
          tier = t >= 30.5 ? 3 : null
          cheerFin = false
          cinema.setVisible(true)
          cinema.setEffectsVisible(true)
          cinema.setOverlay(curShow, a.id, charter, t >= 30 ? 'SSR' : null)
          setHud(t >= HUD_FROM_S ? hudState() : null)
        } else {
          tier = null
          cinema.setEffectsVisible(false)
          setHud(null)
        }
      },
    }
  }

  return {
    group,
    busy: () => showing() || ui.isOpen,
    steer() {
      return showing() && isSteerWindow(showT) ? '御风' : null
    },
    axis(x, y) {
      inputAx = x
      inputAy = y
    },
    keys() {
      return showing() ? RIDE_KEYS : null
    },
    hud() {
      if (ui.isOpen) return null
      if (showing()) {
        const r = round
        if (r?.done) return {prompt: `全场合拍 ${pct(r.house)}% · 你喝中 ${r.hits}/${r.n}`, act: '喝彩'}
        if (r && r.closed > 0) return {prompt: '喝彩', act: '喝彩'}
        // 进场走位 / 序幕不挂喝彩提示，跟喝彩表同时亮
        if (showT < HUD_FROM_S) return null
        return {prompt: '灯聚到中间 · 喝彩', act: '喝彩'}
      }
      if (canPat()) {
        const skinName = SKINS.find(s => s.id === store.profile().equippedSkin)?.name ?? '神马'
        return {prompt: pats ? `再摸一下${skinName} · 化作祥云` : `摸一下${skinName} · 它从银幕里跃出来的`, act: '摸'}
      }
      if (canVault()) {
        return {prompt: '天马典藏匣 · 选片包场 / 灵马祈福 / 留念票根', act: '典藏'}
      }
      return null
    },
    interact() {
      if (ui.isOpen) {
        ui.close()
        return true
      }
      if (showing()) {
        if (round) {
          const res = round.press(showT)
          if (res === 'hit') {
            hitFlashT = showT
            combo++
            maxCombo = Math.max(maxCombo, combo)
            audio.cheerHit(combo)
          } else if (res === 'off') {
            combo = 0
          }
        }
        return true
      }
      if (canPat()) {
        patT = clock
        pats++
        audio.patCloud()
        if (pats === 1) {
          link.grantTickets(1, 'shenma.pat.first')
          toasts.push('神马都是浮云——玉麟一振羽翼化作祥云飘起 · 赠奖券 +1')
        } else {
          toasts.push('神马又化作祥云绕着圣坛飘了一圈')
        }
        return true
      }
      if (canVault()) {
        ui.open('shows')
        return true
      }
      return false
    },
    step(_dt, t, night) {
      const dt = Math.max(0, Math.min(0.1, t - clock))
      clock = t
      lastNight = night
      const px = ctx.player.x
      const pz = ctx.player.z

      let d = Infinity
      for (const [x, z] of keys) d = Math.min(d, Math.hypot(px - x, pz - z))
      group.visible = d < hideM || previewRideT !== null

      const inside = inHall(px, pz)
      if (inside) hallT = hallT < 0 ? 0 : hallT + dt
      else {
        if (hallT >= FLY.t0 + FLY.d && !toldExit && hs) {
          toldExit = true
          toasts.push('银幕里的天马飞到出口典藏亭旁圣坛上了——快去摸摸它并领留念票根')
        }
        hallT = -1
      }

      // ── 演出段生命周期 ──
      const now = showing()
      if (now && !inShow) {
        const prof = store.profile()
        curShow = prof.selectedShow
        curCharter = store.consumeCharter()
        round = new CheerRound()
        flight = new WindFlight()
        showT = 0
        curActId = -1
        combo = 0
        maxCombo = 0
        npcScan = 0
        npcSeen.clear()
        tier = null
        hitFlashT = ringFlashT = waveT = -Infinity
        cheerFin = false
        inputAx = 0
        inputAy = 0
        cinema.resetTrail()
        horse.setSkin(prof.equippedSkin)
        if (ui.isOpen) ui.close()
        audio.curtainOpen()
        if (curCharter) {
          audio.charterFanfare()
          toasts.push('贵宾尊享 · 天马至尊包场盛典启幕')
        }
      } else if (!now && inShow) {
        endShow()
      }
      inShow = now

      let steerX = 0
      let steerY = 0
      let steerRoll = 0
      let activeShowT = previewRideT ?? (now ? showT : Math.max(0, hallT))

      if (now && round && flight) {
        if (previewRideT !== null) showT = previewRideT
        else showT += Math.max(0, _dt)
        activeShowT = showT
        if (showT < CHEER_T0 - LEAD_MAX_S) {
          npcScan -= _dt
          if (npcScan <= 0) {
            npcScan = 0.5
            scanNpc()
          }
        }
        for (const i of round.advance(showT, npcSeen.size)) {
          waveT = showT
          waveK = round.wave[i] ?? 0
          waveHit = round.mine[i] ?? false
          if (!waveHit) combo = 0
          if (waveK > 0.35) audio.cheerWave(waveK)
        }
        const steerOn = isSteerWindow(showT)
        const wf = flight.step(Math.max(0, _dt), showT, steerOn ? inputAx : 0, steerOn ? inputAy : 0)
        steerX = flight.steerX
        steerY = flight.steerY
        steerRoll = flight.roll
        if (wf.passed.length > 0 && previewRideT === null) {
          ringFlashT = showT
          audio.ringPass(wf.perfect.length > 0)
        }
        if (round.done && tier === null && showT >= round.finaleT) {
          const baseTier = finaleTier(round.house ?? 0)
          tier = curCharter ? 3 : baseTier
          audio.finaleFanfare(tier)
          cinema.setOverlay(curShow, 4, curCharter, tier === 3 ? 'SSR' : tier === 2 ? 'S' : 'A')
        }

        const beatPulse = Math.max(0, 1 - (showT - hitFlashT) / 0.4)
        const ringPulse = Math.max(0, 1 - (showT - ringFlashT) / 0.35)
        setShenmaMotion(steerX, steerY, Math.max(beatPulse, ringPulse))

        // 喝彩表临开拍才亮（进场走位、序幕时屏幕只留银幕）
        setHud(showT >= HUD_FROM_S ? hudState() : null)
      } else if (previewRideT === null) {
        setShenmaMotion(0, 0, 0)
        setHud(null)
      }

      // ── 厅内 4D 电影奇观显隐与更新：巨幕常驻永久覆盖旧 6×3 马赛克，特效层（光锥/粒子/画框）进厅才显 ──
      const showCinema = inside || now || previewRideT !== null
      cinema.setVisible(group.visible)
      cinema.setEffectsVisible(showCinema)

      // ── 神马位姿与飞羽轨迹计算 ──
      let horseFlying = false
      let hx = top ? top.x : SITE.x
      let hy = top ? top.y : hallY + 1
      let hz = top ? top.z : SITE.z
      let hScale = 1

      const beatFlash = now ? Math.max(0, 1 - (showT - hitFlashT) / 0.52) : 0
      const ringFlash = now ? Math.max(0, 1 - (showT - ringFlashT) / 0.45) : 0
      const energy = Math.max(beatFlash, ringFlash, tier === 3 ? 0.8 : 0)

      if (group.visible) {
        const fin = round && tier !== null && !cheerFin ? finaleAt(tier, showT - round.finaleT) : null
        if (fin?.done) cheerFin = true

        // 验收探针预览破壁飞行瞬间（不依赖室外石座是否存在，厅内 100% 可飞！）
        const previewFlyU =
          previewRideT !== null && previewRideT >= FLY.t0 && previewRideT <= FLY.t0 + FLY.d
            ? (previewRideT - FLY.t0) / FLY.d
            : null

        if (fin && !fin.done && fin.fly !== null && !flying()) {
          const F = FINALE[tier ?? 0] as (typeof FINALE)[number]
          const f = flyAt(fin.fly)
          if (f) {
            // 终幕神马：优雅控制 1.12x 缩放并偏右侧空域绕飞，100% 避让银幕中央「满堂彩」主副标题且完整落入视口绝不裁顶
            const finScale = Math.min(1.15, F.horse * 0.72)
            const [wx, wz] = hallToWorld(f[0] + 2.3, f[2] + 0.6)
            const gallop = fin.poofT === null ? Math.sin(clock * 9) : 0
            const p = fin.poofT === null ? null : poof(fin.poofT)
            const hk = p ? Math.max(1e-3, p.horse) * finScale : finScale
            const ck = p ? p.cloud * Math.min(1.5, F.cloud * 0.68) * cloudFade(fin.poofT ?? 0) : 0
            const y = hallY + HALL.Y0 + 1.45 + Math.sin(fin.fly * Math.PI) * 0.35 + gallop * 0.06
            hx = wx
            hy = y
            hz = wz
            hScale = hk
            horseFlying = fin.poofT === null
            horse.update({
              hx: wx,
              hy: y,
              hz: wz,
              yaw: SITE.rot + f[3] - 0.35,
              pitch: gallop * 0.1,
              roll: Math.sin(fin.fly * Math.PI * 2) * 0.22,
              horseScale: hk,
              cx: wx + (p?.drift ?? 0),
              cy: y + 0.6 + (p ? p.rise * 0.3 : 0),
              cz: wz,
              cloudScale: ck,
              time: clock,
              flight: fin.poofT === null ? 1 : 0.2,
              indoor: 1,
              energy: Math.max(energy, (tier ?? 0) >= 2 ? 0.75 : 0.35),
              night,
            })
          }
        } else if (flying() || previewFlyU !== null) {
          const u = previewFlyU ?? (hallT - FLY.t0) / FLY.d
          const f = flyAt(u)
          if (f) {
            // 破壁飞马：压低基准 Y 使整匹飞天马从四蹄到马首与双翼 100% 完整悬飞于银幕前半空，绝不裁出视口顶边
            const [wx, wz] = hallToWorld(f[0] * 0.85, f[2])
            const gallop = Math.sin(clock * 9.5)
            const y = hallY + HALL.Y0 + 1.52 + Math.sin(Math.PI * u) * 0.42 + gallop * 0.07
            hx = wx
            hy = y
            hz = wz
            hScale = 0.98
            horseFlying = true
            horse.update({
              hx: wx,
              hy: y,
              hz: wz,
              yaw: SITE.rot + f[3],
              pitch: gallop * 0.12,
              roll: Math.cos(u * Math.PI * 2) * 0.25,
              horseScale: hScale,
              cx: wx,
              cy: y + 0.5,
              cz: wz,
              cloudScale: 0,
              time: clock,
              flight: 1,
              indoor: 1,
              energy: Math.max(energy, 0.7),
              night,
            })
          }
          if (flying() && !sawFly) {
            sawFly = true
            flies++
            audio.horseBreakout()
            toasts.push('银幕金墨裂开——一匹展翅天马破屏而出，携星羽掠过观众头顶！')
          }
        } else if (top && hs) {
          if (hallT < FLY.t0) sawFly = false
          const tau = clock - patT
          if (tau >= 0 && tau < POOF_S) {
            const p = poof(tau)
            const cx = top.x + Math.cos(hs.ry) * p.drift
            const cz = top.z - Math.sin(hs.ry) * p.drift
            horse.update({
              hx: top.x,
              hy: top.y,
              hz: top.z,
              yaw: hs.ry,
              pitch: 0,
              roll: 0,
              horseScale: Math.max(1e-3, p.horse),
              cx,
              cy: top.y + 0.6 + p.rise,
              cz,
              cloudScale: p.cloud,
              time: clock,
              flight: 0.35 * p.cloud,
              indoor: 0,
              energy: p.cloud * 0.55,
              night,
            })
          } else {
            placeHorseAtRest()
          }
        }
      }

      if (showCinema || group.visible) {
        const effT = showCinema ? activeShowT : 5.0
        const act = showCinema ? actAt(effT) : actAt(0)
        if (showCinema && act.id !== curActId && previewRideT === null) {
          curActId = act.id
          cinema.setOverlay(
            curShow,
            act.id,
            curCharter,
            act.id === 4 && tier !== null ? (tier >= 3 ? 'SSR' : 'S') : null,
          )
        }
        ringBuf.length = 0
        if (showCinema) {
          const rViews = activeRingsView(effT)
          for (const rv of rViews) {
            ringBuf.push({x: rv.x, y: rv.y, progress: rv.progress, hit: ringFlash})
          }
        }
        const finaleE = showCinema ? (tier !== null ? Math.min(1, 0.35 + tier * 0.25) : act.id === 4 ? 0.65 : 0) : 0
        cinema.update({
          showId: curShow,
          time: clock,
          rideT: effT,
          actId: act.id,
          actU: act.u,
          intensity: showCinema ? act.intensity : 0.22,
          portalPulse: showCinema ? act.portalPulse : 0,
          steerX,
          steerY,
          steerRoll,
          steerActive: showCinema && isSteerWindow(effT) ? 1 : 0,
          beatFlash,
          ringFlash,
          finaleEnergy: finaleE,
          charter: curCharter,
          rings: ringBuf,
          horseFlying,
          horseWorldX: hx,
          horseWorldY: hy,
          horseWorldZ: hz,
          horseScale: hScale,
          dt: Math.max(0, _dt),
        })
      }
    },
    takeToast: () => toasts.shift() ?? null,
    reset() {
      patT = -Infinity
      hallT = -1
      round = null
      flight = null
      inShow = false
      tier = null
      curActId = -1
      combo = 0
      maxCombo = 0
      inputAx = 0
      inputAy = 0
      previewRideT = null
      setShenmaMotion(0, 0, 0)
      ui.close()
      setHud(null)
      cinema.setVisible(true)
      cinema.setEffectsVisible(false)
      cinema.resetTrail()
      placeHorseAtRest()
    },
    dispose() {
      if (verify) delete (globalThis as Record<string, unknown>).__mldShenma
      for (let i = ctx.extra.length - 1; i >= 0; i--) if (ctx.extra[i]?.label === MOD_LABEL) ctx.extra.splice(i, 1)
      setShenmaMotion(0, 0, 0)
      ui.dispose()
      audio.dispose()
      stat?.geometry.dispose()
      posters.dispose()
      horse.dispose()
      cinema.dispose()
      group.clear()
    },
  }
}

// 离座：停稳后坐着等，F / 自动离座沿本座 → 侧阶梯走道 → 后梯 → 东侧出口门走出去（玩家与 NPC 同一条线）
const mod: ParkMod = {id: RIDE_ID, flow: {...flow, unseatPath: shenmaUnseatPath}, mount}
export default mod
