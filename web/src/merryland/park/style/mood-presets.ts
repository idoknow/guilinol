/**
 * 笑满天营业氛围预设（纯数据 + 纯函数，从 festival-mood.ts 拆出）：北京时间各时段的光照 / 天穹 / 雾 / 水面 / 灯光参数，
 * 白天日轨、时段间连续过渡与 preset 平滑混合。festival-mood.ts 只负责把结果写进场景。
 *
 * 2026-12-09 夸张版（老板验收：早上蓝天白云、中午大太阳、晚霞落日红、蓝调更惊艳、烟花时段压黑）：
 * - 早上：深钴蓝天顶 + 饱和天蓝地平线 + 成团积云（云厚 ×1.35、卷云压到 0.06），逆光处 Mie 泛白减半；
 * - 中午：日轮 2.6° + 三层日冕，阳光更亮、环境光收一点让阴影清楚，全场饱和度 / 对比上调；
 * - 黄昏：天穹太阳与受光方向解耦——天上的太阳贴地平线 2°（落日压在灵湖上），受光仍 17° 保证人物和地面不发黑；
 *   地平线橙红 → 中天紫粉 → 天顶深蓝，云底烧红，场景整体染暖；
 * - 蓝调：天穹太阳沉到地平线下 3°，地平线余晖珊瑚橙 → 蓝宝石天顶，星点加倍，灯光与洗墙加强；
 * - 烟花：天顶近黑、地平线深靛、雾与环境光压暗，烟花闪光由 fireworks-show.ts 叠加染屏。
 */
import * as THREE from 'three'
import {PARK_DUSK_MIN, PARK_EVENING_MIN, type ParkPhase} from './park-clock.ts'

export type FestivalMoodId = 'off' | 'golden' | 'bluehour' | 'vintage'

export interface MoodPreset {
  readonly night: number
  /** 受光方向（太阳 / 月光 DirectionalLight 与阴影）。 */
  readonly sunDir: readonly [number, number, number]
  /** 天穹与雾里看到的太阳方向（atmo.uSun）：黄昏 / 蓝调把它压到地平线附近，受光方向不跟着掉，人物不发黑。 */
  readonly skySunDir: readonly [number, number, number]
  readonly sunColor: number
  readonly sunPower: number
  readonly hemiSky: number
  readonly hemiGround: number
  readonly hemiPower: number
  readonly skyZenith: number
  readonly skyHorizon: number
  readonly skyGlow: number
  readonly cloudLit: number
  readonly cloudShade: number
  readonly sunUp: number
  readonly cloudCover: number
  /** 园区专属天穹分层（覆盖主城 sky-overhaul 的 uSkyMood）：[twilight, dawn, blueHour, mist]。 */
  readonly skyMood: readonly [number, number, number, number]
  /** 高空卷云量 0..1（uSkyCloud.z）。 */
  readonly cirrus: number
  readonly skyNight: number
  /** 雾色（显示空间 sRGB hex，与主城 time.ts 同口径：雾在色彩编码之后混合）。 */
  readonly hazeNear: number
  readonly hazeFar: number
  readonly hazeHorizon: number
  readonly fogDist: number
  /** 谷底高度雾增益（uFog.y）：主城阴 / 雾天会推到 3.7+，园内按时段自定。 */
  readonly fogBoost: number
  readonly gradeSat: number
  readonly gradeContrast: number
  readonly waterSky: number
  readonly waterShallow: number
  readonly waterDeep: number
  readonly waterGlint: number
  readonly waterLampGlow: number
  readonly waterFireworkRefl: number
  readonly bulbBoost: number
  readonly beamStrength: number
  readonly lanternStrength: number
  readonly fireworksStrength: number
  readonly fountainTint: readonly [number, number]
  readonly bubblesOn: boolean
  /** 建筑洗墙暖光 [r, g, b, strength] */
  readonly archWash: readonly [number, number, number, number]
  /** 2005 胶片分色 [amber, teal, lift, strength] */
  readonly filmGrade: readonly [number, number, number, number]
  /** M5 灵湖水面薄雾强度 0..1 */
  readonly mistStrength: number
  /** 路灯暖金萤火微粒强度 0..1 */
  readonly fireflyStrength: number
  /** 天穹大日轮增益（sky-patch uMldSun.x，0 = 只有主城原生小日轮）。 */
  readonly sunDisc: number
  /** 天穹日冕 / 光晕增益（uMldSun.y）。 */
  readonly sunCorona: number
  /** 天空（云之下的天色）饱和度倍率，1 = 原样（uMldGrade.x）。 */
  readonly skySat: number
  /** 朝太阳方向 Mie 泛白倍率，1 = 原样（uMldSun.w）。 */
  readonly mieScale: number
  /** 体积云厚度倍率（uDayCloudFx.w），1 = 原样。 */
  readonly cloudThick: number
  /** 星空 / 银河增益（uLunarParams.w，主城默认 0.45）。 */
  readonly starBoost: number
  /** 白天「动漫蓝」接管权重（uMldGrade.z/w）：天色按 skyHorizon→skyZenith 重画渐变、云底提亮成淡蓝白；0 = 物理散射原样。 */
  readonly skyAnime: number
  /** 大日轮 / 日冕偏金黄（uMldGrade.y），0 = 原生白暖色。 */
  readonly sunWarm: number
  /** 正午太阳眩光强度（sun-glare.ts：日核 + 光芒 + 镜头暖眩光），0 = 关、不占 draw call。 */
  readonly sunGlare: number
}

export type MutableMoodPreset = {
  -readonly [K in keyof MoodPreset]: K extends 'sunDir' | 'skySunDir'
    ? [number, number, number]
    : K extends 'fountainTint'
      ? [number, number]
      : K extends 'archWash' | 'filmGrade' | 'skyMood'
        ? [number, number, number, number]
        : MoodPreset[K]
}

/** 月光 / 天穹月亮方向（灵湖西北上空，亲水观景位正前方）。 */
export const NIGHT_MOON_DIR = [-0.46, 0.36, -0.81] as const

/**
 * 夜场基底（clearing / closed 共用骨架，sunUp = 0 压净太阳盘）：深海军蓝夜空 + 星点 / 月亮，
 * 冷白月光作弱主光（与天穹月亮同向），暖琥珀地面反光托住人脸，建筑暖金洗墙；不走紫粉霓虹。
 */
const NIGHT_BASE = {
  night: 0.9,
  sunDir: NIGHT_MOON_DIR,
  skySunDir: NIGHT_MOON_DIR,
  sunColor: 0xb8c8ee,
  sunPower: 0.55,
  hemiSky: 0x5268a6,
  hemiGround: 0xd49c64,
  hemiPower: 1.05,
  skyZenith: 0x0c2264,
  skyHorizon: 0x2c4a86,
  skyGlow: 0xffb27a,
  cloudLit: 0x34466e,
  cloudShade: 0x121a34,
  sunUp: 0.0,
  cloudCover: 0.12,
  skyMood: [0, 0, 0.24, 0] as const,
  cirrus: 0.14,
  skyNight: 0.92,
  hazeNear: 0x1e2a4e,
  hazeFar: 0x243460,
  hazeHorizon: 0x34467a,
  fogDist: 1100,
  fogBoost: 0.35,
  gradeSat: 1.06,
  gradeContrast: 1.03,
  waterSky: 0x3c5494,
  waterShallow: 0x1c3660,
  waterDeep: 0x0a1838,
  waterGlint: 0.22,
  waterLampGlow: 2.0,
  waterFireworkRefl: 0.6,
  bulbBoost: 1.3,
  beamStrength: 1.0,
  lanternStrength: 1.3,
  fireworksStrength: 0.0,
  fountainTint: [0xffd2e2, 0xffe2a8] as const,
  bubblesOn: true,
  archWash: [1.0, 0.78, 0.44, 0.56] as const,
  filmGrade: [0, 0, 0, 0] as const,
  mistStrength: 0.6,
  fireflyStrength: 0.6,
  sunDisc: 0,
  sunCorona: 0,
  skySat: 1,
  mieScale: 1,
  cloudThick: 1,
  starBoost: 0.55,
  skyAnime: 0,
  sunWarm: 0,
  sunGlare: 0,
}

const DAY: MoodPreset = {
  night: 0.0,
  sunDir: [-0.3, 0.72, -0.62],
  skySunDir: [-0.3, 0.72, -0.62],
  sunColor: 0xfff3e0,
  sunPower: 2.5,
  hemiSky: 0xc4dcff,
  hemiGround: 0xe8d0a6,
  hemiPower: 1.22,
  skyZenith: 0x1658e6,
  skyHorizon: 0xb2e4ff,
  skyGlow: 0xfff6dc,
  cloudLit: 0xffffff,
  cloudShade: 0xc6d6ea,
  sunUp: 1.0,
  cloudCover: 0.44,
  skyMood: [0, 0, 0, 0],
  cirrus: 0.06,
  skyNight: 0.0,
  hazeNear: 0xcfe4f6,
  hazeFar: 0x9cc8ee,
  hazeHorizon: 0xb2d6f4,
  fogDist: 2300,
  fogBoost: 0.16,
  gradeSat: 1.16,
  gradeContrast: 1.07,
  waterSky: 0x86c6f0,
  waterShallow: 0x2cb2a6,
  waterDeep: 0x0f5f80,
  waterGlint: 1.5,
  waterLampGlow: 0.2,
  waterFireworkRefl: 0.0,
  bulbBoost: 0.4,
  beamStrength: 0.0,
  lanternStrength: 0.0,
  fireworksStrength: 0.0,
  fountainTint: [0xf4fbff, 0xcfe8f2],
  bubblesOn: true,
  archWash: [1.0, 0.9, 0.7, 0.0],
  filmGrade: [0, 0, 0, 0],
  mistStrength: 0.0,
  fireflyStrength: 0.0,
  sunDisc: 1.4,
  sunCorona: 0.45,
  skySat: 1.28,
  mieScale: 0.16,
  cloudThick: 1.35,
  starBoost: 0.45,
  skyAnime: 1,
  sunWarm: 0,
  sunGlare: 0,
}

/** 北京时间各时段 preset（营业闭环）。 */
export const PHASE_PRESETS: Readonly<Record<ParkPhase, MoodPreset>> = {
  // 晴朗夸张蓝天：深钴蓝天顶 + 成团白积云 + 大日轮；日轨与午间加码见 dayPresetAtMinute
  day: DAY,
  // 落日夕阳红：天上的太阳贴地平线（skySunDir 2°），受光 17° 斜阳；地平线橙红 → 紫粉 → 深蓝天顶，云底烧红
  dusk: {
    night: 0.3,
    sunDir: [-0.66, 0.3, -0.69],
    skySunDir: [-0.36, 0.11, -0.93], // 亲水观景位（朝 -z）画面中左、刚压在远山树线上的红日
    sunColor: 0xff8040,
    sunPower: 2.45,
    hemiSky: 0xe0946c,
    hemiGround: 0xffac6a,
    hemiPower: 1.22,
    skyZenith: 0x24346e,
    skyHorizon: 0xff5a1c,
    skyGlow: 0xff7a30,
    cloudLit: 0xff9848,
    cloudShade: 0x6a2848,
    sunUp: 1.0,
    cloudCover: 0.46,
    skyMood: [0.95, 0, 0, 0],
    cirrus: 0.34,
    skyNight: 0.1,
    hazeNear: 0xf0a070,
    hazeFar: 0xc87a7c,
    hazeHorizon: 0xff7a40,
    fogDist: 1500,
    fogBoost: 0.3,
    gradeSat: 1.2,
    gradeContrast: 1.06,
    waterSky: 0xff8a4a,
    waterShallow: 0x4a6a7a,
    waterDeep: 0x2a2a4a,
    waterGlint: 1.6,
    waterLampGlow: 1.0,
    waterFireworkRefl: 0.15,
    bulbBoost: 1.05,
    beamStrength: 0.12,
    lanternStrength: 0.35,
    fireworksStrength: 0.0,
    fountainTint: [0xfff2dc, 0xffc090],
    bubblesOn: true,
    archWash: [1.0, 0.6, 0.34, 0.34],
    filmGrade: [0, 0, 0, 0],
    mistStrength: 0.3,
    fireflyStrength: 0.3,
    sunDisc: 2.2,
    sunCorona: 1.4,
    skySat: 1.18,
    mieScale: 0.9,
    cloudThick: 1.2,
    starBoost: 0.45,
    skyAnime: 0,
    sunWarm: 0,
    sunGlare: 0,
  },
  // 蓝调：太阳沉到灵湖地平线下，珊瑚橙余晖托着蓝宝石天顶，星点 / 月亮 / 粉边卷云，灯与洗墙加强
  evening: {
    ...NIGHT_BASE,
    skySunDir: [-0.7, -0.05, -0.71],
    hemiSky: 0x4a66c0,
    hemiGround: 0xe0a070,
    sunColor: 0xa8bcf0,
    sunPower: 0.5,
    skyZenith: 0x08206e,
    skyHorizon: 0xffa070,
    cloudLit: 0xc08aa0,
    cloudShade: 0x1a2450,
    cloudCover: 0.22,
    skyMood: [0, 0, 0.78, 0],
    cirrus: 0.26,
    skyNight: 0.72,
    hazeNear: 0x28386e,
    hazeFar: 0x30488a,
    hazeHorizon: 0x5a6a9e,
    fogDist: 1300,
    gradeSat: 1.14,
    gradeContrast: 1.05,
    waterSky: 0x4a66b0,
    waterGlint: 0.35,
    waterLampGlow: 2.4,
    bulbBoost: 1.75,
    lanternStrength: 1.6,
    archWash: [1.0, 0.76, 0.42, 0.7],
    mistStrength: 0.55,
    fireflyStrength: 0.7,
    skySat: 1.2,
    cloudThick: 0.9,
    starBoost: 1.15,
    skyAnime: 0,
    sunWarm: 0,
    sunGlare: 0,
  },
  // 每晚 20:00–22:00 灵湖烟花：天顶近黑、地平线深靛、雾与环境光压暗，烟花闪光整屏染色（fireworks-show.ts）
  fireworks: {
    ...NIGHT_BASE,
    hemiSky: 0x2c3a66,
    hemiGround: 0xa87850,
    hemiPower: 0.8,
    sunColor: 0x8ea4d8,
    sunPower: 0.32,
    skyZenith: 0x02040c,
    skyHorizon: 0x0c1328,
    cloudLit: 0x1a2238,
    cloudShade: 0x04060c,
    cloudCover: 0.1,
    cirrus: 0.05,
    skyMood: [0, 0, 0.1, 0],
    skyNight: 1.0,
    hazeNear: 0x0a1026,
    hazeFar: 0x0c1430,
    hazeHorizon: 0x141c3a,
    fogDist: 1200,
    fogBoost: 0.3,
    gradeSat: 1.12,
    gradeContrast: 1.08,
    waterSky: 0x141e40,
    waterShallow: 0x0c1a34,
    waterDeep: 0x040a1a,
    waterGlint: 0.15,
    waterLampGlow: 1.5,
    waterFireworkRefl: 1.6,
    bulbBoost: 1.35,
    beamStrength: 0.35,
    lanternStrength: 1.1,
    fireworksStrength: 1.0,
    archWash: [1.0, 0.74, 0.42, 0.4],
    mistStrength: 0.45,
    fireflyStrength: 0.4,
    starBoost: 0.5,
    skyAnime: 0,
    sunWarm: 0,
    sunGlare: 0,
  },
  // 22:00–22:30 烟花结束、清场：灯还亮着，光束收柔
  clearing: {
    ...NIGHT_BASE,
    beamStrength: 0.55,
    lanternStrength: 0.9,
    bulbBoost: 1.1,
    mistStrength: 0.5,
    fireflyStrength: 0.5,
  },
  // 22:30 后闭园：灯光收暗，静园（仍保留月光与暖地光，人脸路面可辨）
  closed: {
    ...NIGHT_BASE,
    night: 0.96,
    sunPower: 0.42,
    hemiPower: 0.8,
    skyNight: 1.0,
    skyMood: [0, 0, 0.12, 0],
    waterLampGlow: 0.9,
    waterFireworkRefl: 0.0,
    bulbBoost: 0.5,
    beamStrength: 0.0,
    lanternStrength: 0.25,
    archWash: [1.0, 0.78, 0.44, 0.25],
    mistStrength: 0.4,
    fireflyStrength: 0.2,
  },
}

export const PRESETS: Readonly<Record<Exclude<FestivalMoodId, 'off'>, MoodPreset>> = {
  // 黄金梦境（调试滤镜）：暖金斜阳但克制光照，建筑只镶轻金边
  golden: {
    ...PHASE_PRESETS.dusk,
    night: 0.4,
    sunDir: [-0.68, 0.32, -0.66],
    skySunDir: [-0.68, 0.32, -0.66],
    sunPower: 1.62,
    hemiPower: 0.9,
    skyZenith: 0x1c66d4,
    skyHorizon: 0xffc796,
    cloudLit: 0xffdcae,
    cloudShade: 0xc89c88,
    skyMood: [0.45, 0, 0, 0],
    gradeSat: 1.06,
    gradeContrast: 1.03,
    waterGlint: 1.3,
    waterLampGlow: 1.2,
    bulbBoost: 1.0,
    beamStrength: 0.15,
    lanternStrength: 0.35,
    archWash: [1.0, 0.8, 0.5, 0.24],
    mistStrength: 0.35,
    fireflyStrength: 0.4,
    sunDisc: 0,
    sunCorona: 0,
    skySat: 1,
    mieScale: 1,
    cloudThick: 1,
  },
  // 蓝调烟花嘉年华（调试 / 10s 预览同款）
  bluehour: PHASE_PRESETS.fireworks,
  // 2005 胶片笑满天（广西童年秋游回忆杀：暖琥珀高光 + 复古胶片青阴影 + 抬黑位 + 柔和光学暗角）
  vintage: {
    night: 0.22,
    sunDir: [-0.62, 0.38, -0.68],
    skySunDir: [-0.62, 0.38, -0.68],
    sunColor: 0xffdfa0,
    sunPower: 1.6,
    hemiSky: 0x88cbd6,
    hemiGround: 0xdca26c,
    hemiPower: 0.9,
    skyZenith: 0x186c9a,
    skyHorizon: 0xf4cfa0,
    skyGlow: 0xffecbc,
    cloudLit: 0xfff2d6,
    cloudShade: 0x94aeb6,
    sunUp: 0.95,
    cloudCover: 0.5,
    skyMood: [0.2, 0.25, 0, 0],
    cirrus: 0.4,
    skyNight: 0.0,
    hazeNear: 0xf0d4aa,
    hazeFar: 0xaac4ca,
    hazeHorizon: 0xf4d29a,
    fogDist: 1200,
    fogBoost: 0.45,
    gradeSat: 1.06,
    gradeContrast: 1.03,
    waterSky: 0xedd09c,
    waterShallow: 0x42948e,
    waterDeep: 0x1a4e58,
    waterGlint: 1.25,
    waterLampGlow: 0.45,
    waterFireworkRefl: 0.0,
    bulbBoost: 0.72,
    beamStrength: 0.0,
    lanternStrength: 0.0,
    fireworksStrength: 0.0,
    fountainTint: [0xfff6de, 0xcce8de],
    bubblesOn: false,
    archWash: [1.0, 0.84, 0.58, 0.2],
    filmGrade: [0.26, 0.19, 0.032, 1.0],
    mistStrength: 0.0,
    fireflyStrength: 0.0,
    sunDisc: 0,
    sunCorona: 0,
    skySat: 1,
    mieScale: 1,
    cloudThick: 1,
    starBoost: 0.45,
    skyAnime: 0,
    sunWarm: 0,
    sunGlare: 0,
  },
}

// ── preset 平滑混合（时段切换 / 预览进出都是柔和过渡，不硬切） ──────────────

export const clonePreset = (p: MoodPreset): MutableMoodPreset => ({
  ...p,
  sunDir: [...p.sunDir],
  skySunDir: [...p.skySunDir],
  fountainTint: [...p.fountainTint],
  archWash: [...p.archWash],
  filmGrade: [...p.filmGrade],
  skyMood: [...p.skyMood],
})

const BLEND_NUM = [
  'night',
  'sunPower',
  'hemiPower',
  'sunUp',
  'cloudCover',
  'cirrus',
  'skyNight',
  'fogDist',
  'fogBoost',
  'gradeSat',
  'gradeContrast',
  'waterGlint',
  'waterLampGlow',
  'waterFireworkRefl',
  'bulbBoost',
  'beamStrength',
  'lanternStrength',
  'fireworksStrength',
  'mistStrength',
  'fireflyStrength',
  'sunDisc',
  'sunCorona',
  'skySat',
  'mieScale',
  'cloudThick',
  'starBoost',
  'skyAnime',
  'sunWarm',
  'sunGlare',
] as const
const BLEND_HEX = [
  'sunColor',
  'hemiSky',
  'hemiGround',
  'skyZenith',
  'skyHorizon',
  'skyGlow',
  'cloudLit',
  'cloudShade',
  'hazeNear',
  'hazeFar',
  'hazeHorizon',
  'waterSky',
  'waterShallow',
  'waterDeep',
] as const
const blendA = new THREE.Color()
const blendB = new THREE.Color()
const lerpHex = (a: number, b: number, k: number) => blendA.setHex(a).lerp(blendB.setHex(b), k).getHex()

/** 逐字段拷进可变 preset（时段过渡的复用缓冲，零分配）。 */
export function copyPreset(out: MutableMoodPreset, p: MoodPreset): MutableMoodPreset {
  for (const key of BLEND_NUM) out[key] = p[key]
  for (const key of BLEND_HEX) out[key] = p[key]
  for (let i = 0; i < 3; i++) {
    out.sunDir[i] = p.sunDir[i]
    out.skySunDir[i] = p.skySunDir[i]
  }
  out.fountainTint[0] = p.fountainTint[0]
  out.fountainTint[1] = p.fountainTint[1]
  for (let i = 0; i < 4; i++) {
    out.archWash[i] = p.archWash[i]
    out.filmGrade[i] = p.filmGrade[i]
    out.skyMood[i] = p.skyMood[i]
  }
  out.bubblesOn = p.bubblesOn
  return out
}

export function blendPreset(cur: MutableMoodPreset, tgt: MoodPreset, k: number): void {
  for (const key of BLEND_NUM) cur[key] += (tgt[key] - cur[key]) * k
  for (const key of BLEND_HEX) cur[key] = lerpHex(cur[key], tgt[key], k)
  for (let i = 0; i < 3; i++) {
    cur.sunDir[i] += (tgt.sunDir[i] - cur.sunDir[i]) * k
    cur.skySunDir[i] += (tgt.skySunDir[i] - cur.skySunDir[i]) * k
  }
  for (let i = 0; i < 2; i++) cur.fountainTint[i] = lerpHex(cur.fountainTint[i], tgt.fountainTint[i], k)
  for (let i = 0; i < 4; i++) {
    cur.archWash[i] += (tgt.archWash[i] - cur.archWash[i]) * k
    cur.filmGrade[i] += (tgt.filmGrade[i] - cur.filmGrade[i]) * k
    cur.skyMood[i] += (tgt.skyMood[i] - cur.skyMood[i]) * k
  }
  if (k > 0.5) cur.bubblesOn = tgt.bubblesOn
}

// ── 白天日轨与时段连续过渡（纯函数，单测直接调） ────────────────────────────

const DEG = Math.PI / 180
const smooth01 = (x: number) => {
  const u = Math.min(1, Math.max(0, x))
  return u * u * (3 - 2 * u)
}

/**
 * 白天日轨：06:00–17:00 太阳由北偏东 5° 转到北偏西 50°（17:00 与黄昏 preset 同方位，不再跨天空跳变），
 * 高度角 28° → 正午 52° → 28°；14:00 后渐暖，08:12 前带晨光。
 * 午间加码 noon（12:30 峰值，±2 h 高斯）：日轮 / 日冕 / 阳光更猛、环境光收一点让阴影更清楚、云散开露出太阳；
 * 上午积云更多更成团（早上蓝天白云）。
 */
export function dayPresetAtMinute(min: number, out: MutableMoodPreset): MutableMoodPreset {
  copyPreset(out, DAY)
  const t = Math.min(1, Math.max(0, (min - 360) / (PARK_DUSK_MIN - 360)))
  const psi = (-5 - 45 * t) * DEG
  const elev = (28 + 24 * Math.sin(t * Math.PI)) * DEG
  out.sunDir[0] = Math.sin(psi) * Math.cos(elev)
  out.sunDir[1] = Math.sin(elev)
  out.sunDir[2] = -Math.cos(psi) * Math.cos(elev)
  const warm = smooth01((t - 0.72) / 0.28) // 14:00 后渐入暖金
  const dawn = 1 - smooth01(t / 0.2) // 06:00–08:12 晨光
  const noon = Math.exp(-(((min - 750) / 120) ** 2))
  const noonC = Math.exp(-(((min - 760) / 75) ** 2)) // 正午色调窄峰：10:30 几乎为 0
  if (warm > 0) {
    out.sunColor = lerpHex(out.sunColor, 0xffd9a4, warm * 0.7)
    out.skyHorizon = lerpHex(out.skyHorizon, 0xffcfa0, warm * 0.55)
    out.hemiGround = lerpHex(out.hemiGround, 0xecbf8c, warm * 0.6)
    out.archWash[3] = warm * 0.12
    out.archWash[1] = 0.86
    out.archWash[2] = 0.62
    out.skyMood[0] = warm * 0.18
  }
  if (dawn > 0) {
    out.sunColor = lerpHex(out.sunColor, 0xffd2a6, dawn * 0.8)
    out.hazeNear = lerpHex(out.hazeNear, 0xf2e2d2, dawn * 0.6)
    out.skyMood[1] = dawn * 0.7
    out.sunPower -= dawn * 0.35
    out.fogBoost += dawn * 0.5
  }
  out.sunPower += Math.sin(t * Math.PI) * 0.1 + noon * 0.4
  out.sunColor = lerpHex(out.sunColor, 0xfffaf0, noon * 0.6)
  out.hemiPower -= noon * 0.12
  out.sunDisc += noon * 1.3
  out.sunCorona += noonC * 1.2
  out.mieScale += noonC * 0.1
  out.cloudCover -= noon * 0.14
  out.gradeContrast += noon * 0.03
  out.waterGlint += noon * 0.5
  // 早上：冷冽动漫蓝 + 亮白云（skyAnime 满）。正午：大太阳——白金日核 + 光芒眩光（sun-glare）、
  // 受光更强更暖、天光（hemi）压低偏冷 → 亮面金黄晃眼、背光面偏蓝，靠明暗反差出「太阳光」而不是糊一层黄滤镜
  out.sunColor = lerpHex(out.sunColor, 0xffe2a0, noonC * 0.8)
  out.sunPower += noonC * 0.75
  out.hemiPower -= noonC * 0.22
  out.hemiSky = lerpHex(out.hemiSky, 0x8cb4ff, noonC * 0.5)
  out.hemiGround = lerpHex(out.hemiGround, 0xf0d29a, noonC * 0.4)
  out.skyHorizon = lerpHex(out.skyHorizon, 0xfaeec4, noonC * 0.5)
  out.sunWarm = noonC * 0.55
  out.sunGlare = noonC
  out.skyAnime = Math.max(0, 1 - noonC * 0.3 - warm * 0.7)
  out.gradeContrast += noonC * 0.05
  out.filmGrade[0] = noonC * 0.1
  out.filmGrade[1] = (1 - warm) * 0.08 + noonC * 0.04
  out.filmGrade[3] = 1
  // 天穹日轮仰角封顶 27°、正午压到 23°（常规第三人称视角画面上部即见大太阳 + 湖面一路碎金），方位与受光一致
  const skyElev = Math.min(elev, (27 - noonC * 4) * DEG)
  out.skySunDir[0] = Math.sin(psi) * Math.cos(skyElev)
  out.skySunDir[1] = Math.sin(skyElev)
  out.skySunDir[2] = -Math.cos(psi) * Math.cos(skyElev)
  return out
}

/** 北京时间分钟 → 连续过渡的目标 preset：16:30–17:30 日 → 黄昏，18:00–19:00 黄昏 → 蓝调。 */
export function realtimePresetAt(min: number, phase: ParkPhase, scratch: MutableMoodPreset): MoodPreset {
  const duskIn = PARK_DUSK_MIN - 30
  if (phase === 'day' && min < duskIn) return dayPresetAtMinute(min, scratch)
  if (min >= duskIn && min < PARK_DUSK_MIN + 30) {
    dayPresetAtMinute(Math.min(min, PARK_DUSK_MIN), scratch)
    blendPreset(scratch, PHASE_PRESETS.dusk, smooth01((min - duskIn) / 60))
    return scratch
  }
  if (phase === 'dusk' && min >= PARK_EVENING_MIN - 60) {
    copyPreset(scratch, PHASE_PRESETS.dusk)
    blendPreset(scratch, PHASE_PRESETS.evening, smooth01((min - (PARK_EVENING_MIN - 60)) / 60))
    return scratch
  }
  return PHASE_PRESETS[phase]
}
