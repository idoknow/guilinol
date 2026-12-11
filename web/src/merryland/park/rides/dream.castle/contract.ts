/**
 * 笑满天 · 梦幻城堡（dream.castle）内部契约与常量（L0 · 纯数据 · 零 THREE / DOM）。
 *
 * 所有坐标、色板、三档礼遇经济参数、四幕游览音游节点、12 枚星辰徽章与双档预算统一收口于此，
 * 供 rules / geometry / shaders / particles / audio / panel / postcard / 单测共享。
 */

export type Hex = number

/** 梦幻城堡世界原点（对应 MLD_SITES.dreamCastle 压缩后中心，yaw = 0，正门朝 +z）。 */
export const CASTLE_ORIGIN = {
  x: 226.9000015258789,
  z: -68.1500015258789,
  yaw: 0,
} as const

/** 牌坊侧巨型魔法立体书与出口皇家打卡拱廊的世界坐标（严守排队迷宫与单向出口无障碍净空）。 */
export const CASTLE_PROPS = {
  book: { x: 240.79, z: -39.70, r: 0.48 },
  photo: { x: 228.3, z: -59.2, r: 0.48, yaw: Math.PI },
} as const

/** 城堡局部坐标关键锚点（单位：米，原点为 CASTLE_ORIGIN 地面 y = groundHeight）。 */
export const CASTLE_ANCHORS = {
  /** 中庭星盘大理石地坪（高于原 0.08 m 地坪 1.5 cm 防 Z-fighting）。 */
  floor: { x: 0, y: 0.095, z: 2.2, w: 12.7, d: 7.3 },
  /** 中央星辉水镜许愿泉（外径 ≤ 1.66 m，严格保留 1.7 m 巡游净空）。 */
  fountain: { x: 0, y: 0, z: 2.2, outerR: 1.62, waterY: 0.525, waterR: 1.32, astrolabeY: 3.15 },
  /** 主楼正中视差星穹秘门（贴合原 z = -1.50 门洞略前凸）。 */
  portal: { x: 0, y: 0.05, z: -1.42, w: 2.48, h: 3.72 },
  /** 二层哥特彩绘琉璃玫瑰花窗（覆盖原 (0, 6.9, -1.52) 实心半圆）。 */
  roseWindow: { x: 0, y: 6.9, z: -1.39, r: 1.38 },
  /** 中庭悬浮皇家水晶流光主吊灯（位于二层视线黄金仰角，离阳台眼位 > 2.6 m 净空）。 */
  chandelier: { x: 0, y: 8.6, z: 1.65 },
  /** 前门凯旋星冠拱框（覆盖前墙拱门 z = 5.8 迎客侧）。 */
  frontArch: { x: 0, y: 0, z: 6.18, halfSpan: 2.15, h: 5.0 },
  /** 左右 12 级踏光阶梯。 */
  stairs: { leftX: -5.6, rightX: 5.6, zStart: 4.95, zEnd: 0.8, yEnd: 4.2, count: 12 },
  /** 二层观景阳台栏杆。 */
  balcony: { y: 4.2, z: 0.75, halfW: 5.0 },
  /** 五大塔尖皇家烟花发射口。 */
  spires: [
    [0, 21.8, -4.2],
    [-7.6, 16.4, 5.6],
    [7.6, 16.4, 5.6],
    [-7.6, 16.4, -5.8],
    [7.6, 16.4, -5.8],
  ] as readonly (readonly [number, number, number])[],
} as const

/** 城堡外围与中庭视距裁剪上限（米）：超出整组隐藏，确保全园其他机位 0 DC / 0 △。 */
export const CASTLE_VIEW_DIST = {
  desktop: 72,
  mobile: 42,
} as const

/** 双档预算护栏（仅本项目增量，确保全园峰值稳在 95 DC / 280k△ 与 60 DC / 160k△ 以内）。 */
export const CASTLE_BUDGET = {
  desktop: { maxDC: 12, maxTris: 12500 },
  mobile: { maxDC: 10, maxTris: 6800 },
} as const

/** 笑满天梦幻城堡复古皇家色板（克制高雅、杜绝 AI 味紫蓝赛博霓虹，与鹅黄/粉紫/鱼鳞蓝底模和谐融合）。 */
export const CASTLE_PALETTE = {
  navy: 0x1c2b55,
  navyDeep: 0x111a36,
  cream: 0xf7edd5,
  ivory: 0xfff6e3,
  gold: 0xe6b856,
  goldBright: 0xffdf8a,
  brass: 0xcfa14a,
  amber: 0xffc872,
  velvetCrimson: 0x9c2d3e,
  velvetRose: 0xc85574,
  royalBlue: 0x3b74c4,
  skyScale: 0x5db3e6,
  jadeTeal: 0x2b9c8f,
  bronze: 0x5c4632,
  warmStone: 0xefe3c8,
} as const

export type ThemeId = 'champagne' | 'roseAurora' | 'guilinJade'

export interface CastleTheme {
  readonly id: ThemeId
  readonly name: string
  readonly subtitle: string
  readonly primary: Hex
  readonly accent: Hex
  readonly beam: Hex
  readonly water: Hex
  readonly portalDeep: Hex
  readonly fireworkA: Hex
  readonly fireworkB: Hex
  readonly sovereignOnly: boolean
}

/** 三大稀世光影主题：默认「皇家香槟金」开放，另两款由 20 券「城堡之主」随心切换。 */
export const CASTLE_THEMES: readonly CastleTheme[] = [
  {
    id: 'champagne',
    name: '香槟金殿',
    subtitle: '鎏金星辉 · 暖琥珀圣光',
    primary: 0xe6b856,
    accent: 0xffdf8a,
    beam: 0xffd588,
    water: 0x4ca6d8,
    portalDeep: 0x18254c,
    fireworkA: 0xffd878,
    fireworkB: 0xfff3cc,
    sovereignOnly: false,
  },
  {
    id: 'roseAurora',
    name: '蔷薇极光',
    subtitle: '法式玫瑰金 · 晨雾星纱',
    primary: 0xe88ca8,
    accent: 0xffd4b8,
    beam: 0xffb8cc,
    water: 0x7a7ec8,
    portalDeep: 0x2b1d45,
    fireworkA: 0xff9eb8,
    fireworkB: 0xffe4a8,
    sovereignOnly: true,
  },
  {
    id: 'guilinJade',
    name: '漓月翠星',
    subtitle: '桂林月夜 · 翡翠星海',
    primary: 0x38b89f,
    accent: 0xf2cf72,
    beam: 0x8ae8d2,
    water: 0x268f94,
    portalDeep: 0x122a38,
    fireworkA: 0x6ce8cc,
    fireworkB: 0xffe08a,
    sovereignOnly: true,
  },
] as const

export type PassTierId = 'standard' | 'royal' | 'sovereign'

export interface PassTierSpec {
  readonly id: PassTierId
  readonly name: string
  readonly badge: string
  readonly cost: number
  readonly scoreMul: number
  readonly fireworkCount: number
  readonly rewardSss: number
  readonly rewardClear: number
  readonly pitch: string
}

/** 三档入场礼遇（与 createLocalLink 奖券/游戏币钱包真实打通）。 */
export const PASS_TIERS: readonly PassTierSpec[] = [
  {
    id: 'standard',
    name: '星光漫游',
    badge: '免费入场',
    cost: 0,
    scoreMul: 1,
    fireworkCount: 3,
    rewardSss: 3,
    rewardClear: 1,
    pitch: '全套奇观体验 · 星轨共鸣互动',
  },
  {
    id: 'royal',
    name: '皇家星光席',
    badge: '5 券爆款',
    cost: 5,
    scoreMul: 2,
    fireworkCount: 8,
    rewardSss: 9,
    rewardClear: 3,
    pitch: '2× 连击倍率 · SSS 爆返 9 券 · 必出稀有徽章',
  },
  {
    id: 'sovereign',
    name: '城堡之主加冕',
    badge: '20 券盛典',
    cost: 20,
    scoreMul: 3,
    fireworkCount: 18,
    rewardSss: 15,
    rewardClear: 8,
    pitch: '全城 18 发定制皇冠烟花 · 稀世主题 · 典藏编号明信片',
  },
] as const

/** 牌坊魔法立体书 4 个可翻页章节。 */
export interface BookChapter {
  readonly index: number
  readonly name: string
  readonly quote: string
  readonly windowColor: Hex
  readonly tintColor: Hex
}

export const BOOK_CHAPTERS: readonly BookChapter[] = [
  { index: 0, name: '序章 · 晨曦星钟', quote: '金星轻叩尖塔，喷泉醒于晨光。', windowColor: 0x5db3e6, tintColor: 0xffdf8a },
  { index: 1, name: '一章 · 浑天许愿', quote: '投一枚星愿，水镜映出双月同辉。', windowColor: 0xe6b856, tintColor: 0xffc872 },
  { index: 2, name: '二章 · 玫瑰圣光', quote: '彩绘琉璃流转，百道霞光落中庭。', windowColor: 0xe88ca8, tintColor: 0xffb8cc },
  { index: 3, name: '终章 · 皇冠盛典', quote: '五塔齐放星瀑，今夜全城为你抬头。', windowColor: 0xffe49a, tintColor: 0xffe8a0 },
] as const

/** 40 秒四幕沉浸游览结构（与 DURATION = 40 s 精确对齐）。 */
export type ActId = 'courtyard' | 'ascent' | 'balcony' | 'finale'

export interface TourAct {
  readonly id: ActId
  readonly index: number
  readonly name: string
  readonly startS: number
  readonly endS: number
}

export const TOUR_ACTS: readonly TourAct[] = [
  { id: 'courtyard', index: 0, name: '一幕 · 星泉初醒', startS: 0, endS: 10 },
  { id: 'ascent', index: 1, name: '二幕 · 踏光云阶', startS: 10, endS: 18 },
  { id: 'balcony', index: 2, name: '三幕 · 穹顶奏鸣', startS: 18, endS: 29 },
  { id: 'finale', index: 3, name: '四幕 · 皇冠凯旋', startS: 29, endS: 40 },
] as const

/** 游览中 10 枚星轨共鸣音符节点（按 rideT 分布于四幕高光点，按 F 踩拍触发连击与奇观）。 */
export interface StarCue {
  readonly id: number
  readonly timeS: number
  readonly act: ActId
  readonly label: string
  /** 城堡局部坐标：用于 3D 发光星环位置。 */
  readonly pos: readonly [number, number, number]
  readonly climax?: boolean
}

export const STAR_CUES: readonly StarCue[] = [
  { id: 0, timeS: 3.2, act: 'courtyard', label: '泉畔初辉', pos: [-1.4, 2.3, 3.6] },
  { id: 1, timeS: 6.4, act: 'courtyard', label: '星盘微澜', pos: [-2.8, 2.2, 0.8] },
  { id: 2, timeS: 9.2, act: 'courtyard', label: '秘门回响', pos: [-4.0, 2.5, 2.6] },
  { id: 3, timeS: 12.6, act: 'ascent', label: '云阶初音', pos: [-5.1, 3.6, 3.2] },
  { id: 4, timeS: 16.0, act: 'ascent', label: '登楼星铃', pos: [-5.1, 5.5, 1.4] },
  { id: 5, timeS: 19.6, act: 'balcony', label: '左廊星轨', pos: [-2.8, 6.2, 1.2] },
  { id: 6, timeS: 22.8, act: 'balcony', label: '浑天共鸣', pos: [0, 6.6, 1.8], climax: true },
  { id: 7, timeS: 26.2, act: 'balcony', label: '圣光破穹', pos: [2.8, 6.2, 1.2], climax: true },
  { id: 8, timeS: 31.2, act: 'finale', label: '右阶礼赞', pos: [5.1, 4.4, 2.4] },
  { id: 9, timeS: 35.8, act: 'finale', label: '凯旋金雨', pos: [2.0, 2.5, 4.2], climax: true },
] as const

/** 音游判定窗口（秒）。 */
export const CUE_WINDOW = {
  perfectS: 0.42,
  goodS: 0.95,
  aheadS: 2.2,
} as const

/** 12 枚手绘星辰徽章（驱动 300% 跨昼夜、跨主题、多周目留存）。 */
export type EmblemId =
  | 'first_star'
  | 'fountain_wish'
  | 'book_scholar'
  | 'day_radiance'
  | 'night_aurora'
  | 'combo_maestro'
  | 'grade_s'
  | 'grade_sss'
  | 'royal_guest'
  | 'castle_sovereign'
  | 'postcard_artist'
  | 'triple_return'

export interface StarEmblem {
  readonly id: EmblemId
  readonly name: string
  readonly hint: string
  readonly rarity: 'common' | 'rare' | 'legend'
  readonly icon: 'star' | 'fountain' | 'book' | 'sun' | 'moon' | 'harp' | 'wreath' | 'diamond' | 'scepter' | 'crown' | 'frame' | 'hourglass'
}

export const STAR_EMBLEMS: readonly StarEmblem[] = [
  { id: 'first_star', name: '初临星殿', hint: '完成首次梦幻城堡巡游', rarity: 'common', icon: 'star' },
  { id: 'fountain_wish', name: '水镜许愿人', hint: '成功触发星辉水镜许愿泉共鸣', rarity: 'common', icon: 'fountain' },
  { id: 'book_scholar', name: '四章读星者', hint: '翻阅牌坊立体书全部四章', rarity: 'common', icon: 'book' },
  { id: 'day_radiance', name: '晨曦沐光者', hint: '白昼时段沐浴玫瑰窗圣光', rarity: 'common', icon: 'sun' },
  { id: 'night_aurora', name: '子夜观星使', hint: '夜场时段触发塔尖星瀑盛典', rarity: 'rare', icon: 'moon' },
  { id: 'combo_maestro', name: '星轨乐师', hint: '单局达成 6 连击以上演奏', rarity: 'rare', icon: 'harp' },
  { id: 'grade_s', name: '金阶礼赞', hint: '单局评级达到 S 及以上', rarity: 'rare', icon: 'wreath' },
  { id: 'grade_sss', name: '满分星辉', hint: '单局达成全连 SSS 完美评级', rarity: 'legend', icon: 'diamond' },
  { id: 'royal_guest', name: '皇家贵宾', hint: '开启皇家星光席体验', rarity: 'rare', icon: 'scepter' },
  { id: 'castle_sovereign', name: '城堡之主', hint: '举办全城加冕烟花盛典', rarity: 'legend', icon: 'crown' },
  { id: 'postcard_artist', name: '光影藏家', hint: '印制一张梦幻城堡典藏明信片', rarity: 'common', icon: 'frame' },
  { id: 'triple_return', name: '三赴星约', hint: '累计完成 3 次城堡巡游', rarity: 'legend', icon: 'hourglass' },
] as const

/** 图鉴收藏里程碑奖励（3 / 6 / 12 枚分别发放奖券，形成长效回流闭环）。 */
export const EMBLEM_MILESTONES: readonly { readonly count: number; readonly reward: number; readonly title: string }[] = [
  { count: 3, reward: 5, title: '星殿常客' },
  { count: 6, reward: 12, title: '星穹首席乐师' },
  { count: 12, reward: 30, title: '永恒梦幻之主' },
] as const

/** 持久化键（严格独立命名空间，不污染主城或其他项目存储）。 */
export const CASTLE_STORAGE_KEY = 'mld.dreamCastle.v2'
