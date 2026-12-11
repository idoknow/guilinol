// @frame plan
/**
 * 梦幻世界 片区卡（L0 纯数据 · R1b-6a，照 china/spec.ts 结构）。
 *
 * 坐标：survey 字面量经 P() 映入规划系；设施入口取 core/paths 入口支路端（MLD_SITES 偏移，与园路图同源）。
 * 招牌只录 C3 原文：高空飞翔 · 梦幻城堡 · 惊声尖叫 · PIXELS STATION · 梦幻水世界 FANTASY WATER WORLD · MAGIC FACTORY · 欢乐剧场。
 * 园内无白色摩天轮（C3）。实拍：.research-idok644/refs/04_dreamworld/*。
 *
 * 版式（DREAM_LAYOUT）：七个设施入口各一片扇形马赛克小广场（糖果柱灯 / 棒棒糖树 / 蘑菇凳 / 气球摊 / 小吃亭轮转），
 * 梦幻城堡前庭是气球摊主场；四组主题排队栏贴入口支路（placing.spurQueueFree）。
 * 惊声尖叫相位事件（ride-phase.screamSwingCrossed）在这里出 cue，画面与尖叫同拍。
 */
import { MLD_SITES, wallBox, type MldObstacle } from '../../../contract.ts'
import { MLD_LAND_PALETTE } from '../../style/palette.ts'
import { zoneAt } from '../../../collision.ts'
import type { XZ } from '../../survey.ts'
import { P } from '../../plan.ts'
import { RELIEF_STAIRS } from '../../relief.ts'
import { fillRoadBeats } from '../beats.ts'
import { rideHeightK, screamSwingCrossed, SCREAM_SWING_CYCLE } from '../../life/ride-phase.ts'
import { queueRailObstacles, spurSnake, unitOf, type QueueGroup } from '../queues.ts'
import { freeSpot, lerpXZ, nearestOnPaths, spurQueueFree } from '../placing.ts'
import type { LandPaveSet } from '../pave.ts'
import { PATH_WIDTH_SECONDARY, WATERGUN_SPUR } from '../../core/paths.ts'
import type { AttractionSpec, BeatSpec, LandSpec, SignSpec } from '../../core/types.ts'

const REF = '.research-idok644/refs/04_dreamworld/'
const S = MLD_SITES
const PI = Math.PI
const xz = (s: { readonly x: number; readonly z: number }): XZ => [s.x, s.z]

// ── 设施入口（= core/paths 入口支路两端） ─────────────────────────────────────────

export type DreamGateId = 'flying' | 'theatre' | 'pixels' | 'scream' | 'castle' | 'factory' | 'water'

interface Spur {
  readonly entrance: XZ
  readonly from: XZ
}

/** 城堡台阶（台地面 → 城堡前庭；施工高差唯一出处 relief.ts）。 */
const CASTLE_STAIR = RELIEF_STAIRS.find(s => s.id === 'dream-castle')!
/**
 * 城堡西侧石基（城堡局部系，西 = 局部 −x；landmarks.ts 绘制）：城堡台西缘 = 城堡西墙（relief dream-castle x = 220，墙脚带让开惊声尖叫东架脚），
 * 西角塔（中心 x −7.6、r 1.5）/ 西院墙落在台边放坡上，石基从台顶下探 h = 台高差 1.2 + 0.1 m 压住放坡接缝；外沿 −9.5 = 城堡占地西沿（碰撞盒同边）。
 */
export const CASTLE_PLINTH = { x: 7.75, w: 3.5, h: 1.3, z: -0.1, d: 14.6 } as const

export const DREAM_SPURS: Readonly<Record<DreamGateId, Spur>> = {
  flying: { entrance: [S.flyingTower.x - 6, S.flyingTower.z], from: P(117.4, -113.9) },
  // 接 r12 西坡道低段（高差 0.44 m）；原接点 P(151.4, −150.6) 坡上 1 m，支路要翻坡道北肩
  theatre: { entrance: [S.joyTheatre.x, S.joyTheatre.z + 9], from: P(142.6, -152.4) },
  pixels: { entrance: [S.pixelsStation.x, S.pixelsStation.z + 5], from: P(200.7, -154.7) },
  scream: { entrance: [S.screamSwing.x, S.screamSwing.z + 7], from: P(234.0, -133.6) },
  castle: { entrance: [S.dreamCastle.x - 2, S.dreamCastle.z + 8], from: P(260.4, -126.7) },
  factory: { entrance: [S.magicFactory.x, S.magicFactory.z + 8], from: P(304.0, -113.4) },
  // 支路从东缘水世界台阶脚（dream-water.a）进前坪；原接点 P(315.4, −108.8) 在坡道上 2.2 m，翻坡道北肩
  water: { entrance: [S.waterWorld.x - 12, S.waterWorld.z], from: RELIEF_STAIRS.find(s => s.id === 'dream-water')!.a },
}

/**
 * 梦幻水世界前坪（高地东缘墙脚带与水世界西墙之间那条 6 m 平地，北到草坪、南到台阶脚路端）整条给排队迷宫：
 * 广场环饰不落这里，驻足点改到台阶顶（俯看水世界）。
 */
const WATER_FORECOURT: MldObstacle = { kind: 'box', x: 271.2, z: -58.75, hw: 3.6, hd: 9.25, rot: 0, label: 'dream.water:forecourt' }
const WATER_LINGER: XZ = RELIEF_STAIRS.find(s => s.id === 'dream-water')!.b

/** 欢乐剧场门前闲逛 / 歇脚点：台口已被 extras/theatre 舞台与观众席占用（席外沿 z ≈ −76），沿支路退到席外，NPC 不再走上台。 */
export const THEATRE_LINGER: XZ = lerpXZ(DREAM_SPURS.theatre.entrance, DREAM_SPURS.theatre.from, 0.75)

/**
 * 梦幻水世界出口：台阶脚支路端（台下唯一一段园路）。下客后从西墙南段斜出，过牌坊前坪南侧落到路端。
 * V2-E 高地东缘墙脚带让前坪只剩 6 m 平地，排队迷宫只能摆在入口南侧前坪里，原出口（入口南 3 m）正好压在迷宫上；
 * 南草坪外是坡舌路的路肩（高 1.4–2.4 m），从南墙出去接不上园路。rides/dream.water/flow.ts exit 同值。
 */
export const WATER_EXIT: XZ = [270.6, -46]

/** 惊声尖叫出口：前上客台西端台阶下来（摆动面另一侧），直通主路，与支路端入口分开。 */
export const SCREAM_EXIT: XZ = [S.screamSwing.x - 8.2, S.screamSwing.z + 2.9]

// ── 主题排队栏（四组：大设施 + 城堡；支路过短 / 落点不合格 = null） ─────────────────────

export type DreamQueueId = 'flying' | 'scream' | 'castle' | 'water'

const q = (id: DreamQueueId, side: 1 | -1): QueueGroup | null => spurQueueFree(DREAM_SPURS[id].entrance, DREAM_SPURS[id].from, side)

export const DREAM_QUEUES: Readonly<Record<DreamQueueId, QueueGroup | null>> = {
  flying: q('flying', 1),
  scream: q('scream', -1),
  castle: q('castle', 1),
  // 水世界支路止于东缘台阶脚（园路图不进前坪），沿「台阶脚 → 入口」的旧三道栏离园路图 > 4.5 m；排队全交迷宫
  water: null,
}

export const dreamQueueLine = (id: DreamQueueId): XZ[] => {
  const g = DREAM_QUEUES[id]
  return g ? spurSnake(g) : []
}

const QUEUE_OBS: MldObstacle[] = (Object.keys(DREAM_QUEUES) as DreamQueueId[]).flatMap(id => {
  const g = DREAM_QUEUES[id]
  return g ? queueRailObstacles(g, `dream-queue-${id}`) : []
})

// ── 惊声尖叫相位（画面与尖叫同拍） ───────────────────────────────────────────────────

export const SCREAM_SWING_SCREAM_ID = 'dream.scream-scream'

/** (t0, t1] 内应触发的梦幻世界 cue：惊声尖叫满幅正向顶点。 */
export function dreamRideCues(t0: number, t1: number, out: string[] = []): string[] {
  out.length = 0
  if (screamSwingCrossed(t0, t1)) out.push(SCREAM_SWING_SCREAM_ID)
  return out
}

// ── 铺装（扇形马赛克：入口广场 + 入口支路整幅，排队栏落在铺面上） ─────────────────────────

const PLAZA_R: Readonly<Record<DreamGateId, number>> = { flying: 7, theatre: 6.5, pixels: 5, scream: 6, castle: 9, factory: 5.5, water: 6.5 }

export const DREAM_PAVE: readonly LandPaveSet[] = [
  {
    style: 'dream-mosaic',
    prio: 3,
    circles: (Object.keys(DREAM_SPURS) as DreamGateId[]).map(id => ({ x: DREAM_SPURS[id].entrance[0], z: DREAM_SPURS[id].entrance[1], r: PLAZA_R[id] })),
    lines: [
      ...(Object.keys(DREAM_SPURS) as DreamGateId[]).map(id => ({ line: [DREAM_SPURS[id].entrance, DREAM_SPURS[id].from], half: id in DREAM_QUEUES ? 3.8 : 2.4 })),
      // V2-E 水枪大战支路（绕水世界馆一圈）：路面同宽
      { line: WATERGUN_SPUR, half: PATH_WIDTH_SECONDARY / 2 },
    ],
  },
]

// ── 摆件 ─────────────────────────────────────────────────────────────────────────

export type DreamPropKind = 'candy-lamp' | 'lollipop' | 'mushroom' | 'balloons' | 'kiosk' | 'flowerbed' | 'bench' | 'parasol'

export interface DreamProp {
  readonly kind: DreamPropKind
  readonly at: XZ
  readonly yaw: number
  readonly tone?: number
}

export const DREAM_PROP_R: Readonly<Record<DreamPropKind, number>> = {
  'candy-lamp': 0.25, lollipop: 0.8, mushroom: 0.5, balloons: 1.35, kiosk: 1.7, flowerbed: 1.0, bench: 0.55, parasol: 1.1,
}

/** 各入口广场外沿一圈件型（轮转；城堡前庭是气球摊主场）。 */
const RING_KINDS: Readonly<Record<DreamGateId, readonly DreamPropKind[]>> = {
  flying: ['candy-lamp', 'lollipop', 'mushroom', 'kiosk', 'candy-lamp', 'lollipop', 'bench', 'flowerbed'],
  theatre: ['candy-lamp', 'parasol', 'mushroom', 'lollipop', 'candy-lamp', 'bench', 'flowerbed'],
  pixels: ['candy-lamp', 'lollipop', 'mushroom', 'candy-lamp', 'flowerbed'],
  scream: ['candy-lamp', 'mushroom', 'lollipop', 'candy-lamp', 'bench', 'flowerbed'],
  castle: ['candy-lamp', 'balloons', 'lollipop', 'mushroom', 'candy-lamp', 'kiosk', 'balloons', 'lollipop', 'parasol', 'mushroom', 'candy-lamp', 'flowerbed'],
  factory: ['candy-lamp', 'lollipop', 'mushroom', 'candy-lamp', 'bench'],
  water: ['candy-lamp', 'parasol', 'lollipop', 'kiosk', 'candy-lamp', 'mushroom', 'flowerbed'],
}

/**
 * R4 路边小景（审计 §2 第 5 条「命名节拍加密」）：主路东段 / 糖果路中段 / 林丘脚三处补齐节拍原本离实物 18–38 m（空节拍），
 * 各放一组实物；节拍落在主路中线（nearestOnPaths 吸附），实物摆在路肩外（离中线 3.5–6.5 m + 件半径，过 freeSpot）。near 为规划系锚点。
 */
interface RoadStop {
  readonly id: string
  readonly near: XZ
  readonly kind: BeatSpec['kind']
  readonly note: string
  readonly props: readonly DreamPropKind[]
}

const ROAD_STOPS: readonly RoadStop[] = [
  { id: 'dream.B21b', near: P(318.8, -103.2), kind: 'look', note: '梦幻东口 · 糖果柱灯 · 棒棒糖树 · 蘑菇凳', props: ['candy-lamp', 'lollipop', 'mushroom'] },
  { id: 'dream.B20b', near: P(168.0, -144.3), kind: 'buy', note: '糖果路 · 气球摊 · 糖果柱灯 · 棒棒糖树', props: ['balloons', 'candy-lamp', 'lollipop'] },
  { id: 'dream.B17b', near: P(114.6, -143.4), kind: 'rest', note: '林丘脚 · 蘑菇凳 · 太阳伞 · 糖果柱灯', props: ['mushroom', 'parasol', 'candy-lamp'] },
]

const snapMain = (near: XZ): XZ => nearestOnPaths(near[0], near[1], kind => kind === 'main') ?? near

/** 一组路边实物：绕节拍点按 16 向 × 4 圈找落点，同组件间方位错开 ≥ 0.5 rad；朝向 = 面向主路。 */
function stopProps(st: RoadStop, taken: MldObstacle[]): DreamProp[] {
  const at = snapMain(st.near)
  const out: DreamProp[] = []
  const used: number[] = []
  st.props.forEach((kind, n) => {
    const r = DREAM_PROP_R[kind]
    for (const rad of [3.5, 4.5, 5.5, 6.5]) {
      for (let j = 0; j < 16; j++) {
        const a = (j / 16) * PI * 2
        if (used.some(u => Math.abs(Math.atan2(Math.sin(a - u), Math.cos(a - u))) < 0.5)) continue
        const p: XZ = [at[0] + Math.sin(a) * (rad + r), at[1] + Math.cos(a) * (rad + r)]
        if (zoneAt(p[0], p[1]) !== 'dream' || !freeSpot(p[0], p[1], r, 0.3, taken)) continue
        out.push({ kind, at: p, yaw: Math.atan2(at[0] - p[0], at[1] - p[1]), tone: n % 4 })
        taken.push({ kind: 'circle', x: p[0], z: p[1], r, label: `dream-${kind}` })
        used.push(a)
        return
      }
    }
  })
  return out
}

function settleProps(): DreamProp[] {
  const out: DreamProp[] = []
  const taken: MldObstacle[] = [...QUEUE_OBS, WATER_FORECOURT]
  ;(Object.keys(DREAM_SPURS) as DreamGateId[]).forEach((id, gi) => {
    const c = DREAM_SPURS[id].entrance
    const kinds = RING_KINDS[id]
    const R = PLAZA_R[id] + 0.6
    kinds.forEach((kind, i) => {
      const a = (i / kinds.length) * PI * 2 + gi * 0.37
      const at: XZ = [c[0] + Math.sin(a) * R, c[1] + Math.cos(a) * R]
      const r = DREAM_PROP_R[kind]
      if (!freeSpot(at[0], at[1], r, 0.3, taken)) return
      // 面朝广场中心（亭 / 长椅 / 摊位开口向内）
      out.push({ kind, at, yaw: Math.atan2(c[0] - at[0], c[1] - at[1]), tone: (gi + i) % 4 })
      taken.push({ kind: 'circle', x: at[0], z: at[1], r, label: `dream-${kind}` })
    })
  })
  for (const st of ROAD_STOPS) out.push(...stopProps(st, taken))
  return out
}

const PROPS = settleProps()

export const DREAM_LAYOUT = {
  queues: DREAM_QUEUES,
  spurs: DREAM_SPURS,
  props: PROPS,
  /** D 层：吉祥物在梦幻城堡台阶脚（扇形马赛克广场南沿、城堡支路上台处）绕圈。 */
  mascotLoop: [0, 1, 2, 3, 4].map(i => {
    const a = (i / 5) * PI * 2
    // 圈只放在高地台面一层：原圈（前庭心南 2 m、半径 4.2）横跨城堡台 1.2 m 台边，西半圈穿压顶段；
    // 前庭台面只剩 2 m 宽（城堡与台边之间），改到台阶脚西侧，让开东侧城堡排队引道
    const c = CASTLE_STAIR.a
    return [c[0] - 1.5 + Math.sin(a) * 2.4, c[1] + 3.7 + Math.cos(a) * 2.4] as XZ
  }) as readonly XZ[],
} as const

function layoutObstacles(): MldObstacle[] {
  const out: MldObstacle[] = [...QUEUE_OBS]
  for (const p of PROPS) {
    if (p.kind === 'bench') {
      const c = Math.cos(p.yaw)
      const s = Math.sin(p.yaw)
      out.push(wallBox([p.at[0] - 0.9 * c, p.at[1] + 0.9 * s], [p.at[0] + 0.9 * c, p.at[1] - 0.9 * s], 0.35, 'dream-bench'))
      continue
    }
    out.push({ kind: 'circle', x: p.at[0], z: p.at[1], r: DREAM_PROP_R[p.kind], label: `dream-${p.kind}` })
  }
  return out
}

// ── 招牌（C3 原文） ───────────────────────────────────────────────────────────────

const SIGNS: readonly SignSpec[] = [
  { key: 'dream.flying', lines: [{ text: '高空飞翔', script: 'sc' }], px: [256, 64], style: 'custom', lit: true, ref: `${REF}dream_highfly_baidu_01.jpg` },
  { key: 'dream.castle', lines: [{ text: '梦幻城堡', script: 'sc' }], px: [256, 64], style: 'custom', lit: true, ref: `${REF}official_dreamworld_01.jpg` },
  { key: 'dream.scream', lines: [{ text: '惊声尖叫', script: 'sc' }], px: [256, 64], style: 'custom', lit: true, ref: `${REF}official_dreamworld_05.jpg` },
  { key: 'dream.pixels', lines: [{ text: 'PIXELS STATION', script: 'en' }], px: [512, 96], style: 'custom', lit: true, ref: `${REF}vr720_09_waterworld_pixels_station.jpg` },
  { key: 'dream.water', lines: [{ text: '梦幻水世界', script: 'sc' }, { text: 'FANTASY WATER WORLD', script: 'en' }], px: [512, 128], style: 'custom', lit: true, ref: `${REF}vr720_09_waterworld_pixels_station.jpg` },
  { key: 'dream.factory', lines: [{ text: 'MAGIC FACTORY', script: 'en' }], px: [512, 96], style: 'custom', lit: true, ref: `${REF}official_dreamworld_06.jpg` },
  { key: 'dream.theatre', lines: [{ text: '欢乐剧场', script: 'sc' }], px: [256, 64], style: 'custom', lit: true, ref: `${REF}official_dreamworld_07.jpg` },
]

// ── 设施（排队 → 人群模拟） ───────────────────────────────────────────────────────────

function attraction(id: DreamQueueId, name: string, kind: AttractionSpec['kind'], site: string, capacity: number, cycleS: number, thrill: AttractionSpec['thrill'], exit?: XZ): AttractionSpec {
  const queue = dreamQueueLine(id)
  const sp = DREAM_SPURS[id]
  return { id: `dream.${id}`, name, land: 'dream', kind, site, entrance: queue[0] ?? sp.entrance, exit: exit ?? lerpXZ(sp.entrance, sp.from, 0.06), queue, capacity, cycleS, thrill }
}

// 惊声尖叫队首闸在摆动包络西端外（place 局部 x −11.6，过低位扫掠 11.5 m）：包络运行时是碰撞，闸落在里面迷宫就排不上。
const ATTRACTIONS: readonly AttractionSpec[] = [
  { ...attraction('flying', '高空飞翔', 'ride', 'flyingTower', 32, 96, 2), entrance: [110, -49] },
  { ...attraction('scream', '惊声尖叫', 'ride', 'screamSwing', 24, SCREAM_SWING_CYCLE.cycle, 3, SCREAM_EXIT), entrance: [191.8, -72.4] },
  { ...attraction('castle', '梦幻城堡', 'walkthrough', 'dreamCastle', 30, 180, 0), entrance: [229, -61.5] },
  { ...attraction('water', '梦幻水世界', 'ride', 'waterWorld', 20, 120, 2, WATER_EXIT), entrance: [274, -58] },
]

// ── 体验节拍 ───────────────────────────────────────────────────────────────────

const NAMED_BEATS: readonly BeatSpec[] = [
  { id: 'dream.B17', at: DREAM_SPURS.flying.entrance, kind: 'play', note: '高空飞翔 50 m 橘红钢桁架 · 16 悬臂' },
  { id: 'dream.B18', at: DREAM_SPURS.castle.entrance, kind: 'photo', note: '梦幻城堡 · 鱼鳞尖顶 · 风车 · 气球摊' },
  { id: 'dream.B19', at: DREAM_SPURS.scream.entrance, kind: 'play', note: '惊声尖叫 · 大摆锤尖叫' },
  { id: 'dream.B20', at: DREAM_SPURS.pixels.entrance, kind: 'look', note: 'PIXELS STATION · 红白螺旋糖果柱' },
  { id: 'dream.B21', at: DREAM_SPURS.water.entrance, kind: 'play', note: '梦幻水世界 · 翻水桶 · 冰雪假山' },
  { id: 'dream.B22', at: DREAM_SPURS.factory.entrance, kind: 'look', note: 'MAGIC FACTORY · 粉红波浪矮墙' },
  { id: 'dream.B23', at: THEATRE_LINGER, kind: 'rest', note: '欢乐剧场 · 门前长椅' },
  // R4：路边小景（实物见 ROAD_STOPS / DREAM_LAYOUT.props）
  ...ROAD_STOPS.map(st => ({ id: st.id, at: snapMain(st.near), kind: st.kind, note: st.note })),
]

const mapRing = (ring: readonly XZ[]): XZ[] => ring.map(([x, z]) => P(x, z))

const PAL = MLD_LAND_PALETTE.dream
const K_FLY = rideHeightK('flyingTower')

export const DREAM_SPEC: LandSpec = {
  id: 'dream',
  family: 'fairy',
  palette: PAL,
  // C3：尖顶 ×1.5、卡通窗框 ×1.4、糖果柱 ×1.3；height = 高空飞翔锚点 k
  exaggeration: { height: K_FLY, roofOverhang: 1.2, eaveCurl: 1.5, sign: 1.3, trim: 1.4, prop: 1.3 },
  bounds: mapRing([[105, -92], [165, -92], [175, -118], [290, -120], [325, -98], [360, -118], [360, -172], [300, -188], [200, -215], [138, -215], [100, -172]]),
  clusters: [
    // 簇参数与旧注册表一致（reflect 会加镜面代理 DC，R1b-6a 不增）
    { id: 'tower', center: P(140, -135), radius: 24, reflect: false, cast: true, landmarks: ['flyingTower'] },
    { id: 'theatre', center: P(160, -190), radius: 22, reflect: false, cast: true, landmarks: ['joyTheatre', 'pixelsStation'] },
    { id: 'castle', center: P(238, -158), radius: 28, reflect: false, cast: true, landmarks: ['dreamCastle', 'screamSwing', 'magicFactory'] },
    { id: 'water', center: P(322, -145), radius: 23, reflect: false, cast: true, landmarks: ['waterWorld'] },
  ],
  landmarks: [
    { id: 'flyingTower', name: '高空飞翔', tier: 1, site: S.flyingTower, heightM: 50, signs: ['dream.flying'], refs: [`${REF}dream_highfly_baidu_01.jpg`, `${REF}dream_highfly_baidu_03.jpg`] },
    { id: 'dreamCastle', name: '梦幻城堡', tier: 2, site: S.dreamCastle, heightM: 22, signs: ['dream.castle'], refs: [`${REF}official_dreamworld_01.jpg`, `${REF}baidu_verified_dream_01.jpg`] },
    { id: 'screamSwing', name: '惊声尖叫', tier: 2, site: S.screamSwing, heightM: 18, signs: ['dream.scream'], refs: [`${REF}official_dreamworld_05.jpg`] },
    { id: 'pixelsStation', name: 'PIXELS STATION', tier: 3, site: S.pixelsStation, heightM: 8, signs: ['dream.pixels'], refs: [`${REF}vr720_09_waterworld_pixels_station.jpg`] },
    { id: 'waterWorld', name: '梦幻水世界', tier: 2, site: S.waterWorld, heightM: 16, signs: ['dream.water'], refs: [`${REF}dream_water_baidu_05.jpg`, `${REF}vr720_09_waterworld_pixels_station.jpg`] },
    { id: 'magicFactory', name: 'MAGIC FACTORY', tier: 3, site: S.magicFactory, heightM: 10, signs: ['dream.factory'], refs: [`${REF}official_dreamworld_06.jpg`] },
    { id: 'joyTheatre', name: '欢乐剧场', tier: 3, site: S.joyTheatre, heightM: 11 * rideHeightK('joyTheatre'), signs: ['dream.theatre'], refs: [`${REF}official_dreamworld_07.jpg`] },
  ],
  signs: SIGNS,
  paving: (Object.keys(DREAM_SPURS) as DreamGateId[]).map(id => ({
    pattern: 'fan-mosaic' as const, colors: PAL.ground, scaleM: 0.42, area: { circle: DREAM_SPURS[id].entrance, r: PLAZA_R[id] }, priority: 3,
  })),
  flora: [
    { kind: 'lollipop', perHa: 10, where: 'roadside', spacingM: 9, scale: [0.9, 1.3], palette: [0xf58cb8, 0xffd02a, 0x6ec6f0, 0xe23a3a] },
  ],
  dressing: [
    { kind: 'lamp', variant: 'candy' },
    { kind: 'flag', variant: 'pennant' },
    { kind: 'balloon-stall', variant: 'cart' },
  ],
  attractions: ATTRACTIONS,
  sounds: [
    { id: SCREAM_SWING_SCREAM_ID, kind: 'scream', at: xz(S.screamSwing), y: 12, radiusM: 120, gain: 0.34, attraction: 'dream.scream' },
    { id: 'dream.scream-machine', kind: 'machine', at: xz(S.screamSwing), y: 2, radiusM: 30, gain: 0.16 },
    { id: 'dream.castle-musicbox', kind: 'music-box', at: DREAM_SPURS.castle.entrance, y: 3, radiusM: 32, gain: 0.24 },
    { id: 'dream.flying-machine', kind: 'machine', at: xz(S.flyingTower), y: 4, radiusM: 30, gain: 0.14 },
    { id: 'dream.pixels-whistle', kind: 'whistle', at: xz(S.pixelsStation), y: 3, radiusM: 46, gain: 0.2, everyS: [25, 50] },
    { id: 'dream.water-splash', kind: 'splash', at: xz(S.waterWorld), y: 2, radiusM: 40, gain: 0.26, everyS: [6, 14] },
    { id: 'dream.water-scream', kind: 'scream', at: xz(S.waterWorld), y: 6, radiusM: 60, gain: 0.22, everyS: [12, 26] },
    { id: 'dream.chime', kind: 'chime', at: DREAM_SPURS.theatre.entrance, y: 4, radiusM: 24, gain: 0.16, everyS: [10, 22] },
    { id: 'dream.insects', kind: 'insects', at: P(200, -185), y: 0.5, radiusM: 34, gain: 0.1, nightOnly: true },
  ],
  bgm: { mood: 'music-box', bpm: 86, gain: 0.3, nightMood: 'music-box' },
  lights: [
    ...PROPS.filter(p => p.kind === 'candy-lamp').map(p => ({ kind: 'neon' as const, at: p.at, y: 3.4, color: p.tone! % 2 ? 0xf58cb8 : 0x6ec6f0, sizeM: 0.9 })),
    { kind: 'flood', at: xz(S.dreamCastle), y: 8, color: 0xfff0d0, sizeM: 10 },
    { kind: 'chase', at: xz(S.flyingTower), y: 48, color: 0xffe08a, sizeM: 11 },
    { kind: 'neon', at: xz(S.screamSwing), y: 16, color: 0xf58cb8, sizeM: 1.2 },
    { kind: 'pool', at: xz(S.waterWorld), y: 0.5, color: 0x5ad0ff, sizeM: 8 },
  ],
  stamps: [
    { id: 'dream.flying', land: 'dream', name: '高空飞翔', at: DREAM_SPURS.flying.entrance, radiusM: 7, landmark: 'flyingTower' },
    { id: 'dream.castle', land: 'dream', name: '梦幻城堡', at: DREAM_SPURS.castle.entrance, radiusM: 8, landmark: 'dreamCastle', mascot: true },
    { id: 'dream.water', land: 'dream', name: '梦幻水世界', at: DREAM_SPURS.water.entrance, radiusM: 7, landmark: 'waterWorld' },
  ],
  vistas: [
    { from: DREAM_SPURS.flying.from, landmark: 'flyingTower', halfAngleDeg: 10, lengthM: 40 },
    { from: DREAM_SPURS.castle.from, landmark: 'dreamCastle', halfAngleDeg: 10, lengthM: 30 },
    { from: DREAM_SPURS.scream.from, landmark: 'screamSwing', halfAngleDeg: 10, lengthM: 24 },
  ],
  beats: fillRoadBeats('dream', NAMED_BEATS, '糖果柱灯 · 棒棒糖树 · 蘑菇凳'),
  obstacles: layoutObstacles(),
  crowd: {
    perHa: 120,
    linger: [DREAM_SPURS.castle.entrance, DREAM_SPURS.flying.entrance, WATER_LINGER, THEATRE_LINGER, lerpXZ(DREAM_SPURS.scream.entrance, DREAM_SPURS.scream.from, 0.5)],
    draw: 1.4,
  },
}

/** 惊声尖叫摆锤（build 用；IDOK-644 第四章：等效摆长 14.5 m、座环 r 3.6，座环底离地 ≈ 1.0 m、座面 ≈ 2 m）。 */
export const SCREAM_RIG = { pivotY: 16.0, armL: 14.5, discR: 3.6 } as const

/** 入口支路单位向量（build 画入口拱 / 指示牌用）。 */
export const dreamSpurU = (id: DreamGateId): XZ => unitOf(DREAM_SPURS[id].entrance, DREAM_SPURS[id].from)
