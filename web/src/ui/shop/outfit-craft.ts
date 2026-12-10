/**
 * 服装店 / 随身衣橱的单品读法（从 `shop-overlay.ts` 拆出）：槽位名、风格分桶、面料 / 剪裁签、工艺色卡与套装色卡 HTML。
 * 纯函数，不持有状态；色值直读 catalog 的 TOP_CRAFT / BOTTOM_CRAFT。
 */
import {
  BOTTOM_CRAFT,
  OUTFIT_ITEMS_BY_ID,
  TOP_CRAFT,
  type BottomCraft,
  type EquippedOutfit,
  type GarmentFabric,
  type OutfitItemDef,
  type OutfitSlot,
  type TopCraft,
} from '../../game/catalog'

export const SLOT_LABELS: Record<OutfitSlot, string> = {
  top: '上衣',
  bottom: '下装',
  shoes: '鞋履',
  hat: '头饰',
  bag: '背饰',
}

export function fmtMoney(n: number): string {
  return `¥${Math.max(0, Math.trunc(n)).toLocaleString('zh-CN')}`
}

export const OUTFIT_SLOTS: readonly OutfitSlot[] = ['top', 'bottom', 'shoes', 'hat', 'bag']

export const sameOutfit = (a: Readonly<EquippedOutfit>, b: Readonly<EquippedOutfit>): boolean =>
  OUTFIT_SLOTS.every(slot => a[slot] === b[slot])

// ---------- 风格筛选：按单品 id 家族 / 初始造型归类，新单品照命名约定自动入桶，兜底读面料 ----------

export type OutfitStyleId = 'street' | 'casual' | 'retro' | 'tech' | 'guochao' | 'commute' | 'sport'
export type StyleFilter = 'all' | OutfitStyleId

export const OUTFIT_STYLES: readonly {id: OutfitStyleId; label: string}[] = [
  {id: 'street', label: '街头'},
  {id: 'casual', label: '休闲'},
  {id: 'retro', label: '复古'},
  {id: 'tech', label: '机能'},
  {id: 'guochao', label: '国潮'},
  {id: 'commute', label: '通勤'},
  {id: 'sport', label: '运动'},
]
export const STYLE_LABEL = Object.fromEntries(OUTFIT_STYLES.map(st => [st.id, st.label])) as Record<
  OutfitStyleId,
  string
>

/** `<slot>_<family>_<name>` families. */
const STYLE_BY_FAMILY: Readonly<Record<string, OutfitStyleId>> = {
  default: 'casual',
  guilin: 'street',
  linen: 'casual',
  rider: 'tech',
  lijiang: 'tech',
  night: 'tech',
  guochao: 'guochao',
  traffic: 'commute',
}
/** `<slot>_starter_<look>` pieces from lib/avatar looks. */
const STYLE_BY_LOOK: Readonly<Record<string, OutfitStyleId>> = {
  sport: 'street',
  outdoor: 'casual',
  chinese: 'tech',
  office: 'commute',
  campus: 'sport',
  hoodie: 'street',
  shell: 'tech',
  denim: 'retro',
  plaid: 'retro',
  knit: 'retro',
  track: 'sport',
}

function craftOf(id: string): TopCraft | BottomCraft | undefined {
  return TOP_CRAFT[id] ?? BOTTOM_CRAFT[id]
}

/**
 * Shop label + CSS pattern slug per R1 fabric id. Only the key mirrors the catalog enum; the DOM, the CSS and the copy
 * use the neutral slug / Chinese name (the heavy nylon weave shows as 高强尼龙 / `nylon`).
 */
const FABRIC_INFO: Readonly<Record<GarmentFabric, {label: string; pattern: string}>> = {
  jersey: {label: '棉针织', pattern: 'jersey'},
  fleece: {label: '抓绒', pattern: 'fleece'},
  linen: {label: '亚麻', pattern: 'linen'},
  twill: {label: '斜纹', pattern: 'twill'},
  denim: {label: '牛仔', pattern: 'denim'},
  rib: {label: '罗纹', pattern: 'rib'},
  corduroy: {label: '灯芯绒', pattern: 'corduroy'},
  ripstop: {label: '防撕格', pattern: 'ripstop'},
  ballistic: {label: '高强尼龙', pattern: 'nylon'},
  suiting: {label: '精纺呢', pattern: 'suiting'},
  crepe: {label: '垂感绉', pattern: 'crepe'},
  softshell: {label: '软壳', pattern: 'softshell'},
  // R4-Final: the R3 fabrics get their own swatch weaves (no borrowed linen / ripstop / crepe patterns)
  canvas: {label: '帆布', pattern: 'canvas'},
  check: {label: '格纹呢', pattern: 'check'},
  pique: {label: '珠地', pattern: 'pique'},
}
const fabricPattern = (craft: TopCraft | BottomCraft | undefined): string =>
  craft ? FABRIC_INFO[craft.fabric].pattern : 'plain'

function styleFromCraft(craft: TopCraft | BottomCraft | undefined): OutfitStyleId {
  if (!craft) return 'casual'
  if ('motif' in craft && (craft.motif === 'cloud' || craft.placket === 'pankou')) return 'guochao'
  const pattern = fabricPattern(craft)
  if (pattern === 'nylon' || pattern === 'ripstop' || pattern === 'softshell') return 'tech'
  if (pattern === 'denim' || pattern === 'corduroy') return 'retro'
  if (pattern === 'suiting') return 'commute'
  if (pattern === 'fleece') return 'street'
  return 'casual'
}

/** Style bucket of a shop item; `null` for the bare 不戴头饰 / 不背包 options that go with everything. */
export function outfitStyleOf(item: OutfitItemDef): OutfitStyleId | null {
  if (item.style && item.style in STYLE_LABEL) return item.style as OutfitStyleId
  if (item.id.endsWith('_none')) return null
  const [, family = '', look = ''] = item.id.split('_')
  if (family === 'starter' && STYLE_BY_LOOK[look]) return STYLE_BY_LOOK[look]
  if (STYLE_BY_FAMILY[family]) return STYLE_BY_FAMILY[family]
  return styleFromCraft(craftOf(item.id))
}

// ---------- 工艺色卡：主色 + 撞色角 + 明线，面料纹样走 CSS data-fabric ----------

/** Resolves a craft tone spec ('#rrggbb' or '~k' = base x k) against the piece's base colour. */
function toneHex(spec: string | undefined, base: string): string {
  if (!spec) return base
  if (spec.startsWith('#')) return spec
  const k = Number(spec.slice(1))
  if (!spec.startsWith('~') || !Number.isFinite(k)) return base
  const n = parseInt(base.slice(1), 16)
  const ch = (shift: number) => Math.max(0, Math.min(255, Math.round(((n >> shift) & 255) * k)))
  return `#${((ch(16) << 16) | (ch(8) << 8) | ch(0)).toString(16).padStart(6, '0')}`
}

export function lumaOf(hex: string): number {
  const n = parseInt(hex.slice(1), 16)
  return (0.2126 * ((n >> 16) & 255) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255)) / 255
}

function topCraftTags(c: TopCraft): string[] {
  const cut =
    c.layer === 'vest'
      ? '叠穿马甲'
      : c.layer === 'shirt'
        ? '叠穿'
        : c.shoulder === 'armor'
          ? '护肩'
          : c.neck === 'varsity'
            ? '棒球领'
            : c.placket === 'cross'
              ? '斜襟'
              : c.placket === 'halfzip'
                ? '半拉链'
                : c.neck === 'polo'
                  ? 'Polo领'
                  : c.neck === 'boat'
                    ? '船领'
                    : c.shoulder === 'sleevePanel'
                      ? '拼色袖'
                      : c.placket === 'snaps'
                        ? '按扣'
                        : c.neck === 'mandarin'
                          ? '立领'
                          : c.neck === 'funnel'
                            ? '高领'
                            : c.neck === 'camp'
                              ? '开领'
                              : c.shoulder === 'drop'
                                ? '落肩'
                                : c.shoulder === 'raglan'
                                  ? '插肩'
                                  : c.shoulder === 'yokePanel'
                                    ? '拼色肩'
                                    : c.placket === 'openButtons'
                                      ? '开衫'
                                      : c.placket === 'zip'
                                        ? '拉链衫'
                                        : c.placket === 'buttons'
                                          ? '门襟扣'
                                          : c.neck === 'rib'
                                            ? '圆领'
                                            : ''
  const detail =
    c.placket === 'pankou' || c.placket === 'cross'
      ? '盘扣'
      : c.motif === 'patch'
        ? '毛绒贴布'
        : c.motif === 'graphic'
          ? '印花'
          : c.stripes === 'breton'
            ? '海魂条'
            : c.stripes === 'tipping'
              ? '罗纹条'
              : c.pocket === 'utility'
                ? '多袋'
                : c.pocket === 'welt'
                  ? '嵌线袋'
                  : c.motif === 'cloud'
                    ? '云纹'
                    : c.motif === 'emblem'
                      ? '绣标'
                      : c.motif === 'karst'
                        ? '山水印'
                        : c.motif === 'cable'
                          ? '绞花'
                          : c.motif === 'badge'
                            ? '徽章'
                            : c.stripes === 'vestband' || c.stripes === 'geo'
                              ? '反光条'
                              : c.stripes === 'sleeve2' || c.stripes === 'side'
                                ? '撞色条'
                                : c.pocket === 'kangaroo'
                                  ? '袋鼠兜'
                                  : c.pocket === 'cargo'
                                    ? '工装袋'
                                    : c.pocket === 'zipchest'
                                      ? '拉链胸袋'
                                      : c.pocket === 'flaps'
                                        ? '盖袋'
                                        : c.pocket === 'chest'
                                          ? '胸袋'
                                          : ''
  return [FABRIC_INFO[c.fabric].label, cut, detail].filter(Boolean)
}

function bottomCraftTags(c: BottomCraft): string[] {
  const fit =
    c.length === 'short'
      ? '短裤'
      : c.length === 'knee'
        ? '五分'
        : c.length === 'crop'
          ? '九分'
          : (c.cut?.flare ?? 0) >= 0.15
            ? '阔腿'
            : c.hem === 'rib' || c.hem === 'elastic'
              ? '束脚'
              : c.front === 'pleats'
                ? '双褶'
                : c.front === 'crease'
                  ? '烫线'
                  : (c.cut?.taper ?? 0) >= 0.03
                    ? '锥形'
                    : '直筒'
  const detail =
    c.knee === 'armor'
      ? '护膝'
      : c.knee === 'accordion'
        ? '风琴褶'
        : c.hem === 'selvedge'
          ? '赤耳'
          : c.hem === 'fray'
            ? '毛边'
            : c.hem === 'split'
              ? '开衩'
              : c.front === 'sash'
                ? '系带'
                : c.pocket === 'slantzip'
                  ? '拉链袋'
                  : c.pocket === 'welt'
                    ? '嵌线袋'
                    : c.side === 'reflect' || c.side === 'pipingReflect'
                      ? '反光条'
                      : c.pocket === 'cargo' || c.pocket === 'cargoFront'
                        ? '工装袋'
                        : c.pocket === 'zip'
                          ? '拉链袋'
                          : c.pocket === 'jeans'
                            ? '五袋'
                            : c.side === 'piping'
                              ? '侧嵌条'
                              : c.side === 'stripe2'
                                ? '双侧条'
                                : c.block !== 'none'
                                  ? '拼色'
                                  : c.knee === 'darts'
                                    ? '膝省'
                                    : c.knee === 'panel'
                                      ? '拼膝'
                                      : c.knee === 'fade'
                                        ? '磨白'
                                        : c.hem === 'turnup'
                                          ? '卷边'
                                          : c.drape >= 0.5
                                            ? '垂坠'
                                            : ''
  return [FABRIC_INFO[c.fabric].label, fit, detail].filter(Boolean)
}

/** Style tag first, then fabric / cut / one standout detail. */
export function outfitItemTags(item: OutfitItemDef, styleId: OutfitStyleId | null): string[] {
  const head = styleId ? STYLE_LABEL[styleId] : '百搭'
  const top = TOP_CRAFT[item.id]
  if (top) return [head, ...topCraftTags(top)]
  const bottom = BOTTOM_CRAFT[item.id]
  if (bottom) return [head, ...bottomCraftTags(bottom)]
  return [head]
}

/** R4-Final: one-character part name drawn faintly inside an empty slot swatch (帽 / 包 read without the chip name). */
const SLOT_GLYPHS: Readonly<Record<OutfitSlot, string>> = {top: '衣', bottom: '裤', shoes: '鞋', hat: '帽', bag: '包'}

export function craftSwatchHtml(item: OutfitItemDef | undefined, extraClass = '', slot?: OutfitSlot): string {
  if (!item || item.id.endsWith('_none')) {
    const slotKey = slot ?? item?.slot
    const glyph = slotKey ? SLOT_GLYPHS[slotKey] : ''
    return `<span class="shop-craft${extraClass}" data-fabric="none"${glyph ? ` data-glyph="${glyph}"` : ''} aria-hidden="true"></span>`
  }
  const craft = craftOf(item.id)
  const base = item.colorHex
  const accent = item.accentHex ?? toneHex(craft?.detail ?? '~.72', base)
  const stitch = toneHex(craft?.stitch ?? '~1.25', base)
  return `<span class="shop-craft${extraClass}" data-fabric="${fabricPattern(craft)}" style="--craft-base:${base};--craft-accent:${accent};--craft-stitch:${stitch}" aria-hidden="true"></span>`
}

/** Set swatch: top / bottom / shoes bands with the top piece's fabric and accent. */
export function presetSwatchHtml(items: Readonly<EquippedOutfit>): string {
  const top = OUTFIT_ITEMS_BY_ID[items.top]
  const bottom = OUTFIT_ITEMS_BY_ID[items.bottom]
  const shoes = OUTFIT_ITEMS_BY_ID[items.shoes]
  const base = top?.colorHex ?? '#888888'
  const accent = top?.accentHex ?? toneHex(craftOf(items.top)?.detail ?? '~.72', base)
  return `<span class="shop-craft shop-craft--set" data-fabric="${fabricPattern(craftOf(items.top))}" style="--craft-base:${base};--craft-accent:${accent};--craft-stitch:${toneHex(craftOf(items.top)?.stitch ?? '~1.25', base)};--set-bottom:${bottom?.colorHex ?? base};--set-shoes:${shoes?.colorHex ?? base}" aria-hidden="true"></span>`
}

export function pickRandom<T>(list: readonly T[]): T {
  return list[Math.floor(Math.random() * list.length)] // rng:ui
}
