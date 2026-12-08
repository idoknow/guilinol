/**
 * IDOK-644 V1 小游戏落点（L0 · 纯数据 · 零 THREE / DOM，Node 单测）。
 *
 * 坐标是当前 PLAN 压缩系；都放在园路旁的空地上，不压设施、园路、水面（sites.test.mjs 校验）。
 * - 抢绣球：中国城民俗广场东半边，彩楼立在场子东沿、面朝广场（离广场穿行路线 ≥ 4 m，人流不擦彩楼）。
 * - 套圈：梦幻王国主路北侧，柜台面朝主路，玩家站在路肩与柜台之间。
 * - 舞龙：中国城东北路口铺装空场，8 字阵线斜放（长轴西北—东南），堂鼓在阵南沿；和抢绣球同在中国城东半边，凑成庙会。
 * - 梦幻巡游（跟彩车）：梦幻世界主路（edge 12 / 11），西站在路北空地、东站在路南空地，每局正反交替开。
 * - 放河灯：曼陀罗湖北岸草坪东沿的石埠（游湖码头北 13 m，不压码头排队 / 出口 / 画舫航线），河灯顺岸北漂再出湖心。
 * - 一二三木头人：美国西部魔术城堡西南的平草地，起跑线贴园路东侧 5 m，跑道往东 18 m 到铃、木头人站在铃后。
 */
import type { MldObstacle } from '../../../contract.ts'
import type { LandId } from '../../core/types.ts'
import type { XiuqiuCourt } from './xiuqiu/rules.ts'
import type { DragonCourt } from './dragon/rules.ts'
import type { RiddleCourt } from './riddle/rules.ts'
import type { LanternCourse } from './lantern/rules.ts'
import type { RatSite } from './rat/rules.ts'
import type { PhotoSite } from './photo/rules.ts'
import type { FreezeSite } from './freeze/rules.ts'
import type { DodgeSite } from './dodge/rules.ts'
import type { TopSite } from './top/rules.ts'

export interface XiuqiuSite {
  readonly id: 'game.xiuqiu'
  readonly name: string
  readonly land: LandId
  readonly court: XiuqiuCourt
}

export interface RingSite {
  readonly id: 'game.ringtoss'
  readonly name: string
  readonly land: LandId
  /** 柜台中线中点。 */
  readonly counter: readonly [number, number]
  /** 单位向量：从园路指向摊位里（签柱方向）。 */
  readonly n: readonly [number, number]
  readonly lanes: number
  readonly laneGap: number
  /** 站位离柜台（往园路那侧）。 */
  readonly standM: number
  /** 近 / 中 / 远签柱离柜台。 */
  readonly posts: readonly [number, number, number]
  /** 后栏离柜台。 */
  readonly depth: number
  /** 离站位线中点多近能 F 入座。 */
  readonly joinR: number
}

export interface DragonSite {
  readonly id: 'game.dragon'
  readonly name: string
  readonly land: LandId
  readonly court: DragonCourt
}

export interface RiddleSite {
  readonly id: 'game.riddle'
  readonly name: string
  readonly land: LandId
  readonly court: RiddleCourt
}

export const XIUQIU_SITE: XiuqiuSite = {
  id: 'game.xiuqiu',
  name: '抢绣球',
  land: 'china',
  // 场北是旋转木马迷宫排队区（V1 围合）：场心南移 3.5 m，场边离排队线 ≥ 1.6 m。
  court: { at: [204, 104.5], r: 6.5, rack: [210.8, 106.1] },
}

/** 阵线 38.5 m；离乘坐围合 ≥ 3.6 m、离移动档重负载机位 13 / 14 一百米开外。堂鼓在局部 (0, 5)。 */
export const DRAGON_SITE: DragonSite = {
  id: 'game.dragon',
  name: '舞龙',
  land: 'china',
  court: { at: [213, 135], rot: (135 * Math.PI) / 180, a: 5.6, b: 7, drum: [216.54, 131.46], joinR: 7 },
}

/** 中国城西北角园路西侧空地：起步点靠园路（局部 −z 朝东南），灯楼背靠西北。 */
export const RIDDLE_SITE: RiddleSite = {
  id: 'game.riddle',
  name: '猜灯谜',
  land: 'china',
  court: { at: [86, 148], rot: (300 * Math.PI) / 180, r: 5.6 },
}

/** 主路 edge 11 在 (182.7, −62.3)，走向 (−0.96, −0.28)；摊位在路北。 */
export const RING_SITE: RingSite = {
  id: 'game.ringtoss',
  name: '套圈',
  land: 'dream',
  counter: [181.41, -57.88],
  n: [-0.28, 0.96],
  lanes: 4,
  laneGap: 1.7,
  standM: 0.9,
  posts: [1.8, 3.2, 4.6],
  depth: 5.4,
  joinR: 4.2,
}

export interface ParadeSite {
  readonly id: 'game.parade'
  readonly name: string
  readonly land: LandId
  /** 路线原始折线（西尾 … 西站 … 主路 … 东站 … 东尾）；倒角后彩车沿它开，队形圈跟在车后。 */
  readonly raw: readonly (readonly [number, number])[]
  /** 西站 / 东站（彩车停靠车心）。 */
  readonly stations: readonly [readonly [number, number], readonly [number, number]]
  /** 两站停车位占位（旋转盒，同 MldObstacle box）：彩车 + 车后大厅方阵。 */
  readonly bays: readonly [ParadeBay, ParadeBay]
  /** 两站引道占位：彩车从主路拐进停车位那段（车身 + 队形圈横向 ±2.6 m），路边带不在这里放灯杆长椅。 */
  readonly ways: readonly [ParadeBay, ParadeBay]
}

export interface ParadeBay {
  readonly x: number
  readonly z: number
  readonly hw: number
  readonly hd: number
  readonly rot: number
}

/**
 * V2-E 地形：梦幻高地台面上走一趟（整条比 V1 东移 ≈ 7.5 m，出西侧挡墙带）。
 * 西站在台面西段主路上（西坡道口东 11 m），开局大厅方阵排在车后、离西挡墙 ≥ 1.2 m；
 * 东站拐出主路停在套圈摊东南、台面南沿内侧的空场上（dream.scream 出口改从下客点朝东北出到尖叫支路，让出套圈与尖叫之间的车道）。
 * 西站引道只留出站 5 m：再长就压到惊声尖叫排队牌坊的进场带（V1 东站空出来的那片，queue-maze 里按原占地留着）。
 * 全程在台面同一高度，不碰挡墙 / 坡道 / 陡肩（sites.test：占地 reliefMark = 0）；离移动档重负载机位 13 / 14（湖滨路南望）两百米开外。
 */
export const PARADE_SITE: ParadeSite = {
  id: 'game.parade',
  name: '梦幻巡游',
  land: 'dream',
  raw: [
    [156.5, -67.6],
    [161.5, -67.3],
    [167, -67],
    [171.5, -66.5],
    [176, -65.1],
    [181, -63.6],
    [186.8, -61.5],
    [190.6, -57.1],
    [194.2, -52.1],
    [198.9, -49.1],
    [204, -47.2],
    [208, -46.2],
  ],
  stations: [
    [167, -67],
    [198.9, -49.1],
  ],
  bays: [
    { x: 163.84, z: -67.1, hw: 2.2, hd: 6.31, rot: 1.49 },
    { x: 202.19, z: -48.43, hw: 2.52, hd: 6.4, rot: -2.03 },
  ],
  ways: [
    { x: 167.82, z: -66.81, hw: 2.95, hd: 4.14, rot: 1.44 },
    { x: 197.22, z: -50.69, hw: 3.36, hd: 6.07, rot: -2.24 },
  ],
}

/**
 * 打竹鼠：梦幻高地台面西段、主路南侧，套圈摊西边同一排（摊位街），人背对主路面朝摊；四块洞板铺在摊前台面上。
 * V2-E 地形：V1 落点 (189.4, −46.3) 压在台南沿挡墙脚，挪上台面；摊背离南沿挡墙内缘 ≥ 1.2 m，摊前离主路边 ≈ 2 m，
 * 东头离套圈占位 ≈ 3 m，北边隔主路是巡游西站引道（占位不叠）。离湖滨路机位 13 / 14 两百米开外。
 */
export const RAT_SITE: RatSite = {
  id: 'game.rat',
  name: '打竹鼠',
  c: [167, -56],
  n: [-0.196, 0.981],
  hole: 0.7,
  pitch: 2.55,
  joinR: 4.5,
}

/**
 * 合影打卡：欢乐中国城猜灯谜场东 16 m、园路东侧，一排六个站位背对园路（背景是猜灯谜灯楼），木箱相机在东 4.2 m。
 * 相机背后 2.4 m 是湖岸，拍照背景（人背后）是园路和猜灯谜灯楼；离湖滨路机位 13 约 72 m，在其南望视野 40 m 圈外。
 */
export const PHOTO_SITE: PhotoSite = {
  id: 'game.photo',
  name: '合影打卡',
  c: [102.6, 149.5],
  n: [0.855, -0.519],
  gap: 0.8,
  camD: 4.2,
  joinR: 4,
}

/** 一二三木头人：起跑线中点 c、朝铃方向 u（正东）。全跑道 −2.5…20.4 m × ±4.3 m 是平地、离园路 / 围合 / 设施都够远（sites.test / freeze 单测校验）。 */
export const FREEZE_SITE: FreezeSite = {
  id: 'game.freeze',
  name: '一二三木头人',
  c: [187, 35],
  u: [1, 0],
  joinR: 3,
}

/** 丢沙包：欢乐中国城西湖岸草坪，场心 c、长轴 u（顺湖岸）。场子 + 两头扔的人 + 场边出局区 ±7.4 × ±4.8 m 全是平地，不压园路 / 设施（dodge / sites 单测校验）；树是运行时种的，单测查不到，验收脚本用 sceneryNear 查场内无树。 */
export const DODGE_SITE: DodgeSite = {
  id: 'game.dodge',
  name: '丢沙包',
  c: [44, 144],
  u: [0.9659, 0.2588],
  joinR: 1.8,
}

/** 斗陀螺：曼陀罗湖岸草坪，圈心 c。白灰圈 + 人走的一圈半径 4.4 m 全是平地，不压园路 / 设施（top / sites 单测校验）；树是运行时种的，验收脚本用 sceneryNear 查圈内无树。 */
export const TOP_SITE: TopSite = {
  id: 'game.top',
  name: '斗陀螺',
  c: [-53, -167],
  u: [1, 0],
  joinR: 1.2,
}

export interface LanternSite {
  readonly id: 'game.lantern'
  readonly name: string
  readonly land: LandId
  readonly course: LanternCourse
}

export const LANTERN_SITE: LanternSite = {
  id: 'game.lantern',
  name: '放河灯',
  land: 'mantuoluo',
  course: {
    steps: [-56.35, -208.32],
    n: [0.947, -0.321],
    drift: [
      [-53.3, -209.35],
      [-55.1, -215.2],
      [-56.6, -219.2],
      [-57.6, -223.2],
      [-59.1, -227.2],
      [-58.5, -231.5],
      [-54, -235.5],
      [-47, -237.5],
      [-40, -236.5],
    ],
    likeTo: 4,
    bank: [
      [-56.35, -208.32],
      [-59.3, -213.9],
      [-60.8, -217.8],
      [-61.8, -221.8],
      [-63.2, -225.7],
    ],
  },
}

/** 柜台走向（沿园路，n 顺时针转 90°）。 */
export const ringAlong = (s: RingSite): [number, number] => [s.n[1], -s.n[0]]

/** 第 i 道的站位与身体朝向（heading 系：atan2(dx, dz)，面朝签柱）。 */
export function ringLane(s: RingSite, i: number): { x: number; z: number; face: number } {
  const [ax, az] = ringAlong(s)
  const off = (i - (s.lanes - 1) / 2) * s.laneGap
  return {
    x: s.counter[0] + ax * off - s.n[0] * s.standM,
    z: s.counter[1] + az * off - s.n[1] * s.standM,
    face: Math.atan2(s.n[0], s.n[1]),
  }
}

/** 第 lane 道第 post 根签柱（0 近 / 1 中 / 2 远）。 */
export function ringPost(s: RingSite, lane: number, post: 0 | 1 | 2): [number, number] {
  const [ax, az] = ringAlong(s)
  const off = (lane - (s.lanes - 1) / 2) * s.laneGap
  const d = s.posts[post]
  return [s.counter[0] + ax * off + s.n[0] * d, s.counter[1] + az * off + s.n[1] * d]
}

/** 站位线中点。 */
export function ringFront(s: RingSite): [number, number] {
  return [s.counter[0] - s.n[0] * s.standM, s.counter[1] - s.n[1] * s.standM]
}

export const nearRing = (s: RingSite, x: number, z: number) => {
  const f = ringFront(s)
  return Math.hypot(x - f[0], z - f[1]) <= s.joinR
}

/** 占地里要避开的东西（园景件的碰撞圆 / 盒；只看中心 + 半径）。 */
export interface SiteBlocker {
  readonly x: number
  readonly z: number
  readonly r?: number
  readonly hw?: number
  readonly hd?: number
}

/** 柜台沿园路最多挪多远（sites.test 在这个范围内逐米复核不压路、不压设施）。 */
export const RING_SHIFT_MAX = 6

/**
 * 摊位占地（柜台两端各留 0.5 m、站位线前 0.5 m 到后栏后 0.3 m）里有没有 blocker。
 * 园景（灯杆等）先于小游戏生成，所以在建摊时按实际障碍查。
 */
export function ringBlocked(s: RingSite, blockers: readonly SiteBlocker[]): boolean {
  const [ax, az] = ringAlong(s)
  const half = (s.lanes * s.laneGap + 0.4) / 2 + 0.5
  for (const b of blockers) {
    const pad = b.r ?? Math.hypot(b.hw ?? 0, b.hd ?? 0)
    const dx = b.x - s.counter[0]
    const dz = b.z - s.counter[1]
    const u = dx * ax + dz * az
    const v = dx * s.n[0] + dz * s.n[1]
    if (Math.abs(u) <= half + pad && v >= -s.standM - 0.5 - pad && v <= s.depth + 0.3 + pad) return true
  }
  return false
}

/** 柜台沿园路平移 off 米（off > 0 = ringAlong 方向）。 */
export function ringShift(s: RingSite, off: number): RingSite {
  if (off === 0) return s
  const [ax, az] = ringAlong(s)
  return { ...s, counter: [s.counter[0] + ax * off, s.counter[1] + az * off] }
}

/** 从原位起左右交替找最近的空位（0.5 m 一档，≤ RING_SHIFT_MAX）；都挡着就留原位。 */
export function ringClear(s: RingSite, blockers: readonly SiteBlocker[]): RingSite {
  for (let k = 0; k <= RING_SHIFT_MAX * 2; k++) {
    for (const sign of k === 0 ? [1] : [1, -1]) {
      const t = ringShift(s, (sign * k) / 2)
      if (!ringBlocked(t, blockers)) return t
    }
  }
  return s
}

/**
 * 小游戏场地占位：路边带 / 护栏求解前临时并入碰撞表，让灯杆、旗、长椅绕开场子；求解完撤掉
 * （占位不当碰撞用——抢绣球场子要能走进去；真碰撞由小游戏宿主建场时登记）。
 */
export function gameClaims(): MldObstacle[] {
  const c = XIUQIU_SITE.court
  const s = RING_SITE
  const d = DRAGON_SITE.court
  const g = RIDDLE_SITE.court
  const lc = LANTERN_SITE.course
  const rt = RAT_SITE
  const ph = PHOTO_SITE
  const fz = FREEZE_SITE
  const dz = DODGE_SITE
  const tp = TOP_SITE
  const p = PARADE_SITE.bays
  const w = PARADE_SITE.ways
  const lo = -s.standM - 0.6
  const hi = s.depth + 0.3
  const mid = (lo + hi) / 2
  return [
    { kind: 'circle', x: c.at[0], z: c.at[1], r: c.r + 0.5, label: 'claim-xiuqiu' },
    {
      kind: 'box',
      x: d.at[0],
      z: d.at[1],
      hw: d.a + 1.1,
      hd: d.b / 2 + 1.1,
      rot: d.rot,
      label: 'claim-dragon',
    },
    { kind: 'circle', x: d.drum[0], z: d.drum[1], r: 2.2, label: 'claim-dragon-drum' },
    { kind: 'circle', x: g.at[0], z: g.at[1], r: g.r + 0.6, label: 'claim-riddle' },
    { kind: 'circle', x: lc.steps[0] - lc.n[0] * 1.2, z: lc.steps[1] - lc.n[1] * 1.2, r: 3.2, label: 'claim-lantern' },
    {
      kind: 'box',
      x: rt.c[0] + rt.n[0] * 0.2,
      z: rt.c[1] + rt.n[1] * 0.2,
      hw: rt.pitch * 1.5 + rt.hole * 1.5 + 0.5,
      hd: 2.6,
      rot: Math.atan2(-rt.n[0], -rt.n[1]),
      label: 'claim-rat',
    },
    {
      kind: 'box',
      x: ph.c[0] + ph.n[0] * (ph.camD - 1.6) / 2,
      z: ph.c[1] + ph.n[1] * (ph.camD - 1.6) / 2,
      hw: ph.gap * 3 + 0.5,
      hd: (ph.camD + 1.6) / 2 + 0.4,
      rot: Math.atan2(-ph.n[0], -ph.n[1]),
      label: 'claim-photo',
    },
    {
      kind: 'box',
      x: fz.c[0] + fz.u[0] * 8.95,
      z: fz.c[1] + fz.u[1] * 8.95,
      hw: 4.3,
      hd: 11.45,
      rot: Math.atan2(fz.u[0], fz.u[1]),
      label: 'claim-freeze',
    },
    {
      kind: 'box',
      x: dz.c[0],
      z: dz.c[1],
      hw: 4.4,
      hd: 7.0,
      rot: Math.atan2(dz.u[0], dz.u[1]),
      label: 'claim-dodge',
    },
    { kind: 'circle', x: tp.c[0], z: tp.c[1], r: 4.4, label: 'claim-top' },
    { kind: 'box', ...p[0], label: 'claim-parade-w' },
    { kind: 'box', ...p[1], label: 'claim-parade-e' },
    { kind: 'box', ...w[0], label: 'claim-parade-w-way' },
    { kind: 'box', ...w[1], label: 'claim-parade-e-way' },
    {
      kind: 'box',
      x: s.counter[0] + s.n[0] * mid,
      z: s.counter[1] + s.n[1] * mid,
      hw: (s.lanes * s.laneGap + 0.4) / 2 + 0.5,
      hd: (hi - lo) / 2,
      rot: Math.atan2(-s.n[0], -s.n[1]),
      label: 'claim-ringtoss',
    },
  ]
}
