/**
 * 神马影院（china.shenma）2.0 统一艺术色板与皮肤视觉令牌（L0 纯数据，零 DOM / 仅标量 RGB）。
 *
 * 严格遵循东方影院美学，三部大片视觉反差鲜明（杜绝过曝发黄）：
 * - 《漓江天马行》：千里江山石青石绿 + 宣纸青白雾岚 + 冷玉飞马；
 * - 《赤焰星河录》：黑曜深空暗赭 + 敦煌朱砂赤焰 + 熔金星环；
 * - 《月下漓江梦》：幽深午夜靛蓝 + 清冷银月 + 暖琥珀千盏孔明灯。
 */
import type { ShowId, SkinId } from './catalog.ts'

export interface ShowVisualTheme {
  readonly id: ShowId
  readonly skyTop: number
  readonly skyMid: number
  readonly skyHorizon: number
  readonly mountainFar: number
  readonly mountainMid: number
  readonly mountainNear: number
  readonly waterDeep: number
  readonly waterSpec: number
  readonly cloudLit: number
  readonly cloudShade: number
  readonly accent: number
  readonly accentHot: number
  readonly beamTint: number
  readonly particleTint: number
}

export interface SkinVisualPalette {
  readonly id: SkinId
  /** 主体玉瓷/漆色。 */
  readonly body: number
  /** 暗部阴影倾向（深刻冷暖对比，确保白天强光下立体不惨白）。 */
  readonly shadow: number
  /** 羽翼根部色。 */
  readonly wingBase: number
  /** 羽翼梢部流光色。 */
  readonly wingTip: number
  /** 鬃毛 / 凤尾 / 金蹄点缀色。 */
  readonly mane: number
  /** 菲涅尔边光 / 呼吸辉光色。 */
  readonly rim: number
  /** 圣光轮强度（玉麟清雅淡玉环 0.45 → 九霄全开鎏金双大轮 1.0）。 */
  readonly halo: number
  /** 自发光基线（室外温润不发平，暗厅自动提亮）。 */
  readonly glow: number
}

export const SHOW_THEMES: Readonly<Record<ShowId, ShowVisualTheme>> = {
  lijiang: {
    id: 'lijiang',
    skyTop: 0x0c3c54,
    skyMid: 0x1d7578,
    skyHorizon: 0xd0eee2,
    mountainFar: 0x268282,
    mountainMid: 0x136b5c,
    mountainNear: 0x093438,
    waterDeep: 0x0d4550,
    waterSpec: 0xdbf7ee,
    cloudLit: 0xeefaf4,
    cloudShade: 0x3b8486,
    accent: 0x5ed4b6,
    accentHot: 0xf4fff9,
    beamTint: 0x9ce2d8,
    particleTint: 0xd8f8ee,
  },
  chiyan: {
    id: 'chiyan',
    skyTop: 0x14070d,
    skyMid: 0x4b1216,
    skyHorizon: 0xd45824,
    mountainFar: 0x5c1d18,
    mountainMid: 0x340d10,
    mountainNear: 0x160608,
    waterDeep: 0x21080c,
    waterSpec: 0xffa648,
    cloudLit: 0xf4ae62,
    cloudShade: 0x6e2018,
    accent: 0xe85a24,
    accentHot: 0xffe094,
    beamTint: 0xf29652,
    particleTint: 0xffb852,
  },
  yueye: {
    id: 'yueye',
    skyTop: 0x061022,
    skyMid: 0x102444,
    skyHorizon: 0x2e4e76,
    mountainFar: 0x1a3154,
    mountainMid: 0x0e1d36,
    mountainNear: 0x060d1c,
    waterDeep: 0x071529,
    waterSpec: 0xc8def8,
    cloudLit: 0xaec4e0,
    cloudShade: 0x1d3454,
    accent: 0xeb9b34,
    accentHot: 0xffe4a6,
    beamTint: 0x9ec0e6,
    particleTint: 0xffc668,
  },
}

export const SKIN_PALETTES: Readonly<Record<SkinId, SkinVisualPalette>> = {
  jade: {
    id: 'jade',
    body: 0xcce0d6,
    shadow: 0x3b676e,
    wingBase: 0x9cd2c0,
    wingTip: 0xd4a442,
    mane: 0xc89232,
    rim: 0xe6f8ee,
    halo: 0.45,
    glow: 0.14,
  },
  flame: {
    id: 'flame',
    body: 0xb82e22,
    shadow: 0x4d100e,
    wingBase: 0xd85a26,
    wingTip: 0xffcb56,
    mane: 0xefa834,
    rim: 0xffd274,
    halo: 0.65,
    glow: 0.28,
  },
  verdant: {
    id: 'verdant',
    body: 0x1f6b60,
    shadow: 0x0c2b2e,
    wingBase: 0x429880,
    wingTip: 0xe4bf5c,
    mane: 0xd4a03a,
    rim: 0xaef0d8,
    halo: 0.65,
    glow: 0.24,
  },
  astral: {
    id: 'astral',
    body: 0x182b52,
    shadow: 0x0a1226,
    wingBase: 0x2f4f88,
    wingTip: 0xf2cf78,
    mane: 0xe5b754,
    rim: 0xcfe0ff,
    halo: 0.82,
    glow: 0.34,
  },
  imperial: {
    id: 'imperial',
    body: 0xdca83e,
    shadow: 0x704510,
    wingBase: 0xf2cc6c,
    wingTip: 0xfff0b2,
    mane: 0xffe8a0,
    rim: 0xfff5cc,
    halo: 1.0,
    glow: 0.44,
  },
}

/** 建筑 / 装饰共用中国城传统色。 */
export const HALL_PALETTE = {
  vermilion: 0xa82420,
  vermilionDeep: 0x761816,
  glazeGreen: 0x1f4d3a,
  glazeUnder: 0xd4672e,
  brassGold: 0xd9a53f,
  brassBright: 0xf2ca6b,
  marble: 0xe4ddd0,
  marbleShade: 0xb9b1a2,
  woodDark: 0x5c3920,
  enamelNavy: 0x1c2b55,
  creamPaper: 0xf5ecd6,
  lanternWarm: 0xffca6b,
  jadeAccent: 0x276870,
} as const

export function hexToCss(hex: number): string {
  return `#${(hex & 0xffffff).toString(16).padStart(6, '0')}`
}
