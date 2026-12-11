/**
 * 笑满天气球图鉴（L0 纯逻辑 · 零 THREE / DOM，可 Node 单测）。
 *
 * 四档拉开差距（贵档对便宜档降维打击）：
 *   1 街口  0–8 券   哑光乳胶小球，桂林小物件 / 小动物脸，放飞只升一小段、啪一撮彩纸
 *   2 精品  15–20 券 透明波波泡，泡里封着会动会亮的小场景，放飞炸星花
 *   3 珍藏  22–32 券 镜面铝箔异形，部件会动（摆尾 / 转轮 / 冒热气），手牵时偶尔闪光，放飞带尾迹 + 光环
 *   4 传世  55–88 券 体量近两倍的大件，多部件动画 + 夜里光晕 + 手牵金尘，放飞是全园都看得见的三段礼花
 * 体量 / 动效 / 放飞特效的数值都在 TIER_INFO，渲染（balloon-shapes.ts / balloon-fx.ts）只读它。
 */
export type BalloonTier = 1 | 2 | 3 | 4
export type BalloonCategory = 'street' | 'bobo' | 'foil' | 'legend'

export type BalloonShape =
  | 'drop'
  | 'luohan'
  | 'tuanzi'
  | 'calf'
  | 'bobo-raft'
  | 'bobo-osmanthus'
  | 'bobo-xiuqiu'
  | 'foil-noodle'
  | 'foil-pixel'
  | 'foil-koi'
  | 'foil-wheel'
  | 'legend-airship'
  | 'legend-elephant'
  | 'bundle'

export interface BalloonCatalogItem {
  readonly id: string
  readonly name: string
  readonly tier: BalloonTier
  readonly category: BalloonCategory
  readonly shape: BalloonShape
  readonly price: number
  /** 主色（十六进制）。 */
  readonly color: number
  /** 辅助发光 / 饰件色（放飞炸花也用它）。 */
  readonly accent: number
  /** 一句小故事（店里卡片第二行、票根副文案）。 */
  readonly story: string
  /** 这款自带的愿望语（G 放飞时用主球的这句）。 */
  readonly wish: string
  /** 套装：一次给多颗（成员 id）。 */
  readonly bundle?: readonly string[]
  /** 合影皮索金章加成。 */
  readonly pixelSsr?: boolean
}

export interface TierInfo {
  readonly name: string
  /** 手牵 / 放飞时的整体缩放（街口 0.8 → 传世 1.9）。 */
  readonly scale: number
  /** 放飞上升速度（m/s）与飞行时长（s）；到时在高处炸开。 */
  readonly riseMps: number
  readonly flightS: number
  /** 放飞「亮相」慢起（s，0 = 直接全速）：贵档先缓缓离手再加速，票根快门能拍到气球本体。 */
  readonly liftS: number
  /** 到顶炸花粒子数（桌面；手机 ×0.5）。 */
  readonly burst: number
  /** 炸花外扩光环粒子数（0 = 无）。 */
  readonly ring: number
  /** 放飞上升时尾迹发射间隔（s，0 = 无尾迹）。 */
  readonly trailS: number
  /** 手牵时闪光 / 金尘发射间隔（s，0 = 无）。 */
  readonly holdFxS: number
  /** 第二段礼花（0 = 无）、放飞点地面金圈（0 = 无）。 */
  readonly second: number
  readonly ground: number
  /** 夜里光晕（只有传世档）。 */
  readonly halo: boolean
}

export const TIER_INFO: Readonly<Record<BalloonTier, TierInfo>> = {
  1: { name: '街口', scale: 0.8, riseMps: 2.4, flightS: 5.2, liftS: 0, burst: 14, ring: 0, trailS: 0, holdFxS: 0, second: 0, ground: 0, halo: false },
  2: { name: '精品', scale: 1.0, riseMps: 3.0, flightS: 6.6, liftS: 0.3, burst: 30, ring: 0, trailS: 0, holdFxS: 0, second: 0, ground: 0, halo: false },
  3: { name: '珍藏', scale: 1.32, riseMps: 3.3, flightS: 7.4, liftS: 0.9, burst: 44, ring: 24, trailS: 0.12, holdFxS: 0.55, second: 0, ground: 0, halo: false },
  4: { name: '传世', scale: 1.9, riseMps: 3.0, flightS: 9.6, liftS: 1.6, burst: 70, ring: 40, trailS: 0.05, holdFxS: 0.09, second: 40, ground: 36, halo: true },
}

/** 放飞上升速度倍率：前 liftS 秒「亮相」慢起（0.2 → 1，二次曲线），之后全速。 */
export function riseFactor(t: TierInfo, age: number): number {
  if (t.liftS <= 0 || age >= t.liftS) return 1
  const u = Math.max(0, age) / t.liftS
  return 0.2 + 0.8 * u * u
}

/** 放飞 age 秒后升了多高（m），是 riseMps × riseFactor 的积分（远端 / 无模型时估炸花高度用）。 */
export function riseDist(t: TierInfo, age: number): number {
  const a = Math.max(0, age)
  if (t.liftS <= 0) return t.riseMps * a
  const e = Math.min(a, t.liftS)
  return t.riseMps * (0.2 * e + (0.8 * e * e * e) / (3 * t.liftS * t.liftS) + Math.max(0, a - t.liftS))
}

export const TIER_TABS: readonly (readonly [BalloonCategory, BalloonTier])[] = [
  ['street', 1],
  ['bobo', 2],
  ['foil', 3],
  ['legend', 4],
]

export const BALLOON_CATALOG: readonly BalloonCatalogItem[] = [
  // ── 1 街口 ──
  { id: 'lijiang-cyan', name: '漓江小水滴', tier: 1, category: 'street', shape: 'drop', price: 0, color: 0x46b8e6, accent: 0xd6f4ff, story: '漓江里蹦出来的一滴水，想去山顶看看。', wish: '愿漓江水常清，日子常甜' },
  { id: 'luohan-guo', name: '罗汉果', tier: 1, category: 'street', shape: 'luohan', price: 3, color: 0x8a7a3e, accent: 0xd8c878, story: '老药铺的镇店之宝，飘在天上也不咳嗽。', wish: '愿嗓子亮、心情亮，唱山歌不跑调' },
  { id: 'osmanthus-gold', name: '桂花糕团子', tier: 1, category: 'street', shape: 'tuanzi', price: 5, color: 0xfff0c4, accent: 0xf2b630, story: '中秋没吃完的桂花糕，偷偷溜出来逛园子。', wish: '金桂满园，所愿皆如期而至' },
  { id: 'elephant-calf', name: '象鼻小象', tier: 1, category: 'street', shape: 'calf', price: 8, color: 0x9db3c9, accent: 0xffc4cf, story: '象鼻山离家出走的小象，说玩完碰碰车就回。', wish: '愿小象喝饱漓江水，我们吃饱米粉' },

  // ── 2 精品 · 透明波波 ──
  { id: 'bobo-galaxy', name: '渔火星夜波波', tier: 2, category: 'bobo', shape: 'bobo-raft', price: 15, color: 0x9ad8ff, accent: 0xffb648, story: '泡里装着兴坪一夜渔火，老渔翁还在打盹。', wish: '在笑满天接住整片璀璨星河' },
  { id: 'bobo-osmanthus', name: '金桂封存波波', tier: 2, category: 'bobo', shape: 'bobo-osmanthus', price: 18, color: 0xffe8a8, accent: 0xffc836, story: '八月桂花香封进泡里，放飞时满天都是甜的。', wish: '愿桂花香飘到想念的人身边' },
  { id: 'bobo-xiuqiu', name: '壮乡绣球波波', tier: 2, category: 'bobo', shape: 'bobo-xiuqiu', price: 20, color: 0xffd8cc, accent: 0xe83a3a, story: '三月三抛出的绣球被泡泡接住，还在找有缘人。', wish: '愿有缘人接住我的绣球' },

  // ── 3 珍藏 · 镜面铝箔 ──
  { id: 'foil-noodle', name: '桂林米粉碗', tier: 3, category: 'foil', shape: 'foil-noodle', price: 22, color: 0x2f5fa8, accent: 0xfff2d6, story: '一碗卤粉灵魂出窍，飘在天上还冒热气。', wish: '愿每天早上都有一碗热乎的米粉' },
  { id: 'foil-pixel', name: '皮索大头', tier: 3, category: 'foil', shape: 'foil-pixel', price: 25, color: 0x3fa4f4, accent: 0x1a3466, pixelSsr: true, story: '吉祥物本尊大头，戴工作帽，会眨眼会扇耳朵。', wish: '永远保留一颗随时起飞的童心' },
  { id: 'foil-koi', name: '灵湖胖锦鲤', tier: 3, category: 'foil', shape: 'foil-koi', price: 28, color: 0xf44c36, accent: 0xffd24a, story: '灵湖里最胖那条，吃饱鱼食就想游上天。', wish: '锦鲤附体，逢考必过，逢抽必中' },
  { id: 'foil-wheel', name: '迷你摩天轮', tier: 3, category: 'foil', shape: 'foil-wheel', price: 32, color: 0xe8edf4, accent: 0xff5a4a, story: '园里摩天轮的分身，真的会转，一格一个愿。', wish: '今晚的烟花和晚风都属于我们' },

  // ── 4 传世 ──
  {
    id: 'bouquet-up',
    name: '五彩浮空束',
    tier: 4,
    category: 'legend',
    shape: 'bundle',
    price: 55,
    color: 0xffd24a,
    accent: 0xff6b8b,
    pixelSsr: true,
    bundle: ['bobo-galaxy', 'bobo-xiuqiu', 'foil-pixel', 'foil-koi', 'bobo-osmanthus'],
    story: '一口气五颗，攒够了人也跟着飘起来。',
    wish: '愿烦恼留在地上，人轻轻飘起来',
  },
  { id: 'legend-airship', name: '城堡热气球', tier: 4, category: 'legend', shape: 'legend-airship', price: 66, color: 0xc8342c, accent: 0xffcf4a, story: '梦幻城堡的热气球，皮索亲自掌火，带全园心愿兜风。', wish: '愿我们一起去更远的地方看看' },
  { id: 'legend-elephant', name: '象鼻神象', tier: 4, category: 'legend', shape: 'legend-elephant', price: 88, color: 0xa9bfd6, accent: 0xffcf4a, story: '象鼻山守山神象，饮一口漓江水，桂林就风调雨顺一年。', wish: '愿桂林山水与好运常伴左右' },
]

export const BALLOON_BY_ID: ReadonlyMap<string, BalloonCatalogItem> = new Map(BALLOON_CATALOG.map(b => [b.id, b]))

/** 旧版图鉴 id → 新款（老存档里买过的照样算收藏）。 */
export const LEGACY_BALLOON_IDS: Readonly<Record<string, string>> = {
  'peach-pink': 'luohan-guo',
  'aurora-violet': 'elephant-calf',
  'bobo-heart-led': 'bobo-xiuqiu',
  'foil-heart': 'foil-noodle',
  'foil-rocket': 'foil-wheel',
}

export const MAX_BOUQUET = 7
/** 牵满 5 只气球激活浮空滑翔（按住空格）。 */
export const FLOAT_MIN_BALLOONS = 5

/** 店里可选的通用愿望（放飞键 / G 默认用主球自带那句）。 */
export const WISH_PRESETS: readonly string[] = [
  '愿桂林山水与好运常伴左右',
  '在笑满天接住整片璀璨星河',
  '金桂满园，所愿皆如期而至',
  '今晚的烟花和晚风都属于我们',
  '永远保留一颗随时起飞的童心',
]

/**
 * 全部愿望语一张表（多人同步只传下标，不传自由文本：防违规字、包体小）。
 * 顺序 = 通用预设在前，再按图鉴顺序补各款自带句（去重）；改动只能往末尾加。
 */
export const WISH_LINES: readonly string[] = (() => {
  const out = [...WISH_PRESETS]
  for (const b of BALLOON_CATALOG) if (!out.includes(b.wish)) out.push(b.wish)
  return out
})()

export function wishIndex(text: string): number {
  const i = WISH_LINES.indexOf(text)
  return i < 0 ? 0 : i
}

export const BALLOON_COLLECTION_KEY = 'mld.balloon.col.v1'

export interface BalloonCollection {
  owned: string[]
  trialClaimed: boolean
  wishesReleased: number
}

const freshCollection = (): BalloonCollection => ({ owned: ['lijiang-cyan'], trialClaimed: false, wishesReleased: 0 })

/** 旧 id 换新款、丢掉不认识的、去重；免费款永远在册。 */
export function normalizeOwned(raw: readonly unknown[]): string[] {
  const out: string[] = []
  for (const x of raw) {
    if (typeof x !== 'string') continue
    const id = LEGACY_BALLOON_IDS[x] ?? x
    if (BALLOON_BY_ID.has(id) && !out.includes(id)) out.push(id)
  }
  if (!out.includes('lijiang-cyan')) out.unshift('lijiang-cyan')
  return out
}

export function loadBalloonCollection(storage: { getItem(k: string): string | null } | null = typeof localStorage !== 'undefined' ? localStorage : null): BalloonCollection {
  try {
    const raw = storage?.getItem(BALLOON_COLLECTION_KEY)
    if (!raw) return freshCollection()
    const p = JSON.parse(raw) as Partial<BalloonCollection>
    return {
      owned: normalizeOwned(Array.isArray(p.owned) ? p.owned : []),
      trialClaimed: !!p.trialClaimed,
      wishesReleased: typeof p.wishesReleased === 'number' && Number.isFinite(p.wishesReleased) ? Math.max(0, Math.floor(p.wishesReleased)) : 0,
    }
  } catch {
    return freshCollection()
  }
}

export function saveBalloonCollection(
  col: BalloonCollection,
  storage: { setItem(k: string, v: string): void } | null = typeof localStorage !== 'undefined' ? localStorage : null,
): void {
  try {
    storage?.setItem(BALLOON_COLLECTION_KEY, JSON.stringify(col))
  } catch {
    // 隐私模式静默跳过
  }
}

/** 实际价：首颗渔火波波免费尝鲜；收藏过的单款半价复购（套装不打折）；免费款 0 券。 */
export function effectiveBalloonPrice(item: BalloonCatalogItem, col: BalloonCollection): number {
  if (item.price <= 0) return 0
  if (item.id === 'bobo-galaxy' && !col.trialClaimed) return 0
  if (col.owned.includes(item.id) && !item.bundle) return Math.max(2, Math.floor(item.price * 0.5))
  return item.price
}

/** 一束里档位最高的那颗（同档取后买的）：决定 G 放飞的愿望语、票根标题与收尾礼花档。 */
export function leadBalloon(items: readonly BalloonCatalogItem[]): BalloonCatalogItem | null {
  let best: BalloonCatalogItem | null = null
  for (const it of items) if (!best || it.tier >= best.tier) best = it
  return best
}
