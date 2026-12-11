/**
 * 笑满天风格色板（ARCHITECTURE.md C1 / C3；R2a）。纯数据 L0：零 THREE / DOM，只有 `import type`，Node 可直接引用。
 *
 * - 色值一律 sRGB 十六进制；着色器侧由 style/toon.ts、style/ground.ts 转线性。
 * - 片区色板照 C3 原值录入（起点值，R3/R4 对照实拍终调）；铺装 / 草坪 / 天际线等派生用色在本文件统一给出。
 * - 之后所有生成器与着色器的色值只从这里取（禁止文件内硬编码）。
 */
import type { Hex, LandId, LandPalette, MldTier, PavingPattern, ToonShading } from '../core/types.ts'

// ── C3 片区色板 ─────────────────────────────────────────────────────────

export const MLD_LAND_PALETTE: Readonly<Record<LandId, LandPalette>> = {
  gate: {
    // 朱红柱 · 白墙 · 红褐假山
    primary: [0xb3231e, 0xf2efe6, 0x8a4a32],
    // 红橙琉璃瓦（实拍；R3b 更正旧卡「翠绿瓦」）· 封檐深红（C3）
    roof: [0xc8552e, 0x9e2a22],
    // 字蓝 · 金 · 闸机黄 / 黑
    accent: [0x1f3f8f, 0xd9a53f, 0xf2c21a, 0x1c1c1c],
    trim: 0xd9a53f,
    ground: [0xa8664a, 0xc08a6a, 0x8e7f72],
    foliage: [0x4f8a3a, 0x5c9a44, 0xe05a78, 0xf2c21a],
    nightWarm: 0xffd08a,
    neon: [0xffd08a, 0xf2c21a],
  },
  china: {
    // 城门朱红 · 白石 · 条石 · 精舍白
    primary: [0xc8352b, 0xede6d8, 0xd9d0be, 0xf4f1ea],
    // 琉璃绿 · 橘褐瓦 · 青灰脊
    roof: [0x1f7a5a, 0xb5532e, 0x3e4a4c],
    // 檐底橘红 · 匾青绿 · 伞粉 / 伞红
    accent: [0xe0663a, 0x1e4d4a, 0xf08a7a, 0xc0482f],
    trim: 0xede6d8,
    // 精舍街乱形石板
    ground: [0x9c948a, 0xb8afa2, 0x7e776e],
    foliage: [0x5a9444, 0x4f8a3a, 0xc4462a],
    nightWarm: 0xffc070,
    neon: [0xff5a3a, 0xffc070],
  },
  west: {
    // 丹霞三色 · 米黄 · 明黄
    primary: [0xa6543a, 0xc2703f, 0x7a3a26, 0xe8d3a0, 0xf2c12e],
    // 仿木深棕 · 木屋两色
    roof: [0x4a2c1a, 0x8a5a3a, 0x5a3a24],
    // 雨棚粉紫 · 亮紫栏杆 · 图腾深褐
    accent: [0xd9b8e0, 0x8e3fc0, 0x4b2e20],
    trim: 0x4a2c1a,
    ground: [0xc9a27a, 0xb48a5e, 0x8a6a48],
    foliage: [0x2f5a35, 0x8a8a4a],
    nightWarm: 0xffb54a,
    neon: [0xffb54a, 0x8e3fc0],
  },
  dream: {
    // 鹅黄 · 粉紫 · 天蓝 · 水鸭蓝
    primary: [0xf6dc7a, 0xc99ad8, 0x6ec6f0, 0x1e8c93],
    // 鱼鳞蓝 · 紫褐
    roof: [0x5db3e6, 0x5a2e4a],
    // 桁架橘红 · 糖果红 · 宝蓝 · 明黄 · 粉红 · 冰雪
    accent: [0xe2512a, 0xe23a3a, 0x1f5fd0, 0xffd02a, 0xf58cb8, 0x5b8fc8, 0xeaf2fa],
    trim: 0xeaf2fa,
    // 金黄 / 灰蓝 / 砖红同心扇形马赛克
    ground: [0xe8b84a, 0x7d93a8, 0xb8553a],
    foliage: [0x5a9a44, 0xf58cb8, 0xffd02a],
    nightWarm: 0xffd8a0,
    neon: [0xf58cb8, 0x6ec6f0],
  },
  pirate: {
    // 白石 · 黑岩两色 · 骨白
    primary: [0xede8dc, 0x2a2a2e, 0x3e3a3a, 0xe8dfc8],
    // 绿松石尖顶 · 船体深棕
    roof: [0x2fb5a5, 0x4a2a18],
    // 炮窗黄 · 红字 · 钴蓝 · 帆 · 盾绿
    accent: [0xf2c21a, 0xd02a20, 0x1f4fb5, 0xf1e6cc, 0x2e6b3a],
    trim: 0x4a2a18,
    // 鹅卵石 + 木栈道
    ground: [0x8b8478, 0xa39c8e, 0x8a6a48],
    foliage: [0x3d8636, 0x4f9a42],
    nightWarm: 0xff7a2a,
    neon: [0xff7a2a, 0xff3020],
  },
  pacific: {
    // 图腾白 · 火山礁 · 薄荷
    primary: [0xf4efe6, 0x3a3a3e, 0x8fd8b8],
    // 茅草两色
    roof: [0xa8824a, 0x6e5232],
    // 图腾黑 / 橙 / 红 / 棕 · 腹杆天蓝 · 叉旗红 · 锈棕 · 碧绿 · 池蓝
    accent: [0x1c1c1c, 0xe8662a, 0xb8352a, 0x6b4226, 0x8fd0ee, 0xe02a2a, 0x7a3e22, 0x2fa58a, 0x4fc3e8],
    trim: 0x6b4226,
    // 红褐石板 · 沙 · 木板
    ground: [0x9a4e36, 0xe6d3a8, 0x8a6a48],
    foliage: [0x3d8636, 0x4f9a42, 0xe0466a],
    nightWarm: 0xff9a3a,
    neon: [0xff9a3a, 0x4fc3e8],
  },
  europe: {
    // 鹅黄 · 珊瑚粉 · 深蓝紫 · 白石拱
    primary: [0xf4d36a, 0xf29a8c, 0x3e3a8c, 0xefeae0],
    // 青灰尖顶 · 砖红锥顶 · 青绿坡顶
    roof: [0x6b7c8c, 0xb5482e, 0x3fa08a],
    // 卡丁车灰 / 黑
    accent: [0x9a9a96, 0x1a1a1a],
    trim: 0xefeae0,
    // 扇形弹石
    ground: [0x9c8f80, 0xb8ac9c, 0x8a7e70],
    foliage: [0x2f5a35, 0x4f8a3a],
    nightWarm: 0xffe8c0,
    neon: [0xffe8c0, 0xf29a8c],
  },
  mantuoluo: {
    // 白墙 · 条石 · 原木 · 炭黑柱
    primary: [0xf2efe6, 0x7b827e, 0x7a3524, 0x1f1f22],
    // 青灰瓦 · 黑瓦 · 画舫黄瓦
    roof: [0x4b575b, 0x2e2e30, 0xf2c21a],
    // 挂灯 · 红枫 · 垂柳 · 茶花
    accent: [0xff4a30, 0xc8402a, 0x8db04a, 0xe0466a],
    trim: 0x7b827e,
    // 青石板 + 卵石小径
    ground: [0x6e7470, 0x8a8f88, 0x7b827e],
    foliage: [0xc8402a, 0x8db04a, 0xe0466a],
    nightWarm: 0xff4a30,
    neon: [0xff4a30, 0xffb070],
  },
  bridge: {
    // 九孔桥白石 · 彩虹桥红褐石板 · 峡谷桥米黄
    primary: [0xede6d8, 0x9a5a44, 0xe8d3a0],
    // 九孔桥深棕瓦 · 侗桥青灰瓦
    roof: [0x4a2e1e, 0x4b575b],
    // 米白栏 · 深棕仿木栏
    accent: [0xefeae0, 0x4a2c1a],
    trim: 0xefeae0,
    ground: [0x9a5a44, 0x8c5440, 0xb47a62],
    foliage: [0x8db04a],
    nightWarm: 0xff4a30,
    neon: [0xff4a30],
  },
}

// ── R4 立面细部色（各区 TODO-palette-atlas.md 汇总） ────────────────────────
//
// 立面语法包（kits/*）在 C3 主色之外要用到的细部色。取值规则：
// - C3 给了该部位色值的，一律取 C3（直接引用上表），R4 文件里与 C3 不符的旧值以此为准改正；
// - C3 没给值的，沿用 R4 对照实拍定下的现值，并注明出处 / 原因，等实拍终调时只改这里。

const LP = MLD_LAND_PALETTE

/** 两色逐通道取中（C3 只给两档、立面要三档层理时用，不另造色相）。 */
function mid(a: Hex, b: Hex): Hex {
  let out = 0
  for (const s of [16, 8, 0]) out |= Math.round((((a >> s) & 0xff) + ((b >> s) & 0xff)) / 2) << s
  return out
}

export const MLD_LAND_TONES = {
  west: {
    /** 魔术城堡墙身 / 圆塔尖顶（C3 无值；实拍 official_wildwest_05）。 */
    magicCastle: { wall: 0x7a6a8a, spire: 0x3a3a6a },
    /** 瀑布水帘两层 / 跌水池（C3 无值）。 */
    waterfall: { curtain: [0xd8eef4, 0xf4fbff], pool: 0x4a9ab8 },
    /** 黑钢桁架（C3「黑钢桁架桥」）/ 桁架桥面。 */
    steel: 0x1e1e22,
    trussDeck: 0x3a2a1e,
    /** 丹霞层理暗缝（丹霞第四色）。 */
    strataSeam: 0x4a2418,
    /** 木屋墙身五档：两端 = C3 木屋两色，中间三档为实拍明暗变化。 */
    house: [LP.west.roof[1], 0x9a6a44, 0x7a4a30, 0xa0784e, LP.west.roof[2]],
    houseRoof: 0x5a4a3a,
    /** 百叶窗墨绿。 */
    shutter: 0x2f5a35,
    /** 轰天雷塔身橙钢立柱 / 桁架（C3 只写黑斜撑；橙来自实拍）。 */
    htlSteel: [0xd95b26, 0xe06324],
    /** 轰天雷图腾四段 / 眉檐四色。 */
    totem: [0x5a3928, 0xb9382c, 0x2f8f8b, 0x6a3a22],
    totemBrow: [0xd99b38, 0x2f8f8b, 0xd99b38, 0xb9382c],
  },
  dream: {
    /** 鱼鳞尖顶檐裙 / 上层尖顶（鱼鳞蓝深一档）。 */
    spireDeep: 0x4a98d8,
    /** 城堡奶白（托石圈 / 窗框 / 阳台）；trim 冰雪白偏冷，单列。 */
    cream: 0xf6ecd8,
    castleDoor: 0x5a3a6a,
    /** 宝顶 / 金星 / 洋葱金顶（C3「水鸭蓝配金黄」无值，沿用正门 C3 金）。 */
    gold: LP.gate.accent[1],
    /** 欢乐剧场墙 / 半筒拱顶 / 雨棚（C3 无色值，待实拍补卡）。 */
    theatre: { wall: 0xf0e6d6, vault: 0x5a7ab8, awning: 0xc8503a },
    /** PIXELS STATION 站房白。 */
    stationWhite: 0xf2f0ee,
    windmill: { tower: 0xf2ece0, cap: 0xc8503a, sail: 0xf4f0e8 },
    /** 高空飞翔桁架：C3 桁架橘红（旧 rides.ts 写死 #F07A1E，以 C3 为准）。 */
    flyingTruss: LP.dream.accent[0],
    /** MAGIC FACTORY 门前扇形马赛克：C3 铺装三色（= ground）。 */
    factoryMosaic: LP.dream.ground,
  },
  pirate: {
    /** 石堡压顶 / 垛口 / 托檐 / 券石（白石亮一档，C2「屋顶比墙重要」）。 */
    stoneCap: 0xf6f2ea,
    /** 石堡台基 / 塔脚收分（白石暗一档）。 */
    stonePlinth: 0xd2cabb,
    /** 券门 / 餐厅木门。 */
    door: 0x5a3a24,
    /** 港口餐厅浅米白墙（C3「浅米白」无值）/ 脊檩搏风板。 */
    harborWall: 0xf2ece0,
    harborRidge: 0x2e1e14,
    /** 骷髅崖：层理与骨白按 C3（黑岩两色 + 取中一档、骨白），深腔 / 琥珀微光 C3 无值。 */
    skull: {
      strata: [LP.pirate.primary[2], mid(LP.pirate.primary[1], LP.pirate.primary[2]), LP.pirate.primary[2], mid(LP.pirate.primary[1], LP.pirate.primary[2]), LP.pirate.primary[1]],
      ledge: LP.pirate.primary[1],
      bone: LP.pirate.primary[3],
      hollow: 0x17120e,
      ember: 0xe89238,
    },
  },
  pacific: {
    /** 礼堂薄荷顶封檐 / 山花封檐 / 圆窗框（薄荷暗一档）。 */
    mintDark: 0x6ab89a,
    hallPlinth: 0xd8d2c4,
    /** 屋脊八角小亭宝顶（沿用正门 C3 金）。 */
    finial: LP.gate.accent[1],
    /** 鲨齿流苏两色 = 图腾橙 / 图腾白。 */
    fringe: [LP.pacific.accent[1], LP.pacific.primary[0]],
    /** 茅草统一为 C3 两色：下叠亮、上叠暗（旧 #8A6A3A / #C9A25A 两种黄以 C3 为准）。 */
    thatch: { light: LP.pacific.roof[0], dark: LP.pacific.roof[1] },
  },
  europe: {
    /** 奶油线脚（窗套、檐口、阶梯山墙压顶、雉堞、角楼）。 */
    trimWarm: 0xefe2c0,
    /** 勒脚暖灰。 */
    plinth: 0xc9bba0,
    /** 威尼斯商店两侧蓝鳞瓦尖塔（实拍 mld_europe_1_08）。 */
    scaleBlue: 0x3f78b8,
    eaveUnder: 0x4a5664,
    /** 拱门内填 / 灯笼亭鼓座（深色两档）。 */
    doorFill: 0x2a3328,
    lanternDrum: 0x2e3440,
    water: { pool: 0x5aa8c8, jet: 0xdff4ff },
    /** 铸铁（煤气灯、白石拱门铁拱）。 */
    iron: 0x1c1e22,
    /** 修剪绿篱 / 圆锥柏。 */
    hedge: [0x3f6a34, 0x4f7e40, 0x2f5a32],
    /** 熊猫城堡：全按 C3（墙 = 深蓝紫，塔身 = 深蓝紫按原塔 / 墙逐通道比例暗一档；锥顶砖红；鹅黄塔；珊瑚锥顶；奶油线脚）。 */
    castle: {
      wall: LP.europe.primary[2],
      tower: 0x383381,
      spire: LP.europe.roof[1],
      yellow: LP.europe.primary[0],
      coral: LP.europe.primary[1],
      cream: 0xefe2c0,
    },
  },
  mantuoluo: {
    /** 黑瓦檐底（深木）/ 歇山山花。 */
    eaveUnder: 0x3a2a24,
    /** 花格窗棂。 */
    lattice: 0x2a2420,
    /** 福满云天首层红门。 */
    doorRed: 0xa8322a,
    /** 码头石作 + 石灯笼浅石（台面 / 压边 / 卵石柱 / 柱帽 / 石桩 / 灯笼）。 */
    stone: [0xb4ab9c, 0x8e877c, 0x8d8478, 0xa8a196, 0x9a968e, 0x9a9e96],
    /** 码头木作（横栏 / 跳板 / 板缝）。 */
    wood: [0x6e4526, 0x8a6a48, 0x6e5236],
    /** 竹篱竹色 / 横档 / 扎绳。 */
    bamboo: [0x8f9a4e, 0x7a8a3e, 0x6e5232],
    /** 无字绿匾。 */
    plaque: 0x2f8a56,
    /** 堡门双小亭瓦：C3 青灰瓦（旧 #6A6E70 以 C3 为准）。 */
    gateRoof: LP.mantuoluo.roof[0],
  },
} as const

// ── C1 全局影色 / 补光 / 墨线 ────────────────────────────────────────────

export const MLD_SHADE = {
  /** 影色偏紫蓝（不压黑），按 shadowTintMix 乘进未受光处的天光。 */
  shadowTint: 0x5b5f9a,
  shadowTintMix: 0.35,
  /** 半球补光色偏：天 / 地（亮度归一后按 hemiTintMix 乘进天光，复用场景 HemisphereLight 的强度与日夜变化）。 */
  hemiSky: 0xbfe3ff,
  hemiGround: 0xc9a27a,
  hemiTintMix: 0.4,
  /** 菲涅尔墨线（掠射角压暗 → 手绘轮廓感）。 */
  ink: 0x2a1e1a,
  /** 反照率亮度上限（sRGB 亮度，防过曝 / 全白）。 */
  albedoMax: 0.85,
  /** 檐下 / 底面（法线朝下）压暗。 */
  soffitDarken: 0.22,
} as const

/** 3 阶 ramp：阈值（dotNL × 阴影）、各档受光比例、保留原 Lambert 渐变的比例（防大面积平涂发闷）。 */
export const MLD_TOON_RAMP = {
  t1: 0.1,
  t2: 0.45,
  shadow: 0,
  mid: 0.5,
  lit: 0.92,
  keep: 0.3,
} as const

const DESKTOP_TOON: ToonShading = {
  bands: 3,
  bandSoft: 0.08,
  shadowTint: MLD_SHADE.shadowTint,
  hemiSky: MLD_SHADE.hemiSky,
  hemiGround: MLD_SHADE.hemiGround,
  rimInk: 0.35,
  inkColor: MLD_SHADE.ink,
  aoStrength: 0.6,
  baseDarken: 0.15,
  saturation: 1.12,
  patternFadeM: 60,
  hullOutline: true,
}

/** MldToon 双档参数：移动档墨线 0.25、纹样 30 m 内、无外壳描边。 */
export const MLD_TOON: Readonly<Record<MldTier, ToonShading>> = {
  desktop: DESKTOP_TOON,
  mobile: { ...DESKTOP_TOON, rimInk: 0.25, patternFadeM: 30, hullOutline: false },
}

// ── 地形 / 草坪（导览图式：明快黄绿 + 色块） ─────────────────────────────

export const MLD_TERRAIN = {
  // R2b：草色去塑料感 —— 降饱和、向柔和黄绿偏（原 0x7cae4a / 0x68a041）。
  grassA: 0x8fb85a,
  grassB: 0x7ca94e,
  forest: 0x4c7a36,
  tea: 0x5a8d3d,
  rockRed: 0xa65a3a,
  rockRed2: 0x87472d,
  lime: 0x8f8c81,
  fieldA: 0x8eae52,
  fieldB: 0xb2ab5e,
  fieldC: 0x74a04a,
  stone: 0x7e8782,
  stoneWet: 0x4b524d,
  coping: 0xbcb7a7,
  redWet: 0x5e3424,
  limeWet: 0x5c5c55,
  /** 远景地盘（1.1–7 km 环）。 */
  far: 0x8aa65a,
} as const

/** 草坪色块：亮块 / 深块相对基色的色调（地面着色器按低频噪声分块，零三角形）。 */
export const MLD_LAWN = {
  // R2b：与 MLD_TERRAIN.grass* 同步降饱和（原 0x74a845 / 0x9ccc58 / 0x5a9445），亮块 / 深块明度差保留。
  base: 0x86b052,
  light: 0xa9c968,
  deep: 0x6f9a4c,
  /** 色块尺度（米，噪声周期约 1 / scale）。 */
  scaleM: 46,
  /** 噪声阈值：> lightAt 为亮块，< deepAt 为深块；soft 为边缘软化。 */
  lightAt: 0.6,
  deepAt: 0.38,
  soft: 0.025,
  /**
   * R3：草色统一到导览图柔黄绿 —— 地面着色器把绿区按亮度重映射到该色相（与顶点色 / 森林混色无关）。
   * R3b：旧值 0xa6bb52 归一后蓝分量只剩亮度的 19%，再叠 MldToon 饱和 ×1.12 → 正午荧光黄绿（机位 7–9）。
   * 改为低饱和柔黄绿（蓝 ≈ 亮度 36%）、全量重映射，并整体压 8% 亮度防正午顶光溢白。
   */
  // R1b-5：正午仍偏荧光青绿（MldToon 饱和 ×1.12 + 暖日光把 G 顶出）→ 色相往橄榄鼠尾草绿收（G/R 1.16→1.08，蓝 ≈ 亮度 44%），亮度再压 6%。
  hue: 0x9aa673,
  remap: 1,
  luma: 0.86,
  /**
   * 夜间草地压暗（× 1 − night · k）与去饱和（night · k）；铺装不压。
   * R1b-5：park.syncLights 夜场半球光保底（≥ 1.05）把草地间接光抬回白天水平 → 0.5 压不住，提到 0.72 / 0.5。
   */
  nightDim: 0.72,
  nightDesat: 0.5,
} as const

/** 树冠冠顶亮 / 冠底影（顶点色乘数，自下而上渐变）。 */
export const MLD_FOLIAGE = { crownBottom: 0.68, crownTop: 1.14 } as const

// ── 铺装 ────────────────────────────────────────────────────────────────

/** 路面边缘：路牙线（亮石）+ 墨色描边 + 路外草地压暗带。 */
export const MLD_GROUND_EDGE = {
  curb: 0xeae3d4,
  curbWidthM: 0.24,
  inkMix: 0.42,
  grassShadeM: 0.9,
  grassShade: 0.2,
} as const

/** 地面标线。 */
export const MLD_MARKING = { white: 0xf2f0ea, yellow: 0xe8c020 } as const

export interface GroundStyle {
  readonly pattern: PavingPattern
  /** 主色 / 辅色 / 点缀色（取片区 C3 铺装色）。 */
  readonly colors: readonly [Hex, Hex, Hex]
  /** 图案单元（米）：人字砖为砖宽，乱形石板为石块径，条石 / 木栈道为条宽。 */
  readonly scaleM: number
  /** 条石 / 木栈道长宽比。 */
  readonly aspect?: number
  /** 向白提亮（0–1）：保证路面比草地亮一档（C2「地面比墙暗一档、比屋顶亮一档」）。 */
  readonly lift: number
  /** 跨路色带（门前广场红砖分隔带）：周期 / 带宽（米）、带色相对主色的乘数。 */
  readonly band?: { readonly periodM: number; readonly widthM: number; readonly mul: number; readonly grid?: boolean }
}

export type GroundStyleKey =
  | 'none' | 'gate-plaza' | 'parking' | 's202' | 'folk-plaza' | `road:${LandId}`
  | 'west-boardwalk' | 'dream-mosaic' | 'pirate-cobble' | 'promenade'
  | 'pacific-slab' | 'europe-cobble' | 'mantuoluo-pebble'

const P = MLD_LAND_PALETTE
const g3 = (land: LandId): readonly [Hex, Hex, Hex] => [P[land].ground[0], P[land].ground[1], P[land].ground[2]]

/**
 * 地面样式表（顺序即着色器里的样式下标；0 = 无铺装）。R2a 先做 3 种图案：人字砖（gate）、乱形石板（china）、
 * 条石 / 木栈道（mantuoluo 青石板、bridge 红褐石板）；其余片区先用均色 + 细噪声，R3/R4 按 C3 补齐。
 */
export const MLD_GROUND_STYLES: readonly (readonly [GroundStyleKey, GroundStyle])[] = [
  ['none', { pattern: 'lawn', colors: [0x8fb85a, 0x8fb85a, 0x8fb85a], scaleM: 1, lift: 0 }],
  ['road:gate', { pattern: 'herringbone', colors: g3('gate'), scaleM: 0.2, lift: 0.14 }],
  ['gate-plaza', { pattern: 'herringbone', colors: g3('gate'), scaleM: 0.2, lift: 0.1, band: { periodM: 8, widthM: 1.2, mul: 0.78 } }],
  ['parking', { pattern: 'asphalt', colors: [0x5f6264, 0x585b5d, 0x6a6d70], scaleM: 1, lift: 0 }],
  ['s202', { pattern: 'asphalt', colors: [0x55585a, 0x4e5153, 0x606365], scaleM: 1, lift: 0 }],
  ['road:china', { pattern: 'crazy-paving', colors: g3('china'), scaleM: 0.62, lift: 0.2 }],
  ['road:west', { pattern: 'rammed-earth', colors: [0xc9a27a, 0xb48a5e, 0x8a6a48], scaleM: 1, lift: 0.08 }],
  ['road:dream', { pattern: 'fan-mosaic', colors: [0xe8b84a, 0x7d93a8, 0xb8553a], scaleM: 1, lift: 0.1 }],
  ['road:pirate', { pattern: 'pebble', colors: [0xa39c8e, 0x8b8478, 0x8a6a48], scaleM: 1, lift: 0.14 }],
  ['road:pacific', { pattern: 'sand', colors: [0xe6d3a8, 0xd2bb8a, 0x9a4e36], scaleM: 1, lift: 0.04 }],
  ['road:europe', { pattern: 'cobble-fan', colors: [0xb8ac9c, 0x9c8f80, 0x8a7e70], scaleM: 1, lift: 0.12 }],
  ['road:mantuoluo', { pattern: 'bluestone', colors: [0x8a8f88, 0x6e7470, 0x7b827e], scaleM: 0.5, aspect: 2.1, lift: 0.16 }],
  ['road:bridge', { pattern: 'flagstone-grid', colors: g3('bridge'), scaleM: 0.6, aspect: 2, lift: 0.12 }],
  // 民俗广场 / 中国城城门前广场（R1b-5b 照实拍改）：灰色方石板（0.62 m 见方、逐行错缝、三档灰随机），
  // 去掉 4 m 深灰条石网格（透视下成「斜向大阴影」）与土黄石色
  ['folk-plaza', { pattern: 'flagstone-grid', colors: [0xa9a8a1, 0x96958e, 0xbebdb5], scaleM: 0.62, aspect: 1.15, lift: 0.04 }],
  // R1b-6a（追加在末尾：已有样式下标不变）——三区广场 / 主街铺面 + 正门→中国城湖滨步道
  // 西部 1849 木屋街木栈道（C3 #8A6A48，条宽 0.3 m、长宽比 6）
  ['west-boardwalk', { pattern: 'planks', colors: [0x8a6a48, 0x7a5a3c, 0x9a7a56], scaleM: 0.3, aspect: 6, lift: 0.06 }],
  // 梦幻世界金黄 / 灰蓝 / 砖红马赛克（乱形小块近似扇形马赛克）
  ['dream-mosaic', { pattern: 'fan-mosaic', colors: [0xe8b84a, 0x7d93a8, 0xb8553a], scaleM: 0.42, lift: 0.12 }],
  // 海盗村鹅卵石（C3 #8B8478 #A39C8E）
  ['pirate-cobble', { pattern: 'pebble', colors: [0xa39c8e, 0x8b8478, 0x9a9284], scaleM: 0.28, lift: 0.1 }],
  // 湖滨步道：正门红褐人字砖延续（门区色），无分隔带
  ['promenade', { pattern: 'herringbone', colors: g3('gate'), scaleM: 0.2, lift: 0.12 }],
  // R1b-6b（同样追加在末尾）——南太平洋 / 欧洲岛 / 曼陀罗广场与支路铺面
  // 南太平洋红褐石板（C3 #9A4E36）+ 沙色缝（#E6D3A8 作点缀色）：大块错缝石板
  ['pacific-slab', { pattern: 'flagstone-grid', colors: [0x9a4e36, 0x8a4430, 0xe6d3a8], scaleM: 0.9, aspect: 1.4, lift: 0.08 }],
  // 欧洲岛扇形弹石（C3 #9C8F80 #B8AC9C）：小块乱形近似扇形弹石
  ['europe-cobble', { pattern: 'pebble', colors: [0xb8ac9c, 0x9c8f80, 0xa89c8c], scaleM: 0.24, lift: 0.12 }],
  // 曼陀罗卵石小径（C3「青石板 + 卵石小径」：卵石取条石灰 #7B827E 系）
  ['mantuoluo-pebble', { pattern: 'pebble', colors: [0x8a8f88, 0x6e7470, 0x9a9e96], scaleM: 0.2, lift: 0.1 }],
]

// ── 喀斯特剪影环（导览图式层次：近峰深、远峰淡紫灰） ─────────────────────

export interface SkylineTone {
  /** 峰顶色。 */
  readonly top: Hex
  /** 山脚雾色。 */
  readonly foot: Hex
}

export const MLD_SKYLINE_TONES: readonly SkylineTone[] = [
  { top: 0x3c5e47, foot: 0x7e9c88 },
  { top: 0x5f7a84, foot: 0x93a8b2 },
  { top: 0x9c9bb8, foot: 0xbab9cf },
]

/** IDOK-644 V2 暗部提亮（style/DARKLIFT-PLAN.md）：style/* 内的区域口径。世界坐标旋转矩形：xz 中心 c、长轴单位向量 u（世界 xz）、
 *  half = [沿 u 半长, 沿 u 左法向 (−u.z, u.x) 半宽]（m）、y = 世界 y 区间（含 MLD_PARK_Y 152）。 */
export interface MldZone {
  readonly c: readonly [number, number]
  readonly u: readonly [number, number]
  readonly half: readonly [number, number]
  readonly y: readonly [number, number]
}
/** 疯狂秋千青花凉棚（rides/china.swing planShade 三条棚带并集，两档同位）：朝下面天光 × k、不压檐底；双档同区。 */
export const MLD_UNDER_LIFT: { readonly zone: MldZone; readonly k: number } = {
  zone: { c: [151.489, 128.623], u: [0.382683, -0.92388], half: [2.95, 4.45], y: [153.8, 156.0] },
  k: 3.0,
}
/** 梦幻旅程馆内（rides/west.journey layout inHall 同框：HALL (234.6, −15.6) 转 π/2，局部 |lx+0.3| < 12.3、|lz+1| < 4.6；屋面板底 y 7 以下）：
 *  只移动档 —— 太阳按遮挡处理（同桌面阴影贴图结果），天光 × k 补桌面多出的幕灯光斑。
 *  半宽各外扩 0.1 m：暗色内壳（lands/west/rides.ts innerBox 24.6 × 9.2）的墙面正好压在 inHall 边上，外扩后稳在区内；外壳外墙面在 12.5 / 4.8，仍在区外。 */
export const MLD_INDOOR_MOBILE: { readonly zone: MldZone; readonly k: number } = {
  zone: { c: [233.6, -15.3], u: [0, -1], half: [12.4, 4.7], y: [151.0, 158.95] },
  k: 1.6,
}
/** 移动档太阳方向口径（同 core/park.ts placeSun）：atmo uSun 为零向量时兜底 (0.3, 1, 0.2)，仰角下限 y = 0.16。 */
export const MLD_SUN_FALLBACK: readonly [number, number, number] = [0.3, 1, 0.2]
export const MLD_SUN_MIN_Y = 0.16
