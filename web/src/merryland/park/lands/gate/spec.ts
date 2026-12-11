// @frame both
/**
 * 正门广场 · 停车场 片区卡（L0 纯数据，R3 定稿 · R4 各区照抄本文件结构）。
 * 规划系：z ≥ 222 门区钉死带内 P ≡ 恒等，字面量两系通用；带外少数点（B5 观景平台、B6、bounds 北沿）经 P() 映射。
 *
 * 坐标全部取 contract / survey 实测（1:1 不动）；招牌只录原文（红线 1）。实拍：.research-idok644/refs/01_gate_plaza/*、
 * 00_maps_aerial/official_park_map_1720x981.jpg、09_atmosphere_night_details/*。
 *
 * 版式（GATE_LAYOUT）也在这里：主题排队栏、导览图牌、纪念品亭、花坛、棕榈、旗阵的世界坐标与碰撞 —— build.ts 只负责画，
 * 单测（lands-r3）与人群（life/crowd.ts）读同一份数据，不会口径漂移。
 */
import { MLD_PARK, MLD_SHOTS, localToWorld, wallBox, type MldObstacle } from '../../../contract.ts'
import { MLD_LAND_PALETTE } from '../../style/palette.ts'
import { SURVEY, type XZ } from '../../survey.ts'
import { P, PLAN_ENABLED } from '../../plan.ts'
import { PLAN_STOP_OVERRIDES } from '../../plan/anchors.ts'
import { fillRoadBeats } from '../beats.ts'
import type { BeatSpec, LandSpec, SignSpec } from '../../core/types.ts'

const G = MLD_PARK.gate
const ROCK = MLD_PARK.mascotRock
const REF = '.research-idok644/refs/01_gate_plaza/'

const gw = (lx: number, lz: number): XZ => {
  const p = localToWorld(G.x, G.z, G.yaw, lx, lz)
  return [p.x, p.z]
}

// ── 主题排队栏（贴 survey 内路 #148 首段，闸机外侧南北各一组 2 道 S 形） ────────────────────

/** 内路 #148 首段：正门 A 票口 → 假山西侧。 */
const R148: readonly [XZ, XZ] = [[104.4, 254.7], [120.9, 253.6]]
const R_LEN = Math.hypot(R148[1][0] - R148[0][0], R148[1][1] - R148[0][1])
const R_UX = (R148[1][0] - R148[0][0]) / R_LEN
const R_UZ = (R148[1][1] - R148[0][1]) / R_LEN

/** 沿 #148 弧长 s（自票口起）、侧偏 off（+ 北 / − 南，距路中线米）的世界点。 */
export function gateRoadPoint(s: number, off: number): XZ {
  // 北法线 = (uz, −ux)
  return [R148[0][0] + s * R_UX + off * R_UZ, R148[0][1] + s * R_UZ - off * R_UX]
}

/** 栏组走向角（rotation.y）：局部 +z 沿 #148 朝东。 */
export const GATE_QUEUE_YAW = Math.atan2(R_UX, R_UZ)

export const GATE_QUEUE = {
  /** 栏起止弧长：避开柱列（lz 3.5，柱半径 0.55）与假山（x ≥ 119.8）。 */
  s0: 4.4,
  s1: 13.4,
  /** 三条栏的侧偏（路缘 2.4 m 外起，道宽 0.9 m）：第 1 道中线 2.95、第 2 道 3.85 —— 都在园路 4 m 内（单测）。 */
  rails: [2.5, 3.4, 4.3] as readonly number[],
  lanes: [2.95, 3.85] as readonly number[],
  /** 内栏在东端留的回折口。 */
  gapM: 1.2,
} as const

function queueLine(side: 1 | -1): XZ[] {
  const [l1, l2] = GATE_QUEUE.lanes
  return [
    gateRoadPoint(4.8, side * l1),
    gateRoadPoint(12.9, side * l1),
    gateRoadPoint(12.9, side * l2),
    gateRoadPoint(5.2, side * l2),
  ]
}

function queueRailObstacles(): MldObstacle[] {
  const out: MldObstacle[] = []
  const { s0, s1, rails, gapM } = GATE_QUEUE
  for (const side of [1, -1] as const) {
    rails.forEach((off, i) => {
      const end = i === 1 ? s1 - gapM : s1
      out.push(wallBox(gateRoadPoint(s0, side * off), gateRoadPoint(end, side * off), 0.08, 'gate-queue-rail'))
    })
  }
  return out
}

// ── 版式（build.ts 画、spec.obstacles 碰撞） ─────────────────────────────────────────

export interface GateProp {
  readonly kind: 'kiosk' | 'map-board' | 'flowerbed' | 'flag-tall' | 'parasol' | 'signpost'
  readonly at: XZ
  /** rotation.y（正面 = 局部 +z）。 */
  readonly yaw: number
  /** 色序号（旗 / 伞 / 亭篷，取 kits/props PROP_COLORS）。 */
  readonly tone?: number
}

const PI = Math.PI
const HALF = PI / 2

/** 门头招牌「桂林 笑滿天 主題樂園」：柱廊前额枋（世界 x = 门心 + 6，沿 z 半宽 12 m）。 */
const SIGN_X = G.x + 6
const SIGN_HALF = 12
const SHOT1 = MLD_SHOTS[0]
/** B0 两个眼位：落客点、机位 1 相机（落点 + 吊臂后退）。 */
const B0_EYES: readonly XZ[] = [
  [MLD_PARK.arrival.x, MLD_PARK.arrival.z],
  [SHOT1.x + Math.sin(SHOT1.yaw) * SHOT1.boom * Math.cos(SHOT1.pitch), SHOT1.z + Math.cos(SHOT1.yaw) * SHOT1.boom * Math.cos(SHOT1.pitch)],
]

/**
 * B0 视线走廊（R3b）：眼位 → 门头招牌两端的视锥三角形（外扩 pad 米）。走廊内不种树、不立旗 / 高杆：
 * gate 手种棕榈与高旗阵（数据已让开）、dress 高件、园路老灯都查这里。
 */
export function inGateSight(x: number, z: number, pad = 0): boolean {
  for (const [ex, ez] of B0_EYES) {
    if (x < SIGN_X - pad || x > ex + pad) continue
    const t = Math.min(1, Math.max(0, (ex - x) / (ex - SIGN_X)))
    const lo = ez + (G.z - SIGN_HALF - ez) * t
    const hi = ez + (G.z + SIGN_HALF - ez) * t
    if (z > lo - pad && z < hi + pad) return true
  }
  return false
}

/** 手种树位（x, z, 缩放 s；rot 为种树相位）：片区 build 照此落笔，压到排队迷宫的那棵不种（dress/queue-maze mazeYield）。 */
export interface HandTree {
  readonly x: number
  readonly z: number
  readonly s: number
  readonly rot: number
}

/** 白围墙前行道树（离墙 4.3 m、间距 6 m，起点让开八角阁楼、终点让开环路）；side = 墙左法向 (−dz, dx) 的符号，指向广场一侧。 */
export function fenceTreeSpots(a: XZ, c: XZ, side: number): HandTree[] {
  const dx = c[0] - a[0]
  const dz = c[1] - a[1]
  const len = Math.hypot(dx, dz)
  const tx = dx / len
  const tz = dz / len
  const nx = (-tz) * side
  const nz = tx * side
  const out: HandTree[] = []
  for (let t = 5 + 1.5; t < len - 3; t += 6) {
    out.push({ x: a[0] + tx * t + nx * 4.3, z: a[1] + tz * t + nz * 4.3, s: 0.95 + ((t * 13) % 7) * 0.02, rot: t })
  }
  return out
}

/** 白围墙行道树树池圈半径（让迷宫按它算）。 */
export const FENCE_TREE_RING_R = 0.75

/** 正门南北两道白围墙前的行道树（11 个树位）。 */
export const GATE_FENCE_TREES: readonly HandTree[] = [
  ...fenceTreeSpots(MLD_PARK.fenceNorth[0], MLD_PARK.fenceNorth[1], 1),
  ...fenceTreeSpots(MLD_PARK.fenceSouth[0], MLD_PARK.fenceSouth[1], -1),
]

export const GATE_LAYOUT = {
  queue: GATE_QUEUE,
  props: [
    // 门内广场（B4）：导览图牌面朝刚过闸机的游客（东），纪念品亭 / 冷饮亭面朝 #147
    { kind: 'map-board', at: [90.5, 249.6], yaw: HALF },
    { kind: 'kiosk', at: [87.5, 262.8], yaw: PI, tone: 0 },
    { kind: 'kiosk', at: [78.5, 262.2], yaw: PI, tone: 1 },
    { kind: 'flowerbed', at: [96.2, 248.4], yaw: 0 },
    { kind: 'flowerbed', at: [96.2, 261.0], yaw: 0 },
    { kind: 'flowerbed', at: [79.5, 247.6], yaw: HALF },
    { kind: 'parasol', at: [82.6, 262.6], yaw: 0, tone: 2 },
    { kind: 'signpost', at: [88.6, 258.0], yaw: 0 },
    // 路旁观景平台冷饮（B5）：#146 东缘与门内广场直连之间的绿带，亭面朝 #146
    { kind: 'kiosk', at: P(93.4, 205.0), yaw: -2.062, tone: 2 },
    { kind: 'parasol', at: P(91.5, 208.5), yaw: 0, tone: 0 },
    { kind: 'parasol', at: P(89.7, 211.8), yaw: 0, tone: 3 },
    // 假山东北到停车场西缘：高旗阵（7.5 m 竖幅，糖果三色轮换），都在路缘 ≥1.6 m 外、B0 视线走廊外（R3b 北移）
    { kind: 'flag-tall', at: [124.6, 242.0], yaw: 0, tone: 0 },
    { kind: 'flag-tall', at: [128.6, 241.2], yaw: 0, tone: 1 },
    { kind: 'flag-tall', at: [133.6, 240.6], yaw: 0, tone: 2 },
    { kind: 'flag-tall', at: [134.8, 235.6], yaw: 0, tone: 0 },
    { kind: 'flag-tall', at: [143.5, 241.5], yaw: 0, tone: 1 },
  ] as readonly GateProp[],
  /** 假山周边棕榈（实拍：gate_mascot_baidu_02 假山两侧高棕榈）；R3b 南北外移让出 B0 视线走廊（冠幅 3 m 计入）。 */
  // R1b-5（宿主问题 1 / 8）：原 (129.2, 266) 落在落客点 → 门头招牌左缘 6.8 m 处、(134.6, 264.5) 离落客点 2 m 挡天际线 →
  // 挪到落客点身后西南 (128.5, 272.5) 与东侧广场边 (141.5, 259.5)：均在机位 1 / 样板 t0 / t5 画框外。
  palms: [
    [116.8, 239.8], [118.6, 268.5], [128.5, 272.5], [141.5, 259.5], [111.0, 270.5], [111.6, 239.0],
  ] as readonly XZ[],
  /** 吉祥物（皮索款）巡游线：假山东侧合影空地 → #148 北侧 → 绕到假山南；往返走（不穿假山）。 */
  mascotLoop: [
    [128.4, 250.8], [131.6, 247.0], [135.4, 245.6], [133.2, 252.8], [129.4, 257.6], [125.0, 260.2], [120.8, 259.8],
  ] as readonly XZ[],
} as const

const PROP_RADIUS: Readonly<Record<GateProp['kind'], number>> = {
  kiosk: 1.7, 'map-board': 0, flowerbed: 1.2, 'flag-tall': 0.22, parasol: 1.1, signpost: 0.18,
}

function layoutObstacles(): MldObstacle[] {
  const out: MldObstacle[] = []
  for (const p of GATE_LAYOUT.props) {
    if (p.kind === 'map-board') {
      const s = Math.sin(p.yaw)
      const c = Math.cos(p.yaw)
      // 双柱牌面宽 3.6 m：局部 x 轴 = (cos, −sin)
      out.push(wallBox([p.at[0] - 1.8 * c, p.at[1] + 1.8 * s], [p.at[0] + 1.8 * c, p.at[1] - 1.8 * s], 0.18, 'gate-map-board'))
      continue
    }
    out.push({ kind: 'circle', x: p.at[0], z: p.at[1], r: PROP_RADIUS[p.kind], label: `gate-${p.kind}` })
  }
  return out
}

// ── 招牌（原文） ───────────────────────────────────────────────────────────────────

const SIGNS: readonly SignSpec[] = [
  {
    key: 'gate.title',
    lines: [
      { text: '桂林 笑滿天 主題樂園', script: 'tc' },
      { text: 'GUILIN MERRYLAND THEME PARK', script: 'en' },
      { text: 'Merryland', script: 'logo' },
    ],
    px: [1024, 256], style: 'custom', lit: true, ref: `${REF}vr720_03_gate_A_entrance.jpg`,
  },
  {
    // 吉祥物托举的深蓝云牌正中嵌的 5A 证书牌面（照 mld-promo-jinian-1210/research/web-photos/gatestone_01.jpg）
    key: 'gate.aaaaa',
    lines: [
      { text: 'AAAAA', script: 'num' },
      { text: '国家级旅游景区', script: 'sc' },
      { text: 'NATIONAL TOURIST ATTRACTION', script: 'en' },
    ],
    px: [512, 160], style: 'custom', lit: true, ref: `${REF}gate_mascot_baidu_02.jpg`,
  },
  {
    key: 'gate.fiveA',
    lines: [{ text: '5A级旅游景区', script: 'sc' }],
    px: [512, 128], style: 'gold-frame-plaque', lit: true, ref: `${REF}baidu_verified_gate_02.jpg`,
  },
  {
    // 吉祥物脚下刻字景石正面的嵌匾（照 mld-promo-jinian-1210/research/web-photos/gatestone_01.jpg）
    key: 'gate.rockPlaque',
    lines: [{ text: '桂林笑滿天度假世界', script: 'tc' }, { text: 'GUILIN MERRYLAND', script: 'en' }],
    px: [512, 128], style: 'custom', lit: false, ref: `${REF}gate_mascot_baidu_02.jpg`,
  },
  {
    key: 'gate.tickets',
    lines: [{ text: '售票处', script: 'sc' }],
    px: [256, 64], style: 'custom', lit: true, ref: `${REF}mld_gate_detail_01.jpg`,
  },
  {
    key: 'gate.pBadge',
    lines: [{ text: 'P', script: 'logo' }],
    px: [96, 96], style: 'custom', lit: false, ref: `${REF}gate_mascot_baidu_02.jpg`,
  },
]

// ── 体验节拍（ARCHITECTURE B2：B0–B6 在本区） ────────────────────────────────────────

const NAMED_BEATS: readonly BeatSpec[] = [
  { id: 'gate.B0', at: [MLD_PARK.arrival.x, MLD_PARK.arrival.z], kind: 'look', note: '下车点 · 远望朱红柱廊与双八角阁' },
  { id: 'gate.B1', at: [150, 252], kind: 'look', note: '停车场高旗阵 · 气球摊' },
  { id: 'gate.B2', at: [126.5, 249.4], kind: 'photo', note: '皮索吉祥物假山 · AAAAA 云牌合影' },
  { id: 'gate.B3', at: [110, 254.7], kind: 'play', note: '主题排队栏 · 闸机 · 5A 红牌' },
  { id: 'gate.B4', at: [86, 254.2], kind: 'buy', note: '门内广场 · 导览图牌 · 纪念品亭' },
  { id: 'gate.B5a', at: [73.5, 233.8], kind: 'rest', note: '门内绿荫长椅' },
  { id: 'gate.B5b', at: P(88.9, 205.0), kind: 'buy', note: '观景平台 · 冷饮亭' },
  { id: 'gate.B6', at: P(112.7, 176.2), kind: 'look', note: '望歡樂中國城三拱城门' },
]

/** R1b-5：门楼 / 假山吉祥物组竖向夸张接 SCALE-PLAN 落客点覆盖（PLAN_STOP_OVERRIDES.gateK / mascotRockK）；规划关闭时 1:1。 */
export const GATE_HEIGHT_K: number = PLAN_ENABLED ? PLAN_STOP_OVERRIDES.gateK : 1
export const MASCOT_ROCK_K: number = PLAN_ENABLED ? PLAN_STOP_OVERRIDES.mascotRockK : 1

export const GATE_SPEC: LandSpec = {
  id: 'gate',
  family: 'gate',
  palette: MLD_LAND_PALETTE.gate,
  // R1b-5：门楼柱廊 / 八角阁竖向 × GATE_HEIGHT_K（闸机 / 栏杆 / 售票保持人尺度）；吉祥物组 × MASCOT_ROCK_K（build.ts MASCOT_S）
  exaggeration: { height: GATE_HEIGHT_K, roofOverhang: 1.3, eaveCurl: 1, sign: 1.2, trim: 1.15, prop: 1.1 },
  bounds: [P(40, 162), P(134, 162), [134, 222], [330, 222], [330, 330], [40, 330]],
  clusters: [
    { id: 'colonnade', center: [112, 254.7], radius: 40, reflect: false, cast: true, landmarks: ['gate', 'mascotRock', 'turnstiles'] },
    {
      id: 'stop',
      center: [MLD_PARK.returnShelter.x - 3.5, MLD_PARK.returnShelter.z + 2.2],
      radius: 22,
      reflect: false,
      cast: true,
      landmarks: ['returnShelter', 'returnPylon'],
    },
  ],
  landmarks: [
    {
      id: 'gate', name: '桂林 笑滿天 主題樂園', tier: 1,
      site: { x: G.x, z: G.z, hw: 26, hd: 6, rot: G.yaw }, heightM: 20.2,
      signs: ['gate.title', 'gate.fiveA', 'gate.tickets'],
      refs: [`${REF}vr720_03_gate_A_entrance.jpg`, `${REF}gate_full_baidu_01.jpg`, `${REF}mld_night_2_08.jpg`],
    },
    {
      id: 'mascotRock', name: 'AAAAA', tier: 2,
      site: { x: ROCK.x, z: ROCK.z, r: ROCK.r }, heightM: 7,
      signs: ['gate.aaaaa', 'gate.pBadge', 'gate.rockPlaque'],
      refs: [`${REF}gate_mascot_baidu_02.jpg`],
    },
    {
      id: 'turnstiles', name: '售票处', tier: 3,
      site: { x: G.x, z: G.z, hw: 9, hd: 0.4, rot: G.yaw }, heightM: 1.1,
      signs: ['gate.tickets'],
      refs: [`${REF}mld_gate_detail_01.jpg`, `${REF}baidu_verified_gate_03.jpg`],
    },
  ],
  signs: SIGNS,
  paving: [
    { pattern: 'herringbone', colors: MLD_LAND_PALETTE.gate.ground, scaleM: 0.6, area: { circle: [116, 254.7], r: 24 }, priority: 3 },
    { pattern: 'running-bond', colors: MLD_LAND_PALETTE.gate.ground, scaleM: 0.5, area: { circle: [85, 254.4], r: 13 }, priority: 3 },
    { pattern: 'asphalt', colors: [0x55585c, 0x4a4d51], scaleM: 2, area: { ring: SURVEY.parkingLot }, priority: 1 },
    // R1b-5：门前广场整片石板（老板：门前是石板广场不是草地）—— 北到彩旗列、东到停车场旗阵、南止落客车道（z ≤ 264，不压大巴）
    { pattern: 'flagstone-grid', colors: MLD_LAND_PALETTE.gate.ground, scaleM: 0.9, area: { ring: [[106, 232], [151, 232], [151, 261], [138, 263.5], [106, 268]] }, priority: 2 },
    // 门内广场北半 → 湖滨路口（t10 转身全景前景）
    { pattern: 'flagstone-grid', colors: MLD_LAND_PALETTE.gate.ground, scaleM: 0.9, area: { circle: [92, 243], r: 9 }, priority: 2 },
  ],
  flora: [
    { kind: 'palm', perHa: 0, where: { ring: [[110, 238], [138, 238], [138, 270], [110, 270]] }, spacingM: 6, scale: [0.95, 1.15] },
    { kind: 'round', perHa: 28, where: 'roadside', spacingM: 9, scale: [0.9, 1.2] },
    { kind: 'flowerbed', perHa: 6, where: 'land', spacingM: 10, scale: [1, 1], palette: [0xe05a78, 0xf2c21a, 0xf2efe6] },
  ],
  dressing: [
    { kind: 'lamp', variant: 'candy' },
    { kind: 'flag', variant: 'pennant' },
    { kind: 'flowerbed', variant: 'round' },
    { kind: 'bench', variant: 'wood' },
    { kind: 'bin', variant: 'gate' },
    { kind: 'railing', off: true },
  ],
  attractions: [
    {
      id: 'gate.queue-n', name: '售票处', land: 'gate', kind: 'transport', site: 'gate',
      entrance: gateRoadPoint(4.8, GATE_QUEUE.lanes[0]), exit: gw(0, -4), queue: queueLine(1),
      capacity: 3, cycleS: 6, thrill: 0,
    },
    {
      id: 'gate.queue-s', name: '售票处', land: 'gate', kind: 'transport', site: 'gate',
      entrance: gateRoadPoint(4.8, -GATE_QUEUE.lanes[0]), exit: gw(0, -4), queue: queueLine(-1),
      capacity: 3, cycleS: 6, thrill: 0,
    },
  ],
  sounds: [
    { id: 'gate.turnstile-n', kind: 'turnstile', at: gateRoadPoint(0.6, 3), y: 1, radiusM: 16, gain: 0.32, attraction: 'gate.queue-n' },
    { id: 'gate.turnstile-s', kind: 'turnstile', at: gateRoadPoint(0.6, -3), y: 1, radiusM: 16, gain: 0.32, attraction: 'gate.queue-s' },
    { id: 'gate.announce', kind: 'announce', at: [G.x, G.z], y: 8, radiusM: 70, gain: 0.34, everyS: [48, 85] },
    { id: 'gate.chime', kind: 'chime', at: [ROCK.x, ROCK.z], y: 3, radiusM: 22, gain: 0.22, everyS: [18, 36] },
    { id: 'gate.bus', kind: 'engine', at: [MLD_PARK.returnBus.x, MLD_PARK.returnBus.z], radiusM: 26, gain: 0.16 },
    { id: 'gate.birds', kind: 'bird', at: [80, 238], y: 6, radiusM: 30, gain: 0.18, everyS: [6, 14] },
  ],
  bgm: { mood: 'march', bpm: 106, gain: 0.3 },
  lights: [
    // 柱头下暖光带（6 柱 × 前后两排连成檐下灯带）
    { kind: 'neon', at: [G.x, G.z], y: 6.9, color: MLD_LAND_PALETTE.gate.nightWarm, sizeM: 0.35, line: [gw(-15.5, 3.5), gw(15.5, 3.5)] },
    { kind: 'neon', at: [G.x, G.z], y: 6.9, color: MLD_LAND_PALETTE.gate.nightWarm, sizeM: 0.35, line: [gw(-15.5, -3.5), gw(15.5, -3.5)] },
    // 八角阁金色轮廓跑马
    { kind: 'chase', at: gw(-MLD_PARK.gateTowerX, 0), y: 11.6, color: 0xf2c21a, sizeM: MLD_PARK.gateTowerR },
    { kind: 'chase', at: gw(MLD_PARK.gateTowerX, 0), y: 11.6, color: 0xf2c21a, sizeM: MLD_PARK.gateTowerR },
    // 招牌背光、售票亭窗
    { kind: 'flood', at: gw(0, 3.6), y: 8.4, color: 0xfff0d0, sizeM: 14 },
    { kind: 'window', at: gw(12, 0), y: 1.6, color: MLD_LAND_PALETTE.gate.nightWarm, sizeM: 3 },
    { kind: 'window', at: gw(-12, 0), y: 1.6, color: MLD_LAND_PALETTE.gate.nightWarm, sizeM: 3 },
    { kind: 'pool', at: [ROCK.x + 3, ROCK.z], y: 0.05, color: 0xffd8a0, sizeM: 9 },
  ],
  stamps: [
    { id: 'gate.mascot', land: 'gate', name: 'AAAAA', at: [126.5, 249.4], radiusM: 6, landmark: 'mascotRock', mascot: true },
    { id: 'gate.portal', land: 'gate', name: '桂林 笑滿天 主題樂園', at: [G.x + 6, G.z], radiusM: 8, landmark: 'gate' },
  ],
  vistas: [
    { from: [MLD_PARK.arrival.x, MLD_PARK.arrival.z], landmark: 'gate', halfAngleDeg: 7, lengthM: 34 },
    { from: [86, 254.2], landmark: 'gate', halfAngleDeg: 12, lengthM: 24 },
  ],
  beats: fillRoadBeats('gate', NAMED_BEATS, '彩旗杆列 · 糖果柱灯 · 花坛'),
  obstacles: [...queueRailObstacles(), ...layoutObstacles()],
  crowd: {
    perHa: 160,
    // R1b-5：门内广场北半（t10 转身全景前景）+ 湖滨路沿线（SCALE-PLAN §3 t15–25：每 10 m 3–4 人、B6 聚集）
    linger: [
      [86, 254.2], [90.5, 252.4], [126.5, 249.4], [116, 254.4], P(88.9, 205.0),
      [92.5, 242.5], [97.5, 239.5], [87.5, 239.0], [95.5, 233.0], [99.0, 225.5], [101.0, 214.0], [104.0, 205.0],
      [138.0, 256.0], [131.0, 262.0],
    ],
    draw: 1.6,
  },
}
