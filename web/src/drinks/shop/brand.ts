/**
 * IDOK-314 品牌单点源（Single Brand Source）。
 *
 * 王城旗舰店原创门头「蜜雪林城」所需的全部品牌字样、品牌色与 3D 吉祥物造型参数只允许出现在本文件；
 * 门头、吉祥物均为原创设计，不使用任何真实连锁品牌的店名、字标或吉祥物形象；
 * `materials.ts` / `mesh.ts` / `anchors.ts` / `blueprint.ts` / `index.ts` 一律经此模块引用，
 * 由 `shop.test.mjs` 静态扫描守护（其余 shop 源文件出现品牌字样即失败）。
 *
 * 如需切回原创门头（或换租户），只需在 `buildDrinksShopMesh({ brand })` 传入覆盖或改动本文件。
 */

export interface DrinksShopBrandColors {
  /** 门头 / 柱身 / 披风主红（日间高饱和，不发灰）。 */
  readonly red: string
  /** 三级夜景沉稳深红背板（夜间不过曝成粉白）。 */
  readonly deepRed: string
  /** 正红细铝框幕墙型材色。 */
  readonly frameRed: string
  readonly white: string
  readonly cream: string
  readonly gold: string
}

export interface DrinksShopMascotSpec {
  /** 吉祥物中英文名（仅供标牌/调试，不参与几何）。 */
  readonly nameZh: string
  readonly nameEn: string
  /** 室内东窗站姿立像冠顶高度（m，含薄圆盘底座）。 */
  readonly statueCrownTopM: number
  /** 桂花冠正视可见尖数（5）；整圈齿数 = crownPoints + 2（7 齿 U 谷波浪金冠，前中最高、两侧逐级降低）。 */
  readonly crownPoints: number
  /** 西北转角雨棚顶 3D 半身吉祥物雕塑招牌（夜间仅靠自发光分档 + 雕塑定向明暗，零灯光）。 */
  readonly heroSign: {
    /** 头部最大宽度（m；宽包子头 W:H ≈ 1.15:1；半身肩腹宽 ≈ 1.13 × 头宽）。 */
    readonly headWidthM: number
    /** 雕塑 / 披风夜间暖柔白自发光色。 */
    readonly headGlow: string
    /** 转角红裙台 / 红背板漆色（较披风正红压沉一档的品牌深红，正面 45° 拉开披风层次）。 */
    readonly backboard: string
    /** 转角红裙台 / 红背板沉稳红自发光色。 */
    readonly backboardGlow: string
    /** 白色 LED 描边与 3D 雪花自发光色。 */
    readonly ringGlow: string
  }
  readonly colors: {
    /** 雪白玻璃钢主体（微冷白，日间高光漆面）。 */
    readonly body: string
    /** 2D 徽标浅底上的极淡冷灰轮廓（深底不描）。 */
    readonly outline: string
    /** 墨色圆豆眼（无眼白 / 无描边 / 无瞳孔）与同色笑弧。 */
    readonly eye: string
    /** 圆钝头胡萝卜鼻。 */
    readonly nose: string
    /** 两颊粉色圆腮红。 */
    readonly cheek: string
    /** 桂花金 7 齿波浪冠。 */
    readonly crown: string
    /** 冠齿顶橙色桂花珠。 */
    readonly crownGem: string
    readonly cape: string
    readonly waffle: string
    readonly waffleDark: string
    readonly softServe: string
    readonly pedestal: string
    readonly pedestalBand: string
  }
}

/** 西立面发光海报灯箱文案（画面主体由 `art` 选择：柠檬杯 / 吉祥物甜筒）。 */
export interface DrinksShopPosterSpec {
  readonly id: 'poster_lemon' | 'poster_icecream'
  readonly art: 'lemon_cup' | 'mascot_cone'
  readonly title: string
  readonly price: string
  readonly sub: string
  /** 底部品牌口号条（空串 = 不绘制）。 */
  readonly footer: string
}

export interface DrinksShopBrand {
  readonly id: string
  /** 对外展示名（[F] 交互提示 / 调试面板），与门头主字标 1:1 一致。 */
  readonly displayName: string
  /** 门头主字标（中文）。 */
  readonly nameZh: string
  /** 门头英文字标。 */
  readonly nameEn: string
  /** 英文副标。 */
  readonly tagline: string
  /** 门店标题（北立面左下角小字）。 */
  readonly storeTitle: string
  /** 吊楣点餐 / 取餐发光字。 */
  readonly orderLabel: string
  readonly pickupLabel: string
  /** 叫号屏标题。 */
  readonly callScreenTitle: string
  /** 西立面（正阳步行街）南段两块发光海报灯箱，自南向北：[z=-3.24, z=-1.52]。 */
  readonly westPosters: readonly DrinksShopPosterSpec[]
  readonly colors: DrinksShopBrandColors
  readonly mascot: DrinksShopMascotSpec
}

export type DrinksShopBrandOverride = Partial<Omit<DrinksShopBrand, 'colors' | 'mascot'>> & {
  readonly colors?: Partial<DrinksShopBrandColors>
  readonly mascot?: Partial<Omit<DrinksShopMascotSpec, 'colors'>> & {
    readonly colors?: Partial<DrinksShopMascotSpec['colors']>
  }
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value)
    for (const key of Object.keys(value as object)) deepFreeze((value as Record<string, unknown>)[key])
  }
  return value
}

/** 王城·商厦 NW 转角旗舰店（解放东路 × 正阳步行街）1:1 实景门头品牌要素。 */
export const DRINKS_SHOP_BRAND: DrinksShopBrand = deepFreeze<DrinksShopBrand>({
  id: 'wangcheng_flagship',
  displayName: '蜜雪林城',
  nameZh: '蜜雪林城',
  nameEn: 'LINCHENG',
  tagline: 'ICE CREAM & TEA',
  storeTitle: '桂林旗舰店',
  orderLabel: '点餐 · ORDER',
  pickupLabel: '取餐 · PICKUP',
  callScreenTitle: '叫号取餐',
  westPosters: [
    { id: 'poster_lemon', art: 'lemon_cup', title: '冰鲜柠檬水', price: '¥4', sub: '真鲜果现捣', footer: '' },
    { id: 'poster_icecream', art: 'mascot_cone', title: '新鲜冰淇淋', price: '¥2', sub: '桂林现打', footer: '蜜雪林城甜蜜蜜' },
  ],
  colors: {
    red: '#e60f1e',
    deepRed: '#8c0812',
    frameRed: '#d2101c',
    white: '#ffffff',
    cream: '#fff6ea',
    gold: '#f2c14e',
  },
  mascot: {
    nameZh: '桂冠雪宝',
    nameEn: 'Osmanthus Snowbud',
    statueCrownTopM: 2.12,
    crownPoints: 5,
    // 原创「桂冠雪宝」：宽包子白头 + 桂花金 7 齿冠（橙桂花珠）+ 墨色圆豆眼 + 橙胡萝卜鼻 + 墨色笑弧 + 粉腮红 + 漓江青披风
    // 头宽 1.84m 配宽厚半身；背板沉为 #b80c18 深红，与青绿披风拉开冷暖层次
    heroSign: {
      headWidthM: 1.84,
      headGlow: '#fff1e2',
      backboard: '#b80c18',
      backboardGlow: '#860912',
      ringGlow: '#ffffff',
    },
    colors: {
      body: '#f9fbfe',
      outline: '#c9d3e4',
      eye: '#272d36',
      nose: '#ff8814',
      cheek: '#ff8fa6',
      crown: '#f6c33e',
      crownGem: '#ff9a1f',
      cape: '#17917a',
      waffle: '#e3a24a',
      waffleDark: '#b06a24',
      softServe: '#fff9f0',
      pedestal: '#ffffff',
      pedestalBand: '#e60f1e',
    },
  },
})

/** 合并覆盖项得到完整品牌描述（覆盖项缺省字段一律回落到 {@link DRINKS_SHOP_BRAND}）。 */
export function resolveDrinksShopBrand(override?: DrinksShopBrandOverride | null): DrinksShopBrand {
  if (!override) return DRINKS_SHOP_BRAND
  const base = DRINKS_SHOP_BRAND
  return deepFreeze<DrinksShopBrand>({
    ...base,
    ...override,
    // 改名覆盖未显式给 displayName 时随主字标走，杜绝提示名与门头不一致
    displayName: override.displayName ?? override.nameZh ?? base.displayName,
    westPosters: override.westPosters ?? base.westPosters,
    colors: { ...base.colors, ...(override.colors ?? {}) },
    mascot: {
      ...base.mascot,
      ...(override.mascot ?? {}),
      colors: { ...base.mascot.colors, ...(override.mascot?.colors ?? {}) },
    },
  })
}

/**
 * 非王城候选点位（正阳路 208 号）沿用皮肤里的原创店名与主色，仅复用吉祥物造型骨架。
 */
export function deriveDrinksShopBrandFromSkin(skin: {
  readonly brandLabel: string
  readonly subLabel: string
  readonly primaryHex: string
  readonly creamHex: string
  readonly goldHex: string
}): DrinksShopBrand {
  return resolveDrinksShopBrand({
    id: 'skin_derived',
    nameZh: skin.brandLabel,
    nameEn: skin.subLabel,
    tagline: 'FRESH TEA',
    storeTitle: '桂林店',
    westPosters: [
      { id: 'poster_lemon', art: 'lemon_cup', title: '冰鲜柠檬水', price: '¥4', sub: '真鲜果现捣', footer: '' },
      { id: 'poster_icecream', art: 'mascot_cone', title: '新鲜冰淇淋', price: '¥2', sub: '甜筒现打', footer: skin.brandLabel },
    ],
    colors: { red: skin.primaryHex, frameRed: skin.primaryHex, cream: skin.creamHex, gold: skin.goldHex },
    mascot: { nameZh: '冰冠精灵', nameEn: 'Ice Crown', colors: { cape: skin.primaryHex, pedestalBand: skin.primaryHex } },
  })
}
